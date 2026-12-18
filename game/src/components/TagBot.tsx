import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { PlayerPosePacket, RemotePlayerLiveState } from '../multiplayer/types';
import { hasLineOfSight, type WorldColliderCache } from '../collision/worldColliders';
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

interface NavNode {
  id: string;
  x: number;
  z: number;
  neighbors: string[];
  /** Good spot for the bot to crouch and hide. */
  hidingSpot?: boolean;
  /** Good spot for the bot to check while patrolling as chaser. */
  patrolSpot?: boolean;
}

/**
 * Connected walkable floor graph for the 5.03 x 3.08 m living room, routed cleanly
 * around the dining set, coffee table, both sofas, side table, and floor lamp.
 */
const NAV_NODES: readonly NavNode[] = [
  // Back-left corner & behind dining chairs
  { id: 'bl-corner', x: -2.28, z: -1.3, neighbors: ['bl-wall', 'back-mid-left'], hidingSpot: true, patrolSpot: true },
  { id: 'bl-wall', x: -2.34, z: -0.34, neighbors: ['bl-corner', 'fl-corner'], hidingSpot: true },
  { id: 'back-mid-left', x: -1.0, z: -1.26, neighbors: ['bl-corner', 'center-back'], patrolSpot: true },

  // Front-left corner & Christmas tree area
  { id: 'fl-corner', x: -2.28, z: 1.28, neighbors: ['bl-wall', 'tree-under'], hidingSpot: true, patrolSpot: true },
  { id: 'tree-under', x: -1.82, z: 1.1, neighbors: ['fl-corner', 'doormat-front'], hidingSpot: true, patrolSpot: true },
  { id: 'doormat-front', x: -0.95, z: 1.18, neighbors: ['tree-under', 'center-front', 'center-mid'] },

  // Central spine between dining area and seating area
  { id: 'center-back', x: -0.35, z: -1.24, neighbors: ['back-mid-left', 'center-mid', 'sofa2-gap-left'] },
  { id: 'center-mid', x: -0.25, z: -0.32, neighbors: ['center-back', 'center-front', 'doormat-front', 'table-back'] },
  { id: 'center-front', x: -0.05, z: 1.16, neighbors: ['doormat-front', 'center-mid', 'fr-corner'] },

  // Around coffee table & main sofa
  { id: 'table-back', x: 0.72, z: -0.36, neighbors: ['center-mid', 'sofa-aisle-back'], patrolSpot: true },
  { id: 'sofa-aisle-back', x: 1.36, z: -0.38, neighbors: ['table-back', 'sofa-aisle-mid', 'br-entry'] },
  { id: 'sofa-aisle-mid', x: 1.32, z: 0.45, neighbors: ['sofa-aisle-back', 'fr-corner'], patrolSpot: true },
  { id: 'fr-corner', x: 1.25, z: 1.22, neighbors: ['center-front', 'sofa-aisle-mid'], hidingSpot: true, patrolSpot: true },

  // Back-right pocket & gap behind sofa-2
  { id: 'br-entry', x: 1.48, z: -1.06, neighbors: ['sofa-aisle-back', 'br-corner', 'sofa2-gap-right'] },
  { id: 'br-corner', x: 1.93, z: -1.34, neighbors: ['br-entry'], hidingSpot: true, patrolSpot: true },
  { id: 'sofa2-gap-left', x: -0.22, z: -1.46, neighbors: ['center-back', 'sofa2-gap-mid'] },
  { id: 'sofa2-gap-mid', x: 0.6, z: -1.46, neighbors: ['sofa2-gap-left', 'sofa2-gap-right'], hidingSpot: true },
  { id: 'sofa2-gap-right', x: 1.42, z: -1.46, neighbors: ['sofa2-gap-mid', 'br-entry'] },
];

