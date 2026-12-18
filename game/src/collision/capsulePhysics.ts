import * as THREE from 'three';
import { ExtendedTriangle } from 'three-mesh-bvh';
import type { RoomConfig } from '@render/scene-shared';
import {
  capsuleOverlapsSolid,
  type CollidableEntry,
  type OverlapScratch,
  segmentHitsSolid,
} from './worldColliders';

export const CHARACTER_RADIUS = 0.04;
export const CHARACTER_HEIGHT = 0.16;
/**
 * Crouched capsule height: low enough to crawl under the coffee table's bottom shelf (lowest
 * edge lip ≈ 0.098 m world) and under its drawers when they are pulled open.
 */
export const CROUCH_HEIGHT = 0.095;
export const GRAVITY = 10.5;
const PHYSICS_SUBSTEPS = 4;
/** Minimum feet height for climbing over sofa armrests. */
const CUSHION_MIN_Y = 0.25;
/** Vertical climb rate when walking into any of the 4 sofa cushions (m/s). */
const CUSHION_CLIMB_SPEED = 1.25;
/** How far below a board's top the feet may already be and still land on it. */
const ONE_WAY_LANDING_TOLERANCE = 0.01;
/**
 * Ledge catch: jumping into a ledge whose top is at most this far above the feet pulls the
 * character onto it. Kept below the gap between a plain jump's peak (≈ 0.53 m) and the coffee
 * table top (≈ 0.57 m), so the top stays a trampoline-only destination.
 */
const LEDGE_CATCH_REACH = 0.03;
/**
 * How far below the feet a ledge may be and still be caught: lets a jumper whose head is
 * stopped by an overhang (the coffee table top's lip) drop into the gap beneath it, e.g. onto
 * the table's middle shelf.
 */
const LEDGE_CATCH_DROP = 0.12;
/** How far ahead of the capsule's centre to look for the ledge (clears its edge by ≈ 1 cm). */
const LEDGE_CATCH_AHEAD = CHARACTER_RADIUS * 2 + 0.01;
/** Caught when moving less than this fraction of the intended distance into the obstacle. */
const LEDGE_CATCH_BLOCKED_RATIO = 0.35;

export interface PhysicsScratch {
  seg: THREE.Line3;
  box: THREE.Box3;
  localBox: THREE.Box3;
  tri: ExtendedTriangle;
  triPoint: THREE.Vector3;
  capPoint: THREE.Vector3;
  pushDir: THREE.Vector3;
  rayOrigin: THREE.Vector3;
  ledgeRay: THREE.Ray;
  ledgeHit: THREE.Vector3;
  overlap: OverlapScratch;
}

export function createPhysicsScratch(): PhysicsScratch {
  const box = new THREE.Box3();
  const localBox = new THREE.Box3();
  const tri = new ExtendedTriangle();
  const triPoint = new THREE.Vector3();
  const capPoint = new THREE.Vector3();
  return {
    seg: new THREE.Line3(),
    box,
    localBox,
    tri,
    triPoint,
    capPoint,
    pushDir: new THREE.Vector3(),
    rayOrigin: new THREE.Vector3(),
    ledgeRay: new THREE.Ray(),
    ledgeHit: new THREE.Vector3(),
    overlap: { box, localBox, tri, triPoint, capPoint },
  };
}

/** Checks if standing up from crouch would overlap any non-one-way geometry overhead. */
export function isBlockedOverhead(
  entries: readonly CollidableEntry[],
  pos: THREE.Vector3,
  onlyCompartments: boolean,
  scratch: PhysicsScratch,
): boolean {
  const standSeg = scratch.seg;
  standSeg.start.set(pos.x, pos.y + CROUCH_HEIGHT, pos.z);
  standSeg.end.set(pos.x, pos.y + CHARACTER_HEIGHT - CHARACTER_RADIUS, pos.z);
  const standBox = scratch.box
    .makeEmpty()
    .expandByPoint(standSeg.start)
    .expandByPoint(standSeg.end)
    .expandByScalar(CHARACTER_RADIUS * 0.75);

  let blocked = false;
  for (let i = 0; i < entries.length && !blocked; i += 1) {
    const entry = entries[i];
    if (onlyCompartments ? !entry.isCompartment : entry.isCompartmentModeOnly) continue;
    if (entry.isOneWay) continue;
    if (!entry.worldBox.intersectsBox(standBox)) continue;
    const localBox = scratch.localBox.copy(standBox).applyMatrix4(entry.invMatrix);
    entry.bvh.shapecast({
      intersectsBounds: (box) => box.intersectsBox(localBox),
      intersectsTriangle: (tri) => {
        const worldTri = scratch.tri;
        worldTri.a.copy(tri.a).applyMatrix4(entry.worldMatrix);
        worldTri.b.copy(tri.b).applyMatrix4(entry.worldMatrix);
        worldTri.c.copy(tri.c).applyMatrix4(entry.worldMatrix);
        const dist = worldTri.closestPointToSegment(standSeg, scratch.triPoint, scratch.capPoint);
        if (dist < CHARACTER_RADIUS * 0.75) {
          blocked = true;
          return true;
        }
        return false;
      },
    });
  }
  return blocked;
}

