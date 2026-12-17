import { describe, expect, test } from 'vitest';
import { GRAPH_TEST_HUMANOID, HUMANOID_ROLES } from '../../graph/AnimGraphTestRig';
import type { ClipSetDef } from '../../graph/AnimGraphTypes';
import {
  getClipMetadata,
  getDefaultClipSet,
  getEditorFeet,
  getMetadataLanes,
  getPassableItems,
  isTimePassed,
} from './_dbg__ClipMetadata';

const SETS: Record<string, ClipSetDef> = {
  locomotion: {
    importId: 'moves',
    clips: {
      idle: 'Idle',
      walk: {
        clip: 'Walk',
        markers: [
          { name: 'footL', time: 0.1 },
          { name: 'footR', time: 0.6 },
        ],
        notifies: [{ name: 'step', time: 0.1, bone: 'LEFT_FOOT' }],
        contacts: [
          { foot: 'LEFT_FOOT', start: 0.05, end: 0.45 },
          { foot: 'footR', start: 0.55, end: 0.02 },
        ],
      },
      wave: { variants: [{ clip: { importId: 'hero', name: 'Wave' } }] },
    },
  },
  tired: { clips: { walk: { clip: { importId: 'moves', name: 'Walk' }, speed: 0.8 } } },
};
const WALK = { importId: 'moves', name: 'Walk' };
const { rig } = GRAPH_TEST_HUMANOID;

describe('getClipMetadata', () => {
  test("a set's metadata for the clip, by its import, and none without", () => {
    const meta = getClipMetadata(SETS, 'locomotion', 'hero', WALK)!;
    expect(meta.markers.map(({ name }) => name)).toEqual(['footL', 'footR']);
    expect(meta.contacts).toHaveLength(2);
    expect(getClipMetadata(SETS, 'tired', 'hero', WALK)).toEqual({
      setId: 'tired',
      markers: [],
      notifies: [],
      contacts: [],
      speed: 0.8,
    });
    // Named without metadata (a slot's, a variant's): none; not named, another set: null
    const none = { markers: [], notifies: [], contacts: [] };
    expect(
      getClipMetadata(SETS, 'locomotion', 'hero', { importId: 'moves', name: 'Idle' })
    ).toEqual({ setId: 'locomotion', ...none });
    expect(getClipMetadata(SETS, 'locomotion', 'hero', { importId: 'hero', name: 'Wave' })).toEqual(
      { setId: 'locomotion', ...none }
    );
    expect(getClipMetadata(SETS, 'locomotion', 'hero', { importId: 'moves', name: 'Run' })).toBe(
      null
    );
    expect(getClipMetadata(SETS, 'gone', 'hero', WALK)).toBe(null);
    // The editor's draft over the file's: its kinds whole, a speed taken away
    const drafts = {
      tired: { 'moves/Walk': { markers: [{ name: 'footL', time: 0.2 }], speed: null } },
    };
    expect(getClipMetadata(SETS, 'tired', 'hero', WALK, drafts)).toEqual({
      setId: 'tired',
      markers: [{ name: 'footL', time: 0.2 }],
      notifies: [],
      contacts: [],
    });
    expect(getClipMetadata(SETS, 'locomotion', 'hero', WALK, drafts)!.markers).toHaveLength(2);
    expect(getClipMetadata(SETS, null, 'hero', WALK)).toBe(null);
  });

  test('the default set: the one holding the most kinds of it, the first of those', () => {
    expect(getDefaultClipSet(SETS, ['tired', 'locomotion'], 'hero', WALK)).toBe('locomotion');
    expect(getDefaultClipSet(SETS, ['tired', 'gone'], 'hero', WALK)).toBe('tired');
    expect(getDefaultClipSet(SETS, ['gone', 'tired'], 'hero', WALK)).toBe('tired');
    expect(getDefaultClipSet(SETS, [], 'hero', WALK)).toBe(null);
  });
});

