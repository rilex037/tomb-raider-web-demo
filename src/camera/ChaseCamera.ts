import * as THREE from 'three';
import { T } from '@/lara/tuning';
import type { LaraController } from '@/lara/controller';
import type { CollisionWorld } from '@/level/collision';

// TR-style third-person camera: hangs behind Lara at ~3 m, looks at a point just above her
// waist, never goes through walls (ray from her to the wanted position, pulled in on a hit),
// swings to a better angle for ledge work (the controller's camHint), and in tank mode slowly
// recentres behind her while she runs. Mouse = look around (pointer lock), wheel = distance.
export class ChaseCamera {
  yaw = 0;            // direction the camera LOOKS along (behind Lara when yaw == her yaw)
  pitch = THREE.MathUtils.degToRad(T.cameraPitch);   // + = looking down
  dist = T.cameraDistance;
  private pos = new THREE.Vector3();
  private target = new THREE.Vector3();
  private idle = 0;          // seconds since the last mouse movement
  private ready = false;
  autoCenter = true;

  update(cam: THREE.PerspectiveCamera, lara: LaraController, world: CollisionWorld | null,
         mouse: { dx: number; dy: number; wheel: number }, dt: number, recenter: boolean): void {
    if (mouse.dx || mouse.dy) {
      this.yaw -= mouse.dx * 0.0035; this.pitch = THREE.MathUtils.clamp(this.pitch + mouse.dy * 0.0035, -0.5, 1.35);
      this.idle = 0;
    } else this.idle += dt;
    if (mouse.wheel) this.dist = THREE.MathUtils.clamp(this.dist * (mouse.wheel > 0 ? 1.1 : 0.91), 1.2, 9);

    const h = lara.camHint;
    const sid = lara.stateId;
    const moving = sid === 0 || sid === 1 || sid === 16 || sid === 24 || sid === 32 || lara.airborne || lara.hanging;
    // recentre behind Lara (tank mode, no mouse input for a moment) or follow the state's preferred side angle
    if (this.autoCenter && recenter && this.idle > 0.6 && moving) {
      const want = lara.yaw + h.yaw;
      const d = Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw));
      this.yaw += d * (1 - Math.exp(-2.2 * dt));
    } else if (h.yaw !== 0 && this.idle > 0.3 && (sid === 11 || sid === 28)) {
      const want = lara.yaw + h.yaw;
      this.yaw += Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw)) * (1 - Math.exp(-3 * dt));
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

  snap(): void { this.ready = false; }
}
