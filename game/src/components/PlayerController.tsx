import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { RoomConfig } from '@render/scene-shared';
import {
  applyThirdPersonCamera,
  CAMERA_DISTANCE,
  CAMERA_PITCH,
  CAMERA_PIVOT_Y,
  clampCameraDistToRoom,
  computeCameraOffset,
  CROUCH_CAMERA_PIVOT_Y,
  resolveCameraObstacleDist,
} from '../camera/followCamera';
import { applyPoseToAvatar, createCharacterMotionState } from '../character/actorPose';
import {
  CHARACTER_HEIGHT,
  CHARACTER_RADIUS,
  createPhysicsScratch,
  CROUCH_HEIGHT,
  GRAVITY,
  isBlockedOverhead,
  stepCharacterPhysics,
  tryLedgeCatch,
} from '../collision/capsulePhysics';
import {
  capsuleOverlapsSolid,
  type CompartmentEntry,
  refreshCompartmentColliders,
  segmentHitsSolid,
  type WorldColliderCache,
} from '../collision/worldColliders';
import {
  type CushionBounceKind,
  type DrawerId,
  findBestInteractable,
  type Interactable,
  type InteractContext,
} from '../interactions/interactables';
import type { PlayerPosePacket, RemotePlayerLiveState } from '../multiplayer/types';
import { type SpawnPoint, TAG_PROXIMITY_DIST } from '../tag/tagGame';
import type { ReplayPlaybackState } from './EndOfRoundReplay';
import type { PigeonCarryState } from './PigeonFlight';
import { PlantCharacter, type PlayableCharacterId } from './PlantCharacter';

/** World-space top surface a cushion bounce lands on (axis-aligned, already inset). */
export interface BounceLanding {
  x: number;
  y: number;
  z: number;
  halfX: number;
  halfZ: number;
}

export interface PlayerControllerProps {
  room: RoomConfig;
  colliderCacheRef: React.RefObject<WorldColliderCache>;
  characterId: PlayableCharacterId;
  playerName: string;
  respawnNonce: number;
  /** Explicit teleport target for tag round starts and role reversals. */
  teleportTarget?: { nonce: number; spawn: SpawnPoint } | null;
  /** Locks movement & interaction (e.g. chaser during 10s hide countdown or after match end). */
  movementLocked?: boolean;
  /** Horizontal movement speed multiplier (e.g. chaser speed boost during tag). */
  speedMultiplier?: number;
  /** Freezes physics, animation, and camera in place for the end-of-round freeze-frame. */
  freezeFrame?: boolean;
  /** Shared ref updated with current camera yaw/pitch for end-of-round replay recording. */
  localCameraRef?: React.RefObject<{ camYaw: number; camPitch: number }>;
  /** Shared replay state: overrides character pose during the end-of-round replay. */
  replayPlaybackRef?: React.RefObject<ReplayPlaybackState>;
  /** Whether the local player is currently shut inside a closed sofa/table drawer. */
  isShutIn?: boolean;
  /** Peer id of the hider when the local player is actively chasing (enables auto-tag). */
  tagTargetPeerId?: string | null;
  remotePosesRef?: React.RefObject<Map<string, RemotePlayerLiveState>>;
  onCatchHider?: () => void;
  interactables: readonly Interactable[];
  bounceLanding: BounceLanding | null;
  /** Incremented each time E is pressed on a cushion: launches a bounce or vertical boost. */
  bounceNonce: number;
  bounceKind: CushionBounceKind;
  /** Pigeon flight state: while `carrying`, the character is pinned to `carryPos`. */
  carryRef: React.RefObject<PigeonCarryState>;
  onInteractKeyChange: (key: string | null) => void;
  /** Fires when the character climbs into / out of a sofa or coffee table drawer's cavity. */
  onCompartmentChange?: (drawerId: DrawerId | null) => void;
  onLocalPoseUpdate?: (pose: PlayerPosePacket) => void;
}

