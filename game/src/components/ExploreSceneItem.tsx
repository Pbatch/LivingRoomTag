import { Suspense } from 'react';
import {
  type ItemLightConfig,
  isSplatUrl,
  LoadedGltfModel,
  LoadedSplatModel,
  PlaceholderMesh,
  type SceneItem,
} from '@render/scene-shared';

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
        shadow-mapSize={[1024, 1024]}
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

/** Explorer version of the shared `StaticSceneItem`, with lights that toggle without a shader rebuild. */
export function ExploreSceneItem({ item }: { item: SceneItem }) {
  return (
    <group
      name={`scene-item-${item.id}`}
      position={item.position}
      rotation={item.rotation}
      scale={item.scale}
    >
      {item.modelUrl ? (
        isSplatUrl(item.modelUrl) ? (
          <LoadedSplatModel url={item.modelUrl} />
        ) : (
          <Suspense fallback={<PlaceholderMesh item={item} />}>
            <LoadedGltfModel url={item.modelUrl} />
          </Suspense>
        )
      ) : (
        <PlaceholderMesh item={item} />
      )}
      {item.light && <SwitchableLampLight light={item.light} />}
    </group>
  );
}
