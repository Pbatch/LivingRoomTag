import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GRAVITY } from '../collision/capsulePhysics';
import type { CollidableEntry, CompartmentEntry } from '../collision/worldColliders';
import {
  computeTableBounceTrajectory,
  isInsideSideTableBox,
  isStandingOnDoormat,
  updateAndFindContainingCompartment,
} from './playerHelpers';

describe('playerHelpers', () => {
  it('computes a ballistic cushion bounce that lands inside the coffee table bounds', () => {
    const start = new THREE.Vector3(1.5, 0.4, 0.2);
    const landing = { x: 0.8, y: 0.59, z: 0.25, halfX: 0.25, halfZ: 0.15 };
    const traj = computeTableBounceTrajectory(start, landing, 0.42);

    const endX = start.x + traj.vx * traj.duration;
    const endZ = start.z + traj.vz * traj.duration;
    const endY = start.y + traj.vy * traj.duration - 0.5 * GRAVITY * traj.duration ** 2;

    expect(endX).toBeCloseTo(landing.x + landing.halfX, 4);
    expect(endZ).toBeCloseTo(start.z, 4);
    expect(endY).toBeCloseTo(landing.y, 4);
  });

  it('detects when a player is inside a sliding compartment and carries them with it', () => {
    const group = new THREE.Group();
    group.position.set(1, 0, 0);
    group.updateMatrixWorld(true);

    const comp: CompartmentEntry = {
      drawerId: 'sofa-left',
      group,
      cavity: { innerHalfWidth: 0.3, innerHalfDepth: 0.3, height: 0.2 },
      prevInvMatrix: new THREE.Matrix4(),
      prevWorldPos: new THREE.Vector3(),
      hasPrev: false,
    };

    const pos = new THREE.Vector3(1.05, 0.05, 0);
    const tempLocal = new THREE.Vector3();
    const tempCarry = new THREE.Vector3();

    // First frame initializes prev transform
    expect(updateAndFindContainingCompartment([comp], pos, tempLocal, tempCarry)).toBeNull();
    expect(comp.hasPrev).toBe(true);

    // Drawer slides +0.15 along Z on the next frame
    group.position.set(1, 0, 0.15);
    const hit = updateAndFindContainingCompartment([comp], pos, tempLocal, tempCarry);
    expect(hit?.drawerId).toBe('sofa-left');
    expect(pos.z).toBeCloseTo(0.15, 5);
  });

  it('detects when a grounded character is standing on the doormat', () => {
    const doormat = {
      isDoormat: true,
      worldBox: new THREE.Box3(new THREE.Vector3(-1, 0, 0.8), new THREE.Vector3(-0.4, 0.02, 1.3)),
    } as CollidableEntry;

    expect(isStandingOnDoormat([doormat], new THREE.Vector3(-0.7, 0.02, 1.0))).toBe(true);
    expect(isStandingOnDoormat([doormat], new THREE.Vector3(-0.7, 0.2, 1.0))).toBe(false);
    expect(isStandingOnDoormat([doormat], new THREE.Vector3(0.5, 0.02, 1.0))).toBe(false);
  });

  it('detects whether the character is inside the slatted wooden side-table box', () => {
    const boxPos: [number, number, number] = [1.5, 0, -0.92];
    expect(isInsideSideTableBox(new THREE.Vector3(1.5, 0.1, -0.92), boxPos)).toBe(true);
    expect(isInsideSideTableBox(new THREE.Vector3(1.5, 0.5, -0.92), boxPos)).toBe(false);
    expect(isInsideSideTableBox(new THREE.Vector3(1.9, 0.1, -0.92), boxPos)).toBe(false);
    expect(isInsideSideTableBox(new THREE.Vector3(1.5, 0.1, -0.92), null)).toBe(false);
  });
});
