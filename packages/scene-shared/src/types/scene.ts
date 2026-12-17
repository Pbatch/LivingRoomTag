export type Vec3 = [number, number, number];

export type TransformMode = 'translate' | 'rotate' | 'scale';

export interface FloorMaterial {
  /** Unique floor preset ID (e.g. "current", "solid") */
  id: string;
  /** Human-readable label shown in the flooring picker */
  name: string;
  /** Optional base color / albedo texture URL (e.g. "/textures/floors/current/albedo.jpg") */
  albedoUrl?: string;
  /** Optional tangent-space normal map URL */
  normalUrl?: string;
  /** Optional roughness map URL */
  roughnessUrl?: string;
  /** Real-world [width, depth] in meters covered by one texture repeat */
  tileSizeMeters: [number, number];
  /** Texture rotation in degrees (0 = planks along Z, 90 = planks along X) */
  rotationDeg?: number;
  /** Material roughness multiplier (default 1.0 when roughnessUrl is set, else 0.85) */
  roughness?: number;
  /** Normal map intensity (default 0.35) */
  normalScale?: number;
  /** Optional tint or fallback hex color */
  color?: string;
}

export type WallSide = 'front' | 'back' | 'left' | 'right';

export type WallOpeningKind = 'window' | 'bifold' | 'doorway';

export type CurtainSide = 'left' | 'right';

export type WindowTreatmentStyle = 'curtains' | 'roman-blind';

export type CurtainHardwareStyle = 'pole' | 'aluminium-track';

export interface CurtainMaterial {
  /** Unique curtain fabric preset ID (e.g. "current-floral", "spectre-arctic", "none") */
  id: string;
  /** Human-readable label shown in the curtains picker */
  name: string;
  /** Hide window treatments when this preset is selected */
  hidden?: boolean;
  /** Window treatment style for window openings (default "curtains") */
  windowStyle?: WindowTreatmentStyle;
  /** Roman blind drop fraction from 0.18 (raised/open) to 1.0 (fully closed), default 0.28 */
  romanBlindDrop?: number;
  /** Hardware style for patio/bifold curtains (default "pole") */
  patioHardware?: CurtainHardwareStyle;
  /** Optional explicit track length in meters for aluminium-track hardware (e.g. 2.5) */
  patioTrackLength?: number;
  /** Whether to use a deep pencil-pleat header (~13cm tight tape) on curtains */
  deepPencilPleat?: boolean;
  /** Optional base color / albedo texture URL (e.g. "/textures/curtains/floral/albedo.jpg") */
  albedoUrl?: string;
  /** Optional tangent-space normal map URL */
  normalUrl?: string;
  /** Optional roughness map URL */
  roughnessUrl?: string;
  /** Real-world [width, height] in meters covered by one fabric texture repeat */
  tileSizeMeters?: [number, number];
  /** Fallback / tint hex color for the front fabric */
  color?: string;
  /** Back lining hex color visible from outside/behind */
  liningColor?: string;
}

export interface CurtainConfig {
  /** Which side(s) of the opening have a gathered curtain panel (viewed from inside the room) */
  sides: CurtainSide[];
  /** Gathered width of each curtain panel stack in meters (default 0.36) */
  panelWidth?: number;
  /** How far the outer edge extends past the opening jamb in meters (default 0.2) */
  outerOverhang?: number;
  /** Clearance between bottom hem and floor y = 0 in meters (default 0.02) */
  floorClearance?: number;
  /** Optional base color / albedo texture URL (e.g. "/textures/curtains/floral/albedo.jpg") */
  albedoUrl?: string;
  /** Optional tangent-space normal map URL */
  normalUrl?: string;
  /** Optional roughness map URL */
  roughnessUrl?: string;
  /** Real-world [width, height] in meters covered by one fabric texture repeat (default [0.55, 0.55]) */
  tileSizeMeters?: [number, number];
  /** Fallback / tint hex color for the front fabric (default "#ffffff" when textured, else "#ebe6da") */
  color?: string;
  /** Back lining hex color visible from outside/behind (default "#f3f0e8") */
  liningColor?: string;
}

export interface WallOpening {
  /** Unique ID for the opening (e.g. "living-window", "patio-bifold", "entrance-way") */
  id: string;
  /** Type of architectural opening */
  kind: WallOpeningKind;
  /** Which room wall this opening is cut into */
  wall: WallSide;
  /**
   * Center position along the wall's horizontal axis in meters:
   * - front / back walls: world X coordinate
   * - left / right walls: world Z coordinate
   */
  center: number;
  /** Opening width in meters */
  width: number;
  /** Opening height in meters */
  height: number;
  /** Height from floor (y = 0) to bottom of opening in meters (0 for doors/doorways) */
  sillHeight: number;
  /** Wall reveal / recess depth in meters */
  recessDepth: number;
  /** Number of vertical bays / panels (e.g. 3 for 3-bay window or 3-panel bi-fold) */
  panels?: number;
  /** Optional lower pane height in meters (for windows with a horizontal transom) */
  lowerPaneHeight?: number;
  /** Optional frame/trim hex color (defaults to white "#f5f4f0") */
  frameColor?: string;
  /** Optional protruding windowsill overhang depth in meters (windows only) */
  sillOverhang?: number;
  /** Optional curtains hung on the opening's curtain pole */
  curtains?: CurtainConfig;
}

export interface RoomConfig {
  /** Room width along X axis in meters */
  width: number;
  /** Room depth along Z axis in meters */
  depth: number;
  /** Ceiling height along Y axis in meters */
  height: number;
  /** Optional custom reconstructed room shell .glb URL (e.g. "/models/room.glb") */
  shellModelUrl?: string;
  wallColor: string;
  floorColor: string;
  /** Optional active PBR floor material; falls back to solid floorColor if omitted */
  floorMaterial?: FloorMaterial;
  /** Optional active room-wide curtain fabric override applied to all openings with curtains */
  curtainMaterial?: CurtainMaterial;
  /** Optional architectural openings (windows, patio doors, entrance doorways) */
  openings?: WallOpening[];
}

export interface PlaceholderGeometry {
  shape: 'box' | 'cylinder' | 'cone';
  size: Vec3;
  color: string;
}

export interface ItemLightConfig {
  /** Whether the light is currently switched on */
  enabled: boolean;
  /** Local-space [x, y, z] offset of the light bulb relative to the item's pivot */
  offset: Vec3;
  /** Light hex color (e.g. "#ffd39b" for warm 2700K) */
  color: string;
  /** Point light intensity */
  intensity: number;
  /** Falloff distance in meters (0 = infinite) */
  distance?: number;
  /** Decay exponent (default 2) */
  decay?: number;
  /** Whether this light casts shadows (default false) */
  castShadow?: boolean;
  /** Optional visible glowing bulb sphere radius in meters (for open shades) */
  bulbRadius?: number;
}

export interface SceneItem {
  id: string;
  name: string;
  /** Path to .glb under /models/ (e.g. "/models/sofa.glb"). Falls back to placeholder if omitted. */
  modelUrl?: string;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  /** Keep item clamped to floor (y = 0) when dragging */
  floorLocked?: boolean;
  /** Placeholder shape rendered until modelUrl is provided */
  placeholder?: PlaceholderGeometry;
  /** Optional attached light source that moves and rotates with this item */
  light?: ItemLightConfig;
}

export interface SceneManifest {
  version: number;
  room: RoomConfig;
  items: SceneItem[];
}
