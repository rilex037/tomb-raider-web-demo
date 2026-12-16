import * as THREE from 'three';
import { look } from '@/modules/look';
import type { CollisionWorld } from '@/modules/level/collision/CollisionWorld';
import { TriMesh } from '@/modules/level/collision/TriMesh';
import trVertexShader from '@/modules/level/shaders/tr.vert.glsl?raw';
import trFragmentShader from '@/modules/level/shaders/tr.frag.glsl?raw';
import { TR_SCALE, type Tr3Level, type TrMesh, type TrRoomVertex } from '@/modules/level/tr/parseTr3';

export interface BuiltTrLevel {
  group: THREE.Group;
  tris: TriMesh[];
  lightAt(p: THREE.Vector3, ambient: number): [number, number, number];
  update(dt: number, laraPos?: THREE.Vector3, camPos?: THREE.Vector3, editorActive?: boolean, world?: CollisionWorld): void;
  dispose(): void;
}

interface BucketData {
  pos: number[];
  uv: number[];
  light: number[];
  index: number[];
  animSlots: Array<{ vertStart: number; isQuad: boolean; seq: number[]; baseIdx: number }>;
}

function makeBucket(): BucketData {
  return { pos: [], uv: [], light: [], index: [], animSlots: [] };
}

type BucketName = 'opaque' | 'opaqueDouble' | 'cutout' | 'translucent';

