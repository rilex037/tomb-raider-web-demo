import { A, ST } from '@/modules/lara/ids';
import { D2R, S, wrapPi } from '@/modules/lara/constants';
import { T } from '@/modules/lara/tuning';
import { animSet } from '@/modules/lara/anim/animation';
import { applyOffset } from '@/modules/lara/collision/collideRoom';
import type { LaraController } from '@/modules/lara/LaraController';

/** Head hit a ceiling: stand still. */
export function checkCeiling(L: LaraController): boolean {
  if (L.ci.type !== 'CEIL' && L.ci.type !== 'FLOOR_CEIL') return false;
  animSet(L, A.STAND, true); L.goal = L.stateId; L.hSpeed = 0; L.vSpeed = 0; L.gravity = false;
  return true;
}

/** Wall ahead: stop (applies the push-out either way). */
export function checkWall(L: LaraController, stopGoal: number = ST.STOP): boolean {
  const c = L.ci;
  if (c.type === 'FRONT' || c.type === 'FRONT_CEIL') {
    applyOffset(L); L.goal = stopGoal; L.hSpeed = 0; L.gravity = false; return true;
  }
  applyOffset(L);
  return false;
}

/** Standing on a surface steeper than the slide limit. */
export function checkSlide(L: LaraController): boolean {
  const c = L.ci;
  if (!c.slideHigh) return false;
  applyOffset(L);
  const real = c.slideAng;
  if (Math.abs(wrapPi(real - L.yaw)) <= Math.PI / 2) {
    if (L.stateId !== ST.SLIDE) animSet(L, A.SLIDE_FORTH, true);
    L.moveAngle = real; L.yaw = real;
  } else {
    if (L.stateId !== ST.SLIDE_BACK) animSet(L, A.SLIDE_BACK, true);
    L.moveAngle = real; L.yaw = real + Math.PI;
  }
  L.hooks.emit('slide', { slopeDeg: Math.acos(Math.min(1, c.ny)) / D2R });
  return true;
}

/** Floor dropped away more than `height`: start falling. */
export function checkFall(L: LaraController, height: number, anim: number = A.FALL_FORTH): boolean {
  if (L.ci.m.floor <= height) return false;
  animSet(L, anim, true);
  L.vSpeed = 0; L.gravity = true; L.fallStartY = L.pos.y; L.screamed = false;
  return true;
}

export function snapFloor(L: LaraController): void { L.pos.y -= L.ci.m.floor * S; }

/** Touched down: fall damage from vertical speed. Returns true when it killed her. */
export function checkLanding(L: LaraController): boolean {
  const v = L.vSpeed;
  const fall = L.fallStartY - L.pos.y;
  let dmg = 0;
  if (v > 140) dmg = v > 154 ? T.maxHealth : (Math.pow(v - 140, 2) * T.maxHealth) / 196;
  L.lastLand = { fall, damage: dmg };
  L.hooks.emit('land', { fall, damage: dmg, speed: v * 30 * S, pos: L.pos.clone() });
  if (dmg > 0) L.damage(Math.ceil(dmg), 'fall');
  return L.health <= 0;
}

/** true = NOT grabbing (OpenLara c_checkGrab) */
export function grabReleased(L: LaraController): boolean { return !L.inp().action || L.mods.noGrab; }
