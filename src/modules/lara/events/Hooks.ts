/**
 * Minimal event bus. Lara owns two of them:
 *   hooks — gameplay events (state, land, grab, climb, …), consumed by game logic
 *   tap   — diagnostics ('call', 'trace'), consumed by debug tooling, silent when nobody listens
 *
 *   hooks.on('state', (e) => …)   hooks.onEnter('HANG', fn)   hooks.on('*', (type, e) => …)
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type HookFn<E = any> = (e: E) => void;

export class Hooks {
  private map = new Map<string, Set<HookFn>>();
  private all = new Set<(type: string, e: unknown) => void>();
  /** last events, for the on-screen log (only when constructed with log: true) */
  log: Array<{ t: number; type: string; e: unknown }> = [];

  constructor(private opts: { log: boolean } = { log: true }) {}

  on<E = unknown>(type: string, fn: HookFn<E>): () => void {
    if (type === '*') { this.all.add(fn as never); return () => this.all.delete(fn as never); }
    let s = this.map.get(type);
    if (!s) { s = new Set(); this.map.set(type, s); }
    s.add(fn);
    return () => s!.delete(fn);
  }
  off(type: string, fn: HookFn): void { this.map.get(type)?.delete(fn); }
  /** true when somebody listens to `type` (or to everything) */
  has(type: string): boolean { return (this.map.get(type)?.size ?? 0) > 0 || this.all.size > 0; }

  onEnter(state: string, fn: HookFn): () => void { return this.on<{ to: string }>('state', (e) => { if (e.to === state) fn(e); }); }
  onExit(state: string, fn: HookFn): () => void { return this.on<{ from: string }>('state', (e) => { if (e.from === state) fn(e); }); }

  emit(type: string, e: unknown = {}): void {
    if (this.opts.log) {
      this.log.push({ t: performance.now(), type, e });
      if (this.log.length > 64) this.log.shift();
    }
    this.map.get(type)?.forEach((fn) => { try { fn(e); } catch (err) { console.error(`hook "${type}"`, err); } });
    this.all.forEach((fn) => { try { fn(type, e); } catch (err) { console.error('hook *', err); } });
  }
}
