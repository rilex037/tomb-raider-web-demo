import { ST } from '@/modules/lara/ids';
import { D2R } from '@/modules/lara/constants';
import { applyOffset, cAngle, collide } from '@/modules/lara/collision/collideRoom';
import { checkFall, checkSlide, snapFloor } from '@/modules/lara/checks/basic';
import { canStand } from '@/modules/lara/checks/space';
import type { LaraController } from '@/modules/lara/LaraController';
import type { StateHandler } from '@/modules/lara/states/types';

/** collision shared by the crouch / crawl idle and turn states (low body: 496 u) */
export function crouchCollide(L: LaraController): void {
  L.vSpeed = 0; L.gravity = false; cAngle(L, 0);
  collide(L, 496, 384, -384);
  if (checkFall(L, 100)) return;
  if (checkSlide(L)) return;
  applyOffset(L); snapFloor(L);
}

export const crouch: StateHandler = {
  control(L) {
    const i = L.inp();
    L.goal = ST.CROUCH;
    if (!L.crouchWanted && canStand(L)) L.goal = ST.STOP;
    else if (i.left) { L.turnSpeed = 4.2 * D2R; L.goal = ST.CROUCH_TL; }
    else if (i.right) { L.turnSpeed = -4.2 * D2R; L.goal = ST.CROUCH_TR; }
    else if (i.up || i.down) L.goal = ST.CRAWL;
  },
  collide: crouchCollide,
};
export const crouchTurnLeft: StateHandler = {
  control(L) { L.turnSpeed = 4.2 * D2R; if (!L.inp().left) L.goal = ST.CROUCH; },
  collide: crouchCollide,
};
export const crouchTurnRight: StateHandler = {
  control(L) { L.turnSpeed = -4.2 * D2R; if (!L.inp().right) L.goal = ST.CROUCH; },
  collide: crouchCollide,
};
