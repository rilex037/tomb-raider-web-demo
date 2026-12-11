import * as THREE from 'three';
import type { PolyModel } from '@/modules/level/poly';
import { Accum, coneFactor, falloff, occluded, spotDir, type LevelTransform, type LightBlend, type LightDef } from '@/modules/level/lightsolve';

// The live light solve for big levels (100k lights, 1M corners): the same maths as solve() / lightAt(), but
//   * every light lives in a spatial grid, so a corner only looks at the lights whose range reaches it
//   * every corner lives in a spatial grid, so moving one light re-solves ONLY the corners inside its old and new range
//   * the re-solve is a queue that is drained in small time slices, so an edit never freezes the frame
// A corner is always recomputed from all the lights near it (the blend modes cannot subtract one light), so the
// result is identical to a full solve(): the field is a cache of it, not an approximation.

/** world-metre sphere that changed (props and billboards inside it need a re-light) */
export type Region = [x: number, y: number, z: number, r: number];

interface Entry {
  l: LightDef;
  sig: Float64Array;
  p: THREE.Vector3;               // block units
  dir: THREE.Vector3 | null;      // spot axis
  rB: number;                     // range in block units
  active: boolean;
  cells: number[];                // grid cells it is registered in
  seen: number;
}

const SIG = 14;
const BIAS = 4096, SPAN = 8192;
const cellKey = (ix: number, iy: number, iz: number): number => {
  const c = (v: number) => Math.min(SPAN - 1, Math.max(0, v + BIAS));
  return (c(ix) * SPAN + c(iy)) * SPAN + c(iz);
};
const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function sigOf(l: LightDef, o: Float64Array): void {
  o[0] = l.pos[0]; o[1] = l.pos[1]; o[2] = l.pos[2];
  o[3] = l.hue[0]; o[4] = l.hue[1]; o[5] = l.hue[2];
  o[6] = l.intensity; o[7] = l.range; o[8] = l.cone; o[9] = l.penumbra; o[10] = l.yaw; o[11] = l.pitch;
  o[12] = l.shadows ? 1 : 0; o[13] = l.type === 'spot' ? 1 : 0;
}

export class LightField {
  /** solved corner colours (3 floats per corner), kept up to date by pump() */
  readonly colors: Float32Array;
  readonly cornerCount: number;
  private cp: Float64Array;                       // corner positions, block units
  private cornerCells = new Map<number, number[]>();
  private readonly cCell = 4;                     // corner grid cell, block units
  private readonly lCell: number;                 // light grid cell, block units
  private entries = new Map<string, Entry>();
  private lgrid = new Map<number, Entry[]>();
  private queued: Uint8Array;
  private queue: number[] = [];
  private qi = 0;
  private regions: Region[] = [];
  private regionsAll = false;
  private allQueued = false;                      // every corner is already queued: marking spheres would be wasted work
  private ambient = NaN;
  private blend: LightBlend = 'max';
  private acc = new Accum('max');
  private stamp = 0;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private tmp3 = new THREE.Vector3();
  private tmpSig = new Float64Array(SIG);

  constructor(readonly model: PolyModel, readonly xf: LevelTransform, lights: LightDef[]) {
    const verts = model.data.verts;
    this.cornerCount = verts.length;
    this.colors = new Float32Array(verts.length * 3);
    this.cp = new Float64Array(verts.length * 3);
    this.queued = new Uint8Array(verts.length);
    for (let i = 0; i < verts.length; i++) {
      const v = verts[i];
      this.cp[i * 3] = v.x; this.cp[i * 3 + 1] = v.y; this.cp[i * 3 + 2] = v.z;
      const k = cellKey(Math.floor(v.x / this.cCell), Math.floor(v.y / this.cCell), Math.floor(v.z / this.cCell));
      const a = this.cornerCells.get(k);
      if (a) a.push(i); else this.cornerCells.set(k, [i]);
    }
    // light cell ≈ the typical range: a light then sits in a handful of cells and a corner's cell holds few lights
    const ranges = lights.filter((l) => l.range > 0).map((l) => l.range / xf.blockSize).sort((a, b) => a - b);
    this.lCell = Math.min(24, Math.max(3, ranges.length ? ranges[ranges.length >> 1] : 8));
  }

  get pending(): number { return this.queue.length - this.qi; }
  get lightCount(): number { return this.entries.size; }

