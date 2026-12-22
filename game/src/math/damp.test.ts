import { describe, expect, it } from 'vitest';
import { damp, dampAlpha, dampAngle, shortestAngleDiff } from './damp';

describe('damp', () => {
  it('computes shortest signed angle difference across +/-PI', () => {
    expect(shortestAngleDiff(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2, 5);
    expect(shortestAngleDiff(-Math.PI + 0.1, Math.PI - 0.1)).toBeCloseTo(-0.2, 5);
    expect(shortestAngleDiff(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2, 5);
  });

  it('produces identical results for one step vs two half steps', () => {
    const oneStep = damp(0, 10, 8, 0.1);
    const half1 = damp(0, 10, 8, 0.05);
    const half2 = damp(half1, 10, 8, 0.05);
    expect(half2).toBeCloseTo(oneStep, 6);
    expect(dampAlpha(8, 0)).toBe(0);
  });

  it('damps angles across the +/-PI seam along the shortest path', () => {
    const start = Math.PI - 0.1;
    const target = -Math.PI + 0.1;
    const next = dampAngle(start, target, 10, 0.05);
    expect(next).toBeGreaterThan(start);
    expect(next).toBeLessThan(start + 0.2);
  });
});
