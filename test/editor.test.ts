import * as assert from 'node:assert/strict';

// Unit tests for the editor's history, the light blend modes and the legacy light loader.
//   npm test

// History listens on `document`: give it a tiny stand-in so it can run in node
const handlers: Record<string, Array<(e: unknown) => void>> = {};
(globalThis as unknown as { document: unknown }).document = {
  addEventListener: (t: string, f: (e: unknown) => void) => { (handlers[t] ??= []).push(f); },
};
const fire = (t: string, e: unknown = {}) => (handlers[t] ?? []).forEach((f) => f(e));

const { History } = await import('../src/modules/editor/history/History');
const { solve, lightAt, normalizeLight } = await import('../src/modules/level');
const { look } = await import('../src/modules/look');
const { defaultRoom } = await import('../src/modules/level/runtime/defaultRoom');
import type { LightDef } from '../src/modules/level';

let n = 0;
const ok = (name: string) => { n++; console.log('ok   ' + name); };

// ---------- history ----------
{
  let a = { v: 1 }, b = { w: 'x' };
  let restored: string[] = [];
  const h = new History({
    a: { capture: () => a, restore: (v) => { a = v as typeof a; } },
    b: { capture: () => b, restore: (v) => { b = v as typeof b; } },
  }, (changed) => { restored = changed; });

  fire('pointerdown');                       // one gesture: a drag with many changes = ONE undo step
  a = { v: 2 }; h.commit(); a = { v: 3 }; h.commit(); a = { v: 4 }; h.commit();
  assert.equal(h.undoCount, 1);
  h.commit();                                // no change: nothing recorded
  assert.equal(h.undoCount, 1);

  fire('pointerdown');
  b = { w: 'y' }; h.commit();
  assert.equal(h.undoCount, 2);

  assert.ok(h.undo()); assert.equal(b.w, 'x'); assert.equal(a.v, 4); assert.deepEqual(restored, ['b']);   // only what changed is restored
  assert.ok(h.undo()); assert.equal(a.v, 1); assert.deepEqual(restored, ['a']);
  assert.ok(!h.undo());
  assert.ok(h.redo()); assert.equal(a.v, 4);
  assert.ok(h.redo()); assert.equal(b.w, 'y');
  assert.ok(!h.redo());

  // a new edit after undo drops the redo branch
  h.undo(); fire('pointerdown'); a = { v: 9 }; h.commit();
  assert.equal(h.redoCount, 0);
  ok('history: gestures merge, undo / redo, only changed sources restored, redo dropped on new edit');

  // key repeat stays in the gesture, a fresh key press starts a new one
  const before = h.undoCount;
  fire('keydown', { repeat: false }); a = { v: 10 }; h.commit(); fire('keydown', { repeat: true }); a = { v: 11 }; h.commit();
  assert.equal(h.undoCount, before + 1);
  fire('keydown', { repeat: false }); a = { v: 12 }; h.commit();
  assert.equal(h.undoCount, before + 2);

  // unrecorded changes are flushed by undo, not lost
  fire('pointerdown'); a = { v: 50 };
  assert.ok(h.undo()); assert.equal(a.v, 12);
  assert.ok(h.redo()); assert.equal(a.v, 50);

  // mutating an object in place after a commit must not corrupt older snapshots
  const live = { list: [1, 2] };
  let src = live;
  const h2 = new History({ s: { capture: () => src, restore: (v) => { src = v as typeof live; } } }, () => undefined);
  fire('pointerdown'); src.list.push(3); h2.commit();
  fire('pointerdown'); src.list.push(4); h2.commit();
  h2.undo(); assert.deepEqual(src.list, [1, 2, 3]);
  h2.undo(); assert.deepEqual(src.list, [1, 2]);
  h2.reset(); assert.equal(h2.undoCount, 0);
  ok('history: in-place edits, flush on undo, reset');
}

// ---------- light blend ----------
{
  const room = defaultRoom();
  const L = (id: string, intensity: number): LightDef => ({
    id, type: 'point', pos: [0, 1, 0], hue: [1, 1, 1], intensity, range: 6,
    cone: 36, penumbra: 0.3, yaw: 0, pitch: -90, shadows: false, beam: false, beamI: 0.5,
  });
  const one = solve(room.model, [L('a', 0.3)], 0, room.xf, 'max');
  const two = (blend: 'max' | 'screen' | 'add') => solve(room.model, [L('a', 0.3), L('b', 0.3)], 0, room.xf, blend);
  let checked = 0;
  const mx = two('max'), ad = two('add'), sc = two('screen');
  for (let i = 0; i < one.length; i++) {
    if (one[i] <= 0.01) continue;
    const c = one[i];
    assert.ok(Math.abs(mx[i] - c) < 1e-6, 'max: two equal lights = one light');
    assert.ok(Math.abs(ad[i] - Math.min(1, 2 * c)) < 1e-6, 'add: sums');
    assert.ok(Math.abs(sc[i] - (1 - (1 - c) * (1 - c))) < 1e-6, 'screen: 1-(1-a)(1-b)');
    checked++;
  }
  assert.ok(checked > 100);
  // ambient is added on top, and a single light is the same in every mode (only overlaps change)
  const amb = solve(room.model, [L('a', 0.3)], 0.1, room.xf, 'max');
  const ambAdd = solve(room.model, [L('a', 0.3)], 0.1, room.xf, 'add');
  for (let i = 0; i < one.length; i++) { assert.ok(Math.abs(amb[i] - Math.min(1, one[i] + 0.1)) < 1e-6); assert.ok(Math.abs(amb[i] - ambAdd[i]) < 1e-6); }
  // Lara's lightAt uses the same maths
  const p = { x: 0, y: 0.5, z: 0 } as never;
  const lm = lightAt(p, [L('a', 0.3), L('b', 0.3)], 0, undefined, 'max')[0];
  const l1 = lightAt(p, [L('a', 0.3)], 0, undefined, 'max')[0];
  assert.ok(Math.abs(lm - l1) < 1e-9);
  ok(`light blend: max / screen / add on ${checked} corners, ambient on top, lightAt matches`);
}

// ---------- legacy lights ----------
{
  const old = { id: 'L1', type: 'point', pos: [0, 0, 0], hue: [1, 1, 1], mul: 1.5, intensity: 2, range: 5, cone: 36, penumbra: 0.3, yaw: 0, pitch: -90, shadows: false, beam: false, beamI: 0.5 };
  const l = normalizeLight(old) as unknown as Record<string, unknown>;
  assert.equal(l.intensity, 3); assert.ok(!('mul' in l));
  assert.equal((normalizeLight({ ...old, mul: undefined }) as unknown as Record<string, unknown>).intensity, 2);
  ok('legacy lights: mul folded into intensity');
}

// ---------- look settings ----------
{
  look.set({ renderScale: 5, colorLevels: 1, lightSteps: 7.4, fogColor: 'nope', lightBlend: 'bogus' as never }, false);
  const s = look.settings;
  assert.equal(s.renderScale, 1); assert.equal(s.colorLevels, 0); assert.equal(s.lightSteps, 7); assert.equal(s.fogColor, '#000000'); assert.equal(s.lightBlend, 'max');
  look.set({ cellsPerMetre: 32, fogColor: '#ff8000' }, false);
  assert.equal(look.uniforms.uCellsPerMetre.value, 32);
  assert.ok(Math.abs(look.uniforms.uLookFogColor.value.y - 128 / 255) < 1e-9);
  look.reset();
  ok('look: clamping, validation, shared uniforms');
}

console.log(`${n} editor tests passed`);
process.exit(0);
