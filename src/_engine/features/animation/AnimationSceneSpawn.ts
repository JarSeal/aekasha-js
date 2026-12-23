// p384 G19: a scene's JSON characters with an `animation` put on their graphs. The animation
// feature's `assetsLoaded` hook loads this chunk for a scene that has one, after character()'s
// (the install order), so each visual exists: an imported asset's group, the animated instance,
// with the character's id as its app id. The character's body is made later (its create starts
// in `objectsCreated` and resolves in the physics settle), so the graph binds the character's
// state when it's on the group's entity (`bindRootCharacter`). No character code: the definitions
// are the scene data's, the component the kernel's.

import { getECSWorld, getEntityIdByAppId } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { SceneData } from '../../kernel/scene/Scene';
import { lerror } from '../../utils/Logger';
import { setAnimationLod } from './AnimationLodApi';
import type { AnimationLodDef } from './AnimationTypes';
import { attachAnimationGraphAsync } from './graph/AnimGraphApi';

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
