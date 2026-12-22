export interface DrawerOpenState {
  left: boolean;
  right: boolean;
}

/**
 * Sofa drawer geometry (sofa-local meters). Exported so the explorer can test whether a
 * character is inside a drawer's interior cavity (in the drawer group's local space).
 */
export const SOFA_DRAWER_DIMENSIONS = {
  fasciaWidth: 0.68,
  fasciaHeight: 0.185,
  fasciaThick: 0.028,
  boxWidth: 0.6,
  boxHeight: 0.16,
  boxDepth: 0.48,
  wallThick: 0.018,
  floorThick: 0.016,
  baseY: 0.014,
  closedZ: 0.205,
  slideDist: 0.44,
} as const;

/**
 * Coffee table drawer geometry (table-local meters, before the table's Y scale). The drawers
 * sit in the table's lower bay: bottom shelf underside y ≈ 0.0795, top y ≈ 0.088, middle shelf
 * underside y ≈ 0.2015, front face at z ≈ 0.24 (in the drawers' PI-rotated frame).
 * The drawers rest on the bottom shelf (never below its underside) so a crouching character
 * fits under the table, and under a drawer pulled open.
 * Closed, the fascia front sits flush with the shelf fronts (closedZ + boxDepth / 2 +
 * fasciaThick = frontZ), leaving no lip to perch on; fully open lands at closedZ + slideDist.
 */
export const COFFEE_TABLE_DRAWER_DIMENSIONS = {
  fasciaWidth: 0.345,
  fasciaHeight: 0.113,
  fasciaThick: 0.018,
  boxWidth: 0.312,
  boxHeight: 0.106,
  boxDepth: 0.34,
  wallThick: 0.014,
  floorThick: 0.012,
  baseY: 0.089,
  closedZ: 0.052,
  slideDist: 0.256,
  /** Table front face (shelf edge) in the drawers' frame. */
  frontZ: 0.24,
} as const;

export type CompartmentId = 'sofa-left' | 'sofa-right' | 'table-left' | 'table-right';

/** Interior cavity of a drawer, in its sliding group's local space (origin at the floor). */
export interface CompartmentCavity {
  innerHalfWidth: number;
  innerHalfDepth: number;
  height: number;
}

/** userData flags set on drawer parts when rendered as colliders (explorer). */
export interface CompartmentUserData {
  /** Present on a drawer's sliding group: its drawer id. */
  compartmentId?: CompartmentId;
  /** Sliding group only: the cavity a character can hide in. */
  compartmentCavity?: CompartmentCavity;
  /** Sliding group only: animated 0 (closed) → 1 (fully open) progress. */
  openProgress?: number;
  /** Present on every collidable compartment mesh (they move, so colliders must update). */
  compartmentCollider?: boolean;
  /**
   * Only collides while the character is inside a drawer cavity (when the sofa mesh itself is
   * ignored). Also excluded from camera / shadow rays.
   */
  compartmentModeOnly?: boolean;
}
