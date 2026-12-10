import * as THREE from 'three';

// ---------- translate manipulator (port of 3dcraft's Scripts/Core/Gizmo.cs, translate mode) ----------
// Three axis arrows + three plane handles, drawn at a constant screen size (0.14 × camera
// distance), picked by mouse rays: axes by closest ray/segment approach, planes by the hit's
// local coordinates. Dragging runs along the axis line / handle plane; Shift snaps to 0.2 m.

const GIZ_AX = [new THREE.Color(0.94, 0.25, 0.25), new THREE.Color(0.35, 0.85, 0.3), new THREE.Color(0.3, 0.5, 1)];
const GIZ_HOT = new THREE.Color(1, 0.9, 0.2);
const GIZ_SIZE_PX = 0.14;    // handle length as a fraction of the camera distance
export const GIZ_SNAP = 0.2;        // metres, with Shift held

/** Closest approach between ray ro→ro+rd and segment a→b: distance, param s in [0,1], and sc
 *  (distance along the ray to the closest point — used to pick the NEAREST handle when
 *  several overlap on screen, e.g. the far axis sticking out behind the near one). */
function raySegDist(ro: THREE.Vector3, rd: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): { d: number; s: number; sc: number } {
  const u = rd, v = b.clone().sub(a), w = ro.clone().sub(a);
  const A = u.dot(u), B = u.dot(v), C = v.dot(v), D = u.dot(w), E = v.dot(w);
  const den = A * C - B * B;
  let sc: number, tc: number;
  if (Math.abs(den) < 1e-9) { sc = 0; tc = C > 1e-9 ? E / C : 0; }
  else { sc = (B * E - C * D) / den; tc = (A * E - B * D) / den; }
  tc = THREE.MathUtils.clamp(tc, 0, 1);
  if (sc < 0) sc = 0;
  const d = ro.clone().addScaledVector(u, sc).sub(a.clone().addScaledVector(v, tc)).length();
  return { d, s: tc, sc };
}

/** Parameter along the infinite line (a + dir*s) closest to the ray. */
export function lineParam(ro: THREE.Vector3, rd: THREE.Vector3, a: THREE.Vector3, dir: THREE.Vector3): number {
  const w = ro.clone().sub(a);
  const A = rd.dot(rd), B = rd.dot(dir), C = dir.dot(dir), D = rd.dot(w), E = dir.dot(w);
  const den = A * C - B * B;
  if (Math.abs(den) < 1e-9) return 0;
  return (A * E - B * D) / den;
}

export class TranslateGizmo {
  group = new THREE.Group();          // added to the scene; visible only in editor mode
  private shaftMats: THREE.MeshBasicMaterial[] = [];
  private planeMats: THREE.MeshBasicMaterial[] = [];
  private cam: THREE.PerspectiveCamera;

