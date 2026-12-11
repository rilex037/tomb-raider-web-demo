import * as THREE from 'three';
import type { PolyModel } from '@/modules/level/poly';

// Classic-TR light solve. Not a bake, no lightmaps: every surface corner gets one light value
// (RGB), polygon interiors just Gouraud-interpolate between corner values — the same math the
// 1996 engine ran, recomputed live whenever a light moves or a property changes.
//   * falloff is linear: full intensity at the bulb, zero at the radius ("the gradient")
//   * spots: inner cone full, fading to the outer cone (TR4 spot lights)
//   * overlapping lights do NOT pile up: they combine with `blend` (default max = the brightest one wins, so two
//     lights side by side never blow out); the level ambient is added on top, clamped to full bright
//   * occlusion is optional per light (the block grid makes a free voxel raycast); classic TR
//     had no shadows at all, so it defaults to off for imported lights
// Nothing here is a three.js light: the result is a vertex colour attribute, so the light
// count costs nothing at runtime.

export interface LightDef {
  id: string;
  type: 'point' | 'spot';
  pos: [number, number, number];   // world metres
  hue: [number, number, number];   // 0..1 colour
  intensity: number;
  range: number;                  // world metres, falloff reaches zero here
  cone: number;                   // degrees, outer cone (spots)
  penumbra: number;               // 0..1, inner cone = cone * (1 - penumbra)
  yaw: number;                    // degrees, spots (0 = -Z)
  pitch: number;                  // degrees, spots (-90 = straight down)
  shadows: boolean;               // occlude through the block grid
  beam: boolean;                  // visual-only (kept for round-trip)
  beamI: number;
}

export interface LevelTransform { origin: THREE.Vector3; blockSize: number; }

export type LightBlend = 'max' | 'screen' | 'add';

/** Combines the contributions of overlapping lights (no allocation: one instance is reused per solve). */
export class Accum {
  r = 0; g = 0; b = 0;
  private mode: LightBlend;
  constructor(mode: LightBlend) { this.mode = mode; this.reset(); }
  reset(): void { const z = this.mode === 'screen' ? 1 : 0; this.r = z; this.g = z; this.b = z; }
  add(r: number, g: number, b: number): void {
    if (this.mode === 'add') { this.r += r; this.g += g; this.b += b; return; }
    r = Math.min(1, r); g = Math.min(1, g); b = Math.min(1, b);
    if (this.mode === 'max') { if (r > this.r) this.r = r; if (g > this.g) this.g = g; if (b > this.b) this.b = b; }
    else { this.r *= 1 - r; this.g *= 1 - g; this.b *= 1 - b; }   // screen, kept as the running product of (1 - c)
  }
  /** ambient + combined lights, clamped to full bright */
  out(ambient: number, o: Float32Array | number[], i: number): void {
    const s = this.mode === 'screen';
    o[i] = Math.min(1, ambient + (s ? 1 - this.r : this.r));
    o[i + 1] = Math.min(1, ambient + (s ? 1 - this.g : this.g));
    o[i + 2] = Math.min(1, ambient + (s ? 1 - this.b : this.b));
  }
}

/**
 * Accepts a light from any source (project file, level.json, older saves) and returns a clean LightDef.
 * Older files carried an HDR multiplier `mul`; it was always just multiplied into the intensity, so it is folded in.
 */
export function normalizeLight(raw: unknown): LightDef {
  const o = { ...(raw as Record<string, unknown>) };
  const mul = typeof o.mul === 'number' && Number.isFinite(o.mul) ? o.mul : 1;
  delete o.mul;
  if (mul !== 1 && typeof o.intensity === 'number') o.intensity = +(o.intensity * mul).toFixed(4);
  return o as unknown as LightDef;
}

/** TR gradient falloff: full at 0, linear to zero at range. */
export function falloff(d: number, range: number): number {
  if (range <= 0 || d >= range) return 0;
  return Math.max(0, 1 - d / range);
}

/** Spot cone factor: 1 inside the inner cone, smooth 0 at the outer cone. */
export function coneFactor(dir: THREE.Vector3, toLight: THREE.Vector3, cone: number, penumbra: number): number {
  if (cone <= 0) return 0;
  const cosOuter = THREE.MathUtils.degToRad(cone);
  const inner = Math.max(1, cone * (1 - Math.min(0.95, Math.max(0, penumbra))));
  const cosInner = THREE.MathUtils.degToRad(inner);
  const c = dir.dot(toLight);
  const t = THREE.MathUtils.clamp((c - Math.cos(cosOuter)) / (Math.cos(cosInner) - Math.cos(cosOuter)), 0, 1);
  return t * t * (3 - 2 * t); // smoothstep
}

export function spotDir(l: LightDef, out: THREE.Vector3): THREE.Vector3 {
  const yaw = THREE.MathUtils.degToRad(l.yaw);
  const pitch = THREE.MathUtils.degToRad(l.pitch);
  return out.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).normalize();
}

