import { describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ frame: 0 }));
vi.mock(import('../kernel/loop/MainLoop'), () => ({ getMainLoopFrame: () => state.frame }));

import { emitEvent, getEventChannel, hasEventListeners } from '../kernel/events/EventChannel';
import { testBridgeEvents } from './_dbg__TestBridgeEvents';

// Through 'aekasha' only: a second path to the interface drops the app's channels' keys
declare module 'aekasha' {
  interface EngineEventMap {
    'bridgeTest.step': { entityId: number; foot: string };
  }
}

const { events } = testBridgeEvents;

describe("the test bridge's events", () => {
  it('records the named channels and gives what came since the last take, then stops on []', () => {
    expect(events.take()).toEqual({ records: [], dropped: 0 });
    // Named before the channel is made: recording starts at its first emit
    events.record(['bridgeTest.step']);
    const step = getEventChannel('bridgeTest.step');
    expect(hasEventListeners(step)).toBe(true);
    state.frame = 10;
    emitEvent(step, { entityId: 3, foot: 'L' });
    state.frame = 11;
    emitEvent(step, { entityId: 3, foot: 'R' });
    const take = events.take();
    expect(take.dropped).toBe(0);
    expect(take.records.map((r) => [r.frame, r.channel, r.entityId, r.event.foot])).toEqual([
      [10, 'bridgeTest.step', 3, 'L'],
      [11, 'bridgeTest.step', 3, 'R'],
    ]);
    // Plain data, as page.evaluate hands it over
    expect(JSON.parse(JSON.stringify(take))).toEqual(take);
    expect(events.take().records).toEqual([]);

    emitEvent(step, { entityId: 4, foot: 'L' });
    events.record([]);
    expect(hasEventListeners(step)).toBe(false);
    emitEvent(step, { entityId: 5, foot: 'L' });
    // What was recorded and not taken stays
    expect(events.take().records.map((r) => r.entityId)).toEqual([4]);
  });
});
