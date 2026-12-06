import * as THREE from 'three';
import type { LaraController, LaraInput } from '@/lara/controller';
import { defaultMods } from '@/lara/controller';
import type { Hooks } from '@/lara/hooks';

// Level logic. A trigger is an axis-aligned box in WORLD metres (snap it to your 0.5 m grid) that
// watches Lara's body centre. It fires on enter / exit / while inside (stay) / when Action is
// pressed inside it (action). Triggers live in level.json under "events".
//
//   kind        what it does
//   checkpoint  respawn point (spawns at `to` or the box floor)
//   teleport    move Lara to `to` (keeps her state)
//   kill        instant death          damage / heal   `amount` hp (damage per second when on=stay)
//   message     toast text on screen   light          switch a light on/off/toggle by id
//   hook        emits the hook named `hook` (and a generic 'trigger') — your own game logic
//   launch      bounce pad: hSpeed/vy impulse (`launch` = [forward m/s, up m/s])
//   zone        while inside, modifies her movement: noGrab, noJump, noClimb, noControl,
//               slippery (forces a slide), speedScale, gravityScale
//
// Every firing is also announced on the hook bus: app.hooks.on('trigger', e => …).

export type TriggerKind = 'checkpoint' | 'teleport' | 'kill' | 'damage' | 'heal' | 'message' | 'light' | 'hook' | 'launch' | 'zone';
export type TriggerOn = 'enter' | 'exit' | 'stay' | 'action';

export interface ZoneFlags { noGrab?: boolean; noJump?: boolean; noClimb?: boolean; noControl?: boolean; slippery?: boolean; speedScale?: number; gravityScale?: number; }
export interface TriggerDef {
  id: string; name: string; kind: TriggerKind;
  pos: [number, number, number];      // box centre
  size: [number, number, number];
  on: TriggerOn; once: boolean; enabled: boolean;
  to?: [number, number, number];      // teleport / checkpoint position
  amount?: number; text?: string; lightId?: string; lightOp?: 'on' | 'off' | 'toggle'; hook?: string;
  launch?: [number, number]; zone?: ZoneFlags;
}

export const KIND_COLOR: Record<TriggerKind, number> = {
  checkpoint: 0x4ade80, teleport: 0xa78bfa, kill: 0xef4444, damage: 0xf97316, heal: 0x34d399, message: 0x60a5fa,
  light: 0xfacc15, hook: 0xf472b6, launch: 0x22d3ee, zone: 0xc9a75a,
};

export interface TriggerHost {
  lara: LaraController;
  hooks: Hooks;
  setRespawn(p: THREE.Vector3): void;
  setLightOn(id: string, op: 'on' | 'off' | 'toggle'): void;
  toast(text: string): void;
}

export function defaultTrigger(kind: TriggerKind, id: string, pos: THREE.Vector3): TriggerDef {
  const t: TriggerDef = {
    id, name: `${kind} ${id.slice(1)}`, kind, pos: [pos.x, pos.y + 1, pos.z], size: [2, 2, 2],
    on: 'enter', once: false, enabled: true,
  };
  switch (kind) {
    case 'checkpoint': t.on = 'enter'; t.once = true; break;
    case 'teleport': t.to = [pos.x, pos.y + 4, pos.z]; break;
    case 'kill': t.size = [2, 0.5, 2]; break;
    case 'damage': t.on = 'stay'; t.amount = 20; break;
    case 'heal': t.amount = 50; t.once = true; break;
    case 'message': t.text = 'Hello, Lara.'; t.once = true; break;
    case 'light': t.lightId = 'L1'; t.lightOp = 'toggle'; t.on = 'action'; break;
    case 'hook': t.hook = 'my_event'; break;
    case 'launch': t.launch = [4, 9]; t.size = [1.5, 0.5, 1.5]; break;
    case 'zone': t.on = 'stay'; t.zone = { noGrab: true }; t.size = [4, 3, 4]; break;
  }
  return t;
}

export class TriggerSystem {
  defs: TriggerDef[] = [];
  private inside = new Set<string>();
  private fired = new Set<string>();
  private prevAction = false;
  private seq = 0;
  host!: TriggerHost;
  active = true;
  changed: (() => void) | null = null;

