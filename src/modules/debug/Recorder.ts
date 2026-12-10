import type { LaraController, LaraInput } from '@/modules/lara';
import { COLS, HOW, encodeInput, type RecFile } from '@/modules/debug/format';

export interface RecordingContext {
  levelKey: string; blockScale: number; origin: number[]; god: boolean;
  tuning: unknown; lights: unknown; ambient: number;
}

const round5 = (v: number): number => Math.round(v * 1e5) / 1e5;

/**
 * Records a run. It only listens: Lara's hook bus (events) and Lara's tap ('call' for warp / teleport / impulse / kill,
 * 'trace' for grab / climb decisions). Lara knows nothing about it.
 */
export class Recorder {
  active = false;
  private t0 = 0;
  private d!: RecFile;
  private unsubscribe: Array<() => void> = [];

  begin(lara: LaraController, ctx: RecordingContext): void {
    this.active = true; this.t0 = performance.now();
    this.d = {
      format: 'lara-rec', version: 1, created: new Date().toISOString(), how: HOW,
      level: { key: ctx.levelKey, blockScale: ctx.blockScale, origin: ctx.origin },
      flags: { god: ctx.god }, tuning: ctx.tuning, lights: ctx.lights, ambient: ctx.ambient, initial: lara.snapshot(),
      columns: COLS, frames: [], events: [], calls: [], trace: [],
      summary: { seconds: 0, frames: 0, states: [], traceCounts: {} },
    };
    this.unsubscribe = [
      lara.hooks.on('*', ((type: string, e: unknown) => this.event(type, e)) as never),
      lara.tap.on<{ fn: string; args: unknown[] }>('call', (c) => this.call(c.fn, c.args)),
      lara.tap.on<Record<string, unknown>>('trace', (e) => this.traceEv(e)),
    ];
  }

  get frameCount(): number { return this.d ? this.d.frames.length : 0; }
  get seconds(): number { return this.active ? (performance.now() - this.t0) / 1000 : 0; }

  private event(type: string, e: unknown): void { if (this.active && this.d.events.length < 60000) this.d.events.push({ f: this.d.frames.length, type, e }); }
  private call(fn: string, args: unknown[]): void { if (this.active) this.d.calls.push({ f: this.d.frames.length, fn, args }); }
  private traceEv(e: Record<string, unknown>): void { if (this.active && this.d.trace.length < 30000) this.d.trace.push({ f: this.d.frames.length, ...e }); }

  /** call once per rendered frame, after Lara ticked */
  frame(dt: number, input: LaraInput, enabled: boolean, L: LaraController, camYaw: number): void {
    const r = round5;
    this.d.frames.push([dt, encodeInput(input, enabled), r(L.pos.x), r(L.pos.y), r(L.pos.z), r(L.yaw), L.anim, L.frame, L.goal, r(L.hSpeed), r(L.vSpeed), L.gravity ? 1 : 0, r(L.health), r(camYaw)]);
  }

  end(): RecFile {
    this.active = false;
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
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
