import * as THREE from 'three';
import { D2R, DEEP, S, WALL } from '@/modules/lara/constants';
import { T } from '@/modules/lara/tuning';
import type { LaraController } from '@/modules/lara/LaraController';
import type { CInfo } from '@/modules/lara/types';
import { probe } from '@/modules/lara/collision/probe';

export function newCInfo(): CInfo {
  return { type: 'NONE', m: { floor: 0, ceil: 0 }, f: { floor: 0, ceil: 0 }, slideHigh: false, slideAng: 0, ny: 1, offset: new THREE.Vector3(), radius: 100, gapPos: 384, gapNeg: -384, gapCeil: 0, stopOnSlant: false, angle: 0 };
}

/** TR collideRoom(): fills ci.m / ci.f / ci.type / ci.offset for movement toward ci.angle */
export function collideRoom(L: LaraController, height: number): void {
  const ci = L.ci, p = L.pos;
  const r = ci.radius * S, dx = Math.sin(ci.angle), dz = Math.cos(ci.angle);
  ci.offset.set(0, 0, 0); ci.type = 'NONE';
  const m = probe(L, p.x, p.z, height);
  const f = probe(L, p.x + dx * r, p.z + dz * r, height, p);
  ci.m = m.p; ci.f = f.p;
  const hit = m.hit;
  ci.ny = hit ? hit.ny : 1;
  const slideCos = Math.cos(T.slideSlopeDeg * D2R);
  ci.slideHigh = (!!hit && hit.ny < slideCos) || (L.mods.slippery && !!hit);
  if (hit) ci.slideAng = Math.atan2(hit.nx, hit.nz);

  // sphere push-out (walls at body height) -> offset
  const w = L.world;
  if (w) {
    const c = new THREE.Vector3(), n = new THREE.Vector3();
    const R = 100 * S, base = (384 * S) + 0.02;
    const hs = height > 800 ? [base, 1.05, height * S - R] : height < 600 ? [base, height * S - R] : [base, 1.0, height * S - R];   // crouched: no chest sphere
    let ox = 0, oz = 0, ceilHit = false;
    for (const h of hs) {
      c.set(p.x + ox, p.y + h, p.z + oz);
      if (w.pushOut(c, R, n, slideCos)) { ox = c.x - p.x; oz = c.z - p.z; if (n.y < -0.5) ceilHit = true; }
    }
    ci.offset.set(ox, 0, oz);
    if (ceilHit && ci.m.ceil > -64) ci.type = 'CEIL';
    const pushLen = Math.hypot(ox, oz);                 // only treat head-on push-out (~45° cone) as FRONT; grazing slides
    if (pushLen > 0.02 && (ox * dx + oz * dz) / pushLen < -0.7) ci.type = 'FRONT';
  }

  // TR floor / ceiling rules for the front probe
  const illegal = (floor: number): boolean => floor === WALL || floor < ci.gapNeg || floor > ci.gapPos;
  if (illegal(ci.f.floor)) {
    ci.type = 'FRONT';
    if (ci.f.floor !== WALL) {
      // TR's collision shift: the floor ahead is a drop/step she may not take, so push her back until the probe is legal
      // again — an invisible wall exactly at the edge (this is what makes Walk stop AT the edge instead of over it)
      let sft = 0.02; const maxS = r + 0.35;
      for (; sft <= maxS; sft += 0.02) {
        const q = probe(L, p.x + dx * (r - sft), p.z + dz * (r - sft), height, p).p;
        if (!illegal(q.floor)) break;
      }
      if (sft <= maxS) { ci.offset.x -= dx * sft; ci.offset.z -= dz * sft; }
    }
  } else if (ci.stopOnSlant && f.hit && f.hit.ny < slideCos && ci.f.floor < ci.m.floor) ci.type = 'FRONT';
  if (ci.f.ceil !== WALL && ci.f.ceil > ci.gapCeil) ci.type = ci.type === 'FRONT' ? 'FRONT' : 'FRONT_CEIL';
  if (ci.type === 'NONE' && ci.m.ceil > ci.gapCeil && ci.m.ceil !== -DEEP) ci.type = 'CEIL';
}

/** deltaDeg in TR convention: + = to her RIGHT. (this world's yaw is + = LEFT, hence the minus) */
export function cAngle(L: LaraController, deltaDeg: number): void { L.moveAngle = L.yaw - deltaDeg * D2R; L.ci.angle = L.moveAngle; }
export function applyOffset(L: LaraController): void { L.pos.add(L.ci.offset); L.ci.offset.set(0, 0, 0); }

/** the usual walkable-ground query: steps up to 384 u either way */
export function cDefault(L: LaraController): void {
  const c = L.ci; c.gapPos = 384; c.gapNeg = -384; c.gapCeil = 0; c.stopOnSlant = true;
  collideRoom(L, 762);
}
/** set the gap limits and run collideRoom in one go (the shape every c_* handler repeats) */
export function collide(L: LaraController, height: number, gapPos: number, gapNeg: number, gapCeil = 0, stopOnSlant = true): void {
  const c = L.ci; c.gapPos = gapPos; c.gapNeg = gapNeg; c.gapCeil = gapCeil; c.stopOnSlant = stopOnSlant;
  collideRoom(L, height);
}
