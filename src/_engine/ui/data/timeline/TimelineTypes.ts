// The timeline's public types (Timeline.ts).
import type { CMPAttr, CMPHandle } from '../../core/CMPTypes';

/** A part of a timeline's time: where it starts and ends, in seconds. */
export type TimelineRange = {
  /** Its start, in seconds. */
  start: number;
  /** Its end, in seconds. */
  end: number;
};

/** What a timeline's ruler counts in. */
export type TimelineUnits = 'seconds' | 'frames';

/** How a user's change on a timeline came, as a field's. */
export type TimelineChange = {
  /** Whether it ends the gesture: false for a drag's moves and a held key's repeats, true once at
   * the release. An undo step or a save waits for it. */
  last: boolean;
};

/** What {@link createTimeline} makes a timeline from. */
export type TimelineProps = {
  /** The timeline's accessible name: what it's the time of ("Walk clip"). */
  label: string;
  /** The time it spans. */
  range: TimelineRange;
  /** Frames per second: what the keys step by, a drag snaps to and the ruler counts in `'frames'`
   * (default 30). Frame 0 is at time 0. */
  frameRate?: number;
  /** What the ruler counts in (default `'seconds'`). */
  units?: TimelineUnits;
  /** The playhead's time at the start (default the range's start). */
  time?: number;
  /** The user moved the playhead: a drag or a press on the ruler, a key. `setTime` isn't
   * reported. */
  onTimeChange?: (time: number, change: TimelineChange) => void;
  /** Shows the loop bar over the ruler: the part of the range that repeats, or `true` for all of
   * it. The timeline only shows it: its owner plays it. Without it there's no loop bar. */
  loop?: TimelineRange | true;
  /** The user moved the loop range's start, its end or both. `setLoop` isn't reported. */
  onLoopChange?: (loop: TimelineRange, change: TimelineChange) => void;
  /** The part in view changed: a zoom, a scroll, a resize or `setView`. What's drawn on the same
   * time axis beside the timeline follows it. */
  onViewChange?: (view: TimelineRange) => void;
  /** Extra classes for the timeline's element. */
  class?: string | string[];
  /** Extra attributes for the timeline's element. */
  attr?: CMPAttr;
  /** The timeline's element id (default: a generated one, not written to the element). */
  id?: string;
};

/** A timeline {@link createTimeline} made: its CMP and its controls. */
export type Timeline = {
  /** The timeline's element: add it where it goes. */
  cmp: CMPHandle;
  /** Moves the playhead, kept in the range; no `onTimeChange`. Cheap enough for every frame: it
   * writes in place, and a playhead that leaves the part in view takes the view along. */
  setTime: (time: number) => void;
  /** The playhead's time, in seconds */
  getTime: () => number;
  /** Another time to span (another clip): the playhead is kept in it, the view shows all of it, and
   * the loop range is kept where it still fits (one over the whole range stays whole). */
  setRange: (range: TimelineRange & { frameRate?: number }) => void;
  /** Sets the loop range, kept in the range and a frame long at least; `true` for all of it. No
   * `onLoopChange`; nothing on a timeline without a loop bar. */
  setLoop: (loop: TimelineRange | true) => void;
  /** The loop range, or null on a timeline without a loop bar */
  getLoop: () => TimelineRange | null;
  /** What the ruler counts in */
  setUnits: (units: TimelineUnits) => void;
  /** Shows a part of the range, as near as the zoom's limits allow; `true` for all of it. */
  setView: (view: TimelineRange | true) => void;
  /** The part of the range in view */
  getView: () => TimelineRange;
};
