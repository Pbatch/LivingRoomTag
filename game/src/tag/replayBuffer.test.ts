import { describe, expect, it } from 'vitest';
import {
  createReplayRingBuffer,
  extractReplayClip,
  lerpActorPose,
  lerpAngle,
  recordReplaySample,
  type ReplayActorPose,
  resetReplayRingBuffer,
  sampleReplayClip,
} from './replayBuffer';

function makePose(overrides: Partial<ReplayActorPose> = {}): ReplayActorPose {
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
    ...overrides,
  };
}

describe('replayBuffer', () => {
  it('interpolates angles along the shortest arc across +/-PI', () => {
    const a = Math.PI - 0.1;
    const b = -Math.PI + 0.1;
    const mid = lerpAngle(a, b, 0.5);
    expect(Math.abs(Math.sin(mid))).toBeLessThan(1e-5);
    expect(Math.cos(mid)).toBeCloseTo(-1, 5);
  });

  it('interpolates scalar fields and switches discrete pose flags at midpoint', () => {
    const a = makePose({ x: 0, y: 0, grounded: true, crouching: false });
    const b = makePose({ x: 2, y: 1, grounded: false, crouching: true });

    const early = lerpActorPose(a, b, 0.25);
    expect(early.x).toBeCloseTo(0.5);
    expect(early.y).toBeCloseTo(0.25);
    expect(early.grounded).toBe(true);
    expect(early.crouching).toBe(false);

    const late = lerpActorPose(a, b, 0.75);
    expect(late.x).toBeCloseTo(1.5);
    expect(late.grounded).toBe(false);
    expect(late.crouching).toBe(true);
  });

  it('handles ring-buffer wrap-around and trims to the replay window', () => {
    const buffer = createReplayRingBuffer(4);
    recordReplaySample(buffer, 1000, makePose({ x: 1 }), 0, 0.28, null);
    recordReplaySample(buffer, 2000, makePose({ x: 2 }), 0, 0.28, makePose({ x: 20 }));
    recordReplaySample(buffer, 4500, makePose({ x: 3 }), 0.5, 0.28, makePose({ x: 30 }));
    recordReplaySample(buffer, 5000, makePose({ x: 4 }), 1.0, 0.28, makePose({ x: 40 }));
    // Overwrites slot 0 (t=1000)
    recordReplaySample(buffer, 5500, makePose({ x: 5 }), 1.5, 0.28, makePose({ x: 50 }));

    // Cutoff is 5500 - 3000 = 2500 -> keeps 4500, 5000, 5500
    const clip = extractReplayClip(buffer, 3000);
    expect(clip.map((f) => f.t)).toEqual([0, 500, 1000]);
    expect(clip.map((f) => f.local.x)).toEqual([3, 4, 5]);
    expect(clip.map((f) => f.opponent?.x)).toEqual([30, 40, 50]);

    resetReplayRingBuffer(buffer);
    expect(extractReplayClip(buffer)).toEqual([]);
  });

  it('samples and interpolates between bracketing replay frames', () => {
    const buffer = createReplayRingBuffer(8);
    recordReplaySample(buffer, 100, makePose({ x: 0 }), 0, 0.2, makePose({ x: 10 }));
    recordReplaySample(buffer, 200, makePose({ x: 1 }), 1, 0.4, makePose({ x: 20 }));
    const clip = extractReplayClip(buffer, 3000);

    const mid = sampleReplayClip(clip, 50);
    expect(mid).not.toBeNull();
    expect(mid?.localPose.x).toBeCloseTo(0.5);
    expect(mid?.opponentPose?.x).toBeCloseTo(15);
    expect(mid?.camYaw).toBeCloseTo(0.5);
    expect(mid?.camPitch).toBeCloseTo(0.3);
  });
});
