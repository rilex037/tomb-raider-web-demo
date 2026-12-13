import { A, ST } from '@/modules/lara/ids';
import { DEEP, S } from '@/modules/lara/constants';
import { animProcess, animSet } from '@/modules/lara/anim/animation';
import { applyOffset, collideRoom } from '@/modules/lara/collision/collideRoom';
import { checkLanding } from '@/modules/lara/checks/basic';
import { checkHang } from '@/modules/lara/checks/hang';
import { frontLedgeAbove } from '@/modules/lara/checks/space';
import type { LaraController } from '@/modules/lara/LaraController';

/** collision shared by every airborne state: grab a ledge, bump the head, smash into a wall, land */
export function cJump(L: LaraController): void {
  const c = L.ci, s = L.stateId;
  c.gapPos = DEEP; c.gapNeg = s === ST.REACH ? 0 : -384; c.gapCeil = 192;
  collideRoom(L, s === ST.JUMP_UP ? 870 : 762);
  if ((s === ST.REACH || s === ST.JUMP_UP) && checkHang(L, L.wad.top(L.anim, L.frame))) return;
  // OpenLara: above vSpeed 131(+3) she is in FALL and can no longer grab; below it a drop (e.g. after letting go) may still catch the next ledge
  if (s === ST.FALL && L.vSpeed > 0 && L.vSpeed <= 134 && L.inp().action && checkHang(L, L.wad.top(L.anim, L.frame))) return;
  applyOffset(L);
  const slide = s === ST.FALL || s === ST.REACH || s === ST.JUMP_UP;
  if (s === ST.JUMP_UP && c.type === 'FRONT_CEIL' && frontLedgeAbove(L)) c.type = 'FRONT';   // TR: that front sector is a wall up to the ledge top, not a low ceiling
  const headIn = c.m.ceil >= 0 && c.m.ceil !== -DEEP;                // TR: mid_ceiling >= 0 is COLL_TOP whatever else (a wall in front) was hit
  if (c.type === 'CEIL' || headIn || (slide && c.type === 'FRONT_CEIL')) { if (L.vSpeed <= 0) L.vSpeed = 1; }
  else if (!slide && (c.type === 'FRONT' || c.type === 'FRONT_CEIL')) {
    animSet(L, A.SMASH_JUMP, true, 1);
    L.moveAngle += Math.PI; L.hSpeed /= 4; if (L.vSpeed <= 0) L.vSpeed = 1;
    L.hooks.emit('smash', {});
  }
  cFall(L);
}

/** touched the floor while falling */
function cFall(L: LaraController): void {
  if (L.vSpeed <= 0 || L.ci.m.floor > 0) return;
  const s = L.stateId, i = L.inp();
  if (checkLanding(L)) L.goal = ST.DEATH;
  else if (s === ST.JUMP && i.up && !i.walk) L.goal = ST.RUN;
  else if (s === ST.FALL) animSet(L, A.LANDING, true);
  else L.goal = ST.STOP;
  L.pos.y += L.ci.m.floor * -S;
  L.vSpeed = 0; L.gravity = false;
  if (s === ST.JUMP) animProcess(L);
}
