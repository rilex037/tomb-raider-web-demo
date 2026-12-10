import { A, ST } from '@/modules/lara/ids';
import { DEEP } from '@/modules/lara/constants';
import { cAngle, collide } from '@/modules/lara/collision/collideRoom';
import { checkCeiling, checkFall, checkSlide, checkWall, snapFloor } from '@/modules/lara/checks/basic';
import type { LaraController } from '@/modules/lara/LaraController';
import type { StateHandler } from '@/modules/lara/states/types';

function slideCollide(L: LaraController): void {
  collide(L, 762, DEEP, -512);
  if (checkCeiling(L)) return;
  checkWall(L);
  if (checkFall(L, 200, L.stateId === ST.SLIDE ? A.FALL_FORTH : A.FALL_BACK)) return;
  checkSlide(L);
  snapFloor(L);
  if (!L.ci.slideHigh) L.goal = ST.STOP;
}

export const slide: StateHandler = {
  control(L) { if (L.inp().jump && !L.mods.noJump) L.goal = ST.JUMP; },
  collide(L) { cAngle(L, 0); slideCollide(L); },
};
export const slideBack: StateHandler = {
  control(L) { if (L.inp().jump && !L.mods.noJump) L.goal = ST.JUMP_BACK; },
  collide(L) { cAngle(L, 180); slideCollide(L); },
};
