export interface NavNode {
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
export const NAV_NODES: readonly NavNode[] = [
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

export const NAV_BY_ID = new Map<string, NavNode>(NAV_NODES.map((n) => [n.id, n]));
export const HIDING_NODES = NAV_NODES.filter((n) => n.hidingSpot);
export const PATROL_NODES = NAV_NODES.filter((n) => n.patrolSpot);

export function findNearestNode(x: number, z: number): NavNode {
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

export function findShortestPath(startId: string, goalId: string): NavNode[] {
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

export function pickFarthestHidingNode(
  avoidX: number,
  avoidZ: number,
  excludeId?: string,
  rng: () => number = Math.random,
): NavNode {
  const ranked = HIDING_NODES.filter((n) => n.id !== excludeId)
    .map((node) => ({
      node,
      distSq: (node.x - avoidX) ** 2 + (node.z - avoidZ) ** 2,
    }))
    .sort((a, b) => b.distSq - a.distSq);
  // Pick randomly among the top 3 farthest spots so the bot stays unpredictable
  const pool = ranked.slice(0, Math.min(3, ranked.length));
  return pool[Math.floor(rng() * pool.length)]?.node ?? HIDING_NODES[0];
}

export function pickRandomPatrolNode(
  excludeId?: string,
  rng: () => number = Math.random,
): NavNode {
  const pool = PATROL_NODES.filter((n) => n.id !== excludeId);
  return pool[Math.floor(rng() * pool.length)] ?? PATROL_NODES[0];
}
