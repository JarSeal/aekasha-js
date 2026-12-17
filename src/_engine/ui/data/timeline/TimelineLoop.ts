// The timeline's loop bar (p383 V2): the part of the range that repeats, a band with a handle at
// each end. It's always there, over the whole range until the user narrows it.
import { createPointerDrag } from '../../forms/PointerDrag';
import { createElem } from '../CollectionParts';
import { clamp, snapToFrame } from './TimelineMath';
import { createGesture, createTimeSlider } from './TimelineSlider';
import type { TimelineRange } from './TimelineTypes';

/** What a press moves */
type LoopPart = 'start' | 'end' | 'both';

/**
 * Makes a loop bar.
 * @internal
 */
export const createTimelineLoop = (props: {
  /** The bar: where a press counts */
  bar: HTMLElement;
  /** What the range is drawn across, in the bar */
  track: HTMLElement;
  /** The narrowed part's ground behind the lanes */
  area: HTMLElement;
  getRange: () => TimelineRange;
  getFrameRate: () => number;
  toPercent: (time: number) => number;
  getTimeAt: (clientX: number) => number;
  /** A key or a drag moved an end: keep it in view */
  onMove: (time: number) => void;
  onChange: (loop: TimelineRange, last: boolean) => void;
}) => {
  const { bar, track, getRange, getFrameRate } = props;
  const loop: TimelineRange = { ...getRange() };

  /** A frame, or the whole of a range shorter than one */
  const getShortest = () =>
    Math.min(1 / getFrameRate(), Math.max(0, getRange().end - getRange().start));
  const gesture = createGesture((last) => props.onChange({ ...loop }, last));

  const getLimits = (part: 'start' | 'end'): TimelineRange =>
    part === 'start'
      ? { start: getRange().start, end: Math.max(getRange().start, loop.end - getShortest()) }
      : { start: Math.min(getRange().end, loop.start + getShortest()), end: getRange().end };

  const band = createElem('span', 'aekTimeline__loopBand');
  const makeHandle = (part: 'start' | 'end') =>
    createTimeSlider({
      class: 'aekTimeline__loopHandle',
      label: part === 'start' ? 'Loop start' : 'Loop end',
      getFrameRate,
      get: () => loop[part],
      getLimits: () => getLimits(part),
      onKeyMove: (time) => {
        moveEnd(part, time);
        props.onMove(time);
      },
      onKeyEnd: () => gesture.end(),
    });
  const start = makeHandle('start');
  const end = makeHandle('end');
  start.elem.setAttribute('data-end', 'start');
  end.elem.setAttribute('data-end', 'end');
  track.append(band, start.elem, end.elem);

  const isWhole = () => loop.start <= getRange().start && loop.end >= getRange().end;

  const draw = () => {
    const from = props.toPercent(loop.start);
    const to = props.toPercent(loop.end);
    band.style.left = `${from}%`;
    band.style.width = `${to - from}%`;
    start.elem.style.left = `${from}%`;
    end.elem.style.left = `${to}%`;
    props.area.style.left = band.style.left;
    props.area.style.width = band.style.width;
    props.area.toggleAttribute('hidden', isWhole());
    bar.toggleAttribute('data-whole', isWhole());
    start.writeAria();
    end.writeAria();
  };

  /** A user's move: drawn and reported when it changes something */
  const moveTo = (from: number, to: number) => {
    if (from === loop.start && to === loop.end) return;
    loop.start = from;
    loop.end = to;
    draw();
    gesture.move();
  };

  const moveEnd = (part: 'start' | 'end', time: number) => {
    const limits = getLimits(part);
    const kept = clamp(time, limits.start, limits.end);
    moveTo(part === 'start' ? kept : loop.start, part === 'end' ? kept : loop.end);
  };

  let part: LoopPart = 'start';
  /** The press's time less the moved end's (the band: its start's): no jump under the pointer */
  let offset = 0;

  const getPressedPart = (e: PointerEvent): LoopPart => {
    const target = e.target as Node;
    if (start.elem.contains(target)) return 'start';
    if (end.elem.contains(target)) return 'end';
    if (band.contains(target)) return 'both';
    return props.getTimeAt(e.clientX) < loop.start ? 'start' : 'end';
  };

  const drag = createPointerDrag(bar, {
    canPress: () => true,
    onPress: (e) => {
      part = getPressedPart(e);
      const isGrabbed = e.target !== bar && e.target !== track;
      offset = isGrabbed ? props.getTimeAt(e.clientX) - loop[part === 'end' ? 'end' : 'start'] : 0;
      bar.setAttribute('data-moving', part);
      (part === 'end' ? end : start).elem.focus({ preventScroll: true });
      if (!isGrabbed) moveBy(e);
    },
    onMove: (e) => moveBy(e),
    onEnd: () => {
      bar.removeAttribute('data-moving');
      gesture.end();
    },
  });

  const moveBy = (e: PointerEvent) => {
    const range = getRange();
    const raw = props.getTimeAt(e.clientX) - offset;
    const time = e.altKey
      ? clamp(raw, range.start, range.end)
      : snapToFrame(raw, getFrameRate(), range);
    if (part !== 'both') {
      moveEnd(part, time);
      props.onMove(loop[part]);
      return;
    }
    const length = loop.end - loop.start;
    const from = Math.min(time, range.end - length);
    moveTo(from, from + length);
  };

  const onDoubleClick = () => {
    const range = getRange();
    moveTo(range.start, range.end);
    gesture.end();
  };
  band.addEventListener('dblclick', onDoubleClick);

  /** From code: kept in the range and a frame long, nothing reported */
  const set = (next: TimelineRange) => {
    const range = getRange();
    const shortest = getShortest();
    loop.start = clamp(next.start, range.start, range.end - shortest);
    loop.end = clamp(next.end, loop.start + shortest, range.end);
    draw();
  };

  return {
    get: (): TimelineRange => ({ ...loop }),
    set,
    isWhole,
    draw,
    dispose: () => {
      drag.dispose();
      start.dispose();
      end.dispose();
      band.removeEventListener('dblclick', onDoubleClick);
    },
  };
};

/**
 * A loop bar `createTimelineLoop` made.
 * @internal
 */
export type TimelineLoop = ReturnType<typeof createTimelineLoop>;
