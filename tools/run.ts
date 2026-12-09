import { main } from './replay';
(globalThis as any).DBG = process.env.DBG ? process.env.DBG.split(',').map(Number) : null;
(globalThis as any).PEN = !!process.env.PEN; (globalThis as any).PENLOG = [];
const [zip, rec, a, b] = process.argv.slice(2);
main(zip, rec).then((r) => {
  console.log('first divergence', r.first);
  for (let i = +a; i <= +b; i += 3) console.log(r.out[i].join(' '), '| rec', r.rec.frames[i].slice(2,5).map((x: number)=>+x.toFixed(3)).join(','), r.rec.frames[i][6], Math.round(r.rec.frames[i][10]));
});

if (process.env.PROBE) main(zip, rec).then(() => {
  const w = (globalThis as any).WORLD; const [x, z] = process.env.PROBE!.split(',').map(Number);
  for (const y of [4.6, 5.0, 5.5, 6.0, 6.5]) {
    const o: string[] = [];
    for (const [n, dx, dz] of [['+x',1,0],['-x',-1,0],['+z',0,1],['-z',0,-1]] as any) { const h = w.ray(x, y, z, dx, 0, dz, 2); o.push(n + ':' + (h ? h.t.toFixed(2) + '(n ' + h.nx.toFixed(1) + ',' + h.nz.toFixed(1) + ')' : '-')); }
    console.log('y', y, o.join('  '));
  }
  const up = w.ray(x, 4.6, z, 0, 1, 0, 6); console.log('up', up && up.t.toFixed(2), 'ceil', w.ceiling(x, z, 4.6, 12));
});
if (process.env.COL) main(zip, rec).then(() => {
  const w = (globalThis as any).WORLD; const [x, z] = process.env.COL!.split(',').map(Number);
  for (const dz of [-0.4, -0.2, 0, 0.15, 0.3, 0.6, 1.0]) {
    const hits: string[] = []; let y0 = 14;
    for (let k = 0; k < 8; k++) { const h = w.ray(x, y0, z + dz, 0, -1, 0, 20); if (!h) break; hits.push(h.y.toFixed(2) + (h.ny > 0 ? '^' : 'v')); y0 = h.y - 0.01; }
    console.log('z', (z + dz).toFixed(2), hits.join(' '));
  }
});
if (process.env.SCAN) main(zip, rec).then(() => {
  const w = (globalThis as any).WORLD; const [z, y] = process.env.SCAN!.split(',').map(Number);
  let line = '';
  for (let x = -16.2; x <= -13.6; x += 0.05) { const f = w.floor(x, z, 4.9, 4.2); const wl = w.ray(x, 5.5, z + 0.3, 0, 0, -1, 1); line += x.toFixed(2) + ':' + (f ? f.y.toFixed(2) : '-') + '/' + (wl ? wl.t.toFixed(2) : '-') + ' '; }
  console.log(line);
});
if (process.env.UP) main(zip, rec).then(() => {
  const w = (globalThis as any).WORLD; const [x, z] = process.env.UP!.split(',').map(Number);
  for (const dz of [-0.6,-0.3, 0, 0.3, 0.6, 1.0]) {
    const hs: string[] = []; let y0 = 1.6;
    for (let k = 0; k < 6; k++) { const h = w.ray(x, y0, z + dz, 0, 1, 0, 12); if (!h) break; hs.push(h.y.toFixed(2) + (h.ny > 0 ? '^' : 'v')); y0 = h.y + 0.01; }
    console.log('UP z', (z + dz).toFixed(2), hs.join(' '), '| ceil', JSON.stringify(w.ceiling(x, z + dz, 1.5, 7)));
  }
});
if (process.env.LEFT) main(zip, rec).then(() => {
  const w = (globalThis as any).WORLD; const [x, z] = process.env.LEFT!.split(',').map(Number);
  for (const y of [3.2, 3.6, 4.1, 4.5, 4.9, 5.5]) { const o: string[] = [];
    for (const dz of [-0.4, -0.2, 0, 0.2, 0.4]) { const h = w.ray(x, y, z + dz, -1, 0, 0, 1.5); o.push((h ? h.t.toFixed(2) : '--')); }
    console.log('LEFT y', y, o.join(' ')); }
});
if (process.env.FACE) main(zip, rec).then(() => {
  const w = (globalThis as any).WORLD; let line = '';
  for (let x = -14.0; x >= -17.2; x -= 0.1) { const o: string[] = [];
    for (const y of [3.3, 4.2]) { const h = w.ray(x, y, -7.6, 0, 0, -1, 2); o.push(h ? h.z.toFixed(2) : '--'); }
    const f = w.floor(x, -8.62, 4.9, 4.2);
    line += x.toFixed(1) + ':' + o.join('/') + (f ? '^' + f.y.toFixed(1) : '^-') + ' '; }
  console.log('FACE', line);
});

if (process.env.PEN) main(zip, rec).then(() => console.log('PEN', (globalThis as any).PENLOG.join(' ')));
