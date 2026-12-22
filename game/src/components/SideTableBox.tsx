import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import {
  AssetErrorBoundary,
  assetUrl,
  PlaceholderMesh,
  type SceneItem,
} from '@render/scene-shared';
import { damp } from '../math/damp';

/** Slatted lid of side-table.glb sits at y in [0.456, 0.480] in model meters. */
const LID_Y_THRESHOLD = 0.455;
const LID_HINGE_X = -0.25;
const LID_HINGE_Y = 0.456;
/** Open angle around the -X hinge (radians, swings up and toward sofa-2). */
const LID_OPEN_ANGLE = Math.PI * 0.56;

function dequantizeToFloat32(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.Float32BufferAttribute {
  const { count, itemSize } = attr;
  const out = new Float32Array(count * itemSize);
  for (let i = 0; i < count; i += 1) {
    const base = i * itemSize;
    out[base] = attr.getX(i);
    if (itemSize > 1) out[base + 1] = attr.getY(i);
    if (itemSize > 2) out[base + 2] = attr.getZ(i);
    if (itemSize > 3) out[base + 3] = attr.getW(i);
  }
  return new THREE.Float32BufferAttribute(out, itemSize);
}

function buildSubGeometry(
  source: THREE.BufferGeometry,
  triIndices: number[],
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const vertCount = triIndices.length * 3;
  for (const [name, attr] of Object.entries(source.attributes)) {
    const { itemSize } = attr;
    const out = new Float32Array(vertCount * itemSize);
    let dst = 0;
    for (let i = 0; i < triIndices.length; i += 1) {
      const v0 = triIndices[i] * 3;
      for (let k = 0; k < 3; k += 1) {
        const vi = v0 + k;
        out[dst] = attr.getX(vi);
        if (itemSize > 1) out[dst + 1] = attr.getY(vi);
        if (itemSize > 2) out[dst + 2] = attr.getZ(vi);
        if (itemSize > 3) out[dst + 3] = attr.getW(vi);
        dst += itemSize;
      }
    }
    geo.setAttribute(name, new THREE.Float32BufferAttribute(out, itemSize));
  }
  return geo;
}

function splitSideTableGeometry(
  source: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4,
): {
  bodyGeo: THREE.BufferGeometry;
  lidGeo: THREE.BufferGeometry;
} {
  const nonIndexed = source.index ? source.toNonIndexed() : source.clone();
  const baked = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(nonIndexed.attributes)) {
    baked.setAttribute(name, dequantizeToFloat32(attr));
  }
  nonIndexed.dispose();
  baked.applyMatrix4(worldMatrix);

  const pos = baked.getAttribute('position');
  const triCount = Math.floor(pos.count / 3);
  const lidTris: number[] = [];
  const bodyTris: number[] = [];

  for (let t = 0; t < triCount; t += 1) {
    const v0 = t * 3;
    const isLid =
      pos.getY(v0) >= LID_Y_THRESHOLD &&
      pos.getY(v0 + 1) >= LID_Y_THRESHOLD &&
      pos.getY(v0 + 2) >= LID_Y_THRESHOLD;
    if (isLid) {
      lidTris.push(t);
    } else {
      bodyTris.push(t);
    }
  }

  const lidGeo = buildSubGeometry(baked, lidTris);
  const bodyGeo = buildSubGeometry(baked, bodyTris);
  baked.dispose();

  lidGeo.translate(-LID_HINGE_X, -LID_HINGE_Y, 0);
  lidGeo.computeBoundingBox();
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
    gltf.scene.updateMatrixWorld(true);
    let sourceMesh: THREE.Mesh | null = null;
    gltf.scene.traverse((obj) => {
      if (!sourceMesh && obj instanceof THREE.Mesh) {
        sourceMesh = obj;
      }
    });
    if (!sourceMesh) return null;
    const mesh = sourceMesh as THREE.Mesh;
    const { bodyGeo, lidGeo } = splitSideTableGeometry(mesh.geometry, mesh.matrixWorld);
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
      progressRef.current = damp(progressRef.current, target, 8, Math.min(delta, 0.05));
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
    <AssetErrorBoundary key={item.modelUrl ?? item.id} fallback={<PlaceholderMesh item={item} />}>
      <Suspense fallback={<PlaceholderMesh item={item} />}>
        <SideTableBoxInner item={item} isOpen={isOpen} onModelLoaded={onModelLoaded} />
      </Suspense>
    </AssetErrorBoundary>
  );
}
