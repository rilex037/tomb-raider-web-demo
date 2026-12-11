import * as THREE from 'three';
import { PolyModel } from '@/modules/level/poly';
import { loadProject, largestPoly } from '@/modules/level/project';
import { normalizeLight, type LightDef, type LevelTransform } from '@/modules/level/lightsolve';
import type { SkyDef } from '@/modules/level/sky';
import { textureFromBytes } from '@/modules/level/runtime/textures';
import type { LevelContent } from '@/modules/level/runtime/content';

/** A level read from files, plus the things that belong to the game rather than the level geometry. */
export interface LoadedLevel {
  content: LevelContent;
  /** unvalidated trigger definitions from level.json (null = none saved) */
  events: unknown[] | null;
  /** saved tuning overrides */
  tuning: Record<string, unknown> | null;
  /** identifies the level (for per-level storage and recordings) */
  key: string;
  status: string;
}

type Sidecar = Record<string, unknown>;
const vec3 = (a: unknown): [number, number, number] | null => (Array.isArray(a) && a.length === 3 ? [a[0], a[1], a[2]] : null);

/**
 * Accepts a 3dcraft project .zip (optionally with a level.json saved from this editor next to it),
 * or a level.bin + level.json pair.
 */
export async function loadLevelFiles(files: File[]): Promise<LoadedLevel> {
  const zip = files.find((f) => /\.zip$/i.test(f.name));
  const bin = files.find((f) => /\.bin$/i.test(f.name));
  const json = files.find((f) => /\.json$/i.test(f.name));
  let sc: Sidecar | null = null;
  if (json) { try { sc = JSON.parse(await json.text()) as Sidecar; } catch { sc = null; } }

  let content: LevelContent, status: string;
  if (zip) ({ content, status } = await fromProject(zip, sc));
  else if (bin && json) ({ content, status } = await fromBinAndJson(bin, json, sc!));
  else throw new Error('load a 3dcraft project .zip, or level.bin + level.json together');

  const src = (zip ?? bin)!;
  return {
    content, status, key: `${src.name}:${src.size}`,
    events: sc && Array.isArray(sc.events) ? (sc.events as unknown[]) : null,
    tuning: sc && sc.tuning && typeof sc.tuning === 'object' ? (sc.tuning as Record<string, unknown>) : null,
  };
}

async function fromProject(zip: File, sc: Sidecar | null): Promise<{ content: LevelContent; status: string }> {
  const pd = await loadProject(await zip.arrayBuffer());
  const p = largestPoly(pd);
  if (p.scale <= 0) throw new Error(`"${p.name}" has a degenerate scale`);
  const materials = new Map<string, THREE.Texture>();
  for (const [name, m] of pd.materialData) materials.set(name, await textureFromBytes(m.data, m.ext));
  const xf: LevelTransform = { origin: p.pos.clone(), blockSize: p.scale };
  // the project's own lights are ignored: the rig is built in this editor (add them, or load saved level data)
  let lights: LightDef[] = [], ambient: number | null = null, spawn: THREE.Vector3 | null = null;
  // level data next to the zip (exported from this editor) brings lights / spawn / triggers with it
  if (sc) {
    if (Array.isArray(sc.lights) && (sc.lights as LightDef[]).length) lights = (sc.lights as unknown[]).map(normalizeLight);
    if (typeof sc.ambient === 'number') ambient = sc.ambient;
    const sp = vec3(sc.laraSpawn); if (sp) spawn = new THREE.Vector3(...sp);
  }
  return {
    content: { model: PolyModel.fromRecord(p.record), xf, materials, lights, ambient, sky: pd.sky, props: pd.models, images: pd.images, spawn },
    status: `loaded "${p.name}"${pd.polys.length > 1 ? ` (largest of ${pd.polys.length} block meshes)` : ''}` +
      ` · ${materials.size} materials · ${pd.models.length} props · ${pd.images.length} billboards` +
      (pd.lights.length ? ` · ${pd.lights.length} project lights ignored` : ''),
  };
}

async function fromBinAndJson(bin: File, json: File, sc: Sidecar): Promise<{ content: LevelContent; status: string }> {
  const origin = (sc.origin as number[] | undefined) ?? [0, 0, 0];
  const sp = vec3(sc.laraSpawn);   // saved spawn, if the sidecar has one
  return {
    content: {
      model: PolyModel.fromRecord(new Uint8Array(await bin.arrayBuffer())),
      xf: { origin: new THREE.Vector3(origin[0], origin[1], origin[2]), blockSize: (sc.blockScale as number | undefined) ?? 0.5 },
      materials: new Map(),
      lights: Array.isArray(sc.lights) ? (sc.lights as unknown[]).map(normalizeLight) : [],
      ambient: (sc.ambient as number | undefined) ?? null,
      sky: sc.sky && typeof sc.sky === 'object' ? (sc.sky as SkyDef) : null,
      props: [], images: [],
      spawn: sp ? new THREE.Vector3(...sp) : null,
    },
    status: `loaded ${bin.name} + ${json.name}`,
  };
}
