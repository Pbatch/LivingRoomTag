import * as THREE from 'three';
import { acceleratedRaycast, type ExtendedTriangle, MeshBVH } from 'three-mesh-bvh';
import type { CompartmentCavity, CompartmentId } from '@render/scene-shared';

export interface CollidableEntry {
  mesh: THREE.Mesh;
  bvh: MeshBVH;
  worldBox: THREE.Box3;
  worldMatrix: THREE.Matrix4;
  invMatrix: THREE.Matrix4;
  isDoormat: boolean;
  /** Sofa cushion that the character smoothly climbs onto when walking into it. */
  isCushion: boolean;
  /** World axis ('x' or 'z') along which a sofa's armrests face, for climbing over armrests. */
  sofaArmAxis: 'x' | 'z' | null;
  /** Sliding drawer / hinged lid part: world transform is refreshed every frame. */
  isCompartment: boolean;
  /** Collides only while in drawer mode; never hit by camera / shadow / LOS rays. */
  isCompartmentModeOnly: boolean;
  /** Platform you can jump up through from below and land on from above (shelf boards, tree discs). */
  isOneWay: boolean;
  /** Invisible gameplay collider (e.g. the tree platforms): never stops the camera. */
  isCameraIgnored: boolean;
}

export interface CompartmentEntry {
  drawerId: CompartmentId;
  group: THREE.Object3D;
  cavity: CompartmentCavity;
  prevInvMatrix: THREE.Matrix4;
  prevWorldPos: THREE.Vector3;
  hasPrev: boolean;
}

export interface WorldColliderCache {
  entries: CollidableEntry[];
  compartments: CompartmentEntry[];
  lastMeshes: THREE.Mesh[];
}

export function createWorldColliderCache(): WorldColliderCache {
  return {
    entries: [],
    compartments: [],
    lastMeshes: [],
  };
}

/** The 4 sofa cushions: walking into them smoothly climbs onto their top instead of stopping. */
const CLIMBABLE_CUSHION_NAMES = new Set([
  'scene-item-blue-cushion',
  'scene-item-blue-cushion-2',
  'scene-item-striped-cushion',
  'scene-item-striped-cushion-2',
]);

/** Sofas: once off the floor, walking into their side armrests climbs smoothly over them. */
const CLIMBABLE_SOFA_NAMES = new Set(['scene-item-sofa', 'scene-item-sofa-2']);

/**
 * Scene items whose thin horizontal parts are one-way platforms (taller parts like the wooden
 * shelf's corner posts have no collision): the wooden shelf's boards, and the Christmas tree's
 * stacked platforms (GameCanvas).
 */
const ONE_WAY_ITEM_NAMES = new Set(['scene-item-wooden-shelf', 'christmas-tree-platforms']);

/**
 * Scene items the character passes straight through: the pigeon, the birdseed tub, and the
 * Christmas tree model (its hitbox is the separate `christmas-tree-platforms`).
 */
const NON_COLLIDABLE_ITEM_NAMES = new Set([
  'scene-item-pigeon',
  'scene-item-birdseed-tub',
  'scene-item-christmas-tree',
]);

/** Meshes of a one-way item shorter than this are treated as pass-through boards. */
const ONE_WAY_MAX_PART_HEIGHT = 0.1;

function isInNonCollidableItem(obj: THREE.Object3D): boolean {
  let curr: THREE.Object3D | null = obj;
  while (curr) {
    if (NON_COLLIDABLE_ITEM_NAMES.has(curr.name)) return true;
    curr = curr.parent;
  }
  return false;
}

/**
 * Rebuilds the shared BVH + AABB collider cache when the set of meshes under `world` changes.
 * Returns `true` if a rebuild occurred.
 */
export function rebuildWorldColliders(world: THREE.Object3D, cache: WorldColliderCache): boolean {
  world.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  const compartmentGroups: THREE.Object3D[] = [];
  world.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !obj.userData.nonCollidable && !isInNonCollidableItem(obj)) {
      meshes.push(obj);
    }
    if (typeof obj.userData.compartmentId === 'string' && obj.userData.compartmentCavity) {
      compartmentGroups.push(obj);
    }
  });

  const prev = cache.lastMeshes;
  if (meshes.length === prev.length && meshes.every((mesh, i) => mesh === prev[i])) {
    return false;
  }
  cache.lastMeshes = meshes;

  cache.compartments = compartmentGroups.map((group) => ({
    drawerId: group.userData.compartmentId as CompartmentId,
    group,
    cavity: group.userData.compartmentCavity as CompartmentCavity,
    prevInvMatrix: new THREE.Matrix4(),
    prevWorldPos: new THREE.Vector3(),
    hasPrev: false,
  }));

  const entries: CollidableEntry[] = [];
  for (const mesh of meshes) {
    const geo = mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
    if (!geo.attributes.position) continue;
    if (!geo.boundsTree) {
      geo.boundsTree = new MeshBVH(geo);
    }
    // GLBs stream in after drei's <Bvh> has already patched the meshes it found on mount, so
    // late meshes still raycast every triangle for the camera and shadow rays each frame.
    // Route them through the BVH built above.
    if (mesh.raycast === THREE.Mesh.prototype.raycast) {
      mesh.raycast = acceleratedRaycast;
    }
    if (!geo.boundingBox) {
      geo.computeBoundingBox();
    }
    const worldBox = new THREE.Box3().setFromObject(mesh);
    if (worldBox.isEmpty()) continue;

    const worldMatrix = mesh.matrixWorld.clone();
    const invMatrix = worldMatrix.clone().invert();
    let isDoormat = false;
    let isCushion = false;
    let isSofa = false;
    let inOneWayItem = false;
    let curr: THREE.Object3D | null = mesh;
    while (curr) {
      if (curr.name === 'scene-item-doormat') {
        isDoormat = true;
        break;
      }
      if (CLIMBABLE_CUSHION_NAMES.has(curr.name)) {
        isCushion = true;
        break;
      }
      if (CLIMBABLE_SOFA_NAMES.has(curr.name)) {
        isSofa = true;
        break;
      }
      if (ONE_WAY_ITEM_NAMES.has(curr.name)) {
        inOneWayItem = true;
        break;
      }
      curr = curr.parent;
    }
    const isOneWay = inOneWayItem && worldBox.max.y - worldBox.min.y < ONE_WAY_MAX_PART_HEIGHT;
    // Tall parts of one-way items (the wooden shelf's 4 corner posts) have no collision
    if (inOneWayItem && !isOneWay) continue;
    const sofaArmAxis: 'x' | 'z' | null = isSofa
      ? worldBox.max.x - worldBox.min.x >= worldBox.max.z - worldBox.min.z
        ? 'x'
        : 'z'
      : null;

    entries.push({
      mesh,
      bvh: geo.boundsTree,
      worldBox,
      worldMatrix,
      invMatrix,
      isDoormat,
      isCushion,
      sofaArmAxis,
      isCompartment: Boolean(mesh.userData.compartmentCollider),
      isCompartmentModeOnly: Boolean(mesh.userData.compartmentModeOnly),
      isOneWay,
      isCameraIgnored: Boolean(mesh.userData.cameraIgnore),
    });
  }

  cache.entries = entries;
  return true;
}

