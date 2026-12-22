import type { RoomConfig } from '@render/scene-shared';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  CHARACTER_HEIGHT,
  CHARACTER_RADIUS,
  CROUCH_HEIGHT,
  createPhysicsScratch,
  isBlockedOverhead,
  stepCharacterPhysics,
  tryLedgeCatch,
} from './capsulePhysics';
import { createWorldColliderCache, rebuildWorldColliders } from './worldColliders';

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
      width: 1.0,
      height: 1.5,
      sillHeight: 0,
      recessDepth: 0.3,
    },
  ],
};

describe('capsulePhysics', () => {
  it('pulls an airborne character down to the floor and marks grounded', () => {
    const pos = new THREE.Vector3(0, 0.2, 0);
    const vel = new THREE.Vector3(0, 0, 0);
    const scratch = createPhysicsScratch();

    let grounded = false;
    for (let i = 0; i < 30; i += 1) {
      grounded = stepCharacterPhysics({
        room: ROOM,
        entries: [],
        pos,
        vel,
        dt: 1 / 60,
        activeHeight: CHARACTER_HEIGHT,
        onlyCompartments: false,
        horizVx: 0,
        horizVz: 0,
        moveDirX: 0,
        moveDirZ: 0,
        canClimbCushion: false,
        scratch,
      });
    }

    expect(grounded).toBe(true);
    expect(pos.y).toBe(0);
    expect(vel.y).toBe(0);
  });

  it('clamps to room walls but allows stepping into a wall opening recess', () => {
    const scratch = createPhysicsScratch();

    // Against solid right wall (no opening)
    const wallPos = new THREE.Vector3(2.4, 0, 0);
    stepCharacterPhysics({
      room: ROOM,
      entries: [],
      pos: wallPos,
      vel: new THREE.Vector3(),
      dt: 0.1,
      activeHeight: CHARACTER_HEIGHT,
      onlyCompartments: false,
      horizVx: 5,
      horizVz: 0,
      moveDirX: 1,
      moveDirZ: 0,
      canClimbCushion: false,
      scratch,
    });
    expect(wallPos.x).toBeCloseTo(ROOM.width / 2 - CHARACTER_RADIUS);

    // Into front window opening recess at x = 0
    const recessPos = new THREE.Vector3(0, 0, 1.4);
    stepCharacterPhysics({
      room: ROOM,
      entries: [],
      pos: recessPos,
      vel: new THREE.Vector3(),
      dt: 0.1,
      activeHeight: CHARACTER_HEIGHT,
      onlyCompartments: false,
      horizVx: 0,
      horizVz: 5,
      moveDirX: 0,
      moveDirZ: 1,
      canClimbCushion: false,
      scratch,
    });
    expect(recessPos.z).toBeCloseTo(ROOM.depth / 2 + 0.3 - CHARACTER_RADIUS);
  });

  it('allows jumping up through a one-way platform and landing on it from above', () => {
    const world = new THREE.Group();
    const board = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.02, 1.0));
    board.position.set(0, 0.5, 0); // top at y = 0.51
    board.userData.oneWayPlatform = true;
    world.add(board);

    const cache = createWorldColliderCache();
    rebuildWorldColliders(world, cache);
    const scratch = createPhysicsScratch();

    // Moving upward from below passes right through
    const upPos = new THREE.Vector3(0, 0.4, 0);
    const upVel = new THREE.Vector3(0, 3.0, 0);
    stepCharacterPhysics({
      room: ROOM,
      entries: cache.entries,
      pos: upPos,
      vel: upVel,
      dt: 0.1,
      activeHeight: CHARACTER_HEIGHT,
      onlyCompartments: false,
      horizVx: 0,
      horizVz: 0,
      moveDirX: 0,
      moveDirZ: 0,
      canClimbCushion: false,
      scratch,
    });
    expect(upPos.y).toBeGreaterThan(0.55);

    // Falling from above lands on top of the board
    const downPos = new THREE.Vector3(0, 0.6, 0);
    const downVel = new THREE.Vector3(0, -1.0, 0);
    let grounded = false;
    for (let i = 0; i < 15; i += 1) {
      grounded = stepCharacterPhysics({
        room: ROOM,
        entries: cache.entries,
        pos: downPos,
        vel: downVel,
        dt: 1 / 60,
        activeHeight: CHARACTER_HEIGHT,
        onlyCompartments: false,
        horizVx: 0,
        horizVz: 0,
        moveDirX: 0,
        moveDirZ: 0,
        canClimbCushion: false,
        scratch,
      });
    }
    expect(grounded).toBe(true);
    expect(downPos.y).toBeCloseTo(0.51, 2);
  });

  it('detects solid geometry blocking standing up from crouch', () => {
    const world = new THREE.Group();
    const overhang = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.04, 0.6));
    overhang.position.set(0, 0.13, 0); // bottom at 0.11m: fits crouch (0.095m), blocks stand (0.16m)
    world.add(overhang);

    const cache = createWorldColliderCache();
    rebuildWorldColliders(world, cache);
    const scratch = createPhysicsScratch();

    expect(isBlockedOverhead(cache.entries, new THREE.Vector3(0, 0, 0), false, scratch)).toBe(true);
    expect(isBlockedOverhead(cache.entries, new THREE.Vector3(1, 0, 0), false, scratch)).toBe(
      false,
    );
  });

  it('catches a reachable ledge when blocked horizontally, and forces crouch under low headroom', () => {
    const world = new THREE.Group();
    // Ledge block from x = 0.05..0.55, top at y = 0.30
    const ledge = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.6));
    ledge.position.set(0.3, 0.15, 0);
    world.add(ledge);

    const cache = createWorldColliderCache();
    rebuildWorldColliders(world, cache);
    const scratch = createPhysicsScratch();

    // Character blocked at x = 0.0, y = 0.285 (within 0.03m reach of 0.30m ledge)
    const pos = new THREE.Vector3(0, 0.285, 0);
    const vel = new THREE.Vector3(0, -0.2, 0);
    const result = tryLedgeCatch(
      ROOM,
      cache.entries,
      pos,
      vel,
      new THREE.Vector3(1, 0, 0),
      0,
      0,
      0.05,
      false,
      scratch,
    );
    expect(result).toEqual({ caught: true, forcedCrouch: false });
    expect(pos.y).toBeCloseTo(0.302, 3);
    expect(vel.y).toBe(0);

    // Add a low ceiling over the ledge (bottom at 0.42m -> 0.12m clearance, fits crouch 0.095m only)
    const ceiling = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.04, 0.6));
    ceiling.position.set(0.3, 0.44, 0);
    world.add(ceiling);
    rebuildWorldColliders(world, cache);

    const pos2 = new THREE.Vector3(0, 0.285, 0);
    const vel2 = new THREE.Vector3(0, -0.2, 0);
    const result2 = tryLedgeCatch(
      ROOM,
      cache.entries,
      pos2,
      vel2,
      new THREE.Vector3(1, 0, 0),
      0,
      0,
      0.05,
      false,
      scratch,
    );
    expect(result2).toEqual({ caught: true, forcedCrouch: true });
    expect(pos2.y + CROUCH_HEIGHT).toBeLessThan(0.42);
  });
});
