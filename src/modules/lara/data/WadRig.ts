import * as THREE from 'three';
import { NJ, type WadData } from '@/modules/lara/data/WadData';

// Renders the skeleton: 15 rigid segments + seam meshes blended between two bones.

const ONE = new THREE.Vector3(1, 1, 1);

export class WadRig {
  readonly root = new THREE.Group();            // origin = Lara's position (floor under her feet), +Z forward, +X her left
  readonly joints: THREE.Group[] = [];
  readonly materials: THREE.ShaderMaterial[] = [];
  atlasW = 256; atlasH = 1792;
  private jm: Array<{ geo: THREE.BufferGeometry; bind: Float32Array; nrm0: Float32Array; b0: Uint8Array; b1: Uint8Array; w: Float32Array; loc0: Float32Array; loc1: Float32Array }> = [];
  private M: THREE.Matrix4[] = [];
  private parent: number[] = [];
  private offs: THREE.Vector3[] = [];
  private tmpM = new THREE.Matrix4(); private tmpQ = new THREE.Quaternion(); private tmpV = new THREE.Vector3(); private tmpW = new THREE.Vector3();

  constructor(wad: WadData, atlas: THREE.Texture, makeMaterial: (tex: THREE.Texture) => THREE.ShaderMaterial) {
    const mat = makeMaterial(atlas);
    mat.side = THREE.DoubleSide;
    mat.defines = { SHADE_NORMAL: '' };
    mat.uniforms.textureResolution.value.set(wad.json.tex.w, wad.json.tex.h);
    mat.uniforms.alphaCutoff.value = 0.5;
    mat.uniforms.texelCenter.value = 1;
    mat.uniforms.lightDirView = { value: new THREE.Vector3(0.3, 1, 0.4).normalize() };
    mat.uniforms.shadeAmount = { value: 0.45 };
    mat.needsUpdate = true;
    this.materials.push(mat);
    this.atlasW = wad.json.tex.w; this.atlasH = wad.json.tex.h;
    const J = wad.json;
    const mk = (pos: number[], uv: number[], idx: number[], nrm: number[]) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nrm), 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
      geo.setIndex(idx);
      return geo;
    };
    for (let i = 0; i < NJ; i++) {
      const g = new THREE.Group(); g.name = 'j' + i;
      const m = J.meshes[i];
      const mesh = new THREE.Mesh(mk(m.pos, m.uv, m.idx, m.nrm), mat); mesh.frustumCulled = false;
      g.add(mesh);
      this.joints.push(g);
      this.M.push(new THREE.Matrix4());
      this.parent.push(J.joints[i].parent);
      const o = J.joints[i].offset; this.offs.push(new THREE.Vector3(o[0], o[1], o[2]));
    }
    for (let i = 0; i < NJ; i++) {
      const p = J.joints[i].parent, o = J.joints[i].offset;
      if (p < 0) this.root.add(this.joints[i]); else { this.joints[p].add(this.joints[i]); this.joints[i].position.set(o[0], o[1], o[2]); }
    }
    // seam meshes: positions are in model space at bind pose; rewritten every frame
    for (const m of J.jmesh) {
      const geo = mk(m.pos, m.uv, m.idx, m.nrm);
      (geo.getAttribute('position') as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
      (geo.getAttribute('normal') as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
      const n = m.b0.length;
      const bind = new Float32Array(m.pos), loc0 = new Float32Array(n * 3), loc1 = new Float32Array(n * 3);
      for (let v = 0; v < n; v++) for (let k = 0; k < 3; k++) {
        loc0[v * 3 + k] = bind[v * 3 + k] - J.pivots[m.b0[v]][k];
        loc1[v * 3 + k] = bind[v * 3 + k] - J.pivots[m.b1[v]][k];
      }
      const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false;
      this.root.add(mesh);
      this.jm.push({ geo, bind, nrm0: Float32Array.from(m.nrm), b0: Uint8Array.from(m.b0), b1: Uint8Array.from(m.b1), w: Float32Array.from(m.w), loc0, loc1 });
    }
  }

  /** pose: Float32Array(3 + 15*4) from WadData.sample */
  apply(pose: Float32Array): void {
    this.joints[0].position.set(pose[0], pose[1], pose[2]);
    for (let j = 0; j < NJ; j++) this.joints[j].quaternion.set(pose[3 + j * 4], pose[4 + j * 4], pose[5 + j * 4], pose[6 + j * 4]);
    // model-space matrices (parents come first in the tree order)
    for (let j = 0; j < NJ; j++) {
      this.tmpQ.set(pose[3 + j * 4], pose[4 + j * 4], pose[5 + j * 4], pose[6 + j * 4]);
      this.tmpV.copy(j === 0 ? this.tmpW.set(pose[0], pose[1], pose[2]) : this.offs[j]);
      this.tmpM.compose(this.tmpV, this.tmpQ, ONE);
      if (this.parent[j] < 0) this.M[j].copy(this.tmpM); else this.M[j].multiplyMatrices(this.M[this.parent[j]], this.tmpM);
    }
    const v = this.tmpV, v2 = this.tmpW;
    for (const s of this.jm) {
      const pos = (s.geo.getAttribute('position') as THREE.BufferAttribute);
      const arr = pos.array as Float32Array;
      const narr = (s.geo.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
      for (let i = 0; i < s.b0.length; i++) {
        v.set(s.loc0[i * 3], s.loc0[i * 3 + 1], s.loc0[i * 3 + 2]).applyMatrix4(this.M[s.b0[i]]);
        if (s.w[i] > 0) {
          v2.set(s.loc1[i * 3], s.loc1[i * 3 + 1], s.loc1[i * 3 + 2]).applyMatrix4(this.M[s.b1[i]]);
          v.lerp(v2, s.w[i]);
        }
        arr[i * 3] = v.x; arr[i * 3 + 1] = v.y; arr[i * 3 + 2] = v.z;
        // normal follows the same bone(s): rotate only
        v.set(s.nrm0[i * 3], s.nrm0[i * 3 + 1], s.nrm0[i * 3 + 2]).transformDirection(this.M[s.b0[i]]);
        if (s.w[i] > 0) { v2.set(s.nrm0[i * 3], s.nrm0[i * 3 + 1], s.nrm0[i * 3 + 2]).transformDirection(this.M[s.b1[i]]); v.lerp(v2, s.w[i]).normalize(); }
        narr[i * 3] = v.x; narr[i * 3 + 1] = v.y; narr[i * 3 + 2] = v.z;
      }
      pos.needsUpdate = true; (s.geo.getAttribute('normal') as THREE.BufferAttribute).needsUpdate = true;
    }
  }
}
