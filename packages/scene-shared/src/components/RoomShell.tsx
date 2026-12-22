import { Suspense, useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { useGLTF, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import type {
  CurtainMaterial,
  FloorMaterial,
  RoomConfig,
  WallOpening,
  WallSide,
} from '../types/scene';
import { AssetErrorBoundary } from './AssetErrorBoundary';
import { CurtainAssembly, RomanBlindAssembly } from './CurtainAssembly';

interface RoomShellProps {
  room: RoomConfig;
  closedCurtains?: Record<string, boolean>;
  onBackgroundClick?: () => void;
}

function CustomRoomModel({ url }: { url: string }) {
  const { scene } = useGLTF(url);
  const cloned = useMemo(() => {
    const copy = scene.clone(true);
    copy.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.receiveShadow = true;
      }
    });
    return copy;
  }, [scene]);

  return <primitive object={cloned} />;
}

interface TexturedFloorProps {
  width: number;
  depth: number;
  material: FloorMaterial;
}

function TexturedFloor({ width, depth, material }: TexturedFloorProps) {
  const gl = useThree((state) => state.gl);

  const textureUrls = useMemo(() => {
    const urls: Record<string, string> = {};
    if (material.albedoUrl) urls.map = material.albedoUrl;
    if (material.normalUrl) urls.normalMap = material.normalUrl;
    if (material.roughnessUrl) urls.roughnessMap = material.roughnessUrl;
    return urls;
  }, [material.albedoUrl, material.normalUrl, material.roughnessUrl]);

  const loaded = useTexture(textureUrls);
  const rotationDeg = material.rotationDeg ?? 0;
  const [tileW, tileD] = material.tileSizeMeters;

  useEffect(() => {
    const maxAnisotropy = Math.min(gl.capabilities.getMaxAnisotropy(), 8);
    const rotRad = (rotationDeg * Math.PI) / 180;
    const isQuarterTurn = Math.abs(rotationDeg % 180) === 90;
    const repeatX = isQuarterTurn ? width / tileD : width / tileW;
    const repeatY = isQuarterTurn ? depth / tileW : depth / tileD;

    for (const [key, tex] of Object.entries(loaded)) {
      if (!(tex instanceof THREE.Texture)) continue;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.center.set(0.5, 0.5);
      tex.rotation = rotRad;
      tex.repeat.set(repeatX, repeatY);
      tex.anisotropy = maxAnisotropy;
      tex.colorSpace = key === 'map' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.needsUpdate = true;
    }
  }, [loaded, gl, width, depth, tileW, tileD, rotationDeg]);

  const normalScale = useMemo(() => {
    const strength = material.normalScale ?? 0.35;
    return new THREE.Vector2(strength, strength);
  }, [material.normalScale]);

  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
      <planeGeometry args={[width, depth]} />
      <meshStandardMaterial
        color={material.color ?? '#ffffff'}
        map={loaded.map}
        normalMap={loaded.normalMap}
        normalScale={normalScale}
        roughnessMap={loaded.roughnessMap}
        roughness={material.roughness ?? (loaded.roughnessMap ? 1.0 : 0.85)}
      />
    </mesh>
  );
}

function SolidFloor({
  width,
  depth,
  color,
  roughness,
}: {
  width: number;
  depth: number;
  color: string;
  roughness: number;
}) {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
      <planeGeometry args={[width, depth]} />
      <meshStandardMaterial color={color} roughness={roughness} />
    </mesh>
  );
}

