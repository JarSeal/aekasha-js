// The timeline's lanes (p383 V2): a row per lane with its points and spans, each lane a listbox
// with one tab stop and one selection across them all. Rows and items are kept by id, so new data
// keeps the focus and the selection and writes only what changed.
import { createFlash } from '../../forms/binding/BindingScheduler';
import { createElem, placeElems, useCollectionKey, writeAttr } from '../CollectionParts';
import { getFrame, getItemPlace } from './TimelineMath';
import { getSpokenTime } from './TimelineSlider';
import { createTimelineLaneEdit } from './TimelineLaneEdit';
import type {
  TimelineItem,
  TimelineItemRef,
  TimelineItemsChange,
  TimelineLane,
  TimelineLaneShape,
  TimelineRange,
} from './TimelineTypes';

const SHAPES: readonly TimelineLaneShape[] = ['diamond', 'circle', 'square', 'triangle'];
const CHART_COLORS = 6;

/**
 * An item's elements
 * @internal
 */
export type TimelineItemView = {
  item: TimelineItem;
  lane: TimelineLaneView;
  elem: HTMLElement;
  text: Text;
  /** A span's part after the range's end, made when it first has one */
  rest: HTMLElement | null;
  /** An editable span's ends, to drag: the end's is in `rest` while there's one */
  grips: { start: HTMLElement; end: HTMLElement } | null;
  flash: ReturnType<typeof createFlash>;
};

/**
 * A lane's elements and its items in time order
 * @internal
 */
export type TimelineLaneView = {
  lane: TimelineLane;
  label: HTMLElement;
  labelText: Text;
  row: HTMLElement;
  /** The listbox, across the range */
  track: HTMLElement;
  items: Map<string, TimelineItemView>;
  order: TimelineItemView[];
  /** The item Tab goes to */
  stop: TimelineItemView | null;
};

const writeStyle = (elem: HTMLElement, name: 'left' | 'width' | 'maxWidth', value: string) => {
  if (elem.style[name] !== value) elem.style[name] = value;
};

/**
 * An item as assistive tech says it: "footL, 0.50 seconds, frame 15"
 * @internal
 */
export const getItemName = (view: TimelineItemView, frameRate: number) => {
  const { time, end, label } = view.item;
  const name = label ?? view.lane.lane.label;
  if (end === undefined) return `${name}, ${getSpokenTime(time, frameRate)}`;
  const frames = `frames ${getFrame(time, frameRate)} to ${getFrame(end, frameRate)}`;
  const across = end < time ? ', across the end' : '';
  return `${name}, ${time.toFixed(2)} to ${end.toFixed(2)} seconds, ${frames}${across}`;
};

const createGrip = (end: 'start' | 'end') => {
  const grip = createElem('span', 'aekTimeline__grip');
  grip.setAttribute('data-end', end);
  return grip;
};

/**
 * Makes a timeline's lanes in its grid.
 * @internal
 */
