import { A, ST, } from '@/modules/lara/ids';
import { DEEP } from '@/modules/lara/constants';
import { animSet } from '@/modules/lara/anim/animation';
import { cAngle, collide } from '@/modules/lara/collision/collideRoom';
import { checkCeiling, checkFall, checkWall, snapFloor } from '@/modules/lara/checks/basic';
import { sRotate } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

export const backFast: StateHandler = {
  control(L) { sRotate(L, 6, 0); L.goal = ST.STOP; },
  collide(L) {
    L.vSpeed = 0; L.gravity = false;
    cAngle(L, 180);
    collide(L, 762, DEEP, -384);
    if (checkCeiling(L)) return;
    if (checkFall(L, 200, A.FALL_BACK)) return;
    if (checkWall(L)) animSet(L, A.STAND, false);
    snapFloor(L);
  },
};
