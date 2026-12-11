import * as THREE from 'three';
import type { LightDef } from '@/modules/level';
import { TranslateGizmo, GIZ_SNAP } from '@/modules/editor/gizmo/TranslateGizmo';
import { el, isTyping } from '@/modules/editor/ui/dom';
import { LightGizmos } from '@/modules/editor/lights/LightGizmos';
import type { EditorShell } from '@/modules/editor/EditorShell';
import type { OutlinerSource } from '@/modules/editor/Outliner';
import type { EditArea } from '@/modules/editor/area/EditArea';

// The light-rig editor. The game keeps running in realtime, the mouse comes free, and every light change
// re-runs the gradient solve live. Lights are never three.js lights — they are entries in the rig the solve reads;
// select one (list row or bulb), then move it with the translate manipulator (a port of 3dcraft's Gizmo.cs).
// Shift+drag a handle clones the light (all properties) and moves the clone; Ctrl+drag snaps; Ctrl+C / Ctrl+V are global (Editor).

export interface LightEditorHost {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
  shell: EditorShell;
  getLights(): LightDef[];
  getAmbient(): number;
  setAmbient(v: number): void;
  getSpawnPoint(): THREE.Vector3;      // surface in the middle of the view — where a new light lands
  area: EditArea;                      // what the editor shows: icons and list are limited to it
  listChanged(): void;                 // the outliner list needs a redraw
  onChanged(ids?: readonly string[]): void;   // something changed (these lights, or unknown) -> live re-solve
}

interface Drag { id: string; handle: number; startPos: THREE.Vector3; startS: number; startHit: THREE.Vector3; }

export class LightEditor {
  readonly kind = 'light' as const;
  readonly tab = 'Lights';
  private pane = el('div');
  private ambInput!: HTMLInputElement;
  private ambVal!: HTMLSpanElement;
  private propsEl = el('div');
  private posInputs: HTMLInputElement[] = [];
  private gizmos: LightGizmos;
  private manip: TranslateGizmo;            // 3dcraft-style translate manipulator (selected light)
  private selected: string | null = null;
  private mode = false;
  private hot = -1;                          // hovered manipulator handle (-1 = none)
  private drag: Drag | null = null;
  private raycaster = new THREE.Raycaster();
  private seq = 0;

  constructor(private h: LightEditorHost) {
    this.gizmos = new LightGizmos(h.scene);
    this.manip = new TranslateGizmo(h.camera, h.scene);
    this.buildPane();
    h.shell.addTab('Lights', this.pane);
    h.shell.onTabChange((name) => { if (name !== 'Lights') this.select(null); });
    this.bindPointer();
    this.bindKeys();
  }

  private syncGizmos(): void { this.gizmos.sync(this.h.getLights(), this.selected, this.h.area); }
  /** the edit area moved or resized: icons follow */
  areaChanged(): void { this.syncGizmos(); }

  get selectedId(): string | null { return this.selected; }
  selectedPos(): THREE.Vector3 | null { const l = this.sel(); return l ? new THREE.Vector3(...l.pos) : null; }
  /** false while another tab (triggers, Lara) owns the viewport clicks */
  private get picking(): boolean { return this.mode && this.h.shell.activeTab === 'Lights'; }
  private sel(): LightDef | null { return this.h.getLights().find((l) => l.id === this.selected) ?? null; }

  // ---------- copy / paste / clone (used by the global editor shortcuts and Shift+drag) ----------
  hasSelection(): boolean { return this.sel() !== null; }

  /** the selected light as JSON (every property), or null */
  copySelection(): string | null { const l = this.sel(); return l ? JSON.stringify(l) : null; }

  /** add a copy of a copied light, standing at the view point (height kept unless that is far from the surface in view) */
  pasteAt(json: string, at: THREE.Vector3): LightDef {
    const src = JSON.parse(json) as LightDef;
    const l = this.copyOf(src);
    let y = Math.abs(src.pos[1] - at.y) > 4 ? at.y + 0.4 : src.pos[1];
    let x = at.x;
    while (this.h.getLights().some((o) => Math.abs(o.pos[0] - x) < 0.05 && Math.abs(o.pos[1] - y) < 0.05 && Math.abs(o.pos[2] - at.z) < 0.05)) x += 0.5;
    y = Math.max(0.05, y);
    l.pos = [x, y, at.z];
    this.h.getLights().push(l);
    this.select(l.id);
    this.h.onChanged([l.id]);
    this.h.shell.setStatus(`pasted ${this.lightName(l)}`);
    return l;
  }

