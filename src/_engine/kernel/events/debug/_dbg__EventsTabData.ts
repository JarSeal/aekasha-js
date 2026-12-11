// The Events tab's rows as data (p379 Phase 3): each channel's figures from its stats, where a
// listener was added (its stack's frames), and the recorder's filter. No DOM, so the tests read
// them as the tab shows them.
import { EVENT_STAT } from '../EventChannel';
import type { EventChannel } from '../EventTypes';
import type { EventRecord } from './_dbg__EventRecorder';

/**
 * A channel's row of the Events tab: kept per channel and written in place at each refresh.
 * @internal
 */
export type EventChannelRow = {
  /** The channel's name: the row's key. */
  id: string;
  /** When its events are told. */
  domain: string;
  /** The channel's own listeners. */
  listeners: number;
  /** The entities' listeners, and how many entities have one. */
  entityListeners: number;
  entities: number;
  /** Events a second and the listeners' ms a frame since the last refresh (null before a second
   * read). */
  perSecond: number | null;
  msPerFrame: number | null;
};

/**
 * A channel's row, made at its first refresh.
 * @internal
 */
export const createEventChannelRow = (channel: EventChannel): EventChannelRow => ({
  id: channel.name,
  domain: channel.domain,
  listeners: 0,
  entityListeners: 0,
  entities: 0,
  perSecond: null,
  msPerFrame: null,
});

/**
 * Writes a channel's figures into its row: its listeners now, and its rates from its stats'
 * change since `prev` (over `elapsedMs` and `frames`; no rate without a `prev` or a span), then
 * keeps its stats in `prev` for the next.
 * @internal
 */
export const updateEventChannelRow = (
  row: EventChannelRow,
  channel: EventChannel,
  prev: Float64Array | null,
  elapsedMs: number,
  frames: number
) => {
  let entityListeners = 0;
  for (const list of channel.entityListeners.values()) entityListeners += list.length;
  row.listeners = channel.listeners.length;
  row.entityListeners = entityListeners;
  row.entities = channel.entityListeners.size;
  const { stats } = channel;
  if (!prev) return;
  row.perSecond =
    elapsedMs > 0
      ? ((stats[EVENT_STAT.EMITTED] - prev[EVENT_STAT.EMITTED]) * 1000) / elapsedMs
      : null;
  row.msPerFrame = frames > 0 ? (stats[EVENT_STAT.MS] - prev[EVENT_STAT.MS]) / frames : null;
  prev.set(stats);
};

/**
 * A frame of a listener's site: its function (null for an anonymous one), its file's path in the
 * repo when it's a source the dev server serves (`src/…`), else its URL, and the served module's
 * line (Vite's transform moves lines: the file is the reliable part).
 * @internal
 */
export type ListenerSiteFrame = {
  fn: string | null;
  path: string | null;
  url: string;
  line: number;
};

/** A frame line of V8 (`at fn (url:1:2)`, `at url:1:2`) or of Firefox and Safari (`fn@url:1:2`) */
const V8_FRAME = /^\s*at\s+(?:async\s+)?(?:(.*?)\s+\()?(\S+?):(\d+):(\d+)\)?\s*$/;
const OTHER_FRAME = /^\s*(.*?)@(\S+?):(\d+):(\d+)\s*$/;

/** The events core's own frames, left out of a site */
const CORE_PATH = 'src/_engine/kernel/events/EventChannel.ts';

/**
 * A served URL's file in the repo: a `.ts` module under the dev server's root (`src/`), else null
 * (a dependency, a build's chunk).
 * @internal
 */
export const toSourcePath = (url: string) => {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  if (pathname.startsWith('/@') || pathname.includes('/node_modules/')) return null;
  if (!/\.tsx?$/.test(pathname)) return null;
  return `src${decodeURIComponent(pathname)}`;
};

/**
 * A stack's frames outside the events core, at most `count`: where a listener was added, its
 * wrapper (`onAnimationNotify`) first when it came through one.
 * @internal
 */
export const parseListenerSite = (stack: string | undefined, count = 3): ListenerSiteFrame[] => {
  const frames: ListenerSiteFrame[] = [];
  for (const text of (stack ?? '').split('\n')) {
    const match = V8_FRAME.exec(text) ?? OTHER_FRAME.exec(text);
    if (!match) continue;
    const url = match[2];
    const path = toSourcePath(url);
    if (path === CORE_PATH) continue;
    const fn = (match[1] ?? '').replace(/^async\s+/, '').trim();
    frames.push({ fn: fn || null, path, url, line: Number(match[3]) });
    if (frames.length === count) break;
  }
  return frames;
};

/** A frame's file name */
const getFileName = (frame: ListenerSiteFrame) =>
  (frame.path ?? frame.url).split('/').pop()?.replace(/\?.*$/, '') ?? frame.url;

/**
 * A site's line: each frame's function and file, the caller after its callee ("onAnimationNotify
 * (AnimationNotifies.ts) ← build (_dbg__AnimationSection.ts)"), two at most.
 * @internal
 */
export const formatListenerSite = (frames: readonly ListenerSiteFrame[]) =>
  frames.length
    ? frames
        .slice(0, 2)
        .map((frame) => `${frame.fn ?? '(anonymous)'} (${getFileName(frame)})`)
        .join(' ← ')
    : 'unknown';

/**
 * The recorder's filter: a channel's name ('' every one), an entity id as typed ('' any) and a
 * text the line or the channel contains (any case).
 * @internal
 */
export type EventRecordFilter = { channel: string; entity: string; text: string };

/**
 * The records the filter keeps, newest first. An entity that isn't a whole number keeps none.
 * @internal
 */
export const filterEventRecords = (
  records: readonly EventRecord[],
  filter: Readonly<EventRecordFilter>
) => {
  const entityText = filter.entity.trim();
  const entityId = entityText ? Number(entityText) : null;
  const text = filter.text.trim().toLowerCase();
  const kept: EventRecord[] = [];
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i];
    if (filter.channel && record.channel !== filter.channel) continue;
    if (entityId !== null && record.entityId !== entityId) continue;
    if (
      text &&
      !record.line.toLowerCase().includes(text) &&
      !record.channel.toLowerCase().includes(text)
    ) {
      continue;
    }
    kept.push(record);
  }
  return kept;
};
