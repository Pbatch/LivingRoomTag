import type { SceneManifest } from '@render/scene-shared';
import { describe, expect, it } from 'vitest';
import {
  computeEffectiveLightsOn,
  isPlayerShutIn,
  normalizeRoomState,
  syncManifestLights,
} from './roomStateUtils';

function makeManifest(lampEnabled: boolean, ceilingEnabled: boolean): SceneManifest {
  return {
    version: 1,
    room: { width: 5, depth: 3, height: 2.4, wallColor: '#ffffff', floorColor: '#c8b69e' },
    items: [
      {
        id: 'floor-lamp',
        name: 'Floor Lamp',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        light: {
          enabled: lampEnabled,
          offset: [0, 1, 0],
          color: '#fff',
          intensity: 4,
        },
      },
      {
        id: 'ceiling-light',
        name: 'Ceiling Light',
        position: [0, 2.3, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        light: {
          enabled: ceilingEnabled,
          offset: [0, 0, 0],
          color: '#fff',
          intensity: 8,
        },
      },
    ],
  };
}

describe('roomStateUtils', () => {
  it('normalizes partial remote room state packets safely', () => {
    const normalized = normalizeRoomState({
      lightsOn: { 'floor-lamp': true },
      closedCurtains: {},
      openSofaDrawers: { left: true, right: false },
    });
    expect(normalized.openSofaDrawers).toEqual({ left: true, right: false });
    expect(normalized.openTableDrawers).toEqual({ left: false, right: false });
    expect(normalized.sideTableLidOpen).toBe(false);
  });

  it('defaults lights ON in lobby, OFF during active match, and forced ON at round-end/finished', () => {
    const manifest = makeManifest(false, true);

    expect(computeEffectiveLightsOn(manifest, {}, 'lobby')).toEqual({
      'floor-lamp': true,
      'ceiling-light': true,
    });
    expect(computeEffectiveLightsOn(manifest, { 'floor-lamp': true }, 'chasing')).toEqual({
      'floor-lamp': true,
      'ceiling-light': false,
    });

    const syncedLobby = syncManifestLights(manifest, {}, 'lobby');
    expect(syncedLobby.items.every((item) => item.light?.enabled === true)).toBe(true);
    // Reference stability when already synced
    expect(syncManifestLights(syncedLobby, {}, 'lobby')).toBe(syncedLobby);

    const syncedChasing = syncManifestLights(syncedLobby, {}, 'chasing');
    expect(syncedChasing.items.every((item) => item.light?.enabled === false)).toBe(true);

    const syncedRoundEnd = syncManifestLights(syncedChasing, {}, 'round-end');
    expect(syncedRoundEnd.items.every((item) => item.light?.enabled === true)).toBe(true);
  });

  it('tracks whether the player is shut inside a closed drawer or the wooden side-table box', () => {
    const drawers = {
      openSofaDrawers: { left: false, right: true },
      openTableDrawers: { left: true, right: false },
      sideTableLidOpen: false,
    };
    expect(isPlayerShutIn(null, drawers)).toBe(false);
    expect(isPlayerShutIn('sofa-left', drawers)).toBe(true);
    expect(isPlayerShutIn('sofa-right', drawers)).toBe(false);
    expect(isPlayerShutIn('table-left', drawers)).toBe(false);
    expect(isPlayerShutIn('table-right', drawers)).toBe(true);
    expect(isPlayerShutIn(null, drawers, true)).toBe(true);
    expect(isPlayerShutIn(null, { ...drawers, sideTableLidOpen: true }, true)).toBe(false);
  });
});
