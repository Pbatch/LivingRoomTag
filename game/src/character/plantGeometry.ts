import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type PlayableCharacterId = 'mint' | 'pink';

export const POT_WIDTH = 0.112;
export const POT_HEIGHT = 0.086;
export const POT_DEPTH = 0.078;
export const POT_RADIUS = 0.015;
export const POT_BASE_Y = 0.036;

export interface CharacterGeometries {
  pot: THREE.BufferGeometry;
  soil: THREE.BufferGeometry;
  leftArm: THREE.BufferGeometry;
  rightArm: THREE.BufferGeometry;
  foot: THREE.BufferGeometry;
  foliage: THREE.BufferGeometry;
  accentA: THREE.BufferGeometry; // coral (mint) or magenta (pink)
  accentB: THREE.BufferGeometry; // yellow (mint) or darkCore (pink)
  pinkStem: THREE.BufferGeometry | null;
}

export function createBlobShadowTexture(): THREE.CanvasTexture | null {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.5)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function createFaceTexture(variant: PlayableCharacterId): THREE.CanvasTexture | null {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, w, h);

  // Subtle horizontal LEGO brick seam lines across the front face
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.10)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(24, h * 0.34);
  ctx.lineTo(w - 24, h * 0.34);
  ctx.moveTo(24, h * 0.78);
  ctx.lineTo(w - 24, h * 0.78);
  ctx.stroke();

  if (variant === 'mint') {
    // Dot eyes
    ctx.fillStyle = '#18181b';
    ctx.beginPath();
    ctx.arc(w * 0.36, h * 0.54, 15, 0, Math.PI * 2);
    ctx.arc(w * 0.64, h * 0.54, 15, 0, Math.PI * 2);
    ctx.fill();

    // Cute smile curve
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.53, 28, 0.22 * Math.PI, 0.78 * Math.PI);
    ctx.stroke();

    // Little pink tongue sticking out to the right
    ctx.fillStyle = '#f28eb5';
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(w * 0.525, h * 0.635, 13, 0, Math.PI);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    // Happy upturned closed-arc eyes
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(w * 0.33, h * 0.56, 17, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w * 0.67, h * 0.56, 17, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();

    // Cheerful filled open smile
    ctx.fillStyle = '#18181b';
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.55, 28, 0.08 * Math.PI, 0.92 * Math.PI);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createRoundedPotGeometry(
  width: number,
  height: number,
  depth: number,
  radius: number,
): THREE.BufferGeometry {
  const hw = width / 2;
  const hd = depth / 2;
  const r = Math.min(radius, hw * 0.45, hd * 0.45);

  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: height - 0.006,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.0025,
    bevelSegments: 3,
    curveSegments: 10,
  });

  // Rotate so extrusion axis (+Z) becomes vertical (+Y) and base rests at y = 0
  extrude.rotateX(-Math.PI / 2);
  extrude.translate(0, 0.003, 0);
  extrude.computeVertexNormals();
  return extrude;
}

function createArmTubeGeometry(direction: 'down' | 'up', side: -1 | 1): THREE.BufferGeometry {
  const points =
    direction === 'down'
      ? [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(side * 0.017, 0.001, 0),
          new THREE.Vector3(side * 0.025, -0.009, 0),
          new THREE.Vector3(side * 0.024, -0.022, 0),
        ]
      : [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(side * 0.016, -0.002, 0),
          new THREE.Vector3(side * 0.024, 0.008, 0),
          new THREE.Vector3(side * 0.024, 0.022, 0),
        ];

  const curve = new THREE.CatmullRomCurve3(points);
  return new THREE.TubeGeometry(curve, 14, 0.0082, 12, false);
}

function createStarBloomGeometry(
  outerR: number,
  innerR: number,
  thickness: number,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const points = 5;
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / points - Math.PI / 2;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.001,
    bevelSize: 0.001,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}

function createDaisyGeometry(
  petals: number,
  outerR: number,
  innerR: number,
  thickness: number,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const steps = petals * 2;
  for (let i = 0; i < steps; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI * 2) / steps;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.0012,
    bevelSize: 0.0008,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}

function createSucculentPetalGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.011, 0.008, 0.009, 0.022);
  shape.quadraticCurveTo(0.004, 0.031, 0, 0.034);
  shape.quadraticCurveTo(-0.004, 0.031, -0.009, 0.022);
  shape.quadraticCurveTo(-0.011, 0.008, 0, 0);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.0045,
    bevelEnabled: true,
    bevelThickness: 0.0015,
    bevelSize: 0.0012,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -0.00225);
  return geo;
}

