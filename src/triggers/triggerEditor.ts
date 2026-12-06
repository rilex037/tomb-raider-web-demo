import * as THREE from 'three';
import { TranslateGizmo, lineParam, GIZ_SNAP, type LightEditor } from '@/editor/editor';
import { KIND_COLOR, defaultTrigger, type TriggerDef, type TriggerKind, type TriggerSystem } from './triggers';
import type { LaraController } from '@/lara/controller';
import type { Hooks } from '@/lara/hooks';
import { T } from '@/lara/tuning';

// Editor tabs for gameplay authoring: Triggers (boxes + properties), Lara (spawn, teleport,
// god mode, live hook log) and Tuning (every number in tuning.ts, live).

export interface TriggerEditorHost {
  scene: THREE.Scene; camera: THREE.PerspectiveCamera; canvas: HTMLCanvasElement;
  ed: LightEditor; triggers: TriggerSystem; lara: LaraController; hooks: Hooks;
  getViewPoint(): THREE.Vector3;               // surface in the middle of the view
  getLightIds(): string[];
  setSpawn(p: THREE.Vector3): void;
  respawn(): void;
  changed(): void;                              // persist
  flags: { god: boolean; showBoxes: boolean; hud: boolean; zoneDebug: boolean };
  setInputMode(m: 'tank' | 'camera'): void;
  getInputMode(): 'tank' | 'camera';
}

const KINDS = Object.keys(KIND_COLOR) as TriggerKind[];
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
};
const TUNING_DEFAULTS = JSON.parse(JSON.stringify(T));

export class TriggerEditor {
  private pane = el('div');
  private list = el('div');
  private props = el('div');
  private selected: string | null = null;
  private visuals = new Map<string, { g: THREE.Group; fill: THREE.Mesh; edges: THREE.LineSegments }>();
  private root = new THREE.Group();
  private manip: TranslateGizmo;
  private hot = -1;
  private drag: { id: string; handle: number; startPos: THREE.Vector3; startS: number; startHit: THREE.Vector3 } | null = null;
  private ray = new THREE.Raycaster();
  private mode = false;
  private active = false;
  private snap = true;
  private logEl = el('div', 'hint');
  private hpEl = el('span', 'val');