/** Shared materials for fixed-color architectural hardware & glazing (avoids ~60+ duplicate instances). */
const SHARED_GLASS_MAT = new THREE.MeshStandardMaterial({
  color: '#c9dfee',
  transparent: true,
  opacity: 0.26,
  roughness: 0.08,
  metalness: 0.1,
  side: THREE.DoubleSide,
});
const SHARED_HANDLE_MAT = new THREE.MeshStandardMaterial({ color: '#f8f8f6', roughness: 0.25 });
const SHARED_VENT_MAT = new THREE.MeshStandardMaterial({ color: '#ecebe6', roughness: 0.4 });
const SHARED_GASKET_MAT = new THREE.MeshStandardMaterial({ color: '#2b2d30', roughness: 0.8 });
const SHARED_TRACK_CAP_MAT = new THREE.MeshStandardMaterial({
  color: '#d8dad5',
  metalness: 0.4,
  roughness: 0.35,
});
const SHARED_TRACK_BRACKET_MAT = new THREE.MeshStandardMaterial({
  color: '#d9dbd6',
  metalness: 0.45,
  roughness: 0.35,
});
const SHARED_POLE_FINIAL_MAT = new THREE.MeshStandardMaterial({
  color: '#a9adb2',
  metalness: 0.8,
  roughness: 0.28,
});
const SHARED_POLE_BRACKET_MAT = new THREE.MeshStandardMaterial({
  color: '#a9adb2',
  metalness: 0.75,
  roughness: 0.35,
});

/** Map a world-axis opening center to the wall's local horizontal U axis (+U = right from inside) */
function toWallLocalU(wall: WallSide, worldCenter: number): number {
  if (wall === 'front' || wall === 'left') {
    return -worldCenter;
  }
  return worldCenter;
}

