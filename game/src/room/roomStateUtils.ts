import type { SceneManifest } from '@render/scene-shared';
import type { DrawerId } from '../interactions/interactables';
import type { SharedRoomState } from '../multiplayer/types';
import type { TagPhase } from '../tag/tagGame';

/**
 * Toggled lights by item id. Anything absent uses the phase default:
 * ON in the single-player lobby (before a match starts), OFF during an active match.
 */
export const INITIAL_LIGHTS_ON: Record<string, boolean> = {};

export const INITIAL_SHARED_ROOM_STATE: SharedRoomState = {
  lightsOn: INITIAL_LIGHTS_ON,
  closedCurtains: {},
  openSofaDrawers: { left: false, right: false },
  openTableDrawers: { left: false, right: false },
  sideTableLidOpen: false,
};

export interface NormalizedRoomState {
  lightsOn: Record<string, boolean>;
  closedCurtains: Record<string, boolean>;
  openSofaDrawers: { left: boolean; right: boolean };
  openTableDrawers: { left: boolean; right: boolean };
  sideTableLidOpen: boolean;
}

export function normalizeRoomState(nextState: SharedRoomState): NormalizedRoomState {
  return {
    lightsOn: nextState.lightsOn ?? INITIAL_LIGHTS_ON,
    closedCurtains: nextState.closedCurtains ?? {},
    openSofaDrawers: {
      left: Boolean(nextState.openSofaDrawers?.left),
      right: Boolean(nextState.openSofaDrawers?.right),
    },
    openTableDrawers: {
      left: Boolean(nextState.openTableDrawers?.left),
      right: Boolean(nextState.openTableDrawers?.right),
    },
    sideTableLidOpen: Boolean(nextState.sideTableLidOpen),
  };
}

export function computeEffectiveLightsOn(
  manifest: SceneManifest | null,
  lightsOn: Record<string, boolean>,
  tagPhase: TagPhase,
): Record<string, boolean> {
  const defaultLightOn = tagPhase === 'lobby';
  const result: Record<string, boolean> = {};
  for (const item of manifest?.items ?? []) {
    if (item.light) result[item.id] = lightsOn[item.id] ?? defaultLightOn;
  }
  return result;
}

export function syncManifestLights(
  manifest: SceneManifest,
  lightsOn: Record<string, boolean>,
  tagPhase: TagPhase,
): SceneManifest {
  const defaultLightOn = tagPhase === 'lobby';
  const forceAllLightsOn = tagPhase === 'round-end' || tagPhase === 'finished';
  const isOn = (id: string) => forceAllLightsOn || (lightsOn[id] ?? defaultLightOn);
  const needsUpdate = manifest.items.some(
    (item) => item.light && item.light.enabled !== isOn(item.id),
  );
  if (!needsUpdate) return manifest;
  return {
    ...manifest,
    items: manifest.items.map((item) =>
      item.light && item.light.enabled !== isOn(item.id)
        ? { ...item, light: { ...item.light, enabled: isOn(item.id) } }
        : item,
    ),
  };
}

export function isPlayerShutIn(
  insideCompartment: DrawerId | null,
  roomState: Pick<NormalizedRoomState, 'openSofaDrawers' | 'openTableDrawers' | 'sideTableLidOpen'>,
  insideSideTableBox = false,
): boolean {
  if (insideSideTableBox && !roomState.sideTableLidOpen) return true;
  return (
    (insideCompartment === 'sofa-left' && !roomState.openSofaDrawers.left) ||
    (insideCompartment === 'sofa-right' && !roomState.openSofaDrawers.right) ||
    (insideCompartment === 'table-left' && !roomState.openTableDrawers.left) ||
    (insideCompartment === 'table-right' && !roomState.openTableDrawers.right)
  );
}
