import type * as THREE from 'three';
import type { PolyModel } from '@/modules/level/poly';
import type { LightDef, LevelTransform } from '@/modules/level/lightsolve';
import type { SkyDef } from '@/modules/level/sky';
import type { ProjectModel } from '@/modules/level/project';

/** Everything that makes up one playable level, whatever it was loaded from. */
export interface LevelContent {
  model: PolyModel;
  xf: LevelTransform;
  materials: Map<string, THREE.Texture>;
  lights: LightDef[];
  /** null = keep the current ambient */
  ambient: number | null;
  sky: SkyDef | null;
  props: ProjectModel[];
  /** null = find the floor at the origin */
  spawn: THREE.Vector3 | null;
}
