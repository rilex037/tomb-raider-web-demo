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
  private ghost: Ghost;
  private last: RecFile | null = null;

  constructor(private d: DebugSessionDeps) {
    this.ghost = new Ghost(d);
    document.addEventListener('keydown', (e) => {
      if (isTyping(e) || e.repeat) return;
      if (e.code === 'KeyP' && this.last) this.startReplay(this.last);
      if (e.code === 'KeyR' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) this.toggleRecord();
    });
  }

  get ghostRig(): GhostRig | null { return this.ghost.visibleRig; }

  /** call once per rendered frame after Lara ticked */
  frame(dt: number, input: LaraInput, enabled: boolean, camYaw: number): void {
    if (this.recorder.active) this.recorder.frame(dt, input, enabled, this.d.lara, camYaw);
  }

  /** advance the ghost; call every frame */
  step(dt: number): void {
    if (!this.ghost.active) return;
    const done = this.ghost.step(dt);
    const p = this.ghost.position!;
    const rig = this.ghost.visibleRig;
    if (rig) for (const m of rig.materials) (m.uniforms.lightColor.value as THREE.Vector3).set(...this.d.lightAt(p));
    if (done) { this.d.toast(done.report(), 4); this.ghost.stop(); }
  }

  /** top-strip lines for the HUD */
  strip(): string[] {
    const lines: string[] = [];
    const r = this.recorder;
    if (r.active) lines.push(`● REC  ${r.seconds.toFixed(1)} s  ${r.frameCount} frames`);
    const g = this.ghost.active;
    if (g) lines.push(`▶ REPLAY  ${g.time.toFixed(1)} / ${g.duration.toFixed(1)} s  err ${g.err.toFixed(2)} m`);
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

  startReplay(rec: RecFile): void {
    this.ghost.start(rec);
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
