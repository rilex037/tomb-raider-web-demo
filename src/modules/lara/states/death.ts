import { applyOffset, cAngle, cDefault } from '@/modules/lara/collision/collideRoom';
import { snapFloor } from '@/modules/lara/checks/basic';
import type { StateHandler } from '@/modules/lara/states/types';

export const death: StateHandler = {
  collide(L) { L.ci.radius = 400; cAngle(L, 0); cDefault(L); applyOffset(L); snapFloor(L); },
};
