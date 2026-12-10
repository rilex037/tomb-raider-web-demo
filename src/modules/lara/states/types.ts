import type { LaraController } from '@/modules/lara/LaraController';

/**
 * One Lara state = one file. `control` is TR's "s_*" half (pick the GOAL state from input),
 * `collide` is the "c_*" half (answer the level's floor / wall / ceiling questions after the animation moved her).
 * `s` is the current state id, for handlers shared by several ids.
 */
export interface StateHandler {
  control?(L: LaraController, s: number): void;
  collide?(L: LaraController, s: number): void;
}
