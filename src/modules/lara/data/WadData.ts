import * as THREE from 'three';

// Lara's animation database: skeleton, meshes and the full animation database converted from a TRLE/TR4 .WAD by
// tools/wad2lara.py. Everything is stored the way the original engine does: per-animation tables
// (state id, speed/accel, frame range, default next anim, state-change dispatch ranges, animation
// commands) + keyframes (root offset + one rotation per joint).

export interface Dispatch { in: number; out: number; anim: number; frame: number; }
export interface WadAnim {
  state: number; dur: number;            // dur = engine ticks per keyframe
  speed: number; accel: number;          // TR units / tick, 16.16 already divided
  fs: number; fe: number;                // absolute tick range [fs, fe]
  next: number; nextFrame: number;       // default continuation (absolute tick in `next`)
  sc: Map<number, Dispatch[]>;           // goal state -> transitions
  cmd: number[][];                       // [1,x,y,z] set position · [2,vy,vh] jump · [3] empty hands · [4] kill · [5,frame,id] sound · [6,frame,id] effect
  kf: number; nkf: number;               // first keyframe / count
}
interface Json {
  scale: number; joint_count: number;
  joints: Array<{ parent: number; offset: number[] }>;
  meshes: Array<{ pos: number[]; nrm: number[]; uv: number[]; idx: number[] }>;
  jmesh: Array<{ pos: number[]; nrm: number[]; uv: number[]; idx: number[]; b0: number[]; b1: number[]; w: number[] }>;
  pivots: number[][];
  tex: { w: number; h: number };
  anims: Array<{ state: number; dur: number; speed: number; accel: number; fs: number; fe: number; next: number; nextFrame: number;
    sc: Record<string, number[][]>; cmd: number[][]; kf: number; nkf: number }>;
}

export const NJ = 15;
const TAU = Math.PI * 2;

export class WadData {
  anims: WadAnim[] = [];
  json!: Json;
  private kf!: DataView;
  private bb!: DataView;
  private cacheQ = new Map<number, Float32Array>();

  static async load(base = '/models/lara_wad/'): Promise<WadData> {
    const w = new WadData();
    const [json, bin, bb] = await Promise.all([
      fetch(base + 'lara.json').then((r) => r.json() as Promise<Json>),
      fetch(base + 'lara_kf.bin').then((r) => r.arrayBuffer()),
      fetch(base + 'lara_bb.bin').then((r) => r.arrayBuffer()),
    ]);
    w.json = json; w.kf = new DataView(bin); w.bb = new DataView(bb);
    w.anims = json.anims.map((a) => ({
      state: a.state, dur: Math.max(1, a.dur), speed: a.speed, accel: a.accel, fs: a.fs, fe: a.fe, next: a.next, nextFrame: a.nextFrame,
      sc: new Map(Object.entries(a.sc).map(([s, ds]) => [Number(s), ds.map((d) => ({ in: d[0], out: d[1], anim: d[2], frame: d[3] }))])),
      cmd: a.cmd, kf: a.kf, nkf: a.nkf,
    }));
    return w;
  }

  /** keyframe k -> [offset(3, metres, game axes), then 15 quaternions (x,y,z,w)] packed in a Float32Array(3 + 60) */
  keyframe(k: number): Float32Array {
    let c = this.cacheQ.get(k);
    if (c) return c;
    c = new Float32Array(3 + NJ * 4);
    const S = this.json.scale, o = k * 96;
    // TR (x right, y down, z fwd) -> game (x left, y up, z fwd): negate x and y (proper rotation)
    c[0] = -this.kf.getInt16(o, true) * S; c[1] = -this.kf.getInt16(o + 2, true) * S; c[2] = this.kf.getInt16(o + 4, true) * S;
    const e = new THREE.Euler(0, 0, 0, 'YXZ'), q = new THREE.Quaternion();
    for (let j = 0; j < NJ; j++) {
      const p = o + 6 + j * 6;
      const rx = (this.kf.getUint16(p, true) / 65536) * TAU, ry = (this.kf.getUint16(p + 2, true) / 65536) * TAU, rz = (this.kf.getUint16(p + 4, true) / 65536) * TAU;
      e.set(-rx, -ry, rz, 'YXZ'); q.setFromEuler(e);
      c[3 + j * 4] = q.x; c[4 + j * 4] = q.y; c[5 + j * 4] = q.z; c[6 + j * 4] = q.w;
    }
    this.cacheQ.set(k, c);
    return c;
  }

  /** height of the top of Lara's bounding box above her origin in this frame, TR units (positive up) */
  top(ai: number, frame: number): number {
    const a = this.anims[ai]; if (!a || !a.nkf) return 762;
    const k = Math.min(a.nkf - 1, Math.max(0, Math.round((frame - a.fs) / a.dur)));
    return -this.bb.getInt16((a.kf + k) * 2, true);
  }

  /** pose at tick `frame` (absolute, in [fs,fe]) of animation `ai`, interpolated between keyframes */
  sample(ai: number, frame: number, out: Float32Array): void {
    const a = this.anims[ai];
    if (!a || a.nkf === 0) { out.fill(0); for (let j = 0; j < NJ; j++) out[3 + j * 4 + 3] = 1; return; }
    const t = Math.max(0, frame - a.fs) / a.dur;
    let i0 = Math.floor(t); if (i0 > a.nkf - 1) i0 = a.nkf - 1;
    const i1 = Math.min(a.nkf - 1, i0 + 1);
    const f = Math.min(1, t - i0);
    const A = this.keyframe(a.kf + i0), B = this.keyframe(a.kf + i1);
    out[0] = A[0] + (B[0] - A[0]) * f; out[1] = A[1] + (B[1] - A[1]) * f; out[2] = A[2] + (B[2] - A[2]) * f;
    for (let j = 0; j < NJ; j++) {
      const o = 3 + j * 4;
      // nlerp with hemisphere fix
      let dot = A[o] * B[o] + A[o + 1] * B[o + 1] + A[o + 2] * B[o + 2] + A[o + 3] * B[o + 3];
      const s = dot < 0 ? -1 : 1; dot = 0;
      const x = A[o] + (s * B[o] - A[o]) * f, y = A[o + 1] + (s * B[o + 1] - A[o + 1]) * f, z = A[o + 2] + (s * B[o + 2] - A[o + 2]) * f, w = A[o + 3] + (s * B[o + 3] - A[o + 3]) * f;
      const l = Math.hypot(x, y, z, w) || 1;
      out[o] = x / l; out[o + 1] = y / l; out[o + 2] = z / l; out[o + 3] = w / l;
    }
  }
}
