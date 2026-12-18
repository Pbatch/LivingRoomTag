import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { assetUrl, PlaceholderMesh, type SceneItem } from '@render/scene-shared';

/** First 264 triangles of side-table.glb form the slatted lid (y in [0.456, 0.480]). */
const LID_TRIANGLE_COUNT = 264;
const LID_HINGE_X = -0.25;
const LID_HINGE_Y = 0.456;
/** Open angle around the -X hinge (radians, swings up and toward sofa-2). */
const LID_OPEN_ANGLE = Math.PI * 0.56;

function splitSideTableGeometry(source: THREE.BufferGeometry): {
  bodyGeo: THREE.BufferGeometry;
  lidGeo: THREE.BufferGeometry;
} {
  const splitIndex = LID_TRIANGLE_COUNT * 3;
  const srcIndex = source.getIndex();

  if (srcIndex && srcIndex.count > splitIndex) {
    const lidSlice = srcIndex.array.slice(0, splitIndex);
    const bodySlice = srcIndex.array.slice(splitIndex);

    const lidIndexed = source.clone();
    lidIndexed.setIndex(new THREE.BufferAttribute(lidSlice, 1));
    const lidGeo = lidIndexed.toNonIndexed();
    lidIndexed.dispose();

    const bodyIndexed = source.clone();
    bodyIndexed.setIndex(new THREE.BufferAttribute(bodySlice, 1));
    const bodyGeo = bodyIndexed.toNonIndexed();
    bodyIndexed.dispose();

    lidGeo.translate(-LID_HINGE_X, -LID_HINGE_Y, 0);
    lidGeo.computeBoundingBox();
    bodyGeo.computeBoundingBox();
    return { bodyGeo, lidGeo };
  }

  // Fallback for non-indexed geometry
  const lidGeo = source.clone();
  lidGeo.setDrawRange(0, splitIndex);
  lidGeo.translate(-LID_HINGE_X, -LID_HINGE_Y, 0);
  lidGeo.computeBoundingBox();

  const bodyGeo = source.clone();
  bodyGeo.setDrawRange(splitIndex, Infinity);
  bodyGeo.computeBoundingBox();
  return { bodyGeo, lidGeo };
}

function SideTableBoxInner({
  item,
  isOpen,
  onModelLoaded,
}: {
  item: SceneItem;
  isOpen: boolean;
  onModelLoaded?: () => void;
}) {
  const gltf = useGLTF(assetUrl(item.modelUrl ?? '/models/side-table.glb'));
  const lidRef = useRef<THREE.Group>(null);
  const progressRef = useRef(isOpen ? 1 : 0);
  const appliedRef = useRef(-1);

  const parts = useMemo(() => {
    let sourceMesh: THREE.Mesh | null = null;
    gltf.scene.traverse((obj) => {
      if (!sourceMesh && obj instanceof THREE.Mesh) {
        sourceMesh = obj;
      }
    });
    if (!sourceMesh) return null;
    const mesh = sourceMesh as THREE.Mesh;
    const { bodyGeo, lidGeo } = splitSideTableGeometry(mesh.geometry);
    return { bodyGeo, lidGeo, material: mesh.material };
  }, [gltf.scene]);

  useEffect(() => {
    onModelLoaded?.();
    return () => {
      parts?.bodyGeo.dispose();
      parts?.lidGeo.dispose();
      onModelLoaded?.();
    };
  }, [parts, onModelLoaded]);

  useFrame((_, delta) => {
    const lid = lidRef.current;
    if (!lid) return;
    const target = isOpen ? 1 : 0;
    const diff = target - progressRef.current;
    if (diff === 0 && appliedRef.current === target) return;
    if (Math.abs(diff) < 0.0005) {
      progressRef.current = target;
    } else {
      progressRef.current += diff * (1 - Math.exp(-8 * Math.min(delta, 0.05)));
    }
    appliedRef.current = progressRef.current;
    lid.rotation.z = progressRef.current * LID_OPEN_ANGLE;
  });

  if (!parts) return <PlaceholderMesh item={item} />;

  return (
    <group
      name={`scene-item-${item.id}`}
      position={item.position}
      rotation={item.rotation}
      scale={item.scale}
    >
      <mesh
        geometry={parts.bodyGeo}
        material={parts.material}
        castShadow
        receiveShadow
      />
      <group ref={lidRef} position={[LID_HINGE_X, LID_HINGE_Y, 0]}>
        <mesh
          geometry={parts.lidGeo}
          material={parts.material}
          castShadow
          receiveShadow
          userData={{ compartmentCollider: true }}
        />
      </group>
    </group>
  );
}

/** Slatted wooden side table with a hinged lid that swings open on E. */
export function SideTableBox({
  item,
  isOpen,
  onModelLoaded,
}: {
  item: SceneItem;
  isOpen: boolean;
  onModelLoaded?: () => void;
}) {
  return (
    <Suspense fallback={<PlaceholderMesh item={item} />}>
      <SideTableBoxInner item={item} isOpen={isOpen} onModelLoaded={onModelLoaded} />
    </Suspense>
  );
}
