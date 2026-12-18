import { beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({ recorded: [] as { label: string; payload: unknown }[] }));
vi.mock(import('../../../../debug/_dbg__UndoRedo'), async (importOriginal) => ({
  ...(await importOriginal()),
  _recordUndoRedoAction: (_type: string, label: string, payload: unknown) => {
    m.recorded.push({ label, payload });
  },
  _registerUndoRedoActionHandler: (() => undefined) as never,
}));

import type { ClipSetDef } from '../../graph/AnimGraphTypes';
import type { EditorClip } from './_dbg__AnimationEditorAssets';
import { createClipSetActions } from './_dbg__AnimationEditorClipSets';
import {
  editClipMetadata,
  getEditedMetadata,
  registerClipDraftEdits,
} from './_dbg__AnimationEditorDraft';
import type { MetadataEditing } from './_dbg__AnimationEditorMetadata';
import type { ClipDrafts } from './_dbg__ClipDraft';

const MARKERS = [
  { name: 'footL', time: 0 },
  { name: 'footR', time: 0.5 },
];
const BONE_NOTIFIES = [{ name: 'footL', time: 0, bone: 'foot_l' }];
const CLIP_SETS: Record<string, ClipSetDef> = {
  loco: {
    importId: 'moves',
    clips: {
      walk: {
        clip: 'Walk',
        markers: MARKERS,
        notifies: [{ name: 'footL', time: 0, bone: 'LEFT_FOOT' }],
      },
    },
  },
  // The events example's: its notifies name bones on purpose
  example: {
    importId: 'moves',
    clips: { walk: { clip: 'Walk', markers: MARKERS, notifies: BONE_NOTIFIES } },
  },
};
const WALK: EditorClip = {
  importId: 'moves',
  name: 'Walk',
  key: 'moves/Walk',
  duration: 1,
  frameRate: 30,
  speed: 1,
  clipSets: ['example', 'loco'],
  namingSets: ['example', 'loco'],
};

let drafts: ClipDrafts;
const actions = createClipSetActions({
  getData: () => ({ clipSets: CLIP_SETS }),
  getDrafts: () => drafts,
  getEditing: () =>
    ({ setId: 'loco', clip: WALK, values: getEditedMetadata('loco', WALK)! }) as MetadataEditing,
  getClip: () => WALK,
  openInClipSetTab: () => undefined,
});

beforeEach(() => {
  m.recorded.length = 0;
  drafts = {};
  registerClipDraftEdits({
    getDrafts: () => drafts,
    persist: () => undefined,
    getClipSets: () => CLIP_SETS,
    onChange: () => undefined,
  });
});

describe("the Clip tab's other sets", () => {
  test('only the kinds asked for are copied: a set’s other kinds stay as they are', () => {
    expect(actions.getOtherSetIds()).toEqual(['example']);
    expect(actions.getDifferences()).toEqual([{ setId: 'example', kinds: ['notifies'] }]);
    const moved = [MARKERS[0], { name: 'footR', time: 0.6 }];
    editClipMetadata({ setId: 'loco', clip: WALK, values: { markers: moved }, label: 'move' });
    expect(actions.getDraftedKinds()).toEqual(['markers']);
    expect(actions.copyToOthers([])).toEqual([]);
    expect(actions.copyToOthers(actions.getDraftedKinds())).toEqual(['example']);
    expect(drafts.example).toEqual({ 'moves/Walk': { markers: moved } });
    expect(getEditedMetadata('example', WALK)!.notifies).toEqual(BONE_NOTIFIES);
    expect(m.recorded.at(-1)!.label).toBe('Walk: copy to example');
    expect(actions.getDifferences()).toEqual([{ setId: 'example', kinds: ['notifies'] }]);
    // Asked for by hand: the notifies too
    expect(actions.copyToOthers(['markers', 'notifies'])).toEqual(['example']);
    expect(actions.getDifferences()).toEqual([]);
  });
});
