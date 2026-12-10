import { applyOffset, cAngle, cDefault } from '@/modules/lara/collision/collideRoom';
import type { StateHandler } from '@/modules/lara/states/types';

export const splat: StateHandler = {
  collide(L) { cAngle(L, 0); cDefault(L); applyOffset(L); },
};
