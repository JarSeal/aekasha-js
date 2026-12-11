// The engine events' recorder (p379 E9, Phase 3): the last events of chosen channels as plain
// copies, each with its frame, time and one-line description. A recorder is a listener of each
// channel it records only while recording (E7: a paused one makes no emitter fill anything). The
// Events tab has one; the test bridge's and the Animation section's last notifies are others.
import { _getEventChannelDebug } from '../../../debug/EventChannelDebug';
import { lwarn } from '../../../utils/Logger';
import { readStatsClock } from '../../../utils/StatsClock';
import { getMainLoopFrame } from '../../loop/MainLoop';
import { getEventChannel, onEvent } from '../EventChannel';
import type { EventChannelName } from '../EventTypes';

/** A copied field of an event: its primitives only. */
export type EventRecordValue = string | number | boolean | null;

/**
 * One recorded event, a plain copy (JSON as it is).
 * @internal
 */
export type EventRecord = {
  /** The recorder's count when it came (1 the first): the newest is the highest. */
  seq: number;
  /** The main loop's frame (`getMainLoopFrame`). */
  frame: number;
  /** `readStatsClock()`'s ms. */
  timeMs: number;
  /** The channel's name. */
  channel: string;
  /** The event's `entityId`, or null without one. */
  entityId: number | null;
  /** Its description: the channel's `describe`, else its fields. */
  line: string;
  /** Its fields whose values are primitives (an object's left out). */
  event: Record<string, EventRecordValue>;
};

/**
 * What a recorder's `take` gives: the events since the last take, oldest first, and how many of
 * them it lost before they were taken (overwritten in the ring, or cleared).
 * @internal
 */
export type EventRecordTake = { records: EventRecord[]; dropped: number };

/**
 * A recorder `createEventRecorder` made.
 * @internal
 */
export type EventRecorder = {
  /** Records these channels (by name: one not made yet is made), the others no more. */
  setChannels: (names: readonly string[]) => void;
  /** The recorded channels' names, in the order given. */
  getChannels: () => readonly string[];
  /** Starts or pauses recording (paused, it listens to nothing). */
  setRecording: (isRecording: boolean) => void;
  /** Whether it's recording. */
  isRecording: () => boolean;
  /** The ring's records, oldest first (a new array). */
  getRecords: () => EventRecord[];
  /** The records ever made (`seq` of the newest). */
  getTotal: () => number;
  /** The ring's size. */
  capacity: number;
  /** Empties the ring (the count goes on; a take after it gets nothing older). */
  clear: () => void;
  /** The records since the last take (or the start, or a clear), oldest first. */
  take: () => EventRecordTake;
  /** Stops listening for good. */
  dispose: () => void;
};

/** An event's own fields whose values are primitives */
const getFieldEntries = (event: object) =>
  Object.entries(event).filter(
    ([, value]) => value === null || ['string', 'number', 'boolean'].includes(typeof value)
  ) as [string, EventRecordValue][];

/** A number to at most 3 decimals */
const formatNumber = (value: number) =>
  Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);

/**
 * An event's fields as `name: value`, its `entityId` left out (the description without a
 * channel's `describe`).
 * @internal
 */
export const formatEventFields = (event: object) =>
  getFieldEntries(event)
    .filter(([key]) => key !== 'entityId')
    .map(([key, value]) => `${key}: ${typeof value === 'number' ? formatNumber(value) : value}`)
    .join(' · ');

const warnedDescribe = new Set<string>();

/**
 * An event's one-line description: its channel's `describe`, else its fields. A throwing
 * `describe` is warned once per channel and the fields used.
 * @internal
 */
export const describeEvent = (channel: string, event: object) => {
  const describe = _getEventChannelDebug(channel)?.describe;
  if (describe) {
    try {
      return describe(event as never);
    } catch (error) {
      if (!warnedDescribe.has(channel)) {
        warnedDescribe.add(channel);
        lwarn(`The '${channel}' channel's debug describe threw:`, error);
      }
    }
  }
  return formatEventFields(event);
};

/**
 * A recorded copy of an event, as the recorder makes it.
 * @internal
 */
export const copyEventRecord = (
  seq: number,
  channel: string,
  event: object,
  frame: number,
  timeMs: number
): EventRecord => {
  const entityId = (event as { entityId?: unknown }).entityId;
  return {
    seq,
    frame,
    timeMs,
    channel,
    entityId: typeof entityId === 'number' ? entityId : null,
    line: describeEvent(channel, event),
    event: Object.fromEntries(getFieldEntries(event)),
  };
};

/**
 * Creates a recorder of the last `capacity` events of its channels (all of them, or one
 * entity's), recording from the start unless `recording: false`.
 * @internal
 */
export const createEventRecorder = (opts: {
  capacity: number;
  channels?: readonly string[];
  entityId?: number;
  recording?: boolean;
}): EventRecorder => {
  const { capacity, entityId } = opts;
  const ring: (EventRecord | undefined)[] = new Array(capacity);
  let channels: string[] = [];
  let recording = opts.recording ?? true;
  let isDisposed = false;
  let total = 0;
  /** The records before this `seq` aren't the ring's to give (cleared) */
  let firstKept = 1;
  let lastTaken = 0;
  const removers = new Map<string, () => void>();

  const record = (channel: string, event: object) => {
    total++;
    ring[(total - 1) % capacity] = copyEventRecord(
      total,
      channel,
      event,
      getMainLoopFrame(),
      readStatsClock()
    );
  };

  /** Listens to the recorded channels while recording, to none otherwise */
  const sync = () => {
    const wanted = recording && !isDisposed ? channels : [];
    for (const [name, remove] of removers) {
      if (wanted.includes(name)) continue;
      remove();
      removers.delete(name);
    }
    for (const name of wanted) {
      if (removers.has(name)) continue;
      const listener = (event: object) => record(name, event);
      const channel = getEventChannel(name as EventChannelName);
      removers.set(
        name,
        entityId === undefined
          ? onEvent(channel, listener)
          : onEvent(channel, listener, { entityId: entityId as never })
      );
    }
  };

  /** The ring's records from `seq` on, oldest first */
  const getFrom = (seq: number) => {
    const from = Math.max(seq, firstKept, total - capacity + 1);
    const records: EventRecord[] = [];
    for (let s = from; s <= total; s++) records.push(ring[(s - 1) % capacity] as EventRecord);
    return records;
  };

  const setChannels = (names: readonly string[]) => {
    channels = [...new Set(names)];
    sync();
  };
  setChannels(opts.channels ?? []);

  return {
    capacity,
    setChannels,
    getChannels: () => channels,
    setRecording: (isRecording) => {
      recording = isRecording;
      sync();
    },
    isRecording: () => recording,
    getRecords: () => getFrom(1),
    getTotal: () => total,
    clear: () => {
      firstKept = total + 1;
      ring.fill(undefined);
    },
    take: () => {
      const from = lastTaken + 1;
      const records = getFrom(from);
      const dropped = total - from + 1 - records.length;
      lastTaken = total;
      return { records, dropped };
    },
    dispose: () => {
      isDisposed = true;
      sync();
    },
  };
};
