import { ContactShadows, Environment } from '@react-three/drei';
import type { SceneManifest } from '../types/scene';

export interface SceneLightingProps {
  manifest: SceneManifest;
  showContactShadows?: boolean;
}

export function SceneLighting({ manifest, showContactShadows = true }: SceneLightingProps) {
  const itemLights = manifest.items.filter((item) => Boolean(item.light));
  const totalLightIntensity = itemLights.reduce((sum, item) => sum + (item.light?.intensity ?? 0), 0);
  const activeLightIntensity = itemLights.reduce(
    (sum, item) => sum + (item.light?.enabled ? item.light.intensity : 0),
    0,
  );
  const bounceFactor = totalLightIntensity > 0 ? activeLightIntensity / totalLightIntensity : 0;

  return (
    <>
      <color attach="background" args={['#14161a']} />

      {/* Indirect ceiling/floor bounce calibrated to evening 0/1/2-bulb reference photos */}
      <ambientLight intensity={0.02 + 0.05 * bounceFactor} />
      <hemisphereLight args={['#ffebd2', '#a88055', 0.03 + 0.18 * bounceFactor]} />

      {/* Subtle PBR reflections without flooding the evening room with daytime HDRI skylight */}
      <Environment preset="apartment" environmentIntensity={0.02 + 0.12 * bounceFactor} />

      {showContactShadows && (
        <ContactShadows
          position={[0, 0.002, 0]}
          opacity={0.45}
          scale={Math.max(manifest.room.width, manifest.room.depth) * 1.4}
          blur={2.1}
          far={2.5}
        />
      )}
    </>
  );
}
