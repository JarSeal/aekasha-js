import { describe, expect, test } from 'vitest';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import {
  getClipSetImports,
  getDefaultSetup,
  getDraftedClipSet,
  getFittingClipSets,
  isSameSetup,
  parseSetups,
  resolveSetup,
} from './_dbg__SandboxData';

const animated = (id: string, bones: string[], clips: string[], vertexBytes: number) => ({
  id,
  fileName: `${id}.glb`,
  __vramBytes: { in: vertexBytes, out: 0 },
  __animation: {
    nodes: bones.map((name) => ({ name })),
    skins: [{ joints: bones.map((_, i) => i) }],
    clips: clips.map((name) => ({ name, duration: 1, frameRate: 30 })),
  },
});

/** Two models of one rig, a human's library and a horse with its own */
const DATA = {
  importedAssets: {
    hero: animated('hero', ['hips', 'foot'], [], 10),
    extra: animated('extra', ['hips', 'foot'], [], 10),
    horse: animated('horse', ['hoof'], ['Trot'], 10),
    moves: animated('moves', ['hips', 'foot'], ['Walk', 'Idle'], 0),
  },
  clipSets: {
    base: { importId: 'moves', clips: { walk: { clip: 'Walk', speed: 1 }, idle: 'Idle' } },
    own: { clips: { trot: 'Trot' } },
    ride: { importId: 'moves', clips: { trot: { clip: { importId: 'horse', name: 'Trot' } } } },
  },
  animGraphs: { locomotion: { id: 'locomotion' }, walker: { id: 'walker' } },
  characters: {
    capsule: {},
    gone: { visual: { mesh: 'hero' }, animation: { graph: 'nowhere', clipSets: ['base'] } },
    other: { visual: { mesh: 'rider' }, animation: { graph: 'walker', clipSets: ['base'] } },
    player: { visual: { mesh: 'hero' }, animation: { graph: 'locomotion', clipSets: ['base'] } },
  },
} as unknown as AnimationEditorData;

describe('the clip sets', () => {
  test("their imports: the set's, a clip's own, else the model's", () => {
    expect(getClipSetImports(DATA.clipSets!.base, 'hero')).toEqual(['moves']);
    expect(getClipSetImports(DATA.clipSets!.own, 'horse')).toEqual(['horse']);
    expect(getClipSetImports(DATA.clipSets!.ride, 'hero')).toEqual(['horse']);
  });

  test('those that fit a model have every clip in its own or a fitting library', () => {
    expect(getFittingClipSets(DATA, 'hero')).toEqual(['base']);
    expect(getFittingClipSets(DATA, 'horse')).toEqual(['own', 'ride']);
  });
});

describe('a model’s default', () => {
  test("is its first character's whose graph the project has", () => {
    expect(getDefaultSetup(DATA, 'hero')).toEqual({
      characterId: 'player',
      graph: 'locomotion',
      clipSets: ['base'],
    });
  });

  test('without a character, the first one whose clip sets fit its rig; else none', () => {
    expect(getDefaultSetup(DATA, 'extra')).toMatchObject({ characterId: 'other', graph: 'walker' });
    expect(getDefaultSetup(DATA, 'horse')).toBeNull();
  });

  test('is the same setup by its graph and its sets in order', () => {
    const setup = { graph: 'a', clipSets: ['x', 'y'] };
    expect(isSameSetup(setup, { graph: 'a', clipSets: ['x', 'y'] })).toBe(true);
    expect(isSameSetup(setup, { graph: 'a', clipSets: ['y', 'x'] })).toBe(false);
    expect(isSameSetup(setup, null)).toBe(false);
  });
});

describe('resolveSetup', () => {
  test("gives the definitions, the drafts over the sets, the data's own objects without", () => {
    const setup = { graph: 'locomotion', clipSets: ['base'] };
    const plain = resolveSetup(DATA, 'hero', setup, {});
    expect(plain).toEqual({
      graph: DATA.animGraphs!.locomotion,
      clipSets: [{ name: 'base', set: DATA.clipSets!.base }],
      importIds: ['moves'],
    });
    const drafts = { base: { 'moves/Walk': { speed: 2 } } };
    const drafted = resolveSetup(DATA, 'hero', setup, drafts);
    expect(drafted).toMatchObject({
      clipSets: [{ set: { clips: { walk: { clip: 'Walk', speed: 2 }, idle: 'Idle' } } }],
    });
    expect(DATA.clipSets!.base.clips.walk).toMatchObject({ speed: 1 });
    expect(getDraftedClipSet(DATA.clipSets!.base, undefined)).toBe(DATA.clipSets!.base);
  });

  test("says what the project's data lacks", () => {
    expect(resolveSetup(DATA, 'hero', { graph: 'x', clipSets: [] }, {})).toContain('"x"');
    const setup = { graph: 'locomotion', clipSets: ['base', 'y'] };
    expect(resolveSetup(DATA, 'hero', setup, {})).toContain('clip set "y"');
  });
});

test('a saved setup that does not read is left out', () => {
  expect(
    parseSetups({
      hero: { graph: 'a', clipSets: ['x', 'x'] },
      noGraph: { clipSets: [] },
      badSet: { graph: 'a', clipSets: [1] },
      noSets: { graph: 'a' },
    })
  ).toEqual({ hero: { graph: 'a', clipSets: ['x'] } });
  expect(parseSetups('x')).toEqual({});
});
