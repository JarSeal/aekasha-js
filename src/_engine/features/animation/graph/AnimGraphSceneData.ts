// The animation assets a scene uses (p384 G18): the graphs and clip sets it lists and its
// characters name, and the rigs of its imports. A scene's data lists their ids; the definitions
// are the gathered data's, once each in its `animGraphs`, `clipSets` and `rigs` tables by id
// (p385 Phase 5: every scene's data is in the first download, and a graph resolved into each scene
// using it cost its size again per scene). An id is looked up in the loading scene's list while
// its code and hooks run, else in the current scene's, in every build. No state: the data is the
// gathered one, the same objects on every visit and in every scene, so the graph's compile cache
// holds.
import {
  getCurrentSceneId,
  getGeneratedAppData,
  getGeneratedSceneData,
  getLoadingSceneId,
} from '../../../kernel/scene/Scene';
import type { SceneAnimGraphDef, SceneClipSetDef, SceneRigDef } from '../AnimationSchema';
import type { RigJointLimitDef, RigSocketDef } from '../AnimationTypes';
import type { AnimGraphDef, BoneRoleMap, ClipSetDef } from './AnimGraphTypes';
import type { RigRagdollDef } from '../ragdoll/RagdollOverrides';

/** The gathered data's animation tables, by id */
type AnimationTables = {
  animGraphs?: Record<string, SceneAnimGraphDef>;
  clipSets?: Record<string, SceneClipSetDef>;
  rigs?: Record<string, SceneRigDef>;
};

/** The gathered data's animation tables */
const getTables = () => getGeneratedAppData() as AnimationTables;

/** The scene whose data an id is looked up in: the loading one, else the current one */
const getSceneId = () => getLoadingSceneId() ?? getCurrentSceneId();

/** The scene's data, and its id for a message */
const getSceneData = () => {
  const sceneId = getSceneId();
  return { sceneId, data: sceneId ? getGeneratedSceneData(sceneId) : undefined };
};

/** Why an id isn't in the scene's data: the list to add it to */
const getMissing = (sceneId: string | null, what: string, id: string, list: string) =>
  sceneId
    ? `no ${what} "${id}" in the scene "${sceneId}"'s data (list it in its ${list})`
    : `no ${what} "${id}": no scene is loading or current`;

/**
 * A graph by its id in the scene's data.
 * @internal
 * @returns the definition, or why there's none (the list to add it to)
 */
export const findSceneAnimGraph = (id: string): AnimGraphDef | string => {
  const { sceneId, data } = getSceneData();
  const graph = data?.animGraphs?.includes(id) ? getTables().animGraphs?.[id] : undefined;
  return graph ?? getMissing(sceneId, 'animation graph', id, 'animGraphs');
};

/**
 * A clip set by its id in the scene's data.
 * @internal
 * @returns the definition, or why there's none (the list to add it to)
 */
export const findSceneClipSet = (id: string): ClipSetDef | string => {
  const { sceneId, data } = getSceneData();
  const set = data?.clipSets?.includes(id) ? getTables().clipSets?.[id] : undefined;
  return set ?? getMissing(sceneId, 'clip set', id, 'clipSets');
};

/** An import's rig in the scene's data */
const findSceneRig = (importId: string) => {
  const { rigs } = getTables();
  const rigId = getSceneData().data?.rigs?.find((id) => rigs?.[id]?.importedAsset === importId);
  return rigId === undefined ? undefined : rigs?.[rigId];
};

/**
 * The bone names by role of an import's rig (its `*.rig.json`) in the scene's data, if it has
 * one.
 * @internal
 */
export const findSceneRigRoles = (importId: string): BoneRoleMap | undefined =>
  findSceneRig(importId)?.roles;

/**
 * The named sockets of an import's rig (its `*.rig.json`) in the scene's data, if it has some.
 * @internal
 */
export const findSceneRigSockets = (
  importId: string
): Readonly<Record<string, RigSocketDef>> | undefined => findSceneRig(importId)?.sockets;

// p401 Phase 3
/**
 * The joint limits of an import's rig (its `*.rig.json`'s `limits`, by role or bone name) in the
 * scene's data, if it has some.
 * @internal
 */
export const findSceneRigLimits = (
  importId: string
): Readonly<Record<string, Readonly<RigJointLimitDef>>> | undefined =>
  findSceneRig(importId)?.limits;

// p406 Phase 3
/**
 * The ragdoll overrides of an import's rig (its `*.rig.json`'s `ragdoll`) in the scene's data, if
 * it has some: the same object on every visit, a ragdoll plan's cache key.
 * @internal
 */
export const findSceneRigRagdoll = (importId: string): Readonly<RigRagdollDef> | undefined =>
  findSceneRig(importId)?.ragdoll;
