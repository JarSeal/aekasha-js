import { describe, expect, it } from 'vitest';
import type { CreateField, CreateFormDef, CreateSceneEntryFormDef } from '../CreateForms';
import type { DevIndexRow } from '../DevFilesProtocol';
import {
  addSceneEntry,
  addToSceneLists,
  buildCreateWrites,
  findIssueField,
  getCreateInitialValues,
  getCreatePath,
  getFieldOptions,
  getGeometrySceneRefs,
  getJsonRelativePath,
  getRecordIssueText,
  getSceneAdditions,
  getSceneEntryIds,
  getSceneEntryIssuePath,
  getSchemaRef,
  getShownFields,
  isCreateFieldShown,
  isSceneEntryForm,
  normalizeCreateFolder,
  parseJsonObjectText,
  validateCreateFolder,
  validateCreateId,
  validateJsonObjectText,
  validateSceneEntryId,
} from './_dbg__CreateFiles';

const FOV: CreateField = { key: 'fov', jsonPath: 'camProps.fov', kind: 'number', label: 'FOV' };
const NEAR_P: CreateField = { key: 'near', kind: 'number', label: 'Near', default: 0.1 };
const NEAR_O: CreateField = { key: 'near', kind: 'number', label: 'Near', default: 5 };
const SIZE: CreateField = { key: 'frustumSize', kind: 'number', label: 'Size', min: 2 };
const TYPE: CreateField = {
  key: 'type',
  jsonPath: 'camProps.type',
  kind: 'variant',
  label: 'Type',
  variants: { PERSPECTIVE: [FOV, NEAR_P], ORTHOGRAPHIC: [SIZE, NEAR_O] },
};
const POSITION: CreateField = { key: 'position', kind: 'vector3', label: 'Position' };
const LOOK: CreateField = {
  key: 'lookAt',
  kind: 'toggle',
  label: 'Look at',
  shownWhen: (values) => values.type === 'PERSPECTIVE',
};

