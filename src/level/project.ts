import * as THREE from 'three';
import { BinR } from './bin';
import { readZip } from './zip';
import type { LightDef } from './lightsolve';

// Opens a 3dcraft project zip (scene.bin + poly/N.bin + mats/…) and pulls out what the level
// runtime needs: block meshes with their transforms, the material albedos (diffuse textures)
// and the light rig. Layout mirrors SceneEngine.SaveProject / LoadProjectAsync exactly.
//
// What is taken:  kind 2 (block mesh) items  ->  level geometry
//                 kind 3 (light) items       ->  the light rig (same fields as the editor's)
//                 mats/<name>/a.<ext>        ->  diffuse textures (albedo as diffuse)
//                 kind 0 (model) items   ->  props: the .glb blob + its placement (pos / quat / scale + the
//                                            inner normalising node), rendered with the Lara object shader
// What is ignored: images, masks, env, camera, pose data — the Lara project is a
// consumer of the level geometry, not a 3dcraft replacement.

export interface ProjectPoly { name: string; record: Uint8Array; pos: THREE.Vector3; scale: number; }
/** A model item (.glb prop). World matrix = T(pos) R(quat) S(scale) · T(innerPos) S(innerScale). */
export interface ProjectModel {
  name: string;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scale: THREE.Vector3;
  innerPos: THREE.Vector3;     // 3dcraft's normalising node: puts the glb's feet at the origin, centred
  innerScale: THREE.Vector3;
  file: string;                // blob/<hash>.glb
  data: Uint8Array;
}
export interface ProjectData {
  polys: ProjectPoly[];
  models: ProjectModel[];
  lights: LightDef[];
  materialData: Map<string, { ext: string; data: Uint8Array }>;  // material name -> albedo bytes
  materialNames: string[];
}

let lightSeq = 0;

export async function loadProject(data: ArrayBuffer): Promise<ProjectData> {
  const zip = await readZip(data);
  const sb = zip.get('scene.bin');
  if (!sb) throw new Error('not a 3dcraft project (no scene.bin)');
  const r = new BinR(sb);
  const magic = new TextDecoder('ascii').decode(r.raw(4));
  if (magic !== '3DCS') throw new Error('not a 3dcraft project');
  const fmt = r.u8();
  if (fmt !== 3) throw new Error(`project format ${fmt} is not supported (expected 3)`);
  r.str(); // version it was made with

  // globals: 10 bools, 12 f32, shadowQ + units + tool, bg colour, camera pos+target, shot, env name
  for (let i = 0; i < 10; i++) r.bool();
  for (let i = 0; i < 12; i++) r.f32();
  r.u8(); r.u8(); r.u8();
  r.raw(3);            // bg colour
  r.raw(3 * 4 * 2);    // camera pos + target
  if (r.bool()) r.raw((2 * 3 + 3) * 4);  // shot camera
  r.str();              // env name

  // materials: name + 4 channel extensions (data lives at mats/<name>/<chan>.<ext>, chan order "ahrn")
  const materialData = new Map<string, { ext: string; data: Uint8Array }>();
  const materialNames: string[] = [];
  {
    const n = r.int();
    for (let i = 0; i < n; i++) {
      const name = r.str();
      for (let c = 0; c < 4; c++) {
        const ext = r.str();
        if (c === 0 && ext.length > 0) {  // albedo
          const bytes = zip.get(`mats/${name}/a.${ext}`);
          if (bytes) { materialData.set(name, { ext, data: bytes }); materialNames.push(name); }
        }
      }
    }
  }
  // masks + active material/mask names
  { const n = r.int(); for (let i = 0; i < n; i++) { r.str(); r.str(); } }
  r.str(); r.str();

  // objects, in outliner order
  const polys: ProjectPoly[] = [];
  const models: ProjectModel[] = [];
  const lights: LightDef[] = [];
  const total = r.int();
  for (let n = 0; n < total; n++) {
    const kind = r.u8();
    const name = r.str();
    const pos = new THREE.Vector3(r.f32(), r.f32(), r.f32());
    const quat = new THREE.Quaternion(r.f32(), r.f32(), r.f32(), r.f32());
    const sx = r.f32(), sy = r.f32(), sz = r.f32(); // scale
    r.u8();                                        // flags
    r.str();                                      // mode

    if (kind === 2) {                            // block mesh
      const idx = r.int();
      const bytes = zip.get(`poly/${idx}.bin`);
      // uniform scale assumed (a block grid is never squashed); translation + uniform scale is
      // the only transform a level needs, everything else warns and falls back
      const scale = (Math.abs(sx) + Math.abs(sy) + Math.abs(sz)) / 3;
      if (bytes) polys.push({ name, record: bytes, pos, scale });
    } else if (kind === 3) {                     // light
      const spot = r.u8() === 1;
      const hue: [number, number, number] = [r.u8() / 255, r.u8() / 255, r.u8() / 255];
      const mul = r.f32();
      const intensity = r.f32();
      const range = r.f32();
      const cone = r.f32();
      const penumbra = r.f32();
      const beam = r.bool();
      const beamI = r.f32();
      lights.push({
        id: 'L' + (++lightSeq),
        type: spot ? 'spot' : 'point',
        pos: [pos.x, pos.y, pos.z],
        hue, mul, intensity, range, cone, penumbra,
        yaw: 0, pitch: spot ? -90 : 0,           // spots default to pointing straight down
        shadows: false,                          // lights authored in 3dcraft start occlusion-free (classic TR look)
        beam, beamI,
      });
    } else if (kind === 0 || kind === 1) {      // model / image: skip the payload
      const innerPos = new THREE.Vector3(r.f32(), r.f32(), r.f32());
      const innerScale = new THREE.Vector3(r.f32(), r.f32(), r.f32());
      if (kind === 1) r.str();                   // image name
      const file = r.str();                      // blob file name
      r.f32(); r.f32();                          // roughness, emission
      const nPose = r.int();
      for (let i = 0; i < nPose; i++) {
        r.str();
        const nV = r.int();
        for (let j = 0; j < nV; j++) r.f32();
      }
      const bytes = kind === 0 ? zip.get(file) : undefined;
      if (bytes && /\.(glb|gltf)$/i.test(file)) {
        models.push({ name, pos, quat, scale: new THREE.Vector3(sx, sy, sz), innerPos, innerScale, file, data: bytes });
      }
    }
  }

  if (!r.end) throw new Error('scene.bin has trailing data — format mismatch');
  return { polys, models, lights, materialData, materialNames };
}