const NAV_BY_ID = new Map<string, NavNode>(NAV_NODES.map((n) => [n.id, n]));
const HIDING_NODES = NAV_NODES.filter((n) => n.hidingSpot);
const PATROL_NODES = NAV_NODES.filter((n) => n.patrolSpot);

function findNearestNode(x: number, z: number): NavNode {
  let best = NAV_NODES[0];
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (const node of NAV_NODES) {
    const dx = node.x - x;
    const dz = node.z - z;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = node;
    }
  }
  return best;
}

function findShortestPath(startId: string, goalId: string): NavNode[] {
  if (startId === goalId) {
    const node = NAV_BY_ID.get(goalId);
    return node ? [node] : [];
  }
  const visited = new Set<string>([startId]);
  const parent = new Map<string, string>();
  const queue: string[] = [startId];

  while (queue.length > 0) {
    const curr = queue.shift();
    if (!curr) break;
    const node = NAV_BY_ID.get(curr);
    if (!node) continue;
    for (const nextId of node.neighbors) {
      if (visited.has(nextId)) continue;
      visited.add(nextId);
      parent.set(nextId, curr);
      if (nextId === goalId) {
        const path: NavNode[] = [];
        let trace: string | undefined = goalId;
        while (trace && trace !== startId) {
          const tracedNode = NAV_BY_ID.get(trace);
          if (tracedNode) path.push(tracedNode);
          trace = parent.get(trace);
        }
        path.reverse();
        return path;
      }
      queue.push(nextId);
    }
  }
  const fallback = NAV_BY_ID.get(goalId);
  return fallback ? [fallback] : [];
}

function pickFarthestHidingNode(avoidX: number, avoidZ: number, excludeId?: string): NavNode {
  const ranked = HIDING_NODES.filter((n) => n.id !== excludeId)
    .map((node) => ({
      node,
      distSq: (node.x - avoidX) ** 2 + (node.z - avoidZ) ** 2,
    }))
    .sort((a, b) => b.distSq - a.distSq);
  // Pick randomly among the top 3 farthest spots so the bot stays unpredictable
  const pool = ranked.slice(0, Math.min(3, ranked.length));
  return pool[Math.floor(Math.random() * pool.length)]?.node ?? HIDING_NODES[0];
}

function pickRandomPatrolNode(excludeId?: string): NavNode {
  const pool = PATROL_NODES.filter((n) => n.id !== excludeId);
  return pool[Math.floor(Math.random() * pool.length)] ?? PATROL_NODES[0];
}

export interface TagBotProps {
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
  const yawRef = useRef(0);
  const pathRef = useRef<NavNode[]>([]);
  const goalNodeIdRef = useRef<string | null>(null);
  const lastSeenPlayerRef = useRef<{ x: number; z: number; at: number } | null>(null);
  const caughtTurnNonceRef = useRef<number>(-1);
  const onCatchPlayerRef = useRef(onCatchPlayer);
  onCatchPlayerRef.current = onCatchPlayer;

  const boxScratch = useRef(new THREE.Box3());
  const rayScratch = useRef(new THREE.Ray());
  const fromScratch = useRef(new THREE.Vector3());
  const toScratch = useRef(new THREE.Vector3());

  // Teleport bot to its corner spawn and pick an initial plan on match start / role reversal
  useEffect(() => {
    if (!botSpawn || turnNonce === 0) return;
    posRef.current.set(botSpawn.x, botSpawn.y, botSpawn.z);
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
        // Direct pursuit when clear line-of-sight on floor level
        const dx = playerPose.x - pos.x;
        const dz = playerPose.z - pos.z;
        const horizDist = Math.hypot(dx, dz);
        if (horizDist > 0.04) {
          const step = Math.min(horizDist, BOT_CHASE_SPEED * dt);
          pos.x += (dx / horizDist) * step;
          pos.z += (dz / horizDist) * step;
          yawRef.current = Math.atan2(dx, dz);
          speed = BOT_CHASE_SPEED;
        }
        pathRef.current = [];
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