function AluminiumTrack({
  trackLength,
  trackY,
  ceilingY,
}: {
  trackLength: number;
  trackY: number;
  ceilingY: number;
}) {
  const trackZ = 0.058;
  const trackH = 0.022;
  const trackD = 0.018;
  const supportHeight = Math.max(0.02, ceilingY - (trackY + trackH / 2));
  const bracketPositions = [-0.46, -0.23, 0, 0.23, 0.46].map((f) => f * trackLength);

  return (
    <group>
      {/* Slim uncorded white/silver anodized aluminium track */}
      <mesh position={[0, trackY, trackZ]} castShadow receiveShadow>
        <boxGeometry args={[trackLength, trackH, trackD]} />
        <meshStandardMaterial color="#eceee9" metalness={0.35} roughness={0.32} />
      </mesh>
      {/* End caps */}
      {[-trackLength / 2, trackLength / 2].map((ex) => (
        <mesh key={ex} position={[ex, trackY, trackZ]} material={SHARED_TRACK_CAP_MAT}>
          <boxGeometry args={[0.008, trackH + 0.004, trackD + 0.004]} />
        </mesh>
      ))}
      {/* 57mm TopFix ceiling single-support brackets */}
      {bracketPositions.map((bx) => (
        <group key={bx} position={[bx, trackY + trackH / 2 + supportHeight / 2, trackZ]}>
          <mesh material={SHARED_TRACK_BRACKET_MAT}>
            <boxGeometry args={[0.014, supportHeight, 0.014]} />
          </mesh>
          {/* Ceiling plate */}
          <mesh position={[0, supportHeight / 2 - 0.003, 0]} material={SHARED_TRACK_BRACKET_MAT}>
            <boxGeometry args={[0.032, 0.006, 0.032]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function CurtainPole({ width, height }: { width: number; height: number }) {
  const poleLength = width + 0.44;
  const poleY = height + 0.075;
  const poleZ = 0.065;
  const bracketOffset = width / 2 + 0.14;

  return (
    <group>
      {/* Brushed steel rod */}
      <mesh position={[0, poleY, poleZ]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.011, 0.011, poleLength, 16]} />
        <meshStandardMaterial color="#b9bcc0" metalness={0.75} roughness={0.32} />
      </mesh>
      {/* End finials */}
      <mesh
        position={[-poleLength / 2, poleY, poleZ]}
        rotation={[0, 0, Math.PI / 2]}
        material={SHARED_POLE_FINIAL_MAT}
      >
        <cylinderGeometry args={[0.017, 0.017, 0.014, 16]} />
      </mesh>
      <mesh
        position={[poleLength / 2, poleY, poleZ]}
        rotation={[0, 0, Math.PI / 2]}
        material={SHARED_POLE_FINIAL_MAT}
      >
        <cylinderGeometry args={[0.017, 0.017, 0.014, 16]} />
      </mesh>
      {/* Wall mounting brackets */}
      {[-bracketOffset, bracketOffset].map((bx) => (
        <mesh key={bx} position={[bx, poleY, poleZ / 2]} material={SHARED_POLE_BRACKET_MAT}>
          <boxGeometry args={[0.016, 0.036, poleZ]} />
        </mesh>
      ))}
    </group>
  );
}

function RecessReveal({
  width,
  height,
  depth,
  color,
  includeBottom = false,
}: {
  width: number;
  height: number;
  depth: number;
  color: string;
  includeBottom?: boolean;
}) {
  const thickness = 0.012;
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color, roughness: 0.92 }), [color]);
  useEffect(() => () => mat.dispose(), [mat]);
  return (
    <group>
      {/* Left reveal jamb */}
      <mesh position={[-width / 2 - thickness / 2, height / 2, -depth / 2]} material={mat} receiveShadow>
        <boxGeometry args={[thickness, height, depth]} />
      </mesh>
      {/* Right reveal jamb */}
      <mesh position={[width / 2 + thickness / 2, height / 2, -depth / 2]} material={mat} receiveShadow>
        <boxGeometry args={[thickness, height, depth]} />
      </mesh>
      {/* Top lintel soffit */}
      <mesh position={[0, height + thickness / 2, -depth / 2]} material={mat} receiveShadow>
        <boxGeometry args={[width + thickness * 2, thickness, depth]} />
      </mesh>
      {/* Optional bottom reveal */}
      {includeBottom && (
        <mesh position={[0, -thickness / 2, -depth / 2]} material={mat} receiveShadow>
          <boxGeometry args={[width + thickness * 2, thickness, depth]} />
        </mesh>
      )}
    </group>
  );
}

function WindowAssembly({
  opening,
  wallColor,
  curtainMaterial,
  curtainsClosed,
}: {
  opening: WallOpening;
  wallColor: string;
  curtainMaterial?: CurtainMaterial;
  curtainsClosed?: boolean;
}) {
  const {
    width,
    height,
    recessDepth,
    panels = 3,
    lowerPaneHeight = 0.32,
    frameColor = '#f5f4f0',
    sillOverhang = 0.055,
  } = opening;

  const outerFrame = 0.055;
  const mullionW = 0.05;
  const transomH = 0.055;
  const frameDepth = 0.06;
  const frameZ = -recessDepth + frameDepth / 2 + 0.01;

  const innerW = width - outerFrame * 2;
  const bayW = (innerW - mullionW * (panels - 1)) / panels;
  const innerH = height - outerFrame * 2;
  const lowerH = Math.min(Math.max(lowerPaneHeight, 0.15), innerH * 0.45);
  const transomY = outerFrame + lowerH + transomH / 2;
  const upperH = innerH - lowerH - transomH;

  const sillThickness = 0.032;
  const sillDepth = recessDepth + sillOverhang;
  const sillWidth = width + 0.06;

  const frameMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.35 }),
    [frameColor],
  );
  const sashMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.32 }),
    [frameColor],
  );
  useEffect(() => {
    return () => {
      frameMat.dispose();
      sashMat.dispose();
    };
  }, [frameMat, sashMat]);

  return (
    <group>
      {/* Plaster recess reveal */}
      <RecessReveal width={width} height={height} depth={recessDepth} color={wallColor} />

      {/* Overhanging white windowsill (top surface sits flush at local y = 0) */}
      <mesh
        position={[0, -sillThickness / 2, (sillOverhang - recessDepth) / 2]}
        castShadow
        receiveShadow
      >
        <boxGeometry args={[sillWidth, sillThickness, sillDepth]} />
        <meshStandardMaterial color={frameColor} roughness={0.45} />
      </mesh>

      {/* Outer uPVC window perimeter frame */}
      <group position={[0, 0, frameZ]}>
        {/* Top rail */}
        <mesh position={[0, height - outerFrame / 2, 0]} material={frameMat}>
          <boxGeometry args={[width, outerFrame, frameDepth]} />
        </mesh>
        {/* Bottom rail */}
        <mesh position={[0, outerFrame / 2, 0]} material={frameMat}>
          <boxGeometry args={[width, outerFrame, frameDepth]} />
        </mesh>
        {/* Left jamb */}
        <mesh position={[-width / 2 + outerFrame / 2, height / 2, 0]} material={frameMat}>
          <boxGeometry args={[outerFrame, height, frameDepth]} />
        </mesh>
        {/* Right jamb */}
        <mesh position={[width / 2 - outerFrame / 2, height / 2, 0]} material={frameMat}>
          <boxGeometry args={[outerFrame, height, frameDepth]} />
        </mesh>

        {/* Horizontal transom bar across all bays */}
        <mesh position={[0, transomY, 0]} material={frameMat}>
          <boxGeometry args={[innerW, transomH, frameDepth * 0.92]} />
        </mesh>

        {/* Vertical mullions between bays */}
        {Array.from({ length: panels - 1 }, (_, i) => {
          const mx = -innerW / 2 + (i + 1) * bayW + (i + 0.5) * mullionW;
          return (
            <mesh key={`mullion-${mx.toFixed(3)}`} position={[mx, height / 2, 0]} material={frameMat}>
              <boxGeometry args={[mullionW, innerH, frameDepth * 0.95]} />
            </mesh>
          );
        })}

        {/* Per-bay casement sashes, glass panes, handles, and trickle vents */}
        {Array.from({ length: panels }, (_, i) => {
          const bx = -innerW / 2 + i * (bayW + mullionW) + bayW / 2;
          const isOuterLeft = i === 0;
          const isOuterRight = i === panels - 1;
          const sashW = 0.028;
          const upperCenterY = transomY + transomH / 2 + upperH / 2;
          const lowerCenterY = outerFrame + lowerH / 2;

          return (
            <group key={`bay-${bx.toFixed(3)}`} position={[bx, 0, 0]}>
              {/* Subtle inner sash trim around upper pane */}
              <mesh position={[0, upperCenterY + upperH / 2 - sashW / 2, 0.008]} material={sashMat}>
                <boxGeometry args={[bayW, sashW, frameDepth * 0.65]} />
              </mesh>
              <mesh position={[0, upperCenterY - upperH / 2 + sashW / 2, 0.008]} material={sashMat}>
                <boxGeometry args={[bayW, sashW, frameDepth * 0.65]} />
              </mesh>
              <mesh position={[-bayW / 2 + sashW / 2, upperCenterY, 0.008]} material={sashMat}>
                <boxGeometry args={[sashW, upperH, frameDepth * 0.65]} />
              </mesh>
              <mesh position={[bayW / 2 - sashW / 2, upperCenterY, 0.008]} material={sashMat}>
                <boxGeometry args={[sashW, upperH, frameDepth * 0.65]} />
              </mesh>

              {/* Upper glass pane */}
              <mesh position={[0, upperCenterY, -0.005]} material={SHARED_GLASS_MAT}>
                <planeGeometry args={[bayW - sashW * 2, upperH - sashW * 2]} />
              </mesh>

              {/* Lower glass pane */}
              <mesh position={[0, lowerCenterY, -0.005]} material={SHARED_GLASS_MAT}>
                <planeGeometry args={[bayW - 0.02, lowerH - 0.02]} />
              </mesh>

              {/* Outer bay casement handles + top trickle vents */}
              {(isOuterLeft || isOuterRight) && (
                <>
                  {/* Handle on inner stile of outer bay */}
                  <group
                    position={[
                      isOuterLeft ? bayW / 2 - 0.015 : -bayW / 2 + 0.015,
                      upperCenterY - upperH * 0.16,
                      frameDepth / 2 + 0.018,
                    ]}
                  >
                    <mesh material={SHARED_HANDLE_MAT}>
                      <boxGeometry args={[0.018, 0.048, 0.014]} />
                    </mesh>
                    <mesh position={[0, -0.045, 0.012]} material={SHARED_HANDLE_MAT}>
                      <boxGeometry args={[0.012, 0.085, 0.014]} />
                    </mesh>
                  </group>
                  {/* Trickle vent on top frame */}
                  <mesh
                    position={[0, height - outerFrame / 2, frameDepth / 2 + 0.008]}
                    material={SHARED_VENT_MAT}
                  >
                    <boxGeometry args={[bayW * 0.55, 0.018, 0.012]} />
                  </mesh>
                </>
              )}
            </group>
          );
        })}
      </group>

      {/* Window treatment: either recess-fit Roman blind or brushed metal pole + curtains */}
      {curtainMaterial?.windowStyle === 'roman-blind' ? (
        <RomanBlindAssembly
          openingWidth={width}
          openingHeight={height}
          material={curtainMaterial}
        />
      ) : (
        <>
          <CurtainPole width={width} height={height} />
          {opening.curtains && (
            <CurtainAssembly
              openingWidth={width}
              openingHeight={height}
              sillHeight={opening.sillHeight}
              curtains={opening.curtains}
              materialOverride={curtainMaterial}
              closed={curtainsClosed}
            />
          )}
        </>
      )}
    </group>
  );
}

