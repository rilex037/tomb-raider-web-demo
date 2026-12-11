import * as THREE from 'three';
import { KIND_COLOR, defaultTrigger, type TriggerDef, type TriggerSystem } from '@/modules/triggers';
import { TranslateGizmo } from '@/modules/editor/gizmo/TranslateGizmo';
import { el, isTyping } from '@/modules/editor/ui/dom';
import { TRIGGER_KINDS, renderTriggerProps, syncPositionInputs } from '@/modules/editor/triggers/TriggerProps';
import type { EditorShell } from '@/modules/editor/EditorShell';
import type { OutlinerSource } from '@/modules/editor/Outliner';
import type { EditArea } from '@/modules/editor/area/EditArea';
import { IconLayer } from '@/modules/editor/area/IconLayer';

export interface TriggerEditorHost {
  area: EditArea;                      // icons, boxes and the list are limited to it
  listChanged(): void;                 // the outliner list needs a redraw
  scene: THREE.Scene; camera: THREE.PerspectiveCamera; canvas: HTMLCanvasElement;
  shell: EditorShell;
  triggers: TriggerSystem;
  getViewPoint(): THREE.Vector3;               // surface in the middle of the view
  getLightIds(): string[];
  changed(): void;                              // persist
  flags: { showBoxes: boolean };
}

interface Visual { g: THREE.Group; fill: THREE.Mesh; edges: THREE.LineSegments; }
interface Drag { id: string; handle: number; startPos: THREE.Vector3; startS: number; startHit: THREE.Vector3; }

/** The Triggers tab: trigger boxes in the 3D view (select, move; Shift+drag clones), the trigger list and the properties panel. */
export class TriggerEditor {
  readonly kind = 'trigger' as const;
  readonly tab = 'Triggers';
  private pane = el('div');
  private props = el('div');
  private selected: string | null = null;
  private visuals = new Map<string, Visual>();
  private root = new THREE.Group();
  private icons: IconLayer;
  private manip: TranslateGizmo;
  private hot = -1;
  private drag: Drag | null = null;
  private ray = new THREE.Raycaster();
  private mode = false;
  private active = false;
  private snap = true;

  constructor(private h: TriggerEditorHost) {
    h.scene.add(this.root);
    this.icons = new IconLayer(h.scene, 'trigger', 24);
    this.manip = new TranslateGizmo(h.camera, h.scene);
    this.manip.group.visible = false;
    h.triggers.changed = () => { this.sync(); this.renderList(); };
    this.buildPane();
    h.shell.addTab('Triggers', this.pane, (on) => { this.active = on; this.manip.group.visible = false; });
    this.bindPointer();
    document.addEventListener('keydown', (e) => {
      if (!this.mode || !this.active || isTyping(e)) return;
      if ((e.code === 'Delete' || e.code === 'Backspace') && this.selected) { h.triggers.remove(this.selected); this.select(null); h.changed(); }
      if (e.code === 'Escape') this.select(null);
    });
    this.sync(); this.renderList(); this.renderProps();
  }

  // ---------- copy / paste / clone (global editor shortcuts, Shift+drag) ----------
  hasSelection(): boolean { return this.sel() !== undefined; }

  /** the selected trigger as JSON (every property), or null */
  copySelection(): string | null { const d = this.sel(); return d ? JSON.stringify(d) : null; }

  /** add a copy of a copied trigger, standing at the view point (height kept unless that is far from the surface in view) */
  pasteAt(json: string, at: THREE.Vector3): TriggerDef {
    const src = JSON.parse(json) as TriggerDef;
    const d = this.copyOf(src);
    let x = at.x;
    const y = Math.abs(src.pos[1] - at.y) > 4 ? at.y - 0.3 + src.size[1] / 2 : src.pos[1];
    while (this.h.triggers.defs.some((o) => Math.abs(o.pos[0] - x) < 0.05 && Math.abs(o.pos[1] - y) < 0.05 && Math.abs(o.pos[2] - at.z) < 0.05)) x += Math.max(0.5, src.size[0]);
    d.pos = [x, y, at.z];
    this.h.triggers.add(d); this.select(d.id); this.h.changed();
    this.h.shell.setStatus(`pasted ${d.name}`);
    return d;
  }

  /** duplicate the selected trigger in place and select the copy (Shift+drag moves it) */
  cloneSelected(): TriggerDef | null {
    const src = this.sel();
    if (!src) return null;
    const d = this.copyOf(src);
    this.h.triggers.add(d); this.select(d.id); this.h.changed();
    this.h.shell.setStatus(`cloned ${d.name}`);
    return d;
  }

  /** deep copy with a fresh id and a "copy" name; nothing is left out (kind, size, mode, target, zone flags, launch …) */
  private copyOf(src: TriggerDef): TriggerDef {
    const d = JSON.parse(JSON.stringify(src)) as TriggerDef;
    d.id = this.h.triggers.nextId();
    d.name = src.name.replace(/ copy( \d+)?$/, '') + ' copy';
    return d;
  }

