import { el, injectEditorCss } from '@/modules/editor/ui/dom';

/**
 * The editor window: a side panel with tabs, a status line and the load buttons.
 * Panes (lights, triggers, Lara, tuning) register themselves with addTab(); the shell knows nothing about them.
 */
export interface ShellHost {
  /** a level: a 3dcraft project .zip, or level.bin + level.json */
  onLoadLevel(files: File[]): void;
  /** level data exported from this editor (lights, triggers, spawn, tuning, look …) */
  onLoadData(file: File): void;
  onExportData(): void;
  onToggleRecord(): void;
  /** a recording to play back */
  onLoadReplay(file: File): void;
  /** play every regression recording at once, or stop that run */
  onTogglePlayAll(): void;
}

export class EditorShell {
  readonly panel = el('div');
  /** where non-default panes live */
  readonly extra = el('div');
  /** undo / redo / copy / paste buttons (filled by the Editor) */
  readonly toolbar = el('div', 'bar');
  /** the single outliner (filled by the Editor) */
  readonly outlinerHost = el('div');
  private recBtn!: HTMLButtonElement;
  private allBtn!: HTMLButtonElement;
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
    this.panel.append(this.toolbar, this.outlinerHost, this.tabBar, this.extra);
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

  /** the record button shows whether a recording is running */
  setRecording(on: boolean): void { if (this.recBtn.classList.contains('on') === on) return; this.recBtn.textContent = on ? '■ stop rec' : '● record'; this.recBtn.classList.toggle('on', on); }

  /** the play-all button shows whether a run is going */
  setPlayingAll(on: boolean): void { if (this.allBtn.classList.contains('on') === on) return; this.allBtn.textContent = on ? '■ stop all' : '▶ play all tests'; this.allBtn.classList.toggle('on', on); }

  private buildFooter(host: ShellHost): HTMLElement {
    const footer = el('footer');
    const picker = (accept: string, multiple: boolean, cb: (files: File[]) => void): HTMLInputElement => {
      const inp = el('input'); inp.type = 'file'; inp.accept = accept; inp.multiple = multiple; inp.style.display = 'none';
      inp.addEventListener('change', () => { const picked = [...inp.files ?? []]; inp.value = ''; if (picked.length) cb(picked); });
      document.body.append(inp);
      return inp;
    };
    const level = picker('.zip,.bin,.json', true, (f) => host.onLoadLevel(f));
    const data = picker('.json', false, (f) => host.onLoadData(f[0]));
    const replay = picker('.json', false, (f) => host.onLoadReplay(f[0]));
    const btn = (label: string, title: string, fn: () => void): HTMLButtonElement => {
      const b = el('button', '', label); b.title = title; b.addEventListener('click', fn); return b;
    };
    const grid = (...b: HTMLButtonElement[]): HTMLElement => { const d = el('div', 'bar'); d.append(...b); return d; };
    this.recBtn = btn('● record', 'start / stop recording a run (R); the file downloads when you stop', () => host.onToggleRecord());
    this.allBtn = btn('▶ play all tests', 'load every recording in test/fixtures and play them all at once, in real time, each with its own ghost', () => host.onTogglePlayAll());
    footer.append(
      el('h3', '', 'Level'),
      grid(btn('load level', '3dcraft project .zip (or level.bin + level.json). The project\'s own lights are ignored.', () => level.click())),
      grid(btn('load level data', 'apply exported level data (lights, triggers, spawn, tuning, look) to the loaded level', () => data.click()),
        btn('export level data', 'save everything set up in the editor as one JSON file', () => host.onExportData())),
      el('h3', '', 'Replay'),
      grid(this.recBtn, btn('load replay', 'play back a recording', () => replay.click()), this.allBtn),
    );
    return footer;
  }
}
