import * as THREE from 'three';
import { PolyModel } from '@/modules/level';
import type { LightDef, LevelContent } from '@/modules/level';
import { defaultTrigger, type TriggerDef } from '@/modules/triggers';

// Built-in movement test course (open with ?course). Cell = 0.5 m = one TR click, floor top = 0.
// Every station checks one row of your table:
//   A  ledges 0.5 … 4.0 m   (auto-step, 1 m vault, 1.5–2 m pull-up, jump+grab ≤ 3.5, 4.0 unreachable)
//   B  ramps 14° / 27° / 37° / 45°  (walk, walk, slide, slide)
//   C  gap pits 1 … 6 m    (standing / running jump, jump+grab, 10 m death drop)
//   D  stairs of 0.5 m clicks · E crawl tunnel 1.0 m · F launch pad · G no-grab zone · light switch
/** the test course (?course): ledges, ramps, gaps, a launch pad, zones and every trigger kind */
export function buildCourse(): { level: LevelContent; triggers: TriggerDef[] } {
  const m = new PolyModel();
  const BS = 0.5;
  const origin = new THREE.Vector3(0.25, 0.25, 0.25);   // cell ix spans [0.5·ix, 0.5·ix+0.5] metres

  /** solid box in metres (all values multiples of 0.5) */
  const slab = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => {
    for (let x = Math.round(x0 * 2); x < Math.round(x1 * 2); x++)
      for (let y = Math.round(y0 * 2); y < Math.round(y1 * 2); y++)
        for (let z = Math.round(z0 * 2); z < Math.round(z1 * 2); z++) m.addCell(x, y, z);
  };
  /** ramp rising along +x from h0 (at x0) to h1 (at x1), full block columns below */
  const ramp = (x0: number, x1: number, z0: number, z1: number, h0: number, h1: number) => {
    const n = Math.round((x1 - x0) * 2), zc0 = Math.round(z0 * 2), zc1 = Math.round(z1 * 2), xc0 = Math.round(x0 * 2);
    for (let i = 0; i < n; i++) {
      const hl = h0 + ((h1 - h0) * i) / n, hr = h0 + ((h1 - h0) * (i + 1)) / n;
      const Y = Math.ceil(Math.max(hl, hr) * 2 - 1e-9);
      for (let z = zc0; z < zc1; z++) for (let y = -6; y < Y; y++) m.addCell(xc0 + i, y, z);
      for (let z = zc0; z <= zc1; z++) {
        m.off.set(`${xc0 + i}|${Y}|${z}`, [0, 2 * hl - Y, 0]);
        m.off.set(`${xc0 + i + 1}|${Y}|${z}`, [0, 2 * hr - Y, 0]);
      }
    }
  };

  // ---------- plaza ----------
  slab(-12, 18, -3, 0, -12, 30);
  slab(-12, 18, 0, 6, -12, -11.5); slab(-12, 18, 0, 6, 29.5, 30); slab(-12, -11.5, 0, 6, -12, 30); slab(17.5, 18, 0, 6, -12, 30);

  // A: ledge blocks along the back wall, faces toward +z
  const hs = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0];
  hs.forEach((h, i) => slab(-10 + i * 3, -8 + i * 3, 0, h, -10, -7));

  // B: ramps (rise over the 4 m run: 1, 2, 3, 4 m = 14°, 27°, 37°, 45°) + a flat top each
  [1, 2, 3, 4].forEach((h, i) => { const z0 = 2 + i * 4; ramp(0, 4, z0, z0 + 3, 0, h); slab(4, 7, -3, h, z0, z0 + 3); });
  // D: stairs, six 0.5 m clicks rising toward +z
  for (let i = 0; i < 6; i++) slab(-10, -6, 0, 0.5 * (i + 1), 8 + i, 9 + i);
  // E: crawl tunnel — 3 m wall, 1.0 m high hole, 2 m wide
  slab(8, 12, 0, 3, 20, 24); for (let x = 9; x < 11; x += 0.5) for (let y = 0; y < 1; y += 0.5) for (let z = 20; z < 24; z += 0.5) m.cells.delete(`${Math.round(x * 2)}|${Math.round(y * 2)}|${Math.round(z * 2)}`);

  // C: gap pits east of the plaza (platform tops at 0, pit floor at -10)
  slab(18, 78, -13, -10, 4, 18);
  let x = 18;
  const gaps = [0, 1, 2, 3, 4, 5, 6];
  gaps.forEach((g, i) => { x += g; slab(x, x + 4, -10, 0, 8, 12); x += 4; void i; });
  slab(x, x + 6, -10, 0, 8, 12);   // last landing

  m.uvTile = 0.3;
  m.regen();

  const lights: LightDef[] = [
    { id: 'L1', type: 'point', pos: [-2, 6, 4], hue: [1, 0.9, 0.7], mul: 1.2, intensity: 1.6, range: 26, cone: 36, penumbra: 0.3, yaw: 0, pitch: -90, shadows: true, beam: false, beamI: 0.5 },
    { id: 'L2', type: 'point', pos: [10, 6, 14], hue: [0.8, 0.9, 1], mul: 1.1, intensity: 1.4, range: 26, cone: 36, penumbra: 0.3, yaw: 0, pitch: -90, shadows: true, beam: false, beamI: 0.5 },
    { id: 'L3', type: 'point', pos: [40, 8, 10], hue: [1, 0.95, 0.85], mul: 1.2, intensity: 1.8, range: 40, cone: 36, penumbra: 0.3, yaw: 0, pitch: -90, shadows: true, beam: false, beamI: 0.5 },
  ];

  const T: TriggerDef[] = [];
  const add = (kind: Parameters<typeof defaultTrigger>[0], pos: [number, number, number], size: [number, number, number], mut?: (d: TriggerDef) => void) => {
    const d = defaultTrigger(kind, 'T' + (T.length + 1), new THREE.Vector3(pos[0], pos[1] - 1, pos[2]));
    d.pos = pos; d.size = size; mut?.(d); T.push(d);
  };
  add('message', [-8, 1, 2], [4, 2, 4], (d) => { d.text = 'Ledges 0.5–4.0 m (back wall) · ramps 14°–45° · stairs · gap pits to the east'; d.name = 'welcome'; });
  add('checkpoint', [-8, 1, 2], [4, 2, 4], (d) => { d.name = 'start'; });
  add('message', [-4, 2, -8.5], [1, 4, 3], (d) => { d.text = 'Hold Action (E / left mouse) facing a ledge and press Up'; d.name = 'ledge hint'; });
  add('checkpoint', [20, 1, 10], [2, 2, 4], (d) => { d.name = 'gap start'; d.text = undefined; });
  add('message', [20, 1, 10], [2, 2, 4], (d) => { d.text = 'Gaps 1,2,3,4,5,6 m — standing jump, running jump, jump+grab'; });
  add('launch', [4, 0.25, -2], [1.5, 0.5, 1.5], (d) => { d.name = 'launch pad'; d.launch = [3, 11]; });
  add('zone', [12, 1.5, 26], [4, 3, 4], (d) => { d.name = 'no-grab zone'; d.zone = { noGrab: true, noClimb: true }; });
  add('light', [-6, 1, 14], [1.5, 2, 1.5], (d) => { d.name = 'light switch (Action)'; d.lightId = 'L1'; d.lightOp = 'toggle'; });
  add('hook', [14, 1, -2], [2, 2, 2], (d) => { d.name = 'hook demo'; d.hook = 'course_hook'; });
  add('kill', [48, -9.5, 10], [60, 1, 14], (d) => { d.name = 'pit floor'; });
  return {
    level: {
      model: m, xf: { origin, blockSize: BS }, materials: new Map(), lights, ambient: 0.3, sky: null, props: [],
      spawn: new THREE.Vector3(0, 0.05, 0),
    },
    triggers: T,
  };
}
