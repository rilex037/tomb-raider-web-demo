import { el, injectEditorCss } from '@/modules/editor/ui/dom';

/**
 * The editor window: a side panel with tabs, a status line and the load buttons.
 * Panes (lights, triggers, Lara, tuning) register themselves with addTab(); the shell knows nothing about them.
 */
export interface ShellHost {
  onLoadFiles(files: File[]): void;
  onLoadState(file: File): void;
}

export class EditorShell {
  readonly panel = el('div');
  /** where non-default panes live */
  readonly extra = el('div');
  /** undo / redo / copy / paste buttons (filled by the Editor) */
  readonly toolbar = el('div', 'bar');
  private tabBar = el('div', 'tabs');
  private tabs: Array<{ name: string; btn: HTMLButtonElement; pane: HTMLElement; cb?: (on: boolean) => void }> = [];
  private statusEl = el('div');
  private mode = false;
  private current = '';
  private tabListeners: Array<(name: string) => void> = [];

  constructor(host: ShellHost) {
    injectEditorCss();
    this.panel.id = 'lr-panel'; this.panel.style.display = 'none';
    document.body.appendChild(this.panel);
    this.statusEl.id = 'lr-status'; this.statusEl.style.display = 'none';
    document.body.appendChild(this.statusEl);
    this.panel.append(this.toolbar, this.tabBar, this.extra);
    this.panel.append(this.buildFooter(host));
  }

  get editing(): boolean { return this.mode; }
  get activeTab(): string { return this.current; }
  onTabChange(fn: (name: string) => void): void { this.tabListeners.push(fn); }

  /** register a tab; the first one registered is shown first */
  addTab(name: string, pane: HTMLElement, cb?: (on: boolean) => void): void {
    const btn = el('button', '', name);
    btn.addEventListener('click', () => this.showTab(name));
    this.tabBar.append(btn);
    this.tabs.push({ name, btn, pane, cb });
    this.extra.append(pane);
    if (this.tabs.length > 1) pane.style.display = 'none';
    else { btn.classList.add('on'); this.current = name; }
  }

  showTab(name: string): void {
    for (const t of this.tabs) {
      const on = t.name === name;
      t.pane.style.display = on ? '' : 'none';
      t.btn.classList.toggle('on', on);
      t.cb?.(on);
    }
    this.current = name;
    this.tabListeners.forEach((f) => f(name));
  }

  setMode(on: boolean): void {
    this.mode = on;
    this.panel.style.display = on ? 'block' : 'none';
    this.statusEl.style.display = 'block';
    this.statusEl.textContent = on ? 'LIGHT RIG EDITOR — TAB: back to play' : 'TAB — light rig editor · click to play';
  }

  setStatus(msg: string): void { if (this.mode) this.statusEl.textContent = msg; }

  private buildFooter(host: ShellHost): HTMLElement {
    const footer = el('footer');
    const files = el('input'); files.type = 'file'; files.accept = '.bin,.json,.zip'; files.multiple = true; files.style.display = 'none';
    files.addEventListener('change', () => {
      const picked = [...files.files ?? []];
      files.value = '';
      if (picked.length) host.onLoadFiles(picked);
    });
    const state = el('input'); state.type = 'file'; state.accept = '.json'; state.style.display = 'none';
    state.addEventListener('change', () => { const f = state.files?.[0]; state.value = ''; if (f) host.onLoadState(f); });
    document.body.append(files, state);
    const load = el('button', '', 'load'); load.addEventListener('click', () => files.click());
    const loadState = el('button', '', 'load state'); loadState.addEventListener('click', () => state.click());
    footer.append(load, loadState);
    return footer;
  }
}
