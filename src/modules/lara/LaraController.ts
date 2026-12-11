import * as THREE from 'three';
import { A, ST } from '@/modules/lara/ids';
import { S, TICK, U, wrapPi } from '@/modules/lara/constants';
import { T } from '@/modules/lara/tuning';
import { STATE_NAMES } from '@/modules/lara/stateNames';
import { animSet } from '@/modules/lara/anim/animation';
import { newCInfo } from '@/modules/lara/collision/collideRoom';
import { effectiveInput } from '@/modules/lara/control/input';
import { HANG_STATES } from '@/modules/lara/ids';
import { Hooks } from '@/modules/lara/events/Hooks';
import { logicTick } from '@/modules/lara/tick/logicTick';
import { restore, snapshot } from '@/modules/lara/snapshot';
import { defaultMods, emptyInput, type CInfo, type LaraInput, type LaraMods } from '@/modules/lara/types';
import type { WadData } from '@/modules/lara/data/WadData';
import type { CollisionPort, RigPort } from '@/modules/lara/ports';

// Lara — the Tomb Raider engine, not an imitation of it.
//
//   animation : the real keyframes + per-animation tables from Lara_classic.wad (data/)
//   state     : goal-state machine exactly as TR does it. Handlers (states/, one file per state) pick a GOAL
//               state from input; the animation's dispatch table decides when it switches; the animation's own
//               speed / acceleration / commands move her.
//   logic     : OpenLara's lara.h handlers (control = s_*, collide = c_*), TR units, 30 ticks/s.
//               Floor / ceiling / wall "sector" queries go through the CollisionPort you inject.
//
// This class only holds her state and wires the pieces together; every rule lives in its own file.
// Y is up; TR-style values (floor / ceiling distances, speeds) keep TR units and signs
// (negative floor delta = floor is ABOVE her) so the original thresholds apply.

export interface LaraDeps {
  rig: RigPort;
  wad: WadData;
  /** gameplay events (state, land, grab, …) */
  hooks?: Hooks;
  world?: CollisionPort | null;
}

export class LaraController {
  readonly hooks: Hooks;
  /** diagnostics for debug tooling: 'call' {fn, args} for external API calls, 'trace' for grab / climb decisions */
  readonly tap = new Hooks({ log: false });
  readonly rig: RigPort;
  readonly wad: WadData;
  world: CollisionPort | null;

  readonly pos = new THREE.Vector3();         // between her feet
  yaw = 0;                                     // radians, + = turn LEFT; facing = (sin, 0, cos)
  health = 100;
  input = emptyInput();
  mods: LaraMods = defaultMods();
  enabled = true;
  lastLand: { fall: number; damage: number } | null = null;
  readonly vis = new THREE.Vector3();
  camHint = { yaw: 0, pitch: 0, dist: 1, look: 0 };

  // ---- the engine's item state (all of it is in snapshot()) ----
  anim: number = A.STAND_NORMAL;
  frame = 0;
  goal: number = ST.STOP;
  hSpeed = 0; vSpeed = 0; gravity = false;
  moveAngle = 0; turnSpeed = 0; tilt = 0;
  vSpeedHack = 0;
  acc = 0;
  prevPos = new THREE.Vector3();
  /** start of the last tick for drawing; unlike prevPos it ignores the end-of-clip position snap */
  rendPrev = new THREE.Vector3();
  prevYaw = 0;
  /** animation + frame before the last tick (the drawn pose blends from them) */
  prevAnim: number = A.STAND_NORMAL;
  prevFrame = 0;
  deadTicks = 0;
  footL = true;
  ci: CInfo = newCInfo();
  private buf = new Float32Array(3 + 15 * 4);
  private bufPrev = new Float32Array(3 + 15 * 4);
  fallStartY = 0;
  screamed = false;
  crouchWanted = false;
  prevCrouch = false;

  constructor(deps: LaraDeps) {
    this.rig = deps.rig; this.wad = deps.wad; this.hooks = deps.hooks ?? new Hooks();
    this.world = deps.world ?? null;
    animSet(this, A.STAND_NORMAL, true);
  }

  // ---------------------------------------------------------------- read-only views
  get stateId(): number { return this.wad.anims[this.anim].state; }
  get state(): string { return STATE_NAMES[this.stateId] ?? String(this.stateId); }
  get airborne(): boolean { return this.gravity; }
  get hanging(): boolean { return HANG_STATES.has(this.stateId); }
  get vy(): number { return -this.vSpeed * 30 * S; }                          // m/s, + = up
  get speedMs(): number { return this.hSpeed * 30 * S; }
  describe(): string { return `${this.state}  anim ${this.anim}  f ${this.frame}  v ${this.speedMs.toFixed(1)} m/s  hp ${this.health}`; }

  /** the input she obeys this tick */
  inp(): LaraInput { return effectiveInput(this); }

