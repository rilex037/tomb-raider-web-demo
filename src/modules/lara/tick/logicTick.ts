import { D2R } from '@/modules/lara/constants';
import { GROUND_STATES, ST } from '@/modules/lara/ids';
import { T } from '@/modules/lara/tuning';
import { animProcess } from '@/modules/lara/anim/animation';
import { newCInfo } from '@/modules/lara/collision/collideRoom';
import { updateCamHint } from '@/modules/lara/camera/camHint';
import { STATE_HANDLERS } from '@/modules/lara/states';
import type { LaraController } from '@/modules/lara/LaraController';

/** One fixed 30 Hz simulation tick: control (goal from input) → animation → collision (floor / walls) → bookkeeping. */
export function logicTick(L: LaraController): void {
  L.prevPos.copy(L.pos); L.rendPrev.copy(L.pos); L.prevYaw = L.yaw; L.prevAnim = L.anim; L.prevFrame = L.frame;
  L.ci = newCInfo();
  L.ci.radius = 100;

  toggleCrouch(L);
  STATE_HANDLERS[L.stateId]?.control?.(L, L.stateId);

  L.tilt = L.tilt > 0 ? Math.max(0, L.tilt - D2R) : Math.min(0, L.tilt + D2R);
  L.turnSpeed = L.turnSpeed > 0 ? Math.max(0, L.turnSpeed - 2 * D2R) : Math.min(0, L.turnSpeed + 2 * D2R);
  L.yaw += L.turnSpeed;          // + = left in this world (input maps left to +)
  animProcess(L);

  const s = L.stateId;
  L.ci.radius = 100;
  STATE_HANDLERS[s]?.collide?.(L, s);

  // anything that throws her out of the crouch (a fall, a slide, death) cancels the wish, so she does not
  // pop back into a crouch on landing. Climb-outs that deliberately end crouched set it again after this point.
  if (L.crouchWanted && (L.gravity || L.stateId === ST.SLIDE || L.stateId === ST.SLIDE_BACK || L.stateId === ST.DEATH)) L.crouchWanted = false;

  if (L.pos.y < -300) L.damage(9999, 'void');
  if (L.health <= 0 && L.stateId === ST.DEATH) {
    L.deadTicks++;
    if (L.deadTicks === Math.round(T.respawnDelay * 30)) L.hooks.emit('respawn_request', {});
  }
  updateCamHint(L);
}

/** C toggles crouch (only while she is standing / crouching / crawling) */
function toggleCrouch(L: LaraController): void {
  const i = L.inp();
  if (i.crouch && !L.prevCrouch && GROUND_STATES.has(L.stateId)) L.crouchWanted = !L.crouchWanted;
  L.prevCrouch = i.crouch;
}
