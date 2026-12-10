import { ST } from '@/modules/lara/ids';
import { cAngle } from '@/modules/lara/collision/collideRoom';
import { cJump } from '@/modules/lara/checks/airborne';
import { sCheckFall } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

export const fallBack: StateHandler = {
  control(L) {
    sCheckFall(L);
    if (L.inp().action && !L.mods.noGrab) L.goal = ST.REACH;
  },
  collide(L) { cAngle(L, 180); cJump(L); },
};
