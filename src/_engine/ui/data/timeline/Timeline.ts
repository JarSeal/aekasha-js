// The timeline (p383 V2): a ruler in seconds or frames with a playhead to drag, a loop bar and
// lanes of points and spans, zoomed about the pointer and scrolled. The zoom and the scroll are
// TimelineView.ts', the ticks TimelineRuler.ts', the loop bar TimelineLoop.ts', the lanes
// TimelineLanes.ts', the sliders' keys and ARIA TimelineSlider.ts'.
import { createPointerDrag } from '../../forms/PointerDrag';
import { CMP, classes } from '../../core/CMP';
import { createElem, useCollectionKey } from '../CollectionParts';
import { createTimelineLanes } from './TimelineLanes';
import { createTimelineLoop, type TimelineLoop } from './TimelineLoop';
import { clamp, getFrame, getMaxZoom, snapToFrame } from './TimelineMath';
import { createTimelineRuler } from './TimelineRuler';
import { createGesture, createTimeSlider } from './TimelineSlider';
import type { Timeline, TimelineProps, TimelineRange } from './TimelineTypes';
import { createTimelineView } from './TimelineView';
import './Timeline.scss';
import '../../styles/kit.scss';

const DEFAULT_FRAME_RATE = 30;
/** The ARIA's writes while code moves the playhead, at most this often: a screen reader says each
 * one of a focused slider */
const ARIA_INTERVAL_MS = 1000;
/** A zoom key's step */
const ZOOM_STEP = 1.5;
/** A press this near the playhead grabs it where it is, px */
const HEAD_REACH = 6;

/** A range the timeline can span: its end never before its start */
const readRange = (range: TimelineRange): TimelineRange => ({
  start: range.start,
  end: Math.max(range.start, range.end),
});

