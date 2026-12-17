// What the user does to an editable lane's items (p383 V2): the drag, the keys, an add, a name and a
// delete. Each edit is a gesture of steps; the lanes show it at once and the app hears of it, the
// last step with `last: true`.
import { announce } from '../../components/Announcer';
import { createPointerDrag } from '../../forms/PointerDrag';
import { pushOverlay } from '../../overlays/OverlayStack';
import { createElem, useCollectionKey } from '../CollectionParts';
import { getItemName, type TimelineItemView, type TimelineLaneView } from './TimelineLanes';
import {
  getSpanLength,
  moveItem,
  snapAround,
  snapToFrame,
  stepFrames,
  type TimelineItemPart,
} from './TimelineMath';
import type {
  TimelineEditAction,
  TimelineItem,
  TimelineItemsChange,
  TimelineRange,
} from './TimelineTypes';

/** How far a press moves before it's a drag, px: a click leaves an item between two frames there */
const DRAG_THRESHOLD = 3;
/** A new span's length, frames */
const NEW_SPAN_FRAMES = 5;
const EVERYWHERE: TimelineRange = { start: -Infinity, end: Infinity };

/**
 * What the editing needs of the lanes.
 * @internal
 */
export type TimelineLaneEditHost = {
  content: HTMLElement;
  getRange: () => TimelineRange;
  getFrameRate: () => number;
  toPercent: (time: number) => number;
  getTimeAt: (clientX: number) => number;
  /** The playhead's time */
  getTime: () => number;
  reveal: (time: number) => void;
  onChange: (items: TimelineItem[], change: TimelineItemsChange) => void;
  getLaneAt: (target: EventTarget | null) => TimelineLaneView | null;
  getItemAt: (target: EventTarget | null) => TimelineItemView | null;
  /** Whether new data kept it */
  isAlive: (view: TimelineItemView) => boolean;
  /** The user's selection */
  select: (view: TimelineItemView | null) => void;
  /** Shows an item as it is now, or a new one */
  put: (lane: TimelineLaneView, item: TimelineItem) => TimelineItemView;
  /** Takes an item away, its focus to the nearest */
  remove: (view: TimelineItemView) => void;
  /** Selects none when the item was the selected one */
  dropSelection: (view: TimelineItemView) => void;
};

/**
 * Adds the editing to a timeline's lanes.
 * @internal
 */