/** Refreshes world transforms and AABBs of dynamic compartment colliders (drawers, hinged lid). */
export function refreshCompartmentColliders(entries: CollidableEntry[]): void {
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry.isCompartment) continue;
    entry.mesh.updateWorldMatrix(true, false);
    if (entry.mesh.matrixWorld.equals(entry.worldMatrix)) continue;
    entry.worldMatrix.copy(entry.mesh.matrixWorld);
    entry.invMatrix.copy(entry.worldMatrix).invert();
    const bbox = entry.mesh.geometry.boundingBox;
    if (bbox) {
      entry.worldBox.copy(bbox).applyMatrix4(entry.worldMatrix);
    }
  }
}

/** Does a world-space segment intersect any solid (non-one-way, non-drawer-mode-only) collider? */
export function segmentHitsSolid(
  entries: CollidableEntry[],
  from: THREE.Vector3,
  to: THREE.Vector3,
  boxScratch: THREE.Box3,
  rayScratch: THREE.Ray,
): boolean {
  boxScratch.makeEmpty().expandByPoint(from).expandByPoint(to).expandByScalar(0.001);
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.isCompartmentModeOnly || entry.isOneWay || !entry.worldBox.intersectsBox(boxScratch)) {
      continue;
    }
    rayScratch.origin.copy(from).applyMatrix4(entry.invMatrix);
    rayScratch.direction.copy(to).applyMatrix4(entry.invMatrix).sub(rayScratch.origin);
    const localLen = rayScratch.direction.length();
    if (localLen < 1e-6) continue;
    rayScratch.direction.divideScalar(localLen);
    if (entry.bvh.raycastFirst(rayScratch, THREE.DoubleSide, 0, localLen)) {
      return true;
    }
  }
  return false;
}

/** True when no solid collider blocks the segment between `from` and `to`. */
export function hasLineOfSight(
  entries: CollidableEntry[],
  from: THREE.Vector3,
  to: THREE.Vector3,
  boxScratch: THREE.Box3,
  rayScratch: THREE.Ray,
): boolean {
  return !segmentHitsSolid(entries, from, to, boxScratch, rayScratch);
}

export interface OverlapScratch {
  box: THREE.Box3;
  localBox: THREE.Box3;
  tri: ExtendedTriangle;
  triPoint: THREE.Vector3;
  capPoint: THREE.Vector3;
}

/** Does a capsule overlap any solid (non drawer-part) collider? */
export function capsuleOverlapsSolid(
  entries: CollidableEntry[],
  seg: THREE.Line3,
  radius: number,
  scratch: OverlapScratch,
  /** Also test drawer parts (never the drawer-mode-only lids). */
  includeCompartments = false,
): boolean {
  const box = scratch.box.makeEmpty().expandByPoint(seg.start).expandByPoint(seg.end);
  box.expandByScalar(radius);
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const skip = includeCompartments ? entry.isCompartmentModeOnly : entry.isCompartment;
    if (skip || !entry.worldBox.intersectsBox(box)) continue;
    const localBox = scratch.localBox.copy(box).applyMatrix4(entry.invMatrix);
    let hit = false;
    entry.bvh.shapecast({
      intersectsBounds: (b) => b.intersectsBox(localBox),
      intersectsTriangle: (tri) => {
        const worldTri = scratch.tri;
        worldTri.a.copy(tri.a).applyMatrix4(entry.worldMatrix);
        worldTri.b.copy(tri.b).applyMatrix4(entry.worldMatrix);
        worldTri.c.copy(tri.c).applyMatrix4(entry.worldMatrix);
        const dist = worldTri.closestPointToSegment(seg, scratch.triPoint, scratch.capPoint);
        hit = dist < radius;
        return hit;
      },
    });
    if (hit) return true;
  }
  return false;
}
