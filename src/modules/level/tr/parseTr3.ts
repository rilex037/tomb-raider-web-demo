import type { LightDef } from '@/modules/level/lightsolve';
import { normalizeLight } from '@/modules/level/lightsolve';

export const TR_SCALE = 1 / 512;

export interface TrObjectTexture {
  attr: number;     // 0 = opaque, 1 = alpha cutout, 2 = additive/translucent
  tile: number;
  u: [number, number, number, number];
  v: [number, number, number, number];
}

export interface TrRoomVertex {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
}

export interface TrRoomFace {
  indices: number[]; // 3 or 4 vertex indices
  texIndex: number;
  doubleSided: boolean;
}

export interface TrRoomStatic {
  x: number;
  y: number;
  z: number;
  rotY: number;
  r: number;
  g: number;
  b: number;
  staticId: number;
}

export interface TrSector {
  fdIndex: number;
  pitRoom: number;
  floor: number;    // in clicks of 256 TR units (-127 = solid wall)
  skyRoom: number;
  ceiling: number;  // in clicks of 256 TR units (-127 = solid wall)
}

export interface TrRoom {
  rx: number;
  rz: number;
  yBottom: number;
  yTop: number;
  flags: number;
  altRoom: number;
  portals: number[];
  nxSec: number;
  nzSec: number;
  sectors: TrSector[];
  vertices: TrRoomVertex[];
  quads: TrRoomFace[];
  tris: TrRoomFace[];
  statics: TrRoomStatic[];
}

export interface TrMesh {
  vertices: Array<[number, number, number]>;
  /** 0..1.2 per-vertex brightness if pre-lit, else null */
  shades: number[] | null;
  texturedQuads: Array<{ v: [number, number, number, number]; tex: number }>;
  texturedTris: Array<{ v: [number, number, number]; tex: number }>;
  coloredQuads: Array<{ v: [number, number, number, number]; palIdx: number }>;
  coloredTris: Array<{ v: [number, number, number]; palIdx: number }>;
}

export interface TrStaticDef {
  meshIndex: number;
  /** [minX, maxX, minY, maxY, minZ, maxZ] in TR units */
  collBox: [number, number, number, number, number, number];
  flags: number;
}

export interface TrModel {
  objectId: number;
  numMeshes: number;
  startingMesh: number;
  meshTree: number;     // index into meshTrees (in i32 words)
  frameOffset: number;  // byte offset into frames
  animIndex: number;
}

export interface TrItem {
  tid: number;
  room: number;
  x: number;
  y: number;
  z: number;
  angle: number;
  intensity1: number;
  flags: number;
}

export interface TrWaterBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface Tr3Level {
  atlasRGBA: Uint8Array;
  atlasW: number;
  atlasH: number;
  paletteRowY: number;
  objectTextures: TrObjectTexture[];
  animTexRanges: number[][];
  rooms: TrRoom[];
  waterBoxes: TrWaterBox[];
  floorData: Uint16Array;
  meshes: Array<TrMesh | null>;
  statics: Map<number, TrStaticDef>; // staticId -> TrStaticDef
  models: Map<number, TrModel>;      // objectId -> TrModel
  meshTrees: Int32Array;
  frames: Uint16Array;
  items: TrItem[];
  laraSpawn: [number, number, number] | null;
  laraRoom: number;
  lights: LightDef[];
}

class Reader {
  readonly dv: DataView;
  readonly u8: Uint8Array;
  pos = 0;

  constructor(buf: ArrayBuffer) {
    this.dv = new DataView(buf);
    this.u8 = new Uint8Array(buf);
  }

  readI8(): number { const v = this.dv.getInt8(this.pos); this.pos += 1; return v; }
  readU8(): number { const v = this.dv.getUint8(this.pos); this.pos += 1; return v; }
  readI16(): number { const v = this.dv.getInt16(this.pos, true); this.pos += 2; return v; }
  readU16(): number { const v = this.dv.getUint16(this.pos, true); this.pos += 2; return v; }
  readI32(): number { const v = this.dv.getInt32(this.pos, true); this.pos += 4; return v; }
  readU32(): number { const v = this.dv.getUint32(this.pos, true); this.pos += 4; return v; }
  skip(n: number): void { this.pos += n; }
}

