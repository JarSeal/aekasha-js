import { describe, expect, test } from 'vitest';
import type { ClipSetDef } from '../../graph/AnimGraphTypes';
import {
  addVariant,
  getClipDefKinds,
  getNewSlotName,
  getSlotClipKeys,
  listSlotRows,
  removeVariant,
  renameSlot,
  setClipSetImport,
  setDefClip,
  setVariantClip,
  setVariantWeight,
  toClipRef,
} from './_dbg__ClipSetEdit';

const WALK = { clip: 'Walk', markers: [{ name: 'footL', time: 0 }], speed: 1.2 };
const SET: ClipSetDef = {
  importId: 'moves',
  clips: {
    idle: 'Idle',
    walk: WALK,
    wave: { importId: 'hero', name: 'Wave' },
    hit: { variants: [{ clip: 'Hit_A' }, { clip: { clip: 'Hit_B', notifies: [] }, weight: 3 }] },
  },
};

describe('the rows', () => {
  test('a slot’s clip, its variants and the kinds its clips hold', () => {
    expect(listSlotRows(SET, 'hero')).toEqual([
      { slot: 'idle', text: 'Idle', kinds: [] },
      { slot: 'walk', text: 'Walk', kinds: ['markers', 'speed'] },
      { slot: 'wave', text: 'hero/Wave', kinds: [] },
      // An empty list holds nothing
      { slot: 'hit', text: '2 variants: Hit_A, Hit_B', kinds: [] },
    ]);
    // Without an importId a bare name is the model's
    expect(listSlotRows({ clips: { idle: 'Idle' } }, 'hero')[0].text).toBe('hero/Idle');
    expect(getClipDefKinds(WALK)).toEqual(['markers', 'speed']);
    expect(getSlotClipKeys(SET.clips.hit, SET, 'hero')).toEqual(['moves/Hit_A', 'moves/Hit_B']);
  });
});

describe('a clip', () => {
  test('a bare name in the set’s import, else its import with it', () => {
    expect(toClipRef(SET, { importId: 'moves', name: 'Run' })).toBe('Run');
    expect(toClipRef(SET, { importId: 'hero', name: 'Run' })).toEqual({
      importId: 'hero',
      name: 'Run',
    });
    expect(toClipRef({}, { importId: 'hero', name: 'Run' })).toEqual({
      importId: 'hero',
      name: 'Run',
    });
  });

  test('changed: its metadata kept while it is the same clip, else the plain reference', () => {
    expect(setDefClip(WALK, { importId: 'moves', name: 'Walk' }, SET, 'hero')).toBe(WALK);
    expect(setDefClip(WALK, { importId: 'moves', name: 'Jog' }, SET, 'hero')).toBe('Jog');
    expect(
      setVariantClip(SET.clips.walk, 0, { importId: 'hero', name: 'Jog' }, SET, 'hero')
    ).toEqual({ importId: 'hero', name: 'Jog' });
    expect(
      setVariantClip(SET.clips.hit, 1, { importId: 'moves', name: 'Hit_C' }, SET, 'hero')
    ).toEqual({ variants: [{ clip: 'Hit_A' }, { clip: 'Hit_C', weight: 3 }] });
  });
});

describe('variants', () => {
  test('added (a clip becomes two variants), weighted, removed (one left is the clip)', () => {
    const two = addVariant(SET.clips.walk, { importId: 'moves', name: 'Walk_B' }, SET);
    expect(two).toEqual({ variants: [{ clip: WALK }, { clip: 'Walk_B' }] });
    const weighted = setVariantWeight(two, 1, 0.5);
    expect(weighted).toEqual({ variants: [{ clip: WALK }, { clip: 'Walk_B', weight: 0.5 }] });
    // 1 is the default: left out
    expect(setVariantWeight(weighted, 1, 1)).toEqual(two);
    // A slot of one clip has no weight
    expect(setVariantWeight(SET.clips.idle, 0, 2)).toBe('Idle');
    expect(removeVariant(weighted, 1)).toBe(WALK);
    expect(removeVariant(SET.clips.idle, 0)).toBeNull();
    expect(removeVariant(addVariant(two, { importId: 'moves', name: 'C' }, SET), 0)).toEqual({
      variants: [{ clip: 'Walk_B' }, { clip: 'C' }],
    });
  });
});

describe('slots', () => {
  test('renamed in their place; a new one’s name not taken', () => {
    expect(Object.keys(renameSlot(SET.clips, 'walk', 'stroll'))).toEqual([
      'idle',
      'stroll',
      'wave',
      'hit',
    ]);
    expect(getNewSlotName(SET.clips, 'run')).toBe('run');
    expect(getNewSlotName({ ...SET.clips, walk2: 'x' }, 'walk')).toBe('walk3');
  });
});

describe("the set's import", () => {
  test('changed with every slot naming its clip, the keys in their order', () => {
    const doc = { id: 'moves', ...SET };
    const none = setClipSetImport(doc, undefined, 'hero');
    expect(Object.keys(none)).toEqual(['id', 'clips']);
    expect(none.clips).toEqual({
      idle: { importId: 'moves', name: 'Idle' },
      walk: { ...WALK, clip: { importId: 'moves', name: 'Walk' } },
      wave: { importId: 'hero', name: 'Wave' },
      hit: {
        variants: [
          { clip: { importId: 'moves', name: 'Hit_A' } },
          { clip: { clip: { importId: 'moves', name: 'Hit_B' }, notifies: [] }, weight: 3 },
        ],
      },
    });
    // To the model's import: its clips bare, the others named with theirs
    const hero = setClipSetImport(none, 'hero', 'hero');
    expect(Object.keys(hero)).toEqual(['id', 'importId', 'clips']);
    expect((hero.clips as ClipSetDef['clips']).wave).toBe('Wave');
    expect((hero.clips as ClipSetDef['clips']).idle).toEqual({ importId: 'moves', name: 'Idle' });
    // And back: the set as it was
    expect(setClipSetImport(hero, 'moves', 'hero')).toEqual(doc);
  });

  test("a set without one: its bare names are the model's", () => {
    const doc = { clips: { idle: 'Idle' } };
    expect(setClipSetImport(doc, 'moves', 'hero')).toEqual({
      importId: 'moves',
      clips: { idle: { importId: 'hero', name: 'Idle' } },
    });
  });
});
