import type * as THREE from 'three';
import type { LaraController, LaraInput } from '@/modules/lara';
import { isTyping } from '@/modules/input';
import { Recorder, type RecordingContext } from '@/modules/debug/Recorder';
import { Ghost, type GhostDeps, type GhostRig } from '@/modules/debug/Ghost';
import type { RecFile } from '@/modules/debug/format';

export interface DebugSessionDeps extends GhostDeps {
  lara: LaraController;
  /** snapshot of the level / flags a recording is made against */
  context(): RecordingContext;
  levelKey(): string;
  /** keys R / P are ignored when this returns true */
  suspended?(): boolean;
  toast(text: string, secs?: number): void;
  status(text: string): void;
  /** light colour for the ghost at a point */
  lightAt(p: THREE.Vector3): [number, number, number];
}

/**
 * Record (R) and replay (P / ghost) of a run. Everything it knows about Lara comes from her public API,
 * her `tap` and her hook bus; Lara has no idea it exists.
 *
 * A recording is the exact simulation input plus the state after every frame, so the same file doubles as a
 * regression test: tools/headless replays it without graphics and fails on the first frame that differs.
 */
export class DebugSession {
  readonly recorder = new Recorder();
  /** ghosts[0] plays single replays; "play all" uses one ghost per recording */
  private ghosts: Ghost[] = [];
  /** play-all: the recordings being played, parallel to `ghosts` */
  private crowd: Array<{ name: string; rec: RecFile; ghost: Ghost; finished: boolean; diverged: boolean }> = [];
  private last: RecFile | null = null;

  constructor(private d: DebugSessionDeps) {
    this.ghosts.push(new Ghost(d));
    document.addEventListener('keydown', (e) => {
      if (isTyping(e) || e.repeat) return;
      if (e.code === 'KeyP' && this.last) this.startReplay(this.last);
      if (e.code === 'KeyR' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) this.toggleRecord();
    });
  }

  /** every ghost rig that is currently on screen (for fading and shading) */
  get ghostRigs(): GhostRig[] {
    const out: GhostRig[] = [];
    for (const g of this.ghosts) { const r = g.visibleRig; if (r) out.push(r); }
    return out;
  }

  /** a play-all run is going */
  get playingAll(): boolean { return this.crowd.length > 0; }

  /** call once per rendered frame after Lara ticked */
  frame(dt: number, input: LaraInput, enabled: boolean, camYaw: number): void {
    if (this.recorder.active) this.recorder.frame(dt, input, enabled, this.d.lara, camYaw);
  }

  /** advance the ghosts; call every frame */
  step(dt: number): void {
    if (this.crowd.length) { this.stepCrowd(dt); return; }
    const ghost = this.ghosts[0];
    if (!ghost.active) return;
    const done = ghost.step(dt);
    this.light(ghost);
    if (done) { this.d.toast(done.report(), 4); ghost.stop(); }
  }

  private light(ghost: Ghost): void {
    const rig = ghost.visibleRig, p = ghost.position;
    if (rig && p) for (const m of rig.materials) (m.uniforms.lightColor.value as THREE.Vector3).set(...this.d.lightAt(p));
  }

  private stepCrowd(dt: number): void {
    for (const c of this.crowd) {
      const done = c.ghost.step(dt);
      this.light(c.ghost);
      if (!done) continue;
      if (!c.finished) { c.finished = true; c.diverged = done.firstDiverge >= 0; }   // only the first run is judged
      if (this.crowd.some((o) => !o.finished)) c.ghost.start(c.rec);   // keep moving until the longest recording has finished once
    }
    if (this.crowd.some((c) => !c.finished)) return;
    const bad = this.crowd.filter((c) => c.diverged).map((c) => c.name);
    const msg = bad.length ? `all ${this.crowd.length} replays finished — DIVERGED: ${bad.join(', ')}` : `all ${this.crowd.length} replays finished — every one identical to its recording`;
    this.d.toast(msg, 5); this.d.status(msg);
    this.stopAll();
  }

  /** top-strip lines for the HUD */
  strip(): string[] {
    const lines: string[] = [];
    const r = this.recorder;
    if (r.active) lines.push(`● REC  ${r.seconds.toFixed(1)} s  ${r.frameCount} frames`);
    if (this.crowd.length) {
      const t = Math.max(...this.crowd.map((c) => c.ghost.active?.time ?? 0));
      const bad = this.crowd.filter((c) => c.diverged).length;
      lines.push(`▶ REPLAY ALL  ${this.crowd.filter((c) => c.finished).length} / ${this.crowd.length} done  ${t.toFixed(1)} s` + (bad ? `  ${bad} diverged` : ''));
    } else {
      const g = this.ghosts[0].active;
      if (g) lines.push(`▶ REPLAY  ${g.time.toFixed(1)} / ${g.duration.toFixed(1)} s  err ${g.err.toFixed(2)} m`);
    }
    return lines;
  }

  toggleRecord(): void {
    if (!this.recorder.active) {
      this.recorder.begin(this.d.lara, this.d.context());
      this.d.toast('recording — R to stop', 1.2);
      return;
    }
    const file = this.recorder.end();
    const name = `lara-rec-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
    download(name, JSON.stringify(file));
    this.last = file;
    this.startReplay(file);   // the ghost plays it straight away; P plays it again
    this.d.toast(`saved ${name} (${file.summary.frames} frames, ${file.summary.seconds.toFixed(1)} s) — replaying`, 2.5);
  }

  /** load a saved recording and play it */
  async loadFile(file: File): Promise<void> {
    try {
      const rec = JSON.parse(await file.text()) as RecFile;
      if (rec.format !== 'lara-rec' || !Array.isArray(rec.frames)) throw new Error('not a lara recording');
      this.last = rec;
      this.startReplay(rec);
    } catch (error) {
      this.d.status('load state failed: ' + (error as Error).message);
      console.error(error);
    }
  }

  /** play several recordings at once, each with its own ghost, all in real time; the level must be the one they were recorded on */
  playAll(recs: Array<{ name: string; rec: RecFile }>): void {
    this.stopAll();
    if (!recs.length) { this.d.status('play all: no recordings found'); return; }
    while (this.ghosts.length < recs.length) this.ghosts.push(new Ghost(this.d));
    this.crowd = recs.map(({ name, rec }, i) => {
      this.ghosts[i].start(rec);
      return { name, rec, ghost: this.ghosts[i], finished: false, diverged: false };
    });
    const key = this.d.levelKey();
    const other = recs.filter(({ rec }) => rec.level.key !== key).length;
    const msg = `playing ${recs.length} recordings at once` + (other ? ` — ${other} were recorded on another level than "${key}"` : '');
    this.d.status(msg); this.d.toast(msg, 3);
  }

  /** remove every ghost and end a play-all run */
  stopAll(): void {
    for (const g of this.ghosts) g.stop();
    this.crowd = [];
  }

  startReplay(rec: RecFile): void {
    this.stopAll();
    this.ghosts[0].start(rec);
    const key = this.d.levelKey();
    const msg = `replaying ${rec.summary?.frames ?? rec.frames.length} frames` + (rec.level.key === key ? '' : ` — recorded on "${rec.level.key}", this is "${key}"`);
    this.d.status(msg); this.d.toast(msg, 2.5);
  }
}

function download(name: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
