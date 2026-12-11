import { normalizeLight, type LightDef, type SkyDef } from '@/modules/level';
import type { TriggerDef } from '@/modules/triggers';
import type { LookSettings } from '@/modules/look';

/**
 * Level data: everything set up in the editor for one level, as a single JSON file — the light rig, ambient, spawn,
 * triggers, Lara tuning, the look settings and the sky. "export level data" writes it, "load level data" applies it to
 * whatever level is loaded. The keys match the older level.json sidecar, so that file loads too.
 */
export interface LevelData {
  format: 'lara-level-data';
  version: 1;
  created: string;
  level: { key: string; blockScale: number; origin: number[] };
  lights: LightDef[];
  ambient: number;
  laraSpawn: [number, number, number];
  events: TriggerDef[];
  tuning: Record<string, unknown>;
  look: LookSettings;
  sky: SkyDef | null;
}

/** what a load found in a file; a missing key is undefined and leaves that part of the level alone */
export interface ParsedLevelData {
  lights?: LightDef[];
  ambient?: number;
  laraSpawn?: [number, number, number];
  events?: TriggerDef[];
  tuning?: Record<string, unknown>;
  look?: Partial<LookSettings>;
  sky?: SkyDef | null;
  levelKey?: string;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function buildLevelData(s: Omit<LevelData, 'format' | 'version' | 'created'>): LevelData {
  return {
    format: 'lara-level-data', version: 1, created: new Date().toISOString(),
    ...s,
    // a light a trigger switched off keeps its real intensity in `_off`: export the real one
    lights: s.lights.map((l) => {
      const c = clone(l) as LightDef & { _off?: number };
      if (c._off !== undefined) { c.intensity = c._off; delete c._off; }
      return c;
    }),
    events: clone(s.events), tuning: clone(s.tuning), look: { ...s.look }, sky: s.sky ? clone(s.sky) : null,
  };
}

const isVec3 = (a: unknown): a is [number, number, number] => Array.isArray(a) && a.length === 3 && a.every((n) => typeof n === 'number' && Number.isFinite(n));
const isObj = (o: unknown): o is Record<string, unknown> => typeof o === 'object' && o !== null && !Array.isArray(o);

/** read a level data file (or an old level.json sidecar); throws on something that is not one */
export function parseLevelData(raw: unknown): ParsedLevelData {
  if (!isObj(raw)) throw new Error('not a level data file');
  const known = ['lights', 'ambient', 'laraSpawn', 'events', 'tuning', 'look', 'sky'];
  if (raw.format !== undefined && raw.format !== 'lara-level-data') throw new Error(`not level data (format "${String(raw.format)}")`);
  if (!known.some((k) => k in raw)) throw new Error('not a level data file (nothing to load in it)');
  const out: ParsedLevelData = {};
  if (Array.isArray(raw.lights)) out.lights = raw.lights.filter(isObj).map(normalizeLight);
  if (typeof raw.ambient === 'number' && Number.isFinite(raw.ambient)) out.ambient = raw.ambient;
  if (isVec3(raw.laraSpawn)) out.laraSpawn = raw.laraSpawn;
  if (Array.isArray(raw.events)) out.events = raw.events.filter(isObj) as unknown as TriggerDef[];
  if (isObj(raw.tuning)) out.tuning = raw.tuning;
  if (isObj(raw.look)) out.look = raw.look as Partial<LookSettings>;
  if (raw.sky === null || isObj(raw.sky)) out.sky = raw.sky as SkyDef | null;
  if (isObj(raw.level) && typeof raw.level.key === 'string') out.levelKey = raw.level.key;
  return out;
}
