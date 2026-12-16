import type * as THREE from 'three';
import type { TriMesh, GroundHit, RayHit } from '@/modules/level/collision/TriMesh';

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
  pushOut(c: THREE.Vector3, r: number, outN: THREE.Vector3, maxFloorNy?: number): boolean {
    let hit = false;
    for (const m of this.meshes) if (m.pushOut(c, r, outN, maxFloorNy)) hit = true;
    return hit;
  }
}
