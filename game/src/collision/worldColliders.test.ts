import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  capsuleOverlapsSolid,
  createWorldColliderCache,
  hasLineOfSight,
  rebuildWorldColliders,
  refreshCompartmentColliders,
  segmentHitsSolid,
} from './worldColliders';
import { createPhysicsScratch } from './capsulePhysics';

function makeBoxMesh(
  w: number,
  h: number,
  d: number,
  pos: [number, number, number] = [0, 0, 0],
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d));
  mesh.position.set(pos[0], pos[1], pos[2]);
  return mesh;
}

describe('worldColliders', () => {
  it('rebuilds colliders on mesh changes and skips rebuild when unchanged', () => {
    const world = new THREE.Group();
    const box = makeBoxMesh(0.4, 0.4, 0.4, [0, 0.2, 0]);
    world.add(box);

    const cache = createWorldColliderCache();
    expect(rebuildWorldColliders(world, cache)).toBe(true);
    expect(cache.entries).toHaveLength(1);
    expect(rebuildWorldColliders(world, cache)).toBe(false);

    world.add(makeBoxMesh(0.2, 0.2, 0.2, [1, 0.1, 0]));
    expect(rebuildWorldColliders(world, cache)).toBe(true);
    expect(cache.entries).toHaveLength(2);
  });

  it('skips non-collidable meshes and classifies cushions, sofas, and one-way shelves', () => {
    const world = new THREE.Group();

    const nonCollidable = makeBoxMesh(0.2, 0.2, 0.2);
    nonCollidable.userData.nonCollidable = true;
    world.add(nonCollidable);

    const pigeonGroup = new THREE.Group();
    pigeonGroup.name = 'scene-item-pigeon';
    pigeonGroup.add(makeBoxMesh(0.1, 0.1, 0.1));
    world.add(pigeonGroup);

    const cushionGroup = new THREE.Group();
    cushionGroup.name = 'scene-item-blue-cushion';
    cushionGroup.add(makeBoxMesh(0.3, 0.15, 0.3, [0, 0.4, 0]));
    world.add(cushionGroup);

    const sofaGroup = new THREE.Group();
    sofaGroup.name = 'scene-item-sofa';
    sofaGroup.add(makeBoxMesh(1.6, 0.7, 0.8, [0, 0.35, 0]));
    world.add(sofaGroup);

    const shelfBoard = makeBoxMesh(0.6, 0.03, 0.3, [1, 0.5, 0]);
    shelfBoard.userData.oneWayPlatform = true;
    world.add(shelfBoard);

    // Visual wooden-shelf GLB is non-collidable (replaced by explicit one-way platforms)
    const visualShelf = new THREE.Group();
    visualShelf.name = 'scene-item-wooden-shelf';
    visualShelf.add(makeBoxMesh(0.4, 1.38, 0.36, [1, 0.69, 0]));
    world.add(visualShelf);

    const cache = createWorldColliderCache();
    rebuildWorldColliders(world, cache);

    expect(cache.entries).toHaveLength(3);
    expect(cache.entries.some((e) => e.isCushion)).toBe(true);
    expect(cache.entries.find((e) => e.sofaArmAxis !== null)?.sofaArmAxis).toBe('x');
    expect(cache.entries.filter((e) => e.isOneWay)).toHaveLength(1);
  });

  it('refreshes moving compartment colliders when their transform changes', () => {
    const world = new THREE.Group();
    const drawer = makeBoxMesh(0.4, 0.2, 0.4, [0, 0.1, 0]);
    drawer.userData.compartmentCollider = true;
    world.add(drawer);

    const cache = createWorldColliderCache();
    rebuildWorldColliders(world, cache);
    expect(cache.entries[0].worldBox.max.z).toBeCloseTo(0.2);

    drawer.position.z = 0.5;
    refreshCompartmentColliders(cache.entries);
    expect(cache.entries[0].worldBox.max.z).toBeCloseTo(0.7);
  });

  it('tests line of sight while ignoring one-way and compartment-mode-only colliders', () => {
    const world = new THREE.Group();
    const wall = makeBoxMesh(0.1, 1.0, 1.0, [0, 0.5, 0]);
    world.add(wall);

    const shelfBoard = makeBoxMesh(1.0, 0.02, 1.0, [2, 0.5, 0]);
    shelfBoard.userData.oneWayPlatform = true;
    world.add(shelfBoard);

    const lid = makeBoxMesh(0.1, 1.0, 1.0, [4, 0.5, 0]);
    lid.userData.compartmentModeOnly = true;
    world.add(lid);

    const cache = createWorldColliderCache();
    rebuildWorldColliders(world, cache);

    const box = new THREE.Box3();
    const ray = new THREE.Ray();

    // Blocked by solid wall at x = 0
    expect(
      segmentHitsSolid(
        cache.entries,
        new THREE.Vector3(-0.5, 0.5, 0),
        new THREE.Vector3(0.5, 0.5, 0),
        box,
        ray,
      ),
    ).toBe(true);
    expect(
      hasLineOfSight(
        cache.entries,
        new THREE.Vector3(-0.5, 0.5, 0),
        new THREE.Vector3(0.5, 0.5, 0),
        box,
        ray,
      ),
    ).toBe(false);

    // Passes through one-way shelf at x = 2
    expect(
      hasLineOfSight(
        cache.entries,
        new THREE.Vector3(2, 0.2, 0),
        new THREE.Vector3(2, 0.8, 0),
        box,
        ray,
      ),
    ).toBe(true);

    // Passes through compartment-mode-only lid at x = 4
    expect(
      hasLineOfSight(
        cache.entries,
        new THREE.Vector3(3.5, 0.5, 0),
        new THREE.Vector3(4.5, 0.5, 0),
        box,
        ray,
      ),
    ).toBe(true);
  });

  it('detects capsule overlap with solid and optional compartment colliders', () => {
    const world = new THREE.Group();
    const drawer = makeBoxMesh(0.4, 0.4, 0.4, [0, 0.2, 0]);
    drawer.userData.compartmentCollider = true;
    world.add(drawer);

    const cache = createWorldColliderCache();
    rebuildWorldColliders(world, cache);
    const scratch = createPhysicsScratch();
    // Segment 0.01m inside the x = 0.2 face (within capsule radius 0.04m)
    const seg = new THREE.Line3(new THREE.Vector3(0.19, 0.1, 0), new THREE.Vector3(0.19, 0.2, 0));

    expect(capsuleOverlapsSolid(cache.entries, seg, 0.04, scratch.overlap, false)).toBe(false);
    expect(capsuleOverlapsSolid(cache.entries, seg, 0.04, scratch.overlap, true)).toBe(true);

    // Clear of the box
    const farSeg = new THREE.Line3(new THREE.Vector3(0.5, 0.1, 0), new THREE.Vector3(0.5, 0.2, 0));
    expect(capsuleOverlapsSolid(cache.entries, farSeg, 0.04, scratch.overlap, true)).toBe(false);
  });
});
