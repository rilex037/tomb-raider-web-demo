import type * as THREE from 'three';
import type { LevelMesh } from '@/modules/level/levelmesh';
import { TriMesh } from '@/modules/level/collision/TriMesh';

/** Collision = the rendered triangles of the level mesh. */
export function triMeshFromLevelMesh(lm: LevelMesh): TriMesh {
  const g = lm.parts[0].mesh.geometry;
  return new TriMesh((g.getAttribute('position') as THREE.BufferAttribute).array, g.getIndex()!.array);
}
