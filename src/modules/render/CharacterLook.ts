import * as THREE from 'three';
import { T } from '@/modules/lara';
import type { LightDef } from '@/modules/level';

/** What a character's materials expose (WadRig does). */
export interface LookTarget {
  readonly root: THREE.Object3D;
  readonly materials: THREE.ShaderMaterial[];
  readonly atlasW: number;
  readonly atlasH: number;
}

/**
 * The look of a character: the level's solved light at its position (eased) and the dominant light direction,
 * plus the retro texture quantisation, all live from tuning.
 */
export class CharacterLook {
  private color = new THREE.Vector3(1, 1, 1);

  /** ease toward the solved light colour (the player) */
  easeLight(target: LookTarget, rgb: [number, number, number], k = 0.2): void {
    this.color.x += (rgb[0] - this.color.x) * k; this.color.y += (rgb[1] - this.color.y) * k; this.color.z += (rgb[2] - this.color.z) * k;
    for (const m of target.materials) (m.uniforms.lightColor.value as THREE.Vector3).copy(this.color);
  }

  /** take the light colour as is (the ghost) */
  setLight(target: LookTarget, rgb: [number, number, number]): void {
    for (const m of target.materials) (m.uniforms.lightColor.value as THREE.Vector3).set(rgb[0], rgb[1], rgb[2]);
  }

  private fade = 0;

  /** dissolve Lara when the camera is right on top of her: solid at 1.0 m, most gone at 0.55 m; `eased` smooths the player's value */
  fadeNear(target: LookTarget, cam: THREE.Camera, dt: number, eased: boolean, enabled = true): void {
    const p = target.root.position;
    const d = Math.hypot(cam.position.x - p.x, cam.position.y - (p.y + 1.1), cam.position.z - p.z);
    const t = Math.min(1, Math.max(0, (d - 0.55) / 0.45));
    const want = enabled ? 0.7 * (1 - t * t * (3 - 2 * t)) : 0;
    let v = want;
    if (eased) { this.fade += (want - this.fade) * (1 - Math.exp(-14 * dt)); v = this.fade; }
    for (const m of target.materials) m.uniforms.fadeAmount.value = v < 0.01 ? 0 : v;
  }

  /** dominant light direction (view space) + texture quantisation */
  static applyShading(targets: LookTarget[], lightsNear: (p: THREE.Vector3) => readonly LightDef[], cam: THREE.PerspectiveCamera): void {
    cam.updateMatrixWorld();
    for (const rig of targets) {
      const p = rig.root.position;
      const dir = new THREE.Vector3(0, 0, 0), tmp = new THREE.Vector3();
      for (const l of lightsNear(p)) {
        tmp.set(l.pos[0] - p.x, l.pos[1] - (p.y + 0.9), l.pos[2] - p.z);
        const d = tmp.length(); if (d < 1e-3 || d > l.range) continue;
        const w = l.intensity / (1 + d * d * 0.04);
        dir.addScaledVector(tmp.normalize(), w);
      }
      if (dir.lengthSq() < 1e-6) dir.set(0.25, 1, 0.35);
      dir.normalize();
      dir.transformDirection(cam.matrixWorldInverse);
      for (const m of rig.materials) {
        (m.uniforms.lightDirView.value as THREE.Vector3).copy(dir);
        m.uniforms.shadeAmount.value = T.laraShade;
        m.uniforms.textureResolution.value.set(Math.max(8, Math.round(rig.atlasW * T.laraTexScale)), Math.max(8, Math.round(rig.atlasH * T.laraTexScale)));
      }
    }
  }
}
