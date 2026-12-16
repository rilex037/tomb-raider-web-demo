import type * as THREE from 'three';
import { DEEP, S, U, WALL } from '@/modules/lara/constants';
import type { LaraController } from '@/modules/lara/LaraController';
import type { Probe } from '@/modules/lara/types';
import type { GroundHit } from '@/modules/lara/ports';

/** Floor / ceiling relative to Lara at (x,z), in TR units and TR signs (negative floor = floor is ABOVE her). */
export function probe(L: LaraController, x: number, z: number, height: number, wallFrom?: THREE.Vector3): { p: Probe; hit: GroundHit | null } {
  const w = L.world;
  if (!w) return { p: { floor: 0, ceil: -DEEP }, hit: null };
  const yTop = L.pos.y + height * S;
  const fl = w.floor(x, z, yTop, L.pos.y - 25);
  let floor: number, ceil: number;
  if (fl) {
    floor = (L.pos.y - fl.y) * U;
    const c = w.ceiling(x, z, Math.max(fl.y, L.pos.y) + 0.02, yTop + 25);
    ceil = c ? (yTop - c.y) * U : -DEEP;
  } else {
    // nothing under head height: a solid column (wall) or a bottomless hole
    let solid = false;
    if (wallFrom) {
      const dx = x - wallFrom.x, dz = z - wallFrom.z, l = Math.hypot(dx, dz) || 1;
      for (const hh of [0.5, 1.0]) {
        const r = w.ray(wallFrom.x, L.pos.y + hh, wallFrom.z, dx / l, 0, dz / l, l);
        if (r && Math.abs(r.ny) < 0.6) { solid = true; break; }
      }
    }
    floor = solid ? WALL : DEEP; ceil = solid ? WALL : -DEEP;
  }
  return { p: { floor, ceil }, hit: fl };
}
