// p384 G19: a scene's JSON characters with an `animation` put on their graphs. The animation
// feature's `assetsLoaded` hook loads this chunk for a scene that has one, after character()'s
// (the install order), so each visual exists: an imported asset's group, the animated instance,
// with the character's id as its app id. The character's body is made later (its create starts
// in `objectsCreated` and resolves in the physics settle), so the graph binds the character's
// state when it's on the group's entity (`bindRootCharacter`). No character code: the definitions
// are the scene data's, the component the kernel's. p406 Phase 4 (H9): a character's `ragdoll` is
// pooled in `objectsCreated`, after character()'s, so its bodies come after every character's body
// in the list's order; the runtime's chunk loaded in `assetsLoaded`, so each create starts there
// and then, and its bodies are in the world before the first step on every visit. p406 Phase 5
// (T8): its `onTumble` binds the tumbles there too, by the instance's entity (the character's).

import { getECSWorld, getEntityIdByAppId } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { SceneData } from '../../kernel/scene/Scene';
import { lerror } from '../../utils/Logger';
import { setAnimationLod } from './AnimationLodApi';
import type { AnimationLodDef } from './AnimationTypes';
import { attachAnimationGraphAsync } from './graph/AnimGraphApi';
import { createRagdollAsync, loadRagdollRuntimeAsync } from './ragdoll/RagdollApi';
import { setRagdollCharacterDeath, setRagdollCharacterGetUp } from './ragdoll/RagdollCharacter';
import type { RagdollPlanOptions } from './ragdoll/RagdollPlan';
import { getRagdollRuntime } from './ragdoll/RagdollSeam';
import { bindRagdollTumble } from './ragdoll/RagdollTumble';

/** Whether a scene's JSON characters have a ragdoll (on their animation's instance) */
const hasRagdolls = (sceneData: Pick<SceneData, 'characters'>) =>
  !!sceneData.characters?.some((def) => def.ragdoll && def.animation);

/**
 * A scene load's `assetsLoaded` step for its JSON characters' graphs: each character with an
 * `animation`, in order, its visual's instance on its graph by id in the scene's data (its clip
 * sets by their ids as names, its variants drawn from `anim:<character id>`). One whose instance
 * isn't there, or whose graph doesn't attach, is logged naming the scene and left as it is.
 * @internal
 */
export const attachSceneCharacterGraphsAsync = async (
  sceneData: Pick<SceneData, 'id' | 'characters'>
) => {
  const world = getECSWorld();
  for (const def of sceneData.characters ?? []) {
    if (!def.animation) continue;
    const { graph, clipSets = [], mount, lod } = def.animation;
    const label = `The scene "${sceneData.id}"'s character "${def.id}"`;
    const entityId = getEntityIdByAppId(def.id);
    if (entityId === undefined || !world.hasComponent(entityId, ComponentType.ANIMATION)) {
      lerror(
        `${label} has no animated instance for its graph "${graph}" (its visual wasn't made, or its import has no skins or clips).`
      );
      continue;
    }
    // One at a time: the instances get their graphs in the JSON's order on every visit
    const isAttached = await attachAnimationGraphAsync(
      entityId,
      graph,
      { clipSets: Object.fromEntries(clipSets.map((id) => [id, id])), id: def.id, mount },
      entityId
    );
    if (!isAttached) lerror(`${label}'s graph "${graph}" wasn't attached (see the warning).`);
    // Its own animation LOD (p388 D12), the app's without one. Its drops' roles are strings in
    // the schema (character's can't take animation's role list): one not a role is warned at the
    // resolve
    if (lod !== undefined) setAnimationLod(entityId, lod as AnimationLodDef | 'NONE', world);
  }
};

/**
 * A scene load's `assetsLoaded` step for its JSON characters' ragdolls: the ragdoll runtime's chunk
 * loaded, so `createSceneCharacterRagdolls` starts each create synchronously.
 * @internal
 */
export const loadSceneRagdollsAsync = async (sceneData: Pick<SceneData, 'characters'>) => {
  if (hasRagdolls(sceneData)) await loadRagdollRuntimeAsync();
};

/** A JSON character's tumble binding: the tether at its defaults */
const TUMBLE_DEFAULTS = {};

/** Each character's plan options, by its data's `ragdoll` (the plan's cache is by their identity,
 * so a visit makes none again) */
const planOptionsByDef = new WeakMap<object, RagdollPlanOptions>();

/** A character's `ragdoll`'s plan options, undefined for the rig's defaults */
const getPlanOptions = (ragdoll: { totalMass?: number; hands?: boolean }) => {
  if (ragdoll.totalMass === undefined && ragdoll.hands === undefined) return undefined;
  let options = planOptionsByDef.get(ragdoll);
  if (!options) {
    options = {
      ...(ragdoll.totalMass !== undefined ? { totalMass: ragdoll.totalMass } : {}),
      ...(ragdoll.hands !== undefined ? { hands: ragdoll.hands } : {}),
    };
    planOptionsByDef.set(ragdoll, options);
  }
  return options;
};

/**
 * A scene load's `objectsCreated` step for its JSON characters' ragdolls: each character with a
 * `ragdoll`, in order, its instance's ragdoll pooled (`createRagdollAsync`, whose create is a
 * physics settle wait of the load), its `getUp` made its starts' default and its `onDeath` its
 * deaths', and with `onTumble` its tumbles bound to the ragdoll; a `SIMULATED` one
 * warned (debug env) when the world steps under the 4 internal PGS iterations its joints want (the
 * scene code has run). One without an instance was logged by the graph's attach.
 * @internal
 */
export const createSceneCharacterRagdolls = (sceneData: Pick<SceneData, 'id' | 'characters'>) => {
  const world = getECSWorld();
  for (const def of sceneData.characters ?? []) {
    const { ragdoll } = def;
    if (!ragdoll || !def.animation) continue;
    const entityId = getEntityIdByAppId(def.id);
    const data =
      entityId === undefined ? undefined : world.getComponent(entityId, ComponentType.ANIMATION);
    if (!data) continue;
    setRagdollCharacterGetUp(data, ragdoll.getUp);
    if (ragdoll.mode === 'SIMULATED') {
      getRagdollRuntime()?.checkSimulatedWorld(
        `The scene "${sceneData.id}"'s character "${def.id}"`
      );
    }
    // Started here and then (the runtime is loaded): a refusal is warned by the create
    void createRagdollAsync(entityId!, {
      mode: ragdoll.mode,
      planOptions: getPlanOptions(ragdoll),
      world,
    });
    // p406 Phase 5 (T8): the deaths' defaults, and the tumbles bound by the character's entity,
    // the instance's own (its body, and so its `CHARACTER`, comes in the physics settle)
    setRagdollCharacterDeath(data, ragdoll.onDeath);
    if (ragdoll.onTumble) bindRagdollTumble(data, entityId!, entityId!, TUMBLE_DEFAULTS, world);
  }
};
