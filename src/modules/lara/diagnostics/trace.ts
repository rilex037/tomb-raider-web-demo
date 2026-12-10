import type { LaraController } from '@/modules/lara/LaraController';

/** Diagnostics Lara emits for debug tooling (recorder). Nothing is computed unless somebody listens on `tap`. */
export type TraceFn = (e: Record<string, unknown>) => void;

/** trace sink, or null when nobody listens (callers skip building the payload) */
export function traceSink(L: LaraController): TraceFn | null {
  return L.tap.has('trace') ? (e) => L.tap.emit('trace', e) : null;
}

/** records why a grab / climb was refused and returns false */
export function refuse(L: LaraController, what: string, why: string, extra: Record<string, unknown> = {}): false {
  traceSink(L)?.({ t: what, why, ...extra });
  return false;
}
