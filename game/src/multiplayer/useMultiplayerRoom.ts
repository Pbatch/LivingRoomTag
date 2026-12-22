import { useCallback, useEffect, useRef, useState } from 'react';
import {
  joinRoom,
  type MessageAction,
  type Room,
  type SharedState,
} from 'trystero';
import {
  defaultNameForCharacter,
  type PlayableCharacterId,
} from '../components/PlantCharacter';
import type { TagGameState } from '../tag/tagGame';
import {
  hasDiscreteStateChange,
  hasSignificantPoseChange,
  rankAdmittedPeers,
} from './roomSync';
import {
  buildInviteUrl,
  clearSavedPlayerName,
  generateRoomCode,
  getRoomCodeFromUrl,
  loadSavedPlayerName,
  normalizeRoomCode,
  savePlayerName,
  setRoomCodeInUrl,
} from './roomUrl';
import { TURN_CONFIG, TURN_CONFIGURED } from './turnConfig';
import type {
  MultiplayerStatus,
  PlayerPosePacket,
  RemotePlayerLiveState,
  RoomFxEvent,
  SharedRoomState,
  TagCatchClaimPacket,
} from './types';

const APP_ID = 'render-living-room-explorer-v2';
export const MAX_PLAYERS = 2;
const POSE_SEND_INTERVAL_MS = 50; // 20 Hz while moving
const POSE_HEARTBEAT_MS = 1000; // 1 Hz while idle

/** Sent to each new peer so everyone agrees who joined first (no shared clock needed). */
interface HelloPacket {
  msInRoom: number;
  characterId: PlayableCharacterId;
}

const CHARACTER_IDS: readonly PlayableCharacterId[] = ['mint', 'pink'];

function randomCharacterId(): PlayableCharacterId {
  return CHARACTER_IDS[Math.floor(Math.random() * CHARACTER_IDS.length)];
}

export interface UseMultiplayerRoomOptions {
  initialRoomState: SharedRoomState;
  onRemoteRoomState: (nextState: SharedRoomState) => void;
  initialTagState: TagGameState;
  onRemoteTagState: (nextState: TagGameState) => void;
  onRemoteFxEvent?: (event: RoomFxEvent) => void;
  onRemoteCatchClaim?: (claim: TagCatchClaimPacket, peerId: string) => void;
}

export interface MultiplayerController {
  roomCode: string | null;
  inviteUrl: string | null;
  status: MultiplayerStatus;
  errorMessage: string | null;
  playerName: string;
  /** Random for the first player in a room; the second player gets the other character. */
  characterId: PlayableCharacterId;
  selfPeerId: string | null;
  /** True for the earliest-arriving admitted player in the room (authoritative for match start/timers). */
  isHost: boolean;
  remotePeerIds: string[];
  remotePosesRef: React.RefObject<Map<string, RemotePlayerLiveState>>;
  setPlayerName: (name: string) => void;
  createRoom: () => string;
  joinRoomByCode: (rawCodeOrUrl: string) => boolean;
  leaveRoom: () => void;
  publishLocalPose: (pose: PlayerPosePacket) => void;
  broadcastRoomState: (nextState: SharedRoomState) => void;
  broadcastTagState: (nextState: TagGameState) => void;
  broadcastFxEvent: (event: RoomFxEvent) => void;
  sendCatchClaim: (claim: TagCatchClaimPacket) => void;
}

