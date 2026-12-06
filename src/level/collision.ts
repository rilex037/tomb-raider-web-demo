import * as THREE from 'three';

// Triangle collision against the REAL rendered surface (corner offsets / deformed blocks / slopes
// included), built from the level mesh's world-space triangles. Uniform xz hash grid.
// Surfaces are one-sided: only the outward (visible) side collides, like the mesh renders.

export interface GroundHit { y: number; nx: number; ny: number; nz: number; }
export interface RayHit { t: number; x: number; y: number; z: number; nx: number; ny: number; nz: number; }

const CELL = 1;
const key = (ix: number, iz: number) => (ix + 32768) * 65536 + (iz + 32768);

export class TriMesh {
  readonly n: number;
  private p: Float32Array;       // 9 floats / tri
  private nrm: Float32Array;     // 3 floats / tri (unit, zero for degenerate)
  private grid = new Map<number, number[]>();
  private stamp: Int32Array;
  private tick = 0;

  constructor(pos: ArrayLike<number>, index: ArrayLike<number>) {
    const nt = Math.floor(index.length / 3);
    const p = new Float32Array(nt * 9), nrm = new Float32Array(nt * 3);
    let k = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let t = 0; t < nt; t++) {
      a.fromArray(pos as number[], index[t * 3] * 3);
      b.fromArray(pos as number[], index[t * 3 + 1] * 3);
      c.fromArray(pos as number[], index[t * 3 + 2] * 3);
      const nn = b.clone().sub(a).cross(c.clone().sub(a));
      if (nn.length() < 1e-9) continue;   // degenerate (collapsed offsets)
      nn.normalize();
      a.toArray(p, k * 9); b.toArray(p, k * 9 + 3); c.toArray(p, k * 9 + 6);
      nn.toArray(nrm, k * 3);
      const x0 = Math.floor(Math.min(a.x, b.x, c.x) / CELL), x1 = Math.floor(Math.max(a.x, b.x, c.x) / CELL);
      const z0 = Math.floor(Math.min(a.z, b.z, c.z) / CELL), z1 = Math.floor(Math.max(a.z, b.z, c.z) / CELL);
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const kk = key(x, z);
        let l = this.grid.get(kk);
        if (!l) { l = []; this.grid.set(kk, l); }
        l.push(k);
      }
      k++;
    }
    this.n = k;
    this.p = p.subarray(0, k * 9);
    this.nrm = nrm.subarray(0, k * 3);
    this.stamp = new Int32Array(k);
  }

  private each(x0: number, x1: number, z0: number, z1: number, fn: (t: number) => void): void {
    this.tick++;
    for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) {
      for (let z = Math.floor(z0 / CELL); z <= Math.floor(z1 / CELL); z++) {
        const l = this.grid.get(key(x, z));
        if (!l) continue;
        for (const t of l) {
          if (this.stamp[t] === this.tick) continue;
          this.stamp[t] = this.tick;
          fn(t);
        }
      }
    }
  }

  /** Highest upward-facing surface under (x,z) between yTop and yBottom (vertical ray). */
  ground(x: number, z: number, yTop: number, yBottom: number): GroundHit | null {
    let best: GroundHit | null = null;
    const p = this.p, nr = this.nrm;
    this.each(x, x, z, z, (t) => {
      const ny = nr[t * 3 + 1];
      if (ny <= 1e-4) return;
      const o = t * 9;
      const ax = p[o], az = p[o + 2], bx = p[o + 3], bz = p[o + 5], cx = p[o + 6], cz = p[o + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-12) return;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      const e = -1e-4;
      if (u < e || v < e || 1 - u - v < e) return;
      const nx = nr[t * 3], nz = nr[t * 3 + 2];
      const y = p[o + 1] - (nx * (x - ax) + nz * (z - az)) / ny;
      if (y > yTop || y < yBottom) return;
      if (!best || y > best.y) best = { y, nx, ny, nz };
    });
    return best;
  }


  /** Lowest downward-facing surface above (x,z) between yBottom and yTop (vertical ray, upwards). */
  ceiling(x: number, z: number, yBottom: number, yTop: number): GroundHit | null {
    let best: GroundHit | null = null;
    const p = this.p, nr = this.nrm;
    this.each(x, x, z, z, (t) => {
      const ny = nr[t * 3 + 1];
      if (ny >= -1e-4) return;
      const o = t * 9;
      const ax = p[o], az = p[o + 2], bx = p[o + 3], bz = p[o + 5], cx = p[o + 6], cz = p[o + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-12) return;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      const e = -1e-4;
      if (u < e || v < e || 1 - u - v < e) return;
      const nx = nr[t * 3], nz = nr[t * 3 + 2];
      const y = p[o + 1] - (nx * (x - ax) + nz * (z - az)) / ny;
      if (y < yBottom || y > yTop) return;
      if (!best || y < best.y) best = { y, nx, ny, nz };
    });
    return best;
  }

  /** First front-facing surface hit by the ray o + d*t (d unit length), t in [0, maxT]. */
  ray(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): RayHit | null {
    let best: RayHit | null = null;
    const p = this.p, nr = this.nrm;
    const ex = ox + dx * maxT, ez = oz + dz * maxT;
    this.each(Math.min(ox, ex), Math.max(ox, ex), Math.min(oz, ez), Math.max(oz, ez), (t) => {
      const nx = nr[t * 3], ny = nr[t * 3 + 1], nz = nr[t * 3 + 2];
      const den = nx * dx + ny * dy + nz * dz;
      if (den >= -1e-6) return;                       // back-facing / parallel
      const o = t * 9;
      const tt = (nx * (p[o] - ox) + ny * (p[o + 1] - oy) + nz * (p[o + 2] - oz)) / den;
      if (tt < 0 || tt > maxT || (best && tt >= best.t)) return;
      const hx = ox + dx * tt, hy = oy + dy * tt, hz = oz + dz * tt;
      // point in triangle (barycentric, 3D)
      const v0x = p[o + 3] - p[o], v0y = p[o + 4] - p[o + 1], v0z = p[o + 5] - p[o + 2];
      const v1x = p[o + 6] - p[o], v1y = p[o + 7] - p[o + 1], v1z = p[o + 8] - p[o + 2];
      const v2x = hx - p[o], v2y = hy - p[o + 1], v2z = hz - p[o + 2];
      const d00 = v0x * v0x + v0y * v0y + v0z * v0z, d01 = v0x * v1x + v0y * v1y + v0z * v1z, d11 = v1x * v1x + v1y * v1y + v1z * v1z;
      const d20 = v2x * v0x + v2y * v0y + v2z * v0z, d21 = v2x * v1x + v2y * v1y + v2z * v1z;
      const den2 = d00 * d11 - d01 * d01;
      if (Math.abs(den2) < 1e-14) return;
      const v = (d11 * d20 - d01 * d21) / den2, w = (d00 * d21 - d01 * d20) / den2;
      const e = -1e-4;
      if (v < e || w < e || 1 - v - w < e) return;
      best = { t: tt, x: hx, y: hy, z: hz, nx, ny, nz };
    });
    return best;
  }

  /** Push a sphere out of every surface it penetrates. Returns the contact normals' strongest
   *  upward / downward components so the caller can tell floor from ceiling. */
  pushOut(c: THREE.Vector3, r: number, outN: THREE.Vector3): boolean {
    let hit = false;
    const q = new THREE.Vector3(), d = new THREE.Vector3();
    const p = this.p, nr = this.nrm;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      this.each(c.x - r, c.x + r, c.z - r, c.z + r, (t) => {
        const o = t * 9;
        const nx = nr[t * 3], ny = nr[t * 3 + 1], nz = nr[t * 3 + 2];
        const sd = nx * (c.x - p[o]) + ny * (c.y - p[o + 1]) + nz * (c.z - p[o + 2]);
        if (sd < 0 || sd >= r) return;   // behind the surface (inside solid) or too far
        closest(c, p, o, q);
        d.copy(c).sub(q);
        const dist = d.length();
        if (dist >= r || dist < 1e-7) return;
        d.multiplyScalar(1 / dist);
        c.addScaledVector(d, r - dist);
        outN.copy(d);
        moved = true;
      });
      if (!moved) break;
      hit = true;
    }
    return hit;
  }
}

