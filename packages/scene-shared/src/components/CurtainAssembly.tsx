import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import * as THREE from 'three';
import type { CurtainConfig, CurtainMaterial, CurtainSide } from '../types/scene';
import { AssetErrorBoundary } from './AssetErrorBoundary';

interface CurtainAssemblyProps {
  openingWidth: number;
  openingHeight: number;
  sillHeight: number;
  curtains: CurtainConfig;
  materialOverride?: CurtainMaterial;
  /** Optional custom top Y (in opening-local coords) when hung on a top-fix ceiling track */
  trackTopY?: number;
  /** Optional custom outer overhang past opening jamb (for wider 2.5m track) */
  trackOuterOverhang?: number;
  /** When true, smoothly draws the curtain panels closed across the opening */
  closed?: boolean;
}

const CLOSED_PLEAT_DEPTH_SCALE = 0.55;

interface CurtainPanelGeometryParams {
  closedWidth: number;
  panelHeight: number;
  tileWidth: number;
  tileHeight: number;
  side: CurtainSide;
  seedOffset: number;
  deepPencilPleat: boolean;
}

/**
 * Builds a realistic gathered pencil-pleat curtain BufferGeometry at its closed span width
 * with arc-length UVs so floral/patterned fabric prints wrap naturally into and around the
 * vertical folds both when drawn closed and when gathered open.
 *
 * Local coordinates:
 * - X in [-closedWidth/2, +closedWidth/2] (flaring slightly toward the bottom hem)
 * - Y in [0, panelHeight] (0 = bottom hem, panelHeight = top of pencil-pleat heading)
 * - Z centered at 0 (pleats undulate in [-0.045, +0.045] m when open, scaled by CLOSED_PLEAT_DEPTH_SCALE when closed)
 */
