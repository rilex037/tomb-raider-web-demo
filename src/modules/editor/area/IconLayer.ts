import * as THREE from 'three';

export interface IconItem { id: string; x: number; y: number; z: number; r: number; g: number; b: number; }
export type Glyph = 'bulb' | 'trigger';

const VERT = `
attribute vec3 color; attribute float sel;
varying vec3 vCol; varying float vSel;
uniform float uSize;
void main(){
  vCol = color; vSel = sel;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * (1.0 + 0.55 * sel);
}`;
// glyphs are drawn in the fragment shader (no textures): a lit bulb, or a diamond for triggers
const FRAG = `
precision mediump float;
varying vec3 vCol; varying float vSel;
uniform float uGlyph;
void main(){
  vec2 p = gl_PointCoord * 2.0 - 1.0; p.y = -p.y;
  float rim = 0.0, fill = 0.0;
  if (uGlyph < 0.5) {                       // bulb: round glass + small socket
    float d = length(p - vec2(0.0, 0.18));
    fill = step(d, 0.55);
    rim = step(d, 0.68) - fill;
    float socket = step(abs(p.x), 0.22) * step(-0.78, p.y) * step(p.y, -0.42);
    rim = max(rim, socket); fill = max(fill, 0.0);
  } else {                                  // trigger: diamond
    float d = abs(p.x) + abs(p.y);
    fill = step(d, 0.6);
    rim = step(d, 0.82) - fill;
  }
  if (fill + rim < 0.5) discard;
  vec3 c = fill > 0.5 ? vCol : vec3(0.06, 0.05, 0.04);
  if (vSel > 0.5 && rim > 0.5) c = vec3(1.0);
  gl_FragColor = vec4(c, 1.0);
}`;

/**
 * In-world icons for one kind of editor object, drawn on top of every polygon (like the billboards of a level
 * editor) at a constant size on screen. One draw call whatever the count; the caller decides which objects are shown
 * (the edit area), this just draws and picks them.
 */
export class IconLayer {
  private geo = new THREE.BufferGeometry();
  private cap = 0;
  private pos!: THREE.BufferAttribute; private col!: THREE.BufferAttribute; private sel!: THREE.BufferAttribute;
  private ids: string[] = [];
  private pts: THREE.Points;
  private mat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene, glyph: Glyph, sizePx = 22) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uSize: { value: sizePx * (typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1) }, uGlyph: { value: glyph === 'bulb' ? 0 : 1 } },
      vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false, transparent: true,
    });
    this.alloc(256);
    this.pts = new THREE.Points(this.geo, this.mat);
    this.pts.frustumCulled = false; this.pts.renderOrder = 1000; this.pts.visible = false;
    scene.add(this.pts);
  }

  private alloc(n: number): void {
    this.cap = n;
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3); this.col = new THREE.BufferAttribute(new Float32Array(n * 3), 3); this.sel = new THREE.BufferAttribute(new Float32Array(n), 1);
    this.pos.setUsage(THREE.DynamicDrawUsage); this.col.setUsage(THREE.DynamicDrawUsage); this.sel.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.pos); this.geo.setAttribute('color', this.col); this.geo.setAttribute('sel', this.sel);
  }

  set visible(v: boolean) { this.pts.visible = v; }
  get count(): number { return this.ids.length; }

  /** show exactly these icons */
  set(items: readonly IconItem[], selected: string | null): void {
    if (items.length > this.cap) this.alloc(Math.max(items.length, this.cap * 2));
    const p = this.pos.array as Float32Array, c = this.col.array as Float32Array, s = this.sel.array as Float32Array;
    this.ids.length = items.length;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      p[i * 3] = it.x; p[i * 3 + 1] = it.y; p[i * 3 + 2] = it.z;
      c[i * 3] = Math.min(1, it.r); c[i * 3 + 1] = Math.min(1, it.g); c[i * 3 + 2] = Math.min(1, it.b);
      s[i] = it.id === selected ? 1 : 0;
      this.ids[i] = it.id;
    }
    this.geo.setDrawRange(0, items.length);
    this.pos.needsUpdate = this.col.needsUpdate = this.sel.needsUpdate = true;
  }

  /** the icon nearest the pointer (within `radiusPx` on screen), or null. ndc = pointer in -1..1. */
  pick(ndcX: number, ndcY: number, camera: THREE.Camera, viewW: number, viewH: number, radiusPx = 14): string | null {
    const p = this.pos.array as Float32Array, v = new THREE.Vector3();
    let best: string | null = null, bestD = radiusPx * radiusPx, bestZ = Infinity;
    for (let i = 0; i < this.ids.length; i++) {
      v.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]).project(camera);
      if (v.z < -1 || v.z > 1) continue;                                         // behind the camera / beyond far
      const dx = (v.x - ndcX) * viewW * 0.5, dy = (v.y - ndcY) * viewH * 0.5, d = dx * dx + dy * dy;
      if (d < bestD - 4 || (d <= bestD + 4 && v.z < bestZ)) { best = this.ids[i]; bestD = Math.min(bestD, d); bestZ = v.z; }
    }
    return best;
  }

  dispose(scene: THREE.Scene): void { scene.remove(this.pts); this.geo.dispose(); this.mat.dispose(); }
}
