import * as THREE from 'three';
import { BinR } from '@/modules/level/bin';
import { readZip } from '@/modules/level/zip';
import type { LightDef } from '@/modules/level/lightsolve';
import { applyAtmo, defaultSky, type SkyDef } from '@/modules/level/sky';

// Opens a 3dcraft project zip (scene.bin + poly/N.bin + mats/…) and pulls out what the level
// runtime needs: block meshes with their transforms, the material albedos (diffuse textures)
// and the light rig. Layout mirrors SceneEngine.SaveProject / LoadProjectAsync exactly.
//
// What is taken:  kind 2 (block mesh) items  ->  level geometry
//                 kind 3 (light) items       ->  the light rig (same fields as the editor's)
//                 mats/<name>/a.<ext>        ->  diffuse textures (albedo as diffuse)
//                 kind 0 (model) items   ->  props: the .glb blob + its placement (pos / quat / scale + the
//                                            inner normalising node), rendered with the Lara object shader
//                 kind 1 (image) items   ->  billboards: the image blob (png) on a quad that turns to face the camera
//                                            around the vertical axis (trees …), alpha cut-out, never occluded
//                 kind 3 (light) items   ->  parsed, but the loader ignores them (the rig is built in this editor)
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
/** An image item: a billboard. World placement = T(pos) R(quat) S(scale) · T(innerPos) S(innerScale) of a 2 m tall quad. */
export interface ProjectImage {
  name: string;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scale: THREE.Vector3;
  innerPos: THREE.Vector3;
  innerScale: THREE.Vector3;
  file: string;                // blob/<hash>.png
  ext: string;
  data: Uint8Array;
}
export interface ProjectData {
  polys: ProjectPoly[];
  models: ProjectModel[];
  images: ProjectImage[];
  lights: LightDef[];
  materialData: Map<string, { ext: string; data: Uint8Array }>;  // material name -> albedo bytes
  materialNames: string[];
  sky: SkyDef;                                                   // global sun switch / time / exposure / fog + the sky preset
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
  const sky = defaultSky();
  const gb: boolean[] = []; for (let i = 0; i < 10; i++) gb.push(r.bool());
  const gf: number[] = []; for (let i = 0; i < 12; i++) gf.push(r.f32());
  sky.sunOn = gb[9];                                   // Wire Grid Shadow Snap Tess _ VolFog FxAa FxAo SunOn
  sky.exposure = gf[3]; sky.sunTime = gf[6];           // ShadowDist Ambient Env Exposure VolDensity Glow SunTime …
  { const amt = Math.min(1, Math.max(0, gf[4])); sky.haze = gb[6] && amt > 0.015 ? amt : 0; }
  r.u8(); r.u8(); r.u8();
  { const c = r.raw(3); sky.bg = [c[0] / 255, c[1] / 255, c[2] / 255]; }   // bg colour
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
  const images: ProjectImage[] = [];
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
      const mul = r.f32();                 // 3dcraft's HDR multiplier: always multiplied into the intensity, so folded in
      const intensity = r.f32() * mul;
      const range = r.f32();
      const cone = r.f32();
      const penumbra = r.f32();
      const beam = r.bool();
      const beamI = r.f32();
      lights.push({
        id: 'L' + (++lightSeq),
        type: spot ? 'spot' : 'point',
        pos: [pos.x, pos.y, pos.z],
        hue, intensity, range, cone, penumbra,
        yaw: 0, pitch: spot ? -90 : 0,           // spots default to pointing straight down
        shadows: true,                           // occluded by default (can be turned off per light in the editor)
        beam, beamI,
      });
    } else if (kind === 0 || kind === 1) {      // model / image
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
      const bytes = zip.get(file);
      const scale = new THREE.Vector3(sx, sy, sz);
      if (bytes && kind === 0 && /\.(glb|gltf)$/i.test(file)) {
        models.push({ name, pos, quat, scale, innerPos, innerScale, file, data: bytes });
      } else if (bytes && kind === 1 && /\.(png|jpe?g|webp)$/i.test(file)) {
        images.push({ name, pos, quat, scale, innerPos, innerScale, file, ext: file.slice(file.lastIndexOf('.') + 1).toLowerCase(), data: bytes });
      }
    }
  }

  // optional trailer written by newer 3dcraft builds: "ATM1", ocean switch, sky & water preset text. Not used here.
  if (!r.end) {
    const tag = r.str();
    if (tag === 'ATM1') { r.bool(); applyAtmo(sky, r.str()); }
    else throw new Error(`scene.bin has unknown trailing data "${tag}" — format mismatch`);
  }
  if (!r.end) throw new Error('scene.bin has trailing data — format mismatch');
  return { polys, models, images, lights, materialData, materialNames, sky };
}

/** The block mesh a project is played on: the one with the biggest record (for now the largest wins). */
export function largestPoly(pd: ProjectData): ProjectPoly {
  if (pd.polys.length === 0) throw new Error('no block meshes in this project');
  return pd.polys.reduce((a, b) => (b.record.length > a.record.length ? b : a));
}