const SOIL_STUDS: ReadonlyArray<readonly [number, number]> = [
  [-0.028, -0.014],
  [0, -0.014],
  [0.028, -0.014],
  [-0.028, 0.014],
  [0, 0.014],
  [0.028, 0.014],
];

const MINT_OUTER_LEAVES = Array.from({ length: 8 }, (_, i) => (i * Math.PI * 2) / 8);
const MINT_MID_LEAVES = Array.from({ length: 8 }, (_, i) => ((i + 0.5) * Math.PI * 2) / 8);
const MINT_INNER_LEAVES = Array.from({ length: 6 }, (_, i) => (i * Math.PI * 2) / 6);
const STALK_RIBS = Array.from({ length: 13 }, (_, i) => 0.012 + i * 0.0075);

const PINK_CLUSTERS: ReadonlyArray<{
  id: string;
  pos: readonly [number, number, number];
  rot: readonly [number, number, number];
}> = [
  { id: 'front-left', pos: [-0.032, 0.016, 0.02], rot: [0.42, -0.45, 0.48] },
  { id: 'right', pos: [0.036, 0.018, 0.002], rot: [0.1, 0.25, -0.58] },
  { id: 'back-left', pos: [-0.022, 0.018, -0.024], rot: [-0.45, 0.5, 0.36] },
];

const CLUSTER_BLADE_ANGLES = Array.from({ length: 7 }, (_, i) => (i * Math.PI * 2) / 7);

/** Normalizes geometries to non-indexed position+normal and merges them into one BufferGeometry. */
function mergePartGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map((src) => {
    const g = src.index ? src.toNonIndexed() : src.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal') g.deleteAttribute(key);
    }
    return g;
  });
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge PlantCharacter geometries');
  }
  return merged;
}

function transformedGeo(
  geo: THREE.BufferGeometry,
  matrix: THREE.Matrix4,
  disposeSource = true,
): THREE.BufferGeometry {
  const out = disposeSource ? geo : geo.clone();
  out.applyMatrix4(matrix);
  return out;
}

function composeMat(
  pos: readonly [number, number, number] = [0, 0, 0],
  rot: readonly [number, number, number] = [0, 0, 0],
  scale: readonly [number, number, number] = [1, 1, 1],
): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])),
    new THREE.Vector3(scale[0], scale[1], scale[2]),
  );
}

