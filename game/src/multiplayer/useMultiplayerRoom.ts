import { useCallback, useEffect, useRef, useState } from 'react';
import {
  joinRoom,
  type MessageAction,
  type Room,
  type SharedState,
} from 'trystero';
import {
  buildInviteUrl,
  generateRoomCode,
  getRoomCodeFromUrl,
  loadOrCreatePlayerName,
  normalizeRoomCode,
  savePlayerName,
  setRoomCodeInUrl,
} from './roomUrl';
import { TURN_CONFIG, TURN_CONFIGURED } from './turnConfig';
import type {
  MultiplayerStatus,
  PlayerPosePacket,
  RemotePlayerLiveState,
  SharedRoomState,
} from './types';

const APP_ID = 'render-living-room-explorer-v1';
const POSE_SEND_INTERVAL_MS = 50; // 20 Hz while moving
const POSE_HEARTBEAT_MS = 1000; // 1 Hz while idle

export interface UseMultiplayerRoomOptions {
  initialRoomState: SharedRoomState;
  onRemoteRoomState: (nextState: SharedRoomState) => void;
}

export interface MultiplayerController {
  roomCode: string | null;
  inviteUrl: string | null;
  status: MultiplayerStatus;
  errorMessage: string | null;
  playerName: string;
  remotePeerIds: string[];
  remotePosesRef: React.RefObject<Map<string, RemotePlayerLiveState>>;
  setPlayerName: (name: string) => void;
  createRoom: () => string;
  joinRoomByCode: (rawCodeOrUrl: string) => boolean;
  leaveRoom: () => void;
  publishLocalPose: (pose: PlayerPosePacket) => void;
  broadcastRoomState: (nextState: SharedRoomState) => void;
}

function hasSignificantPoseChange(
  prev: PlayerPosePacket | null,
  next: PlayerPosePacket,
): boolean {
  if (!prev) return true;
  if (
    prev.characterId !== next.characterId ||
    prev.name !== next.name ||
    prev.grounded !== next.grounded ||
    prev.crouching !== next.crouching ||
    prev.sliding !== next.sliding
  ) {
    return true;
  }
  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  const dz = next.z - prev.z;
  const dyaw = Math.abs(next.yaw - prev.yaw);
  return dx * dx + dy * dy + dz * dz > 1e-6 || dyaw > 0.005;
}

function hasDiscreteStateChange(
  prev: PlayerPosePacket | null,
  next: PlayerPosePacket,
): boolean {
  if (!prev) return true;
  return (
    prev.characterId !== next.characterId ||
    prev.name !== next.name ||
    prev.grounded !== next.grounded ||
    prev.crouching !== next.crouching ||
    prev.sliding !== next.sliding
  );
}

export function useMultiplayerRoom({
  initialRoomState,
  onRemoteRoomState,
}: UseMultiplayerRoomOptions): MultiplayerController {
  const [roomCode, setRoomCode] = useState<string | null>(() => getRoomCodeFromUrl());
  const [status, setStatus] = useState<MultiplayerStatus>(() =>
    getRoomCodeFromUrl() ? 'connecting' : 'offline',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [playerName, setPlayerNameState] = useState<string>(() => loadOrCreatePlayerName());
  const [remotePeerIds, setRemotePeerIds] = useState<string[]>([]);

  const remotePosesRef = useRef<Map<string, RemotePlayerLiveState>>(new Map());
  const roomRef = useRef<Room | null>(null);
  const poseActionRef = useRef<MessageAction<PlayerPosePacket> | null>(null);
  const sharedStateRef = useRef<SharedState<SharedRoomState> | null>(null);
  const selfPeerIdRef = useRef<string | null>(null);
  const lastSentPoseRef = useRef<PlayerPosePacket | null>(null);
  const lastLocalPoseRef = useRef<PlayerPosePacket | null>(null);
  const lastSendTimeRef = useRef(0);
  const onRemoteRoomStateRef = useRef(onRemoteRoomState);
  const initialRoomStateRef = useRef(initialRoomState);

  onRemoteRoomStateRef.current = onRemoteRoomState;
  initialRoomStateRef.current = initialRoomState;

  const setPlayerName = useCallback((rawName: string) => {
    const cleaned = rawName.trim().slice(0, 18) || 'Sprout';
    setPlayerNameState(cleaned);
    savePlayerName(cleaned);
  }, []);

  useEffect(() => {
    if (!roomCode) {
      setStatus('offline');
      setErrorMessage(null);
      setRemotePeerIds([]);
      remotePosesRef.current.clear();
      return;
    }

    let cancelled = false;
    setStatus('connecting');
    setErrorMessage(null);
    setRemotePeerIds([]);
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

    const sharedState = room.makeState<SharedRoomState>(
      'room-state',
      initialRoomStateRef.current,
    );
    sharedStateRef.current = sharedState;

    void room.ready
      .then(() => room.getSelf())
      .then((self) => {
        if (cancelled) return;
        selfPeerIdRef.current = self.peerId;
        setStatus((prev) => (prev === 'connecting' ? 'waiting' : prev));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setStatus('error');
        setErrorMessage(err instanceof Error ? err.message : 'Failed to connect to signaling relays');
      });

    const unsubPose = poseAction.onMessage((packet, { peerId }) => {
      if (cancelled) return;
      remotePosesRef.current.set(peerId, {
        ...packet,
        peerId,
        lastSeenAt: performance.now(),
      });
      setRemotePeerIds((prev) => (prev.includes(peerId) ? prev : [...prev, peerId]));
      setStatus('connected');
    });

    const unsubRoomState = sharedState.onChange(
      (nextState, { peerId }) => {
        if (cancelled) return;
        if (peerId && peerId === selfPeerIdRef.current) return;
        onRemoteRoomStateRef.current(nextState);
      },
      { replay: true },
    );

    const unsubJoin = room.onPeerJoin(({ peerId }) => {
      if (cancelled) return;
      setRemotePeerIds((prev) => (prev.includes(peerId) ? prev : [...prev, peerId]));
      setStatus('connected');
      setErrorMessage(null);

      // Immediately share our latest pose with the newly joined peer
      const latestPose = lastLocalPoseRef.current;
      if (latestPose) {
        void poseAction.send(latestPose, { target: peerId }).catch(() => {
          // Ignore transient send errors during initial peer handshake
        });
      }
    });

    const unsubLeave = room.onPeerLeave(({ peerId }) => {
      if (cancelled) return;
      remotePosesRef.current.delete(peerId);
      setRemotePeerIds((prev) => {
        const next = prev.filter((id) => id !== peerId);
        if (next.length === 0) {
          setStatus('waiting');
        }
        return next;
      });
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
      unsubRoomState();
      unsubJoin();
      unsubLeave();
      unsubError();
      roomRef.current = null;
      poseActionRef.current = null;
      sharedStateRef.current = null;
      selfPeerIdRef.current = null;
      remotePosesRef.current.clear();
      void room.leave().catch(() => {
        // Ignore cleanup errors
      });
    };
  }, [roomCode]);

  const createRoom = useCallback(() => {
    const code = generateRoomCode();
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
    if (!action || !room) return;
    if (Object.keys(room.getPeers()).length === 0) return;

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
    void action.send(pose).catch(() => {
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

  return {
    roomCode,
    inviteUrl: roomCode ? buildInviteUrl(roomCode) : null,
    status,
    errorMessage,
    playerName,
    remotePeerIds,
    remotePosesRef,
    setPlayerName,
    createRoom,
    joinRoomByCode,
    leaveRoom,
    publishLocalPose,
    broadcastRoomState,
  };
}
