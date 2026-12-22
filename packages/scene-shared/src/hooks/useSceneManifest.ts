import { useEffect, useState } from 'react';
import { assetUrl, resolveAssetUrls } from '../assetUrl';
import type { SceneManifest } from '../types/scene';

export function useSceneManifest(url = '/scene.json') {
  const [manifest, setManifest] = useState<SceneManifest | null>(null);
  const [initialManifest, setInitialManifest] = useState<SceneManifest | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(assetUrl(url), { cache: 'no-cache' })
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load ${url} (${res.status})`);
        return res.json() as Promise<SceneManifest>;
      })
      .then((data) => {
        if (cancelled) return;
        const resolved = resolveAssetUrls(data);
        setManifest(resolved);
        setInitialManifest(structuredClone(resolved));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  return { manifest, initialManifest, setManifest, error };
}
