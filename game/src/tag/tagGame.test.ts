import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeLiveTimes,
  createLobbyTagState,
  createMatchStartState,
  createRoleSwapState,
  createRoundEndState,
  pickRandomOppositeSpawns,
  STARTING_SECONDS,
  TOTAL_POOL_SECONDS,
} from './tagGame';

describe('tagGame state transitions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates an empty lobby state', () => {
    const lobby = createLobbyTagState();
    expect(lobby).toEqual({
      matchId: 0,
      turnNonce: 0,
      phase: 'lobby',
      chaserPeerId: null,
      hiderPeerId: null,
      baseTimes: {},
      spawns: {},
      winnerPeerId: null,
    });
  });

  it('starts a match with distinct roles, starting clocks, and opposite spawns', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.1);
    const lobby = createLobbyTagState();
    const started = createMatchStartState(lobby, 'peer-a', 'peer-b');

    expect(started.matchId).toBe(1);
    expect(started.turnNonce).toBe(1);
    expect(started.phase).toBe('hiding');
    expect(started.chaserPeerId).toBe('peer-a');
    expect(started.hiderPeerId).toBe('peer-b');
    expect(started.baseTimes).toEqual({
      'peer-a': STARTING_SECONDS,
      'peer-b': STARTING_SECONDS,
    });
    expect(started.winnerPeerId).toBeNull();
    expect(started.spawns['peer-a']).toBeDefined();
    expect(started.spawns['peer-b']).toBeDefined();
    expect(started.spawns['peer-a']).not.toEqual(started.spawns['peer-b']);
  });

  it('assigns opposite-side spawns well separated across the room', () => {
    // Exercise every pair index and flip value deterministically
    for (let i = 0; i < 7; i += 1) {
      vi.spyOn(Math, 'random')
        .mockReturnValueOnce((i + 0.1) / 7)
        .mockReturnValueOnce(i % 2 === 0 ? 0.2 : 0.8);

      const spawns = pickRandomOppositeSpawns('p1', 'p2');
      const a = spawns.p1;
      const b = spawns.p2;
      const dist = Math.hypot(a.x - b.x, a.z - b.z);
      expect(dist).toBeGreaterThan(2.0);
      // Both spawns stay inside the 5.03 x 3.08 x 2.38 m room
      for (const s of [a, b]) {
        expect(Math.abs(s.x)).toBeLessThan(2.515);
        expect(Math.abs(s.z)).toBeLessThan(1.54);
        expect(s.y).toBeGreaterThanOrEqual(0);
        expect(s.y).toBeLessThan(2.38);
      }
    }
  });

  it('computes live times only during chasing and conserves total pool', () => {
    const base = {
      ...createLobbyTagState(),
      phase: 'chasing' as const,
      chaserPeerId: 'chaser',
      hiderPeerId: 'hider',
      baseTimes: { chaser: 40, hider: 80 },
    };

    expect(computeLiveTimes(base, 10)).toEqual({ chaserTime: 30, hiderTime: 90 });
    expect(computeLiveTimes(base, -5)).toEqual({ chaserTime: 40, hiderTime: 80 });

    // Clamps chaser at 0 and caps hider at TOTAL_POOL_SECONDS
    expect(computeLiveTimes(base, 999)).toEqual({
      chaserTime: 0,
      hiderTime: TOTAL_POOL_SECONDS,
    });

    // Non-chasing phases freeze clocks at baseTimes
    expect(computeLiveTimes({ ...base, phase: 'hiding' }, 15)).toEqual({
      chaserTime: 40,
      hiderTime: 80,
    });
    expect(computeLiveTimes({ ...base, phase: 'round-end' }, 15)).toEqual({
      chaserTime: 40,
      hiderTime: 80,
    });
  });

  it('snapshots and clamps times on round-end', () => {
    const chasing = {
      ...createLobbyTagState(),
      matchId: 2,
      turnNonce: 3,
      phase: 'chasing' as const,
      chaserPeerId: 'a',
      hiderPeerId: 'b',
      baseTimes: { a: 60, b: 60 },
    };

    const ended = createRoundEndState(chasing, -4, TOTAL_POOL_SECONDS + 20);
    expect(ended.phase).toBe('round-end');
    expect(ended.baseTimes).toEqual({ a: 0, b: TOTAL_POOL_SECONDS });
    expect(ended.winnerPeerId).toBeNull();
  });

  it('swaps chaser and hider roles while preserving matchId and baseTimes', () => {
    const roundEnd = {
      ...createLobbyTagState(),
      matchId: 3,
      turnNonce: 4,
      phase: 'round-end' as const,
      chaserPeerId: 'a',
      hiderPeerId: 'b',
      baseTimes: { a: 45, b: 75 },
    };

    const swapped = createRoleSwapState(roundEnd);
    expect(swapped.matchId).toBe(3);
    expect(swapped.turnNonce).toBe(5);
    expect(swapped.phase).toBe('hiding');
    expect(swapped.chaserPeerId).toBe('b');
    expect(swapped.hiderPeerId).toBe('a');
    expect(swapped.baseTimes).toEqual({ a: 45, b: 75 });
    expect(swapped.spawns.a).toBeDefined();
    expect(swapped.spawns.b).toBeDefined();
  });

  it('returns previous state unchanged when round-end or role-swap lacks peers', () => {
    const lobby = createLobbyTagState();
    expect(createRoundEndState(lobby, 10, 10)).toBe(lobby);
    expect(createRoleSwapState(lobby)).toBe(lobby);
  });
});