function decodeRgb555(v: number): [number, number, number] {
  return [(v & 0x1f) / 16, ((v >> 5) & 0x1f) / 16, ((v >> 10) & 0x1f) / 16];
}

function parseMesh(dv: DataView, byteOffset: number): TrMesh {
  let p = byteOffset;
  p += 10; // center (3*i16) + collRadius (i32)
  const numVerts = dv.getInt16(p, true); p += 2;
  const vertices: Array<[number, number, number]> = [];
  for (let i = 0; i < numVerts; i++) {
    const x = dv.getInt16(p, true) * -TR_SCALE;
    const y = dv.getInt16(p + 2, true) * -TR_SCALE;
    const z = dv.getInt16(p + 4, true) * TR_SCALE;
    vertices.push([x, y, z]);
    p += 6;
  }

  const numNormals = dv.getInt16(p, true); p += 2;
  let shades: number[] | null = null;
  if (numNormals > 0) {
    p += numNormals * 6;
  } else if (numNormals < 0) {
    const cnt = -numNormals;
    shades = [];
    for (let i = 0; i < cnt; i++) {
      const s = dv.getInt16(p, true);
      p += 2;
      shades.push(Math.max(0.15, Math.min(1.2, 1.1 - (s / 8191) * 0.95)));
    }
  }

  const numTexQuads = dv.getInt16(p, true); p += 2;
  const texturedQuads: TrMesh['texturedQuads'] = [];
  for (let i = 0; i < numTexQuads; i++) {
    texturedQuads.push({
      v: [dv.getUint16(p, true), dv.getUint16(p + 2, true), dv.getUint16(p + 4, true), dv.getUint16(p + 6, true)],
      tex: dv.getUint16(p + 8, true) & 0x0fff,
    });
    p += 10;
  }

  const numTexTris = dv.getInt16(p, true); p += 2;
  const texturedTris: TrMesh['texturedTris'] = [];
  for (let i = 0; i < numTexTris; i++) {
    texturedTris.push({
      v: [dv.getUint16(p, true), dv.getUint16(p + 2, true), dv.getUint16(p + 4, true)],
      tex: dv.getUint16(p + 6, true) & 0x0fff,
    });
    p += 8;
  }

  const numColQuads = dv.getInt16(p, true); p += 2;
  const coloredQuads: TrMesh['coloredQuads'] = [];
  for (let i = 0; i < numColQuads; i++) {
    const col = dv.getUint16(p + 8, true);
    coloredQuads.push({
      v: [dv.getUint16(p, true), dv.getUint16(p + 2, true), dv.getUint16(p + 4, true), dv.getUint16(p + 6, true)],
      palIdx: (col >> 8) & 0xff,
    });
    p += 10;
  }

  const numColTris = dv.getInt16(p, true); p += 2;
  const coloredTris: TrMesh['coloredTris'] = [];
  for (let i = 0; i < numColTris; i++) {
    const col = dv.getUint16(p + 6, true);
    coloredTris.push({
      v: [dv.getUint16(p, true), dv.getUint16(p + 2, true), dv.getUint16(p + 4, true)],
      palIdx: (col >> 8) & 0xff,
    });
    p += 8;
  }

  return { vertices, shades, texturedQuads, texturedTris, coloredQuads, coloredTris };
}

