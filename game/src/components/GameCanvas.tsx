import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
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
  type Vec3,
} from '@render/scene-shared';
import {
  createWorldColliderCache,
  rebuildWorldColliders,
  type WorldColliderCache,
} from '../collision/worldColliders';
import type { CushionBounceKind, DrawerId, Interactable } from '../interactions/interactables';
import type { PlayerPosePacket, RemotePlayerLiveState } from '../multiplayer/types';
import { itemLocalToWorld } from '../scene/itemTransform';
import {
  CHASER_SPEED_MULTIPLIER,
  type SpawnPoint,
  type TagPhase,
  type TagRole,
} from '../tag/tagGame';
import {
  createReplayPlaybackState,
  EndOfRoundReplay,
  type ReplayPlaybackState,
} from './EndOfRoundReplay';
import { GameSceneItem } from './GameSceneItem';
import { createPigeonCarryState, PigeonFlight, type PigeonCarryState } from './PigeonFlight';
import type { PlayableCharacterId } from './PlantCharacter';
import { type BounceLanding, PlayerController } from './PlayerController';
import { RemotePlayers } from './RemotePlayers';
import { SideTableBox } from './SideTableBox';
import { TagBot } from './TagBot';

export interface BotCanvasConfig {
  characterId: PlayableCharacterId;
  phase: TagPhase;
  turnNonce: number;
  botRole: TagRole | null;
  botSpawn: SpawnPoint | null;
  playerSpawn: SpawnPoint | null;
  localPoseRef: React.RefObject<PlayerPosePacket | null>;
  onCatchPlayer: () => void;
}

export interface GameCanvasProps {
  manifest: SceneManifest;
  characterId: PlayableCharacterId;
  playerName: string;
  respawnNonce: number;
  teleportTarget: { nonce: number; spawn: SpawnPoint } | null;
  movementLocked: boolean;
  freezeFrame: boolean;
  tagPhase: TagPhase;
  localRole: TagRole | null;
  localPoseRef: React.RefObject<PlayerPosePacket | null>;
  replayNonce: number;
  onReplayPlayingChange: (playing: boolean) => void;
  isShutIn: boolean;
  tagTargetPeerId: string | null;
  hideRemoteNameTags: boolean;
  onCatchHider: () => void;
  botConfig: BotCanvasConfig | null;
  closedCurtains: Record<string, boolean>;
  openSofaDrawers: Record<'left' | 'right', boolean>;
  openTableDrawers: Record<'left' | 'right', boolean>;
  sideTableLidOpen: boolean;
  /** Latest cushion bounce (nonce increments per press of E on a trampoline cushion). */
  cushionBounce: { nonce: number; cushionId: string | null; kind: CushionBounceKind };
  /** Increments each time the pigeon is fed: it carries the character to the Christmas tree. */
  pigeonFlightNonce: number;
  interactables: readonly Interactable[];
  remotePeerIds: string[];
  remotePosesRef: React.RefObject<Map<string, RemotePlayerLiveState>>;
  onInteractKeyChange: (key: string | null) => void;
  onCompartmentChange: (drawerId: DrawerId | null) => void;
  onLocalPoseUpdate: (pose: PlayerPosePacket) => void;
}

/**
 * Coffee table model's top surface, in item-local meters before scale (from coffee-table.glb):
 * top at y ≈ 0.45, footprint ±0.426 × ±0.246. Landing spots are inset from the edges.
 */
const TABLE_TOP_Y = 0.45;
const TABLE_TOP_HALF_X = 0.426;
const TABLE_TOP_HALF_Z = 0.246;
const TABLE_LANDING_INSET = 0.1;

/** Christmas tree's highest point (its topper's tip), item-local meters (from christmas-tree.glb). */
const TREE_TIP_LOCAL: [number, number, number] = [0.085, 1.85, 0.027];
/** Small top platform on the tree's tip: the pigeon sets the character down on it. */
const TREE_PERCH_RADIUS = 0.12;
/**
 * The tree's hitbox: invisible one-way platforms, concentric circles that shrink towards the
 * top, in item-local meters (tops of each disc, measured against christmas-tree.glb's branch
 * spread). With the tree at scale 0.73 they sit ≈ 0.30 / 0.62 / 0.92 / 1.18 m up, so each is
 * one jump (≈ 0.53 m) above the last. You jump up through them and land on them from above.
 */
