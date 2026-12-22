import type { SceneItem } from '@render/scene-shared';
import { describe, expect, it } from 'vitest';
import { itemLocalToWorld } from './itemTransform';

function makeItem(overrides: Partial<SceneItem> = {}): SceneItem {
  return {
    id: 'test-item',
    name: 'Test Item',
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    ...overrides,
  };
}

describe('itemLocalToWorld', () => {
  it('applies translation for an unrotated, unit-scaled item', () => {
    const item = makeItem({ position: [1.5, 0.2, -0.5] });
    const world = itemLocalToWorld(item, [0.5, 0.3, 1.0]);
    expect(world[0]).toBeCloseTo(2.0);
    expect(world[1]).toBeCloseTo(0.5);
    expect(world[2]).toBeCloseTo(0.5);
  });

  it('applies non-uniform scale before rotation and translation', () => {
    const item = makeItem({
      position: [1, 0, 2],
      rotation: [0, Math.PI / 2, 0],
      scale: [2, 3, 4],
    });
    // Local (1, 1, 0) -> scaled (2, 3, 0) -> rotated +90 deg around Y -> (0, 3, -2) -> + (1, 0, 2) = (1, 3, 0)
    const world = itemLocalToWorld(item, [1, 1, 0]);
    expect(world[0]).toBeCloseTo(1);
    expect(world[1]).toBeCloseTo(3);
    expect(world[2]).toBeCloseTo(0);
  });

  it('adds yawOffset to the item Y rotation for rear-facing compartments', () => {
    const item = makeItem({ position: [0.5, 0, 0.25], rotation: [0, 0, 0] });
    const world = itemLocalToWorld(item, [0.2, 0.1, 0.5], Math.PI);
    expect(world[0]).toBeCloseTo(0.3);
    expect(world[1]).toBeCloseTo(0.1);
    expect(world[2]).toBeCloseTo(-0.25);
  });
});