export function parseTr3(buffer: ArrayBuffer): Tr3Level {
  const r = new Reader(buffer);
  const version = r.readU32();
  if ((version & 0xffff) !== 0x0038) {
    throw new Error(`Unsupported TR version 0x${version.toString(16)} (expected TR3 0xFF180038)`);
  }

  // Palettes: 256*3 (8-bit) + 256*4 (16-bit)
  r.skip(256 * 3);
  const pal16Offset = r.pos;
  r.skip(256 * 4);

  // Texture tiles
  const numTex = r.readU32();
  r.skip(numTex * 256 * 256); // skip 8-bit tiles
  const cols = Math.min(4, Math.max(1, numTex));
  const rows = Math.max(1, Math.ceil(numTex / cols));
  const atlasW = cols * 256;
  const paletteRowY = rows * 256;
  const atlasH = paletteRowY + 4;
  const atlasRGBA = new Uint8Array(atlasW * atlasH * 4);

  for (let t = 0; t < numTex; t++) {
    const tx = (t % cols) * 256;
    const ty = Math.floor(t / cols) * 256;
    for (let py = 0; py < 256; py++) {
      const rowDst = ((ty + py) * atlasW + tx) * 4;
      for (let px = 0; px < 256; px++) {
        const c = r.readU16();
        const dst = rowDst + px * 4;
        atlasRGBA[dst] = Math.round(((c >> 10) & 0x1f) * 255 / 31);
        atlasRGBA[dst + 1] = Math.round(((c >> 5) & 0x1f) * 255 / 31);
        atlasRGBA[dst + 2] = Math.round((c & 0x1f) * 255 / 31);
        atlasRGBA[dst + 3] = (c & 0x8000) ? 255 : 0;
      }
    }
  }

  // Write 16-bit palette strip into paletteRowY for colored mesh faces
  for (let i = 0; i < 256; i++) {
    const src = pal16Offset + i * 4;
    const dst = (paletteRowY * atlasW + i) * 4;
    atlasRGBA[dst] = r.u8[src];
    atlasRGBA[dst + 1] = r.u8[src + 1];
    atlasRGBA[dst + 2] = r.u8[src + 2];
    atlasRGBA[dst + 3] = 255;
  }

  r.readU32(); // unused
  const numRooms = r.readU16();
  const rooms: TrRoom[] = [];
  const waterBoxes: TrWaterBox[] = [];
  const lights: LightDef[] = [];

  for (let ri = 0; ri < numRooms; ri++) {
    const rx = r.readI32();
    const rz = r.readI32();
    const yBottom = r.readI32();
    const yTop = r.readI32();
    const numDataWords = r.readU32();
    const dataEnd = r.pos + numDataWords * 2;

    const numVerts = r.readU16();
    const vertices: TrRoomVertex[] = [];
    for (let vi = 0; vi < numVerts; vi++) {
      const vx = r.readI16();
      const vy = r.readI16();
      const vz = r.readI16();
      r.readI16(); // lighting1
      r.readU16(); // attributes
      const l2 = r.readU16();
      const [cr, cg, cb] = decodeRgb555(l2 & 0x7fff);
      vertices.push({
        x: -(rx + vx) * TR_SCALE,
        y: -vy * TR_SCALE,
        z: (rz + vz) * TR_SCALE,
        r: cr,
        g: cg,
        b: cb,
      });
    }

    const numQuads = r.readU16();
    const quads: TrRoomFace[] = [];
    for (let qi = 0; qi < numQuads; qi++) {
      const v0 = r.readU16(), v1 = r.readU16(), v2 = r.readU16(), v3 = r.readU16();
      const tex = r.readU16();
      quads.push({ indices: [v0, v1, v2, v3], texIndex: tex & 0x0fff, doubleSided: (tex & 0x8000) !== 0 });
    }

    const numTris = r.readU16();
    const tris: TrRoomFace[] = [];
    for (let ti = 0; ti < numTris; ti++) {
      const v0 = r.readU16(), v1 = r.readU16(), v2 = r.readU16();
      const tex = r.readU16();
      tris.push({ indices: [v0, v1, v2], texIndex: tex & 0x0fff, doubleSided: (tex & 0x8000) !== 0 });
    }

    r.pos = dataEnd;

    const numPortals = r.readU16();
    const portals: number[] = [];
    for (let pi = 0; pi < numPortals; pi++) { portals.push(r.readU16()); r.skip(30); }
    const nzSec = r.readU16();
    const nxSec = r.readU16();
    const sectors: TrSector[] = [];
    for (let si = 0; si < nzSec * nxSec; si++) {
      const fdIndex = r.readU16();
      r.readU16(); // boxIndex
      const pitRoom = r.readI8();
      const floor = r.readI8();
      const skyRoom = r.readI8();
      const ceiling = r.readI8();
      sectors.push({ fdIndex, pitRoom, floor, skyRoom, ceiling });
    }
    r.skip(4); // ambient + lightMode

    const numLights = r.readU16();
    for (let li = 0; li < numLights; li++) {
      const lx = r.readI32(), ly = r.readI32(), lz = r.readI32();
      const cr = r.readU8(), cg = r.readU8(), cb = r.readU8();
      const ltype = r.readU8();
      const d0 = r.readI32(), d1 = r.readI32();
      if (ltype === 0) {
        lights.push(normalizeLight({
          id: `tr-light-${ri}-${li}`,
          type: 'point',
          pos: [-lx * TR_SCALE, -ly * TR_SCALE, lz * TR_SCALE],
          hue: [cr / 255, cg / 255, cb / 255],
          intensity: Math.max(0.25, Math.min(3.5, (d0 & 0xffff) / 2048 || 1.0)),
          range: Math.max(3, Math.min(28, Math.abs(d1) * TR_SCALE || 8)),
          shadows: false,
        }));
      }
    }

    const numRoomStatics = r.readU16();
    const statics: TrRoomStatic[] = [];
    for (let si = 0; si < numRoomStatics; si++) {
      const sx = r.readI32(), sy = r.readI32(), sz = r.readI32();
      const srot = r.readU16();
      const i1 = r.readU16();
      r.readU16(); // i2
      const staticId = r.readU16();
      const [sr, sg, sb] = decodeRgb555(i1 & 0x7fff);
      statics.push({
        x: -sx * TR_SCALE,
        y: -sy * TR_SCALE,
        z: sz * TR_SCALE,
        rotY: -(srot / 65536) * Math.PI * 2,
        r: sr,
        g: sg,
        b: sb,
        staticId,
      });
    }

    const altRoom = r.readI16();
    const flags = r.readU16();
    r.skip(3); // waterScheme, reverb, filler
    rooms.push({ rx, rz, yBottom, yTop, flags, altRoom, portals, nxSec, nzSec, sectors, vertices, quads, tris, statics });

    if ((flags & 0x01) !== 0 && nxSec > 2 && nzSec > 2) {
      const minX = -(rx + (nxSec - 1) * 1024) * TR_SCALE;
      const maxX = -(rx + 1024) * TR_SCALE;
      const minZ = (rz + 1024) * TR_SCALE;
      const maxZ = (rz + (nzSec - 1) * 1024) * TR_SCALE;
      const minY = -yBottom * TR_SCALE;
      const maxY = -yTop * TR_SCALE;
      waterBoxes.push({ minX, maxX, minY, maxY, minZ, maxZ });
    }
  }

  // FloorData
  const numFloorData = r.readU32();
  const floorData = new Uint16Array(numFloorData);
  for (let i = 0; i < numFloorData; i++) floorData[i] = r.readU16();

  // MeshData & MeshPointers
  const numMeshData = r.readU32();
  const meshDataStart = r.pos;
  r.skip(numMeshData * 2);

  const numMeshPtrs = r.readU32();
  const meshPtrs: number[] = [];
  for (let i = 0; i < numMeshPtrs; i++) meshPtrs.push(r.readU32());
  const meshes: Array<TrMesh | null> = meshPtrs.map((off) =>
    off < numMeshData * 2 ? parseMesh(r.dv, meshDataStart + off) : null,
  );

  // Animations
  const numAnims = r.readU32(); r.skip(numAnims * 32);
  const numSC = r.readU32(); r.skip(numSC * 6);
  const numAD = r.readU32(); r.skip(numAD * 8);
  const numCmds = r.readU32(); r.skip(numCmds * 2);

  const numMeshTrees = r.readU32();
  const meshTrees = new Int32Array(numMeshTrees);
  for (let i = 0; i < numMeshTrees; i++) meshTrees[i] = r.readI32();

  const numFrames = r.readU32();
  const frames = new Uint16Array(numFrames);
  for (let i = 0; i < numFrames; i++) frames[i] = r.readU16();

  const numModels = r.readU32();
  const models = new Map<number, TrModel>();
  for (let i = 0; i < numModels; i++) {
    const objectId = r.readU32();
    const numMeshes = r.readU16();
    const startingMesh = r.readU16();
    const meshTree = r.readU32();
    const frameOffset = r.readU32();
    const animIndex = r.readU16();
    models.set(objectId, { objectId, numMeshes, startingMesh, meshTree, frameOffset, animIndex });
  }

  const numStatics = r.readU32();
  const statics = new Map<number, TrStaticDef>();
  for (let i = 0; i < numStatics; i++) {
    const id = r.readU32();
    const meshIndex = r.readU16();
    r.skip(12); // visBox (6*i16)
    const collBox: [number, number, number, number, number, number] = [
      r.readI16(), r.readI16(), r.readI16(), r.readI16(), r.readI16(), r.readI16(),
    ];
    const flags = r.readU16();
    statics.set(id, { meshIndex, collBox, flags });
  }

  const numSprTex = r.readU32(); r.skip(numSprTex * 16);
  const numSprSeq = r.readU32(); r.skip(numSprSeq * 8);
  const numCams = r.readU32(); r.skip(numCams * 16);
  const numSnd = r.readU32(); r.skip(numSnd * 16);
  const numBoxes = r.readU32(); r.skip(numBoxes * 8);
  const numOverlaps = r.readU32(); r.skip(numOverlaps * 2);
  r.skip(numBoxes * 20); // zones

  // Animated textures
  const numAnimTex = r.readU32();
  const animWords: number[] = [];
  for (let i = 0; i < numAnimTex; i++) animWords.push(r.readU16());
  const animTexRanges: number[][] = [];
  if (animWords.length > 0) {
    const numRanges = animWords[0];
    let wi = 1;
    for (let ri = 0; ri < numRanges && wi < animWords.length; ri++) {
      const len = animWords[wi++] + 1;
      const seq: number[] = [];
      for (let k = 0; k < len && wi < animWords.length; k++) seq.push(animWords[wi++]);
      if (seq.length > 1) animTexRanges.push(seq);
    }
  }

  // Object textures
  const numObjTex = r.readU32();
  const objectTextures: TrObjectTexture[] = [];
  for (let i = 0; i < numObjTex; i++) {
    const attr = r.readU16();
    const tile = r.readU16() & 0x7fff;
    const tx = (tile % cols) * 256;
    const ty = Math.floor(tile / cols) * 256;
    const u: [number, number, number, number] = [0, 0, 0, 0];
    const v: [number, number, number, number] = [0, 0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const xc = r.readU8(), xp = r.readU8(), yc = r.readU8(), yp = r.readU8();
      const ox = xc === 1 ? 0.02 : xc === 255 ? 0.98 : 0.5;
      const oy = yc === 1 ? 0.02 : yc === 255 ? 0.98 : 0.5;
      u[k] = (tx + xp + ox) / atlasW;
      v[k] = (ty + yp + oy) / atlasH;
    }
    objectTextures.push({ attr, tile, u, v });
  }

  // Items
  const numItems = r.readU32();
  const items: TrItem[] = [];
  let laraSpawn: [number, number, number] | null = null;
  let laraRoom = 0;
  for (let i = 0; i < numItems; i++) {
    const tid = r.readI16();
    const room = r.readI16();
    const x = r.readI32(), y = r.readI32(), z = r.readI32();
    const angle = r.readU16();
    const intensity1 = r.readU16();
    r.readU16(); // intensity2
    const flags = r.readU16();
    const gx = -x * TR_SCALE, gy = -y * TR_SCALE, gz = z * TR_SCALE;
    if (tid === 0 && !laraSpawn) { laraSpawn = [gx, gy, gz]; laraRoom = room; }
    items.push({ tid, room, x: gx, y: gy, z: gz, angle: -(angle / 65536) * Math.PI * 2, intensity1, flags });
  }

  return {
    atlasRGBA, atlasW, atlasH, paletteRowY,
    objectTextures, animTexRanges, rooms, waterBoxes, floorData,
    meshes, statics, models, meshTrees, frames, items, laraSpawn, laraRoom, lights,
  };
}
