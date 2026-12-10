import type * as THREE from 'three';

export interface LaraInput {
  up: boolean; down: boolean; left: boolean; right: boolean;
  walk: boolean; jump: boolean; action: boolean; roll: boolean; crouch: boolean;
  turnBoost?: boolean;
}
export const emptyInput = (): LaraInput => ({ up: false, down: false, left: false, right: false, walk: false, jump: false, action: false, roll: false, crouch: false });

/** Per-tick modifiers a level may impose (zones). */
export interface LaraMods { noGrab: boolean; noJump: boolean; noClimb: boolean; noControl: boolean; speedScale: number; gravityScale: number; slippery: boolean; }
export const defaultMods = (): LaraMods => ({ noGrab: false, noJump: false, noClimb: false, noControl: false, speedScale: 1, gravityScale: 1, slippery: false });

/** Collision query result for one tick (TR's cinfo). */
export type CollisionType = 'NONE' | 'FRONT' | 'FRONT_CEIL' | 'CEIL' | 'FLOOR_CEIL';
export interface Probe { floor: number; ceil: number; }
export interface CInfo {
  type: CollisionType; m: Probe; f: Probe; slideHigh: boolean; slideAng: number; ny: number;
  offset: THREE.Vector3; radius: number; gapPos: number; gapNeg: number; gapCeil: number; stopOnSlant: boolean; angle: number;
}
export interface Ledge { topY: number; wx: number; wz: number; nx: number; nz: number; headroom: number; dist: number; ny: number; endOk: boolean; }
