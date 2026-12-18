import type * as THREE from 'three';
import type { RoomConfig } from '@render/scene-shared';
import type { CollidableEntry } from '../collision/worldColliders';

export const CAMERA_DISTANCE = 0.54;
export const CAMERA_PITCH = 0.28;
export const CAMERA_PIVOT_Y = 0.11;
export const CROUCH_CAMERA_PIVOT_Y = 0.075;

/** Computes the unit direction vector from the character pivot back toward the camera. */
export function computeCameraOffset(
  camYaw: number,
  camPitch: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const cosPitch = Math.cos(camPitch);
  return out.set(Math.sin(camYaw) * cosPitch, Math.sin(camPitch), Math.cos(camYaw) * cosPitch);
}

/**
 * Shortens the third-person boom distance strictly along `camOffset` so the camera stays inside
 * the room walls (optionally expanding into window/doorway recesses) without distorting yaw/pitch.
 */
export function clampCameraDistToRoom(
  room: RoomConfig,
  pivot: THREE.Vector3,
  camOffset: THREE.Vector3,
  maxDist: number,
  margin: number,
  includeOpenings: boolean,
): number {
  let minX = -room.width / 2 + margin;
  let maxX = room.width / 2 - margin;
  let minZ = -room.depth / 2 + margin;
  let maxZ = room.depth / 2 - margin;
  const minY = 0.06;
  const maxY = room.height - margin;

  if (includeOpenings && room.openings) {
    for (let i = 0; i < room.openings.length; i += 1) {
      const op = room.openings[i];
      const opHalf = op.width / 2 - margin;
      const withinHeight =
        pivot.y >= op.sillHeight - 0.06 && pivot.y <= op.sillHeight + op.height - margin;
      if (!withinHeight) continue;

      if (op.wall === 'front' && Math.abs(pivot.x - op.center) <= opHalf) {
        maxZ = Math.max(maxZ, room.depth / 2 + op.recessDepth - margin);
      } else if (op.wall === 'back' && Math.abs(pivot.x - op.center) <= opHalf) {
        minZ = Math.min(minZ, -room.depth / 2 - op.recessDepth + margin);
      } else if (op.wall === 'left' && Math.abs(pivot.z - op.center) <= opHalf) {
        minX = Math.min(minX, -room.width / 2 - op.recessDepth + margin);
      } else if (op.wall === 'right' && Math.abs(pivot.z - op.center) <= opHalf) {
        maxX = Math.max(maxX, room.width / 2 + op.recessDepth - margin);
      }
    }
  }

  let dist = maxDist;
  if (camOffset.x > 1e-4) {
    dist = Math.min(dist, Math.max(0.05, (maxX - pivot.x) / camOffset.x));
  } else if (camOffset.x < -1e-4) {
    dist = Math.min(dist, Math.max(0.05, (minX - pivot.x) / camOffset.x));
  }
  if (camOffset.y > 1e-4) {
    dist = Math.min(dist, Math.max(0.05, (maxY - pivot.y) / camOffset.y));
  } else if (camOffset.y < -1e-4) {
    dist = Math.min(dist, Math.max(0.05, (minY - pivot.y) / camOffset.y));
  }
  if (camOffset.z > 1e-4) {
    dist = Math.min(dist, Math.max(0.05, (maxZ - pivot.z) / camOffset.z));
  } else if (camOffset.z < -1e-4) {
    dist = Math.min(dist, Math.max(0.05, (minZ - pivot.z) / camOffset.z));
  }
  return dist;
}

/** Raycasts against furniture colliders along the camera boom and shortens `maxDist` on hit. */
export function resolveCameraObstacleDist(
  entries: readonly CollidableEntry[],
  pivot: THREE.Vector3,
  camOffset: THREE.Vector3,
  maxDist: number,
  insideCompartment: boolean,
  raycaster: THREE.Raycaster,
  queryBoxScratch: THREE.Box3,
  desiredPosScratch: THREE.Vector3,
  candidatesScratch: THREE.Object3D[],
): number {
  const desiredCamPos = desiredPosScratch.copy(pivot).addScaledVector(camOffset, maxDist);
  const camQueryBox = queryBoxScratch
    .makeEmpty()
    .expandByPoint(pivot)
    .expandByPoint(desiredCamPos)
    .expandByScalar(0.08);

  candidatesScratch.length = 0;
  for (let i = 0; i < entries.length; i += 1) {
    if (entries[i].isCompartmentModeOnly || entries[i].isCameraIgnored) continue;
    if (entries[i].worldBox.intersectsBox(camQueryBox)) {
      candidatesScratch.push(entries[i].mesh);
    }
  }

  raycaster.set(pivot, camOffset);
  raycaster.far = maxDist;
  const camHits = raycaster.intersectObjects(candidatesScratch, false);
  if (camHits.length === 0) return maxDist;

  // Inside a cramped drawer let the camera tuck right in so it never pokes through a wall
  return insideCompartment
    ? Math.min(maxDist, Math.max(0.005, camHits[0].distance - 0.025))
    : Math.min(maxDist, Math.max(0.05, camHits[0].distance - 0.04));
}

/** Places and orients a Three.js camera on the third-person boom. */
export function applyThirdPersonCamera(
  camera: THREE.Camera,
  pivot: THREE.Vector3,
  camOffset: THREE.Vector3,
  dist: number,
  camYaw: number,
  camPitch: number,
): void {
  camera.position.copy(pivot).addScaledVector(camOffset, dist);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(-camPitch, camYaw, 0);
}
