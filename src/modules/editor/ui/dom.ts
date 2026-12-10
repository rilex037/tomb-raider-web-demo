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
#lr-panel footer{margin-top:10px;display:flex;flex-direction:column;gap:6px}
#lr-status{position:fixed;left:10px;bottom:10px;z-index:20;color:#d8cdb4;text-shadow:0 1px 2px #000;
  font:12px Consolas,Menlo,monospace;pointer-events:none;opacity:.9}
`;

export function injectEditorCss(): void {
  const style = el('style'); style.textContent = EDITOR_CSS; document.head.appendChild(style);
}
