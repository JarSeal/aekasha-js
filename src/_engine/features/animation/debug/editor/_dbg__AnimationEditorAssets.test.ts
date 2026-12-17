import { describe, expect, test } from 'vitest';
import {
  type AnimationEditorData,
  CHARACTER_MATERIAL,
  findMatchingClip,
  formatClipFigures,
  getAnimationModels,
  getClipGroups,
  getDefaultModel,
  getFirstOwnClip,
  getLibraryFit,
  getMaterialOptions,
  getModelEntries,
  getModelMaterial,
  getModelRig,
  findEditorModel,
  isSkeletonOnly,
  NEUTRAL_MATERIAL,
} from './_dbg__AnimationEditorAssets';

const asset = (id: string, clips: string[] | null, vertexBytes = 100) => ({
  id,
  fileName: `./${id}.glb`,
  __vramBytes: { in: vertexBytes, out: vertexBytes },
  ...(clips ? { __animation: { clips: clips.map((name) => ({ name })) } } : {}),
});

/** An import with a skin of `bones`, its clips 1 s long */
const rigged = (id: string, bones: string[], clips: string[], vertexBytes = 100) => ({
  ...asset(id, null, vertexBytes),
  debugData: { name: `The ${id}` },
  __animation: {
    nodes: ['Armature', ...bones].map((name) => ({ name })),
    skins: [{ joints: bones.map((_, i) => i + 1) }],
    clips: clips.map((name) => ({ name, duration: 1 })),
  },
});

const DATA = {
  importedAssets: {
    crate: asset('crate', null),
    library: asset('library', ['Walk', 'Run'], 0),
    mannequin: asset('mannequin', []),
    horse: asset('horse', ['Gallop']),
  },
  materials: {
    skin: { id: 'skin', type: 'STANDARD', params: {}, __sourcePath: 'src/app/skin.material.json' },
  },
  characters: {
    capsule: { visual: {} },
    ghost: { visual: { mesh: 'mannequin', material: 'missing' } },
    runner: { visual: { mesh: 'mannequin', material: 'skin' } },
  },
} as unknown as AnimationEditorData;

describe("the animation editor's models", () => {
  test('are the animated imports that draw something: no clip library, no plain import', () => {
    expect(getAnimationModels(DATA).map(({ id }) => id)).toEqual(['mannequin', 'horse']);
    expect(getAnimationModels({})).toEqual([]);
  });

  test('an import whose sizes are unknown counts as one', () => {
    const { __vramBytes: _bytes, ...unknown } = asset('robot', []);
    const data = { importedAssets: { robot: unknown } } as unknown as AnimationEditorData;
    expect(getAnimationModels(data)).toHaveLength(1);
  });

  test('the first with clips of its own is shown first, else the first', () => {
    const models = getAnimationModels(DATA);
    expect(getDefaultModel(models)?.id).toBe('horse');
    expect(getDefaultModel(models.slice(0, 1))?.id).toBe('mannequin');
    expect(getDefaultModel([])).toBeUndefined();
  });

  test("a model's material is the first character's that has one, without the gather's fields", () => {
    expect(getModelMaterial(DATA, 'mannequin')).toEqual({
      id: 'skin',
      type: 'STANDARD',
      params: {},
    });
    expect(getModelMaterial(DATA, 'horse')).toBeNull();
  });
});

const BONES = ['hips', 'spine', 'head', 'handL', 'handR'];
const RIGS = {
  importedAssets: {
    hero: rigged('hero', BONES, []),
    // One bone short of the library's: 0.8
    robot: rigged('robot', BONES.slice(0, 4), ['Boot', 'Walk']),
    horse: rigged('horse', ['spine', 'tail'], ['Gallop']),
    moves: rigged('moves', BONES, ['Walk', 'Run'], 0),
    extras: rigged('extras', BONES, ['Wave'], 0),
    fish: rigged('fish', ['fin', 'gill'], ['Swim'], 0),
  },
  clipSets: {
    locomotion: {
      importId: 'moves',
      clips: {
        idle: 'Run',
        walk: { clip: 'Walk', markers: [{ name: 'footL', time: 0 }] },
        greet: {
          variants: [{ clip: { clip: { importId: 'extras', name: 'Wave' }, speed: 0 } }],
        },
      },
    },
    own: { clips: { gallop: { clip: 'Gallop', contacts: [] } } },
    bare: { importId: 'moves', clips: { walk: { clip: 'Walk' } } },
  },
} as unknown as AnimationEditorData;

const { hero, robot, horse, moves, fish } = RIGS.importedAssets!;