export const createTimelineLanes = (props: {
  /** The grid the rows go in, after what it holds */
  content: HTMLElement;
  /** The ids' prefix */
  id: string;
  getRange: () => TimelineRange;
  getFrameRate: () => number;
  toPercent: (time: number) => number;
  getTimeAt: (clientX: number) => number;
  /** The playhead's time: where Enter adds an item */
  getTime: () => number;
  /** Scrolls a moved item's time into view */
  reveal: (time: number) => void;
  onChange: (items: TimelineItem[], change: TimelineItemsChange) => void;
  /** The user's selection, and one new data took away */
  onSelect: (selected: TimelineItemRef | null) => void;
  /** The focus was on an item that's gone, with no other in its lane */
  onFocusLost: () => void;
}) => {
  const { content } = props;
  /** The grid's own parts, which stay before the rows */
  const before = [...content.children] as HTMLElement[];
  const lanes = new Map<string, TimelineLaneView>();
  let laneOrder: TimelineLaneView[] = [];
  let selected: TimelineItemView | null = null;
  let laneCount = 0;

  const createLane = (lane: TimelineLane): TimelineLaneView => {
    const label = createElem('div', 'aekTimeline__laneLabel');
    label.id = `${props.id}__lane-${++laneCount}`;
    const mark = createElem('span', 'aekTimeline__mark');
    const name = createElem('span', 'aekTimeline__laneName');
    const labelText = document.createTextNode('');
    name.append(labelText);
    label.append(mark, name);
    const row = createElem('div', 'aekTimeline__lane');
    const track = createElem('div', 'aekTimeline__track');
    row.append(track);
    return { lane, label, labelText, row, track, items: new Map(), order: [], stop: null };
  };

  const createItem = (item: TimelineItem, lane: TimelineLaneView): TimelineItemView => {
    const elem = createElem('div', 'aekTimeline__item');
    elem.setAttribute('role', 'option');
    elem.setAttribute('aria-selected', 'false');
    elem.setAttribute('tabindex', '-1');
    const name = createElem('span', 'aekTimeline__itemLabel');
    const text = document.createTextNode('');
    name.append(text);
    elem.append(createElem('span', 'aekTimeline__mark'), name);
    return { item, lane, elem, text, rest: null, grips: null, flash: createFlash(elem) };
  };

  const removeItem = (view: TimelineItemView) => {
    view.flash.dispose();
    view.elem.remove();
    view.rest?.remove();
    view.lane.items.delete(view.item.id);
  };

  const isShown = (view: TimelineItemView) => !view.elem.hasAttribute('hidden');

  /** A span's part from the range's start */
  const drawRest = (view: TimelineItemView, restEnd: number) => {
    if (Number.isNaN(restEnd)) {
      view.rest?.remove();
      view.rest = null;
      return;
    }
    if (!view.rest) {
      view.rest = createElem('div', 'aekTimeline__itemRest');
      view.rest.setAttribute('aria-hidden', 'true');
    }
    writeStyle(view.rest, 'width', `${props.toPercent(restEnd)}%`);
  };

  /** An editable span's ends, each in the part it's the end of */
  const drawGrips = (view: TimelineItemView, isWanted: boolean) => {
    if (!isWanted) {
      view.grips?.start.remove();
      view.grips?.end.remove();
      view.grips = null;
      return;
    }
    view.grips ??= { start: createGrip('start'), end: createGrip('end') };
    const last = view.rest ?? view.elem;
    if (view.grips.start.parentNode !== view.elem) view.elem.append(view.grips.start);
    if (view.grips.end.parentNode !== last) last.append(view.grips.end);
  };

  /** Places a lane's items and writes their texts, in time order */
  const drawItems = (lane: TimelineLaneView) => {
    const range = props.getRange();
    const frameRate = props.getFrameRate();
    lane.order = [...lane.items.values()].sort((a, b) => a.item.time - b.item.time);
    const elems: HTMLElement[] = [];
    /** Where the next item's label has to end: from the last item to the first */
    let nextLeft: number | null = null;
    for (let i = lane.order.length - 1; i >= 0; i--) {
      const view = lane.order[i];
      const place = getItemPlace(view.item, range);
      const isSpan = view.item.end !== undefined;
      view.elem.toggleAttribute('hidden', place === null);
      view.elem.toggleAttribute('data-span', isSpan);
      drawRest(view, place ? place.restEnd : NaN);
      drawGrips(view, isSpan && Boolean(lane.lane.editable));
      view.elem.toggleAttribute('data-across', view.rest !== null);
      const label = view.item.label ?? '';
      if (view.text.data !== label) view.text.data = label;
      writeAttr(view.elem, 'aria-label', getItemName(view, frameRate));
      elems.unshift(view.elem);
      if (view.rest) elems.splice(1, 0, view.rest);
      if (!place) continue;
      const left = props.toPercent(place.start);
      writeStyle(view.elem, 'left', `${left}%`);
      writeStyle(view.elem, 'width', isSpan ? `${props.toPercent(place.end) - left}%` : '');
      // A point's label goes as far as the next item (the last one's past the end's inset)
      const room = nextLeft === null ? 'none' : `${nextLeft - left}%`;
      writeStyle(view.elem, 'maxWidth', isSpan ? 'none' : room);
      nextLeft = left;
    }
    placeElems(lane.track, elems);
    // An empty listbox has nothing to choose from, but an editable one takes the focus: Enter adds
    const isEmpty = !lane.order.some(isShown);
    const isListbox = !isEmpty || Boolean(lane.lane.editable);
    writeAttr(lane.track, 'role', isListbox ? 'listbox' : null);
    writeAttr(lane.track, 'aria-labelledby', isListbox ? lane.label.id : null);
    writeAttr(lane.track, 'aria-orientation', isListbox ? 'horizontal' : null);
    writeAttr(lane.track, 'tabindex', isEmpty && isListbox ? '0' : null);
  };

  /** Moves the lane's tab stop */
  const setStop = (lane: TimelineLaneView, view: TimelineItemView | null) => {
    if (lane.stop === view) return;
    lane.stop?.elem.setAttribute('tabindex', '-1');
    lane.stop = view;
    view?.elem.setAttribute('tabindex', '0');
  };

  /** The shown item nearest a time */
  const findNearest = (lane: TimelineLaneView, time: number) => {
    let nearest: TimelineItemView | null = null;
    for (const view of lane.order) {
      if (!isShown(view)) continue;
      if (!nearest || Math.abs(view.item.time - time) < Math.abs(nearest.item.time - time)) {
        nearest = view;
      }
    }
    return nearest;
  };

  /** The tab stop stays while its item shows, else goes to the nearest one */
  const keepStop = (lane: TimelineLaneView, from: TimelineItemView | null) => {
    if (from && lane.items.get(from.item.id) === from && isShown(from)) return;
    setStop(lane, findNearest(lane, from?.item.time ?? -Infinity));
  };

  const markSelected = (view: TimelineItemView | null) => {
    if (view === selected) return false;
    selected?.elem.setAttribute('aria-selected', 'false');
    selected = view;
    if (view) {
      view.elem.setAttribute('aria-selected', 'true');
      setStop(view.lane, view);
    }
    return true;
  };

  const getSelected = (): TimelineItemRef | null =>
    selected && { lane: selected.lane.lane.id, item: selected.item.id };

  const select = (view: TimelineItemView | null) => {
    if (markSelected(view)) props.onSelect(getSelected());
  };

  const find = (ref: TimelineItemRef | null) =>
    (ref && lanes.get(ref.lane)?.items.get(ref.item)) || null;

  /** The lane an event is on (not its label, nor a name's field) */
  const getLaneAt = (target: EventTarget | null) =>
    (target as Element | null)?.tagName === 'INPUT'
      ? null
      : laneOrder.find((lane) => lane.row.contains(target as Node)) ?? null;

  /** The item an event is on (a span's other part counts as it) */
  const getItemAt = (target: EventTarget | null) =>
    getLaneAt(target)?.order.find(
      (view) => view.elem.contains(target as Node) || view.rest?.contains(target as Node)
    ) ?? null;

  const getMove = (from: TimelineItemView, key: string) => {
    const shown = from.lane.order.filter(isShown);
    const at = shown.indexOf(from);
    switch (key) {
      case 'ArrowLeft':
        return shown[at - 1] ?? from;
      case 'ArrowRight':
        return shown[at + 1] ?? from;
      case 'Home':
        return shown[0];
      case 'End':
        return shown[shown.length - 1];
      case 'ArrowUp':
      case 'ArrowDown': {
        // The next lane that has an item
        const step = key === 'ArrowUp' ? -1 : 1;
        for (let i = laneOrder.indexOf(from.lane) + step; laneOrder[i]; i += step) {
          const nearest = findNearest(laneOrder[i], from.item.time);
          if (nearest) return nearest;
        }
        return from;
      }
      case ' ':
        return from;
      default:
        return null;
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const from = getItemAt(e.target);
    const next = from && getMove(from, e.key);
    if (!next) return;
    useCollectionKey(e);
    next.elem.focus();
    select(next);
  };

  const onClick = (e: Event) => {
    if (!getLaneAt(e.target)) return;
    const view = getItemAt(e.target);
    // A press on a span's other part focuses nothing by itself
    if (view && !view.elem.contains(e.target as Node)) view.elem.focus({ preventScroll: true });
    select(view);
  };

  const onFocusIn = (e: Event) => {
    const view = getItemAt(e.target);
    if (view) setStop(view.lane, view);
  };

  const listeners: [string, (e: never) => void][] = [
    ['keydown', onKeyDown],
    ['click', onClick],
    ['focusin', onFocusIn],
  ];
  for (const [type, fn] of listeners) content.addEventListener(type, fn as EventListener);

  const removeLane = (view: TimelineLaneView) => {
    for (const item of [...view.items.values()]) removeItem(item);
    view.label.remove();
    view.row.remove();
    lanes.delete(view.lane.id);
  };

  /** A lane's items as given: the ones gone removed, the others kept */
  const readItems = (view: TimelineLaneView, items: readonly TimelineItem[]) => {
    const kept = new Set<string>();
    for (const item of items) {
      kept.add(item.id);
      const known = view.items.get(item.id);
      if (known) known.item = item;
      else view.items.set(item.id, createItem(item, view));
    }
    for (const item of [...view.items.values()]) if (!kept.has(item.item.id)) removeItem(item);
  };

  /** The focus of an item that's gone: to the nearest in its lane, the empty lane itself while it
   * takes one, else the playhead */
  const focusLane = (lane: TimelineLaneView) => {
    if (!lane.row.isConnected) props.onFocusLost();
    else if (lane.stop) lane.stop.elem.focus();
    else if (lane.track.hasAttribute('tabindex')) lane.track.focus();
    else props.onFocusLost();
  };

  const edit = createTimelineLaneEdit({
    content,
    getRange: props.getRange,
    getFrameRate: props.getFrameRate,
    toPercent: props.toPercent,
    getTimeAt: props.getTimeAt,
    getTime: props.getTime,
    reveal: props.reveal,
    onChange: props.onChange,
    getLaneAt,
    getItemAt,
    isAlive: (view) => view.lane.items.get(view.item.id) === view && view.lane.row.isConnected,
    select,
    put: (lane, item) => {
      let view = lane.items.get(item.id);
      if (view) view.item = item;
      else {
        view = createItem(item, lane);
        lane.items.set(item.id, view);
      }
      drawItems(lane);
      keepStop(lane, lane.stop);
      return view;
    },
    remove: (view) => {
      const { lane } = view;
      const hadFocus = view.elem.contains(document.activeElement);
      removeItem(view);
      drawItems(lane);
      keepStop(lane, view);
      if (hadFocus) focusLane(lane);
    },
    dropSelection: (view) => {
      if (selected === view) select(null);
    },
  });

  const set = (next: readonly TimelineLane[]) => {
    const focused = getItemAt(document.activeElement);
    const kept = new Set(next.map((lane) => lane.id));
    for (const view of laneOrder) if (!kept.has(view.lane.id)) removeLane(view);
    laneOrder = next.map((lane, index) => {
      const view = lanes.get(lane.id) ?? createLane(lane);
      lanes.set(lane.id, view);
      view.lane = lane;
      if (view.labelText.data !== lane.label) view.labelText.data = lane.label;
      const color = lane.color ?? `var(--aek-chart-${(index % CHART_COLORS) + 1})`;
      const shape = lane.shape ?? SHAPES[index % SHAPES.length];
      for (const elem of [view.label, view.row]) {
        if (elem.style.getPropertyValue('--_lane') !== color)
          elem.style.setProperty('--_lane', color);
        writeAttr(elem, 'data-shape', shape);
      }
      view.row.toggleAttribute('data-editable', Boolean(lane.editable));
      const stop = view.stop;
      readItems(view, lane.items);
      drawItems(view);
      keepStop(view, stop);
      return view;
    });
    placeElems(content, [...before, ...laneOrder.flatMap((view) => [view.label, view.row])]);
    edit.sync();
    if (selected && find(getSelected()) !== selected) select(null);
    if (focused && !focused.elem.isConnected) focusLane(focused.lane);
  };

  return {
    set,
    /** Places everything again: another range or frame rate */
    draw: () => {
      for (const lane of laneOrder) {
        drawItems(lane);
        keepStop(lane, lane.stop);
      }
    },
    setSelected: (ref: TimelineItemRef | null) => {
      markSelected(find(ref));
    },
    getSelected,
    flash: (lane: string, item: string) => lanes.get(lane)?.items.get(item)?.flash.flash(),
    dispose: () => {
      edit.dispose();
      for (const [type, fn] of listeners) content.removeEventListener(type, fn as EventListener);
      for (const lane of laneOrder) for (const view of lane.order) view.flash.dispose();
    },
  };
};

/**
 * Lanes `createTimelineLanes` made.
 * @internal
 */
export type TimelineLanes = ReturnType<typeof createTimelineLanes>;
