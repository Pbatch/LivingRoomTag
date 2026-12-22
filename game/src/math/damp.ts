import * as THREE from 'three';

/** Shortest signed angular difference from `from` to `to`, in `[-PI, PI]`. */
export function shortestAngleDiff(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

/** Frame-rate-independent exponential smoothing factor in `[0, 1]`. */
export function dampAlpha(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}

/** Frame-rate-independent exponential damping from `current` toward `target`. */
export function damp(current: number, target: number, rate: number, dt: number): number {
  return THREE.MathUtils.lerp(current, target, dampAlpha(rate, dt));
}

/** Frame-rate-independent shortest-arc angular damping from `current` toward `target`. */
export function dampAngle(current: number, target: number, rate: number, dt: number): number {
  return current + shortestAngleDiff(current, target) * dampAlpha(rate, dt);
}