  nextId(): string {
    let id: string;
    do { id = 'T' + (++this.seq); } while (this.defs.some((d) => d.id === id));
    return id;
  }
  add(d: TriggerDef): void { this.defs.push(d); this.changed?.(); }
  remove(id: string): void { this.defs = this.defs.filter((d) => d.id !== id); this.inside.delete(id); this.changed?.(); }
  set(defs: TriggerDef[]): void {
    this.defs = defs.map((d) => ({ ...d }));
    this.inside.clear(); this.fired.clear();
    this.seq = 0;
    for (const d of this.defs) { const n = parseInt(d.id.slice(1), 10); if (Number.isFinite(n)) this.seq = Math.max(this.seq, n); }
    this.changed?.();
  }
  /** forget "once" triggers (new run / respawn) */
  reset(): void { this.fired.clear(); this.inside.clear(); }

  contains(d: TriggerDef, p: THREE.Vector3): boolean {
    return Math.abs(p.x - d.pos[0]) <= d.size[0] / 2 && Math.abs(p.y - d.pos[1]) <= d.size[1] / 2 && Math.abs(p.z - d.pos[2]) <= d.size[2] / 2;
  }

  /** run before the controller tick: resets + applies zone modifiers, fires events */
  update(dt: number, input: LaraInput, enabled: boolean): void {
    const lara = this.host.lara;
    lara.mods = defaultMods();
    if (!enabled || !this.active) { this.prevAction = input.action; return; }
    const body = new THREE.Vector3(lara.pos.x, lara.pos.y + 0.8, lara.pos.z);
    const feet = new THREE.Vector3(lara.pos.x, lara.pos.y + 0.05, lara.pos.z);
    const actionEdge = input.action && !this.prevAction;
    this.prevAction = input.action;
    for (const d of this.defs) {
      if (!d.enabled) continue;
      const nowIn = this.contains(d, body) || this.contains(d, feet);
      const wasIn = this.inside.has(d.id);
      if (d.kind === 'zone' && nowIn) this.applyZone(d);
      if (nowIn && !wasIn) { this.inside.add(d.id); if (d.on === 'enter') this.fire(d, 'enter', dt); }
      else if (!nowIn && wasIn) { this.inside.delete(d.id); if (d.on === 'exit') this.fire(d, 'exit', dt); }
      if (nowIn && d.on === 'stay' && d.kind !== 'zone') this.fire(d, 'stay', dt);
      if (nowIn && d.on === 'action' && actionEdge) this.fire(d, 'action', dt);
      if (nowIn && d.kind === 'zone') { if (!wasIn) this.host.hooks.emit('trigger', { id: d.id, name: d.name, kind: d.kind, phase: 'enter' }); }
      else if (!nowIn && wasIn && d.kind === 'zone') this.host.hooks.emit('trigger', { id: d.id, name: d.name, kind: d.kind, phase: 'exit' });
    }
  }

  private applyZone(d: TriggerDef): void {
    const m = this.host.lara.mods, z = d.zone ?? {};
    if (z.noGrab) m.noGrab = true; if (z.noJump) m.noJump = true; if (z.noClimb) m.noClimb = true;
    if (z.noControl) m.noControl = true; if (z.slippery) m.slippery = true;
    if (z.speedScale !== undefined) m.speedScale *= z.speedScale;
    if (z.gravityScale !== undefined) m.gravityScale *= z.gravityScale;
  }

  /** run a trigger by hand (devtools / other triggers) */
  fire(d: TriggerDef, phase: string, dt = 1 / 60): void {
    if (d.once && this.fired.has(d.id)) return;
    const { lara, hooks } = this.host;
    switch (d.kind) {
      case 'checkpoint': {
        const p = d.to ? new THREE.Vector3(...d.to) : new THREE.Vector3(d.pos[0], d.pos[1] - d.size[1] / 2 + 0.02, d.pos[2]);
        this.host.setRespawn(p); this.host.toast('checkpoint'); break;
      }
      case 'teleport': if (d.to) { lara.teleport(new THREE.Vector3(...d.to)); } break;
      case 'kill': lara.kill('kill trigger'); break;
      case 'damage': lara.damage(phase === 'stay' ? (d.amount ?? 10) * dt : (d.amount ?? 10), 'trigger'); break;
      case 'heal': lara.heal(d.amount ?? 50); break;
      case 'message': this.host.toast(d.text ?? ''); break;
      case 'light': if (d.lightId) this.host.setLightOn(d.lightId, d.lightOp ?? 'toggle'); break;
      case 'launch': if (d.launch) lara.impulse(d.launch[0], d.launch[1]); break;
      case 'hook': if (d.hook) hooks.emit(d.hook, { trigger: d.id, phase }); break;
      case 'zone': return;
    }
    if (d.once) this.fired.add(d.id);
    if (d.kind !== 'damage' || phase !== 'stay') hooks.emit('trigger', { id: d.id, name: d.name, kind: d.kind, phase, hook: d.hook });
  }
}
