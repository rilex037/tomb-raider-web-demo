import * as THREE from 'three';
import * as fs from 'node:fs';
import { CollisionWorld, PolyModel, buildLevelMesh, largestPoly, loadProject, triMeshFromLevelMesh } from '@/modules/level';
import { LaraController, WadData, type RigPort } from '@/modules/lara';

/** `fetch` for node: serves files out of public/ (the WAD loader uses it). */
export function installPublicFetch(root = 'public'): void {
  (globalThis as unknown as { fetch: unknown }).fetch = async (u: string) => {
    const b = fs.readFileSync(root + u);
    return {
      json: async () => JSON.parse(b.toString()),
      arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
    };
  };
}

/** collision world of a 3dcraft project zip, exactly as the game builds it */
export async function worldFromZip(zipPath: string): Promise<CollisionWorld> {
  const z = fs.readFileSync(zipPath);
  const pd = await loadProject(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer);
  const p = largestPoly(pd);
  const model = PolyModel.fromRecord(p.record);
  const lm = buildLevelMesh(model, { origin: p.pos.clone(), blockSize: p.scale }, new Map(), new THREE.Texture());
  const world = new CollisionWorld();
  world.meshes = [triMeshFromLevelMesh(lm)];
  return world;
}

/** a Lara with no graphics: the rig is a stub */
export async function headlessLara(world: CollisionWorld): Promise<LaraController> {
  const wad = await WadData.load('/models/lara_wad/');
  const rig: RigPort = { apply() { /* no graphics */ }, root: new THREE.Group() };
  return new LaraController({ rig, wad, world });
}