describe("a model's clips", () => {
  test("are its own, then each library's whose bones it has (0.8 of them)", () => {
    expect(getLibraryFit(moves, hero)).toBe(1);
    expect(getLibraryFit(moves, robot)).toBe(0.8);
    expect(getLibraryFit(moves, horse)).toBe(0.2);
    const list = (id: string) =>
      getClipGroups(RIGS, id).map(({ title, clips }) => [title, clips.map(({ name }) => name)]);
    expect(list('hero')).toEqual([
      ['The moves', ['Walk', 'Run']],
      ['The extras', ['Wave']],
    ]);
    expect(list('robot')[0]).toEqual(['Own clips', ['Boot', 'Walk']]);
    expect(list('robot')).toHaveLength(3);
    expect(list('horse')).toEqual([['Own clips', ['Gallop']]]);
    expect(list('missing')).toEqual([]);
  });

  test('name the clip sets that hold metadata of them, not those that only play them', () => {
    const sets = (id: string) =>
      Object.fromEntries(
        getClipGroups(RIGS, id).flatMap(({ clips }) => clips.map((c) => [c.key, c.clipSets]))
      );
    expect(sets('hero')).toEqual({
      'moves/Walk': ['locomotion'],
      'moves/Run': [],
      'extras/Wave': ['locomotion'],
    });
    // Without an importId a set's clips are the model's own
    expect(sets('horse')).toEqual({ 'horse/Gallop': ['own'] });
    // Those naming them, with metadata or not: where the editor edits it
    const naming = Object.fromEntries(
      getClipGroups(RIGS, 'hero').flatMap(({ clips }) => clips.map((c) => [c.key, c.namingSets]))
    );
    expect(naming).toEqual({
      'moves/Walk': ['locomotion', 'bare'],
      'moves/Run': ['locomotion'],
      'extras/Wave': ['locomotion'],
    });
  });

  test('a clip is kept over a model switch: the same one, else the first of its name', () => {
    const find = (id: string, importId: string, name: string) =>
      findMatchingClip(getClipGroups(RIGS, id), { importId, name })?.key;
    expect(find('robot', 'moves', 'Walk')).toBe('moves/Walk');
    expect(find('robot', 'other', 'Walk')).toBe('robot/Walk');
    expect(find('horse', 'moves', 'Walk')).toBeUndefined();
  });

  test("the first one is the model's own, never a library's", () => {
    expect(getFirstOwnClip(getClipGroups(RIGS, 'robot'), 'robot')?.name).toBe('Boot');
    expect(getFirstOwnClip(getClipGroups(RIGS, 'hero'), 'hero')).toBeNull();
  });

  test('read their length, and their speed when the root travels', () => {
    const clip = {
      importId: 'a',
      name: 'b',
      key: 'a/b',
      duration: 1.3333,
      frameRate: 30,
      clipSets: [],
      namingSets: [],
    };
    expect(formatClipFigures({ ...clip, speed: 1.011 })).toBe('1.33 s · 1.01 m/s');
    expect(formatClipFigures({ ...clip, speed: 0.001 })).toBe('1.33 s');
  });
});

test('the cards are the models with their clip counts, and a library no model fits, as its skeleton', () => {
  const entries = getModelEntries(RIGS);
  expect(entries.map(({ id, badges }) => [id, badges?.[0].label])).toEqual([
    ['hero', '3 clips'],
    ['robot', '5 clips'],
    ['horse', '1 clip'],
    [fish.id, '1 clip'],
  ]);
  expect(entries.map(({ badges }) => badges?.[1]?.label)).toEqual([
    undefined,
    undefined,
    undefined,
    'skeleton',
  ]);
  expect(findEditorModel(RIGS, 'fish')).toBe(fish);
  expect(isSkeletonOnly(fish)).toBe(true);
  expect(isSkeletonOnly(hero)).toBe(false);
  // Its clips are listed under the models that fit it
  expect(findEditorModel(RIGS, 'moves')).toBeUndefined();
  expect(getClipGroups(RIGS, 'fish').map(({ title }) => title)).toEqual(['Own clips']);
  expect(entries[0]).toMatchObject({ name: 'The hero', initials: 'TH' });
});

test("a model's rig is the JSON naming its import", () => {
  const rig = { id: 'heroRig', importedAsset: 'hero', roles: { HIPS: 'hips' } };
  const data = { ...RIGS, rigs: { heroRig: rig } } as unknown as AnimationEditorData;
  expect(getModelRig(data, 'hero')).toBe(rig);
  expect(getModelRig(data, 'horse')).toBeUndefined();
  expect(getModelRig(RIGS, 'hero')).toBeUndefined();
});

describe('the material choices', () => {
  const data = {
    ...DATA,
    materials: {
      ...DATA.materials,
      gold: { id: 'gold', type: 'PHYSICAL', params: {}, debugData: { name: 'Gold' } },
      wire: { id: 'wire', type: 'LINEBASIC', params: {} },
      ground: {
        id: 'ground',
        type: 'STANDARDNODEMATERIAL',
        inputs: { layers: { textureSetArray: ['sand01'] } },
      },
    },
  } as unknown as AnimationEditorData;

  test("are the character's, a neutral one and the project's mesh materials by name", () => {
    expect(getMaterialOptions(data, 'mannequin')).toEqual([
      { label: 'The character’s (skin)', value: CHARACTER_MATERIAL },
      { label: 'Neutral', value: NEUTRAL_MATERIAL },
      { label: 'Gold', value: 'gold' },
      { label: 'skin', value: 'skin' },
    ]);
    expect(getMaterialOptions(data, 'horse')[0].label).toBe('Default (neutral)');
  });

  test("give the model's material; one that's gone is the default", () => {
    expect(getModelMaterial(data, 'mannequin', 'gold')?.id).toBe('gold');
    expect(getModelMaterial(data, 'horse', 'gold')?.id).toBe('gold');
    expect(getModelMaterial(data, 'mannequin', NEUTRAL_MATERIAL)).toBeNull();
    expect(getModelMaterial(data, 'mannequin', 'gone')?.id).toBe('skin');
  });
});
