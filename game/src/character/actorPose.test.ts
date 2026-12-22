import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { applyPoseToAvatar, createCharacterMotionState } from './actorPose';

describe('actorPose', () => {
  it('initializes idle grounded motion state', () => {
    expect(createCharacterMotionState()).toEqual({
      speed: 0,
      grounded: true,
      vy: 0,
      shadowDrop: 0,
      crouching: false,
      sliding: false,
    });
  });

  it('applies position, yaw, and all motion fields to avatar group and motion ref', () => {
    const group = new THREE.Group();
    const motion = createCharacterMotionState();

    applyPoseToAvatar(group, motion, {
      x: 1.2,
      y: 0.45,
      z: -0.8,
      yaw: 1.57,
      speed: 0.9,
      grounded: false,
      vy: 2.1,
      shadowDrop: 0.35,
      crouching: true,
      sliding: true,
    });

    expect(group.position.toArray()).toEqual([1.2, 0.45, -0.8]);
    expect(group.rotation.y).toBe(1.57);
    expect(motion).toEqual({
      speed: 0.9,
      grounded: false,
      vy: 2.1,
      shadowDrop: 0.35,
      crouching: true,
      sliding: true,
    });
  });
});
