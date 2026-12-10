import { A, ST } from '@/modules/lara/ids';
import { S } from '@/modules/lara/constants';
import { animSet } from '@/modules/lara/anim/animation';
import { cAngle, collide } from '@/modules/lara/collision/collideRoom';
import { checkCeiling, checkFall, checkSlide, checkWall, snapFloor } from '@/modules/lara/checks/basic';
import { checkClimbUp } from '@/modules/lara/checks/climbUp';
import { sCheckDeath, sCheckRoll, sCheckWalk, sRotate } from '@/modules/lara/control/helpers';
import { DEEP } from '@/modules/lara/constants';
import type { StateHandler } from '@/modules/lara/states/types';

export const run: StateHandler = {
  control(L) {
    const i = L.inp();
    if (sCheckDeath(L, ST.DEATH)) return;
    if (sCheckRoll(L)) return;
    sRotate(L, 8, 1);
    if (i.jump && !L.gravity && !L.mods.noJump) L.goal = ST.JUMP; else sCheckWalk(L, ST.STOP);
  },
  collide(L) {
    const c = L.ci;
    cAngle(L, 0);
    collide(L, 762, DEEP, -384);
    if (checkCeiling(L)) return;
    if (checkClimbUp(L)) return;
    if (checkWall(L)) {
      L.tilt = 0;
      const rel = L.frame - L.wad.anims[L.anim].fs;
      if (c.f.floor < -640 && rel < 22) { animSet(L, rel < 10 ? A.SMASH_RUN_L : A.SMASH_RUN_R, false); return; }
      L.goal = ST.STOP;
    }
    if (checkFall(L, 384)) return;
    if (c.m.floor >= -384 && c.m.floor < -128) {
      const rel = L.frame - L.wad.anims[L.anim].fs;
      animSet(L, rel >= 3 && rel <= 14 ? A.RUN_ASC_R : A.RUN_ASC_L, false);
    }
    if (checkSlide(L)) return;
    if (c.m.floor >= 50) { L.pos.y -= 50 * S; return; }
    snapFloor(L);
  },
};
