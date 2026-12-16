/**
 * The gather's output (`devTools/gatherAppData.ts`): the generated data's three files, written
 * for the app into `src/generated/` and for each embed profile (p611 D7, `sbp.config.ts`) into
 * `src/generated/profiles/<id>/`, holding only that profile's scenes and their loaders.
 */
import fs from 'fs';
import path from 'path';
import { writeFileIfChanged } from '../files';
import { GENERATED_DIR } from '../paths';
import { APP_ENTRY, type SbpProfile } from '../sbp/config';
import type { SceneAnimGraphDef, SceneClipSetDef, SceneRigDef } from '../../src/_engine/schemas';

/** The generated JSON's file name, in every output folder */
export const GENERATED_APP_DATA_FILENAME = 'generatedAppData.json';
/** The generated loaders' file name, in every output folder */
export const GENERATED_APP_FNS_FILENAME = 'generatedAppFns.ts';
const GENERATED_INDEX_FILENAME = 'index.ts';
/** The app's generated data (`devTools/assetOutputsBuildPlugin.ts` reads its `__url`s) */
export const GENERATED_APP_DATA_FILE = path.join(GENERATED_DIR, GENERATED_APP_DATA_FILENAME);

/**
 * `index.ts`: the `appData` the app hands to `InitEngine`. The generator loaders only when a set
 * names one (p304 D3): an app without a procedural set carries no bytes of them.
 */
const formatIndexFile = (hasGenerators: boolean) => {
  const generators = hasGenerators ? ', textureSetGeneratorObjects' : '';
  return `// THIS IS AN AUTO-GENERATED FILE, DO NOT MODIFY!
import type { AppData } from 'aekasha';
import json from './${GENERATED_APP_DATA_FILENAME}';
import { postFxFileObjects, sceneFileObjects, tslMaterialFileObjects${generators} } from './${GENERATED_APP_FNS_FILENAME.replace(/\.ts$/, '')}';

/** The app's gathered data: \`InitEngine({ data: appData })\` hands it to the engine. */
export const appData: AppData = {
  json,
  sceneFiles: sceneFileObjects,
  tslMaterialFiles: tslMaterialFileObjects,
  postFxFiles: postFxFileObjects,${hasGenerators ? '\n  textureSetGeneratorFiles: textureSetGeneratorObjects,' : ''}
};
`;
};

/** The files the generated code loads on demand, each by id, as a path from `src/` */
export type GeneratedLoaders = {
  /** A scene's `sceneFile` */
  scenes: Record<string, string>;
  /** A material's `tslFile` */
  tslMaterials: Record<string, string>;
  /** A PostFX pass's `tslFile` */
  postFx: Record<string, string>;
  /** A procedural texture set's generator (`<id>.generator.ts`, p304 D3) */
  textureSetGenerators: Record<string, string>;
};

/** The generated data of one output folder: the JSON (the scenes, and in the app's development
 * data the asset registries) and its loaders */
export type GeneratedOutput = {
  json: { scenes: Record<string, unknown>; [section: string]: unknown };
  loaders: GeneratedLoaders;
};

/** A single-quoted TS string literal (the lint's quotes) of any text: a path or an id */
const toStringLiteral = (text: string) =>
  `'${JSON.stringify(text).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`;

/**
 * An id as an object key: bare when it's an identifier, else quoted (the schemas allow `-`, `.`, a
 * space or a leading digit, p619 §1.4 G4)
 */
const toKey = (id: string) => (/^[A-Za-z_$][\w$]*$/.test(id) ? id : toStringLiteral(id));

const formatLoaderObject = (name: string, loaders: Record<string, string>, prefix: string) => {
  const entries = Object.entries(loaders);
  if (!entries.length) return `export const ${name} = {};\n`;
  return `export const ${name} = {\n${entries
    .map(([id, file]) => `  ${toKey(id)}: () => import(${toStringLiteral(prefix + file)}),\n`)
    .join('')}};\n`;
};

/**
 * `generatedAppFns.ts`: a loader per scene, TSL material, PostFX pass and generator (only when
 * there's one), each an `import()` of its file (one chunk each in a build).
 * @param prefix the path from the output folder to `src/` (`../` for `src/generated/`)
 */
