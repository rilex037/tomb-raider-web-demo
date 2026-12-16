import type * as THREE from 'three';

/** What Lara needs from a level: floor / ceiling / ray / sphere queries. Any object with these methods works. */
export interface GroundHit { y: number; nx: number; ny: number; nz: number; }
export interface RayHit { t: number; x: number; y: number; z: number; nx: number; ny: number; nz: number; }
export interface CollisionPort {
  floor(x: number, z: number, yTop: number, yBottom: number): GroundHit | null;
  ceiling(x: number, z: number, yBottom: number, yTop: number): GroundHit | null;
  ray(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): RayHit | null;
  pushOut(c: THREE.Vector3, r: number, outN: THREE.Vector3, maxFloorNy?: number): boolean;
}

/** What Lara needs from a renderable skeleton. */
export interface RigPort {
  readonly root: THREE.Object3D;
  apply(pose: Float32Array): void;
}
