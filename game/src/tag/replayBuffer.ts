import * as THREE from 'three';
import { CAMERA_PITCH } from '../camera/followCamera';
import type { ActorPose } from '../character/actorPose';
import { shortestAngleDiff } from '../math/damp';
import type { PlayerPosePacket } from '../multiplayer/types';

export const REPLAY_WINDOW_MS = 3000;
/** Ring-buffer capacity (3 s at up to 240 Hz = 720 frames, zero per-frame allocations). */
export const REPLAY_RING_CAPACITY = 720;

export type ReplayActorPose = ActorPose;

export interface ReplayFrame {
  t: number;
  local: ReplayActorPose & { camYaw: number; camPitch: number };
  opponent: ReplayActorPose | null;
}

export interface ReplayPlaybackState {
  active: boolean;
  localPose: ReplayActorPose | null;
  opponentPose: ReplayActorPose | null;
}

export interface ReplayRingSlot {
  t: number;
  local: ReplayActorPose & { camYaw: number; camPitch: number };
  hasOpponent: boolean;
  opponent: ReplayActorPose;
}

export interface ReplayRingBuffer {
  slots: ReplayRingSlot[];
  head: number;
  count: number;
}

export function createReplayPlaybackState(): ReplayPlaybackState {
  return {
    active: false,
    localPose: null,
    opponentPose: null,
  };
}

export function lerpAngle(a: number, b: number, t: number): number {
  return a + shortestAngleDiff(a, b) * t;
}

export function lerpActorPose(a: ReplayActorPose, b: ReplayActorPose, t: number): ReplayActorPose {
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

export function createReplayRingBuffer(capacity = REPLAY_RING_CAPACITY): ReplayRingBuffer {
  return {
    slots: Array.from({ length: capacity }, () => ({
      t: 0,
      local: { ...createEmptyActorPose(), camYaw: 0, camPitch: CAMERA_PITCH },
      hasOpponent: false,
      opponent: createEmptyActorPose(),
    })),
    head: 0,
    count: 0,
  };
}

export function resetReplayRingBuffer(buffer: ReplayRingBuffer): void {
  buffer.head = 0;
  buffer.count = 0;
}

export function recordReplaySample(
  buffer: ReplayRingBuffer,
  timestampMs: number,
  localPose: PlayerPosePacket | ReplayActorPose,
  camYaw: number,
  camPitch: number,
  opponentPose: PlayerPosePacket | ReplayActorPose | null,
): void {
  const capacity = buffer.slots.length;
  const slot = buffer.slots[buffer.head];
  slot.t = timestampMs;
  copyActorPose(slot.local, localPose);
  slot.local.camYaw = camYaw;
  slot.local.camPitch = camPitch;
  if (opponentPose) {
    slot.hasOpponent = true;
    copyActorPose(slot.opponent, opponentPose);
  } else {
    slot.hasOpponent = false;
  }
  buffer.head = (buffer.head + 1) % capacity;
  if (buffer.count < capacity) {
    buffer.count += 1;
  }
}

export function extractReplayClip(
  buffer: ReplayRingBuffer,
  windowMs = REPLAY_WINDOW_MS,
): ReplayFrame[] {
  const { slots, head, count } = buffer;
  if (count < 2) return [];
  const capacity = slots.length;
  const startIdx = (head - count + capacity) % capacity;
  const latestIdx = (head - 1 + capacity) % capacity;
  const cutoff = slots[latestIdx].t - windowMs;
  const extracted: ReplayFrame[] = [];
  let t0 = -1;
  for (let i = 0; i < count; i += 1) {
    const slot = slots[(startIdx + i) % capacity];
    if (slot.t < cutoff && count - i > 2) continue;
    if (t0 < 0) t0 = slot.t;
    extracted.push({
      t: slot.t - t0,
      local: { ...slot.local },
      opponent: slot.hasOpponent ? { ...slot.opponent } : null,
    });
  }
  return extracted;
}

export function sampleReplayClip(
  clip: readonly ReplayFrame[],
  sampleT: number,
): {
  localPose: ReplayActorPose;
  opponentPose: ReplayActorPose | null;
  camYaw: number;
  camPitch: number;
} | null {
  if (clip.length < 2) return null;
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

  const localPose = lerpActorPose(frameA.local, frameB.local, alpha);
  const opponentPose =
    frameA.opponent && frameB.opponent
      ? lerpActorPose(frameA.opponent, frameB.opponent, alpha)
      : (frameB.opponent ?? frameA.opponent);

  return {
    localPose,
    opponentPose,
    camYaw: lerpAngle(frameA.local.camYaw, frameB.local.camYaw, alpha),
    camPitch: THREE.MathUtils.lerp(frameA.local.camPitch, frameB.local.camPitch, alpha),
  };
}
