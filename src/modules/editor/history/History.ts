/* eslint-disable @typescript-eslint/no-explicit-any */
// Global undo / redo for everything the editor can change.
//
// Snapshot based: every editable thing (lights, ambient, triggers, spawn, look settings, tuning) is a "source" that can
// capture itself as JSON and restore from it. commit() is called AFTER something changed; it captures all sources and,
// if anything differs from the last snapshot, pushes the previous one on the undo stack. Because it compares, calling it
// too often is harmless, which is why a few catch-all listeners (panel input / click, canvas pointer-up) back up the
// explicit calls and no action can slip past.
//
// One undo step = one gesture: all commits between two pointer-downs / key presses (a slider drag, a gizmo drag, a held
// arrow key, "shift+drag to clone" = create + move) merge into a single step.

export interface StateSource {
  capture(): unknown;
  restore(value: unknown): void;
}

/**
 * For big collections (100k lights) a whole-state snapshot per undo step would cost seconds and gigabytes. A patch source
 * instead reports WHAT changed since its last diff(), and the history stores only that. `merge` folds two patches of the
 * same gesture into one (a drag = many tiny patches, one undo step).
 */
export interface PatchSource<P> {
  /** what changed since the previous diff() (null = nothing); `hint` = the ids the caller knows it touched, which makes this cheap */
  diff(hint?: readonly string[]): P | null;
  apply(p: P, dir: 'undo' | 'redo'): void;
  merge(a: P, b: P): P;
}

type Snap = Record<string, string>;
type Patches = Record<string, unknown>;
interface Step { snap: Snap; patches: Patches; }
const MAX_STEPS = 200;
const LOOSE_GAP_MS = 120;   // catch-all commits run the (O(n)) patch diffs at most this often

export class History {
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];
  private last: Snap = {};
  private gesture = 0;
  private pushedIn = -1;
  private busy = false;
  private looseAt = 0;
  private listeners: Array<() => void> = [];

  /** `after(changedSources)` runs once after an undo / redo so the editor can refresh panels and re-solve */
  constructor(private sources: Record<string, StateSource>, private after: (changed: string[]) => void, private patchSources: Record<string, PatchSource<any>> = {}) {
    // a new gesture starts at every pointer-down and every fresh key press (key repeat stays in the same one)
    document.addEventListener('pointerdown', () => { this.gesture++; }, true);
    document.addEventListener('keydown', (e) => { if (!e.repeat) this.gesture++; }, true);
    this.last = this.capture();
  }

  /** the next commit starts a new undo step even without a click or key press (a file was loaded) */
  boundary(): void { this.gesture++; }

  get undoCount(): number { return this.undoStack.length; }
  get redoCount(): number { return this.redoStack.length; }
  onChange(fn: () => void): void { this.listeners.push(fn); }
  private notify(): void { this.listeners.forEach((f) => f()); }

  private capture(): Snap {
    const s: Snap = {};
    for (const k of Object.keys(this.sources)) {
      const json = JSON.stringify(this.sources[k].capture());
      s[k] = this.last[k] === json ? this.last[k] : json;   // unchanged sources share one string between all steps
    }
    return s;
  }

  /** forget the history and take the current state as the starting point (new level loaded) */
  reset(): void {
    this.undoStack = []; this.redoStack = []; this.pushedIn = -1;
    for (const k of Object.keys(this.patchSources)) (this.patchSources[k] as PatchSource<unknown>).diff();   // new baseline, patch dropped
    this.last = {}; this.last = this.capture();
    this.notify();
  }

  /**
   * something may have changed: record it. `hint` = ids of the objects the caller touched (cheap path for patch sources);
   * 'loose' = a catch-all listener (click / pointer-up) that only wants to be sure nothing slipped past.
   */
  commit(hint?: readonly string[] | 'loose'): void {
    if (this.busy) return;
    const now = this.capture();
    const patches: Patches = {};
    let any = !sameSnap(now, this.last);
    const t = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (hint !== 'loose' || t - this.looseAt >= LOOSE_GAP_MS) {
      if (hint === 'loose') this.looseAt = t;
      for (const k of Object.keys(this.patchSources)) {
        const p = (this.patchSources[k] as PatchSource<unknown>).diff(hint === 'loose' ? undefined : hint);
        if (p) { patches[k] = p; any = true; }
      }
    }
    if (!any) return;
    if (this.gesture !== this.pushedIn) {
      this.undoStack.push({ snap: this.last, patches });
      if (this.undoStack.length > MAX_STEPS) this.undoStack.shift();
      this.pushedIn = this.gesture;
    } else {
      const top = this.undoStack[this.undoStack.length - 1];
      if (top) for (const k of Object.keys(patches)) top.patches[k] = k in top.patches ? (this.patchSources[k] as PatchSource<unknown>).merge(top.patches[k], patches[k]) : patches[k];
    }
    this.redoStack = [];
    this.last = now;
    this.notify();
  }

  undo(): boolean {
    this.commit();                       // flush anything not recorded yet
    const step = this.undoStack.pop();
    if (!step) return false;
    this.redoStack.push({ snap: this.last, patches: step.patches });
    this.apply(step, 'undo');
    return true;
  }

  redo(): boolean {
    const step = this.redoStack.pop();
    if (!step) return false;
    this.undoStack.push({ snap: this.last, patches: step.patches });
    this.apply(step, 'redo');
    return true;
  }

  private apply(step: Step, dir: 'undo' | 'redo'): void {
    this.busy = true;
    const changed: string[] = [];
    try {
      for (const k of Object.keys(this.sources)) {
        if (step.snap[k] === this.last[k]) continue;
        this.sources[k].restore(JSON.parse(step.snap[k]));
        changed.push(k);
      }
      for (const k of Object.keys(step.patches)) { (this.patchSources[k] as PatchSource<unknown>).apply(step.patches[k], dir); changed.push(k); }
      this.last = step.snap;
      this.pushedIn = -1;
      this.after(changed);
    } finally { this.busy = false; }
    this.notify();
  }
}

function sameSnap(a: Snap, b: Snap): boolean {
  for (const k of Object.keys(a)) if (a[k] !== b[k]) return false;
  return true;
}
