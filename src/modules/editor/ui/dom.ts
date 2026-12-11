/** DOM helpers shared by every editor pane. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export { isTyping } from '@/modules/input';

export const EDITOR_CSS = `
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
#lr-panel button:disabled{opacity:.38;cursor:default;background:#2c2416}
#lr-panel .bar{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px}
#lr-panel button.on{background:#5a481f;border-color:#c9a75a}
#lr-panel .lrow{display:flex;align-items:center;gap:6px;padding:2px 4px;border-radius:3px;cursor:pointer}
#lr-panel .lrow:hover{background:#241e14}
#lr-panel .lrow.sel{background:#4a3c1e;outline:1px solid #c9a75a}
#lr-panel .dot{width:10px;height:10px;border-radius:50%;flex:none}
#lr-panel .nm{flex:1}
#lr-panel .del{border:none;background:none;color:#8d7f63;padding:0 4px}
#lr-panel .del:hover{color:#e6b3b3}
#lr-panel .outl{max-height:190px;overflow-y:auto;border:1px solid #3a3122;border-radius:3px;padding:2px;margin-bottom:4px}
#lr-panel .tabs{display:flex;gap:4px;margin-bottom:6px;flex-wrap:wrap}
#lr-panel select,#lr-panel input[type=text]{background:#241e14;border:1px solid #4a3f28;color:#e6dcc2;border-radius:3px;padding:1px 4px;font:inherit;max-width:150px}
#lr-panel .hint{color:#8d7f63;margin-top:10px;font-size:11px}
#lr-panel footer{margin-top:10px;display:flex;flex-direction:column;gap:6px}
#lr-status{position:fixed;left:10px;bottom:10px;z-index:20;color:#d8cdb4;text-shadow:0 1px 2px #000;
  font:12px Consolas,Menlo,monospace;pointer-events:none;opacity:.9}
`;

export function injectEditorCss(): void {
  const style = el('style'); style.textContent = EDITOR_CSS; document.head.appendChild(style);
}

/** true while a text-like field has the keyboard (typing, native text undo / copy / paste must keep working). Sliders,
 *  checkboxes and buttons do NOT count, so Ctrl+Z / Ctrl+C / Ctrl+V still reach the editor after you drag a slider. */
export function isTextEntry(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  if (t.tagName === 'TEXTAREA' || t.isContentEditable) return true;
  if (t.tagName !== 'INPUT') return false;
  return !['range', 'checkbox', 'radio', 'color', 'button', 'file'].includes((t as HTMLInputElement).type);
}

/** labelled slider row used by the property panes; calls `set` on every input */
export function sliderRow(label: string, min: number, max: number, step: number, value: number, set: (v: number) => void, fmt?: (v: number) => string): HTMLDivElement {
  const row = el('div', 'row');
  row.append(el('label', '', label));
  const inp = el('input'); inp.type = 'range'; inp.min = String(min); inp.max = String(max); inp.step = String(step); inp.value = String(value);
  const f = fmt ?? ((v: number) => v.toFixed(step < 0.1 ? 2 : step < 1 ? 1 : 0));
  const val = el('span', 'val', f(value));
  inp.addEventListener('input', () => { set(+inp.value); val.textContent = f(+inp.value); });
  row.append(inp, val);
  return row;
}

export function checkRow(label: string, value: boolean, set: (v: boolean) => void): HTMLDivElement {
  const row = el('div', 'row'); row.append(el('label', '', label));
  const c = el('input'); c.type = 'checkbox'; c.checked = value;
  c.addEventListener('change', () => set(c.checked)); row.append(c);
  return row;
}

export function selectRow<T extends string>(label: string, opts: readonly T[], value: T, set: (v: T) => void): HTMLDivElement {
  const row = el('div', 'row'); row.append(el('label', '', label));
  const s = el('select'); for (const o of opts) { const op = el('option', '', o); op.value = o; s.append(op); } s.value = value;
  s.addEventListener('change', () => set(s.value as T)); row.append(s);
  return row;
}

export function colorRow(label: string, hex: string, set: (hex: string) => void): HTMLDivElement {
  const row = el('div', 'row'); row.append(el('label', '', label));
  const c = el('input'); c.type = 'color'; c.value = hex;
  c.addEventListener('input', () => set(c.value)); row.append(c);
  return row;
}
