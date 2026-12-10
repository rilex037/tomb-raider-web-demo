import * as THREE from 'three';
import { WadData } from '@/modules/lara';
import { loadTexture } from '@/modules/level';

/** Lara's animation database and texture atlas (converted from the TR4 WAD, see tools/wad). */
export async function loadLaraAssets(): Promise<{ wad: WadData; atlas: THREE.Texture }> {
  const wad = await WadData.load();
  const atlas = await loadTexture('/models/lara_wad/lara_tex.png');
  atlas.flipY = false; atlas.magFilter = THREE.NearestFilter; atlas.minFilter = THREE.NearestFilter; atlas.generateMipmaps = false; atlas.needsUpdate = true;
  return { wad, atlas };
}
