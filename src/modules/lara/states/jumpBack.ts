import { ST } from '@/modules/lara/ids';
import { cAngle } from '@/modules/lara/collision/collideRoom';
import { cJump } from '@/modules/lara/checks/airborne';
import { sCheckFall } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

export const jumpBack: StateHandler = {
  control(L) {
    if (sCheckFall(L)) return;
    if (L.goal === ST.RUN) L.goal = ST.STOP;
  },
  collide(L) { cAngle(L, 180); cJump(L); },
};