export function useMultiplayerRoom({
  initialRoomState,
  onRemoteRoomState,
  initialTagState,
  onRemoteTagState,
  onRemoteFxEvent,
  onRemoteCatchClaim,
}: UseMultiplayerRoomOptions): MultiplayerController {
  const [roomCode, setRoomCode] = useState<string | null>(() => getRoomCodeFromUrl());
  const [status, setStatus] = useState<MultiplayerStatus>(() =>
    getRoomCodeFromUrl() ? 'connecting' : 'offline',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [customPlayerName, setCustomPlayerName] = useState<string | null>(() =>
    loadSavedPlayerName(),
  );
  const customPlayerNameRef = useRef(customPlayerName);
  customPlayerNameRef.current = customPlayerName;
  const [remotePeerIds, setRemotePeerIds] = useState<string[]>([]);
  const [selfPeerId, setSelfPeerId] = useState<string | null>(null);
  const [isHost, setIsHost] = useState(false);
  const [characterId, setCharacterId] = useState<PlayableCharacterId>(randomCharacterId);
  const characterIdRef = useRef(characterId);
  characterIdRef.current = characterId;
  const playerName = customPlayerName ?? defaultNameForCharacter(characterId);

  const remotePosesRef = useRef<Map<string, RemotePlayerLiveState>>(new Map());
  const admittedPeerIdsRef = useRef<string[]>([]);
  const roomRef = useRef<Room | null>(null);
  const poseActionRef = useRef<MessageAction<PlayerPosePacket> | null>(null);
  const fxActionRef = useRef<MessageAction<RoomFxEvent> | null>(null);
  const catchActionRef = useRef<MessageAction<TagCatchClaimPacket> | null>(null);
  const sharedStateRef = useRef<SharedState<SharedRoomState> | null>(null);
  const tagStateRef = useRef<SharedState<TagGameState> | null>(null);
  const selfPeerIdRef = useRef<string | null>(null);
  const lastSentPoseRef = useRef<PlayerPosePacket | null>(null);
  const lastLocalPoseRef = useRef<PlayerPosePacket | null>(null);
  const lastSendTimeRef = useRef(0);
  const onRemoteRoomStateRef = useRef(onRemoteRoomState);
  const initialRoomStateRef = useRef(initialRoomState);
  const onRemoteTagStateRef = useRef(onRemoteTagState);
  const initialTagStateRef = useRef(initialTagState);
  const onRemoteFxEventRef = useRef(onRemoteFxEvent);
  const onRemoteCatchClaimRef = useRef(onRemoteCatchClaim);

  onRemoteRoomStateRef.current = onRemoteRoomState;
  initialRoomStateRef.current = initialRoomState;
  onRemoteTagStateRef.current = onRemoteTagState;
  initialTagStateRef.current = initialTagState;
  onRemoteFxEventRef.current = onRemoteFxEvent;
  onRemoteCatchClaimRef.current = onRemoteCatchClaim;

  const setPlayerName = useCallback((rawName: string) => {
    const cleaned = rawName.trim().slice(0, 18);
    if (!cleaned) {
      setCustomPlayerName(null);
      clearSavedPlayerName();
      return;
    }
    setCustomPlayerName(cleaned);
    savePlayerName(cleaned);
  }, []);

  useEffect(() => {
    if (!roomCode) {
      setStatus('offline');
      setRemotePeerIds([]);
      setSelfPeerId(null);
      setIsHost(false);
      admittedPeerIdsRef.current = [];
      remotePosesRef.current.clear();
      return;
    }

    let cancelled = false;
    setStatus('connecting');
    setErrorMessage(null);
    setRemotePeerIds([]);
    setSelfPeerId(null);
    setIsHost(false);
    admittedPeerIdsRef.current = [];
    remotePosesRef.current.clear();
    lastSentPoseRef.current = null;
    lastSendTimeRef.current = 0;

    let room: Room;
    try {
      room = joinRoom({ appId: APP_ID, turnConfig: TURN_CONFIG }, roomCode);
    } catch (err) {
      setStatus('error');
      setErrorMessage(err instanceof Error ? err.message : 'Failed to join room');
      return;
    }

    roomRef.current = room;

    const poseAction = room.makeAction<PlayerPosePacket>('pose');
    poseActionRef.current = poseAction;
    const fxAction = room.makeAction<RoomFxEvent>('room-fx');
    fxActionRef.current = fxAction;
    const catchAction = room.makeAction<TagCatchClaimPacket>('tag-catch');
    catchActionRef.current = catchAction;
    const helloAction = room.makeAction<HelloPacket>('hello');

    // Local-clock time at which each peer (and we) joined, used to enforce MAX_PLAYERS:
    // the earliest MAX_PLAYERS arrivals keep playing, later arrivals leave.
    const joinedAt = performance.now();
    const peerJoinedAt = new Map<string, number>();
    const peerCharacterIds = new Map<string, PlayableCharacterId>();

    const sendLatestPose = (peerId: string) => {
      const latestPose = lastLocalPoseRef.current;
      if (!latestPose) return;
      void poseAction.send(latestPose, { target: peerId }).catch(() => {
        // Ignore transient send errors during initial peer handshake
      });
    };

    const recomputeAdmitted = () => {
      const result = rankAdmittedPeers({
        selfPeerId: selfPeerIdRef.current ?? '',
        selfJoinedAt: joinedAt,
        peerJoinedAt,
        peerCharacterIds,
        maxPlayers: MAX_PLAYERS,
      });

      if (!result.admitted) {
        cancelled = true;
        setErrorMessage(`That room is full (max ${MAX_PLAYERS} players).`);
        setRoomCodeInUrl(null);
        setRoomCode(null);
        return;
      }

      setIsHost(result.isHost);
      if (result.assignedCharacterId) {
        const assigned = result.assignedCharacterId;
        characterIdRef.current = assigned;
        setCharacterId(assigned);
        const latestPose = lastLocalPoseRef.current;
        if (latestPose) {
          lastLocalPoseRef.current = {
            ...latestPose,
            characterId: assigned,
            name: customPlayerNameRef.current ?? defaultNameForCharacter(assigned),
          };
        }
      }

      const previous = admittedPeerIdsRef.current;
      const next = result.remotePeerIds;
      admittedPeerIdsRef.current = next;
      for (const peerId of remotePosesRef.current.keys()) {
        if (!next.includes(peerId)) remotePosesRef.current.delete(peerId);
      }
      for (const peerId of next) {
        if (!previous.includes(peerId)) sendLatestPose(peerId);
      }
      setRemotePeerIds(next);
      setStatus(next.length > 0 ? 'connected' : 'waiting');
      if (next.length > 0) setErrorMessage(null);
    };

    const sharedState = room.makeState<SharedRoomState>(
      'room-state',
      initialRoomStateRef.current,
    );
    sharedStateRef.current = sharedState;

    const tagState = room.makeState<TagGameState>('tag-game', initialTagStateRef.current);
    tagStateRef.current = tagState;

    void room.ready
      .then(() => room.getSelf())
      .then((self) => {
        if (cancelled) return;
        selfPeerIdRef.current = self.peerId;
        setSelfPeerId(self.peerId);
        recomputeAdmitted();
        setStatus((prev) => (prev === 'connecting' ? 'waiting' : prev));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setStatus('error');
        setErrorMessage(err instanceof Error ? err.message : 'Failed to connect to signaling relays');
      });

    const unsubPose = poseAction.onMessage((packet, { peerId }) => {
      if (cancelled) return;
      if (!admittedPeerIdsRef.current.includes(peerId)) return;
      remotePosesRef.current.set(peerId, {
        ...packet,
        peerId,
        lastSeenAt: performance.now(),
      });
    });

    const unsubFx = fxAction.onMessage((event, { peerId }) => {
      if (cancelled) return;
      if (!admittedPeerIdsRef.current.includes(peerId)) return;
      onRemoteFxEventRef.current?.(event);
    });

    const unsubCatch = catchAction.onMessage((claim, { peerId }) => {
      if (cancelled) return;
      if (!admittedPeerIdsRef.current.includes(peerId)) return;
      onRemoteCatchClaimRef.current?.(claim, peerId);
    });

    const unsubHello = helloAction.onMessage((packet, { peerId }) => {
      if (cancelled) return;
      peerJoinedAt.set(peerId, performance.now() - Math.max(0, packet.msInRoom));
      peerCharacterIds.set(peerId, packet.characterId);
      recomputeAdmitted();
    });

    const unsubRoomState = sharedState.onChange(
      (nextState, { peerId }) => {
        if (cancelled) return;
        if (peerId && peerId === selfPeerIdRef.current) return;
        onRemoteRoomStateRef.current(nextState);
      },
      { replay: true },
    );

    const unsubTagState = tagState.onChange(
      (nextState, { peerId }) => {
        if (cancelled) return;
        if (peerId && peerId === selfPeerIdRef.current) return;
        onRemoteTagStateRef.current(nextState);
      },
      { replay: true },
    );

    const unsubJoin = room.onPeerJoin(({ peerId }) => {
      if (cancelled) return;
      // Tell the new peer how long we've been here; they're admitted once their hello arrives
      void helloAction
        .send(
          { msInRoom: performance.now() - joinedAt, characterId: characterIdRef.current },
          { target: peerId },
        )
        .catch(() => {
          // Ignore transient send errors during initial peer handshake
        });
    });

    const unsubLeave = room.onPeerLeave(({ peerId }) => {
      if (cancelled) return;
      peerJoinedAt.delete(peerId);
      peerCharacterIds.delete(peerId);
      remotePosesRef.current.delete(peerId);
      recomputeAdmitted();
    });

    const unsubError = room.onError((roomError) => {
      if (cancelled) return;
      if (roomError.code === 'relay-failed') {
        setStatus('error');
        setErrorMessage('Signaling relay unreachable. Check your internet connection.');
      } else if (roomError.code === 'peer-connect-failed') {
        setErrorMessage(
          TURN_CONFIGURED
            ? "Couldn't reach a player, even through the TURN relay. Check the relay credentials."
            : 'Direct P2P connection blocked by a strict firewall/NAT, and no TURN relay is configured.',
        );
      }
    });

    return () => {
      cancelled = true;
      unsubPose();
      unsubFx();
      unsubCatch();
      unsubHello();
      unsubRoomState();
      unsubTagState();
      unsubJoin();
      unsubLeave();
      unsubError();
      roomRef.current = null;
      poseActionRef.current = null;
      fxActionRef.current = null;
      catchActionRef.current = null;
      sharedStateRef.current = null;
      tagStateRef.current = null;
      selfPeerIdRef.current = null;
      remotePosesRef.current.clear();
      void room.leave().catch(() => {
        // Ignore cleanup errors
      });
    };
  }, [roomCode]);

  const createRoom = useCallback(() => {
    const code = generateRoomCode();
    setErrorMessage(null);
    setRoomCodeInUrl(code);
    setRoomCode(code);
    return code;
  }, []);

  const joinRoomByCode = useCallback((rawCodeOrUrl: string): boolean => {
    const normalized = normalizeRoomCode(rawCodeOrUrl);
    if (!normalized) {
      setErrorMessage('Enter a valid room code or invite link.');
      return false;
    }
    setErrorMessage(null);
    setRoomCodeInUrl(normalized);
    setRoomCode(normalized);
    return true;
  }, []);

  const leaveRoom = useCallback(() => {
    setRoomCodeInUrl(null);
    setRoomCode(null);
    setErrorMessage(null);
  }, []);

  const publishLocalPose = useCallback((pose: PlayerPosePacket) => {
    lastLocalPoseRef.current = pose;

    const action = poseActionRef.current;
    const room = roomRef.current;
    const targets = admittedPeerIdsRef.current;
    if (!action || !room || targets.length === 0) return;

    const now = performance.now();
    const elapsed = now - lastSendTimeRef.current;
    const prev = lastSentPoseRef.current;

    const discreteChanged = hasDiscreteStateChange(prev, pose);
    const movedEnough = hasSignificantPoseChange(prev, pose);

    if (!discreteChanged) {
      if (movedEnough && elapsed < POSE_SEND_INTERVAL_MS) return;
      if (!movedEnough && elapsed < POSE_HEARTBEAT_MS) return;
    }

    lastSendTimeRef.current = now;
    lastSentPoseRef.current = { ...pose };
    void action.send(pose, { target: targets }).catch(() => {
      // Ignore transient WebRTC send errors
    });
  }, []);

  const broadcastRoomState = useCallback((nextState: SharedRoomState) => {
    const sharedState = sharedStateRef.current;
    if (!sharedState) return;
    void sharedState.set(nextState).catch(() => {
      // Ignore transient state replication errors
    });
  }, []);

  const broadcastTagState = useCallback((nextState: TagGameState) => {
    const tagState = tagStateRef.current;
    if (!tagState) return;
    void tagState.set(nextState).catch(() => {
      // Ignore transient state replication errors
    });
  }, []);

  const broadcastFxEvent = useCallback((event: RoomFxEvent) => {
    const action = fxActionRef.current;
    const targets = admittedPeerIdsRef.current;
    if (!action || targets.length === 0) return;
    void action.send(event, { target: targets }).catch(() => {
      // Ignore transient WebRTC send errors
    });
  }, []);

  const sendCatchClaim = useCallback((claim: TagCatchClaimPacket) => {
    const action = catchActionRef.current;
    const targets = admittedPeerIdsRef.current;
    if (!action || targets.length === 0) return;
    void action.send(claim, { target: targets }).catch(() => {
      // Ignore transient WebRTC send errors
    });
  }, []);

  return {
    roomCode,
    inviteUrl: roomCode ? buildInviteUrl(roomCode) : null,
    status,
    errorMessage,
    playerName,
    characterId,
    selfPeerId,
    isHost,
    remotePeerIds,
    remotePosesRef,
    setPlayerName,
    createRoom,
    joinRoomByCode,
    leaveRoom,
    publishLocalPose,
    broadcastRoomState,
    broadcastTagState,
    broadcastFxEvent,
    sendCatchClaim,
  };
}
