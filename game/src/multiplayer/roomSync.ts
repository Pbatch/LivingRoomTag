import { otherCharacterId, type PlayableCharacterId } from '../components/PlantCharacter';
import type { PlayerPosePacket } from './types';

export interface PeerAdmissionResult {
  admitted: boolean;
  isHost: boolean;
  assignedCharacterId: PlayableCharacterId | null;
  remotePeerIds: string[];
}

export function hasSignificantPoseChange(
  prev: PlayerPosePacket | null,
  next: PlayerPosePacket,
): boolean {
  if (!prev) return true;
  if (hasDiscreteStateChange(prev, next)) {
    return true;
  }
  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  const dz = next.z - prev.z;
  const dyaw = Math.abs(next.yaw - prev.yaw);
  return dx * dx + dy * dy + dz * dz > 1e-6 || dyaw > 0.005;
}

export function hasDiscreteStateChange(
  prev: PlayerPosePacket | null,
  next: PlayerPosePacket,
): boolean {
  if (!prev) return true;
  return (
    prev.characterId !== next.characterId ||
    prev.name !== next.name ||
    prev.grounded !== next.grounded ||
    prev.crouching !== next.crouching ||
    prev.sliding !== next.sliding ||
    Boolean(prev.inClosedCompartment) !== Boolean(next.inClosedCompartment)
  );
}

/**
 * Ranks self and peers by arrival time (breaking ties lexicographically by peerId),
 * admits the earliest `maxPlayers`, designates the earliest as host, and assigns the
 * second player the opposite character variant.
 */
export function rankAdmittedPeers({
  selfPeerId,
  selfJoinedAt,
  peerJoinedAt,
  peerCharacterIds,
  maxPlayers,
}: {
  selfPeerId: string;
  selfJoinedAt: number;
  peerJoinedAt: ReadonlyMap<string, number>;
  peerCharacterIds: ReadonlyMap<string, PlayableCharacterId>;
  maxPlayers: number;
}): PeerAdmissionResult {
  const ranked = [
    { peerId: selfPeerId, at: selfJoinedAt, isSelf: true },
    ...[...peerJoinedAt].map(([peerId, at]) => ({ peerId, at, isSelf: false })),
  ].sort((a, b) => a.at - b.at || a.peerId.localeCompare(b.peerId));

  const admitted = ranked.slice(0, maxPlayers);
  if (!admitted.some((entry) => entry.isSelf)) {
    return {
      admitted: false,
      isHost: false,
      assignedCharacterId: null,
      remotePeerIds: [],
    };
  }

  const first = admitted[0];
  const isHost = Boolean(first?.isSelf);
  let assignedCharacterId: PlayableCharacterId | null = null;
  if (!isHost && first) {
    const firstCharacter = peerCharacterIds.get(first.peerId);
    if (firstCharacter) {
      assignedCharacterId = otherCharacterId(firstCharacter);
    }
  }

  return {
    admitted: true,
    isHost,
    assignedCharacterId,
    remotePeerIds: admitted.filter((entry) => !entry.isSelf).map((entry) => entry.peerId),
  };
}
