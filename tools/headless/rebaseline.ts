import * as fs from 'node:fs';
import { runRecording } from '@/modules/debug/Replay';
import type { RecFile } from '@/modules/debug/format';
import { headlessLara, installPublicFetch, worldFromZip } from './world';

// After an INTENTIONAL gameplay change: keep a recording's inputs / dt / calls, rewrite the state columns from the current code.
// npx tsx --import ./tools/glsl-hook.mjs tools/headless/rebaseline.ts <level.zip> <in.json> <out.json>
const [zip, inp, outp] = process.argv.slice(2);
if (!zip || !inp || !outp) { console.error('usage: rebaseline <level.zip> <in.json> <out.json>'); process.exit(2); }
installPublicFetch();
const lara = await headlessLara(await worldFromZip(zip));
const rec = JSON.parse(fs.readFileSync(inp, 'utf8')) as RecFile;
const r = round5;
function round5(v: number): number { return Math.round(v * 1e5) / 1e5; }
runRecording(rec, lara, (i, row) => {
  rec.frames[i] = [row[0], row[1], r(lara.pos.x), r(lara.pos.y), r(lara.pos.z), r(lara.yaw), lara.anim, lara.frame, lara.goal, r(lara.hSpeed), r(lara.vSpeed), lara.gravity ? 1 : 0, r(lara.health), row[13]];
});
rec.events = []; rec.trace = [];
fs.writeFileSync(outp, JSON.stringify(rec));
console.log('wrote', outp, rec.frames.length, 'frames');
