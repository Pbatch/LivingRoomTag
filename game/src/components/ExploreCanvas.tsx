import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bvh } from '@react-three/drei';
import * as THREE from 'three';
import {
  CoffeeTableCompartments,
  RoomShell,
  SceneLighting,
  SofaCompartments,
  StaticSceneItem,
  type SceneItem,
  type SceneManifest,
} from '@render/scene-shared';
import type { PlayerPosePacket, RemotePlayerLiveState } from '../multiplayer/types';
import {
  ChameleonController,
  type DrawerTarget,
  type InteractTarget,
} from './ChameleonController';
import type { PlayableCharacterId } from './PlantCharacter';
import { RemotePlayers } from './RemotePlayers';

export interface ExploreCanvasProps {
  manifest: SceneManifest;
  characterId: PlayableCharacterId;
  playerName: string;
  isCrouching: boolean;
  respawnNonce: number;
  closedCurtains: Record<string, boolean>;
  openSofaDrawers: Record<'left' | 'right', boolean>;
  openTableDrawers: Record<'left' | 'right', boolean>;
  remotePeerIds: string[];
  remotePosesRef: React.RefObject<Map<string, RemotePlayerLiveState>>;
  onInteractTargetChange: (target: InteractTarget | null) => void;
  onLocalPoseUpdate: (pose: PlayerPosePacket) => void;
}

const FAIRY_COLORS = ['#fff4d2', '#cfe8ff', '#ffe08a', '#ffd6e8'];

