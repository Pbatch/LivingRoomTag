import { lazy, Suspense, useEffect, useMemo } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ItemLightConfig, SceneItem, Vec3 } from '../types/scene';

const SPLAT_EXTENSIONS = ['.ply', '.spz', '.splat', '.ksplat'];

export function isSplatUrl(url?: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return SPLAT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function buildMergedGltfGroup(
  scene: THREE.Object3D,
  castShadow: boolean,
): { group: THREE.Object3D; disposableGeos: THREE.BufferGeometry[] } {
  const copy = scene.clone(true);
  copy.updateMatrixWorld(true);

  const meshes: THREE.Mesh[] = [];
  let canMerge = true;
  copy.traverse((child) => {
    if (child instanceof THREE.SkinnedMesh || child instanceof THREE.InstancedMesh) {
      canMerge = false;
      return;
    }
    if (child instanceof THREE.Mesh) {
      if (Array.isArray(child.material) || child.morphTargetInfluences) {
        canMerge = false;
        return;
      }
      meshes.push(child);
    }
  });

  if (!canMerge || meshes.length <= 1) {
    copy.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = castShadow;
        child.receiveShadow = true;
      }
    });
    return { group: copy, disposableGeos: [] };
  }

  const byMaterial = new Map<THREE.Material, THREE.Mesh[]>();
  for (const mesh of meshes) {
    const mat = mesh.material as THREE.Material;
    const list = byMaterial.get(mat);
    if (list) list.push(mesh);
    else byMaterial.set(mat, [mesh]);
  }

  // Nothing shares a material, so merging wouldn't reduce draw calls
  if (byMaterial.size === meshes.length) {
    for (const mesh of meshes) {
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
    }
    return { group: copy, disposableGeos: [] };
  }

  const root = new THREE.Group();
  const disposableGeos: THREE.BufferGeometry[] = [];

  for (const [material, groupMeshes] of byMaterial) {
    if (groupMeshes.length === 1) {
      const src = groupMeshes[0];
      const geo = src.geometry.clone();
      geo.applyMatrix4(src.matrixWorld);
      disposableGeos.push(geo);
      const mesh = new THREE.Mesh(geo, material);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      root.add(mesh);
      continue;
    }

    // Keep only attributes common to all geometries in this material bucket
    const commonAttrs = new Set(Object.keys(groupMeshes[0].geometry.attributes));
    for (let i = 1; i < groupMeshes.length; i += 1) {
      const attrs = groupMeshes[i].geometry.attributes;
      for (const name of commonAttrs) {
        if (!(name in attrs)) commonAttrs.delete(name);
      }
    }

    const parts: THREE.BufferGeometry[] = [];
    for (const src of groupMeshes) {
      const base = src.geometry.index ? src.geometry.toNonIndexed() : src.geometry.clone();
      for (const name of Object.keys(base.attributes)) {
        if (!commonAttrs.has(name)) base.deleteAttribute(name);
      }
      base.applyMatrix4(src.matrixWorld);
      parts.push(base);
    }

    const merged = mergeGeometries(parts, false);
    for (const part of parts) part.dispose();

    if (merged) {
      disposableGeos.push(merged);
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      root.add(mesh);
    } else {
      // Fallback: if merge fails unexpectedly, keep original unmerged meshes
      for (const src of groupMeshes) {
        src.castShadow = castShadow;
        src.receiveShadow = true;
      }
      for (const geo of disposableGeos) geo.dispose();
      return { group: copy, disposableGeos: [] };
    }
  }

  return { group: root, disposableGeos };
}

export function LoadedGltfModel({
  url,
  castShadow = true,
  mergeStaticMeshes = false,
}: {
  url: string;
  castShadow?: boolean;
  mergeStaticMeshes?: boolean;
}) {
  const { scene } = useGLTF(url);
  const { group, disposableGeos } = useMemo(() => {
    if (mergeStaticMeshes) {
      return buildMergedGltfGroup(scene, castShadow);
    }
    const copy = scene.clone(true);
    copy.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = castShadow;
        child.receiveShadow = true;
      }
    });
    return { group: copy, disposableGeos: [] as THREE.BufferGeometry[] };
  }, [scene, castShadow, mergeStaticMeshes]);

  useEffect(() => {
    return () => {
      for (const geo of disposableGeos) {
        geo.dispose();
      }
    };
  }, [disposableGeos]);

  return <primitive object={group} />;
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

const LazySplatModel = lazy(() => import('./LoadedSplatModelInner'));

export function LoadedSplatModel({ url }: { url: string }) {
  return (
    <Suspense fallback={null}>
      <LazySplatModel url={url} />
    </Suspense>
  );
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
