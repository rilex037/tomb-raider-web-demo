import { ST } from '@/modules/lara/ids';
import { D2R } from '@/modules/lara/constants';
import { cAngle, cDefault } from '@/modules/lara/collision/collideRoom';
import { checkFall, checkSlide, snapFloor } from '@/modules/lara/checks/basic';
import { sCheckDeath, sCheckWalk } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

/** TURN_R / TURN_L: holding the turn accelerates into TURN_FAST */
export const turn: StateHandler = {
  control(L, s) {
    const i = L.inp();
    if (sCheckDeath(L, ST.STOP)) return;
    const left = s === ST.TURN_L;
    L.turnSpeed += (left ? 1 : -1) * (9 / 4) * D2R;
    if (Math.abs(L.turnSpeed) > 4 * D2R && !i.walk) L.goal = ST.TURN_FAST;
    if (L.goal === s) L.turnSpeed = Math.max(-4 * D2R, Math.min(4 * D2R, L.turnSpeed));
    sCheckWalk(L, ((left && i.left) || (!left && i.right)) ? L.goal : ST.STOP);
  },
  collide: turnCollide,
};

export function turnCollide(L: Parameters<NonNullable<typeof turn.collide>>[0]): void {
  cAngle(L, 0); cDefault(L);
  if (checkFall(L, 100)) return;
  if (checkSlide(L)) return;
  snapFloor(L);
}
