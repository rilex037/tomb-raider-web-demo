import { cJump } from '@/modules/lara/checks/airborne';
import type { StateHandler } from '@/modules/lara/states/types';

export const fall: StateHandler = {
  control(L) {
    L.hSpeed *= 0.95;
    if (L.vSpeed >= 154 && !L.screamed) { L.screamed = true; L.hooks.emit('scream', {}); }
  },
  collide(L) { L.gravity = true; cJump(L); },
};
