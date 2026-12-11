// What the engine channels' debug positions share (p379 Phase 3): an event's entity's place in
// the world, for a feature's `registerEventChannelDebug` position (the world marks).
import type * as THREE from 'three/webgpu';
import { getECSWorld } from '../../ecs/ECS';
import { ComponentType } from '../../ecs/ECSCoreComponents';

/**
 * Writes an entity's world position (its Object3D's, of the default world) into `out`: false when
 * it has none (gone, or no Object3D).
 * @internal
 */
export const setFromEntityPosition = (entityId: number, out: THREE.Vector3) => {
  const object = getECSWorld().getComponent(entityId, ComponentType.OBJECT3D)?.value;
  if (!object) return false;
  object.updateWorldMatrix(true, false);
  out.setFromMatrixPosition(object.matrixWorld);
  return true;
};