// p383 V2
/**
 * Creates a timeline: a ruler over a time range with a playhead the user drags, a loop bar, lanes
 * of points and spans, and zoom and scroll. It shows a time and reports the user's moves; its owner
 * plays. Every time is in seconds, and the frames (`frameRate`) are what a drag snaps to and a key
 * steps by.
 * - Pointer: a press on the ruler moves the playhead there and drags it, frame by frame (Alt
 *   between them). On the loop bar, a press on an end drags it, one on the band moves both, one
 *   beside the band brings the nearer end there; a double click on the band loops the whole range
 *   again. Ctrl or ⌘ + the wheel (a trackpad's pinch) zooms about the pointer, Shift + the wheel
 *   scrolls along the time. A drag past an edge scrolls. A click on an item selects it, one beside
 *   them on a lane selects none. On an `editable` lane, a drag moves an item frame by frame (Alt
 *   between them) and one on a span's end moves that end; a double click beside the items adds one
 *   there, one on an item of a `named` lane opens its name.
 * - Keys: on the playhead and on each end of the loop range, the arrows move a frame, with Shift
 *   10, PageUp and PageDown 10, Home and End to its own ends; each keyup ends the gesture. On the
 *   playhead, `+` and `-` zoom about it and `0` shows the whole range. Each lane is one tab stop:
 *   Left and Right go to the item before and after, Up and Down to the nearest one in the lane above
 *   and below, Home and End to the lane's first and last, each selecting it; Space selects the one
 *   with the focus. On an `editable` lane, Alt + Left and Right move the item a frame, Alt + Up and
 *   Down a span's end (with Shift 10), each keyup ending the gesture; Enter adds an item at the
 *   playhead, Delete or Backspace deletes it, F2 opens its name (Enter or a blur keeps the text,
 *   Escape doesn't, and takes a new item away again). The keys it uses reach no key binding.
 * - While `setTime` moves a playhead that's in view, zoomed in, the view turns a page with it; a
 *   user who scrolled away from it is left there.
 * - Parts: `.aekTimeline` with `.aekTimeline__scroll` (the box that scrolls) holding
 *   `.aekTimeline__corner` (the time's readout, `__seconds` and `__frames`), `.aekTimeline__loop`
 *   (`data-whole`, `data-moving`; `__loopBand` and two `__loopHandle`s, `data-end`),
 *   `.aekTimeline__ruler` with its `__tick`s and `__tickLabel`s, `.aekTimeline__playhead` with its
 *   `__playheadLine` and `__playheadHead`, `.aekTimeline__loopArea` (the loop range behind the
 *   lanes), and per lane a `.aekTimeline__laneLabel` (its `__mark` and `__laneName`) and a
 *   `.aekTimeline__lane` (both `data-shape`) with its `__item`s (`data-span`, `data-across`,
 *   `aria-selected`, `data-flash`; `__mark`, `__itemLabel`) and the `__itemRest` of a span across
 *   the range's end. On an editable lane (`data-editable`), a span's two `__grip`s (`data-end`)
 *   and the `__name` field.
 * - Custom properties (read on any ancestor, the token as the fallback):
 *   `--aek-timeline-label-width` (the column beside the time, default 112 px at the default size),
 *   `--aek-timeline-max-height` (the box scrolls past it, default none), `--aek-timeline-bg`
 *   (default the surface: what the fixed parts cover the scrolled ones with),
 *   `--aek-timeline-playhead-color` (default the accent), `--aek-timeline-loop-color` (default the
 *   controls' border).
 * - ARIA: a `group` named by `label` with the playhead and the loop range's ends as `slider`s
 *   ("Playhead", "Loop start", "Loop end"), their values in seconds and their text the time and
 *   the frame. While code moves the playhead its value is written at most once a second, so a
 *   screen reader on it isn't flooded. The ruler, the band and the readout are `aria-hidden`. A lane
 *   with items is a `listbox` named by its label, its items `option`s in time order, each named by
 *   its label, its time and its frame. A key's move and a delete are announced.
 * - Motion: an item's flash fades out over `--aek-motion-slow` (under reduced motion it's shown and
 *   gone, without the fade).
 * @example
 * ```ts
 * const timeline = createTimeline({
 *   label: 'Walk clip',
 *   range: { start: 0, end: clip.duration },
 *   frameRate: 30,
 *   loop: true,
 *   onTimeChange: (time, { last }) => {
 *     player.isHeld = !last;
 *     player.time = time;
 *   },
 *   onLoopChange: (loop) => {
 *     player.loop = loop;
 *   },
 *   lanes: [
 *     { id: 'steps', label: 'Footsteps', items: [{ id: 'left', time: 0.2, label: 'footL' }] },
 *     { id: 'contacts', label: 'Left foot', items: [{ id: 'plant', time: 0.9, end: 0.4 }] },
 *   ],
 * });
 * panel.add(timeline.cmp);
 * // Every frame
 * timeline.setTime(player.time);
 * ```
 */