/** Voxel DDA (Amanatides & Woo) through the block grid: is the segment corner->light blocked? */
export function occluded(model: PolyModel, corner: THREE.Vector3, light: THREE.Vector3): boolean {
  // blocks are centered on lattice points (cell k spans [k-0.5, k+0.5]); shift by +0.5 so the
  // DDA runs on a standard [k, k+1) grid, which is what its floor() stepping assumes
  const sx = corner.x + 0.5, sy = corner.y + 0.5, sz = corner.z + 0.5;
  const dx = light.x - corner.x, dy = light.y - corner.y, dz = light.z - corner.z;
  // nudge off the surface so the corner's own (solid) cell is not the first test
  const eps = 0.001;
  const x = sx + dx * eps, y = sy + dy * eps, z = sz + dz * eps;
  let cx = Math.floor(x), cy = Math.floor(y), cz = Math.floor(z);
  const lx = Math.floor(light.x + 0.5 - dx * eps), ly = Math.floor(light.y + 0.5 - dy * eps), lz = Math.floor(light.z + 0.5 - dz * eps);
  const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
  const tdx = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const tdy = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  const tdz = dz !== 0 ? Math.abs(1 / dz) : Infinity;
  let tmx = dx !== 0 ? ((stepX > 0 ? cx + 1 - x : x - cx) * tdx) : Infinity;
  let tmy = dy !== 0 ? ((stepY > 0 ? cy + 1 - y : y - cy) * tdy) : Infinity;
  let tmz = dz !== 0 ? ((stepZ > 0 ? cz + 1 - z : z - cz) * tdz) : Infinity;
  for (let i = 0; i < 4096; i++) {
    if (cx === lx && cy === ly && cz === lz) return false;   // reached the light's cell
    if (model.solid(cx, cy, cz)) return true;
    if (tmx < tmy && tmx < tmz) { cx += stepX; tmx += tdx; }
    else if (tmy < tmz) { cy += stepY; tmy += tdy; }
    else { cz += stepZ; tmz += tdz; }
    if (tmx > 1 && tmy > 1 && tmz > 1) return false;          // segment ended
  }
  return false;
}

/**
 * Solve every surface corner (returns colours, 3 floats per corner, block-unit corner list of
 * the PolyModel's regenerated data). Runs in world metres via the transform.
 */
export function solve(model: PolyModel, lights: LightDef[], ambient: number, xf: LevelTransform, blend: LightBlend = 'max'): Float32Array {
  const data = model.data;
  const out = new Float32Array(data.verts.length * 3);
  // block-unit light positions + precomputed direction cones
  const lb = lights.map((l) => {
    const p = new THREE.Vector3(l.pos[0], l.pos[1], l.pos[2]).sub(xf.origin).divideScalar(xf.blockSize);
    return { l, p, dir: l.type === 'spot' ? spotDir(l, new THREE.Vector3()) : null };
  });
  const toLight = new THREE.Vector3();
  const negDir = new THREE.Vector3();
  const acc = new Accum(blend);
  for (let i = 0; i < data.verts.length; i++) {
    const v = data.verts[i];
    acc.reset();
    for (const e of lb) {
      const l = e.l;
      const d = v.distanceTo(e.p);
      let f = falloff(d, l.range / xf.blockSize) * l.intensity;
      if (f <= 0) continue;
      if (e.dir) {
        toLight.copy(e.p).sub(v).normalize();
        f *= coneFactor(negDir.copy(e.dir).negate(), toLight, l.cone, l.penumbra);
        if (f <= 0) continue;
      }
      if (l.shadows && occluded(model, v, e.p)) continue;
      acc.add(f * l.hue[0], f * l.hue[1], f * l.hue[2]);
    }
    acc.out(ambient, out, i * 3);
  }
  return out;
}

/** Light at any world point (Lara, pickups, …): same maths as the vertex solve. With `occ`, lights that
 *  have `shadows` on are occluded through the block grid, tested from three points up the body
 *  (feet / chest / head) and averaged, so tunnels and shadowed corners darken her exactly like the
 *  level and a light edge fades over her instead of popping. `pos` = body centre, `half` = half height. */
export function lightAt(
  pos: THREE.Vector3, lights: LightDef[], ambient: number,
  occ?: { model: PolyModel; xf: LevelTransform; half: number },
  blend: LightBlend = 'max',
): [number, number, number] {
  const acc = new Accum(blend);
  const toLight = new THREE.Vector3(), dir = new THREE.Vector3();
  const pt = new THREE.Vector3(), lp = new THREE.Vector3();
  for (const l of lights) {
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
      lp.set(l.pos[0], l.pos[1], l.pos[2]).sub(occ.xf.origin).divideScalar(occ.xf.blockSize);
      let vis = 0;
      for (const k of [-0.85, 0, 0.85]) {
        pt.set(pos.x, pos.y + k * occ.half, pos.z).sub(occ.xf.origin).divideScalar(occ.xf.blockSize);
        if (!occluded(occ.model, pt, lp)) vis++;
      }
      f *= vis / 3;
      if (f <= 0) continue;
    }
    acc.add(f * l.hue[0], f * l.hue[1], f * l.hue[2]);
  }
  const o: [number, number, number] = [0, 0, 0];
  acc.out(ambient, o, 0);
  return o;
}
