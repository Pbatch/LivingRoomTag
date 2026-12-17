import { useRef, useState } from 'react';
import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { RemotePlayerLiveState } from '../multiplayer/types';
import { PlantCharacter, type PlayableCharacterId } from './PlantCharacter';

export interface RemotePlayersProps {
  peerIds: string[];
  remotePosesRef: React.RefObject<Map<string, RemotePlayerLiveState>>;
}

interface RemotePlayerAvatarProps {
  peerId: string;
  remotePosesRef: React.RefObject<Map<string, RemotePlayerLiveState>>;
}

function RemotePlayerAvatar({ peerId, remotePosesRef }: RemotePlayerAvatarProps) {
  const groupRef = useRef<THREE.Group>(null);
  const initializedRef = useRef(false);
  const characterIdRef = useRef<PlayableCharacterId>('mint');
  const displayNameRef = useRef<string>('Friend');

  const [characterId, setCharacterId] = useState<PlayableCharacterId>('mint');
  const [displayName, setDisplayName] = useState<string>('Friend');

  const motionRef = useRef({
    speed: 0,
    grounded: true,
    vy: 0,
    shadowDrop: 0,
    crouching: false,
    sliding: false,
  });

  const targetPosRef = useRef(new THREE.Vector3());

  useFrame((_, delta) => {
    const group = groupRef.current;
    if (!group) return;

    const live = remotePosesRef.current.get(peerId);
    if (!live) return;

    if (live.characterId !== characterIdRef.current) {
      characterIdRef.current = live.characterId;
      setCharacterId(live.characterId);
    }

    const nextName = live.name.trim() || 'Friend';
    if (nextName !== displayNameRef.current) {
      displayNameRef.current = nextName;
      setDisplayName(nextName);
    }

    const dt = Math.min(delta, 0.05);
    const targetPos = targetPosRef.current.set(live.x, live.y, live.z);

    if (!initializedRef.current) {
      initializedRef.current = true;
      group.position.copy(targetPos);
      group.rotation.y = live.yaw;
      group.visible = true;
    } else {
      const distSq = group.position.distanceToSquared(targetPos);
      if (distSq > 4.0) {
        // Snap on large teleport (e.g. respawn)
        group.position.copy(targetPos);
        group.rotation.y = live.yaw;
      } else {
        const lerpAlpha = 1 - Math.exp(-16 * dt);
        group.position.lerp(targetPos, lerpAlpha);
        const yawDiff = Math.atan2(
          Math.sin(live.yaw - group.rotation.y),
          Math.cos(live.yaw - group.rotation.y),
        );
        group.rotation.y += yawDiff * lerpAlpha;
      }
    }

    const motionAlpha = 1 - Math.exp(-18 * dt);
    const m = motionRef.current;
    m.speed = THREE.MathUtils.lerp(m.speed, live.speed, motionAlpha);
    m.vy = THREE.MathUtils.lerp(m.vy, live.vy, motionAlpha);
    m.shadowDrop = THREE.MathUtils.lerp(m.shadowDrop, live.shadowDrop, motionAlpha);
    m.grounded = live.grounded;
    m.crouching = live.crouching;
    m.sliding = live.sliding;
  });

  return (
    <group ref={groupRef} visible={false} userData={{ nonCollidable: true }}>
      <PlantCharacter characterId={characterId} motionRef={motionRef} />
      <Html
        position={[0, 0.2, 0]}
        center
        distanceFactor={1.4}
        style={{ pointerEvents: 'none', userSelect: 'none' }}
      >
        <div className="remote-player-tag">{displayName}</div>
      </Html>
    </group>
  );
}

export function RemotePlayers({ peerIds, remotePosesRef }: RemotePlayersProps) {
  return (
    <>
      {peerIds.map((peerId) => (
        <RemotePlayerAvatar key={peerId} peerId={peerId} remotePosesRef={remotePosesRef} />
      ))}
    </>
  );
}
