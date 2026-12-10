import { S } from '@/modules/lara/constants';
import { T } from '@/modules/lara/tuning';
import type { LaraController } from '@/modules/lara/LaraController';

/** enough room above her to stand (T.standHeight)? */
export function canStand(L: LaraController): boolean {
  const c = L.world?.ceiling(L.pos.x, L.pos.z, L.pos.y + 0.3, L.pos.y + 6);
  return !c || c.y - L.pos.y >= T.standHeight;
}

/**
 * The 'ceiling' ahead is the underside of a slab whose flat top is within reach: in TR's sector grid that column is a
 * wall up to the ledge (COLL_FRONT, grabbable), never COLL_TOP_FRONT. Mesh levels need the test spelled out.
 */
export function frontLedgeAbove(L: LaraController): boolean {
  const w = L.world; if (!w) return false;
  const r = L.ci.radius * S, fx = L.pos.x + Math.sin(L.ci.angle) * r, fz = L.pos.z + Math.cos(L.ci.angle) * r;
  const c = w.ceiling(fx, fz, L.pos.y, L.pos.y + 870 * S + 0.05);
  if (!c) return false;
  const top = w.floor(fx, fz, c.y + 1.6, c.y + 0.02);
  return !!top && top.ny > 0.7;
}
