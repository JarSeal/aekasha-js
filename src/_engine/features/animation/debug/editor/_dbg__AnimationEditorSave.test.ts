import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { SaveSource } from '../../../../debug/SaveData';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import type { ClipDrafts } from './_dbg__ClipDraft';
import { type AssetDrafts, createAssetDrafts, setDraftValue } from './_dbg__AssetDraft';

const stubs = vi.hoisted(() => ({
  sources: [] as unknown[],
  files: {} as Record<string, { sha256: string; json: unknown }>,
  writes: [] as { path: string; expectedHash?: string | null; json?: unknown }[],
  cancel: false,
}));

vi.mock('../../../../debug/SaveData', () => ({
  registerSaveSource: (source: unknown) => {
    stubs.sources.push(source);
    return () => undefined;
  },
}));

vi.mock('../../../../debug/DevFiles', () => {
  class DevFilesError extends Error {
    constructor(
      readonly code: string,
      message: string
    ) {
      super(message);
    }
  }
  return {
    DevFilesError,
    readDevFile: async (path: string) => {
      const file = stubs.files[path];
      return file
        ? { path, sha256: file.sha256, bytes: 1, json: structuredClone(file.json) }
        : null;
    },
    writeDevFiles: async (writes: { path: string; expectedHash?: string | null }[]) => {
      if (stubs.cancel) throw new DevFilesError('CANCELLED', 'cancelled');
      stubs.writes.push(...writes);
      return {};
    },
  };
});

const {
  addClipToSetAsync,
  ANIM_GRAPH_SAVE_SOURCE_ID,
  CLIP_SET_SAVE_SOURCE_ID,
  getAssetSaveProblem,
  listClipSetTargets,
  registerAnimationSaveSources,
  RIG_SAVE_SOURCE_ID,
} = await import('./_dbg__AnimationEditorSave');

const PATH = 'src/toolkit/animations/moves/moves.clipSet.json';
const RIG_PATH = 'src/app/hero/hero.rig.json';
const GRAPH_PATH = 'src/app/animations/walk.animGraph.json';
const FILE = { importId: 'moves', clips: { walk: 'Walk', idle: { clip: 'Idle', speed: 1 } } };

/** The rig's and the graph's files as the development data has them: no $schema, the id written */
const RIG = { importedAsset: 'hero', roles: { HIPS: 'pelvis' }, id: 'heroRig' };
const GRAPH = {
  id: 'walk',
  facts: { speed: { type: 'NUMBER' } },
  layers: [{ name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] }],
};

const DATA: AnimationEditorData = {
  rigs: { heroRig: { ...RIG, __sourcePath: RIG_PATH } as never },
  animGraphs: { walk: { ...GRAPH, __sourcePath: GRAPH_PATH } as never },
  importedAssets: {
    hero: {
      __animation: {
        nodes: [
          { name: 'pelvis', index: 0, parent: -1 },
          { name: 'neck', index: 1, parent: 0 },
        ],
        clips: [],
      },
    } as never,
    moves: {
      __animation: {
        clips: [
          { name: 'Walk', duration: 1 },
          { name: 'Idle', duration: 2 },
          { name: 'Jog', duration: 0.8 },
        ],
      },
    } as never,
  },
  clipSets: {
    moves: { ...FILE, id: 'moves', __sourcePath: PATH } as never,
    loose: { clips: { wave: { importId: 'hero', name: 'Wave' } } },
    other: { importId: 'hero', clips: {}, __sourcePath: 'src/app/other.clipSet.json' } as never,
  },
};

/** The three sources over these drafts: rigs, clip sets, graphs */
const createSources = (drafts: ClipDrafts, assetDrafts = createAssetDrafts()) => {
  const persist = vi.fn();
  stubs.sources.length = 0;
  registerAnimationSaveSources({
    getDrafts: () => drafts,
    getAssetDrafts: () => assetDrafts,
    persist,
    getFileData: () => DATA,
  });
  const [rigs, clipSets, animGraphs] = stubs.sources as SaveSource[];
  return { rigs, clipSets, animGraphs, persist };
};
const createSource = (drafts: ClipDrafts, assetDrafts?: AssetDrafts) => {
  const { clipSets: source, persist } = createSources(drafts, assetDrafts);
  return { source, persist };
};

beforeEach(() => {
  stubs.files = { [PATH]: { sha256: 'abc', json: structuredClone(FILE) } };
  stubs.writes.length = 0;
  stubs.cancel = false;
});

