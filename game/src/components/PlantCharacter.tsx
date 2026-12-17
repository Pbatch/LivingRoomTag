import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

export type PlayableCharacterId = 'mint' | 'pink';

export interface PlantCharacterProps {
  characterId: PlayableCharacterId;
  motionRef: React.RefObject<{
    speed: number;
    grounded: boolean;
    vy: number;
    shadowDrop: number;
    crouching: boolean;
    sliding: boolean;
  }>;
}

const CHARACTER_SCALE = 0.6;
const POT_WIDTH = 0.112;
const POT_HEIGHT = 0.086;
const POT_DEPTH = 0.078;
const POT_RADIUS = 0.015;
const POT_BASE_Y = 0.036;

function createBlobShadowTexture(): THREE.CanvasTexture | null {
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

function createFaceTexture(variant: PlayableCharacterId): THREE.CanvasTexture | null {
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

/**
 * Procedural LEGO-style potted plant playable characters ('mint' & 'pink').
 * Local origin (0, 0, 0) rests cleanly at the soles of the feet; +Z is forward.
 */
export function PlantCharacter({ characterId, motionRef }: PlantCharacterProps) {
  const rootRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const plantTopRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftFootRef = useRef<THREE.Group>(null);
  const rightFootRef = useRef<THREE.Group>(null);
  const blobShadowRef = useRef<THREE.Mesh>(null);
  const walkPhaseRef = useRef(0);

  const isMint = characterId === 'mint';

  const blobShadowTexture = useMemo(() => createBlobShadowTexture(), []);
  const faceTexture = useMemo(() => createFaceTexture(characterId), [characterId]);

  const potGeo = useMemo(
    () => createRoundedPotGeometry(POT_WIDTH, POT_HEIGHT, POT_DEPTH, POT_RADIUS),
    [],
  );
  const leftArmGeo = useMemo(
    () => createArmTubeGeometry(isMint ? 'down' : 'up', -1),
    [isMint],
  );
  const rightArmGeo = useMemo(
    () => createArmTubeGeometry(isMint ? 'down' : 'up', 1),
    [isMint],
  );
  const petalGeo = useMemo(() => createSucculentPetalGeometry(), []);
  const starBloomGeo = useMemo(() => createStarBloomGeometry(0.013, 0.006, 0.0035), []);
  const daisyGeo = useMemo(() => createDaisyGeometry(10, 0.017, 0.0095, 0.0035), []);

  const potMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: isMint ? '#7de0a8' : '#f4b6d2',
        roughness: 0.24,
        metalness: 0.02,
      }),
    [isMint],
  );

  const soilMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#7a4424',
        roughness: 0.45,
        metalness: 0.02,
      }),
    [],
  );

  const foliageMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: isMint ? '#008f62' : '#008a68',
        roughness: 0.28,
        metalness: 0.03,
      }),
    [isMint],
  );

  const coralMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#f46b45',
        roughness: 0.28,
        metalness: 0.02,
      }),
    [],
  );

  const yellowMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffd11a',
        roughness: 0.25,
        metalness: 0.02,
      }),
    [],
  );

  const magentaMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#e62e8a',
        roughness: 0.26,
        metalness: 0.02,
      }),
    [],
  );

  const darkCoreMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#222228',
        roughness: 0.6,
        metalness: 0.05,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      blobShadowTexture?.dispose();
    };
  }, [blobShadowTexture]);

  useEffect(() => {
    return () => {
      faceTexture?.dispose();
    };
  }, [faceTexture]);

  useEffect(() => {
    return () => {
      potGeo.dispose();
      petalGeo.dispose();
      starBloomGeo.dispose();
      daisyGeo.dispose();
      soilMaterial.dispose();
      coralMaterial.dispose();
      yellowMaterial.dispose();
      magentaMaterial.dispose();
      darkCoreMaterial.dispose();
    };
  }, [
    potGeo,
    petalGeo,
    starBloomGeo,
    daisyGeo,
    soilMaterial,
    coralMaterial,
    yellowMaterial,
    magentaMaterial,
    darkCoreMaterial,
  ]);

  useEffect(() => {
    return () => {
      leftArmGeo.dispose();
      rightArmGeo.dispose();
    };
  }, [leftArmGeo, rightArmGeo]);

  useEffect(() => {
    return () => {
      potMaterial.dispose();
      foliageMaterial.dispose();
    };
  }, [potMaterial, foliageMaterial]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const motion = motionRef.current;
    const speed = motion?.speed ?? 0;
    const grounded = motion?.grounded ?? true;
    const vy = motion?.vy ?? 0;
    const crouching = motion?.crouching ?? false;
    const sliding = motion?.sliding ?? false;

    const isMoving = speed > 0.08 && grounded && !sliding;
    if (isMoving) {
      walkPhaseRef.current += dt * (6.2 + speed * 5.8);
    }

    const phase = walkPhaseRef.current;
    const stride = isMoving ? Math.min(1, speed / 1.35) : 0;
    const t = state.clock.elapsedTime;
    const idleBreath = Math.sin(t * 2.6) * 0.0018;

    let targetBodyY = POT_BASE_Y + idleBreath + (isMoving ? Math.abs(Math.sin(phase)) * 0.009 * stride : 0);
    let targetBodyScaleY = 1;
    let targetBodyScaleXZ = 1;
    let targetBodyPitch = stride * 0.1;
    let targetBodyRoll = isMoving ? Math.sin(phase) * 0.09 * stride : 0;

    let targetLeftFootX = isMoving ? Math.sin(phase) * 0.65 * stride : 0;
    let targetRightFootX = isMoving ? -Math.sin(phase) * 0.65 * stride : 0;
    const targetLeftArmX = isMoving ? -Math.sin(phase) * 0.45 * stride : 0;
    const targetRightArmX = isMoving ? Math.sin(phase) * 0.45 * stride : 0;
    let targetLeftArmZ = Math.sin(t * 2.6) * 0.03;
    let targetRightArmZ = -Math.sin(t * 2.6) * 0.03;

    let targetPlantPitch = -stride * 0.12 + Math.sin(t * 2.1) * 0.025;
    const targetPlantRoll = isMoving
      ? -Math.sin(phase - 0.5) * 0.12 * stride
      : Math.cos(t * 1.7) * 0.02;

    if (sliding) {
      targetBodyY = 0.012;
      targetBodyScaleY = 0.86;
      targetBodyScaleXZ = 1.06;
      targetBodyPitch = -0.52;
      targetBodyRoll = 0;
      targetLeftFootX = -1.25;
      targetRightFootX = -1.1;
      targetLeftArmZ = isMint ? -0.55 : 0.35;
      targetRightArmZ = isMint ? 0.55 : -0.35;
      targetPlantPitch = -0.36;
    } else if (!grounded) {
      const airClamped = THREE.MathUtils.clamp(vy * 0.08, -0.22, 0.22);
      targetBodyY = POT_BASE_Y + 0.004;
      targetBodyScaleY = 1 + Math.max(0, airClamped) * 0.3;
      targetBodyScaleXZ = 1 - Math.max(0, airClamped) * 0.12;
      targetBodyPitch = 0.08;
      targetBodyRoll = 0;
      targetLeftFootX = -0.45 + airClamped;
      targetRightFootX = 0.35 - airClamped;
      targetLeftArmZ = isMint ? -0.35 : 0.22;
      targetRightArmZ = isMint ? 0.35 : -0.22;
      targetPlantPitch = -airClamped * 0.55;
    } else if (crouching) {
      targetBodyY = 0.018 + (isMoving ? Math.abs(Math.sin(phase)) * 0.004 * stride : 0);
      targetBodyScaleY = 0.78;
      targetBodyScaleXZ = 1.08;
      targetBodyPitch = 0.16;
      targetLeftFootX = -0.5 + (isMoving ? Math.sin(phase) * 0.35 * stride : 0);
      targetRightFootX = -0.5 - (isMoving ? Math.sin(phase) * 0.35 * stride : 0);
      targetLeftArmZ = isMint ? 0.18 : -0.25;
      targetRightArmZ = isMint ? -0.18 : 0.25;
      targetPlantPitch = 0.2;
    }

    const lerp = 1 - Math.exp(-14 * dt);

    if (bodyRef.current) {
      bodyRef.current.position.y = THREE.MathUtils.lerp(bodyRef.current.position.y, targetBodyY, lerp);
      bodyRef.current.rotation.x = THREE.MathUtils.lerp(bodyRef.current.rotation.x, targetBodyPitch, lerp);
      bodyRef.current.rotation.z = THREE.MathUtils.lerp(bodyRef.current.rotation.z, targetBodyRoll, lerp);
      bodyRef.current.scale.x = THREE.MathUtils.lerp(bodyRef.current.scale.x, targetBodyScaleXZ, lerp);
      bodyRef.current.scale.y = THREE.MathUtils.lerp(bodyRef.current.scale.y, targetBodyScaleY, lerp);
      bodyRef.current.scale.z = THREE.MathUtils.lerp(bodyRef.current.scale.z, targetBodyScaleXZ, lerp);
    }

    if (plantTopRef.current) {
      plantTopRef.current.rotation.x = THREE.MathUtils.lerp(
        plantTopRef.current.rotation.x,
        targetPlantPitch,
        lerp * 0.75,
      );
      plantTopRef.current.rotation.z = THREE.MathUtils.lerp(
        plantTopRef.current.rotation.z,
        targetPlantRoll,
        lerp * 0.75,
      );
    }

    if (leftFootRef.current) {
      leftFootRef.current.rotation.x = THREE.MathUtils.lerp(
        leftFootRef.current.rotation.x,
        targetLeftFootX,
        lerp,
      );
    }
    if (rightFootRef.current) {
      rightFootRef.current.rotation.x = THREE.MathUtils.lerp(
        rightFootRef.current.rotation.x,
        targetRightFootX,
        lerp,
      );
    }

    if (leftArmRef.current) {
      leftArmRef.current.rotation.x = THREE.MathUtils.lerp(
        leftArmRef.current.rotation.x,
        targetLeftArmX,
        lerp,
      );
      leftArmRef.current.rotation.z = THREE.MathUtils.lerp(
        leftArmRef.current.rotation.z,
        targetLeftArmZ,
        lerp,
      );
    }
    if (rightArmRef.current) {
      rightArmRef.current.rotation.x = THREE.MathUtils.lerp(
        rightArmRef.current.rotation.x,
        targetRightArmX,
        lerp,
      );
      rightArmRef.current.rotation.z = THREE.MathUtils.lerp(
        rightArmRef.current.rotation.z,
        targetRightArmZ,
        lerp,
      );
    }

    if (blobShadowRef.current) {
      const drop = Math.max(0, motion?.shadowDrop ?? 0);
      blobShadowRef.current.position.y = -drop / CHARACTER_SCALE + 0.004;
      const scaleFactor = THREE.MathUtils.clamp(1 - drop * 0.65, 0.35, 1);
      blobShadowRef.current.scale.set(scaleFactor, scaleFactor, 1);
    }
  });

  return (
    <group
      ref={rootRef}
      name={`plant-character-${characterId}`}
      scale={CHARACTER_SCALE}
      userData={{ nonCollidable: true }}
    >
      {/* Ground blob shadow */}
      {blobShadowTexture && (
        <mesh
          ref={blobShadowRef}
          position={[0, 0.004, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          userData={{ nonCollidable: true }}
        >
          <circleGeometry args={[0.088, 20]} />
          <meshBasicMaterial
            map={blobShadowTexture}
            transparent
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-1}
          />
        </mesh>
      )}

      <group ref={bodyRef} position={[0, POT_BASE_Y, 0]}>
        {/* Main rounded LEGO pot body */}
        <mesh
          geometry={potGeo}
          material={potMaterial}
          receiveShadow
          userData={{ nonCollidable: true }}
        />

        {/* Back stabilizer lip on Mint pot */}
        {isMint && (
          <mesh
            position={[0, 0.006, -POT_DEPTH / 2 - 0.006]}
            material={potMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          >
            <boxGeometry args={[0.072, 0.01, 0.014]} />
          </mesh>
        )}

        {/* Kawaii face on front (+Z) */}
        {faceTexture && (
          <mesh
            position={[0, POT_HEIGHT * 0.44, POT_DEPTH / 2 + 0.0032]}
            userData={{ nonCollidable: true }}
          >
            <planeGeometry args={[POT_WIDTH * 0.88, POT_HEIGHT * 0.62]} />
            <meshBasicMaterial map={faceTexture} transparent depthWrite={false} />
          </mesh>
        )}

        {/* Brown LEGO soil bed + circular studs */}
        <mesh
          position={[0, POT_HEIGHT - 0.002, 0]}
          material={soilMaterial}
          receiveShadow
          userData={{ nonCollidable: true }}
        >
          <boxGeometry args={[POT_WIDTH - 0.022, 0.008, POT_DEPTH - 0.022]} />
        </mesh>
        {SOIL_STUDS.map(([sx, sz]) => (
          <mesh
            key={`stud-${sx}-${sz}`}
            position={[sx, POT_HEIGHT + 0.004, sz]}
            material={soilMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          >
            <cylinderGeometry args={[0.0068, 0.0068, 0.0045, 12]} />
          </mesh>
        ))}

        {/* Left & Right Curved LEGO Arms */}
        <group
          ref={leftArmRef}
          position={[-POT_WIDTH / 2 + 0.002, isMint ? POT_HEIGHT * 0.66 : POT_HEIGHT * 0.64, 0]}
        >
          <mesh
            geometry={leftArmGeo}
            material={potMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          />
          <mesh
            position={isMint ? [-0.024, -0.022, 0] : [-0.024, 0.022, 0]}
            material={potMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          >
            <sphereGeometry args={[0.0082, 10, 10]} />
          </mesh>
        </group>

        <group
          ref={rightArmRef}
          position={[POT_WIDTH / 2 - 0.002, isMint ? POT_HEIGHT * 0.66 : POT_HEIGHT * 0.64, 0]}
        >
          <mesh
            geometry={rightArmGeo}
            material={potMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          />
          <mesh
            position={isMint ? [0.024, -0.022, 0] : [0.024, 0.022, 0]}
            material={potMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          >
            <sphereGeometry args={[0.0082, 10, 10]} />
          </mesh>
        </group>

        {/* Standing cylindrical LEGO legs touching the floor (y = 0) */}
        <group ref={leftFootRef} position={[-0.03, 0.004, 0]}>
          <mesh material={potMaterial} receiveShadow userData={{ nonCollidable: true }}>
            <sphereGeometry args={[0.0145, 12, 10]} />
          </mesh>
          <mesh
            position={[0, -0.018, 0]}
            material={potMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          >
            <cylinderGeometry args={[0.0145, 0.0145, 0.036, 16]} />
          </mesh>
          <mesh
            position={[0, -0.038, 0]}
            material={potMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          >
            <cylinderGeometry args={[0.0155, 0.0155, 0.004, 16]} />
          </mesh>
        </group>

        <group ref={rightFootRef} position={[0.03, 0.004, 0]}>
          <mesh material={potMaterial} receiveShadow userData={{ nonCollidable: true }}>
            <sphereGeometry args={[0.0145, 12, 10]} />
          </mesh>
          <mesh
            position={[0, -0.018, 0]}
            material={potMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          >
            <cylinderGeometry args={[0.0145, 0.0145, 0.036, 16]} />
          </mesh>
          <mesh
            position={[0, -0.038, 0]}
            material={potMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          >
            <cylinderGeometry args={[0.0155, 0.0155, 0.004, 16]} />
          </mesh>
        </group>

        {/* Plant Foliage Top (sways dynamically with movement) */}
        <group ref={plantTopRef} position={[0, POT_HEIGHT, 0]}>
          {isMint ? (
            <>
              {/* Succulent rosette core */}
              <mesh
                position={[0, 0.016, 0]}
                material={foliageMaterial}
                receiveShadow
                userData={{ nonCollidable: true }}
              >
                <sphereGeometry args={[0.022, 14, 12]} />
              </mesh>

              {/* Outer flared succulent petals */}
              {MINT_OUTER_LEAVES.map((angle) => (
                <group key={`outer-${angle}`} rotation={[0, angle, 0]}>
                  <mesh
                    geometry={petalGeo}
                    material={foliageMaterial}
                    position={[0, 0.005, 0.018]}
                    rotation={[1.05, 0, 0]}
                    receiveShadow
                    userData={{ nonCollidable: true }}
                  />
                </group>
              ))}

              {/* Middle angled-up petals */}
              {MINT_MID_LEAVES.map((angle) => (
                <group key={`mid-${angle}`} rotation={[0, angle, 0]}>
                  <mesh
                    geometry={petalGeo}
                    material={foliageMaterial}
                    position={[0, 0.014, 0.014]}
                    rotation={[0.55, 0, 0]}
                    scale={[0.92, 0.92, 0.92]}
                    receiveShadow
                    userData={{ nonCollidable: true }}
                  />
                </group>
              ))}

              {/* Inner cupped crown petals */}
              {MINT_INNER_LEAVES.map((angle) => (
                <group key={`inner-${angle}`} rotation={[0, angle, 0]}>
                  <mesh
                    geometry={petalGeo}
                    material={foliageMaterial}
                    position={[0, 0.022, 0.008]}
                    rotation={[0.2, 0, 0]}
                    scale={[0.78, 0.78, 0.78]}
                    receiveShadow
                    userData={{ nonCollidable: true }}
                  />
                </group>
              ))}

              {/* Tall ribbed emerald flower stalk */}
              <group position={[0, 0.026, 0]}>
                <mesh
                  position={[0, 0.056, 0]}
                  material={foliageMaterial}
                  receiveShadow
                  userData={{ nonCollidable: true }}
                >
                  <cylinderGeometry args={[0.0036, 0.0042, 0.112, 10]} />
                </mesh>
                {STALK_RIBS.map((ry) => (
                  <mesh
                    key={`rib-${ry}`}
                    position={[0, ry, 0]}
                    rotation={[Math.PI / 2, 0, 0]}
                    material={foliageMaterial}
                    userData={{ nonCollidable: true }}
                  >
                    <torusGeometry args={[0.0044, 0.0014, 6, 12]} />
                  </mesh>
                ))}

                {/* Top coral-orange bud */}
                <mesh
                  position={[0, 0.114, 0]}
                  material={foliageMaterial}
                  userData={{ nonCollidable: true }}
                >
                  <cylinderGeometry args={[0.0075, 0.0045, 0.012, 12]} />
                </mesh>
                <mesh
                  position={[0, 0.123, 0]}
                  material={coralMaterial}
                  userData={{ nonCollidable: true }}
                >
                  <cylinderGeometry args={[0.009, 0.0085, 0.0075, 14]} />
                </mesh>

                {/* Lower left-facing coral + yellow star bell flower */}
                <group position={[-0.006, 0.078, 0.004]} rotation={[0.12, 0.18, Math.PI / 2 + 0.1]}>
                  <mesh
                    position={[0, 0.008, 0]}
                    material={foliageMaterial}
                    userData={{ nonCollidable: true }}
                  >
                    <coneGeometry args={[0.013, 0.015, 8]} />
                  </mesh>
                  <mesh
                    position={[0, 0.018, 0]}
                    material={coralMaterial}
                    userData={{ nonCollidable: true }}
                  >
                    <cylinderGeometry args={[0.0072, 0.009, 0.017, 12]} />
                  </mesh>
                  <mesh
                    geometry={starBloomGeo}
                    material={yellowMaterial}
                    position={[0, 0.028, 0]}
                    rotation={[Math.PI / 2, 0, 0]}
                    userData={{ nonCollidable: true }}
                  />
                </group>

                {/* Upper right-back coral + yellow star bell flower */}
                <group position={[0.006, 0.098, -0.005]} rotation={[-0.2, -0.5, -Math.PI / 2 - 0.15]}>
                  <mesh
                    position={[0, 0.008, 0]}
                    material={foliageMaterial}
                    userData={{ nonCollidable: true }}
                  >
                    <coneGeometry args={[0.013, 0.015, 8]} />
                  </mesh>
                  <mesh
                    position={[0, 0.018, 0]}
                    material={coralMaterial}
                    userData={{ nonCollidable: true }}
                  >
                    <cylinderGeometry args={[0.0072, 0.009, 0.017, 12]} />
                  </mesh>
                  <mesh
                    geometry={starBloomGeo}
                    material={yellowMaterial}
                    position={[0, 0.028, 0]}
                    rotation={[Math.PI / 2, 0, 0]}
                    userData={{ nonCollidable: true }}
                  />
                </group>
              </group>
            </>
          ) : (
            <>
              {/* Woody central stem base */}
              <mesh
                position={[0, 0.01, 0]}
                material={soilMaterial}
                userData={{ nonCollidable: true }}
              >
                <cylinderGeometry args={[0.009, 0.011, 0.02, 10]} />
              </mesh>

              {/* Central hot-pink daisy bloom */}
              <group position={[0, 0.036, 0.002]}>
                <mesh
                  position={[0, -0.012, 0]}
                  material={foliageMaterial}
                  userData={{ nonCollidable: true }}
                >
                  <cylinderGeometry args={[0.006, 0.008, 0.022, 10]} />
                </mesh>
                <mesh
                  geometry={daisyGeo}
                  material={magentaMaterial}
                  rotation={[Math.PI / 2, 0, 0]}
                  userData={{ nonCollidable: true }}
                />
                <mesh
                  position={[0, 0.0025, 0]}
                  material={darkCoreMaterial}
                  userData={{ nonCollidable: true }}
                >
                  <cylinderGeometry args={[0.0038, 0.0038, 0.003, 10]} />
                </mesh>
              </group>

              {/* Three outward-bursting teal succulent + hot-pink flower clusters */}
              {PINK_CLUSTERS.map((cluster) => (
                <group
                  key={cluster.id}
                  position={[cluster.pos[0], cluster.pos[1], cluster.pos[2]]}
                  rotation={[cluster.rot[0], cluster.rot[1], cluster.rot[2]]}
                >
                  {/* Cluster hub */}
                  <mesh
                    position={[0, 0.016, 0]}
                    material={foliageMaterial}
                    userData={{ nonCollidable: true }}
                  >
                    <sphereGeometry args={[0.014, 10, 10]} />
                  </mesh>

                  {/* Spiky upward-curving teal succulent blades */}
                  {CLUSTER_BLADE_ANGLES.map((angle) => (
                    <group key={`blade-${cluster.id}-${angle}`} rotation={[0, angle, 0]}>
                      <mesh
                        position={[0, 0.022, 0.012]}
                        rotation={[0.45, 0, 0]}
                        material={foliageMaterial}
                        userData={{ nonCollidable: true }}
                      >
                        <capsuleGeometry args={[0.0042, 0.022, 5, 8]} />
                      </mesh>
                    </group>
                  ))}

                  {/* Main large hot-pink daisy on the cluster */}
                  <group position={[0, 0.038, 0.01]} rotation={[0.45, 0, 0]}>
                    <mesh
                      geometry={daisyGeo}
                      material={magentaMaterial}
                      rotation={[Math.PI / 2, 0, 0]}
                      scale={[0.92, 0.92, 0.92]}
                      userData={{ nonCollidable: true }}
                    />
                    <mesh
                      position={[0, 0.0025, 0]}
                      material={darkCoreMaterial}
                      userData={{ nonCollidable: true }}
                    >
                      <cylinderGeometry args={[0.0034, 0.0034, 0.003, 10]} />
                    </mesh>
                  </group>

                  {/* Two smaller tiered hot-pink round flower buds */}
                  <group position={[-0.015, 0.036, -0.008]} rotation={[-0.35, 0, 0.35]}>
                    <mesh material={magentaMaterial} userData={{ nonCollidable: true }}>
                      <cylinderGeometry args={[0.0085, 0.0085, 0.0055, 12]} />
                    </mesh>
                    <mesh
                      position={[0, 0.004, 0]}
                      material={magentaMaterial}
                      userData={{ nonCollidable: true }}
                    >
                      <cylinderGeometry args={[0.0055, 0.0055, 0.004, 10]} />
                    </mesh>
                  </group>

                  <group position={[0.015, 0.034, -0.006]} rotation={[-0.25, 0, -0.4]}>
                    <mesh material={magentaMaterial} userData={{ nonCollidable: true }}>
                      <cylinderGeometry args={[0.008, 0.008, 0.005, 12]} />
                    </mesh>
                    <mesh
                      position={[0, 0.0038, 0]}
                      material={magentaMaterial}
                      userData={{ nonCollidable: true }}
                    >
                      <cylinderGeometry args={[0.005, 0.005, 0.0038, 10]} />
                    </mesh>
                  </group>
                </group>
              ))}
            </>
          )}
        </group>
      </group>
    </group>
  );
}