describe('the feet and the lanes', () => {
  test("the contacts' feet by role or bone, else the rig's roles", () => {
    const meta = getClipMetadata(SETS, 'locomotion', 'hero', WALK);
    expect(getEditorFeet(rig, HUMANOID_ROLES, meta)).toEqual([
      { foot: 'LEFT_FOOT', bone: 7, toes: -1, name: 'Left foot', label: 'Left foot · footL' },
      { foot: 'footR', bone: 10, toes: -1, name: 'footR', label: 'footR' },
    ]);
    expect(getEditorFeet(rig, HUMANOID_ROLES, null).map(({ label }) => label)).toEqual([
      'Left foot · footL',
      'Right foot · footR',
    ]);
    // A role the model has no map for, and no roles at all
    expect(getEditorFeet(rig, undefined, meta)[0]).toEqual({
      foot: 'LEFT_FOOT',
      bone: -1,
      toes: -1,
      name: 'Left foot',
      label: 'Left foot (not on this model)',
    });
    expect(getEditorFeet(rig, undefined, null)).toEqual([]);
    // The toes on the foot's side, by its role or its bone's name
    const roles = { ...HUMANOID_ROLES, LEFT_TOES: 'lowerL', RIGHT_TOES: 'nowhere' };
    expect(getEditorFeet(rig, roles, meta).map(({ toes }) => toes)).toEqual([
      rig.names.indexOf('lowerL'),
      -1,
    ]);
  });

  test('a lane per kind the set holds, a contacts lane per foot, the items by index', () => {
    const meta = getClipMetadata(SETS, 'locomotion', 'hero', WALK);
    const lanes = getMetadataLanes(meta, getEditorFeet(rig, HUMANOID_ROLES, meta));
    expect(lanes.map(({ id, label }) => [id, label])).toEqual([
      ['markers', 'Markers'],
      ['notifies', 'Notifies'],
      ['contacts:LEFT_FOOT', 'Contacts: Left foot'],
      ['contacts:footR', 'Contacts: footR'],
    ]);
    expect(lanes[1].items).toEqual([{ id: '0', time: 0.1, label: 'step @LEFT_FOOT' }]);
    expect(lanes[3].items).toEqual([{ id: '1', time: 0.55, end: 0.02 }]);
    expect(
      getPassableItems(lanes).map(({ lane, item, time }) => `${lane}/${item}@${time}`)
    ).toEqual([
      'markers/0@0.1',
      'markers/1@0.6',
      'notifies/0@0.1',
      'contacts:LEFT_FOOT/0@0.05',
      'contacts:footR/1@0.55',
    ]);
    expect(getMetadataLanes(getClipMetadata(SETS, 'tired', 'hero', WALK), [])).toEqual([]);
    expect(getMetadataLanes(null, [])).toEqual([]);
  });
});

describe('isTimePassed', () => {
  const range = { start: 0, end: 1 };
  test('between the times the way it went, and round the loop', () => {
    expect(isTimePassed(0.5, 0.4, 0.5, 0, range)).toBe(true);
    expect(isTimePassed(0.4, 0.4, 0.5, 0, range)).toBe(false);
    expect(isTimePassed(0.45, 0.5, 0.4, 0, range)).toBe(true);
    expect(isTimePassed(0.95, 0.9, 0.1, 1, range)).toBe(true);
    expect(isTimePassed(0.05, 0.9, 0.1, 1, range)).toBe(true);
    expect(isTimePassed(0.5, 0.9, 0.1, 1, range)).toBe(false);
    expect(isTimePassed(0.05, 0.1, 0.9, -1, range)).toBe(true);
    expect(isTimePassed(0.95, 0.1, 0.9, -1, range)).toBe(true);
    expect(isTimePassed(0.5, 0.1, 0.9, -1, range)).toBe(false);
    expect(isTimePassed(0.5, 0.9, 0.1, 2, range)).toBe(true);
  });
});
