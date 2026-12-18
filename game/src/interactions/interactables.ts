import * as THREE from 'three';
import type { CompartmentId, SceneItem, SceneManifest, Vec3 } from '@render/scene-shared';
import { itemLocalToWorld } from '../scene/itemTransform';

export type DrawerId = CompartmentId;
export type CushionBounceKind = 'table' | 'vertical';

export interface InteractPrompt {
  /** Shown as "Press E to <action>" when defined. */
  action?: string;
  /** Shown as a plain hint (no E prompt) when action is omitted (e.g. hungry pigeon). */
  hint?: string;
}

export interface InteractContext {
  playerX: number;
  playerY: number;
  playerZ: number;
  playerVelY: number;
  playerHeight: number;
  grounded: boolean;
  shadowDrop: number;
  camX: number;
  camZ: number;
  camFwdX: number;
  camFwdZ: number;
  insideCompartmentId: DrawerId | null;
  bounceActive: boolean;
  carryIdle: boolean;
}

export interface Interactable {
  key: string;
  prompt: InteractPrompt;
  onInteract?: () => void;
  /** Returns a priority score when in reach & eligible, or null otherwise. */
  evaluate: (ctx: InteractContext) => number | null;
}

export interface RoomInteractableActions {
  onToggleLight: (itemId: string) => void;
  onFlipLightSwitch: () => void;
  onToggleCurtains: (openingId: string) => void;
  onToggleDrawer: (drawerId: DrawerId) => void;
  onToggleSideTableLid: () => void;
  onCushionBounce: (cushionId: string, kind: CushionBounceKind) => void;
  onScoopBirdseed: () => void;
  onFeedPigeon: () => void;
}

export interface BuildRoomInteractablesParams {
  manifest: SceneManifest;
  lightsOn: Record<string, boolean>;
  closedCurtains: Record<string, boolean>;
  openSofaDrawers: Record<'left' | 'right', boolean>;
  openTableDrawers: Record<'left' | 'right', boolean>;
  sideTableLidOpen: boolean;
  hasBirdseed: boolean;
  actions: RoomInteractableActions;
}

/** Wall switch item that flips a random ceiling light. */
const LIGHT_SWITCH_ID = 'light-switch';
/** Switch plate height in model units (its pivot is the plate's bottom edge). */
const LIGHT_SWITCH_HEIGHT = 0.086;
/** Vertical slack around the plate within which the character can press it. */
const LIGHT_SWITCH_REACH_MARGIN = 0.04;
/** Feet must be within this height of the floor to open/close a compartment from outside. */
const COMPARTMENT_GROUND_TOLERANCE = 0.03;
/** Blue cushions act as trampolines onto the coffee table. */
const TRAMPOLINE_CUSHION_IDS = ['blue-cushion', 'blue-cushion-2'];
/** Striped cushions on the sofa bed lie flat and boost you straight up. */
const VERTICAL_BOOST_CUSHION_IDS = ['striped-cushion', 'striped-cushion-2'];
/** Half of striped-cushion.glb's local Y height (0.45 m), used to find its center when lying flat. */
const STRIPED_CUSHION_HALF_LENGTH = 0.225;
/** Cushions bounce you from the sofa seat or the cushion itself (not from the floor). */
const CUSHION_MIN_Y = 0.25;
const CUSHION_INTERACT_DIST = 0.34;
/** Reach to the birdseed tub (on the coffee table's open shelf), from the floor or the table. */
const BIRDSEED_INTERACT_DIST = 0.42;
const BIRDSEED_MAX_Y = 0.65;
/** Reach to the pigeon: horizontally, and how far below / above its perch the feet may be. */
const PIGEON_INTERACT_DIST = 0.45;
const PIGEON_REACH_BELOW = 0.6;
const PIGEON_REACH_ABOVE = 0.3;

/** Lamps and the tree are toggled directly; ceiling lights only via the wall switch. */
function isLightTargetItem(item: SceneItem): boolean {
  if (item.id === LIGHT_SWITCH_ID) return true;
  return Boolean(item.light) && !item.id.startsWith('ceiling-light');
}

