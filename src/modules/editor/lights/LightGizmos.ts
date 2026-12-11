import * as THREE from 'three';
import { spotDir, type LightDef } from '@/modules/level';
import { IconLayer, type IconItem } from '@/modules/editor/area/IconLayer';
import type { EditArea } from '@/modules/editor/area/EditArea';

const MAX_ICONS = 4000;     // nearest lights drawn at once
const MAX_CONES = 24;       // nearest spot cones drawn at once (plus the selected one)

/** Editor-only visuals of the light rig: an icon per light inside the edit area (on top of the level, like a level editor), a cone wireframe per nearby spot. */
export class LightGizmos {
  private icons: IconLayer;
  private cones: THREE.LineSegments;
  private shown = new Set<string>();
  visible = false;

  constructor(scene: THREE.Scene) {
    this.icons = new IconLayer(scene, 'bulb', 22);
    this.cones = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, depthTest: false }));
    this.cones.frustumCulled = false; this.cones.renderOrder = 999; this.cones.visible = false;
    scene.add(this.cones);
  }

  /** icons + cones for the lights inside `area` (cost ∝ light count for the scan, ∝ what is shown for the drawing) */
  sync(lights: LightDef[], selected: string | null, area: EditArea): void {
    this.icons.visible = this.visible; this.cones.visible = this.visible;
    if (!this.visible) return;
    const items: IconItem[] = [], near: Array<{ l: LightDef; d: number }> = [];
    const inf = area.infinite;
    for (const l of lights) {
      const d = inf ? 0 : area.dist2(l.pos[0], l.pos[1], l.pos[2]);
      if (!inf && d > area.r2 && l.id !== selected) continue;
      near.push({ l, d });
      if (inf && near.length >= MAX_ICONS && l.id !== selected) break;
    }
    if (near.length > MAX_ICONS) { near.sort((a, b) => a.d - b.d); near.length = MAX_ICONS; }
    this.shown.clear();
    for (const { l } of near) { items.push({ id: l.id, x: l.pos[0], y: l.pos[1], z: l.pos[2], r: l.hue[0], g: l.hue[1], b: l.hue[2] }); this.shown.add(l.id); }
    const sel = lights.find((l) => l.id === selected);
    if (sel && !this.shown.has(sel.id)) items.push({ id: sel.id, x: sel.pos[0], y: sel.pos[1], z: sel.pos[2], r: sel.hue[0], g: sel.hue[1], b: sel.hue[2] });
    this.icons.set(items, selected);

    const spots = near.filter((n) => n.l.type === 'spot' && n.l.id !== selected).sort((a, b) => a.d - b.d).slice(0, MAX_CONES).map((n) => n.l);
    if (sel && sel.type === 'spot') spots.push(sel);
    const pts: number[] = [], cols: number[] = [];
    for (const l of spots) coneLines(l, pts, cols);
    const g = this.cones.geometry;
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    g.computeBoundingSphere();
  }

  /** nothing to free per light any more: the icons are one layer */
  destroy(_id: string): void { /* shown set is rebuilt by sync() */ }
  destroyAll(): void { this.icons.set([], null); }

  /** the light icon under the pointer, or null */
  pick(ndcX: number, ndcY: number, camera: THREE.Camera, w: number, h: number): string | null { return this.visible ? this.icons.pick(ndcX, ndcY, camera, w, h) : null; }
}

function coneLines(l: LightDef, pts: number[], cols: number[]): void {
  const dir = spotDir(l, new THREE.Vector3());
  const up = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const t1 = new THREE.Vector3().crossVectors(dir, up).normalize();
  const t2 = new THREE.Vector3().crossVectors(dir, t1).normalize();
  const rr = Math.tan(THREE.MathUtils.degToRad(l.cone)) * l.range;
  const N = 16, o = new THREE.Vector3(l.pos[0], l.pos[1], l.pos[2]);
  const ring: THREE.Vector3[] = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    ring.push(t1.clone().multiplyScalar(Math.cos(a) * rr).add(t2.clone().multiplyScalar(Math.sin(a) * rr)).add(dir.clone().multiplyScalar(l.range)).add(o));
  }
  const push = (a: THREE.Vector3, b: THREE.Vector3) => { pts.push(a.x, a.y, a.z, b.x, b.y, b.z); cols.push(...l.hue, ...l.hue); };
  for (let i = 0; i < N; i++) { push(o, ring[i]); push(ring[i], ring[(i + 1) % N]); }
}