const TREE_PLATFORMS_LOCAL: Array<{ y: number; radius: number }> = [
  { y: 0.41, radius: 0.49 },
  { y: 0.85, radius: 0.4 },
  { y: 1.26, radius: 0.3 },
  { y: 1.62, radius: 0.21 },
];
/** Platform thickness (well under ONE_WAY_MAX_PART_HEIGHT, so they count as one-way boards). */
const TREE_PLATFORM_THICK = 0.02;

/**
 * Invisible lower skirt flush with a sofa's widest overhang (seat lip and armrests) so a
 * character on the floor cannot walk under the overhang and bonk their head when jumping up
 * onto the sofa. Ignored by camera rays and disabled automatically while inside a sofa drawer.
 */
function SofaOverhangSkirt({
  sofa,
  size,
  offsetZ = 0,
}: {
  sofa: SceneItem;
  size: [number, number, number];
  offsetZ?: number;
}) {
  return (
    <group position={sofa.position} rotation={sofa.rotation} scale={sofa.scale}>
      <mesh position={[0, size[1] / 2, offsetZ]} visible={false} userData={{ cameraIgnore: true }}>
        <boxGeometry args={size} />
        <meshBasicMaterial />
      </mesh>
    </group>
  );
}

/** Invisible one-way discs forming the Christmas tree's hitbox, plus the perch at its tip. */
function ChristmasTreePlatforms({ tree, tip }: { tree: SceneItem; tip: Vec3 }) {
  const [tx, ty, tz] = tree.position;
  const sy = tree.scale[1];
  const sxz = Math.max(tree.scale[0], tree.scale[2]);
  const discs = [
    ...TREE_PLATFORMS_LOCAL.map(({ y, radius }) => ({
      key: `tier-${y}`,
      position: [tx, ty + y * sy - TREE_PLATFORM_THICK / 2, tz] as Vec3,
      radius: radius * sxz,
    })),
    {
      key: 'perch',
      position: [tip[0], tip[1] - TREE_PLATFORM_THICK / 2, tip[2]] as Vec3,
      radius: TREE_PERCH_RADIUS * sxz,
    },
  ];
  // Named so the controller treats every disc as a one-way board, never stops the camera on them
  return (
    <group name="christmas-tree-platforms">
      {discs.map((disc) => (
        <mesh
          key={disc.key}
          position={disc.position}
          visible={false}
          userData={{ cameraIgnore: true }}
        >
          <cylinderGeometry args={[disc.radius, disc.radius, TREE_PLATFORM_THICK, 32]} />
          <meshBasicMaterial />
        </mesh>
      ))}
    </group>
  );
}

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
    // Damped spring: squash down along world Y first, then wobble back to rest
    const squash = 0.38 * Math.exp(-6 * t) * Math.cos(t * 22);
    const isFlat = Math.abs(state.obj.rotation.x) > 0.7;
    if (isFlat) {
      state.obj.scale.set(
        state.base.x * (1 + squash * 0.35),
        state.base.y * (1 + squash * 0.35),
        state.base.z * (1 - squash),
      );
    } else {
      state.obj.scale.set(
        state.base.x * (1 + squash * 0.35),
        state.base.y * (1 - squash),
        state.base.z * (1 + squash * 0.35),
      );
    }
  });

  return null;
}

const FAIRY_COLORS = ['#fff4d2', '#cfe8ff', '#ffe08a', '#ffd6e8'];

