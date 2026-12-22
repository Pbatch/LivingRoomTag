import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { CharacterMotionState } from '../character/actorPose';
import {
  buildCharacterGeometries,
  createBlobShadowTexture,
  createFaceTexture,
  POT_BASE_Y,
  POT_DEPTH,
  POT_HEIGHT,
  POT_WIDTH,
  type PlayableCharacterId,
} from '../character/plantGeometry';

export type { PlayableCharacterId } from '../character/plantGeometry';

export const DEFAULT_CHARACTER_NAMES: Record<PlayableCharacterId, string> = {
  mint: 'James',
  pink: 'Katy',
};

export function defaultNameForCharacter(id: PlayableCharacterId): string {
  return DEFAULT_CHARACTER_NAMES[id];
}

export function otherCharacterId(id: PlayableCharacterId): PlayableCharacterId {
  return id === 'mint' ? 'pink' : 'mint';
}

export interface PlantCharacterProps {
  characterId: PlayableCharacterId;
  motionRef: React.RefObject<CharacterMotionState>;
}

const CHARACTER_SCALE = 0.6;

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
  const geos = useMemo(() => buildCharacterGeometries(isMint), [isMint]);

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
      geos.pot.dispose();
      geos.soil.dispose();
      geos.leftArm.dispose();
      geos.rightArm.dispose();
      geos.foot.dispose();
      geos.foliage.dispose();
      geos.accentA.dispose();
      geos.accentB.dispose();
      geos.pinkStem?.dispose();
    };
  }, [geos]);

  useEffect(() => {
    return () => {
      soilMaterial.dispose();
      coralMaterial.dispose();
      yellowMaterial.dispose();
      magentaMaterial.dispose();
      darkCoreMaterial.dispose();
    };
  }, [soilMaterial, coralMaterial, yellowMaterial, magentaMaterial, darkCoreMaterial]);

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
        {/* Main rounded LEGO pot body (+ back lip on Mint) */}
        <mesh
          geometry={geos.pot}
          material={potMaterial}
          receiveShadow
          userData={{ nonCollidable: true }}
        />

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

        {/* Merged brown LEGO soil bed + 6 circular studs */}
        <mesh
          geometry={geos.soil}
          material={soilMaterial}
          receiveShadow
          userData={{ nonCollidable: true }}
        />

        {/* Left & Right Curved LEGO Arms */}
        <group
          ref={leftArmRef}
          position={[-POT_WIDTH / 2 + 0.002, isMint ? POT_HEIGHT * 0.66 : POT_HEIGHT * 0.64, 0]}
        >
          <mesh
            geometry={geos.leftArm}
            material={potMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          />
        </group>

        <group
          ref={rightArmRef}
          position={[POT_WIDTH / 2 - 0.002, isMint ? POT_HEIGHT * 0.66 : POT_HEIGHT * 0.64, 0]}
        >
          <mesh
            geometry={geos.rightArm}
            material={potMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          />
        </group>

        {/* Standing cylindrical LEGO legs touching the floor (y = 0) */}
        <group ref={leftFootRef} position={[-0.03, 0.004, 0]}>
          <mesh
            geometry={geos.foot}
            material={potMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          />
        </group>

        <group ref={rightFootRef} position={[0.03, 0.004, 0]}>
          <mesh
            geometry={geos.foot}
            material={potMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          />
        </group>

        {/* Plant Foliage Top (sways dynamically with movement, merged per material) */}
        <group ref={plantTopRef} position={[0, POT_HEIGHT, 0]}>
          {geos.pinkStem && (
            <mesh
              geometry={geos.pinkStem}
              material={soilMaterial}
              userData={{ nonCollidable: true }}
            />
          )}
          <mesh
            geometry={geos.foliage}
            material={foliageMaterial}
            receiveShadow
            userData={{ nonCollidable: true }}
          />
          <mesh
            geometry={geos.accentA}
            material={isMint ? coralMaterial : magentaMaterial}
            userData={{ nonCollidable: true }}
          />
          <mesh
            geometry={geos.accentB}
            material={isMint ? yellowMaterial : darkCoreMaterial}
            userData={{ nonCollidable: true }}
          />
        </group>
      </group>
    </group>
  );
}
