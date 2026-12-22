import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { RoomConfig } from '@render/scene-shared';
import {
  CHARACTER_HEIGHT,
  createPhysicsScratch,
  stepCharacterPhysics,
} from '../collision/capsulePhysics';
import { hasLineOfSight, type WorldColliderCache } from '../collision/worldColliders';
import type { PlayerPosePacket, RemotePlayerLiveState } from '../multiplayer/types';
import {
  findNearestNode,
  findShortestPath,
  type NavNode,
  pickFarthestHidingNode,
  pickRandomPatrolNode,
} from '../tag/botNav';
import {
  CHASER_SPEED_MULTIPLIER,
  type SpawnPoint,
  TAG_PROXIMITY_DIST,
  type TagPhase,
  type TagRole,
} from '../tag/tagGame';
import {
  defaultNameForCharacter,
  type PlayableCharacterId,
} from './PlantCharacter';

export const BOT_PEER_ID = 'bot-player';
export const LOCAL_SOLO_PEER_ID = 'local-player';

const BOT_HIDE_SPEED = 0.72;
const BOT_CHASE_SPEED = BOT_HIDE_SPEED * CHASER_SPEED_MULTIPLIER;
const BOT_PATROL_SPEED = 0.56;
const BOT_VISION_RANGE = 3.4;
const BOT_FLEE_SIGHT_DIST = 1.15;
const BOT_FLEE_PROX_DIST = 0.72;
const WAYPOINT_REACH_DIST = 0.14;
const BOT_TORSO_Y = 0.08;

export interface TagBotProps {
  room: RoomConfig;
  colliderCacheRef: React.RefObject<WorldColliderCache>;
  characterId: PlayableCharacterId;
  phase: TagPhase;
  turnNonce: number;
  botRole: TagRole | null;
  botSpawn: SpawnPoint | null;
  playerSpawn: SpawnPoint | null;
  localPoseRef: React.RefObject<PlayerPosePacket | null>;
  remotePosesRef: React.RefObject<Map<string, RemotePlayerLiveState>>;
  onCatchPlayer: () => void;
}

