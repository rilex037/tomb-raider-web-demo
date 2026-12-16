import * as THREE from 'three';
import { PolyModel } from '@/modules/level/poly';
import { loadProject, largestPoly } from '@/modules/level/project';
import { normalizeLight, type LightDef, type LevelTransform } from '@/modules/level/lightsolve';
import { defaultSky, type SkyDef } from '@/modules/level/sky';
import { readZip } from '@/modules/level/zip';
import { parseTr3 } from '@/modules/level/tr/parseTr3';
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

interface TrManifest {
  format?: string;
  engine?: string;
  file?: string;
  ambient?: number;
  sky?: SkyDef | null;
  laraSpawn?: [number, number, number];
}

/**
 * Accepts a 3dcraft project .zip (optionally with a level.json saved from this editor next to it),
 * a classic TR3 .zip (with tr-level.json or *.tr2), a raw .tr2 file, or a level.bin + level.json pair.
 */
export async function loadLevelFiles(files: File[]): Promise<LoadedLevel> {
  const zip = files.find((f) => /\.zip$/i.test(f.name));
  const tr2 = files.find((f) => /\.tr2$/i.test(f.name));
  const bin = files.find((f) => /\.bin$/i.test(f.name));
  const json = files.find((f) => /\.json$/i.test(f.name));
  let sc: Sidecar | null = null;
  if (json) { try { sc = JSON.parse(await json.text()) as Sidecar; } catch { sc = null; } }

  let content: LevelContent, status: string;
  if (tr2) ({ content, status } = await fromTrBuffer(tr2.name, await tr2.arrayBuffer(), null, sc));
  else if (zip) ({ content, status } = await fromZip(zip, sc));
  else if (bin && json) ({ content, status } = await fromBinAndJson(bin, json, sc!));
  else throw new Error('load a 3dcraft / TR3 .zip, a .tr2 file, or level.bin + level.json together');

  const src = (tr2 ?? zip ?? bin)!;
  return {
    content, status, key: `${src.name}:${src.size}`,
    events: sc && Array.isArray(sc.events) ? (sc.events as unknown[]) : null,
    tuning: sc && sc.tuning && typeof sc.tuning === 'object' ? (sc.tuning as Record<string, unknown>) : null,
  };
}

async function fromZip(zip: File, sc: Sidecar | null): Promise<{ content: LevelContent; status: string }> {
  const buf = await zip.arrayBuffer();
  const entries = await readZip(buf);

  // Check for classic TR manifest (tr-level.json) or raw *.tr2 inside the zip
  let manifest: TrManifest | null = null;
  for (const [name, bytes] of entries) {
    if (/(^|\/)tr-level\.json$/i.test(name)) {
      try { manifest = JSON.parse(new TextDecoder().decode(bytes)) as TrManifest; } catch { manifest = null; }
      break;
    }
  }
  const targetFile = manifest?.file;
  let trName: string | null = null;
  let trBytes: Uint8Array | null = null;
  if (manifest?.format === 'tr-classic' || targetFile) {
    for (const [name, bytes] of entries) {
      if ((targetFile && (name === targetFile || name.endsWith('/' + targetFile))) || (!targetFile && /\.tr2$/i.test(name))) {
        trName = name;
        trBytes = bytes;
        break;
      }
    }
  } else {
    for (const [name, bytes] of entries) {
      if (/\.tr2$/i.test(name)) { trName = name; trBytes = bytes; break; }
    }
  }

  if (trBytes && trName) {
    const ab = trBytes.buffer.slice(trBytes.byteOffset, trBytes.byteOffset + trBytes.byteLength) as ArrayBuffer;
    return fromTrBuffer(trName, ab, manifest, sc);
  }

  return fromProject(buf, sc);
}

async function fromTrBuffer(
  name: string,
  buf: ArrayBuffer,
  manifest: TrManifest | null,
  sc: Sidecar | null,
): Promise<{ content: LevelContent; status: string }> {
  const tr = parseTr3(buf);
  let lights = tr.lights;
  let ambient: number | null = typeof manifest?.ambient === 'number' ? manifest.ambient : 0.15;
  let sky: SkyDef | null = manifest?.sky !== undefined ? manifest.sky : defaultSky();
  let spawn: THREE.Vector3 | null = tr.laraSpawn
    ? new THREE.Vector3(tr.laraSpawn[0], tr.laraSpawn[1], tr.laraSpawn[2])
    : null;
  if (manifest?.laraSpawn) spawn = new THREE.Vector3(...manifest.laraSpawn);
  if (sc) {
    if (Array.isArray(sc.lights) && (sc.lights as LightDef[]).length) lights = (sc.lights as unknown[]).map(normalizeLight);
    if (typeof sc.ambient === 'number') ambient = sc.ambient;
    if (sc.sky && typeof sc.sky === 'object') sky = sc.sky as SkyDef;
    const sp = vec3(sc.laraSpawn); if (sp) spawn = new THREE.Vector3(...sp);
  }

  return {
    content: {
      model: new PolyModel(),
      xf: { origin: new THREE.Vector3(0, 0, 0), blockSize: 0.5 },
      tr,
      materials: new Map(),
      lights,
      ambient,
      sky,
      props: [],
      images: [],
      spawn,
    },
    status: `loaded TR3 "${name}" · ${tr.rooms.length} rooms · ${tr.objectTextures.length} textures · ${tr.items.length} items · ${tr.lights.length} lights`,
  };
}

async function fromProject(buf: ArrayBuffer, sc: Sidecar | null): Promise<{ content: LevelContent; status: string }> {
  const pd = await loadProject(buf);
  const p = largestPoly(pd);
  if (p.scale <= 0) throw new Error(`"${p.name}" has a degenerate scale`);
  const materials = new Map<string, THREE.Texture>();
  for (const [name, m] of pd.materialData) materials.set(name, await textureFromBytes(m.data, m.ext));
  const xf: LevelTransform = { origin: p.pos.clone(), blockSize: p.scale };
  const extraModels = pd.polys
    .filter((q) => q !== p && q.scale > 0)
    .map((q) => ({ model: PolyModel.fromRecord(q.record), xf: { origin: q.pos.clone(), blockSize: q.scale } }));
  // the project's own lights are ignored: the rig is built in this editor (add them, or load saved level data)
  let lights: LightDef[] = [], ambient: number | null = null, spawn: THREE.Vector3 | null = null;
  // level data next to the zip (exported from this editor) brings lights / spawn / triggers with it
  if (sc) {
    if (Array.isArray(sc.lights) && (sc.lights as LightDef[]).length) lights = (sc.lights as unknown[]).map(normalizeLight);
    if (typeof sc.ambient === 'number') ambient = sc.ambient;
    const sp = vec3(sc.laraSpawn); if (sp) spawn = new THREE.Vector3(...sp);
  }
  return {
    content: { model: PolyModel.fromRecord(p.record), xf, extraModels, materials, lights, ambient, sky: pd.sky, props: pd.models, images: pd.images, spawn },
    status: `loaded "${p.name}"${pd.polys.length > 1 ? ` (+${pd.polys.length - 1} more block meshes)` : ''}` +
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
