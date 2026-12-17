import { describe, expect, test } from 'vitest';
import { EMPTY_METADATA, type MetadataValues } from './_dbg__ClipDraft';
import {
  createItemIds,
  describeLaneEdit,
  getLaneTarget,
  mergeFoundPlants,
  parseNotifyLabel,
  patchLaneItem,
  readLaneItems,
} from './_dbg__ClipMetadataEdit';

const CURRENT: MetadataValues = {
  markers: [
    { name: 'footL', time: 0 },
    { name: 'sync', time: 0.4 },
  ],
  notifies: [
    { name: 'footL', time: 0, minWeight: 0.5, bone: 'LEFT_FOOT' },
    { name: 'reach', time: 0.3, bone: 'LEFT_HAND' },
  ],
  contacts: [
    { foot: 'LEFT_FOOT', start: 0, end: 0.4 },
    { foot: 'foot_r', start: 0.5, end: 0.9 },
    { foot: 'tail', start: 0, end: 1 },
  ],
  speed: 1.2,
};

describe("a lane's items as the clip set's data", () => {
  test("the lanes by their ids, a crossfade's none", () => {
    expect(getLaneTarget('markers')).toEqual({ kind: 'markers' });
    expect(getLaneTarget('notifies')).toEqual({ kind: 'notifies' });
    expect(getLaneTarget('contacts:LEFT_FOOT')).toEqual({ kind: 'contacts', foot: 'LEFT_FOOT' });
    expect(getLaneTarget('crossfade')).toBe(null);
  });

  test("a notify's text: its name, its bone after the last @", () => {
    expect(parseNotifyLabel('footL @LEFT_FOOT')).toEqual({ name: 'footL', bone: 'LEFT_FOOT' });
    expect(parseNotifyLabel(' step ')).toEqual({ name: 'step' });
    expect(parseNotifyLabel('step @')).toEqual({ name: 'step' });
  });

  test("markers and notifies named, a notify's weight kept; one without a name refused", () => {
    expect(
      readLaneItems(
        { kind: 'markers' },
        [
          { id: 'a', time: 0.1, label: ' footL ' },
          { id: 'item-1', time: 0.6, label: 'footR' },
        ],
        CURRENT
      )
    ).toEqual({
      values: {
        markers: [
          { name: 'footL', time: 0.1 },
          { name: 'footR', time: 0.6 },
        ],
      },
    });
    expect(
      readLaneItems(
        { kind: 'notifies' },
        [{ id: 'a', time: 0.2, label: 'footL @foot_l', minWeight: 0.5 }],
        CURRENT
      )
    ).toEqual({
      values: { notifies: [{ name: 'footL', bone: 'foot_l', time: 0.2, minWeight: 0.5 }] },
    });
    expect(readLaneItems({ kind: 'markers' }, [{ id: 'a', time: 0 }], CURRENT)).toEqual({
      error: 'A marker needs a name',
    });
  });

  test("a foot's contacts from its lane, every other foot's kept, by their start", () => {
    const result = readLaneItems(
      { kind: 'contacts', foot: 'foot_r' },
      [
        { id: 'a', time: 0.9, end: 0.2 },
        { id: 'b', time: 0.3, end: 0.5 },
      ],
      CURRENT
    );
    expect(result).toEqual({
      values: {
        contacts: [
          { foot: 'LEFT_FOOT', start: 0, end: 0.4 },
          { foot: 'tail', start: 0, end: 1 },
          { foot: 'foot_r', start: 0.3, end: 0.5 },
          { foot: 'foot_r', start: 0.9, end: 0.2 },
        ],
      },
    });
  });

  test("the history's words", () => {
    expect(
      describeLaneEdit({ kind: 'markers' }, 'move', { id: 'a', time: 0, label: 'footL' })
    ).toBe('move marker footL');
    expect(describeLaneEdit({ kind: 'contacts', foot: 'x' }, 'add', undefined)).toBe('add contact');
    expect(describeLaneEdit({ kind: 'notifies' }, 'delete', undefined)).toBe('delete notify');
  });

  test('patches one item', () => {
    const items = [
      { id: 'a', time: 0 },
      { id: 'b', time: 1 },
    ];
    expect(patchLaneItem(items, 'b', { time: 0.5, label: 'x' })).toEqual([
      { id: 'a', time: 0 },
      { id: 'b', time: 0.5, label: 'x' },
    ]);
  });
});

describe("the items' ids", () => {
  test("kept while a value is the same, the edited one the timeline's, new ones fresh", () => {
    const ids = createItemIds();
    const a = { name: 'footL', time: 0 };
    const b = { name: 'footR', time: 0.5 };
    const first = ids.getIds('m', [a, b]);
    expect(new Set(first).size).toBe(2);
    // Read again (a refresh, in any order): the same ids
    expect(ids.getIds('m', [b, a])).toEqual([first[1], first[0]]);
    // An edit moved b: the timeline kept its id on it
    const moved = { name: 'footR', time: 0.6 };
    ids.remember('m', [
      { id: first[0], value: a },
      { id: first[1], value: moved },
    ]);
    expect(ids.getIds('m', [a, moved])).toEqual(first);
    // An undo brings b back: a new id for it (the timeline's was the moved one's)
    const back = ids.getIds('m', [a, b]);
    expect(back[0]).toBe(first[0]);
    expect(first).not.toContain(back[1]);
    // Two equal items each keep one
    const twice = ids.getIds('n', [a, a]);
    expect(ids.getIds('n', [a, a])).toEqual(twice);
    expect(twice[0]).not.toBe(twice[1]);
  });
});

describe('the plants found, in the metadata', () => {
  test("replace the feet's markers, footstep notifies and contacts to the millisecond, the rest kept", () => {
    const merged = mergeFoundPlants(
      CURRENT,
      {
        markers: [
          { name: 'footL', time: 0.05 },
          { name: 'footR', time: 2 / 3 },
        ],
        contacts: [
          { name: 'footL', start: 0.05, end: 0.45 },
          { name: 'footR', start: 2 / 3, end: 17 / 30 + 0.4 },
        ],
      },
      {
        names: { footL: 'LEFT_FOOT', footR: 'RIGHT_FOOT' },
        // The data names the right foot by its bone
        sideOf: (foot) =>
          foot === 'LEFT_FOOT'
            ? 'footL'
            : foot === 'foot_r' || foot === 'RIGHT_FOOT'
              ? 'footR'
              : null,
      }
    );
    expect(merged.markers).toEqual([
      { name: 'footL', time: 0.05 },
      { name: 'sync', time: 0.4 },
      { name: 'footR', time: 0.667 },
    ]);
    expect(merged.notifies).toEqual([
      { name: 'footL', time: 0.05, bone: 'LEFT_FOOT', minWeight: 0.5 },
      { name: 'reach', time: 0.3, bone: 'LEFT_HAND' },
      { name: 'footR', time: 0.667, bone: 'RIGHT_FOOT', minWeight: 0.5 },
    ]);
    expect(merged.contacts).toEqual([
      { foot: 'tail', start: 0, end: 1 },
      { foot: 'LEFT_FOOT', start: 0.05, end: 0.45 },
      { foot: 'RIGHT_FOOT', start: 0.667, end: 0.967 },
    ]);
    // Nothing found on a clip without any: none
    expect(
      mergeFoundPlants(
        EMPTY_METADATA,
        { markers: [], contacts: [] },
        {
          names: { footL: 'l', footR: 'r' },
          sideOf: () => null,
        }
      )
    ).toEqual({ markers: [], notifies: [], contacts: [] });
  });
});
