import { el } from '@/modules/editor/ui/dom';
import type { EditorShell } from '@/modules/editor/EditorShell';

/** One kind of object the outliner lists (lights, triggers; enemies … later). */
export interface OutlinerSource {
  readonly kind: string;                     // filter label
  readonly tab: string;                      // tab that edits it
  items(): Array<{ id: string; name: string; color: string }>;
  selectedId(): string | null;
  select(id: string | null): void;
  remove(id: string): void;
}

/**
 * The single outliner: every object of every kind in one scrolling list, with a type filter. Clicking a row selects
 * it and opens the tab that edits that kind. Sources register themselves; the outliner knows nothing about them.
 */
export class Outliner {
  private sources: OutlinerSource[] = [];
  private filter = 'all';
  private count = el('span', 'val');
  private select = el('select');
  private list = el('div', 'outl');

  constructor(private shell: EditorShell) {
    const bar = el('div', 'row');
    bar.append(el('label', '', 'show'), this.select, this.count);
    this.select.addEventListener('change', () => { this.filter = this.select.value; this.refresh(); });
    shell.outlinerHost.append(el('h3', '', 'Outliner'), bar, this.list);
    this.rebuildFilter();
  }

  add(src: OutlinerSource): void { this.sources.push(src); this.rebuildFilter(); this.refresh(); }

  private rebuildFilter(): void {
    this.select.textContent = '';
    for (const k of ['all', ...this.sources.map((s) => s.kind)]) { const o = el('option', '', k); o.value = k; this.select.append(o); }
    this.select.value = this.filter;
  }

  refresh(): void {
    this.list.textContent = '';
    let n = 0;
    for (const src of this.sources) {
      if (this.filter !== 'all' && this.filter !== src.kind) continue;
      const sel = src.selectedId();
      for (const it of src.items()) {
        n++;
        const row = el('div', 'lrow' + (it.id === sel ? ' sel' : ''));
        const dot = el('span', 'dot'); dot.style.background = it.color;
        const del = el('button', 'del', '×'); del.title = 'delete';
        del.addEventListener('click', (e) => { e.stopPropagation(); src.remove(it.id); });
        const tag = el('span', 'val', src.kind); tag.style.cssText = 'flex:none;font-size:10px;opacity:.7';
        row.append(dot, el('span', 'nm', it.name), tag, del);
        row.addEventListener('click', () => this.pick(src, it.id));
        this.list.append(row);
      }
    }
    if (n === 0) this.list.append(el('div', 'hint', this.filter === 'all' ? 'nothing yet — add a light or a trigger' : `no ${this.filter}`));
    this.count.textContent = String(n);
    const sel = this.list.querySelector('.sel'); if (sel) (sel as HTMLElement).scrollIntoView({ block: 'nearest' });
  }

  /** select one object: open its tab first (that deselects the other kinds), then select it */
  private pick(src: OutlinerSource, id: string): void {
    this.shell.showTab(src.tab);
    for (const o of this.sources) if (o !== src) o.select(null);
    src.select(id);
  }
}