describe("the clip sets' save source", () => {
  test('a global change per set with drafts, its file the drafts laid over it', () => {
    const drafts: ClipDrafts = {
      moves: { 'moves/Walk': { markers: [{ name: 'footL', time: 0.25 }] } },
      empty: {},
    };
    const { source, persist } = createSource(drafts);
    expect(source.id).toBe(CLIP_SET_SAVE_SOURCE_ID);
    const changes = source.collect();
    expect(changes).toHaveLength(1);
    const [change] = changes;
    expect(change).toMatchObject({
      id: 'moves',
      label: 'Clip set "moves"',
      scope: 'GLOBAL',
      path: PATH,
      summary: ['Walk: markers'],
    });
    expect(change.unsaveable).toBeUndefined();
    // The change holds the drafts of its collect: an edit after it isn't in its build
    drafts.moves['moves/Walk'] = { speed: 3 };
    expect(change.build({ json: structuredClone(FILE) })).toEqual({
      json: {
        importId: 'moves',
        clips: {
          walk: { clip: 'Walk', markers: [{ name: 'footL', time: 0.25 }] },
          idle: { clip: 'Idle', speed: 1 },
        },
      },
    });
    // Nothing to change: no write
    const saved = {
      ...FILE,
      clips: { ...FILE.clips, walk: { clip: 'Walk', markers: [{ name: 'footL', time: 0.25 }] } },
    };
    expect(change.build({ json: saved })).toBe(null);
    source.onSaved(changes);
    expect(drafts).toEqual({ empty: {} });
    expect(persist).toHaveBeenCalledOnce();
  });

  test('not saveable: without a file, naming none of the clips, or what the gather refuses', () => {
    const { source } = createSource({
      gone: { 'moves/Walk': { speed: 1 } },
      loose: { 'hero/Wave': { speed: 1 } },
      other: { 'moves/Walk': { speed: 1 } },
      moves: {
        'moves/Walk': {
          markers: [1.5, 2, 3, 4].map((time) => ({ name: 'footL', time })),
        },
      },
    });
    const reasons = Object.fromEntries(
      source.collect().map(({ id, unsaveable }) => [id, unsaveable])
    );
    expect(reasons).toEqual({
      gone: 'no file has the id',
      loose: 'its file isn’t known',
      other: 'the set names none of the edited clips',
      moves:
        'clips.walk.markers.0: 1.5 s is past the end of "Walk" (1 s); ' +
        'clips.walk.markers.1: 2 s is past the end of "Walk" (1 s); ' +
        'clips.walk.markers.2: 3 s is past the end of "Walk" (1 s); and 1 more',
    });
    createSource({ moves: { 'moves/Idle': { speed: 0 } } });
    expect(getAssetSaveProblem('clipSets', 'moves')).toMatch(/^clips\.idle\.speed/);
    createSource({ moves: {} });
    expect(getAssetSaveProblem('clipSets', 'moves')).toBe(null);
  });

  test("a file changed meanwhile: built on the file's JSON, refused when it can't be", () => {
    const { source } = createSource({ moves: { 'moves/Walk': { speed: 2 } } });
    const [change] = source.collect();
    const changed = { importId: 'moves', clips: { walkies: 'Walk', jog: 'Jog' } };
    expect(change.build({ json: changed })).toEqual({
      json: { importId: 'moves', clips: { walkies: { clip: 'Walk', speed: 2 }, jog: 'Jog' } },
    });
    expect(change.build({ json: { importId: 'moves', clips: { jog: 'Jog' } } })).toBe(null);
    const late = createSource({
      moves: { 'moves/Jog': { speed: 2, markers: [{ name: 'a', time: 0.9 }] } },
    });
    const [lateChange] = late.source.collect();
    expect(() => lateChange.build({ json: changed })).toThrow(/past the end of "Jog"/);
  });
});

/** A document draft of one value at a path */
const draftOf = (
  type: 'rigs' | 'clipSets' | 'animGraphs',
  id: string,
  file: object,
  path: (string | number)[],
  value: unknown
) => {
  const drafts = createAssetDrafts();
  setDraftValue(drafts, type, id, file as never, path, value);
  return drafts;
};

