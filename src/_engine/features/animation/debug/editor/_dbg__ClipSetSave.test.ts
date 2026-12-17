import { describe, expect, test } from 'vitest';
import { EMPTY_METADATA } from './_dbg__ClipDraft';
import {
  addClipSetSlot,
  applyClipSetDrafts,
  getClipSetSaveErrors,
  getSlotNameError,
  getSyncWarnings,
  listMetadataDifferences,
} from './_dbg__ClipSetSave';

const SET = {
  $schema: '../../.schemas/clipSet.schema.json',
  importId: 'moves',
  clips: {
    walk: {
      clip: 'Walk',
      markers: [{ name: 'footL', time: 0 }],
      notifies: [{ name: 'footL', time: 0, minWeight: 0.5, bone: 'LEFT_FOOT' }],
    },
    walkAgain: 'Walk',
    idle: 'Idle',
    hits: { variants: [{ clip: 'Walk', weight: 2 }, { clip: { importId: 'other', name: 'Hit' } }] },
    run: { clip: { importId: 'moves', name: 'Run' }, speed: 5 },
  },
};

const DURATIONS: Record<string, number> = { 'moves/Walk': 1, 'moves/Idle': 2, 'moves/Run': 0.8 };
const getDuration = (importId: string, name: string) => DURATIONS[`${importId}/${name}`];

describe("the drafts laid over a clip set's JSON", () => {
  test('every slot and variant naming a clip, to the ms, the schema’s key order', () => {
    const before = structuredClone(SET);
    const { json, clips, missing } = applyClipSetDrafts(SET, {
      'moves/Walk': {
        markers: [
          { name: 'footL', time: 0 },
          { time: 2 / 3, name: 'footR' },
        ],
        // A lane's notify: its fields in another order
        notifies: [{ bone: 'RIGHT_FOOT', minWeight: 0.5, time: 2 / 3, name: 'footR' }],
        contacts: [{ foot: 'LEFT_FOOT', start: 0, end: 17 / 30 }],
        speed: 1.23456,
      },
      'moves/Gone': { speed: 1 },
    });
    const walk = {
      clip: 'Walk',
      markers: [
        { name: 'footL', time: 0 },
        { name: 'footR', time: 0.667 },
      ],
      notifies: [{ name: 'footR', time: 0.667, minWeight: 0.5, bone: 'RIGHT_FOOT' }],
      speed: 1.235,
      contacts: [{ foot: 'LEFT_FOOT', start: 0, end: 0.567 }],
    };
    expect(json.clips).toEqual({
      walk,
      walkAgain: walk,
      idle: 'Idle',
      hits: { variants: [{ clip: walk, weight: 2 }, { clip: { importId: 'other', name: 'Hit' } }] },
      run: SET.clips.run,
    });
    expect(Object.keys((json.clips as { walk: object }).walk)).toEqual([
      'clip',
      'markers',
      'notifies',
      'speed',
      'contacts',
    ]);
    expect(json.$schema).toBe(SET.$schema);
    expect(clips).toEqual([
      { key: 'moves/Walk', kinds: ['markers', 'notifies', 'contacts', 'speed'] },
    ]);
    expect(missing).toEqual(['moves/Gone']);
    expect(SET).toEqual(before);
  });

  test('kinds taken away: a clip left with none is its reference again', () => {
    const { json } = applyClipSetDrafts(SET, {
      'moves/Walk': { markers: [], notifies: [] },
      'moves/Run': { speed: null },
    });
    const clips = json.clips as Record<string, unknown>;
    expect(clips.walk).toBe('Walk');
    expect(clips.run).toEqual({ importId: 'moves', name: 'Run' });
  });

  test("a bare name in a set without an import: the drafted clip of that name's", () => {
    const { json, clips } = applyClipSetDrafts(
      { clips: { wave: 'Wave' } },
      { 'hero/Wave': { speed: 1 } }
    );
    expect(json.clips).toEqual({ wave: { clip: 'Wave', speed: 1 } });
    expect(clips).toEqual([{ key: 'hero/Wave', kinds: ['speed'] }]);
  });
});

