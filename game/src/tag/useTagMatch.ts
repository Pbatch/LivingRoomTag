import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BotCanvasConfig } from '../components/GameCanvas';
import type { TagHudInfo } from '../components/GameHud';
import { defaultNameForCharacter, otherCharacterId } from '../components/PlantCharacter';
import { BOT_PEER_ID, LOCAL_SOLO_PEER_ID } from '../components/TagBot';
import type {
  PlayerPosePacket,
  RemotePlayerLiveState,
  TagCatchClaimPacket,
} from '../multiplayer/types';
import type { MultiplayerController } from '../multiplayer/useMultiplayerRoom';
import {
  computeLiveTimes,
  createLobbyTagState,
  createMatchStartState,
  createRoleSwapState,
  createRoundEndState,
  HIDE_DURATION_SECONDS,
  ROUND_END_DURATION_SECONDS,
  type SpawnPoint,
  type TagGameState,
  type TagRole,
  TOTAL_POOL_SECONDS,
} from './tagGame';

export const INITIAL_TAG_GAME_STATE: TagGameState = createLobbyTagState();

export interface UseTagMatchOptions {
  multiplayer: MultiplayerController;
  localPoseRef: React.RefObject<PlayerPosePacket | null>;
  onResetLights: () => void;
  onTurnStart: () => void;
}

export interface TagMatchController {
  tagGame: TagGameState;
  tagGameRef: React.RefObject<TagGameState>;
  botMode: boolean;
  localRole: TagRole | null;
  teleportTarget: { nonce: number; spawn: SpawnPoint } | null;
  freezeFrame: boolean;
  movementLocked: boolean;
  tagTargetPeerId: string | null;
  hideRemoteNameTags: boolean;
  replayNonce: number;
  setReplayPlaying: (playing: boolean) => void;
  botConfig: BotCanvasConfig | null;
  remotePeerIds: string[];
  remotePosesRef: React.RefObject<Map<string, RemotePlayerLiveState>>;
  tagHud: TagHudInfo;
  applyRemoteTagState: (nextState: TagGameState) => void;
  handleRemoteCatchClaim: (claim: TagCatchClaimPacket, senderPeerId: string) => void;
  handleCatchHider: () => void;
  startBotMode: () => void;
  exitBotMode: () => void;
}

