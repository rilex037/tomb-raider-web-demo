import * as THREE from 'three';
import * as fs from 'fs';
import { loadProject } from '@/level/project';
import { PolyModel } from '@/level/poly';
import { buildLevelMesh } from '@/level/levelmesh';
import { TriMesh, CollisionWorld } from '@/level/collision';
import { WadData } from '@/lara/wad';
import { LaraController, emptyInput } from '@/lara/controller';
import { Hooks } from '@/lara/hooks';

(globalThis as any).fetch = async (u: string) => { const b = fs.readFileSync('public' + u); return { json: async () => JSON.parse(b.toString()), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) } as any; };
const BITS = ['up','down','left','right','walk','jump','action','roll','crouch','turnBoost'];
export async function main(zipPath: string, recPath: string) {
  const z = fs.readFileSync(zipPath);
  const pd = await loadProject(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer);
  const p = pd.polys.reduce((a, b) => (b.record.length > a.record.length ? b : a));
  const model = PolyModel.fromRecord(p.record);
  const lm = buildLevelMesh(model, { origin: p.pos.clone(), blockSize: p.scale }, new Map(), new THREE.Texture() as any);
  const g = lm.parts[0].mesh.geometry;
  const tris = new TriMesh((g.getAttribute('position') as THREE.BufferAttribute).array, g.getIndex()!.array);
  const world = new CollisionWorld(); world.meshes = [tris];
  const wad = await WadData.load('/models/lara_wad/');
  const rig: any = { apply() {}, root: new THREE.Group() };
  const lara = new LaraController(rig, wad, new Hooks());
  lara.world = world; (globalThis as any).WORLD = world;
  const rec = JSON.parse(fs.readFileSync(recPath, 'utf8'));
  lara.restore(rec.initial);
  const log: string[] = [];
  lara.trace = (e) => log.push(JSON.stringify(e).slice(0, 200));
  let first = -1; const out: any[] = [];
  rec.frames.forEach((row: number[], i: number) => {
    for (const c of rec.calls) if (c.f === i) { /* none expected */ }
    BITS.forEach((k, n) => ((lara.input as any)[k] = (row[1] & (1 << n)) !== 0));
    lara.enabled = (row[1] & 1024) !== 0;
    lara.tick(row[0]);
    if ((globalThis as any).PEN) { const w = (globalThis as any).WORLD; let m = 0, wh = 0; for (const h of [0.2, 0.6, 1.0, 1.4, 1.8]) { const c = new THREE.Vector3(lara.pos.x, lara.pos.y + h, lara.pos.z), n = new THREE.Vector3(); const c0 = c.clone(); if (w.pushOut(c, 0.1, n)) { const d = c.distanceTo(c0); if (d > m) { m = d; wh = h; } } } if (m > 0.0) (globalThis as any).PENLOG.push(i + ':' + m.toFixed(3) + '@' + wh); }
    if ((globalThis as any).DBG && i >= (globalThis as any).DBG[0] && i <= (globalThis as any).DBG[1]) { const c = (lara as any).ci; console.log(i, 'pos', lara.pos.y.toFixed(3), 'v', Math.round(lara.vSpeed), 'type', c.type, 'm', JSON.stringify(c.m), 'f', JSON.stringify(c.f), 'off', c.offset.x.toFixed(3), c.offset.y.toFixed(3), c.offset.z.toFixed(3)); }
    const e = Math.hypot(lara.pos.x - row[2], lara.pos.y - row[3], lara.pos.z - row[4]);
    if (first < 0 && (e > 0.002 || lara.anim !== row[6])) first = i;
    out.push([i, row[1], +lara.pos.x.toFixed(3), +lara.pos.y.toFixed(3), lara.anim, +lara.hSpeed.toFixed(1), Math.round(lara.vSpeed)]);
  });
  return { first, out, log, rec };
}
