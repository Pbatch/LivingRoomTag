import { useEffect, useMemo } from 'react';
import * as THREE from 'three';

interface UndersideStation {
  z: number;
  leftX: number;
  rightX: number;
  leftY: number;
  rightY: number;
  centerY: number;
  color: string;
}

/**
 * Cross-sections in pigeon.glb local space (meters, Y-up, +Z toward beak) that seal the
 * hollow underside cavity left by the 3D scan without poking outside the plush shell.
 */
const STATIONS: readonly UndersideStation[] = [
  { z: -0.092, leftX: -0.03, rightX: 0.01, leftY: 0.055, rightY: 0.057, centerY: 0.055, color: '#8a8b8c' },
  { z: -0.084, leftX: -0.04, rightX: 0.02, leftY: 0.054, rightY: 0.057, centerY: 0.052, color: '#828486' },
  { z: -0.072, leftX: -0.046, rightX: 0.026, leftY: 0.05, rightY: 0.057, centerY: 0.046, color: '#787a7c' },
  { z: -0.064, leftX: -0.05, rightX: 0.046, leftY: 0.046, rightY: 0.058, centerY: 0.04, color: '#858585' },
  { z: -0.052, leftX: -0.054, rightX: 0.052, leftY: 0.038, rightY: 0.054, centerY: 0.028, color: '#a8a29e' },
  { z: -0.044, leftX: -0.054, rightX: 0.052, leftY: 0.028, rightY: 0.048, centerY: 0.014, color: '#c4b0a5' },
  { z: -0.036, leftX: -0.054, rightX: 0.05, leftY: 0.016, rightY: 0.038, centerY: 0.006, color: '#cab4a8' },
  { z: -0.028, leftX: -0.054, rightX: 0.048, leftY: 0.014, rightY: 0.026, centerY: 0.004, color: '#cbb5a9' },
  { z: -0.018, leftX: -0.054, rightX: 0.048, leftY: 0.012, rightY: 0.014, centerY: 0.004, color: '#cbb5a9' },
  { z: -0.004, leftX: -0.054, rightX: 0.046, leftY: 0.014, rightY: 0.012, centerY: 0.004, color: '#bfb0a7' },
  { z: 0.016, leftX: -0.044, rightX: 0.044, leftY: 0.016, rightY: 0.014, centerY: 0.006, color: '#a19c95' },
  { z: 0.032, leftX: -0.034, rightX: 0.034, leftY: 0.016, rightY: 0.016, centerY: 0.008, color: '#9e9a93' },
  { z: 0.044, leftX: -0.02, rightX: 0.018, leftY: 0.02, rightY: 0.02, centerY: 0.014, color: '#9c9791' },
];

const X_SEGMENTS = 14;

function buildPigeonUndersideGeometry(): THREE.BufferGeometry {
  const rows = STATIONS.length;
  const cols = X_SEGMENTS + 1;
  const positions = new Float32Array(rows * cols * 3);
  const colors = new Float32Array(rows * cols * 3);
  const color = new THREE.Color();

  for (let r = 0; r < rows; r += 1) {
    const st = STATIONS[r];
    color.set(st.color);
    for (let c = 0; c < cols; c += 1) {
      const frac = c / X_SEGMENTS;
      const u = frac * 2 - 1;
      const x = st.leftX + (st.rightX - st.leftX) * frac;
      const edgeY = u < 0 ? st.leftY : st.rightY;
      const y = st.centerY + (edgeY - st.centerY) * (u * u);

      const idx = (r * cols + c) * 3;
      positions[idx] = x;
      positions[idx + 1] = y;
      positions[idx + 2] = st.z;

      colors[idx] = color.r;
      colors[idx + 1] = color.g;
      colors[idx + 2] = color.b;
    }
  }

  const indices: number[] = [];
  for (let r = 0; r < rows - 1; r += 1) {
    for (let c = 0; c < cols - 1; c += 1) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;
      // Winding chosen so face normals point downward (-Y)
      indices.push(a, b, d, b, e, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Seals the hollow underside of the scanned plush pigeon model so it looks solid from below
 * during flight.
 */
export function PigeonUnderside() {
  const geometry = useMemo(() => buildPigeonUndersideGeometry(), []);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  return (
    <mesh
      name="pigeon-underside"
      geometry={geometry}
      receiveShadow
      userData={{ nonCollidable: true }}
    >
      <meshStandardMaterial
        vertexColors
        roughness={0.95}
        metalness={0}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
}
