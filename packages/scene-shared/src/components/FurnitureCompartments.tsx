import { Suspense, useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { assetUrl } from '../assetUrl';
import type { SceneItem } from '../types/scene';

export interface DrawerOpenState {
  left: boolean;
  right: boolean;
}

const COMPARTMENT_TEXTURES = {
  sofaFabric: assetUrl('/textures/compartments/sofa-fabric.jpg'),
  sofaWood: assetUrl('/textures/compartments/sofa-drawer-wood.jpg'),
  tableFront: assetUrl('/textures/compartments/table-walnut-front.jpg'),
  tableInterior: assetUrl('/textures/compartments/table-walnut-interior.jpg'),
} as const;

function useConfiguredTextures<T extends Record<string, string>>(urls: T) {
  const gl = useThree((state) => state.gl);
  const loaded = useTexture(urls);

  useEffect(() => {
    const maxAnisotropy = Math.min(gl.capabilities.getMaxAnisotropy(), 8);
    for (const tex of Object.values(loaded)) {
      if (!(tex instanceof THREE.Texture)) continue;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = maxAnisotropy;
      tex.needsUpdate = true;
    }
  }, [loaded, gl]);

  return loaded;
}

/**
 * Sofa drawer geometry (sofa-local meters). Exported so the explorer can test whether a
 * character is inside a drawer's interior cavity (in the drawer group's local space).
 */
export const SOFA_DRAWER_DIMENSIONS = {
  fasciaWidth: 0.68,
  fasciaHeight: 0.185,
  fasciaThick: 0.028,
  boxWidth: 0.6,
  boxHeight: 0.16,
  boxDepth: 0.48,
  wallThick: 0.018,
  floorThick: 0.016,
  baseY: 0.014,
  closedZ: 0.205,
  slideDist: 0.44,
} as const;

/**
 * Coffee table drawer geometry (table-local meters, before the table's Y scale). The drawers
 * sit in the table's lower bay: bottom shelf underside y ≈ 0.0795, top y ≈ 0.088, middle shelf
 * underside y ≈ 0.2015, front face at z ≈ 0.24 (in the drawers' PI-rotated frame).
 * The drawers rest on the bottom shelf (never below its underside) so a crouching character
 * fits under the table, and under a drawer pulled open.
 * Closed, the fascia front sits flush with the shelf fronts (closedZ + boxDepth / 2 +
 * fasciaThick = frontZ), leaving no lip to perch on; fully open lands at closedZ + slideDist.
 */
export const COFFEE_TABLE_DRAWER_DIMENSIONS = {
  fasciaWidth: 0.345,
  fasciaHeight: 0.113,
  fasciaThick: 0.018,
  boxWidth: 0.312,
  boxHeight: 0.106,
  boxDepth: 0.34,
  wallThick: 0.014,
  floorThick: 0.012,
  baseY: 0.089,
  closedZ: 0.052,
  slideDist: 0.256,
  /** Table front face (shelf edge) in the drawers' frame. */
  frontZ: 0.24,
} as const;

export type CompartmentId = 'sofa-left' | 'sofa-right' | 'table-left' | 'table-right';

/** Interior cavity of a drawer, in its sliding group's local space (origin at the floor). */
export interface CompartmentCavity {
  innerHalfWidth: number;
  innerHalfDepth: number;
  height: number;
}

/** userData flags set on drawer parts when rendered as colliders (explorer). */
export interface CompartmentUserData {
  /** Present on a drawer's sliding group: its drawer id. */
  compartmentId?: CompartmentId;
  /** Sliding group only: the cavity a character can hide in. */
  compartmentCavity?: CompartmentCavity;
  /** Sliding group only: animated 0 (closed) → 1 (fully open) progress. */
  openProgress?: number;
  /** Present on every collidable compartment mesh (they move, so colliders must update). */
  compartmentCollider?: boolean;
  /**
   * Only collides while the character is inside a drawer cavity (when the sofa mesh itself is
   * ignored). Also excluded from camera / shadow rays.
   */
  compartmentModeOnly?: boolean;
}

function SofaDrawerUnit({
  drawerId,
  localX,
  isOpen,
  collidable,
  fabricMap,
  woodMap,
}: {
  drawerId: 'sofa-left' | 'sofa-right';
  localX: number;
  isOpen: boolean;
  collidable: boolean;
  fabricMap: THREE.Texture;
  woodMap: THREE.Texture;
}) {
  const drawerRef = useRef<THREE.Group>(null);
  const progressRef = useRef(isOpen ? 1 : 0);
  const appliedRef = useRef(-1);

  const {
    fasciaWidth,
    fasciaHeight,
    fasciaThick,
    boxWidth,
    boxHeight,
    boxDepth,
    wallThick,
    floorThick,
    baseY,
    closedZ,
    slideDist,
  } = SOFA_DRAWER_DIMENSIONS;
  const partData = collidable ? { compartmentCollider: true } : { nonCollidable: true };

  useFrame((_, delta) => {
    const group = drawerRef.current;
    if (!group) return;
    const target = isOpen ? 1 : 0;
    const diff = target - progressRef.current;
    if (diff === 0 && appliedRef.current === target) return;
    if (Math.abs(diff) < 0.0005) {
      progressRef.current = target;
    } else {
      progressRef.current += diff * (1 - Math.exp(-7.5 * Math.min(delta, 0.05)));
    }
    appliedRef.current = progressRef.current;
    group.position.z = closedZ + progressRef.current * slideDist;
    group.userData.openProgress = progressRef.current;
  });

  return (
    <group
      ref={drawerRef}
      position={[localX, baseY, closedZ]}
      userData={
        collidable
          ? {
              compartmentId: drawerId,
              compartmentCavity: {
                innerHalfWidth: boxWidth / 2 - wallThick,
                innerHalfDepth: boxDepth / 2 - wallThick,
                height: boxHeight,
              },
              openProgress: progressRef.current,
            }
          : { nonCollidable: true }
      }
    >
      {/* Dark charcoal-ash wood-grain drawer floor */}
      <mesh position={[0, floorThick / 2, 0]} receiveShadow userData={partData}>
        <boxGeometry args={[boxWidth, floorThick, boxDepth]} />
        <meshStandardMaterial map={woodMap} color="#b8b0a8" roughness={0.78} />
      </mesh>

      {/* Left inner side wall */}
      <mesh
        position={[-boxWidth / 2 + wallThick / 2, boxHeight / 2, 0]}
        receiveShadow
        userData={partData}
      >
        <boxGeometry args={[wallThick, boxHeight, boxDepth]} />
        <meshStandardMaterial map={woodMap} color="#8a837c" roughness={0.8} />
      </mesh>

      {/* Right inner side wall */}
      <mesh
        position={[boxWidth / 2 - wallThick / 2, boxHeight / 2, 0]}
        receiveShadow
        userData={partData}
      >
        <boxGeometry args={[wallThick, boxHeight, boxDepth]} />
        <meshStandardMaterial map={woodMap} color="#8a837c" roughness={0.8} />
      </mesh>

      {/* Back inner wall */}
      <mesh
        position={[0, boxHeight / 2, -boxDepth / 2 + wallThick / 2]}
        receiveShadow
        userData={partData}
      >
        <boxGeometry args={[boxWidth - wallThick * 2, boxHeight, wallThick]} />
        <meshStandardMaterial map={woodMap} color="#7a746d" roughness={0.82} />
      </mesh>

      {/* Front inner rail behind upholstered fascia */}
      <mesh
        position={[0, boxHeight / 2, boxDepth / 2 - wallThick / 2]}
        receiveShadow
        userData={partData}
      >
        <boxGeometry args={[boxWidth - wallThick * 2, boxHeight, wallThick]} />
        <meshStandardMaterial map={woodMap} color="#7a746d" roughness={0.82} />
      </mesh>

      {/* Corner reinforcement cleats at inner front corners */}
      <mesh
        position={[-boxWidth / 2 + wallThick + 0.012, boxHeight * 0.45, boxDepth / 2 - wallThick - 0.012]}
        userData={partData}
      >
        <boxGeometry args={[0.024, boxHeight * 0.82, 0.024]} />
        <meshStandardMaterial color="#2a2623" roughness={0.82} />
      </mesh>
      <mesh
        position={[boxWidth / 2 - wallThick - 0.012, boxHeight * 0.45, boxDepth / 2 - wallThick - 0.012]}
        userData={partData}
      >
        <boxGeometry args={[0.024, boxHeight * 0.82, 0.024]} />
        <meshStandardMaterial color="#2a2623" roughness={0.82} />
      </mesh>

      {/* Clean handleless upholstered fabric front fascia (overhangs inner box sides) */}
      <mesh
        position={[0, fasciaHeight / 2, boxDepth / 2 + fasciaThick / 2]}
        castShadow
        receiveShadow
        userData={partData}
      >
        <boxGeometry args={[fasciaWidth, fasciaHeight, fasciaThick]} />
        <meshStandardMaterial map={fabricMap} color="#ffffff" roughness={0.92} />
      </mesh>
    </group>
  );
}

/**
 * Hidden ceiling panel over a drawer's closed position, buried inside the sofa body. It seals
 * the cavity so a character shut inside cannot jump out and the camera cannot see out
 * through the sofa mesh's back faces.
 */
function SofaCavityCeiling({ localX, woodMap }: { localX: number; woodMap: THREE.Texture }) {
  const { boxWidth, boxHeight, boxDepth, baseY, closedZ } = SOFA_DRAWER_DIMENSIONS;
  const thick = 0.012;
  return (
    <>
      <mesh
        position={[localX, baseY + boxHeight + thick / 2, closedZ]}
        receiveShadow
        userData={{ compartmentCollider: true }}
      >
        <boxGeometry args={[boxWidth + 0.02, thick, boxDepth + 0.02]} />
        <meshStandardMaterial map={woodMap} color="#4a4540" roughness={0.9} />
      </mesh>
      <SofaOverhangCeiling localX={localX} />
    </>
  );
}

/**
 * The sofa seat overhangs the drawer front (seat underside y ≈ 0.215, seat front z ≈ 0.51 in
 * sofa-local space, versus the lower front panel at z ≈ 0.43). While a character is inside a
 * drawer the sofa mesh is ignored, so without this invisible lid a jump from the back of an
 * open drawer would rise into the hollow seat and leave the character trapped inside it once
 * sofa collision resumes. Collides only in drawer mode, so it never blocks jumps onto the sofa.
 */
function SofaOverhangCeiling({ localX }: { localX: number }) {
  const { boxWidth, wallThick } = SOFA_DRAWER_DIMENSIONS;
  const thick = 0.012;
  const bottomY = 0.199; // just under the seat underside, above a standing character in a drawer
  const zFront = 0.6; // past the seat front plus the character radius
  const zBack = 0.4; // overlaps the cavity ceiling / lower front panel
  // Wide enough to also cover the drawer side walls, so nobody can climb over them under it.
  const width = boxWidth + 2 * (wallThick + 0.05);
  return (
    <mesh
      position={[localX, bottomY + thick / 2, (zFront + zBack) / 2]}
      visible={false}
      userData={{ compartmentCollider: true, compartmentModeOnly: true }}
    >
      <boxGeometry args={[width, thick, zFront - zBack]} />
      <meshBasicMaterial />
    </mesh>
  );
}

function SofaCompartmentsInner({
  sofa,
  openDrawers,
  collidable,
}: {
  sofa: SceneItem;
  openDrawers: DrawerOpenState;
  collidable: boolean;
}) {
  const textures = useConfiguredTextures({
    fabric: COMPARTMENT_TEXTURES.sofaFabric,
    wood: COMPARTMENT_TEXTURES.sofaWood,
  });

  return (
    <group
      position={sofa.position}
      rotation={sofa.rotation}
      scale={sofa.scale}
      userData={{ nonCollidable: true }}
    >
      <SofaDrawerUnit
        drawerId="sofa-left"
        localX={-0.355}
        isOpen={openDrawers.left}
        collidable={collidable}
        fabricMap={textures.fabric}
        woodMap={textures.wood}
      />
      <SofaDrawerUnit
        drawerId="sofa-right"
        localX={0.355}
        isOpen={openDrawers.right}
        collidable={collidable}
        fabricMap={textures.fabric}
        woodMap={textures.wood}
      />
      {collidable && <SofaCavityCeiling localX={-0.355} woodMap={textures.wood} />}
      {collidable && <SofaCavityCeiling localX={0.355} woodMap={textures.wood} />}
    </group>
  );
}

export function SofaCompartments({
  sofa,
  openDrawers = { left: false, right: false },
  collidable = false,
}: {
  sofa: SceneItem;
  openDrawers?: DrawerOpenState;
  /**
   * Render drawers as moving colliders (plus hidden cavity ceilings) so a character can
   * climb into a drawer and be shut inside the sofa. Must be placed inside the explorer's
   * collidable world group.
   */
  collidable?: boolean;
}) {
  return (
    <Suspense fallback={null}>
      <SofaCompartmentsInner sofa={sofa} openDrawers={openDrawers} collidable={collidable} />
    </Suspense>
  );
}

function CoffeeTableDrawerUnit({
  drawerId,
  localX,
  isOpen,
  scaleY,
  collidable,
  frontMap,
  interiorMap,
}: {
  drawerId: 'table-left' | 'table-right';
  localX: number;
  isOpen: boolean;
  scaleY: number;
  collidable: boolean;
  frontMap: THREE.Texture;
  interiorMap: THREE.Texture;
}) {
  const drawerRef = useRef<THREE.Group>(null);
  const progressRef = useRef(isOpen ? 1 : 0);
  const appliedRef = useRef(-1);

  const {
    fasciaWidth,
    fasciaHeight,
    fasciaThick,
    boxWidth,
    boxHeight,
    boxDepth,
    wallThick,
    floorThick,
    baseY,
    closedZ,
    slideDist,
  } = COFFEE_TABLE_DRAWER_DIMENSIONS;
  const invScaleY = scaleY > 0.01 ? 1 / scaleY : 1;
  const partData = collidable ? { compartmentCollider: true } : { nonCollidable: true };

  useFrame((_, delta) => {
    const group = drawerRef.current;
    if (!group) return;
    const target = isOpen ? 1 : 0;
    const diff = target - progressRef.current;
    if (diff === 0 && appliedRef.current === target) return;
    if (Math.abs(diff) < 0.0005) {
      progressRef.current = target;
    } else {
      progressRef.current += diff * (1 - Math.exp(-7.5 * Math.min(delta, 0.05)));
    }
    appliedRef.current = progressRef.current;
    group.position.z = closedZ + progressRef.current * slideDist;
    group.userData.openProgress = progressRef.current;
  });

  return (
    <group
      ref={drawerRef}
      position={[localX, baseY, closedZ]}
      userData={
        collidable
          ? {
              compartmentId: drawerId,
              compartmentCavity: {
                innerHalfWidth: boxWidth / 2 - wallThick,
                innerHalfDepth: boxDepth / 2 - wallThick,
                height: boxHeight,
              },
              openProgress: progressRef.current,
            }
          : { nonCollidable: true }
      }
    >
      {/* Warm honey-walnut interior drawer floor */}
      <mesh position={[0, floorThick / 2, 0]} receiveShadow userData={partData}>
        <boxGeometry args={[boxWidth, floorThick, boxDepth]} />
        <meshStandardMaterial map={interiorMap} color="#e8d8c8" roughness={0.62} />
      </mesh>

      {/* Left wooden drawer side */}
      <mesh
        position={[-boxWidth / 2 + wallThick / 2, boxHeight / 2, 0]}
        receiveShadow
        userData={partData}
      >
        <boxGeometry args={[wallThick, boxHeight, boxDepth]} />
        <meshStandardMaterial map={frontMap} color="#c8b09c" roughness={0.58} />
      </mesh>

      {/* Right wooden drawer side */}
      <mesh
        position={[boxWidth / 2 - wallThick / 2, boxHeight / 2, 0]}
        receiveShadow
        userData={partData}
      >
        <boxGeometry args={[wallThick, boxHeight, boxDepth]} />
        <meshStandardMaterial map={frontMap} color="#c8b09c" roughness={0.58} />
      </mesh>

      {/* Back wooden drawer wall */}
      <mesh
        position={[0, boxHeight / 2, -boxDepth / 2 + wallThick / 2]}
        receiveShadow
        userData={partData}
      >
        <boxGeometry args={[boxWidth - wallThick * 2, boxHeight, wallThick]} />
        <meshStandardMaterial map={frontMap} color="#b89f8c" roughness={0.6} />
      </mesh>

      {/* Dark walnut wood front fascia (slightly overhangs inner drawer box) */}
      <mesh
        position={[0, fasciaHeight / 2, boxDepth / 2 + fasciaThick / 2]}
        castShadow
        receiveShadow
        userData={partData}
      >
        <boxGeometry args={[fasciaWidth, fasciaHeight, fasciaThick]} />
        <meshStandardMaterial map={frontMap} color="#ffffff" roughness={0.55} />
      </mesh>

      {/* Recessed circular antique brass ring-pull handle (aspect-corrected for table scaleY) */}
      <group
        position={[0, fasciaHeight * 0.5, boxDepth / 2 + fasciaThick + 0.001]}
        scale={[1, invScaleY, 1]}
        userData={{ nonCollidable: true }}
      >
        {/* Outer circular antique brass escutcheon bezel */}
        <mesh rotation={[Math.PI / 2, 0, 0]} userData={{ nonCollidable: true }}>
          <cylinderGeometry args={[0.025, 0.026, 0.004, 24]} />
          <meshStandardMaterial color="#6d5a38" metalness={0.72} roughness={0.38} />
        </mesh>

        {/* Recessed dark circular finger well */}
        <mesh position={[0, 0, 0.0008]} rotation={[Math.PI / 2, 0, 0]} userData={{ nonCollidable: true }}>
          <cylinderGeometry args={[0.012, 0.012, 0.0042, 20]} />
          <meshStandardMaterial color="#16110e" roughness={0.88} />
        </mesh>

        {/* Inner raised brass ring pull */}
        <mesh position={[0, 0, 0.0022]} userData={{ nonCollidable: true }}>
          <torusGeometry args={[0.0165, 0.0024, 10, 24]} />
          <meshStandardMaterial color="#7d6842" metalness={0.78} roughness={0.34} />
        </mesh>
      </group>
    </group>
  );
}

/**
 * Hidden ceiling over a table drawer's closed position, tucked just under the middle shelf. It
 * seals the cavity (the table mesh is ignored while a character is inside a drawer), plus an
 * invisible lid just past the table front so a jump from the back of an open drawer cannot
 * rise into the middle shelf slab.
 */
function TableCavityCeiling({ localX, woodMap }: { localX: number; woodMap: THREE.Texture }) {
  const { boxWidth, boxHeight, boxDepth, wallThick, baseY, closedZ, frontZ } =
    COFFEE_TABLE_DRAWER_DIMENSIONS;
  const thick = 0.012;
  const ceilingY = baseY + boxHeight + thick / 2;
  const lidBack = frontZ - 0.04;
  const lidFront = frontZ + 0.07; // past the shelf front plus the character radius
  return (
    <>
      <mesh
        position={[localX, ceilingY, closedZ]}
        receiveShadow
        userData={{ compartmentCollider: true }}
      >
        <boxGeometry args={[boxWidth + 0.02, thick, boxDepth + 0.02]} />
        <meshStandardMaterial map={woodMap} color="#5a4636" roughness={0.8} />
      </mesh>
      <mesh
        position={[localX, ceilingY, (lidBack + lidFront) / 2]}
        visible={false}
        userData={{ compartmentCollider: true, compartmentModeOnly: true }}
      >
        <boxGeometry args={[boxWidth + 2 * (wallThick + 0.05), thick, lidFront - lidBack]} />
        <meshBasicMaterial />
      </mesh>
    </>
  );
}

function CoffeeTableCompartmentsInner({
  table,
  openDrawers,
  collidable,
}: {
  table: SceneItem;
  openDrawers: DrawerOpenState;
  collidable: boolean;
}) {
  const textures = useConfiguredTextures({
    front: COMPARTMENT_TEXTURES.tableFront,
    interior: COMPARTMENT_TEXTURES.tableInterior,
  });

  return (
    <group
      position={table.position}
      rotation={table.rotation}
      scale={table.scale}
      userData={{ nonCollidable: true }}
    >
      {/* Drawers face the table model's -Z side (the face with the lower drawer bay) */}
      <group rotation={[0, Math.PI, 0]} userData={{ nonCollidable: true }}>
        <CoffeeTableDrawerUnit
          drawerId="table-left"
          localX={-0.18}
          isOpen={openDrawers.left}
          scaleY={table.scale[1]}
          collidable={collidable}
          frontMap={textures.front}
          interiorMap={textures.interior}
        />
        <CoffeeTableDrawerUnit
          drawerId="table-right"
          localX={0.18}
          isOpen={openDrawers.right}
          scaleY={table.scale[1]}
          collidable={collidable}
          frontMap={textures.front}
          interiorMap={textures.interior}
        />
        {collidable && <TableCavityCeiling localX={-0.18} woodMap={textures.interior} />}
        {collidable && <TableCavityCeiling localX={0.18} woodMap={textures.interior} />}
      </group>
    </group>
  );
}

export function CoffeeTableCompartments({
  table,
  openDrawers = { left: false, right: false },
  collidable = false,
}: {
  table: SceneItem;
  openDrawers?: DrawerOpenState;
  /**
   * Render drawers as moving colliders (plus hidden cavity ceilings) so a character can
   * climb into a drawer and be shut inside the table. Must be placed inside the explorer's
   * collidable world group.
   */
  collidable?: boolean;
}) {
  return (
    <Suspense fallback={null}>
      <CoffeeTableCompartmentsInner
        table={table}
        openDrawers={openDrawers}
        collidable={collidable}
      />
    </Suspense>
  );
}
