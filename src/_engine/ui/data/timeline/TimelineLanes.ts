// The timeline's lanes (p383 V2): a row per lane with its points and spans, each lane a listbox
// with one tab stop and one selection across them all. Rows and items are kept by id, so new data
// keeps the focus and the selection and writes only what changed.
import { createFlash } from '../../forms/binding/BindingScheduler';
import { createElem, placeElems, useCollectionKey, writeAttr } from '../CollectionParts';
import { getFrame, getItemPlace } from './TimelineMath';
import { getSpokenTime } from './TimelineSlider';
import type {
  TimelineItem,
  TimelineItemRef,
  TimelineLane,
  TimelineLaneShape,
  TimelineRange,
} from './TimelineTypes';

const SHAPES: readonly TimelineLaneShape[] = ['diamond', 'circle', 'square', 'triangle'];
const CHART_COLORS = 6;

/** An item's elements */
type ItemView = {
  item: TimelineItem;
  lane: LaneView;
  elem: HTMLElement;
  text: Text;
  /** A span's part after the range's end, made when it first has one */
  rest: HTMLElement | null;
  flash: ReturnType<typeof createFlash>;
};

/** A lane's elements and its items in time order */
type LaneView = {
  lane: TimelineLane;
  label: HTMLElement;
  labelText: Text;
  row: HTMLElement;
  /** The listbox, across the range */
  track: HTMLElement;
  items: Map<string, ItemView>;
  order: ItemView[];
  /** The item Tab goes to */
  stop: ItemView | null;
};

const writeStyle = (elem: HTMLElement, name: 'left' | 'width' | 'maxWidth', value: string) => {
  if (elem.style[name] !== value) elem.style[name] = value;
};

/** An item as assistive tech says it: "footL, 0.50 seconds, frame 15" */
const getItemName = (view: ItemView, frameRate: number) => {
  const { time, end, label } = view.item;
  const name = label ?? view.lane.lane.label;
  if (end === undefined) return `${name}, ${getSpokenTime(time, frameRate)}`;
  const frames = `frames ${getFrame(time, frameRate)} to ${getFrame(end, frameRate)}`;
  const across = end < time ? ', across the end' : '';
  return `${name}, ${time.toFixed(2)} to ${end.toFixed(2)} seconds, ${frames}${across}`;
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
  /** The user's selection, and one new data took away */
  onSelect: (selected: TimelineItemRef | null) => void;
  /** The focus was on an item that's gone, with no other in its lane */
  onFocusLost: () => void;
}) => {
  const { content } = props;
  /** The grid's own parts, which stay before the rows */
  const before = [...content.children] as HTMLElement[];
  const lanes = new Map<string, LaneView>();
  let laneOrder: LaneView[] = [];
  let selected: ItemView | null = null;
  let laneCount = 0;

  const createLane = (lane: TimelineLane): LaneView => {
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

  const createItem = (item: TimelineItem, lane: LaneView): ItemView => {
    const elem = createElem('div', 'aekTimeline__item');
    elem.setAttribute('role', 'option');
    elem.setAttribute('aria-selected', 'false');
    elem.setAttribute('tabindex', '-1');
    const name = createElem('span', 'aekTimeline__itemLabel');
    const text = document.createTextNode('');
    name.append(text);
    elem.append(createElem('span', 'aekTimeline__mark'), name);
    return { item, lane, elem, text, rest: null, flash: createFlash(elem) };
  };

  const removeItem = (view: ItemView) => {
    view.flash.dispose();
    view.elem.remove();
    view.rest?.remove();
    view.lane.items.delete(view.item.id);
  };

  /** A span's part from the range's start */
  const drawRest = (view: ItemView, restEnd: number) => {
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

  /** Places a lane's items and writes their texts, in time order */
  const drawItems = (lane: LaneView) => {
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
    // An empty listbox has nothing to choose from
    const isEmpty = lane.order.length === 0;
    writeAttr(lane.track, 'role', isEmpty ? null : 'listbox');
    writeAttr(lane.track, 'aria-labelledby', isEmpty ? null : lane.label.id);
    writeAttr(lane.track, 'aria-orientation', isEmpty ? null : 'horizontal');
  };

  const isShown = (view: ItemView) => !view.elem.hasAttribute('hidden');

  /** Moves the lane's tab stop */
  const setStop = (lane: LaneView, view: ItemView | null) => {
    if (lane.stop === view) return;
    lane.stop?.elem.setAttribute('tabindex', '-1');
    lane.stop = view;
    view?.elem.setAttribute('tabindex', '0');
  };

  /** The shown item nearest a time */
  const findNearest = (lane: LaneView, time: number) => {
    let nearest: ItemView | null = null;
    for (const view of lane.order) {
      if (!isShown(view)) continue;
      if (!nearest || Math.abs(view.item.time - time) < Math.abs(nearest.item.time - time)) {
        nearest = view;
      }
    }
    return nearest;
  };

  /** The tab stop stays while its item shows, else goes to the nearest one */
  const keepStop = (lane: LaneView, from: ItemView | null) => {
    if (from && lane.items.get(from.item.id) === from && isShown(from)) return;
    setStop(lane, findNearest(lane, from?.item.time ?? -Infinity));
  };

  const markSelected = (view: ItemView | null) => {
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

  const select = (view: ItemView | null) => {
    if (markSelected(view)) props.onSelect(getSelected());
  };

  const find = (ref: TimelineItemRef | null) =>
    (ref && lanes.get(ref.lane)?.items.get(ref.item)) || null;

  /** The item an event is on (a span's other part counts as it) */
  const getItemAt = (target: EventTarget | null) => {
    for (const lane of laneOrder) {
      if (!lane.row.contains(target as Node)) continue;
      for (const view of lane.order) {
        if (view.elem.contains(target as Node) || view.rest === target) return view;
      }
      return null;
    }
    return null;
  };

  const getMove = (from: ItemView, key: string) => {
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
    const isOnLane = laneOrder.some((lane) => lane.row.contains(e.target as Node));
    if (!isOnLane) return;
    const view = getItemAt(e.target);
    // A press on a span's other part focuses nothing by itself
    if (view?.rest === e.target) view?.elem.focus({ preventScroll: true });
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

  const removeLane = (view: LaneView) => {
    for (const item of [...view.items.values()]) removeItem(item);
    view.label.remove();
    view.row.remove();
    lanes.delete(view.lane.id);
  };

  /** A lane's items as given: the ones gone removed, the others kept */
  const readItems = (view: LaneView, items: readonly TimelineItem[]) => {
    const kept = new Set<string>();
    for (const item of items) {
      kept.add(item.id);
      const known = view.items.get(item.id);
      if (known) known.item = item;
      else view.items.set(item.id, createItem(item, view));
    }
    for (const item of [...view.items.values()]) if (!kept.has(item.item.id)) removeItem(item);
  };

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
      const stop = view.stop;
      readItems(view, lane.items);
      drawItems(view);
      keepStop(view, stop);
      return view;
    });
    placeElems(content, [...before, ...laneOrder.flatMap((view) => [view.label, view.row])]);
    if (selected && find(getSelected()) !== selected) select(null);
    if (focused && !focused.elem.isConnected) {
      const stop = lanes.get(focused.lane.lane.id)?.stop;
      if (stop) stop.elem.focus();
      else props.onFocusLost();
    }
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
