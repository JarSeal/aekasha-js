// The engine events' world marks (p379 Phase 3): a marked channel's events drawn where they
// happened, its description's line at its `position` (`registerEventChannelDebug`) for half a
// second, in debug text (`drawDebugText`, the text feature's: without `text()` the Events tab's
// toggle is off). A marked channel is listened to (E7: its emitter fills its events) whether or not
// its owner has described a position yet (the features' debug hooks run after the tab is made);
// an event without one draws nothing. The point is taken when told, so a notify's bone is where
// the frame posed it.
import { Vector3 } from 'three/webgpu';
import {
  addDebugTextOverlay,
  drawDebugText,
  type DebugTextOptions,
} from '../../../debug/DebugText';
import { _getEventChannelDebug } from '../../../debug/EventChannelDebug';
import { lwarn } from '../../../utils/Logger';
import { readStatsClock } from '../../../utils/StatsClock';
import { getEventChannel, onEvent } from '../EventChannel';
import type { EventChannelName } from '../EventTypes';
import { describeEvent } from './_dbg__EventRecorder';

/**
 * How long a mark shows, in ms of the page's clock (it runs while the app loop is paused).
 * @internal
 */
export const EVENT_MARK_MS = 500;
/**
 * The marks shown at most: past it the oldest goes.
 * @internal
 */
export const EVENT_MARKS_MAX = 256;
/** A mark's text at most, in characters (a description can be long) */
const MARK_TEXT_MAX = 48;
/** Each marked channel's colour, by its place in the marked list */
const MARK_COLORS = [0xffd166, 0x06d6a0, 0x4cc9f0, 0xf78c6b, 0xc77dff, 0xffffff];

type EventMark = { point: Vector3; text: string; color: number; untilMs: number };

/** The shown marks, oldest first (each shows as long, so the first to go is the first) */
const marks: EventMark[] = [];
const removers = new Map<string, () => void>();
let markedNames: string[] = [];
let removeOverlay: (() => void) | null = null;
const point = new Vector3();
const warnedPosition = new Set<string>();

/** The descriptions' own symbols in ASCII: the debug text's `plexMono` has no others */
const ASCII_SYMBOLS: [RegExp, string][] = [
  [/·/g, '|'],
  [/→/g, '->'],
  [/←/g, '<-'],
  [/…/g, '...'],
];

/**
 * A mark's text: an event's description with its symbols in ASCII, cut to 48 characters.
 * @internal
 */
export const toMarkText = (line: string) => {
  let text = line;
  for (const [symbol, ascii] of ASCII_SYMBOLS) text = text.replace(symbol, ascii);
  return text.length > MARK_TEXT_MAX ? `${text.slice(0, MARK_TEXT_MAX - 3)}...` : text;
};

/** Marks an event where its channel's `position` puts it (none: nothing) */
const addMark = (channel: string, event: object) => {
  const position = _getEventChannelDebug(channel)?.position;
  if (!position) return;
  try {
    if (!position(event as never, point)) return;
  } catch (error) {
    if (!warnedPosition.has(channel)) {
      warnedPosition.add(channel);
      lwarn(`The '${channel}' channel's debug position threw:`, error);
    }
    return;
  }
  if (marks.length >= EVENT_MARKS_MAX) marks.shift();
  const index = markedNames.indexOf(channel);
  marks.push({
    point: point.clone(),
    text: toMarkText(describeEvent(channel, event)),
    color: MARK_COLORS[index % MARK_COLORS.length],
    untilMs: readStatsClock() + EVENT_MARK_MS,
  });
};

/** One options object, its colour set per mark */
const MARK_OPTS: DebugTextOptions = { size: 11, anchor: 'BOTTOM_CENTER', color: 0xffffff };

/**
 * Draws the marks still showing, and drops the others (the overlay's frame callback; the tests
 * call it).
 * @internal
 * @returns the marks drawn
 */
export const drawEventMarks = () => {
  const now = readStatsClock();
  let expired = 0;
  while (expired < marks.length && marks[expired].untilMs <= now) expired++;
  if (expired) marks.splice(0, expired);
  for (const mark of marks) {
    MARK_OPTS.color = mark.color;
    drawDebugText(mark.point, mark.text, MARK_OPTS);
  }
  return marks.length;
};

/**
 * Marks these channels' events in the world, the others no more: each a listener while marked,
 * the debug text's overlay while any is.
 * @internal
 */
export const setEventChannelsMarked = (names: readonly string[]) => {
  markedNames = [...new Set(names)];
  for (const [name, remove] of removers) {
    if (markedNames.includes(name)) continue;
    remove();
    removers.delete(name);
  }
  for (const name of markedNames) {
    if (removers.has(name)) continue;
    const channel = getEventChannel(name as EventChannelName);
    removers.set(
      name,
      onEvent(channel, (event: object) => addMark(name, event))
    );
  }
  if (markedNames.length && !removeOverlay) {
    removeOverlay = addDebugTextOverlay(drawEventMarks);
  } else if (!markedNames.length && removeOverlay) {
    removeOverlay();
    removeOverlay = null;
    marks.length = 0;
  }
};

/**
 * Why a channel's Mark toggle is off, or null: a marked one never is (so it can be turned off),
 * else the debug text's reason (undefined while it loads), else a channel without a `position`.
 * @internal
 */
export const getMarkOffReason = (
  name: string,
  isMarked: boolean,
  debugTextOffReason: string | null | undefined
) => {
  if (isMarked) return null;
  if (debugTextOffReason === undefined) return 'Loading the debug text…';
  if (debugTextOffReason) return debugTextOffReason;
  if (!_getEventChannelDebug(name)?.position) {
    return 'No place: its debug description has no position';
  }
  return null;
};