const CROUCH_SPEED = 0.44;
const WALK_SPEED = 0.76;
const DOORMAT_SPEED_MULTIPLIER = 0.42;
const DOORMAT_SLIDE_FRICTION_MULTIPLIER = 3.0;
const SLIDE_SPEED = 1.52;
const SLIDE_GROUND_FRICTION = 2.4;
const SLIDE_AIR_DRAG = 0.35;
const SLIDE_STEER_RATE = 2.2;
const SLIDE_JUMP_Y_CAP = 2.2;
const JUMP_VELOCITY = 3.35;
/** J / L camera turn rate, radians per second (~140°/s). */
const KEY_TURN_SPEED = 2.4;
/** Below this open progress the drawer cavity is (partly) under its ceiling: stay crouched. */
const COMPARTMENT_STAND_PROGRESS = 0.97;
/** Peak of a cushion bounce, above the higher of the take-off and landing heights. */
const BOUNCE_APEX_HEIGHT = 0.42;
/** Upward launch speed from a flat striped cushion (apex ≈ 1.38 m, right at the light switch). */
const VERTICAL_BOOST_VELOCITY = 4.35;

const DOWN = new THREE.Vector3(0, -1, 0);

export function PlayerController({
  room,
  colliderCacheRef,
  characterId,
  playerName,
  respawnNonce,
  teleportTarget = null,
  movementLocked = false,
  speedMultiplier = 1,
  freezeFrame = false,
  localCameraRef,
  replayPlaybackRef,
  isShutIn = false,
  tagTargetPeerId = null,
  remotePosesRef,
  onCatchHider,
  interactables,
  bounceLanding,
  bounceNonce,
  bounceKind,
  carryRef,
  onInteractKeyChange,
  onCompartmentChange,
  onLocalPoseUpdate,
}: PlayerControllerProps) {
  const { camera } = useThree();

  const characterGroupRef = useRef<THREE.Group>(null);
  const posRef = useRef(new THREE.Vector3(0, 0.04, 0.75));
  const velRef = useRef(new THREE.Vector3(0, 0, 0));
  const groundedRef = useRef(true);
  const facingYawRef = useRef(Math.PI);

  const camYawRef = useRef(0);
  // Fixed camera pitch (mouse look removed; J / L only change yaw)
  const camPitchRef = useRef(CAMERA_PITCH);

  const keysRef = useRef<Set<string>>(new Set());
  const isSlidingRef = useRef(false);
  const slideUsedInAirRef = useRef(false);
  const slideSpeedRef = useRef(0);
  const slideDirRef = useRef(new THREE.Vector3(0, 0, 1));
  /** Ballistic cushion bounce in progress: fixed horizontal velocity, input ignored. */
  const bounceRef = useRef({ active: false, vx: 0, vz: 0, elapsed: 0, duration: 0 });
  const interactTargetKeyRef = useRef<string | null>(null);
  const motionRef = useRef(createCharacterMotionState());
  const cameraPivotYRef = useRef(CAMERA_PIVOT_Y);
  const cameraDistRef = useRef(CAMERA_DISTANCE);

  // Camera / shadow rays only use the nearest hit: stop each mesh's BVH walk at its first hit
  const raycasterRef = useRef(Object.assign(new THREE.Raycaster(), { firstHitOnly: true }));
  const insideCompartmentRef = useRef<DrawerId | null>(null);
  /** Whether last frame ran in drawer mode (furniture meshes ignored). */
  const drawerModeRef = useRef(false);
  const cameraMeshesRef = useRef<THREE.Object3D[]>([]);
  const interactCtxRef = useRef<InteractContext>({
    playerX: 0,
    playerY: 0,
    playerZ: 0,
    playerVelY: 0,
    playerHeight: CHARACTER_HEIGHT,
    grounded: true,
    shadowDrop: 0,
    camX: 0,
    camZ: 0,
    camFwdX: 0,
    camFwdZ: -1,
    insideCompartmentId: null,
    bounceActive: false,
    carryIdle: true,
  });

  // Reusable scratch objects (zero per-frame allocations)
  const physicsScratchRef = useRef(createPhysicsScratch());
  const tempVecA = useRef(new THREE.Vector3());
  const tempVecB = useRef(new THREE.Vector3());
  const tempVecC = useRef(new THREE.Vector3());
  const tempCatchRay = useRef(new THREE.Ray());
  const tempCatchFrom = useRef(new THREE.Vector3());
  const tempCatchTo = useRef(new THREE.Vector3());
  const movementLockedRef = useRef(movementLocked);
  movementLockedRef.current = movementLocked;
  const freezeFrameRef = useRef(freezeFrame);
  freezeFrameRef.current = freezeFrame;
  const isShutInRef = useRef(isShutIn);
  isShutInRef.current = isShutIn;
  const onCatchHiderRef = useRef(onCatchHider);
  onCatchHiderRef.current = onCatchHider;
  const catchFiredForNonceRef = useRef<number>(-1);
  const tempLocalPos = useRef(new THREE.Vector3());
  const tempCarry = useRef(new THREE.Vector3());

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

  // Teleport character to an explicit corner spawn point (tag match start / role reversal)
  useEffect(() => {
    if (!teleportTarget || teleportTarget.nonce === 0) return;
    const { spawn } = teleportTarget;
    posRef.current.set(spawn.x, spawn.y, spawn.z);
    velRef.current.set(0, 0, 0);
    facingYawRef.current = spawn.yaw;
    camYawRef.current = spawn.yaw + Math.PI;
    groundedRef.current = false;
    isSlidingRef.current = false;
    slideUsedInAirRef.current = false;
    slideSpeedRef.current = 0;
    bounceRef.current.active = false;
    drawerModeRef.current = false;
    insideCompartmentRef.current = null;
    carryRef.current.phase = 'idle';
    onCompartmentChange?.(null);
  }, [teleportTarget, carryRef, onCompartmentChange]);

  // Cushion trampoline: either boost straight up (striped cushions) or arc onto the coffee table
  useEffect(() => {
    if (bounceNonce === 0 || bounceRef.current.active) return;
    if (bounceKind === 'vertical') {
      velRef.current.y = VERTICAL_BOOST_VELOCITY;
      groundedRef.current = false;
      isSlidingRef.current = false;
      slideUsedInAirRef.current = false;
      slideSpeedRef.current = 0;
      return;
    }
    if (!bounceLanding) return;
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
  }, [bounceNonce, bounceKind, bounceLanding]);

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
        if (movementLockedRef.current) return;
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
    if (freezeFrameRef.current) {
      const replay = replayPlaybackRef?.current;
      const group = characterGroupRef.current;
      if (replay?.active && replay.localPose && group) {
        applyPoseToAvatar(group, motionRef.current, replay.localPose);
      }
      return;
    }
    const dt = Math.min(delta, 0.05);
    const { entries, compartments } = colliderCacheRef.current;
    const physScratch = physicsScratchRef.current;

    // Refresh world transforms of sliding drawer colliders
    refreshCompartmentColliders(entries);

    // Is the character inside a drawer's cavity? If so, ride along as it slides.
    let insideCompartment: CompartmentEntry | null = null;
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
          // Feet never rise above the drawer walls while inside (the cavity ceiling is lower
          // still); no slack above, or the coffee table's middle shelf (feet ≈ 0.133 above the
          // drawer base, wall tops at 0.106) would count as inside a shut drawer.
          local.y <= height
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
      const exitSeg = physScratch.seg;
      exitSeg.start.set(posRef.current.x, posRef.current.y + CHARACTER_RADIUS, posRef.current.z);
      exitSeg.end.set(
        posRef.current.x,
        posRef.current.y + Math.max(CHARACTER_RADIUS, exitHeight - CHARACTER_RADIUS),
        posRef.current.z,
      );
      onlyCompartments = capsuleOverlapsSolid(
        entries,
        exitSeg,
        CHARACTER_RADIUS,
        physScratch.overlap,
      );
    }
    drawerModeRef.current = onlyCompartments;

    const keys = keysRef.current;
    const locked = movementLockedRef.current;
    const forwardInput = locked
      ? 0
      : (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
        (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const rightInput = locked
      ? 0
      : (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
        (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);

    // J / L turn the camera left / right while held
    const turnInput = locked ? 0 : (keys.has('KeyJ') ? 1 : 0) - (keys.has('KeyL') ? 1 : 0);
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
    const wantsCrouch = !locked && keys.has('KeyK');

    if (!groundedRef.current && wantsCrouch && !slideUsedInAirRef.current) {
      slideUsedInAirRef.current = true;
      isSlidingRef.current = true;
      slideSpeedRef.current = SLIDE_SPEED * speedMultiplier;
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
          const minSlideSpeed =
            (onDoormat ? CROUCH_SPEED * DOORMAT_SPEED_MULTIPLIER : CROUCH_SPEED) * speedMultiplier;
          slideSpeedRef.current = Math.max(0, slideSpeedRef.current - slideFriction * dt);
          if (slideSpeedRef.current <= minSlideSpeed) {
            isSlidingRef.current = false;
          }
        }
      } else {
        slideSpeedRef.current = Math.max(
          WALK_SPEED * speedMultiplier,
          slideSpeedRef.current - SLIDE_AIR_DRAG * dt,
        );
      }
    } else if (groundedRef.current) {
      slideUsedInAirRef.current = false;
    }

    const forcedCompartmentCrouch =
      insideCompartment !== null && compartmentProgress < COMPARTMENT_STAND_PROGRESS;
    let activeCrouch = wantsCrouch || isSlidingRef.current || forcedCompartmentCrouch;

    if (
      !activeCrouch &&
      motionRef.current.crouching &&
      isBlockedOverhead(entries, posRef.current, onlyCompartments, physScratch)
    ) {
      activeCrouch = true;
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

    const baseSpeed = (activeCrouch ? CROUCH_SPEED : WALK_SPEED) * speedMultiplier;
    const maxSpeed = onDoormat ? baseSpeed * DOORMAT_SPEED_MULTIPLIER : baseSpeed;

    const startX = posRef.current.x;
    const startZ = posRef.current.z;

    // --- Sub-stepped Capsule-vs-BVH collision resolution ---
    const bounce = bounceRef.current;
    if (bounce.active) bounce.elapsed += dt;

    const horizVx = bounce.active
      ? bounce.vx
      : isSlidingRef.current
        ? slideDirRef.current.x * slideSpeedRef.current
        : hasInput
          ? wishDir.x * maxSpeed
          : 0;
    const horizVz = bounce.active
      ? bounce.vz
      : isSlidingRef.current
        ? slideDirRef.current.z * slideSpeedRef.current
        : hasInput
          ? wishDir.z * maxSpeed
          : 0;
    const moveDirX = isSlidingRef.current ? slideDirRef.current.x : hasInput ? wishDir.x : 0;
    const moveDirZ = isSlidingRef.current ? slideDirRef.current.z : hasInput ? wishDir.z : 0;
    const canClimbCushion =
      (hasInput || isSlidingRef.current) && !onlyCompartments && !bounce.active;

    let isGroundedThisFrame = stepCharacterPhysics({
      room,
      entries,
      pos: posRef.current,
      vel: velRef.current,
      dt,
      activeHeight,
      onlyCompartments,
      horizVx,
      horizVz,
      moveDirX,
      moveDirZ,
      canClimbCushion,
      scratch: physScratch,
    });

    // Ledge catch: airborne and pushing into something whose top is just above the feet
    if (
      !isGroundedThisFrame &&
      hasInput &&
      !onlyCompartments &&
      !bounce.active &&
      !isSlidingRef.current
    ) {
      const ledge = tryLedgeCatch(
        room,
        entries,
        posRef.current,
        velRef.current,
        wishDir,
        startX,
        startZ,
        maxSpeed * dt,
        activeCrouch,
        physScratch,
      );
      if (ledge.caught) {
        isGroundedThisFrame = true;
        if (ledge.forcedCrouch) activeCrouch = true;
      }
    }

    groundedRef.current = isGroundedThisFrame;
    // A bounce ends on landing (or as a fallback, well after it should have landed)
    if (
      bounce.active &&
      ((isGroundedThisFrame && bounce.elapsed > 0.1) || bounce.elapsed > bounce.duration + 0.6)
    ) {
      bounce.active = false;
    }

    // Carried by the pigeon: pinned beneath it, physics result discarded until it lets go
    const carry = carryRef.current;
    if (carry.carrying) {
      posRef.current.copy(carry.carryPos);
      velRef.current.set(0, 0, 0);
      groundedRef.current = false;
      isGroundedThisFrame = false;
      bounce.active = false;
      isSlidingRef.current = false;
      facingYawRef.current = carry.carryYaw;
    }
    carry.playerPos.copy(posRef.current);

    // Actual resolved horizontal speed for walk animation
    const dx = posRef.current.x - startX;
    const dz = posRef.current.z - startZ;
    const horizSpeed = Math.hypot(dx, dz) / Math.max(dt, 0.0001);

    // Airborne blob shadow projection (single downward ray only when in the air)
    let shadowDrop = 0;
    const raycaster = raycasterRef.current;
    if (!isGroundedThisFrame) {
      const shadowBox = physScratch.box;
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

      physScratch.rayOrigin.set(posRef.current.x, posRef.current.y + 0.04, posRef.current.z);
      raycaster.set(physScratch.rayOrigin, DOWN);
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
        inClosedCompartment: isShutInRef.current,
        characterId,
        name: playerName,
      });
    }

    // Proximity auto-tag check (chaser only): blocked if hider is in a closed compartment or behind solid geometry
    const currentTurnNonce = teleportTarget?.nonce ?? 0;
    if (
      tagTargetPeerId &&
      !locked &&
      remotePosesRef &&
      catchFiredForNonceRef.current !== currentTurnNonce
    ) {
      const targetPose = remotePosesRef.current.get(tagTargetPeerId);
      if (
        targetPose &&
        performance.now() - targetPose.lastSeenAt < 3000 &&
        !targetPose.inClosedCompartment
      ) {
        const myTorso = tempCatchFrom.current.set(
          posRef.current.x,
          posRef.current.y + 0.08,
          posRef.current.z,
        );
        const targetTorso = tempCatchTo.current.set(
          targetPose.x,
          targetPose.y + 0.08,
          targetPose.z,
        );
        if (
          myTorso.distanceTo(targetTorso) <= TAG_PROXIMITY_DIST &&
          !segmentHitsSolid(
            entries,
            myTorso,
            targetTorso,
            physScratch.box,
            tempCatchRay.current,
          )
        ) {
          catchFiredForNonceRef.current = currentTurnNonce;
          onCatchHiderRef.current?.();
        }
      }
    }

    const interactCtx = interactCtxRef.current;
    interactCtx.playerX = posRef.current.x;
    interactCtx.playerY = posRef.current.y;
    interactCtx.playerZ = posRef.current.z;
    interactCtx.playerVelY = velRef.current.y;
    interactCtx.playerHeight = CHARACTER_HEIGHT;
    interactCtx.grounded = groundedRef.current;
    interactCtx.shadowDrop = shadowDrop;
    interactCtx.camX = camera.position.x;
    interactCtx.camZ = camera.position.z;
    interactCtx.camFwdX = -Math.sin(camYaw);
    interactCtx.camFwdZ = -Math.cos(camYaw);
    interactCtx.insideCompartmentId = insideId;
    interactCtx.bounceActive = bounce.active;
    interactCtx.carryIdle = carry.phase === 'idle';

    const bestKey = locked ? null : (findBestInteractable(interactables, interactCtx)?.key ?? null);
    if (bestKey !== interactTargetKeyRef.current) {
      interactTargetKeyRef.current = bestKey;
      onInteractKeyChange(bestKey);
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
    const camOffset = computeCameraOffset(camYaw, camPitch, tempVecB.current);
    const roomDist = clampCameraDistToRoom(room, pivot, camOffset, CAMERA_DISTANCE, 0.05, true);
    const targetDist = resolveCameraObstacleDist(
      entries,
      pivot,
      camOffset,
      roomDist,
      insideCompartment !== null,
      raycaster,
      physScratch.box,
      tempVecC.current,
      cameraMeshesRef.current,
    );

    // Pull in quickly on collision, ease out smoothly when space opens up
    const distRate = targetDist < cameraDistRef.current ? 26 : 10;
    cameraDistRef.current = THREE.MathUtils.lerp(
      cameraDistRef.current,
      targetDist,
      1 - Math.exp(-distRate * dt),
    );

    applyThirdPersonCamera(camera, pivot, camOffset, cameraDistRef.current, camYaw, camPitch);
    if (localCameraRef) {
      localCameraRef.current.camYaw = camYaw;
      localCameraRef.current.camPitch = camPitch;
    }
  });

  return (
    <group ref={characterGroupRef} position={[0, 0.04, 0.75]}>
      <PlantCharacter characterId={characterId} motionRef={motionRef} />
    </group>
  );
}
