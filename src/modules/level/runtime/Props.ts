import * as THREE from 'three';
import { TriMesh } from '@/modules/level/collision/TriMesh';
import type { LightField, Region } from '@/modules/level/lightfield';
import type { ProjectModel } from '@/modules/level/project';
import { ModelLoader } from '@/modules/level/runtime/ModelLoader';

export type PropMaterialFactory = (tex: THREE.Texture, source: THREE.Material, vertexLit: boolean) => THREE.ShaderMaterial;

/** The .glb items of a 3dcraft project (trees …): vertex-lit with the level's light solve, solid ones block Lara. */
export class Props {
  private group: THREE.Group | null = null;
  private loader = new ModelLoader();
  /** solid (non cut-out) prop triangles: walls only, so trunks block Lara */
  tris: TriMesh[] = [];

  constructor(private scene: THREE.Scene, private createMaterial: PropMaterialFactory) {}

  clear(): void {
    if (this.group) {
      this.scene.remove(this.group);
      this.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
      });
    }
    this.group = null;
    this.tris = [];
  }

  /** returns the names of props that failed to load */
  async build(models: ProjectModel[]): Promise<string[]> {
    this.clear();
    const failed: string[] = [];
    if (models.length === 0) return failed;
    const group = new THREE.Group();
    for (const pm of models) {
      try { group.add(await this.place(pm)); }
      catch (err) { console.error(`prop "${pm.name}" failed to load`, err); failed.push(`prop "${pm.name}" failed: ${(err as Error).message}`); }
    }
    this.group = group;
    this.scene.add(group);
    return failed;
  }

  private async place(pm: ProjectModel): Promise<THREE.Group> {
    const content = await this.loader.parseModel(pm.data);
    // 3dcraft placement: outer node (pos/quat/scale) holding the normalising inner node
    content.position.copy(pm.innerPos);
    content.scale.copy(pm.innerScale);
    const outer = new THREE.Group();
    outer.name = pm.name;
    outer.position.copy(pm.pos);
    outer.quaternion.copy(pm.quat);
    outer.scale.copy(pm.scale);
    outer.add(content);
    outer.updateMatrixWorld(true);
    // the same shader as Lara; light comes from the per-vertex solve (relight)
    this.loader.applyCustomShadersToModel(outer, (tex, src) => this.createMaterial(tex, src, true));
    // per-vertex light attribute + collision triangles (world space)
    outer.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const g = mesh.geometry;
      const n = g.getAttribute('position').count;
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
      mesh.frustumCulled = false;   // vertex-lit props are few; skip culling surprises
      const cutout = (mesh.material as THREE.ShaderMaterial).uniforms.alphaCutoff.value > 0;
      if (!cutout && g.getIndex()) {
        const pos = g.getAttribute('position') as THREE.BufferAttribute;
        const wp = new Float32Array(n * 3), v = new THREE.Vector3();
        for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld); v.toArray(wp, i * 3); }
        this.tris.push(new TriMesh(wp, g.getIndex()!.array));
      }
    });
    return outer;
  }

  /** per-vertex light: the same TR gradient maths the level uses, through the light grid. Only meshes touching a changed region are redone. */
  relight(field: LightField, regions: Region[] | 'all'): void {
    if (!this.group) return;
    const v = new THREE.Vector3(), box = new THREE.Box3();
    this.group.updateMatrixWorld(true);
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const g = mesh.geometry;
      const pos = g.getAttribute('position') as THREE.BufferAttribute;
      const col = g.getAttribute('color') as THREE.BufferAttribute;
      if (!col) return;
      if (regions !== 'all') {
        if (!g.boundingBox) g.computeBoundingBox();
        box.copy(g.boundingBox!).applyMatrix4(mesh.matrixWorld);
        if (!regions.some((r) => box.distanceToPoint(v.set(r[0], r[1], r[2])) <= r[3])) return;
      }
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        const [r, gg, b] = field.at(v);
        col.setXYZ(i, r, gg, b);
      }
      col.needsUpdate = true;
    });
  }
}
