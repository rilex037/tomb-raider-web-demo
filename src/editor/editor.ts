import * as THREE from 'three';
import type { LightDef } from '@/level/lightsolve';
import { spotDir } from '@/level/lightsolve';

// The light-rig editor. Tab toggles it: the game keeps running in realtime, the mouse comes
// free, this HTML panel slides in and every light change re-runs the gradient solve live.
// Lights are never three.js lights — they are entries in the rig the solve reads; select one
// (list row or bulb), then move it with the translate manipulator (a port of 3dcraft's
// Gizmo.cs: constant-screen-size axis arrows + plane handles, ray-picked, snapped drags).
// Every gizmo (bulbs, ranges, cones, manipulator) lives in editor mode only.

export interface LightEditorHost {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
  getLights(): LightDef[];
  getAmbient(): number;
  setAmbient(v: number): void;
  getSpawnPoint(): THREE.Vector3;      // surface in the middle of the view — where a new light lands
  onChanged(): void;                   // something changed -> live re-solve
  onSave(): void;
  onLoadFiles(files: File[]): void;
  status(msg: string): void;
}

const css = `
#lr-panel{position:fixed;top:10px;right:10px;bottom:10px;width:264px;overflow-y:auto;z-index:20;
  background:rgba(16,13,9,.93);border:1px solid #7a6432;border-radius:6px;color:#d8cdb4;
  font:12px/1.4 Consolas,Menlo,monospace;padding:10px 12px;box-sizing:border-box}
#lr-panel h3{margin:12px 0 4px;font-size:11px;letter-spacing:.18em;color:#c9a75a;text-transform:uppercase;
  border-bottom:1px solid #3a3122;padding-bottom:3px}
#lr-panel .row{display:flex;gap:6px;align-items:center;margin:4px 0}
#lr-panel label{flex:0 0 74px;color:#a89877}
#lr-panel input[type=range]{flex:1;accent-color:#c9a75a}
#lr-panel input[type=number]{width:56px;background:#241e14;border:1px solid #4a3f28;color:#e6dcc2;
  border-radius:3px;padding:1px 4px;font:inherit}
#lr-panel input[type=color]{width:34px;height:20px;padding:0;border:1px solid #4a3f28;background:none}
#lr-panel .val{flex:0 0 40px;text-align:right;color:#8d7f63}
#lr-panel button{background:#2c2416;color:#e6dcc2;border:1px solid #7a6432;border-radius:3px;
  padding:3px 8px;font:inherit;cursor:pointer}
#lr-panel button:hover{background:#4a3c1e}
#lr-panel button.on{background:#5a481f;border-color:#c9a75a}
#lr-panel .lrow{display:flex;align-items:center;gap:6px;padding:2px 4px;border-radius:3px;cursor:pointer}
#lr-panel .lrow:hover{background:#241e14}
#lr-panel .lrow.sel{background:#4a3c1e;outline:1px solid #c9a75a}
#lr-panel .dot{width:10px;height:10px;border-radius:50%;flex:none}
#lr-panel .nm{flex:1}
#lr-panel .del{border:none;background:none;color:#8d7f63;padding:0 4px}
#lr-panel .del:hover{color:#e6b3b3}
#lr-panel .tabs{display:flex;gap:4px;margin-bottom:6px;flex-wrap:wrap}
#lr-panel select,#lr-panel input[type=text]{background:#241e14;border:1px solid #4a3f28;color:#e6dcc2;border-radius:3px;padding:1px 4px;font:inherit;max-width:150px}
#lr-panel .hint{color:#8d7f63;margin-top:10px;font-size:11px}
#lr-panel footer{margin-top:10px;display:flex;gap:6px}
#lr-status{position:fixed;left:10px;bottom:10px;z-index:20;color:#d8cdb4;text-shadow:0 1px 2px #000;
  font:12px Consolas,Menlo,monospace;pointer-events:none;opacity:.9}
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

// ---------- translate manipulator (port of 3dcraft's Scripts/Core/Gizmo.cs, translate mode) ----------
// Three axis arrows + three plane handles, drawn at a constant screen size (0.14 × camera
// distance), picked by mouse rays: axes by closest ray/segment approach, planes by the hit's
// local coordinates. Dragging runs along the axis line / handle plane; Shift snaps to 0.2 m.

const GIZ_AX = [new THREE.Color(0.94, 0.25, 0.25), new THREE.Color(0.35, 0.85, 0.3), new THREE.Color(0.3, 0.5, 1)];
const GIZ_HOT = new THREE.Color(1, 0.9, 0.2);
const GIZ_SIZE_PX = 0.14;    // handle length as a fraction of the camera distance
export const GIZ_SNAP = 0.2;        // metres, with Shift held

/** Closest approach between ray ro→ro+rd and segment a→b: distance, param s in [0,1], and sc
 *  (distance along the ray to the closest point — used to pick the NEAREST handle when
 *  several overlap on screen, e.g. the far axis sticking out behind the near one). */
function raySegDist(ro: THREE.Vector3, rd: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): { d: number; s: number; sc: number } {
  const u = rd, v = b.clone().sub(a), w = ro.clone().sub(a);
  const A = u.dot(u), B = u.dot(v), C = v.dot(v), D = u.dot(w), E = v.dot(w);
  const den = A * C - B * B;
  let sc: number, tc: number;
  if (Math.abs(den) < 1e-9) { sc = 0; tc = C > 1e-9 ? E / C : 0; }
  else { sc = (B * E - C * D) / den; tc = (A * E - B * D) / den; }
  tc = THREE.MathUtils.clamp(tc, 0, 1);
  if (sc < 0) sc = 0;
  const d = ro.clone().addScaledVector(u, sc).sub(a.clone().addScaledVector(v, tc)).length();
  return { d, s: tc, sc };
}

/** Parameter along the infinite line (a + dir*s) closest to the ray. */
export function lineParam(ro: THREE.Vector3, rd: THREE.Vector3, a: THREE.Vector3, dir: THREE.Vector3): number {
  const w = ro.clone().sub(a);
  const A = rd.dot(rd), B = rd.dot(dir), C = dir.dot(dir), D = rd.dot(w), E = dir.dot(w);
  const den = A * C - B * B;
  if (Math.abs(den) < 1e-9) return 0;
  return (A * E - B * D) / den;
}

export class TranslateGizmo {
  group = new THREE.Group();          // added to the scene; visible only in editor mode
  private shaftMats: THREE.MeshBasicMaterial[] = [];
  private planeMats: THREE.MeshBasicMaterial[] = [];
  private cam: THREE.PerspectiveCamera;

  constructor(cam: THREE.PerspectiveCamera, scene: THREE.Scene) {
    this.cam = cam;
    for (let i = 0; i < 3; i++) {
      const ax = new THREE.Vector3();
      ax.setComponent(i, 1);
      const mat = new THREE.MeshBasicMaterial({ color: GIZ_AX[i], depthTest: false, transparent: true });
      this.shaftMats.push(mat);
      const pmat = new THREE.MeshBasicMaterial({ color: GIZ_AX[i], depthTest: false, transparent: true, opacity: 0.35, side: THREE.DoubleSide });
      this.planeMats.push(pmat);
      // shaft (0..0.82) + cone tip (0.82..1.0) along the axis; cylinder/cone point up (+Y).
      // Fat enough to see and grab at any zoom (the pick threshold below is generous too).
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.82, 8), mat);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.2, 12), mat);
      if (i === 0) { shaft.rotation.z = -Math.PI / 2; tip.rotation.z = -Math.PI / 2; }
      if (i === 2) { shaft.rotation.x = Math.PI / 2; tip.rotation.x = Math.PI / 2; }
      shaft.position.copy(ax).multiplyScalar(0.41);
      tip.position.copy(ax).multiplyScalar(0.91);
      shaft.renderOrder = 1000; tip.renderOrder = 1000;
      this.group.add(shaft, tip);
      // plane handle (normal = axis i): a 0.3×0.3 quad spanning 0.2..0.5 on the other two axes
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), pmat);
      if (i === 0) plane.rotation.y = Math.PI / 2;
      if (i === 1) plane.rotation.x = -Math.PI / 2;
      const c = new THREE.Vector3();
      for (let k = 0; k < 3; k++) if (k !== i) c.setComponent(k, 0.35);
      plane.position.copy(c);
      plane.renderOrder = 1001;
      this.group.add(plane);
    }
    this.group.visible = false;
    scene.add(this.group);
  }

  /** handle length in world units (constant screen size) */
  unit(): number {
    return Math.max(0.01, this.cam.position.distanceTo(this.group.position) * GIZ_SIZE_PX);
  }

  place(pos: THREE.Vector3): void {
    this.group.position.copy(pos);
    this.group.scale.setScalar(this.unit());
  }

  setHot(hot: number): void {
    for (let i = 0; i < 3; i++) {
      const axHot = hot === i || hot === 3 + i;
      this.shaftMats[i].color.copy(axHot ? GIZ_HOT : GIZ_AX[i]);
      this.planeMats[i].color.copy(axHot ? GIZ_HOT : GIZ_AX[i]);
      this.planeMats[i].opacity = axHot ? 0.55 : 0.35;
    }
  }

  /** Pick a handle at a ray: 0..2 axis, 3..5 plane (normal axis = h-3), -1 = none. When several
   *  handles sit under the cursor (e.g. the far axis hiding behind the near one head-on), the
   *  one CLOSEST to the camera wins — same occlusion order as Maya/Blender. */
  pick(ro: THREE.Vector3, rd: THREE.Vector3): number {
    const u = this.unit();
    const P = this.group.position;
    let best = -1, bestT = Infinity;
    // axes — fresh segment vector per axis (a reused Vector3 accumulates components and
    // turns the Y/Z pick segments into diagonals, making those handles impossible to grab)
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Vector3(); b.setComponent(i, u);
      const { d, sc } = raySegDist(ro, rd, P, P.clone().add(b));
      if (d < u * 0.15 && sc < bestT) { best = i; bestT = sc; }
    }
    // plane handles: ray ∩ the handle plane, hit must land in the quad's corner region
    for (let i = 0; i < 3; i++) {
      const n = new THREE.Vector3(); n.setComponent(i, 1);
      const den = rd.dot(n);
      if (Math.abs(den) < 1e-7) continue;
      const t = P.clone().sub(ro).dot(n) / den;
      if (t < 0 || t >= bestT) continue;
      const h = ro.clone().addScaledVector(rd, t).sub(P);
      const j = (i + 1) % 3, l = (i + 2) % 3;
      const hj = h.getComponent(j), hl = h.getComponent(l);
      if (hj > 0.18 * u && hj < 0.55 * u && hl > 0.18 * u && hl < 0.55 * u) { best = 3 + i; bestT = t; }
    }
    return best;
  }

  /** World-space drag delta for a handle, from drag start to the current ray. The axis line /
   *  handle plane is anchored at the light's position when the drag began (startP) — never at
   *  the manipulator's live position, which follows the light while it moves. */
  dragDelta(handle: number, ro: THREE.Vector3, rd: THREE.Vector3, startS: number, startHit: THREE.Vector3, startP: THREE.Vector3): THREE.Vector3 {
    if (handle < 3) {
      const ax = new THREE.Vector3(); ax.setComponent(handle, 1);
      return ax.multiplyScalar(lineParam(ro, rd, startP, ax) - startS);
    }
    const n = new THREE.Vector3(); n.setComponent(handle - 3, 1);
    const den = rd.dot(n);
    if (Math.abs(den) < 1e-7) return new THREE.Vector3();
    const t = startP.clone().sub(ro).dot(n) / den;
    const hit = ro.clone().addScaledVector(rd, Math.max(0, t));
    return hit.sub(startHit);
  }

  dispose(): void {
    for (const m of [...this.shaftMats, ...this.planeMats]) m.dispose();
    for (const c of this.group.children) {
      const mesh = c as THREE.Mesh;
      mesh.geometry.dispose();
    }
  }
}

interface Gizmo { group: THREE.Group; bulb: THREE.Mesh; range: THREE.LineSegments; cone: THREE.LineSegments | null; }

export class LightEditor {
  private h: LightEditorHost;
  private panel: HTMLDivElement;
  private listEl!: HTMLDivElement;
  private propsEl!: HTMLDivElement;
  private lightsPane = el('div');
  private tabBar = el('div', 'tabs');
  private tabs: Array<{ name: string; btn: HTMLButtonElement; pane: HTMLElement; cb?: (on: boolean) => void }> = [];
  readonly extra = el('div');
  /** false while another tab (triggers, Lara) owns the viewport clicks */
  pickingEnabled = true;
  private statusEl: HTMLDivElement;
  private fileInput: HTMLInputElement;
  private gizmos = new Map<string, Gizmo>();
  private manip!: TranslateGizmo;          // 3dcraft-style translate manipulator (selected light)
  private selected: string | null = null;
  private mode = false;
  private hot = -1;                          // hovered manipulator handle (-1 = none)
  private drag: { id: string; handle: number; startPos: THREE.Vector3; startS: number; startHit: THREE.Vector3 } | null = null;
  private raycaster = new THREE.Raycaster();
  private seq = 0;

  constructor(host: LightEditorHost) {
    this.h = host;
    const style = el('style'); style.textContent = css; document.head.appendChild(style);
    this.panel = el('div'); this.panel.id = 'lr-panel'; this.panel.style.display = 'none';
    document.body.appendChild(this.panel);
    this.statusEl = el('div', '', ''); this.statusEl.id = 'lr-status'; this.statusEl.style.display = 'none';
    document.body.appendChild(this.statusEl);

    this.fileInput = el('input'); this.fileInput.type = 'file';
    this.fileInput.accept = '.bin,.json,.zip'; this.fileInput.multiple = true;
    this.fileInput.style.display = 'none';
    this.fileInput.addEventListener('change', () => {
      const files = [...this.fileInput.files ?? []];
      this.fileInput.value = '';
      if (files.length) this.h.onLoadFiles(files);
    });
    document.body.appendChild(this.fileInput);

    this.manip = new TranslateGizmo(this.h.camera, this.h.scene);

    this.buildPanel();
    this.bindPointer();
    this.bindKeys();
  }

  get selectedId(): string | null { return this.selected; }

  // ---------- panel ----------
  private buildPanel(): void {
    this.panel.append(this.tabBar, this.lightsPane, this.extra);
    this.addTab('Lights', this.lightsPane);
    this.lightsPane.append(el('h3', '', 'Light rig'));
    const ambRow = el('div', 'row');
    ambRow.append(el('label', '', 'ambient'));
    const amb = el('input') as HTMLInputElement; amb.type = 'range'; amb.min = '0'; amb.max = '0.5'; amb.step = '0.01';
    const ambVal = el('span', 'val');
    amb.value = String(this.h.getAmbient()); ambVal.textContent = (+amb.value).toFixed(2);
    amb.addEventListener('input', () => { this.h.setAmbient(+amb.value); ambVal.textContent = (+amb.value).toFixed(2); this.h.onChanged(); });
    ambRow.append(amb, ambVal);
    this.lightsPane.append(ambRow);

    const addRow = el('div', 'row');
    const bp = el('button', '', '+ point');
    const bs = el('button', '', '+ spot');
    bp.addEventListener('click', () => this.addLight('point'));
    bs.addEventListener('click', () => this.addLight('spot'));
    addRow.append(bp, bs);
    this.lightsPane.append(addRow);

    this.lightsPane.append(el('h3', '', 'Lights'));
    this.listEl = el('div');
    this.lightsPane.append(this.listEl);

    this.lightsPane.append(el('h3', '', 'Properties'));
    this.propsEl = el('div');
    this.lightsPane.append(this.propsEl);

    const footer = el('footer');
    const sv = el('button', '', 'save level');
    const ld = el('button', '', 'load');
    sv.addEventListener('click', () => this.h.onSave());
    ld.addEventListener('click', () => this.fileInput.click());
    footer.append(sv, ld);
    this.panel.append(footer, el('div', 'hint',
      'TAB play/edit · click: select · drag handle: move (SHIFT snap) · RMB+WASD/QE fly · MMB pan · Alt+LMB orbit · wheel dolly · F frame · DEL remove'));

    this.renderList();
    this.renderProps();
  }

  /** register a tab (used by the trigger / Lara / tuning panes) */
  addTab(name: string, pane: HTMLElement, cb?: (on: boolean) => void): void {
    const btn = el('button', '', name);
    btn.addEventListener('click', () => this.showTab(name));
    this.tabBar.append(btn);
    this.tabs.push({ name, btn, pane, cb });
    if (pane.parentElement !== this.panel && pane !== this.lightsPane) this.extra.append(pane);
    if (this.tabs.length > 1) pane.style.display = 'none';
    else btn.classList.add('on');
  }
  showTab(name: string): void {
    for (const t of this.tabs) {
      const on = t.name === name;
      t.pane.style.display = on ? '' : 'none';
      t.btn.classList.toggle('on', on);
      t.cb?.(on);
    }
    this.pickingEnabled = name === 'Lights';
    if (!this.pickingEnabled) this.select(null);
  }

  private lightName(l: LightDef): string {
    return (l.type === 'spot' ? 'Spot ' : 'Point ') + l.id.slice(1);
  }

  /** Next free id: existing rig ids are never reused (loaded levels keep their numbering). */
  private nextId(): string {
    const used = new Set(this.h.getLights().map((l) => l.id));
    let n = this.seq + 1;
    while (used.has('L' + n)) n++;
    this.seq = n;
    return 'L' + n;
  }

  addLight(type: 'point' | 'spot'): void {
    const p = this.h.getSpawnPoint();
    const l: LightDef = {
      id: this.nextId(), type,
      pos: [p.x, p.y + 0.4, p.z],
      hue: type === 'spot' ? [1, 0.93, 0.78] : [1, 0.86, 0.62], mul: 1.2,
      intensity: type === 'spot' ? 2 : 1.4,
      range: type === 'spot' ? 8 : 5,
      cone: 36, penumbra: 0.3,
      yaw: 0, pitch: -90,
      shadows: false, beam: false, beamI: 0.5,
    };
    this.h.getLights().push(l);
    this.select(l.id);
    this.h.onChanged();
    this.h.status(`added ${this.lightName(l)} (drag its axis/plane handles to move it)`);
  }

  removeLight(id: string): void {
    const ls = this.h.getLights();
    const i = ls.findIndex((l) => l.id === id);
    if (i < 0) return;
    ls.splice(i, 1);
    this.destroyGizmo(id);
    if (this.selected === id) this.select(null);
    else { this.renderList(); this.renderProps(); }
    this.h.onChanged();
  }

  select(id: string | null): void {
    this.selected = id;
    this.renderList();
    this.renderProps();
    this.syncGizmos();
  }

  // rebuild after a load
  syncLights(): void {
    for (const id of [...this.gizmos.keys()]) this.destroyGizmo(id);
    if (!this.h.getLights().some((l) => l.id === this.selected)) this.selected = null;
    this.renderList();
    this.renderProps();
    this.syncGizmos();
  }

  // ---------- list / props ----------
  private renderList(): void {
    this.listEl.textContent = '';
    for (const l of this.h.getLights()) {
      const row = el('div', 'lrow' + (l.id === this.selected ? ' sel' : ''));
      const dot = el('span', 'dot');
      const m = Math.max(1, l.mul);
      dot.style.background = `rgb(${Math.min(255, l.hue[0] * m * 255) | 0},${Math.min(255, l.hue[1] * m * 255) | 0},${Math.min(255, l.hue[2] * m * 255) | 0})`;
      const nm = el('span', 'nm', this.lightName(l));
      const del = el('button', 'del', '×');
      del.addEventListener('click', (e) => { e.stopPropagation(); this.removeLight(l.id); });
      row.append(dot, nm, del);
      row.addEventListener('click', () => this.select(l.id));
      this.listEl.append(row);
    }
    if (this.h.getLights().length === 0) this.listEl.append(el('div', 'hint', 'no lights — add one above'));
  }

  private slider(label: string, min: number, max: number, step: number, value: number, set: (v: number) => void): HTMLDivElement {
    const row = el('div', 'row');
    row.append(el('label', '', label));
    const inp = el('input') as HTMLInputElement; inp.type = 'range'; inp.min = String(min); inp.max = String(max); inp.step = String(step);
    inp.value = String(value);
    const val = el('span', 'val', (+value).toFixed(step < 0.1 ? 2 : 0));
    inp.addEventListener('input', () => { set(+inp.value); val.textContent = (+inp.value).toFixed(step < 0.1 ? 2 : 0); this.h.onChanged(); });
    row.append(inp, val);
    return row;
  }

  private posRow(): HTMLDivElement {
    const l = this.sel();
    const row = el('div', 'row');
    row.append(el('label', '', 'position'));
    const inputs: HTMLInputElement[] = [];
    for (let i = 0; i < 3; i++) {
      const inp = el('input') as HTMLInputElement; inp.type = 'number'; inp.step = '0.1';
      inp.value = l ? l.pos[i].toFixed(1) : '';
      inp.addEventListener('input', () => { const v = +inp.value; if (Number.isFinite(v) && l) { l.pos[i] = v; this.h.onChanged(); } });
      inputs.push(inp);
    }
    (this as unknown as { posInputs: HTMLInputElement[] }).posInputs = inputs;
    row.append(...inputs);
    return row;
  }

  private syncPosInputs(): void {
    const l = this.sel();
    const inputs = (this as unknown as { posInputs?: HTMLInputElement[] }).posInputs;
    if (!l || !inputs) return;
    for (let i = 0; i < 3; i++) if (document.activeElement !== inputs[i]) inputs[i].value = l.pos[i].toFixed(1);
  }

  private sel(): LightDef | null { return this.h.getLights().find((l) => l.id === this.selected) ?? null; }

  private renderProps(): void {
    this.propsEl.textContent = '';
    const l = this.sel();
    if (!l) { this.propsEl.append(el('div', 'hint', 'nothing selected — click a light (or its bulb in the scene)')); return; }

    this.propsEl.append(this.posRow());
    this.propsEl.append(this.slider('intensity', 0, 6, 0.05, l.intensity, (v) => { l.intensity = v; }));
    this.propsEl.append(this.slider('range', 0.5, 24, 0.1, l.range, (v) => { l.range = v; }));

    const cRow = el('div', 'row');
    cRow.append(el('label', '', 'colour'));
    const col = el('input') as HTMLInputElement; col.type = 'color';
    const toHex = (c: number) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0');
    col.value = `#${toHex(l.hue[0])}${toHex(l.hue[1])}${toHex(l.hue[2])}`;
    col.addEventListener('input', () => {
      l.hue[0] = parseInt(col.value.slice(1, 3), 16) / 255;
      l.hue[1] = parseInt(col.value.slice(3, 5), 16) / 255;
      l.hue[2] = parseInt(col.value.slice(5, 7), 16) / 255;
      this.renderList(); this.h.onChanged();
    });
    const mul = el('input') as HTMLInputElement; mul.type = 'range'; mul.min = '0.2'; mul.max = '4'; mul.step = '0.05'; mul.value = String(l.mul);
    const mulVal = el('span', 'val', l.mul.toFixed(2));
    mul.addEventListener('input', () => { l.mul = +mul.value; mulVal.textContent = l.mul.toFixed(2); this.h.onChanged(); });
    cRow.append(col, mulVal, mul);
    this.propsEl.append(cRow, this.slider('hdr ×', 0.2, 4, 0.05, l.mul, (v) => { l.mul = v; }));

    if (l.type === 'spot') {
      this.propsEl.append(this.slider('cone °', 5, 90, 1, l.cone, (v) => { l.cone = v; }));
      this.propsEl.append(this.slider('penumbra', 0, 0.95, 0.05, l.penumbra, (v) => { l.penumbra = v; }));
      this.propsEl.append(this.slider('yaw °', -180, 180, 1, l.yaw, (v) => { l.yaw = v; }));
      this.propsEl.append(this.slider('pitch °', -90, 30, 1, l.pitch, (v) => { l.pitch = v; }));
    }

    const sRow = el('div', 'row');
    sRow.append(el('label', '', 'occluded'));
    const cb = el('input') as HTMLInputElement; cb.type = 'checkbox'; cb.checked = l.shadows;
    cb.addEventListener('change', () => { l.shadows = cb.checked; this.h.onChanged(); });
    sRow.append(cb);
    this.propsEl.append(sRow);

    const dRow = el('div', 'row');
    const del = el('button', '', 'delete light');
    del.addEventListener('click', () => this.removeLight(l.id));
    dRow.append(del);
    this.propsEl.append(dRow);
  }

  // ---------- gizmos ----------
  private makeGizmo(l: LightDef): Gizmo {
    const group = new THREE.Group();
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), bulbMat);
    bulb.userData.lightId = l.id;
    group.add(bulb);
    const rangeGeo = new THREE.WireframeGeometry(new THREE.SphereGeometry(1, 10, 6));
    const range = new THREE.LineSegments(rangeGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 }));
    range.visible = false;   // editor mode only
    group.add(range);
    group.visible = this.mode;   // the whole light gizmo (bulb + range + cone) is editor-only
    this.h.scene.add(group);
    const g: Gizmo = { group, bulb, range, cone: null };
    this.gizmos.set(l.id, g);
    this.updateGizmo(l, g);
    return g;
  }

  private updateGizmo(l: LightDef, g: Gizmo): void {
    const m = Math.max(1, l.mul);
    const r = Math.min(1, l.hue[0] * m), gr = Math.min(1, l.hue[1] * m), b = Math.min(1, l.hue[2] * m);
    g.group.position.set(l.pos[0], l.pos[1], l.pos[2]);
    g.group.visible = this.mode;   // bulbs, ranges and cones live in editor mode only
    (g.bulb.material as THREE.MeshBasicMaterial).color.setRGB(r, gr, b);
    const sel = l.id === this.selected;
    g.bulb.scale.setScalar(sel ? 1.5 : 1);
    g.range.scale.setScalar(l.range);
    const rm = g.range.material as THREE.LineBasicMaterial;
    rm.color.setRGB(r, gr, b);
    rm.opacity = sel ? 0.8 : 0.35;
    g.range.visible = this.mode;

    // spot cone: circle at range along the direction + axis line
    if (l.type === 'spot') {
      const pts: number[] = [];
      const dir = spotDir(l, new THREE.Vector3());
      const up = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const t1 = new THREE.Vector3().crossVectors(dir, up).normalize();
      const t2 = new THREE.Vector3().crossVectors(dir, t1).normalize();
      const rr = Math.tan(THREE.MathUtils.degToRad(l.cone)) * l.range;
      const N = 16;
      const ring: THREE.Vector3[] = [];
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2;
        ring.push(t1.clone().multiplyScalar(Math.cos(a) * rr).add(t2.clone().multiplyScalar(Math.sin(a) * rr)).add(dir.clone().multiplyScalar(l.range)));
      }
      for (let i = 0; i < N; i++) {
        pts.push(0, 0, 0, ring[i].x, ring[i].y, ring[i].z);
        pts.push(ring[i].x, ring[i].y, ring[i].z, ring[(i + 1) % N].x, ring[(i + 1) % N].y, ring[(i + 1) % N].z);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      if (g.cone) { g.cone.geometry.dispose(); g.cone.geometry = geo; }
      else {
        g.cone = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ transparent: true, opacity: 0.5 }));
        g.cone.visible = this.mode;
        g.group.add(g.cone);
      }
      (g.cone.material as THREE.LineBasicMaterial).color.setRGB(r, gr, b);
      g.cone.visible = this.mode;
    } else if (g.cone) {
      g.group.remove(g.cone); g.cone.geometry.dispose(); (g.cone.material as THREE.Material).dispose(); g.cone = null;
    }
  }

  private destroyGizmo(id: string): void {
    const g = this.gizmos.get(id);
    if (!g) return;
    this.h.scene.remove(g.group);
    g.bulb.geometry.dispose(); (g.bulb.material as THREE.Material).dispose();
    g.range.geometry.dispose(); (g.range.material as THREE.Material).dispose();
    this.gizmos.delete(id);
  }

  private syncGizmos(): void {
    const ls = this.h.getLights();
    for (const l of ls) {
      const g = this.gizmos.get(l.id) ?? this.makeGizmo(l);
      this.updateGizmo(l, g);
    }
    for (const id of [...this.gizmos.keys()]) if (!ls.some((l) => l.id === id)) this.destroyGizmo(id);
  }

  /** Called by the app every frame: the manipulator follows the selected light and keeps a
   *  constant screen size as the camera moves (visible in editor mode only). */
  frameUpdate(): void {
    const l = this.sel();
    this.manip.group.visible = this.mode && this.pickingEnabled && l !== null;
    if (l && this.mode && this.pickingEnabled) this.manip.place(new THREE.Vector3(l.pos[0], l.pos[1], l.pos[2]));
  }

  /** Called by the app whenever lights changed (positions move live). */
  lightsChanged(): void {
    this.syncGizmos();
    this.syncPosInputs();
    this.renderList();
  }

  // ---------- pointer interaction ----------
  private bindPointer(): void {
    const cv = this.h.canvas;
    cv.addEventListener('contextmenu', (e) => { if (this.mode) e.preventDefault(); });
    cv.addEventListener('pointerdown', (e) => {
      if (!this.mode || !this.pickingEnabled) return;
      if (e.button !== 0 || e.altKey) return;   // RMB / MMB / Alt+LMB belong to the free editor camera
      // 1. manipulator handles of the selected light (axis arrows + plane quads) — that's how
      //    lights are moved, exactly like 3dcraft's translate tool
      const sel = this.sel();
      if (sel) {
        const { ro, rd } = this.ray(e);
        const P = new THREE.Vector3(sel.pos[0], sel.pos[1], sel.pos[2]);
        this.manip.place(P);   // refresh scale so the pick thresholds match what's on screen
        const h = this.manip.pick(ro, rd);
        if (h >= 0) {
          let startS = 0;
          let startHit = new THREE.Vector3();
          if (h < 3) {
            const ax = new THREE.Vector3(); ax.setComponent(h, 1);
            startS = lineParam(ro, rd, P, ax);
          } else {
            const n = new THREE.Vector3(); n.setComponent(h - 3, 1);
            const den = rd.dot(n);
            if (Math.abs(den) < 1e-7) return;
            startHit = ro.clone().addScaledVector(rd, Math.max(0, P.clone().sub(ro).dot(n) / den));
          }
          this.hot = h; this.manip.setHot(h);
          this.drag = { id: sel.id, handle: h, startPos: P.clone(), startS, startHit };
          try { cv.setPointerCapture(e.pointerId); } catch { /* capture is best-effort; the drag works without it */ }
          return;
        }
      }
      // 2. a bulb click selects the light (the manipulator appears there); empty click deselects
      const hit = this.pickBulb(e);
      this.select(hit ? hit.id : null);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.mode) return;
      if (this.drag) { this.dragTo(e); return; }
      const h = this.sel() ? this.manip.pick(...this.rayPair(e)) : -1;
      if (h !== this.hot) { this.hot = h; this.manip.setHot(h); }
    });
    const endDrag = () => { this.drag = null; this.hot = -1; this.manip.setHot(-1); };
    cv.addEventListener('pointerup', endDrag);
    cv.addEventListener('pointercancel', endDrag);
  }

  private ray(e: PointerEvent | MouseEvent): { ro: THREE.Vector3; rd: THREE.Vector3 } {
    const rect = this.h.canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(x, y), this.h.camera);
    return { ro: this.raycaster.ray.origin.clone(), rd: this.raycaster.ray.direction.clone() };
  }

  private rayPair(e: PointerEvent): [THREE.Vector3, THREE.Vector3] {
    const { ro, rd } = this.ray(e);
    return [ro, rd];
  }

  private dragTo(e: PointerEvent): void {
    const d = this.drag!;
    const l = this.h.getLights().find((x) => x.id === d.id);
    if (!l) return;
    const { ro, rd } = this.ray(e);
    let delta = this.manip.dragDelta(d.handle, ro, rd, d.startS, d.startHit, d.startPos);
    if (e.shiftKey) {
      // 3dcraft snapping: round the absolute world coordinate of every axis that moved
      const np = d.startPos.clone().add(delta);
      for (let i = 0; i < 3; i++) {
        if (Math.abs(delta.getComponent(i)) > 1e-6) np.setComponent(i, Math.round(np.getComponent(i) / GIZ_SNAP) * GIZ_SNAP);
        else np.setComponent(i, d.startPos.getComponent(i));
      }
      delta = np.sub(d.startPos);
    }
    l.pos[0] = d.startPos.x + delta.x;
    l.pos[1] = Math.max(0.05, d.startPos.y + delta.y);
    l.pos[2] = d.startPos.z + delta.z;
    this.h.onChanged();
    this.lightsChanged();
  }

  onWheel: ((delta: number) => void) | null = null;

  private pickBulb(e: PointerEvent): { id: string; pos: THREE.Vector3 } | null {
    const rect = this.h.canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(x, y), this.h.camera);
    const bulbs = [...this.gizmos.values()].map((g) => g.bulb);
    const hits = this.raycaster.intersectObjects(bulbs, false);
    if (hits.length === 0) return null;
    return { id: hits[0].object.userData.lightId as string, pos: hits[0].object.parent!.position };
  }

  // ---------- keys ----------
  private bindKeys(): void {
    document.addEventListener('keydown', (e) => {
      if (!this.mode || !this.pickingEnabled) return;
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if (e.code === 'Delete' || e.code === 'Backspace') { if (this.selected) this.removeLight(this.selected); }
      if (e.code === 'Escape') this.select(null);
      const l = this.sel();
      if (!l) return;
      const d = e.shiftKey ? 0.5 : 0.1;
      if (e.code === 'ArrowUp') l.pos[2] -= d;
      if (e.code === 'ArrowDown') l.pos[2] += d;
      if (e.code === 'ArrowLeft') l.pos[0] -= d;
      if (e.code === 'ArrowRight') l.pos[0] += d;
      if (e.code === 'PageUp') l.pos[1] += d;
      if (e.code === 'PageDown') l.pos[1] = Math.max(0.05, l.pos[1] - d);
      if (e.code.startsWith('Arrow') || e.code === 'PageUp' || e.code === 'PageDown') {
        e.preventDefault();
        this.h.onChanged();
        this.lightsChanged();
      }
    });
  }

  // ---------- mode ----------
  setMode(on: boolean): void {
    this.mode = on;
    this.panel.style.display = on ? 'block' : 'none';
    this.statusEl.style.display = 'block';
    this.statusEl.textContent = on ? 'LIGHT RIG EDITOR — TAB: back to play' : 'TAB — light rig editor · click to play';
    this.manip.group.visible = false;   // frameUpdate re-shows it (with a selected light) in editor mode
    if (!on) { this.hot = -1; this.manip.setHot(-1); this.drag = null; }
    this.syncGizmos();
  }

  setStatus(msg: string): void { if (this.mode) this.statusEl.textContent = msg; }
}