const DEF: CreateFormDef = {
  type: 'camera',
  label: 'Camera',
  group: 'SCENE',
  idSpace: 'camera',
  suffix: '.camera.json',
  schema: 'camera',
  fields: [TYPE, POSITION, LOOK],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/cameras/',
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.camera.json`,
      json: { camProps: { type: values.type, fov: values.fov }, $schema: 'stale' },
    },
    { path: `${ctx.folder}${ctx.id}.tsl.ts`, template: 'postFx', vars: { TemplateId: ctx.id } },
  ],
};

const INDEX: DevIndexRow[] = [
  { type: 'camera', id: 'mainCamera', sourcePath: 'src/app/cameras/mainCamera.camera.json' },
  { type: 'light', id: 'sun', sourcePath: 'src/app/lights/sun.light.json' },
];

const ctx = (id: string, folder = 'src/app/scenes/forest/') => ({
  sceneId: 'forest',
  sceneFolder: 'src/app/scenes/forest/',
  index: INDEX,
  folder,
  id,
});

describe('the Create dialog without a page (p842 D2, D3)', () => {
  it('starts from the defaults: the kinds’, a shared key’s first field, copies, the preset over', () => {
    const values = getCreateInitialValues(DEF, { fov: 60, id: 'x', folder: 'y' });
    expect(values).toEqual({
      type: 'PERSPECTIVE',
      fov: 60,
      near: 0.1,
      frustumSize: 2,
      position: { x: 0, y: 0, z: 0 },
      lookAt: false,
    });
    // The kit writes an object in place: the form's own default stays
    const defaulted: CreateField = { ...POSITION, default: { x: 1, y: 2, z: 3 } };
    const def = { ...DEF, fields: [defaulted] };
    const first = getCreateInitialValues(def);
    (first.position as { x: number }).x = 9;
    expect(getCreateInitialValues(def).position).toEqual({ x: 1, y: 2, z: 3 });
    // p843 D4: a multiSelect starts empty, as a refList
    const presets: CreateField = { key: 'presets', kind: 'multiSelect', label: 'Presets' };
    expect(getCreateInitialValues({ ...DEF, fields: [presets] })).toEqual({ presets: [] });
  });

  it('shows a variant’s chosen fields, and `shownWhen` inside its variants', () => {
    const values = getCreateInitialValues(DEF);
    expect(getShownFields(DEF.fields, values).map((f) => f.label)).toEqual([
      'Type',
      'FOV',
      'Near',
      'Position',
      'Look at',
    ]);
    values.type = 'ORTHOGRAPHIC';
    expect(getShownFields(DEF.fields, values)).toEqual([TYPE, SIZE, NEAR_O, POSITION]);
    expect(isCreateFieldShown(FOV, values, [{ field: TYPE, choice: 'PERSPECTIVE' }])).toBe(false);
    // A variant hidden by its own `shownWhen` hides its choices' fields
    const hiddenType = { ...TYPE, shownWhen: () => false };
    values.type = 'PERSPECTIVE';
    expect(isCreateFieldShown(FOV, values, [{ field: hiddenType, choice: 'PERSPECTIVE' }])).toBe(
      false
    );
  });

  it('checks an id’s format and its id space', () => {
    expect(validateCreateId(DEF, INDEX, '')).toBe('Enter an id');
    expect(validateCreateId(DEF, INDEX, '1cam')).toMatch(/starts with a letter/);
    expect(validateCreateId(DEF, INDEX, 'my cam')).toMatch(/starts with a letter/);
    expect(validateCreateId(DEF, INDEX, 'mainCamera')).toBe(
      '“mainCamera” is taken by src/app/cameras/mainCamera.camera.json'
    );
    // Another type's id space
    expect(validateCreateId(DEF, INDEX, 'sun')).toBeNull();
    expect(validateCreateId({ ...DEF, idSpace: ['camera', 'light'] }, INDEX, 'sun')).toMatch(
      /taken/
    );
    expect(validateCreateId(DEF, INDEX, 'overview_cam-2')).toBeNull();
  });

  it('keeps a folder repo-relative and `/`-terminated, under the roots', () => {
    expect(normalizeCreateFolder(' ./src/app/cameras ')).toBe('src/app/cameras/');
    expect(normalizeCreateFolder('src\\app\\x\\')).toBe('src/app/x/');
    expect(normalizeCreateFolder('')).toBe('');
    expect(validateCreateFolder('')).toBe('Choose a folder');
    expect(validateCreateFolder('src/public/x')).toMatch(/under src\/app\/ or src\/toolkit\//);
    expect(validateCreateFolder('src/app//x')).toMatch(/empty or start with a dot/);
    expect(validateCreateFolder('src/app/.x')).toMatch(/empty or start with a dot/);
    expect(validateCreateFolder('src/app/my folder')).toMatch(/letters, digits/);
    expect(validateCreateFolder('src/toolkit/skyboxes/night')).toBeNull();
  });

  it('writes `$schema` first, relative to the file, and creates every file', () => {
    expect(getCreatePath(DEF, ctx('cam'))).toBe('src/app/scenes/forest/cam.camera.json');
    expect(getSchemaRef('src/app/cameras/cam.camera.json', 'camera')).toBe(
      '../../../.schemas/camera.schema.json'
    );
    const writes = buildCreateWrites(DEF, getCreateInitialValues(DEF), ctx('cam'));
    expect(writes).toEqual([
      {
        path: 'src/app/scenes/forest/cam.camera.json',
        json: {
          $schema: '../../../../.schemas/camera.schema.json',
          camProps: { type: 'PERSPECTIVE', fov: 0 },
        },
        expectedHash: null,
      },
      {
        path: 'src/app/scenes/forest/cam.tsl.ts',
        template: 'postFx',
        vars: { TemplateId: 'cam' },
        expectedHash: null,
      },
    ]);
    expect(Object.keys((writes[0] as { json: object }).json)[0]).toBe('$schema');
    // Without a schema: as `toFiles` made it
    const plain = buildCreateWrites({ ...DEF, schema: undefined }, {}, ctx('cam'));
    expect((plain[0] as { json: unknown }).json).toEqual({
      camProps: { type: undefined, fov: undefined },
      $schema: 'stale',
    });
  });

  it('finds a schema issue’s field by its JSON path, the longest prefix', () => {
    const fields = [TYPE, FOV, POSITION];
    expect(findIssueField(fields, 'camProps.fov')).toBe(FOV);
    expect(findIssueField(fields, 'camProps.type')).toBe(TYPE);
    expect(findIssueField(fields, 'position.x')).toBe(POSITION);
    // A key's prefix that isn't a whole segment
    expect(findIssueField(fields, 'positionOffset')).toBeNull();
    expect(findIssueField(fields, 'camProps')).toBeNull();
    expect(findIssueField(fields, '')).toBeNull();
  });

  it('appends the additions to a scene JSON’s lists, making a list when there’s none (D8)', () => {
    const json = { id: 'forest', cameras: ['a'], __saveData: { forest: [] } };
    expect(addToSceneLists(json, [{ list: 'cameras', id: 'b' }])).toEqual({
      ...json,
      cameras: ['a', 'b'],
    });
    expect(json.cameras).toEqual(['a']);
    expect(addToSceneLists({ id: 'forest' }, [{ list: 'fogs', id: 'mist' }])).toEqual({
      id: 'forest',
      fogs: ['mist'],
    });
    expect(() => addToSceneLists([], [{ list: 'fogs', id: 'x' }])).toThrow('isn’t an object');
    expect(() => addToSceneLists({ fogs: 'x' }, [{ list: 'fogs', id: 'x' }])).toThrow(
      '"fogs" isn’t a list'
    );
  });

  it('leaves out an id its list has already, by id or as an inline item’s (p843 D3)', () => {
    const json = { geometries: ['rock'], materials: [{ id: 'stone', type: 'STANDARD' }] };
    const additions = [
      { list: 'meshes', id: 'boulder' },
      { list: 'geometries', id: 'rock' },
      { list: 'materials', id: 'stone' },
      { list: 'materials', id: 'moss' },
    ];
    expect(addToSceneLists(json, additions)).toEqual({
      geometries: ['rock'],
      materials: [{ id: 'stone', type: 'STANDARD' }, 'moss'],
      meshes: ['boulder'],
    });
  });

  it('lists what "Add to scene" appends: the new id first, then the form’s refs (p843 D3)', () => {
    const ctx = { sceneId: 'forest', sceneFolder: null, index: [], folder: 'src/app/', id: 'a' };
    const mesh: CreateFormDef = {
      ...DEF,
      sceneList: 'meshes',
      sceneRefs: (values) => [
        { list: 'geometries', id: String(values.geo) },
        { list: 'materials', id: '' },
        { list: 'geometries', id: String(values.geo) },
      ],
    };
    expect(getSceneAdditions(mesh, { geo: 'rock' }, ctx)).toEqual([
      { list: 'meshes', id: 'a' },
      { list: 'geometries', id: 'rock' },
    ]);
    // Without a scene list there's nothing to add to
    expect(getSceneAdditions({ ...mesh, sceneList: undefined }, { geo: 'rock' }, ctx)).toEqual([]);
    // p846 D4: an entry form's are its refs alone (the entry is its own)
    const placed = {
      ...mesh,
      sceneList: undefined,
      sceneEntry: () => ({ list: 'characters', entry: { id: 'a' } }),
    };
    expect(getSceneAdditions(placed, { geo: 'rock' }, ctx)).toEqual([
      { list: 'geometries', id: 'rock' },
    ]);
  });

  it('names a file relative to the JSON’s folder, as an asset JSON does', () => {
    const folder = 'src/app/scenes/forest/';
    expect(getJsonRelativePath(folder, 'src/app/scenes/forest/rock.png')).toBe('./rock.png');
    expect(getJsonRelativePath(folder, 'src/app/scenes/forest/source/rock.png')).toBe(
      './source/rock.png'
    );
    expect(getJsonRelativePath(folder, 'src/app/textures/rock.png')).toBe(
      '../../textures/rock.png'
    );
    expect(getJsonRelativePath('src/app/scenes/forest', 'src/app/scenes/forest/a.png')).toBe(
      './a.png'
    );
    // A folder named like the file stays a folder of the path
    expect(getJsonRelativePath('src/app/a/', 'src/app/a')).toBe('../a');
  });

  it('reads a getter’s options on every call, and a variant’s keys without options (p843 D5)', () => {
    const ids = ['a'];
    const field: CreateField = {
      key: 'generator',
      kind: 'select',
      label: 'Generator',
      options: () => ids.map((id) => ({ value: id, label: id })),
    };
    expect(getCreateInitialValues({ ...DEF, fields: [field] }).generator).toBe('a');
    ids.unshift('b');
    expect(getFieldOptions(field).map((option) => option.value)).toEqual(['b', 'a']);
    expect(getFieldOptions(TYPE).map((option) => option.value)).toEqual([
      'PERSPECTIVE',
      'ORTHOGRAPHIC',
    ]);
  });

  it('starts a records field with `min` items of its item fields’ defaults, copies (p843 D5)', () => {
    const items: CreateField = {
      key: 'items',
      kind: 'records',
      label: 'Items',
      min: 2,
      itemFields: [
        { key: 'geometry', kind: 'ref', label: 'Geometry' },
        { key: 'weight', kind: 'number', label: 'Weight', default: 1 },
        { key: 'at', kind: 'vector3', label: 'At' },
      ],
    };
    const values = getCreateInitialValues({ ...DEF, fields: [items] });
    expect(values.items).toEqual([
      { geometry: '', weight: 1, at: { x: 0, y: 0, z: 0 } },
      { geometry: '', weight: 1, at: { x: 0, y: 0, z: 0 } },
    ]);
    const [first, second] = values.items as { at: object }[];
    expect(first.at).not.toBe(second.at);
    // A preset's items over a new item's values
    expect(
      getCreateInitialValues({ ...DEF, fields: [items] }, { items: [{ geometry: 'rock' }] }).items
    ).toEqual([{ geometry: 'rock', weight: 1, at: { x: 0, y: 0, z: 0 } }]);
    expect(
      getCreateInitialValues({ ...DEF, fields: [{ ...items, min: undefined }] }).items
    ).toEqual([]);
  });

  it('names the item a records issue is in, and its key (p843 D5)', () => {
    const items: CreateField = { key: 'items', kind: 'records', label: 'Items', itemLabel: 'Item' };
    expect(getRecordIssueText(items, 'items.1.geometry', 'Required')).toBe(
      'Item 2, geometry: Required'
    );
    expect(getRecordIssueText(items, 'items.0', 'Bad')).toBe('Item 1: Bad');
    expect(getRecordIssueText(items, 'items', 'Too few')).toBe('Too few');
    const parts: CreateField = {
      key: 'parts',
      jsonPath: 'geoProps.params.parts',
      kind: 'records',
      label: 'Parts',
    };
    expect(getRecordIssueText(parts, 'geoProps.params.parts.0.position.x', 'NaN')).toBe(
      'Parts 1, position.x: NaN'
    );
  });

  it('parses a params field’s JSON object, empty as none, and refuses anything else (p843 D5)', () => {
    expect(parseJsonObjectText('  ')).toBeNull();
    expect(parseJsonObjectText('{ "density": 0.6 }')).toEqual({ density: 0.6 });
    expect(() => parseJsonObjectText('[1]')).toThrow('not a JSON object');
    expect(validateJsonObjectText('')).toBeNull();
    expect(validateJsonObjectText('{ "a": 1 }')).toBeNull();
    expect(validateJsonObjectText('3')).toMatch(/^Not a JSON object: /);
    expect(validateJsonObjectText('{ a: 1 }')).toMatch(/^Not a JSON object: /);
  });

  it('lists a geometry id’s scene entry: its JSON, or an imported piece’s import (p843 D3)', () => {
    const index: DevIndexRow[] = [
      { type: 'geometry', id: 'rock', sourcePath: 'src/app/geometries/rock.geometry.json' },
      { type: 'importedAsset', id: 'kit', sourcePath: 'src/app/kit.importedAsset.json' },
    ];
    expect(getGeometrySceneRefs('rock', index)).toEqual([{ list: 'geometries', id: 'rock' }]);
    expect(getGeometrySceneRefs('kit/Pebble', index)).toEqual([
      { list: 'importedAssets', id: 'kit' },
    ]);
    expect(getGeometrySceneRefs('codeMade', index)).toEqual([]);
    expect(getGeometrySceneRefs('other/Pebble', index)).toEqual([]);
    expect(getGeometrySceneRefs('', index)).toEqual([]);
  });
});

// p845 D6
describe('a scene entry form’s logic', () => {
  const TRIGGER: CreateSceneEntryFormDef = {
    kind: 'SCENE_ENTRY',
    type: 'trigger',
    label: 'Trigger',
    group: 'PHYSICS',
    fields: [],
    entryList: 'physicsBodies',
    toEntry: (_values, ctx) => ({ id: ctx.id, colliders: [] }),
    // A mesh's app id is taken too
    takenIds: (scene) =>
      ((scene.meshes ?? []) as { props: { appId: string } }[]).map((mesh) => mesh.props.appId),
  };
  const SCENE = {
    physicsBodies: [{ id: 'wall' }, { name: 'no id' }],
    meshes: [{ props: { appId: 'crate' } }],
  };

  it('tells a scene entry form from a file form', () => {
    expect(isSceneEntryForm(TRIGGER)).toBe(true);
    expect(isSceneEntryForm(DEF)).toBe(false);
  });

  it('checks the id: its format, the list’s ids and the form’s taken ids', () => {
    expect(getSceneEntryIds(SCENE, 'physicsBodies')).toEqual(['wall']);
    expect(getSceneEntryIds(SCENE, 'joints')).toEqual([]);
    expect(validateSceneEntryId(TRIGGER, SCENE, 'gate')).toBeNull();
    expect(validateSceneEntryId(TRIGGER, SCENE, '')).toBe('Enter an id');
    expect(validateSceneEntryId(TRIGGER, SCENE, '1st')).toMatch(/^An id starts with a letter/);
    expect(validateSceneEntryId(TRIGGER, SCENE, 'wall')).toBe(
      '“wall” is taken by another of the scene’s physicsBodies'
    );
    expect(validateSceneEntryId(TRIGGER, SCENE, 'crate')).toBe(
      '“crate” is taken by an entity of the scene'
    );
    // No scene data: the format only
    expect(validateSceneEntryId(TRIGGER, undefined, 'wall')).toBeNull();
  });

  it('appends the entry to its list, made when missing, the rest as read', () => {
    const json = { id: 'forest', physicsBodies: [{ id: 'wall' }], __saveData: { other: [{}] } };
    expect(addSceneEntry(json, 'forest', 'physicsBodies', { id: 'gate' })).toEqual({
      json: { ...json, physicsBodies: [{ id: 'wall' }, { id: 'gate' }] },
      index: 1,
    });
    expect(addSceneEntry({ id: 'forest' }, 'forest', 'joints', { id: 'hinge' })).toEqual({
      json: { id: 'forest', joints: [{ id: 'hinge' }] },
      index: 0,
    });
  });

  it('refuses a JSON that isn’t an object, a key that isn’t a list, a save entry replacing it', () => {
    expect(() => addSceneEntry([], 'forest', 'joints', {})).toThrow('isn’t an object');
    expect(() => addSceneEntry({ joints: {} }, 'forest', 'joints', {})).toThrow(
      'the scene JSON’s "joints" isn’t a list'
    );
    const saved = { __saveData: { forest: [{ joints: [] }] } };
    expect(() => addSceneEntry(saved, 'forest', 'joints', {})).toThrow(
      'the scene’s latest save entry replaces its "joints": edit the JSON'
    );
    // Another scene's entry doesn't count
    expect(addSceneEntry(saved, 'desert', 'joints', {}).index).toBe(0);
  });

  it('finds a schema issue’s path inside the new entry', () => {
    expect(getSceneEntryIssuePath('physicsBodies', 2, 'physicsBodies.2.colliders.0.hx')).toBe(
      'colliders.0.hx'
    );
    expect(getSceneEntryIssuePath('physicsBodies', 2, 'physicsBodies.2')).toBe('');
    expect(getSceneEntryIssuePath('physicsBodies', 2, 'physicsBodies.1.id')).toBeNull();
    expect(getSceneEntryIssuePath('physicsBodies', 2, 'physicsBodies.20.id')).toBeNull();
    expect(getSceneEntryIssuePath('physicsBodies', 2, 'cameras.0')).toBeNull();
  });
});
