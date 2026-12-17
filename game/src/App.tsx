import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSceneManifest } from '@render/scene-shared';
import type { DrawerId, InteractTarget } from './components/ChameleonController';
import { ExploreCanvas } from './components/ExploreCanvas';
import { ExploreHud } from './components/ExploreHud';
import type { PlayableCharacterId } from './components/PlantCharacter';
import type { SharedRoomState } from './multiplayer/types';
import { useMultiplayerRoom } from './multiplayer/useMultiplayerRoom';

export default function App() {
  const { manifest, setManifest, error } = useSceneManifest('/scene.json');
  const [characterId, setCharacterId] = useState<PlayableCharacterId>('mint');
  const [isCrouching, setIsCrouching] = useState(false);
  const [interactTarget, setInteractTarget] = useState<InteractTarget | null>(null);
  const [christmasTreeLightsOn, setChristmasTreeLightsOn] = useState(false);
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

  const roomStateRef = useRef<SharedRoomState>({
    christmasTreeLightsOn,
    closedCurtains,
    openSofaDrawers,
    openTableDrawers,
  });
  roomStateRef.current = {
    christmasTreeLightsOn,
    closedCurtains,
    openSofaDrawers,
    openTableDrawers,
  };

  const initialSharedRoomState = useMemo<SharedRoomState>(
    () => ({
      christmasTreeLightsOn: false,
      closedCurtains: {},
      openSofaDrawers: { left: false, right: false },
      openTableDrawers: { left: false, right: false },
    }),
    [],
  );

  const handleRemoteRoomState = useCallback((nextState: SharedRoomState) => {
    setChristmasTreeLightsOn(Boolean(nextState.christmasTreeLightsOn));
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

  // Keep manifest's Christmas tree light synced with shared room state
  const isManifestLoaded = manifest !== null;
  useEffect(() => {
    if (!isManifestLoaded) return;
    setManifest((prev) => {
      if (!prev) return prev;
      const tree = prev.items.find((item) => item.id === 'christmas-tree');
      if (!tree?.light || tree.light.enabled === christmasTreeLightsOn) {
        return prev;
      }
      return {
        ...prev,
        items: prev.items.map((item) =>
          item.id === 'christmas-tree' && item.light
            ? { ...item, light: { ...item.light, enabled: christmasTreeLightsOn } }
            : item,
        ),
      };
    });
  }, [isManifestLoaded, christmasTreeLightsOn, setManifest]);

  const handleToggleChristmasTreeLights = useCallback(() => {
    const nextEnabled = !roomStateRef.current.christmasTreeLightsOn;
    setChristmasTreeLightsOn(nextEnabled);
    multiplayer.broadcastRoomState({
      ...roomStateRef.current,
      christmasTreeLightsOn: nextEnabled,
    });
  }, [multiplayer]);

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

  const handleToggleCrouch = useCallback(() => {
    setIsCrouching((prev) => !prev);
  }, []);

  const handleRespawn = useCallback(() => {
    setIsCrouching(false);
    setRespawnNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === '1') setCharacterId('mint');
      else if (key === '2') setCharacterId('pink');
      else if (e.code === 'Tab') {
        e.preventDefault();
        setCharacterId((prev) => (prev === 'mint' ? 'pink' : 'mint'));
      } else if (key === 'e' && interactTarget) {
        if (interactTarget.kind === 'christmas-tree') {
          handleToggleChristmasTreeLights();
        } else if (interactTarget.kind === 'curtains') {
          handleToggleCurtains(interactTarget.openingId);
        } else if (interactTarget.kind === 'drawer') {
          handleToggleDrawer(interactTarget.drawerId);
        }
      } else if (key === 'c') handleToggleCrouch();
      else if (key === 'r') handleRespawn();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleRespawn,
    handleToggleCrouch,
    handleToggleChristmasTreeLights,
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
        characterId={characterId}
        playerName={multiplayer.playerName}
        isCrouching={isCrouching}
        respawnNonce={respawnNonce}
        closedCurtains={closedCurtains}
        openSofaDrawers={openSofaDrawers}
        openTableDrawers={openTableDrawers}
        remotePeerIds={multiplayer.remotePeerIds}
        remotePosesRef={multiplayer.remotePosesRef}
        onInteractTargetChange={setInteractTarget}
        onLocalPoseUpdate={multiplayer.publishLocalPose}
      />
      <ExploreHud
        interactTarget={interactTarget}
        christmasTreeLightsOn={christmasTreeLightsOn}
        closedCurtains={closedCurtains}
        openSofaDrawers={openSofaDrawers}
        openTableDrawers={openTableDrawers}
        multiplayer={multiplayer}
      />
    </div>
  );
}
