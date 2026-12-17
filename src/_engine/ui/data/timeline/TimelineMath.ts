// The timeline's arithmetic (p383 V2): frames, the ruler's nice steps, a time's text and the zoom.
// Pure: no DOM, nothing at load.
import { formatTick, getNiceStep, getStepDecimals } from '../graphs/ChartScale';
import type { TimelineItem, TimelineRange, TimelineUnits } from './TimelineTypes';

/** A time this close to a frame (in frames) is on it: 0.1 + 0.2 at 10 fps is frame 3 */
const FRAME_EPSILON = 1e-6;
/** The room a labelled tick gets at least, px */
const MIN_TICK_WIDTH = 64;
/** A frame's width at the closest zoom, px */
const MAX_FRAME_WIDTH = 40;

/**
 * The ruler's steps: a labelled tick every `step` (in the ruler's unit), each cut into `parts`.
 * @internal
 */
export type RulerStep = { step: number; parts: number; decimals: number };

/**
 * A value kept between two others (`min` when they cross)
 * @internal
 */
export const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

/**
 * The frame a time is in, counted from time 0 (a time a hair under a frame is that frame's)
 * @internal
 */
export const getFrame = (time: number, frameRate: number) =>
  Math.floor(time * frameRate + FRAME_EPSILON) || 0;

/**
 * A time moved to its nearest frame, kept in the range (whose ends needn't be on a frame)
 * @internal
 */
export const snapToFrame = (time: number, frameRate: number, range: TimelineRange) =>
  clamp(Math.round(time * frameRate) / frameRate, range.start, range.end);

/**
 * A time moved by whole frames, onto a frame: from between two, a step goes to the next one on its
 * side. Kept in the range.
 * @internal
 */
export const stepFrames = (
  time: number,
  frames: number,
  frameRate: number,
  range: TimelineRange
) => {
  const at = time * frameRate;
  const from = frames > 0 ? Math.floor(at + FRAME_EPSILON) : Math.ceil(at - FRAME_EPSILON);
  return clamp((from + frames) / frameRate, range.start, range.end);
};

/**
 * The frames a slider's key moves by (the APG's: the arrows 1, Shift 10, PageUp and PageDown 10);
 * null for another key
 * @internal
 */
export const getKeyFrames = (e: KeyboardEvent) => {
  if (e.altKey) return null;
  const step = e.shiftKey ? 10 : 1;
  switch (e.key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return step;
    case 'ArrowLeft':
    case 'ArrowDown':
      return -step;
    case 'PageUp':
      return 10;
    case 'PageDown':
      return -10;
    default:
      return null;
  }
};

/**
 * The ruler's step at a scale: the nicest one whose labels don't touch. Frames are whole (1, 2, 5,
 * 10, …); a step's parts are too.
 * @internal
 * @param pxPerUnit how wide one unit (a second, or a frame) is drawn
 */
export const getRulerStep = (units: TimelineUnits, pxPerUnit: number): RulerStep => {
  const smallest = MIN_TICK_WIDTH / Math.max(pxPerUnit, 1e-9);
  let step = getNiceStep(smallest, 1);
  // 2.5 frames is no frame
  if (units === 'frames') step = step < 1 ? 1 : step === 2.5 ? 5 : step;
  const digit = Math.round((step / 10 ** Math.floor(Math.log10(step) + 1e-9)) * 10) / 10;
  let parts = digit === 2 ? 4 : 5;
  if (units === 'frames' && step % parts !== 0) parts = step;
  return { step, parts, decimals: getStepDecimals(step) };
};

/**
 * A tick's text: the number alone, the readout names the unit
 * @internal
 */
export const formatRulerTick = (value: number, step: RulerStep) => formatTick(value, step.decimals);

/**
 * The closest zoom (the range's width over the box's): a frame 40 px wide, never under 1
 * @internal
 */
