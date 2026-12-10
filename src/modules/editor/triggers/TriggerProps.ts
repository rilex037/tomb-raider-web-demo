import * as THREE from 'three';
import { KIND_COLOR, defaultTrigger, type TriggerDef, type TriggerKind } from '@/modules/triggers';
import { el } from '@/modules/editor/ui/dom';

export const TRIGGER_KINDS = Object.keys(KIND_COLOR) as TriggerKind[];

export interface TriggerPropsHost {
  getViewPoint(): THREE.Vector3;
  getLightIds(): string[];
  changed(): void;
  /** kind changed: redraw boxes, list and this panel */
  refresh(): void;
  /** name / enabled changed: redraw boxes and list only (the panel keeps its focus) */
  restyle(): void;
  duplicate(d: TriggerDef): void;
  fire(d: TriggerDef): void;
}

const num = (h: TriggerPropsHost, label: string, get: () => number, set: (v: number) => void, step = 0.25): HTMLDivElement => {
  const r = el('div', 'row'); r.append(el('label', '', label));
  const i = el('input'); i.type = 'number'; i.step = String(step); i.value = String(+get().toFixed(3));
  i.addEventListener('input', () => { const v = +i.value; if (Number.isFinite(v)) { set(v); h.changed(); } });
  r.append(i); return r;
};

const vec = (h: TriggerPropsHost, label: string, arr: number[], min?: number): HTMLDivElement => {
  const r = el('div', 'row'); const lb = el('label', '', label); lb.style.flex = '0 0 58px'; r.append(lb);
  for (let k = 0; k < 3; k++) {
    const i = el('input'); i.type = 'number'; i.step = '0.25'; i.style.width = '40px'; i.value = String(+arr[k].toFixed(3));
    i.dataset.vec = label; i.dataset.k = String(k);
    i.addEventListener('input', () => { const v = +i.value; if (Number.isFinite(v)) { arr[k] = min !== undefined ? Math.max(min, v) : v; h.changed(); } });
    r.append(i);
  }
  return r;
};

const select = (h: TriggerPropsHost, label: string, opts: string[], cur: string, set: (v: string) => void): HTMLDivElement => {
  const r = el('div', 'row'); r.append(el('label', '', label));
  const s = el('select'); for (const o of opts) { const op = el('option', '', o); op.value = o; s.append(op); } s.value = cur;
  s.addEventListener('change', () => { set(s.value); h.changed(); }); r.append(s); return r;
};
const check = (h: TriggerPropsHost, label: string, cur: boolean, set: (v: boolean) => void): HTMLDivElement => {
  const r = el('div', 'row'); r.append(el('label', '', label));
  const c = el('input'); c.type = 'checkbox'; c.checked = cur; c.addEventListener('change', () => { set(c.checked); h.changed(); }); r.append(c); return r;
};
const text = (h: TriggerPropsHost, label: string, get: () => string, set: (v: string) => void): HTMLDivElement => {
  const r = el('div', 'row'); r.append(el('label', '', label));
  const i = el('input'); i.type = 'text'; i.value = get(); i.addEventListener('input', () => { set(i.value); h.changed(); }); r.append(i); return r;
};

/** keep the position inputs in step while a box is dragged */
export function syncPositionInputs(box: HTMLElement, d: TriggerDef): void {
  box.querySelectorAll<HTMLInputElement>('input[data-vec="position"]').forEach((i) => { i.value = String(+d.pos[+i.dataset.k!].toFixed(3)); });
}

/** the property editor of one trigger */
export function renderTriggerProps(box: HTMLElement, d: TriggerDef | undefined, h: TriggerPropsHost): void {
  box.textContent = '';
  if (!d) { box.append(el('div', 'hint', 'select a trigger (list or box)')); return; }
  const nameRow = el('div', 'row'); nameRow.append(el('label', '', 'name'));
  const ni = el('input'); ni.type = 'text'; ni.value = d.name;
  ni.addEventListener('input', () => { d.name = ni.value; h.restyle(); h.changed(); });
  nameRow.append(ni); box.append(nameRow);

  box.append(select(h, 'kind', TRIGGER_KINDS, d.kind, (v) => {
    d.kind = v as TriggerKind;
    const f = defaultTrigger(d.kind, d.id, new THREE.Vector3(...d.pos));
    Object.assign(d, { to: f.to, amount: f.amount, text: f.text, lightId: f.lightId, lightOp: f.lightOp, hook: f.hook, launch: f.launch, zone: f.zone });
    h.refresh();
  }));
  box.append(select(h, 'fires on', ['enter', 'exit', 'stay', 'action'], d.on, (v) => { d.on = v as TriggerDef['on']; }));
  box.append(check(h, 'once', d.once, (v) => { d.once = v; }), check(h, 'enabled', d.enabled, (v) => { d.enabled = v; h.restyle(); }));
  box.append(vec(h, 'position', d.pos), vec(h, 'size', d.size, 0.1));

  switch (d.kind) {
    case 'teleport': case 'checkpoint': {
      d.to = d.to ?? [d.pos[0], d.pos[1], d.pos[2]];
      box.append(vec(h, d.kind === 'teleport' ? 'to' : 'respawn at', d.to));
      const b = el('button', '', 'set from view centre');
      b.addEventListener('click', () => { const v = h.getViewPoint(); d.to = [v.x, v.y, v.z]; h.changed(); h.refresh(); });
      box.append(b);
      break;
    }
    case 'damage': case 'heal': box.append(num(h, 'amount hp', () => d.amount ?? 10, (v) => { d.amount = v; }, 5)); break;
    case 'message': box.append(text(h, 'text', () => d.text ?? '', (v) => { d.text = v; })); break;
    case 'light':
      box.append(select(h, 'light', h.getLightIds(), d.lightId ?? '', (v) => { d.lightId = v; }),
        select(h, 'op', ['on', 'off', 'toggle'], d.lightOp ?? 'toggle', (v) => { d.lightOp = v as 'on' | 'off' | 'toggle'; }));
      break;
    case 'hook': box.append(text(h, 'hook name', () => d.hook ?? '', (v) => { d.hook = v; })); break;
    case 'launch':
      d.launch = d.launch ?? [4, 9];
      box.append(num(h, 'forward m/s', () => d.launch![0], (v) => { d.launch![0] = v; }, 0.5), num(h, 'up m/s', () => d.launch![1], (v) => { d.launch![1] = v; }, 0.5));
      break;
    case 'zone': {
      const z = (d.zone = d.zone ?? {});
      box.append(check(h, 'no grab', !!z.noGrab, (v) => { z.noGrab = v; }), check(h, 'no jump', !!z.noJump, (v) => { z.noJump = v; }),
        check(h, 'no climb', !!z.noClimb, (v) => { z.noClimb = v; }), check(h, 'no control', !!z.noControl, (v) => { z.noControl = v; }),
        check(h, 'slippery', !!z.slippery, (v) => { z.slippery = v; }),
        num(h, 'speed ×', () => z.speedScale ?? 1, (v) => { z.speedScale = v; }, 0.1), num(h, 'gravity ×', () => z.gravityScale ?? 1, (v) => { z.gravityScale = v; }, 0.1));
      break;
    }
    default: break;
  }
  const dup = el('button', '', 'duplicate'); dup.addEventListener('click', () => h.duplicate(d));
  const test = el('button', '', 'fire now'); test.addEventListener('click', () => h.fire(d));
  const r = el('div', 'row'); r.append(dup, test); box.append(r);
}