  /** duplicate the selected light in place and select the copy (Shift+drag moves it) */
  cloneSelected(): LightDef | null {
    const src = this.sel();
    if (!src) return null;
    const l = this.copyOf(src);
    this.h.getLights().push(l);
    this.select(l.id);
    this.h.onChanged([l.id]);
    this.h.shell.setStatus(`cloned ${this.lightName(l)}`);
    return l;
  }

  /** deep copy with a fresh id; nothing is left out (colour, range, cone, penumbra, aim, occlusion, switched-off state …) */
  private copyOf(src: LightDef): LightDef {
    const l = JSON.parse(JSON.stringify(src)) as LightDef;
    l.id = this.nextId();
    return l;
  }

  // ---------- panel ----------
  private buildPane(): void {
    const p = this.pane;
    p.append(el('h3', '', 'Light rig'));
    const ambRow = el('div', 'row');
    ambRow.append(el('label', '', 'ambient'));
    const amb = el('input'); amb.type = 'range'; amb.min = '0'; amb.max = '0.5'; amb.step = '0.01';
    const ambVal = el('span', 'val');
    this.ambInput = amb; this.ambVal = ambVal;
    amb.value = String(this.h.getAmbient()); ambVal.textContent = (+amb.value).toFixed(2);
    amb.addEventListener('input', () => { this.h.setAmbient(+amb.value); ambVal.textContent = (+amb.value).toFixed(2); this.h.onChanged(); });
    ambRow.append(amb, ambVal);
    p.append(ambRow);

    const addRow = el('div', 'row');
    const bp = el('button', '', '+ point'), bs = el('button', '', '+ spot');
    bp.addEventListener('click', () => this.addLight('point'));
    bs.addEventListener('click', () => this.addLight('spot'));
    addRow.append(bp, bs);
    p.append(addRow, el('h3', '', 'Properties'), this.propsEl);
    this.renderList();
    this.renderProps();
  }