function buildPleatedCurtainGeometry({
  closedWidth,
  panelHeight,
  tileWidth,
  tileHeight,
  side,
  seedOffset,
  deepPencilPleat,
}: CurtainPanelGeometryParams): THREE.BufferGeometry {
  // Number of primary vertical folds scales with the full closed span (~8.5 folds per meter)
  // so single-panel curtains don't stretch out into wide, sparse waves when drawn closed.
  const foldCount = Math.max(5.5, Math.round(closedWidth * 8.5) + 0.5);
  const segU = Math.max(64, Math.ceil(foldCount * 10));
  const segV = 12;
  const numVerts = (segU + 1) * (segV + 1);

  const positions = new Float32Array(numVerts * 3);
  const uvs = new Float32Array(numVerts * 2);

  const basePleatDepth = 0.036;
  const sideSign = side === 'left' ? 1 : -1;
  // Cap bottom hem flare in meters so wide single-panel curtains match narrower paired panels
  const flareAmount = Math.min(0.14, 0.14 / Math.max(closedWidth, 1.0));

  // Store row coordinates first so we can integrate true arc-length UVs per row
  const rowX = new Float32Array(segU + 1);
  const rowZ = new Float32Array(segU + 1);

  for (let iv = 0; iv <= segV; iv++) {
    // vNorm: 0 at bottom hem, 1 at top pencil-pleat heading
    const vNorm = iv / segV;
    const yBase = vNorm * panelHeight;

    // Pencil-pleat tape at top (~8 cm standard, ~14 cm deep pencil pleat) pinches tightly;
    // body relaxes and flares gently toward floor
    const headerStart = deepPencilPleat ? 0.84 : 0.88;
    const headerBlend = THREE.MathUtils.smoothstep(vNorm, headerStart, 1.0);
    const flareFactor = 1.0 + flareAmount * (1.0 - vNorm) ** 1.35;
    // Slight inward drape near the bottom on the opening-facing edge
    const edgeDrift = sideSign * 0.018 * (1.0 - vNorm) ** 1.6;

    // First pass: compute X and Z across the width for this row
    for (let iu = 0; iu <= segU; iu++) {
      const uNorm = iu / segU; // 0 = left edge, 1 = right edge
      const centered = uNorm - 0.5;

      // Primary deep tubular folds with slight organic frequency/amplitude variation
      const phase = uNorm * foldCount * Math.PI * 2 + seedOffset;
      const organicMod =
        1.0 +
        0.16 * Math.sin(uNorm * 7.3 + seedOffset * 1.7) +
        0.09 * Math.cos(uNorm * 13.1 - seedOffset);

      // Asymmetric wave gives fuller rounded outer crests and deeper inner valleys
      const primaryWave = 0.78 * Math.sin(phase) + 0.22 * Math.sin(phase * 2 + 0.35);

      // Tight high-frequency pencil-pleat gathers concentrated in the top heading tape
      const microAmp = deepPencilPleat ? 0.014 : 0.011;
      const headerMicroPleats =
        headerBlend * microAmp * Math.sin(uNorm * foldCount * 3.0 * Math.PI * 2 + seedOffset * 2.1);

      // Fold depth is tightest at the header, fullest through mid-body, slightly relaxed at hem
      const depthProfile = 0.68 + 0.36 * Math.sin(vNorm * Math.PI * 0.85 + 0.15);
      const z =
        primaryWave * basePleatDepth * depthProfile * organicMod +
        headerMicroPleats +
        // Gentle forward billow in the lower third
        0.012 * Math.sin((1.0 - vNorm) * Math.PI) * (0.5 + 0.5 * Math.cos(uNorm * Math.PI));

      // Subtle horizontal bunching along fold crests
      const xBunch = 0.004 * Math.cos(phase) * (1.0 - headerBlend * 0.5);
      const x = centered * closedWidth * flareFactor + edgeDrift + xBunch;

      rowX[iu] = x;
      rowZ[iu] = z;
    }

    // Second pass: integrate unfolded cloth arc length at closed pleat depth for distortion-free UVs
    let arcLen = 0;
    for (let iu = 0; iu <= segU; iu++) {
      if (iu > 0) {
        const dx = rowX[iu] - rowX[iu - 1];
        const dz = (rowZ[iu] - rowZ[iu - 1]) * CLOSED_PLEAT_DEPTH_SCALE;
        arcLen += Math.hypot(dx, dz);
      }

      // Subtle natural hem wave at the very bottom (max ±8 mm)
      const hemWave =
        (1.0 - vNorm) ** 3 * 0.008 * Math.sin((iu / segU) * foldCount * Math.PI * 2 + seedOffset);

      const idx = iv * (segU + 1) + iu;
      positions[idx * 3] = rowX[iu];
      positions[idx * 3 + 1] = yBase + hemWave;
      positions[idx * 3 + 2] = rowZ[iu];

      // Map unfolded physical meters directly into texture tile repeats
      uvs[idx * 2] = arcLen / tileWidth;
      uvs[idx * 2 + 1] = yBase / tileHeight;
    }
  }

  const indices: number[] = [];
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * (segU + 1) + iu;
      const b = a + 1;
      const c = (iv + 1) * (segU + 1) + iu;
      const d = c + 1;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

interface TexturedCurtainPanelProps {
  geometry: THREE.BufferGeometry;
  albedoUrl?: string;
  normalUrl?: string;
  roughnessUrl?: string;
  color: string;
  liningColor: string;
}

function TexturedCurtainPanel({
  geometry,
  albedoUrl,
  normalUrl,
  roughnessUrl,
  color,
  liningColor,
}: TexturedCurtainPanelProps) {
  const gl = useThree((state) => state.gl);

  const textureUrls = useMemo(() => {
    const urls: Record<string, string> = {};
    if (albedoUrl) urls.map = albedoUrl;
    if (normalUrl) urls.normalMap = normalUrl;
    if (roughnessUrl) urls.roughnessMap = roughnessUrl;
    return urls;
  }, [albedoUrl, normalUrl, roughnessUrl]);

  const loaded = useTexture(textureUrls);

  useEffect(() => {
    const maxAnisotropy = Math.min(gl.capabilities.getMaxAnisotropy(), 4);
    for (const [key, tex] of Object.entries(loaded)) {
      if (!(tex instanceof THREE.Texture)) continue;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = maxAnisotropy;
      tex.colorSpace = key === 'map' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.needsUpdate = true;
    }
  }, [loaded, gl]);

  const normalScale = useMemo(() => new THREE.Vector2(0.28, 0.28), []);

  return (
    <group>
      {/* Front patterned cotton-linen fabric facing into the room */}
      <mesh geometry={geometry} receiveShadow userData={{ nonCollidable: true }}>
        <meshStandardMaterial
          color={color}
          map={loaded.map}
          normalMap={loaded.normalMap}
          normalScale={normalScale}
          roughnessMap={loaded.roughnessMap}
          roughness={loaded.roughnessMap ? 1.0 : 0.9}
          metalness={0.0}
          side={THREE.FrontSide}
        />
      </mesh>
      {/* Back white cotton lining facing the window/outside */}
      <mesh geometry={geometry} position={[0, 0, -0.004]} receiveShadow userData={{ nonCollidable: true }}>
        <meshStandardMaterial
          color={liningColor}
          roughness={0.94}
          metalness={0.0}
          side={THREE.BackSide}
        />
      </mesh>
    </group>
  );
}

function SolidCurtainPanel({
  geometry,
  color,
  liningColor,
}: {
  geometry: THREE.BufferGeometry;
  color: string;
  liningColor: string;
}) {
  return (
    <group>
      <mesh geometry={geometry} receiveShadow userData={{ nonCollidable: true }}>
        <meshStandardMaterial color={color} roughness={0.9} side={THREE.FrontSide} />
      </mesh>
      <mesh geometry={geometry} position={[0, 0, -0.004]} receiveShadow userData={{ nonCollidable: true }}>
        <meshStandardMaterial color={liningColor} roughness={0.94} side={THREE.BackSide} />
      </mesh>
    </group>
  );
}

interface SingleCurtainProps {
  side: CurtainSide;
  totalPanels: number;
  openingWidth: number;
  openingHeight: number;
  sillHeight: number;
  curtains: CurtainConfig;
  deepPencilPleat: boolean;
  trackTopY?: number;
  trackOuterOverhang?: number;
  closed: boolean;
}

function SingleCurtainPanel({
  side,
  totalPanels,
  openingWidth,
  openingHeight,
  sillHeight,
  curtains,
  deepPencilPleat,
  trackTopY,
  trackOuterOverhang,
  closed,
}: SingleCurtainProps) {
  const panelGroupRef = useRef<THREE.Group>(null);
  const progressRef = useRef(closed ? 1 : 0);
  const appliedRef = useRef(-1);

  const panelWidth = curtains.panelWidth ?? 0.36;
  const outerOverhang = trackOuterOverhang ?? curtains.outerOverhang ?? 0.2;
  const floorClearance = curtains.floorClearance ?? 0.02;
  const [tileWidth, tileHeight] = curtains.tileSizeMeters ?? [0.55, 0.55];
  const hasTexture = Boolean(curtains.albedoUrl || curtains.normalUrl || curtains.roughnessUrl);
  const frontColor = curtains.color ?? (hasTexture ? '#ffffff' : '#ebe6da');
  const liningColor = curtains.liningColor ?? '#f3f0e8';

  // Match CurtainPole or top-fix AluminiumTrack geometry in RoomShell.tsx
  const poleY = openingHeight + 0.075;
  const topY = trackTopY ?? poleY + 0.015;
  const bottomY = -sillHeight + floorClearance;
  const panelHeight = Math.max(0.4, topY - bottomY);

  // Outer anchor edge along the opening's local U axis:
  // Left panel outer edge sits at -(openingWidth/2 + outerOverhang)
  // Right panel outer edge sits at +(openingWidth/2 + outerOverhang)
  const outerEdgeX =
    side === 'left' ? -openingWidth / 2 - outerOverhang : openingWidth / 2 + outerOverhang;
  const closedWidth =
    totalPanels <= 1 ? openingWidth + outerOverhang * 2 : openingWidth / 2 + outerOverhang;
  const openCenterX = side === 'left' ? outerEdgeX + panelWidth / 2 : outerEdgeX - panelWidth / 2;

  // Hang just in front of the brushed steel pole / aluminium track so pleats clear the wall & sill
  const centerZ = trackTopY !== undefined ? 0.072 : 0.088;

  const geometry = useMemo(
    () =>
      buildPleatedCurtainGeometry({
        closedWidth,
        panelHeight,
        tileWidth,
        tileHeight,
        side,
        seedOffset: side === 'left' ? 0.6 : 2.35,
        deepPencilPleat,
      }),
    [closedWidth, panelHeight, tileWidth, tileHeight, side, deepPencilPleat],
  );

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  useEffect(() => {
    const group = panelGroupRef.current;
    if (!group) return;
    const p = progressRef.current;
    const currentWidth = THREE.MathUtils.lerp(panelWidth, closedWidth, p);
    group.position.x =
      side === 'left' ? outerEdgeX + currentWidth / 2 : outerEdgeX - currentWidth / 2;
    group.scale.x = currentWidth / closedWidth;
    group.scale.z = THREE.MathUtils.lerp(1, CLOSED_PLEAT_DEPTH_SCALE, p);
    appliedRef.current = p;
  }, [panelWidth, closedWidth, outerEdgeX, side]);

  useFrame((_, delta) => {
    const group = panelGroupRef.current;
    if (!group) return;
    const target = closed ? 1 : 0;
    const diff = target - progressRef.current;
    if (diff === 0 && appliedRef.current === target) return;
    if (Math.abs(diff) < 0.0005) {
      progressRef.current = target;
    } else {
      progressRef.current += diff * (1 - Math.exp(-6.5 * Math.min(delta, 0.05)));
    }
    const p = progressRef.current;
    appliedRef.current = p;
    const currentWidth = THREE.MathUtils.lerp(panelWidth, closedWidth, p);
    const scaleX = currentWidth / closedWidth;
    const centerX = side === 'left' ? outerEdgeX + currentWidth / 2 : outerEdgeX - currentWidth / 2;
    group.position.x = centerX;
    group.scale.x = scaleX;
    group.scale.z = THREE.MathUtils.lerp(1, CLOSED_PLEAT_DEPTH_SCALE, p);
  });

  return (
    <group
      ref={panelGroupRef}
      position={[openCenterX, bottomY, centerZ]}
      scale={[panelWidth / closedWidth, 1, 1]}
    >
      {hasTexture ? (
        <AssetErrorBoundary
          key={`${curtains.albedoUrl ?? ''}-${curtains.normalUrl ?? ''}-${curtains.roughnessUrl ?? ''}-${frontColor}`}
          fallback={
            <SolidCurtainPanel
              geometry={geometry}
              color={frontColor}
              liningColor={liningColor}
            />
          }
        >
          <Suspense
            fallback={
              <SolidCurtainPanel
                geometry={geometry}
                color="#ebe6da"
                liningColor={liningColor}
              />
            }
          >
            <TexturedCurtainPanel
              geometry={geometry}
              albedoUrl={curtains.albedoUrl}
              normalUrl={curtains.normalUrl}
              roughnessUrl={curtains.roughnessUrl}
              color={frontColor}
              liningColor={liningColor}
            />
          </Suspense>
        </AssetErrorBoundary>
      ) : (
        <SolidCurtainPanel geometry={geometry} color={frontColor} liningColor={liningColor} />
      )}
    </group>
  );
}

export function CurtainAssembly({
  openingWidth,
  openingHeight,
  sillHeight,
  curtains,
  materialOverride,
  trackTopY,
  trackOuterOverhang,
  closed = false,
}: CurtainAssemblyProps) {
  if (materialOverride?.hidden) {
    return null;
  }

  const effectiveCurtains: CurtainConfig = materialOverride
    ? {
        ...curtains,
        albedoUrl: materialOverride.albedoUrl,
        normalUrl: materialOverride.normalUrl,
        roughnessUrl: materialOverride.roughnessUrl,
        tileSizeMeters: materialOverride.tileSizeMeters ?? curtains.tileSizeMeters,
        color: materialOverride.color,
        liningColor: materialOverride.liningColor ?? curtains.liningColor,
      }
    : curtains;

  const deepPencilPleat = Boolean(materialOverride?.deepPencilPleat);

  return (
    <group>
      {effectiveCurtains.sides.map((side) => (
        <SingleCurtainPanel
          key={side}
          side={side}
          totalPanels={effectiveCurtains.sides.length}
          openingWidth={openingWidth}
          openingHeight={openingHeight}
          sillHeight={sillHeight}
          curtains={effectiveCurtains}
          deepPencilPleat={deepPencilPleat}
          trackTopY={trackTopY}
          trackOuterOverhang={trackOuterOverhang}
          closed={closed}
        />
      ))}
    </group>
  );
}

interface RomanBlindGeometryParams {
  width: number;
  dropHeight: number;
  tileWidth: number;
  tileHeight: number;
  dropFraction: number;
}

/**
 * Builds a recess-fit Roman blind BufferGeometry with horizontal cascading fabric folds
 * stacked cleanly at the lower edge (more stacked folds when raised, flatter tailored panels when lowered).
 *
 * Local coordinates:
 * - X in [-width/2, +width/2]
 * - Y in [-dropHeight, 0] (0 = headrail top, -dropHeight = bottom hem)
 * - Z centered at 0 (pleats billow outward toward +Z into the room)
 */
function buildRomanBlindGeometry({
  width,
  dropHeight,
  tileWidth,
  tileHeight,
  dropFraction,
}: RomanBlindGeometryParams): THREE.BufferGeometry {
  const segU = 24;
  const segV = 72;
  const numVerts = (segU + 1) * (segV + 1);

  const positions = new Float32Array(numVerts * 3);
  const uvs = new Float32Array(numVerts * 2);

  // Number of horizontal Roman folds visible in the stacked bottom cascade
  const stackHeight = Math.min(dropHeight, Math.max(0.24, 0.34 - dropFraction * 0.1));
  const stackFolds = Math.max(2.5, Math.round(4.5 - dropFraction * 1.5));
  const rodSpacing = 0.24;

  // Compute profile along Y (v = 0 at top headrail, v = 1 at bottom hem)
  const colY = new Float32Array(segV + 1);
  const colZ = new Float32Array(segV + 1);
  const colArc = new Float32Array(segV + 1);

  for (let iv = 0; iv <= segV; iv++) {
    const vNorm = iv / segV;
    const distFromTop = vNorm * dropHeight;
    const distFromBottom = (1.0 - vNorm) * dropHeight;

    let z = 0;
    if (distFromBottom <= stackHeight) {
      // Cascading soft horizontal folds at the bottom of the blind
      const s = 1.0 - distFromBottom / stackHeight; // 0 at top of stack -> 1 at bottom hem
      const foldPhase = s * stackFolds * Math.PI * 2;
      // Stepped-cascade wave: flat upper face curving gently outward into each crease
      const pleatDepth = 0.022 + 0.01 * (1.0 - dropFraction);
      const wave = 0.5 - 0.5 * Math.cos(foldPhase) + 0.16 * Math.sin(foldPhase);
      z = wave * pleatDepth;
    } else {
      // Tailored upper panels with subtle horizontal dowel-rod ridges every ~24 cm
      const rodPhase = (distFromTop / rodSpacing) * Math.PI * 2;
      z = 0.005 * (0.5 - 0.5 * Math.cos(rodPhase));
    }

    colY[iv] = -distFromTop;
    colZ[iv] = z;

    if (iv > 0) {
      colArc[iv] = colArc[iv - 1] + Math.hypot(colY[iv] - colY[iv - 1], colZ[iv] - colZ[iv - 1]);
    }
  }

  for (let iv = 0; iv <= segV; iv++) {
    const y = colY[iv];
    const zBase = colZ[iv];
    const vCoord = colArc[iv] / tileHeight;

    for (let iu = 0; iu <= segU; iu++) {
      const uNorm = iu / segU;
      const x = (uNorm - 0.5) * width;
      // Very subtle cloth tension bow across the wide 1.68 m span
      const subtleSag = -0.003 * Math.sin(uNorm * Math.PI) * (iv / segV);

      const idx = iv * (segU + 1) + iu;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y + subtleSag;
      positions[idx * 3 + 2] = zBase;

      uvs[idx * 2] = (uNorm * width) / tileWidth;
      uvs[idx * 2 + 1] = 1.0 - vCoord;
    }
  }

  const indices: number[] = [];
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * (segU + 1) + iu;
      const b = a + 1;
      const c = (iv + 1) * (segU + 1) + iu;
      const d = c + 1;
      indices.push(a, c, d);
      indices.push(a, d, b);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export interface RomanBlindAssemblyProps {
  openingWidth: number;
  openingHeight: number;
  material: CurtainMaterial;
}

export function RomanBlindAssembly({
  openingWidth,
  openingHeight,
  material,
}: RomanBlindAssemblyProps) {
  const blindWidth = openingWidth - 0.014;
  const headrailH = 0.036;
  const headrailD = 0.042;
  const dropFraction = THREE.MathUtils.clamp(material.romanBlindDrop ?? 0.28, 0.18, 0.99);
  const dropHeight = Math.max(0.24, (openingHeight - headrailH) * dropFraction);
  const [tileWidth, tileHeight] = material.tileSizeMeters ?? [0.22, 0.22];
  const hasTexture = Boolean(material.albedoUrl || material.normalUrl || material.roughnessUrl);
  const frontColor = material.color ?? (hasTexture ? '#ffffff' : '#dce2e4');
  const liningColor = material.liningColor ?? '#f5f4f0';

  // Mount inside the front of the window recess, flush with the reveal edge
  const recessZ = -0.048;

  const geometry = useMemo(
    () =>
      buildRomanBlindGeometry({
        width: blindWidth,
        dropHeight,
        tileWidth,
        tileHeight,
        dropFraction,
      }),
    [blindWidth, dropHeight, tileWidth, tileHeight, dropFraction],
  );

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  if (material.hidden) {
    return null;
  }

  return (
    <group position={[0, openingHeight, recessZ]}>
      {/* Slim white aluminium Roman blind headrail tucked under the recess lintel */}
      <mesh position={[0, -headrailH / 2, -headrailD / 2 + 0.004]} castShadow receiveShadow>
        <boxGeometry args={[blindWidth, headrailH, headrailD]} />
        <meshStandardMaterial color="#f3f2ee" roughness={0.35} metalness={0.15} />
      </mesh>

      {/* Roman blind fabric cascading from the front of the headrail */}
      <group position={[0, -headrailH * 0.45, 0.006]}>
        {hasTexture ? (
          <AssetErrorBoundary
            key={`${material.albedoUrl ?? ''}-${material.normalUrl ?? ''}-${material.roughnessUrl ?? ''}-${frontColor}`}
            fallback={
              <SolidCurtainPanel
                geometry={geometry}
                color={frontColor}
                liningColor={liningColor}
              />
            }
          >
            <Suspense
              fallback={
                <SolidCurtainPanel
                  geometry={geometry}
                  color="#dce2e4"
                  liningColor={liningColor}
                />
              }
            >
              <TexturedCurtainPanel
                geometry={geometry}
                albedoUrl={material.albedoUrl}
                normalUrl={material.normalUrl}
                roughnessUrl={material.roughnessUrl}
                color={frontColor}
                liningColor={liningColor}
              />
            </Suspense>
          </AssetErrorBoundary>
        ) : (
          <SolidCurtainPanel geometry={geometry} color={frontColor} liningColor={liningColor} />
        )}
      </group>
    </group>
  );
}
