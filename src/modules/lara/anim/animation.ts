import { D2R, S } from '@/modules/lara/constants';
import { ST } from '@/modules/lara/ids';
import { STATE_NAMES } from '@/modules/lara/stateNames';
import type { LaraController } from '@/modules/lara/LaraController';
import type { WadAnim } from '@/modules/lara/data/WadData';

/** Jumps that fly sideways / backwards: heading relative to her facing, in the same convention as cAngle (+ = to her right). */
const JUMP_HEADING: Readonly<Record<number, number>> = { [ST.JUMP_L]: -90, [ST.JUMP_R]: 90, [ST.JUMP_BACK]: 180 };

/** Start animation `index` (TR SetAnimation). updateState also resets the goal to the animation's own state. */
export function animSet(L: LaraController, index: number, updateState: boolean, frameOffset = 0): void {
  const a = L.wad.anims[index];
  const old = L.stateId;
  L.anim = index; L.frame = a.fs + frameOffset;
  if (updateState) L.goal = a.state;
  if (a.state !== old) L.hooks.emit('state', { from: STATE_NAMES[old], to: STATE_NAMES[a.state], pos: L.pos.clone() });
}

/** Advance one tick (TR AnimateItem): state change dispatch, end-of-animation commands, speed / gravity, movement, frame events. */
export function animProcess(L: LaraController): void {
  let a = L.wad.anims[L.anim];
  const oldState = a.state;
  L.frame++;

  // state change: the dispatch for the CURRENT GOAL whose frame window contains the current frame
  const ds = a.sc.get(L.goal);
  if (ds && L.goal !== a.state) {
    for (const d of ds) {
      if (L.frame >= d.in && L.frame <= d.out && L.wad.anims[d.anim]) { L.anim = d.anim; L.frame = d.frame; a = L.wad.anims[L.anim]; break; }
    }
  }

  // end of animation: commands, then continue into the next one
  if (L.frame > a.fe) {
    for (const c of a.cmd) {
      if (c[0] === 1 && Math.abs(c[1]) < 8192 && Math.abs(c[2]) < 8192 && Math.abs(c[3]) < 8192) {      // set position (local to her facing)
        const rx = c[1] * S, rz = c[3] * S;
        L.pos.x += -rx * Math.cos(L.yaw) + rz * Math.sin(L.yaw);
        L.pos.z += rx * Math.sin(L.yaw) + rz * Math.cos(L.yaw);
        L.pos.y += -c[2] * S;
        L.prevPos.copy(L.pos);
      } else if (c[0] === 2) {                                                                            // jump impulse
        L.vSpeed = L.vSpeedHack ? -L.vSpeedHack : c[1];
        L.vSpeedHack = 0;
        L.hSpeed = c[2];
        L.gravity = true; L.fallStartY = L.pos.y; L.screamed = false;
      }
    }
    const nx = a.next, nf = a.nextFrame;
    if (L.wad.anims[nx]) { L.anim = nx; L.frame = nf; a = L.wad.anims[L.anim]; }
  }
  const ns = a.state;
  if (ns !== oldState) L.hooks.emit('state', { from: STATE_NAMES[oldState], to: STATE_NAMES[ns], pos: L.pos.clone() });

  // speed / gravity
  const k = L.mods.speedScale;
  if (L.gravity) {
    const prev = a.speed + a.accel * (L.frame - 1 - a.fs), now = a.speed + a.accel * (L.frame - a.fs);
    L.hSpeed += now - prev;
    const g = L.mods.gravityScale;
    L.vSpeed += (L.vSpeed < 128 ? 6 : 1) * g;
    L.pos.y -= L.vSpeed * S;
  } else {
    L.hSpeed = (a.speed + a.accel * (L.frame - a.fs));
  }
  // The heading belongs to the state she is in NOW (OpenLara: angleExt comes from `state` every frame). Left to the state's
  // collide step it would still be the previous state's (forward) on the first tick of the jump, and the launch speed set just
  // above would shove her 0.2 m forward — into the wall she is facing — before the jump turns sideways.
  const jh = JUMP_HEADING[ns];
  if (jh !== undefined) L.moveAngle = L.yaw - jh * D2R;
  L.pos.x += Math.sin(L.moveAngle) * L.hSpeed * S * k;
  L.pos.z += Math.cos(L.moveAngle) * L.hSpeed * S * k;

  frameCommands(L, a);
}

/** per-frame animation commands: sounds and effects (effect 0 = turn around, 32 = footstep) */
function frameCommands(L: LaraController, a: WadAnim): void {
  for (const c of a.cmd) {
    if ((c[0] === 5 || c[0] === 6) && c[1] === L.frame) {
      const id = c[2] & 0x3fff, flags = c[2] >> 14;
      L.hooks.emit('anim', { anim: L.anim, kind: c[0] === 5 ? 'sound' : 'effect', id, flags, state: STATE_NAMES[a.state] });
      if (c[0] === 6 && id === 0) { L.yaw += Math.PI; L.moveAngle += Math.PI; L.prevYaw = L.yaw; }
      if (c[0] === 6 && id === 32) { L.hooks.emit('footstep', { foot: L.footL ? 'L' : 'R', pos: L.pos.clone(), state: STATE_NAMES[a.state], speed: L.speedMs }); L.footL = !L.footL; }
    }
  }
}