export const createTimeline = (props: TimelineProps): Timeline => {
  let range = readRange(props.range);
  let frameRate = props.frameRate ?? DEFAULT_FRAME_RATE;
  let units = props.units ?? 'seconds';
  let time = clamp(props.time ?? range.start, range.start, range.end);

  const getRange = () => range;
  const getFrameRate = () => frameRate;
  const toPercent = (at: number) => {
    const duration = range.end - range.start;
    return duration > 0 ? ((at - range.start) / duration) * 100 : 0;
  };

  const cmp = CMP({
    id: props.id,
    idAttr: props.id !== undefined,
    class: classes('aekTimeline', props.class),
    attr: { ...props.attr, role: 'group', 'aria-label': props.label },
    onRemoveCmp: () => {
      if (ariaTimer !== null) clearTimeout(ariaTimer);
      ariaTimer = null;
      drag.dispose();
      playhead.dispose();
      playhead.elem.removeEventListener('keydown', onZoomKey);
      loop?.dispose();
      lanes.dispose();
      view.dispose();
    },
  });

  // --- The parts. The playhead comes first in the page (the tab order), over the others by its
  // layer ---

  const scroller = createElem('div', 'aekTimeline__scroll');
  const content = createElem('div', 'aekTimeline__content');
  const addTrack = (parent: HTMLElement) => {
    const track = createElem('div', 'aekTimeline__track');
    parent.append(track);
    return track;
  };
  const overlay = createElem('div', 'aekTimeline__overlay');
  const playheadElem = createElem('div', 'aekTimeline__playhead');
  addTrack(overlay).append(playheadElem);
  const corner = createElem('div', 'aekTimeline__corner');
  corner.setAttribute('aria-hidden', 'true');
  const secondsText = document.createTextNode('');
  const framesText = document.createTextNode('');
  const secondsElem = createElem('span', 'aekTimeline__seconds');
  const framesElem = createElem('span', 'aekTimeline__frames');
  secondsElem.append(secondsText);
  framesElem.append(framesText);
  corner.append(secondsElem, framesElem);
  const ruler = createElem('div', 'aekTimeline__ruler');
  ruler.setAttribute('aria-hidden', 'true');
  const rulerTrack = addTrack(ruler);
  const loopBar = props.loop ? createElem('div', 'aekTimeline__loop') : null;
  const ground = createElem('div', 'aekTimeline__ground');
  const loopArea = createElem('div', 'aekTimeline__loopArea');
  addTrack(ground).append(loopArea);
  content.append(ground, overlay, corner);
  if (loopBar) content.append(loopBar);
  content.append(ruler);
  content.toggleAttribute('data-loop', loopBar !== null);
  scroller.append(content);
  cmp.elem.append(scroller);

  // --- The playhead ---

  const gesture = createGesture((last) => props.onTimeChange?.(time, { last }));
  const playhead = createTimeSlider({
    class: 'aekTimeline__playheadHead',
    label: 'Playhead',
    getFrameRate,
    get: () => time,
    getLimits: getRange,
    onKeyMove: (next) => moveTo(next),
    onKeyEnd: () => gesture.end(),
  });
  playheadElem.append(createElem('span', 'aekTimeline__playheadLine'), playhead.elem);

  /** What the readout shows: a hundredth and a frame, so equal texts aren't made again */
  let shownHundredths = NaN;
  let shownFrame = NaN;

  const drawTime = () => {
    playheadElem.style.transform = `translateX(${toPercent(time)}%)`;
    const hundredths = Math.round(time * 100);
    if (hundredths !== shownHundredths) {
      shownHundredths = hundredths;
      secondsText.data = `${(hundredths / 100).toFixed(2)} s`;
    }
    const frame = getFrame(time, frameRate);
    if (frame !== shownFrame) {
      shownFrame = frame;
      framesText.data = `f ${frame}`;
    }
  };

  let ariaTimer: ReturnType<typeof setTimeout> | null = null;
  /** The time the ARIA says */
  let saidTime = NaN;

  const writeAria = () => {
    saidTime = time;
    playhead.writeAria();
  };
  const onAriaTimer = () => {
    ariaTimer = null;
    if (saidTime !== time) writeAriaSparsely();
  };
  /** At once, then not again before the interval is over */
  const writeAriaSparsely = () => {
    if (ariaTimer !== null) return;
    writeAria();
    ariaTimer = setTimeout(onAriaTimer, ARIA_INTERVAL_MS);
  };

  /** A user's move */
  const moveTo = (next: number) => {
    if (next !== time) {
      time = next;
      drawTime();
      writeAria();
      gesture.move();
    }
    view.reveal(time);
  };

  // --- The zoom and the scroll ---

  const tickView = { range, frameRate, units, viewStart: 0, viewEnd: 0, pxPerSecond: 0 };
  const ticks = createTimelineRuler(rulerTrack);
  const drawRuler = () => {
    tickView.range = range;
    tickView.frameRate = frameRate;
    tickView.units = units;
    tickView.viewStart = view.getStart();
    tickView.viewEnd = view.getEnd();
    tickView.pxPerSecond = view.getPxPerSecond();
    ticks.draw(tickView);
  };
  const getView = (): TimelineRange => ({ start: view.getStart(), end: view.getEnd() });

  const view = createTimelineView({
    scroller,
    content,
    track: rulerTrack,
    getRange,
    getMaxZoom: (width) => getMaxZoom(range, frameRate, width),
    onChange: () => {
      drawRuler();
      props.onViewChange?.(getView());
    },
  });

  const onZoomKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '+' || e.key === '=') view.zoomAbout(time, ZOOM_STEP);
    else if (e.key === '-') view.zoomAbout(time, 1 / ZOOM_STEP);
    else if (e.key === '0') view.show(null);
    else return;
    useCollectionKey(e);
  };
  playhead.elem.addEventListener('keydown', onZoomKey);

  // --- The ruler's drag ---

  /** How far from the playhead the press was, when it was on its head: no jump under it */
  let grabOffset = 0;
  const dragTo = (e: PointerEvent) => {
    const raw = view.getTimeAt(e.clientX) - grabOffset;
    moveTo(e.altKey ? clamp(raw, range.start, range.end) : snapToFrame(raw, frameRate, range));
  };
  const drag = createPointerDrag(ruler, {
    canPress: () => true,
    onPress: (e) => {
      const distance = view.getTimeAt(e.clientX) - time;
      grabOffset = Math.abs(distance) * view.getPxPerSecond() <= HEAD_REACH ? distance : 0;
      playhead.elem.focus({ preventScroll: true });
      dragTo(e);
    },
    onMove: dragTo,
    onEnd: () => gesture.end(),
  });

  // --- The loop bar ---

  const loop: TimelineLoop | null = loopBar
    ? createTimelineLoop({
        bar: loopBar,
        track: addTrack(loopBar),
        area: loopArea,
        getRange,
        getFrameRate,
        toPercent,
        getTimeAt: view.getTimeAt,
        onMove: view.reveal,
        onChange: (next, last) => props.onLoopChange?.(next, { last }),
      })
    : null;
  if (loop && props.loop && props.loop !== true) loop.set(props.loop);
  if (loop) loop.draw();
  else ground.remove();

  // --- The lanes ---

  const lanes = createTimelineLanes({
    content,
    id: cmp.id,
    getRange,
    getFrameRate,
    toPercent,
    getTimeAt: view.getTimeAt,
    getTime: () => time,
    reveal: view.reveal,
    onChange: (items, change) => props.onChange?.(items, change),
    onSelect: (selected) => props.onSelectionChange?.(selected),
    onFocusLost: () => playhead.elem.focus({ preventScroll: true }),
  });
  if (props.lanes) lanes.set(props.lanes);
  if (props.selected) lanes.setSelected(props.selected);

  drawTime();
  writeAria();
  drawRuler();

  return {
    cmp,
    setTime: (next) => {
      const kept = clamp(next, range.start, range.end);
      if (kept === time) return;
      const from = time;
      time = kept;
      drawTime();
      writeAriaSparsely();
      view.follow(from, time);
    },
    getTime: () => time,
    setRange: (next) => {
      const keptLoop = loop && !loop.isWhole() ? loop.get() : null;
      range = readRange(next);
      frameRate = next.frameRate ?? frameRate;
      time = clamp(time, range.start, range.end);
      shownFrame = NaN;
      const isLoopInside = keptLoop && keptLoop.start < range.end && keptLoop.end > range.start;
      loop?.set(isLoopInside ? keptLoop : range);
      lanes.draw();
      drawTime();
      writeAria();
      view.show(null);
    },
    setLoop: (next) => loop?.set(next === true ? range : next),
    getLoop: () => loop?.get() ?? null,
    setLanes: lanes.set,
    setSelected: lanes.setSelected,
    getSelected: lanes.getSelected,
    flash: lanes.flash,
    setUnits: (next) => {
      units = next;
      drawRuler();
    },
    setView: (next) => view.show(next === true ? null : next),
    getView,
  };
};