function BifoldDoorAssembly({
  opening,
  wallColor,
  roomHeight,
  curtainMaterial,
  curtainsClosed,
}: {
  opening: WallOpening;
  wallColor: string;
  roomHeight: number;
  curtainMaterial?: CurtainMaterial;
  curtainsClosed?: boolean;
}) {
  const { width, height, recessDepth, panels = 3, frameColor = '#f5f4f0' } = opening;

  const outerFrame = 0.05;
  const thresholdH = 0.028;
  const frameDepth = 0.065;
  const frameZ = -recessDepth + frameDepth / 2 + 0.01;

  const innerW = width - outerFrame * 2;
  const seamGap = 0.006;
  const leafW = (innerW - seamGap * (panels - 1)) / panels;
  const leafH = height - outerFrame - thresholdH;
  const stileW = 0.055;
  const railH = 0.068;

  const frameMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.35 }),
    [frameColor],
  );
  const leafMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.32 }),
    [frameColor],
  );
  useEffect(() => {
    return () => {
      frameMat.dispose();
      leafMat.dispose();
    };
  }, [frameMat, leafMat]);

  return (
    <group>
      {/* Plaster recess reveal */}
      <RecessReveal width={width} height={height} depth={recessDepth} color={wallColor} />

      {/* Warm oak floor threshold strip */}
      <mesh position={[0, thresholdH / 2, -recessDepth / 2 + 0.02]} receiveShadow>
        <boxGeometry args={[width + 0.02, thresholdH, recessDepth + 0.06]} />
        <meshStandardMaterial color="#a4784d" roughness={0.65} />
      </mesh>

      {/* Outer uPVC perimeter track & jambs */}
      <group position={[0, 0, frameZ]}>
        {/* Top head track */}
        <mesh position={[0, height - outerFrame / 2, 0]} material={frameMat}>
          <boxGeometry args={[width, outerFrame, frameDepth]} />
        </mesh>
        {/* Left jamb */}
        <mesh position={[-width / 2 + outerFrame / 2, height / 2, 0]} material={frameMat}>
          <boxGeometry args={[outerFrame, height, frameDepth]} />
        </mesh>
        {/* Right jamb */}
        <mesh position={[width / 2 - outerFrame / 2, height / 2, 0]} material={frameMat}>
          <boxGeometry args={[outerFrame, height, frameDepth]} />
        </mesh>

        {/* Bi-fold door leaves */}
        {Array.from({ length: panels }, (_, i) => {
          const lx = -innerW / 2 + i * (leafW + seamGap) + leafW / 2;
          const centerY = thresholdH + leafH / 2;

          return (
            <group key={`leaf-${lx.toFixed(3)}`} position={[lx, 0, 0]}>
              {/* Left stile */}
              <mesh position={[-leafW / 2 + stileW / 2, centerY, 0]} material={leafMat}>
                <boxGeometry args={[stileW, leafH, frameDepth * 0.86]} />
              </mesh>
              {/* Right stile */}
              <mesh position={[leafW / 2 - stileW / 2, centerY, 0]} material={leafMat}>
                <boxGeometry args={[stileW, leafH, frameDepth * 0.86]} />
              </mesh>
              {/* Top rail */}
              <mesh position={[0, thresholdH + leafH - railH / 2, 0]} material={leafMat}>
                <boxGeometry args={[leafW, railH, frameDepth * 0.86]} />
              </mesh>
              {/* Bottom rail */}
              <mesh position={[0, thresholdH + railH / 2, 0]} material={leafMat}>
                <boxGeometry args={[leafW, railH, frameDepth * 0.86]} />
              </mesh>
              {/* Full-height glass pane (~195cm) */}
              <mesh position={[0, centerY, -0.004]} material={SHARED_GLASS_MAT}>
                <planeGeometry args={[leafW - stileW * 2, leafH - railH * 2]} />
              </mesh>
              {/* Subtle dark vertical gasket seam on right edge of leaf */}
              {i < panels - 1 && (
                <mesh position={[leafW / 2 + seamGap / 2, centerY, 0.004]} material={SHARED_GASKET_MAT}>
                  <boxGeometry args={[seamGap, leafH, frameDepth * 0.78]} />
                </mesh>
              )}
              {/* Trickle vent on outer leaves */}
              {(i === 0 || i === panels - 1) && (
                <mesh
                  position={[0, thresholdH + leafH - railH / 2, frameDepth / 2 + 0.005]}
                  material={SHARED_VENT_MAT}
                >
                  <boxGeometry args={[leafW * 0.52, 0.018, 0.012]} />
                </mesh>
              )}
            </group>
          );
        })}

        {/* White lever handle on the left leaf (opening side by doormat) */}
        <group position={[innerW / 2 - stileW / 2, 1.0, frameDepth / 2 + 0.02]}>
          <mesh material={SHARED_HANDLE_MAT}>
            <boxGeometry args={[0.024, 0.095, 0.014]} />
          </mesh>
          <mesh position={[-0.055, 0.018, 0.016]} material={SHARED_HANDLE_MAT}>
            <boxGeometry args={[0.115, 0.018, 0.014]} />
          </mesh>
        </group>

        {/* White D-pull handle on the opposite fold seam */}
        <group position={[-innerW / 2 + leafW + seamGap / 2, 1.04, frameDepth / 2 + 0.022]}>
          <mesh material={SHARED_HANDLE_MAT}>
            <boxGeometry args={[0.018, 0.11, 0.014]} />
          </mesh>
          <mesh position={[-0.022, 0, 0.015]} material={SHARED_HANDLE_MAT}>
            <boxGeometry args={[0.014, 0.09, 0.014]} />
          </mesh>
        </group>
      </group>

      {/* Patio door hardware + curtains: either 2.5m TopFix aluminium track or brushed steel pole */}
      {curtainMaterial?.patioHardware === 'aluminium-track' ? (
        (() => {
          const trackLength = curtainMaterial.patioTrackLength ?? 2.5;
          const ceilingY = roomHeight - opening.sillHeight;
          const trackY = ceilingY - 0.057;
          const trackOuterOverhang = Math.max(0.2, (trackLength - width) / 2 - 0.03);
          return (
            <>
              <AluminiumTrack trackLength={trackLength} trackY={trackY} ceilingY={ceilingY} />
              {opening.curtains && (
                <CurtainAssembly
                  openingWidth={width}
                  openingHeight={height}
                  sillHeight={opening.sillHeight}
                  curtains={opening.curtains}
                  materialOverride={curtainMaterial}
                  trackTopY={trackY - 0.006}
                  trackOuterOverhang={trackOuterOverhang}
                  closed={curtainsClosed}
                />
              )}
            </>
          );
        })()
      ) : (
        <>
          <CurtainPole width={width} height={height} />
          {opening.curtains && (
            <CurtainAssembly
              openingWidth={width}
              openingHeight={height}
              sillHeight={opening.sillHeight}
              curtains={opening.curtains}
              materialOverride={curtainMaterial}
              closed={curtainsClosed}
            />
          )}
        </>
      )}
    </group>
  );
}

