import * as THREE from 'three';
import type { SceneItem, Vec3 } from '@render/scene-shared';

const _vec = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();

/**
 * Converts a point in an item's local space (meters, before item scale/rotation/position)
 * into world coordinates. Optional `yawOffset` adds an extra Y-axis rotation (e.g. Math.PI
 * for rear-facing compartments).
 */
export function itemLocalToWorld(item: SceneItem, localPos: Vec3, yawOffset = 0): Vec3 {
  _vec.set(localPos[0], localPos[1], localPos[2]);
  _scale.set(item.scale[0], item.scale[1], item.scale[2]);
  _euler.set(item.rotation[0], item.rotation[1] + yawOffset, item.rotation[2]);
  _vec.multiply(_scale).applyEuler(_euler);
  return [
    _vec.x + item.position[0],
    _vec.y + item.position[1],
    _vec.z + item.position[2],
  ];
}