function ChristmasTreeFairyLights({ item }: { item: SceneItem }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const bulbs = useMemo(() => {
    const list: Array<{
      pos: [number, number, number];
      color: THREE.Color;
      phase: number;
    }> = [];
    const count = 44;
    for (let i = 0; i < count; i += 1) {
      const t = i / (count - 1);
      const y = 0.34 + t * 1.42;
      const radius = 0.45 * (1 - t * 0.86) + 0.02;
      const angle = i * 2.15;
      list.push({
        pos: [Math.cos(angle) * radius, y, Math.sin(angle) * radius],
        color: new THREE.Color(FAIRY_COLORS[i % FAIRY_COLORS.length]),
        phase: i * 0.73,
      });
    }
    return list;
  }, []);

  const enabled = Boolean(item.light?.enabled);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh || !enabled) return;
    for (let i = 0; i < bulbs.length; i += 1) {
      mesh.setColorAt(i, bulbs[i].color);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [bulbs, enabled]);

  useFrame(({ clock }) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const elapsed = clock.elapsedTime;
    for (let i = 0; i < bulbs.length; i += 1) {
      const bulb = bulbs[i];
      const pulse = 0.78 + 0.32 * Math.sin(elapsed * 3.4 + bulb.phase);
      dummy.position.set(bulb.pos[0], bulb.pos[1], bulb.pos[2]);
      dummy.scale.setScalar(pulse);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  if (!enabled) return null;

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, bulbs.length]}
      position={item.position}
      rotation={item.rotation}
      scale={item.scale}
      frustumCulled={false}
      userData={{ nonCollidable: true }}
    >
      <sphereGeometry args={[0.017, 8, 8]} />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

