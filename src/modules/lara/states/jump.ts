import { ST } from '@/modules/lara/ids';
import { cAngle } from '@/modules/lara/collision/collideRoom';
import { cJump } from '@/modules/lara/checks/airborne';
import { sCheckFall, sRotateAir } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

export const jump: StateHandler = {
  control(L) {
    const i = L.inp();
    const G = (g: number) => { L.goal = g; };
    if (L.goal === ST.SWAN || L.goal === ST.REACH) G(ST.JUMP);
    if (L.goal !== ST.DEATH && L.goal !== ST.STOP && L.goal !== ST.RUN) {
      if (i.action && !L.mods.noGrab) G(ST.REACH);
      if (i.walk) G(ST.SWAN);
      sCheckFall(L);
    }
    sRotateAir(L);
  },
  collide(L) { cAngle(L, 0); cJump(L); },
};
