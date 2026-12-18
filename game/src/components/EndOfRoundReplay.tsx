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
import type { ActorPose } from '../character/actorPose';
import type { PlayerPosePacket, RemotePlayerLiveState } from '../multiplayer/types';
import type { TagPhase, TagRole } from '../tag/tagGame';

const REPLAY_WINDOW_MS = 3000;
/** Ring-buffer capacity (3 s at up to 240 Hz = 720 frames, zero per-frame allocations). */
const REPLAY_RING_CAPACITY = 720;

export type ReplayActorPose = ActorPose;

interface ReplayFrame {
  t: number;
  local: ReplayActorPose & { camYaw: number; camPitch: number };
  opponent: ReplayActorPose | null;
}

export interface ReplayPlaybackState {
  active: boolean;
  localPose: ReplayActorPose | null;
  opponentPose: ReplayActorPose | null;
}

export function createReplayPlaybackState(): ReplayPlaybackState {
  return {
    active: false,
    localPose: null,
    opponentPose: null,
  };
}

function lerpAngle(a: number, b: number, t: number): number {
  const diff = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + diff * t;
}

function lerpActorPose(a: ReplayActorPose, b: ReplayActorPose, t: number): ReplayActorPose {
  return {
    x: THREE.MathUtils.lerp(a.x, b.x, t),
    y: THREE.MathUtils.lerp(a.y, b.y, t),
    z: THREE.MathUtils.lerp(a.z, b.z, t),
    yaw: lerpAngle(a.yaw, b.yaw, t),
    speed: THREE.MathUtils.lerp(a.speed, b.speed, t),
    vy: THREE.MathUtils.lerp(a.vy, b.vy, t),
    shadowDrop: THREE.MathUtils.lerp(a.shadowDrop, b.shadowDrop, t),
    grounded: t < 0.5 ? a.grounded : b.grounded,
    crouching: t < 0.5 ? a.crouching : b.crouching,
    sliding: t < 0.5 ? a.sliding : b.sliding,
  };
}

interface ReplayRingSlot {
  t: number;
  local: ReplayActorPose & { camYaw: number; camPitch: number };
  hasOpponent: boolean;
  opponent: ReplayActorPose;
}

function createEmptyActorPose(): ReplayActorPose {
  return {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    speed: 0,
    vy: 0,
    shadowDrop: 0,
    grounded: true,
    crouching: false,
    sliding: false,
  };
}

function copyActorPose(target: ReplayActorPose, src: PlayerPosePacket | ReplayActorPose): void {
  target.x = src.x;
  target.y = src.y;
  target.z = src.z;
  target.yaw = src.yaw;
  target.speed = src.speed;
  target.vy = src.vy;
  target.shadowDrop = src.shadowDrop;
  target.grounded = src.grounded;
  target.crouching = src.crouching;
  target.sliding = src.sliding;
}

function createReplayRing(): ReplayRingSlot[] {
  return Array.from({ length: REPLAY_RING_CAPACITY }, () => ({
    t: 0,
    local: { ...createEmptyActorPose(), camYaw: 0, camPitch: CAMERA_PITCH },
    hasOpponent: false,
    opponent: createEmptyActorPose(),
  }));
}

export interface EndOfRoundReplayProps {
  room: RoomConfig;
  phase: TagPhase;
  localRole: TagRole | null;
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
  const ringRef = useRef<ReplayRingSlot[] | null>(null);
  const ringHeadRef = useRef(0);
  const ringCountRef = useRef(0);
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
      ringHeadRef.current = 0;
      ringCountRef.current = 0;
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
      const ring = ringRef.current;
      const count = ringCountRef.current;
      if (ring && count >= 2) {
        const startIdx = (ringHeadRef.current - count + REPLAY_RING_CAPACITY) % REPLAY_RING_CAPACITY;
        const latestIdx = (ringHeadRef.current - 1 + REPLAY_RING_CAPACITY) % REPLAY_RING_CAPACITY;
        const cutoff = ring[latestIdx].t - REPLAY_WINDOW_MS;
        const extracted: ReplayFrame[] = [];
        let t0 = -1;
        for (let i = 0; i < count; i += 1) {
          const slot = ring[(startIdx + i) % REPLAY_RING_CAPACITY];
          if (slot.t < cutoff && count - i > 2) continue;
          if (t0 < 0) t0 = slot.t;
          extracted.push({
            t: slot.t - t0,
            local: { ...slot.local },
            opponent: slot.hasOpponent ? { ...slot.opponent } : null,
          });
        }
        clipRef.current = extracted;
      } else {
        clipRef.current = [];
      }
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
      if (!ringRef.current) ringRef.current = createReplayRing();
      const ring = ringRef.current;
      const slot = ring[ringHeadRef.current];
      slot.t = performance.now();
      copyActorPose(slot.local, localPose);
      slot.local.camYaw = localCameraRef.current.camYaw;
      slot.local.camPitch = localCameraRef.current.camPitch;
      const remotePose = opponentPeerId ? remotePosesRef.current.get(opponentPeerId) : undefined;
      if (remotePose) {
        slot.hasOpponent = true;
        copyActorPose(slot.opponent, remotePose);
      } else {
        slot.hasOpponent = false;
      }
      ringHeadRef.current = (ringHeadRef.current + 1) % REPLAY_RING_CAPACITY;
      if (ringCountRef.current < REPLAY_RING_CAPACITY) {
        ringCountRef.current += 1;
      }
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

    // Find bracketing frames for current replay timestamp
    const sampleT = elapsedRef.current;
    let hi = clip.length - 1;
    for (let i = 1; i < clip.length; i += 1) {
      if (clip[i].t >= sampleT) {
        hi = i;
        break;
      }
    }
    const lo = Math.max(0, hi - 1);
    const frameA = clip[lo];
    const frameB = clip[hi];
    const span = frameB.t - frameA.t;
    const alpha = span > 1e-3 ? THREE.MathUtils.clamp((sampleT - frameA.t) / span, 0, 1) : 1;

    const localInterp = lerpActorPose(frameA.local, frameB.local, alpha);
    const opponentInterp =
      frameA.opponent && frameB.opponent
        ? lerpActorPose(frameA.opponent, frameB.opponent, alpha)
        : (frameB.opponent ?? frameA.opponent);

    playbackRef.current.active = true;
    playbackRef.current.localPose = localInterp;
    playbackRef.current.opponentPose = opponentInterp;

    // Position camera behind the opponent's perspective: chaser watches the hider's last 3s,
    // hider watches the chaser's last 3s (falling back to local only if no opponent was recorded).
    const followLocal = !opponentInterp;
    const subjectPose = followLocal ? localInterp : opponentInterp;
    const camYaw = followLocal
      ? lerpAngle(frameA.local.camYaw, frameB.local.camYaw, alpha)
      : subjectPose.yaw + Math.PI;
    const camPitch = followLocal
      ? THREE.MathUtils.lerp(frameA.local.camPitch, frameB.local.camPitch, alpha)
      : CAMERA_PITCH;

    const pivotY = subjectPose.crouching ? CROUCH_CAMERA_PIVOT_Y : CAMERA_PIVOT_Y;
    const pivot = pivotScratch.current.set(subjectPose.x, subjectPose.y + pivotY, subjectPose.z);
    const camOffset = computeCameraOffset(camYaw, camPitch, offsetScratch.current);
    const dist = clampCameraDistToRoom(room, pivot, camOffset, CAMERA_DISTANCE, 0.06, false);
    applyThirdPersonCamera(camera, pivot, camOffset, dist, camYaw, camPitch);
  });

  return null;
}
