import { Suspense, useEffect, useMemo } from 'react';
import { SplatMesh } from '@sparkjsdev/spark';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { ItemLightConfig, SceneItem, Vec3 } from '../types/scene';

const SPLAT_EXTENSIONS = ['.ply', '.spz', '.splat', '.ksplat'];

export function isSplatUrl(url?: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return SPLAT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function LoadedGltfModel({ url }: { url: string }) {
  const { scene } = useGLTF(url);
  const cloned = useMemo(() => {
    const copy = scene.clone(true);
    copy.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    return copy;
  }, [scene]);

  return <primitive object={cloned} />;
}

export function AttachedLampLight({ light }: { light: ItemLightConfig }) {
  if (!light.enabled) return null;
  const bulbEmissiveIntensity = Math.max(1.5, light.intensity / 4);

  return (
    <group position={light.offset}>
      <pointLight
        color={light.color}
        intensity={light.intensity}
        distance={light.distance ?? 10}
        decay={light.decay ?? 2}
        castShadow={Boolean(light.castShadow)}
        shadow-mapSize={[1024, 1024]}
        shadow-camera-near={0.05}
        shadow-bias={-0.0005}
        shadow-normalBias={0.01}
      />
      {light.bulbRadius && light.bulbRadius > 0 && (
        <mesh position={[0, 0, 0]} userData={{ nonCollidable: true }}>
          <sphereGeometry args={[light.bulbRadius, 16, 16]} />
          <meshStandardMaterial
            color="#fffaf0"
            emissive={light.color}
            emissiveIntensity={bulbEmissiveIntensity}
            toneMapped={false}
          />
        </mesh>
      )}
    </group>
  );
}

export function LoadedSplatModel({ url }: { url: string }) {
  const splatMesh = useMemo(() => new SplatMesh({ url }), [url]);

  useEffect(() => {
    return () => {
      splatMesh.dispose();
    };
  }, [splatMesh]);

  return <primitive object={splatMesh} />;
}

export function PlaceholderMesh({
  item,
  isSelected = false,
}: {
  item: SceneItem;
  isSelected?: boolean;
}) {
  const spec = item.placeholder ?? {
    shape: 'box' as const,
    size: [0.8, 0.8, 0.8] as Vec3,
    color: '#6b7280',
  };
  const [sx, sy, sz] = spec.size;

  return (
    <mesh position={[0, sy / 2, 0]} castShadow receiveShadow>
      {spec.shape === 'box' && <boxGeometry args={[sx, sy, sz]} />}
      {spec.shape === 'cylinder' && <cylinderGeometry args={[sx, sz, sy, 24]} />}
      {spec.shape === 'cone' && <coneGeometry args={[sx, sy, 24]} />}
      <meshStandardMaterial
        color={spec.color}
        roughness={0.7}
        emissive={isSelected ? '#3b82f6' : '#000000'}
        emissiveIntensity={isSelected ? 0.18 : 0}
      />
    </mesh>
  );
}

export interface SceneItemContentProps {
  item: SceneItem;
  isSelected?: boolean;
}

export function SceneItemContent({ item, isSelected = false }: SceneItemContentProps) {
  const splat = isSplatUrl(item.modelUrl);

  return (
    <>
      {item.modelUrl ? (
        splat ? (
          <LoadedSplatModel url={item.modelUrl} />
        ) : (
          <Suspense fallback={<PlaceholderMesh item={item} isSelected={isSelected} />}>
            <LoadedGltfModel url={item.modelUrl} />
          </Suspense>
        )
      ) : (
        <PlaceholderMesh item={item} isSelected={isSelected} />
      )}
      {item.light && <AttachedLampLight light={item.light} />}
    </>
  );
}

export function StaticSceneItem({ item }: { item: SceneItem }) {
  return (
    <group
      name={`scene-item-${item.id}`}
      position={item.position}
      rotation={item.rotation}
      scale={item.scale}
    >
      <SceneItemContent item={item} />
    </group>
  );
}