export function buildCharacterGeometries(isMint: boolean): CharacterGeometries {
  // 1. Pot (+ back stabilizer lip for mint)
  const potBase = createRoundedPotGeometry(POT_WIDTH, POT_HEIGHT, POT_DEPTH, POT_RADIUS);
  const potParts: THREE.BufferGeometry[] = [potBase];
  if (isMint) {
    potParts.push(
      transformedGeo(
        new THREE.BoxGeometry(0.072, 0.01, 0.014),
        composeMat([0, 0.006, -POT_DEPTH / 2 - 0.006]),
      ),
    );
  }
  const pot = mergePartGeometries(potParts);
  for (const g of potParts) g.dispose();

  // 2. Soil bed + 6 LEGO studs
  const soilParts: THREE.BufferGeometry[] = [
    transformedGeo(
      new THREE.BoxGeometry(POT_WIDTH - 0.022, 0.008, POT_DEPTH - 0.022),
      composeMat([0, POT_HEIGHT - 0.002, 0]),
    ),
  ];
  for (const [sx, sz] of SOIL_STUDS) {
    soilParts.push(
      transformedGeo(
        new THREE.CylinderGeometry(0.0068, 0.0068, 0.0045, 12),
        composeMat([sx, POT_HEIGHT + 0.004, sz]),
      ),
    );
  }
  const soil = mergePartGeometries(soilParts);
  for (const g of soilParts) g.dispose();

  // 3. Left & Right curved arms + end spheres
  const buildArm = (side: -1 | 1) => {
    const tube = createArmTubeGeometry(isMint ? 'down' : 'up', side);
    const tip = transformedGeo(
      new THREE.SphereGeometry(0.0082, 10, 10),
      composeMat([side * 0.024, isMint ? -0.022 : 0.022, 0]),
    );
    const merged = mergePartGeometries([tube, tip]);
    tube.dispose();
    tip.dispose();
    return merged;
  };
  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);

  // 4. Foot (shared by left & right feet)
  const footParts = [
    new THREE.SphereGeometry(0.0145, 12, 10),
    transformedGeo(
      new THREE.CylinderGeometry(0.0145, 0.0145, 0.036, 16),
      composeMat([0, -0.018, 0]),
    ),
    transformedGeo(
      new THREE.CylinderGeometry(0.0155, 0.0155, 0.004, 16),
      composeMat([0, -0.038, 0]),
    ),
  ];
  const foot = mergePartGeometries(footParts);
  for (const g of footParts) g.dispose();

  // 5. Plant foliage top (grouped by material)
  if (isMint) {
    const petalProto = createSucculentPetalGeometry();
    const starProto = createStarBloomGeometry(0.013, 0.006, 0.0035);
    const foliageParts: THREE.BufferGeometry[] = [
      transformedGeo(new THREE.SphereGeometry(0.022, 14, 12), composeMat([0, 0.016, 0])),
    ];
    for (const angle of MINT_OUTER_LEAVES) {
      const m = composeMat([0, 0, 0], [0, angle, 0]).multiply(
        composeMat([0, 0.005, 0.018], [1.05, 0, 0]),
      );
      foliageParts.push(transformedGeo(petalProto, m, false));
    }
    for (const angle of MINT_MID_LEAVES) {
      const m = composeMat([0, 0, 0], [0, angle, 0]).multiply(
        composeMat([0, 0.014, 0.014], [0.55, 0, 0], [0.92, 0.92, 0.92]),
      );
      foliageParts.push(transformedGeo(petalProto, m, false));
    }
    for (const angle of MINT_INNER_LEAVES) {
      const m = composeMat([0, 0, 0], [0, angle, 0]).multiply(
        composeMat([0, 0.022, 0.008], [0.2, 0, 0], [0.78, 0.78, 0.78]),
      );
      foliageParts.push(transformedGeo(petalProto, m, false));
    }

    const stalkBase = composeMat([0, 0.026, 0]);
    foliageParts.push(
      transformedGeo(
        new THREE.CylinderGeometry(0.0036, 0.0042, 0.112, 10),
        stalkBase.clone().multiply(composeMat([0, 0.056, 0])),
      ),
    );
    for (const ry of STALK_RIBS) {
      foliageParts.push(
        transformedGeo(
          new THREE.TorusGeometry(0.0044, 0.0014, 6, 12),
          stalkBase.clone().multiply(composeMat([0, ry, 0], [Math.PI / 2, 0, 0])),
        ),
      );
    }
    foliageParts.push(
      transformedGeo(
        new THREE.CylinderGeometry(0.0075, 0.0045, 0.012, 12),
        stalkBase.clone().multiply(composeMat([0, 0.114, 0])),
      ),
    );

    const coralParts: THREE.BufferGeometry[] = [
      transformedGeo(
        new THREE.CylinderGeometry(0.009, 0.0085, 0.0075, 14),
        stalkBase.clone().multiply(composeMat([0, 0.123, 0])),
      ),
    ];
    const yellowParts: THREE.BufferGeometry[] = [];

    const bellTransforms = [
      stalkBase
        .clone()
        .multiply(composeMat([-0.006, 0.078, 0.004], [0.12, 0.18, Math.PI / 2 + 0.1])),
      stalkBase
        .clone()
        .multiply(composeMat([0.006, 0.098, -0.005], [-0.2, -0.5, -Math.PI / 2 - 0.15])),
    ];
    for (const bellMat of bellTransforms) {
      foliageParts.push(
        transformedGeo(
          new THREE.ConeGeometry(0.013, 0.015, 8),
          bellMat.clone().multiply(composeMat([0, 0.008, 0])),
        ),
      );
      coralParts.push(
        transformedGeo(
          new THREE.CylinderGeometry(0.0072, 0.009, 0.017, 12),
          bellMat.clone().multiply(composeMat([0, 0.018, 0])),
        ),
      );
      yellowParts.push(
        transformedGeo(
          starProto,
          bellMat.clone().multiply(composeMat([0, 0.028, 0], [Math.PI / 2, 0, 0])),
          false,
        ),
      );
    }

    const foliage = mergePartGeometries(foliageParts);
    const accentA = mergePartGeometries(coralParts);
    const accentB = mergePartGeometries(yellowParts);
    for (const g of foliageParts) g.dispose();
    for (const g of coralParts) g.dispose();
    for (const g of yellowParts) g.dispose();
    petalProto.dispose();
    starProto.dispose();

    return { pot, soil, leftArm, rightArm, foot, foliage, accentA, accentB, pinkStem: null };
  }

  // Pink variant
  const daisyProto = createDaisyGeometry(10, 0.017, 0.0095, 0.0035);
  const pinkStem = transformedGeo(
    new THREE.CylinderGeometry(0.009, 0.011, 0.02, 10),
    composeMat([0, 0.01, 0]),
  );

  const centerBloomMat = composeMat([0, 0.036, 0.002]);
  const foliageParts: THREE.BufferGeometry[] = [
    transformedGeo(
      new THREE.CylinderGeometry(0.006, 0.008, 0.022, 10),
      centerBloomMat.clone().multiply(composeMat([0, -0.012, 0])),
    ),
  ];
  const magentaParts: THREE.BufferGeometry[] = [
    transformedGeo(
      daisyProto,
      centerBloomMat.clone().multiply(composeMat([0, 0, 0], [Math.PI / 2, 0, 0])),
      false,
    ),
  ];
  const darkCoreParts: THREE.BufferGeometry[] = [
    transformedGeo(
      new THREE.CylinderGeometry(0.0038, 0.0038, 0.003, 10),
      centerBloomMat.clone().multiply(composeMat([0, 0.0025, 0])),
    ),
  ];

  for (const cluster of PINK_CLUSTERS) {
    const cMat = composeMat(cluster.pos, cluster.rot);
    foliageParts.push(
      transformedGeo(
        new THREE.SphereGeometry(0.014, 10, 10),
        cMat.clone().multiply(composeMat([0, 0.016, 0])),
      ),
    );
    for (const angle of CLUSTER_BLADE_ANGLES) {
      const bMat = cMat
        .clone()
        .multiply(composeMat([0, 0, 0], [0, angle, 0]))
        .multiply(composeMat([0, 0.022, 0.012], [0.45, 0, 0]));
      foliageParts.push(transformedGeo(new THREE.CapsuleGeometry(0.0042, 0.022, 5, 8), bMat));
    }

    const mainDaisyMat = cMat.clone().multiply(composeMat([0, 0.038, 0.01], [0.45, 0, 0]));
    magentaParts.push(
      transformedGeo(
        daisyProto,
        mainDaisyMat
          .clone()
          .multiply(composeMat([0, 0, 0], [Math.PI / 2, 0, 0], [0.92, 0.92, 0.92])),
        false,
      ),
    );
    darkCoreParts.push(
      transformedGeo(
        new THREE.CylinderGeometry(0.0034, 0.0034, 0.003, 10),
        mainDaisyMat.clone().multiply(composeMat([0, 0.0025, 0])),
      ),
    );

    const bud1Mat = cMat.clone().multiply(composeMat([-0.015, 0.036, -0.008], [-0.35, 0, 0.35]));
    magentaParts.push(
      transformedGeo(new THREE.CylinderGeometry(0.0085, 0.0085, 0.0055, 12), bud1Mat),
      transformedGeo(
        new THREE.CylinderGeometry(0.0055, 0.0055, 0.004, 10),
        bud1Mat.clone().multiply(composeMat([0, 0.004, 0])),
      ),
    );

    const bud2Mat = cMat.clone().multiply(composeMat([0.015, 0.034, -0.006], [-0.25, 0, -0.4]));
    magentaParts.push(
      transformedGeo(new THREE.CylinderGeometry(0.008, 0.008, 0.005, 12), bud2Mat),
      transformedGeo(
        new THREE.CylinderGeometry(0.005, 0.005, 0.0038, 10),
        bud2Mat.clone().multiply(composeMat([0, 0.0038, 0])),
      ),
    );
  }

  const foliage = mergePartGeometries(foliageParts);
  const accentA = mergePartGeometries(magentaParts);
  const accentB = mergePartGeometries(darkCoreParts);
  for (const g of foliageParts) g.dispose();
  for (const g of magentaParts) g.dispose();
  for (const g of darkCoreParts) g.dispose();
  daisyProto.dispose();

  return { pot, soil, leftArm, rightArm, foot, foliage, accentA, accentB, pinkStem };
}
