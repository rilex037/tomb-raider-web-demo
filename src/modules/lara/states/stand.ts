import { ST } from '@/modules/lara/ids';
import { S } from '@/modules/lara/constants';
import { applyOffset, cAngle, cDefault } from '@/modules/lara/collision/collideRoom';
import { checkFall, checkSlide, snapFloor } from '@/modules/lara/checks/basic';
import { checkClimbUp } from '@/modules/lara/checks/climbUp';
import { sCheckDeath, sCheckFront, sCheckRoll, sRotate } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

/** STOP, POSE and LAND share one handler. */
export const stand: StateHandler = {
  control(L) {
    const i = L.inp();
    const G = (g: number) => { L.goal = g; };
    if (sCheckDeath(L, ST.DEATH)) return;
    if (sCheckRoll(L)) return;
    G(ST.STOP);
    if (L.crouchWanted && !L.mods.noJump) { G(ST.CROUCH); return; }
    if (i.walk) {
      if (i.left && sCheckFront(L, -90 * 1, 116)) G(ST.STEP_L);
      else if (i.right && sCheckFront(L, 90, 116)) G(ST.STEP_R);
    } else {
      if (i.left) G(ST.TURN_L); else if (i.right) G(ST.TURN_R);
    }
    if (i.jump && !L.mods.noJump) G(ST.COMPRESS);
    else if (i.up && sCheckFront(L, 0, 104)) { if (i.walk) { sRotate(L, 4, 0); G(ST.WALK); } else { sRotate(L, 8, 1); G(ST.RUN); } }
    else if (i.down && sCheckFront(L, 180, 104)) { if (i.walk) { sRotate(L, 4, 0); G(ST.BACK); } else G(ST.BACK_FAST); }
  },
  collide(L) {
    const i = L.inp();
    L.vSpeed = 0; L.gravity = false;
    cAngle(L, 0);
    if (i.up && i.action) { L.pos.x += Math.sin(L.moveAngle) * 4 * S; L.pos.z += Math.cos(L.moveAngle) * 4 * S; }
    cDefault(L);
    if (checkClimbUp(L)) return;
    if (checkFall(L, 100)) return;
    if (checkSlide(L)) return;
    applyOffset(L); snapFloor(L);
  },
};