// Ericson, Real-Time Collision Detection: closest point on triangle
function closest(pt: THREE.Vector3, p: Float32Array, o: number, out: THREE.Vector3): void {
  const ax = p[o], ay = p[o + 1], az = p[o + 2];
  const abx = p[o + 3] - ax, aby = p[o + 4] - ay, abz = p[o + 5] - az;
  const acx = p[o + 6] - ax, acy = p[o + 7] - ay, acz = p[o + 8] - az;
  const apx = pt.x - ax, apy = pt.y - ay, apz = pt.z - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return void out.set(ax, ay, az);
  const bpx = pt.x - p[o + 3], bpy = pt.y - p[o + 4], bpz = pt.z - p[o + 5];
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return void out.set(p[o + 3], p[o + 4], p[o + 5]);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return void out.set(ax + abx * v, ay + aby * v, az + abz * v); }
  const cpx = pt.x - p[o + 6], cpy = pt.y - p[o + 7], cpz = pt.z - p[o + 8];
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return void out.set(p[o + 6], p[o + 7], p[o + 8]);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return void out.set(ax + acx * w, ay + acy * w, az + acz * w); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return void out.set(p[o + 3] + (p[o + 6] - p[o + 3]) * w, p[o + 4] + (p[o + 7] - p[o + 4]) * w, p[o + 5] + (p[o + 8] - p[o + 5]) * w);
  }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  out.set(ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w);
}

/** Everything Lara can collide with (level triangles + solid prop triangles), one query surface. */
export class CollisionWorld {
  meshes: TriMesh[] = [];
  floor(x: number, z: number, yTop: number, yBottom: number): GroundHit | null {
    let best: GroundHit | null = null;
    for (const m of this.meshes) { const h = m.ground(x, z, yTop, yBottom); if (h && (!best || h.y > best.y)) best = h; }
    return best;
  }
  ceiling(x: number, z: number, yBottom: number, yTop: number): GroundHit | null {
    let best: GroundHit | null = null;
    for (const m of this.meshes) { const h = m.ceiling(x, z, yBottom, yTop); if (h && (!best || h.y < best.y)) best = h; }
    return best;
  }
  ray(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): RayHit | null {
    let best: RayHit | null = null;
    for (const m of this.meshes) { const h = m.ray(ox, oy, oz, dx, dy, dz, maxT); if (h && (!best || h.t < best.t)) best = h; }
    return best;
  }
  pushOut(c: THREE.Vector3, r: number, outN: THREE.Vector3): boolean {
    let hit = false;
    for (const m of this.meshes) if (m.pushOut(c, r, outN)) hit = true;
    return hit;
  }
}