function ChristmasTreeFairyLights({ item }: { item: SceneItem }) {
  const groupRef = useRef<THREE.Group>(null);

  const bulbs = useMemo(() => {
    const list: Array<{
      id: number;
      pos: [number, number, number];
      color: string;
      phase: number;
    }> = [];
    const count = 44;
    for (let i = 0; i < count; i += 1) {
      const t = i / (count - 1);
      const y = 0.34 + t * 1.42;
      const radius = 0.45 * (1 - t * 0.86) + 0.02;
      const angle = i * 2.15;
      list.push({
        id: i,
        pos: [Math.cos(angle) * radius, y, Math.sin(angle) * radius],
        color: FAIRY_COLORS[i % FAIRY_COLORS.length],
        phase: i * 0.73,
      });
    }
    return list;
  }, []);

  useFrame(({ clock }) => {
    const group = groupRef.current;
    if (!group) return;
    const elapsed = clock.elapsedTime;
    for (let i = 0; i < group.children.length; i += 1) {
      const child = group.children[i];
      if (!(child instanceof THREE.Mesh)) continue;
      const pulse = 0.78 + 0.32 * Math.sin(elapsed * 3.4 + bulbs[i].phase);
      child.scale.setScalar(pulse);
    }
  });

  if (!item.light?.enabled) return null;

  return (
    <group
      ref={groupRef}
      position={item.position}
      rotation={item.rotation}
      scale={item.scale}
      userData={{ nonCollidable: true }}
    >
      {bulbs.map((bulb) => (
        <mesh key={bulb.id} position={bulb.pos} userData={{ nonCollidable: true }}>
          <sphereGeometry args={[0.017, 8, 8]} />
          <meshBasicMaterial color={bulb.color} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Freezes point-light cube shadow maps (2 lights × 6 faces = 12 passes/frame)
 * and only re-bakes them while GLBs stream in or when room lights toggle.
 */
function StaticShadowManager() {
  const { gl } = useThree();

  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;

    const timers = [
      window.setTimeout(() => {
        gl.shadowMap.needsUpdate = true;
      }, 350),
      window.setTimeout(() => {
        gl.shadowMap.needsUpdate = true;
      }, 1100),
      window.setTimeout(() => {
        gl.shadowMap.needsUpdate = true;
      }, 2400),
    ];

    return () => {
      for (const t of timers) {
        window.clearTimeout(t);
      }
      gl.shadowMap.autoUpdate = true;
    };
  }, [gl]);

  return null;
}

export function ExploreCanvas({
  manifest,
  characterId,
  playerName,
  isCrouching,
  respawnNonce,
  closedCurtains,
  openSofaDrawers,
  openTableDrawers,
  remotePeerIds,
  remotePosesRef,
  onInteractTargetChange,
  onLocalPoseUpdate,
}: ExploreCanvasProps) {
  const worldGroupRef = useRef<THREE.Group>(null);
  const christmasTree = manifest.items.find((item) => item.id === 'christmas-tree') ?? null;
  const windowSofa = manifest.items.find((item) => item.id === 'sofa') ?? null;
  const coffeeTable = manifest.items.find((item) => item.id === 'coffee-table') ?? null;

  const drawers = useMemo<DrawerTarget[]>(() => {
    const targets: DrawerTarget[] = [];

    const toItemWorld = (
      item: SceneItem,
      yawOffset: number,
      lx: number,
      ly: number,
      lz: number,
    ): [number, number, number] => {
      const yaw = item.rotation[1] + yawOffset;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const [sx, sy, sz] = item.scale;
      const [px, py, pz] = item.position;
      const rx = lx * sx * cosY + lz * sz * sinY;
      const rz = -lx * sx * sinY + lz * sz * cosY;
      return [px + rx, py + ly * sy, pz + rz];
    };

    if (windowSofa) {
      targets.push(
        {
          drawerId: 'sofa-left',
          label: 'Left Sofa Compartment',
          position: toItemWorld(windowSofa, 0, -0.355, 0.11, openSofaDrawers.left ? 0.9 : 0.47),
        },
        {
          drawerId: 'sofa-right',
          label: 'Right Sofa Compartment',
          position: toItemWorld(windowSofa, 0, 0.355, 0.11, openSofaDrawers.right ? 0.9 : 0.47),
        },
      );
    }

    if (coffeeTable) {
      targets.push(
        {
          drawerId: 'table-left',
          label: 'Left Coffee Table Drawer',
          position: toItemWorld(
            coffeeTable,
            Math.PI,
            -0.18,
            0.135,
            openTableDrawers.left ? 0.495 : 0.256,
          ),
        },
        {
          drawerId: 'table-right',
          label: 'Right Coffee Table Drawer',
          position: toItemWorld(
            coffeeTable,
            Math.PI,
            0.18,
            0.135,
            openTableDrawers.right ? 0.495 : 0.256,
          ),
        },
      );
    }

    return targets;
  }, [
    windowSofa,
    coffeeTable,
    openSofaDrawers.left,
    openSofaDrawers.right,
    openTableDrawers.left,
    openTableDrawers.right,
  ]);

  const lightKey = manifest.items
    .filter((item) => Boolean(item.light))
    .map((item) => `${item.id}:${item.light?.enabled ? 1 : 0}`)
    .join(',');

  return (
    <Canvas
      shadows
      dpr={[1, 1.25]}
      gl={{ toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 0.85 }}
      camera={{ position: [0, 0.7, 2.0], fov: 58, near: 0.03, far: 100 }}
    >
      <StaticShadowManager key={lightKey} />
      <SceneLighting manifest={manifest} showContactShadows={false} />

      <Bvh firstHitOnly>
        <group ref={worldGroupRef} name="explorable-world">
          <RoomShell room={manifest.room} closedCurtains={closedCurtains} />
          {manifest.items.map((item) => (
            <StaticSceneItem key={item.id} item={item} />
          ))}
        </group>
      </Bvh>

      {christmasTree && <ChristmasTreeFairyLights item={christmasTree} />}
      {windowSofa && <SofaCompartments sofa={windowSofa} openDrawers={openSofaDrawers} />}
      {coffeeTable && <CoffeeTableCompartments table={coffeeTable} openDrawers={openTableDrawers} />}

      <ChameleonController
        room={manifest.room}
        worldGroupRef={worldGroupRef}
        characterId={characterId}
        playerName={playerName}
        isCrouching={isCrouching}
        respawnNonce={respawnNonce}
        christmasTreePos={christmasTree?.position ?? null}
        drawers={drawers}
        onInteractTargetChange={onInteractTargetChange}
        onLocalPoseUpdate={onLocalPoseUpdate}
      />

      <RemotePlayers peerIds={remotePeerIds} remotePosesRef={remotePosesRef} />
    </Canvas>
  );
}
