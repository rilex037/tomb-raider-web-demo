import { cAngle } from '@/modules/lara/collision/collideRoom';
import { cJump } from '@/modules/lara/checks/airborne';
import { sCheckFall } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

export const jumpRight: StateHandler = { control(L) { sCheckFall(L); }, collide(L) { cAngle(L, 90); cJump(L); } };
export const jumpLeft: StateHandler = { control(L) { sCheckFall(L); }, collide(L) { cAngle(L, -90); cJump(L); } };
