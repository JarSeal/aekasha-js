// p846 D3: a scene's `characters`, made by its load in two steps. `assetsLoaded` (awaited) loads
// what each needs before its body's create can start without an await (its controller kind's
// chunk) and makes its visual (a factory's, a mesh asset's, an imported asset's group), so the
// scene code can find the visuals by app id; `objectsCreated` places each and starts its create,
// in their order, each handed to physics' settle (addPhysicsSettleWait), so stepping is released
// only once the characters and their controllers exist. A lazy chunk: character()'s
// `assetsLoaded` hook loads it for a scene that has some.

import type * as THREE from 'three/webgpu';
import { IS_DEBUG_ENV, IS_PROD_TEST_MODE } from '../../kernel/config/Config';
import { getECSWorld, getEntityIdByAppId } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { spawnImportedAsset } from '../../kernel/assets/import/SpawnImported';
import type { SceneData } from '../../kernel/scene/Scene';
import { createSceneObject3Ds } from '../../kernel/scene/SceneDataLoader';
import { lerror } from '../../utils/Logger';
import { addPhysicsSettleWait } from '../physics/PhysicsEntity';
import type { CharacterBrainSpec, CharacterControllerSpec } from './ActorTypes';
import {
  createCharacterOfKind,
  getCharacterBrainParamsSchema,
  getCharacterControllerParamsSchema,
  getControllerKinds,
  preloadControllerKindAsync,
} from './ActorKinds';
import { getCharacterVisualFactory, getCharacterVisualFactoryIds } from './CharacterRegistries';
import type { SceneCharacterDef } from './CharacterSchema';
import { DEFAULT_CONFIG } from './controllers/dynamic/DynamicCharacterData';

/** A character whose visual exists, waiting for `objectsCreated` */
type PreparedCharacter = { def: SceneCharacterDef; visual: THREE.Object3D };

/** The loading scene's characters with their visuals, from `assetsLoaded` to `objectsCreated` */
let prepared: { sceneId: string; characters: PreparedCharacter[] } | null = null;

/** The player brains: a `bindings` one gets the scene's id, so its map is the scene's */
const PLAYER_BRAIN_KINDS = ['TANK', 'WORLD_FIXED', 'CAMERA_RELATIVE'];

const getLabel = (sceneId: string, def: SceneCharacterDef) =>
  `The scene "${sceneId}"'s character "${def.id}"`;

/** The first issue a kind's registered params schema finds, as `path: message`, if any */
const getParamsIssue = (
  getSchema: typeof getCharacterBrainParamsSchema,
  spec: { kind: string; params?: unknown } | undefined
) => {
  if (!spec) return undefined;
  const result = getSchema(spec.kind)?.safeParse(spec.params ?? {});
  if (!result || result.success) return undefined;
  const [issue] = result.error.issues;
  return `${issue.path.join('.') || '(params)'}: ${issue.message}`;
};

/** What's wrong with a character's kinds and params before its visual is made, if anything */
const getSpecError = (def: SceneCharacterDef, knownKinds: Set<string>) => {
  const { kind } = def.controller;
  if (!knownKinds.has(kind)) {
    return `no controller kind '${kind}' is registered (registered: ${getControllerKinds().join(', ') || 'none'}; registerControllerKind)`;
  }
  const controllerIssue = getParamsIssue(getCharacterControllerParamsSchema, def.controller);
  if (controllerIssue) return `its controller's params don't fit '${kind}': ${controllerIssue}`;
  const brainIssue = getParamsIssue(getCharacterBrainParamsSchema, def.brain);
  if (brainIssue) return `its brain's params don't fit '${def.brain?.kind}': ${brainIssue}`;
  return undefined;
};

/** The character's height and radius, for its visual factory: its config's, else the dynamic
 * controller's defaults */
const getCharacterSize = (def: SceneCharacterDef) => {
  const params = def.controller.params as { config?: { height?: number; radius?: number } };
  return {
    height: params?.config?.height ?? DEFAULT_CONFIG.height,
    radius: params?.config?.radius ?? DEFAULT_CONFIG.radius,
  };
};

/** The live object of an entity, if it has one */
const getEntityObject = (entityId: number | undefined) =>
  entityId === undefined
    ? undefined
    : getECSWorld().getComponent(entityId, ComponentType.OBJECT3D)?.value;

/** Makes a character's visual with its entity, or logs why not (the error's start is `label`) */
const createVisualAsync = async (
  def: SceneCharacterDef,
  sceneId: string,
  label: string
): Promise<THREE.Object3D | undefined> => {
  const { visual } = def;
  if ('factory' in visual) {
    const factory = getCharacterVisualFactory(visual.factory);
    if (!factory) {
      lerror(
        `${label} wasn't made: no visual factory '${visual.factory}' is registered (registered: ${getCharacterVisualFactoryIds().join(', ') || 'none'}; registerCharacterVisualFactory).`
      );
      return undefined;
    }
    try {
      return await factory(visual.params ?? {}, {
        characterId: def.id,
        sceneId,
        ...getCharacterSize(def),
      });
    } catch (err) {
      lerror(`${label} wasn't made: its visual factory '${visual.factory}' failed.`, err);
      return undefined;
    }
  }
  if ('__mesh' in visual) {
    // The character's id is the mesh's app id; a character's visual never outlives its scene
    const { props, entityOpts } = visual.__mesh;
    const [entityId] = createSceneObject3Ds({
      meshes: [
        {
          props: { ...props, appId: def.id },
          entityOpts: { ...entityOpts, appId: def.id, persistent: false },
        },
      ],
    });
    const object = getEntityObject(entityId);
    if (!object) lerror(`${label} wasn't made: its visual mesh '${visual.mesh}' wasn't created.`);
    return object;
  }
  // An imported asset: its pieces in one group, the character's id its app id, casting and
  // receiving shadows as a character's visual does
  const { groupEntityId } = await spawnImportedAsset(visual.mesh, {
    group: true,
    material: visual.material,
    castShadow: true,
    receiveShadow: true,
    entityOpts: { appId: def.id },
  });
  const object = getEntityObject(groupEntityId);
  if (!object) lerror(`${label} wasn't made: its imported visual '${visual.mesh}' wasn't spawned.`);
  return object;
};

