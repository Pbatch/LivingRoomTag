import * as THREE from 'three';
import type { Vec3 } from '@render/scene-shared';
import { GRAVITY } from '../collision/capsulePhysics';
import type { CollidableEntry, CompartmentEntry } from '../collision/worldColliders';

/** Interior horizontal radius and lid height of the slatted wooden side-table box. */
export const SIDE_TABLE_BOX_INNER_RADIUS = 0.22;
export const SIDE_TABLE_BOX_MAX_Y = 0.45;

/** True when the player's feet are inside the wooden side-table box cavity. */
export function isInsideSideTableBox(pos: THREE.Vector3, sideTablePos: Vec3 | null): boolean {
  if (!sideTablePos) return false;
  const dx = pos.x - sideTablePos[0];
  const dz = pos.z - sideTablePos[2];
  return (
    Math.hypot(dx, dz) < SIDE_TABLE_BOX_INNER_RADIUS &&
    pos.y >= sideTablePos[1] - 0.04 &&
    pos.y < sideTablePos[1] + SIDE_TABLE_BOX_MAX_Y
  );
}

/** World-space top surface a cushion bounce lands on (axis-aligned, already inset). */
export interface BounceLanding {
  x: number;
  y: number;
  z: number;
  halfX: number;
  halfZ: number;
}

export interface BounceTrajectory {
  vx: number;
  vy: number;
  vz: number;
  duration: number;
}

const DOWN = new THREE.Vector3(0, -1, 0);

/**
 * Computes a ballistic arc from `pos` to the nearest point inside `landing`, peaking
 * `apexHeight` above the higher of take-off and landing heights.
 */
export function computeTableBounceTrajectory(
  pos: THREE.Vector3,
  landing: BounceLanding,
  apexHeight: number,
): BounceTrajectory {
  const targetX = THREE.MathUtils.clamp(
    pos.x,
    landing.x - landing.halfX,
    landing.x + landing.halfX,
  );
  const targetZ = THREE.MathUtils.clamp(
    pos.z,
    landing.z - landing.halfZ,
    landing.z + landing.halfZ,
  );
  const apex = Math.max(pos.y, landing.y) + apexHeight;
  const vy = Math.sqrt(2 * GRAVITY * (apex - pos.y));
  const duration = vy / GRAVITY + Math.sqrt((2 * (apex - landing.y)) / GRAVITY);
  const vx = (targetX - pos.x) / duration;
  const vz = (targetZ - pos.z) / duration;
  return { vx, vy, vz, duration };
}

/**
 * Checks whether `pos` is inside any sliding compartment cavity, applies the compartment's
 * frame-to-frame world translation to `pos` so the player rides along, and updates each
 * compartment's cached previous transform.
 */
export function updateAndFindContainingCompartment(
  compartments: CompartmentEntry[],
  pos: THREE.Vector3,
  tempLocalPos: THREE.Vector3,
  tempCarry: THREE.Vector3,
): CompartmentEntry | null {
  let insideCompartment: CompartmentEntry | null = null;
  for (let i = 0; i < compartments.length; i += 1) {
    const comp = compartments[i];
    const group = comp.group;
    group.updateWorldMatrix(true, false);
    if (comp.hasPrev && !insideCompartment) {
      const local = tempLocalPos.copy(pos).applyMatrix4(comp.prevInvMatrix);
      const { innerHalfWidth, innerHalfDepth, height } = comp.cavity;
      if (
        Math.abs(local.x) <= innerHalfWidth &&
        Math.abs(local.z) <= innerHalfDepth &&
        local.y >= -0.04 &&
        // Feet never rise above the drawer walls while inside (the cavity ceiling is lower
        // still); no slack above, or the coffee table's middle shelf (feet ≈ 0.133 above the
        // drawer base, wall tops at 0.106) would count as inside a shut drawer.
        local.y <= height
      ) {
        insideCompartment = comp;
        const carry = tempCarry.setFromMatrixPosition(group.matrixWorld);
        carry.sub(comp.prevWorldPos);
        pos.add(carry);
      }
    }
    comp.prevInvMatrix.copy(group.matrixWorld).invert();
    comp.prevWorldPos.setFromMatrixPosition(group.matrixWorld);
    comp.hasPrev = true;
  }
  return insideCompartment;
}

/** True when a grounded character is standing on a doormat collider. */
export function isStandingOnDoormat(entries: CollidableEntry[], pos: THREE.Vector3): boolean {
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry.isDoormat) continue;
    const b = entry.worldBox;
    if (
      pos.x >= b.min.x &&
      pos.x <= b.max.x &&
      pos.z >= b.min.z &&
      pos.z <= b.max.z &&
      pos.y <= b.max.y + 0.04
    ) {
      return true;
    }
  }
  return false;
}

/** Projects a single downward ray from an airborne character to find drop distance for its blob shadow. */
export function computeAirborneShadowDrop(
  entries: CollidableEntry[],
  pos: THREE.Vector3,
  raycaster: THREE.Raycaster,
  boxScratch: THREE.Box3,
  rayOriginScratch: THREE.Vector3,
  candidatesScratch: THREE.Object3D[],
): number {
  boxScratch.min.set(pos.x - 0.08, -0.05, pos.z - 0.08);
  boxScratch.max.set(pos.x + 0.08, pos.y + 0.08, pos.z + 0.08);

  candidatesScratch.length = 0;
  for (let i = 0; i < entries.length; i += 1) {
    if (entries[i].isCompartmentModeOnly) continue;
    if (entries[i].worldBox.intersectsBox(boxScratch)) {
      candidatesScratch.push(entries[i].mesh);
    }
  }

  rayOriginScratch.set(pos.x, pos.y + 0.04, pos.z);
  raycaster.set(rayOriginScratch, DOWN);
  raycaster.far = pos.y + 0.1;
  const shadowHits = raycaster.intersectObjects(candidatesScratch, false);
  const supportY = shadowHits.length > 0 ? Math.max(0, shadowHits[0].point.y) : 0;
  return Math.max(0, pos.y - supportY);
}
