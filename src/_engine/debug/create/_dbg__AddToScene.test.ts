import { describe, expect, it } from 'vitest';
import type { CreateFormDef } from '../CreateForms';
import type { DevIndexRow } from '../DevFilesProtocol';
import {
  applySceneIdLists,
  getFormSceneLists,
  getInlineItemId,
  getShownSceneIdLists,
  readSceneIdList,
  validateSceneIdList,
} from './_dbg__AddToScene';

// p844 D3: "Add to scene"'s logic. The lists against the scene schema are the forms' test's
// (`devTools/gather/createForms.test.ts`).

const SCENE = {
  $schema: '../../../../.schemas/scene.schema.json',
  id: 'forest',
  sceneFile: './scenes/forest/forest.ts',
  cameras: ['mainCam', { camProps: { type: 'PERSPECTIVE', appId: 'inlineCam' } }],
  lights: [{ lightProps: { type: 'AMBIENT' }, entityOpts: { appId: 'fill' } }],
  meshes: [{ props: { appId: 'ground', geo: 'box', mat: 'grass' } }, 'tree'],
  textures: ['bark'],
  fogs: [],
  __saveData: { forest: [{ textures: ['moss'] }] },
};

const form = (suffix: string) => ({ suffix }) as CreateFormDef;

describe('a scene list’s ids and inline items', () => {
  it('names an inline item by its id or its app id, null without one', () => {
    expect(getInlineItemId({ id: 'sky' })).toBe('sky');
    expect(getInlineItemId(SCENE.cameras[1])).toBe('inlineCam');
    expect(getInlineItemId(SCENE.lights[0])).toBe('fill');
    expect(getInlineItemId(SCENE.meshes[0])).toBe('ground');
    expect(getInlineItemId({ props: {} })).toBeNull();
    expect(getInlineItemId('id')).toBeNull();
  });

  it('reads a list’s ids and its inline items apart, an absent list empty', () => {
    expect(readSceneIdList(SCENE, 'cameras')).toEqual({ ids: ['mainCam'], inline: ['inlineCam'] });
    expect(readSceneIdList(SCENE, 'meshes')).toEqual({ ids: ['tree'], inline: ['ground'] });
    expect(readSceneIdList(SCENE, 'scatters')).toEqual({ ids: [], inline: [] });
  });

  it('refuses an id the scene has inline in the list', () => {
    expect(validateSceneIdList(['mainCam', 'inlineCam'], ['inlineCam'])).toBe(
      '“inlineCam” is inline in the scene already'
    );
    expect(validateSceneIdList(['mainCam'], ['inlineCam', null])).toBeNull();
  });
});

describe('the lists a dialog shows', () => {
  const index: DevIndexRow[] = [
    { type: 'texture', id: 'bark', sourcePath: 'src/app/textures/bark.texture.json' },
    { type: 'fog', id: 'mist', sourcePath: 'src/app/fogs/mist.fog.json' },
    // A source-only texture names no list's type
    { type: 'texture', id: 'src', sourcePath: 'x', sourceOnly: true },
  ];

  it('are the lists with items in the scene or ids in the index, in order', () => {
    const lists = getShownSceneIdLists(SCENE, index).map(({ list }) => list);
    expect(lists).toEqual(['cameras', 'lights', 'fogs', 'textures', 'meshes']);
  });

  it('are only the asked ones', () => {
    const lists = getShownSceneIdLists(SCENE, index, ['fogs', 'scatters']);
    expect(lists.map(({ list }) => list)).toEqual(['fogs']);
  });

  it('a tab’s forms ask for their file types’ lists', () => {
    const defs = [form('.texture.json'), form('.textureArray.json'), form('.textureSet.json')];
    expect(getFormSceneLists(defs)).toEqual(['textures', 'textureSets']);
    expect(getFormSceneLists([form('.scene.json')])).toEqual([]);
  });
});

describe('the scene JSON with the lists changed', () => {
  it('keeps the inline items and the ids still chosen in place, appends the new ones', () => {
    const next = applySceneIdLists(SCENE, {
      cameras: ['overview'],
      meshes: ['tree', 'rock', 'rock'],
      textures: ['moss', 'bark'],
    });
    expect(next.cameras).toEqual([SCENE.cameras[1], 'overview']);
    expect(next.meshes).toEqual([SCENE.meshes[0], 'tree', 'rock']);
    expect(next.textures).toEqual(['bark', 'moss']);
    // The rest as it was read
    expect(next.__saveData).toBe(SCENE.__saveData);
    expect(Object.keys(next)).toEqual(Object.keys(SCENE));
  });

  it('removes a list emptied, leaves an empty one and the lists not named alone', () => {
    const next = applySceneIdLists(SCENE, { textures: [], fogs: [], scatters: [] });
    expect('textures' in next).toBe(false);
    expect(next.fogs).toEqual([]);
    expect('scatters' in next).toBe(false);
    expect(next.lights).toBe(SCENE.lights);
  });

  it('adds a list the JSON hasn’t, before its save data', () => {
    const next = applySceneIdLists(SCENE, { scatters: ['pebbles'] });
    expect(next.scatters).toEqual(['pebbles']);
    expect(Object.keys(next).slice(-2)).toEqual(['scatters', '__saveData']);
    const { __saveData: _, ...withoutSaveData } = SCENE;
    expect(Object.keys(applySceneIdLists(withoutSaveData, { scatters: ['x'] })).at(-1)).toBe(
      'scatters'
    );
  });
});