/** Marks the visual's entity as the scene JSON's (debug env and prod test) */
const tagVisual = (visual: THREE.Object3D, def: SceneCharacterDef) => {
  if (!IS_DEBUG_ENV && !IS_PROD_TEST_MODE) return;
  const entityId = visual.userData.entityId as number | undefined;
  if (entityId === undefined) return;
  const debugData = getECSWorld().getComponent(entityId, ComponentType.DEBUG_DATA);
  if (!debugData) return;
  debugData.source = 'SCENE_JSON';
  debugData.name ??= def.name ?? def.id;
};

/**
 * A scene load's `assetsLoaded` step for its JSON characters: preloads their controller kinds and
 * makes their visuals, in their order, keeping them for {@link spawnSceneCharacters}. A character
 * whose controller kind isn't registered, whose params fail its kind's registered schema or whose
 * visual can't be made is logged naming the scene and left out.
 * @internal
 */
export const prepareSceneCharactersAsync = async (
  sceneData: Pick<SceneData, 'id' | 'characters'>
) => {
  prepared = null;
  const defs = sceneData.characters ?? [];
  const knownKinds = new Set<string>();
  for (const kind of new Set(defs.map((def) => def.controller.kind))) {
    if (await preloadControllerKindAsync(kind)) knownKinds.add(kind);
  }
  const characters: PreparedCharacter[] = [];
  for (const def of defs) {
    const label = getLabel(sceneData.id, def);
    const specError = getSpecError(def, knownKinds);
    if (specError) {
      lerror(`${label} wasn't made: ${specError}.`);
      continue;
    }
    // One at a time: the visuals' entities are made in the JSON's order on every visit
    const visual = await createVisualAsync(def, sceneData.id, label);
    if (!visual) continue;
    tagVisual(visual, def);
    characters.push({ def, visual });
  }
  prepared = { sceneId: sceneData.id, characters };
};

/** The brain's spec as the kind takes it: a camera's app id looked up (none: the brain is left
 * out, logged), a `bindings` player brain's map scoped to the scene */
const resolveBrain = (
  brain: SceneCharacterDef['brain'],
  sceneId: string,
  label: string
): CharacterBrainSpec | undefined => {
  if (!brain) return undefined;
  const params: Record<string, unknown> = { ...(brain.params as object | undefined) };
  if (brain.kind === 'CAMERA_RELATIVE' && typeof params.cameraEntityId === 'string') {
    const cameraEntityId = getEntityIdByAppId(params.cameraEntityId);
    if (cameraEntityId === undefined) {
      lerror(
        `${label} has no brain: no camera has the app id "${params.cameraEntityId}" (its CAMERA_RELATIVE brain's cameraEntityId).`
      );
      return undefined;
    }
    params.cameraEntityId = cameraEntityId;
  }
  if (PLAYER_BRAIN_KINDS.includes(brain.kind) && params.bindings !== undefined) {
    params.sceneId ??= sceneId;
  }
  return { kind: brain.kind, params } as CharacterBrainSpec;
};

/**
 * A scene load's `objectsCreated` step for its JSON characters: starts each prepared character's
 * create (`createCharacterOfKind`, at its pose, with its world bounds), in their order, each
 * handed to physics' settle; a create that fails is logged naming the scene. Nothing when the
 * prepared characters are another scene's.
 * @internal
 */
export const spawnSceneCharacters = (sceneData: Pick<SceneData, 'id'>) => {
  const current = prepared;
  prepared = null;
  if (current?.sceneId !== sceneData.id) return;
  const world = getECSWorld();
  for (const { def, visual } of current.characters) {
    const label = getLabel(sceneData.id, def);
    const entityId = visual.userData.entityId as number | undefined;
    if (entityId === undefined || !world.isAlive(entityId)) {
      lerror(`${label} wasn't made: its visual's entity was deleted before it (the scene code?).`);
      continue;
    }
    const create = createCharacterOfKind({
      id: def.id,
      name: def.name,
      visual,
      controller: def.controller as CharacterControllerSpec,
      brain: resolveBrain(def.brain, sceneData.id, label),
      position: def.position,
      rotation: def.rotation,
      worldBounds: def.worldBounds && { action: def.worldBounds.action },
    });
    addPhysicsSettleWait(create);
    create.catch((err: unknown) => lerror(`${label} couldn't be made.`, err));
  }
};

/**
 * Drops the prepared characters a load left (a failed one's).
 * @internal
 */
export const clearPreparedSceneCharacters = () => {
  prepared = null;
};