export const createTimelineLaneEdit = (host: TimelineLaneEditHost) => {
  const { content, getRange, getFrameRate } = host;

  const getItems = (lane: TimelineLaneView) => lane.order.map((view) => view.item);

  // --- A gesture: a drag's or a held key's steps ---

  type Gesture = {
    view: TimelineItemView;
    action: TimelineEditAction;
    /** The lane's items before it */
    before: TimelineItem[];
    hasMoved: boolean;
  };
  let gesture: Gesture | null = null;

  const report = (
    view: TimelineItemView,
    action: TimelineEditAction,
    prev: TimelineItem[],
    last: boolean
  ) =>
    host.onChange(getItems(view.lane), {
      lane: view.lane.lane.id,
      item: view.item.id,
      action,
      prev,
      last,
    });

  const endGesture = () => {
    const ended = gesture;
    gesture = null;
    stepKey = null;
    if (ended?.hasMoved) report(ended.view, ended.action, ended.before, true);
  };

  const beginGesture = (view: TimelineItemView, action: TimelineEditAction) => {
    if (gesture?.view === view && gesture.action === action) return;
    endGesture();
    gesture = { view, action, before: getItems(view.lane), hasMoved: false };
  };

  /** Moves a part of the gesture's item, from where `base` has it, to a time */
  const moveTo = (base: TimelineItem, part: TimelineItemPart, target: number) => {
    if (!gesture) return;
    const { view } = gesture;
    const range = getRange();
    const times = moveItem(base, part, target, {
      range,
      frame: 1 / getFrameRate(),
      wraps: Boolean(view.lane.lane.wraps),
    });
    if (times.time === view.item.time && times.end === view.item.end) return;
    const prev = getItems(view.lane);
    host.put(view.lane, { ...view.item, ...times });
    host.reveal(part === 'end' ? times.end ?? times.time : times.time);
    gesture.hasMoved = true;
    report(view, gesture.action, prev, false);
  };

  /** Where the moved part is, counted on past the range for a span across it */
  const getPartTime = (item: TimelineItem, part: TimelineItemPart) =>
    part === 'end' ? item.time + getSpanLength(item, getRange()) : item.time;

  // --- The drag ---

  /** What the last press was on: a captured pointer's clicks come to the content */
  let pressed: { lane: TimelineLaneView; view: TimelineItemView | null } | null = null;
  let grab: {
    item: TimelineItem;
    part: TimelineItemPart;
    startX: number;
    /** The moved part's time less the pointer's */
    offset: number;
    isMoving: boolean;
  } | null = null;

  const onPointerDown = (e: PointerEvent) => {
    const lane = host.getLaneAt(e.target);
    pressed = lane && { lane, view: host.getItemAt(e.target) };
  };

  const drag = createPointerDrag(content, {
    canPress: (e) => Boolean(host.getLaneAt(e.target)?.lane.editable && host.getItemAt(e.target)),
    onPress: (e) => {
      const view = host.getItemAt(e.target)!;
      endGesture();
      const end = (e.target as Element).getAttribute('data-end');
      const part = end === 'start' || end === 'end' ? end : 'both';
      grab = {
        item: view.item,
        part,
        startX: e.clientX,
        offset: getPartTime(view.item, part) - host.getTimeAt(e.clientX),
        isMoving: false,
      };
      view.elem.focus({ preventScroll: true });
      host.select(view);
      beginGesture(view, part === 'both' ? 'move' : 'resize');
    },
    onMove: (e) => {
      if (!grab || !gesture) return;
      if (!grab.isMoving && Math.abs(e.clientX - grab.startX) < DRAG_THRESHOLD) return;
      grab.isMoving = true;
      const target = host.getTimeAt(e.clientX) + grab.offset;
      moveTo(
        grab.item,
        grab.part,
        e.altKey ? target : snapAround(target, getFrameRate(), getRange())
      );
    },
    onEnd: () => {
      grab = null;
      endGesture();
    },
  });

  // --- A name ---

  let naming: {
    view: TimelineItemView;
    input: HTMLInputElement;
    /** The lane's items before the new one, or null for an item that was there */
    beforeAdd: TimelineItem[] | null;
    /** Its listeners and its overlay stack entry */
    release: () => void;
  } | null = null;

  /** Takes the field away; the item keeps the focus when the field had it */
  const closeName = (isFocusKept: boolean) => {
    const closed = naming;
    naming = null;
    closed?.release();
    if (closed && isFocusKept && host.isAlive(closed.view)) closed.view.elem.focus();
    closed?.input.parentElement!.remove();
  };

  /** Reports an item just added, then selects it: the app knows it by then */
  const reportAdded = (view: TimelineItemView, before: TimelineItem[]) => {
    report(view, 'add', before, true);
    if (host.isAlive(view)) host.select(view);
  };

  const commitName = (isFocusKept: boolean) => {
    if (!naming) return;
    const { view, input, beforeAdd } = naming;
    const label = input.value.trim();
    if (!label && beforeAdd) return cancelName(isFocusKept);
    const before = beforeAdd ?? getItems(view.lane);
    const isChanged = Boolean(label) && label !== view.item.label;
    if (isChanged) host.put(view.lane, { ...view.item, label });
    closeName(isFocusKept);
    if (beforeAdd) reportAdded(view, before);
    else if (isChanged) report(view, 'rename', before, true);
  };

  const cancelName = (isFocusKept: boolean) => {
    if (!naming) return;
    const { view, beforeAdd } = naming;
    closeName(isFocusKept);
    if (beforeAdd) host.remove(view);
  };

  const openName = (view: TimelineItemView, beforeAdd: TimelineItem[] | null) => {
    commitName(false);
    const box = createElem('div', 'aekTimeline__track aekTimeline__naming');
    const input = createElem('input', 'aekTimeline__name') as HTMLInputElement;
    input.setAttribute('type', 'text');
    input.setAttribute('aria-label', 'Name');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('spellcheck', 'false');
    input.value = view.item.label ?? '';
    input.style.setProperty('--_at', `${host.toPercent(view.item.time)}%`);
    const onNameKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      useCollectionKey(e);
      if (e.key === 'Enter') commitName(true);
      // Outside a HUD root (the overlay stack's entry takes it first under one)
      else cancelName(true);
    };
    const onBlur = () => commitName(false);
    input.addEventListener('keydown', onNameKey);
    input.addEventListener('blur', onBlur);
    box.append(input);
    view.lane.row.append(box);
    const removeEscapeEntry = pushOverlay({ elem: input, close: () => cancelName(true) });
    naming = {
      view,
      input,
      beforeAdd,
      release: () => {
        removeEscapeEntry(false);
        input.removeEventListener('keydown', onNameKey);
        input.removeEventListener('blur', onBlur);
      },
    };
    input.focus();
    input.select?.();
  };

  // --- An add and a delete ---

  const createId = (lane: TimelineLaneView) => {
    let n = lane.items.size + 1;
    while (lane.items.has(`item-${n}`)) n++;
    return `item-${n}`;
  };

  const add = (lane: TimelineLaneView, at: number) => {
    endGesture();
    const range = getRange();
    const frame = 1 / getFrameRate();
    const isSpan = lane.lane.adds === 'span';
    let time = snapToFrame(at, getFrameRate(), range);
    if (isSpan) time = Math.max(range.start, Math.min(time, range.end - frame));
    const item: TimelineItem = { id: createId(lane), time };
    if (isSpan) item.end = Math.min(range.end, time + NEW_SPAN_FRAMES * frame);
    const before = getItems(lane);
    const view = host.put(lane, item);
    host.reveal(time);
    if (lane.lane.named) {
      openName(view, before);
      return;
    }
    view.elem.focus({ preventScroll: true });
    reportAdded(view, before);
  };

  const deleteItem = (view: TimelineItemView) => {
    endGesture();
    const prev = getItems(view.lane);
    const name = view.item.label ?? view.lane.lane.label;
    host.remove(view);
    report(view, 'delete', prev, true);
    host.dropSelection(view);
    announce(content, `${name} deleted`);
  };

  // --- The keys ---

  /** The key whose keyup ends the gesture */
  let stepKey: string | null = null;

  /** A move by a key: a frame, with Shift 10 */
  const stepItem = (view: TimelineItemView, part: TimelineItemPart, frames: number) => {
    beginGesture(view, part === 'both' ? 'move' : 'resize');
    const from = getPartTime(view.item, part);
    moveTo(view.item, part, stepFrames(from, frames, getFrameRate(), EVERYWHERE));
    announce(content, getItemName(view, getFrameRate()));
  };

  const onMoveKey = (e: KeyboardEvent, view: TimelineItemView) => {
    const frames = e.shiftKey ? 10 : 1;
    const isSpan = view.item.end !== undefined;
    if (e.key === 'ArrowLeft') stepItem(view, 'both', -frames);
    else if (e.key === 'ArrowRight') stepItem(view, 'both', frames);
    else if (e.key === 'ArrowUp' && isSpan) stepItem(view, 'end', frames);
    else if (e.key === 'ArrowDown' && isSpan) stepItem(view, 'end', -frames);
    else return;
    e.preventDefault();
    e.stopPropagation();
    stepKey = e.key;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const lane = host.getLaneAt(e.target);
    if (!lane?.lane.editable || e.ctrlKey || e.metaKey) return;
    const view = host.getItemAt(e.target);
    if (e.altKey) {
      if (view) onMoveKey(e, view);
      return;
    }
    if (e.shiftKey) return;
    if (e.key === 'Enter') {
      useCollectionKey(e);
      if (!e.repeat) add(lane, host.getTime());
    } else if (view && e.key === 'F2' && lane.lane.named) {
      useCollectionKey(e);
      openName(view, null);
    } else if (view && (e.key === 'Delete' || e.key === 'Backspace')) {
      useCollectionKey(e);
      if (!e.repeat) deleteItem(view);
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (stepKey === null || e.key !== stepKey) return;
    // The keydown was used: so is its keyup
    e.stopPropagation();
    endGesture();
  };

  const onFocusOut = () => {
    if (stepKey !== null) endGesture();
  };

  const onDoubleClick = (e: MouseEvent) => {
    if (!pressed?.lane.lane.editable || !pressed.lane.row.isConnected) return;
    const { lane, view } = pressed;
    if (!view) add(lane, host.getTimeAt(e.clientX));
    else if (lane.lane.named && host.isAlive(view)) openName(view, null);
  };

  const listeners: [string, (e: never) => void][] = [
    ['pointerdown', onPointerDown],
    ['keydown', onKeyDown],
    ['keyup', onKeyUp],
    ['focusout', onFocusOut],
    ['dblclick', onDoubleClick],
  ];
  for (const [type, fn] of listeners) content.addEventListener(type, fn as EventListener);

  return {
    /** After new data: what it took away isn't edited any more, and nothing is reported of it */
    sync: () => {
      if (gesture && !host.isAlive(gesture.view)) {
        gesture = null;
        stepKey = null;
        grab = null;
      }
      if (naming && !host.isAlive(naming.view)) closeName(false);
    },
    dispose: () => {
      gesture = null;
      naming?.release();
      naming = null;
      drag.dispose();
      for (const [type, fn] of listeners) content.removeEventListener(type, fn as EventListener);
    },
  };
};
