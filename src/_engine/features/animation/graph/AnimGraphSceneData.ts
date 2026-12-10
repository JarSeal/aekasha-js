// The animation assets a scene's data holds (p384 G18): the graphs and clip sets it lists and its
// characters name, and the rigs of its imports, which the gatherer resolved into it. An id is
// looked up in the loading scene's data while its code and hooks run, else in the current scene's,
// in every build (the development data's sections are the debugger's). No state: the data is the
// gathered one, the same objects on every visit, so the graph's compile cache holds.
import {
  getCurrentSceneId,
  getGeneratedSceneData,
  getLoadingSceneId,
} from '../../../kernel/scene/Scene';
import type { AnimGraphDef, BoneRoleMap, ClipSetDef } from './AnimGraphTypes';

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
  const graph = data?.animGraphs?.find((candidate) => candidate.id === id);
  return graph ?? getMissing(sceneId, 'animation graph', id, 'animGraphs');
};

/**
 * A clip set by its id in the scene's data.
 * @internal
 * @returns the definition, or why there's none (the list to add it to)
 */
export const findSceneClipSet = (id: string): ClipSetDef | string => {
  const { sceneId, data } = getSceneData();
  const set = data?.clipSets?.find((candidate) => candidate.id === id);
  return set ?? getMissing(sceneId, 'clip set', id, 'clipSets');
};

/**
 * The bone names by role of an import's rig (its `*.rig.json`) in the scene's data, if it has
 * one.
 * @internal
 */
export const findSceneRigRoles = (importId: string): BoneRoleMap | undefined =>
  getSceneData().data?.rigs?.find((rig) => rig.importedAsset === importId)?.roles;
