import { el } from '@/modules/editor/ui/dom';
import type { EditorShell } from '@/modules/editor/EditorShell';
import type { EditArea } from '@/modules/editor/area/EditArea';

export interface OutlinerItem { id: string; name: string; color: string; }

/** One kind of object the outliner lists (lights, triggers; enemies … later). */
export interface OutlinerSource {
  readonly kind: string;                     // filter label
  readonly tab: string;                      // tab that edits it
  /** everything of this kind (small kinds; used when `query` is absent — those are never area-limited) */
  items(): OutlinerItem[];
  /** big kinds: only the objects inside the edit area (nearest first, at most `max`, the selected one always), and how many there are in all */
  query?(area: EditArea, max: number): { total: number; inArea: number; shown: OutlinerItem[] };
  selectedId(): string | null;
  select(id: string | null): void;
  remove(id: string): void;
}

const MAX_ROWS = 300;
const RADII = [5, 10, 20, 40, 80, 160, 320, Infinity];

/**
 * The single outliner: every object of every kind in one scrolling list, with a type filter and the edit-area radius
 * (the same sphere the in-world icons use). Clicking a row selects it and opens the tab that edits that kind.
 * Sources register themselves; the outliner knows nothing about them. Redraws are coalesced to one per frame, and only
 * the nearest few hundred rows are ever built, so 100k objects cost the same as 100.
 */
export class Outliner {
  private sources: OutlinerSource[] = [];
  private filter = 'all';
  private count = el('span', 'val');
  private select = el('select');
  private radius = el('input');
  private radiusVal = el('span', 'val');
  private list = el('div', 'outl');
  private pending = false;
  private lastSel = '';

  constructor(private shell: EditorShell, private area: EditArea) {
    const bar = el('div', 'row');
    bar.append(el('label', '', 'show'), this.select, this.count);
    this.select.addEventListener('change', () => { this.filter = this.select.value; this.refresh(); });
    const rbar = el('div', 'row');
    this.radius.type = 'range'; this.radius.min = '0'; this.radius.max = String(RADII.length - 1); this.radius.step = '1';
    this.radius.value = String(RADII.indexOf(area.radius) >= 0 ? RADII.indexOf(area.radius) : 3);
    this.radius.title = 'edit area: objects farther than this from the editor camera are not listed or drawn';
    this.radius.addEventListener('input', () => { area.setRadius(RADII[+this.radius.value]); this.showRadius(); });
    rbar.append(el('label', '', 'area'), this.radius, this.radiusVal);
    this.showRadius();
    shell.outlinerHost.append(el('h3', '', 'Outliner'), bar, rbar, this.list);
    area.onChange(() => this.refresh());
    this.rebuildFilter();
  }

  add(src: OutlinerSource): void { this.sources.push(src); this.rebuildFilter(); this.refresh(); }

  private showRadius(): void { const r = RADII[+this.radius.value]; this.radiusVal.textContent = Number.isFinite(r) ? `${r} m` : 'all'; }

  private rebuildFilter(): void {
    this.select.textContent = '';
    for (const k of ['all', ...this.sources.map((s) => s.kind)]) { const o = el('option', '', k); o.value = k; this.select.append(o); }
    this.select.value = this.filter;
  }

  /** redraw soon (once per frame however often this is called) */
  refresh(): void {
    if (this.pending) return;
    this.pending = true;
    const run = () => { this.pending = false; this.redraw(); };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run); else setTimeout(run, 0);
  }

  private redraw(): void {
    this.list.textContent = '';
    let shownN = 0, inArea = 0, total = 0;
    const selKey = this.sources.map((s) => s.selectedId() ?? '').join('|');
    for (const src of this.sources) {
      if (this.filter !== 'all' && this.filter !== src.kind) continue;
      const sel = src.selectedId();
      const q = src.query ? src.query(this.area, MAX_ROWS) : (() => { const all = src.items(); return { total: all.length, inArea: all.length, shown: all }; })();
      total += q.total; inArea += q.inArea;
      for (const it of q.shown) {
        shownN++;
        const row = el('div', 'lrow' + (it.id === sel ? ' sel' : ''));
        const dot = el('span', 'dot'); dot.style.background = it.color;
        const del = el('button', 'del', '×'); del.title = 'delete';
        del.addEventListener('click', (e) => { e.stopPropagation(); src.remove(it.id); });
        const tag = el('span', 'val', src.kind); tag.style.cssText = 'flex:none;font-size:10px;opacity:.7';
        row.append(dot, el('span', 'nm', it.name), tag, del);
        row.addEventListener('click', () => this.pick(src, it.id));
        this.list.append(row);
      }
      if (q.inArea > q.shown.length) this.list.append(el('div', 'hint', `+ ${q.inArea - q.shown.length} more ${src.kind}s in the area — shrink the area to see them`));
    }
    if (shownN === 0) this.list.append(el('div', 'hint', total === 0 ? (this.filter === 'all' ? 'nothing yet — add a light or a trigger' : `no ${this.filter}`) : `nothing within the area (${total} further away) — fly closer or widen the area`));
    this.count.textContent = inArea === total ? String(total) : `${inArea} / ${total}`;
    if (selKey !== this.lastSel) { this.lastSel = selKey; const sel = this.list.querySelector('.sel'); if (sel) (sel as HTMLElement).scrollIntoView({ block: 'nearest' }); }
  }

  /** select one object: open its tab first (that deselects the other kinds), then select it */
  private pick(src: OutlinerSource, id: string): void {
    this.shell.showTab(src.tab);
    for (const o of this.sources) if (o !== src) o.select(null);
    src.select(id);
  }
}
