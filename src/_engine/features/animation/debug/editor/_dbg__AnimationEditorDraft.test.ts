import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({
  recorded: [] as { type: string; label: string; payload: unknown; coalesceKey?: string }[],
  handlers: new Map<string, { undo: (p: unknown) => void; redo: (p: unknown) => void }>(),
}));
vi.mock(import('../../../../debug/_dbg__UndoRedo'), async (importOriginal) => ({
  ...(await importOriginal()),
  _recordUndoRedoAction: (type: string, label: string, payload: unknown) => {
    m.recorded.push({ type, label, payload });
  },
  _recordOrCoalesceUndoRedoAction: ((
    type: string,
    label: string,
    payload: { prev: unknown; next: unknown },
    coalesceKey: string
  ) => {
    const top = m.recorded.at(-1);
    if (top?.coalesceKey === coalesceKey) {
      top.payload = { ...(top.payload as object), next: payload.next };
      return;
    }
    m.recorded.push({ type, label, payload, coalesceKey });
  }) as never,
  _registerUndoRedoActionHandler: ((type: string, handler: never) => {
    m.handlers.set(type, handler);
  }) as never,
}));

import type { ClipSetDef } from '../../graph/AnimGraphTypes';
import {
  editClipMetadata,
  getEditedMetadata,
  hasClipDraft,
  registerClipDraftEdits,
  UNDO_SET_METADATA,
} from './_dbg__AnimationEditorDraft';
import type { ClipDrafts } from './_dbg__ClipDraft';

const FILE_MARKERS = [
  { name: 'footL', time: 0 },
  { name: 'footR', time: 0.5 },
];
const CLIP_SETS: Record<string, ClipSetDef> = {
  loco: {
    importId: 'moves',
    clips: {
      idle: 'Idle',
      walk: {
        clip: 'Walk',
        markers: FILE_MARKERS,
        speed: 1.2,
      },
    },
  },
  // Bare names are the instance's own import's
  own: { clips: { wave: 'Wave' } },
};
const WALK = { importId: 'moves', name: 'Walk' };

let drafts: ClipDrafts;
const persist = vi.fn();
const onChange = vi.fn();
const register = () =>
  registerClipDraftEdits({
    getDrafts: () => drafts,
    persist,
    getClipSets: () => CLIP_SETS,
    onChange,
  });
const undo = () => m.handlers.get(UNDO_SET_METADATA)!.undo(m.recorded.at(-1)!.payload);
const redo = () => m.handlers.get(UNDO_SET_METADATA)!.redo(m.recorded.at(-1)!.payload);

beforeEach(() => {
  m.recorded.length = 0;
  m.handlers.clear();
  drafts = {};
  persist.mockClear();
  onChange.mockClear();
  register();
});

describe("the editor's metadata edits", () => {
  test('an edit goes into the draft, one undo entry with the whole value before and after', () => {
    const moved = [{ name: 'footL', time: 0.1 }, FILE_MARKERS[1]];
    expect(
      editClipMetadata({
        setId: 'loco',
        clip: WALK,
        kind: 'markers',
        value: moved,
        label: 'move footL',
      })
    ).toBe(true);
    expect(drafts).toEqual({ loco: { 'moves/Walk': { markers: moved } } });
    expect(hasClipDraft('loco', WALK)).toBe(true);
    expect(getEditedMetadata('loco', WALK)!.markers).toBe(moved);
    expect(m.recorded).toEqual([
      {
        type: UNDO_SET_METADATA,
        label: 'Walk: move footL',
        payload: {
          setId: 'loco',
          clip: WALK,
          kind: 'markers',
          prev: FILE_MARKERS,
          next: moved,
        },
      },
    ]);
    expect(persist).toHaveBeenCalled();
    expect(onChange).toHaveBeenLastCalledWith('loco', WALK, false);
    // Undone: the file's again, so no draft; redone: the draft back
    undo();
    expect(drafts).toEqual({});
    expect(onChange).toHaveBeenLastCalledWith('loco', WALK, true);
    redo();
    expect(drafts).toEqual({ loco: { 'moves/Walk': { markers: moved } } });
  });

  test("a gesture's value before it, a field's drag merged, the same value not recorded", () => {
    // The timeline shows its drag itself: the last step gives the value from before it
    editClipMetadata({
      setId: 'loco',
      clip: WALK,
      kind: 'speed',
      value: 1.5,
      prev: 1.2,
      label: 'speed',
    });
    expect((m.recorded[0].payload as { prev: number }).prev).toBe(1.2);
    for (const value of [1.6, 1.7]) {
      editClipMetadata({
        setId: 'loco',
        clip: WALK,
        kind: 'speed',
        value,
        label: 'speed',
        coalesceKey: 'speed',
      });
    }
    expect(m.recorded).toHaveLength(2);
    expect(m.recorded[1].payload).toMatchObject({ prev: 1.5, next: 1.7 });
    expect(m.recorded[1].coalesceKey).toBe('loco/moves/Walk/speed/speed');
    editClipMetadata({ setId: 'loco', clip: WALK, kind: 'speed', value: 1.7, label: 'speed' });
    expect(m.recorded).toHaveLength(2);
    // Taken away: null
    editClipMetadata({ setId: 'loco', clip: WALK, kind: 'speed', value: null, label: 'no speed' });
    expect(drafts.loco['moves/Walk']).toEqual({ speed: null });
    expect(getEditedMetadata('loco', WALK)!.speed).toBe(null);
  });

  test("a clip named without metadata takes some; one the set doesn't name, none", () => {
    const idle = { importId: 'moves', name: 'Idle' };
    expect(getEditedMetadata('loco', idle)).toEqual({
      markers: [],
      notifies: [],
      contacts: [],
      speed: null,
    });
    expect(
      editClipMetadata({ setId: 'loco', clip: idle, kind: 'speed', value: 0, label: 's' })
    ).toBe(true);
    // A bare name in a set without an import is the clip's own import's
    const wave = { importId: 'hero', name: 'Wave' };
    expect(getEditedMetadata('own', wave)).not.toBe(null);
    const run = { importId: 'moves', name: 'Run' };
    expect(getEditedMetadata('loco', run)).toBe(null);
    expect(
      editClipMetadata({ setId: 'loco', clip: run, kind: 'speed', value: 1, label: 's' })
    ).toBe(false);
    expect(
      editClipMetadata({ setId: 'gone', clip: WALK, kind: 'speed', value: 1, label: 's' })
    ).toBe(false);
    expect(m.recorded).toHaveLength(1);
  });

  test("an undo whose set no longer names the clip fails, so the history's pointer stays", () => {
    expect(() =>
      m.handlers.get(UNDO_SET_METADATA)!.undo({
        setId: 'loco',
        clip: { importId: 'moves', name: 'Run' },
        kind: 'speed',
        prev: 1,
        next: 2,
      })
    ).toThrow(/isn't in the clip set "loco"/);
  });

  test('the registration drops what the files now hold, and keeps what they lack', () => {
    drafts = {
      loco: { 'moves/Walk': { speed: 1.2, markers: [] } },
      gone: { 'moves/Walk': { speed: 3 } },
    };
    register();
    expect(drafts).toEqual({
      loco: { 'moves/Walk': { markers: [] } },
      gone: { 'moves/Walk': { speed: 3 } },
    });
    expect(persist).toHaveBeenCalledTimes(1);
    // Nothing to drop: nothing written
    register();
    expect(persist).toHaveBeenCalledTimes(1);
  });
});