export const getMaxZoom = (range: TimelineRange, frameRate: number, width: number) =>
  Math.max(1, ((range.end - range.start) * frameRate * MAX_FRAME_WIDTH) / Math.max(1, width));

/**
 * Where an item is drawn, in seconds: from `start` to `end` (the same for a point), and for a span
 * across the range's end the rest of it, from the range's start to `restEnd` (else NaN)
 * @internal
 */
export type TimelineItemPlace = { start: number; end: number; restEnd: number };

/**
 * An item's place in a range; null when it's outside it
 * @internal
 */
export const getItemPlace = (
  item: Pick<TimelineItem, 'time' | 'end'>,
  range: TimelineRange
): TimelineItemPlace | null => {
  const { time, end } = item;
  const isInside = time >= range.start && time <= range.end;
  if (end === undefined) return isInside ? { start: time, end: time, restEnd: NaN } : null;
  if (end < time) {
    // Across the end: the part up to it, then the rest
    return {
      start: clamp(time, range.start, range.end),
      end: range.end,
      restEnd: clamp(end, range.start, range.end),
    };
  }
  if (time > range.end || end < range.start) return null;
  return { start: Math.max(time, range.start), end: Math.min(end, range.end), restEnd: NaN };
};

/** A value brought into `[0, length)` */
const wrap = (value: number, length: number) => value - Math.floor(value / length) * length;

/**
 * A time moved to its nearest frame, beside the range too: past an end it's on the frames of the
 * next time around
 * @internal
 */
export const snapAround = (time: number, frameRate: number, range: TimelineRange) => {
  const duration = range.end - range.start;
  const shift = time > range.end ? duration : time < range.start ? -duration : 0;
  return Math.round((time - shift) * frameRate) / frameRate + shift;
};

/**
 * What a move or an end's drag takes hold of: a point or a whole span, or one end of a span
 * @internal
 */
export type TimelineItemPart = 'both' | 'start' | 'end';

/**
 * A span's length, one across the range's end too
 * @internal
 */
export const getSpanLength = (item: Pick<TimelineItem, 'time' | 'end'>, range: TimelineRange) => {
  const length = (item.end ?? item.time) - item.time;
  return length < 0 ? length + range.end - range.start : length;
};

/**
 * An item's times with a part of it moved to `target` (its start, or for `'end'` its end, counted on
 * past the range for a span across it), kept in the range, or around its end with `wraps`. A span
 * stays a frame long and, across the end, a frame short of the whole range.
 * @internal
 */
export const moveItem = (
  item: Pick<TimelineItem, 'time' | 'end'>,
  part: TimelineItemPart,
  target: number,
  { range, frame, wraps }: { range: TimelineRange; frame: number; wraps: boolean }
): Pick<TimelineItem, 'time' | 'end'> => {
  if (item.end === undefined) return { time: clamp(target, range.start, range.end) };
  const duration = range.end - range.start;
  const length = getSpanLength(item, range);
  const isAround = (wraps || item.end < item.time) && duration > 0;
  /** From unwrapped ends to the item's */
  const read = (start: number, end: number) => {
    if (!isAround) return { time: start, end };
    const time = range.start + wrap(start - range.start, duration);
    const last = time + (end - start);
    return { time, end: last > range.end + FRAME_EPSILON * frame ? last - duration : last };
  };
  if (part === 'start') {
    const end = item.time + length;
    const least = isAround ? end - (duration - frame) : range.start;
    const start = clamp(target, least, Math.max(least, end - frame));
    return read(start, end);
  }
  if (part === 'end') {
    const most = isAround ? item.time + duration - frame : range.end;
    return read(item.time, Math.min(most, Math.max(item.time + frame, target)));
  }
  // One as long as the range has nowhere to go
  if (length > duration - frame) return { time: item.time, end: item.end };
  if (isAround) return read(target, target + length);
  const start = clamp(target, range.start, range.end - length);
  return { time: start, end: start + length };
};
