export type TagPhase = 'lobby' | 'hiding' | 'chasing' | 'round-end' | 'finished';
export type TagRole = 'chaser' | 'hider';

export interface SpawnPoint {
  x: number;
  y: number;
  z: number;
  /** Facing yaw in radians (camera sits behind at yaw + PI). */
  yaw: number;
}

export interface TagGameState {
  /** Increments on every new match (initial start or Play Again). */
  matchId: number;
  /** Increments on match start and every role reversal (triggers teleport + 10s hide). */
  turnNonce: number;
  phase: TagPhase;
  chaserPeerId: string | null;
  hiderPeerId: string | null;
  /** Remaining seconds for each peerId, snapshotted at the start of the current phase. */
  baseTimes: Record<string, number>;
  /** Assigned opposite-corner spawn for each peerId for the current turn. */
  spawns: Record<string, SpawnPoint>;
  winnerPeerId: string | null;
}

export const STARTING_SECONDS = 60;
export const TOTAL_POOL_SECONDS = STARTING_SECONDS * 2;
export const HIDE_DURATION_SECONDS = 10;
/** Total time for the end-of-round 3s replay + fully lit freeze-frame before roles reverse. */
export const ROUND_END_DURATION_SECONDS = 5.5;
/** Center-to-center distance (meters) at which the chaser auto-tags the hider. */
export const TAG_PROXIMITY_DIST = 0.13;
/** Speed multiplier applied to the chaser so they are marginally faster than the hider. */
export const CHASER_SPEED_MULTIPLIER = 1.1;

function facingCenterYaw(x: number, z: number): number {
  return Math.atan2(-x, -z);
}

function makeSpawn(x: number, y: number, z: number): SpawnPoint {
  return { x, y, z, yaw: facingCenterYaw(x, z) };
}

/**
 * Explicit unobstructed opposite-side spawn pairs in the 5.03 x 3.08 m living room,
 * mixing floor corners and elevated perches (tables, sofas, shelf, wooden box, Christmas tree):
 *  - Pair 0: Back-Left floor (behind dining chairs) <-> Front-Right floor (window/radiator pocket)
 *  - Pair 1: Front-Left floor (beside Christmas tree) <-> Back-Right floor (by wooden shelf)
 *  - Pair 2: Dining Table top (0.80 m) <-> Wooden Shelf top (1.40 m, beside the pigeon)
 *  - Pair 3: Christmas Tree mid-tier (0.64 m) <-> Wooden Box top (0.50 m)
 *  - Pair 4: Christmas Tree upper tier (0.94 m) <-> Coffee Table top (0.59 m)
 *  - Pair 5: Dining Table top (0.80 m) <-> Window Sofa seat (0.45 m, between blue cushions)
 *  - Pair 6: Sofa Bed seat (0.34 m, between striped cushions) <-> Front-Left floor (beside tree)
 */
const OPPOSITE_CORNER_PAIRS: ReadonlyArray<readonly [SpawnPoint, SpawnPoint]> = [
  [makeSpawn(-2.28, 0.04, -1.3), makeSpawn(1.25, 0.04, 1.22)],
  [makeSpawn(-2.28, 0.04, 1.28), makeSpawn(1.93, 0.04, -1.34)],
  [makeSpawn(-1.67, 0.8, -0.34), makeSpawn(2.26, 1.4, -1.28)],
  [makeSpawn(-1.82, 0.64, 1.1), makeSpawn(1.5, 0.5, -0.92)],
  [makeSpawn(-1.82, 0.94, 1.1), makeSpawn(0.79, 0.59, 0.25)],
  [makeSpawn(-1.67, 0.8, -0.34), makeSpawn(1.65, 0.45, 0.36)],
  [makeSpawn(0.35, 0.34, -0.78), makeSpawn(-2.28, 0.04, 1.28)],
];

export function pickRandomOppositeSpawns(
  peerA: string,
  peerB: string,
): Record<string, SpawnPoint> {
  const pair = OPPOSITE_CORNER_PAIRS[Math.floor(Math.random() * OPPOSITE_CORNER_PAIRS.length)];
  const flip = Math.random() < 0.5;
  return {
    [peerA]: flip ? pair[1] : pair[0],
    [peerB]: flip ? pair[0] : pair[1],
  };
}

export function createLobbyTagState(): TagGameState {
  return {
    matchId: 0,
    turnNonce: 0,
    phase: 'lobby',
    chaserPeerId: null,
    hiderPeerId: null,
    baseTimes: {},
    spawns: {},
    winnerPeerId: null,
  };
}

export function createMatchStartState(
  prev: TagGameState,
  peerA: string,
  peerB: string,
): TagGameState {
  const aIsChaser = Math.random() < 0.5;
  const chaserPeerId = aIsChaser ? peerA : peerB;
  const hiderPeerId = aIsChaser ? peerB : peerA;
  return {
    matchId: prev.matchId + 1,
    turnNonce: prev.turnNonce + 1,
    phase: 'hiding',
    chaserPeerId,
    hiderPeerId,
    baseTimes: {
      [chaserPeerId]: STARTING_SECONDS,
      [hiderPeerId]: STARTING_SECONDS,
    },
    spawns: pickRandomOppositeSpawns(chaserPeerId, hiderPeerId),
    winnerPeerId: null,
  };
}

export function createRoundEndState(
  prev: TagGameState,
  chaserRemainingSec: number,
  hiderRemainingSec: number,
): TagGameState {
  if (!prev.chaserPeerId || !prev.hiderPeerId) return prev;
  const clampedChaser = Math.max(0, Math.min(TOTAL_POOL_SECONDS, chaserRemainingSec));
  const clampedHider = Math.max(0, Math.min(TOTAL_POOL_SECONDS, hiderRemainingSec));
  return {
    ...prev,
    phase: 'round-end',
    baseTimes: {
      [prev.chaserPeerId]: clampedChaser,
      [prev.hiderPeerId]: clampedHider,
    },
    winnerPeerId: null,
  };
}

export function createRoleSwapState(prev: TagGameState): TagGameState {
  if (!prev.chaserPeerId || !prev.hiderPeerId) return prev;
  const nextChaser = prev.hiderPeerId;
  const nextHider = prev.chaserPeerId;
  return {
    matchId: prev.matchId,
    turnNonce: prev.turnNonce + 1,
    phase: 'hiding',
    chaserPeerId: nextChaser,
    hiderPeerId: nextHider,
    baseTimes: { ...prev.baseTimes },
    spawns: pickRandomOppositeSpawns(nextChaser, nextHider),
    winnerPeerId: null,
  };
}

export function computeLiveTimes(
  state: TagGameState,
  phaseElapsedSec: number,
): { chaserTime: number; hiderTime: number } {
  const baseChaser = state.chaserPeerId
    ? (state.baseTimes[state.chaserPeerId] ?? STARTING_SECONDS)
    : STARTING_SECONDS;
  const baseHider = state.hiderPeerId
    ? (state.baseTimes[state.hiderPeerId] ?? STARTING_SECONDS)
    : STARTING_SECONDS;

  if (state.phase !== 'chasing') {
    return { chaserTime: baseChaser, hiderTime: baseHider };
  }

  const elapsed = Math.max(0, phaseElapsedSec);
  const chaserTime = Math.max(0, baseChaser - elapsed);
  const actualDrained = baseChaser - chaserTime;
  const hiderTime = Math.min(TOTAL_POOL_SECONDS, baseHider + actualDrained);
  return { chaserTime, hiderTime };
}
