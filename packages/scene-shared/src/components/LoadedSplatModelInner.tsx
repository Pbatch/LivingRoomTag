import { useEffect, useMemo } from 'react';
import { SplatMesh } from '@sparkjsdev/spark';

export default function LoadedSplatModelInner({ url }: { url: string }) {
  const splatMesh = useMemo(() => new SplatMesh({ url }), [url]);

  useEffect(() => {
    return () => {
      splatMesh.dispose();
    };
  }, [splatMesh]);

  return <primitive object={splatMesh} />;
}
