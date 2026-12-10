import * as THREE from 'three';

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
