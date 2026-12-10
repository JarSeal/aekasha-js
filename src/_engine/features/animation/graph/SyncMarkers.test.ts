import { describe, expect, test } from 'vitest';
import {
  createSyncMap,
  syncValue,
  toSyncPosition,
  toSyncRate,
  toSyncTime,
  type SyncMap,
} from './SyncMarkers';

/** The lookups as functions (they take and give their value through `syncValue`) */
const through = (lookup: (map: SyncMap) => void) => (map: SyncMap, value: number) => {
  syncValue[0] = value;
  lookup(map);
  return syncValue[0];
};
const getSyncPosition = through(toSyncPosition);
const getSyncTime = through(toSyncTime);
const getSyncRate = through(toSyncRate);

const FEET = ['footL', 'footR'];
const markers = (...pairs: [string, number][]) => pairs.map(([name, time]) => ({ name, time }));
const mapOf = (result: SyncMap | string) => {
  if (typeof result === 'string') throw new Error(result);
  return result;
};

describe('sync maps', () => {
  test("a loop's map starts at its first cycle's first marker, wherever that is", () => {
    // 1.2 s: the right foot down at 0.2 s, the left at 0.8 s
    const map = mapOf(
      createSyncMap(markers(['footR', 0.2], ['footL', 0.8], ['jump', 1]), FEET, 1.2, true)
    );
    expect(map.cycles).toBe(1);
    expect(getSyncPosition(map, 0.8)).toBeCloseTo(0);
    expect(getSyncPosition(map, 1.1)).toBeCloseTo(0.25);
    // Wrapped: 0.2 s is the right foot, half a cycle on
    expect(getSyncPosition(map, 0.2)).toBeCloseTo(0.5);
    expect(getSyncPosition(map, 0.5)).toBeCloseTo(0.75);
    expect(getSyncPosition(map, 1.4)).toBeCloseTo(0.5);
    expect(getSyncTime(map, 0.25)).toBeCloseTo(1.1);
    // Unwrapped: a cycle on is a duration on
    expect(getSyncTime(map, 1.25)).toBeCloseTo(2.3);
    expect(getSyncRate(map, 0.25)).toBeCloseTo(0.5 / 0.6);
    expect(getSyncRate(map, 0.75)).toBeCloseTo(0.5 / 0.6);
  });

  test('two cycles in a clip', () => {
    const map = mapOf(
      createSyncMap(
        markers(['footL', 0], ['footR', 0.3], ['footL', 0.6], ['footR', 0.9]),
        FEET,
        1.2,
        true
      )
    );
    expect(map.cycles).toBe(2);
    expect(getSyncPosition(map, 0.6)).toBeCloseTo(1);
    expect(getSyncPosition(map, 0.75)).toBeCloseTo(1.25);
    expect(getSyncTime(map, 2.5)).toBeCloseTo(1.5);
  });

  test("a ONCE clip's map goes on past its ends at their segments' rates", () => {
    const map = mapOf(
      createSyncMap(markers(['footR', 0.1], ['footL', 0.5], ['footR', 0.9]), FEET, 1, false)
    );
    expect(map.cycles).toBe(0);
    expect([...map.positions]).toEqual([-0.5, 0, 0.5]);
    expect(getSyncPosition(map, 0)).toBeCloseTo(-0.625);
    expect(getSyncPosition(map, 0.7)).toBeCloseTo(0.25);
    expect(getSyncTime(map, 1)).toBeCloseTo(1.3);
  });

  test('a time and a position round trip', () => {
    const map = mapOf(createSyncMap(markers(['footR', 0.25], ['footL', 0.6]), FEET, 1.1, true));
    for (let i = 0; i < 30; i++) {
      expect(getSyncPosition(map, getSyncTime(map, i / 10))).toBeCloseTo((i % 10) / 10, 9);
    }
  });

  test('refused: markers out of order, part cycles, too few, no first marker', () => {
    expect(createSyncMap(markers(['footL', 0], ['footL', 0.5]), FEET, 1, true)).toBe(
      "its 'footL' at 0.5 s is where the group's order has 'footR'"
    );
    expect(
      createSyncMap(markers(['footL', 0], ['footR', 0.3], ['footL', 0.6]), FEET, 1, true)
    ).toBe("its 3 markers aren't whole cycles of the group's 2");
    expect(createSyncMap(markers(['footL', 0]), FEET, 1, false)).toBe(
      "it has 1 of the group's markers (footL, footR); a ONCE clip needs two or more"
    );
    expect(createSyncMap(markers(['footR', 0], ['footR', 0.5]), FEET, 1, false)).toBe(
      "it has no 'footL' marker"
    );
    // A loop's marker at its duration is its start's
    expect(
      createSyncMap(markers(['footL', 0], ['footR', 0.5], ['footL', 1]), FEET, 1, true)
    ).not.toBeTypeOf('string');
  });
});
