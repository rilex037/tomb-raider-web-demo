import { A, ST } from '@/modules/lara/ids';
import { DEEP } from '@/modules/lara/constants';
import { applyOffset, cAngle, collide } from '@/modules/lara/collision/collideRoom';
import { checkCeiling, checkFall, checkSlide, snapFloor } from '@/modules/lara/checks/basic';
import type { LaraController } from '@/modules/lara/LaraController';
import type { StateHandler } from '@/modules/lara/states/types';

function rollCollide(L: LaraController): void {
  L.vSpeed = 0; L.gravity = false;
  collide(L, 762, DEEP, -384);
  if (checkCeiling(L)) return;
  if (checkSlide(L)) return;
  if (checkFall(L, 200, L.stateId === ST.ROLL_F ? A.FALL_FORTH : A.FALL_BACK)) return;
  applyOffset(L); snapFloor(L);
}

export const rollBack: StateHandler = { collide(L) { cAngle(L, 180); rollCollide(L); } };
export const rollForward: StateHandler = { collide(L) { cAngle(L, 0); rollCollide(L); } };
