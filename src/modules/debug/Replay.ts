import * as THREE from 'three';
import type { LaraController } from '@/modules/lara';
import { decodeInput, type RecFile } from '@/modules/debug/format';

/** A frame counts as diverged when position is off by more than this (m) or the animation differs. */
export const DIVERGE_EPS = 0.002;

/**
 * Feeds a recording into a controller. Real-time (`step`, for the ghost) or frame by frame (`advance`, for tests).
 */
export class Replay {
  readonly duration: number;
  firstDiverge = -1;
  maxErr = 0;
  done = false;
  private idx = 0;
  private clock = 0;
  private recClock = 0;
  private nextCall = 0;
  private lastErr = 0;

  constructor(readonly rec: RecFile) {
    let s = 0; for (const f of rec.frames) s += f[0];
    this.duration = s;
    this.done = rec.frames.length === 0;
  }
  get time(): number { return this.recClock; }
  get err(): number { return this.lastErr; }
  get frameIndex(): number { return this.idx; }

  /** run the next recorded frame on `g` */
  advance(g: LaraController): void {
    const row = this.rec.frames[this.idx];
    this.applyCalls(g);
    g.enabled = decodeInput(row[1], g.input);
    g.tick(row[0]);
    if (this.rec.flags.god) g.health = 100;
    const e = Math.hypot(g.pos.x - row[2], g.pos.y - row[3], g.pos.z - row[4]);
    this.lastErr = e; if (e > this.maxErr) this.maxErr = e;
    if (this.firstDiverge < 0 && (e > DIVERGE_EPS || g.anim !== row[6])) this.firstDiverge = this.idx;
    this.recClock += row[0]; this.idx++;
    if (this.idx >= this.rec.frames.length) this.done = true;
  }

  /** advance the ghost by `dt` of real time: runs every recorded frame that has come due */
  step(dt: number, g: LaraController): void {
    this.clock += dt;
    const fr = this.rec.frames;
    while (this.idx < fr.length && this.recClock + fr[this.idx][0] <= this.clock + 1e-9) this.advance(g);
  }

  report(): string {
    if (this.firstDiverge < 0) return 'replay finished — identical to the recording';
    const t = this.rec.frames.slice(0, this.firstDiverge).reduce((s, f) => s + f[0], 0);
    return `replay finished — diverged at frame ${this.firstDiverge} (${t.toFixed(2)} s), max error ${this.maxErr.toFixed(2)} m`;
  }

  /** external calls (warp / teleport / impulse / kill) recorded before this frame */
  private applyCalls(g: LaraController): void {
    const calls = this.rec.calls;
    while (this.nextCall < calls.length && calls[this.nextCall].f <= this.idx) {
      const c = calls[this.nextCall++];
      const a = c.args as Array<{ x: number; y: number; z: number } | number | undefined>;
      const v = (o: unknown): THREE.Vector3 => new THREE.Vector3((o as { x: number }).x, (o as { y: number }).y, (o as { z: number }).z);
      if (c.fn === 'warp') g.warp(v(a[0]), a[1] as number | undefined);
      else if (c.fn === 'teleport') g.teleport(v(a[0]), a[1] as number | undefined);
      else if (c.fn === 'impulse') g.impulse(a[0] as number, a[1] as number, a[2] as number | undefined);
      else if (c.fn === 'kill') g.kill(String(a[0] ?? 'trigger'));
    }
  }
}

/** headless: run a whole recording on a controller that is already standing in the right level */
export function runRecording(rec: RecFile, g: LaraController, onFrame?: (i: number, row: number[]) => void): Replay {
  g.restore(rec.initial);
  const r = new Replay(rec);
  while (!r.done) { const i = r.frameIndex; r.advance(g); onFrame?.(i, rec.frames[i]); }
  return r;
}
