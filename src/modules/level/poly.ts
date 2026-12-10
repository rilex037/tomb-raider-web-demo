import * as THREE from 'three';
import { BinW, BinR } from '@/modules/level/bin';

// Port of 3dcraft's PolyModel (Scripts/Poly/PolyModel.Core.cs / .Mesh.cs / .IO.cs), reduced to
// what a runtime level needs: the authoritative block grid (Cells + per-lattice-corner Off),
// the regenerated surface (welded corners + one quad per exposed block face) and the binary
// record IO (poly/N.bin, block-mesh record version 2).
// Blocks are addressed in BLOCK UNITS (block 0,0,0 spans -0.5..0.5); world = origin + blockSize * block.

export interface FaceMeta { cx: number; cy: number; cz: number; d: number; }
export interface PolyData {
  verts: THREE.Vector3[];      // welded corner positions (block units, offsets applied)
  keys: string[];              // lattice key of every vert ("x|y|z")
  faces: number[][];           // quad corner vert indices (CCW, three.js winding)
  meta: FaceMeta[];            // owning block + direction of every face
  keyMap: Map<string, number>;
}

export const DIRS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, -1], [0, 0, 1], [0, -1, 0], [0, 1, 0], [-1, 0, 0], [1, 0, 0],
];
// corner lattice offsets per direction (d): the 4 corners of the face, in CCW quad order
export const FACE_CORNERS: ReadonlyArray<readonly [number, number, number][]> = [
  [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], // -z
  [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]], // +z
  [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]], // -y
  [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], // +y
  [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]], // -x
  [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], // +x
];
// outward normal per direction is derived in the mesh builder; FACE_CORNERS winding alone
// decides the quad order (CCW, three.js winding — the same corner tables as 3dcraft)

export const ck = (x: number, y: number, z: number) => `${x}|${y}|${z}`;
const parseK = (k: string): [number, number, number] => {
  const p = k.split('|');
  return [+p[0], +p[1], +p[2]];
};

export class PolyModel {
  cells = new Map<string, [number, number, number]>();   // lattice key -> cell
  off = new Map<string, [number, number, number]>();      // lattice key -> corner offset (block units)
  paint = new Map<string, string>();                      // "x|y|z#d" -> material name
  names: string[] = [];                                   // material name table (record order)
  palette: number[] = [];                                 // paint palette: slot -> index into names (tile ids are slot+1, 0 = none)
  tiles = new Map<string, { ids: number[]; masks: (Uint8Array | null)[] }>();   // "x|y|z#d" -> up to 4 splat masks, 64x64 each
  uvTile = 0.2;
  data!: PolyData;
  rawRecord: Uint8Array | null = null;                    // original record bytes (byte-identical passthrough on save)

  constructor() { this.regen(); }

  solid(x: number, y: number, z: number): boolean { return this.cells.has(ck(x, y, z)); }

  addCell(x: number, y: number, z: number): void { this.cells.set(ck(x, y, z), [x, y, z]); }

  faceKey(cx: number, cy: number, cz: number, d: number): string { return ck(cx, cy, cz) + '#' + d; }

  /** Regenerate the surface: welded corners + one quad per block side with no solid neighbour. */
  regen(): void {
    const verts: THREE.Vector3[] = [];
    const keys: string[] = [];
    const faces: number[][] = [];
    const meta: FaceMeta[] = [];
    const keyMap = new Map<string, number>();
    const corner = (k: string, cx: number, cy: number, cz: number): number => {
      let i = keyMap.get(k);
      if (i === undefined) {
        i = verts.length;
        const o = this.off.get(k);
        // lattice corner (x,y,z) -> block-unit position (x-0.5, y-0.5, z-0.5): cell k spans
        // [k-0.5, k+0.5] (PolyModel.Core.cs:99). The -0.5 is what keeps the rendered surface
        // on the same grid collision / spawn / DDA walk — without it the mesh floats half a
        // block and Lara's feet end up inside the floor.
        verts.push(new THREE.Vector3(cx - 0.5 + (o ? o[0] : 0), cy - 0.5 + (o ? o[1] : 0), cz - 0.5 + (o ? o[2] : 0)));
        keys.push(k);
        keyMap.set(k, i);
      }
      return i;
    };
    for (const c of this.cells.values()) {
      for (let d = 0; d < 6; d++) {
        const dir = DIRS[d];
        if (this.solid(c[0] + dir[0], c[1] + dir[1], c[2] + dir[2])) continue;
        const idx: number[] = [];
        for (const f of FACE_CORNERS[d]) idx.push(corner(ck(c[0] + f[0], c[1] + f[1], c[2] + f[2]), c[0] + f[0], c[1] + f[1], c[2] + f[2]));
        faces.push(idx);
        meta.push({ cx: c[0], cy: c[1], cz: c[2], d });
      }
    }
    this.data = { verts, keys, faces, meta, keyMap };
  }

