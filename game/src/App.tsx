import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSceneManifest } from '@render/scene-shared';
import type { DrawerId, InteractTarget } from './components/ChameleonController';
import { ExploreCanvas } from './components/ExploreCanvas';
import { ExploreHud } from './components/ExploreHud';
import type { SharedRoomState } from './multiplayer/types';
import { useMultiplayerRoom } from './multiplayer/useMultiplayerRoom';

/** The Christmas tree starts dark; every other light starts as scene.json sets it. */
const INITIAL_LIGHTS_ON: Record<string, boolean> = { 'christmas-tree': false };

export default function App() {
  const { manifest, setManifest, error } = useSceneManifest('/scene.json');
  const [interactTarget, setInteractTarget] = useState<InteractTarget | null>(null);
  const [insideCompartment, setInsideCompartment] = useState<DrawerId | null>(null);
  // Toggled lights by item id; anything absent uses scene.json's `light.enabled`
  const [lightsOn, setLightsOn] = useState<Record<string, boolean>>(INITIAL_LIGHTS_ON);
  const [closedCurtains, setClosedCurtains] = useState<Record<string, boolean>>({});
  const [openSofaDrawers, setOpenSofaDrawers] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const [openTableDrawers, setOpenTableDrawers] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const [respawnNonce, setRespawnNonce] = useState(0);
  const [cushionBounce, setCushionBounce] = useState<{
    nonce: number;
    cushionId: string | null;
  }>({ nonce: 0, cushionId: null });

  const roomStateRef = useRef<SharedRoomState>({
    lightsOn,
    closedCurtains,
    openSofaDrawers,
    openTableDrawers,
  });
  roomStateRef.current = {
    lightsOn,
    closedCurtains,
    openSofaDrawers,
    openTableDrawers,
  };

  const initialSharedRoomState = useMemo<SharedRoomState>(
    () => ({
      lightsOn: INITIAL_LIGHTS_ON,
      closedCurtains: {},
      openSofaDrawers: { left: false, right: false },
      openTableDrawers: { left: false, right: false },
    }),
    [],
  );

  const handleRemoteRoomState = useCallback((nextState: SharedRoomState) => {
    setLightsOn(nextState.lightsOn ?? INITIAL_LIGHTS_ON);
    setClosedCurtains(nextState.closedCurtains ?? {});
    setOpenSofaDrawers({
      left: Boolean(nextState.openSofaDrawers?.left),
      right: Boolean(nextState.openSofaDrawers?.right),
    });
    setOpenTableDrawers({
      left: Boolean(nextState.openTableDrawers?.left),
      right: Boolean(nextState.openTableDrawers?.right),
    });
  }, []);

  const multiplayer = useMultiplayerRoom({
    initialRoomState: initialSharedRoomState,
    onRemoteRoomState: handleRemoteRoomState,
  });

  // Keep the manifest's item lights synced with the shared on/off state
  const isManifestLoaded = manifest !== null;
  useEffect(() => {
    if (!isManifestLoaded) return;
    setManifest((prev) => {
      if (!prev) return prev;
      const needsUpdate = prev.items.some(
        (item) =>
          item.light && item.id in lightsOn && item.light.enabled !== lightsOn[item.id],
      );
      if (!needsUpdate) return prev;
      return {
        ...prev,
        items: prev.items.map((item) =>
          item.light && item.id in lightsOn && item.light.enabled !== lightsOn[item.id]
            ? { ...item, light: { ...item.light, enabled: lightsOn[item.id] } }
            : item,
        ),
      };
    });
  }, [isManifestLoaded, lightsOn, setManifest]);

  // Effective on/off for every item with a light (for HUD prompts)
  const effectiveLightsOn = useMemo<Record<string, boolean>>(() => {
    const result: Record<string, boolean> = {};
    for (const item of manifest?.items ?? []) {
      if (item.light) result[item.id] = lightsOn[item.id] ?? item.light.enabled;
    }
    return result;
  }, [manifest, lightsOn]);
  const effectiveLightsOnRef = useRef(effectiveLightsOn);
  effectiveLightsOnRef.current = effectiveLightsOn;

  const handleToggleLight = useCallback(
    (itemId: string) => {
      const nextLights = {
        ...roomStateRef.current.lightsOn,
        [itemId]: !effectiveLightsOnRef.current[itemId],
      };
      setLightsOn(nextLights);
      multiplayer.broadcastRoomState({
        ...roomStateRef.current,
        lightsOn: nextLights,
      });
    },
    [multiplayer],
  );

  // The wall switch flips one of the ceiling lights, picked at random
  const handleFlipLightSwitch = useCallback(() => {
    const ceilingLightIds = Object.keys(effectiveLightsOnRef.current).filter((id) =>
      id.startsWith('ceiling-light'),
    );
    if (ceilingLightIds.length === 0) return;
    const pick = ceilingLightIds[Math.floor(Math.random() * ceilingLightIds.length)];
    handleToggleLight(pick);
  }, [handleToggleLight]);

  const handleToggleCurtains = useCallback(
    (openingId: string) => {
      const nextCurtains = {
        ...roomStateRef.current.closedCurtains,
        [openingId]: !roomStateRef.current.closedCurtains[openingId],
      };
      setClosedCurtains(nextCurtains);
      multiplayer.broadcastRoomState({
        ...roomStateRef.current,
        closedCurtains: nextCurtains,
      });
    },
    [multiplayer],
  );

  const handleToggleDrawer = useCallback(
    (drawerId: DrawerId) => {
      if (drawerId === 'sofa-left' || drawerId === 'sofa-right') {
        const side = drawerId === 'sofa-left' ? 'left' : 'right';
        const nextDrawers = {
          ...roomStateRef.current.openSofaDrawers,
          [side]: !roomStateRef.current.openSofaDrawers[side],
        };
        setOpenSofaDrawers(nextDrawers);
        multiplayer.broadcastRoomState({
          ...roomStateRef.current,
          openSofaDrawers: nextDrawers,
        });
      } else {
        const side = drawerId === 'table-left' ? 'left' : 'right';
        const prevTable = roomStateRef.current.openTableDrawers ?? { left: false, right: false };
        const nextDrawers = {
          ...prevTable,
          [side]: !prevTable[side],
        };
        setOpenTableDrawers(nextDrawers);
        multiplayer.broadcastRoomState({
          ...roomStateRef.current,
          openTableDrawers: nextDrawers,
        });
      }
    },
    [multiplayer],
  );

  const isShutIn =
    (insideCompartment === 'sofa-left' && !openSofaDrawers.left) ||
    (insideCompartment === 'sofa-right' && !openSofaDrawers.right) ||
    (insideCompartment === 'table-left' && !openTableDrawers.left) ||
    (insideCompartment === 'table-right' && !openTableDrawers.right);

  const handleRespawn = useCallback(() => {
    setRespawnNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'e' && interactTarget) {
        if (interactTarget.kind === 'light') {
          handleToggleLight(interactTarget.itemId);
        } else if (interactTarget.kind === 'light-switch') {
          handleFlipLightSwitch();
        } else if (interactTarget.kind === 'curtains') {
          handleToggleCurtains(interactTarget.openingId);
        } else if (interactTarget.kind === 'drawer') {
          handleToggleDrawer(interactTarget.drawerId);
        } else if (interactTarget.kind === 'cushion') {
          const { cushionId } = interactTarget;
          setCushionBounce((prev) => ({ nonce: prev.nonce + 1, cushionId }));
        }
      } else if (key === 'r') handleRespawn();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleRespawn,
    handleToggleLight,
    handleFlipLightSwitch,
    handleToggleCurtains,
    handleToggleDrawer,
    interactTarget,
  ]);

  if (error) {
    return <div className="status-screen">Error loading scene: {error}</div>;
  }

  if (!manifest) {
    return <div className="status-screen">Loading living room...</div>;
  }

  return (
    <div className="explorer-shell">
      <ExploreCanvas
        manifest={manifest}
        characterId={multiplayer.characterId}
        playerName={multiplayer.playerName}
        respawnNonce={respawnNonce}
        closedCurtains={closedCurtains}
        openSofaDrawers={openSofaDrawers}
        openTableDrawers={openTableDrawers}
        cushionBounce={cushionBounce}
        remotePeerIds={multiplayer.remotePeerIds}
        remotePosesRef={multiplayer.remotePosesRef}
        onInteractTargetChange={setInteractTarget}
        onCompartmentChange={setInsideCompartment}
        onLocalPoseUpdate={multiplayer.publishLocalPose}
      />
      <ExploreHud
        interactTarget={interactTarget}
        lightsOn={effectiveLightsOn}
        closedCurtains={closedCurtains}
        openSofaDrawers={openSofaDrawers}
        openTableDrawers={openTableDrawers}
        isShutIn={isShutIn}
        multiplayer={multiplayer}
      />
    </div>
  );
}