export function useTagMatch({
  multiplayer,
  localPoseRef,
  onResetLights,
  onTurnStart,
}: UseTagMatchOptions): TagMatchController {
  const [tagGame, setTagGame] = useState<TagGameState>(createLobbyTagState);
  const [phaseStartedAt, setPhaseStartedAt] = useState(() => performance.now());
  const [botMode, setBotMode] = useState(false);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayNonce, setReplayNonce] = useState(0);

  const botPosesRef = useRef<Map<string, RemotePlayerLiveState>>(new Map());
  const tagGameRef = useRef<TagGameState>(tagGame);
  tagGameRef.current = tagGame;
  const phaseStartedAtRef = useRef<number>(performance.now());
  const lastTurnNonceRef = useRef<number>(0);

  const onResetLightsRef = useRef(onResetLights);
  onResetLightsRef.current = onResetLights;
  const onTurnStartRef = useRef(onTurnStart);
  onTurnStartRef.current = onTurnStart;

  const applyRemoteTagState = useCallback((nextState: TagGameState) => {
    const prev = tagGameRef.current;
    // Ignore stale replays from earlier matches/turns
    if (nextState.matchId < prev.matchId) return;
    if (nextState.matchId === prev.matchId && nextState.turnNonce < prev.turnNonce) return;
    if (
      nextState.matchId === prev.matchId &&
      nextState.turnNonce === prev.turnNonce &&
      nextState.phase === prev.phase
    ) {
      return;
    }

    const now = performance.now();
    phaseStartedAtRef.current = now;
    if (nextState.turnNonce !== lastTurnNonceRef.current) {
      lastTurnNonceRef.current = nextState.turnNonce;
      onTurnStartRef.current();
    }
    tagGameRef.current = nextState;
    setTagGame(nextState);
    setPhaseStartedAt(now);
  }, []);

  const commitLocalTagState = useCallback(
    (nextState: TagGameState) => {
      const now = performance.now();
      phaseStartedAtRef.current = now;
      if (nextState.turnNonce !== lastTurnNonceRef.current) {
        lastTurnNonceRef.current = nextState.turnNonce;
        onTurnStartRef.current();
      }
      tagGameRef.current = nextState;
      setTagGame(nextState);
      setPhaseStartedAt(now);
      if (!botMode) {
        multiplayer.broadcastTagState(nextState);
      }
    },
    [botMode, multiplayer],
  );

  // If the user creates or joins an online room, exit bot mode automatically
  useEffect(() => {
    if (multiplayer.roomCode && botMode) {
      botPosesRef.current.clear();
      setBotMode(false);
    }
  }, [multiplayer.roomCode, botMode]);

  const selfPeerId = botMode ? LOCAL_SOLO_PEER_ID : multiplayer.selfPeerId;
  const opponentPeerId = botMode ? BOT_PEER_ID : (multiplayer.remotePeerIds[0] ?? null);
  const isHost = botMode ? true : multiplayer.isHost;
  const remotePeerIds = useMemo(
    () => (botMode ? [BOT_PEER_ID] : multiplayer.remotePeerIds),
    [botMode, multiplayer.remotePeerIds],
  );
  const remotePosesRef = botMode ? botPosesRef : multiplayer.remotePosesRef;

  // Auto-start a match when 2 players (or player + bot) are ready; reset to lobby otherwise
  useEffect(() => {
    if (!opponentPeerId) {
      if (tagGameRef.current.phase !== 'lobby') {
        const lobby = createLobbyTagState();
        tagGameRef.current = lobby;
        lastTurnNonceRef.current = 0;
        setTagGame(lobby);
        onResetLightsRef.current();
      }
      return;
    }

    if (isHost && selfPeerId && tagGameRef.current.phase === 'lobby') {
      const next = createMatchStartState(tagGameRef.current, selfPeerId, opponentPeerId);
      onResetLightsRef.current();
      commitLocalTagState(next);
    }
  }, [opponentPeerId, isHost, selfPeerId, commitLocalTagState]);

  // Host-only phase transition timer (hiding -> chasing -> finished / role swap) without
  // re-rendering App on every tick; the HUD owns its own 10 Hz clock display.
  useEffect(() => {
    if (
      !isHost ||
      (tagGame.phase !== 'hiding' && tagGame.phase !== 'chasing' && tagGame.phase !== 'round-end')
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      const now = performance.now();
      const current = tagGameRef.current;
      const elapsedSec = (now - phaseStartedAtRef.current) / 1000;

      if (current.phase === 'hiding' && elapsedSec >= HIDE_DURATION_SECONDS) {
        commitLocalTagState({ ...current, phase: 'chasing' });
      } else if (current.phase === 'chasing') {
        const { chaserTime } = computeLiveTimes(current, elapsedSec);
        if (chaserTime <= 0 && current.chaserPeerId && current.hiderPeerId) {
          commitLocalTagState({
            ...current,
            phase: 'finished',
            baseTimes: {
              [current.chaserPeerId]: 0,
              [current.hiderPeerId]: TOTAL_POOL_SECONDS,
            },
            winnerPeerId: current.hiderPeerId,
          });
        }
      } else if (current.phase === 'round-end' && elapsedSec >= ROUND_END_DURATION_SECONDS) {
        const swapped = createRoleSwapState(current);
        onResetLightsRef.current();
        commitLocalTagState(swapped);
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [tagGame.phase, isHost, commitLocalTagState]);

  const triggerRoundCatch = useCallback(
    (expectedChaserPeerId: string | null) => {
      const current = tagGameRef.current;
      if (current.phase !== 'chasing' || !expectedChaserPeerId) return;
      if (current.chaserPeerId !== expectedChaserPeerId) return;
      const elapsedSec = (performance.now() - phaseStartedAtRef.current) / 1000;
      const { chaserTime, hiderTime } = computeLiveTimes(current, elapsedSec);
      if (chaserTime <= 0) return;

      const roundEnd = createRoundEndState(current, chaserTime, hiderTime);
      commitLocalTagState(roundEnd);
    },
    [commitLocalTagState],
  );

  const handleCatchHider = useCallback(() => {
    const current = tagGameRef.current;
    if (current.phase !== 'chasing' || !selfPeerId || current.chaserPeerId !== selfPeerId) {
      return;
    }
    if (isHost) {
      triggerRoundCatch(selfPeerId);
    } else {
      // Defer to the host so baseTimes are snapshotted authoritatively on one clock
      multiplayer.sendCatchClaim({ turnNonce: current.turnNonce });
    }
  }, [isHost, multiplayer, selfPeerId, triggerRoundCatch]);

  const handleRemoteCatchClaim = useCallback(
    (claim: TagCatchClaimPacket, senderPeerId: string) => {
      if (!isHost || botMode) return;
      const current = tagGameRef.current;
      if (current.turnNonce !== claim.turnNonce) return;
      triggerRoundCatch(senderPeerId);
    },
    [isHost, botMode, triggerRoundCatch],
  );

  const handleBotCatchPlayer = useCallback(() => {
    triggerRoundCatch(BOT_PEER_ID);
  }, [triggerRoundCatch]);

  const handlePlayAgain = useCallback(() => {
    if (!selfPeerId || !opponentPeerId) return;
    const next = createMatchStartState(tagGameRef.current, selfPeerId, opponentPeerId);
    onResetLightsRef.current();
    commitLocalTagState(next);
  }, [selfPeerId, opponentPeerId, commitLocalTagState]);

  const startBotMode = useCallback(() => {
    if (multiplayer.roomCode) multiplayer.leaveRoom();
    botPosesRef.current.clear();
    const lobby = createLobbyTagState();
    tagGameRef.current = lobby;
    lastTurnNonceRef.current = 0;
    setTagGame(lobby);
    setBotMode(true);
  }, [multiplayer]);

  const exitBotMode = useCallback(() => {
    botPosesRef.current.clear();
    setBotMode(false);
  }, []);

  const handleWatchReplay = useCallback(() => {
    setReplayNonce((n) => n + 1);
  }, []);

  const localRole: TagRole | null =
    selfPeerId && tagGame.phase !== 'lobby'
      ? tagGame.chaserPeerId === selfPeerId
        ? 'chaser'
        : tagGame.hiderPeerId === selfPeerId
          ? 'hider'
          : null
      : null;

  const botRole: TagRole | null =
    botMode && tagGame.phase !== 'lobby'
      ? tagGame.chaserPeerId === BOT_PEER_ID
        ? 'chaser'
        : tagGame.hiderPeerId === BOT_PEER_ID
          ? 'hider'
          : null
      : null;

  const localSpawn = selfPeerId ? (tagGame.spawns[selfPeerId] ?? null) : null;
  const localSpawnX = localSpawn?.x;
  const localSpawnY = localSpawn?.y;
  const localSpawnZ = localSpawn?.z;
  const localSpawnYaw = localSpawn?.yaw;
  const botSpawn = botMode ? (tagGame.spawns[BOT_PEER_ID] ?? null) : null;
  const teleportTarget = useMemo(
    () =>
      tagGame.turnNonce > 0 &&
      localSpawnX !== undefined &&
      localSpawnY !== undefined &&
      localSpawnZ !== undefined &&
      localSpawnYaw !== undefined
        ? {
            nonce: tagGame.turnNonce,
            spawn: { x: localSpawnX, y: localSpawnY, z: localSpawnZ, yaw: localSpawnYaw },
          }
        : null,
    [tagGame.turnNonce, localSpawnX, localSpawnY, localSpawnZ, localSpawnYaw],
  );

  const opponentCharacterId = otherCharacterId(multiplayer.characterId);
  const botConfig = useMemo<BotCanvasConfig | null>(() => {
    if (!botMode) return null;
    return {
      characterId: opponentCharacterId,
      phase: tagGame.phase,
      turnNonce: tagGame.turnNonce,
      botRole,
      botSpawn,
      playerSpawn: localSpawn,
      localPoseRef,
      onCatchPlayer: handleBotCatchPlayer,
    };
  }, [
    botMode,
    opponentCharacterId,
    tagGame.phase,
    tagGame.turnNonce,
    botRole,
    botSpawn,
    localSpawn,
    localPoseRef,
    handleBotCatchPlayer,
  ]);

  const freezeFrame = tagGame.phase === 'round-end' || tagGame.phase === 'finished';
  const movementLocked = (tagGame.phase === 'hiding' && localRole === 'chaser') || freezeFrame;
  const tagTargetPeerId =
    tagGame.phase === 'chasing' && localRole === 'chaser' ? tagGame.hiderPeerId : null;
  const hideRemoteNameTags = tagGame.phase === 'hiding' || tagGame.phase === 'chasing';

  const opponentName = botMode
    ? defaultNameForCharacter(opponentCharacterId)
    : (opponentPeerId && remotePosesRef.current.get(opponentPeerId)?.name.trim()) ||
      defaultNameForCharacter(opponentCharacterId);
  const chaserName = tagGame.chaserPeerId === selfPeerId ? multiplayer.playerName : opponentName;
  const hiderName = tagGame.hiderPeerId === selfPeerId ? multiplayer.playerName : opponentName;
  const winnerName = tagGame.winnerPeerId === selfPeerId ? multiplayer.playerName : opponentName;

  const tagHud: TagHudInfo = {
    tagGame,
    phaseStartedAt,
    localRole,
    chaserName,
    hiderName,
    winnerName,
    localWon: Boolean(tagGame.winnerPeerId && tagGame.winnerPeerId === selfPeerId),
    replayPlaying,
    onPlayAgain: handlePlayAgain,
    onWatchReplay: handleWatchReplay,
  };

  return {
    tagGame,
    tagGameRef,
    botMode,
    localRole,
    teleportTarget,
    freezeFrame,
    movementLocked,
    tagTargetPeerId,
    hideRemoteNameTags,
    replayNonce,
    setReplayPlaying,
    botConfig,
    remotePeerIds,
    remotePosesRef,
    tagHud,
    applyRemoteTagState,
    handleRemoteCatchClaim,
    handleCatchHider,
    startBotMode,
    exitBotMode,
  };
}