  /** Material of a face: paint name -> mesh default (first name in the table) -> null (demo default). */
  faceMaterial(fi: number): string | null {
    const m = this.data.meta[fi];
    const p = this.paint.get(this.faceKey(m.cx, m.cy, m.cz, m.d));
    if (p) return p;
    return this.names.length > 0 ? this.names[0] : null;
  }

  // ---------- binary record (poly/N.bin, version 2) ----------
  // Mirrors PolyModel.Write/Read byte for byte (cells run-length coded along the cheapest axis,
  // corner offsets quantised to 1/4096 block, paint only where set). Paint tiles are parsed and
  // skipped; the original record bytes are kept so saving round-trips byte-identically.
  static readonly OFF_Q = 4096;

  write(w: BinW): void {
    this.regen();
    w.u8(2); // block-mesh record version
    w.u8(0); // tess (levels render at tess 0)
    w.f32(this.uvTile);
    w.f32(0); // disp scale
    w.f32(45); // crease

    const names = new Map<string, number>();
    const nm = (n: string): number => {
      let i = names.get(n);
      if (i === undefined) { i = names.size; names.set(n, i); }
      return i;
    };

    // material name table: all paint materials, then the palette
    for (const m of this.paint.values()) nm(m);

    // cells: cheapest run axis, delta coded
    let bestAxis = 0;
    let best: Array<[number, number, number, number]> | null = null;
    for (let ax = 0; ax < 3; ax++) {
      const o1 = ax === 0 ? 1 : 0, o2 = ax === 2 ? 1 : 2;
      const sorted = [...this.cells.values()].sort((a, b) => (a[o2] - b[o2]) || (a[o1] - b[o1]) || (a[ax] - b[ax]));
      const runs: Array<[number, number, number, number]> = [];
      for (const c of sorted) {
        const r = runs[runs.length - 1];
        if (r && r[0] === c[o2] && r[1] === c[o1] && r[2] + r[3] === c[ax]) { r[3]++; continue; }
        runs.push([c[o2], c[o1], c[ax], 1]);
      }
      if (!best || runs.length < best.length) { best = runs; bestAxis = ax; }
    }
    // names are only in the table when referenced; rebuild now that we know the paint set
    w.varU(names.size);
    for (const [n] of names) w.str(n);

    w.u8(bestAxis);
    w.varU(best!.length);
    {
      let p2 = 0, p1 = 0, pa = 0;
      for (const r of best!) { w.varI(r[0] - p2); w.varI(r[1] - p1); w.varI(r[2] - pa); w.varU(r[3] - 1); p2 = r[0]; p1 = r[1]; pa = r[2]; }
    }

    // corner offsets (only non-zero, quantised)
    const offs: Array<{ k: [number, number, number]; q: [number, number, number] }> = [];
    for (const [k, v] of this.off) {
      const q: [number, number, number] = [Math.round(v[0] * 4096), Math.round(v[1] * 4096), Math.round(v[2] * 4096)];
      if (q[0] || q[1] || q[2]) offs.push({ k: parseK(k), q });
    }
    offs.sort((a, b) => (a.k[2] - b.k[2]) || (a.k[1] - b.k[1]) || (a.k[0] - b.k[0]));
    w.varU(offs.length);
    {
      let px = 0, py = 0, pz = 0;
      for (const e of offs) { w.varI(e.k[2] - pz); w.varI(e.k[1] - py); w.varI(e.k[0] - px); w.varI(e.q[0]); w.varI(e.q[1]); w.varI(e.q[2]); px = e.k[0]; py = e.k[1]; pz = e.k[2]; }
    }

    // base material per face
    const paint: Array<{ k: [number, number, number, number]; m: number }> = [];
    for (const [fk, mat] of this.paint) {
      const h = fk.indexOf('#');
      const c = parseK(fk.slice(0, h));
      paint.push({ k: [c[0], c[1], c[2], +fk.slice(h + 1)], m: nm(mat) });
    }
    paint.sort((a, b) => (a.k[2] - b.k[2]) || (a.k[1] - b.k[1]) || (a.k[0] - b.k[0]) || (a.k[3] - b.k[3]));
    w.varU(paint.length);
    {
      let px = 0, py = 0, pz = 0;
      for (const e of paint) { w.varI(e.k[2] - pz); w.varI(e.k[1] - py); w.varI(e.k[0] - px); w.u8(e.k[3]); w.varU(e.m); px = e.k[0]; py = e.k[1]; pz = e.k[2]; }
    }

    // no paint palette / tiles in this app (mapped in 3dcraft)
    w.varU(0);
    w.varU(0);
  }

