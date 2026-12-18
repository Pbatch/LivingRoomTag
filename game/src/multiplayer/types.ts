import type { PlayableCharacterId } from '../components/PlantCharacter';

export interface PlayerPosePacket {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  vy: number;
  shadowDrop: number;
  grounded: boolean;
  crouching: boolean;
  sliding: boolean;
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
}

export interface RemotePlayerLiveState extends PlayerPosePacket {
  peerId: string;
  lastSeenAt: number;
}

export type MultiplayerStatus = 'offline' | 'connecting' | 'waiting' | 'connected' | 'error';
