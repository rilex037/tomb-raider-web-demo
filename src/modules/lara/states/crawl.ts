import { A, ST } from '@/modules/lara/ids';
import { D2R } from '@/modules/lara/constants';
import { cAngle, collide } from '@/modules/lara/collision/collideRoom';
import { checkFall, checkWall, snapFloor } from '@/modules/lara/checks/basic';
import { canStand } from '@/modules/lara/checks/space';
import type { LaraController } from '@/modules/lara/LaraController';
import { crouchCollide } from '@/modules/lara/states/crouch';
import type { StateHandler } from '@/modules/lara/states/types';

/** crawl-forward / crawl-back collision (the back animation's speed is already negative: move along her facing) */
function crawlMoveCollide(L: LaraController): void {
  L.vSpeed = 0; L.gravity = false; cAngle(L, 0);
  collide(L, 496, 255, -255);
  if (checkWall(L, ST.CRAWL)) { snapFloor(L); return; }
  const backwards = L.stateId === ST.CRAWL_B;
  if (checkFall(L, 300, backwards ? A.FALL_BACK : A.FALL_FORTH)) {
    // she was moving backwards along her facing: carry that as a positive speed on the reversed heading,
    // which is what the FALL_BACK state (and its Action -> REACH ledge grab) expects
    if (backwards) { L.hSpeed = Math.abs(L.hSpeed); L.moveAngle = L.yaw + Math.PI; }
    return;
  }
  snapFloor(L);
}

export const crawl: StateHandler = {
  control(L) {
    const i = L.inp();
    L.goal = ST.CRAWL;
    if (i.up) L.goal = ST.CRAWL_F; else if (i.down) L.goal = ST.CRAWL_B;
    else if (i.left) { L.turnSpeed = 4.2 * D2R; L.goal = ST.CRAWL_TL; } else if (i.right) { L.turnSpeed = -4.2 * D2R; L.goal = ST.CRAWL_TR; }
    else if (!L.crouchWanted && canStand(L)) L.goal = ST.CROUCH;
  },
  collide: crouchCollide,
};
export const crawlForward: StateHandler = {
  control(L) {
    const i = L.inp();
    L.goal = i.up ? ST.CRAWL_F : ST.CRAWL;
    if (i.left) L.turnSpeed = 3.2 * D2R; else if (i.right) L.turnSpeed = -3.2 * D2R;
  },
  collide: crawlMoveCollide,
};
export const crawlBack: StateHandler = {
  control(L) {
    const i = L.inp();
    L.goal = i.down ? ST.CRAWL_B : ST.CRAWL;
    if (i.left) L.turnSpeed = 3.2 * D2R; else if (i.right) L.turnSpeed = -3.2 * D2R;
  },
  collide: crawlMoveCollide,
};
export const crawlTurnLeft: StateHandler = {
  control(L) { L.turnSpeed = 4.2 * D2R; if (!L.inp().left) L.goal = ST.CRAWL; },
  collide: crouchCollide,
};
export const crawlTurnRight: StateHandler = {
  control(L) { L.turnSpeed = -4.2 * D2R; if (!L.inp().right) L.goal = ST.CRAWL; },
  collide: crouchCollide,
};
