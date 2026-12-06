import * as THREE from 'three';

// Free-form editor camera (Unity / Blender / Unreal feel):
//   RMB + mouse   look around        RMB + W A S D Q E   fly (Shift = fast, Ctrl = slow)
//   MMB drag      pan                Alt + LMB drag      orbit the pivot
//   wheel         dolly toward the view centre (Shift = faster)
//   F             frame the selection / Lara (host callback)
// The camera is a plain yaw/pitch + position; orbit/pan are done by moving the position around
// a pivot, so nothing is ever locked to Lara.
export class EditorCamera {
  yaw = 0; pitch = 0;                       // pitch + = looking down
  pos = new THREE.Vector3();
  pivotDist = 6;
  private keys = new Set<string>();
  private mode: 'none' | 'look' | 'pan' | 'orbit' = 'none';
  private active = false;
  private speed = 6;                        // m/s, scroll while flying changes it
  getPivot: (() => THREE.Vector3 | null) | null = null;
  onFrame: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement, private cam: THREE.PerspectiveCamera) {
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      if (e.button === 2) this.mode = 'look';
      else if (e.button === 1) this.mode = 'pan';
      else if (e.button === 0 && e.altKey) this.mode = 'orbit';
      else return;
      e.preventDefault(); e.stopPropagation();
      try { canvas.setPointerCapture(e.pointerId); } catch { /* optional */ }
    }, true);
    canvas.addEventListener('pointermove', (e) => {
      if (!this.active || this.mode === 'none') return;
      const dx = e.movementX, dy = e.movementY;
      if (this.mode === 'look') { this.yaw -= dx * 0.003; this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.003, -1.5, 1.5); }
      else if (this.mode === 'pan') {
        const s = this.pivotDist * 0.0016;
        const r = this.right(), u = this.up();
        this.pos.addScaledVector(r, -dx * s).addScaledVector(u, dy * s);
      } else {
        const piv = this.pivot();
        this.yaw -= dx * 0.005; this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.005, -1.5, 1.5);
        this.pos.copy(piv).addScaledVector(this.forward(), -this.pivotDist);
      }
    });
    const end = () => { this.mode = 'none'; };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('wheel', (e) => {
      if (!this.active) return;
      e.preventDefault();
      if (this.mode === 'look') { this.speed = THREE.MathUtils.clamp(this.speed * (e.deltaY < 0 ? 1.25 : 0.8), 0.5, 80); return; }
      const step = Math.max(0.15, this.pivotDist * 0.12) * (e.shiftKey ? 3 : 1) * (e.deltaY < 0 ? 1 : -1);
      this.pos.addScaledVector(this.forward(), step);
      this.pivotDist = THREE.MathUtils.clamp(this.pivotDist - step, 0.5, 80);
    }, { passive: false });
    document.addEventListener('keydown', (e) => {
      if (!this.active) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      this.keys.add(e.code);
      if (e.code === 'KeyF' && !e.repeat) this.onFrame?.();
    });
    document.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  setActive(on: boolean): void { this.active = on; this.mode = 'none'; this.keys.clear(); }
  /** adopt the current camera transform (when entering the editor) */
  syncFromCamera(): void {
    this.pos.copy(this.cam.position);
    const d = this.cam.getWorldDirection(new THREE.Vector3());
    this.yaw = Math.atan2(d.x, d.z); this.pitch = Math.asin(-THREE.MathUtils.clamp(d.y, -1, 1));
  }
  /** look at `target` from a good distance (F) */
  frame(target: THREE.Vector3, dist = 5): void {
    this.pivotDist = dist;
    const f = this.forward();
    this.pos.copy(target).addScaledVector(f, -dist);
  }
  forward(): THREE.Vector3 { return new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), -Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch)); }
  right(): THREE.Vector3 { return new THREE.Vector3(-Math.cos(this.yaw), 0, Math.sin(this.yaw)); }
  up(): THREE.Vector3 { return new THREE.Vector3().crossVectors(this.right(), this.forward()).multiplyScalar(-1).normalize().setY(Math.abs(Math.cos(this.pitch))); }
  private pivot(): THREE.Vector3 { return this.pos.clone().addScaledVector(this.forward(), this.pivotDist); }

  update(dt: number): void {
    if (this.active && this.mode === 'look') {
      const k = this.keys;
      const v = new THREE.Vector3();
      const f = this.forward(), r = this.right();
      if (k.has('KeyW')) v.add(f); if (k.has('KeyS')) v.sub(f);
      if (k.has('KeyD')) v.add(r); if (k.has('KeyA')) v.sub(r);
      if (k.has('KeyE') || k.has('Space')) v.y += 1; if (k.has('KeyQ')) v.y -= 1;
      if (v.lengthSq() > 0) {
        const m = (k.has('ShiftLeft') || k.has('ShiftRight') ? 3 : 1) * (k.has('ControlLeft') ? 0.25 : 1);
        this.pos.addScaledVector(v.normalize(), this.speed * m * dt);
      }
    }
    this.cam.position.copy(this.pos);
    const f = this.forward();
    this.cam.lookAt(this.pos.x + f.x, this.pos.y + f.y, this.pos.z + f.z);
  }
}
