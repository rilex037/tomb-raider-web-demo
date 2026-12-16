import type * as THREE from 'three';
import type { PolyModel } from '@/modules/level/poly';
import type { LightDef, LevelTransform } from '@/modules/level/lightsolve';
import type { SkyDef } from '@/modules/level/sky';
import type { ProjectImage, ProjectModel } from '@/modules/level/project';
import type { Tr3Level } from '@/modules/level/tr/parseTr3';

/** Everything that makes up one playable level, whatever it was loaded from. */
export interface LevelContent {
  model: PolyModel;
  xf: LevelTransform;
  /** additional block meshes from a multi-poly project (primary remains `model`/`xf`) */
  extraModels?: Array<{ model: PolyModel; xf: LevelTransform }>;
  /** native classic Tomb Raider level data (bypasses PolyModel/LightField when present) */
  tr?: Tr3Level;
  materials: Map<string, THREE.Texture>;
  lights: LightDef[];
  /** null = keep the current ambient */
  ambient: number | null;
  sky: SkyDef | null;
  props: ProjectModel[];
  /** image items: camera-facing billboards (trees …) */
  images: ProjectImage[];
  /** null = find the floor at the origin */
  spawn: THREE.Vector3 | null;
}
