import { describe, expect, test } from 'vitest';
import type { TimelineLane } from '../../../../ui/data/timeline/TimelineTypes';
import {
  CROSSFADE,
  fitCrossfade,
  getCrossfadeLanes,
  getCrossfadeLength,
  getDefaultCrossfade,
  readCrossfade,
} from './_dbg__Crossfade';

const LENGTHS = { first: 1, second: 2 };
const TIMING = { duration: 0.4, start: 0.8, from: 0.5, isFirstLooping: true };
const read = (time: number, timing = TIMING) => {
  const out = new Float64Array(4);
  readCrossfade(timing, LENGTHS, time, out);
  return Array.from(out, (value) => Math.round(value * 1000) / 1000);
};

describe('the timing', () => {
  test('fitted to its clips, by default at the first clip’s end', () => {
    expect(
      fitCrossfade({ duration: -1, start: 3, from: 5, isFirstLooping: false }, LENGTHS)
    ).toEqual({ duration: 0, start: 1, from: 2, isFirstLooping: false });
    expect(fitCrossfade({ ...TIMING, duration: 9 }, LENGTHS).duration).toBe(5);
    expect(getDefaultCrossfade(LENGTHS)).toEqual({
      duration: 0.2,
      start: 0.8,
      from: 0,
      isFirstLooping: true,
    });
    expect(getDefaultCrossfade({ first: 0.1, second: 1 }).start).toBe(0);
  });

  test('the timeline: the first clip to the fade, then the rest of the second', () => {
    expect(getCrossfadeLength(TIMING, LENGTHS)).toBe(2.3);
    expect(getCrossfadeLength({ ...TIMING, from: 3 }, LENGTHS)).toBe(0.8);
  });
});

describe('each clip’s time and weight', () => {
  test('the first alone, then the fade, then the second alone', () => {
    // [first's time, its weight, second's time, its weight]
    expect(read(0.5)).toEqual([0.5, 1, 0.5, 0]);
    // At its end the first clip shows its last frame
    expect(read(1)).toEqual([1, 0.5, 0.7, 0.5]);
    expect(read(1.2)).toEqual([0.2, 0, 0.9, 1]);
    expect(read(2.3)).toEqual([0.3, 0, 2, 1]);
    // Past its end the second holds its last frame
    expect(read(9)[CROSSFADE.SECOND_TIME]).toBe(2);
  });

  test('a first clip that doesn’t loop holds its last frame; a fade of 0 cuts', () => {
    expect(read(1.1, { ...TIMING, isFirstLooping: false })[CROSSFADE.FIRST_TIME]).toBe(1);
    const cut = { ...TIMING, duration: 0 };
    expect(read(0.79, cut)[CROSSFADE.SECOND_WEIGHT]).toBe(0);
    expect(read(0.8, cut)[CROSSFADE.SECOND_WEIGHT]).toBe(1);
  });
});

describe('the lanes', () => {
  const lane = (id: string, items: TimelineLane['items']): TimelineLane => ({
    id,
    label: id,
    items,
  });
  const FIRST = [
    lane('markers', [
      { id: '0', time: 0.25, label: 'footL' },
      { id: '1', time: 0.75, label: 'footR' },
    ]),
    lane('contacts:L', [{ id: '0', time: 0.9, end: 0.1 }]),
  ];
  const SECOND = [
    lane('markers', [
      { id: '0', time: 0.25, label: 'early' },
      { id: '1', time: 1, label: 'footL' },
    ]),
    lane('notifies', [{ id: '0', time: 1.5 }]),
  ];
  const summary = (lanes: TimelineLane[]) =>
    lanes.map(({ id, items }) => [
      id,
      items.map(({ id: item, time, end }) =>
        [item, time, end]
          .filter((part) => part !== undefined)
          .map((part) => (typeof part === 'number' ? Math.round(part * 1000) / 1000 : part))
          .join(' ')
      ),
    ]);

  test('the fade’s span, the first clip up to its end, the second shifted to its start', () => {
    const lanes = getCrossfadeLanes(FIRST, SECOND, TIMING, LENGTHS, 'Stop');
    expect({ ...lanes[0], items: [] }).toEqual({
      id: 'crossfade',
      label: 'Crossfade',
      shape: 'square',
      color: 'var(--aek-chart-4)',
      items: [],
    });
    expect(lanes[0].items[0]).toMatchObject({ id: '0', time: 0.8, label: 'to Stop' });
    expect(lanes[0].items[0].end).toBeCloseTo(1.2);
    // The second clip from 0.5 at 0.8: its 1.0 at 1.3, its 0.25 before it starts left out; the
    // first loops on to the fade's end, 1.2: its contact across its end split, again from 1.0
    expect(summary(lanes.slice(1))).toEqual([
      ['markers', ['a:0 0.25', 'a:1 0.75', 'b:1 1.3']],
      ['contacts:L', ['a:0:0 0.9 1', 'a:0:1 0 0.1', 'a1:0:1 1 1.1']],
      ['notifies', ['b:0 1.8']],
    ]);
    expect(lanes[1].items[2]).toMatchObject({ id: 'b:1', label: 'footL' });
  });

  test('a first clip that doesn’t loop shows once; a lane left empty goes', () => {
    const lanes = getCrossfadeLanes(
      FIRST,
      [lane('markers', [{ id: '0', time: 0.1 }])],
      { ...TIMING, isFirstLooping: false },
      LENGTHS,
      'Stop'
    );
    expect(summary(lanes)).toEqual([
      ['crossfade', ['0 0.8 1.2']],
      ['markers', ['a:0 0.25', 'a:1 0.75']],
      ['contacts:L', ['a:0:0 0.9 1', 'a:0:1 0 0.1']],
    ]);
  });
});
