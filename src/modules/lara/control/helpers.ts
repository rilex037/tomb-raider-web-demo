import { A, ST } from '@/modules/lara/ids';
import { D2R, DEEP, WALL } from '@/modules/lara/constants';
import { animSet } from '@/modules/lara/anim/animation';
import { collideRoom, newCInfo } from '@/modules/lara/collision/collideRoom';
import { probe } from '@/modules/lara/collision/probe';
import type { LaraController } from '@/modules/lara/LaraController';

// s_* helpers: what TR's "control" half of a state handler asks for.

export function sCheckDeath(L: LaraController, deathState: number): boolean {
  if (L.health <= 0) { L.goal = deathState; return true; }
  return false;
}

/** turn on Left / Right. maxSpeed in degrees per tick */
export function sRotate(L: LaraController, maxSpeed: number, tilt: number): void {
  const i = L.inp();
  const acc = (9 / 4) * D2R, max = maxSpeed * D2R * (i.turnBoost ? 1.7 : 1);
  if (i.left) { L.turnSpeed = Math.min(L.turnSpeed + acc, max); L.tilt = Math.max(L.tilt - tilt * 1.5 * D2R, -11 * D2R); }
  else if (i.right) { L.turnSpeed = Math.max(L.turnSpeed - acc, -max); L.tilt = Math.min(L.tilt + tilt * 1.5 * D2R, 11 * D2R); }
}

/** LARA_TURN_JUMP: 3 deg/tick */
export function sRotateAir(L: LaraController): void {
  const i = L.inp();
  const a = 3 * D2R / 1;
  if (i.left) L.turnSpeed = Math.min(L.turnSpeed + (9 / 4) * D2R, a);
  else if (i.right) L.turnSpeed = Math.max(L.turnSpeed - (9 / 4) * D2R, -a);
}

export function sCheckFall(L: LaraController): boolean {
  if (L.vSpeed > 131) { L.goal = L.stateId === ST.SWAN ? ST.FAST_DIVE : ST.FALL; return true; }
  return false;
}

/** can she move toward (angleDeltaTR) for `radius` units without hitting something (OpenLara s_checkFront) */
export function sCheckFront(L: LaraController, angleDeltaDeg: number, radius: number): boolean {
  const saveCI = L.ci, saveMove = L.moveAngle;
  L.ci = newCInfo();
  const c = L.ci;
  c.radius = radius; c.angle = L.yaw - angleDeltaDeg * D2R; c.gapPos = DEEP; c.gapNeg = -384; c.stopOnSlant = true; c.gapCeil = 0;
  if (L.inp().walk) c.gapPos = 384;      // Walk held = 'safe walk': never step off a drop deeper than 384 u (0.75 m)
  collideRoom(L, 762);
  const blocked = c.type === 'FRONT' || c.type === 'FRONT_CEIL';
  L.ci = saveCI; L.moveAngle = saveMove;
  return !blocked;
}

/** floor 256 units ahead (OpenLara s_getFront): not a wall and not more than a step higher */
export function sGetFront(L: LaraController, angleDeltaDeg: number): boolean {
  const a = L.yaw - angleDeltaDeg * D2R, x = L.pos.x + Math.sin(a) * 0.5, z = L.pos.z + Math.cos(a) * 0.5;
  const p = probe(L, x, z, 762, L.pos).p;
  return p.floor !== WALL && p.floor >= -384;
}

export function sCheckWalk(L: LaraController, stopState: number): void {
  const i = L.inp();
  if (i.up && sCheckFront(L, 0, 104)) L.goal = i.walk ? ST.WALK : ST.RUN; else L.goal = stopState;
}

export function sCheckRoll(L: LaraController): boolean {
  const i = L.inp();
  if (L.mods.noJump) return false;
  if ((i.up && i.down) || i.roll) {
    const s = L.stateId;
    if (s === ST.RUN || s === ST.STOP) { animSet(L, A.ROLL_BEGIN, true, 2); L.goal = ST.STOP; L.hooks.emit('roll', {}); return true; }
  }
  return false;
}

