import * as THREE from 'three';
import { PolyModel } from '@/modules/level/poly';
import { gridGroundTop } from '@/modules/level/runtime/ground';
import type { LevelContent } from '@/modules/level/runtime/content';
import type { LevelTransform } from '@/modules/level/lightsolve';

/** The level you get with nothing loaded: a sealed 10×10 m room, 3 m tall, one warm ceiling light. */
export function defaultRoom(): LevelContent {
  const m = new PolyModel();
  const X0 = -10, X1 = 9, Z0 = -10, Z1 = 9; // interior cells (20×20 blocks = 10×10 m)
  const FLOOR = -1, CEIL = 6;               // interior is 3 m tall
  for (let x = X0 - 1; x <= X1 + 1; x++) {
    for (let z = Z0 - 1; z <= Z1 + 1; z++) {
      const edge = x < X0 || x > X1 || z < Z0 || z > Z1;
      m.addCell(x, FLOOR, z);
      m.addCell(x, CEIL, z);
      if (edge) for (let y = FLOOR; y <= CEIL; y++) m.addCell(x, y, z);
    }
  }
  m.uvTile = 0.3;   // 3dcraft tile param: 0.3 repeats per block = 0.3 per 0.5 m
  m.regen();
  const xf: LevelTransform = { origin: new THREE.Vector3(0, 0, 0), blockSize: 0.5 };
  return {
    model: m, xf, materials: new Map(),
    lights: [{
      id: 'L1', type: 'point', pos: [0, 2.6, 0], hue: [1.0, 0.86, 0.62], intensity: 1.8, range: 11,
      cone: 36, penumbra: 0.3, yaw: 0, pitch: -90, shadows: true, beam: false, beamI: 0.5,
    }],
    ambient: 0.15, sky: null, props: [], images: [],
    spawn: new THREE.Vector3(0, gridGroundTop(m, xf, 0, 0, 2, 1.65), 0),
  };
}
