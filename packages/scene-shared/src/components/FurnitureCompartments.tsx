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

function SofaDrawerUnit({
  localX,
  isOpen,
  fabricMap,
  woodMap,
}: {
  localX: number;
  isOpen: boolean;
  fabricMap: THREE.Texture;
  woodMap: THREE.Texture;
}) {
  const drawerRef = useRef<THREE.Group>(null);
  const progressRef = useRef(isOpen ? 1 : 0);

  const fasciaWidth = 0.68;
  const fasciaHeight = 0.185;
  const fasciaThick = 0.028;
  const boxWidth = 0.6;
  const boxHeight = 0.16;
  const boxDepth = 0.48;
  const wallThick = 0.018;
  const floorThick = 0.016;
  const closedZ = 0.205;
  const slideDist = 0.44;

  useFrame((_, delta) => {
    const group = drawerRef.current;
    if (!group) return;
    const target = isOpen ? 1 : 0;
    const diff = target - progressRef.current;
    if (Math.abs(diff) < 0.0005) {
      progressRef.current = target;
    } else {
      progressRef.current += diff * (1 - Math.exp(-7.5 * Math.min(delta, 0.05)));
    }
    group.position.z = closedZ + progressRef.current * slideDist;
  });

  return (
    <group ref={drawerRef} position={[localX, 0.014, closedZ]} userData={{ nonCollidable: true }}>
      {/* Dark charcoal-ash wood-grain drawer floor */}
      <mesh position={[0, floorThick / 2, 0]} receiveShadow userData={{ nonCollidable: true }}>
        <boxGeometry args={[boxWidth, floorThick, boxDepth]} />
        <meshStandardMaterial map={woodMap} color="#b8b0a8" roughness={0.78} />
      </mesh>

      {/* Left inner side wall */}
      <mesh
        position={[-boxWidth / 2 + wallThick / 2, boxHeight / 2, 0]}
        receiveShadow
        userData={{ nonCollidable: true }}
      >
        <boxGeometry args={[wallThick, boxHeight, boxDepth]} />
        <meshStandardMaterial map={woodMap} color="#8a837c" roughness={0.8} />
      </mesh>

      {/* Right inner side wall */}
      <mesh
        position={[boxWidth / 2 - wallThick / 2, boxHeight / 2, 0]}
        receiveShadow
        userData={{ nonCollidable: true }}
      >
        <boxGeometry args={[wallThick, boxHeight, boxDepth]} />
        <meshStandardMaterial map={woodMap} color="#8a837c" roughness={0.8} />
      </mesh>

      {/* Back inner wall */}
      <mesh
        position={[0, boxHeight / 2, -boxDepth / 2 + wallThick / 2]}
        receiveShadow
        userData={{ nonCollidable: true }}
      >
        <boxGeometry args={[boxWidth - wallThick * 2, boxHeight, wallThick]} />
        <meshStandardMaterial map={woodMap} color="#7a746d" roughness={0.82} />
      </mesh>

      {/* Front inner rail behind upholstered fascia */}
      <mesh
        position={[0, boxHeight / 2, boxDepth / 2 - wallThick / 2]}
        receiveShadow
        userData={{ nonCollidable: true }}
      >
        <boxGeometry args={[boxWidth - wallThick * 2, boxHeight, wallThick]} />
        <meshStandardMaterial map={woodMap} color="#7a746d" roughness={0.82} />
      </mesh>

      {/* Corner reinforcement cleats at inner front corners */}
      <mesh
        position={[-boxWidth / 2 + wallThick + 0.012, boxHeight * 0.45, boxDepth / 2 - wallThick - 0.012]}
        userData={{ nonCollidable: true }}
      >
        <boxGeometry args={[0.024, boxHeight * 0.82, 0.024]} />
        <meshStandardMaterial color="#2a2623" roughness={0.82} />
      </mesh>
      <mesh
        position={[boxWidth / 2 - wallThick - 0.012, boxHeight * 0.45, boxDepth / 2 - wallThick - 0.012]}
        userData={{ nonCollidable: true }}
      >
        <boxGeometry args={[0.024, boxHeight * 0.82, 0.024]} />
        <meshStandardMaterial color="#2a2623" roughness={0.82} />
      </mesh>

      {/* Clean handleless upholstered fabric front fascia (overhangs inner box sides) */}
      <mesh
        position={[0, fasciaHeight / 2, boxDepth / 2 + fasciaThick / 2]}
        castShadow
        receiveShadow
        userData={{ nonCollidable: true }}
      >
        <boxGeometry args={[fasciaWidth, fasciaHeight, fasciaThick]} />
        <meshStandardMaterial map={fabricMap} color="#ffffff" roughness={0.92} />
      </mesh>
    </group>
  );
}

function SofaCompartmentsInner({
  sofa,
  openDrawers,
}: {
  sofa: SceneItem;
  openDrawers: DrawerOpenState;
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
        localX={-0.355}
        isOpen={openDrawers.left}
        fabricMap={textures.fabric}
        woodMap={textures.wood}
      />
      <SofaDrawerUnit
        localX={0.355}
        isOpen={openDrawers.right}
        fabricMap={textures.fabric}
        woodMap={textures.wood}
      />
    </group>
  );
}