/**
 * Freezes point-light cube shadow maps (2 lights × 6 faces = 12 passes/frame)
 * and only re-bakes them while GLBs stream in. Lights stay mounted when switched off
 * (see GameSceneItem), so toggling one leaves the baked shadow maps valid.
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

export const GameCanvas = memo(function GameCanvas({
  manifest,
  characterId,
  playerName,
  respawnNonce,
  teleportTarget,
  movementLocked,
  freezeFrame,
  tagPhase,
  localRole,
  localPoseRef,
  replayNonce,
  onReplayPlayingChange,
  isShutIn,
  tagTargetPeerId,
  hideRemoteNameTags,
  onCatchHider,
  botConfig,
  closedCurtains,
  openSofaDrawers,
  openTableDrawers,
  sideTableLidOpen,
  cushionBounce,
  pigeonFlightNonce,
  interactables,
  remotePeerIds,
  remotePosesRef,
  onInteractKeyChange,
  onCompartmentChange,
  onLocalPoseUpdate,
}: GameCanvasProps) {
  const worldGroupRef = useRef<THREE.Group>(null);
  const colliderCacheRef = useRef<WorldColliderCache>(createWorldColliderCache());
  const rebuildRafRef = useRef<number | null>(null);

  const scheduleColliderRebuild = useCallback(() => {
    if (rebuildRafRef.current !== null) return;
    rebuildRafRef.current = window.requestAnimationFrame(() => {
      rebuildRafRef.current = null;
      const world = worldGroupRef.current;
      if (world) {
        rebuildWorldColliders(world, colliderCacheRef.current);
      }
    });
  }, []);

  useEffect(() => {
    scheduleColliderRebuild();
    return () => {
      if (rebuildRafRef.current !== null) {
        window.cancelAnimationFrame(rebuildRafRef.current);
        rebuildRafRef.current = null;
      }
    };
  }, [scheduleColliderRebuild]);
  const christmasTree = manifest.items.find((item) => item.id === 'christmas-tree') ?? null;
  const windowSofa = manifest.items.find((item) => item.id === 'sofa') ?? null;
  const sofaBed = manifest.items.find((item) => item.id === 'sofa-2') ?? null;
  const coffeeTable = manifest.items.find((item) => item.id === 'coffee-table') ?? null;
  const pigeon = manifest.items.find((item) => item.id === 'pigeon') ?? null;
  const pigeonCarryRef = useRef<PigeonCarryState>(createPigeonCarryState());
  const localCameraRef = useRef({ camYaw: 0, camPitch: 0.28 });
  const replayPlaybackRef = useRef<ReplayPlaybackState>(createReplayPlaybackState());

  /** World position of the Christmas tree's tip: top of the perch the pigeon lands you on. */
  const treeTop = useMemo<Vec3 | null>(() => {
    if (!christmasTree) return null;
    return itemLocalToWorld(christmasTree, TREE_TIP_LOCAL);
  }, [christmasTree]);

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
      gl={{
        powerPreference: 'high-performance',
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 0.85,
      }}
      camera={{ position: [0, 0.7, 2.0], fov: 58, near: 0.03, far: 100 }}
    >
      <StaticShadowManager />
      <SceneLighting manifest={manifest} showContactShadows={false} />

      <Bvh firstHitOnly>
        <group ref={worldGroupRef} name="explorable-world">
          <RoomShell room={manifest.room} closedCurtains={closedCurtains} />
          {manifest.items.map((item) =>
            item.id === 'side-table' ? (
              <SideTableBox
                key={item.id}
                item={item}
                isOpen={sideTableLidOpen}
                onModelLoaded={scheduleColliderRebuild}
              />
            ) : (
              <GameSceneItem
                key={item.id}
                item={item}
                onModelLoaded={scheduleColliderRebuild}
              />
            ),
          )}
          {/* Collidable so the chameleon can climb in and be shut inside the sofa / table */}
          {windowSofa && (
            <>
              <SofaCompartments sofa={windowSofa} openDrawers={openSofaDrawers} collidable />
              {/* Stop back at z = -0.42 so the floor-level passage behind the sofa stays open */}
              <SofaOverhangSkirt sofa={windowSofa} size={[1.75, 0.26, 0.945]} offsetZ={0.0525} />
            </>
          )}
          {sofaBed && <SofaOverhangSkirt sofa={sofaBed} size={[1.65, 0.24, 0.871]} />}
          {christmasTree && treeTop && (
            <ChristmasTreePlatforms tree={christmasTree} tip={treeTop} />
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
      {pigeon && treeTop && (
        <PigeonFlight
          worldGroupRef={worldGroupRef}
          pigeon={pigeon}
          landingPos={treeTop}
          flightNonce={pigeonFlightNonce}
          carryRef={pigeonCarryRef}
        />
      )}

      <PlayerController
        room={manifest.room}
        colliderCacheRef={colliderCacheRef}
        characterId={characterId}
        playerName={playerName}
        respawnNonce={respawnNonce}
        teleportTarget={teleportTarget}
        movementLocked={movementLocked}
        speedMultiplier={localRole === 'chaser' ? CHASER_SPEED_MULTIPLIER : 1}
        freezeFrame={freezeFrame}
        localCameraRef={localCameraRef}
        replayPlaybackRef={replayPlaybackRef}
        isShutIn={isShutIn}
        tagTargetPeerId={tagTargetPeerId}
        remotePosesRef={remotePosesRef}
        onCatchHider={onCatchHider}
        interactables={interactables}
        bounceLanding={bounceLanding}
        bounceNonce={cushionBounce.nonce}
        bounceKind={cushionBounce.kind}
        carryRef={pigeonCarryRef}
        onInteractKeyChange={onInteractKeyChange}
        onCompartmentChange={onCompartmentChange}
        onLocalPoseUpdate={onLocalPoseUpdate}
      />

      {botConfig && (
        <TagBot
          colliderCacheRef={colliderCacheRef}
          remotePosesRef={remotePosesRef}
          characterId={botConfig.characterId}
          phase={botConfig.phase}
          turnNonce={botConfig.turnNonce}
          botRole={botConfig.botRole}
          botSpawn={botConfig.botSpawn}
          playerSpawn={botConfig.playerSpawn}
          localPoseRef={botConfig.localPoseRef}
          onCatchPlayer={botConfig.onCatchPlayer}
        />
      )}

      <EndOfRoundReplay
        room={manifest.room}
        phase={tagPhase}
        localRole={localRole}
        opponentPeerId={remotePeerIds[0] ?? null}
        localPoseRef={localPoseRef}
        localCameraRef={localCameraRef}
        remotePosesRef={remotePosesRef}
        playbackRef={replayPlaybackRef}
        replayNonce={replayNonce}
        onReplayPlayingChange={onReplayPlayingChange}
      />

      <RemotePlayers
        peerIds={remotePeerIds}
        remotePosesRef={remotePosesRef}
        hideNameTags={hideRemoteNameTags}
        freezeFrame={freezeFrame}
        replayPlaybackRef={replayPlaybackRef}
      />
    </Canvas>
  );
});
