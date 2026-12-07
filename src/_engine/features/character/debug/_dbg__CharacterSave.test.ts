import { afterEach, describe, expect, it, vi } from 'vitest';

// The saved overrides and the generated data are this test's
const store = vi.hoisted(() => ({
  overrides: {} as Record<string, Record<string, Record<string, number | boolean>>>,
  cleared: [] as [string, string, readonly string[]][],
}));
vi.mock(import('./_dbg__CharacterConfigOverrides'), () => ({
  getAllSavedCharacterConfigs: () => structuredClone(store.overrides),
  clearSavedCharacterConfigKeys: (sceneId: string, charId: string, keys: readonly string[]) => {
    store.cleared.push([sceneId, charId, keys]);
  },
}));
const DYNAMIC = { kind: 'DYNAMIC_CHARACTER' };
vi.mock(import('../../../kernel/scene/Scene'), async (importOriginal) => ({
  ...(await importOriginal()),
  getGeneratedAppData: () =>
    ({
      scenes: {
        sceneA: {
          __sourcePath: 'src/app/scenes/sceneA/sceneA.scene.json',
          characters: [
            { id: 'runner', character: 'runnerAsset', controller: DYNAMIC },
            { id: 'inline', controller: DYNAMIC },
            { id: 'rover', character: 'roverAsset', controller: { kind: 'ROVER' } },
          ],
        },
      },
      characters: {
        runnerAsset: { __sourcePath: 'src/app/characters/runnerAsset.character.json' },
        roverAsset: { __sourcePath: 'src/app/characters/roverAsset.character.json' },
      },
    }) as never,
}));

import { _getSaveSources } from '../../../debug/SaveData';
import {
  CHARACTER_SAVE_SOURCE_ID,
  findCharacterSources,
  registerCharacterSaveSource,
} from './_dbg__CharacterSave';

const FILE = {
  $schema: '../../../.schemas/character.schema.json',
  id: 'runnerAsset',
  controller: { ...DYNAMIC, params: { config: { height: 1.6, radius: 0.5, maxVelocity: 4 } } },
  visual: { factory: 'beakedCapsule' },
  __saveData: {
    sceneA: [
      {
        name: 'Fast',
        controller: { ...DYNAMIC, params: { config: { jumpAmount: 6 } } },
        __meta: {},
      },
    ],
  },
};

let removeSource: (() => void) | null = null;
const getSource = () => {
  removeSource ??= registerCharacterSaveSource();
  return _getSaveSources().find((source) => source.id === CHARACTER_SAVE_SOURCE_ID)!;
};

afterEach(() => {
  removeSource?.();
  removeSource = null;
  store.overrides = {};
  store.cleared = [];
});

describe('the characters’ config save source (p846 D4)', () => {
  it('lists each scene’s tuned character with its asset’s file, or why it has none', () => {
    store.overrides = {
      sceneA: {
        runner: { airControl: 0.8 },
        inline: { jumpAmount: 7 },
        rover: { maxVelocity: 9 },
        gymPlayer: { maxVelocity: 9 },
      },
      gone: { runner: { airControl: 0.8 } },
    };
    const changes = getSource().collect();
    expect(
      changes.map(({ id, path, unsaveable, summary }) => ({ id, path, unsaveable, summary }))
    ).toEqual([
      {
        id: 'sceneA:runner',
        path: 'src/app/characters/runnerAsset.character.json',
        unsaveable: undefined,
        summary: ['controller.params.config.airControl'],
      },
      {
        id: 'sceneA:inline',
        path: null,
        unsaveable: 'inline in the scene JSON: give it a *.character.json (Copy changes)',
        summary: ['controller.params.config.jumpAmount'],
      },
      {
        id: 'sceneA:rover',
        path: null,
        unsaveable: 'its controller is ROVER, not DYNAMIC_CHARACTER',
        summary: ['controller.params.config.maxVelocity'],
      },
      {
        id: 'sceneA:gymPlayer',
        path: null,
        unsaveable: 'not in the scene JSON (made in code: Copy changes)',
        summary: ['controller.params.config.maxVelocity'],
      },
      {
        id: 'gone:runner',
        path: null,
        unsaveable: 'scene not found',
        summary: ['controller.params.config.airControl'],
      },
    ]);
  });

  it('lays the edits over the scene’s latest entry, without what the file has', () => {
    store.overrides = { sceneA: { runner: { airControl: 0.8, maxVelocity: 4 } } };
    const [change] = getSource().collect();
    expect(change.build({ json: structuredClone(FILE) })).toEqual({
      saveData: {
        sceneId: 'sceneA',
        entry: {
          name: 'Fast',
          controller: { ...DYNAMIC, params: { config: { jumpAmount: 6, airControl: 0.8 } } },
        },
      },
    });
  });

  it('writes nothing when the file has the edits already, and a controller of its own kind', () => {
    store.overrides = { sceneA: { runner: { maxVelocity: 4 } } };
    const [change] = getSource().collect();
    const { __saveData: _saveData, ...withoutEntries } = FILE;
    expect(change.build({ json: structuredClone(withoutEntries) })).toBeNull();
    // A latest entry of another kind: the edits start a controller of the resolved kind
    const other = {
      ...withoutEntries,
      __saveData: { sceneA: [{ controller: { kind: 'ROVER' } }] },
    };
    store.overrides = { sceneA: { runner: { airControl: 0.8 } } };
    const [next] = getSource().collect();
    expect(next.build({ json: other })).toEqual({
      saveData: {
        sceneId: 'sceneA',
        entry: { controller: { ...DYNAMIC, params: { config: { airControl: 0.8 } } } },
      },
    });
  });

  it('clears the keys it saved', () => {
    store.overrides = { sceneA: { runner: { airControl: 0.8, jumpAmount: 6 } } };
    const source = getSource();
    source.onSaved(source.collect());
    expect(store.cleared).toEqual([['sceneA', 'runner', ['airControl', 'jumpAmount']]]);
  });
});

describe('a character’s file links', () => {
  it('names its asset’s file and its scene entry, or the entry alone when inline', () => {
    expect(findCharacterSources('sceneA', 'runner')).toEqual({
      asset: { path: 'src/app/characters/runnerAsset.character.json' },
      entry: { path: 'src/app/scenes/sceneA/sceneA.scene.json', search: '"id": "runner"' },
    });
    expect(findCharacterSources('sceneA', 'inline')).toEqual({
      asset: null,
      entry: { path: 'src/app/scenes/sceneA/sceneA.scene.json', search: '"id": "inline"' },
    });
    expect(findCharacterSources('sceneA', 'gymPlayer')).toEqual({ asset: null, entry: null });
  });
});
