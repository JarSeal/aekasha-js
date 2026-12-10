// Sync markers (p384 Phase 3, G15): a clip's map between its time and its sync group's position.
// A position counts the group's cycles from its first marker: its markers sit at whole steps of
// 1 / (the group's marker count), so two clips at one position have the same foot at the same
// point of its step, whatever their lengths and their markers' spacing. Between two markers the
// map is linear.
// - A looping clip's markers repeat the group's order a whole number of times (`cycles`); its map
//   starts at its first marker of the group's first name (position 0) and wraps after `cycles`.
//   A time maps into [0, cycles); a position maps back to a time counting on with its cycles
//   (`getSyncTime`: unwrapped, so a playback's advance is monotonic across the clip's wrap).
// - A `ONCE` clip's markers (two or more) follow the order without wrapping, their positions from
//   its first marker of the group's first name (those before it negative); past its first and
//   last marker the map goes on at the nearest segment's rate.
// Import-free; a map is made when an instance's playback is, and read every frame without
// allocating: the lookups take and give their double through `syncValue` (V8 boxes a double
// argument or result of a call it doesn't inline).

import type { ClipMarker } from './AnimGraphTypes';

/**
 * A clip's map between its time and its sync group's position: knots of time and position,
 * increasing.
 * @internal
 */
export type SyncMap = {
  /** The knots' times, seconds (a looping clip's from its first cycle's start, the last one a
   * duration after it). */
  readonly times: Float64Array;
  /** The knots' positions. */
  readonly positions: Float64Array;
  /** A looping clip's cycles of the group (its positions' period), 0 for a `ONCE` clip. */
  readonly cycles: number;
  /** The clip's duration, seconds. */
  readonly duration: number;
};

const mod = (value: number, period: number) => value - period * Math.floor(value / period);

/**
 * A clip's sync map for a group, from its markers (the group's in time order; the others left
 * out) and its duration; a looping clip's marker at its duration is the one at its start.
 * @internal
 * @returns the map, or why the markers don't make one
 */
export const createSyncMap = (
  markers: readonly ClipMarker[],
  groupMarkers: readonly string[],
  duration: number,
  isLoop: boolean
): SyncMap | string => {
  const k = groupMarkers.length;
  const own = markers
    .filter(
      ({ name, time }) =>
        groupMarkers.includes(name) && time >= 0 && (isLoop ? time < duration : time <= duration)
    )
    .sort((a, b) => a.time - b.time);
  const n = own.length;
  if (!(duration > 0)) return 'it has no duration';
  if (n < (isLoop ? 1 : 2)) {
    return `it has ${n} of the group's markers (${groupMarkers.join(', ')}); ${isLoop ? 'a loop needs one' : 'a ONCE clip needs two'} or more`;
  }
  const i0 = own.findIndex(({ name }) => name === groupMarkers[0]);
  if (i0 < 0) return `it has no '${groupMarkers[0]}' marker`;
  if (isLoop && n % k) return `its ${n} markers aren't whole cycles of the group's ${k}`;
  for (let i = 0; i < n; i++) {
    const expected = groupMarkers[mod(i - i0, k)];
    if (own[i].name !== expected) {
      return `its '${own[i].name}' at ${own[i].time} s is where the group's order has '${expected}'`;
    }
    if (i && own[i].time <= own[i - 1].time) return `two markers at ${own[i].time} s`;
  }
  const knots = isLoop ? n + 1 : n;
  const times = new Float64Array(knots);
  const positions = new Float64Array(knots);
  for (let j = 0; j < n; j++) {
    if (isLoop) {
      const i = (i0 + j) % n;
      times[j] = own[i].time + (i0 + j >= n ? duration : 0);
      positions[j] = j / k;
    } else {
      times[j] = own[j].time;
      positions[j] = (j - i0) / k;
    }
  }
  if (isLoop) {
    times[n] = own[i0].time + duration;
    positions[n] = n / k;
  }
  return { times, positions, cycles: isLoop ? n / k : 0, duration };
};

/**
 * The double the map lookups take and give: a time or a position in, the other or a rate out.
 * @internal
 */
export const syncValue = new Float64Array(1);

// The segment (its first knot) holding a value in increasing knots is found in place in each
// lookup (`while (j < length - 2 && x >= knots[j + 1]) j++`): the end ones past the ends

/**
 * The group's position at the time of the clip in `syncValue[0]`, into it: a looping clip's in
 * [0, cycles) for any time (it wraps), a `ONCE` clip's on from its ends at their segments' rates.
 * @internal
 */
export const toSyncPosition = (map: SyncMap) => {
  const { times, positions, cycles, duration } = map;
  const time = syncValue[0];
  const wrapped = time - times[0];
  const t = cycles > 0 ? times[0] + wrapped - duration * Math.floor(wrapped / duration) : time;
  let j = 0;
  while (j < times.length - 2 && t >= times[j + 1]) j++;
  syncValue[0] =
    positions[j] + ((t - times[j]) * (positions[j + 1] - positions[j])) / (times[j + 1] - times[j]);
};

/**
 * The clip's time at the position in `syncValue[0]`, into it: a looping clip's unwrapped (a
 * cycle of its positions is its duration on, so it grows with the position; take it modulo the
 * duration for the clip's time), a `ONCE` clip's on from its ends at their segments' rates (clamp
 * it to the clip).
 * @internal
 */
export const toSyncTime = (map: SyncMap) => {
  const { times, positions, cycles, duration } = map;
  const position = syncValue[0];
  let turns = 0;
  let p = position;
  if (cycles > 0) {
    turns = Math.floor(position / cycles);
    p -= turns * cycles;
  }
  let j = 0;
  while (j < positions.length - 2 && p >= positions[j + 1]) j++;
  syncValue[0] =
    turns * duration +
    times[j] +
    ((p - positions[j]) * (times[j + 1] - times[j])) / (positions[j + 1] - positions[j]);
};

/**
 * The position's rate at the position in `syncValue[0]`, into it: positions a second of the
 * clip's time (its segment's).
 * @internal
 */
export const toSyncRate = (map: SyncMap) => {
  const { times, positions, cycles } = map;
  const position = syncValue[0];
  const p = cycles > 0 ? position - cycles * Math.floor(position / cycles) : position;
  let j = 0;
  while (j < positions.length - 2 && p >= positions[j + 1]) j++;
  syncValue[0] = (positions[j + 1] - positions[j]) / (times[j + 1] - times[j]);
};