describe("the save's checks", () => {
  test('the schema, the clip in its import and each time within it, for the edited clips', () => {
    expect(getClipSetSaveErrors(SET, ['moves/Walk'], getDuration)).toEqual([]);
    const late = applyClipSetDrafts(SET, {
      'moves/Walk': { markers: [{ name: 'footR', time: 1.2 }] },
    }).json;
    expect(getClipSetSaveErrors(late, ['moves/Walk'], getDuration)).toEqual([
      'clips.walk.markers.0: 1.2 s is past the end of "Walk" (1 s)',
      'clips.walkAgain.markers.0: 1.2 s is past the end of "Walk" (1 s)',
      'clips.hits.variants.0.clip.markers.0: 1.2 s is past the end of "Walk" (1 s)',
    ]);
    // Within the gather's ms of slack; another clip isn't checked
    const edge = applyClipSetDrafts(SET, {
      'moves/Walk': { contacts: [{ foot: 'L', start: 0.9, end: 1.0005 }] },
    }).json;
    expect(getClipSetSaveErrors(edge, ['moves/Walk'], getDuration)).toEqual([]);
    expect(getClipSetSaveErrors(SET, ['moves/Nope'], getDuration)).toEqual([]);
    const zero = applyClipSetDrafts(SET, { 'moves/Walk': { speed: 0.0001 } }).json;
    expect(getClipSetSaveErrors(zero, ['moves/Walk'], getDuration)[0]).toMatch(/^clips\.walk/);
    expect(
      getClipSetSaveErrors(
        addClipSetSlot(SET, 'gone', { importId: 'moves', name: 'Gone' }),
        ['moves/Gone'],
        getDuration
      )
    ).toEqual(['clips.gone: the import has no clip "Gone"']);
  });

  test('a slot added: its name checked, a bare name in the set’s import', () => {
    expect(getSlotNameError(SET, 'walk')).toMatch(/has a slot/);
    expect(getSlotNameError(SET, '')).toMatch(/needs a name/);
    expect(getSlotNameError(SET, '1st')).toMatch(/a letter/);
    expect(getSlotNameError(SET, 'walkBack')).toBe(null);
    const json = addClipSetSlot(SET, 'walkBack', { importId: 'moves', name: 'Walk_Bwd' });
    expect((json.clips as Record<string, unknown>).walkBack).toBe('Walk_Bwd');
    const other = addClipSetSlot(SET, 'wave', { importId: 'hero', name: 'Wave' });
    expect((other.clips as Record<string, unknown>).wave).toEqual({
      importId: 'hero',
      name: 'Wave',
    });
    expect(SET.clips).not.toHaveProperty('walkBack');
  });
});

describe('beside the save', () => {
  const FEET = [{ id: 'feet', markers: ['footL', 'footR'] }];
  const L = { name: 'footL', time: 0 };
  const R = { name: 'footR', time: 0.5 };

  test('a sync group the edit breaks, not one the file broke already', () => {
    expect(getSyncWarnings([L, R], [L, R], FEET, 1, true)).toEqual([]);
    expect(getSyncWarnings([L, R], [L, { name: 'footL', time: 0.5 }], FEET, 1, true)).toEqual([
      "feet: its 'footL' at 0.5 s is where the group's order has 'footR'",
    ]);
    // A ONCE clip's single marker the file had already (a get-up's): no warning
    expect(getSyncWarnings([L], [{ name: 'footL', time: 0.2 }], FEET, 1, false)).toEqual([]);
    // One given where the file had none: told
    expect(getSyncWarnings([], [L], FEET, 1, false)).toEqual([
      "feet: it has 1 of the group's markers (footL, footR); a ONCE clip needs two or more",
    ]);
    expect(getSyncWarnings([], [{ name: 'land', time: 0 }], FEET, 1, false)).toEqual([]);
  });

  test("the other sets' metadata that differs, by kind", () => {
    const shown = { ...EMPTY_METADATA, markers: [L, R], speed: 1 };
    expect(
      listMetadataDifferences(shown, [
        { setId: 'same', values: { ...EMPTY_METADATA, markers: [R, L], speed: 1 } },
        { setId: 'other', values: { ...EMPTY_METADATA, markers: [L] } },
        { setId: 'gone', values: null },
      ])
    ).toEqual([{ setId: 'other', kinds: ['markers', 'speed'] }]);
  });
});
