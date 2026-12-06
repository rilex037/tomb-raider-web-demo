// The hook bus. Everything Lara does is announced here, and level logic (triggers, your own
// scripts, the devtools console) plugs in without touching the controller:
//
//   app.hooks.on('state', (e) => …)          // every state change {from, to}
//   app.hooks.on('footstep', (e) => …)       // animation-event: foot touches ground {foot:'L'|'R', pos}
//   app.hooks.on('land', (e) => …)           // {fall, damage, kind}
//   app.hooks.on('grab' | 'jump' | 'climb' | 'slide' | 'death' | 'respawn' | 'damage' | 'checkpoint' | 'trigger' …)
//   app.hooks.onEnter('HANG', fn) / onExit('RUN', fn) / onState('SLIDE', fn)   // per-state sugar
//   app.hooks.on('*', (type, e) => …)        // everything (handy for logging)
//
// Animation clips carry named frame events (see anims.ts) — they arrive as 'anim' hooks
// ({clip, event}) plus a specific hook for the well-known ones (footstep, impulse, …).

export type HookFn<E = any> = (e: E) => void;   // eslint-disable-line @typescript-eslint/no-explicit-any

export class Hooks {
  private map = new Map<string, Set<HookFn>>();
  private all = new Set<(type: string, e: unknown) => void>();
  /** keeps the last N events for the on-screen log / debugging */
  log: Array<{ t: number; type: string; e: unknown }> = [];

  on<E = unknown>(type: string, fn: HookFn<E>): () => void {
    if (type === '*') { this.all.add(fn as never); return () => this.all.delete(fn as never); }
    let s = this.map.get(type);
    if (!s) { s = new Set(); this.map.set(type, s); }
    s.add(fn);
    return () => s!.delete(fn);
  }
  off(type: string, fn: HookFn): void { this.map.get(type)?.delete(fn); }

  onEnter(state: string, fn: HookFn): () => void { return this.on<{ to: string }>('state', (e) => { if (e.to === state) fn(e); }); }
  onExit(state: string, fn: HookFn): () => void { return this.on<{ from: string }>('state', (e) => { if (e.from === state) fn(e); }); }

  emit(type: string, e: unknown = {}): void {
    this.log.push({ t: performance.now(), type, e });
    if (this.log.length > 64) this.log.shift();
    this.map.get(type)?.forEach((fn) => { try { fn(e); } catch (err) { console.error(`hook "${type}"`, err); } });
    this.all.forEach((fn) => { try { fn(type, e); } catch (err) { console.error('hook *', err); } });
  }
}
