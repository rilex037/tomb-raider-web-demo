import { A, ST } from '@/modules/lara/ids';
import { animSet } from '@/modules/lara/anim/animation';
import { cAngle, collide } from '@/modules/lara/collision/collideRoom';
import { checkCeiling, checkSlide, checkWall, snapFloor } from '@/modules/lara/checks/basic';
import { sCheckDeath, sRotate } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

/** walking backwards (Walk + Down) */
export const back: StateHandler = {
  control(L) {
    const i = L.inp();
    if (sCheckDeath(L, ST.STOP)) return;
    L.goal = i.walk && i.down ? ST.BACK : ST.STOP; sRotate(L, 4, 0);
  },
  collide(L) {
    const c = L.ci;
    L.vSpeed = 0; L.gravity = false;
    cAngle(L, 180);
    collide(L, 762, 384, -384);
    if (checkCeiling(L)) return;
    if (checkWall(L)) animSet(L, A.STAND, true);
    if (c.m.floor > 128 && c.m.floor < 384) { const rel = L.frame - L.wad.anims[L.anim].fs; animSet(L, rel < 14 ? A.BACK_DESC_L : A.BACK_DESC_R, false); }
    if (checkSlide(L)) return;
    snapFloor(L);
  },
};
