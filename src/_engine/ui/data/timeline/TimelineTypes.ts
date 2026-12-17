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

/** Something on a lane: a point in time, or with an `end` a span. */
export type TimelineItem = {
  /** Its key in its lane: an item with the same id keeps its element, its focus and the
   * selection. */
  id: string;
  /** When it is, or when a span starts, in seconds. */
  time: number;
  /** When a span ends, in seconds. Before `time`, the span runs over the range's end and goes on
   * from its start (a loop's): it's drawn as its two parts. */
  end?: number;
  /** Its text, shown beside a point or in a span as far as there's room (default the lane's
   * label, said but not shown). */
  label?: string;
};

/** The mark a lane's points are drawn with, shown beside its label. */
export type TimelineLaneShape = 'diamond' | 'circle' | 'square' | 'triangle';

/** A row of a timeline: points and spans of one kind. */
export type TimelineLane = {
  /** Its key: a lane with the same id keeps its row. */
  id: string;
  /** Its name, in the column beside the time. */
  label: string;
  /** Its points and spans, in any order. */
  items: readonly TimelineItem[];
  /** Its colour, any CSS one (default the chart series' by its place, `--aek-chart-1` to
   * `-6`). */
  color?: string;
  /** Its mark, so the colour isn't all that tells lanes apart (default by its place). */
  shape?: TimelineLaneShape;
  /** The user adds, moves and deletes its items (default false: they're only shown and
   * selected). */
  editable?: boolean;
  /** What the user adds to it: a point (the default), or a span of five frames. */
  adds?: 'point' | 'span';
  /** The user names its items (`label`): a new one starts with its name's field, which F2 or a
   * double click opens again. Default false. */
  named?: boolean;
  /** A span the user moves may go over the range's end and on from its start, as on a looping
   * clip (default false: it stops at the ends). */
  wraps?: boolean;
};

/** What the user did to a lane's item: a span's `'resize'` moves one of its ends. */
export type TimelineEditAction = 'add' | 'move' | 'resize' | 'rename' | 'delete';

/** What a timeline's `onChange` gets with a lane's items. */
export type TimelineItemsChange = TimelineChange & {
  /** The lane's id. */
  lane: string;
  /** The id of the item it was done to: an added one's is new in its lane. */
  item: string;
  /** What was done. */
  action: TimelineEditAction;
  /** The lane's items before this step, or with `last: true` before the gesture's first step. */
  prev: TimelineItem[];
};

/** An item on a timeline: its lane's id and its own. */
export type TimelineItemRef = {
  /** Its lane's id. */
  lane: string;
  /** Its id in the lane. */
  item: string;
};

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
  /** The rows under the ruler. */
  lanes?: readonly TimelineLane[];
  /** The user edited a lane's items (`editable`): all of them after it, in time order. Each step of
   * a drag or a held key with `last: false`, then once with `last: true`; an add, a name and a
   * delete once. The timeline shows the edit by itself; `setLanes` with other items takes it back.
   * An item keeps the fields the app gave it beside these. */
  onChange?: (items: TimelineItem[], change: TimelineItemsChange) => void;
  /** The item selected at the start. */
  selected?: TimelineItemRef | null;
  /** The user selected an item (a click, the arrows, Space) or none (a click beside them), or
   * `setLanes` took the selected one away. `setSelected` isn't reported. */
  onSelectionChange?: (selected: TimelineItemRef | null) => void;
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
  /** Sets the rows: lanes and items are kept by id, and only what changed is written. */
  setLanes: (lanes: readonly TimelineLane[]) => void;
  /** Selects an item, or none; no `onSelectionChange` */
  setSelected: (selected: TimelineItemRef | null) => void;
  /** The selected item, or null */
  getSelected: () => TimelineItemRef | null;
  /** Lights an item up for a moment: the playhead passed it, an event fired. */
  flash: (lane: string, item: string) => void;
  /** What the ruler counts in */
  setUnits: (units: TimelineUnits) => void;
  /** Shows a part of the range, as near as the zoom's limits allow; `true` for all of it. */
  setView: (view: TimelineRange | true) => void;
  /** The part of the range in view */
  getView: () => TimelineRange;
};
