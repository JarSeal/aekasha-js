// Creating the input maps from the gathered data (p771 D2): the boot creates the app-wide ones and
// adds the scene hooks that create each scene's maps, active only in it, before its scene code
// runs (so the code gets them with getActionMap), and delete them at its exit. A lazy chunk: the
// boot imports it only when the data has an input map (startInputMapsAtBoot, Boot.ts).
import type { InputMapDef } from '../../schemas/InputMapSchema';
import { addSceneHooks } from '../scene/SceneHooks';
import { createActionMapFromData } from './Actions';
import type { ActionBindings, ActionDefs, ActionMap } from './ActionTypes';
import { getAppInputMapDefs } from './InputMapData';

/** Each scene's maps the load created, by scene id */
const sceneMaps = new Map<string, ActionMap[]>();

/** A map from its definition, active only in `sceneId` (undefined: every scene). */
const createFromDef = (def: InputMapDef, sceneId: string | undefined) =>
  createActionMapFromData({
    id: def.id,
    context: def.context,
    actions: def.actions,
    bindings: def.bindings as ActionBindings<ActionDefs> | undefined,
    sceneId,
    enabledInDebugCam: def.enabledInDebugCam,
    ignoreModifiers: def.ignoreModifiers,
    preventDefault: def.preventDefault,
    gamepadIndex: def.gamepadIndex,
    groups: def.groups,
    listed: def.listed,
  });

/** Deletes the maps the load created for a scene (one another scene's load has replaced since is
 * deleted already: a no-op). */
const deleteSceneMaps = (sceneId: string | undefined) => {
  if (sceneId === undefined) return;
  for (const map of sceneMaps.get(sceneId) ?? []) map.delete();
  sceneMaps.delete(sceneId);
};

/**
 * Creates the app-wide input maps and adds the scene hooks that create a scene's maps right
 * before its scene code (`assetsLoaded`) and delete them at its exit (a failed load's included).
 * The boot's, once, after the features' installs.
 * @internal
 */
export const startInputMaps = () => {
  for (const def of getAppInputMapDefs()) createFromDef(def, undefined);
  addSceneHooks({
    assetsLoaded: (sceneData) => {
      deleteSceneMaps(sceneData.id);
      const defs = sceneData.inputMaps;
      if (!defs?.length) return;
      sceneMaps.set(
        sceneData.id,
        defs.map((def) => createFromDef(def, sceneData.id))
      );
    },
    exit: deleteSceneMaps,
  });
};
