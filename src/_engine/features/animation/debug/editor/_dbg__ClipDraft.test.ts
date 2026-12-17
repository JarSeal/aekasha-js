import { describe, expect, test } from 'vitest';
import {
  applyClipDraft,
  type ClipDrafts,
  EMPTY_METADATA,
  isSameMetadataValue,
  type MetadataValues,
  parseClipDrafts,
  pruneClipDrafts,
  setClipDraftValue,
} from './_dbg__ClipDraft';

const FILE: MetadataValues = {
  markers: [
    { name: 'footL', time: 0 },
    { name: 'footR', time: 0.5 },
  ],
  notifies: [{ name: 'footL', time: 0, minWeight: 0.5, bone: 'LEFT_FOOT' }],
  contacts: [{ foot: 'LEFT_FOOT', start: 0, end: 0.4 }],
  speed: 1.2,
};
const KEY = 'moves/Walk';

describe('isSameMetadataValue', () => {
  test("the same items whatever their order, their keys' order or a field left out", () => {
    expect(
      isSameMetadataValue('markers', FILE.markers, [
        { time: 0.5, name: 'footR' },
        { name: 'footL', time: 0 },
      ])
    ).toBe(true);
    expect(
      isSameMetadataValue('notifies', FILE.notifies, [
        { bone: 'LEFT_FOOT', name: 'footL', time: 0, minWeight: 0.5 },
      ])
    ).toBe(true);
    expect(
      isSameMetadataValue(
        'notifies',
        [{ name: 'step', time: 0 }],
        [{ name: 'step', time: 0, bone: undefined }]
      )
    ).toBe(true);
    expect(isSameMetadataValue('markers', FILE.markers, [{ name: 'footL', time: 0 }])).toBe(false);
    expect(
      isSameMetadataValue('contacts', FILE.contacts, [{ foot: 'LEFT_FOOT', start: 0, end: 0.41 }])
    ).toBe(false);
    expect(isSameMetadataValue('markers', [], undefined)).toBe(true);
  });

  test('a speed by its number, none as null', () => {
    expect(isSameMetadataValue('speed', 1.2, 1.2)).toBe(true);
    expect(isSameMetadataValue('speed', null, undefined)).toBe(true);
    expect(isSameMetadataValue('speed', 1.2, null)).toBe(false);
  });
});

describe('setClipDraftValue', () => {
  test('keeps a kind whole while it differs from the file, and takes it out once it is the same', () => {
    const drafts: ClipDrafts = {};
    const moved = [{ name: 'footL', time: 0.03 }, FILE.markers[1]];
    setClipDraftValue(drafts, 'loco', KEY, 'markers', moved, FILE.markers);
    setClipDraftValue(drafts, 'loco', KEY, 'speed', null, FILE.speed);
    expect(drafts).toEqual({ loco: { [KEY]: { markers: moved, speed: null } } });
    // Back as the file has it, in another order: no longer a change
    setClipDraftValue(drafts, 'loco', KEY, 'markers', [...FILE.markers].reverse(), FILE.markers);
    expect(drafts).toEqual({ loco: { [KEY]: { speed: null } } });
    setClipDraftValue(drafts, 'loco', KEY, 'speed', 1.2, FILE.speed);
    expect(drafts).toEqual({});
    // Nothing to take out
    setClipDraftValue(drafts, 'loco', KEY, 'speed', 1.2, FILE.speed);
    expect(drafts).toEqual({});
  });
});

describe('applyClipDraft', () => {
  test("the draft's kinds over the file's", () => {
    expect(applyClipDraft(FILE, undefined)).toBe(FILE);
    expect(applyClipDraft(FILE, { contacts: [], speed: null })).toEqual({
      ...FILE,
      contacts: [],
      speed: null,
    });
    expect(applyClipDraft(EMPTY_METADATA, { speed: 2 }).speed).toBe(2);
  });
});

describe('pruneClipDrafts', () => {
  test("drops what the files now hold, and keeps a gone set's or clip's draft", () => {
    const drafts: ClipDrafts = {
      loco: { [KEY]: { speed: 1.2, contacts: [] }, 'moves/Run': { speed: 3 } },
      gone: { [KEY]: { speed: 1 } },
    };
    pruneClipDrafts(drafts, (setId, clipKey) =>
      setId === 'loco' && clipKey === KEY ? FILE : null
    );
    expect(drafts).toEqual({
      loco: { [KEY]: { contacts: [] }, 'moves/Run': { speed: 3 } },
      gone: { [KEY]: { speed: 1 } },
    });
  });
});

describe('parseClipDrafts', () => {
  test('reads each value checked, leaving out a kind with an item that does not read', () => {
    const saved = {
      loco: {
        [KEY]: {
          markers: [{ name: 'footL', time: 0.1 }],
          notifies: [{ name: 'step', time: 0.1, minWeight: 0.5, bone: 'LEFT_FOOT' }],
          contacts: [{ foot: 'LEFT_FOOT', start: 0.6, end: 0.1 }],
          speed: null,
        },
        'moves/Run': {
          markers: [{ name: 'footL', time: -1 }],
          notifies: [{ name: '', time: 0 }],
          contacts: 'none',
          speed: 'fast',
        },
        'moves/Idle': { speed: 0.5, other: true },
      },
      broken: 'yes',
    };
    expect(parseClipDrafts(saved)).toEqual({
      loco: {
        [KEY]: saved.loco[KEY],
        'moves/Idle': { speed: 0.5 },
      },
    });
    expect(parseClipDrafts(undefined)).toEqual({});
  });
});
