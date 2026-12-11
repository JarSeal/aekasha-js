// The test bridge's engine events (p379 Phase 3): `events.record(channels)` and `events.take()`,
// on a recorder of the events' debug tools (`createEventRecorder`) made at the first record, so a
// page that records nothing listens to nothing. The scene runner counts what it took (a scene's
// `events` setting, Phase 4: the example's footsteps), recording from the install through
// `window.__AEK_TEST_EVENTS__`: the copies are plain data, `frame` the main loop's, so under the
// test clock the same run takes the same events at the same frames.
import {
  createEventRecorder,
  type EventRecorder,
} from '../kernel/events/debug/_dbg__EventRecorder';
import type { AekTestBridge } from './TestBridge';

/**
 * The events the bridge's recorder keeps between two takes: past them the oldest are lost (counted
 * in the take's `dropped`).
 * @internal
 */
export const TEST_BRIDGE_EVENTS_CAPACITY = 4096;

let recorder: EventRecorder | null = null;

const record = (channels: string[]) => {
  recorder ??= createEventRecorder({ capacity: TEST_BRIDGE_EVENTS_CAPACITY });
  recorder.setChannels(channels);
};

/** Records the runner's channels (`window.__AEK_TEST_EVENTS__`) from the bridge's install, before
 * the first load; none: nothing listens until an `events.record` */
export const installTestEvents = (channels: string[] | null) => {
  if (channels?.length) record(channels);
};

/** The bridge's events methods, for `_installTestBridge` */
export const testBridgeEvents = {
  events: {
    record,
    take: () => recorder?.take() ?? { records: [], dropped: 0 },
  },
} satisfies Partial<AekTestBridge>;
