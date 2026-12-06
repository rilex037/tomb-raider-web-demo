import type { LaraInput } from '@/lara/controller';

// Keyboard + mouse. Default scheme is classic Tomb Raider "tank" controls:
//   W/↑ run · S/↓ back · A/D or ←/→ turn · Shift = Walk (hold; with A/D = side step; stops at edges)
//   Space jump · E / Left-mouse / Ctrl = Action (hold: grab ledges, climb) · X roll (or W+S) · C crouch
//   mouse = camera.   V toggles camera-relative mode (WASD moves toward where the camera looks).
export type InputMode = 'tank' | 'camera';

export class InputHandler {
  private keys = new Set<string>();
  private canvas: HTMLCanvasElement;
  private lmb = false;
  mouseDX = 0; mouseDY = 0; wheel = 0;
  pointerLocked = false;
  /** false while the editor owns the mouse / keyboard */
  lockEnabled = true;
  mode: InputMode = 'tank';
  private modeListeners: Array<(m: InputMode) => void> = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    document.addEventListener('keydown', (e) => {
      if (this.typing(e)) return;
      this.keys.add(e.code);
      if (this.lockEnabled && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ControlLeft'].includes(e.code)) e.preventDefault();
      if (e.code === 'KeyV' && !e.repeat && this.lockEnabled) {
        this.mode = this.mode === 'tank' ? 'camera' : 'tank';
        this.modeListeners.forEach((f) => f(this.mode));
      }
    });
    document.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.lmb = false; });
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      document.body.style.cursor = this.pointerLocked ? 'none' : 'auto';
    });
    document.addEventListener('mousemove', (e) => { if (this.pointerLocked && this.lockEnabled) { this.mouseDX += e.movementX; this.mouseDY += e.movementY; } });
    canvas.addEventListener('mousedown', (e) => { if (e.button === 0 && this.lockEnabled && this.pointerLocked) this.lmb = true; });
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.lmb = false; });
    canvas.addEventListener('click', () => { if (this.lockEnabled && !this.pointerLocked) canvas.requestPointerLock(); });
    canvas.addEventListener('wheel', (e) => { if (this.lockEnabled) { this.wheel += e.deltaY; e.preventDefault(); } }, { passive: false });
  }

  private typing(e: KeyboardEvent): boolean {
    const t = e.target as HTMLElement | null;
    return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  }

  onModeChange(f: (m: InputMode) => void): void { this.modeListeners.push(f); }
  down(code: string): boolean { return this.keys.has(code); }
  consumeMouse(): { dx: number; dy: number; wheel: number } {
    const r = { dx: this.mouseDX, dy: this.mouseDY, wheel: this.wheel };
    this.mouseDX = this.mouseDY = this.wheel = 0;
    return r;
  }
  clearKeys(): void { this.keys.clear(); this.lmb = false; }

  /** raw WASD / arrows as a camera-relative stick: x = right, y = forward */
  stick(): { x: number; y: number } {
    const k = this.keys;
    return {
      x: (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0),
      y: (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0),
    };
  }

  /** tank-mode input (camera mode is adapted by the App using stick()) */
  tank(): LaraInput {
    const k = this.keys;
    return {
      up: k.has('KeyW') || k.has('ArrowUp'),
      down: k.has('KeyS') || k.has('ArrowDown'),
      left: k.has('KeyA') || k.has('ArrowLeft'),
      right: k.has('KeyD') || k.has('ArrowRight'),
      walk: k.has('ShiftLeft') || k.has('ShiftRight'),
      jump: k.has('Space'),
      action: k.has('KeyE') || k.has('ControlLeft') || k.has('ControlRight') || this.lmb,
      roll: k.has('KeyX'),
      crouch: k.has('KeyC'),
    };
  }
}
