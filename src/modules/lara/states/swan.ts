import { cAngle } from '@/modules/lara/collision/collideRoom';
import { cJump } from '@/modules/lara/checks/airborne';
import { sCheckFall } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

/** swan dive (SWAN needs the fall check, FAST_DIVE only collides) */
export const swan: StateHandler = { control(L) { sCheckFall(L); }, collide(L) { cAngle(L, 0); cJump(L); } };
export const fastDive: StateHandler = { collide(L) { cAngle(L, 0); cJump(L); } };
