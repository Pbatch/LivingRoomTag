import { useCallback, useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { RoomConfig } from '@render/scene-shared';
import {
  applyThirdPersonCamera,
  CAMERA_DISTANCE,
  CAMERA_PITCH,
  CAMERA_PIVOT_Y,
  clampCameraDistToRoom,
  computeCameraOffset,
  CROUCH_CAMERA_PIVOT_Y,
} from '../camera/followCamera';
import type { PlayerPosePacket, RemotePlayerLiveState } from '../multiplayer/types';
import {
  createReplayRingBuffer,
  extractReplayClip,
  recordReplaySample,
  type ReplayFrame,
  type ReplayPlaybackState,
  type ReplayRingBuffer,
  resetReplayRingBuffer,
  sampleReplayClip,
} from '../tag/replayBuffer';
import type { TagPhase } from '../tag/tagGame';

export type { ReplayActorPose, ReplayPlaybackState } from '../tag/replayBuffer';
export { createReplayPlaybackState } from '../tag/replayBuffer';

export interface EndOfRoundReplayProps {
  room: RoomConfig;
  phase: TagPhase;
  opponentPeerId: string | null;
  localPoseRef: React.RefObject<PlayerPosePacket | null>;
  localCameraRef: React.RefObject<{ camYaw: number; camPitch: number }>;
  remotePosesRef: React.RefObject<Map<string, RemotePlayerLiveState>>;
  playbackRef: React.RefObject<ReplayPlaybackState>;
  replayNonce: number;
  onReplayPlayingChange: (playing: boolean) => void;
}

export function EndOfRoundReplay({
  room,
  phase,
  opponentPeerId,
  localPoseRef,
  localCameraRef,
  remotePosesRef,
  playbackRef,
  replayNonce,
  onReplayPlayingChange,
}: EndOfRoundReplayProps) {
  const { camera } = useThree();
  const ringRef = useRef<ReplayRingBuffer | null>(null);
  const clipRef = useRef<ReplayFrame[]>([]);
  const elapsedRef = useRef(0);
  const playingRef = useRef(false);
  const prevPhaseRef = useRef<TagPhase>(phase);
  const onPlayingChangeRef = useRef(onReplayPlayingChange);
  onPlayingChangeRef.current = onReplayPlayingChange;

  const pivotScratch = useRef(new THREE.Vector3());
  const offsetScratch = useRef(new THREE.Vector3());

  const startClipPlayback = useCallback(() => {
    const clip = clipRef.current;
    if (clip.length < 2) {
      playingRef.current = false;
      playbackRef.current.active = false;
      onPlayingChangeRef.current(false);
      return;
    }
    elapsedRef.current = 0;
    playingRef.current = true;
    playbackRef.current.active = true;
    onPlayingChangeRef.current(true);
  }, [playbackRef]);

  // Start replay when entering 'round-end' or 'finished', clear buffers when returning to lobby/hiding
  useEffect(() => {
    const prev = prevPhaseRef.current;
    prevPhaseRef.current = phase;

    if (phase === 'lobby' || phase === 'hiding') {
      if (ringRef.current) resetReplayRingBuffer(ringRef.current);
      clipRef.current = [];
      playingRef.current = false;
      playbackRef.current.active = false;
      playbackRef.current.localPose = null;
      playbackRef.current.opponentPose = null;
      onPlayingChangeRef.current(false);
      return;
    }

    const isReplayPhase = phase === 'round-end' || phase === 'finished';
    const wasReplayPhase = prev === 'round-end' || prev === 'finished';
    if (isReplayPhase && !wasReplayPhase) {
      clipRef.current = ringRef.current ? extractReplayClip(ringRef.current) : [];
      startClipPlayback();
    }
  }, [phase, playbackRef, startClipPlayback]);

  // Allow re-watching the 3-second replay from the Winner Banner
  useEffect(() => {
    if (replayNonce === 0 || (phase !== 'round-end' && phase !== 'finished')) return;
    startClipPlayback();
  }, [replayNonce, phase, startClipPlayback]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);

    if (phase === 'chasing') {
      const localPose = localPoseRef.current;
      if (!localPose) return;
      if (!ringRef.current) ringRef.current = createReplayRingBuffer();
      const remotePose = opponentPeerId
        ? (remotePosesRef.current.get(opponentPeerId) ?? null)
        : null;
      recordReplaySample(
        ringRef.current,
        performance.now(),
        localPose,
        localCameraRef.current.camYaw,
        localCameraRef.current.camPitch,
        remotePose,
      );
      return;
    }

    if (phase !== 'round-end' && phase !== 'finished') return;
    const clip = clipRef.current;
    if (clip.length < 2) return;

    const durationMs = Math.max(1, clip[clip.length - 1].t);
    if (playingRef.current) {
      elapsedRef.current += dt * 1000;
      if (elapsedRef.current >= durationMs) {
        elapsedRef.current = durationMs;
        playingRef.current = false;
        onPlayingChangeRef.current(false);
      }
    }

    const sampled = sampleReplayClip(clip, elapsedRef.current);
    if (!sampled) return;

    playbackRef.current.active = true;
    playbackRef.current.localPose = sampled.localPose;
    playbackRef.current.opponentPose = sampled.opponentPose;

    // Position camera behind the opponent's perspective: chaser watches the hider's last 3s,
    // hider watches the chaser's last 3s (falling back to local only if no opponent was recorded).
    const subjectPose = sampled.opponentPose ?? sampled.localPose;
    const followLocal = !sampled.opponentPose;
    const camYaw = followLocal ? sampled.camYaw : subjectPose.yaw + Math.PI;
    const camPitch = followLocal ? sampled.camPitch : CAMERA_PITCH;

    const pivotY = subjectPose.crouching ? CROUCH_CAMERA_PIVOT_Y : CAMERA_PIVOT_Y;
    const pivot = pivotScratch.current.set(subjectPose.x, subjectPose.y + pivotY, subjectPose.z);
    const camOffset = computeCameraOffset(camYaw, camPitch, offsetScratch.current);
    const dist = clampCameraDistToRoom(room, pivot, camOffset, CAMERA_DISTANCE, 0.06, false);
    applyThirdPersonCamera(camera, pivot, camOffset, dist, camYaw, camPitch);
  });

  return null;
}
