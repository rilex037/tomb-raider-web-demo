import { ST } from '@/modules/lara/ids';
import { D2R } from '@/modules/lara/constants';
import { sCheckDeath } from '@/modules/lara/control/helpers';
import { turnCollide } from '@/modules/lara/states/turn';
import type { StateHandler } from '@/modules/lara/states/types';

export const turnFast: StateHandler = {
  control(L) {
    const i = L.inp();
    if (sCheckDeath(L, ST.STOP)) return;
    if (L.turnSpeed > 0) { L.turnSpeed = 8 * D2R; if (!i.left) L.goal = ST.STOP; }
    else { L.turnSpeed = -8 * D2R; if (!i.right) L.goal = ST.STOP; }
  },
  collide: turnCollide,
};
