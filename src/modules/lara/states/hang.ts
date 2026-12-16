import { A, ST } from '@/modules/lara/ids';
import { D2R, S, wrapPi } from '@/modules/lara/constants';
import { T } from '@/modules/lara/tuning';
import { animSet } from '@/modules/lara/anim/animation';
import { findLedge } from '@/modules/lara/collision/ledge';
import { canShimmy } from '@/modules/lara/checks/hang';
import type { LaraController } from '@/modules/lara/LaraController';
import type { StateHandler } from '@/modules/lara/states/types';

/**
 * Hang collision: stay glued to the ledge, shimmy along it (deltaDeg = ∓90), climb on with Up,
 * let go when Action is released.
 */
function cHang(L: LaraController, deltaDeg: number): void {
  const i = L.inp();
  L.moveAngle = L.yaw - deltaDeg * D2R;
  if (L.health <= 0 || !i.action || L.mods.noGrab) { release(L); return; }
  L.vSpeed = 0; L.gravity = false;
  const top = L.wad.top(L.anim, L.frame) * S;
  const ledge = findLedge(L, L.yaw, [top - 0.3], 0.2 + 0.45, L.pos.y + top - 0.45, L.pos.y + top + 0.45);
  const lateral = deltaDeg !== 0;

  // blocked sideways by a wall (inner corner)?
  let blocked = false;
  if (lateral && L.world) {
    const r = L.world.ray(L.pos.x, L.pos.y + 1.0, L.pos.z, Math.sin(L.moveAngle), 0, Math.cos(L.moveAngle), 0.45);
    blocked = (!!r && Math.abs(r.ny) < 0.5) || !canShimmy(L, deltaDeg);
  }
  if (!ledge || ledge.headroom < T.hangClearance || blocked) {
    if (lateral) { L.pos.copy(L.prevPos); animSet(L, A.HANG, true, 21); }
    return;
  }

  // keep the hands on the lip
  L.pos.x = ledge.wx + ledge.nx * 100 * S; L.pos.z = ledge.wz + ledge.nz * 100 * S;
  const dy = ledge.topY - top - L.pos.y; if (Math.abs(dy) < 0.5) L.pos.y += dy;
  L.yaw += wrapPi(Math.atan2(-ledge.nx, -ledge.nz) - L.yaw) * 0.5;
  if (!lateral && i.up && L.goal === ST.HANG && ledge.endOk && ledge.ny >= Math.cos(T.slideSlopeDeg * D2R) && !L.mods.noClimb) {
    if (ledge.headroom >= T.standHeight) L.goal = ST.GRABBING;                                   // CLIMB_ON (anim 97)
    else if (ledge.headroom >= T.crouchClearance) {                                              // TR4 HANG_TO_CROUCH (anim 287)
      animSet(L, A.HANG_TO_CROUCH, true); L.crouchWanted = true;
      L.hooks.emit('climb', { kind: 'HANG_TO_CROUCH', rise: ledge.topY - L.pos.y, ledgeY: ledge.topY });
    }
  }
}

/** let go: drop away from the wall */
function release(L: LaraController): void {
  animSet(L, A.FALL_HANG, true);
  L.hSpeed = 2; L.vSpeed = 1; L.gravity = true; L.fallStartY = L.pos.y; L.screamed = false;
  L.moveAngle = L.yaw + Math.PI;
  L.pos.x += Math.sin(L.yaw) * -0.1; L.pos.z += Math.cos(L.yaw) * -0.1;
  L.hooks.emit('release', {});
}

export const hang: StateHandler = {
  control(L) {
    const i = L.inp();
    if (i.left && canShimmy(L, -90)) L.goal = ST.HANG_L; else if (i.right && canShimmy(L, 90)) L.goal = ST.HANG_R;
  },
  collide(L) { cHang(L, 0); },
};
export const shimmyLeft: StateHandler = {
  control(L) { if (!L.inp().left || !canShimmy(L, -90)) L.goal = ST.HANG; },
  collide(L) { cHang(L, -90); },
};
export const shimmyRight: StateHandler = {
  control(L) { if (!L.inp().right || !canShimmy(L, 90)) L.goal = ST.HANG; },
  collide(L) { cHang(L, 90); },
};
