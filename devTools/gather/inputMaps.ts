/**
 * Input maps in the gather (p771 D1, D2): pass 1 registers each `*.inputMap.json` in its own id
 * space; the scene pass writes each map a scene's `inputMaps` names into its data, where the scene
 * load creates it; the maps no scene names (debug scenes included, so a production build ships
 * the same set) are the app's, active everywhere, in the data's `appInputMaps`; and every map's
 * action types go into `src/generated/inputMaps.d.ts`, which augments `aekasha`'s
 * `InputMapDefs`, so a map read from the data is typed by its actions.
 */
import fs from 'fs';
import path from 'path';
import { InputMapAssetSchema, type InputMapDef } from '../../src/_engine/schemas';
import { writeFileIfChanged } from '../files';
import {
  claimIds,
  readAssetJsons,
  type GatherContext,
  type Registries,
  type TakenIds,
} from './context';
import { getIdFromFileName } from './gatheredJson';
import { applySceneSaveEntry } from './saveEntries';
import type { SceneRun } from './sceneAssets';

/** The generated declaration's file name in the gather's output folder */
export const INPUT_MAPS_DECLARATION_FILENAME = 'inputMaps.d.ts';

/** Pass 1: every `*.inputMap.json` registered by its id (the JSON's, else its file name) */
export const readInputMaps = (ctx: GatherContext, reg: Registries, taken: TakenIds) =>
  readAssetJsons(ctx, 'inputMap', InputMapAssetSchema, (data, { file, sourcePath }) => {
    const id = data.id || getIdFromFileName(file, 'inputMap');
    if (!claimIds(ctx, taken.inputMaps, 'input map', file, id)) return;
    const { $schema, ...map } = data;
    reg.inputMaps[id] = { ...map, id, __sourcePath: sourcePath };
  });

/**
 * After pass 1: warns on an action whose `groupId` no input map's `groups` defines (a code map's
 * or a device binding's group can, so it isn't an error; the action is then listed with its map).
 */
export const checkInputMapGroups = (ctx: GatherContext, reg: Registries) => {
  const groupIds = new Set(
    Object.values(reg.inputMaps).flatMap((map) => (map.groups ?? []).map((group) => group.id))
  );
  for (const map of Object.values(reg.inputMaps)) {
    for (const [actionId, action] of Object.entries(map.actions)) {
      if (action.groupId === undefined || groupIds.has(action.groupId)) continue;
      ctx.log.warn(
        `The input map "${map.id}" (${map.__sourcePath}): the action "${actionId}" names the group "${action.groupId}", which no input map defines (a code map's group still applies).`
      );
    }
  }
};

/** A map as a scene's (or the app's) data holds it: production drops its file */
const toDataInputMap = (ctx: GatherContext, map: InputMapDef): InputMapDef => {
  if (!ctx.isProduction) return map;
  const { __sourcePath, ...rest } = map;
  return rest;
};

/**
 * The scene pass: each map the scene's `inputMaps` names, once, in place of its id. An id no
 * input map has fails the gather.
 */
export const resolveInputMaps = ({ ctx, reg, scene, reportUnknownId }: SceneRun) => {
  if (!Array.isArray(scene.inputMaps)) return;
  const defs: InputMapDef[] = [];
  for (const mapId of new Set(scene.inputMaps)) {
    const map = reg.inputMaps[mapId];
    if (!map) {
      reportUnknownId('input map', mapId);
      continue;
    }
    defs.push(toDataInputMap(ctx, map));
  }
  // The generated data's shape: the definitions in place of the ids
  scene.inputMaps = defs as unknown as string[];
};

/**
 * The app's input maps: the ones no scene names (each scene with its own save entry, debug scenes
 * included), in the walk's order.
 */
export const getAppInputMaps = (ctx: GatherContext, reg: Registries): InputMapDef[] => {
  const named = new Set(
    reg.scenes.flatMap(({ id, data }) => applySceneSaveEntry(data, id).inputMaps ?? [])
  );
  return Object.values(reg.inputMaps)
    .filter((map) => !named.has(map.id))
    .map((map) => toDataInputMap(ctx, map));
};

/** An id as a type's key: bare when it's an identifier, else quoted */
const toTypeKey = (id: string) => (/^[A-Za-z_$][\w$]*$/.test(id) ? id : JSON.stringify(id));

/**
 * `inputMaps.d.ts`: every map's action types by action id, augmenting `aekasha`'s
 * `InputMapDefs`. Ids sorted, so the walk's order doesn't change it.
 */
export const formatInputMapsDeclaration = (reg: Registries) => {
  const maps = Object.values(reg.inputMaps).sort((a, b) => (a.id < b.id ? -1 : 1));
  const body = maps
    .map((map) => {
      const actions = Object.entries(map.actions)
        .map(([actionId, action]) => `      ${toTypeKey(actionId)}: { type: '${action.type}' };\n`)
        .join('');
      return `    ${toTypeKey(map.id)}: {\n${actions}    };\n`;
    })
    .join('');
  return `// THIS IS AN AUTO-GENERATED FILE, DO NOT MODIFY!
// The input maps' (*.inputMap.json) action types, by map id: getActionMap and getInputMapDef
// return a map typed by them.
export {};

declare module 'aekasha' {
  interface InputMapDefs {
${body}  }
}
`;
};

/**
 * Writes `inputMaps.d.ts` into the app's output folder when it changed, or removes it when there's
 * no input map.
 * @returns the file when it was written or removed
 */
export const writeInputMapsDeclaration = (outDir: string, reg: Registries): string[] => {
  const file = path.join(outDir, INPUT_MAPS_DECLARATION_FILENAME);
  if (!Object.keys(reg.inputMaps).length) {
    if (!fs.existsSync(file)) return [];
    fs.rmSync(file);
    return [file];
  }
  fs.mkdirSync(outDir, { recursive: true });
  return writeFileIfChanged(file, formatInputMapsDeclaration(reg)) ? [file] : [];
};