  constructor(private h: TriggerEditorHost) {
    h.scene.add(this.root);
    this.manip = new TranslateGizmo(h.camera, h.scene);
    this.manip.group.visible = false;
    h.triggers.changed = () => { this.sync(); this.renderList(); };
    this.buildTriggerPane();
    h.ed.addTab('Triggers', this.pane, (on) => { this.active = on; this.manip.group.visible = false; });
    this.buildLaraPane();
    this.buildTuningPane();
    this.bindPointer();
    document.addEventListener('keydown', (e) => {
      if (!this.mode || !this.active) return;
      const t = e.target as HTMLElement;
      if (t && ['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName)) return;
      if ((e.code === 'Delete' || e.code === 'Backspace') && this.selected) { h.triggers.remove(this.selected); this.select(null); h.changed(); }
      if (e.code === 'Escape') this.select(null);
    });
    this.sync(); this.renderList();
  }

  get selectedId(): string | null { return this.selected; }
  selectedPos(): THREE.Vector3 | null { const d = this.sel(); return d ? new THREE.Vector3(...d.pos) : null; }
  private sel(): TriggerDef | undefined { return this.h.triggers.defs.find((d) => d.id === this.selected); }

  setMode(on: boolean): void { this.mode = on; this.applyVisibility(); if (!on) { this.drag = null; this.manip.group.visible = false; } }
  applyVisibility(): void { this.root.visible = this.mode || this.h.flags.showBoxes; }

  // ---------- 3D boxes ----------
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
    this.applyVisibility();
  }

  frameUpdate(): void {
    const d = this.sel();
    this.manip.group.visible = this.mode && this.active && !!d;
    if (d && this.mode && this.active) this.manip.place(new THREE.Vector3(...d.pos));
    this.hpEl.textContent = `${Math.round(this.h.lara.health)} hp`;
    if (this.mode) {
      const lines = this.h.hooks.log.slice(-7).map((l) => `${l.type}${briefly(l.e)}`);
      this.logEl.textContent = lines.join('\n');
    }
    for (const [id, v] of this.visuals) { const d2 = this.h.triggers.defs.find((x) => x.id === id); if (d2) { v.g.position.set(...d2.pos); v.g.scale.set(...d2.size); } }
  }

  // ---------- selection / pointer ----------
  select(id: string | null): void { this.selected = id; this.sync(); this.renderList(); this.renderProps(); }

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
      const d = this.sel();
      if (d) {
        const P = new THREE.Vector3(...d.pos);
        this.manip.place(P);
        const hnd = this.manip.pick(ro, rd);
        if (hnd >= 0) {
          let startS = 0, startHit = new THREE.Vector3();
          if (hnd < 3) { const ax = new THREE.Vector3(); ax.setComponent(hnd, 1); startS = lineParam(ro, rd, P, ax); }
          else {
            const n = new THREE.Vector3(); n.setComponent(hnd - 3, 1);
            const den = rd.dot(n); if (Math.abs(den) < 1e-7) return;
            startHit = ro.clone().addScaledVector(rd, Math.max(0, P.clone().sub(ro).dot(n) / den));
          }
          this.hot = hnd; this.manip.setHot(hnd);
          this.drag = { id: d.id, handle: hnd, startPos: P.clone(), startS, startHit };
          try { cv.setPointerCapture(e.pointerId); } catch { /* best effort */ }
          e.stopPropagation();
          return;
        }
      }
      const hits = this.ray.intersectObjects([...this.visuals.values()].map((v) => v.fill), false);
      this.select(hits.length ? (hits[0].object.userData.trigId as string) : null);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.mode || !this.active) return;
      const { ro, rd } = rayOf(e);
      if (this.drag) {
        const d = this.sel(); if (!d) return;
        const delta = this.manip.dragDelta(this.drag.handle, ro, rd, this.drag.startS, this.drag.startHit, this.drag.startPos);
        const np = this.drag.startPos.clone().add(delta);
        if (e.shiftKey !== this.snap) {            // snap on by default (0.5 m = one click); Shift inverts
          for (let i = 0; i < 3; i++) {
            if (Math.abs(delta.getComponent(i)) > 1e-6) np.setComponent(i, Math.round(np.getComponent(i) / 0.25) * 0.25);
            else np.setComponent(i, this.drag.startPos.getComponent(i));
          }
        }
        void GIZ_SNAP;
        d.pos = [np.x, np.y, np.z];
        this.h.changed(); this.syncInputs();
        return;
      }
      const hnd = this.sel() ? this.manip.pick(ro, rd) : -1;
      if (hnd !== this.hot) { this.hot = hnd; this.manip.setHot(hnd); }
    });
    const end = () => { this.drag = null; this.hot = -1; this.manip.setHot(-1); };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  }

  // ---------- panes ----------
  private buildTriggerPane(): void {
    this.pane.append(el('h3', '', 'Add trigger (at view centre)'));
    const grid = el('div', 'row'); grid.style.flexWrap = 'wrap';
    for (const k of KINDS) {
      const b = el('button', '', k); b.style.borderColor = '#' + KIND_COLOR[k].toString(16).padStart(6, '0');
      b.addEventListener('click', () => {
        const d = defaultTrigger(k, this.h.triggers.nextId(), this.h.getViewPoint());
        this.h.triggers.add(d); this.select(d.id); this.h.changed();
      });
      grid.append(b);
    }
    this.pane.append(grid, el('h3', '', 'Triggers'), this.list, el('h3', '', 'Properties'), this.props);
    const sn = el('div', 'row'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = true;
    cb.addEventListener('change', () => { this.snap = cb.checked; });
    sn.append(el('label', '', 'snap 0.25 m'), cb); this.pane.append(sn);
    const sb = el('div', 'row'); const cb2 = el('input'); cb2.type = 'checkbox'; cb2.checked = this.h.flags.showBoxes;
    cb2.addEventListener('change', () => { this.h.flags.showBoxes = cb2.checked; this.applyVisibility(); });
    sb.append(el('label', '', 'boxes in play'), cb2); this.pane.append(sb);
    this.pane.append(el('div', 'hint', 'Boxes watch Lara\'s body centre. Hooks: app.hooks.on("trigger", e => …) or on("<your hook name>", …)'));
  }

  private renderList(): void {
    this.list.textContent = '';
    for (const d of this.h.triggers.defs) {
      const row = el('div', 'lrow' + (d.id === this.selected ? ' sel' : ''));
      const dot = el('span', 'dot'); dot.style.background = '#' + KIND_COLOR[d.kind].toString(16).padStart(6, '0');
      const nm = el('span', 'nm', d.name + (d.enabled ? '' : ' (off)'));
      const del = el('button', 'del', '×');
      del.addEventListener('click', (e) => { e.stopPropagation(); this.h.triggers.remove(d.id); if (this.selected === d.id) this.select(null); this.h.changed(); });
      row.append(dot, nm, del); row.addEventListener('click', () => this.select(d.id));
      this.list.append(row);
    }
    if (!this.h.triggers.defs.length) this.list.append(el('div', 'hint', 'none yet'));
  }

  private num(label: string, get: () => number, set: (v: number) => void, step = 0.25): HTMLDivElement {
    const r = el('div', 'row'); r.append(el('label', '', label));
    const i = el('input'); i.type = 'number'; i.step = String(step); i.value = String(+get().toFixed(3));
    i.addEventListener('input', () => { const v = +i.value; if (Number.isFinite(v)) { set(v); this.h.changed(); } });
    r.append(i); return r;
  }
  private vec(label: string, arr: number[], min?: number): HTMLDivElement {
    const r = el('div', 'row'); const lb = el('label', '', label); lb.style.flex = '0 0 58px'; r.append(lb);
    for (let k = 0; k < 3; k++) {
      const i = el('input'); i.type = 'number'; i.step = '0.25'; i.style.width = '40px'; i.value = String(+arr[k].toFixed(3));
      i.dataset.vec = label; i.dataset.k = String(k);
      i.addEventListener('input', () => { const v = +i.value; if (Number.isFinite(v)) { arr[k] = min !== undefined ? Math.max(min, v) : v; this.h.changed(); } });
      r.append(i);
    }
    return r;
  }
  private syncInputs(): void {
    const d = this.sel(); if (!d) return;
    this.props.querySelectorAll<HTMLInputElement>('input[data-vec="position"]').forEach((i) => { i.value = String(+d.pos[+i.dataset.k!].toFixed(3)); });
  }

  private renderProps(): void {
    const p = this.props; p.textContent = '';
    const d = this.sel();
    if (!d) { p.append(el('div', 'hint', 'select a trigger (list or box)')); return; }
    const nameRow = el('div', 'row'); nameRow.append(el('label', '', 'name'));
    const ni = el('input'); ni.type = 'text'; ni.value = d.name; ni.addEventListener('input', () => { d.name = ni.value; this.renderList(); this.h.changed(); }); nameRow.append(ni); p.append(nameRow);

    const sel = (label: string, opts: string[], cur: string, set: (v: string) => void) => {
      const r = el('div', 'row'); r.append(el('label', '', label));
      const s = el('select'); for (const o of opts) { const op = el('option', '', o); op.value = o; s.append(op); } s.value = cur;
      s.addEventListener('change', () => { set(s.value); this.h.changed(); }); r.append(s); return r;
    };
    const chk = (label: string, cur: boolean, set: (v: boolean) => void) => {
      const r = el('div', 'row'); r.append(el('label', '', label));
      const c = el('input'); c.type = 'checkbox'; c.checked = cur; c.addEventListener('change', () => { set(c.checked); this.h.changed(); }); r.append(c); return r;
    };
    p.append(sel('kind', KINDS, d.kind, (v) => { d.kind = v as TriggerKind; const f = defaultTrigger(d.kind, d.id, new THREE.Vector3(...d.pos)); Object.assign(d, { to: f.to, amount: f.amount, text: f.text, lightId: f.lightId, lightOp: f.lightOp, hook: f.hook, launch: f.launch, zone: f.zone }); this.sync(); this.renderList(); this.renderProps(); }));
    p.append(sel('fires on', ['enter', 'exit', 'stay', 'action'], d.on, (v) => { d.on = v as TriggerDef['on']; }));
    p.append(chk('once', d.once, (v) => { d.once = v; }), chk('enabled', d.enabled, (v) => { d.enabled = v; this.sync(); this.renderList(); }));
    p.append(this.vec('position', d.pos), this.vec('size', d.size, 0.1));

    const text = (label: string, get: () => string, set: (v: string) => void) => {
      const r = el('div', 'row'); r.append(el('label', '', label));
      const i = el('input'); i.type = 'text'; i.value = get(); i.addEventListener('input', () => { set(i.value); this.h.changed(); }); r.append(i); return r;
    };
    switch (d.kind) {
      case 'teleport': case 'checkpoint': {
        d.to = d.to ?? [d.pos[0], d.pos[1], d.pos[2]];
        p.append(this.vec(d.kind === 'teleport' ? 'to' : 'respawn at', d.to));
        const b = el('button', '', 'set from view centre'); b.addEventListener('click', () => { const v = this.h.getViewPoint(); d.to = [v.x, v.y, v.z]; this.h.changed(); this.renderProps(); }); p.append(b);
        break;
      }
      case 'damage': case 'heal': p.append(this.num('amount hp', () => d.amount ?? 10, (v) => { d.amount = v; }, 5)); break;
      case 'message': p.append(text('text', () => d.text ?? '', (v) => { d.text = v; })); break;
      case 'light': {
        p.append(sel('light', this.h.getLightIds(), d.lightId ?? '', (v) => { d.lightId = v; }), sel('op', ['on', 'off', 'toggle'], d.lightOp ?? 'toggle', (v) => { d.lightOp = v as 'on' | 'off' | 'toggle'; }));
        break;
      }
      case 'hook': p.append(text('hook name', () => d.hook ?? '', (v) => { d.hook = v; })); break;
      case 'launch': {
        d.launch = d.launch ?? [4, 9];
        p.append(this.num('forward m/s', () => d.launch![0], (v) => { d.launch![0] = v; }, 0.5), this.num('up m/s', () => d.launch![1], (v) => { d.launch![1] = v; }, 0.5));
        break;
      }
      case 'zone': {
        const z = (d.zone = d.zone ?? {});
        p.append(chk('no grab', !!z.noGrab, (v) => { z.noGrab = v; }), chk('no jump', !!z.noJump, (v) => { z.noJump = v; }),
          chk('no climb', !!z.noClimb, (v) => { z.noClimb = v; }), chk('no control', !!z.noControl, (v) => { z.noControl = v; }),
          chk('slippery', !!z.slippery, (v) => { z.slippery = v; }),
          this.num('speed ×', () => z.speedScale ?? 1, (v) => { z.speedScale = v; }, 0.1), this.num('gravity ×', () => z.gravityScale ?? 1, (v) => { z.gravityScale = v; }, 0.1));
        break;
      }
      default: break;
    }
    const dup = el('button', '', 'duplicate'); dup.addEventListener('click', () => {
      const c: TriggerDef = JSON.parse(JSON.stringify(d)); c.id = this.h.triggers.nextId(); c.name = d.name + ' copy'; c.pos[0] += d.size[0];
      this.h.triggers.add(c); this.select(c.id); this.h.changed();
    });
    const test = el('button', '', 'fire now'); test.addEventListener('click', () => this.h.triggers.fire(d, 'manual'));
    const r = el('div', 'row'); r.append(dup, test); p.append(r);
  }

  private buildLaraPane(): void {
    const pane = el('div');
    const btn = (t: string, f: () => void) => { const b = el('button', '', t); b.addEventListener('click', f); return b; };
    pane.append(el('h3', '', 'Lara'));
    const r0 = el('div', 'row'); r0.append(el('label', '', 'health'), this.hpEl); pane.append(r0);
    const r1 = el('div', 'row'); r1.style.flexWrap = 'wrap';
    r1.append(btn('Lara → view centre', () => { this.h.lara.teleport(this.h.getViewPoint().add(new THREE.Vector3(0, 0.05, 0))); }),
      btn('set spawn here', () => { const v = this.h.getViewPoint(); this.h.setSpawn(v); this.h.changed(); }),
      btn('respawn', () => this.h.respawn()), btn('heal', () => this.h.lara.heal(100)), btn('kill', () => this.h.lara.kill('editor')));
    pane.append(r1);
    const flag = (label: string, get: () => boolean, set: (v: boolean) => void) => {
      const r = el('div', 'row'); r.append(el('label', '', label));
      const c = el('input'); c.type = 'checkbox'; c.checked = get(); c.addEventListener('change', () => set(c.checked)); r.append(c); pane.append(r);
    };
    flag('god mode', () => this.h.flags.god, (v) => { this.h.flags.god = v; });
    flag('HUD', () => this.h.flags.hud, (v) => { this.h.flags.hud = v; });
    const mr = el('div', 'row'); mr.append(el('label', '', 'controls'));
    const ms = el('select'); for (const o of ['tank', 'camera']) { const op = el('option', '', o); op.value = o; ms.append(op); } ms.value = this.h.getInputMode();
    ms.addEventListener('change', () => this.h.setInputMode(ms.value as 'tank' | 'camera')); mr.append(ms); pane.append(mr);
    pane.append(el('h3', '', 'Hook log'), this.logEl);
    this.logEl.style.whiteSpace = 'pre'; this.logEl.style.minHeight = '90px';
    this.h.ed.addTab('Lara', pane, () => { /* nothing */ });
  }

  private buildTuningPane(): void {
    const pane = el('div');
    const fill = () => {
      pane.textContent = '';
      pane.append(el('h3', '', 'Tuning (metres, seconds)'), el('div', 'hint', 'Live: every value here is src/lara/tuning.ts. Saved into level.json.'));
      const add = (obj: Record<string, unknown>, key: string, path: string) => {
        const v = obj[key];
        if (typeof v === 'number') {
          const r = el('div', 'row'); const lb = el('label', '', path); lb.style.flex = '0 0 130px'; lb.style.fontSize = '11px';
          const i = el('input'); i.type = 'number'; i.step = String(Math.abs(v) < 2 ? 0.05 : 0.25); i.value = String(v); i.style.width = '64px';
          i.addEventListener('input', () => { const n = +i.value; if (Number.isFinite(n)) obj[key] = n; });
          r.append(lb, i); pane.append(r);
        } else if (v && typeof v === 'object') for (const k of Object.keys(v)) add(v as Record<string, unknown>, k, `${path}.${k}`);
      };
      for (const k of Object.keys(T)) add(T as unknown as Record<string, unknown>, k, k);
      const reset = el('button', '', 'reset to defaults');
      reset.addEventListener('click', () => { Object.assign(T, JSON.parse(JSON.stringify(TUNING_DEFAULTS))); fill(); });
      pane.append(reset);
    };
    fill();
    this.h.ed.addTab('Tuning', pane);
  }
}

function briefly(e: unknown): string {
  if (!e || typeof e !== 'object') return '';
  const o = e as Record<string, unknown>;
  const bits: string[] = [];
  for (const k of ['from', 'to', 'kind', 'foot', 'fall', 'damage', 'clip', 'event', 'name', 'phase', 'ledgeY']) {
    if (o[k] !== undefined) bits.push(`${k}=${typeof o[k] === 'number' ? (o[k] as number).toFixed(2) : String(o[k])}`);
  }
  return bits.length ? '  ' + bits.join(' ') : '';
}
