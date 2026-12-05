// p845 D3: a scene's `physicsBodies`, bodies without a mesh, made by the scene load's
// `objectsCreated` step (physics' hook) after the scene's JSON lights and meshes. Each create
// starts synchronously, so it's in the pending creates before physics' `entered` settles them and
// releases stepping. A lazy chunk: physics' `assetsLoaded` hook loads it for a scene that has them.

import { IS_DEBUG_ENV, IS_PROD_TEST_MODE } from '../../kernel/config/Config';
import { getECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { SceneData } from '../../kernel/scene/Scene';
import { lerror } from '../../utils/Logger';
import { createPhysicsEntity } from './PhysicsEntity';
import { toPhysicsEntityProps } from './PhysicsObjectData';

/**
 * Makes a scene's `physicsBodies` as physics entities in the default world, in their order, each
 * with its `id` as its app id (a joint's `body1` / `body2` names it) and, in the debug env, its
 * `DEBUG_DATA.source` `'SCENE_JSON'`. An entry whose id an entity already has (a mesh's) is logged
 * naming the scene, and skipped; a create that fails is logged when it does.
 * @internal
 * @returns the entities' ids, in order: each exists at once, its body once its create resolves
 */
export const spawnScenePhysicsBodies = (
  sceneData: Pick<SceneData, 'id' | 'physicsBodies'>
): number[] => {
  const entityIds: number[] = [];
  const defs = sceneData.physicsBodies;
  if (!defs?.length) return entityIds;
  const world = getECSWorld();
  for (let i = 0; i < defs.length; i++) {
    const def = defs[i];
    const label = `The scene "${sceneData.id}"'s physics body "${def.id}"`;
    if (world.getEntityIdByAppId(def.id) !== undefined) {
      lerror(`${label} wasn't made: an entity with its app id exists already.`);
      continue;
    }
    const { props, opts } = toPhysicsEntityProps(def, null);
    createPhysicsEntity(props, { ...opts, world }).catch((err: unknown) => {
      lerror(`${label} couldn't be made.`, err);
    });
    // The create makes its entity before its first await, so it's there by its app id now
    const entityId = world.getEntityIdByAppId(def.id);
    if (entityId === undefined) continue;
    if (IS_DEBUG_ENV || IS_PROD_TEST_MODE) {
      const debugData = world.getComponent(entityId, ComponentType.DEBUG_DATA);
      if (debugData) debugData.source = 'SCENE_JSON';
    }
    entityIds.push(entityId);
  }
  return entityIds;
};