export interface StepPhysicsInput {
  room: RoomConfig;
  entries: readonly CollidableEntry[];
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  dt: number;
  activeHeight: number;
  onlyCompartments: boolean;
  horizVx: number;
  horizVz: number;
  moveDirX: number;
  moveDirZ: number;
  canClimbCushion: boolean;
  scratch: PhysicsScratch;
}

/**
 * Runs sub-stepped capsule-vs-BVH collision resolution, cushion/armrest climbing, and
 * opening-aware room boundary clamping. Mutates `pos` and `vel` in place and returns
 * whether the character is grounded after the step.
 */
export function stepCharacterPhysics({
  room,
  entries,
  pos,
  vel,
  dt,
  activeHeight,
  onlyCompartments,
  horizVx,
  horizVz,
  moveDirX,
  moveDirZ,
  canClimbCushion,
  scratch,
}: StepPhysicsInput): boolean {
  const halfW = room.width / 2 - CHARACTER_RADIUS;
  const halfD = room.depth / 2 - CHARACTER_RADIUS;

  // Scale substeps with displacement so fast falls or slides cannot tunnel through thin shells.
  const horizStepSpeed = Math.hypot(horizVx, horizVz);
  const maxEstDisp = Math.max(horizStepSpeed * dt, (Math.abs(vel.y) + GRAVITY * dt) * dt);
  const substeps = Math.min(
    16,
    Math.max(PHYSICS_SUBSTEPS, Math.ceil(maxEstDisp / (CHARACTER_RADIUS * 0.45))),
  );
  const subDt = dt / substeps;
  let isGroundedThisFrame = false;

  for (let step = 0; step < substeps; step += 1) {
    pos.x += horizVx * subDt;
    pos.z += horizVz * subDt;

    const prevFeetY = pos.y;
    vel.y -= GRAVITY * subDt;
    pos.y += vel.y * subDt;

    // Build world-space capsule segment (sole at pos.y, top at pos.y + activeHeight)
    const seg = scratch.seg;
    const topSphereY = Math.max(CHARACTER_RADIUS, activeHeight - CHARACTER_RADIUS);
    seg.start.set(pos.x, pos.y + CHARACTER_RADIUS, pos.z);
    seg.end.set(pos.x, pos.y + topSphereY, pos.z);

    let climbingCushion = false;
    let hitGround = false;
    let hitCeiling = false;

    for (let pass = 0; pass < 2; pass += 1) {
      const capsuleBox = scratch.box
        .makeEmpty()
        .expandByPoint(seg.start)
        .expandByPoint(seg.end)
        .expandByScalar(CHARACTER_RADIUS + 0.01);

      let hitEntries = 0;
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        if (onlyCompartments ? !entry.isCompartment : entry.isCompartmentModeOnly) continue;
        if (!entry.worldBox.intersectsBox(capsuleBox)) continue;
        // One-way boards only catch a falling character whose feet were above the board
        if (
          entry.isOneWay &&
          (vel.y > 0 || prevFeetY < entry.worldBox.max.y - ONE_WAY_LANDING_TOLERANCE)
        ) {
          continue;
        }

        const localBox = scratch.localBox.copy(capsuleBox).applyMatrix4(entry.invMatrix);
        let entryHit = false;

        entry.bvh.shapecast({
          intersectsBounds: (box) => box.intersectsBox(localBox),
          intersectsTriangle: (tri) => {
            const worldTri = scratch.tri;
            worldTri.a.copy(tri.a).applyMatrix4(entry.worldMatrix);
            worldTri.b.copy(tri.b).applyMatrix4(entry.worldMatrix);
            worldTri.c.copy(tri.c).applyMatrix4(entry.worldMatrix);

            const dist = worldTri.closestPointToSegment(seg, scratch.triPoint, scratch.capPoint);

            if (dist < CHARACTER_RADIUS) {
              entryHit = true;
              const depth = CHARACTER_RADIUS - dist;
              const pushDir = scratch.pushDir;
              if (dist > 1e-6) {
                pushDir.subVectors(scratch.capPoint, scratch.triPoint).divideScalar(dist);
              } else {
                worldTri.getNormal(pushDir);
                if (pushDir.lengthSq() < 1e-6) {
                  pushDir.set(0, 1, 0);
                }
              }

              if (pushDir.y > 0.5) {
                hitGround = true;
              } else if (pushDir.y < -0.5) {
                hitCeiling = true;
              }

              const hitClimbableArmrest =
                entry.sofaArmAxis !== null &&
                prevFeetY >= CUSHION_MIN_Y &&
                prevFeetY < entry.worldBox.max.y - 0.14 &&
                (entry.sofaArmAxis === 'x'
                  ? Math.abs(pushDir.x) > Math.abs(pushDir.z)
                  : Math.abs(pushDir.z) > Math.abs(pushDir.x));
              if (
                canClimbCushion &&
                ((entry.isCushion &&
                  prevFeetY >= entry.worldBox.min.y - 0.08 &&
                  prevFeetY < entry.worldBox.max.y - 0.02) ||
                  hitClimbableArmrest) &&
                pushDir.x * moveDirX + pushDir.z * moveDirZ < -0.25
              ) {
                climbingCushion = true;
              }

              seg.start.addScaledVector(pushDir, depth);
              seg.end.addScaledVector(pushDir, depth);
            }
          },
        });
        if (entryHit) hitEntries += 1;
      }
      // Only run a second pass when wedged between multiple colliders
      if (hitEntries < 2) break;
    }

    // Extract resolved position and apply per-contact ground / ceiling flags
    pos.x = seg.start.x;
    pos.y = seg.start.y - CHARACTER_RADIUS;
    pos.z = seg.start.z;

    if (hitGround && vel.y <= 0) {
      isGroundedThisFrame = true;
      vel.y = 0;
    } else if (hitCeiling && vel.y > 0) {
      vel.y = 0;
    }

    if (climbingCushion) {
      pos.y += CUSHION_CLIMB_SPEED * subDt;
      if (vel.y < 0) vel.y = 0;
      isGroundedThisFrame = true;
    }

    // Clamp to floor, ceiling, and room walls (allowing entry into wall opening recesses)
    if (pos.y <= 0) {
      pos.y = 0;
      if (vel.y <= 0) {
        vel.y = 0;
        isGroundedThisFrame = true;
      }
    } else if (pos.y > room.height - activeHeight) {
      pos.y = room.height - activeHeight;
      vel.y = Math.min(0, vel.y);
    }

    let minX = -halfW;
    let maxX = halfW;
    let minZ = -halfD;
    let maxZ = halfD;

    if (room.openings) {
      for (let i = 0; i < room.openings.length; i += 1) {
        const op = room.openings[i];
        const opHalf = op.width / 2 - CHARACTER_RADIUS;
        const withinHeight =
          pos.y >= op.sillHeight - 0.06 && pos.y + activeHeight <= op.sillHeight + op.height;
        if (!withinHeight) continue;

        if (op.wall === 'front' && Math.abs(pos.x - op.center) <= opHalf) {
          maxZ = Math.max(maxZ, room.depth / 2 + op.recessDepth - CHARACTER_RADIUS);
        } else if (op.wall === 'back' && Math.abs(pos.x - op.center) <= opHalf) {
          minZ = Math.min(minZ, -room.depth / 2 - op.recessDepth + CHARACTER_RADIUS);
        } else if (op.wall === 'left' && Math.abs(pos.z - op.center) <= opHalf) {
          minX = Math.min(minX, -room.width / 2 - op.recessDepth + CHARACTER_RADIUS);
        } else if (op.wall === 'right' && Math.abs(pos.z - op.center) <= opHalf) {
          maxX = Math.max(maxX, room.width / 2 + op.recessDepth - CHARACTER_RADIUS);
        }
      }
    }

    pos.x = THREE.MathUtils.clamp(pos.x, minX, maxX);
    pos.z = THREE.MathUtils.clamp(pos.z, minZ, maxZ);
  }

  return isGroundedThisFrame;
}

