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

type Snap = Record<string, string>;
const MAX_STEPS = 200;

export class History {
  private undoStack: Snap[] = [];
  private redoStack: Snap[] = [];
  private last: Snap = {};
  private gesture = 0;
  private pushedIn = -1;
  private busy = false;
  private listeners: Array<() => void> = [];

  /** `after(changedSources)` runs once after an undo / redo so the editor can refresh panels and re-solve */
  constructor(private sources: Record<string, StateSource>, private after: (changed: string[]) => void) {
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
    this.last = {}; this.last = this.capture();
    this.notify();
  }

  /** something may have changed: record it */
  commit(): void {
    if (this.busy) return;
    const now = this.capture();
    if (sameSnap(now, this.last)) return;
    if (this.gesture !== this.pushedIn) {
      this.undoStack.push(this.last);
      if (this.undoStack.length > MAX_STEPS) this.undoStack.shift();
      this.pushedIn = this.gesture;
    }
    this.redoStack = [];
    this.last = now;
    this.notify();
  }

  undo(): boolean {
    this.commit();                       // flush anything not recorded yet
    const to = this.undoStack.pop();
    if (!to) return false;
    this.redoStack.push(this.last);
    this.apply(to);
    return true;
  }

  redo(): boolean {
    const to = this.redoStack.pop();
    if (!to) return false;
    this.undoStack.push(this.last);
    this.apply(to);
    return true;
  }

  private apply(to: Snap): void {
    this.busy = true;
    const changed: string[] = [];
    try {
      for (const k of Object.keys(this.sources)) {
        if (to[k] === this.last[k]) continue;
        this.sources[k].restore(JSON.parse(to[k]));
        changed.push(k);
      }
      this.last = to;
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
