import * as THREE from 'three';
import { ST } from '@/modules/lara/ids';
import { T } from '@/modules/lara/tuning';
import type { LaraController } from '@/modules/lara/LaraController';
import type { CollisionPort } from '@/modules/lara/ports';

/**
 * TR-style third-person camera: hangs behind Lara at ~3 m, looks at a point just above her waist,
 * never goes through walls (ray from her to the wanted position, pulled in on a hit), swings to a better
 * angle for ledge work (the controller's camHint), and in tank mode slowly recentres behind her while she
 * runs. Mouse = look around, wheel = distance.
 */
export interface LookInput { dx: number; dy: number; wheel: number; }

const MOVING = new Set<number>([ST.WALK, ST.RUN, ST.BACK, ST.SLIDE, ST.SLIDE_BACK]);

export class ChaseCamera {
  yaw = 0;            // direction the camera LOOKS along (behind Lara when yaw == her yaw)
  pitch = THREE.MathUtils.degToRad(T.cameraPitch);   // + = looking down
  dist = T.cameraDistance;
  autoCenter = true;
  private pos = new THREE.Vector3();
  private target = new THREE.Vector3();
  private idle = 0;          // seconds since the last mouse movement
  private ready = false;

  update(cam: THREE.PerspectiveCamera, lara: LaraController, world: CollisionPort | null, mouse: LookInput, dt: number, recenter: boolean): void {
    this.applyMouse(mouse, dt);

    const h = lara.camHint;
    const sid = lara.stateId;
    const moving = MOVING.has(sid) || lara.airborne || lara.hanging;
    // recentre behind Lara (tank mode, no mouse input for a moment) or follow the state's preferred side angle
    if (this.autoCenter && recenter && this.idle > 0.6 && moving) {
      this.turnToward(lara.yaw + h.yaw, 2.2, dt);
    } else if (h.yaw !== 0 && this.idle > 0.3 && (sid === ST.REACH || sid === ST.JUMP_UP)) {
      this.turnToward(lara.yaw + h.yaw, 3, dt);
    }

    const rp = lara.rig.root.position;      // interpolated: the camera must follow what is drawn, not the 30 Hz sim position
    const look = new THREE.Vector3(rp.x, rp.y + T.cameraHeight + h.look, rp.z);
    const pitch = THREE.MathUtils.clamp(this.pitch + h.pitch, -0.5, 1.4);
    const dist = this.dist * h.dist;
    const dir = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(this.yaw) * Math.cos(pitch));
    let t = dist;
    if (world) {
      const back = dir.clone().negate();
      const hit = world.ray(look.x, look.y, look.z, back.x, back.y, back.z, dist + 0.3);
      if (hit) t = Math.max(0.45, hit.t - 0.3);
    }
    const desired = look.clone().addScaledVector(dir, -t);
    if (!this.ready) { this.pos.copy(desired); this.target.copy(look); this.ready = true; }
    const k = 1 - Math.exp(-14 * dt);
    // pull in instantly (never clip), ease out
    const closer = desired.distanceTo(look) < this.pos.distanceTo(look);
    this.pos.lerp(desired, closer ? 1 : k);
    this.target.lerp(look, 1 - Math.exp(-20 * dt));
    cam.position.copy(this.pos);
    cam.lookAt(this.target);
  }

  /** forget the smoothed position (after a warp / mode switch) */
  snap(): void { this.ready = false; }

  private applyMouse(mouse: LookInput, dt: number): void {
    if (mouse.dx || mouse.dy) {
      this.yaw -= mouse.dx * 0.0035; this.pitch = THREE.MathUtils.clamp(this.pitch + mouse.dy * 0.0035, -0.5, 1.35);
      this.idle = 0;
    } else this.idle += dt;
    if (mouse.wheel) this.dist = THREE.MathUtils.clamp(this.dist * (mouse.wheel > 0 ? 1.1 : 0.91), 1.2, 9);
  }

  private turnToward(want: number, rate: number, dt: number): void {
    const d = Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw));
    this.yaw += d * (1 - Math.exp(-rate * dt));
  }
}
