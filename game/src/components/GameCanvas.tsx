import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Bvh } from '@react-three/drei';
import * as THREE from 'three';
import {
  CoffeeTableCompartments,
  RoomShell,
  SceneLighting,
  SofaCompartments,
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
import type { NormalizedRoomState } from '../room/roomStateUtils';
import { itemLocalToWorld } from '../scene/itemTransform';
import {
  createReplayPlaybackState,
  type ReplayPlaybackState,
} from '../tag/replayBuffer';
import {
  CHASER_SPEED_MULTIPLIER,
  type SpawnPoint,
  type TagPhase,
  type TagRole,
} from '../tag/tagGame';
import { EndOfRoundReplay } from './EndOfRoundReplay';
import { GameSceneItem } from './GameSceneItem';
import { createPigeonCarryState, PigeonFlight, type PigeonCarryState } from './PigeonFlight';
import type { PlayableCharacterId } from './PlantCharacter';
import { PlayerController } from './PlayerController';
import { RemotePlayers } from './RemotePlayers';
import {
  ChristmasTreeFairyLights,
  ChristmasTreePlatforms,
  computeCoffeeTableBounceLanding,
  CushionSquash,
  FrameRateCap,
  SOFA_BED_SKIRT_FOOTPRINT,
  SofaOverhangSkirt,
  StaticShadowManager,
  TREE_TIP_LOCAL,
  WoodenShelfPlatforms,
} from './RoomSceneExtras';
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
  roomState: NormalizedRoomState;
  /** Latest cushion bounce (nonce increments per press of E on a trampoline cushion). */
  cushionBounce: { nonce: number; cushionId: string | null; kind: CushionBounceKind };
  /** Visual squash animation on a cushion (triggers for both local and remote bounces). */
  cushionSquash: { nonce: number; cushionId: string | null };
  /** Increments each time the local player feeds the pigeon. */
  pigeonFlightNonce: number;
  /** Triggered when a remote player feeds the pigeon (visual flight animation only). */
  remotePigeonFlight: { nonce: number; pickupPos: [number, number, number] } | null;
  interactables: readonly Interactable[];
  remotePeerIds: string[];
  remotePosesRef: React.RefObject<Map<string, RemotePlayerLiveState>>;
  onInteractKeyChange: (key: string | null) => void;
  onCompartmentChange: (drawerId: DrawerId | null) => void;
  onSideTableBoxChange: (inside: boolean) => void;
  onLocalPoseUpdate: (pose: PlayerPosePacket) => void;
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
  roomState,
  cushionBounce,
  cushionSquash,
  pigeonFlightNonce,
  remotePigeonFlight,
  interactables,
  remotePeerIds,
  remotePosesRef,
  onInteractKeyChange,
  onCompartmentChange,
  onSideTableBoxChange,
  onLocalPoseUpdate,
}: GameCanvasProps) {
  const worldGroupRef = useRef<THREE.Group>(null);
  const colliderCacheRef = useRef<WorldColliderCache>(createWorldColliderCache());
  const rebuildRafRef = useRef<number | null>(null);
  const [shadowBakeNonce, setShadowBakeNonce] = useState(0);

  const scheduleColliderRebuild = useCallback(() => {
    if (rebuildRafRef.current !== null) return;
    rebuildRafRef.current = window.requestAnimationFrame(() => {
      rebuildRafRef.current = null;
      const world = worldGroupRef.current;
      if (world) {
        rebuildWorldColliders(world, colliderCacheRef.current);
        setShadowBakeNonce((n) => n + 1);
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
  const sideTable = manifest.items.find((item) => item.id === 'side-table') ?? null;
  const woodenShelf = manifest.items.find((item) => item.id === 'wooden-shelf') ?? null;
  const pigeon = manifest.items.find((item) => item.id === 'pigeon') ?? null;
  const pigeonCarryRef = useRef<PigeonCarryState>(createPigeonCarryState());
  const localCameraRef = useRef({ camYaw: 0, camPitch: 0.28 });
  const replayPlaybackRef = useRef<ReplayPlaybackState>(createReplayPlaybackState());

  /** World position of the Christmas tree's tip: top of the perch the pigeon lands you on. */
  const treeTop = useMemo<Vec3 | null>(() => {
    if (!christmasTree) return null;
    return itemLocalToWorld(christmasTree, TREE_TIP_LOCAL);
  }, [christmasTree]);

  const bounceLanding = useMemo(
    () => computeCoffeeTableBounceLanding(coffeeTable),
    [coffeeTable],
  );

  return (
    <Canvas
      frameloop="never"
      shadows
      dpr={1}
      gl={{
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 0.85,
      }}
      camera={{ position: [0, 0.7, 2.0], fov: 58, near: 0.03, far: 100 }}
    >
      <FrameRateCap maxFps={60} />
      <StaticShadowManager bakeNonce={shadowBakeNonce} />
      <SceneLighting manifest={manifest} showContactShadows={false} />

      <Bvh firstHitOnly>
        <group ref={worldGroupRef} name="explorable-world">
          <RoomShell room={manifest.room} closedCurtains={roomState.closedCurtains} />
          {manifest.items.map((item) =>
            item.id === 'side-table' ? (
              <SideTableBox
                key={item.id}
                item={item}
                isOpen={roomState.sideTableLidOpen}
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
          {/* Collidable so the character can climb in and be shut inside the sofa / table */}
          {windowSofa && (
            <>
              <SofaCompartments
                sofa={windowSofa}
                openDrawers={roomState.openSofaDrawers}
                collidable
              />
              {/* Stop back at z = -0.42 so the floor-level passage behind the sofa stays open */}
              <SofaOverhangSkirt sofa={windowSofa} size={[1.75, 0.26, 0.945]} offsetZ={0.0525} />
            </>
          )}
          {sofaBed && (
            <SofaOverhangSkirt
              sofa={sofaBed}
              footprint={SOFA_BED_SKIRT_FOOTPRINT}
              height={0.24}
            />
          )}
          {christmasTree && treeTop && (
            <ChristmasTreePlatforms tree={christmasTree} tip={treeTop} />
          )}
          {woodenShelf && <WoodenShelfPlatforms shelf={woodenShelf} />}
          {coffeeTable && (
            <CoffeeTableCompartments
              table={coffeeTable}
              openDrawers={roomState.openTableDrawers}
              collidable
            />
          )}
        </group>
      </Bvh>

      {christmasTree && <ChristmasTreeFairyLights item={christmasTree} />}
      <CushionSquash worldGroupRef={worldGroupRef} bounce={cushionSquash} />
      {pigeon && treeTop && (
        <PigeonFlight
          worldGroupRef={worldGroupRef}
          pigeon={pigeon}
          landingPos={treeTop}
          flightNonce={pigeonFlightNonce}
          remoteFlight={remotePigeonFlight}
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
        sideTablePos={sideTable?.position ?? null}
        onInteractKeyChange={onInteractKeyChange}
        onCompartmentChange={onCompartmentChange}
        onSideTableBoxChange={onSideTableBoxChange}
        onLocalPoseUpdate={onLocalPoseUpdate}
      />

      {botConfig && (
        <TagBot
          room={manifest.room}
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
