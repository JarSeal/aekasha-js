// The engine events' debug tools (p379 Phase 3), loaded by the boot's debug step through
// `EventsDebug.ts`: the Events drawer tab with its recorder, and the profiler's `events` row (the
// channels' stats summed, held while the Overview shows it).
import { registerStatsSource } from '../../../debug/Profiler';
import { readStatsClock } from '../../../utils/StatsClock';
import { getMainLoopFrame } from '../../loop/MainLoop';
import { acquireEventStats, getEventChannels, releaseEventStats } from '../EventChannel';
import type { EventChannel } from '../EventTypes';
import { _createEventsTab } from './_dbg__EventsTab';
import { formatEventStats, sumEventStats, type EventStatsFigures } from './_dbg__EventsTabData';

/**
 * The profiler source's id.
 * @internal
 */
export const EVENTS_STATS_SOURCE_ID = 'events';

/** The source's last read: each channel's stats, the clock and the frame */
const prevStats = new Map<EventChannel, Float64Array>();
let prevTimeMs = -1;
let prevFrame = 0;
const figures: EventStatsFigures = {
  emittedPerSecond: 0,
  toldPerSecond: 0,
  heard: 0,
  channels: 0,
  msPerFrame: 0,
};

/** The figures since the last read (none at the first read after a hold: it only starts) */
const readEventStatsFigures = (): Readonly<EventStatsFigures> | null => {
  const now = readStatsClock();
  const frame = getMainLoopFrame();
  const isFirst = prevTimeMs < 0;
  sumEventStats(getEventChannels(), prevStats, now - prevTimeMs, frame - prevFrame, figures);
  prevTimeMs = now;
  prevFrame = frame;
  return isFirst ? null : figures;
};

/**
 * Registers the engine events' debug tools (the boot's debug step).
 * @internal
 */
export const _registerEventsDebug = () => {
  _createEventsTab();
  registerStatsSource<Readonly<EventStatsFigures>>({
    id: EVENTS_STATS_SOURCE_ID,
    label: 'Events',
    acquire: () => {
      acquireEventStats();
      prevStats.clear();
      prevTimeMs = -1;
    },
    release: releaseEventStats,
    availability: () => (getEventChannels().length > 0 ? true : 'no event channel'),
    read: readEventStatsFigures,
    format: formatEventStats,
  });
};