export function SofaCompartments({
  sofa,
  openDrawers = { left: false, right: false },
}: {
  sofa: SceneItem;
  openDrawers?: DrawerOpenState;
}) {
  return (
    <Suspense fallback={null}>
      <SofaCompartmentsInner sofa={sofa} openDrawers={openDrawers} />
    </Suspense>
  );
}

function CoffeeTableDrawerUnit({
  localX,
  isOpen,
  scaleY,
  frontMap,
  interiorMap,
}: {
  localX: number;
  isOpen: boolean;
  scaleY: number;
  frontMap: THREE.Texture;
  interiorMap: THREE.Texture;
}) {
  const drawerRef = useRef<THREE.Group>(null);
  const progressRef = useRef(isOpen ? 1 : 0);

  const fasciaWidth = 0.345;
  const fasciaHeight = 0.13;
  const fasciaThick = 0.018;
  const boxWidth = 0.312;
  const boxHeight = 0.112;
  const boxDepth = 0.34;
  const wallThick = 0.014;
  const floorThick = 0.012;
  const closedZ = 0.068;
  const slideDist = 0.24;
  const invScaleY = scaleY > 0.01 ? 1 / scaleY : 1;

  useFrame((_, delta) => {
    const group = drawerRef.current;
    if (!group) return;
    const target = isOpen ? 1 : 0;
    const diff = target - progressRef.current;
    if (Math.abs(diff) < 0.0005) {
      progressRef.current = target;
    } else {
      progressRef.current += diff * (1 - Math.exp(-7.5 * Math.min(delta, 0.05)));
    }
    group.position.z = closedZ + progressRef.current * slideDist;
  });

  return (
    <group ref={drawerRef} position={[localX, 0.072, closedZ]} userData={{ nonCollidable: true }}>
      {/* Warm honey-walnut interior drawer floor */}
      <mesh position={[0, floorThick / 2, 0]} receiveShadow userData={{ nonCollidable: true }}>
        <boxGeometry args={[boxWidth, floorThick, boxDepth]} />
        <meshStandardMaterial map={interiorMap} color="#e8d8c8" roughness={0.62} />
      </mesh>

      {/* Left wooden drawer side */}
      <mesh
        position={[-boxWidth / 2 + wallThick / 2, boxHeight / 2, 0]}
        receiveShadow
        userData={{ nonCollidable: true }}
      >
        <boxGeometry args={[wallThick, boxHeight, boxDepth]} />
        <meshStandardMaterial map={frontMap} color="#c8b09c" roughness={0.58} />
      </mesh>

      {/* Right wooden drawer side */}
      <mesh
        position={[boxWidth / 2 - wallThick / 2, boxHeight / 2, 0]}
        receiveShadow
        userData={{ nonCollidable: true }}
      >
        <boxGeometry args={[wallThick, boxHeight, boxDepth]} />
        <meshStandardMaterial map={frontMap} color="#c8b09c" roughness={0.58} />
      </mesh>

      {/* Back wooden drawer wall */}
      <mesh
        position={[0, boxHeight / 2, -boxDepth / 2 + wallThick / 2]}
        receiveShadow
        userData={{ nonCollidable: true }}
      >
        <boxGeometry args={[boxWidth - wallThick * 2, boxHeight, wallThick]} />
        <meshStandardMaterial map={frontMap} color="#b89f8c" roughness={0.6} />
      </mesh>

      {/* Dark walnut wood front fascia (slightly overhangs inner drawer box) */}
      <mesh
        position={[0, fasciaHeight / 2, boxDepth / 2 + fasciaThick / 2]}
        castShadow
        receiveShadow
        userData={{ nonCollidable: true }}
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

function CoffeeTableCompartmentsInner({
  table,
  openDrawers,
}: {
  table: SceneItem;
  openDrawers: DrawerOpenState;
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
      {/* Rotate PI so drawers open along world +X (facing the main sofa) */}
      <group rotation={[0, Math.PI, 0]} userData={{ nonCollidable: true }}>
        <CoffeeTableDrawerUnit
          localX={-0.18}
          isOpen={openDrawers.left}
          scaleY={table.scale[1]}
          frontMap={textures.front}
          interiorMap={textures.interior}
        />
        <CoffeeTableDrawerUnit
          localX={0.18}
          isOpen={openDrawers.right}
          scaleY={table.scale[1]}
          frontMap={textures.front}
          interiorMap={textures.interior}
        />
      </group>
    </group>
  );
}

export function CoffeeTableCompartments({
  table,
  openDrawers = { left: false, right: false },
}: {
  table: SceneItem;
  openDrawers?: DrawerOpenState;
}) {
  return (
    <Suspense fallback={null}>
      <CoffeeTableCompartmentsInner table={table} openDrawers={openDrawers} />
    </Suspense>
  );
}
