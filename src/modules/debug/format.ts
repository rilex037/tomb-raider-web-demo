import type { LaraInput } from '@/modules/lara';

/** The lara-rec recording format. A file is the exact simulation input plus the state after every frame. */
export const COLS = ['dt', 'in', 'x', 'y', 'z', 'yaw', 'anim', 'frame', 'goal', 'hSpeed', 'vSpeed', 'gravity', 'health', 'camYaw'] as const;

const BITS: Array<keyof LaraInput> = ['up', 'down', 'left', 'right', 'walk', 'jump', 'action', 'roll', 'crouch', 'turnBoost'];
const ENABLED_BIT = 1 << BITS.length;

export function encodeInput(i: LaraInput, enabled: boolean): number {
  let v = enabled ? ENABLED_BIT : 0;
  BITS.forEach((k, n) => { if (i[k]) v |= 1 << n; });
  return v;
}
export function decodeInput(v: number, into: LaraInput): boolean {
  BITS.forEach((k, n) => { (into as unknown as Record<string, boolean>)[k] = (v & (1 << n)) !== 0; });
  return (v & ENABLED_BIT) !== 0;
}

export interface RecFile {
  format: 'lara-rec';
  version: 1;
  created: string;
  how: string;
  level: { key: string; blockScale: number; origin: number[] };
  flags: { god: boolean };
  tuning: unknown;
  lights: unknown;
  ambient: number;
  initial: Record<string, unknown>;       // LaraController.snapshot() at frame 0
  columns: readonly string[];             // meaning of every number in a frame row
  frames: number[][];                     // one row per rendered frame, state AFTER that frame's tick
  events: Array<{ f: number; type: string; e: unknown }>;   // hook bus, f = frame index
  calls: Array<{ f: number; fn: string; args: unknown[] }>; // warp / teleport / impulse / kill, applied before frame f's tick
  trace: Array<Record<string, unknown>>;  // grab / climb decisions: ledge probes, accepted or refused + why
  summary: { seconds: number; frames: number; states: Array<[number, string, string]>; traceCounts: Record<string, number> };
}

export const HOW = 'frames[i] = [dt, inputBits, x, y, z, yaw, anim, frame, goal, hSpeed, vSpeed, gravity, health, camYaw] AFTER tick i. ' +
  'inputBits: up1 down2 left4 right8 walk16 jump32 action64 roll128 crouch256 turnBoost512 controllerEnabled1024. ' +
  'Replay = restore(initial), then for each frame: apply calls[f], set input, lara.tick(dt). ' +
  'trace[].why explains every refused ledge / climb / hang (f = frame index, probes = floor samples across the wall top).';
