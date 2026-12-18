import { useCallback, useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { ExtendedTriangle, MeshBVH } from 'three-mesh-bvh';
import type { CompartmentCavity, CompartmentId, RoomConfig, Vec3 } from '@render/scene-shared';
import type { PlayerPosePacket } from '../multiplayer/types';
import { PlantCharacter, type PlayableCharacterId } from './PlantCharacter';

export type DrawerId = CompartmentId;

export type InteractTarget =
  | { kind: 'light'; itemId: string; label: string }
  | { kind: 'light-switch'; label: string }
  | { kind: 'curtains'; openingId: string; label: string }
  | { kind: 'drawer'; drawerId: DrawerId; label: string }
  | { kind: 'cushion'; cushionId: string; label: string };

export interface CushionTarget {
  cushionId: string;
  label: string;
  position: Vec3;
}

/** World-space top surface a cushion bounce lands on (axis-aligned, already inset). */
export interface BounceLanding {
  x: number;
  y: number;
  z: number;
  halfX: number;
  halfZ: number;
}

/** A scene item with a switchable light (lamps, ceiling lights, the Christmas tree). */
export interface LightTarget {
  itemId: string;
  label: string;
  position: Vec3;
  /** Horizontal reach within which E toggles it. */
  reach: number;
  /** The wall switch: E toggles a random ceiling light instead of this item. */
  isSwitch?: boolean;
  /** World [minY, maxY] band the character's body must overlap to reach it (e.g. a wall switch). */
  reachHeight?: [number, number];
}

export interface DrawerTarget {
  drawerId: DrawerId;
  label: string;
  position: Vec3;
}

export interface ChameleonControllerProps {
  room: RoomConfig;
  worldGroupRef: React.RefObject<THREE.Group | null>;
  characterId: PlayableCharacterId;
  playerName: string;
  respawnNonce: number;
  lightTargets: LightTarget[];
  drawers: DrawerTarget[];
  cushions: CushionTarget[];
  bounceLanding: BounceLanding | null;
  /** Incremented each time E is pressed on a cushion: launches a bounce onto bounceLanding. */
  bounceNonce: number;
  onInteractTargetChange: (target: InteractTarget | null) => void;
  /** Fires when the character climbs into / out of a sofa or coffee table drawer's cavity. */
  onCompartmentChange?: (drawerId: DrawerId | null) => void;
  onLocalPoseUpdate?: (pose: PlayerPosePacket) => void;
}

interface CollidableEntry {
  mesh: THREE.Mesh;
  bvh: MeshBVH;
  worldBox: THREE.Box3;
  worldMatrix: THREE.Matrix4;
  invMatrix: THREE.Matrix4;
  isDoormat: boolean;
  /** Sliding drawer part: world transform is refreshed every frame. */
  isCompartment: boolean;
  /** Collides only while in drawer mode; never hit by camera / shadow rays. */
  isCompartmentModeOnly: boolean;
  /** Platform you can jump up through from below and land on from above (shelf boards). */
  isOneWay: boolean;
}

interface CompartmentEntry {
  drawerId: DrawerId;
  group: THREE.Object3D;
  cavity: CompartmentCavity;
  prevInvMatrix: THREE.Matrix4;
  prevWorldPos: THREE.Vector3;
  hasPrev: boolean;
}

const CHARACTER_RADIUS = 0.04;
const CHARACTER_HEIGHT = 0.16;
/**
 * Crouched capsule height: low enough to crawl under the coffee table's bottom shelf (lowest
 * edge lip ≈ 0.098 m world) and under its drawers when they are pulled open.
 */
const CROUCH_HEIGHT = 0.095;
const CROUCH_SPEED = 0.44;
const WALK_SPEED = 0.76;
const DOORMAT_SPEED_MULTIPLIER = 0.42;
const DOORMAT_SLIDE_FRICTION_MULTIPLIER = 3.0;
const SLIDE_SPEED = 1.52;
const SLIDE_GROUND_FRICTION = 2.4;
const SLIDE_AIR_DRAG = 0.35;
const SLIDE_STEER_RATE = 2.2;
const SLIDE_JUMP_Y_CAP = 2.2;
const GRAVITY = 10.5;
const JUMP_VELOCITY = 3.35;
const CAMERA_DISTANCE = 0.54;
/** J / L camera turn rate, radians per second (~140°/s). */
const KEY_TURN_SPEED = 2.4;
const CAMERA_PIVOT_Y = 0.11;
const CROUCH_CAMERA_PIVOT_Y = 0.075;
const PHYSICS_SUBSTEPS = 4;
/** Below this open progress the drawer cavity is (partly) under its ceiling: stay crouched. */
const COMPARTMENT_STAND_PROGRESS = 0.97;
/** Feet must be within this height of the floor to open/close a compartment from outside. */
const COMPARTMENT_GROUND_TOLERANCE = 0.03;
/** Cushions bounce you from the sofa seat or the cushion itself (not from the floor). */
const CUSHION_MIN_Y = 0.25;
const CUSHION_INTERACT_DIST = 0.34;
/** Peak of a cushion bounce, above the higher of the take-off and landing heights. */
const BOUNCE_APEX_HEIGHT = 0.42;
/** Scene items whose thin horizontal parts are one-way platforms (tall posts stay solid). */
const ONE_WAY_ITEM_NAMES = new Set(['scene-item-wooden-shelf']);
/** Meshes of a one-way item shorter than this are treated as pass-through boards. */
const ONE_WAY_MAX_PART_HEIGHT = 0.1;
/** How far below a board's top the feet may already be and still land on it. */
const ONE_WAY_LANDING_TOLERANCE = 0.01;

const DOWN = new THREE.Vector3(0, -1, 0);

interface OverlapScratch {
  box: THREE.Box3;
  localBox: THREE.Box3;
  tri: ExtendedTriangle;
  triPoint: THREE.Vector3;
  capPoint: THREE.Vector3;
}

/** Does a capsule overlap any solid (non drawer-part) collider? */
function capsuleOverlapsSolid(
  entries: CollidableEntry[],
  seg: THREE.Line3,
  radius: number,
  scratch: OverlapScratch,
): boolean {
  const box = scratch.box.makeEmpty().expandByPoint(seg.start).expandByPoint(seg.end);
  box.expandByScalar(radius);
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.isCompartment || !entry.worldBox.intersectsBox(box)) continue;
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

export function ChameleonController({
  room,
  worldGroupRef,
  characterId,
  playerName,
  respawnNonce,
  lightTargets,
  drawers,
  cushions,
  bounceLanding,
  bounceNonce,
  onInteractTargetChange,
  onCompartmentChange,
  onLocalPoseUpdate,
}: ChameleonControllerProps) {
  const { camera } = useThree();

  const characterGroupRef = useRef<THREE.Group>(null);
  const posRef = useRef(new THREE.Vector3(0, 0.04, 0.75));
  const velRef = useRef(new THREE.Vector3(0, 0, 0));
  const groundedRef = useRef(true);
  const facingYawRef = useRef(Math.PI);

  const camYawRef = useRef(0);
  // Fixed camera pitch (mouse look removed; J / L only change yaw)
  const camPitchRef = useRef(0.28);

  const keysRef = useRef<Set<string>>(new Set());
  const isSlidingRef = useRef(false);
  const slideUsedInAirRef = useRef(false);
  const slideSpeedRef = useRef(0);
  const slideDirRef = useRef(new THREE.Vector3(0, 0, 1));
  /** Ballistic cushion bounce in progress: fixed horizontal velocity, input ignored. */
  const bounceRef = useRef({ active: false, vx: 0, vz: 0, elapsed: 0, duration: 0 });
  const interactTargetKeyRef = useRef<string | null>(null);
  const motionRef = useRef({
    speed: 0,
    grounded: true,
    vy: 0,
    shadowDrop: 0,
    crouching: false,
    sliding: false,
  });
  const cameraPivotYRef = useRef(CAMERA_PIVOT_Y);
  const cameraDistRef = useRef(CAMERA_DISTANCE);

  const raycasterRef = useRef(new THREE.Raycaster());
  const collidableEntriesRef = useRef<CollidableEntry[]>([]);
  const compartmentsRef = useRef<CompartmentEntry[]>([]);
  const insideCompartmentRef = useRef<DrawerId | null>(null);
  /** Whether last frame ran in drawer mode (furniture meshes ignored). */
  const drawerModeRef = useRef(false);
  const cameraMeshesRef = useRef<THREE.Object3D[]>([]);
  const lastMeshCountRef = useRef(-1);

  // Reusable scratch objects (zero per-frame allocations)
  const tempVecA = useRef(new THREE.Vector3());
  const tempVecB = useRef(new THREE.Vector3());
  const tempVecC = useRef(new THREE.Vector3());
  const tempRayOrigin = useRef(new THREE.Vector3());
  const tempCapsuleSegment = useRef(new THREE.Line3());
  const tempInitialStart = useRef(new THREE.Vector3());
  const tempDelta = useRef(new THREE.Vector3());
  const tempCapsuleBox = useRef(new THREE.Box3());
  const tempLocalQueryBox = useRef(new THREE.Box3());
  const tempWorldTri = useRef(new ExtendedTriangle());
  const tempTriPoint = useRef(new THREE.Vector3());
  const tempCapPoint = useRef(new THREE.Vector3());
  const tempPushDir = useRef(new THREE.Vector3());
  const tempLocalPos = useRef(new THREE.Vector3());
  const tempCarry = useRef(new THREE.Vector3());

  const rebuildCollidables = useCallback(() => {
    const world = worldGroupRef.current;
    if (!world) return;

    world.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    const compartmentGroups: THREE.Object3D[] = [];
    world.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !obj.userData.nonCollidable) {
        meshes.push(obj);
      }
      if (typeof obj.userData.compartmentId === 'string' && obj.userData.compartmentCavity) {
        compartmentGroups.push(obj);
      }
    });

    if (meshes.length === lastMeshCountRef.current) return;
    lastMeshCountRef.current = meshes.length;

    compartmentsRef.current = compartmentGroups.map((group) => ({
      drawerId: group.userData.compartmentId as DrawerId,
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
      if (!geo.boundingBox) {
        geo.computeBoundingBox();
      }
      const worldBox = new THREE.Box3().setFromObject(mesh);
      if (worldBox.isEmpty()) continue;

      const worldMatrix = mesh.matrixWorld.clone();
      const invMatrix = worldMatrix.clone().invert();
      let isDoormat = false;
      let inOneWayItem = false;
      let curr: THREE.Object3D | null = mesh;
      while (curr) {
        if (curr.name === 'scene-item-doormat') {
          isDoormat = true;
          break;
        }
        if (ONE_WAY_ITEM_NAMES.has(curr.name)) {
          inOneWayItem = true;
          break;
        }
        curr = curr.parent;
      }
      const isOneWay =
        inOneWayItem && worldBox.max.y - worldBox.min.y < ONE_WAY_MAX_PART_HEIGHT;
      entries.push({
        mesh,
        bvh: geo.boundsTree,
        worldBox,
        worldMatrix,
        invMatrix,
        isDoormat,
        isCompartment: Boolean(mesh.userData.compartmentCollider),
        isCompartmentModeOnly: Boolean(mesh.userData.compartmentModeOnly),
        isOneWay,
      });
    }
    collidableEntriesRef.current = entries;
  }, [worldGroupRef]);

  // Build BVH + AABB cache as async GLB models finish streaming in
  useEffect(() => {
    rebuildCollidables();
    const timers = [
      window.setTimeout(rebuildCollidables, 250),
      window.setTimeout(rebuildCollidables, 800),
      window.setTimeout(rebuildCollidables, 1800),
      window.setTimeout(rebuildCollidables, 3500),
      window.setTimeout(rebuildCollidables, 6000),
    ];
    return () => {
      for (const t of timers) {
        window.clearTimeout(t);
      }
    };
  }, [rebuildCollidables]);

  // Respawn character to a clear floor spot
  useEffect(() => {
    if (respawnNonce === 0) return;
    posRef.current.set(0, 0.06, 0.75);
    velRef.current.set(0, 0, 0);
    groundedRef.current = false;
    isSlidingRef.current = false;
    slideUsedInAirRef.current = false;
    slideSpeedRef.current = 0;
    bounceRef.current.active = false;
  }, [respawnNonce]);

  // Cushion trampoline: launch on a ballistic arc that lands on the coffee table top
  useEffect(() => {
    if (bounceNonce === 0 || !bounceLanding || bounceRef.current.active) return;
    const pos = posRef.current;
    const targetX = THREE.MathUtils.clamp(
      pos.x,
      bounceLanding.x - bounceLanding.halfX,
      bounceLanding.x + bounceLanding.halfX,
    );
    const targetZ = THREE.MathUtils.clamp(
      pos.z,
      bounceLanding.z - bounceLanding.halfZ,
      bounceLanding.z + bounceLanding.halfZ,
    );
    const apex = Math.max(pos.y, bounceLanding.y) + BOUNCE_APEX_HEIGHT;
    const vy = Math.sqrt(2 * GRAVITY * (apex - pos.y));
    const duration = vy / GRAVITY + Math.sqrt((2 * (apex - bounceLanding.y)) / GRAVITY);
    const vx = (targetX - pos.x) / duration;
    const vz = (targetZ - pos.z) / duration;
    bounceRef.current = { active: true, vx, vz, elapsed: 0, duration };
    velRef.current.y = vy;
    groundedRef.current = false;
    isSlidingRef.current = false;
    slideUsedInAirRef.current = true;
    slideSpeedRef.current = 0;
    facingYawRef.current = Math.atan2(vx, vz);
  }, [bounceNonce, bounceLanding]);

  // Keyboard listeners (the camera turns with J / L only; the mouse does not move it)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const code = e.code;
      keysRef.current.add(code);
      if (code === 'Space') {
        e.preventDefault();
        const isCurrentlyCrouched =
          motionRef.current.crouching || keysRef.current.has('KeyK');
        if (groundedRef.current && !isCurrentlyCrouched && !bounceRef.current.active) {
          velRef.current.y = JUMP_VELOCITY;
          groundedRef.current = false;
          isSlidingRef.current = false;
          slideUsedInAirRef.current = false;
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    const onBlur = () => {
      keysRef.current.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const entries = collidableEntriesRef.current;

    // Refresh world transforms of sliding drawer colliders
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (!entry.isCompartment) continue;
      entry.mesh.updateWorldMatrix(true, false);
      entry.worldMatrix.copy(entry.mesh.matrixWorld);
      entry.invMatrix.copy(entry.worldMatrix).invert();
      const bbox = entry.mesh.geometry.boundingBox;
      if (bbox) {
        entry.worldBox.copy(bbox).applyMatrix4(entry.worldMatrix);
      }
    }

    // Is the character inside a drawer's cavity? If so, ride along as it slides.
    let insideCompartment: CompartmentEntry | null = null;
    const compartments = compartmentsRef.current;
    for (let i = 0; i < compartments.length; i += 1) {
      const comp = compartments[i];
      const group = comp.group;
      group.updateWorldMatrix(true, false);
      if (comp.hasPrev && !insideCompartment) {
        const local = tempLocalPos.current.copy(posRef.current).applyMatrix4(comp.prevInvMatrix);
        const { innerHalfWidth, innerHalfDepth, height } = comp.cavity;
        if (
          Math.abs(local.x) <= innerHalfWidth &&
          Math.abs(local.z) <= innerHalfDepth &&
          local.y >= -0.04 &&
          local.y <= height + 0.03
        ) {
          insideCompartment = comp;
          const carry = tempCarry.current.setFromMatrixPosition(group.matrixWorld);
          carry.sub(comp.prevWorldPos);
          posRef.current.add(carry);
        }
      }
      comp.prevInvMatrix.copy(group.matrixWorld).invert();
      comp.prevWorldPos.setFromMatrixPosition(group.matrixWorld);
      comp.hasPrev = true;
    }

    const insideId = insideCompartment?.drawerId ?? null;
    if (insideId !== insideCompartmentRef.current) {
      insideCompartmentRef.current = insideId;
      onCompartmentChange?.(insideId);
    }
    const compartmentProgress =
      typeof insideCompartment?.group.userData.openProgress === 'number'
        ? insideCompartment.group.userData.openProgress
        : 1;
    // While inside a drawer, only drawers (and their cavity ceilings) collide: the furniture's
    // closed mesh shell would otherwise squeeze the character back out as the drawer shuts.
    // Safety net: when leaving a drawer, stay in drawer mode while the capsule still overlaps
    // other geometry. Re-enabling the sofa mid-overlap would trap the character inside its
    // hollow shell; ghosting out of it is the lesser evil.
    let onlyCompartments = insideCompartment !== null;
    if (!onlyCompartments && drawerModeRef.current) {
      const exitHeight = motionRef.current.crouching ? CROUCH_HEIGHT : CHARACTER_HEIGHT;
      const exitSeg = tempCapsuleSegment.current;
      exitSeg.start.set(posRef.current.x, posRef.current.y + CHARACTER_RADIUS, posRef.current.z);
      exitSeg.end.set(
        posRef.current.x,
        posRef.current.y + Math.max(CHARACTER_RADIUS, exitHeight - CHARACTER_RADIUS),
        posRef.current.z,
      );
      onlyCompartments = capsuleOverlapsSolid(entries, exitSeg, CHARACTER_RADIUS, {
        box: tempCapsuleBox.current,
        localBox: tempLocalQueryBox.current,
        tri: tempWorldTri.current,
        triPoint: tempTriPoint.current,
        capPoint: tempCapPoint.current,
      });
    }
    drawerModeRef.current = onlyCompartments;

    const keys = keysRef.current;
    const forwardInput =
      (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
      (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const rightInput =
      (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
      (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);

    // J / L turn the camera left / right while held
    const turnInput = (keys.has('KeyJ') ? 1 : 0) - (keys.has('KeyL') ? 1 : 0);
    if (turnInput !== 0) camYawRef.current += turnInput * KEY_TURN_SPEED * dt;

    const camYaw = camYawRef.current;
    const camPitch = camPitchRef.current;

    // --- Desired horizontal direction ---
    const moveForward = tempVecA.current.set(-Math.sin(camYaw), 0, -Math.cos(camYaw));
    const moveRight = tempVecB.current.set(Math.cos(camYaw), 0, -Math.sin(camYaw));
    const wishDir = tempVecC.current
      .set(0, 0, 0)
      .addScaledVector(moveForward, forwardInput)
      .addScaledVector(moveRight, rightInput);

    const hasInput = wishDir.lengthSq() > 0.0001;
    if (hasInput) {
      wishDir.normalize();
    }

    // Check if the character is currently standing on the coir doormat
    let onDoormat = false;
    if (groundedRef.current) {
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        if (!entry.isDoormat) continue;
        const b = entry.worldBox;
        if (
          posRef.current.x >= b.min.x &&
          posRef.current.x <= b.max.x &&
          posRef.current.z >= b.min.z &&
          posRef.current.z <= b.max.z &&
          posRef.current.y <= b.max.y + 0.04
        ) {
          onDoormat = true;
          break;
        }
      }
    }

    // Hold K to crouch; pressing K mid-jump starts a slide (keep holding K to carry it on landing)
    const wantsCrouch = keys.has('KeyK');

    if (!groundedRef.current && wantsCrouch && !slideUsedInAirRef.current) {
      slideUsedInAirRef.current = true;
      isSlidingRef.current = true;
      slideSpeedRef.current = SLIDE_SPEED;
      if (hasInput) {
        slideDirRef.current.copy(wishDir);
      } else {
        slideDirRef.current
          .set(Math.sin(facingYawRef.current), 0, Math.cos(facingYawRef.current))
          .normalize();
      }
      velRef.current.y = Math.min(velRef.current.y, SLIDE_JUMP_Y_CAP);
    }

    if (isSlidingRef.current) {
      if (hasInput) {
        slideDirRef.current.lerp(wishDir, Math.min(1, SLIDE_STEER_RATE * dt)).normalize();
      }
      if (groundedRef.current) {
        if (!wantsCrouch) {
          isSlidingRef.current = false;
          slideSpeedRef.current = 0;
        } else {
          const slideFriction = onDoormat
            ? SLIDE_GROUND_FRICTION * DOORMAT_SLIDE_FRICTION_MULTIPLIER
            : SLIDE_GROUND_FRICTION;
          const minSlideSpeed = onDoormat ? CROUCH_SPEED * DOORMAT_SPEED_MULTIPLIER : CROUCH_SPEED;
          slideSpeedRef.current = Math.max(0, slideSpeedRef.current - slideFriction * dt);
          if (slideSpeedRef.current <= minSlideSpeed) {
            isSlidingRef.current = false;
          }
        }
      } else {
        slideSpeedRef.current = Math.max(
          WALK_SPEED,
          slideSpeedRef.current - SLIDE_AIR_DRAG * dt,
        );
      }
    } else if (groundedRef.current) {
      slideUsedInAirRef.current = false;
    }

    const forcedCompartmentCrouch =
      insideCompartment !== null && compartmentProgress < COMPARTMENT_STAND_PROGRESS;
    let activeCrouch = wantsCrouch || isSlidingRef.current || forcedCompartmentCrouch;

    if (!activeCrouch && motionRef.current.crouching) {
      // Check if standing capsule would overlap any geometry overhead
      const standSeg = tempCapsuleSegment.current;
      standSeg.start.set(posRef.current.x, posRef.current.y + CROUCH_HEIGHT, posRef.current.z);
      standSeg.end.set(
        posRef.current.x,
        posRef.current.y + CHARACTER_HEIGHT - CHARACTER_RADIUS,
        posRef.current.z,
      );
      const standBox = tempCapsuleBox.current
        .makeEmpty()
        .expandByPoint(standSeg.start)
        .expandByPoint(standSeg.end)
        .expandByScalar(CHARACTER_RADIUS * 0.9);

      let blockedOverhead = false;
      for (let i = 0; i < entries.length && !blockedOverhead; i += 1) {
        const entry = entries[i];
        if (onlyCompartments ? !entry.isCompartment : entry.isCompartmentModeOnly) continue;
        if (entry.isOneWay) continue;
        if (!entry.worldBox.intersectsBox(standBox)) continue;
        const localBox = tempLocalQueryBox.current.copy(standBox).applyMatrix4(entry.invMatrix);
        entry.bvh.shapecast({
          intersectsBounds: (box) => box.intersectsBox(localBox),
          intersectsTriangle: (tri) => {
            const worldTri = tempWorldTri.current;
            worldTri.a.copy(tri.a).applyMatrix4(entry.worldMatrix);
            worldTri.b.copy(tri.b).applyMatrix4(entry.worldMatrix);
            worldTri.c.copy(tri.c).applyMatrix4(entry.worldMatrix);
            const dist = worldTri.closestPointToSegment(
              standSeg,
              tempTriPoint.current,
              tempCapPoint.current,
            );
            if (dist < CHARACTER_RADIUS * 0.9) {
              blockedOverhead = true;
              return true;
            }
            return false;
          },
        });
      }
      if (blockedOverhead) {
        activeCrouch = true;
      }
    }

    const activeHeight = activeCrouch ? CROUCH_HEIGHT : CHARACTER_HEIGHT;

    if (isSlidingRef.current) {
      const targetFacing = Math.atan2(slideDirRef.current.x, slideDirRef.current.z);
      let angleDiff = targetFacing - facingYawRef.current;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      facingYawRef.current += angleDiff * (1 - Math.exp(-16 * dt));
    } else if (hasInput) {
      const targetFacing = Math.atan2(wishDir.x, wishDir.z);
      let angleDiff = targetFacing - facingYawRef.current;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      facingYawRef.current += angleDiff * (1 - Math.exp(-14 * dt));
    }

    const baseSpeed = activeCrouch ? CROUCH_SPEED : WALK_SPEED;
    const maxSpeed = onDoormat ? baseSpeed * DOORMAT_SPEED_MULTIPLIER : baseSpeed;

    const halfW = room.width / 2 - CHARACTER_RADIUS;
    const halfD = room.depth / 2 - CHARACTER_RADIUS;
    const startX = posRef.current.x;
    const startZ = posRef.current.z;

    // --- Sub-stepped Capsule-vs-BVH collision resolution ---
    const subDt = dt / PHYSICS_SUBSTEPS;
    let isGroundedThisFrame = false;

    const bounce = bounceRef.current;
    if (bounce.active) bounce.elapsed += dt;

    for (let step = 0; step < PHYSICS_SUBSTEPS; step += 1) {
      if (bounce.active) {
        posRef.current.x += bounce.vx * subDt;
        posRef.current.z += bounce.vz * subDt;
      } else if (isSlidingRef.current) {
        posRef.current.x += slideDirRef.current.x * slideSpeedRef.current * subDt;
        posRef.current.z += slideDirRef.current.z * slideSpeedRef.current * subDt;
      } else if (hasInput) {
        posRef.current.x += wishDir.x * maxSpeed * subDt;
        posRef.current.z += wishDir.z * maxSpeed * subDt;
      }

      const prevFeetY = posRef.current.y;
      velRef.current.y -= GRAVITY * subDt;
      posRef.current.y += velRef.current.y * subDt;

      // Build world-space capsule segment (sole at pos.y, top at pos.y + activeHeight)
      const seg = tempCapsuleSegment.current;
      const topSphereY = Math.max(CHARACTER_RADIUS, activeHeight - CHARACTER_RADIUS);
      seg.start.set(posRef.current.x, posRef.current.y + CHARACTER_RADIUS, posRef.current.z);
      seg.end.set(posRef.current.x, posRef.current.y + topSphereY, posRef.current.z);

      tempInitialStart.current.copy(seg.start);

      const capsuleBox = tempCapsuleBox.current
        .makeEmpty()
        .expandByPoint(seg.start)
        .expandByPoint(seg.end)
        .expandByScalar(CHARACTER_RADIUS + 0.01);

      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        if (onlyCompartments ? !entry.isCompartment : entry.isCompartmentModeOnly) continue;
        if (!entry.worldBox.intersectsBox(capsuleBox)) continue;
        // One-way boards only catch a falling character whose feet were above the board
        if (
          entry.isOneWay &&
          (velRef.current.y > 0 ||
            prevFeetY < entry.worldBox.max.y - ONE_WAY_LANDING_TOLERANCE)
        ) {
          continue;
        }

        const localBox = tempLocalQueryBox.current.copy(capsuleBox).applyMatrix4(entry.invMatrix);

        entry.bvh.shapecast({
          intersectsBounds: (box) => box.intersectsBox(localBox),
          intersectsTriangle: (tri) => {
            const worldTri = tempWorldTri.current;
            worldTri.a.copy(tri.a).applyMatrix4(entry.worldMatrix);
            worldTri.b.copy(tri.b).applyMatrix4(entry.worldMatrix);
            worldTri.c.copy(tri.c).applyMatrix4(entry.worldMatrix);

            const dist = worldTri.closestPointToSegment(
              seg,
              tempTriPoint.current,
              tempCapPoint.current,
            );

            if (dist < CHARACTER_RADIUS) {
              const depth = CHARACTER_RADIUS - dist;
              const pushDir = tempPushDir.current;
              if (dist > 1e-6) {
                pushDir.subVectors(tempCapPoint.current, tempTriPoint.current).divideScalar(dist);
              } else {
                worldTri.getNormal(pushDir);
                if (pushDir.lengthSq() < 1e-6) {
                  pushDir.set(0, 1, 0);
                }
              }

              seg.start.addScaledVector(pushDir, depth);
              seg.end.addScaledVector(pushDir, depth);
            }
          },
        });
      }

      // Extract resolved position & contact normal from total capsule shift
      const deltaPos = tempDelta.current.subVectors(seg.start, tempInitialStart.current);
      posRef.current.x = seg.start.x;
      posRef.current.y = seg.start.y - CHARACTER_RADIUS;
      posRef.current.z = seg.start.z;

      const deltaLen = deltaPos.length();
      if (deltaLen > 1e-5) {
        const upRatio = deltaPos.y / deltaLen;
        if (upRatio > 0.5 && velRef.current.y <= 0) {
          isGroundedThisFrame = true;
          velRef.current.y = 0;
        } else if (upRatio < -0.5 && velRef.current.y > 0) {
          velRef.current.y = 0;
        }
      }

      // Clamp to floor, ceiling, and room walls (allowing entry into wall opening recesses)
      if (posRef.current.y <= 0) {
        posRef.current.y = 0;
        if (velRef.current.y <= 0) {
          velRef.current.y = 0;
          isGroundedThisFrame = true;
        }
      } else if (posRef.current.y > room.height - activeHeight) {
        posRef.current.y = room.height - activeHeight;
        velRef.current.y = Math.min(0, velRef.current.y);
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
            posRef.current.y >= op.sillHeight - 0.06 &&
            posRef.current.y + activeHeight <= op.sillHeight + op.height;
          if (!withinHeight) continue;

          if (op.wall === 'front' && Math.abs(posRef.current.x - op.center) <= opHalf) {
            maxZ = Math.max(maxZ, room.depth / 2 + op.recessDepth - CHARACTER_RADIUS);
          } else if (op.wall === 'back' && Math.abs(posRef.current.x - op.center) <= opHalf) {
            minZ = Math.min(minZ, -room.depth / 2 - op.recessDepth + CHARACTER_RADIUS);
          } else if (op.wall === 'left' && Math.abs(posRef.current.z - op.center) <= opHalf) {
            minX = Math.min(minX, -room.width / 2 - op.recessDepth + CHARACTER_RADIUS);
          } else if (op.wall === 'right' && Math.abs(posRef.current.z - op.center) <= opHalf) {
            maxX = Math.max(maxX, room.width / 2 + op.recessDepth - CHARACTER_RADIUS);
          }
        }
      }

      posRef.current.x = THREE.MathUtils.clamp(posRef.current.x, minX, maxX);
      posRef.current.z = THREE.MathUtils.clamp(posRef.current.z, minZ, maxZ);
    }

    groundedRef.current = isGroundedThisFrame;
    // A bounce ends on landing (or as a fallback, well after it should have landed)
    if (
      bounce.active &&
      ((isGroundedThisFrame && bounce.elapsed > 0.1) || bounce.elapsed > bounce.duration + 0.6)
    ) {
      bounce.active = false;
    }

    // Actual resolved horizontal speed for walk animation
    const dx = posRef.current.x - startX;
    const dz = posRef.current.z - startZ;
    const horizSpeed = Math.hypot(dx, dz) / Math.max(dt, 0.0001);

    // Airborne blob shadow projection (single downward ray only when in the air)
    let shadowDrop = 0;
    const raycaster = raycasterRef.current;
    if (!isGroundedThisFrame) {
      const shadowBox = tempCapsuleBox.current;
      shadowBox.min.set(posRef.current.x - 0.08, -0.05, posRef.current.z - 0.08);
      shadowBox.max.set(posRef.current.x + 0.08, posRef.current.y + 0.08, posRef.current.z + 0.08);

      const shadowCandidates = cameraMeshesRef.current;
      shadowCandidates.length = 0;
      for (let i = 0; i < entries.length; i += 1) {
        if (entries[i].isCompartmentModeOnly) continue;
        if (entries[i].worldBox.intersectsBox(shadowBox)) {
          shadowCandidates.push(entries[i].mesh);
        }
      }

      tempRayOrigin.current.set(posRef.current.x, posRef.current.y + 0.04, posRef.current.z);
      raycaster.set(tempRayOrigin.current, DOWN);
      raycaster.far = posRef.current.y + 0.1;
      const shadowHits = raycaster.intersectObjects(shadowCandidates, false);
      const supportY = shadowHits.length > 0 ? Math.max(0, shadowHits[0].point.y) : 0;
      shadowDrop = Math.max(0, posRef.current.y - supportY);
    }

    // Update character transform & animation state
    if (characterGroupRef.current) {
      characterGroupRef.current.position.copy(posRef.current);
      characterGroupRef.current.rotation.y = facingYawRef.current;
    }

    motionRef.current.speed = horizSpeed;
    motionRef.current.grounded = groundedRef.current;
    motionRef.current.vy = velRef.current.y;
    motionRef.current.crouching = activeCrouch;
    motionRef.current.sliding = isSlidingRef.current;
    motionRef.current.shadowDrop = shadowDrop;

    if (onLocalPoseUpdate) {
      onLocalPoseUpdate({
        x: posRef.current.x,
        y: posRef.current.y,
        z: posRef.current.z,
        yaw: facingYawRef.current,
        speed: motionRef.current.speed,
        vy: motionRef.current.vy,
        shadowDrop: motionRef.current.shadowDrop,
        grounded: motionRef.current.grounded,
        crouching: motionRef.current.crouching,
        sliding: motionRef.current.sliding,
        characterId,
        name: playerName,
      });
    }

    const camFwdX = -Math.sin(camYaw);
    const camFwdZ = -Math.cos(camYaw);
    let bestTarget: InteractTarget | null = null;
    let bestKey: string | null = null;
    let bestDot = -1;

    for (let i = 0; i < lightTargets.length; i += 1) {
      const light = lightTargets[i];
      const dist = Math.hypot(
        posRef.current.x - light.position[0],
        posRef.current.z - light.position[2],
      );
      if (dist >= light.reach) continue;
      if (
        light.reachHeight &&
        (posRef.current.y > light.reachHeight[1] ||
          posRef.current.y + CHARACTER_HEIGHT < light.reachHeight[0])
      ) {
        continue;
      }
      const camToX = light.position[0] - camera.position.x;
      const camToZ = light.position[2] - camera.position.z;
      const camToLen = Math.hypot(camToX, camToZ);
      const dot = camToLen > 1e-4 ? (camToX * camFwdX + camToZ * camFwdZ) / camToLen : 1;
      if (dot > 0.78 && dot > bestDot) {
        bestDot = dot;
        bestKey = `light:${light.itemId}`;
        bestTarget = light.isSwitch
          ? { kind: 'light-switch', label: light.label }
          : { kind: 'light', itemId: light.itemId, label: light.label };
      }
    }

    if (room.openings) {
      for (let i = 0; i < room.openings.length; i += 1) {
        const op = room.openings[i];
        if (!op.curtains) continue;

        let nearestX = op.center;
        let nearestZ = room.depth / 2;
        if (op.wall === 'front') {
          nearestX = THREE.MathUtils.clamp(
            posRef.current.x,
            op.center - op.width / 2,
            op.center + op.width / 2,
          );
          nearestZ = room.depth / 2;
        } else if (op.wall === 'back') {
          nearestX = THREE.MathUtils.clamp(
            posRef.current.x,
            op.center - op.width / 2,
            op.center + op.width / 2,
          );
          nearestZ = -room.depth / 2;
        } else if (op.wall === 'left') {
          nearestX = -room.width / 2;
          nearestZ = THREE.MathUtils.clamp(
            posRef.current.z,
            op.center - op.width / 2,
            op.center + op.width / 2,
          );
        } else {
          nearestX = room.width / 2;
          nearestZ = THREE.MathUtils.clamp(
            posRef.current.z,
            op.center - op.width / 2,
            op.center + op.width / 2,
          );
        }

        const dist = Math.hypot(posRef.current.x - nearestX, posRef.current.z - nearestZ);
        const maxDist = op.kind === 'window' ? 0.48 : 0.38;
        if (dist >= maxDist) continue;

        const camToX = nearestX - camera.position.x;
        const camToZ = nearestZ - camera.position.z;
        const camToLen = Math.hypot(camToX, camToZ);
        const dot = camToLen > 1e-4 ? (camToX * camFwdX + camToZ * camFwdZ) / camToLen : 1;

        if (dot > 0.72 && dot > bestDot) {
          bestDot = dot;
          bestKey = `curtains:${op.id}`;
          bestTarget = {
            kind: 'curtains',
            openingId: op.id,
            label: op.kind === 'bifold' ? 'Patio Curtains' : 'Window Curtains',
          };
        }
      }
    }

    // Compartments can only be worked from the floor (or from inside one, to get out)
    const onGroundLevel = posRef.current.y <= COMPARTMENT_GROUND_TOLERANCE;
    for (let i = 0; i < drawers.length; i += 1) {
      const drawer = drawers[i];
      if (insideCompartment) {
        // From inside a drawer, E always works that drawer (to get back out)
        if (drawer.drawerId !== insideCompartment.drawerId) continue;
        bestDot = 2;
        bestKey = `drawer:${drawer.drawerId}`;
        bestTarget = { kind: 'drawer', drawerId: drawer.drawerId, label: drawer.label };
        continue;
      }
      if (!onGroundLevel) continue;
      const dist = Math.hypot(
        posRef.current.x - drawer.position[0],
        posRef.current.z - drawer.position[2],
      );
      if (dist >= 0.44) continue;

      const camToX = drawer.position[0] - camera.position.x;
      const camToZ = drawer.position[2] - camera.position.z;
      const camToLen = Math.hypot(camToX, camToZ);
      const dot = camToLen > 1e-4 ? (camToX * camFwdX + camToZ * camFwdZ) / camToLen : 1;

      if (dot > 0.72 && dot > bestDot) {
        bestDot = dot;
        bestKey = `drawer:${drawer.drawerId}`;
        bestTarget = {
          kind: 'drawer',
          drawerId: drawer.drawerId,
          label: drawer.label,
        };
      }
    }

    // Blue cushions: stand on the sofa seat by one (or on top of it) and press E to bounce
    if (!insideCompartment && !bounce.active && posRef.current.y >= CUSHION_MIN_Y) {
      for (let i = 0; i < cushions.length; i += 1) {
        const cushion = cushions[i];
        const dist = Math.hypot(
          posRef.current.x - cushion.position[0],
          posRef.current.z - cushion.position[2],
        );
        if (dist >= CUSHION_INTERACT_DIST) continue;
        const camToX = cushion.position[0] - camera.position.x;
        const camToZ = cushion.position[2] - camera.position.z;
        const camToLen = Math.hypot(camToX, camToZ);
        const dot = camToLen > 1e-4 ? (camToX * camFwdX + camToZ * camFwdZ) / camToLen : 1;
        // Standing right on / against it always counts, whichever way the camera faces
        const score = dist < 0.18 ? 1.5 : dot;
        if (score > 0.4 && score > bestDot) {
          bestDot = score;
          bestKey = `cushion:${cushion.cushionId}`;
          bestTarget = { kind: 'cushion', cushionId: cushion.cushionId, label: cushion.label };
        }
      }
    }

    if (bestKey !== interactTargetKeyRef.current) {
      interactTargetKeyRef.current = bestKey;
      onInteractTargetChange(bestTarget);
    }

    // --- Third-person follow camera with ray-based wall & furniture distance shortening ---
    const targetPivotY = activeCrouch ? CROUCH_CAMERA_PIVOT_Y : CAMERA_PIVOT_Y;
    cameraPivotYRef.current = THREE.MathUtils.lerp(
      cameraPivotYRef.current,
      targetPivotY,
      1 - Math.exp(-12 * dt),
    );
    const pivot = tempVecA.current.set(
      posRef.current.x,
      posRef.current.y + cameraPivotYRef.current,
      posRef.current.z,
    );
    const camOffset = tempVecB.current.set(
      Math.sin(camYaw) * Math.cos(camPitch),
      Math.sin(camPitch),
      Math.cos(camYaw) * Math.cos(camPitch),
    );

    // Opening-aware room bounding box for the camera ray
    const camMargin = 0.05;
    let camMinX = -room.width / 2 + camMargin;
    let camMaxX = room.width / 2 - camMargin;
    let camMinZ = -room.depth / 2 + camMargin;
    let camMaxZ = room.depth / 2 - camMargin;
    const camMinY = 0.06;
    const camMaxY = room.height - camMargin;

    if (room.openings) {
      for (let i = 0; i < room.openings.length; i += 1) {
        const op = room.openings[i];
        const opHalf = op.width / 2 - camMargin;
        const withinHeight =
          pivot.y >= op.sillHeight - 0.06 && pivot.y <= op.sillHeight + op.height - camMargin;
        if (!withinHeight) continue;

        if (op.wall === 'front' && Math.abs(pivot.x - op.center) <= opHalf) {
          camMaxZ = Math.max(camMaxZ, room.depth / 2 + op.recessDepth - camMargin);
        } else if (op.wall === 'back' && Math.abs(pivot.x - op.center) <= opHalf) {
          camMinZ = Math.min(camMinZ, -room.depth / 2 - op.recessDepth + camMargin);
        } else if (op.wall === 'left' && Math.abs(pivot.z - op.center) <= opHalf) {
          camMinX = Math.min(camMinX, -room.width / 2 - op.recessDepth + camMargin);
        } else if (op.wall === 'right' && Math.abs(pivot.z - op.center) <= opHalf) {
          camMaxX = Math.max(camMaxX, room.width / 2 + op.recessDepth - camMargin);
        }
      }
    }

    // Shorten boom distance strictly along camOffset so yaw/pitch never distort
    let targetDist = CAMERA_DISTANCE;
    if (camOffset.x > 1e-4) {
      targetDist = Math.min(targetDist, Math.max(0.05, (camMaxX - pivot.x) / camOffset.x));
    } else if (camOffset.x < -1e-4) {
      targetDist = Math.min(targetDist, Math.max(0.05, (camMinX - pivot.x) / camOffset.x));
    }
    if (camOffset.y > 1e-4) {
      targetDist = Math.min(targetDist, Math.max(0.05, (camMaxY - pivot.y) / camOffset.y));
    } else if (camOffset.y < -1e-4) {
      targetDist = Math.min(targetDist, Math.max(0.05, (camMinY - pivot.y) / camOffset.y));
    }
    if (camOffset.z > 1e-4) {
      targetDist = Math.min(targetDist, Math.max(0.05, (camMaxZ - pivot.z) / camOffset.z));
    } else if (camOffset.z < -1e-4) {
      targetDist = Math.min(targetDist, Math.max(0.05, (camMinZ - pivot.z) / camOffset.z));
    }

    const desiredCamPos = tempVecC.current.copy(pivot).addScaledVector(camOffset, targetDist);
    const camQueryBox = tempCapsuleBox.current
      .makeEmpty()
      .expandByPoint(pivot)
      .expandByPoint(desiredCamPos)
      .expandByScalar(0.08);

    const camCandidates = cameraMeshesRef.current;
    camCandidates.length = 0;
    for (let i = 0; i < entries.length; i += 1) {
      if (entries[i].isCompartmentModeOnly) continue;
      if (entries[i].worldBox.intersectsBox(camQueryBox)) {
        camCandidates.push(entries[i].mesh);
      }
    }

    raycaster.set(pivot, camOffset);
    raycaster.far = targetDist;
    const camHits = raycaster.intersectObjects(camCandidates, false);
    if (camHits.length > 0) {
      // Inside a cramped drawer let the camera tuck right in so it never pokes through a wall
      targetDist = insideCompartment
        ? Math.min(targetDist, Math.max(0.005, camHits[0].distance - 0.025))
        : Math.min(targetDist, Math.max(0.05, camHits[0].distance - 0.04));
    }

    // Pull in quickly on collision, ease out smoothly when space opens up
    const distRate = targetDist < cameraDistRef.current ? 26 : 10;
    cameraDistRef.current = THREE.MathUtils.lerp(
      cameraDistRef.current,
      targetDist,
      1 - Math.exp(-distRate * dt),
    );

    camera.position.copy(pivot).addScaledVector(camOffset, cameraDistRef.current);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(-camPitch, camYaw, 0);
  });

  return (
    <group ref={characterGroupRef} position={[0, 0.04, 0.75]}>
      <PlantCharacter characterId={characterId} motionRef={motionRef} />
    </group>
  );
}
