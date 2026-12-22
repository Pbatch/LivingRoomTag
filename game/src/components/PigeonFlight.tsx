import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { SceneItem, Vec3 } from '@render/scene-shared';

/**
 * Shared between PigeonFlight (writer of `carryPos`) and PlayerController (writer of
 * `playerPos`). While `carrying`, the controller pins the character to `carryPos`.
 */
export interface PigeonCarryState {
  phase: 'idle' | 'pickup' | 'carry' | 'descend' | 'return';
  carrying: boolean;
  /** Character feet position the pigeon is holding (world). */
  carryPos: THREE.Vector3;
  /** Direction of travel, for the character's facing. */
  carryYaw: number;
  /** Latest character feet position, kept up to date by the controller. */
  playerPos: THREE.Vector3;
}

export function createPigeonCarryState(): PigeonCarryState {
  return {
    phase: 'idle',
    carrying: false,
    carryPos: new THREE.Vector3(),
    carryYaw: 0,
    playerPos: new THREE.Vector3(),
  };
}

/** Pigeon's feet (its model's bottom-centre pivot) sit this far above the character's feet. */
const CARRY_OFFSET_Y = 0.17;
/** Character is let go this high above the landing spot (the perch on the tree's tip). */
const RELEASE_HEIGHT = 0.01;
/** The pigeon arrives this far above the landing spot, then lowers the character straight down. */
const DESCEND_HEIGHT = 0.18;
const DESCEND_DURATION = 0.7;
const PICKUP_DURATION = 0.8;
const RETURN_DURATION = 2.4;
const CARRY_SPEED = 1.5;
const FLIGHT_CEILING = 1.75;
const FLAP_RATE = 26;

interface Leg {
  from: THREE.Vector3;
  ctrl: THREE.Vector3;
  to: THREE.Vector3;
  duration: number;
}

function arcLeg(from: THREE.Vector3, to: THREE.Vector3, lift: number, duration: number): Leg {
  const apex = Math.min(FLIGHT_CEILING, Math.max(from.y, to.y) + lift);
  // Quadratic Bézier peaks at 0.25·from + 0.5·ctrl + 0.25·to
  const ctrl = new THREE.Vector3()
    .addVectors(from, to)
    .multiplyScalar(0.5)
    .setY(Math.max(2 * apex - (from.y + to.y) / 2, Math.max(from.y, to.y)));
  return { from: from.clone(), ctrl, to: to.clone(), duration };
}

function bezier(leg: Leg, t: number, out: THREE.Vector3): THREE.Vector3 {
  const u = 1 - t;
  return out
    .copy(leg.from)
    .multiplyScalar(u * u)
    .addScaledVector(leg.ctrl, 2 * u * t)
    .addScaledVector(leg.to, t * t);
}

const easeInOut = (t: number) => t * t * (3 - 2 * t);

/**
 * Feed the pigeon: it flies from its perch to the character, carries them to the top of the
 * Christmas tree, lowers them onto its tip, then flies home. Supports remote visual-only
 * replays when another player feeds the pigeon online.
 */
