import * as THREE from 'three';
import { look } from '@/modules/look';
import { FACE_CORNERS, type PolyModel } from '@/modules/level/poly';
import type { LevelTransform } from '@/modules/level/lightsolve';
import blockVertexShader from '@/modules/level/shaders/block.vert.glsl?raw';
import blockFragmentShader from '@/modules/level/shaders/block.frag.glsl?raw';

// Builds the renderable mesh from a PolyModel: one loose vertex per face corner (so every face
// can pick its own UV plane), ONE draw for the whole level. Per face: base material slot, up to 4
// splat material slots, and the face's 64x64 paint tile (packed into a mask atlas). The shader
// blends base -> splat channels, dithered triplanar sample x solved vertex light.
// Vertices carry `lightv`: the solved corner colour, filled by applyLight() whenever a light
// changes (Gouraud interpolation across faces does the rest — classic TR).

export interface LevelMeshPart {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  cornerIdx: Int32Array;   // vertex -> welded corner index (into PolyModel.data)
}
export interface LevelMesh {
  group: THREE.Group;
  parts: LevelMeshPart[];
  cornerCount: number;
  applyLight(cornerColors: Float32Array): void;
  /** write only these corners (a light edit touched them) and upload just the changed span of the attribute */
  applyLightCorners(cornerColors: Float32Array, corners: ArrayLike<number>): void;
}

const MAX_SLOTS = 6;
const PT = 64;
// Texture cell size (cells per metre) and how much each cell averages the texture under it (softness) are
// live settings of the look module (shared uniforms uCellsPerMetre / uSoft); defaults 16 and 0.5 are the original look.

function buildMaskAtlas(model: PolyModel): { tex: THREE.DataTexture; index: Map<string, number>; perRow: number; w: number; h: number } {
  const keys = [...model.tiles.keys()];
  const perRow = Math.max(1, Math.ceil(Math.sqrt(keys.length)));
  const rows = Math.max(1, Math.ceil(keys.length / perRow));
  const w = perRow * PT, h = rows * PT;
  const data = new Uint8Array(w * h * 4);
  const index = new Map<string, number>();
  keys.forEach((k, ti) => {
    index.set(k, ti);
    const t = model.tiles.get(k)!;
    const ox = (ti % perRow) * PT, oy = Math.floor(ti / perRow) * PT;
    for (let c = 0; c < 4; c++) {
      const m = t.masks[c];
      if (!m) continue;
      for (let y = 0; y < PT; y++) for (let x = 0; x < PT; x++) data[((oy + y) * w + ox + x) * 4 + c] = m[y * PT + x];
    }
  });
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;   // bilinear, exactly like the editor's paint_w (soft organic splat edges)
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return { tex, index, perRow, w, h };
}

