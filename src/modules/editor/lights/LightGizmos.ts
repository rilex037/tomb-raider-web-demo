import * as THREE from 'three';
import { spotDir, type LightDef } from '@/modules/level';

interface Gizmo { group: THREE.Group; bulb: THREE.Mesh; cone: THREE.LineSegments | null; }

/** Editor-only visuals of the light rig: a bulb per light, a cone wireframe per spot. */
export class LightGizmos {
  private gizmos = new Map<string, Gizmo>();
  visible = false;

  constructor(private scene: THREE.Scene) {}

  /** bring the visuals in line with `lights` (add / update / remove) */
  sync(lights: LightDef[], selected: string | null): void {
    for (const l of lights) this.update(l, this.gizmos.get(l.id) ?? this.make(l), selected);
    for (const id of [...this.gizmos.keys()]) if (!lights.some((l) => l.id === id)) this.destroy(id);
  }

  destroyAll(): void { for (const id of [...this.gizmos.keys()]) this.destroy(id); }

  destroy(id: string): void {
    const g = this.gizmos.get(id);
    if (!g) return;
    this.scene.remove(g.group);
    g.bulb.geometry.dispose(); (g.bulb.material as THREE.Material).dispose();
    this.gizmos.delete(id);
  }

  /** nearest bulb under the ray, or null */
  pick(raycaster: THREE.Raycaster): string | null {
    const hits = raycaster.intersectObjects([...this.gizmos.values()].map((g) => g.bulb), false);
    return hits.length === 0 ? null : (hits[0].object.userData.lightId as string);
  }

  private make(l: LightDef): Gizmo {
    const group = new THREE.Group();
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    bulb.userData.lightId = l.id;
    group.add(bulb);
    group.visible = this.visible;   // the whole light gizmo (bulb + cone) is editor-only
    this.scene.add(group);
    const g: Gizmo = { group, bulb, cone: null };
    this.gizmos.set(l.id, g);
    return g;
  }

  private update(l: LightDef, g: Gizmo, selected: string | null): void {
    const m = Math.max(1, l.mul);
    const r = Math.min(1, l.hue[0] * m), gr = Math.min(1, l.hue[1] * m), b = Math.min(1, l.hue[2] * m);
    g.group.position.set(l.pos[0], l.pos[1], l.pos[2]);
    g.group.visible = this.visible;
    (g.bulb.material as THREE.MeshBasicMaterial).color.setRGB(r, gr, b);
    g.bulb.scale.setScalar(l.id === selected ? 1.5 : 1);

    if (l.type !== 'spot') {
      if (g.cone) { g.group.remove(g.cone); g.cone.geometry.dispose(); (g.cone.material as THREE.Material).dispose(); g.cone = null; }
      return;
    }
    // spot cone: circle at range along the direction + axis line
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(coneLines(l), 3));
    if (g.cone) { g.cone.geometry.dispose(); g.cone.geometry = geo; }
    else {
      g.cone = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ transparent: true, opacity: 0.5 }));
      g.group.add(g.cone);
    }
    (g.cone.material as THREE.LineBasicMaterial).color.setRGB(r, gr, b);
    g.cone.visible = this.visible;
  }
}

function coneLines(l: LightDef): number[] {
  const pts: number[] = [];
  const dir = spotDir(l, new THREE.Vector3());
  const up = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const t1 = new THREE.Vector3().crossVectors(dir, up).normalize();
  const t2 = new THREE.Vector3().crossVectors(dir, t1).normalize();
  const rr = Math.tan(THREE.MathUtils.degToRad(l.cone)) * l.range;
  const N = 16;
  const ring: THREE.Vector3[] = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    ring.push(t1.clone().multiplyScalar(Math.cos(a) * rr).add(t2.clone().multiplyScalar(Math.sin(a) * rr)).add(dir.clone().multiplyScalar(l.range)));
  }
  for (let i = 0; i < N; i++) {
    pts.push(0, 0, 0, ring[i].x, ring[i].y, ring[i].z);
    pts.push(ring[i].x, ring[i].y, ring[i].z, ring[(i + 1) % N].x, ring[(i + 1) % N].y, ring[(i + 1) % N].z);
  }
  return pts;
}
