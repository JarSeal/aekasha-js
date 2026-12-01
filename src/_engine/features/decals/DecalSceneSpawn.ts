// p396 Phase 3: a scene's JSON decals (`SceneData.decals`), placed by the scene load after its
// JSON lights and meshes (the `decals()` feature's `objectsCreated` scene hook), so a target can
// be one of them or an entity the scene code made. A lazy chunk: `DecalSceneLoad.ts` loads it with
// the scene's assets, and the mesh surface's and the decals' source kinds' code with it, so the
// decals are placed at once.
import { getECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { IS_DEBUG_ENV, IS_PROD_TEST_MODE } from '../../kernel/config/Config';
import { toThreeColor } from '../../kernel/render/ThreeMath';
import type { SceneData } from '../../kernel/scene/Scene';
import { lerror } from '../../utils/Logger';
import {
  createDecalEntity,
  createDecalEntityAsync,
  isDecalSurfaceLoaded,
  type CreateDecalEntityOpts,
  type CreateDecalEntityProps,
} from './DecalEntities';
import type { DecalEntityDef } from './DecalSchema';
import { isDecalSourceLoaded, loadDecalSourceAsync } from './DecalSources';
import { meshDecalSurface } from './DecalSurfaces';
import { applyDecalDebugEdits } from './debug/DecalDebugStorage';

/**
 * Loads the engine's mesh surface's code (three's `DecalGeometry`) and the code of the source
 * kinds the scene's decals name: the scene load's step before its decals, which are then placed at
 * once. A kind nothing registered is left to the spawn (which logs its decals).
 * @internal
 */
export const preloadSceneDecalsAsync = async (sceneData: Pick<SceneData, 'decals'>) => {
  const kinds = new Set<string>();
  for (const def of sceneData.decals ?? []) kinds.add(def.source.kind);
  await Promise.all([
    meshDecalSurface.loadAsync!(),
    ...[...kinds].map((kind) =>
      loadDecalSourceAsync(kind, 'the scene decals').catch((error: unknown) => {
        if (isDecalSourceLoaded(kind)) return;
        throw error;
      })
    ),
  ]);
};

/** A placed decal entity from the scene's, its source tagged */
const tagSceneDecal = (entityId: number | null) => {
  if (entityId === null || !(IS_DEBUG_ENV || IS_PROD_TEST_MODE)) return entityId;
  const debugData = getECSWorld().getComponent(entityId, ComponentType.DEBUG_DATA);
  if (debugData) debugData.source = 'SCENE_JSON';
  return entityId;
};

/** Why a scene's decal wasn't placed, logged naming it */
const logSkipped = (sceneId: string, def: DecalEntityDef, reason: string) =>
  lerror(`The scene "${sceneId}"'s decal "${def.id}" wasn't placed: ${reason}.`);

/**
 * Places a scene's JSON decals (`SceneData.decals`) in the default world, in their order: at once
 * when their target's surface code and their source kind's are loaded (by the load's earlier step),
 * else once they load (the returned promise). A decal whose target isn't there, whose app id is
 * taken, that misses its target's surface or that throws is logged naming the scene, and skipped.
 * @internal
 * @returns the decals placed at once, and a promise of the rest
 */
export const spawnSceneDecals = (sceneData: Pick<SceneData, 'id' | 'decals'>) => {
  const entityIds: number[] = [];
  const later: Promise<unknown>[] = [];
  const defs = sceneData.decals;
  if (!defs?.length) return { entityIds, pending: Promise.resolve() };
  const world = getECSWorld();
  for (const jsonDef of defs) {
    // The debug env's unsaved edits (the placed decal's edit window) over the scene's
    const def = IS_DEBUG_ENV ? applyDecalDebugEdits(sceneData.id, jsonDef) : jsonDef;
    const target = world.getEntityIdByAppId(def.target);
    if (target === undefined) {
      logSkipped(sceneData.id, def, `its target "${def.target}" is no entity`);
      continue;
    }
    if (world.getEntityIdByAppId(def.id) !== undefined) {
      logSkipped(sceneData.id, def, `an entity with the app id "${def.id}" exists already`);
      continue;
    }
    const { id, target: _appId, color, entityOpts, up, size, depth, material, ...props } = def;
    // null is the default: a save entry's way to undo a file's value
    const decalProps: CreateDecalEntityProps = {
      ...props,
      ...(up == null ? {} : { up }),
      ...(size == null ? {} : { size }),
      ...(depth == null ? {} : { depth }),
      ...(material == null ? {} : { material }),
      target,
      ...(color === undefined ? {} : { color: toThreeColor(color) }),
    };
    const opts: CreateDecalEntityOpts = { ...entityOpts, appId: id };
    const onMiss = (entityId: number | null) => {
      if (entityId === null) logSkipped(sceneData.id, def, "it misses its target's surface");
      return tagSceneDecal(entityId);
    };
    if (!isDecalSurfaceLoaded(target, world) || !isDecalSourceLoaded(def.source.kind)) {
      later.push(
        createDecalEntityAsync(decalProps, opts).then(onMiss, (error: unknown) =>
          logSkipped(sceneData.id, def, String(error))
        )
      );
      continue;
    }
    try {
      const entityId = onMiss(createDecalEntity(decalProps, opts));
      if (entityId !== null) entityIds.push(entityId);
    } catch (error) {
      logSkipped(sceneData.id, def, String(error));
    }
  }
  return { entityIds, pending: Promise.all(later).then(() => {}) };
};
