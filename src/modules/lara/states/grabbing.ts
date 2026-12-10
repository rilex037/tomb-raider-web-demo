import { cAngle, cDefault } from '@/modules/lara/collision/collideRoom';
import type { StateHandler } from '@/modules/lara/states/types';

export const grabbing: StateHandler = { collide(L) { cAngle(L, 0); cDefault(L); } };
