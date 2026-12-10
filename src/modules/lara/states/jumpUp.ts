import { cAngle } from '@/modules/lara/collision/collideRoom';
import { cJump } from '@/modules/lara/checks/airborne';
import { sCheckFall } from '@/modules/lara/control/helpers';
import type { StateHandler } from '@/modules/lara/states/types';

/** TR4 lara_as_upjump: forward speed is steered every tick, for the whole jump */
export const jumpUp: StateHandler = {
  control(L) {
    const i = L.inp();
    if (sCheckFall(L)) return;
    if (i.up) L.hSpeed = Math.min(L.hSpeed + 2, 5);
    else if (i.down) L.hSpeed = Math.max(L.hSpeed - 2, -5);
    else L.hSpeed = L.hSpeed < 0 ? -2 : 2;
  },
  collide(L) { cAngle(L, L.hSpeed < 0 ? 180 : 0); L.moveAngle = L.yaw; cJump(L); },   // TR4: collision faces backwards while drifting back
};
