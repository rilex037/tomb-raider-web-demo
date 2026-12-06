import * as THREE from 'three';

export interface AppConfig {
  moveSpeed: number;
  sprintSpeed: number;
  cameraOffset: THREE.Vector3;
  gravity: number;
  jumpVelocity: number;
}

export interface MovementState {
  moveForward: boolean;
  moveBackward: boolean;
  moveLeft: boolean;
  moveRight: boolean;
  moveSprint: boolean;
}

export interface PhysicsState {
  velocity: THREE.Vector3;
  isOnGround: boolean;
  cameraRotationY: number;
  groundNormal?: THREE.Vector3;   // surface under Lara (when grounded or sliding)
  slopeAngle?: number;            // degrees from horizontal of that surface
  sliding?: boolean;              // standing on a surface steeper than the walkable limit

}

export interface PointerLockState {
  isPointerLocked: boolean;
}