export function PigeonFlight({
  worldGroupRef,
  pigeon,
  landingPos,
  flightNonce,
  remoteFlight = null,
  carryRef,
}: {
  worldGroupRef: React.RefObject<THREE.Group | null>;
  pigeon: SceneItem;
  /** Where the character's feet are set down: the perch on the Christmas tree's tip. */
  landingPos: Vec3;
  /** Incremented each time the local player feeds the pigeon. */
  flightNonce: number;
  /** Triggered when a remote player feeds the pigeon (visual animation only). */
  remoteFlight?: { nonce: number; pickupPos: [number, number, number] } | null;
  carryRef: React.RefObject<PigeonCarryState>;
}) {
  const legRef = useRef<Leg | null>(null);
  const elapsedRef = useRef(0);
  const isLocalCarryRef = useRef(true);
  const homeRef = useRef({
    pos: new THREE.Vector3(...pigeon.position),
    yaw: pigeon.rotation[1],
  });
  const tempPos = useRef(new THREE.Vector3());
  const tempAhead = useRef(new THREE.Vector3());

  useEffect(() => {
    homeRef.current.pos.set(...pigeon.position);
    homeRef.current.yaw = pigeon.rotation[1];
  }, [pigeon.position, pigeon.rotation]);

  useEffect(() => {
    const carry = carryRef.current;
    if (flightNonce === 0 || carry.phase !== 'idle') return;
    isLocalCarryRef.current = true;
    const pickupAt = carry.playerPos.clone().add(new THREE.Vector3(0, CARRY_OFFSET_Y, 0));
    legRef.current = arcLeg(homeRef.current.pos, pickupAt, 0.12, PICKUP_DURATION);
    elapsedRef.current = 0;
    carry.phase = 'pickup';
  }, [flightNonce, carryRef]);

  useEffect(() => {
    const carry = carryRef.current;
    if (!remoteFlight || remoteFlight.nonce === 0 || carry.phase !== 'idle') return;
    isLocalCarryRef.current = false;
    const [rx, ry, rz] = remoteFlight.pickupPos;
    const pickupAt = new THREE.Vector3(rx, ry + CARRY_OFFSET_Y, rz);
    legRef.current = arcLeg(homeRef.current.pos, pickupAt, 0.12, PICKUP_DURATION);
    elapsedRef.current = 0;
    carry.phase = 'pickup';
  }, [remoteFlight, carryRef]);

  useFrame((_, delta) => {
    const carry = carryRef.current;
    const leg = legRef.current;
    const obj = worldGroupRef.current?.getObjectByName(`scene-item-${pigeon.id}`);
    if (carry.phase === 'idle' || !leg || !obj) return;

    const dt = Math.min(delta, 0.05);
    elapsedRef.current += dt;
    const rawT = Math.min(1, elapsedRef.current / leg.duration);
    const t = easeInOut(rawT);
    const pos = bezier(leg, t, tempPos.current);
    const ahead = bezier(leg, Math.min(1, t + 0.02), tempAhead.current).sub(pos);

    // Flap: quick bob and wing-beat roll; beak (+Z) faces along the flight path
    const flap = Math.sin(elapsedRef.current * FLAP_RATE);
    obj.position.set(pos.x, pos.y + flap * 0.008, pos.z);
    const yaw = Math.hypot(ahead.x, ahead.z) > 1e-5 ? Math.atan2(ahead.x, ahead.z) : obj.rotation.y;
    obj.rotation.set(0, yaw, flap * 0.12);

    if (isLocalCarryRef.current && (carry.phase === 'carry' || carry.phase === 'descend')) {
      carry.carryPos.set(pos.x, pos.y - CARRY_OFFSET_Y, pos.z);
      carry.carryYaw = yaw;
    }

    if (rawT < 1) return;

    // Leg finished: advance to the next phase
    elapsedRef.current = 0;
    if (carry.phase === 'pickup') {
      const [lx, ly, lz] = landingPos;
      const hoverAt = new THREE.Vector3(lx, ly + DESCEND_HEIGHT + CARRY_OFFSET_Y, lz);
      const distance = pos.distanceTo(hoverAt);
      legRef.current = arcLeg(pos, hoverAt, 0.3, Math.max(1.2, distance / CARRY_SPEED));
      if (isLocalCarryRef.current) {
        carry.carryPos.set(pos.x, pos.y - CARRY_OFFSET_Y, pos.z);
        carry.carrying = true;
      }
      carry.phase = 'carry';
    } else if (carry.phase === 'carry') {
      // Straight down onto the tip, so the character never swings through the top branches
      const [lx, ly, lz] = landingPos;
      const dropAt = new THREE.Vector3(lx, ly + RELEASE_HEIGHT + CARRY_OFFSET_Y, lz);
      legRef.current = { from: pos.clone(), ctrl: pos.clone(), to: dropAt, duration: DESCEND_DURATION };
      carry.phase = 'descend';
    } else if (carry.phase === 'descend') {
      carry.carrying = false;
      legRef.current = arcLeg(pos, homeRef.current.pos, 0.35, RETURN_DURATION);
      carry.phase = 'return';
    } else {
      obj.position.copy(homeRef.current.pos);
      obj.rotation.set(pigeon.rotation[0], homeRef.current.yaw, pigeon.rotation[2]);
      legRef.current = null;
      carry.phase = 'idle';
    }
  });

  return null;
}
