import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { SceneItem, Vec3 } from '@render/scene-shared';
import { createFramePacer } from '../math/framePacer';
import type { BounceLanding } from './PlayerController';

/**
 * Coffee table model's top surface, in item-local meters before scale (from coffee-table.glb):
 * top at y ≈ 0.45, footprint ±0.426 × ±0.246. Landing spots are inset from the edges.
 */
const TABLE_TOP_Y = 0.45;
const TABLE_TOP_HALF_X = 0.426;
const TABLE_TOP_HALF_Z = 0.246;
const TABLE_LANDING_INSET = 0.1;

/** Christmas tree's highest point (its topper's tip), item-local meters (from christmas-tree.glb). */
export const TREE_TIP_LOCAL: [number, number, number] = [0.085, 1.85, 0.027];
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
/** Default slab thickness for invisible one-way platforms. */
const PLATFORM_THICK = 0.02;

/**
 * The corner wooden shelf's 5 slatted tiers in item-local meters (measured from wooden-shelf.glb):
 * footprint 0.412 × 0.362 m, top surfaces at y = 0.13, 0.44, 0.75, 1.06, 1.37 m.
 * Kept separate from the visual GLB so mesh optimization/merging never breaks one-way climbing.
 */
const WOODEN_SHELF_TIERS_Y = [0.13, 0.44, 0.75, 1.06, 1.37] as const;
const WOODEN_SHELF_BOARD_WIDTH = 0.412;
const WOODEN_SHELF_BOARD_DEPTH = 0.362;

/**
 * Top-down `[x, z]` overhang footprint of `sofa-2.glb` (sofa-local meters). The sofa bed
 * tapers inward from 1.65 m wide at the front to 1.345 m wide at the back, so a tapered
 * skirt keeps its back corners from sticking out into the passage near the light switch.
 */
export const SOFA_BED_SKIRT_FOOTPRINT: ReadonlyArray<readonly [number, number]> = [
  [-0.825, 0.435],
  [0.825, 0.435],
  [0.825, 0.32],
  [0.7, -0.435],
  [-0.645, -0.435],
  [-0.825, 0.32],
];

export function computeCoffeeTableBounceLanding(coffeeTable: SceneItem | null): BounceLanding | null {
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
}

/**
 * Invisible lower skirt flush with a sofa's widest overhang (seat lip and armrests) so a
 * character on the floor cannot walk under the overhang and bonk their head when jumping up
 * onto the sofa. Ignored by camera rays and disabled automatically while inside a sofa drawer.
 */
export function SofaOverhangSkirt({
  sofa,
  size,
  offsetZ = 0,
  footprint,
  height,
}: {
  sofa: SceneItem;
  size?: [number, number, number];
  offsetZ?: number;
  /** Optional 2D `[x, z]` polygon in sofa-local meters (for tapered sofas). */
  footprint?: ReadonlyArray<readonly [number, number]>;
  height?: number;
}) {
  const extrudedGeometry = useMemo(() => {
    if (!footprint || footprint.length < 3 || !height) return null;
    const shape = new THREE.Shape();
    // Shape sits in XY and is rotated -PI/2 around X, so shape Y = -local Z.
    shape.moveTo(footprint[0][0], -footprint[0][1]);
    for (let i = 1; i < footprint.length; i += 1) {
      shape.lineTo(footprint[i][0], -footprint[i][1]);
    }
    shape.closePath();
    return new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  }, [footprint, height]);

  useEffect(() => {
    return () => {
      extrudedGeometry?.dispose();
    };
  }, [extrudedGeometry]);

  return (
    <group position={sofa.position} rotation={sofa.rotation} scale={sofa.scale}>
      {extrudedGeometry ? (
        <mesh
          geometry={extrudedGeometry}
          rotation={[-Math.PI / 2, 0, 0]}
          visible={false}
          userData={{ cameraIgnore: true }}
        >
          <meshBasicMaterial />
        </mesh>
      ) : (
        size && (
          <mesh
            position={[0, size[1] / 2, offsetZ]}
            visible={false}
            userData={{ cameraIgnore: true }}
          >
            <boxGeometry args={size} />
            <meshBasicMaterial />
          </mesh>
        )
      )}
    </group>
  );
}