describe("the documents' save sources", () => {
  test("a rig's draft written whole, in the file's order, over a file still its base", () => {
    const assetDrafts = draftOf('rigs', 'heroRig', RIG, ['roles', 'NECK'], 'neck');
    const { rigs, animGraphs, clipSets, persist } = createSources({}, assetDrafts);
    expect([rigs.id, clipSets.id, animGraphs.id]).toEqual([
      RIG_SAVE_SOURCE_ID,
      CLIP_SET_SAVE_SOURCE_ID,
      ANIM_GRAPH_SAVE_SOURCE_ID,
    ]);
    expect(clipSets.collect()).toEqual([]);
    const [change] = rigs.collect();
    expect(change).toMatchObject({
      id: 'heroRig',
      label: 'Rig "heroRig"',
      scope: 'GLOBAL',
      path: RIG_PATH,
      summary: ['roles.NECK'],
    });
    expect(change.unsaveable).toBeUndefined();
    const file = {
      $schema: '../rig.schema.json',
      roles: { HIPS: 'pelvis' },
      importedAsset: 'hero',
    };
    expect(JSON.stringify(change.build({ json: file }))).toBe(
      JSON.stringify({
        json: {
          $schema: '../rig.schema.json',
          roles: { HIPS: 'pelvis', NECK: 'neck' },
          importedAsset: 'hero',
        },
      })
    );
    // A file changed by hand since the draft began: refused, never merged
    expect(() => change.build({ json: { ...file, roles: {} } })).toThrow(
      `${RIG_PATH} changed since the edit began: discard the draft or copy what you need`
    );
    rigs.onSaved([change]);
    expect(assetDrafts.rigs).toEqual({});
    expect(persist).toHaveBeenCalledOnce();
  });

  test('not saveable: what the gather refuses, or a file that changed since the draft began', () => {
    const assetDrafts = draftOf('rigs', 'heroRig', RIG, ['roles', 'HEAD'], 'head');
    setDraftValue(assetDrafts, 'animGraphs', 'walk', GRAPH, ['layers', 0, 'entry'], 'run');
    // Began over a file that had no slots: it has two now
    const set = { ...FILE, id: 'moves' };
    assetDrafts.clipSets.moves = { base: { ...set, clips: {} }, json: set };
    assetDrafts.animGraphs.gone = { base: {}, json: {} };
    const { rigs, animGraphs, clipSets } = createSources({}, assetDrafts);
    const reasons = Object.fromEntries(
      [rigs, clipSets, animGraphs].flatMap((source) =>
        source.collect().map(({ id, unsaveable }) => [id, unsaveable])
      )
    );
    expect(reasons).toEqual({
      heroRig: 'roles.HEAD: the import "hero" has no bone "head"',
      moves: `${PATH} changed since the edit began: discard the draft or copy what you need`,
      walk: expect.stringMatching(/^layers\[0\]\.entry: /),
      gone: 'no file has the id',
    });
    expect(getAssetSaveProblem('rigs', 'heroRig')).toBe(reasons.heroRig);
    expect(getAssetSaveProblem('rigs', 'other')).toBe(null);
  });

  test("a clip set's document with its clips' metadata drafts over it, one change", () => {
    const assetDrafts = draftOf(
      'clipSets',
      'moves',
      { ...FILE, id: 'moves' },
      ['clips', 'jog'],
      'Jog'
    );
    const drafts: ClipDrafts = { moves: { 'moves/Walk': { speed: 2 } } };
    const { clipSets } = createSources(drafts, assetDrafts);
    const [change] = clipSets.collect();
    expect(change.unsaveable).toBeUndefined();
    expect(change.summary).toEqual(['clips.jog', 'Walk: speed']);
    expect(change.build({ json: structuredClone(FILE) })).toEqual({
      json: {
        importId: 'moves',
        clips: { walk: { clip: 'Walk', speed: 2 }, idle: FILE.clips.idle, jog: 'Jog' },
      },
    });
    // A slot of a clip its import lacks, as the gather would refuse it
    setDraftValue(
      assetDrafts,
      'clipSets',
      'moves',
      { ...FILE, id: 'moves' },
      ['clips', 'jog'],
      'Sprint'
    );
    expect(getAssetSaveProblem('clipSets', 'moves')).toBe(
      'clips.jog: the import "moves" has no clip "Sprint"'
    );
    clipSets.onSaved([change]);
    expect(drafts).toEqual({});
    expect(assetDrafts.clipSets).toEqual({});
  });
});

describe('a clip added to a set', () => {
  test("the sets with a file, the clip's import's first", () => {
    expect(listClipSetTargets(DATA, { importId: 'hero', name: 'Wave' })).toEqual([
      { value: 'other', label: 'other' },
      { value: 'moves', label: 'moves (of moves)' },
    ]);
  });

  test("written over the file's hash, or why not", async () => {
    const jog = { importId: 'moves', name: 'Jog' };
    expect(await addClipToSetAsync(DATA, 'moves', 'jog', jog)).toBe(null);
    expect(stubs.writes).toEqual([
      { path: PATH, expectedHash: 'abc', json: { ...FILE, clips: { ...FILE.clips, jog: 'Jog' } } },
    ]);
    expect(await addClipToSetAsync(DATA, 'moves', 'walk', jog)).toMatch(/has a slot/);
    expect(
      await addClipToSetAsync(DATA, 'moves', 'gone', { importId: 'moves', name: 'Gone' })
    ).toBe('clips.gone: the import has no clip "Gone"');
    expect(await addClipToSetAsync(DATA, 'loose', 'jog', jog)).toBe(
      'The clip set "loose" has no file'
    );
    expect(await addClipToSetAsync(DATA, 'other', 'jog', jog)).toBe(
      "src/app/other.clipSet.json isn't there"
    );
    stubs.cancel = true;
    expect(await addClipToSetAsync(DATA, 'moves', 'jog', jog)).toBe('Cancelled: nothing written');
    expect(stubs.writes).toHaveLength(1);
  });
});
