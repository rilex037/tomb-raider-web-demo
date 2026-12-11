import * as fs from 'node:fs';
import * as THREE from 'three';
import { LightField, PolyModel, largestPoly, loadProject, solve, type LightDef } from '@/modules/level';

// npx tsx --import ./tools/glsl-hook.mjs tools/headless/lightbench.ts <level.zip> [lightCount=100000]
// Times the live light solve on a real level with a huge rig: first full solve, then one-light edits.
const [zip, n = '100000'] = process.argv.slice(2);
const z = fs.readFileSync(zip);
const p = largestPoly(await loadProject(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer));
const model = PolyModel.fromRecord(p.record);
const xf = { origin: p.pos.clone(), blockSize: p.scale };
const lo = new THREE.Vector3(1e9, 1e9, 1e9), hi = new THREE.Vector3(-1e9, -1e9, -1e9);
for (const v of model.data.verts) { const w = v.clone().multiplyScalar(xf.blockSize).add(xf.origin); lo.min(w); hi.max(w); }
let a = 7; const rnd = () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296);
const lights: LightDef[] = Array.from({ length: +n }, (_, i) => ({
  id: 'B' + i, type: 'point', pos: [lo.x + rnd() * (hi.x - lo.x), lo.y + rnd() * (hi.y - lo.y), lo.z + rnd() * (hi.z - lo.z)], hue: [1, 0.9, 0.7],
  intensity: 1.5, range: 5, cone: 40, penumbra: 0.3, yaw: 0, pitch: -90, shadows: false, beam: false, beamI: 0.5,
}));
const t = (label: string, fn: () => void) => { const t0 = performance.now(); fn(); console.log(label.padEnd(44), (performance.now() - t0).toFixed(1), 'ms'); };
console.log(`level: ${model.data.verts.length} corners, ${lights.length} lights, extent ${hi.clone().sub(lo).toArray().map((v) => v.toFixed(0)).join(' × ')} m`);
let f!: LightField;
t('build field + FULL solve (once, at load)', () => { f = new LightField(model, xf, lights); f.sync(lights, 0.15, 'max'); f.pump(); });
const l = lights[12345 % lights.length];
for (const [label, mut] of [['drag one light (sync hinted + solve)', () => { l.pos[0] += 0.1; }], ['change one light range 5 -> 12', () => { l.range = 12; }], ['change one light intensity', () => { l.intensity = 2; }]] as const) {
  mut(); let corners = 0;
  t(label, () => { f.sync(lights, 0.15, 'max', [l.id]); corners = f.pump().length; });
  console.log('   corners re-solved:', corners);
}
t('editor commit-style full diff of all lights', () => f.sync(lights, 0.15, 'max'));
if (+n <= 2000) t('reference full solve() for comparison', () => solve(model, lights, 0.15, xf, 'max'));
else console.log('(old brute-force solve() would be', (model.data.verts.length * lights.length / 1e9).toFixed(1), 'billion corner×light tests per edit)');