export function TagBot({
  room,
  colliderCacheRef,
  characterId,
  phase,
  turnNonce,
  botRole,
  botSpawn,
  playerSpawn,
  localPoseRef,
  remotePosesRef,
  onCatchPlayer,
}: TagBotProps) {
  const posRef = useRef(new THREE.Vector3(0, 0.04, -0.5));
  const velRef = useRef(new THREE.Vector3(0, 0, 0));
  const yawRef = useRef(0);
  const pathRef = useRef<NavNode[]>([]);
  const goalNodeIdRef = useRef<string | null>(null);
  const lastSeenPlayerRef = useRef<{ x: number; z: number; at: number } | null>(null);
  const caughtTurnNonceRef = useRef<number>(-1);
  const lastTeleportTurnRef = useRef<number>(0);
  const onCatchPlayerRef = useRef(onCatchPlayer);
  onCatchPlayerRef.current = onCatchPlayer;

  const physScratchRef = useRef(createPhysicsScratch());
  const boxScratch = useRef(new THREE.Box3());
  const rayScratch = useRef(new THREE.Ray());
  const fromScratch = useRef(new THREE.Vector3());
  const toScratch = useRef(new THREE.Vector3());

  // Teleport bot to its corner spawn and pick an initial plan on match start / role reversal
  useEffect(() => {
    if (!botSpawn || turnNonce === 0) {
      lastTeleportTurnRef.current = 0;
      return;
    }
    if (lastTeleportTurnRef.current === turnNonce) return;
    lastTeleportTurnRef.current = turnNonce;
    posRef.current.set(botSpawn.x, botSpawn.y, botSpawn.z);
    velRef.current.set(0, 0, 0);
    yawRef.current = botSpawn.yaw;
    pathRef.current = [];
    goalNodeIdRef.current = null;
    lastSeenPlayerRef.current = null;

    if (botRole === 'hider') {
      const avoidX = playerSpawn?.x ?? 0;
      const avoidZ = playerSpawn?.z ?? 0;
      const startNode = findNearestNode(botSpawn.x, botSpawn.z);
      const hideGoal = pickFarthestHidingNode(avoidX, avoidZ);
      goalNodeIdRef.current = hideGoal.id;
      pathRef.current = findShortestPath(startNode.id, hideGoal.id);
    }

    remotePosesRef.current.set(BOT_PEER_ID, {
      peerId: BOT_PEER_ID,
      x: botSpawn.x,
      y: botSpawn.y,
      z: botSpawn.z,
      yaw: botSpawn.yaw,
      speed: 0,
      vy: 0,
      shadowDrop: 0,
      grounded: true,
      crouching: false,
      sliding: false,
      inClosedCompartment: false,
      characterId,
      name: defaultNameForCharacter(characterId),
      lastSeenAt: performance.now(),
    });
  }, [turnNonce, botSpawn, playerSpawn, botRole, characterId, remotePosesRef]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const pos = posRef.current;
    const playerPose = localPoseRef.current;
    const now = performance.now();

    let speed = 0;
    let crouching = false;

    const moveAlongPath = (moveSpeed: number): boolean => {
      while (pathRef.current.length > 0) {
        const next = pathRef.current[0];
        const dx = next.x - pos.x;
        const dz = next.z - pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= WAYPOINT_REACH_DIST) {
          pathRef.current.shift();
          continue;
        }
        const step = Math.min(dist, moveSpeed * dt);
        pos.x += (dx / dist) * step;
        pos.z += (dz / dist) * step;
        yawRef.current = Math.atan2(dx, dz);
        speed = moveSpeed;
        return true;
      }
      return false;
    };

    if (phase === 'hiding' && botRole === 'hider') {
      const moving = moveAlongPath(BOT_HIDE_SPEED);
      if (!moving) crouching = true;
    } else if (phase === 'chasing' && botRole === 'hider') {
      // Check if chaser is closing in — if so, bolt to a far hiding spot
      let shouldFlee = false;
      if (playerPose) {
        const dx = playerPose.x - pos.x;
        const dz = playerPose.z - pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist < BOT_FLEE_PROX_DIST) {
          shouldFlee = true;
        } else if (dist < BOT_FLEE_SIGHT_DIST) {
          const from = fromScratch.current.set(pos.x, pos.y + BOT_TORSO_Y, pos.z);
          const to = toScratch.current.set(playerPose.x, playerPose.y + BOT_TORSO_Y, playerPose.z);
          if (
            hasLineOfSight(
              colliderCacheRef.current.entries,
              from,
              to,
              boxScratch.current,
              rayScratch.current,
            )
          ) {
            shouldFlee = true;
          }
        }
      }

      if (shouldFlee && pathRef.current.length === 0 && playerPose) {
        const start = findNearestNode(pos.x, pos.z);
        const fleeGoal = pickFarthestHidingNode(
          playerPose.x,
          playerPose.z,
          goalNodeIdRef.current ?? undefined,
        );
        goalNodeIdRef.current = fleeGoal.id;
        pathRef.current = findShortestPath(start.id, fleeGoal.id);
      }

      const moving = moveAlongPath(BOT_HIDE_SPEED);
      if (!moving) crouching = true;
    } else if (phase === 'chasing' && botRole === 'chaser') {
      let canSeePlayer = false;
      let distToPlayer = Number.POSITIVE_INFINITY;

      if (playerPose && !playerPose.inClosedCompartment) {
        const from = fromScratch.current.set(pos.x, pos.y + BOT_TORSO_Y, pos.z);
        const to = toScratch.current.set(playerPose.x, playerPose.y + BOT_TORSO_Y, playerPose.z);
        distToPlayer = from.distanceTo(to);
        if (
          distToPlayer <= BOT_VISION_RANGE &&
          hasLineOfSight(
            colliderCacheRef.current.entries,
            from,
            to,
            boxScratch.current,
            rayScratch.current,
          )
        ) {
          canSeePlayer = true;
          lastSeenPlayerRef.current = { x: playerPose.x, z: playerPose.z, at: now };
        }
      }

      // Auto-tag check (cannot tag through closed drawers or solid furniture)
      if (
        canSeePlayer &&
        distToPlayer <= TAG_PROXIMITY_DIST &&
        caughtTurnNonceRef.current !== turnNonce
      ) {
        caughtTurnNonceRef.current = turnNonce;
        onCatchPlayerRef.current();
      } else if (canSeePlayer && playerPose) {
        // Collision-aware pursuit when clear line-of-sight; fall back to BFS if blocked by furniture
        const dx = playerPose.x - pos.x;
        const dz = playerPose.z - pos.z;
        const horizDist = Math.hypot(dx, dz);
        if (horizDist > 0.04) {
          const dirX = dx / horizDist;
          const dirZ = dz / horizDist;
          const prevX = pos.x;
          const prevZ = pos.z;
          stepCharacterPhysics({
            room,
            entries: colliderCacheRef.current.entries,
            pos,
            vel: velRef.current,
            dt,
            activeHeight: CHARACTER_HEIGHT,
            onlyCompartments: false,
            horizVx: dirX * BOT_CHASE_SPEED,
            horizVz: dirZ * BOT_CHASE_SPEED,
            moveDirX: dirX,
            moveDirZ: dirZ,
            canClimbCushion: false,
            scratch: physScratchRef.current,
          });
          const moved = Math.hypot(pos.x - prevX, pos.z - prevZ);
          yawRef.current = Math.atan2(dx, dz);
          speed = moved / Math.max(dt, 0.0001);
          if (moved < BOT_CHASE_SPEED * dt * 0.25) {
            // Direct line is blocked by a low obstacle: route around via the nav graph
            const start = findNearestNode(pos.x, pos.z);
            const targetNode = findNearestNode(playerPose.x, playerPose.z);
            goalNodeIdRef.current = targetNode.id;
            pathRef.current = findShortestPath(start.id, targetNode.id);
            moveAlongPath(BOT_CHASE_SPEED);
          } else {
            pathRef.current = [];
          }
        } else {
          pathRef.current = [];
        }
      } else {
        // Navigate toward last seen position briefly, otherwise patrol the room
        if (pathRef.current.length === 0) {
          const start = findNearestNode(pos.x, pos.z);
          const lastSeen = lastSeenPlayerRef.current;
          if (lastSeen && now - lastSeen.at < 4500) {
            const targetNode = findNearestNode(lastSeen.x, lastSeen.z);
            lastSeenPlayerRef.current = null;
            goalNodeIdRef.current = targetNode.id;
            pathRef.current = findShortestPath(start.id, targetNode.id);
          } else {
            const patrolGoal = pickRandomPatrolNode(goalNodeIdRef.current ?? undefined);
            goalNodeIdRef.current = patrolGoal.id;
            pathRef.current = findShortestPath(start.id, patrolGoal.id);
          }
        }
        moveAlongPath(BOT_PATROL_SPEED);
      }
    }

    // Descend smoothly to floor level once the bot steps off an elevated spawn perch
    if (speed > 0 && pos.y > 0) {
      pos.y = Math.max(0, pos.y - 2.4 * dt);
    }

    remotePosesRef.current.set(BOT_PEER_ID, {
      peerId: BOT_PEER_ID,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      yaw: yawRef.current,
      speed,
      vy: 0,
      shadowDrop: 0,
      grounded: true,
      crouching,
      sliding: false,
      inClosedCompartment: false,
      characterId,
      name: defaultNameForCharacter(characterId),
      lastSeenAt: now,
    });
  });

  return null;
}