  constructor(cam: THREE.PerspectiveCamera, scene: THREE.Scene) {
    this.cam = cam;
    for (let i = 0; i < 3; i++) {
      const ax = new THREE.Vector3();
      ax.setComponent(i, 1);
      const mat = new THREE.MeshBasicMaterial({ color: GIZ_AX[i], depthTest: false, transparent: true });
      this.shaftMats.push(mat);
      const pmat = new THREE.MeshBasicMaterial({ color: GIZ_AX[i], depthTest: false, transparent: true, opacity: 0.35, side: THREE.DoubleSide });
      this.planeMats.push(pmat);
      // shaft (0..0.82) + cone tip (0.82..1.0) along the axis; cylinder/cone point up (+Y).
      // Fat enough to see and grab at any zoom (the pick threshold below is generous too).
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.82, 8), mat);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.2, 12), mat);
      if (i === 0) { shaft.rotation.z = -Math.PI / 2; tip.rotation.z = -Math.PI / 2; }
      if (i === 2) { shaft.rotation.x = Math.PI / 2; tip.rotation.x = Math.PI / 2; }
      shaft.position.copy(ax).multiplyScalar(0.41);
      tip.position.copy(ax).multiplyScalar(0.91);
      shaft.renderOrder = 1000; tip.renderOrder = 1000;
      this.group.add(shaft, tip);
      // plane handle (normal = axis i): a 0.3×0.3 quad spanning 0.2..0.5 on the other two axes
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), pmat);
      if (i === 0) plane.rotation.y = Math.PI / 2;
      if (i === 1) plane.rotation.x = -Math.PI / 2;
      const c = new THREE.Vector3();
      for (let k = 0; k < 3; k++) if (k !== i) c.setComponent(k, 0.35);
      plane.position.copy(c);
      plane.renderOrder = 1001;
      this.group.add(plane);
    }
    this.group.visible = false;
    scene.add(this.group);
  }

  /** handle length in world units (constant screen size) */
  unit(): number {
    return Math.max(0.01, this.cam.position.distanceTo(this.group.position) * GIZ_SIZE_PX);
  }

  place(pos: THREE.Vector3): void {
    this.group.position.copy(pos);
    this.group.scale.setScalar(this.unit());
  }

  setHot(hot: number): void {
    for (let i = 0; i < 3; i++) {
      const axHot = hot === i || hot === 3 + i;
      this.shaftMats[i].color.copy(axHot ? GIZ_HOT : GIZ_AX[i]);
      this.planeMats[i].color.copy(axHot ? GIZ_HOT : GIZ_AX[i]);
      this.planeMats[i].opacity = axHot ? 0.55 : 0.35;
    }
  }

  /** Pick a handle at a ray: 0..2 axis, 3..5 plane (normal axis = h-3), -1 = none. When several
   *  handles sit under the cursor (e.g. the far axis hiding behind the near one head-on), the
   *  one CLOSEST to the camera wins — same occlusion order as Maya/Blender. */
  pick(ro: THREE.Vector3, rd: THREE.Vector3): number {
    const u = this.unit();
    const P = this.group.position;
    let best = -1, bestT = Infinity;
    // axes — fresh segment vector per axis (a reused Vector3 accumulates components and
    // turns the Y/Z pick segments into diagonals, making those handles impossible to grab)
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Vector3(); b.setComponent(i, u);
      const { d, sc } = raySegDist(ro, rd, P, P.clone().add(b));
      if (d < u * 0.15 && sc < bestT) { best = i; bestT = sc; }
    }
    // plane handles: ray ∩ the handle plane, hit must land in the quad's corner region
    for (let i = 0; i < 3; i++) {
      const n = new THREE.Vector3(); n.setComponent(i, 1);
      const den = rd.dot(n);
      if (Math.abs(den) < 1e-7) continue;
      const t = P.clone().sub(ro).dot(n) / den;
      if (t < 0 || t >= bestT) continue;
      const h = ro.clone().addScaledVector(rd, t).sub(P);
      const j = (i + 1) % 3, l = (i + 2) % 3;
      const hj = h.getComponent(j), hl = h.getComponent(l);
      if (hj > 0.18 * u && hj < 0.55 * u && hl > 0.18 * u && hl < 0.55 * u) { best = 3 + i; bestT = t; }
    }
    return best;
  }

  /** World-space drag delta for a handle, from drag start to the current ray. The axis line /
   *  handle plane is anchored at the light's position when the drag began (startP) — never at
   *  the manipulator's live position, which follows the light while it moves. */
  dragDelta(handle: number, ro: THREE.Vector3, rd: THREE.Vector3, startS: number, startHit: THREE.Vector3, startP: THREE.Vector3): THREE.Vector3 {
    if (handle < 3) {
      const ax = new THREE.Vector3(); ax.setComponent(handle, 1);
      return ax.multiplyScalar(lineParam(ro, rd, startP, ax) - startS);
    }
    const n = new THREE.Vector3(); n.setComponent(handle - 3, 1);
    const den = rd.dot(n);
    if (Math.abs(den) < 1e-7) return new THREE.Vector3();
    const t = startP.clone().sub(ro).dot(n) / den;
    const hit = ro.clone().addScaledVector(rd, Math.max(0, t));
    return hit.sub(startHit);
  }

  /** Start dragging `handle` of a manipulator standing at P: the anchors dragDelta() needs, or null when the ray is parallel to the handle plane. */
  beginDrag(handle: number, ro: THREE.Vector3, rd: THREE.Vector3, P: THREE.Vector3): { startS: number; startHit: THREE.Vector3 } | null {
    if (handle < 3) {
      const ax = new THREE.Vector3(); ax.setComponent(handle, 1);
      return { startS: lineParam(ro, rd, P, ax), startHit: new THREE.Vector3() };
    }
    const n = new THREE.Vector3(); n.setComponent(handle - 3, 1);
    const den = rd.dot(n);
    if (Math.abs(den) < 1e-7) return null;
    return { startS: 0, startHit: ro.clone().addScaledVector(rd, Math.max(0, P.clone().sub(ro).dot(n) / den)) };
  }

  dispose(): void {
    for (const m of [...this.shaftMats, ...this.planeMats]) m.dispose();
    for (const c of this.group.children) {
      const mesh = c as THREE.Mesh;
      mesh.geometry.dispose();
    }
  }
}