  private lightName(l: LightDef): string { return (l.type === 'spot' ? 'Spot ' : 'Point ') + l.id.slice(1); }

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
      hue: type === 'spot' ? [1, 0.93, 0.78] : [1, 0.86, 0.62],
      intensity: type === 'spot' ? 2.4 : 1.7,
      range: type === 'spot' ? 8 : 5,
      cone: 36, penumbra: 0.3,
      yaw: 0, pitch: -90,
      shadows: true, beam: false, beamI: 0.5,
    };
    this.h.getLights().push(l);
    this.select(l.id);
    this.h.onChanged([l.id]);
    this.h.shell.setStatus(`added ${this.lightName(l)} (drag its axis/plane handles to move it)`);
  }

  removeLight(id: string): void {
    const ls = this.h.getLights();
    const i = ls.findIndex((l) => l.id === id);
    if (i < 0) return;
    ls.splice(i, 1);
    this.gizmos.destroy(id);
    if (this.selected === id) this.select(null);
    else { this.renderList(); this.renderProps(); }
    this.h.onChanged([id]);
  }

  select(id: string | null): void {
    this.selected = id;
    this.renderList();
    this.renderProps();
    this.syncGizmos();
  }

  /** rebuild after a level load */
  syncLights(): void {
    this.ambInput.value = String(this.h.getAmbient()); this.ambVal.textContent = this.h.getAmbient().toFixed(2);
    this.gizmos.destroyAll();
    if (!this.h.getLights().some((l) => l.id === this.selected)) this.selected = null;
    this.renderList();
    this.renderProps();
    this.syncGizmos();
  }

  // ---------- list / properties ----------
  /** the lights tell the outliner they changed; it redraws the one list */
  private renderList(): void { this.h.listChanged(); }

  /** what the outliner lists for lights: only those inside the edit area (the list is built per frame, so it must not scale with the rig) */
  outlinerSource(): OutlinerSource {
    const rgb = (l: LightDef) => `rgb(${Math.min(255, l.hue[0] * 255) | 0},${Math.min(255, l.hue[1] * 255) | 0},${Math.min(255, l.hue[2] * 255) | 0})`;
    const row = (l: LightDef) => ({ id: l.id, name: this.lightName(l), color: rgb(l) });
    return {
      kind: 'light', tab: this.tab,
      items: () => this.h.getLights().slice(0, 300).map(row),
      query: (area, max) => {
        const ls = this.h.getLights(), hit: Array<{ l: LightDef; d: number }> = [];
        let inArea = 0;
        for (const l of ls) {
          const d = area.infinite ? 0 : area.dist2(l.pos[0], l.pos[1], l.pos[2]);
          if (!area.infinite && d > area.r2 && l.id !== this.selected) continue;
          inArea++;
          if (area.infinite && hit.length >= max && l.id !== this.selected) continue;
          hit.push({ l, d });
        }
        if (hit.length > max) { hit.sort((a, b) => a.d - b.d); hit.length = max; }
        else if (!area.infinite) hit.sort((a, b) => a.d - b.d);
        const sel = ls.find((l) => l.id === this.selected);
        if (sel && !hit.some((h) => h.l === sel)) hit.unshift({ l: sel, d: 0 });
        return { total: ls.length, inArea, shown: hit.map((h) => row(h.l)) };
      },
      selectedId: () => this.selected, select: (id) => this.select(id), remove: (id) => this.removeLight(id),
    };
  }

  private slider(label: string, min: number, max: number, step: number, value: number, set: (v: number) => void): HTMLDivElement {
    const row = el('div', 'row');
    row.append(el('label', '', label));
    const inp = el('input'); inp.type = 'range'; inp.min = String(min); inp.max = String(max); inp.step = String(step);
    inp.value = String(value);
    const val = el('span', 'val', (+value).toFixed(step < 0.1 ? 2 : 0));
    inp.addEventListener('input', () => { set(+inp.value); val.textContent = (+inp.value).toFixed(step < 0.1 ? 2 : 0); this.h.onChanged(this.selected ? [this.selected] : undefined); this.syncGizmos(); });
    row.append(inp, val);
    return row;
  }

  private posRow(): HTMLDivElement {
    const l = this.sel();
    const row = el('div', 'row');
    row.append(el('label', '', 'position'));
    this.posInputs = [];
    for (let i = 0; i < 3; i++) {
      const inp = el('input'); inp.type = 'number'; inp.step = '0.1';
      inp.value = l ? l.pos[i].toFixed(1) : '';
      inp.addEventListener('input', () => { const v = +inp.value; if (Number.isFinite(v) && l) { l.pos[i] = v; this.h.onChanged([l.id]); this.syncGizmos(); } });
      this.posInputs.push(inp);
    }
    row.append(...this.posInputs);
    return row;
  }

  private syncPosInputs(): void {
    const l = this.sel();
    if (!l || !this.posInputs.length) return;
    for (let i = 0; i < 3; i++) if (document.activeElement !== this.posInputs[i]) this.posInputs[i].value = l.pos[i].toFixed(1);
  }

  private renderProps(): void {
    const box = this.propsEl;
    box.textContent = '';
    const l = this.sel();
    if (!l) { box.append(el('div', 'hint', 'nothing selected — click a light (or its bulb in the scene)')); return; }

    box.append(this.posRow());
    box.append(this.slider('intensity', 0, 6, 0.05, l.intensity, (v) => { l.intensity = v; }));
    box.append(this.slider('range', 0.5, 24, 0.1, l.range, (v) => { l.range = v; }));

    const cRow = el('div', 'row');
    cRow.append(el('label', '', 'colour'));
    const col = el('input'); col.type = 'color';
    const toHex = (c: number) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0');
    col.value = `#${toHex(l.hue[0])}${toHex(l.hue[1])}${toHex(l.hue[2])}`;
    col.addEventListener('input', () => {
      l.hue[0] = parseInt(col.value.slice(1, 3), 16) / 255;
      l.hue[1] = parseInt(col.value.slice(3, 5), 16) / 255;
      l.hue[2] = parseInt(col.value.slice(5, 7), 16) / 255;
      this.renderList(); this.h.onChanged([l.id]);
    });
    cRow.append(col);
    box.append(cRow);

    if (l.type === 'spot') {
      box.append(this.slider('cone °', 5, 90, 1, l.cone, (v) => { l.cone = v; }));
      box.append(this.slider('penumbra', 0, 0.95, 0.05, l.penumbra, (v) => { l.penumbra = v; }));
      box.append(this.slider('yaw °', -180, 180, 1, l.yaw, (v) => { l.yaw = v; }));
      box.append(this.slider('pitch °', -90, 30, 1, l.pitch, (v) => { l.pitch = v; }));
    }

    const sRow = el('div', 'row');
    sRow.append(el('label', '', 'occluded'));
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = l.shadows;
    cb.addEventListener('change', () => { l.shadows = cb.checked; this.h.onChanged([l.id]); });
    sRow.append(cb);
    box.append(sRow);

    const dRow = el('div', 'row');
    const del = el('button', '', 'delete light');
    del.addEventListener('click', () => this.removeLight(l.id));
    dRow.append(del);
    box.append(dRow);
  }

  // ---------- per frame ----------
  /** the manipulator follows the selected light and keeps a constant screen size (visible in editor mode only) */
  frameUpdate(): void {
    const l = this.sel();
    this.manip.group.visible = this.picking && l !== null;
    if (l && this.picking) this.manip.place(new THREE.Vector3(l.pos[0], l.pos[1], l.pos[2]));
  }

  /** lights changed from outside (a trigger switched one) or by a drag */
  lightsChanged(): void {
    this.syncGizmos();
    this.syncPosInputs();
    this.renderList();
  }

  setMode(on: boolean): void {
    this.mode = on;
    this.gizmos.visible = on;
    this.manip.group.visible = false;   // frameUpdate re-shows it (with a selected light) in editor mode
    if (!on) { this.hot = -1; this.manip.setHot(-1); this.drag = null; }
    this.syncGizmos();
  }

  // ---------- pointer ----------
  private rayOf(e: PointerEvent | MouseEvent): { ro: THREE.Vector3; rd: THREE.Vector3 } {
    const rect = this.h.canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(x, y), this.h.camera);
    return { ro: this.raycaster.ray.origin.clone(), rd: this.raycaster.ray.direction.clone() };
  }

  private bindPointer(): void {
    const cv = this.h.canvas;
    cv.addEventListener('contextmenu', (e) => { if (this.mode) e.preventDefault(); });
    cv.addEventListener('pointerdown', (e) => {
      if (!this.picking) return;
      if (e.button !== 0 || e.altKey) return;   // RMB / MMB / Alt+LMB belong to the free editor camera
      // 1. manipulator handles of the selected light — that's how lights are moved, exactly like 3dcraft's translate tool
      let sel = this.sel();
      if (sel) {
        const { ro, rd } = this.rayOf(e);
        const P = new THREE.Vector3(sel.pos[0], sel.pos[1], sel.pos[2]);
        this.manip.place(P);   // refresh scale so the pick thresholds match what's on screen
        const h = this.manip.pick(ro, rd);
        if (h >= 0) {
          const start = this.manip.beginDrag(h, ro, rd, P);
          if (!start) return;
          if (e.shiftKey) sel = this.cloneSelected() ?? sel;   // Shift+drag = copy: the clone (every property) is what moves
          this.hot = h; this.manip.setHot(h);
          this.drag = { id: sel.id, handle: h, startPos: P.clone(), ...start };
          try { cv.setPointerCapture(e.pointerId); } catch { /* capture is best-effort; the drag works without it */ }
          return;
        }
      }
      // 2. a bulb click selects the light (the manipulator appears there); empty click deselects
      const r = cv.getBoundingClientRect();
      this.select(this.gizmos.pick(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1, this.h.camera, r.width, r.height));
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.mode) return;
      if (this.drag) { this.dragTo(e); return; }
      const { ro, rd } = this.rayOf(e);
      const h = this.sel() ? this.manip.pick(ro, rd) : -1;
      if (h !== this.hot) { this.hot = h; this.manip.setHot(h); }
    });
    const endDrag = () => { this.drag = null; this.hot = -1; this.manip.setHot(-1); };
    cv.addEventListener('pointerup', endDrag);
    cv.addEventListener('pointercancel', endDrag);
  }

  private dragTo(e: PointerEvent): void {
    const d = this.drag!;
    const l = this.h.getLights().find((x) => x.id === d.id);
    if (!l) return;
    const { ro, rd } = this.rayOf(e);
    let delta = this.manip.dragDelta(d.handle, ro, rd, d.startS, d.startHit, d.startPos);
    if (e.ctrlKey || e.metaKey) {
      // 3dcraft snapping (Ctrl held): round the absolute world coordinate of every axis that moved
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
    this.h.onChanged([l.id]);
    this.lightsChanged();
  }

  // ---------- keys ----------
  private bindKeys(): void {
    document.addEventListener('keydown', (e) => {
      if (!this.picking || isTyping(e)) return;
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
        this.h.onChanged([l.id]);
        this.lightsChanged();
      }
    });
  }
}