interface RoomBuilt {
  index: number;
  group: THREE.Group;
  tris: TriMesh | null;
  outside: boolean;
  neighbors: number[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

function decodeFrame0Pose(
  frames: Uint16Array,
  frameByteOffset: number,
  numMeshes: number,
): { offset: [number, number, number]; rots: Array<[number, number, number]> } {
  const rots: Array<[number, number, number]> = [];
  let offset: [number, number, number] = [0, 0, 0];
  let wi = frameByteOffset >>> 1;
  if (wi + 9 >= frames.length) {
    for (let i = 0; i < numMeshes; i++) rots.push([0, 0, 0]);
    return { offset, rots };
  }
  const toSigned16 = (v: number) => (v > 32767 ? v - 65536 : v);
  wi += 6;
  const ox = toSigned16(frames[wi++]) * -TR_SCALE;
  const oy = toSigned16(frames[wi++]) * -TR_SCALE;
  const oz = toSigned16(frames[wi++]) * TR_SCALE;
  offset = [ox, oy, oz];

  const toRad10 = (v10: number) => (v10 / 1024) * Math.PI * 2;
  for (let i = 0; i < numMeshes; i++) {
    if (wi >= frames.length) { rots.push([0, 0, 0]); continue; }
    const w0 = frames[wi++];
    const mode = (w0 >> 14) & 3;
    if (mode === 0) {
      if (wi >= frames.length) { rots.push([0, 0, 0]); continue; }
      const w1 = frames[wi++];
      const packed = ((w0 & 0x3fff) << 16) | w1;
      rots.push([toRad10((packed >> 20) & 0x3ff), -toRad10((packed >> 10) & 0x3ff), -toRad10(packed & 0x3ff)]);
    } else if (mode === 1) {
      rots.push([toRad10(w0 & 0x3ff), 0, 0]);
    } else if (mode === 2) {
      rots.push([0, -toRad10(w0 & 0x3ff), 0]);
    } else {
      rots.push([0, 0, -toRad10(w0 & 0x3ff)]);
    }
  }
  return { offset, rots };
}

export function buildTrLevel(tr: Tr3Level): BuiltTrLevel {
  const atlas = new THREE.DataTexture(tr.atlasRGBA, tr.atlasW, tr.atlasH, THREE.RGBAFormat);
  atlas.minFilter = THREE.NearestFilter;
  atlas.magFilter = THREE.NearestFilter;
  atlas.flipY = false;
  atlas.generateMipmaps = false;
  atlas.needsUpdate = true;

  const atlasSize = new THREE.Vector2(tr.atlasW, tr.atlasH);
  const makeMat = (side: THREE.Side, alphaCutoff: number, opacity: number, transparent: boolean) =>
    new THREE.ShaderMaterial({
      uniforms: {
        ...look.uniforms,
        uAtlas: { value: atlas },
        uAtlasSize: { value: atlasSize },
        uAlphaCutoff: { value: alphaCutoff },
        uOpacity: { value: opacity },
      },
      vertexShader: trVertexShader,
      fragmentShader: trFragmentShader,
      side,
      transparent,
      depthWrite: !transparent,
      blending: transparent ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

  const materials: Record<BucketName, THREE.ShaderMaterial> = {
    opaque: makeMat(THREE.FrontSide, 0.0, 1.0, false),
    opaqueDouble: makeMat(THREE.DoubleSide, 0.0, 1.0, false),
    cutout: makeMat(THREE.DoubleSide, 0.5, 1.0, false),
    translucent: makeMat(THREE.DoubleSide, 0.0, 0.65, true),
  };

  // Inactive flipmap target rooms (don't render/collide on top of base rooms)
  const altRooms = new Set<number>();
  for (const r of tr.rooms) {
    if (r.altRoom >= 0 && r.altRoom < tr.rooms.length) altRooms.add(r.altRoom);
  }

  const texToAnim = new Map<number, { seq: number[]; idx: number }>();
  for (const seq of tr.animTexRanges) {
    for (let i = 0; i < seq.length; i++) texToAnim.set(seq[i], { seq, idx: i });
  }

  const LCELL = 2;
  const lightGrid = new Map<number, TrRoomVertex[]>();
  const lKey = (ix: number, iz: number) => (ix + 32768) * 65536 + (iz + 32768);

  const palV = (tr.paletteRowY + 0.5) / tr.atlasH;
  const tmpVec = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const qRot = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const sVec = new THREE.Vector3(1, 1, 1);
  const pVec = new THREE.Vector3();

  // Group placed items by room index
  const itemsByRoom = new Map<number, typeof tr.items>();
  for (const item of tr.items) {
    if (item.tid === 0) continue;
    let list = itemsByRoom.get(item.room);
    if (!list) { list = []; itemsByRoom.set(item.room, list); }
    list.push(item);
  }

  const rootGroup = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const animTargets: Array<{ uvAttr: THREE.BufferAttribute; slots: BucketData['animSlots'] }> = [];
  const builtRooms: Array<RoomBuilt | null> = new Array(tr.rooms.length).fill(null);

  for (let ri = 0; ri < tr.rooms.length; ri++) {
    if (altRooms.has(ri)) continue;
    const room = tr.rooms[ri];

    const buckets: Record<BucketName, BucketData> = {
      opaque: makeBucket(),
      opaqueDouble: makeBucket(),
      cutout: makeBucket(),
      translucent: makeBucket(),
    };
    const colPos: number[] = [];
    const colIdx: number[] = [];

    const pushColTri = (p0: [number, number, number], p1: [number, number, number], p2: [number, number, number]) => {
      const base = colPos.length / 3;
      colPos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
      colIdx.push(base, base + 1, base + 2);
    };

    const emitTexturedQuad = (
      p0: [number, number, number], c0: [number, number, number],
      p1: [number, number, number], c1: [number, number, number],
      p2: [number, number, number], c2: [number, number, number],
      p3: [number, number, number], c3: [number, number, number],
      texIndex: number, doubleSided: boolean, collide: boolean,
    ) => {
      const ot = tr.objectTextures[texIndex];
      if (!ot) return;
      const bName: BucketName = ot.attr === 2 ? 'translucent' : ot.attr === 1 ? 'cutout' : doubleSided ? 'opaqueDouble' : 'opaque';
      const b = buckets[bName];
      const vs = b.pos.length / 3;
      b.pos.push(
        p0[0], p0[1], p0[2], p2[0], p2[1], p2[2], p1[0], p1[1], p1[2],
        p0[0], p0[1], p0[2], p3[0], p3[1], p3[2], p2[0], p2[1], p2[2],
      );
      b.uv.push(
        ot.u[0], ot.v[0], ot.u[2], ot.v[2], ot.u[1], ot.v[1],
        ot.u[0], ot.v[0], ot.u[3], ot.v[3], ot.u[2], ot.v[2],
      );
      b.light.push(
        c0[0], c0[1], c0[2], c2[0], c2[1], c2[2], c1[0], c1[1], c1[2],
        c0[0], c0[1], c0[2], c3[0], c3[1], c3[2], c2[0], c2[1], c2[2],
      );
      b.index.push(vs, vs + 1, vs + 2, vs + 3, vs + 4, vs + 5);
      const anim = texToAnim.get(texIndex);
      if (anim) b.animSlots.push({ vertStart: vs, isQuad: true, seq: anim.seq, baseIdx: anim.idx });
      if (collide && ot.attr !== 2) { pushColTri(p0, p2, p1); pushColTri(p0, p3, p2); }
    };

    const emitTexturedTri = (
      p0: [number, number, number], c0: [number, number, number],
      p1: [number, number, number], c1: [number, number, number],
      p2: [number, number, number], c2: [number, number, number],
      texIndex: number, doubleSided: boolean, collide: boolean,
    ) => {
      const ot = tr.objectTextures[texIndex];
      if (!ot) return;
      const bName: BucketName = ot.attr === 2 ? 'translucent' : ot.attr === 1 ? 'cutout' : doubleSided ? 'opaqueDouble' : 'opaque';
      const b = buckets[bName];
      const vs = b.pos.length / 3;
      b.pos.push(p0[0], p0[1], p0[2], p2[0], p2[1], p2[2], p1[0], p1[1], p1[2]);
      b.uv.push(ot.u[0], ot.v[0], ot.u[2], ot.v[2], ot.u[1], ot.v[1]);
      b.light.push(c0[0], c0[1], c0[2], c2[0], c2[1], c2[2], c1[0], c1[1], c1[2]);
      b.index.push(vs, vs + 1, vs + 2);
      const anim = texToAnim.get(texIndex);
      if (anim) b.animSlots.push({ vertStart: vs, isQuad: false, seq: anim.seq, baseIdx: anim.idx });
      if (collide && ot.attr !== 2) pushColTri(p0, p2, p1);
    };

    const emitColoredFace = (
      pts: Array<[number, number, number]>, cols: Array<[number, number, number]>,
      palIdx: number, collide: boolean,
    ) => {
      const b = buckets.opaque;
      const pu = (palIdx + 0.5) / tr.atlasW;
      const emitOne = (a: number, bIdx: number, c: number) => {
        const vs = b.pos.length / 3;
        b.pos.push(pts[a][0], pts[a][1], pts[a][2], pts[c][0], pts[c][1], pts[c][2], pts[bIdx][0], pts[bIdx][1], pts[bIdx][2]);
        b.uv.push(pu, palV, pu, palV, pu, palV);
        b.light.push(cols[a][0], cols[a][1], cols[a][2], cols[c][0], cols[c][1], cols[c][2], cols[bIdx][0], cols[bIdx][1], cols[bIdx][2]);
        b.index.push(vs, vs + 1, vs + 2);
        if (collide) pushColTri(pts[a], pts[c], pts[bIdx]);
      };
      if (pts.length === 4) { emitOne(0, 1, 2); emitOne(0, 2, 3); }
      else emitOne(0, 1, 2);
    };

    const emitMesh = (mesh: TrMesh, mat: THREE.Matrix4, baseColor: [number, number, number], collide: boolean) => {
      const worldPts: Array<[number, number, number]> = [];
      const vertCols: Array<[number, number, number]> = [];
      for (let i = 0; i < mesh.vertices.length; i++) {
        const v = mesh.vertices[i];
        tmpVec.set(v[0], v[1], v[2]).applyMatrix4(mat);
        worldPts.push([tmpVec.x, tmpVec.y, tmpVec.z]);
        const s = mesh.shades ? (mesh.shades[i] ?? 1.0) : 1.0;
        vertCols.push([baseColor[0] * s, baseColor[1] * s, baseColor[2] * s]);
      }
      for (const q of mesh.texturedQuads) {
        const [i0, i1, i2, i3] = q.v;
        if (i0 >= worldPts.length || i1 >= worldPts.length || i2 >= worldPts.length || i3 >= worldPts.length) continue;
        emitTexturedQuad(worldPts[i0], vertCols[i0], worldPts[i1], vertCols[i1], worldPts[i2], vertCols[i2], worldPts[i3], vertCols[i3], q.tex, false, collide);
      }
      for (const t of mesh.texturedTris) {
        const [i0, i1, i2] = t.v;
        if (i0 >= worldPts.length || i1 >= worldPts.length || i2 >= worldPts.length) continue;
        emitTexturedTri(worldPts[i0], vertCols[i0], worldPts[i1], vertCols[i1], worldPts[i2], vertCols[i2], t.tex, false, collide);
      }
      for (const q of mesh.coloredQuads) {
        const [i0, i1, i2, i3] = q.v;
        if (i0 >= worldPts.length || i1 >= worldPts.length || i2 >= worldPts.length || i3 >= worldPts.length) continue;
        emitColoredFace([worldPts[i0], worldPts[i1], worldPts[i2], worldPts[i3]], [vertCols[i0], vertCols[i1], vertCols[i2], vertCols[i3]], q.palIdx, collide);
      }
      for (const t of mesh.coloredTris) {
        const [i0, i1, i2] = t.v;
        if (i0 >= worldPts.length || i1 >= worldPts.length || i2 >= worldPts.length) continue;
        emitColoredFace([worldPts[i0], worldPts[i1], worldPts[i2]], [vertCols[i0], vertCols[i1], vertCols[i2]], t.palIdx, collide);
      }
    };

    const rv = room.vertices;
    for (const v of rv) {
      const kk = lKey(Math.floor(v.x / LCELL), Math.floor(v.z / LCELL));
      let arr = lightGrid.get(kk);
      if (!arr) { arr = []; lightGrid.set(kk, arr); }
      arr.push(v);
    }
    for (const f of room.quads) {
      const v0 = rv[f.indices[0]], v1 = rv[f.indices[1]], v2 = rv[f.indices[2]], v3 = rv[f.indices[3]];
      if (!v0 || !v1 || !v2 || !v3) continue;
      emitTexturedQuad(
        [v0.x, v0.y, v0.z], [v0.r, v0.g, v0.b], [v1.x, v1.y, v1.z], [v1.r, v1.g, v1.b],
        [v2.x, v2.y, v2.z], [v2.r, v2.g, v2.b], [v3.x, v3.y, v3.z], [v3.r, v3.g, v3.b],
        f.texIndex, f.doubleSided, true,
      );
    }
    for (const f of room.tris) {
      const v0 = rv[f.indices[0]], v1 = rv[f.indices[1]], v2 = rv[f.indices[2]];
      if (!v0 || !v1 || !v2) continue;
      emitTexturedTri(
        [v0.x, v0.y, v0.z], [v0.r, v0.g, v0.b], [v1.x, v1.y, v1.z], [v1.r, v1.g, v1.b],
        [v2.x, v2.y, v2.z], [v2.r, v2.g, v2.b], f.texIndex, f.doubleSided, true,
      );
    }
    for (const st of room.statics) {
      const sdef = tr.statics.get(st.staticId);
      if (!sdef) continue;
      const mesh = tr.meshes[sdef.meshIndex];
      if (!mesh) continue;
      pVec.set(st.x, st.y, st.z);
      euler.set(0, st.rotY, 0, 'YXZ');
      qRot.setFromEuler(euler);
      m4.compose(pVec, qRot, sVec);
      emitMesh(mesh, m4, [st.r, st.g, st.b], (sdef.flags & 1) === 0);
    }

    const rItems = itemsByRoom.get(ri);
    if (rItems) {
      for (const item of rItems) {
        const model = tr.models.get(item.tid);
        if (!model || model.numMeshes === 0) continue;
        const pose = decodeFrame0Pose(tr.frames, model.frameOffset, model.numMeshes);
        const col: [number, number, number] = item.intensity1 === 0xffff
          ? [0.75, 0.75, 0.75]
          : [(item.intensity1 & 0x1f) / 16, ((item.intensity1 >> 5) & 0x1f) / 16, ((item.intensity1 >> 10) & 0x1f) / 16];
        const stack: THREE.Matrix4[] = [];
        const rootMat = new THREE.Matrix4();
        pVec.set(item.x, item.y, item.z);
        euler.set(0, item.angle, 0, 'YXZ');
        qRot.setFromEuler(euler);
        rootMat.compose(pVec, qRot, sVec);
        const localMat = new THREE.Matrix4();
        const curMat = rootMat.clone();
        let treeIdx = model.meshTree;
        for (let mi = 0; mi < model.numMeshes; mi++) {
          if (mi === 0) {
            pVec.set(pose.offset[0], pose.offset[1], pose.offset[2]);
          } else {
            const flags = tr.meshTrees[treeIdx] ?? 0;
            const dx = (tr.meshTrees[treeIdx + 1] ?? 0) * -TR_SCALE;
            const dy = (tr.meshTrees[treeIdx + 2] ?? 0) * -TR_SCALE;
            const dz = (tr.meshTrees[treeIdx + 3] ?? 0) * TR_SCALE;
            treeIdx += 4;
            if ((flags & 1) !== 0 && stack.length > 0) curMat.copy(stack.pop()!);
            if ((flags & 2) !== 0) stack.push(curMat.clone());
            pVec.set(dx, dy, dz);
          }
          const r = pose.rots[mi] ?? [0, 0, 0];
          euler.set(r[0], r[1], r[2], 'YXZ');
          qRot.setFromEuler(euler);
          localMat.compose(pVec, qRot, sVec);
          curMat.multiply(localMat);
          const mesh = tr.meshes[model.startingMesh + mi];
          if (mesh) emitMesh(mesh, curMat, col, false);
        }
      }
    }

    const rGroup = new THREE.Group();
    for (const bName of ['opaque', 'opaqueDouble', 'cutout', 'translucent'] as BucketName[]) {
      const b = buckets[bName];
      if (b.index.length === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      const uvAttr = new THREE.Float32BufferAttribute(b.uv, 2);
      geo.setAttribute('uv', uvAttr);
      geo.setAttribute('lightv', new THREE.Float32BufferAttribute(b.light, 3));
      geo.setIndex(b.index);
      const mesh = new THREE.Mesh(geo, materials[bName]);
      mesh.frustumCulled = false;
      rGroup.add(mesh);
      geos.push(geo);
      if (b.animSlots.length > 0) animTargets.push({ uvAttr, slots: b.animSlots });
    }
    rootGroup.add(rGroup);

    const nbSet = new Set<number>();
    for (const p of room.portals) if (p < tr.rooms.length && !altRooms.has(p) && p !== ri) nbSet.add(p);
    for (const sec of room.sectors) {
      if (sec.pitRoom >= 0 && sec.pitRoom < tr.rooms.length && !altRooms.has(sec.pitRoom) && sec.pitRoom !== ri) nbSet.add(sec.pitRoom);
      if (sec.skyRoom >= 0 && sec.skyRoom < tr.rooms.length && !altRooms.has(sec.skyRoom) && sec.skyRoom !== ri) nbSet.add(sec.skyRoom);
    }

    builtRooms[ri] = {
      index: ri,
      group: rGroup,
      tris: colIdx.length > 0 ? new TriMesh(colPos, colIdx) : null,
      outside: (room.flags & (0x08 | 0x20 | 0x200)) !== 0,
      neighbors: [...nbSet],
      minX: -(room.rx + room.nxSec * 1024) * TR_SCALE,
      maxX: -room.rx * TR_SCALE,
      minY: -room.yBottom * TR_SCALE,
      maxY: -room.yTop * TR_SCALE,
      minZ: room.rz * TR_SCALE,
      maxZ: (room.rz + room.nzSec * 1024) * TR_SCALE,
    };
  }

  const contains = (rb: RoomBuilt, p: THREE.Vector3, pad = 0.05) =>
    p.x >= rb.minX - pad && p.x <= rb.maxX + pad &&
    p.y >= rb.minY - pad && p.y <= rb.maxY + pad &&
    p.z >= rb.minZ - pad && p.z <= rb.maxZ + pad;

  const findRoom = (p: THREE.Vector3, curIdx: number): number => {
    const cur = builtRooms[curIdx];
    if (cur) {
      if (contains(cur, p, 0)) return curIdx;
      for (const nb of cur.neighbors) {
        const nr = builtRooms[nb];
        if (nr && contains(nr, p, 0.1)) return nb;
      }
      if (contains(cur, p, 0.35)) return curIdx;
    }
    let best = curIdx;
    let bestVol = Infinity;
    for (const rb of builtRooms) {
      if (!rb || !contains(rb, p, 0.1)) continue;
      const vol = (rb.maxX - rb.minX) * (rb.maxY - rb.minY) * (rb.maxZ - rb.minZ);
      if (vol < bestVol) { bestVol = vol; best = rb.index; }
    }
    return best;
  };

  const trisForRoom = (ri: number): TriMesh[] => {
    const rb = builtRooms[ri];
    if (!rb) return builtRooms.filter((x): x is RoomBuilt => !!x?.tris).map((x) => x.tris!);
    const seen = new Set<number>([ri]);
    let frontier = [ri];
    for (let hop = 0; hop < 2; hop++) {
      const next: number[] = [];
      for (const idx of frontier) {
        const cur = builtRooms[idx];
        if (!cur) continue;
        for (const nb of cur.neighbors) {
          if (!seen.has(nb)) { seen.add(nb); next.push(nb); }
        }
      }
      if (next.length === 0) break;
      frontier = next;
    }
    const out: TriMesh[] = [];
    for (const idx of seen) {
      const r = builtRooms[idx];
      if (r?.tris) out.push(r.tris);
    }
    return out;
  };

  let curLaraRoom = builtRooms[tr.laraRoom] ? tr.laraRoom : (builtRooms.find((r) => !!r)?.index ?? 0);
  let curCamRoom = curLaraRoom;
  let lastColliderRoom = -1;
  let lastEditor = false;
  let animTime = 0;
  let lastStep = 0;

  return {
    group: rootGroup,
    tris: trisForRoom(curLaraRoom),
    lightAt(p: THREE.Vector3, ambient: number): [number, number, number] {
      const cx = Math.floor(p.x / LCELL), cz = Math.floor(p.z / LCELL);
      let sr = 0, sg = 0, sb = 0, sw = 0;
      for (let ix = cx - 1; ix <= cx + 1; ix++) {
        for (let iz = cz - 1; iz <= cz + 1; iz++) {
          const arr = lightGrid.get(lKey(ix, iz));
          if (!arr) continue;
          for (const v of arr) {
            const dx = v.x - p.x, dy = v.y - p.y, dz = v.z - p.z;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > 9) continue;
            const w = 1 / (d2 + 0.15);
            sr += v.r * w; sg += v.g * w; sb += v.b * w; sw += w;
          }
        }
      }
      if (sw > 0) return [sr / sw, sg / sw, sb / sw];
      return [ambient, ambient, ambient];
    },
    update(dt: number, laraPos?: THREE.Vector3, camPos?: THREE.Vector3, editorActive = false, world?: CollisionWorld): void {
      if (editorActive) {
        if (!lastEditor) {
          for (const rb of builtRooms) if (rb) rb.group.visible = true;
          lastEditor = true;
        }
      } else if (laraPos) {
        lastEditor = false;
        curLaraRoom = findRoom(laraPos, curLaraRoom);
        curCamRoom = camPos ? findRoom(camPos, curCamRoom) : curLaraRoom;

        // Portal BFS visibility (3 hops from camera + Lara room)
        const vis = new Set<number>([curLaraRoom, curCamRoom]);
        let frontier = [curLaraRoom, curCamRoom];
        for (let hop = 0; hop < 3; hop++) {
          const next: number[] = [];
          for (const rIdx of frontier) {
            const rb = builtRooms[rIdx];
            if (!rb) continue;
            for (const nb of rb.neighbors) {
              if (!vis.has(nb)) { vis.add(nb); next.push(nb); }
            }
          }
          if (next.length === 0) break;
          frontier = next;
        }
        const camRb = builtRooms[curCamRoom];
        const showExterior = !!(
          builtRooms[curLaraRoom]?.outside ||
          camRb?.outside ||
          camRb?.neighbors.some((nb) => builtRooms[nb]?.outside)
        );
        for (const rb of builtRooms) if (rb) rb.group.visible = vis.has(rb.index) || (showExterior && rb.outside);

        if (world && curLaraRoom !== lastColliderRoom) {
          lastColliderRoom = curLaraRoom;
          world.meshes = trisForRoom(curLaraRoom);
        }
      }

      if (animTargets.length === 0) return;
      animTime += dt;
      const step = Math.floor(animTime * 8);
      if (step === lastStep) return;
      lastStep = step;
      for (const target of animTargets) {
        const arr = target.uvAttr.array as Float32Array;
        for (const slot of target.slots) {
          const texIdx = slot.seq[(slot.baseIdx + step) % slot.seq.length];
          const ot = tr.objectTextures[texIdx];
          if (!ot) continue;
          const off = slot.vertStart * 2;
          if (slot.isQuad) {
            arr[off] = ot.u[0]; arr[off + 1] = ot.v[0];
            arr[off + 2] = ot.u[2]; arr[off + 3] = ot.v[2];
            arr[off + 4] = ot.u[1]; arr[off + 5] = ot.v[1];
            arr[off + 6] = ot.u[0]; arr[off + 7] = ot.v[0];
            arr[off + 8] = ot.u[3]; arr[off + 9] = ot.v[3];
            arr[off + 10] = ot.u[2]; arr[off + 11] = ot.v[2];
          } else {
            arr[off] = ot.u[0]; arr[off + 1] = ot.v[0];
            arr[off + 2] = ot.u[2]; arr[off + 3] = ot.v[2];
            arr[off + 4] = ot.u[1]; arr[off + 5] = ot.v[1];
          }
        }
        target.uvAttr.needsUpdate = true;
      }
    },
    dispose(): void {
      for (const g of geos) g.dispose();
      for (const m of Object.values(materials)) m.dispose();
      atlas.dispose();
    },
  };
}
