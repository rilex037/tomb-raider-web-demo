import { A, ST } from '@/modules/lara/ids';
import { D2R, S, U, wrapPi } from '@/modules/lara/constants';
import { T } from '@/modules/lara/tuning';
import { animSet, animProcess } from '@/modules/lara/anim/animation';
import { findLedge } from '@/modules/lara/collision/ledge';
import { refuse } from '@/modules/lara/diagnostics/trace';
import { grabReleased } from '@/modules/lara/checks/basic';
import type { LaraController } from '@/modules/lara/LaraController';
import type { Ledge } from '@/modules/lara/types';

/** OpenLara c_checkClimbUp, with the standing-climb ranges from the tables. Returns true when a climb started. */
export function checkClimbUp(L: LaraController): boolean {
  if (L.mods.noClimb || grabReleased(L)) return false;
  const y = L.pos.y;
  const ledge = findLedge(L, L.yaw, [0.6, 1.0, 1.5, 2.2, 2.9, 3.4], 0.2 + 0.45, y + 384 * S, y + 1.95 * 2);
  if (!ledge) return refuse(L, 'climb', 'no-ledge');
  const rel = -(ledge.topY - y) * U;                   // TR floor delta, negative
  if (Math.abs(wrapPi(Math.atan2(-ledge.nx, -ledge.nz) - L.yaw)) > 30 * D2R) {
    return refuse(L, 'climb', 'facing-off', { diffDeg: wrapPi(Math.atan2(-ledge.nx, -ledge.nz) - L.yaw) / D2R });
  }

  const low = ledge.headroom < T.standHeight;                                          // not enough room to end standing
  const lowOk = !low || (T.lowCeilingClimb && ledge.headroom >= T.crouchClearance);    // …but enough to end crouched

  if (rel >= -640 && rel <= -384) return vault(L, ledge, rel, y, low, lowOk, 'CLIMB_2', A.CLIMB_2, 512);
  if (rel >= -896 && rel < -640) return vault(L, ledge, rel, y, low, lowOk, 'CLIMB_3', A.CLIMB_3, 768);
  if (rel >= -1920 && rel < -896) {
    animSet(L, A.STAND, true); L.goal = ST.JUMP_UP;
    L.vSpeedHack = Math.sqrt(-2 * 6 * (rel + 800)) + 3;
    alignToLedge(L, ledge); animProcess(L);
    L.hooks.emit('climb', { kind: 'JUMP_UP', rise: ledge.topY - y, ledgeY: ledge.topY });
    return true;
  }
  return refuse(L, 'climb', 'rise-out-of-range', { rel, topY: ledge.topY, y });
}

/** face the wall and stand one body radius from it */
export function alignToLedge(L: LaraController, ledge: Ledge): void {
  L.yaw = Math.atan2(-ledge.nx, -ledge.nz); L.moveAngle = L.yaw;
  L.pos.x = ledge.wx + ledge.nx * 100 * S; L.pos.z = ledge.wz + ledge.nz * 100 * S;
}

/** CLIMB_2 / CLIMB_3: the animation lifts her, so the start is lowered by the missing height first */
function vault(L: LaraController, ledge: Ledge, rel: number, y: number, low: boolean, lowOk: boolean, kind: string, anim: number, base: number): boolean {
  if (!lowOk || !ledge.endOk) return refuse(L, 'climb', `${kind} blocked`, { lowOk, endOk: ledge.endOk, headroom: ledge.headroom, rel });
  if (low) L.crouchWanted = true;                                // she comes out of the climb straight into a crouch
  animSet(L, anim, true);
  const d = (base + rel) * S;
  L.pos.y -= d;
  if (anim === A.CLIMB_2) L.pos.y -= d;                          // CLIMB_2 has always applied this offset twice; kept so gameplay is unchanged
  alignToLedge(L, ledge);
  L.hooks.emit('climb', { kind, rise: ledge.topY - y, ledgeY: ledge.topY });
  return true;
}