function DoorwayAssembly({ opening }: { opening: WallOpening }) {
  const { width, height, recessDepth, frameColor = '#f4f2ec' } = opening;
  const trimW = 0.072;
  const trimDepth = 0.018;
  const jambThick = 0.024;

  const jambMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.5 }),
    [frameColor],
  );
  const trimMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.45 }),
    [frameColor],
  );
  useEffect(() => {
    return () => {
      jambMat.dispose();
      trimMat.dispose();
    };
  }, [jambMat, trimMat]);

  return (
    <group>
      {/* Painted wood door lining / jambs & lintel soffit */}
      <mesh position={[-width / 2 - jambThick / 2, height / 2, -recessDepth / 2]} material={jambMat} receiveShadow>
        <boxGeometry args={[jambThick, height, recessDepth]} />
      </mesh>
      <mesh position={[width / 2 + jambThick / 2, height / 2, -recessDepth / 2]} material={jambMat} receiveShadow>
        <boxGeometry args={[jambThick, height, recessDepth]} />
      </mesh>
      <mesh position={[0, height + jambThick / 2, -recessDepth / 2]} material={jambMat} receiveShadow>
        <boxGeometry args={[width + jambThick * 2, jambThick, recessDepth]} />
      </mesh>

      {/* Room-facing white architrave casing */}
      <mesh position={[-width / 2 - trimW / 2, height / 2, trimDepth / 2]} material={trimMat} receiveShadow>
        <boxGeometry args={[trimW, height + trimW, trimDepth]} />
      </mesh>
      <mesh position={[width / 2 + trimW / 2, height / 2, trimDepth / 2]} material={trimMat} receiveShadow>
        <boxGeometry args={[trimW, height + trimW, trimDepth]} />
      </mesh>
      <mesh position={[0, height + trimW / 2, trimDepth / 2]} material={trimMat} receiveShadow>
        <boxGeometry args={[width + trimW * 2, trimW, trimDepth]} />
      </mesh>
    </group>
  );
}

