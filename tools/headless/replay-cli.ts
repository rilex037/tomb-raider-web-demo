import * as fs from 'node:fs';
import { replayHeadless } from './replay';

// npx tsx --import ./tools/glsl-hook.mjs tools/headless/replay-cli.ts <level.zip> <recording.json> [golden-out.json]
const [zip, rec, golden] = process.argv.slice(2);
if (!zip || !rec) { console.error('usage: replay-cli <level.zip> <recording.json> [write-golden.json]'); process.exit(2); }
const r = await replayHeadless(zip, rec);
console.log(`frames ${r.out.length}  first divergence from the recording: ${r.first}`);
if (golden) { fs.writeFileSync(golden, JSON.stringify({ out: r.out, log: r.trace })); console.log('wrote', golden); }
process.exit(r.first < 0 ? 0 : 1);
