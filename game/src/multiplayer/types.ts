import type { ActorPose } from '../character/actorPose';
import type { PlayableCharacterId } from '../components/PlantCharacter';

export interface PlayerPosePacket extends ActorPose {
  inClosedCompartment?: boolean;
  characterId: PlayableCharacterId;
  name: string;
}

export interface SharedRoomState {
  /** Item id -> light on/off, for lights someone has toggled (others keep the scene default). */
  lightsOn: Record<string, boolean>;
  closedCurtains: Record<string, boolean>;
  openSofaDrawers: {
    left: boolean;
    right: boolean;
  };
  openTableDrawers?: {
    left: boolean;
    right: boolean;
  };
  sideTableLidOpen?: boolean;
}

export interface RemotePlayerLiveState extends PlayerPosePacket {
  peerId: string;
  lastSeenAt: number;
}

export type MultiplayerStatus = 'offline' | 'connecting' | 'waiting' | 'connected' | 'error';

export type RoomFxEvent =
  | { type: 'cushion-bounce'; cushionId: string }
  | { type: 'pigeon-flight'; pickupPos: [number, number, number] };

export interface TagCatchClaimPacket {
  turnNonce: number;
}
