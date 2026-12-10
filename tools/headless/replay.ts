import * as fs from 'node:fs';
import { LaraController } from '@/modules/lara';
import { runRecording } from '@/modules/debug/Replay';
import type { RecFile } from '@/modules/debug/format';
import { headlessLara, installPublicFetch, worldFromZip } from './world';

export interface ReplayResult {
  /** first frame whose position / animation differs from the recording, -1 = identical */
  first: number;
  /** [frame, inputBits, x, y, anim, hSpeed, vSpeed] after every frame — the golden-file row */
  out: Array<[number, number, number, number, number, number, number]>;
  /** every grab / climb / hang decision Lara reported */
  trace: string[];
  rec: RecFile;
  lara: LaraController;
}

/** Replays `recPath` on the level `zipPath` with no graphics. */
export async function replayHeadless(zipPath: string, recPath: string): Promise<ReplayResult> {
  installPublicFetch();
  const world = await worldFromZip(zipPath);
  const lara = await headlessLara(world);
  const rec = JSON.parse(fs.readFileSync(recPath, 'utf8')) as RecFile;
  const trace: string[] = [];
  lara.tap.on('trace', (e) => trace.push(JSON.stringify(e).slice(0, 200)));
  const out: ReplayResult['out'] = [];
  const r = runRecording(rec, lara, (i, row) => {
    out.push([i, row[1], +lara.pos.x.toFixed(3), +lara.pos.y.toFixed(3), lara.anim, +lara.hSpeed.toFixed(1), Math.round(lara.vSpeed)]);
  });
  return { first: r.firstDiverge, out, trace, rec, lara };
}
