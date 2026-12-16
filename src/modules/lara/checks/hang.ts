import * as THREE from 'three';
import { A, ST } from '@/modules/lara/ids';
import { D2R, S, U } from '@/modules/lara/constants';
import { T } from '@/modules/lara/tuning';
import { animSet } from '@/modules/lara/anim/animation';
import { findLedge } from '@/modules/lara/collision/ledge';
import { refuse } from '@/modules/lara/diagnostics/trace';
import { grabReleased } from '@/modules/lara/checks/basic';
import type { LaraController } from '@/modules/lara/LaraController';

// OpenLara: the front collision is probed with ZERO velocity, 128 units ahead of her centre, with LARA_RADIUS (100) —
// so the wall must lie within 228 units (0.445 m) of her, whatever her speed
const LARA_RADIUS = 100 * S;   // + T.grabReachAhead (OpenLara: 128 u)

/** OpenLara c_checkHang: do her hands cross a ledge top this tick? Returns true when she grabbed. */
export function checkHang(L: LaraController, heightUnits: number): boolean {
  if (grabReleased(L)) return false;
  const handsNow = L.pos.y + heightUnits * S;
  const span = Math.abs(L.vSpeed) * S + T.grabTolerance;
  const lo = handsNow - span, hi = handsNow + span;
  const heading = L.stateId === ST.REACH || L.stateId === ST.JUMP_UP || L.stateId === ST.FALL ? L.yaw : L.moveAngle;
  // OpenLara: in REACH she can only grab on the way down (velocity.y >= 0); UP_JUMP may grab while rising
  if (L.stateId === ST.REACH && L.vSpeed < 0) return refuse(L, 'hang', 'rising', { vSpeed: L.vSpeed });
  const ledge = findLedge(L, heading, [heightUnits * S - 0.3], LARA_RADIUS + T.grabReachAhead, lo, hi);
  if (!ledge) return refuse(L, 'hang', 'no-ledge', { lo, hi });
  if (ledge.headroom < T.hangClearance) return refuse(L, 'hang', 'headroom', { headroom: ledge.headroom });
  if (L.stateId === ST.REACH) {
    // the hanging pose must clear the floor (feet above it). NOT "she is high above the floor now": a jump from a lowered
    // platform keeps her close to the floor the whole time and the ledge is still perfectly grabbable
    const hangFeetY = ledge.topY - L.wad.top(A.HANG, 0) * S, floorY = L.pos.y - L.ci.m.floor * S;
    if (hangFeetY < floorY + 0.05) return refuse(L, 'hang', 'floor-too-close', { hangFeetY, floorY });
  }

  // crossing test on the hand height (h = ledge - hands in TR terms)
  const h = (handsNow - ledge.topY) * U, v = h + L.vSpeed;
  if (L.stateId === ST.REACH || L.stateId === ST.JUMP_UP) {
    // OpenLara: the hands only have to be within 64 units of the ledge top (a jump whose apex stops just short still grabs)
    // ...or have swept through the ledge top this tick: at 130 u/tick she falls more than the 128 u window is wide, so a
    // plain |h| < 64 test can step right over the ledge (hands +65 one tick, -67 the next)
    const crossed = h * v < 0;
    if (Math.abs(h) >= 64 && !crossed) return refuse(L, 'hang', 'out-of-range', { h, topY: ledge.topY, handsNow });
  } else if ((h < 0 && v < 0) || (h > 0 && v > 0)) return refuse(L, 'hang', 'not-crossed', { h, v, topY: ledge.topY, handsNow });   // FALL re-catch: must pass through the top

  const was = L.stateId;
  L.yaw = Math.atan2(-ledge.nx, -ledge.nz); L.moveAngle = L.yaw;
  animSet(L, A.HANG, true, was === ST.REACH ? 0 : 12);
  const top = L.wad.top(L.anim, L.frame) * S;
  const before = L.pos.clone();
  L.pos.set(ledge.wx + ledge.nx * 100 * S, ledge.topY - top, ledge.wz + ledge.nz * 100 * S);
  L.vis.add(before.sub(L.pos));
  L.gravity = false; L.hSpeed = 0; L.vSpeed = 0;
  L.hooks.emit('grab', { ledgeY: ledge.topY, pos: L.pos.clone() });
  return true;
}

/** hanging body (feet..hands) swept one step sideways: any solid it would overlap blocks the shimmy */
function bodyBlockedAhead(L: LaraController, dx: number, dz: number): boolean {
  const w = L.world; if (!w) return false;
  const c = new THREE.Vector3(), n = new THREE.Vector3();
  for (const h of [0.15, 0.5, 0.9, 1.3, 1.7]) {
    c.set(L.pos.x + dx * 0.06, L.pos.y + h, L.pos.z + dz * 0.06);
    const x0 = c.x, y0 = c.y, z0 = c.z;
    if (w.pushOut(c, 0.1, n) && Math.hypot(c.x - x0, c.y - y0, c.z - z0) > 0.02) return true;
  }
  return false;
}

/** TR LaraHangTest: she may shimmy only if a ledge exists one body radius ahead in the shimmy direction, at the centre of the wall (no side tolerance) */
export function canShimmy(L: LaraController, deltaDeg: number): boolean {
  const w = L.world; if (!w) return true;
  const a = L.yaw - deltaDeg * D2R, dx = Math.sin(a), dz = Math.cos(a);
  const r = w.ray(L.pos.x, L.pos.y + 1.0, L.pos.z, dx, 0, dz, 0.45);
  if (r && Math.abs(r.ny) < 0.5) return false;                       // inner corner
  if (bodyBlockedAhead(L, dx, dz)) return false;                     // legs / feet would clip into geometry below or beside the ledge
  const top = L.wad.top(L.anim, L.frame) * S;
  const at = L.pos.clone(); at.x += dx * 0.2; at.z += dz * 0.2;
  const ledge = findLedge(L, L.yaw, [top - 0.3], 0.2 + 0.45, L.pos.y + top - 0.45, L.pos.y + top + 0.45, at, true);
  return !!ledge && ledge.headroom >= T.hangClearance && ledge.ny >= Math.cos(T.slideSlopeDeg * D2R);
}
