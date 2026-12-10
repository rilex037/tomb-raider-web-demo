import { T } from '@/modules/lara';
import { el } from '@/modules/editor/ui/dom';
import type { EditorShell } from '@/modules/editor/EditorShell';

const DEFAULTS = JSON.parse(JSON.stringify(T));

/** The Tuning tab: every number of Lara's tuning table, live. Saved with the level. */
export class TuningPane {
  private pane = el('div');

  constructor(shell: EditorShell) {
    this.refresh();
    shell.addTab('Tuning', this.pane);
  }

  /** rebuild the fields from the live tuning table (also after undo / redo) */
  refresh(): void {
    const pane = this.pane;
    pane.textContent = '';
    pane.append(el('h3', '', 'Tuning (metres, seconds)'), el('div', 'hint', 'Live: every value here is modules/lara/tuning.ts. Saved into level.json.'));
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
    reset.addEventListener('click', () => { Object.assign(T, JSON.parse(JSON.stringify(DEFAULTS))); this.refresh(); });
    pane.append(reset);
  }
}
