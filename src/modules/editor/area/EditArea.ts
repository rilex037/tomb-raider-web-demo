import * as THREE from 'three';

/**
 * The part of the world the editor is working in: a sphere around the editor camera. Everything that scales with the
 * object count — the outliner list, the in-world icons, the gizmos — is limited to it, for every kind of object
 * (lights, triggers, whatever comes next). Objects outside are still in the level and still play; the editor just does
 * not draw them or list them until you fly near.
 */
export class EditArea {
  readonly center = new THREE.Vector3();
  radius = 40;                       // metres; Infinity = the whole level
  /** bumps whenever the sphere moved or resized, so lists and icons know to redo themselves */
  version = 0;
  private listeners: Array<() => void> = [];

  get r2(): number { return this.radius * this.radius; }
  get infinite(): boolean { return !Number.isFinite(this.radius); }
  dist2(x: number, y: number, z: number): number { const dx = x - this.center.x, dy = y - this.center.y, dz = z - this.center.z; return dx * dx + dy * dy + dz * dz; }
  contains(x: number, y: number, z: number): boolean { return this.infinite || this.dist2(x, y, z) <= this.r2; }
  onChange(fn: () => void): void { this.listeners.push(fn); }

  /** follow the camera, but only once it has moved a fair way (no list rebuild per mouse-move) */
  follow(p: THREE.Vector3): void {
    const step = this.infinite ? Infinity : Math.max(1, this.radius * 0.08);
    if (this.center.distanceToSquared(p) < step * step && this.version > 0) return;
    this.center.copy(p); this.bump();
  }

  setRadius(r: number): void { if (r === this.radius) return; this.radius = r; this.bump(); }
  private bump(): void { this.version++; this.listeners.forEach((f) => f()); }
}
