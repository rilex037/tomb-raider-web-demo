import { A, ST } from '@/modules/lara/ids';
import { DEEP, WALL } from '@/modules/lara/constants';
import { animSet } from '@/modules/lara/anim/animation';
import { collideRoom } from '@/modules/lara/collision/collideRoom';
import { sCheckFall, sGetFront } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

/** crouching down to jump: the direction picks the jump */
export const compress: StateHandler = {
  control(L) {
    const i = L.inp();
    if (i.up && sGetFront(L, 0)) L.goal = ST.JUMP;
    else if (i.left && sGetFront(L, -90)) L.goal = ST.JUMP_L;
    else if (i.right && sGetFront(L, 90)) L.goal = ST.JUMP_R;
    else if (i.down && sGetFront(L, 180)) L.goal = ST.JUMP_BACK;
    sCheckFall(L);
  },
  collide(L) {
    const c = L.ci;
    L.vSpeed = 0; L.gravity = false;
    c.gapPos = DEEP; c.gapNeg = WALL; c.gapCeil = 0; c.angle = L.moveAngle;
    collideRoom(L, 762);
    if (c.m.ceil > -100) { animSet(L, A.STAND, true); L.hSpeed = 0; }
  },
};
