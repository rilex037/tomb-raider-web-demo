import type { LaraController, LaraInput } from '@/lara/controller';

// Gameplay recorder + replay, for precise debugging.
//
//   R            start / stop recording. Stopping downloads  lara-rec-<time>.json
//   load state   (editor panel) or  ?replay=<url>  — a ghost Lara re-plays the recording while you keep playing
//
// A recording is the exact simulation input: the full controller state at the start, then for every
// rendered frame the delta time and the pressed keys. The controller is deterministic (fixed 30 Hz ticks
// + collision), so feeding the same dt/inputs from the same start state reproduces the run. After every
// frame the resulting state is stored too, so a replay can tell where (and by how much) it diverges, e.g.
// after a code change. Also in the file: every hook event, external calls (warp / teleport / impulse /
// kill), and a trace of each grab / climb decision with the reason for every refusal.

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

const HOW = 'frames[i] = [dt, inputBits, x, y, z, yaw, anim, frame, goal, hSpeed, vSpeed, gravity, health, camYaw] AFTER tick i. ' +
  'inputBits: up1 down2 left4 right8 walk16 jump32 action64 roll128 crouch256 turnBoost512 controllerEnabled1024. ' +
  'Replay = restore(initial), then for each frame: apply calls[f], set input, lara.tick(dt). ' +
  'trace[].why explains every refused ledge / climb / hang (f = frame index, probes = floor samples across the wall top).';

export class Recorder {
  active = false;
  private t0 = 0;
  private d!: RecFile;

  begin(ctx: { levelKey: string; blockScale: number; origin: number[]; god: boolean; tuning: unknown; lights: unknown; ambient: number; initial: Record<string, unknown> }): void {
    this.active = true; this.t0 = performance.now();
    this.d = {
      format: 'lara-rec', version: 1, created: new Date().toISOString(), how: HOW,
      level: { key: ctx.levelKey, blockScale: ctx.blockScale, origin: ctx.origin },
      flags: { god: ctx.god }, tuning: ctx.tuning, lights: ctx.lights, ambient: ctx.ambient, initial: ctx.initial,
      columns: COLS, frames: [], events: [], calls: [], trace: [],
      summary: { seconds: 0, frames: 0, states: [], traceCounts: {} },
    };
  }
  get frameCount(): number { return this.d ? this.d.frames.length : 0; }
  get seconds(): number { return this.active ? (performance.now() - this.t0) / 1000 : 0; }

  event(type: string, e: unknown): void { if (this.active && this.d.events.length < 60000) this.d.events.push({ f: this.d.frames.length, type, e }); }
  call(fn: string, args: unknown[]): void { if (this.active) this.d.calls.push({ f: this.d.frames.length, fn, args }); }
  traceEv(e: Record<string, unknown>): void { if (this.active && this.d.trace.length < 30000) this.d.trace.push({ f: this.d.frames.length, ...e }); }

  frame(dt: number, input: LaraInput, enabled: boolean, L: LaraController, camYaw: number): void {
    const r = (v: number): number => Math.round(v * 1e5) / 1e5;
    this.d.frames.push([dt, encodeInput(input, enabled), r(L.pos.x), r(L.pos.y), r(L.pos.z), r(L.yaw), L.anim, L.frame, L.goal, r(L.hSpeed), r(L.vSpeed), L.gravity ? 1 : 0, r(L.health), r(camYaw)]);
  }

  end(): RecFile {
    this.active = false;
    const d = this.d;
    let sec = 0; for (const f of d.frames) sec += f[0];
    const counts: Record<string, number> = {};
    for (const t of d.trace) { const k = `${t.t}:${t.why}`; counts[k] = (counts[k] ?? 0) + 1; }
    d.summary = {
      seconds: Math.round(sec * 1000) / 1000, frames: d.frames.length,
      states: d.events.filter((e) => e.type === 'state').map((e) => [e.f, (e.e as { from: string }).from, (e.e as { to: string }).to] as [number, string, string]),
      traceCounts: counts,
    };
    return d;
  }
}

export class Replay {
  readonly rec: RecFile;
  private idx = 0;
  private clock = 0;
  private recClock = 0;
  private ci = 0;                 // next unapplied call
  firstDiverge = -1;
  maxErr = 0;
  readonly duration: number;
  done = false;

  constructor(rec: RecFile) {
    this.rec = rec;
    let s = 0; for (const f of rec.frames) s += f[0];
    this.duration = s;
  }
  get time(): number { return this.recClock; }
  get err(): number { return this.lastErr; }
  private lastErr = 0;

  /** advance the ghost by `dt` of real time: runs every recorded frame that has come due */
  step(dt: number, g: LaraController): void {
    this.clock += dt;
    const fr = this.rec.frames;
    while (this.idx < fr.length && this.recClock + fr[this.idx][0] <= this.clock + 1e-9) {
      const row = fr[this.idx];
      while (this.ci < this.rec.calls.length && this.rec.calls[this.ci].f <= this.idx) {
        const c = this.rec.calls[this.ci++];
        const a = c.args as Array<{ x: number; y: number; z: number } | number | undefined>;
        const v = (o: unknown): import('three').Vector3 => g.pos.clone().set((o as { x: number }).x, (o as { y: number }).y, (o as { z: number }).z);
        if (c.fn === 'warp') g.warp(v(a[0]), a[1] as number | undefined);
        else if (c.fn === 'teleport') g.teleport(v(a[0]), a[1] as number | undefined);
        else if (c.fn === 'impulse') g.impulse(a[0] as number, a[1] as number, a[2] as number | undefined);
        else if (c.fn === 'kill') g.kill(String(a[0] ?? 'trigger'));
      }
      g.enabled = decodeInput(row[1], g.input);
      g.tick(row[0]);
      if (this.rec.flags.god) g.health = 100;
      const e = Math.hypot(g.pos.x - row[2], g.pos.y - row[3], g.pos.z - row[4]);
      this.lastErr = e; if (e > this.maxErr) this.maxErr = e;
      if (this.firstDiverge < 0 && (e > 0.002 || g.anim !== row[6])) this.firstDiverge = this.idx;
      this.recClock += row[0]; this.idx++;
    }
    if (this.idx >= fr.length) this.done = true;
  }

  report(): string {
    if (this.firstDiverge < 0) return 'replay finished — identical to the recording';
    const t = this.rec.frames.slice(0, this.firstDiverge).reduce((s, f) => s + f[0], 0);
    return `replay finished — diverged at frame ${this.firstDiverge} (${t.toFixed(2)} s), max error ${this.maxErr.toFixed(2)} m`;
  }
}
