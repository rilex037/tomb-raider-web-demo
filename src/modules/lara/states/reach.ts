import { cAngle } from '@/modules/lara/collision/collideRoom';
import { cJump } from '@/modules/lara/checks/airborne';
import { sCheckFall } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

export const reach: StateHandler = {
  control(L) { sCheckFall(L); },
  collide(L) { L.gravity = true; cAngle(L, 0); cJump(L); },
};