export interface LedgeCatchResult {
  caught: boolean;
  forcedCrouch: boolean;
}

/**
 * Ledge catch: when airborne and blocked while pushing into an obstacle whose top is just above
 * the feet (or a shelf under an overhang), pulls the character onto it — crouched if headroom is low.
 */
export function tryLedgeCatch(
  room: RoomConfig,
  entries: CollidableEntry[],
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  wishDir: THREE.Vector3,
  startX: number,
  startZ: number,
  intendedDist: number,
  activeCrouch: boolean,
  scratch: PhysicsScratch,
): LedgeCatchResult {
  const progress = (pos.x - startX) * wishDir.x + (pos.z - startZ) * wishDir.z;
  if (progress >= intendedDist * LEDGE_CATCH_BLOCKED_RATIO) {
    return { caught: false, forcedCrouch: false };
  }

  const halfW = room.width / 2 - CHARACTER_RADIUS;
  const halfD = room.depth / 2 - CHARACTER_RADIUS;
  const tx = pos.x + wishDir.x * LEDGE_CATCH_AHEAD;
  const tz = pos.z + wishDir.z * LEDGE_CATCH_AHEAD;
  const topY = pos.y + LEDGE_CATCH_REACH;
  const bottomY = pos.y - LEDGE_CATCH_DROP;
  let ledgeY = Number.NEGATIVE_INFINITY;
  const probeBox = scratch.box;
  probeBox.min.set(tx - 0.001, bottomY, tz - 0.001);
  probeBox.max.set(tx + 0.001, topY, tz + 0.001);

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.isCompartmentModeOnly || !entry.worldBox.intersectsBox(probeBox)) continue;
    const ray = scratch.ledgeRay;
    ray.origin.set(tx, topY, tz).applyMatrix4(entry.invMatrix);
    ray.direction.set(tx, bottomY, tz).applyMatrix4(entry.invMatrix).sub(ray.origin);
    const localLen = ray.direction.length();
    if (localLen < 1e-6) continue;
    ray.direction.divideScalar(localLen);
    const hit = entry.bvh.raycastFirst(ray, THREE.FrontSide, 0, localLen);
    if (!hit) continue;
    if (hit.face) {
      scratch.pushDir.copy(hit.face.normal).transformDirection(entry.worldMatrix);
      if (scratch.pushDir.y <= 0.5) continue;
    }
    const y = scratch.ledgeHit.copy(hit.point).applyMatrix4(entry.worldMatrix).y;
    if (y > ledgeY) ledgeY = y;
  }

  const insideRoom = Math.abs(tx) <= halfW && Math.abs(tz) <= halfD;
  if (!insideRoom || ledgeY <= bottomY) {
    return { caught: false, forcedCrouch: false };
  }

  const feetY = ledgeY + 0.002;
  const canStepTo = (height: number) => {
    const topOffset = Math.max(CHARACTER_RADIUS, height - CHARACTER_RADIUS);
    const fromPt = scratch.rayOrigin;
    const toPt = scratch.ledgeHit;
    // Reject if a vertical barrier separates the current position from the ledge
    // (otherwise ledge catch teleports through thin hollow furniture shells).
    if (Math.abs(feetY - pos.y) > 1e-4) {
      fromPt.set(pos.x, pos.y + CHARACTER_RADIUS, pos.z);
      toPt.set(pos.x, feetY + CHARACTER_RADIUS, pos.z);
      if (segmentHitsSolid(entries, fromPt, toPt, scratch.box, scratch.ledgeRay)) {
        return false;
      }
    }
    fromPt.set(pos.x, feetY + CHARACTER_RADIUS, pos.z);
    toPt.set(tx, feetY + CHARACTER_RADIUS, tz);
    if (segmentHitsSolid(entries, fromPt, toPt, scratch.box, scratch.ledgeRay)) {
      return false;
    }
    if (topOffset > CHARACTER_RADIUS) {
      fromPt.set(pos.x, feetY + topOffset, pos.z);
      toPt.set(tx, feetY + topOffset, tz);
      if (segmentHitsSolid(entries, fromPt, toPt, scratch.box, scratch.ledgeRay)) {
        return false;
      }
    }
    const seg = scratch.seg;
    const midX = (pos.x + tx) * 0.5;
    const midZ = (pos.z + tz) * 0.5;
    seg.start.set(midX, feetY + CHARACTER_RADIUS, midZ);
    seg.end.set(midX, feetY + topOffset, midZ);
    if (capsuleOverlapsSolid(entries, seg, CHARACTER_RADIUS, scratch.overlap, true)) {
      return false;
    }
    seg.start.set(tx, feetY + CHARACTER_RADIUS, tz);
    seg.end.set(tx, feetY + topOffset, tz);
    return !capsuleOverlapsSolid(entries, seg, CHARACTER_RADIUS, scratch.overlap, true);
  };

  const fitsStanding = !activeCrouch && canStepTo(CHARACTER_HEIGHT);
  if (fitsStanding || canStepTo(CROUCH_HEIGHT)) {
    pos.set(tx, feetY, tz);
    vel.y = 0;
    return { caught: true, forcedCrouch: !fitsStanding };
  }
  return { caught: false, forcedCrouch: false };
}
