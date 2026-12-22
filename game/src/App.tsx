import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSceneManifest } from '@render/scene-shared';
import { GameCanvas } from './components/GameCanvas';
import { GameHud } from './components/GameHud';
import {
  buildRoomInteractables,
  type CushionBounceKind,
  type DrawerId,
  type Interactable,
} from './interactions/interactables';
import type {
  PlayerPosePacket,
  RoomFxEvent,
  SharedRoomState,
  TagCatchClaimPacket,
} from './multiplayer/types';
import { useMultiplayerRoom } from './multiplayer/useMultiplayerRoom';
import { INITIAL_SHARED_ROOM_STATE, useRoomState } from './room/useRoomState';
import type { TagGameState } from './tag/tagGame';
import { INITIAL_TAG_GAME_STATE, useTagMatch } from './tag/useTagMatch';

export default function App() {
  const { manifest, setManifest, error } = useSceneManifest('/scene.json');
  const [activeInteractKey, setActiveInteractKey] = useState<string | null>(null);
  const [insideCompartment, setInsideCompartment] = useState<DrawerId | null>(null);
  const [insideSideTableBox, setInsideSideTableBox] = useState(false);
  const [respawnNonce, setRespawnNonce] = useState(0);
  const [cushionBounce, setCushionBounce] = useState<{
    nonce: number;
    cushionId: string | null;
    kind: CushionBounceKind;
  }>({ nonce: 0, cushionId: null, kind: 'table' });
  const [cushionSquash, setCushionSquash] = useState<{
    nonce: number;
    cushionId: string | null;
  }>({ nonce: 0, cushionId: null });
  /** Local inventory: a scoop of birdseed from the tub, fed to the pigeon for a ride. */
  const [hasBirdseed, setHasBirdseed] = useState(false);
  const [pigeonFlightNonce, setPigeonFlightNonce] = useState(0);
  const [remotePigeonFlight, setRemotePigeonFlight] = useState<{
    nonce: number;
    pickupPos: [number, number, number];
  } | null>(null);

  const localPoseRef = useRef<PlayerPosePacket | null>(null);
  const remoteRoomStateRef = useRef<(nextState: SharedRoomState) => void>(() => {});
  const remoteTagStateRef = useRef<(nextState: TagGameState) => void>(() => {});
  const remoteCatchClaimRef = useRef<(claim: TagCatchClaimPacket, peerId: string) => void>(
    () => {},
  );
  const resetLightsRef = useRef<() => void>(() => {});

  const handleRemoteRoomState = useCallback((nextState: SharedRoomState) => {
    remoteRoomStateRef.current(nextState);
  }, []);
  const handleRemoteTagState = useCallback((nextState: TagGameState) => {
    remoteTagStateRef.current(nextState);
  }, []);
  const handleRemoteCatchClaim = useCallback((claim: TagCatchClaimPacket, peerId: string) => {
    remoteCatchClaimRef.current(claim, peerId);
  }, []);
  const handleRemoteFxEvent = useCallback((event: RoomFxEvent) => {
    if (event.type === 'cushion-bounce') {
      setCushionSquash((prev) => ({ nonce: prev.nonce + 1, cushionId: event.cushionId }));
    } else if (event.type === 'pigeon-flight') {
      setRemotePigeonFlight((prev) => ({
        nonce: (prev?.nonce ?? 0) + 1,
        pickupPos: event.pickupPos,
      }));
    }
  }, []);

  const multiplayer = useMultiplayerRoom({
    initialRoomState: INITIAL_SHARED_ROOM_STATE,
    onRemoteRoomState: handleRemoteRoomState,
    initialTagState: INITIAL_TAG_GAME_STATE,
    onRemoteTagState: handleRemoteTagState,
    onRemoteFxEvent: handleRemoteFxEvent,
    onRemoteCatchClaim: handleRemoteCatchClaim,
  });

  const handleResetLights = useCallback(() => {
    resetLightsRef.current();
  }, []);
  const handleTurnStart = useCallback(() => {
    setHasBirdseed(false);
  }, []);

  const match = useTagMatch({
    multiplayer,
    localPoseRef,
    onResetLights: handleResetLights,
    onTurnStart: handleTurnStart,
  });

  const room = useRoomState({
    manifest,
    setManifest,
    tagPhase: match.tagGame.phase,
    insideCompartment,
    insideSideTableBox,
    broadcastRoomState: multiplayer.broadcastRoomState,
  });

  remoteRoomStateRef.current = room.applyRemoteRoomState;
  remoteTagStateRef.current = match.applyRemoteTagState;
  remoteCatchClaimRef.current = match.handleRemoteCatchClaim;
  resetLightsRef.current = room.resetLights;

  const handleLocalPoseUpdate = useCallback(
    (pose: PlayerPosePacket) => {
      localPoseRef.current = pose;
      multiplayer.publishLocalPose(pose);
    },
    [multiplayer],
  );

  const handleRespawn = useCallback(() => {
    setRespawnNonce((n) => n + 1);
  }, []);

  const handleCushionBounce = useCallback(
    (cushionId: string, kind: CushionBounceKind) => {
      setCushionBounce((prev) => ({ nonce: prev.nonce + 1, cushionId, kind }));
      setCushionSquash((prev) => ({ nonce: prev.nonce + 1, cushionId }));
      multiplayer.broadcastFxEvent({ type: 'cushion-bounce', cushionId });
    },
    [multiplayer],
  );

  const handleScoopBirdseed = useCallback(() => {
    setHasBirdseed(true);
  }, []);

  const handleFeedPigeon = useCallback(() => {
    setHasBirdseed(false);
    setPigeonFlightNonce((n) => n + 1);
    const pose = localPoseRef.current;
    if (pose) {
      multiplayer.broadcastFxEvent({
        type: 'pigeon-flight',
        pickupPos: [pose.x, pose.y, pose.z],
      });
    }
  }, [multiplayer]);

  const {
    roomState,
    effectiveLightsOn,
    toggleLight,
    flipLightSwitch,
    toggleCeilingLights,
    toggleCurtains,
    toggleSideTableLid,
    toggleDrawer,
  } = room;

  const interactables = useMemo<Interactable[]>(() => {
    if (!manifest) return [];
    return buildRoomInteractables({
      manifest,
      lightsOn: effectiveLightsOn,
      closedCurtains: roomState.closedCurtains,
      openSofaDrawers: roomState.openSofaDrawers,
      openTableDrawers: roomState.openTableDrawers,
      sideTableLidOpen: roomState.sideTableLidOpen,
      hasBirdseed,
      actions: {
        onToggleLight: toggleLight,
        onFlipLightSwitch: flipLightSwitch,
        onToggleCurtains: toggleCurtains,
        onToggleDrawer: toggleDrawer,
        onToggleSideTableLid: toggleSideTableLid,
        onCushionBounce: handleCushionBounce,
        onScoopBirdseed: handleScoopBirdseed,
        onFeedPigeon: handleFeedPigeon,
      },
    });
  }, [
    manifest,
    effectiveLightsOn,
    roomState.closedCurtains,
    roomState.openSofaDrawers,
    roomState.openTableDrawers,
    roomState.sideTableLidOpen,
    hasBirdseed,
    toggleLight,
    flipLightSwitch,
    toggleCurtains,
    toggleDrawer,
    toggleSideTableLid,
    handleCushionBounce,
    handleScoopBirdseed,
    handleFeedPigeon,
  ]);

  const activeInteractable = activeInteractKey
    ? (interactables.find((item) => item.key === activeInteractKey) ?? null)
    : null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'e' && activeInteractable?.onInteract) {
        activeInteractable.onInteract();
      } else if (key === 'r' && match.tagGameRef.current.phase === 'lobby') handleRespawn();
      else if (key === 't' && match.tagGameRef.current.phase === 'lobby') toggleCeilingLights();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRespawn, toggleCeilingLights, activeInteractable, match.tagGameRef]);

  if (error) {
    return <div className="status-screen">Error loading scene: {error}</div>;
  }

  if (!manifest || !room.lightsApplied) {
    return <div className="status-screen">Loading living room...</div>;
  }

  return (
    <div className="explorer-shell">
      <GameCanvas
        manifest={manifest}
        characterId={multiplayer.characterId}
        playerName={multiplayer.playerName}
        respawnNonce={respawnNonce}
        teleportTarget={match.teleportTarget}
        movementLocked={match.movementLocked}
        freezeFrame={match.freezeFrame}
        tagPhase={match.tagGame.phase}
        localRole={match.localRole}
        localPoseRef={localPoseRef}
        replayNonce={match.replayNonce}
        onReplayPlayingChange={match.setReplayPlaying}
        isShutIn={room.isShutIn}
        tagTargetPeerId={match.tagTargetPeerId}
        hideRemoteNameTags={match.hideRemoteNameTags}
        onCatchHider={match.handleCatchHider}
        botConfig={match.botConfig}
        roomState={roomState}
        cushionBounce={cushionBounce}
        cushionSquash={cushionSquash}
        pigeonFlightNonce={pigeonFlightNonce}
        remotePigeonFlight={remotePigeonFlight}
        interactables={interactables}
        remotePeerIds={match.remotePeerIds}
        remotePosesRef={match.remotePosesRef}
        onInteractKeyChange={setActiveInteractKey}
        onCompartmentChange={setInsideCompartment}
        onSideTableBoxChange={setInsideSideTableBox}
        onLocalPoseUpdate={handleLocalPoseUpdate}
      />
      <GameHud
        interactPrompt={activeInteractable?.prompt ?? null}
        isShutIn={room.isShutIn}
        hasBirdseed={hasBirdseed}
        multiplayer={multiplayer}
        tagHud={match.tagHud}
        botMode={match.botMode}
        onStartBotMode={match.startBotMode}
        onExitBotMode={match.exitBotMode}
      />
    </div>
  );
}
