import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SceneManifest } from '@render/scene-shared';
import type { DrawerId } from '../interactions/interactables';
import type { SharedRoomState } from '../multiplayer/types';
import type { TagPhase } from '../tag/tagGame';
import {
  computeEffectiveLightsOn,
  INITIAL_LIGHTS_ON,
  isPlayerShutIn,
  type NormalizedRoomState,
  normalizeRoomState,
  syncManifestLights,
} from './roomStateUtils';

export {
  INITIAL_SHARED_ROOM_STATE,
  type NormalizedRoomState,
} from './roomStateUtils';

export interface UseRoomStateOptions {
  manifest: SceneManifest | null;
  setManifest: React.Dispatch<React.SetStateAction<SceneManifest | null>>;
  tagPhase: TagPhase;
  insideCompartment: DrawerId | null;
  insideSideTableBox?: boolean;
  broadcastRoomState: (nextState: SharedRoomState) => void;
}

export interface RoomStateController {
  roomState: NormalizedRoomState;
  effectiveLightsOn: Record<string, boolean>;
  lightsApplied: boolean;
  isShutIn: boolean;
  applyRemoteRoomState: (nextState: SharedRoomState) => void;
  toggleLight: (itemId: string) => void;
  flipLightSwitch: () => void;
  toggleCeilingLights: () => void;
  toggleCurtains: (openingId: string) => void;
  toggleSideTableLid: () => void;
  toggleDrawer: (drawerId: DrawerId) => void;
  resetLights: () => void;
}

export function useRoomState({
  manifest,
  setManifest,
  tagPhase,
  insideCompartment,
  insideSideTableBox = false,
  broadcastRoomState,
}: UseRoomStateOptions): RoomStateController {
  const [roomState, setRoomState] = useState<NormalizedRoomState>({
    lightsOn: INITIAL_LIGHTS_ON,
    closedCurtains: {},
    openSofaDrawers: { left: false, right: false },
    openTableDrawers: { left: false, right: false },
    sideTableLidOpen: false,
  });

  const roomStateRef = useRef<NormalizedRoomState>(roomState);
  roomStateRef.current = roomState;

  const commitRoomPatch = useCallback(
    (patch: Partial<NormalizedRoomState>) => {
      const next: NormalizedRoomState = { ...roomStateRef.current, ...patch };
      roomStateRef.current = next;
      setRoomState(next);
      broadcastRoomState(next);
    },
    [broadcastRoomState],
  );

  const applyRemoteRoomState = useCallback((nextState: SharedRoomState) => {
    const normalized = normalizeRoomState(nextState);
    roomStateRef.current = normalized;
    setRoomState(normalized);
  }, []);

  // Keep the manifest's item lights synced with the shared on/off state.
  // Lights default ON in the single-player lobby (no match active), OFF during a match,
  // and all forced ON during the end-of-round freeze-frame.
  const isManifestLoaded = manifest !== null;
  const defaultLightOn = tagPhase === 'lobby';
  const { lightsOn } = roomState;

  useEffect(() => {
    if (!isManifestLoaded) return;
    setManifest((prev) => (prev ? syncManifestLights(prev, lightsOn, tagPhase) : prev));
  }, [isManifestLoaded, lightsOn, tagPhase, setManifest]);

  // Hold the loading screen until the manifest's lights first match the initial state, so the
  // room never flashes half-lit for a frame (scene.json has the lamps off and ceiling lights on)
  const lightsAppliedRef = useRef(false);
  if (
    !lightsAppliedRef.current &&
    manifest?.items.every(
      (item) => !item.light || item.light.enabled === (lightsOn[item.id] ?? defaultLightOn),
    )
  ) {
    lightsAppliedRef.current = true;
  }

  // Effective on/off for every item with a light (for HUD prompts)
  const effectiveLightsOn = useMemo<Record<string, boolean>>(
    () => computeEffectiveLightsOn(manifest, lightsOn, tagPhase),
    [manifest, lightsOn, tagPhase],
  );
  const effectiveLightsOnRef = useRef(effectiveLightsOn);
  effectiveLightsOnRef.current = effectiveLightsOn;

  const toggleLight = useCallback(
    (itemId: string) => {
      commitRoomPatch({
        lightsOn: {
          ...roomStateRef.current.lightsOn,
          [itemId]: !effectiveLightsOnRef.current[itemId],
        },
      });
    },
    [commitRoomPatch],
  );

  // The wall switch flips one of the ceiling lights, picked at random
  const flipLightSwitch = useCallback(() => {
    const ceilingLightIds = Object.keys(effectiveLightsOnRef.current).filter((id) =>
      id.startsWith('ceiling-light'),
    );
    if (ceilingLightIds.length === 0) return;
    const pick = ceilingLightIds[Math.floor(Math.random() * ceilingLightIds.length)];
    toggleLight(pick);
  }, [toggleLight]);

  // T (testing shortcut): every ceiling light on, or all off again if they already are
  const toggleCeilingLights = useCallback(() => {
    const ceilingLightIds = Object.keys(effectiveLightsOnRef.current).filter((id) =>
      id.startsWith('ceiling-light'),
    );
    if (ceilingLightIds.length === 0) return;
    const turnOn = ceilingLightIds.some((id) => !effectiveLightsOnRef.current[id]);
    const nextLights = { ...roomStateRef.current.lightsOn };
    for (const id of ceilingLightIds) nextLights[id] = turnOn;
    commitRoomPatch({ lightsOn: nextLights });
  }, [commitRoomPatch]);

  const toggleCurtains = useCallback(
    (openingId: string) => {
      commitRoomPatch({
        closedCurtains: {
          ...roomStateRef.current.closedCurtains,
          [openingId]: !roomStateRef.current.closedCurtains[openingId],
        },
      });
    },
    [commitRoomPatch],
  );

  const toggleSideTableLid = useCallback(() => {
    commitRoomPatch({ sideTableLidOpen: !roomStateRef.current.sideTableLidOpen });
  }, [commitRoomPatch]);

  const toggleDrawer = useCallback(
    (drawerId: DrawerId) => {
      if (drawerId === 'sofa-left' || drawerId === 'sofa-right') {
        const side = drawerId === 'sofa-left' ? 'left' : 'right';
        commitRoomPatch({
          openSofaDrawers: {
            ...roomStateRef.current.openSofaDrawers,
            [side]: !roomStateRef.current.openSofaDrawers[side],
          },
        });
      } else {
        const side = drawerId === 'table-left' ? 'left' : 'right';
        commitRoomPatch({
          openTableDrawers: {
            ...roomStateRef.current.openTableDrawers,
            [side]: !roomStateRef.current.openTableDrawers[side],
          },
        });
      }
    },
    [commitRoomPatch],
  );

  // Clears light overrides so every light reverts to the current phase default
  // (ON in the single-player lobby, OFF during a match).
  const resetLights = useCallback(() => {
    commitRoomPatch({ lightsOn: INITIAL_LIGHTS_ON });
  }, [commitRoomPatch]);

  const isShutIn = isPlayerShutIn(insideCompartment, roomState, insideSideTableBox);

  return {
    roomState,
    effectiveLightsOn,
    lightsApplied: lightsAppliedRef.current,
    isShutIn,
    applyRemoteRoomState,
    toggleLight,
    flipLightSwitch,
    toggleCeilingLights,
    toggleCurtains,
    toggleSideTableLid,
    toggleDrawer,
    resetLights,
  };
}