function cameraAlignmentDot(ctx: InteractContext, targetX: number, targetZ: number): number {
  const camToX = targetX - ctx.camX;
  const camToZ = targetZ - ctx.camZ;
  const camToLen = Math.hypot(camToX, camToZ);
  return camToLen > 1e-4 ? (camToX * ctx.camFwdX + camToZ * ctx.camFwdZ) / camToLen : 1;
}

function scoreNear(
  ctx: InteractContext,
  targetX: number,
  targetZ: number,
  closeDist: number,
): { dist: number; score: number } {
  const dist = Math.hypot(ctx.playerX - targetX, ctx.playerZ - targetZ);
  const dot = cameraAlignmentDot(ctx, targetX, targetZ);
  return { dist, score: dist < closeDist ? 1.5 : dot };
}

/** Builds the complete list of room interactables from the current manifest and room state. */
export function buildRoomInteractables({
  manifest,
  lightsOn,
  closedCurtains,
  openSofaDrawers,
  openTableDrawers,
  sideTableLidOpen,
  hasBirdseed,
  actions,
}: BuildRoomInteractablesParams): Interactable[] {
  const list: Interactable[] = [];
  const { room } = manifest;

  // 1. Switchable lights & wall light switch
  for (const item of manifest.items) {
    if (!isLightTargetItem(item)) continue;
    const isSwitch = item.id === LIGHT_SWITCH_ID;
    const [px, py, pz] = item.position;
    const reach = item.id === 'christmas-tree' ? 0.58 : 0.5;
    // The switch is high on the wall: only reachable mid-jump from the sofa back below it
    const reachHeight: [number, number] | null = isSwitch
      ? [
          py - LIGHT_SWITCH_REACH_MARGIN,
          py + LIGHT_SWITCH_HEIGHT * item.scale[1] + LIGHT_SWITCH_REACH_MARGIN,
        ]
      : null;

    const noun = item.id === 'christmas-tree' ? 'the lights' : 'the lamp';
    list.push({
      key: `light:${item.id}`,
      prompt: {
        action: isSwitch
          ? 'flip the switch'
          : `turn ${lightsOn[item.id] ? 'off' : 'on'} ${noun}`,
      },
      onInteract: isSwitch ? actions.onFlipLightSwitch : () => actions.onToggleLight(item.id),
      evaluate: (ctx) => {
        const dist = Math.hypot(ctx.playerX - px, ctx.playerZ - pz);
        if (dist >= reach) return null;
        if (
          reachHeight &&
          (ctx.playerY > reachHeight[1] || ctx.playerY + ctx.playerHeight < reachHeight[0])
        ) {
          return null;
        }
        const dot = cameraAlignmentDot(ctx, px, pz);
        return dot > 0.78 ? dot : null;
      },
    });
  }

  // 2. Curtains on wall openings
  if (room.openings) {
    for (const op of room.openings) {
      if (!op.curtains) continue;
      const isClosed = Boolean(closedCurtains[op.id]);
      const maxDist = op.kind === 'window' ? 0.48 : 0.38;
      list.push({
        key: `curtains:${op.id}`,
        prompt: { action: `${isClosed ? 'open' : 'close'} the curtains` },
        onInteract: () => actions.onToggleCurtains(op.id),
        evaluate: (ctx) => {
          let nearestX = op.center;
          let nearestZ = room.depth / 2;
          if (op.wall === 'front') {
            nearestX = THREE.MathUtils.clamp(
              ctx.playerX,
              op.center - op.width / 2,
              op.center + op.width / 2,
            );
            nearestZ = room.depth / 2;
          } else if (op.wall === 'back') {
            nearestX = THREE.MathUtils.clamp(
              ctx.playerX,
              op.center - op.width / 2,
              op.center + op.width / 2,
            );
            nearestZ = -room.depth / 2;
          } else if (op.wall === 'left') {
            nearestX = -room.width / 2;
            nearestZ = THREE.MathUtils.clamp(
              ctx.playerZ,
              op.center - op.width / 2,
              op.center + op.width / 2,
            );
          } else {
            nearestX = room.width / 2;
            nearestZ = THREE.MathUtils.clamp(
              ctx.playerZ,
              op.center - op.width / 2,
              op.center + op.width / 2,
            );
          }
          const dist = Math.hypot(ctx.playerX - nearestX, ctx.playerZ - nearestZ);
          if (dist >= maxDist) return null;
          const dot = cameraAlignmentDot(ctx, nearestX, nearestZ);
          return dot > 0.72 ? dot : null;
        },
      });
    }
  }

  // 3. Sofa and coffee-table drawers
  const windowSofa = manifest.items.find((item) => item.id === 'sofa') ?? null;
  const coffeeTable = manifest.items.find((item) => item.id === 'coffee-table') ?? null;

  const addDrawer = (drawerId: DrawerId, isOpen: boolean, pos: Vec3) => {
    const [dx, , dz] = pos;
    list.push({
      key: `drawer:${drawerId}`,
      prompt: { action: `${isOpen ? 'close' : 'open'} the drawer` },
      onInteract: () => actions.onToggleDrawer(drawerId),
      evaluate: (ctx) => {
        if (ctx.insideCompartmentId) {
          // From inside a drawer, E always works that drawer (to get back out)
          return ctx.insideCompartmentId === drawerId ? 2 : null;
        }
        if (ctx.playerY > COMPARTMENT_GROUND_TOLERANCE) return null;
        const dist = Math.hypot(ctx.playerX - dx, ctx.playerZ - dz);
        if (dist >= 0.44) return null;
        const dot = cameraAlignmentDot(ctx, dx, dz);
        return dot > 0.72 ? dot : null;
      },
    });
  };

  if (windowSofa) {
    addDrawer(
      'sofa-left',
      openSofaDrawers.left,
      itemLocalToWorld(windowSofa, [-0.355, 0.11, openSofaDrawers.left ? 0.9 : 0.47]),
    );
    addDrawer(
      'sofa-right',
      openSofaDrawers.right,
      itemLocalToWorld(windowSofa, [0.355, 0.11, openSofaDrawers.right ? 0.9 : 0.47]),
    );
  }
  if (coffeeTable) {
    addDrawer(
      'table-left',
      openTableDrawers.left,
      itemLocalToWorld(
        coffeeTable,
        [-0.18, 0.135, openTableDrawers.left ? 0.495 : 0.256],
        Math.PI,
      ),
    );
    addDrawer(
      'table-right',
      openTableDrawers.right,
      itemLocalToWorld(
        coffeeTable,
        [0.18, 0.135, openTableDrawers.right ? 0.495 : 0.256],
        Math.PI,
      ),
    );
  }

  // 4. Trampoline & vertical-boost cushions
  for (const item of manifest.items) {
    if (TRAMPOLINE_CUSHION_IDS.includes(item.id)) {
      const [cx, , cz] = item.position;
      list.push({
        key: `cushion:${item.id}`,
        prompt: { action: 'bounce' },
        onInteract: () => actions.onCushionBounce(item.id, 'table'),
        evaluate: (ctx) => {
          if (ctx.insideCompartmentId || ctx.bounceActive || ctx.playerY < CUSHION_MIN_Y) {
            return null;
          }
          if (!ctx.grounded && ctx.shadowDrop > 0.04) return null;
          const { dist, score } = scoreNear(ctx, cx, cz, 0.22);
          if (dist >= CUSHION_INTERACT_DIST || score <= 0.4) return null;
          return score;
        },
      });
    } else if (VERTICAL_BOOST_CUSHION_IDS.includes(item.id)) {
      const [cx, cy, cz] = itemLocalToWorld(item, [0, STRIPED_CUSHION_HALF_LENGTH, 0]);
      list.push({
        key: `cushion:${item.id}`,
        prompt: { action: 'bounce' },
        onInteract: () => actions.onCushionBounce(item.id, 'vertical'),
        evaluate: (ctx) => {
          if (ctx.insideCompartmentId || ctx.bounceActive || ctx.playerY < CUSHION_MIN_Y) {
            return null;
          }
          const onTop =
            Math.abs(ctx.playerX - cx) <= 0.24 &&
            Math.abs(ctx.playerZ - cz) <= 0.24 &&
            ctx.playerY >= cy + 0.01 &&
            ctx.playerY <= cy + 0.14 &&
            ctx.playerVelY <= 0.5;
          return onTop ? 1.5 : null;
        },
      });
    }
  }

  // 5. Birdseed tub (only offered when not already carrying seed)
  const birdseedTub = manifest.items.find((item) => item.id === 'birdseed-tub') ?? null;
  if (birdseedTub && !hasBirdseed) {
    const [bx, , bz] = birdseedTub.position;
    list.push({
      key: 'birdseed',
      prompt: { action: 'scoop some birdseed' },
      onInteract: actions.onScoopBirdseed,
      evaluate: (ctx) => {
        if (
          ctx.insideCompartmentId ||
          ctx.bounceActive ||
          !ctx.carryIdle ||
          ctx.playerY > BIRDSEED_MAX_Y
        ) {
          return null;
        }
        const { dist, score } = scoreNear(ctx, bx, bz, 0.2);
        // The tub sits right above the table's left drawer; once in reach, the tub takes priority.
        if (dist >= BIRDSEED_INTERACT_DIST || score <= 0.2) return null;
        return 2 + score;
      },
    });
  }

  // 6. Wooden slatted side-table box lid
  const sideTable = manifest.items.find((item) => item.id === 'side-table') ?? null;
  if (sideTable) {
    const [sx, , sz] = sideTable.position;
    list.push({
      key: 'side-table-lid',
      prompt: { action: `${sideTableLidOpen ? 'close' : 'open'} Wooden Box` },
      onInteract: actions.onToggleSideTableLid,
      evaluate: (ctx) => {
        if (ctx.insideCompartmentId || ctx.bounceActive || !ctx.carryIdle || ctx.playerY > 0.65) {
          return null;
        }
        const { dist, score } = scoreNear(ctx, sx, sz, 0.3);
        const insideBox = dist < 0.22 && ctx.playerY < 0.45;
        if (!insideBox && (dist >= 0.52 || score <= 0.5)) return null;
        return insideBox ? 1.8 : score;
      },
    });
  }

  // 7. Pigeon perch (requires Christmas tree for landing target)
  const pigeon = manifest.items.find((item) => item.id === 'pigeon') ?? null;
  const christmasTree = manifest.items.find((item) => item.id === 'christmas-tree') ?? null;
  if (pigeon && christmasTree) {
    const [px, py, pz] = pigeon.position;
    list.push({
      key: 'pigeon',
      prompt: hasBirdseed ? { action: 'feed Pigeon' } : { hint: 'Pigeon looks hungry' },
      onInteract: hasBirdseed ? actions.onFeedPigeon : undefined,
      evaluate: (ctx) => {
        if (ctx.insideCompartmentId || ctx.bounceActive || !ctx.carryIdle) return null;
        if (ctx.playerY < py - PIGEON_REACH_BELOW || ctx.playerY > py + PIGEON_REACH_ABOVE) {
          return null;
        }
        const { dist, score } = scoreNear(ctx, px, pz, 0.25);
        if (dist >= PIGEON_INTERACT_DIST || score <= 0.4) return null;
        return score;
      },
    });
  }

  return list;
}

/** Returns the highest-scoring eligible interactable for the current frame, or null. */
export function findBestInteractable(
  interactables: readonly Interactable[],
  ctx: InteractContext,
): Interactable | null {
  let best: Interactable | null = null;
  let bestScore = -1;
  for (let i = 0; i < interactables.length; i += 1) {
    const item = interactables[i];
    const score = item.evaluate(ctx);
    if (score !== null && score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}