  read(r: BinR): void {
    const ver = r.u8();
    if (ver !== 2) throw new Error(`unknown block-mesh record version ${ver}`);
    r.u8(); // tess
    this.uvTile = Math.min(1, Math.max(0.1, r.f32()));
    r.f32(); // disp scale
    r.f32(); // crease
    this.names = [];
    { const n = r.int(); for (let i = 0; i < n; i++) this.names.push(r.str()); }

    const ax = r.u8();
    const o1 = ax === 0 ? 1 : 0, o2 = ax === 2 ? 1 : 2;
    this.cells = new Map();
    {
      const n = r.int();
      let p2 = 0, p1 = 0, pa = 0;
      for (let i = 0; i < n; i++) {
        p2 += r.varI(); p1 += r.varI(); pa += r.varI();
        const len = r.int() + 1;
        for (let j = 0; j < len; j++) {
          const c: [number, number, number] = [0, 0, 0];
          c[o2] = p2; c[o1] = p1; c[ax] = pa + j;
          this.cells.set(ck(c[0], c[1], c[2]), c);
        }
      }
    }
    this.off = new Map();
    {
      const n = r.int();
      let px = 0, py = 0, pz = 0;
      for (let i = 0; i < n; i++) {
        pz += r.varI(); py += r.varI(); px += r.varI();
        const q: [number, number, number] = [r.varI() / PolyModel.OFF_Q, r.varI() / PolyModel.OFF_Q, r.varI() / PolyModel.OFF_Q];
        this.off.set(ck(px, py, pz), q);
      }
    }
    this.paint = new Map();
    {
      const n = r.int();
      let px = 0, py = 0, pz = 0;
      for (let i = 0; i < n; i++) { pz += r.varI(); py += r.varI(); px += r.varI(); const d = r.u8(); this.paint.set(ck(px, py, pz) + '#' + d, this.names[r.int()] ?? ''); }
    }
    this.palette = [];
    { const n = r.int(); for (let i = 0; i < n; i++) this.palette.push(r.int()); }
    this.tiles = new Map();
    { // paint tiles = the splat maps: one 64x64 plane per face, up to 4 channels, delta coded (z,y,x)
      const PT = 64;
      const n = r.int();
      let px = 0, py = 0, pz = 0;
      for (let i = 0; i < n; i++) {
        pz += r.varI(); py += r.varI(); px += r.varI();
        const d = r.u8();
        const ids = [r.u8(), r.u8(), r.u8(), r.u8()];
        const masks: (Uint8Array | null)[] = [null, null, null, null];
        for (let c = 0; c < 4; c++) if (ids[c] !== 0) {
          // planes are delta coded (byte = value - previous value): prefix-sum back to weights
          const raw = r.raw(PT * PT), m = new Uint8Array(PT * PT);
          let prev = 0;
          for (let k = 0; k < PT * PT; k++) { prev = (prev + raw[k]) & 255; m[k] = prev; }
          masks[c] = m;
        }
        this.tiles.set(ck(px, py, pz) + '#' + d, { ids, masks });
      }
    }
    this.regen();
  }

  toRecord(): Uint8Array {
    if (this.rawRecord) return this.rawRecord;   // loaded levels round-trip byte-identically
    const w = new BinW();
    this.write(w);
    return w.toUint8Array();
  }

  static fromRecord(bytes: Uint8Array): PolyModel {
    const m = new PolyModel();
    m.rawRecord = bytes;
    m.read(new BinR(bytes));
    return m;
  }
}
