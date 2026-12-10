import type { LaraController, LaraInput } from '@/modules/lara';
import type { InputHandler } from '@/modules/input/InputHandler';

/**
 * WASD → Lara's tank inputs. In camera mode the stick is relative to where the camera looks: she turns toward it
 * and runs (the 'modern' scheme, built on the same state machine).
 */
export function buildLaraInput(input: InputHandler, lara: LaraController, cameraYaw: number): LaraInput {
  const inp = input.tank();
  if (input.mode !== 'camera') return inp;
  const st = input.stick();
  inp.up = inp.down = inp.left = inp.right = false;
  if (st.x === 0 && st.y === 0) return inp;
  const y = cameraYaw;
  const dx = Math.sin(y) * st.y - Math.cos(y) * st.x, dz = Math.cos(y) * st.y + Math.sin(y) * st.x;
  const ang = Math.atan2(dx, dz);
  if (lara.hanging) {            // on a ledge: stick relative to the wall she faces
    const fx = Math.sin(lara.yaw), fz = Math.cos(lara.yaw);
    const fwd = dx * fx + dz * fz, left = dx * fz - dz * fx;
    inp.up = fwd > 0.5; inp.left = left > 0.5; inp.right = left < -0.5;
    return inp;
  }
  let diff = ang - lara.yaw; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  inp.turnBoost = true;
  if (diff > 0.12) inp.left = true; else if (diff < -0.12) inp.right = true;
  inp.up = Math.abs(diff) < 1.35;
  return inp;
}