type OneWayPlatformProps = (
  | { shape: 'box'; width: number; depth: number }
  | { shape: 'disc'; radius: number; segments?: number }
) & {
  /** Top landing surface Y (in the parent group's coordinate space). */
  topY: number;
  x?: number;
  z?: number;
  thickness?: number;
};

/**
 * Invisible one-way platform slab: characters jump up through it and land on `topY` from above,
 * while camera rays ignore it.
 */
function OneWayPlatform(props: OneWayPlatformProps) {
  const { topY, x = 0, z = 0, thickness = PLATFORM_THICK } = props;
  return (
    <mesh
      position={[x, topY - thickness / 2, z]}
      visible={false}
      userData={{ oneWayPlatform: true, cameraIgnore: true }}
    >
      {props.shape === 'box' ? (
        <boxGeometry args={[props.width, thickness, props.depth]} />
      ) : (
        <cylinderGeometry args={[props.radius, props.radius, thickness, props.segments ?? 32]} />
      )}
      <meshBasicMaterial />
    </mesh>
  );
}

/** Invisible one-way discs forming the Christmas tree's hitbox, plus the perch at its tip. */
export function ChristmasTreePlatforms({ tree, tip }: { tree: SceneItem; tip: Vec3 }) {
  const [tx, ty, tz] = tree.position;
  const sy = tree.scale[1];
  const sxz = Math.max(tree.scale[0], tree.scale[2]);
  return (
    <group name="christmas-tree-platforms">
      {TREE_PLATFORMS_LOCAL.map(({ y, radius }) => (
        <OneWayPlatform
          key={`tier-${y}`}
          shape="disc"
          x={tx}
          topY={ty + y * sy}
          z={tz}
          radius={radius * sxz}
        />
      ))}
      <OneWayPlatform
        shape="disc"
        x={tip[0]}
        topY={tip[1]}
        z={tip[2]}
        radius={TREE_PERCH_RADIUS * sxz}
      />
    </group>
  );
}

/** Invisible one-way boards forming the wooden shelf's climbable tiers. */
export function WoodenShelfPlatforms({ shelf }: { shelf: SceneItem }) {
  return (
    <group
      name="wooden-shelf-platforms"
      position={shelf.position}
      rotation={shelf.rotation}
      scale={shelf.scale}
    >
      {WOODEN_SHELF_TIERS_Y.map((topY) => (
        <OneWayPlatform
          key={`shelf-tier-${topY}`}
          shape="box"
          topY={topY}
          width={WOODEN_SHELF_BOARD_WIDTH}
          depth={WOODEN_SHELF_BOARD_DEPTH}
        />
      ))}
    </group>
  );
}

/** Squashes and springs back the cushion that was just bounced on (visual only). */
export function CushionSquash({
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

export function ChristmasTreeFairyLights({ item }: { item: SceneItem }) {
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
 * and re-bakes them whenever GLBs finish loading (`bakeNonce` increments from `onModelLoaded`).
 * Lights stay mounted when switched off (see GameSceneItem), so toggling one leaves the
 * baked shadow maps valid.
 */
export function StaticShadowManager({ bakeNonce }: { bakeNonce: number }) {
  const { gl } = useThree();

  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    return () => {
      gl.shadowMap.autoUpdate = true;
    };
  }, [gl]);

  useEffect(() => {
    if (bakeNonce > 0) {
      gl.shadowMap.needsUpdate = true;
    }
  }, [gl, bakeNonce]);

  return null;
}

/**
 * Drives the R3F render loop (`frameloop="never"`) at up to `maxFps` frames per second
 * so high-refresh displays (120/144/240 Hz) don't run the GPU and physics loop unnecessarily fast.
 */
export function FrameRateCap({ maxFps = 60 }: { maxFps?: number }) {
  const advance = useThree((state) => state.advance);
  const clock = useThree((state) => state.clock);

  useEffect(() => {
    const pacer = createFramePacer(maxFps);
    const baseElapsed = clock.elapsedTime;
    const startMs = performance.now();
    let rafId = 0;

    const tick = (nowMs: number) => {
      rafId = window.requestAnimationFrame(tick);
      if (pacer.shouldRender(nowMs)) {
        advance(baseElapsed + Math.max(0, nowMs - startMs) / 1000);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [advance, clock, maxFps]);

  return null;
}
