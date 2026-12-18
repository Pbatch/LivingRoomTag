import type * as THREE from 'three';

export interface CharacterMotionState {
  speed: number;
  grounded: boolean;
  vy: number;
  shadowDrop: number;
  crouching: boolean;
  sliding: boolean;
}

export interface ActorPose extends CharacterMotionState {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export function createCharacterMotionState(): CharacterMotionState {
  return {
    speed: 0,
    grounded: true,
    vy: 0,
    shadowDrop: 0,
    crouching: false,
    sliding: false,
  };
}

/** Applies a full pose snapshot to a character's Three.js group and animation motion ref. */
export function applyPoseToAvatar(
  group: THREE.Group,
  motion: CharacterMotionState,
  pose: ActorPose,
): void {
  group.position.set(pose.x, pose.y, pose.z);
  group.rotation.y = pose.yaw;
  motion.speed = pose.speed;
  motion.vy = pose.vy;
  motion.shadowDrop = pose.shadowDrop;
  motion.grounded = pose.grounded;
  motion.crouching = pose.crouching;
  motion.sliding = pose.sliding;
}
