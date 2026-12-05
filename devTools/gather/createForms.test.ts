import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CreateFormDef, CreateValues } from 'aekasha/debug';
import type { DevIndexRow } from '../../src/_engine/debug/DevFilesProtocol';
import {
  addToSceneLists,
  buildCreateWrites,
  findIssueField,
  getCreateInitialValues,
  getCreatePath,
  getSceneAdditions,
  getShownFields,
  validateCreateFolder,
  validateCreateId,
} from '../../src/_engine/debug/create/_dbg__CreateFiles';
import { cameraCreateForm } from '../../src/_engine/kernel/camera/debug/_dbg__CameraCreateForm';
import { lightCreateForm } from '../../src/_engine/kernel/light/debug/_dbg__LightCreateForm';
import { fogCreateForm } from '../../src/_engine/features/fog/debug/_dbg__FogCreateForm';
import { skyBoxCreateForm } from '../../src/_engine/features/skybox/debug/_dbg__SkyBoxCreateForm';
import { postFxCreateForm } from '../../src/_engine/features/postfx/debug/_dbg__PostFxCreateForm';
import { textureCreateForm } from '../../src/_engine/kernel/assets/debug/_dbg__TextureCreateForm';
import { textureArrayCreateForm } from '../../src/_engine/kernel/assets/debug/_dbg__TextureArrayCreateForm';
import { materialCreateForm } from '../../src/_engine/kernel/assets/debug/_dbg__MaterialCreateForm';
import { geometryCreateForm } from '../../src/_engine/kernel/assets/debug/_dbg__GeometryCreateForm';
import { importedAssetCreateForm } from '../../src/_engine/kernel/assets/debug/_dbg__ImportedAssetCreateForm';
import { meshCreateForm } from '../../src/_engine/kernel/mesh/debug/_dbg__MeshCreateForm';
import { mergeMaterialCreateForm } from '../../src/_engine/features/merging/debug/_dbg__MergeMaterialCreateForm';
import { textureSetCreateForm } from '../../src/_engine/features/texturesets/debug/_dbg__TextureSetCreateForm';
import { fontCreateForm } from '../../src/_engine/features/text/debug/_dbg__FontCreateForm';
import { decalSetCreateForm } from '../../src/_engine/features/terrain/debug/_dbg__DecalSetCreateForm';
import { checkTemplateWrite } from '../devFiles/templates';
import { getCreatedFileLayoutError } from '../layout/layoutRules';
import { ROOT } from '../paths';
import { EngineSceneAssetSchema } from './engineSchemas';
import { GATHERED_SUFFIXES, validateGatheredJson } from './gatheredJson';

// p842 D3: the create forms are written by hand, so nothing at runtime keeps them in step with
// their schemas. This test runs every form's writes as the Create dialog builds them (its
// defaults, and each filled example) through the gather's validation, the layout rules and the
// dev server's template check, and an "Add to scene" through the scene schema.

/** A form's filled values: its dialog's id, folder and values over the defaults */
type CreateExample = { name: string; id?: string; folder?: string; values: CreateValues };

/** A descriptor module and its examples */
type CreateFormCase = { file: string; def: CreateFormDef; examples: CreateExample[] };

/**
 * Every create form's descriptor module (`_dbg__<Type>CreateForm.ts`, anywhere under `src/`),
 * with at least one filled example. A new form goes here, and on `engineImports.test.ts`' list:
 * the last test fails until it is.
 */
