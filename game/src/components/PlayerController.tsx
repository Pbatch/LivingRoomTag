import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { RoomConfig, Vec3 } from '@render/scene-shared';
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
  type BounceLanding,
  computeAirborneShadowDrop,
  computeTableBounceTrajectory,
  isInsideSideTableBox,
  isStandingOnDoormat,
  updateAndFindContainingCompartment,
} from '../character/playerHelpers';
import {
  CHARACTER_HEIGHT,
  CHARACTER_RADIUS,
  createPhysicsScratch,
  CROUCH_HEIGHT,
  isBlockedOverhead,
  stepCharacterPhysics,
  tryLedgeCatch,
} from '../collision/capsulePhysics';
import {
  capsuleOverlapsSolid,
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
import { damp, dampAngle } from '../math/damp';
import type { PlayerPosePacket, RemotePlayerLiveState } from '../multiplayer/types';
import { type SpawnPoint, TAG_PROXIMITY_DIST } from '../tag/tagGame';
import type { ReplayPlaybackState } from './EndOfRoundReplay';
import type { PigeonCarryState } from './PigeonFlight';
import { PlantCharacter, type PlayableCharacterId } from './PlantCharacter';

export type { BounceLanding } from '../character/playerHelpers';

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
  /** Position of the slatted wooden side-table box, used to detect hiding inside it. */
  sideTablePos?: Vec3 | null;
  onInteractKeyChange: (key: string | null) => void;
  /** Fires when the character climbs into / out of a sofa or coffee table drawer's cavity. */
  onCompartmentChange?: (drawerId: DrawerId | null) => void;
  /** Fires when the character climbs into / out of the wooden side-table box. */
  onSideTableBoxChange?: (inside: boolean) => void;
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
  sideTablePos = null,
  onInteractKeyChange,
  onCompartmentChange,
  onSideTableBoxChange,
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
  const insideSideTableBoxRef = useRef(false);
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
  const lastTeleportNonceRef = useRef<number>(0);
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
    if (!teleportTarget || teleportTarget.nonce === 0) {
      lastTeleportNonceRef.current = 0;
      catchFiredForNonceRef.current = -1;
      return;
    }
    if (lastTeleportNonceRef.current === teleportTarget.nonce) return;
    lastTeleportNonceRef.current = teleportTarget.nonce;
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
    insideSideTableBoxRef.current = false;
    carryRef.current.phase = 'idle';
    onCompartmentChange?.(null);
    onSideTableBoxChange?.(false);
  }, [teleportTarget, carryRef, onCompartmentChange, onSideTableBoxChange]);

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
    const { vx, vy, vz, duration } = computeTableBounceTrajectory(
      posRef.current,
      bounceLanding,
      BOUNCE_APEX_HEIGHT,
    );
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
    const insideCompartment = updateAndFindContainingCompartment(
      compartments,
      posRef.current,
      tempLocalPos.current,
      tempCarry.current,
    );

    const insideId = insideCompartment?.drawerId ?? null;
    if (insideId !== insideCompartmentRef.current) {
      insideCompartmentRef.current = insideId;
      onCompartmentChange?.(insideId);
    }
    const insideBox = isInsideSideTableBox(posRef.current, sideTablePos);
    if (insideBox !== insideSideTableBoxRef.current) {
      insideSideTableBoxRef.current = insideBox;
      onSideTableBoxChange?.(insideBox);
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
    const onDoormat = groundedRef.current && isStandingOnDoormat(entries, posRef.current);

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
      facingYawRef.current = dampAngle(facingYawRef.current, targetFacing, 16, dt);
    } else if (hasInput) {
      const targetFacing = Math.atan2(wishDir.x, wishDir.z);
      facingYawRef.current = dampAngle(facingYawRef.current, targetFacing, 14, dt);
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
    const raycaster = raycasterRef.current;
    const shadowDrop = isGroundedThisFrame
      ? 0
      : computeAirborneShadowDrop(
          entries,
          posRef.current,
          raycaster,
          physScratch.box,
          physScratch.rayOrigin,
          cameraMeshesRef.current,
        );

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
    cameraPivotYRef.current = damp(cameraPivotYRef.current, targetPivotY, 12, dt);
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
    cameraDistRef.current = damp(cameraDistRef.current, targetDist, distRate, dt);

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
