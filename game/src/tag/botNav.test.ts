import { describe, expect, it } from 'vitest';
import {
  findNearestNode,
  findShortestPath,
  HIDING_NODES,
  NAV_BY_ID,
  NAV_NODES,
  PATROL_NODES,
  pickFarthestHidingNode,
  pickRandomPatrolNode,
} from './botNav';

describe('botNav', () => {
  it('has a valid, fully connected bidirectional navigation graph', () => {
    for (const node of NAV_NODES) {
      expect(node.neighbors.length).toBeGreaterThan(0);
      for (const neighborId of node.neighbors) {
        const neighbor = NAV_BY_ID.get(neighborId);
        expect(neighbor).toBeDefined();
        expect(neighbor?.neighbors).toContain(node.id);
      }
    }

    // Every node should be reachable from the first node
    const start = NAV_NODES[0];
    for (const target of NAV_NODES) {
      const path = findShortestPath(start.id, target.id);
      expect(path.length).toBeGreaterThan(0);
      expect(path[path.length - 1].id).toBe(target.id);
    }
  });

  it('finds the nearest waypoint to a world position', () => {
    expect(findNearestNode(-2.25, -1.28).id).toBe('bl-corner');
    expect(findNearestNode(1.9, -1.3).id).toBe('br-corner');
    expect(findNearestNode(0.6, -1.45).id).toBe('sofa2-gap-mid');
  });

  it('returns the shortest hop-count path between distant corners', () => {
    const path = findShortestPath('bl-corner', 'fl-corner');
    expect(path.map((n) => n.id)).toEqual(['bl-wall', 'fl-corner']);

    const same = findShortestPath('center-mid', 'center-mid');
    expect(same.map((n) => n.id)).toEqual(['center-mid']);
  });

  it('picks a distant hiding spot and respects excludeId', () => {
    const chosen = pickFarthestHidingNode(-2.28, -1.3, undefined, () => 0);
    // Farthest from back-left corner should be on the right side of the room
    expect(chosen.x).toBeGreaterThan(1.0);
    expect(HIDING_NODES).toContain(chosen);

    const next = pickFarthestHidingNode(-2.28, -1.3, chosen.id, () => 0);
    expect(next.id).not.toBe(chosen.id);
  });

  it('picks a patrol node excluding the current one', () => {
    const first = PATROL_NODES[0];
    const picked = pickRandomPatrolNode(first.id, () => 0);
    expect(picked.id).not.toBe(first.id);
    expect(PATROL_NODES).toContain(picked);
  });
});
