import * as THREE from 'three';
import { T } from './tuning';
import { WadData, WadRig, NJ } from './wad';
import { STATE_NAMES } from './stateNames';
import type { CollisionWorld } from '@/level/collision';
import { Hooks } from './hooks';

// Lara — the Tomb Raider engine, not an imitation of it.
//
//   animation  : the real keyframes + per-animation tables from Lara_classic.wad (src/lara/wad.ts)
//   state      : goal-state machine exactly as TR does it: handlers pick a GOAL state from input,
//                the animation's dispatch table decides when (at which frame) it switches, and the
//                animation's own speed/acceleration/commands move her (set-position, jump impulse)
//   logic      : OpenLara's lara.h handlers (s_* = control, c_* = collision), ported 1:1 with TR
//                units (1024 = 2 m block, 256 = 1 click = 0.5 m, 30 ticks/s). Floor/ceiling/wall
//                "sector" queries are answered by your triangle mesh instead of floor-data.
//
// Y is up in the game world; TR-style values (floor/ceiling distances, speeds) are kept in TR units
// and TR signs (negative floor delta = floor is ABOVE her) so the original thresholds apply.

const TICK = 1 / 30;
const S = 1 / 512;               // metres per TR unit
const U = 512;                   // TR units per metre
const WALL = -32512;
const DEEP = 30000;
const D2R = Math.PI / 180;
const wrapPi = (a: number) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

// ---- TR state ids ----
export const ST = {
  WALK: 0, RUN: 1, STOP: 2, JUMP: 3, POSE: 4, BACK_FAST: 5, TURN_R: 6, TURN_L: 7, DEATH: 8, FALL: 9, HANG: 10, REACH: 11, SPLAT: 12,
  LAND: 14, COMPRESS: 15, BACK: 16, GRABBING: 19, TURN_FAST: 20, STEP_R: 21, STEP_L: 22, ROLL_B: 23, SLIDE: 24, JUMP_BACK: 25,
  JUMP_R: 26, JUMP_L: 27, JUMP_UP: 28, FALL_BACK: 29, HANG_L: 30, HANG_R: 31, SLIDE_BACK: 32, ROLL_F: 45, SWAN: 52, FAST_DIVE: 53,
  CROUCH: 71, CRAWL: 80, CRAWL_F: 81, CRAWL_TL: 84, CRAWL_TR: 85, CRAWL_B: 86, CROUCH_TL: 105, CROUCH_TR: 106,
} as const;
// ---- animation indices used by the handlers (same numbering as OpenLara / the TR4 WAD) ----
const A = {
  RUN: 0, STAND_L: 2, STAND_R: 3, STAND: 11, LANDING: 24, FALL_HANG: 98, SMASH_JUMP: 32, FALL_FORTH: 34, CLIMB_3: 42, CLIMB_2: 50,
  SMASH_RUN_L: 53, SMASH_RUN_R: 54, RUN_ASC_L: 55, RUN_ASC_R: 56, WALK_ASC_L: 57, WALK_ASC_R: 58, WALK_DESC_R: 59, WALK_DESC_L: 60,
  BACK_DESC_L: 61, BACK_DESC_R: 62, SLIDE_FORTH: 70, FALL_BACK: 93, HANG: 96, STAND_NORMAL: 103, SLIDE_BACK: 104, ROLL_BEGIN: 146, HANG_TO_CROUCH: 287,
} as const;

export interface LaraInput {
  up: boolean; down: boolean; left: boolean; right: boolean;
  walk: boolean; jump: boolean; action: boolean; roll: boolean; crouch: boolean;
  turnBoost?: boolean;
}
export const emptyInput = (): LaraInput => ({ up: false, down: false, left: false, right: false, walk: false, jump: false, action: false, roll: false, crouch: false });
export interface LaraMods { noGrab: boolean; noJump: boolean; noClimb: boolean; noControl: boolean; speedScale: number; gravityScale: number; slippery: boolean; }
export const defaultMods = (): LaraMods => ({ noGrab: false, noJump: false, noClimb: false, noControl: false, speedScale: 1, gravityScale: 1, slippery: false });

type CT = 'NONE' | 'FRONT' | 'FRONT_CEIL' | 'CEIL' | 'FLOOR_CEIL';
interface Probe { floor: number; ceil: number; }
interface CInfo {
  type: CT; m: Probe; f: Probe; slideHigh: boolean; slideAng: number; ny: number;
  offset: THREE.Vector3; radius: number; gapPos: number; gapNeg: number; gapCeil: number; stopOnSlant: boolean; angle: number;
}
interface Ledge { topY: number; wx: number; wz: number; nx: number; nz: number; headroom: number; dist: number; ny: number; endOk: boolean; }

const SNAP_SKIP = new Set(['hooks', 'rig', 'wad', 'world', 'buf', 'input', 'trace']);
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

export class LaraController {
  readonly hooks: Hooks;
  readonly rig: WadRig;
  readonly wad: WadData;
  world: CollisionWorld | null = null;
  readonly pos = new THREE.Vector3();         // between her feet
  yaw = 0;                                     // radians, + = turn LEFT; facing = (sin, 0, cos)
  health = 100;
  input = emptyInput();
  mods = defaultMods();
  enabled = true;
  lastLand: { fall: number; damage: number } | null = null;
  readonly vis = new THREE.Vector3();
  camHint = { yaw: 0, pitch: 0, dist: 1, look: 0 };
  /** debug sink (recorder): ledge probes and grab / climb decisions with the reason for every refusal */
  trace: ((e: Record<string, unknown>) => void) | null = null;

  // ---- the engine's item state ----
  anim: number = A.STAND_NORMAL;
  frame = 0;
  goal: number = ST.STOP;
  hSpeed = 0; vSpeed = 0; gravity = false;
  moveAngle = 0; turnSpeed = 0; tilt = 0;
  private vSpeedHack = 0;
  private acc = 0;
  private prevPos = new THREE.Vector3();
  private prevYaw = 0;
  private deadTicks = 0;
  private footL = true;
  private ci!: CInfo;
  private buf = new Float32Array(3 + NJ * 4);
  private fallStartY = 0;
  private screamed = false;
  private crouchWanted = false;
  private prevCrouch = false;

  constructor(rig: WadRig, wad: WadData, hooks: Hooks) {
    this.rig = rig; this.wad = wad; this.hooks = hooks;
    this.newCI(); this.animSet(A.STAND_NORMAL, true);
  }

  // =====================================================================================
  // public API (kept stable for the editor, triggers, camera, HUD)
  // =====================================================================================
  get stateId(): number { return this.wad.anims[this.anim].state; }
  get state(): string { return STATE_NAMES[this.stateId] ?? String(this.stateId); }
  get airborne(): boolean { return this.gravity; }
  get hanging(): boolean { const s = this.stateId; return s === ST.HANG || s === ST.HANG_L || s === ST.HANG_R || s === ST.GRABBING; }
  get vy(): number { return -this.vSpeed * 30 * S; }                          // m/s, + = up
  get speedMs(): number { return this.hSpeed * 30 * S; }

