import type { SceneManifest } from '@render/scene-shared';
import { describe, expect, it, vi } from 'vitest';
import {
  buildRoomInteractables,
  findBestInteractable,
  type InteractContext,
  type RoomInteractableActions,
} from './interactables';

function createActions(): RoomInteractableActions {
  return {
    onToggleLight: vi.fn(),
    onFlipLightSwitch: vi.fn(),
    onToggleCurtains: vi.fn(),
    onToggleDrawer: vi.fn(),
    onToggleSideTableLid: vi.fn(),
    onCushionBounce: vi.fn(),
    onScoopBirdseed: vi.fn(),
    onFeedPigeon: vi.fn(),
  };
}

function createContext(overrides: Partial<InteractContext> = {}): InteractContext {
  return {
    playerX: 0,
    playerY: 0,
    playerZ: 0,
    playerVelY: 0,
    playerHeight: 0.16,
    grounded: true,
    shadowDrop: 0,
    camX: 0,
    camZ: 0.5,
    camFwdX: 0,
    camFwdZ: -1,
    insideCompartmentId: null,
    bounceActive: false,
    carryIdle: true,
    ...overrides,
  };
}

function createTestManifest(): SceneManifest {
  return {
    version: 1,
    room: {
      width: 5.03,
      depth: 3.08,
      height: 2.38,
      wallColor: '#ffffff',
      floorColor: '#cccccc',
      openings: [
        {
          id: 'front-window',
          kind: 'window',
          wall: 'front',
          center: 0,
          width: 1.5,
          height: 1.4,
          sillHeight: 0.7,
          recessDepth: 0.2,
          curtains: { sides: ['left', 'right'], color: '#cccccc' },
        },
      ],
    },
    items: [
      {
        id: 'floor-lamp',
        name: 'Floor Lamp',
        position: [0, 0, -0.3],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        light: { enabled: false, offset: [0, 1.2, 0], color: '#ffddaa', intensity: 1, distance: 3 },
      },
      {
        id: 'ceiling-light-1',
        name: 'Ceiling Light',
        position: [0, 2.3, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        light: { enabled: false, offset: [0, -0.1, 0], color: '#ffffff', intensity: 2, distance: 5 },
      },
      {
        id: 'light-switch',
        name: 'Light Switch',
        position: [2.0, 1.0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: 'christmas-tree',
        name: 'Christmas Tree',
        position: [-1.8, 0, 1.0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        light: { enabled: false, offset: [0, 0.8, 0], color: '#ffeeaa', intensity: 1, distance: 2 },
      },
      {
        id: 'sofa',
        name: 'Sofa',
        position: [1.5, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: 'coffee-table',
        name: 'Coffee Table',
        position: [0.5, 0, 0.2],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: 'birdseed-tub',
        name: 'Birdseed Tub',
        position: [0.68, 0.14, -0.056],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: 'blue-cushion',
        name: 'Blue Cushion',
        position: [1.5, 0.4, 0.2],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: 'striped-cushion',
        name: 'Striped Cushion',
        position: [0, 0.35, -1.0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: 'side-table',
        name: 'Side Table',
        position: [1.5, 0, -1.0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: 'pigeon',
        name: 'Pigeon',
        position: [2.2, 1.4, -1.2],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
    ],
  };
}

describe('buildRoomInteractables & findBestInteractable', () => {
  it('includes switchable lamps and wall switch, but excludes ceiling lights', () => {
    const actions = createActions();
    const list = buildRoomInteractables({
      manifest: createTestManifest(),
      lightsOn: { 'floor-lamp': true },
      closedCurtains: {},
      openSofaDrawers: { left: false, right: false },
      openTableDrawers: { left: false, right: false },
      sideTableLidOpen: false,
      hasBirdseed: false,
      actions,
    });

    const keys = list.map((item) => item.key);
    expect(keys).toContain('light:floor-lamp');
    expect(keys).toContain('light:christmas-tree');
    expect(keys).toContain('light:light-switch');
    expect(keys).not.toContain('light:ceiling-light-1');

    const lamp = list.find((i) => i.key === 'light:floor-lamp');
    expect(lamp?.prompt).toEqual({ action: 'turn off the lamp' });

    const tree = list.find((i) => i.key === 'light:christmas-tree');
    expect(tree?.prompt).toEqual({ action: 'turn on the lights' });
  });

  it('requires vertical reach to flip the wall light switch', () => {
    const actions = createActions();
    const list = buildRoomInteractables({
      manifest: createTestManifest(),
      lightsOn: {},
      closedCurtains: {},
      openSofaDrawers: { left: false, right: false },
      openTableDrawers: { left: false, right: false },
      sideTableLidOpen: false,
      hasBirdseed: false,
      actions,
    });

    const onFloor = createContext({
      playerX: 1.75,
      playerY: 0,
      playerZ: 0,
      camX: 1.4,
      camZ: 0,
      camFwdX: 1,
      camFwdZ: 0,
    });
    expect(findBestInteractable(list, onFloor)?.key).not.toBe('light:light-switch');

    const midJump = createContext({
      playerX: 1.75,
      playerY: 0.9,
      playerZ: 0,
      camX: 1.4,
      camZ: 0,
      camFwdX: 1,
      camFwdZ: 0,
    });
    const best = findBestInteractable(list, midJump);
    expect(best?.key).toBe('light:light-switch');
    best?.onInteract?.();
    expect(actions.onFlipLightSwitch).toHaveBeenCalledTimes(1);
  });

  it('prioritizes closing/opening the current drawer when inside a compartment', () => {
    const actions = createActions();
    const list = buildRoomInteractables({
      manifest: createTestManifest(),
      lightsOn: {},
      closedCurtains: {},
      openSofaDrawers: { left: true, right: false },
      openTableDrawers: { left: false, right: false },
      sideTableLidOpen: false,
      hasBirdseed: false,
      actions,
    });

    const inside = createContext({ insideCompartmentId: 'sofa-left' });
    const best = findBestInteractable(list, inside);
    expect(best?.key).toBe('drawer:sofa-left');
    expect(best?.prompt).toEqual({ action: 'close the drawer' });
    best?.onInteract?.();
    expect(actions.onToggleDrawer).toHaveBeenCalledWith('sofa-left');
  });

  it('prioritizes birdseed tub over nearby table drawer and removes it once carrying seed', () => {
    const actions = createActions();
    const manifest = createTestManifest();
    const withoutSeed = buildRoomInteractables({
      manifest,
      lightsOn: {},
      closedCurtains: {},
      openSofaDrawers: { left: false, right: false },
      openTableDrawers: { left: false, right: false },
      sideTableLidOpen: false,
      hasBirdseed: false,
      actions,
    });

    const nearTub = createContext({
      playerX: 0.68,
      playerY: 0,
      playerZ: -0.25,
      camX: 0.68,
      camZ: -0.6,
      camFwdX: 0,
      camFwdZ: 1,
    });
    const best = findBestInteractable(withoutSeed, nearTub);
    expect(best?.key).toBe('birdseed');
    best?.onInteract?.();
    expect(actions.onScoopBirdseed).toHaveBeenCalledTimes(1);

    const withSeed = buildRoomInteractables({
      manifest,
      lightsOn: {},
      closedCurtains: {},
      openSofaDrawers: { left: false, right: false },
      openTableDrawers: { left: false, right: false },
      sideTableLidOpen: false,
      hasBirdseed: true,
      actions,
    });
    expect(withSeed.some((i) => i.key === 'birdseed')).toBe(false);
  });

  it('shows hungry hint for pigeon without birdseed and feed action with birdseed', () => {
    const actions = createActions();
    const manifest = createTestManifest();
    const nearPigeon = createContext({
      playerX: 2.0,
      playerY: 1.35,
      playerZ: -1.2,
      camX: 1.6,
      camZ: -1.2,
      camFwdX: 1,
      camFwdZ: 0,
    });

    const hungryList = buildRoomInteractables({
      manifest,
      lightsOn: {},
      closedCurtains: {},
      openSofaDrawers: { left: false, right: false },
      openTableDrawers: { left: false, right: false },
      sideTableLidOpen: false,
      hasBirdseed: false,
      actions,
    });
    const hungry = findBestInteractable(hungryList, nearPigeon);
    expect(hungry?.key).toBe('pigeon');
    expect(hungry?.prompt).toEqual({ hint: 'Pigeon looks hungry' });
    expect(hungry?.onInteract).toBeUndefined();

    const fedList = buildRoomInteractables({
      manifest,
      lightsOn: {},
      closedCurtains: {},
      openSofaDrawers: { left: false, right: false },
      openTableDrawers: { left: false, right: false },
      sideTableLidOpen: false,
      hasBirdseed: true,
      actions,
    });
    const feedable = findBestInteractable(fedList, nearPigeon);
    expect(feedable?.key).toBe('pigeon');
    expect(feedable?.prompt).toEqual({ action: 'feed Pigeon' });
    feedable?.onInteract?.();
    expect(actions.onFeedPigeon).toHaveBeenCalledTimes(1);
  });

  it('triggers blue cushion bounce only when off the floor and grounded/near-grounded', () => {
    const actions = createActions();
    const list = buildRoomInteractables({
      manifest: createTestManifest(),
      lightsOn: {},
      closedCurtains: {},
      openSofaDrawers: { left: false, right: false },
      openTableDrawers: { left: false, right: false },
      sideTableLidOpen: false,
      hasBirdseed: false,
      actions,
    });

    const onFloor = createContext({ playerX: 1.5, playerY: 0, playerZ: 0.2 });
    expect(findBestInteractable(list, onFloor)?.key).not.toBe('cushion:blue-cushion');

    const onCushion = createContext({
      playerX: 1.5,
      playerY: 0.42,
      playerZ: 0.2,
      grounded: true,
    });
    const best = findBestInteractable(list, onCushion);
    expect(best?.key).toBe('cushion:blue-cushion');
    best?.onInteract?.();
    expect(actions.onCushionBounce).toHaveBeenCalledWith('blue-cushion', 'table');
  });
});
