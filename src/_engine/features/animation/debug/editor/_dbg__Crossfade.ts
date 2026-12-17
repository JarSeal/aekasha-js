// p383 Phase 3 (section 5)
/**
 * The animation editor's crossfade preview, pure: two clips on one timeline. The first plays from its
 * start; at `start` the second comes in from its own `from`, its weight rising linearly over
 * `duration` as the first's falls (the player's `crossFadeTo`), and the timeline ends with the second
 * clip. Every position is a function of the one time (V6), so it scrubs backwards too.
 *
 * Past its end the first clip loops (`isFirstLooping`, a loop fading out) or holds its last frame (a
 * `ONCE` clip's end); the second holds its last frame.
 */
import type { TimelineItem, TimelineLane } from '../../../../ui/data/timeline/TimelineTypes';

/** A crossfade from the clip shown to a second clip. */
export type CrossfadeTiming = {
  /** Seconds the fade takes */
  duration: number;
  /** Where the fade starts, in seconds of the first clip */
  start: number;
  /** Where the second clip starts, in seconds of its own */
  from: number;
  /** The first clip loops on past its end, else holds its last frame */
  isFirstLooping: boolean;
};

/** The two clips' lengths, in seconds */
export type CrossfadeLengths = { first: number; second: number };

export const DEFAULT_CROSSFADE_DURATION = 0.2;
/** The longest fade, in seconds */
export const MAX_CROSSFADE_DURATION = 5;

/** A fade's timing that fits its clips: it starts within the first, the second from within it. */
export const fitCrossfade = (
  timing: CrossfadeTiming,
  lengths: CrossfadeLengths
): CrossfadeTiming => ({
  duration: Math.min(Math.max(0, timing.duration), MAX_CROSSFADE_DURATION),
  start: Math.min(Math.max(0, timing.start), lengths.first),
  from: Math.min(Math.max(0, timing.from), lengths.second),
  isFirstLooping: timing.isFirstLooping,
});

/** A fade at the first clip's end, the second clip from its start. */
export const getDefaultCrossfade = (lengths: CrossfadeLengths): CrossfadeTiming =>
  fitCrossfade(
    {
      duration: DEFAULT_CROSSFADE_DURATION,
      start: lengths.first - DEFAULT_CROSSFADE_DURATION,
      from: 0,
      isFirstLooping: true,
    },
    lengths
  );

/** The timeline's length: the first clip up to the fade's start, then the rest of the second. */
export const getCrossfadeLength = (timing: CrossfadeTiming, lengths: CrossfadeLengths) =>
  timing.start + Math.max(0, lengths.second - timing.from);

/** `readCrossfade`'s slots */
export const CROSSFADE = {
  FIRST_TIME: 0,
  FIRST_WEIGHT: 1,
  SECOND_TIME: 2,
  SECOND_WEIGHT: 3,
} as const;

/** The second clip's weight at a time of the timeline */
const getSecondWeight = ({ duration, start }: CrossfadeTiming, time: number) => {
  if (duration <= 0) return time >= start ? 1 : 0;
  return Math.min(1, Math.max(0, (time - start) / duration));
};

/** The first clip's time at a time of the timeline */
const getFirstTime = ({ isFirstLooping }: CrossfadeTiming, first: number, time: number) => {
  if (time <= first) return Math.max(0, time);
  return isFirstLooping && first > 0 ? time % first : first;
};

/**
 * Each clip's time and weight at a time of the timeline, into `out` (`CROSSFADE`'s slots): numbers in
 * a typed array, so a frame's call allocates nothing.
 */
export const readCrossfade = (
  timing: CrossfadeTiming,
  lengths: CrossfadeLengths,
  time: number,
  out: Float64Array
) => {
  const weight = getSecondWeight(timing, time);
  out[CROSSFADE.FIRST_TIME] = getFirstTime(timing, lengths.first, time);
  out[CROSSFADE.FIRST_WEIGHT] = 1 - weight;
  out[CROSSFADE.SECOND_TIME] = Math.min(
    lengths.second,
    timing.from + Math.max(0, time - timing.start)
  );
  out[CROSSFADE.SECOND_WEIGHT] = weight;
};

export const CROSSFADE_LANE = 'crossfade';

/** A clip's items placed on the timeline: their clip times shifted by `offset`, kept in the window */
const placeItems = (
  items: readonly TimelineItem[],
  clipLength: number,
  offset: number,
  window: { start: number; end: number },
  prefix: string
): TimelineItem[] => {
  const placed: TimelineItem[] = [];
  for (const item of items) {
    // A span across the clip's end is two
    const parts: [number, number | undefined][] =
      item.end === undefined
        ? [[item.time, undefined]]
        : item.end >= item.time
          ? [[item.time, item.end]]
          : [
              [item.time, clipLength],
              [0, item.end],
            ];
    parts.forEach(([time, end], part) => {
      const at = time + offset;
      if (at < window.start || at > window.end) return;
      const id = `${prefix}${item.id}${parts.length > 1 ? `:${part}` : ''}`;
      const label = item.label === undefined ? {} : { label: item.label };
      placed.push(
        end === undefined
          ? { id, time: at, ...label }
          : { id, time: at, end: Math.min(end + offset, window.end), ...label }
      );
    });
  }
  return placed;
};

/**
 * The timeline's lanes for a crossfade: the fade as a span ("Crossfade", named by the second clip),
 * then each clip's lanes merged by id, the first clip's items up to the fade's end (again a loop on
 * when it loops), the second's from the fade's start; their ids `a:` and `b:` before the clip's (a
 * span across a clip's end split in two, `:0` and `:1` after).
 */
export const getCrossfadeLanes = (
  first: readonly TimelineLane[],
  second: readonly TimelineLane[],
  timing: CrossfadeTiming,
  lengths: CrossfadeLengths,
  secondName: string
): TimelineLane[] => {
  const length = getCrossfadeLength(timing, lengths);
  const fadeEnd = Math.min(length, timing.start + timing.duration);
  const lanes: TimelineLane[] = [
    {
      id: CROSSFADE_LANE,
      label: 'Crossfade',
      shape: 'square',
      color: 'var(--aek-chart-4)',
      items: [{ id: '0', time: timing.start, end: fadeEnd, label: `to ${secondName}` }],
    },
  ];
  const byId = new Map<string, TimelineLane>();
  const add = (lane: TimelineLane, items: TimelineItem[]) => {
    const known = byId.get(lane.id);
    if (known) known.items = [...known.items, ...items];
    else {
      const next = { ...lane, items };
      byId.set(lane.id, next);
      lanes.push(next);
    }
  };
  // The first clip's loops that reach the fade's end
  const loops = timing.isFirstLooping && lengths.first > 0 ? Math.ceil(fadeEnd / lengths.first) : 1;
  for (const lane of first) {
    const items: TimelineItem[] = [];
    for (let loop = 0; loop < Math.max(1, loops); loop++) {
      const offset = loop * lengths.first;
      const end = Math.min(fadeEnd, offset + lengths.first);
      items.push(
        ...placeItems(lane.items, lengths.first, offset, { start: offset, end }, `a${loop || ''}:`)
      );
    }
    add(lane, items);
  }
  const secondWindow = { start: timing.start, end: length };
  for (const lane of second) {
    add(
      lane,
      placeItems(lane.items, lengths.second, timing.start - timing.from, secondWindow, 'b:')
    );
  }
  // A lane only the window left empty goes
  return lanes.filter((lane) => lane.items.length);
};