export function buildLevelMesh(
  model: PolyModel,
  xf: LevelTransform,
  materials: Map<string, THREE.Texture>,
  defaultTexture: THREE.Texture | null,
): LevelMesh {
  const data = model.data;

  // material slots: project materials (by name) + the demo texture, capped at MAX_SLOTS
  const slotTex: THREE.Texture[] = [];
  const slotOf = new Map<string, number>();
  const slotForName = (name: string | null): number => {
    const key = name ?? '\0default';
    const have = slotOf.get(key);
    if (have !== undefined) return have;
    const tex = name !== null ? materials.get(name) : defaultTexture;
    let slot = -1;
    if (tex && slotTex.length < MAX_SLOTS) { slot = slotTex.length; slotTex.push(tex); }
    slotOf.set(key, slot);
    return slot;
  };

  const atlas = buildMaskAtlas(model);
  const nF = data.faces.length, nV = nF * 4;
  const pos = new Float32Array(nV * 3);
  const nrm = new Float32Array(nV * 3);
  const light = new Float32Array(nV * 3);
  const baseA = new Float32Array(nV);
  const splatA = new Float32Array(nV * 4);
  const tileA = new Float32Array(nV * 3);
  const cornerIdx = new Int32Array(nV);
  const idx = new Uint32Array(nF * 6);
  // paint-tile orientation per face direction, measured from the 3dcraft data (neighbouring tiles
// of the same plane only line up with these): tile column runs along COL_AXIS, row along ROW_AXIS
// (x=0,y=1,z=2), both increasing with the axis. tileUv = (col, row) in 0..1.
const ROW_AXIS = [0, 1, 0, 0, 1, 2];
const COL_AXIS = [1, 0, 2, 2, 2, 1];
  const dirs = [[0, 0, -1], [0, 0, 1], [0, -1, 0], [0, 1, 0], [-1, 0, 0], [1, 0, 0]];
  let v = 0, t = 0;
  for (let fi = 0; fi < nF; fi++) {
    const f = data.faces[fi];
    const m = data.meta[fi];
    const n = dirs[m.d];
    const fk = model.faceKey(m.cx, m.cy, m.cz, m.d);
    const base = slotForName(model.faceMaterial(fi));
    const ti = atlas.index.get(fk);
    const tile = ti !== undefined ? model.tiles.get(fk)! : null;
    for (let c = 0; c < 4; c++) {
      const p = data.verts[f[c]];
      const o = v + c;
      pos[o * 3] = xf.origin.x + p.x * xf.blockSize;
      pos[o * 3 + 1] = xf.origin.y + p.y * xf.blockSize;
      pos[o * 3 + 2] = xf.origin.z + p.z * xf.blockSize;
      nrm[o * 3] = n[0]; nrm[o * 3 + 1] = n[1]; nrm[o * 3 + 2] = n[2];
      cornerIdx[o] = f[c];
      baseA[o] = base;
      for (let k = 0; k < 4; k++) {
        const id = tile ? tile.ids[k] : 0;
        splatA[o * 4 + k] = id > 0 ? slotForName(model.names[model.palette[id - 1]] ?? null) : -1;
      }
      const lo = FACE_CORNERS[m.d][c];
      tileA[o * 3] = lo[COL_AXIS[m.d]]; tileA[o * 3 + 1] = lo[ROW_AXIS[m.d]]; tileA[o * 3 + 2] = ti ?? -1;
    }
    idx[t++] = v; idx[t++] = v + 1; idx[t++] = v + 2;
    idx[t++] = v; idx[t++] = v + 2; idx[t++] = v + 3;
    v += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('lightv', new THREE.BufferAttribute(light, 3));
  geo.setAttribute('baseMat', new THREE.BufferAttribute(baseA, 1));
  geo.setAttribute('splatIds', new THREE.BufferAttribute(splatA, 4));
  geo.setAttribute('tileUv', new THREE.BufferAttribute(tileA, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));

  const uniforms: Record<string, THREE.IUniform> = {
    uTint: { value: new THREE.Color(154 / 255, 160 / 255, 166 / 255) },
    uTile: { value: model.uvTile / xf.blockSize },          // 3dcraft tile param is per block
    ...look.uniforms,                                        // cell size, softness, light curve, colour depth, fog (shared)
    uMask: { value: atlas.tex },
    uMaskAtlas: { value: new THREE.Vector3(atlas.perRow, atlas.w, atlas.h) },
  };
  for (let i = 0; i < MAX_SLOTS; i++) uniforms['uTex' + i] = { value: slotTex[i] ?? slotTex[0] ?? defaultTexture ?? atlas.tex };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: blockVertexShader, fragmentShader: blockFragmentShader });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  const group = new THREE.Group();
  group.add(mesh);
  const parts: LevelMeshPart[] = [{ mesh, material: mat, cornerIdx }];

  // corner -> the loose vertices that show it (CSR), for partial light updates
  const nC = data.verts.length;
  const cStart = new Int32Array(nC + 1);
  for (let i = 0; i < cornerIdx.length; i++) cStart[cornerIdx[i] + 1]++;
  for (let c = 0; c < nC; c++) cStart[c + 1] += cStart[c];
  const cVerts = new Int32Array(cornerIdx.length), fill = cStart.slice(0, nC);
  for (let i = 0; i < cornerIdx.length; i++) cVerts[fill[cornerIdx[i]]++] = i;

  return {
    group,
    parts,
    cornerCount: data.verts.length,
    applyLight(cornerColors: Float32Array): void {
      const a = geo.getAttribute('lightv') as THREE.BufferAttribute;
      const arr = a.array as Float32Array;
      for (let i = 0; i < cornerIdx.length; i++) {
        const c = cornerIdx[i] * 3;
        arr[i * 3] = cornerColors[c]; arr[i * 3 + 1] = cornerColors[c + 1]; arr[i * 3 + 2] = cornerColors[c + 2];
      }
      a.needsUpdate = true;
    },
    applyLightCorners(cornerColors: Float32Array, corners: ArrayLike<number>): void {
      if (corners.length === 0) return;
      const a = geo.getAttribute('lightv') as THREE.BufferAttribute;
      const arr = a.array as Float32Array;
      let lo = Infinity, hi = -1;
      for (let k = 0; k < corners.length; k++) {
        const c = corners[k], s = c * 3;
        for (let j = cStart[c]; j < cStart[c + 1]; j++) {
          const vtx = cVerts[j];
          arr[vtx * 3] = cornerColors[s]; arr[vtx * 3 + 1] = cornerColors[s + 1]; arr[vtx * 3 + 2] = cornerColors[s + 2];
          if (vtx < lo) lo = vtx; if (vtx > hi) hi = vtx;
        }
      }
      if (hi < 0) return;
      const r = (a as unknown as { updateRange: { offset: number; count: number } }).updateRange;   // three r128: partial buffer upload
      if (r.count === -1) { r.offset = lo * 3; r.count = (hi - lo + 1) * 3; }
      else { const end = Math.max(r.offset + r.count, (hi + 1) * 3); r.offset = Math.min(r.offset, lo * 3); r.count = end - r.offset; }
      a.needsUpdate = true;
    },
  };
}