interface WallWithOpeningsProps {
  wall: WallSide;
  length: number;
  height: number;
  position: [number, number, number];
  rotation: [number, number, number];
  wallColor: string;
  openings: WallOpening[];
  curtainMaterial?: CurtainMaterial;
  closedCurtains?: Record<string, boolean>;
}

function WallWithOpenings({
  wall,
  length,
  height,
  position,
  rotation,
  wallColor,
  openings,
  curtainMaterial,
  closedCurtains,
}: WallWithOpeningsProps) {
  const wallGeometry = useMemo(() => {
    const shape = new THREE.Shape();
    const halfL = length / 2;
    shape.moveTo(-halfL, 0);
    shape.lineTo(halfL, 0);
    shape.lineTo(halfL, height);
    shape.lineTo(-halfL, height);
    shape.closePath();

    for (const op of openings) {
      const uCenter = toWallLocalU(wall, op.center);
      const uMin = Math.max(-halfL + 0.02, uCenter - op.width / 2);
      const uMax = Math.min(halfL - 0.02, uCenter + op.width / 2);
      const vMin = Math.max(0.001, op.sillHeight);
      const vMax = Math.min(height - 0.02, op.sillHeight + op.height);
      if (uMax <= uMin || vMax <= vMin) continue;

      const hole = new THREE.Path();
      hole.moveTo(uMin, vMin);
      hole.lineTo(uMin, vMax);
      hole.lineTo(uMax, vMax);
      hole.lineTo(uMax, vMin);
      hole.closePath();
      shape.holes.push(hole);
    }

    return new THREE.ShapeGeometry(shape);
  }, [wall, length, height, openings]);

  useEffect(() => {
    return () => {
      wallGeometry.dispose();
    };
  }, [wallGeometry]);

  return (
    <group position={position} rotation={rotation}>
      {/* Single-sided wall surface with real cutout holes (transparent when orbiting outside) */}
      <mesh geometry={wallGeometry} receiveShadow>
        <meshStandardMaterial color={wallColor} roughness={0.92} side={THREE.FrontSide} />
      </mesh>

      {/* Architectural assemblies placed into each opening */}
      {openings.map((op) => {
        const uCenter = toWallLocalU(wall, op.center);
        return (
          <group key={op.id} position={[uCenter, op.sillHeight, 0]}>
            {op.kind === 'window' && (
              <WindowAssembly
                opening={op}
                wallColor={wallColor}
                curtainMaterial={curtainMaterial}
                curtainsClosed={Boolean(closedCurtains?.[op.id])}
              />
            )}
            {op.kind === 'bifold' && (
              <BifoldDoorAssembly
                opening={op}
                wallColor={wallColor}
                roomHeight={height}
                curtainMaterial={curtainMaterial}
                curtainsClosed={Boolean(closedCurtains?.[op.id])}
              />
            )}
            {op.kind === 'doorway' && <DoorwayAssembly opening={op} />}
          </group>
        );
      })}
    </group>
  );
}

