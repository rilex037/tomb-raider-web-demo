import { A, ST } from '@/modules/lara/ids';
import { animSet } from '@/modules/lara/anim/animation';
import { cAngle, cDefault } from '@/modules/lara/collision/collideRoom';
import { checkCeiling, checkFall, checkSlide, checkWall, snapFloor } from '@/modules/lara/checks/basic';
import { checkClimbUp } from '@/modules/lara/checks/climbUp';
import { sCheckDeath, sCheckWalk, sRotate } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

export const walk: StateHandler = {
  control(L) {
    if (sCheckDeath(L, ST.STOP)) return;
    sRotate(L, 4, 0); sCheckWalk(L, ST.STOP);
  },
  collide(L) {
    const c = L.ci;
    L.vSpeed = 0; L.gravity = false;
    cAngle(L, 0); cDefault(L);
    if (checkCeiling(L)) return;
    if (checkClimbUp(L)) return;
    if (checkWall(L)) { L.goal = ST.STOP; }
    if (checkFall(L, 384)) return;
    const rel = L.frame - L.wad.anims[L.anim].fs;
    if (c.m.floor > 128) animSet(L, rel >= 6 && rel <= 24 ? A.WALK_DESC_R : A.WALK_DESC_L, false);
    if (c.m.floor >= -384 && c.m.floor < -128) animSet(L, rel >= 5 && rel <= 22 ? A.WALK_ASC_R : A.WALK_ASC_L, false);
    if (checkSlide(L)) return;
    snapFloor(L);
  },
};