  /** full simulation state as plain JSON (for the recorder); everything the next tick depends on */
  snapshot(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(this)) { if (SNAP_SKIP.has(k)) continue; out[k] = ser((this as unknown as Record<string, unknown>)[k]); }
    return out;
  }
  restore(snap: Record<string, unknown>): void {
    const me = this as unknown as Record<string, unknown>;
    for (const k of Object.keys(snap)) {
      if (SNAP_SKIP.has(k)) continue;
      const cur = me[k], v = snap[k];
      if (cur instanceof THREE.Vector3 && v && typeof v === 'object' && '$v3' in v) { const a = (v as { $v3: number[] }).$v3; cur.set(a[0], a[1], a[2]); }
      else me[k] = de(v);
    }
    this.draw();   // not snapRender(): that would zero the tick accumulator and prevPos and shift the sub-tick timing
  }

  warp(p: THREE.Vector3, yaw?: number): void {
    this.pos.copy(p); if (yaw !== undefined) this.yaw = yaw;
    this.hSpeed = 0; this.vSpeed = 0; this.gravity = false; this.turnSpeed = 0; this.tilt = 0; this.vis.set(0, 0, 0);
    this.health = T.maxHealth; this.deadTicks = 0; this.moveAngle = this.yaw; this.crouchWanted = false;
    this.animSet(A.STAND_NORMAL, true);
    this.snapRender();
  }
  teleport(p: THREE.Vector3, yaw?: number): void {
    this.pos.copy(p); if (yaw !== undefined) this.yaw = yaw;
    this.vis.set(0, 0, 0); this.hSpeed = 0;
    if (this.stateId !== ST.DEATH) { this.animSet(A.FALL_FORTH, true); this.vSpeed = 0; this.gravity = true; this.fallStartY = p.y; }
    this.snapRender();
  }
  impulse(forwardMs: number, upMs: number, heading = this.yaw): void {
    if (this.stateId === ST.DEATH) return;
    this.moveAngle = heading; this.yaw = heading;
    this.animSet(A.FALL_FORTH, true);
    this.hSpeed = (forwardMs / 30) * U; this.vSpeed = -(upMs / 30) * U; this.gravity = true; this.fallStartY = this.pos.y;
    this.hooks.emit('impulse', { kind: 'external', hSpeed: forwardMs, vy: upMs });
  }
  heal(n: number): void { this.health = Math.min(T.maxHealth, this.health + n); }
  damage(n: number, cause = 'trigger'): void {
    if (this.stateId === ST.DEATH || n <= 0) return;
    this.health = Math.max(0, this.health - n);
    this.hooks.emit('damage', { amount: n, health: this.health, cause });
    if (this.health <= 0) this.hooks.emit('death', { cause, pos: this.pos.clone() });
  }
  kill(cause = 'trigger'): void { this.damage(this.health + 1, cause); }

  tick(dt: number): void {
    this.acc += dt;
    let n = 0;
    while (this.acc >= TICK && n++ < 6) { this.acc -= TICK; this.logicTick(); }
    this.vis.multiplyScalar(Math.exp(-14 * dt));
  }

  renderFrame(): void { this.draw(); }

  snapRender(): void { this.prevPos.copy(this.pos); this.prevYaw = this.yaw; this.acc = 0; this.draw(); }

  /** pose lab */
  previewClip(ai: number, frameOffset: number): void { this.wad.sample(ai, this.wad.anims[ai].fs + frameOffset, this.buf); this.rig.apply(this.buf); }

  describe(): string { return `${this.state}  anim ${this.anim}  f ${this.frame}  v ${this.speedMs.toFixed(1)} m/s  hp ${this.health}`; }

  // =====================================================================================
  // render
  // =====================================================================================
  private draw(): void {
    const a = this.wad.anims[this.anim];
    const alpha = Math.min(1, this.acc / TICK);
    const f = Math.min(a.fe, this.frame + alpha);
    this.wad.sample(this.anim, f, this.buf);
    this.rig.apply(this.buf);
    const r = this.rig.root;
    r.position.lerpVectors(this.prevPos, this.pos, alpha).add(this.vis);
    r.rotation.y = this.prevYaw + wrapPi(this.yaw - this.prevYaw) * alpha;
    r.rotation.z = -this.tilt * 0.5;
  }

  // =====================================================================================
  // engine core: animation
  // =====================================================================================
  private animSet(index: number, updateState: boolean, frameOffset = 0): void {
    const a = this.wad.anims[index];
    const old = this.stateId;
    this.anim = index; this.frame = a.fs + frameOffset;
    if (updateState) this.goal = a.state;
    if (a.state !== old) this.hooks.emit('state', { from: STATE_NAMES[old], to: STATE_NAMES[a.state], pos: this.pos.clone() });
  }

  private animProcess(): void {
    let a = this.wad.anims[this.anim];
    const oldState = a.state;
    this.frame++;
    // state change: the dispatch for the CURRENT GOAL whose frame window contains the current frame
    const ds = a.sc.get(this.goal);
    if (ds && this.goal !== a.state) {
      for (const d of ds) {
        if (this.frame >= d.in && this.frame <= d.out && this.wad.anims[d.anim]) { this.anim = d.anim; this.frame = d.frame; a = this.wad.anims[this.anim]; break; }
      }
    }
    // end of animation: commands, then continue into the next one
    if (this.frame > a.fe) {
      for (const c of a.cmd) {
        if (c[0] === 1 && Math.abs(c[1]) < 8192 && Math.abs(c[2]) < 8192 && Math.abs(c[3]) < 8192) {      // set position (local to her facing)
          const rx = c[1] * S, rz = c[3] * S;
          this.pos.x += -rx * Math.cos(this.yaw) + rz * Math.sin(this.yaw);
          this.pos.z += rx * Math.sin(this.yaw) + rz * Math.cos(this.yaw);
          this.pos.y += -c[2] * S;
          this.prevPos.copy(this.pos);
        } else if (c[0] === 2) {                                                                            // jump impulse
          this.vSpeed = this.vSpeedHack ? -this.vSpeedHack : c[1];
          this.vSpeedHack = 0;
          this.hSpeed = c[2];
          this.gravity = true; this.fallStartY = this.pos.y; this.screamed = false;
        }
      }
      const nx = a.next, nf = a.nextFrame;
      if (this.wad.anims[nx]) { this.anim = nx; this.frame = nf; a = this.wad.anims[this.anim]; }
    }
    const ns = a.state;
    if (ns !== oldState) this.hooks.emit('state', { from: STATE_NAMES[oldState], to: STATE_NAMES[ns], pos: this.pos.clone() });

    // speed / gravity (TR AnimateItem)
    const k = this.mods.speedScale;
    if (this.gravity) {
      const prev = a.speed + a.accel * (this.frame - 1 - a.fs), now = a.speed + a.accel * (this.frame - a.fs);
      this.hSpeed += now - prev;
      const g = this.mods.gravityScale;
      this.vSpeed += (this.vSpeed < 128 ? 6 : 1) * g;
      this.pos.y -= this.vSpeed * S;
    } else {
      this.hSpeed = (a.speed + a.accel * (this.frame - a.fs));
    }
    this.pos.x += Math.sin(this.moveAngle) * this.hSpeed * S * k;
    this.pos.z += Math.cos(this.moveAngle) * this.hSpeed * S * k;

    // per-frame commands (sounds / effects)
    for (const c of a.cmd) {
      if ((c[0] === 5 || c[0] === 6) && c[1] === this.frame) {
        const id = c[2] & 0x3fff, flags = c[2] >> 14;
        this.hooks.emit('anim', { anim: this.anim, kind: c[0] === 5 ? 'sound' : 'effect', id, flags, state: STATE_NAMES[a.state] });
        if (c[0] === 6 && id === 0) { this.yaw += Math.PI; this.moveAngle += Math.PI; this.prevYaw = this.yaw; }
        if (c[0] === 6 && id === 32) { this.hooks.emit('footstep', { foot: this.footL ? 'L' : 'R', pos: this.pos.clone(), state: STATE_NAMES[a.state], speed: this.speedMs }); this.footL = !this.footL; }
      }
    }
  }

  // =====================================================================================
  // collision core (answers TR's cinfo from the mesh)
  // =====================================================================================
  private newCI(): void {
    this.ci = { type: 'NONE', m: { floor: 0, ceil: 0 }, f: { floor: 0, ceil: 0 }, slideHigh: false, slideAng: 0, ny: 1, offset: new THREE.Vector3(), radius: 100, gapPos: 384, gapNeg: -384, gapCeil: 0, stopOnSlant: false, angle: 0 };
  }

  private probe(x: number, z: number, height: number, wallFrom?: THREE.Vector3): { p: Probe; hit: { y: number; ny: number; nx: number; nz: number } | null } {
    const w = this.world;
    if (!w) return { p: { floor: 0, ceil: -DEEP }, hit: null };
    const yTop = this.pos.y + height * S;
    const fl = w.floor(x, z, yTop, this.pos.y - 25);
    let floor: number, ceil: number;
    if (fl) {
      floor = (this.pos.y - fl.y) * U;
      const c = w.ceiling(x, z, fl.y + 0.02, yTop + 25);
      ceil = c ? (yTop - c.y) * U : -DEEP;
    } else {
      // nothing under head height: a solid column (wall) or a bottomless hole
      let solid = false;
      if (wallFrom) {
        const dx = x - wallFrom.x, dz = z - wallFrom.z, l = Math.hypot(dx, dz) || 1;
        for (const hh of [0.5, 1.0]) {
          const r = w.ray(wallFrom.x, this.pos.y + hh, wallFrom.z, dx / l, 0, dz / l, l);
          if (r && Math.abs(r.ny) < 0.6) { solid = true; break; }
        }
      }
      floor = solid ? WALL : DEEP; ceil = solid ? WALL : -DEEP;
    }
    return { p: { floor, ceil }, hit: fl };
  }

  /** TR collideRoom(): fills ci.m / ci.f / ci.type / ci.offset for movement toward ci.angle */
  private collideRoom(height: number): void {
    const ci = this.ci, p = this.pos;
    const r = ci.radius * S, dx = Math.sin(ci.angle), dz = Math.cos(ci.angle);
    ci.offset.set(0, 0, 0); ci.type = 'NONE';
    const m = this.probe(p.x, p.z, height);
    const f = this.probe(p.x + dx * r, p.z + dz * r, height, p);
    ci.m = m.p; ci.f = f.p;
    const hit = m.hit;
    ci.ny = hit ? hit.ny : 1;
    const slideCos = Math.cos(T.slideSlopeDeg * D2R);
    ci.slideHigh = (!!hit && hit.ny < slideCos) || (this.mods.slippery && !!hit);
    if (hit) ci.slideAng = Math.atan2(hit.nx, hit.nz);
    // sphere push-out (walls at body height) -> offset
    const w = this.world;
    if (w) {
      const c = new THREE.Vector3(), n = new THREE.Vector3();
      const R = 100 * S, base = (384 * S) + 0.02;
      const hs = height > 800 ? [base, 1.05, height * S - R] : height < 600 ? [base, height * S - R] : [base, 1.0, height * S - R];   // crouched: no chest sphere
      let ox = 0, oz = 0, ceilHit = false;
      for (const h of hs) {
        c.set(p.x + ox, p.y + h, p.z + oz);
        if (w.pushOut(c, R, n)) { ox = c.x - p.x; oz = c.z - p.z; if (n.y < -0.5) ceilHit = true; }
      }
      ci.offset.set(ox, 0, oz);
      if (ceilHit && ci.m.ceil > -64) ci.type = 'CEIL';
      const mv = ox * dx + oz * dz;                       // pushed against the movement direction?
      if (mv < -0.02) ci.type = 'FRONT';
    }
    // TR floor / ceiling rules for the front probe
    const bad = ci.f.floor === WALL || ci.f.floor < ci.gapNeg || ci.f.floor > ci.gapPos;
    if (bad) {
      ci.type = 'FRONT';
      if (ci.f.floor !== WALL) {
        // TR's collision shift: the floor ahead is a drop/step she may not take, so push her back until the probe is legal
        // again — an invisible wall exactly at the edge (this is what makes Walk stop AT the edge instead of over it)
        let sft = 0.02; const maxS = r + 0.35;
        for (; sft <= maxS; sft += 0.02) {
          const q = this.probe(p.x + dx * (r - sft), p.z + dz * (r - sft), height, p).p;
          if (!(q.floor === WALL || q.floor < ci.gapNeg || q.floor > ci.gapPos)) break;
        }
        if (sft <= maxS) { ci.offset.x -= dx * sft; ci.offset.z -= dz * sft; }
      }
    }
    else if (ci.stopOnSlant && f.hit && f.hit.ny < slideCos && ci.f.floor < ci.m.floor) ci.type = 'FRONT';
    if (ci.f.ceil !== WALL && ci.f.ceil > ci.gapCeil) ci.type = ci.type === 'FRONT' ? 'FRONT' : 'FRONT_CEIL';
    if (ci.type === 'NONE' && ci.m.ceil > ci.gapCeil && ci.m.ceil !== -DEEP) ci.type = 'CEIL';
  }

  /** deltaDeg in TR convention: + = to her RIGHT. (this world's yaw is + = LEFT, hence the minus) */
  private cAngle(deltaDeg: number): void { this.moveAngle = this.yaw - deltaDeg * D2R; this.ci.angle = this.moveAngle; }
  private applyOffset(): void { this.pos.add(this.ci.offset); this.ci.offset.set(0, 0, 0); }

  private cDefault(): void { const c = this.ci; c.gapPos = 384; c.gapNeg = -384; c.gapCeil = 0; c.stopOnSlant = true; this.collideRoom(762); }

  private checkCeiling(): boolean {
    if (this.ci.type !== 'CEIL' && this.ci.type !== 'FLOOR_CEIL') return false;
    this.animSet(A.STAND, true); this.goal = this.stateId; this.hSpeed = 0; this.vSpeed = 0; this.gravity = false;
    return true;
  }
  private checkWall(stopGoal: number = ST.STOP): boolean {
    const c = this.ci;
    if (c.type === 'FRONT' || c.type === 'FRONT_CEIL') {
      this.applyOffset(); this.goal = stopGoal; this.hSpeed = 0; this.gravity = false; return true;
    }
    this.applyOffset();
    return false;
  }
  private checkSlide(): boolean {
    const c = this.ci;
    if (!c.slideHigh) return false;
    this.applyOffset();
    const real = c.slideAng;
    if (Math.abs(wrapPi(real - this.yaw)) <= Math.PI / 2) {
      if (this.stateId !== ST.SLIDE) this.animSet(A.SLIDE_FORTH, true);
      this.moveAngle = real; this.yaw = real;
    } else {
      if (this.stateId !== ST.SLIDE_BACK) this.animSet(A.SLIDE_BACK, true);
      this.moveAngle = real; this.yaw = real + Math.PI;
    }
    this.hooks.emit('slide', { slopeDeg: Math.acos(Math.min(1, c.ny)) / D2R });
    return true;
  }
  private checkFall(height: number, anim: number = A.FALL_FORTH): boolean {
    if (this.ci.m.floor <= height) return false;
    this.animSet(anim, true);
    this.vSpeed = 0; this.gravity = true; this.fallStartY = this.pos.y; this.screamed = false;
    return true;
  }
  private snapFloor(): void { this.pos.y -= this.ci.m.floor * S; }

  private checkLanding(): boolean {
    const v = this.vSpeed;
    const fall = this.fallStartY - this.pos.y;
    let dmg = 0;
    if (v > 140) dmg = v > 154 ? T.maxHealth : (Math.pow(v - 140, 2) * T.maxHealth) / 196;
    this.lastLand = { fall, damage: dmg };
    this.hooks.emit('land', { fall, damage: dmg, speed: v * 30 * S, pos: this.pos.clone() });
    if (dmg > 0) this.damage(Math.ceil(dmg), 'fall');
    return this.health <= 0;
  }

  // ---- ledges (TR floor-delta semantics: negative = ledge is above her) ----
  private findLedge(heading: number, heights: number[], reach: number, topMin: number, topMax: number, at = this.pos, strict = false): Ledge | null {
    const w = this.world; if (!w) return null;
    const fx = Math.sin(heading), fz = Math.cos(heading);
    // nearest wall hit over all probe heights (a hole at one height must not hide the wall at another);
    // steep or overhanging faces (anything the ledge test can not stand on, ~37°+ off vertical) count as wall so slanted brickwork can be climbed like a vertical face
    let wall: ReturnType<CollisionWorld['ray']> = null;
    for (const h of heights) {
      const r = w.ray(at.x, at.y + h, at.z, fx, 0, fz, reach);
      if (r && Math.abs(r.ny) < 0.8 && (!wall || r.t < wall.t)) wall = r;
    }
    const tr = this.trace;
    const head = tr ? { at: [at.x, at.y, at.z], heading, heights, reach, topMin, topMax } : null;
    if (!wall) { tr?.({ t: 'ledge', why: 'no-wall', ...head }); return null; }
    const nl = Math.hypot(wall.nx, wall.nz) || 1, nx = wall.nx / nl, nz = wall.nz / nl;
    if (-(nx * fx + nz * fz) < Math.cos(40 * D2R)) { tr?.({ t: 'ledge', why: 'wall-angle', wall: [wall.x, wall.y, wall.z], n: [wall.nx, wall.ny, wall.nz], ...head }); return null; }
    // ledge top: sample across the wall (centre first) so a hole / window right in front doesn't veto the climb
    const tx = -nz, tz = nx, okCos = Math.cos(T.walkSlopeDeg * D2R) - 0.06;
    let top: { y: number; ny: number } | null = null, topSide: { y: number; ny: number } | null = null;
    const probes: unknown[] = [];
    for (const off of strict ? [0] : [0, 0.25, -0.25, 0.5, -0.5]) {   // strict (shimmy look-ahead): the ledge must really be under the hands
      const t = w.floor(wall.x - nx * 0.12 + tx * off, wall.z - nz * 0.12 + tz * off, topMax, topMin);
      if (tr) probes.push({ off, y: t ? t.y : null, ny: t ? t.ny : null });
      if (!t || t.ny < okCos || t.y < wall.y - 0.02) continue;
      if (off === 0) { top = t; break; }
      if (!topSide || t.y > topSide.y) topSide = t;
    }
    top = top ?? topSide;
    if (!top) { tr?.({ t: 'ledge', why: 'no-top', wall: [wall.x, wall.y, wall.z], n: [nx, nz], probes, ...head }); return null; }
    const c = w.ceiling(wall.x - nx * 0.3, wall.z - nz * 0.3, top.y + 0.02, top.y + 6);
    const ex = wall.x - nx * 0.5, ez = wall.z - nz * 0.5;
    const eh = w.floor(ex, ez, top.y + 0.25, top.y - 0.25);
    const res = { topY: top.y, wx: wall.x, wz: wall.z, nx, nz, headroom: c ? c.y - top.y : 99, dist: wall.t, ny: top.ny, endOk: !!eh && eh.ny >= 0.8 };
    tr?.({ t: 'ledge', why: 'found', wall: [wall.x, wall.y, wall.z], probes, ledge: res, ...head });
    return res;
  }

  private checkGrabInput(): boolean { return !this.inp().action || this.mods.noGrab; }   // true = NOT grabbing (OpenLara c_checkGrab)

  /** OpenLara c_checkClimbUp, with the standing-climb ranges from the tables */
  private checkClimbUp(): boolean {
    if (this.mods.noClimb || this.checkGrabInput()) return false;
    const y = this.pos.y;
    const L = this.findLedge(this.yaw, [0.6, 1.0, 1.5, 2.2, 2.9, 3.4], 0.2 + 0.45, y + 384 * S, y + 1.95 * 2);
    if (!L) return this.no('climb', 'no-ledge');
    const rel = -(L.topY - y) * U;                   // TR floor delta, negative
    if (Math.abs(wrapPi(Math.atan2(-L.nx, -L.nz) - this.yaw)) > 30 * D2R) return this.no('climb', 'facing-off', { diffDeg: wrapPi(Math.atan2(-L.nx, -L.nz) - this.yaw) / D2R });
    const align = () => { this.yaw = Math.atan2(-L.nx, -L.nz); this.moveAngle = this.yaw; this.pos.x = L.wx + L.nx * 100 * S; this.pos.z = L.wz + L.nz * 100 * S; };
    const low = L.headroom < T.standHeight;                       // not enough room to end standing
    const lowOk = !low || (T.lowCeilingClimb && L.headroom >= T.crouchClearance);   // …but enough to end crouched
    if (rel >= -640 && rel <= -384) {
      if (!lowOk || !L.endOk) return this.no('climb', 'CLIMB_2 blocked', { lowOk, endOk: L.endOk, headroom: L.headroom, rel });
      if (low) this.crouchWanted = true;                          // she comes out of the climb straight into a crouch
      this.animSet(A.CLIMB_2, true); this.pos.y -= (512 + rel) * -1 * S * -1; this.pos.y += (512 + rel) * -S;
      align(); this.hooks.emit('climb', { kind: 'CLIMB_2', rise: L.topY - y, ledgeY: L.topY }); return true;
    }
    if (rel >= -896 && rel < -640) {
      if (!lowOk || !L.endOk) return this.no('climb', 'CLIMB_3 blocked', { lowOk, endOk: L.endOk, headroom: L.headroom, rel });
      if (low) this.crouchWanted = true;
      this.animSet(A.CLIMB_3, true); this.pos.y += (768 + rel) * -S;
      align(); this.hooks.emit('climb', { kind: 'CLIMB_3', rise: L.topY - y, ledgeY: L.topY }); return true;
    }
    if (rel >= -1920 && rel < -896) {
      this.animSet(A.STAND, true); this.goal = ST.JUMP_UP;
      this.vSpeedHack = Math.sqrt(-2 * 6 * (rel + 800)) + 3;
      align(); this.animProcess();
      this.hooks.emit('climb', { kind: 'JUMP_UP', rise: L.topY - y, ledgeY: L.topY }); return true;
    }
    return this.no('climb', 'rise-out-of-range', { rel, topY: L.topY, y });
  }

  /** records why a grab / climb was refused (only when a recorder is attached) and returns false */
  private no(what: string, why: string, extra: Record<string, unknown> = {}): false {
    this.trace?.({ t: what, why, ...extra });
    return false;
  }

  /** OpenLara c_checkHang: hands cross a ledge top this tick */
  private checkHang(heightUnits: number): boolean {
    if (this.checkGrabInput()) return false;
    const handsNow = this.pos.y + heightUnits * S;
    const span = Math.abs(this.vSpeed) * S + T.grabTolerance;
    const lo = handsNow - span, hi = handsNow + span;
    const heading = this.stateId === ST.REACH || this.stateId === ST.JUMP_UP ? this.yaw : this.moveAngle;
    const L = this.findLedge(heading, [heightUnits * S - 0.3], 0.2 + 0.6 + Math.abs(this.hSpeed) * S, lo, hi);
    if (!L) return this.no('hang', 'no-ledge', { lo, hi });
    if (L.headroom < T.hangClearance) return this.no('hang', 'headroom', { headroom: L.headroom });
    if (this.stateId === ST.REACH && this.ci.m.floor < 200) return this.no('hang', 'floor-too-close', { floor: this.ci.m.floor });
    // crossing test on the hand height (h = ledge - hands in TR terms)
    const h = (handsNow - L.topY) * U, v = h + this.vSpeed;
    if ((h < 0 && v < 0) || (h > 0 && v > 0)) return this.no('hang', 'not-crossed', { h, v, topY: L.topY, handsNow });
    const was = this.stateId;
    this.yaw = Math.atan2(-L.nx, -L.nz); this.moveAngle = this.yaw;
    this.animSet(A.HANG, true, was === ST.REACH ? 0 : 12);
    const top = this.wad.top(this.anim, this.frame) * S;
    const before = this.pos.clone();
    this.pos.set(L.wx + L.nx * 100 * S, L.topY - top, L.wz + L.nz * 100 * S);
    this.vis.add(before.sub(this.pos));
    this.gravity = false; this.hSpeed = 0; this.vSpeed = 0;
    this.hooks.emit('grab', { ledgeY: L.topY, pos: this.pos.clone() });
    return true;
  }

  // =====================================================================================
  // per-tick update
  // =====================================================================================
  private inp(): LaraInput { return (this.mods.noControl || !this.enabled) ? emptyInput() : this.input; }

  private logicTick(): void {
    this.prevPos.copy(this.pos); this.prevYaw = this.yaw;
    this.newCI();
    this.ci.radius = 100;
    {   // C toggles crouch (only while she is standing/crouching/crawling)
      const i = this.inp(), sid = this.stateId;
      const ground = sid === ST.STOP || sid === ST.POSE || sid === ST.LAND || sid === ST.CROUCH || sid === ST.CRAWL || sid === ST.CRAWL_F || sid === ST.CRAWL_B
        || sid === ST.CRAWL_TL || sid === ST.CRAWL_TR || sid === ST.CROUCH_TL || sid === ST.CROUCH_TR;
      if (i.crouch && !this.prevCrouch && ground) this.crouchWanted = !this.crouchWanted;
      this.prevCrouch = i.crouch;
    }
    this.sHandler();
    this.tilt = this.tilt > 0 ? Math.max(0, this.tilt - D2R) : Math.min(0, this.tilt + D2R);
    this.turnSpeed = this.turnSpeed > 0 ? Math.max(0, this.turnSpeed - 2 * D2R) : Math.min(0, this.turnSpeed + 2 * D2R);
    this.yaw += this.turnSpeed;          // + = left in this world (input maps left to +)
    this.animProcess();
    this.cHandler();
    if (this.pos.y < -300) this.damage(9999, 'void');
    if (this.health <= 0 && this.stateId === ST.DEATH) {
      this.deadTicks++;
      if (this.deadTicks === Math.round(T.respawnDelay * 30)) this.hooks.emit('respawn_request', {});
    }
    this.updateCamHint();
  }

  // ---- s_* helpers (TR "control") ----
  private sCheckDeath(deathState: number): boolean {
    if (this.health <= 0) { this.goal = deathState; return true; }
    return false;
  }
  /** turn: dir +1 = left (input.left), -1 = right. maxSpeed in degrees/tick */
  private sRotate(maxSpeed: number, tilt: number): void {
    const i = this.inp();
    const acc = (9 / 4) * D2R, max = maxSpeed * D2R * (i.turnBoost ? 1.7 : 1);
    if (i.left) { this.turnSpeed = Math.min(this.turnSpeed + acc, max); this.tilt = Math.max(this.tilt - tilt * 1.5 * D2R, -11 * D2R); }
    else if (i.right) { this.turnSpeed = Math.max(this.turnSpeed - acc, -max); this.tilt = Math.min(this.tilt + tilt * 1.5 * D2R, 11 * D2R); }
  }
  private sCheckFall(): boolean {
    if (this.vSpeed > 131) { this.goal = this.stateId === ST.SWAN ? ST.FAST_DIVE : ST.FALL; return true; }
    return false;
  }
  /** can she move toward (angleDeltaTR) for `radius` units without hitting something (OpenLara s_checkFront) */
  private sCheckFront(angleDeltaDeg: number, radius: number): boolean {
    const saveCI = this.ci, saveMove = this.moveAngle;
    this.newCI();
    const c = this.ci;
    c.radius = radius; c.angle = this.yaw - angleDeltaDeg * D2R; c.gapPos = DEEP; c.gapNeg = -384; c.stopOnSlant = true; c.gapCeil = 0;
    if (this.inp().walk) c.gapPos = 384;      // Walk held = 'safe walk': never step off a drop deeper than 384 u (0.75 m)
    this.collideRoom(762);
    const blocked = c.type === 'FRONT' || c.type === 'FRONT_CEIL';
    this.ci = saveCI; this.moveAngle = saveMove;
    return !blocked;
  }
  private sGetFront(angleDeltaDeg: number): boolean {
    // floor 256 units ahead (OpenLara s_getFront): not a wall and not more than a step higher
    const a = this.yaw - angleDeltaDeg * D2R, x = this.pos.x + Math.sin(a) * 0.5, z = this.pos.z + Math.cos(a) * 0.5;
    const p = this.probe(x, z, 762, this.pos).p;
    return p.floor !== WALL && p.floor >= -384;
  }
  private sCheckWalk(stopState: number): void {
    const i = this.inp();
    if (i.up && this.sCheckFront(0, 104)) this.goal = i.walk ? ST.WALK : ST.RUN; else this.goal = stopState;
  }
  private sCheckRoll(): boolean {
    const i = this.inp();
    if (this.mods.noJump) return false;
    if ((i.up && i.down) || i.roll) {
      const s = this.stateId;
      if (s === ST.RUN || s === ST.STOP) { this.animSet(A.ROLL_BEGIN, true, 2); this.goal = ST.STOP; this.hooks.emit('roll', {}); return true; }
    }
    return false;
  }

  private sHandler(): void {
    const i = this.inp(), s = this.stateId;
    const G = (g: number) => { this.goal = g; };
    switch (s) {
      case ST.WALK:
        if (this.sCheckDeath(ST.STOP)) return;
        this.sRotate(4, 0); this.sCheckWalk(ST.STOP); break;
      case ST.RUN:
        if (this.sCheckDeath(ST.DEATH)) return;
        if (this.sCheckRoll()) return;
        this.sRotate(8, 1);
        if (i.jump && !this.gravity && !this.mods.noJump) G(ST.JUMP); else this.sCheckWalk(ST.STOP);
        break;
      case ST.STOP: case ST.POSE: case ST.LAND: {
        if (this.sCheckDeath(ST.DEATH)) return;
        if (this.sCheckRoll()) return;
        G(ST.STOP);
        if (this.crouchWanted && !this.mods.noJump) { G(ST.CROUCH); break; }
        if (i.walk) {
          if (i.left && this.sCheckFront(-90 * 1, 116)) G(ST.STEP_L);
          else if (i.right && this.sCheckFront(90, 116)) G(ST.STEP_R);
        } else {
          if (i.left) G(ST.TURN_L); else if (i.right) G(ST.TURN_R);
        }
        if (i.jump && !this.mods.noJump) G(ST.COMPRESS);
        else if (i.up && this.sCheckFront(0, 104)) { if (i.walk) { this.sRotate(4, 0); G(ST.WALK); } else { this.sRotate(8, 1); G(ST.RUN); } }
        else if (i.down && this.sCheckFront(180, 104)) { if (i.walk) { this.sRotate(4, 0); G(ST.BACK); } else G(ST.BACK_FAST); }
        break;
      }
      case ST.JUMP:
        if (this.goal === ST.SWAN || this.goal === ST.REACH) G(ST.JUMP);
        if (this.goal !== ST.DEATH && this.goal !== ST.STOP && this.goal !== ST.RUN) {
          if (i.action && !this.mods.noGrab) G(ST.REACH);
          if (i.walk) G(ST.SWAN);
          this.sCheckFall();
        }
        this.sRotateAir();
        break;
      case ST.BACK_FAST: this.sRotate(6, 0); G(ST.STOP); break;
      case ST.TURN_R: case ST.TURN_L: {
        if (this.sCheckDeath(ST.STOP)) return;
        const left = s === ST.TURN_L;
        // this world: left = +turn. TR: hold turns accelerate into the fast turn
        this.turnSpeed += (left ? 1 : -1) * (9 / 4) * D2R;
        if (Math.abs(this.turnSpeed) > 4 * D2R && !i.walk) G(ST.TURN_FAST);
        if (this.goal === s) this.turnSpeed = Math.max(-4 * D2R, Math.min(4 * D2R, this.turnSpeed));
        this.sCheckWalk(((left && i.left) || (!left && i.right)) ? this.goal : ST.STOP);
        break;
      }
      case ST.TURN_FAST:
        if (this.sCheckDeath(ST.STOP)) return;
        if (this.turnSpeed > 0) { this.turnSpeed = 8 * D2R; if (!i.left) G(ST.STOP); }
        else { this.turnSpeed = -8 * D2R; if (!i.right) G(ST.STOP); }
        break;
      case ST.DEATH: break;
      case ST.FALL:
        this.hSpeed *= 0.95;
        if (this.vSpeed >= 154 && !this.screamed) { this.screamed = true; this.hooks.emit('scream', {}); }
        break;
      case ST.HANG:
        if (i.left && this.canShimmy(-90)) G(ST.HANG_L); else if (i.right && this.canShimmy(90)) G(ST.HANG_R);
        break;
      case ST.REACH: this.sCheckFall(); break;
      case ST.COMPRESS:
        if (i.up && this.sGetFront(0)) G(ST.JUMP);
        else if (i.left && this.sGetFront(-90)) G(ST.JUMP_L);
        else if (i.right && this.sGetFront(90)) G(ST.JUMP_R);
        else if (i.down && this.sGetFront(180)) G(ST.JUMP_BACK);
        this.sCheckFall();
        break;
      case ST.BACK:
        if (this.sCheckDeath(ST.STOP)) return;
        G(i.walk && i.down ? ST.BACK : ST.STOP); this.sRotate(4, 0); break;
      case ST.STEP_R:
        if (this.sCheckDeath(ST.STOP)) return;
        if (!(i.walk && i.right)) G(ST.STOP); break;
      case ST.STEP_L:
        if (this.sCheckDeath(ST.STOP)) return;
        if (!(i.walk && i.left)) G(ST.STOP); break;
      case ST.SLIDE: if (i.jump && !this.mods.noJump) G(ST.JUMP); break;
      case ST.SLIDE_BACK: if (i.jump && !this.mods.noJump) G(ST.JUMP_BACK); break;
      case ST.JUMP_BACK:
        if (this.sCheckFall()) return;
        if (this.goal === ST.RUN) G(ST.STOP);
        break;
      case ST.JUMP_R: case ST.JUMP_L: this.sCheckFall(); break;
      case ST.JUMP_UP:        // TR4 lara_as_upjump: forward speed is steered every tick, for the whole jump
        if (this.sCheckFall()) break;
        if (i.up) this.hSpeed = Math.min(this.hSpeed + 2, 5);
        else if (i.down) this.hSpeed = Math.max(this.hSpeed - 2, -5);
        else this.hSpeed = this.hSpeed < 0 ? -2 : 2;
        break;
      case ST.FALL_BACK:
        this.sCheckFall();
        if (i.action && !this.mods.noGrab) G(ST.REACH);
        break;
      case ST.HANG_L: if (!i.left || !this.canShimmy(-90)) G(ST.HANG); break;
      case ST.HANG_R: if (!i.right || !this.canShimmy(90)) G(ST.HANG); break;
      case ST.SWAN: this.sCheckFall(); break;
      case ST.FAST_DIVE: break;
      // ---- TR4 crouch / crawl ----
      case ST.CROUCH:
        G(ST.CROUCH);
        if (!this.crouchWanted && this.canStand()) G(ST.STOP);
        else if (i.left) { this.turnSpeed = 4.2 * D2R; G(ST.CROUCH_TL); }
        else if (i.right) { this.turnSpeed = -4.2 * D2R; G(ST.CROUCH_TR); }
        else if (i.up || i.down) G(ST.CRAWL);
        break;
      case ST.CROUCH_TL: this.turnSpeed = 4.2 * D2R; if (!i.left) G(ST.CROUCH); break;
      case ST.CROUCH_TR: this.turnSpeed = -4.2 * D2R; if (!i.right) G(ST.CROUCH); break;
      case ST.CRAWL:
        G(ST.CRAWL);
        if (i.up) G(ST.CRAWL_F); else if (i.down) G(ST.CRAWL_B);
        else if (i.left) { this.turnSpeed = 4.2 * D2R; G(ST.CRAWL_TL); } else if (i.right) { this.turnSpeed = -4.2 * D2R; G(ST.CRAWL_TR); }
        else if (!this.crouchWanted && this.canStand()) G(ST.CROUCH);
        break;
      case ST.CRAWL_F:
        G(i.up ? ST.CRAWL_F : ST.CRAWL);
        if (i.left) this.turnSpeed = 3.2 * D2R; else if (i.right) this.turnSpeed = -3.2 * D2R;
        break;
      case ST.CRAWL_B:
        G(i.down ? ST.CRAWL_B : ST.CRAWL);
        if (i.left) this.turnSpeed = 3.2 * D2R; else if (i.right) this.turnSpeed = -3.2 * D2R;
        break;
      case ST.CRAWL_TL: this.turnSpeed = 4.2 * D2R; if (!i.left) G(ST.CRAWL); break;
      case ST.CRAWL_TR: this.turnSpeed = -4.2 * D2R; if (!i.right) G(ST.CRAWL); break;
      default: break;
    }
  }
  /** enough room above her to stand (T.standHeight)? */
  private canStand(): boolean {
    const c = this.world?.ceiling(this.pos.x, this.pos.z, this.pos.y + 0.3, this.pos.y + 6);
    return !c || c.y - this.pos.y >= T.standHeight;
  }
  private sRotateAir(): void {
    const i = this.inp();
    const a = 3 * D2R / 1;     // LARA_TURN_JUMP 3 deg/tick
    if (i.left) this.turnSpeed = Math.min(this.turnSpeed + (9 / 4) * D2R, a);
    else if (i.right) this.turnSpeed = Math.max(this.turnSpeed - (9 / 4) * D2R, -a);
  }

  // ---- c_* (TR "collision") ----
  private cStep(): void {
    const c = this.ci; c.gapPos = 128; c.gapNeg = -128; c.gapCeil = 0; c.stopOnSlant = true;
    this.collideRoom(762);
    if (this.checkCeiling()) return;
    if (this.checkWall()) this.animSet(A.STAND, true);
    if (this.checkSlide()) return;
    this.snapFloor();
  }
  private cJump(): void {
    const c = this.ci, s = this.stateId;
    c.gapPos = DEEP; c.gapNeg = s === ST.REACH ? 0 : -384; c.gapCeil = 192;
    this.collideRoom(s === ST.JUMP_UP ? 870 : 762);
    if ((s === ST.REACH || s === ST.JUMP_UP) && this.checkHang(s === ST.JUMP_UP ? 870 : 870)) return;
    this.applyOffset();
    const slide = s === ST.FALL || s === ST.REACH || s === ST.JUMP_UP;
    if (s === ST.JUMP_UP && c.type === 'FRONT_CEIL' && this.frontLedgeAbove()) c.type = 'FRONT';   // TR: that front sector is a wall up to the ledge top, not a low ceiling
    const headIn = c.m.ceil >= 0 && c.m.ceil !== -DEEP;                // TR: mid_ceiling >= 0 is COLL_TOP whatever else (a wall in front) was hit
    if (c.type === 'CEIL' || headIn || (slide && c.type === 'FRONT_CEIL')) { if (this.vSpeed <= 0) this.vSpeed = 1; }
    else if (!slide && (c.type === 'FRONT' || c.type === 'FRONT_CEIL')) {
      this.animSet(A.SMASH_JUMP, true, 1);
      this.moveAngle += Math.PI; this.hSpeed /= 4; if (this.vSpeed <= 0) this.vSpeed = 1;
      this.hooks.emit('smash', {});
    }
    this.cFall();
  }
  /** The 'ceiling' ahead is the underside of a slab whose flat top is within reach: in TR's sector grid that column is a
   *  wall up to the ledge (COLL_FRONT, grabbable), never COLL_TOP_FRONT. Mesh levels need the test spelled out. */
  private frontLedgeAbove(): boolean {
    const w = this.world; if (!w) return false;
    const r = this.ci.radius * S, fx = this.pos.x + Math.sin(this.ci.angle) * r, fz = this.pos.z + Math.cos(this.ci.angle) * r;
    const c = w.ceiling(fx, fz, this.pos.y, this.pos.y + 870 * S + 0.05);
    if (!c) return false;
    const top = w.floor(fx, fz, c.y + 1.6, c.y + 0.02);
    return !!top && top.ny > 0.7;
  }
  private cFall(): void {
    if (this.vSpeed <= 0 || this.ci.m.floor > 0) return;
    const s = this.stateId, i = this.inp();
    if (this.checkLanding()) this.goal = ST.DEATH;
    else if (s === ST.JUMP && i.up && !i.walk) this.goal = ST.RUN;
    else if (s === ST.FALL) this.animSet(A.LANDING, true);
    else this.goal = ST.STOP;
    this.pos.y += this.ci.m.floor * -S;
    this.vSpeed = 0; this.gravity = false;
    if (s === ST.JUMP) this.animProcess();
  }
  private cSlide(): void {
    const c = this.ci; c.gapPos = DEEP; c.gapNeg = -512; c.gapCeil = 0; c.stopOnSlant = true;
    this.collideRoom(762);
    if (this.checkCeiling()) return;
    this.checkWall();
    if (this.checkFall(200, this.stateId === ST.SLIDE ? A.FALL_FORTH : A.FALL_BACK)) return;
    this.checkSlide();
    this.snapFloor();
    if (!this.ci.slideHigh) this.goal = ST.STOP;
  }
  private cRoll(): void {
    this.vSpeed = 0; this.gravity = false;
    const c = this.ci; c.gapPos = DEEP; c.gapNeg = -384; c.gapCeil = 0; c.stopOnSlant = true;
    this.collideRoom(762);
    if (this.checkCeiling()) return;
    if (this.checkSlide()) return;
    if (this.checkFall(200, this.stateId === ST.ROLL_F ? A.FALL_FORTH : A.FALL_BACK)) return;
    this.applyOffset(); this.snapFloor();
  }
  /** hang state: stay glued to the ledge, shimmy along it, let go when Action is released */
  /** hanging body (feet..hands) swept one step sideways: any solid it would overlap blocks the shimmy */
  private bodyBlockedAhead(dx: number, dz: number): boolean {
    const w = this.world; if (!w) return false;
    const c = new THREE.Vector3(), n = new THREE.Vector3();
    for (const h of [0.15, 0.5, 0.9, 1.3, 1.7]) {
      c.set(this.pos.x + dx * 0.06, this.pos.y + h, this.pos.z + dz * 0.06);
      const x0 = c.x, y0 = c.y, z0 = c.z;
      if (w.pushOut(c, 0.1, n) && Math.hypot(c.x - x0, c.y - y0, c.z - z0) > 0.02) return true;
    }
    return false;
  }

  /** TR LaraHangTest: she may shimmy only if a ledge exists one body radius ahead in the shimmy direction, at the centre of the wall (no side tolerance) */
  private canShimmy(deltaDeg: number): boolean {
    const w = this.world; if (!w) return true;
    const a = this.yaw - deltaDeg * D2R, dx = Math.sin(a), dz = Math.cos(a);
    const r = w.ray(this.pos.x, this.pos.y + 1.0, this.pos.z, dx, 0, dz, 0.45);
    if (r && Math.abs(r.ny) < 0.5) return false;                       // inner corner
    if (this.bodyBlockedAhead(dx, dz)) return false;                    // legs / feet would clip into geometry below or beside the ledge
    const top = this.wad.top(this.anim, this.frame) * S;
    const at = this.pos.clone(); at.x += dx * 0.2; at.z += dz * 0.2;
    const L = this.findLedge(this.yaw, [top - 0.3], 0.2 + 0.45, this.pos.y + top - 0.45, this.pos.y + top + 0.45, at, true);
    return !!L && L.headroom >= T.hangClearance && L.ny >= 0.9;
  }

  private cHang(deltaDeg: number): void {
    const i = this.inp();
    this.moveAngle = this.yaw - deltaDeg * D2R;
    if (this.health <= 0 || !i.action || this.mods.noGrab) {
      this.animSet(A.FALL_HANG, true);
      this.hSpeed = 2; this.vSpeed = 1; this.gravity = true; this.fallStartY = this.pos.y; this.screamed = false;
      this.moveAngle = this.yaw + Math.PI;
      this.pos.x += Math.sin(this.yaw) * -0.1; this.pos.z += Math.cos(this.yaw) * -0.1;
      this.hooks.emit('release', {});
      return;
    }
    this.vSpeed = 0; this.gravity = false;
    const top = this.wad.top(this.anim, this.frame) * S;
    const L = this.findLedge(this.yaw, [top - 0.3], 0.2 + 0.45, this.pos.y + top - 0.45, this.pos.y + top + 0.45);
    const lateral = deltaDeg !== 0;
    // blocked sideways by a wall (inner corner)?
    let blocked = false;
    if (lateral && this.world) {
      const r = this.world.ray(this.pos.x, this.pos.y + 1.0, this.pos.z, Math.sin(this.moveAngle), 0, Math.cos(this.moveAngle), 0.45);
      blocked = (!!r && Math.abs(r.ny) < 0.5) || !this.canShimmy(deltaDeg);
    }
    if (!L || L.headroom < T.hangClearance || L.ny < 0.9 || blocked) {
      if (lateral) { this.pos.copy(this.prevPos); this.animSet(A.HANG, true, 21); }
      return;
    }
    // keep the hands on the lip
    this.pos.x = L.wx + L.nx * 100 * S; this.pos.z = L.wz + L.nz * 100 * S;
    const dy = L.topY - top - this.pos.y; if (Math.abs(dy) < 0.5) this.pos.y += dy;
    this.yaw += wrapPi(Math.atan2(-L.nx, -L.nz) - this.yaw) * 0.5;
    if (!lateral && i.up && this.goal === ST.HANG && L.endOk && !this.mods.noClimb) {
      if (L.headroom >= T.standHeight) this.goal = ST.GRABBING;                                   // CLIMB_ON (anim 97)
      else if (L.headroom >= T.crouchClearance) {                                                  // TR4 HANG_TO_CROUCH (anim 287)
        this.animSet(A.HANG_TO_CROUCH, true); this.crouchWanted = true;
        this.hooks.emit('climb', { kind: 'HANG_TO_CROUCH', rise: L.topY - this.pos.y, ledgeY: L.topY });
      }
    }
  }

  private cHandler(): void {
    const s = this.stateId, i = this.inp();
    const c = this.ci;
    c.radius = 100;
    switch (s) {
      case ST.WALK: {
        this.vSpeed = 0; this.gravity = false;
        this.cAngle(0); this.cDefault();
        if (this.checkCeiling()) return;
        if (this.checkClimbUp()) return;
        if (this.checkWall()) { this.goal = ST.STOP; }
        if (this.checkFall(384)) return;
        const rel = this.frame - this.wad.anims[this.anim].fs;
        if (c.m.floor > 128) { this.animSet(rel >= 6 && rel <= 24 ? A.WALK_DESC_R : A.WALK_DESC_L, false); }
        if (c.m.floor >= -384 && c.m.floor < -128) { this.animSet(rel >= 5 && rel <= 22 ? A.WALK_ASC_R : A.WALK_ASC_L, false); }
        if (this.checkSlide()) return;
        this.snapFloor();
        break;
      }
      case ST.RUN: {
        this.cAngle(0);
        c.gapPos = DEEP; c.gapNeg = -384; c.gapCeil = 0; c.stopOnSlant = true;
        this.collideRoom(762);
        if (this.checkCeiling()) return;
        if (this.checkClimbUp()) return;
        if (this.checkWall()) {
          this.tilt = 0;
          const rel = this.frame - this.wad.anims[this.anim].fs;
          if (c.f.floor < -640 && rel < 22) { this.animSet(rel < 10 ? A.SMASH_RUN_L : A.SMASH_RUN_R, false); return; }
          this.goal = ST.STOP;
        }
        if (this.checkFall(384)) return;
        if (c.m.floor >= -384 && c.m.floor < -128) {
          const rel = this.frame - this.wad.anims[this.anim].fs;
          this.animSet(rel >= 3 && rel <= 14 ? A.RUN_ASC_R : A.RUN_ASC_L, false);
        }
        if (this.checkSlide()) return;
        if (c.m.floor >= 50) { this.pos.y -= 50 * S; return; }
        this.snapFloor();
        break;
      }
      case ST.STOP: case ST.POSE: case ST.LAND: {
        this.vSpeed = 0; this.gravity = false;
        this.cAngle(0);
        if (i.up && i.action) { this.pos.x += Math.sin(this.moveAngle) * 4 * S; this.pos.z += Math.cos(this.moveAngle) * 4 * S; }
        this.cDefault();
        if (this.checkClimbUp()) return;
        if (this.checkFall(100)) return;
        if (this.checkSlide()) return;
        this.applyOffset(); this.snapFloor();
        break;
      }
      case ST.JUMP: this.cAngle(0); this.cJump(); break;
      case ST.BACK_FAST: {
        this.vSpeed = 0; this.gravity = false;
        this.cAngle(180);
        c.gapPos = DEEP; c.gapNeg = -384; c.gapCeil = 0; c.stopOnSlant = true;
        this.collideRoom(762);
        if (this.checkCeiling()) return;
        if (this.checkFall(200, A.FALL_BACK)) return;
        if (this.checkWall()) this.animSet(A.STAND, false);
        this.snapFloor();
        break;
      }
      case ST.TURN_R: case ST.TURN_L: case ST.TURN_FAST:
        this.cAngle(0); this.cDefault();
        if (this.checkFall(100)) return;
        if (this.checkSlide()) return;
        this.snapFloor(); break;
      case ST.DEATH: c.radius = 400; this.cAngle(0); this.cDefault(); this.applyOffset(); this.snapFloor(); break;
      case ST.FALL: this.gravity = true; this.cJump(); break;
      case ST.HANG: this.cHang(0); break;
      case ST.REACH: this.gravity = true; this.cAngle(0); this.cJump(); break;
      case ST.SPLAT: this.cAngle(0); this.cDefault(); this.applyOffset(); break;
      case ST.COMPRESS: {
        this.vSpeed = 0; this.gravity = false;
        c.gapPos = DEEP; c.gapNeg = WALL; c.gapCeil = 0; c.angle = this.moveAngle;
        this.collideRoom(762);
        if (c.m.ceil > -100) { this.animSet(A.STAND, true); this.hSpeed = 0; }
        break;
      }
      case ST.BACK: {
        this.vSpeed = 0; this.gravity = false;
        this.cAngle(180);
        c.gapPos = 384; c.gapNeg = -384; c.gapCeil = 0; c.stopOnSlant = true;
        this.collideRoom(762);
        if (this.checkCeiling()) return;
        if (this.checkWall()) this.animSet(A.STAND, true);
        if (c.m.floor > 128 && c.m.floor < 384) { const rel = this.frame - this.wad.anims[this.anim].fs; this.animSet(rel < 14 ? A.BACK_DESC_L : A.BACK_DESC_R, false); }
        if (this.checkSlide()) return;
        this.snapFloor();
        break;
      }
      case ST.GRABBING: this.cAngle(0); this.cDefault(); break;
      case ST.STEP_R: this.cAngle(90); this.cStep(); break;
      case ST.STEP_L: this.cAngle(-90); this.cStep(); break;
      case ST.ROLL_B: this.cAngle(180); this.cRoll(); break;
      case ST.ROLL_F: this.cAngle(0); this.cRoll(); break;
      case ST.SLIDE: this.cAngle(0); this.cSlide(); break;
      case ST.SLIDE_BACK: this.cAngle(180); this.cSlide(); break;
      case ST.JUMP_BACK: this.cAngle(180); this.cJump(); break;
      case ST.JUMP_R: this.cAngle(90); this.cJump(); break;
      case ST.JUMP_L: this.cAngle(-90); this.cJump(); break;
      case ST.JUMP_UP: this.cAngle(this.hSpeed < 0 ? 180 : 0); this.moveAngle = this.yaw; this.cJump(); break;   // TR4: collision faces backwards while drifting back
      case ST.FALL_BACK: this.cAngle(180); this.cJump(); break;
      case ST.HANG_L: this.cHang(-90); break;
      case ST.HANG_R: this.cHang(90); break;
      case ST.SWAN: case ST.FAST_DIVE: this.cAngle(0); this.cJump(); break;
      case ST.CROUCH: case ST.CROUCH_TL: case ST.CROUCH_TR: case ST.CRAWL: case ST.CRAWL_TL: case ST.CRAWL_TR:
        this.vSpeed = 0; this.gravity = false; this.cAngle(0);
        c.gapPos = 384; c.gapNeg = -384; c.gapCeil = 0; c.stopOnSlant = true; this.collideRoom(496);
        if (this.checkFall(100)) return;
        if (this.checkSlide()) return;
        this.applyOffset(); this.snapFloor(); break;
      case ST.CRAWL_F: case ST.CRAWL_B:       // crawl-back's animation speed is already negative: move along her facing
        this.vSpeed = 0; this.gravity = false; this.cAngle(0);
        c.gapPos = 255; c.gapNeg = -255; c.gapCeil = 0; c.stopOnSlant = true; this.collideRoom(496);
        if (this.checkWall(ST.CRAWL)) { this.snapFloor(); return; }
        if (this.checkFall(300)) return;
        this.snapFloor(); break;
      default: break;
    }
  }

  // ---- camera hints ----
  private updateCamHint(): void {
    const h = this.camHint, s = this.stateId;
    let yaw = 0, pitch = 0, dist = 1, look = 0;
    if (s === ST.HANG || s === ST.HANG_L || s === ST.HANG_R || s === ST.GRABBING) { pitch = 0.25; dist = 1.25; look = -0.35; }
    else if (s === ST.REACH || s === ST.JUMP_UP) { yaw = 0.55; pitch = 0.1; dist = 1.1; }
    else if (s === ST.SLIDE || s === ST.SLIDE_BACK) { pitch = 0.18; dist = 1.1; }
    else if (s === ST.CROUCH || s === ST.CRAWL || s === ST.CRAWL_F || s === ST.CRAWL_B || s === ST.CRAWL_TL || s === ST.CRAWL_TR || s === ST.CROUCH_TL || s === ST.CROUCH_TR) { dist = 0.9; look = -0.45; }
    else if (s === ST.DEATH) { pitch = 0.3; dist = 1.2; }
    else if (s === ST.FALL) { pitch = 0.1; dist = 1.15; }
    const k = 0.08;
    h.yaw += (yaw - h.yaw) * k; h.pitch += (pitch - h.pitch) * k; h.dist += (dist - h.dist) * k; h.look += (look - h.look) * k;
  }
}
