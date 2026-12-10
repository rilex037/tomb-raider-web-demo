import * as THREE from 'three';
import type { LaraController } from '@/modules/lara';
import type { Hooks } from '@/modules/lara';
import { el } from '@/modules/editor/ui/dom';
import type { EditorShell } from '@/modules/editor/EditorShell';

export interface LaraPaneHost {
  shell: EditorShell;
  lara: LaraController;
  hooks: Hooks;
  getViewPoint(): THREE.Vector3;
  setSpawn(p: THREE.Vector3): void;
  respawn(): void;
  changed(): void;
  flags: { god: boolean; hud: boolean };
  setInputMode(m: 'tank' | 'camera'): void;
  getInputMode(): 'tank' | 'camera';
}

/** The Lara tab: spawn / teleport / heal / kill, god mode, control scheme, live hook log. */
export class LaraPane {
  private logEl = el('div', 'hint');
  private hpEl = el('span', 'val');

  constructor(private h: LaraPaneHost) {
    const pane = el('div');
    const btn = (t: string, f: () => void) => { const b = el('button', '', t); b.addEventListener('click', f); return b; };
    pane.append(el('h3', '', 'Lara'));
    const r0 = el('div', 'row'); r0.append(el('label', '', 'health'), this.hpEl); pane.append(r0);
    const r1 = el('div', 'row'); r1.style.flexWrap = 'wrap';
    r1.append(btn('Lara → view centre', () => { h.lara.teleport(h.getViewPoint().add(new THREE.Vector3(0, 0.05, 0))); }),
      btn('set spawn here', () => { h.setSpawn(h.getViewPoint()); h.changed(); }),
      btn('respawn', () => h.respawn()), btn('heal', () => h.lara.heal(100)), btn('kill', () => h.lara.kill('editor')));
    pane.append(r1);
    const flag = (label: string, get: () => boolean, set: (v: boolean) => void) => {
      const r = el('div', 'row'); r.append(el('label', '', label));
      const c = el('input'); c.type = 'checkbox'; c.checked = get(); c.addEventListener('change', () => set(c.checked)); r.append(c); pane.append(r);
    };
    flag('god mode', () => h.flags.god, (v) => { h.flags.god = v; });
    flag('HUD', () => h.flags.hud, (v) => { h.flags.hud = v; });
    const mr = el('div', 'row'); mr.append(el('label', '', 'controls'));
    const ms = el('select'); for (const o of ['tank', 'camera']) { const op = el('option', '', o); op.value = o; ms.append(op); } ms.value = h.getInputMode();
    ms.addEventListener('change', () => h.setInputMode(ms.value as 'tank' | 'camera')); mr.append(ms); pane.append(mr);
    pane.append(el('h3', '', 'Hook log'), this.logEl);
    this.logEl.style.whiteSpace = 'pre'; this.logEl.style.minHeight = '90px';
    h.shell.addTab('Lara', pane);
  }

  /** every frame while the editor is open */
  frameUpdate(): void {
    this.hpEl.textContent = `${Math.round(this.h.lara.health)} hp`;
    this.logEl.textContent = this.h.hooks.log.slice(-7).map((l) => `${l.type}${briefly(l.e)}`).join('\n');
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
