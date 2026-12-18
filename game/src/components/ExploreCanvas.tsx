import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bvh } from '@react-three/drei';
import * as THREE from 'three';
import {
  CoffeeTableCompartments,
  RoomShell,
  SceneLighting,
  SofaCompartments,
  type SceneItem,
  type SceneManifest,
} from '@render/scene-shared';
import type { PlayerPosePacket, RemotePlayerLiveState } from '../multiplayer/types';
import {
  type BounceLanding,
  ChameleonController,
  type CushionTarget,
  type DrawerId,
  type DrawerTarget,
  type InteractTarget,
  type LightTarget,
} from './ChameleonController';
import { ExploreSceneItem } from './ExploreSceneItem';
import type { PlayableCharacterId } from './PlantCharacter';
import { RemotePlayers } from './RemotePlayers';

/** Wall switch item that flips a random ceiling light. */
const LIGHT_SWITCH_ID = 'light-switch';
/** Switch plate height in model units (its pivot is the plate's bottom edge). */
const LIGHT_SWITCH_HEIGHT = 0.086;
/** Vertical slack around the plate within which the character can press it. */
const LIGHT_SWITCH_REACH_MARGIN = 0.04;

/** Lamps and the tree are toggled directly; ceiling lights only via the wall switch. */
function isLightTargetItem(item: SceneItem): boolean {
  if (item.id === LIGHT_SWITCH_ID) return true;
  return Boolean(item.light) && !item.id.startsWith('ceiling-light');
}

export interface ExploreCanvasProps {
  manifest: SceneManifest;
  characterId: PlayableCharacterId;
  playerName: string;
  respawnNonce: number;
  closedCurtains: Record<string, boolean>;
  openSofaDrawers: Record<'left' | 'right', boolean>;
  openTableDrawers: Record<'left' | 'right', boolean>;
  /** Latest cushion bounce (nonce increments per press of E on a blue cushion). */
  cushionBounce: { nonce: number; cushionId: string | null };
  remotePeerIds: string[];
  remotePosesRef: React.RefObject<Map<string, RemotePlayerLiveState>>;
  onInteractTargetChange: (target: InteractTarget | null) => void;
  onCompartmentChange: (drawerId: DrawerId | null) => void;
  onLocalPoseUpdate: (pose: PlayerPosePacket) => void;
}

/** Blue cushions act as trampolines onto the coffee table. */
const TRAMPOLINE_CUSHION_IDS = ['blue-cushion', 'blue-cushion-2'];

/**
 * Coffee table model's top surface, in item-local meters before scale (from coffee-table.glb):
 * top at y ≈ 0.45, footprint ±0.426 × ±0.246. Landing spots are inset from the edges.
 */
const TABLE_TOP_Y = 0.45;
const TABLE_TOP_HALF_X = 0.426;
const TABLE_TOP_HALF_Z = 0.246;
const TABLE_LANDING_INSET = 0.1;