const CREATE_FORMS: CreateFormCase[] = [
  {
    file: 'src/_engine/kernel/camera/debug/_dbg__CameraCreateForm.ts',
    def: cameraCreateForm,
    examples: [
      {
        name: 'orthographic, in the cameras folder',
        id: 'overviewCamera',
        folder: 'src/app/cameras/',
        values: {
          type: 'ORTHOGRAPHIC',
          frustumSize: 40,
          near: 1,
          far: 500,
          position: { x: 0, y: 100, z: 0 },
          lookAt: { x: 0, y: 0, z: -1 },
        },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/light/debug/_dbg__LightCreateForm.ts',
    def: lightCreateForm as CreateFormDef,
    examples: [
      {
        name: 'hemisphere',
        values: { type: 'HEMISPHERE', color: '#bcd4ff', groundColor: '#3a2f22', intensity: 0.8 },
      },
      { name: 'point', values: { type: 'POINT', intensity: 40, distance: 20, castShadow: true } },
      {
        name: 'directional, in the lights folder',
        folder: 'src/app/lights/',
        values: { type: 'DIRECTIONAL', intensity: 3, castShadow: true },
      },
      {
        name: 'spot with a cookie',
        values: { type: 'SPOT', intensity: 100, angle: 30, penumbra: 0.3, map: 'someCookie' },
      },
    ],
  },
  {
    file: 'src/_engine/features/fog/debug/_dbg__FogCreateForm.ts',
    def: fogCreateForm as CreateFormDef,
    examples: [
      {
        name: 'linear, manual colour, the default',
        values: {
          mode: 'LINEAR',
          linearNear: 20,
          linearFar: 300,
          colorSource: 'MANUAL',
          color: '#aabbcc',
          isDefault: true,
        },
      },
      { name: 'exp2', values: { mode: 'EXP2', exp2Density: 0.01 } },
      {
        name: 'height, in the fogs folder',
        folder: 'src/app/fogs/',
        values: {
          mode: 'HEIGHT',
          heightDensity: 0.05,
          heightBaseHeight: -2,
          heightMaxOpacity: 0.8,
        },
      },
    ],
  },
  {
    file: 'src/_engine/features/skybox/debug/_dbg__SkyBoxCreateForm.ts',
    def: skyBoxCreateForm as CreateFormDef,
    examples: [
      {
        name: 'a colour, the default',
        values: { start: 'COLOR', color: '#203040', isDefault: true },
      },
      { name: 'the SPACE preset', values: { start: 'PRESET', preset: 'SPACE' } },
      {
        name: 'an equirect, in the toolkit',
        id: 'eveningSky',
        folder: 'src/toolkit/skyboxes/eveningSky/',
        values: { start: 'EQUIRECTANGULAR', textureId: 'eveningSkyHdr' },
      },
      { name: 'a cube texture', values: { start: 'CUBE_TEXTURE', textureId: 'desertDunes' } },
    ],
  },
  {
    file: 'src/_engine/features/postfx/debug/_dbg__PostFxCreateForm.ts',
    def: postFxCreateForm as CreateFormDef,
    examples: [
      {
        name: 'off, in the postFx folder',
        id: 'myVignette',
        folder: 'src/app/postFx/',
        values: { enabled: false },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/assets/debug/_dbg__TextureCreateForm.ts',
    def: textureCreateForm as CreateFormDef,
    examples: [
      {
        name: 'an albedo in the scene’s source folder',
        values: {
          fileName: 'src/app/scenes/createFormsTest/source/rock_albedo.png',
          slot: 'baseColor',
        },
      },
      {
        name: 'a normal map, UASTC, not flipped, in the toolkit',
        id: 'rockNormal',
        folder: 'src/toolkit/textures/rockNormal/',
        values: {
          fileName: 'src/toolkit/textures/rockNormal/source/rockNormal.png',
          slot: 'normal',
          colorSpace: '',
          codec: 'uastc',
          flipY: false,
          repeat: false,
        },
      },
      {
        name: 'data, not encoded, from src/public',
        folder: 'src/app/textures/',
        values: { fileName: '/textures/mask.png', slot: 'data', colorSpace: '', codec: 'none' },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/assets/debug/_dbg__TextureArrayCreateForm.ts',
    def: textureArrayCreateForm as CreateFormDef,
    examples: [
      {
        name: 'three albedo layers resized',
        values: { layers: ['grassA', 'grassB', 'grassC'], size: 512, slot: 'baseColor' },
      },
      {
        name: 'data layers at their own size',
        folder: 'src/app/textures/',
        values: { layers: ['maskA'], slot: 'data', colorSpace: '', repeat: false },
      },
    ],
  },
  {
    file: 'src/_engine/features/texturesets/debug/_dbg__TextureSetCreateForm.ts',
    def: textureSetCreateForm as CreateFormDef,
    examples: [
      {
        name: 'LITE textures',
        values: {
          category: 'SAND',
          source: 'PACKINGS',
          packing: 'LITE',
          albedoRough: 'sand02_albedoRough',
          normalHeight: 'sand02_normalHeight',
        },
      },
      {
        name: 'FULL textures in the toolkit',
        id: 'cliffs03',
        folder: 'src/toolkit/textures/cliffs03/',
        values: {
          category: 'CLIFF',
          tileWidth: 4,
          tileHeight: 4,
          heightScale: 0.2,
          packing: 'FULL',
          albedoHeight: 'cliffs03_albedoHeight',
          normal: 'cliffs03_normal',
          orm: 'cliffs03_orm',
        },
      },
      { name: 'MINIMAL', values: { packing: 'MINIMAL', albedoHeight: 'flat01_albedoHeight' } },
      {
        name: 'a generator, FULL',
        values: {
          source: 'PROCEDURAL',
          generator: 'sandRipples',
          seed: 7,
          size: 512,
          packing: 'FULL',
        },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/assets/debug/_dbg__MaterialCreateForm.ts',
    def: materialCreateForm as CreateFormDef,
    examples: [
      {
        name: 'standard with its maps, double-sided',
        values: {
          plainType: 'STANDARD',
          color: '#8a6a45',
          map: 'rockAlbedo',
          normalMap: 'rockNormal',
          roughness: 0.85,
          metalness: 0.1,
          roughnessMap: 'rockRough',
          side: '2',
        },
      },
      {
        name: 'basic, transparent (the lit maps left out)',
        folder: 'src/app/materials/',
        values: { plainType: 'BASIC', normalMap: 'ignored', roughness: 0.2, transparent: true },
      },
      {
        name: 'TSL, a new file',
        id: 'glowPanel',
        values: { family: 'TSL', nodeType: 'BASICNODEMATERIAL', color: '#ffaa00' },
      },
      {
        name: 'TSL, a new file over a texture set, in the toolkit',
        id: 'sandSurface',
        folder: 'src/toolkit/materials/sandSurface/',
        values: { family: 'TSL', surface: 'sand01' },
      },
      {
        name: 'TSL, an existing file with a surface',
        values: {
          family: 'TSL',
          tslSource: 'FILE',
          tslFile: 'src/app/scenes/createFormsTest/shared.tsl.ts',
          surface: 'sand01',
          side: '1',
        },
      },
    ],
  },
  {
    file: 'src/_engine/features/merging/debug/_dbg__MergeMaterialCreateForm.ts',
    def: mergeMaterialCreateForm as CreateFormDef,
    examples: [
      {
        name: 'four members, albedo and ORM at 512',
        values: {
          materials: ['ruinStone', 'ruinBrick', 'ruinMoss', 'ruinPlaster'],
          size: 512,
          normalMap: false,
        },
      },
      {
        name: 'two members with emissive, in the materials folder',
        folder: 'src/app/materials/',
        values: { materials: ['lampOn', 'lampOff'], emissiveMap: true },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/assets/debug/_dbg__GeometryCreateForm.ts',
    def: geometryCreateForm as CreateFormDef,
    examples: [
      {
        name: 'a sphere, in the geometries folder',
        folder: 'src/app/geometries/',
        values: { type: 'SPHERE', sphereRadius: 0.5, sphereWidthSegments: 48 },
      },
      {
        name: 'an open cylinder',
        values: { type: 'CYLINDER', cylinderRadiusTop: 0, cylinderOpenEnded: true },
      },
      { name: 'a capsule', values: { type: 'CAPSULE', capsuleRadius: 0.4, capsuleHeight: 1.2 } },
      { name: 'a cone', values: { type: 'CONE', coneRadialSegments: 6 } },
    ],
  },
  {
    file: 'src/_engine/kernel/mesh/debug/_dbg__MeshCreateForm.ts',
    def: meshCreateForm as CreateFormDef,
    examples: [
      {
        name: 'a geometry and a material the index has, placed',
        values: { geo: 'indexRock', mat: 'indexStone', position: { x: 2, y: 0, z: -1 } },
      },
      {
        name: 'an imported piece, no shadows, AUTO LOD, in the meshes folder',
        folder: 'src/app/meshes/',
        values: {
          geo: 'indexKit/Crate',
          mat: 'notIndexed',
          castShadow: false,
          receiveShadow: false,
          lod: 'AUTO',
        },
      },
      { name: 'merged AUTO', values: { geo: 'indexRock', mat: 'indexStone', merge: 'AUTO' } },
      {
        name: 'a batched group with LOD',
        values: {
          geo: 'indexRock',
          mat: 'indexStone',
          lod: 'AUTO',
          merge: 'GROUP',
          mergeGroup: 'rocks',
          mergeMode: 'BATCHED',
        },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/assets/debug/_dbg__ImportedAssetCreateForm.ts',
    def: importedAssetCreateForm as CreateFormDef,
    examples: [
      {
        name: 'a GLB in the scene’s source folder, its textures, a LOD chain',
        values: {
          fileName: 'src/app/scenes/createFormsTest/source/crate.glb',
          importTextures: true,
          lodChain: true,
        },
      },
      {
        name: 'one node by its path, Draco, in the importedAssets folder',
        folder: 'src/app/importedAssets/',
        values: {
          fileName: 'src/app/importedAssets/kit.glb',
          meshIndex: '2, 0',
          codec: 'draco',
        },
      },
      {
        name: 'a root child, from src/public',
        values: { fileName: '/debugger/assets/testModels/box01.glb', meshIndex: '1' },
      },
    ],
  },
  {
    file: 'src/_engine/features/text/debug/_dbg__FontCreateForm.ts',
    def: fontCreateForm as CreateFormDef,
    examples: [
      {
        name: 'a second JSON over a toolkit font, SDF, bigger, collecting',
        values: {
          fileName: 'src/toolkit/fonts/indexSans/IndexSans-Bold.woff',
          name: 'Index Sans Bold, large',
          type: 'SDF',
          size: 96,
          pxRange: 16,
          presets: ['ASCII', 'LATIN_1', 'PUNCTUATION'],
          collectFromScenes: true,
        },
      },
      {
        name: 'collecting only, in its own app folder',
        id: 'signFont',
        folder: 'src/app/fonts/signFont/',
        values: {
          fileName: 'src/app/fonts/signFont/Sign-Regular.ttf',
          presets: [],
          collectFromScenes: true,
        },
      },
    ],
  },
  {
    file: 'src/_engine/features/terrain/debug/_dbg__DecalSetCreateForm.ts',
    def: decalSetCreateForm as CreateFormDef,
    examples: [
      {
        name: 'an import’s decals in the toolkit’s ground material',
        values: { importedAsset: 'indexKit', material: 'decalsGround_blend' },
      },
      {
        name: 'drawn later, no shadows, beside its block',
        folder: 'src/app/terrainBlocks/indexBlock/',
        values: {
          importedAsset: 'indexBlock_decals',
          material: 'decalsStructure_cutout',
          renderOrder: 12,
          receiveShadow: false,
        },
      },
    ],
  },
];

/** The scene the forms are created in, as its JSON is before "Add to scene" */
const SCENE_ID = 'createFormsTest';
const SCENE_FOLDER = `src/app/scenes/${SCENE_ID}/`;
const SCENE_JSON = { id: SCENE_ID, sceneFile: `scenes/${SCENE_ID}/${SCENE_ID}.ts` };

/** The index the ids are checked against: none of the examples' ids may be in it */
const INDEX: DevIndexRow[] = [
  { type: 'camera', id: 'takenCamera', sourcePath: 'src/app/cameras/takenCamera.camera.json' },
  // A mesh's scene refs come from the index (p843 D3)
  { type: 'geometry', id: 'indexRock', sourcePath: 'src/app/geometries/indexRock.geometry.json' },
  { type: 'material', id: 'indexStone', sourcePath: 'src/app/materials/indexStone.material.json' },
  {
    type: 'importedAsset',
    id: 'indexKit',
    sourcePath: 'src/app/importedAssets/indexKit.importedAsset.json',
  },
  // A font's folder is a suggested one (p843 D4)
  { type: 'font', id: 'indexSans', sourcePath: 'src/toolkit/fonts/indexSans/indexSans.font.json' },
  // So is a terrain block's, for its decal sets
  {
    type: 'terrainBlock',
    id: 'indexBlock',
    sourcePath: 'src/app/terrainBlocks/indexBlock/indexBlock.terrainBlock.json',
  },
];

const SCENE_LISTS = new Set(Object.keys(EngineSceneAssetSchema.shape));

/** The gathered type of a JSON path, by its suffix */
const getGatheredType = (filePath: string) =>
  Object.entries(GATHERED_SUFFIXES).find(([, suffix]) => filePath.endsWith(suffix))?.[0];

const toList = (value: string | readonly string[]) =>
  typeof value === 'string' ? [value] : [...value];

type Issue = { path: string; message: string };

const describeIssues = (filePath: string, issues: Issue[]) =>
  issues.map((issue) => `${filePath}: ${issue.path || '(root)'}: ${issue.message}`);

const isEmptyValue = (value: unknown) =>
  value === '' || value === undefined || (Array.isArray(value) && !value.length);

/**
 * The issues the dialog would never send: a shown `required` field left empty is its own error
 * first (p843: a texture array's `layers`, a texture set's slots have no default the schema takes)
 */
const dropEmptyRequiredIssues = (def: CreateFormDef, values: CreateValues, issues: Issue[]) => {
  const shown = getShownFields(def.fields, values);
  const empty = new Set(shown.filter((field) => field.required && isEmptyValue(values[field.key])));
  return issues.filter((issue) => {
    const field = findIssueField(shown, issue.path);
    return !field || !empty.has(field);
  });
};

/**
 * What's wrong with a form's writes for an example (its defaults without one), as the dialog would
 * send them: each a line naming the file and the check.
 */
const checkCreateForm = (def: CreateFormDef, example?: CreateExample): string[] => {
  const problems: string[] = [];
  const base = { sceneId: SCENE_ID, sceneFolder: SCENE_FOLDER, index: INDEX, folder: '' };
  const id = example?.id ?? `${def.type.replace(/\W/g, '')}CreateFormsTest`;
  const folder = example?.folder ?? def.defaultFolder({ ...base, id });
  const ctx = { ...base, folder, id };

  const idError = validateCreateId(def, INDEX, id);
  if (idError) problems.push(`the id: ${idError}`);
  // The form's own folders; an example's is checked by its writes
  const suggested = [def.defaultFolder(ctx), ...(def.suggestedFolders?.(ctx) ?? [])];
  for (const one of suggested) {
    // A file there passes the layout rules, as the dry run checks a created one
    const folderError =
      validateCreateFolder(one) ?? getCreatedFileLayoutError(`${one}${id}${def.suffix}`);
    if (folderError) problems.push(`the folder ${one}: ${folderError}`);
  }
  if (def.schema && !fs.existsSync(path.join(ROOT, '.schemas', `${def.schema}.schema.json`))) {
    problems.push(`no .schemas/${def.schema}.schema.json`);
  }
  const type = getGatheredType(def.suffix);
  if (!type) problems.push(`the suffix ${def.suffix} isn't a gathered type's`);
  else if (!toList(def.idSpace).includes(type)) {
    problems.push(`the id space doesn't hold its own type, ${type}`);
  }

  const values = getCreateInitialValues(def, example?.values);
  let writes: ReturnType<typeof buildCreateWrites>;
  try {
    writes = buildCreateWrites(def, values, ctx);
  } catch (err) {
    return [...problems, `toFiles threw: ${(err as Error).message}`];
  }
  const jsonPath = getCreatePath(def, ctx);
  if (writes[0]?.path !== jsonPath || !('json' in writes[0])) {
    problems.push(`the first write isn't the JSON at ${jsonPath}`);
  }
  for (const write of writes) {
    const layoutError = getCreatedFileLayoutError(write.path);
    if (layoutError) problems.push(`${write.path}: ${layoutError}`);
    if ('json' in write) {
      const issues = validateGatheredJson(write.path, write.json) ?? [];
      problems.push(...describeIssues(write.path, dropEmptyRequiredIssues(def, values, issues)));
    } else if ('template' in write) {
      try {
        checkTemplateWrite(write.path, write.template, write.vars);
      } catch (err) {
        problems.push((err as Error).message);
      }
    } else {
      problems.push(`${write.path}: a create write is a JSON or a template`);
    }
  }

  if (def.sceneList) {
    const scenePath = `${SCENE_FOLDER}${SCENE_ID}.scene.json`;
    // The new id and the form's scene refs (p843 D3)
    const additions = getSceneAdditions(def, values, ctx);
    const unknown = additions.filter(({ list }) => !SCENE_LISTS.has(list));
    for (const { list } of unknown) problems.push(`the scene list ${list} isn't a scene JSON key`);
    if (!unknown.length) {
      const scene = addToSceneLists(SCENE_JSON, additions);
      problems.push(...describeIssues(scenePath, validateGatheredJson(scenePath, scene) ?? []));
    }
  }
  return problems;
};

/** A camera form as a descriptor module would have it: the harness's own check */
const SAMPLE: CreateFormDef = {
  type: 'sampleCamera',
  label: 'Sample camera',
  group: 'SCENE',
  idSpace: 'camera',
  suffix: '.camera.json',
  schema: 'camera',
  fields: [
    {
      key: 'type',
      jsonPath: 'camProps.type',
      kind: 'variant',
      label: 'Type',
      variants: {
        PERSPECTIVE: [{ key: 'fov', jsonPath: 'camProps.fov', kind: 'number', label: 'FOV' }],
        ORTHOGRAPHIC: [
          { key: 'frustumSize', jsonPath: 'camProps.frustumSize', kind: 'number', label: 'Size' },
        ],
      },
    },
    { key: 'position', jsonPath: 'camProps.position', kind: 'vector3', label: 'Position' },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/cameras/',
  suggestedFolders: () => ['src/app/cameras/'],
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.camera.json`,
      json: {
        camProps: {
          type: values.type,
          ...(values.type === 'PERSPECTIVE'
            ? { fov: values.fov }
            : { frustumSize: values.frustumSize }),
          position: values.position,
          appId: ctx.id,
        },
      },
    },
  ],
  sceneList: 'cameras',
};

describe('the create forms against their schemas (p842 D3)', () => {
  it.each(
    CREATE_FORMS.flatMap(({ def, examples }) => [
      { name: `${def.type}: defaults`, def, example: undefined },
      ...examples.map((example) => ({ name: `${def.type}: ${example.name}`, def, example })),
    ])
  )('$name', ({ def, example }) => {
    expect(checkCreateForm(def, example)).toEqual([]);
  });

  it('lists every descriptor module, each with a filled example', () => {
    const found = (fs.readdirSync(path.join(ROOT, 'src'), { recursive: true }) as string[])
      .map((file) => file.split(path.sep).join('/'))
      .filter((file) => /(^|\/)_dbg__\w+CreateForm\.ts$/.test(file))
      .map((file) => `src/${file}`)
      .sort();
    expect(CREATE_FORMS.map((form) => form.file).sort()).toEqual(found);
    expect(CREATE_FORMS.filter((form) => !form.examples.length).map((form) => form.file)).toEqual(
      []
    );
  });
});

describe('the forms’ check itself', () => {
  it('passes a form whose writes are valid, its defaults and an example', () => {
    expect(checkCreateForm(SAMPLE)).toEqual([]);
    expect(
      checkCreateForm(SAMPLE, {
        name: 'orthographic, in the cameras folder',
        id: 'overview',
        folder: 'src/app/cameras/',
        values: { type: 'ORTHOGRAPHIC', frustumSize: 20, position: { x: 0, y: 50, z: 0 } },
      })
    ).toEqual([]);
  });

  it('finds a JSON the schema refuses, a layout and a folder it can’t take', () => {
    const broken: CreateFormDef = {
      ...SAMPLE,
      toFiles: (_values, ctx) => [
        { path: `${ctx.folder}${ctx.id}.camera.json`, json: { camProps: { type: 'FISHEYE' } } },
      ],
    };
    expect(checkCreateForm(broken)[0]).toMatch(
      /^src\/app\/scenes\/createFormsTest\/sampleCameraCreateFormsTest\.camera\.json: camProps\.type: /
    );
    expect(
      checkCreateForm(SAMPLE, { name: 'no rule', folder: 'src/app/junk/', values: {} })
    ).toEqual([
      expect.stringMatching(
        /^src\/app\/junk\/sampleCameraCreateFormsTest\.camera\.json: no layout rule/
      ),
    ]);
    expect(checkCreateForm({ ...SAMPLE, suggestedFolders: () => ['src/public/x/'] })).toEqual([
      expect.stringMatching(/^the folder src\/public\/x\/: The folder must be under/),
    ]);
    expect(checkCreateForm({ ...SAMPLE, suggestedFolders: () => ['src/app/junk/'] })).toEqual([
      expect.stringMatching(/^the folder src\/app\/junk\/: no layout rule/),
    ]);
  });

  it('leaves out the issues of a required field left empty, which the dialog refuses first', () => {
    const withRequired: CreateFormDef = {
      ...SAMPLE,
      fields: [
        { key: 'kind', jsonPath: 'camProps.type', kind: 'text', label: 'Kind', required: true },
      ],
      toFiles: (values, ctx) => [
        { path: `${ctx.folder}${ctx.id}.camera.json`, json: { camProps: { type: values.kind } } },
      ],
    };
    expect(checkCreateForm(withRequired)).toEqual([]);
    expect(
      checkCreateForm(withRequired, { name: 'filled wrong', values: { kind: 'FISHEYE' } })[0]
    ).toMatch(/camProps\.type: /);
  });

  it('finds an id the index has, a type outside its id space, a missing schema', () => {
    expect(checkCreateForm(SAMPLE, { name: 'taken', id: 'takenCamera', values: {} })).toEqual([
      'the id: “takenCamera” is taken by src/app/cameras/takenCamera.camera.json',
    ]);
    expect(checkCreateForm({ ...SAMPLE, idSpace: 'light', schema: 'kamera' })).toEqual([
      'no .schemas/kamera.schema.json',
      "the id space doesn't hold its own type, camera",
    ]);
  });

  it('finds a template write the dev server refuses, and toFiles that throws', () => {
    const withTemplate: CreateFormDef = {
      ...SAMPLE,
      toFiles: (values, ctx) => [
        ...SAMPLE.toFiles(values, ctx),
        { path: `${ctx.folder}${ctx.id}.tsl.ts`, template: 'postFx', vars: { Other: 'x' } },
      ],
    };
    expect(checkCreateForm(withTemplate)).toEqual([expect.stringMatching(/Other/)]);
    const throwing: CreateFormDef = {
      ...SAMPLE,
      toFiles: () => {
        throw new Error('no type');
      },
    };
    expect(checkCreateForm(throwing)).toEqual(['toFiles threw: no type']);
  });

  it('finds a scene list the scene JSON doesn’t have', () => {
    expect(checkCreateForm({ ...SAMPLE, sceneList: 'camerass' })).toEqual([
      "the scene list camerass isn't a scene JSON key",
    ]);
  });
});
