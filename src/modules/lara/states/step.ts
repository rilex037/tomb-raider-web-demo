import { A, ST } from '@/modules/lara/ids';
import { animSet } from '@/modules/lara/anim/animation';
import { cAngle, collide } from '@/modules/lara/collision/collideRoom';
import { checkCeiling, checkSlide, checkWall, snapFloor } from '@/modules/lara/checks/basic';
import { sCheckDeath } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

function stepCollide(L: Parameters<NonNullable<StateHandler['collide']>>[0]): void {
  collide(L, 762, 128, -128);
  if (checkCeiling(L)) return;
  if (checkWall(L)) animSet(L, A.STAND, true);
  if (checkSlide(L)) return;
  snapFloor(L);
}

/** Walk + Right: side step */
export const stepRight: StateHandler = {
  control(L) { const i = L.inp(); if (sCheckDeath(L, ST.STOP)) return; if (!(i.walk && i.right)) L.goal = ST.STOP; },
  collide(L) { cAngle(L, 90); stepCollide(L); },
};
/** Walk + Left: side step */
export const stepLeft: StateHandler = {
  control(L) { const i = L.inp(); if (sCheckDeath(L, ST.STOP)) return; if (!(i.walk && i.left)) L.goal = ST.STOP; },
  collide(L) { cAngle(L, -90); stepCollide(L); },
};
