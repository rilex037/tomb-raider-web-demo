import { CROUCH_STATES, HANG_STATES, ST } from '@/modules/lara/ids';
import type { LaraController } from '@/modules/lara/LaraController';

/** The camera pose each state would like (the chase camera eases toward it). Part of the simulation state, so replays match. */
export function updateCamHint(L: LaraController): void {
  const h = L.camHint, s = L.stateId;
  let yaw = 0, pitch = 0, dist = 1, look = 0;
  if (HANG_STATES.has(s)) { pitch = 0.25; dist = 1.25; look = -0.35; }
  else if (s === ST.REACH || s === ST.JUMP_UP) { yaw = 0.55; pitch = 0.1; dist = 1.1; }
  else if (s === ST.SLIDE || s === ST.SLIDE_BACK) { pitch = 0.18; dist = 1.1; }
  else if (CROUCH_STATES.has(s)) { dist = 0.9; look = -0.45; }
  else if (s === ST.DEATH) { pitch = 0.3; dist = 1.2; }
  else if (s === ST.FALL) { pitch = 0.1; dist = 1.15; }
  const k = 0.08;
  h.yaw += (yaw - h.yaw) * k; h.pitch += (pitch - h.pitch) * k; h.dist += (dist - h.dist) * k; h.look += (look - h.look) * k;
}
