import type { LightDef } from '@/modules/level';
import type { PatchSource } from '@/modules/editor/history/History';

/** one light's change: its state before and after (null = did not exist) and roughly where it sat in the list */
export interface LightPatchEntry { id: string; before: LightDef | null; after: LightDef | null; index: number; }
export type LightPatch = LightPatchEntry[];

const clone = (l: LightDef): LightDef => JSON.parse(JSON.stringify(l)) as LightDef;

/** a cheap fingerprint of every field of a light (so 100k lights compare in a few ms, with no JSON) */
function fingerprint(l: LightDef): string {
  const x = l as LightDef & { _off?: number };
  return `${l.type}|${l.pos[0]},${l.pos[1]},${l.pos[2]}|${l.hue[0]},${l.hue[1]},${l.hue[2]}|${l.intensity}|${l.range}|${l.cone}|${l.penumbra}|${l.yaw}|${l.pitch}|${l.shadows ? 1 : 0}|${l.beam ? 1 : 0}|${l.beamI}|${x._off ?? ''}`;
}

/**
 * Undo / redo for the light rig as PATCHES: only the lights that changed are stored (before / after), never the whole
 * rig. With a hint (the ids an edit touched) a diff looks at those lights only.
 */
export class LightsHistory implements PatchSource<LightPatch> {
  private known = new Map<string, { copy: LightDef; fp: string; index: number }>();

  constructor(private lights: () => LightDef[]) { this.rebase(); }

  /** take the current rig as the baseline */
  rebase(): void {
    this.known.clear();
    this.lights().forEach((l, index) => this.known.set(l.id, { copy: clone(l), fp: fingerprint(l), index }));
  }

  diff(hint?: readonly string[]): LightPatch | null {
    const ls = this.lights();
    const out: LightPatch = [];
    if (hint && ls.length === this.known.size) {
      let ok = true;
      const byId = new Map<string, LightDef>();
      if (hint.length > 0) {
        const want = new Set(hint);
        for (const l of ls) { if (want.has(l.id)) { byId.set(l.id, l); if (byId.size === want.size) break; } }
      }
      for (const id of hint) {
        const l = byId.get(id), k = this.known.get(id);
        if (!l || !k) { ok = false; break; }
        const fp = fingerprint(l);
        if (fp !== k.fp) { out.push({ id, before: k.copy, after: clone(l), index: k.index }); k.copy = out[out.length - 1].after!; k.fp = fp; }
      }
      if (ok) return out.length ? out : null;
      out.length = 0;
    }
    // full comparison
    const seen = new Set<string>();
    ls.forEach((l, index) => {
      seen.add(l.id);
      const k = this.known.get(l.id);
      const fp = fingerprint(l);
      if (!k) { const c = clone(l); out.push({ id: l.id, before: null, after: c, index }); this.known.set(l.id, { copy: c, fp, index }); return; }
      k.index = index;
      if (k.fp !== fp) { const c = clone(l); out.push({ id: l.id, before: k.copy, after: c, index }); k.copy = c; k.fp = fp; }
    });
    for (const [id, k] of [...this.known]) if (!seen.has(id)) { out.push({ id, before: k.copy, after: null, index: k.index }); this.known.delete(id); }
    return out.length ? out : null;
  }

  merge(a: LightPatch, b: LightPatch): LightPatch {
    const m = new Map<string, LightPatchEntry>();
    for (const e of a) m.set(e.id, { ...e });
    for (const e of b) {
      const have = m.get(e.id);
      if (!have) m.set(e.id, { ...e });
      else have.after = e.after;
    }
    return [...m.values()].filter((e) => !(e.before === null && e.after === null));
  }

  apply(p: LightPatch, dir: 'undo' | 'redo'): void {
    const ls = this.lights();
    const target = (e: LightPatchEntry) => (dir === 'undo' ? e.before : e.after);
    const pos = new Map<string, number>();
    ls.forEach((l, i) => pos.set(l.id, i));
    const drop = new Set<string>(), add: LightPatchEntry[] = [];
    for (const e of p) {
      const t = target(e), i = pos.get(e.id);
      if (t === null) { if (i !== undefined) drop.add(e.id); }
      else if (i !== undefined) { const l = ls[i] as unknown as Record<string, unknown>; for (const k of Object.keys(l)) delete l[k]; Object.assign(l, clone(t)); }
      else add.push(e);
    }
    if (drop.size) { const keep = ls.filter((l) => !drop.has(l.id)); ls.splice(0, ls.length, ...keep); }
    for (const e of add.sort((a, b) => a.index - b.index)) ls.splice(Math.min(e.index, ls.length), 0, clone(target(e)!));
    // the baseline follows what was just applied, so the next diff() sees no change
    const index = new Map<string, number>(); ls.forEach((l, i) => index.set(l.id, i));
    for (const e of p) {
      const t = target(e);
      if (t === null) this.known.delete(e.id);
      else this.known.set(e.id, { copy: clone(t), fp: fingerprint(t), index: index.get(e.id) ?? 0 });
    }
  }
}
