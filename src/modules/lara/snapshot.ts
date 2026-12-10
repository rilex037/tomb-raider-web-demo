import * as THREE from 'three';
import type { LaraController } from '@/modules/lara/LaraController';

/** Fields that are wiring or scratch, not simulation state. */
const SKIP = new Set(['hooks', 'tap', 'rig', 'wad', 'world', 'buf', 'input']);

function ser(v: unknown): unknown {
  if (v instanceof THREE.Vector3) return { $v3: [v.x, v.y, v.z] };
  if (Array.isArray(v)) return v.map(ser);
  if (v && typeof v === 'object') { const o: Record<string, unknown> = {}; for (const k of Object.keys(v)) o[k] = ser((v as Record<string, unknown>)[k]); return o; }
  return v;
}
function de(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(de);
  if (v && typeof v === 'object') {
    if ('$v3' in v) { const a = (v as { $v3: number[] }).$v3; return new THREE.Vector3(a[0], a[1], a[2]); }
    const o: Record<string, unknown> = {}; for (const k of Object.keys(v)) o[k] = de((v as Record<string, unknown>)[k]); return o;
  }
  return v;
}

/** full simulation state as plain JSON; everything the next tick depends on */
export function snapshot(L: LaraController): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(L)) { if (SKIP.has(k)) continue; out[k] = ser((L as unknown as Record<string, unknown>)[k]); }
  return out;
}

export function restore(L: LaraController, snap: Record<string, unknown>): void {
  const me = L as unknown as Record<string, unknown>;
  for (const k of Object.keys(snap)) {
    if (SKIP.has(k)) continue;
    const cur = me[k], v = snap[k];
    if (cur instanceof THREE.Vector3 && v && typeof v === 'object' && '$v3' in v) { const a = (v as { $v3: number[] }).$v3; cur.set(a[0], a[1], a[2]); }
    else me[k] = de(v);
  }
}