  // ---------------------------------------------------------------- state in / out
  snapshot(): Record<string, unknown> { return snapshot(this); }
  restore(snap: Record<string, unknown>): void {
    restore(this, snap);
    this.prevAnim = this.anim; this.prevFrame = this.frame; this.rendPrev.copy(this.prevPos);
    this.draw();   // not snapRender(): that would zero the tick accumulator and prevPos and shift the sub-tick timing
  }

  // ---------------------------------------------------------------- external API (levels, triggers, editor)
  warp(p: THREE.Vector3, yaw?: number): void {
    this.announce('warp', [p, yaw]);
    this.pos.copy(p); if (yaw !== undefined) this.yaw = yaw;
    this.hSpeed = 0; this.vSpeed = 0; this.gravity = false; this.turnSpeed = 0; this.tilt = 0; this.vis.set(0, 0, 0);
    this.health = T.maxHealth; this.deadTicks = 0; this.moveAngle = this.yaw; this.crouchWanted = false;
    animSet(this, A.STAND_NORMAL, true);
    this.snapRender();
  }
  teleport(p: THREE.Vector3, yaw?: number): void {
    this.announce('teleport', [p, yaw]);
    this.pos.copy(p); if (yaw !== undefined) this.yaw = yaw;
    this.vis.set(0, 0, 0); this.hSpeed = 0;
    if (this.stateId !== ST.DEATH) { animSet(this, A.FALL_FORTH, true); this.vSpeed = 0; this.gravity = true; this.fallStartY = p.y; }
    this.snapRender();
  }
  impulse(forwardMs: number, upMs: number, heading = this.yaw): void {
    this.announce('impulse', [forwardMs, upMs, heading]);
    if (this.stateId === ST.DEATH) return;
    this.moveAngle = heading; this.yaw = heading;
    animSet(this, A.FALL_FORTH, true);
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
  kill(cause?: string): void {
    this.announce('kill', cause === undefined ? [] : [cause]);
    this.damage(this.health + 1, cause ?? 'trigger');
  }
  private announce(fn: string, args: unknown[]): void {
    if (!this.tap.has('call')) return;
    while (args.length && args[args.length - 1] === undefined) args.pop();
    this.tap.emit('call', { fn, args });
  }

  // ---------------------------------------------------------------- time
  tick(dt: number): void {
    this.acc += dt;
    let n = 0;
    while (this.acc >= TICK && n++ < 6) { this.acc -= TICK; logicTick(this); }
    this.vis.multiplyScalar(Math.exp(-14 * dt));
  }

  // ---------------------------------------------------------------- render
  renderFrame(): void { this.draw(); }
  snapRender(): void { this.prevPos.copy(this.pos); this.rendPrev.copy(this.pos); this.prevYaw = this.yaw; this.prevAnim = this.anim; this.prevFrame = this.frame; this.acc = 0; this.draw(); }
  /** pose lab: show frame `frameOffset` of animation `ai` */
  previewClip(ai: number, frameOffset: number): void { this.wad.sample(ai, this.wad.anims[ai].fs + frameOffset, this.buf); this.rig.apply(this.buf); }

  private draw(): void {
    const alpha = Math.min(1, this.acc / TICK);
    // blend the previous tick's pose into the current one, like the position
    const a = this.wad.anims[this.anim];
    this.wad.sample(this.anim, Math.min(a.fe, this.frame), this.buf);
    if (alpha < 1 && (this.prevAnim !== this.anim || this.prevFrame !== this.frame)) {
      const pa = this.wad.anims[this.prevAnim];
      this.wad.sample(this.prevAnim, Math.min(pa.fe, this.prevFrame), this.bufPrev);
      blendPose(this.bufPrev, this.buf, alpha);
    }
    this.rig.apply(this.buf);
    const r = this.rig.root;
    r.position.lerpVectors(this.rendPrev, this.pos, alpha).add(this.vis);
    r.rotation.y = this.prevYaw + wrapPi(this.yaw - this.prevYaw) * alpha;
    r.rotation.z = -this.tilt * 0.5;
  }
}

/** blend pose `a` into `b` by t: root offset lerped, joint rotations nlerped */
function blendPose(a: Float32Array, b: Float32Array, t: number): void {
  for (let i = 0; i < 3; i++) b[i] = a[i] + (b[i] - a[i]) * t;
  for (let o = 3; o < b.length; o += 4) {
    const s = a[o] * b[o] + a[o + 1] * b[o + 1] + a[o + 2] * b[o + 2] + a[o + 3] * b[o + 3] < 0 ? -1 : 1;
    const x = a[o] + (s * b[o] - a[o]) * t, y = a[o + 1] + (s * b[o + 1] - a[o + 1]) * t;
    const z = a[o + 2] + (s * b[o + 2] - a[o + 2]) * t, w = a[o + 3] + (s * b[o + 3] - a[o + 3]) * t;
    const l = Math.hypot(x, y, z, w) || 1;
    b[o] = x / l; b[o + 1] = y / l; b[o + 2] = z / l; b[o + 3] = w / l;
  }
}