  // ---------- keeping up with the light rig ----------
  /**
   * Bring the field in line with `lights`. `ids` = the lights the caller knows it touched (cheap); without it every
   * light is compared against its last state (a few ms per 100k lights). Ambient / blend changes re-solve everything.
   */
  sync(lights: LightDef[], ambient: number, blend: LightBlend, ids?: readonly string[]): void {
    if (ambient !== this.ambient || blend !== this.blend) {
      this.ambient = ambient; this.blend = blend; this.acc = new Accum(blend);
      this.markAll();
    }
    if (ids && lights.length === this.entries.size) {
      let miss = false;
      for (const id of ids) {
        const e = this.entries.get(id);
        if (!e) { miss = true; break; }
        this.refresh(e);
      }
      if (!miss) return;
    }
    this.stamp++;
    for (const l of lights) {
      const e = this.entries.get(l.id);
      if (!e) this.add(l);
      else { e.l = l; this.refresh(e); e.seen = this.stamp; }
    }
    for (const [id, e] of [...this.entries]) if (e.seen !== this.stamp) this.remove(id, e);   // gone from the rig
  }

  /** corner colours of every corner changed since the last call are in `colors`; this drains the queue in a time slice */
  pump(budgetMs = Infinity): number[] {
    const t0 = now(), done: number[] = [];
    const q = this.queue;
    while (this.qi < q.length) {
      const c = q[this.qi++];
      this.queued[c] = 0;
      this.solveCorner(c);
      done.push(c);
      if ((done.length & 127) === 0 && now() - t0 > budgetMs) break;
    }
    if (this.qi >= q.length) { q.length = 0; this.qi = 0; this.allQueued = false; }
    return done;
  }

  /** world-metre spheres changed since the last call, or 'all' (props / billboards then re-light fully) */
  takeRegions(): Region[] | 'all' {
    const r = this.regionsAll || this.regions.length > 256 ? 'all' : this.regions;
    this.regions = []; this.regionsAll = false;
    return r;
  }

  markAll(): void {
    this.regionsAll = true; this.allQueued = true;
    for (let c = 0; c < this.cornerCount; c++) if (!this.queued[c]) { this.queued[c] = 1; this.queue.push(c); }
  }

  // ---------- lights ----------
  private info(l: LightDef, e?: Entry): Entry {
    const p = e?.p ?? new THREE.Vector3();
    p.set(l.pos[0], l.pos[1], l.pos[2]).sub(this.xf.origin).divideScalar(this.xf.blockSize);
    const ent = e ?? { l, sig: new Float64Array(SIG), p, dir: null, rB: 0, active: false, cells: [], seen: this.stamp };
    ent.l = l;
    ent.dir = l.type === 'spot' ? spotDir(l, ent.dir ?? new THREE.Vector3()) : null;
    ent.rB = l.range / this.xf.blockSize;
    ent.active = l.intensity > 0 && l.range > 0 && (l.type !== 'spot' || l.cone > 0);
    sigOf(l, ent.sig);
    return ent;
  }

  private add(l: LightDef): void {
    const e = this.info(l);
    this.entries.set(l.id, e);
    this.register(e);
    this.markSphere(e);
  }

  private remove(id: string, e: Entry): void {
    this.markSphere(e);
    this.unregister(e);
    this.entries.delete(id);
  }

  private refresh(e: Entry): void {
    sigOf(e.l, this.tmpSig);
    let same = true;
    for (let i = 0; i < SIG; i++) if (this.tmpSig[i] !== e.sig[i]) { same = false; break; }
    if (same) return;
    this.markSphere(e);              // where it used to shine
    this.unregister(e);
    this.info(e.l, e);
    this.register(e);
    this.markSphere(e);              // where it shines now
  }

  private register(e: Entry): void {
    if (!e.active) return;
    const c = this.lCell, r = e.rB;
    for (let ix = Math.floor((e.p.x - r) / c); ix <= Math.floor((e.p.x + r) / c); ix++)
      for (let iy = Math.floor((e.p.y - r) / c); iy <= Math.floor((e.p.y + r) / c); iy++)
        for (let iz = Math.floor((e.p.z - r) / c); iz <= Math.floor((e.p.z + r) / c); iz++) {
          const k = cellKey(ix, iy, iz);
          const a = this.lgrid.get(k);
          if (a) a.push(e); else this.lgrid.set(k, [e]);
          e.cells.push(k);
        }
  }

  private unregister(e: Entry): void {
    for (const k of e.cells) {
      const a = this.lgrid.get(k);
      if (!a) continue;
      const i = a.indexOf(e);
      if (i >= 0) { a[a.length - 1] === e ? a.pop() : (a[i] = a.pop()!); }
      if (a.length === 0) this.lgrid.delete(k);
    }
    e.cells = [];
  }

