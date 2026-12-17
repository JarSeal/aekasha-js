import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { SaveSource } from '../../../../debug/SaveData';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import type { ClipDrafts } from './_dbg__ClipDraft';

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
  CLIP_SET_SAVE_SOURCE_ID,
  getClipSetSaveProblem,
  listClipSetTargets,
  registerClipSetSaveSource,
} = await import('./_dbg__AnimationEditorSave');

const PATH = 'src/toolkit/animations/moves/moves.clipSet.json';
const FILE = { importId: 'moves', clips: { walk: 'Walk', idle: { clip: 'Idle', speed: 1 } } };

const DATA: AnimationEditorData = {
  importedAssets: {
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
    moves: { ...FILE, __sourcePath: PATH } as never,
    loose: { clips: { wave: { importId: 'hero', name: 'Wave' } } },
    other: { importId: 'hero', clips: {}, __sourcePath: 'src/app/other.clipSet.json' } as never,
  },
};

const createSource = (drafts: ClipDrafts) => {
  const persist = vi.fn();
  stubs.sources.length = 0;
  registerClipSetSaveSource({ getDrafts: () => drafts, persist, getData: () => DATA });
  return { source: stubs.sources[0] as SaveSource, persist };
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
      gone: 'no *.clipSet.json has the id',
      loose: 'its file isn’t known',
      other: 'the set names none of the edited clips',
      moves:
        'clips.walk.markers.0: 1.5 s is past the end of "Walk" (1 s); ' +
        'clips.walk.markers.1: 2 s is past the end of "Walk" (1 s); ' +
        'clips.walk.markers.2: 3 s is past the end of "Walk" (1 s); and 1 more',
    });
    expect(getClipSetSaveProblem(DATA, 'moves', { moves: { 'moves/Idle': { speed: 0 } } })).toMatch(
      /^clips\.idle\.speed/
    );
    expect(getClipSetSaveProblem(DATA, 'moves', { moves: {} })).toBe(null);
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
