import type { PolyModel } from '@/modules/level/poly';
import type { LevelTransform } from '@/modules/level/lightsolve';

/**
 * Top of the first solid cell at (x,z) at or below `fromY`, read from the block grid (no mesh needed).
 * `headroom` skips floors whose air above is too low to stand in (spawns under overhangs land one floor lower).
 */
export function gridGroundTop(model: PolyModel, xf: LevelTransform, x: number, z: number, fromY = 2, headroom = 0): number {
  const { origin: o, blockSize: bs } = xf;
  const ix = Math.round((x - o.x) / bs), iz = Math.round((z - o.z) / bs);
  let first = null as number | null;   // first floor without headroom (fallback)
  for (let iy = Math.floor((fromY - o.y) / bs + 0.5); iy >= Math.round((-40 - o.y) / bs); iy--) {
    const top = o.y + (iy + 0.5) * bs;
    if (top > fromY || !model.solid(ix, iy, iz)) continue;
    if (first === null) first = top;
    if (headroom > 0) {
      let free = true;
      for (let hy = iy + 1; hy <= iy + Math.ceil(headroom / bs); hy++) {
        if (model.solid(ix, hy, iz)) { free = false; break; }
      }
      if (!free) continue;
    }
    return top;
  }
  return first ?? o.y;
}
