// The JSON a physics entity's body comes from (p845 D6), for the entity window's file link: a
// scene's `physicsBodies` entry, or a mesh's `physics` (its own file, or the scene JSON where the
// mesh is written inline).
import {
  findSceneAssetSource,
  findSceneEntrySource,
  getDevScene,
  type SourceFileRef,
} from '../../../debug/_dbg__SaveEntries';

const hasId = (item: unknown, id: string) =>
  typeof item === 'object' && item !== null && (item as { id?: unknown }).id === id;

/**
 * The JSON a physics entity of a scene was declared in, by its app id: the scene JSON at its
 * `physicsBodies` entry, else the mesh the scene lists with that app id (its file, or the scene
 * JSON at the inline mesh's `"appId"`). Null for a body made in code or by an import, or data
 * without paths.
 */
export const findPhysicsEntitySource = (sceneId: string, appId: string): SourceFileRef | null => {
  const bodies = getDevScene(sceneId)?.physicsBodies;
  if (Array.isArray(bodies) && bodies.some((item) => hasId(item, appId))) {
    return findSceneEntrySource(sceneId, appId);
  }
  return findSceneAssetSource({ list: 'meshes', registry: 'meshes' }, sceneId, appId);
};