  /** queue every corner inside the light's sphere (old or new, whichever `e` holds right now) */
  private markSphere(e: Entry): void {
    if (!e.active || this.allQueued) return;
    const { x, y, z } = e.p, r = e.rB, r2 = r * r + 1e-9, c = this.cCell;
    this.regions.push([e.l.pos[0], e.l.pos[1], e.l.pos[2], e.l.range]);
    for (let ix = Math.floor((x - r) / c); ix <= Math.floor((x + r) / c); ix++)
      for (let iy = Math.floor((y - r) / c); iy <= Math.floor((y + r) / c); iy++)
        for (let iz = Math.floor((z - r) / c); iz <= Math.floor((z + r) / c); iz++) {
          const cell = this.cornerCells.get(cellKey(ix, iy, iz));
          if (!cell) continue;
          for (const i of cell) {
            if (this.queued[i]) continue;
            const dx = this.cp[i * 3] - x, dy = this.cp[i * 3 + 1] - y, dz = this.cp[i * 3 + 2] - z;
            if (dx * dx + dy * dy + dz * dz <= r2) { this.queued[i] = 1; this.queue.push(i); }
          }
        }
  }

  // ---------- solving ----------
  private solveCorner(c: number): void {
    const v = this.tmp.set(this.cp[c * 3], this.cp[c * 3 + 1], this.cp[c * 3 + 2]);
    const acc = this.acc;
    acc.reset();
    const lc = this.lCell;
    const list = this.lgrid.get(cellKey(Math.floor(v.x / lc), Math.floor(v.y / lc), Math.floor(v.z / lc)));
    if (list) {
      const toLight = this.tmp2, negDir = this.tmp3;
      for (const e of list) {
        const l = e.l;
        const d = v.distanceTo(e.p);
        let f = falloff(d, e.rB) * l.intensity;
        if (f <= 0) continue;
        if (e.dir) {
          toLight.copy(e.p).sub(v).normalize();
          f *= coneFactor(negDir.copy(e.dir).negate(), toLight, l.cone, l.penumbra);
          if (f <= 0) continue;
        }
        if (l.shadows && occluded(this.model, v, e.p)) continue;
        acc.add(f * l.hue[0], f * l.hue[1], f * l.hue[2]);
      }
    }
    acc.out(this.ambient, this.colors, c * 3);
  }

  /** the lights whose range reaches a world point (their sphere covers its grid cell; test distance yourself) */
  nearby(p: THREE.Vector3): readonly Entry['l'][] {
    const lc = this.lCell, o = this.xf.origin, b = this.xf.blockSize;
    const a = this.lgrid.get(cellKey(Math.floor((p.x - o.x) / b / lc), Math.floor((p.y - o.y) / b / lc), Math.floor((p.z - o.z) / b / lc)));
    return a ? a.map((e) => e.l) : [];
  }

  /** Light at a world point: lightAt() through the grid. `occ.half` = half body height for the feet / chest / head test. */
  at(pos: THREE.Vector3, occ?: { half: number }): [number, number, number] {
    const acc = new Accum(this.blend);
    const toLight = new THREE.Vector3(), dir = new THREE.Vector3(), pt = new THREE.Vector3(), lp = new THREE.Vector3();
    const lc = this.lCell, o = this.xf.origin, b = this.xf.blockSize;
    const list = this.lgrid.get(cellKey(Math.floor((pos.x - o.x) / b / lc), Math.floor((pos.y - o.y) / b / lc), Math.floor((pos.z - o.z) / b / lc)));
    if (list) for (const e of list) {
      const l = e.l;
      const d = Math.hypot(pos.x - l.pos[0], pos.y - l.pos[1], pos.z - l.pos[2]);
      let f = falloff(d, l.range) * l.intensity;
      if (f <= 0) continue;
      if (l.type === 'spot') {
        spotDir(l, dir);
        toLight.set(pos.x - l.pos[0], pos.y - l.pos[1], pos.z - l.pos[2]).normalize();
        f *= coneFactor(dir, toLight, l.cone, l.penumbra);
        if (f <= 0) continue;
      }
      if (occ && l.shadows) {
        lp.copy(e.p);
        let vis = 0;
        for (const k of [-0.85, 0, 0.85]) {
          pt.set(pos.x, pos.y + k * occ.half, pos.z).sub(o).divideScalar(b);
          if (!occluded(this.model, pt, lp)) vis++;
        }
        f *= vis / 3;
        if (f <= 0) continue;
      }
      acc.add(f * l.hue[0], f * l.hue[1], f * l.hue[2]);
    }
    const out: [number, number, number] = [0, 0, 0];
    acc.out(this.ambient, out, 0);
    return out;
  }
}