export function RoomShell({ room, closedCurtains, onBackgroundClick }: RoomShellProps) {
  const {
    width,
    depth,
    height,
    wallColor,
    floorColor,
    shellModelUrl,
    floorMaterial,
    curtainMaterial,
    openings,
  } = room;
  const hasFloorTexture = Boolean(
    floorMaterial?.albedoUrl || floorMaterial?.normalUrl || floorMaterial?.roughnessUrl,
  );
  const fallbackColor = floorMaterial?.color ?? floorColor;
  const fallbackRoughness = floorMaterial?.roughness ?? 0.85;

  const openingsByWall = useMemo(() => {
    const grouped: Record<WallSide, WallOpening[]> = {
      front: [],
      back: [],
      left: [],
      right: [],
    };
    for (const op of openings ?? []) {
      grouped[op.wall].push(op);
    }
    return grouped;
  }, [openings]);

  if (shellModelUrl) {
    return (
      <AssetErrorBoundary key={shellModelUrl} fallback={null}>
        <Suspense fallback={null}>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: React Three Fiber 3D group */}
          <group
            onClick={(e) => {
              e.stopPropagation();
              onBackgroundClick?.();
            }}
          >
            <CustomRoomModel url={shellModelUrl} />
          </group>
        </Suspense>
      </AssetErrorBoundary>
    );
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: React Three Fiber 3D group
    <group
      onClick={(e) => {
        e.stopPropagation();
        onBackgroundClick?.();
      }}
    >
      {/* Floor */}
      {hasFloorTexture && floorMaterial ? (
        <AssetErrorBoundary
          key={`${floorMaterial.id}-${floorMaterial.albedoUrl ?? ''}-${floorMaterial.normalUrl ?? ''}-${floorMaterial.roughnessUrl ?? ''}`}
          fallback={
            <SolidFloor
              width={width}
              depth={depth}
              color={fallbackColor}
              roughness={fallbackRoughness}
            />
          }
        >
          <Suspense
            fallback={
              <SolidFloor
                width={width}
                depth={depth}
                color={fallbackColor}
                roughness={fallbackRoughness}
              />
            }
          >
            <TexturedFloor
              width={width}
              depth={depth}
              material={floorMaterial}
            />
          </Suspense>
        </AssetErrorBoundary>
      ) : (
        <SolidFloor
          width={width}
          depth={depth}
          color={fallbackColor}
          roughness={fallbackRoughness}
        />
      )}

      {/* Back wall (Z = -depth/2) */}
      <WallWithOpenings
        wall="back"
        length={width}
        height={height}
        position={[0, 0, -depth / 2]}
        rotation={[0, 0, 0]}
        wallColor={wallColor}
        openings={openingsByWall.back}
        curtainMaterial={curtainMaterial}
        closedCurtains={closedCurtains}
      />

      {/* Left wall (X = -width/2) */}
      <WallWithOpenings
        wall="left"
        length={depth}
        height={height}
        position={[-width / 2, 0, 0]}
        rotation={[0, Math.PI / 2, 0]}
        wallColor={wallColor}
        openings={openingsByWall.left}
        curtainMaterial={curtainMaterial}
        closedCurtains={closedCurtains}
      />

      {/* Right wall (X = +width/2) */}
      <WallWithOpenings
        wall="right"
        length={depth}
        height={height}
        position={[width / 2, 0, 0]}
        rotation={[0, -Math.PI / 2, 0]}
        wallColor={wallColor}
        openings={openingsByWall.right}
        curtainMaterial={curtainMaterial}
        closedCurtains={closedCurtains}
      />

      {/* Front wall (Z = +depth/2) */}
      <WallWithOpenings
        wall="front"
        length={width}
        height={height}
        position={[0, 0, depth / 2]}
        rotation={[0, Math.PI, 0]}
        wallColor={wallColor}
        openings={openingsByWall.front}
        curtainMaterial={curtainMaterial}
        closedCurtains={closedCurtains}
      />
    </group>
  );
}
