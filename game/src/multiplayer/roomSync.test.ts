import { describe, expect, it } from 'vitest';
import {
  hasDiscreteStateChange,
  hasSignificantPoseChange,
  rankAdmittedPeers,
} from './roomSync';
import type { PlayerPosePacket } from './types';

function makePacket(overrides: Partial<PlayerPosePacket> = {}): PlayerPosePacket {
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
    inClosedCompartment: false,
    characterId: 'mint',
    name: 'James',
    ...overrides,
  };
}

describe('roomSync', () => {
  it('detects discrete state changes vs tiny position jitter', () => {
    const base = makePacket();
    expect(hasDiscreteStateChange(null, base)).toBe(true);
    expect(hasDiscreteStateChange(base, makePacket({ x: 1 }))).toBe(false);
    expect(hasDiscreteStateChange(base, makePacket({ crouching: true }))).toBe(true);
    expect(hasDiscreteStateChange(base, makePacket({ inClosedCompartment: true }))).toBe(true);

    expect(hasSignificantPoseChange(base, makePacket({ x: 0.0001, yaw: 0.001 }))).toBe(false);
    expect(hasSignificantPoseChange(base, makePacket({ x: 0.01 }))).toBe(true);
    expect(hasSignificantPoseChange(base, makePacket({ yaw: 0.02 }))).toBe(true);
  });

  it('elects the earliest arrival as host and assigns the second player the opposite character', () => {
    const hostView = rankAdmittedPeers({
      selfPeerId: 'peer-a',
      selfJoinedAt: 100,
      peerJoinedAt: new Map([['peer-b', 200]]),
      peerCharacterIds: new Map([['peer-b', 'pink']]),
      maxPlayers: 2,
    });
    expect(hostView).toEqual({
      admitted: true,
      isHost: true,
      assignedCharacterId: null,
      remotePeerIds: ['peer-b'],
    });

    const guestView = rankAdmittedPeers({
      selfPeerId: 'peer-b',
      selfJoinedAt: 200,
      peerJoinedAt: new Map([['peer-a', 100]]),
      peerCharacterIds: new Map([['peer-a', 'mint']]),
      maxPlayers: 2,
    });
    expect(guestView).toEqual({
      admitted: true,
      isHost: false,
      assignedCharacterId: 'pink',
      remotePeerIds: ['peer-a'],
    });
  });

  it('rejects a third player when the room is full and breaks timestamp ties by peerId', () => {
    const rejected = rankAdmittedPeers({
      selfPeerId: 'peer-c',
      selfJoinedAt: 300,
      peerJoinedAt: new Map([
        ['peer-a', 100],
        ['peer-b', 200],
      ]),
      peerCharacterIds: new Map([
        ['peer-a', 'mint'],
        ['peer-b', 'pink'],
      ]),
      maxPlayers: 2,
    });
    expect(rejected.admitted).toBe(false);

    const tieWinner = rankAdmittedPeers({
      selfPeerId: 'peer-a',
      selfJoinedAt: 100,
      peerJoinedAt: new Map([['peer-b', 100]]),
      peerCharacterIds: new Map([['peer-b', 'mint']]),
      maxPlayers: 2,
    });
    expect(tieWinner.isHost).toBe(true);
  });
});