/** Squashes and springs back the cushion that was just bounced on (visual only). */
function CushionSquash({
  worldGroupRef,
  bounce,
}: {
  worldGroupRef: React.RefObject<THREE.Group | null>;
  bounce: { nonce: number; cushionId: string | null };
}) {
  const stateRef = useRef<{
    obj: THREE.Object3D;
    base: THREE.Vector3;
    elapsed: number;
  } | null>(null);

  useEffect(() => {
    if (bounce.nonce === 0 || !bounce.cushionId) return;
    const prev = stateRef.current;
    if (prev) prev.obj.scale.copy(prev.base);
    const obj = worldGroupRef.current?.getObjectByName(`scene-item-${bounce.cushionId}`);
    stateRef.current = obj ? { obj, base: obj.scale.clone(), elapsed: 0 } : null;
  }, [bounce.nonce, bounce.cushionId, worldGroupRef]);

  useFrame((_, delta) => {
    const state = stateRef.current;
    if (!state) return;
    state.elapsed += Math.min(delta, 0.05);
    const t = state.elapsed;
    if (t > 0.9) {
      state.obj.scale.copy(state.base);
      stateRef.current = null;
      return;
    }
    // Damped spring: squash down first, then wobble back to rest
    const squash = 0.38 * Math.exp(-6 * t) * Math.cos(t * 22);
    state.obj.scale.set(
      state.base.x * (1 + squash * 0.35),
      state.base.y * (1 - squash),
      state.base.z * (1 + squash * 0.35),
    );
  });

  return null;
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
 * and only re-bakes them while GLBs stream in. Lights stay mounted when switched off
 * (see ExploreSceneItem), so toggling one leaves the baked shadow maps valid.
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
  respawnNonce,
  closedCurtains,
  openSofaDrawers,
  openTableDrawers,
  cushionBounce,
  remotePeerIds,
  remotePosesRef,
  onInteractTargetChange,
  onCompartmentChange,
  onLocalPoseUpdate,
}: ExploreCanvasProps) {
  const worldGroupRef = useRef<THREE.Group>(null);
  const christmasTree = manifest.items.find((item) => item.id === 'christmas-tree') ?? null;
  const windowSofa = manifest.items.find((item) => item.id === 'sofa') ?? null;
  const coffeeTable = manifest.items.find((item) => item.id === 'coffee-table') ?? null;

  const lightTargetsKey = manifest.items
    .filter(isLightTargetItem)
    .map((item) => `${item.id}:${item.name}:${item.position.join(',')}`)
    .join('|');
  // biome-ignore lint/correctness/useExhaustiveDependencies: rebuilt only when lit items move
  const lightTargets = useMemo<LightTarget[]>(
    () =>
      manifest.items
        .filter(isLightTargetItem)
        .map((item) => ({
          itemId: item.id,
          label:
            item.id === 'christmas-tree'
              ? 'Christmas Tree lights'
              : item.id === LIGHT_SWITCH_ID
                ? 'Light Switch'
                : item.name,
          position: item.position,
          reach: item.id === 'christmas-tree' ? 0.58 : 0.5,
          isSwitch: item.id === LIGHT_SWITCH_ID,
          // The switch is high on the wall: only reachable mid-jump from the sofa back below it
          reachHeight:
            item.id === LIGHT_SWITCH_ID
              ? ([
                  item.position[1] - LIGHT_SWITCH_REACH_MARGIN,
                  item.position[1] + LIGHT_SWITCH_HEIGHT * item.scale[1] + LIGHT_SWITCH_REACH_MARGIN,
                ] as [number, number])
              : undefined,
        })),
    [lightTargetsKey],
  );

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

  const cushions = useMemo<CushionTarget[]>(
    () =>
      manifest.items
        .filter((item) => TRAMPOLINE_CUSHION_IDS.includes(item.id))
        .map((item) => ({ cushionId: item.id, label: item.name, position: item.position })),
    [manifest.items],
  );

  const bounceLanding = useMemo<BounceLanding | null>(() => {
    if (!coffeeTable) return null;
    const [sx, sy, sz] = coffeeTable.scale;
    const hx = Math.max(0, TABLE_TOP_HALF_X * sx - TABLE_LANDING_INSET);
    const hz = Math.max(0, TABLE_TOP_HALF_Z * sz - TABLE_LANDING_INSET);
    const cos = Math.abs(Math.cos(coffeeTable.rotation[1]));
    const sin = Math.abs(Math.sin(coffeeTable.rotation[1]));
    return {
      x: coffeeTable.position[0],
      y: coffeeTable.position[1] + TABLE_TOP_Y * sy,
      z: coffeeTable.position[2],
      halfX: cos * hx + sin * hz,
      halfZ: sin * hx + cos * hz,
    };
  }, [coffeeTable]);

  return (
    <Canvas
      shadows
      dpr={[1, 1.25]}
      gl={{ toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 0.85 }}
      camera={{ position: [0, 0.7, 2.0], fov: 58, near: 0.03, far: 100 }}
    >
      <StaticShadowManager />
      <SceneLighting manifest={manifest} showContactShadows={false} />

      <Bvh firstHitOnly>
        <group ref={worldGroupRef} name="explorable-world">
          <RoomShell room={manifest.room} closedCurtains={closedCurtains} />
          {manifest.items.map((item) => (
            <ExploreSceneItem key={item.id} item={item} />
          ))}
          {/* Collidable so the chameleon can climb in and be shut inside the sofa / table */}
          {windowSofa && (
            <SofaCompartments sofa={windowSofa} openDrawers={openSofaDrawers} collidable />
          )}
          {coffeeTable && (
            <CoffeeTableCompartments
              table={coffeeTable}
              openDrawers={openTableDrawers}
              collidable
            />
          )}
        </group>
      </Bvh>

      {christmasTree && <ChristmasTreeFairyLights item={christmasTree} />}
      <CushionSquash worldGroupRef={worldGroupRef} bounce={cushionBounce} />

      <ChameleonController
        room={manifest.room}
        worldGroupRef={worldGroupRef}
        characterId={characterId}
        playerName={playerName}
        respawnNonce={respawnNonce}
        lightTargets={lightTargets}
        drawers={drawers}
        cushions={cushions}
        bounceLanding={bounceLanding}
        bounceNonce={cushionBounce.nonce}
        onInteractTargetChange={onInteractTargetChange}
        onCompartmentChange={onCompartmentChange}
        onLocalPoseUpdate={onLocalPoseUpdate}
      />

      <RemotePlayers peerIds={remotePeerIds} remotePosesRef={remotePosesRef} />
    </Canvas>
  );
}
