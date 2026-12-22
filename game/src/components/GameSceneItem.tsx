import { Suspense, useEffect } from 'react';
import {
  AssetErrorBoundary,
  type ItemLightConfig,
  LoadedGltfModel,
  PlaceholderMesh,
  type SceneItem,
} from '@render/scene-shared';
import { PigeonUnderside } from './PigeonUnderside';

/** Small, flat, or windowsill props that don't need to render into the 12-face shadow maps. */
const NO_SHADOW_ITEM_IDS = new Set([
  'pigeon',
  'birdseed-tub',
  'doormat',
  'light-switch',
  'wall-art-gold',
  'wall-art-black',
  'wall-art-landscape',
  'plant-orchid',
  'plant-spider',
  'plant-small',
  'plant-tradescantia',
  'snake-plant',
]);

/**
 * A lamp light that stays mounted whether it is on or off.
 *
 * three.js compiles the scene's light count (and shadow-casting light count) into
 * every lit material's shader. Unmounting a light to switch it off changes that
 * count and forces every material to recompile, which stalls the frame. Here
 * "off" means intensity 0 and a hidden bulb, so the count never changes and
 * a toggle only updates a uniform. Don't use `visible={false}` on the light:
 * three.js leaves invisible lights out of the count.
 */
function SwitchableLampLight({ light }: { light: ItemLightConfig }) {
  const bulbEmissiveIntensity = Math.max(1.5, light.intensity / 4);

  return (
    <group position={light.offset}>
      <pointLight
        color={light.color}
        intensity={light.enabled ? light.intensity : 0}
        distance={light.distance ?? 10}
        decay={light.decay ?? 2}
        castShadow={Boolean(light.castShadow)}
        shadow-mapSize={[512, 512]}
        shadow-camera-near={0.05}
        shadow-bias={-0.0005}
        shadow-normalBias={0.01}
      />
      {light.bulbRadius && light.bulbRadius > 0 && (
        <mesh visible={light.enabled} userData={{ nonCollidable: true }}>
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

/** Signals once a Suspense-loaded model mounts (or unmounts) so the shared BVH cache rebuilds. */
function LoadedModelSignal({ onLoaded }: { onLoaded?: () => void }) {
  useEffect(() => {
    onLoaded?.();
    return () => {
      onLoaded?.();
    };
  }, [onLoaded]);
  return null;
}

/** Game version of the shared `StaticSceneItem`, with lights that toggle without a shader rebuild. */
export function GameSceneItem({
  item,
  onModelLoaded,
}: {
  item: SceneItem;
  onModelLoaded?: () => void;
}) {
  return (
    <group
      name={`scene-item-${item.id}`}
      position={item.position}
      rotation={item.rotation}
      scale={item.scale}
    >
      {item.modelUrl ? (
        <AssetErrorBoundary key={item.modelUrl} fallback={<PlaceholderMesh item={item} />}>
          <Suspense fallback={<PlaceholderMesh item={item} />}>
            <LoadedGltfModel
              url={item.modelUrl}
              castShadow={!NO_SHADOW_ITEM_IDS.has(item.id)}
            />
            <LoadedModelSignal onLoaded={onModelLoaded} />
          </Suspense>
        </AssetErrorBoundary>
      ) : (
        <PlaceholderMesh item={item} />
      )}
      {item.id === 'pigeon' && <PigeonUnderside />}
      {item.light && <SwitchableLampLight light={item.light} />}
    </group>
  );
}
