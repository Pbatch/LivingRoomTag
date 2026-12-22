import type { RoomConfig } from '@render/scene-shared';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  applyThirdPersonCamera,
  clampCameraDistToRoom,
  computeCameraOffset,
  resolveCameraObstacleDist,
} from './followCamera';
import { createWorldColliderCache, rebuildWorldColliders } from '../collision/worldColliders';

const ROOM: RoomConfig = {
  width: 5.0,
  depth: 3.0,
  height: 2.4,
  wallColor: '#ffffff',
  floorColor: '#cccccc',
  openings: [
    {
      id: 'front-window',
      kind: 'window',
      wall: 'front',
      center: 0,
      width: 1.2,
      height: 1.4,
      sillHeight: 0.0,
      recessDepth: 0.3,
    },
  ],
};

describe('followCamera', () => {
  it('computes a unit direction vector from yaw and pitch', () => {
    const out = computeCameraOffset(0, 0, new THREE.Vector3());
    expect(out.toArray()).toEqual([0, 0, 1]);

    const angled = computeCameraOffset(Math.PI / 2, Math.PI / 6, new THREE.Vector3());
    expect(angled.length()).toBeCloseTo(1);
    expect(angled.x).toBeCloseTo(Math.cos(Math.PI / 6));
    expect(angled.y).toBeCloseTo(0.5);
    expect(angled.z).toBeCloseTo(0);
  });

  it('clamps boom distance to room walls and expands into openings when enabled', () => {
    const pivot = new THREE.Vector3(0, 0.3, 1.3); // 0.2m from front wall (z = 1.5)
    const camOffset = new THREE.Vector3(0, 0, 1);

    const withoutOpenings = clampCameraDistToRoom(ROOM, pivot, camOffset, 0.54, 0.05, false);
    expect(withoutOpenings).toBeCloseTo(0.15);

    const withOpenings = clampCameraDistToRoom(ROOM, pivot, camOffset, 0.54, 0.05, true);
    expect(withOpenings).toBeCloseTo(0.45);
  });

  it('shortens boom on solid obstacle hits and ignores cameraIgnore colliders', () => {
    const world = new THREE.Group();
    const obstacle = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.1));
    obstacle.position.set(0, 0.25, 0.3); // front face at z = 0.25
    world.add(obstacle);

    const ignored = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.1));
    ignored.position.set(0, 0.25, 0.15);
    ignored.userData.cameraIgnore = true;
    world.add(ignored);

    const cache = createWorldColliderCache();
    rebuildWorldColliders(world, cache);

    const pivot = new THREE.Vector3(0, 0.25, 0);
    const camOffset = new THREE.Vector3(0, 0, 1);
    const raycaster = new THREE.Raycaster();
    const queryBox = new THREE.Box3();
    const desiredPos = new THREE.Vector3();
    const candidates: THREE.Object3D[] = [];

    const outsideDist = resolveCameraObstacleDist(
      cache.entries,
      pivot,
      camOffset,
      0.54,
      false,
      raycaster,
      queryBox,
      desiredPos,
      candidates,
    );
    // Hits solid obstacle at distance 0.25, backs off by 0.04 -> 0.21
    expect(outsideDist).toBeCloseTo(0.21);

    const insideDist = resolveCameraObstacleDist(
      cache.entries,
      pivot,
      camOffset,
      0.54,
      true,
      raycaster,
      queryBox,
      desiredPos,
      candidates,
    );
    // Inside compartment backs off by 0.025 -> 0.225
    expect(insideDist).toBeCloseTo(0.225);
  });

  it('positions and orients a Three.js camera on the third-person boom', () => {
    const camera = new THREE.PerspectiveCamera();
    const pivot = new THREE.Vector3(1, 0.5, -1);
    const offset = computeCameraOffset(0.5, 0.28, new THREE.Vector3());

    applyThirdPersonCamera(camera, pivot, offset, 0.54, 0.5, 0.28);

    expect(camera.position.x).toBeCloseTo(1 + offset.x * 0.54);
    expect(camera.position.y).toBeCloseTo(0.5 + offset.y * 0.54);
    expect(camera.position.z).toBeCloseTo(-1 + offset.z * 0.54);
    expect(camera.rotation.order).toBe('YXZ');
    expect(camera.rotation.x).toBeCloseTo(-0.28);
    expect(camera.rotation.y).toBeCloseTo(0.5);
    expect(camera.rotation.z).toBe(0);
  });
});