  /** redraw everything from the trigger set (after undo / redo replaced it) */
  refresh(): void {
    if (this.selected && !this.sel()) this.selected = null;
    this.sync(); this.renderList(); this.renderProps();
  }

  get selectedId(): string | null { return this.selected; }
  selectedPos(): THREE.Vector3 | null { const d = this.sel(); return d ? new THREE.Vector3(...d.pos) : null; }
  private sel(): TriggerDef | undefined { return this.h.triggers.defs.find((d) => d.id === this.selected); }

  setMode(on: boolean): void { this.mode = on; this.applyVisibility(); if (!on) { this.drag = null; this.manip.group.visible = false; } }
  applyVisibility(): void { this.root.visible = this.mode || this.h.flags.showBoxes; this.icons.visible = this.mode; }

  select(id: string | null): void { this.selected = id; this.sync(); this.renderList(); this.renderProps(); }

  // ---------- 3D boxes ----------
  /** rebuild / restyle the boxes after the trigger set changed */
  sync(): void {
    const defs = this.h.triggers.defs;
    for (const [id, v] of this.visuals) if (!defs.some((d) => d.id === id)) { this.root.remove(v.g); v.fill.geometry.dispose(); v.edges.geometry.dispose(); this.visuals.delete(id); }
    const box = new THREE.BoxGeometry(1, 1, 1);
    for (const d of defs) {
      let v = this.visuals.get(d.id);
      if (!v) {
        const g = new THREE.Group();
        const fill = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: KIND_COLOR[d.kind], transparent: true, opacity: 0.12, depthWrite: false }));
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: KIND_COLOR[d.kind], depthTest: false, transparent: true }));
        edges.renderOrder = 10;
        fill.userData.trigId = d.id;
        g.add(fill, edges); this.root.add(g);
        v = { g, fill, edges }; this.visuals.set(d.id, v);
      }
      const col = KIND_COLOR[d.kind];
      (v.fill.material as THREE.MeshBasicMaterial).color.setHex(col);
      (v.edges.material as THREE.LineBasicMaterial).color.setHex(col);
      (v.fill.material as THREE.MeshBasicMaterial).opacity = d.id === this.selected ? 0.25 : d.enabled ? 0.1 : 0.03;
      v.g.position.set(...d.pos); v.g.scale.set(...d.size);
    }
    this.syncArea();
    this.applyVisibility();
  }

  /** boxes and icons exist for every trigger, but only those inside the edit area (and the selected one) are shown */
  private syncArea(): void {
    const area = this.h.area, items = [];
    for (const d of this.h.triggers.defs) {
      const inside = area.contains(d.pos[0], d.pos[1], d.pos[2]) || d.id === this.selected;
      const v = this.visuals.get(d.id);
      if (v) v.g.visible = inside;
      if (inside) { const c = new THREE.Color(KIND_COLOR[d.kind]); items.push({ id: d.id, x: d.pos[0], y: d.pos[1], z: d.pos[2], r: c.r, g: c.g, b: c.b }); }
    }
    this.icons.set(items, this.selected);
  }

  /** the edit area moved or resized */
  areaChanged(): void { this.syncArea(); }

  frameUpdate(): void {
    const d = this.sel();
    this.manip.group.visible = this.mode && this.active && !!d;
    if (d && this.mode && this.active) this.manip.place(new THREE.Vector3(...d.pos));
    if (this.drag) { if (d) { const v = this.visuals.get(d.id); if (v) { v.g.position.set(...d.pos); v.g.scale.set(...d.size); } this.syncArea(); } }
  }

  // ---------- pointer ----------
  private bindPointer(): void {
    const cv = this.h.canvas;
    const rayOf = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.h.camera);
      return { ro: this.ray.ray.origin.clone(), rd: this.ray.ray.direction.clone() };
    };
    cv.addEventListener('pointerdown', (e) => {
      if (!this.mode || !this.active || e.button !== 0 || e.altKey) return;
      const { ro, rd } = rayOf(e);
      let d = this.sel();
      if (d) {
        const P = new THREE.Vector3(...d.pos);
        this.manip.place(P);
        const hnd = this.manip.pick(ro, rd);
        if (hnd >= 0) {
          const start = this.manip.beginDrag(hnd, ro, rd, P);
          if (!start) return;
          if (e.shiftKey) d = this.cloneSelected() ?? d;   // Shift+drag = copy: the clone (every property) is what moves
          this.hot = hnd; this.manip.setHot(hnd);
          this.drag = { id: d.id, handle: hnd, startPos: P.clone(), ...start };
          try { cv.setPointerCapture(e.pointerId); } catch { /* best effort */ }
          e.stopPropagation();
          return;
        }
      }
      const r = cv.getBoundingClientRect();
      const icon = this.icons.pick(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1, this.h.camera, r.width, r.height);
      if (icon) { this.select(icon); return; }
      const hits = this.ray.intersectObjects([...this.visuals.values()].filter((v) => v.g.visible).map((v) => v.fill), false);
      this.select(hits.length ? (hits[0].object.userData.trigId as string) : null);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.mode || !this.active) return;
      const { ro, rd } = rayOf(e);
      if (this.drag) { this.dragTo(e, ro, rd); return; }
      const hnd = this.sel() ? this.manip.pick(ro, rd) : -1;
      if (hnd !== this.hot) { this.hot = hnd; this.manip.setHot(hnd); }
    });
    const end = () => { this.drag = null; this.hot = -1; this.manip.setHot(-1); };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  }

  private dragTo(e: PointerEvent, ro: THREE.Vector3, rd: THREE.Vector3): void {
    const drag = this.drag!;
    const d = this.sel(); if (!d) return;
    const delta = this.manip.dragDelta(drag.handle, ro, rd, drag.startS, drag.startHit, drag.startPos);
    const np = drag.startPos.clone().add(delta);
    if ((e.ctrlKey || e.metaKey) !== this.snap) {   // snap on by default (0.25 m); Ctrl inverts
      for (let i = 0; i < 3; i++) {
        if (Math.abs(delta.getComponent(i)) > 1e-6) np.setComponent(i, Math.round(np.getComponent(i) / 0.25) * 0.25);
        else np.setComponent(i, drag.startPos.getComponent(i));
      }
    }
    d.pos = [np.x, np.y, np.z];
    this.h.changed(); syncPositionInputs(this.props, d);
  }

  // ---------- panel ----------
  private buildPane(): void {
    this.pane.append(el('h3', '', 'Add trigger (at view centre)'));
    const grid = el('div', 'row'); grid.style.flexWrap = 'wrap';
    for (const k of TRIGGER_KINDS) {
      const b = el('button', '', k); b.style.borderColor = '#' + KIND_COLOR[k].toString(16).padStart(6, '0');
      b.addEventListener('click', () => {
        const d = defaultTrigger(k, this.h.triggers.nextId(), this.h.getViewPoint());
        this.h.triggers.add(d); this.select(d.id); this.h.changed();
      });
      grid.append(b);
    }
    this.pane.append(grid, el('h3', '', 'Properties'), this.props);
    const sn = el('div', 'row'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = true;
    cb.addEventListener('change', () => { this.snap = cb.checked; });
    sn.append(el('label', '', 'snap 0.25 m'), cb); this.pane.append(sn);
    const sb = el('div', 'row'); const cb2 = el('input'); cb2.type = 'checkbox'; cb2.checked = this.h.flags.showBoxes;
    cb2.addEventListener('change', () => { this.h.flags.showBoxes = cb2.checked; this.applyVisibility(); });
    sb.append(el('label', '', 'boxes in play'), cb2); this.pane.append(sb);
    this.pane.append(el('div', 'hint', 'Boxes watch Lara\'s body centre. Hooks: app.hooks.on("trigger", e => …) or on("<your hook name>", …)'));
  }

  /** the triggers tell the outliner they changed; it redraws the one list */
  private renderList(): void { this.h.listChanged(); }

  /** what the outliner lists for triggers */
  outlinerSource(): OutlinerSource {
    const row = (d: TriggerDef) => ({ id: d.id, name: d.name + (d.enabled ? '' : ' (off)'), color: '#' + KIND_COLOR[d.kind].toString(16).padStart(6, '0') });
    return {
      kind: 'trigger', tab: this.tab,
      items: () => this.h.triggers.defs.map(row),
      query: (area, max) => {
        const near = this.h.triggers.defs.filter((d) => area.contains(d.pos[0], d.pos[1], d.pos[2]) || d.id === this.selected)
          .sort((a, b) => area.dist2(a.pos[0], a.pos[1], a.pos[2]) - area.dist2(b.pos[0], b.pos[1], b.pos[2]));
        return { total: this.h.triggers.defs.length, inArea: near.length, shown: near.slice(0, max).map(row) };
      },
      selectedId: () => this.selected, select: (id) => this.select(id),
      remove: (id) => { this.h.triggers.remove(id); if (this.selected === id) this.select(null); this.h.changed(); },
    };
  }

  private renderProps(): void {
    renderTriggerProps(this.props, this.sel(), {
      getViewPoint: () => this.h.getViewPoint(),
      getLightIds: () => this.h.getLightIds(),
      changed: () => this.h.changed(),
      refresh: () => { this.sync(); this.renderList(); this.renderProps(); },
      restyle: () => { this.sync(); this.renderList(); },
      duplicate: (d) => {
        const c: TriggerDef = JSON.parse(JSON.stringify(d)); c.id = this.h.triggers.nextId(); c.name = d.name + ' copy'; c.pos[0] += d.size[0];
        this.h.triggers.add(c); this.select(c.id); this.h.changed();
      },
      fire: (d) => this.h.triggers.fire(d, 'manual'),
    });
  }
}
