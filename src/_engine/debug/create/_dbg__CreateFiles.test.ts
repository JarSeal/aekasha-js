import { describe, expect, it } from 'vitest';
import type { CreateField, CreateFormDef } from '../CreateForms';
import type { DevIndexRow } from '../DevFilesProtocol';
import {
  addToSceneList,
  buildCreateWrites,
  findIssueField,
  getCreateInitialValues,
  getCreatePath,
  getJsonRelativePath,
  getSchemaRef,
  getShownFields,
  isCreateFieldShown,
  normalizeCreateFolder,
  validateCreateFolder,
  validateCreateId,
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

  it('appends an id to a scene JSON’s list, making the list when there’s none (D8)', () => {
    const json = { id: 'forest', cameras: ['a'], __saveData: { forest: [] } };
    expect(addToSceneList(json, 'cameras', 'b')).toEqual({ ...json, cameras: ['a', 'b'] });
    expect(json.cameras).toEqual(['a']);
    expect(addToSceneList({ id: 'forest' }, 'fogs', 'mist')).toEqual({
      id: 'forest',
      fogs: ['mist'],
    });
    expect(() => addToSceneList([], 'fogs', 'x')).toThrow('isn’t an object');
    expect(() => addToSceneList({ fogs: 'x' }, 'fogs', 'x')).toThrow('"fogs" isn’t a list');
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
});