export const formatGeneratedAppFns = (loaders: GeneratedLoaders, prefix: string) => {
  const scenes = Object.entries(loaders.scenes);
  let header = `// THIS IS AN AUTO-GENERATED FILE, DO NOT MODIFY!\n// ALSO, DO NOT MODIFY THE '${GENERATED_APP_DATA_FILENAME}' FILE)!\n`;
  let sceneObject = 'export const sceneFileObjects = {};\n';
  if (scenes.length) {
    header += "import type { SceneData, ScenePrimitiveAssets } from 'aekasha';\n";
    sceneObject =
      'export const sceneFileObjects: {\n' +
      '  [sceneId: string]: (sceneData: {\n' +
      '    sceneData: SceneData;\n' +
      '    assets: ScenePrimitiveAssets;\n' +
      '  }) => Promise<void>;\n' +
      '} = {\n' +
      scenes
        .map(
          ([sceneId, file]) =>
            `  ${toKey(sceneId)}: async ({ sceneData, assets }) => {\n` +
            `    const module = await import(${toStringLiteral(prefix + file)});\n` +
            `    await (\n` +
            `      module as {\n` +
            `        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;\n` +
            `      }\n` +
            `    ).scene({ sceneData, assets });\n` +
            `  },\n`
        )
        .join('') +
      '};\n';
  }
  const generators = Object.keys(loaders.textureSetGenerators).length
    ? `\n${formatLoaderObject('textureSetGeneratorObjects', loaders.textureSetGenerators, prefix)}`
    : '';
  return `${header}\n${sceneObject}\n${formatLoaderObject('tslMaterialFileObjects', loaders.tslMaterials, prefix)}\n${formatLoaderObject('postFxFileObjects', loaders.postFx, prefix)}${generators}`;
};

/**
 * Writes an output folder's three files, each only when its content changed (atomically: Vite
 * never reads one half written).
 * @returns the files written
 */
export const writeGeneratedOutput = (dir: string, output: GeneratedOutput, srcDir: string) => {
  const prefix = `${path.relative(dir, srcDir).split(path.sep).join('/')}/`;
  const files: [string, string][] = [
    [GENERATED_APP_DATA_FILENAME, JSON.stringify(output.json, null, 2)],
    [GENERATED_APP_FNS_FILENAME, formatGeneratedAppFns(output.loaders, prefix)],
    [
      GENERATED_INDEX_FILENAME,
      formatIndexFile(Object.keys(output.loaders.textureSetGenerators).length > 0),
    ],
  ];
  return files
    .map(([name, content]) => [path.join(dir, name), content])
    .filter(([file, content]) => writeFileIfChanged(file, content))
    .map(([file]) => file);
};

/** The profiles that get their own data: every one but the template app's full-page build */
export const getEmbedProfiles = (profiles: readonly SbpProfile[]) =>
  profiles.filter((profile) => profile.entry !== APP_ENTRY);

/** The folder of an embed profile's data under the generated folder */
export const PROFILES_DIR_NAME = 'profiles';

/** The ids a scene lists in a section, resolved (`{ id }`) or not (a string) */
const listIds = (list: unknown) =>
  Array.isArray(list)
    ? list.flatMap((item: unknown) =>
        typeof item === 'string'
          ? [item]
          : item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string'
            ? [(item as { id: string }).id]
            : []
      )
    : [];

const pick = (record: Record<string, string>, ids: Set<string>) =>
  Object.fromEntries(Object.entries(record).filter(([id]) => ids.has(id)));

/** The animation tables' sections, each a scene's list of ids and the data's table by id */
const ANIMATION_TABLES = ['animGraphs', 'clipSets', 'rigs'] as const;

/** The gathered data's animation tables (p385 Phase 5) */
export type AnimationTables = {
  animGraphs?: Record<string, SceneAnimGraphDef>;
  clipSets?: Record<string, SceneClipSetDef>;
  rigs?: Record<string, SceneRigDef>;
};

/**
 * The animation tables of the data holding `scenes` (resolved by the scene pass): each graph, clip
 * set and rig a scene lists, once, from `tables` (the registries, or an app's tables for an embed
 * profile's). A scene's data lists the ids; the definitions are in the data once, however many
 * scenes use them (every scene's data is in the first download). A section no scene lists is left
 * out.
 * @internal
 * @param opts.prepare each definition as the data holds it (the registries': the animation pass's
 *   `toSceneData`)
 */
