import type * as THREE from 'three';
import { D2R } from '@/modules/lara/constants';
import { T } from '@/modules/lara/tuning';
import type { LaraController } from '@/modules/lara/LaraController';
import type { Ledge } from '@/modules/lara/types';
import type { RayHit } from '@/modules/lara/ports';
import { traceSink } from '@/modules/lara/diagnostics/trace';

/**
 * Finds a climbable / hangable ledge ahead (TR floor-delta semantics: negative = ledge is above her).
 * `strict` (shimmy look-ahead): the ledge must really be under the hands.
 */
export function findLedge(
  L: LaraController, heading: number, heights: number[], reach: number, topMin: number, topMax: number,
  at: THREE.Vector3 = L.pos, strict = false,
): Ledge | null {
  const w = L.world; if (!w) return null;
  const fx = Math.sin(heading), fz = Math.cos(heading);

  // nearest wall hit over all probe heights (a hole at one height must not hide the wall at another);
  // steep or overhanging faces (anything the ledge test can not stand on, ~37° off vertical) count as wall
  // so slanted brickwork can be climbed like a vertical face
  let wall: RayHit | null = null;
  for (const h of heights) {
    const r = w.ray(at.x, at.y + h, at.z, fx, 0, fz, reach);
    if (r && Math.abs(r.ny) < 0.8 && (!wall || r.t < wall.t)) wall = r;
  }
  const tr = traceSink(L);
  const head = tr ? { at: [at.x, at.y, at.z], heading, heights, reach, topMin, topMax } : null;
  if (!wall) { tr?.({ t: 'ledge', why: 'no-wall', ...head }); return null; }
  const nl = Math.hypot(wall.nx, wall.nz) || 1, nx = wall.nx / nl, nz = wall.nz / nl;
  if (-(nx * fx + nz * fz) < Math.cos(40 * D2R)) { tr?.({ t: 'ledge', why: 'wall-angle', wall: [wall.x, wall.y, wall.z], n: [wall.nx, wall.ny, wall.nz], ...head }); return null; }

  // ledge top: sample across the wall (centre first) so a hole / window right in front doesn't veto the climb
  const tx = -nz, tz = nx, okCos = Math.cos(T.walkSlopeDeg * D2R) - 0.06;
  let top: { y: number; ny: number } | null = null, topSide: { y: number; ny: number } | null = null;
  const probes: unknown[] = [];
  for (const off of strict ? [0] : [0, 0.25, -0.25]) {   // hand width only: a ledge half a metre to the side is not under her hands
    const t = w.floor(wall.x - nx * 0.12 + tx * off, wall.z - nz * 0.12 + tz * off, topMax, topMin);
    if (tr) probes.push({ off, y: t ? t.y : null, ny: t ? t.ny : null });
    if (!t || t.ny < okCos || t.y < wall.y - 0.02) continue;
    if (off === 0) { top = t; break; }
    if (!topSide || t.y > topSide.y) topSide = t;
  }
  top = top ?? topSide;
  if (!top) { tr?.({ t: 'ledge', why: 'no-top', wall: [wall.x, wall.y, wall.z], n: [nx, nz], probes, ...head }); return null; }
  // the wall in front of her must end at this top: if it keeps going up at the centre, the 'ledge' found beside it is not reachable
  if (top === topSide && w.ray(wall.x - nx * 0.3, top.y + 0.12, wall.z - nz * 0.3, -nx, 0, -nz, 0.5)) {
    tr?.({ t: 'ledge', why: 'wall-above', wall: [wall.x, wall.y, wall.z], topY: top.y, probes, ...head }); return null;
  }
  const c = w.ceiling(wall.x - nx * 0.3, wall.z - nz * 0.3, top.y + 0.02, top.y + 6);
  const ex = wall.x - nx * 0.5, ez = wall.z - nz * 0.5;
  const eh = w.floor(ex, ez, top.y + 0.25, top.y - 0.25);
  const res: Ledge = { topY: top.y, wx: wall.x, wz: wall.z, nx, nz, headroom: c ? c.y - top.y : 99, dist: wall.t, ny: top.ny, endOk: !!eh && eh.ny >= 0.8 };
  tr?.({ t: 'ledge', why: 'found', wall: [wall.x, wall.y, wall.z], probes, ledge: res, ...head });
  return res;
}
