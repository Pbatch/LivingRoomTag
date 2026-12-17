import { useCallback, useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { ExtendedTriangle, MeshBVH } from 'three-mesh-bvh';
import type { RoomConfig, Vec3 } from '@render/scene-shared';
import type { PlayerPosePacket } from '../multiplayer/types';
import { PlantCharacter, type PlayableCharacterId } from './PlantCharacter';

export type DrawerId = 'sofa-left' | 'sofa-right' | 'table-left' | 'table-right';

export type InteractTarget =
  | { kind: 'christmas-tree'; label: string }
  | { kind: 'curtains'; openingId: string; label: string }
  | { kind: 'drawer'; drawerId: DrawerId; label: string };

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
  isCrouching: boolean;
  respawnNonce: number;
  christmasTreePos: Vec3 | null;
  drawers: DrawerTarget[];
  onInteractTargetChange: (target: InteractTarget | null) => void;
  onLocalPoseUpdate?: (pose: PlayerPosePacket) => void;
}

interface CollidableEntry {
  mesh: THREE.Mesh;
  bvh: MeshBVH;
  worldBox: THREE.Box3;
  worldMatrix: THREE.Matrix4;
  invMatrix: THREE.Matrix4;
  isDoormat: boolean;
}

const CHARACTER_RADIUS = 0.04;
const CHARACTER_HEIGHT = 0.16;
const CROUCH_HEIGHT = 0.1;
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
const CAMERA_PIVOT_Y = 0.11;
const CROUCH_CAMERA_PIVOT_Y = 0.075;
const PHYSICS_SUBSTEPS = 4;

const DOWN = new THREE.Vector3(0, -1, 0);

export function ChameleonController({
  room,
  worldGroupRef,
  characterId,
  playerName,
  isCrouching,
  respawnNonce,
  christmasTreePos,
  drawers,
  onInteractTargetChange,
  onLocalPoseUpdate,
}: ChameleonControllerProps) {
  const { camera, gl } = useThree();

  const characterGroupRef = useRef<THREE.Group>(null);
  const posRef = useRef(new THREE.Vector3(0, 0.04, 0.75));
  const velRef = useRef(new THREE.Vector3(0, 0, 0));
  const groundedRef = useRef(true);
  const facingYawRef = useRef(Math.PI);

  const camYawRef = useRef(0);
  const camPitchRef = useRef(0.28);

  const keysRef = useRef<Set<string>>(new Set());
  const isMouseDraggingRef = useRef(false);
  const isSlidingRef = useRef(false);
  const slideUsedInAirRef = useRef(false);
  const slideSpeedRef = useRef(0);
  const slideDirRef = useRef(new THREE.Vector3(0, 0, 1));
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

  const rebuildCollidables = useCallback(() => {
    const world = worldGroupRef.current;
    if (!world) return;

    world.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    world.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !obj.userData.nonCollidable) {
        meshes.push(obj);
      }
    });

    if (meshes.length === lastMeshCountRef.current) return;
    lastMeshCountRef.current = meshes.length;

    const entries: CollidableEntry[] = [];
    for (const mesh of meshes) {
      const geo = mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
      if (!geo.attributes.position) continue;
      if (!geo.boundsTree) {
        geo.boundsTree = new MeshBVH(geo);
      }
      const worldBox = new THREE.Box3().setFromObject(mesh);
      if (worldBox.isEmpty()) continue;

      const worldMatrix = mesh.matrixWorld.clone();
      const invMatrix = worldMatrix.clone().invert();
      let isDoormat = false;
      let curr: THREE.Object3D | null = mesh;
      while (curr) {
        if (curr.name === 'scene-item-doormat') {
          isDoormat = true;
          break;
        }
        curr = curr.parent;
      }
      entries.push({
        mesh,
        bvh: geo.boundsTree,
        worldBox,
        worldMatrix,
        invMatrix,
        isDoormat,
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
  }, [respawnNonce]);

  // Keyboard & mouse listeners (Pointer Lock + drag fallback)
  useEffect(() => {
    const domElement = gl.domElement;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const code = e.code;
      keysRef.current.add(code);
      if (code === 'Space') {
        e.preventDefault();
        const isCurrentlyCrouched =
          motionRef.current.crouching ||
          keysRef.current.has('ShiftLeft') ||
          keysRef.current.has('ShiftRight');
        if (groundedRef.current && !isCurrentlyCrouched) {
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
      isMouseDraggingRef.current = false;
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 2 || e.button === 0) {
        isMouseDraggingRef.current = true;
      }
    };

    const onMouseUp = () => {
      isMouseDraggingRef.current = false;
    };

    const onMouseMove = (e: MouseEvent) => {
      // Cursor is always free; moving the mouse over the canvas (or dragging) pans the camera
      if (!isMouseDraggingRef.current && e.target !== domElement) {
        return;
      }
      const dx = THREE.MathUtils.clamp(e.movementX, -120, 120);
      const dy = THREE.MathUtils.clamp(e.movementY, -120, 120);
      const sensitivity = 0.003;
      camYawRef.current -= dx * sensitivity;
      camPitchRef.current = THREE.MathUtils.clamp(
        camPitchRef.current + dy * sensitivity,
        -0.45,
        1.28,
      );
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    domElement.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      domElement.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
    };
  }, [gl.domElement]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const entries = collidableEntriesRef.current;

    const keys = keysRef.current;
    const forwardInput =
      (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
      (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const rightInput =
      (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
      (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);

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

    // Determine crouch & jump+crouch slide state
    const wantsCrouch = isCrouching || keys.has('ShiftLeft') || keys.has('ShiftRight');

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

    let activeCrouch = wantsCrouch || isSlidingRef.current;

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

    for (let step = 0; step < PHYSICS_SUBSTEPS; step += 1) {
      if (isSlidingRef.current) {
        posRef.current.x += slideDirRef.current.x * slideSpeedRef.current * subDt;
        posRef.current.z += slideDirRef.current.z * slideSpeedRef.current * subDt;
      } else if (hasInput) {
        posRef.current.x += wishDir.x * maxSpeed * subDt;
        posRef.current.z += wishDir.z * maxSpeed * subDt;
      }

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
        if (!entry.worldBox.intersectsBox(capsuleBox)) continue;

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

    if (christmasTreePos) {
      const distToTree = Math.hypot(
        posRef.current.x - christmasTreePos[0],
        posRef.current.z - christmasTreePos[2],
      );
      if (distToTree < 0.58) {
        const camToTreeX = christmasTreePos[0] - camera.position.x;
        const camToTreeZ = christmasTreePos[2] - camera.position.z;
        const camToTreeLen = Math.hypot(camToTreeX, camToTreeZ);
        const dot =
          camToTreeLen > 1e-4 ? (camToTreeX * camFwdX + camToTreeZ * camFwdZ) / camToTreeLen : 1;
        if (dot > 0.78 && dot > bestDot) {
          bestDot = dot;
          bestKey = 'christmas-tree';
          bestTarget = { kind: 'christmas-tree', label: 'Christmas Tree lights' };
        }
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

    for (let i = 0; i < drawers.length; i += 1) {
      const drawer = drawers[i];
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
      if (entries[i].worldBox.intersectsBox(camQueryBox)) {
        camCandidates.push(entries[i].mesh);
      }
    }

    raycaster.set(pivot, camOffset);
    raycaster.far = targetDist;
    const camHits = raycaster.intersectObjects(camCandidates, false);
    if (camHits.length > 0) {
      targetDist = Math.min(targetDist, Math.max(0.05, camHits[0].distance - 0.04));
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