export const selectAnimationTables = (opts: {
  scenes: Record<string, unknown>;
  tables: AnimationTables;
  prepare?: <T extends SceneAnimGraphDef | SceneClipSetDef | SceneRigDef>(def: T) => T;
}): AnimationTables => {
  const result: Record<string, Record<string, unknown>> = {};
  for (const section of ANIMATION_TABLES) {
    const table = opts.tables[section];
    const ids = new Set(
      Object.values(opts.scenes).flatMap(
        (scene) => ((scene as Record<string, unknown>)[section] as string[] | undefined) ?? []
      )
    );
    if (!table || !ids.size) continue;
    const picked: Record<string, unknown> = {};
    for (const id of [...ids].sort()) {
      const def = table[id];
      if (def) picked[id] = opts.prepare ? opts.prepare(def) : def;
    }
    result[section] = picked;
  }
  return result as AnimationTables;
};

/**
 * An embed profile's data: its scenes (in the profile's order, so its first is
 * `mountAekasha`'s default `sceneId`), their scene files, and the TSL material and PostFX files
 * those scenes list and the generators their procedural sets name, the app's input maps, and the
 * animation graphs, clip sets and rigs its scenes list (`selectAnimationTables`). `{ scenes,
 * appInputMaps?, animGraphs?, clipSets?, rigs? }` in every mode, as a production build has it: the
 * dev registries are for the debugger's asset lists, which an embed doesn't have.
 * @param opts.app the app's output (the resolved scenes and every loader)
 * @param opts.debugSceneIds the scenes marked `isDebugScene` (a production build leaves them out)
 * @returns the output, or the problems (a scene that isn't in the data, a debug scene)
 */
export const selectProfileOutput = (opts: {
  profile: SbpProfile;
  app: GeneratedOutput;
  debugSceneIds: ReadonlySet<string>;
}): { output: GeneratedOutput; errors: string[] } => {
  const { profile, app } = opts;
  const errors: string[] = [];
  const scenes: Record<string, unknown> = {};
  for (const sceneId of profile.scenes ?? []) {
    if (opts.debugSceneIds.has(sceneId)) {
      errors.push(`profile ${profile.id}: scene ${sceneId} is a debug scene (isDebugScene)`);
    } else if (!(sceneId in app.json.scenes)) {
      errors.push(`profile ${profile.id}: no scene ${sceneId} in the gathered data`);
    } else {
      scenes[sceneId] = app.json.scenes[sceneId];
    }
  }
  const sceneData = Object.values(scenes) as {
    materials?: unknown;
    postFx?: unknown;
    textureSets?: { procedural?: { generator: string } }[];
    __streaming?: { assets?: { materials?: unknown } };
  }[];
  // A streaming scene's cell-only materials are in its manifest (p353 Phase 3)
  const materialIds = new Set(
    sceneData.flatMap((scene) => [
      ...listIds(scene.materials),
      ...listIds(scene.__streaming?.assets?.materials),
    ])
  );
  const postFxIds = new Set(sceneData.flatMap((scene) => listIds(scene.postFx)));
  const generatorIds = new Set(
    sceneData.flatMap((scene) =>
      (scene.textureSets ?? []).flatMap((set) => (set.procedural ? [set.procedural.generator] : []))
    )
  );
  // The app's input maps (p771 D2) are active in every scene, the profile's too
  const { appInputMaps } = app.json;
  return {
    output: {
      json: {
        scenes,
        ...(appInputMaps ? { appInputMaps } : {}),
        ...selectAnimationTables({ scenes, tables: app.json as AnimationTables }),
      },
      loaders: {
        scenes: pick(app.loaders.scenes, new Set(Object.keys(scenes))),
        tslMaterials: pick(app.loaders.tslMaterials, materialIds),
        postFx: pick(app.loaders.postFx, postFxIds),
        textureSetGenerators: pick(app.loaders.textureSetGenerators, generatorIds),
      },
    },
    errors,
  };
};

/** Removes the profile folders under `profilesDir` that no embed profile writes anymore, and the
 * folder itself once it's empty */
export const removeStaleProfileOutputs = (profilesDir: string, profileIds: readonly string[]) => {
  if (!fs.existsSync(profilesDir)) return [];
  const removed: string[] = [];
  for (const entry of fs.readdirSync(profilesDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || profileIds.includes(entry.name)) continue;
    fs.rmSync(path.join(profilesDir, entry.name), { recursive: true, force: true });
    removed.push(entry.name);
  }
  if (!fs.readdirSync(profilesDir).length) fs.rmdirSync(profilesDir);
  return removed;
};
