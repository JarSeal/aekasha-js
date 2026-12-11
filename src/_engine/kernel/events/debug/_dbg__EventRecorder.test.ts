import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ frame: 0, warnings: [] as string[] }));

vi.mock(import('../../loop/MainLoop'), () => ({ getMainLoopFrame: () => state.frame }));
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: (message: unknown) => void state.warnings.push(String(message)),
}));

import { registerEventChannelDebug } from '../../../debug/EventChannelDebug';
import { emitEvent, getEventChannel, hasEventListeners } from '../EventChannel';
import {
  createEventRecorder,
  describeEvent,
  formatEventFields,
  type EventRecorder,
} from './_dbg__EventRecorder';

// Through 'aekasha' only: a second path to the interface drops the app's channels' keys
declare module 'aekasha' {
  interface EngineEventMap {
    'recorderTest.step': { entityId: number; foot: string; weight: number; data: object };
    'recorderTest.plain': { value: number };
  }
}

const recorders: EventRecorder[] = [];
const removers: (() => void)[] = [];
const record = (opts: Parameters<typeof createEventRecorder>[0]) => {
  const recorder = createEventRecorder(opts);
  recorders.push(recorder);
  return recorder;
};

afterEach(() => {
  recorders.splice(0).forEach((r) => r.dispose());
  removers.splice(0).forEach((remove) => remove());
  state.frame = 0;
  state.warnings.length = 0;
});

const step = getEventChannel('recorderTest.step');
const plain = getEventChannel('recorderTest.plain');
/** The emitter's reused object */
const stepEvent = { entityId: 0, foot: 'L', weight: 0, data: {} };
const emitStep = (entityId: number, foot: string, weight = 1) => {
  stepEvent.entityId = entityId;
  stepEvent.foot = foot;
  stepEvent.weight = weight;
  emitEvent(step, stepEvent);
};

describe('the event recorder', () => {
  it("keeps plain copies of its channels' events: frame, channel, entity, line, primitives", () => {
    const recorder = record({ capacity: 8, channels: ['recorderTest.step'] });
    state.frame = 42;
    emitStep(7, 'L', 0.123456);
    emitStep(8, 'R');
    const [first, second] = recorder.getRecords();
    expect(first).toMatchObject({
      seq: 1,
      frame: 42,
      channel: 'recorderTest.step',
      entityId: 7,
      line: 'foot: L · weight: 0.123',
      event: { entityId: 7, foot: 'L', weight: 0.123456 },
    });
    expect(first.event).not.toHaveProperty('data');
    expect(first.event).not.toBe(stepEvent);
    expect(second.event.foot).toBe('R');
    expect(JSON.parse(JSON.stringify(first))).toEqual(first);
  });

  it('listens only while recording, so a paused one leaves its channel unheard', () => {
    const recorder = record({ capacity: 8, channels: ['recorderTest.plain'], recording: false });
    expect(hasEventListeners(plain)).toBe(false);
    emitEvent(plain, { value: 1 });
    recorder.setRecording(true);
    expect(hasEventListeners(plain)).toBe(true);
    emitEvent(plain, { value: 2 });
    recorder.setRecording(false);
    emitEvent(plain, { value: 3 });
    expect(recorder.getRecords().map((r) => r.event.value)).toEqual([2]);
    expect(hasEventListeners(plain)).toBe(false);
  });

  it('follows its channels as they change, and stops for good when disposed', () => {
    const recorder = record({ capacity: 8 });
    recorder.setChannels(['recorderTest.plain', 'recorderTest.step', 'recorderTest.plain']);
    expect(recorder.getChannels()).toEqual(['recorderTest.plain', 'recorderTest.step']);
    recorder.setChannels(['recorderTest.step']);
    expect(hasEventListeners(plain)).toBe(false);
    expect(hasEventListeners(step)).toBe(true);
    recorder.dispose();
    recorder.setRecording(true);
    expect(hasEventListeners(step)).toBe(false);
  });

  it('keeps the last `capacity` events, oldest first', () => {
    const recorder = record({ capacity: 3, channels: ['recorderTest.plain'] });
    for (let i = 1; i <= 5; i++) emitEvent(plain, { value: i });
    expect(recorder.getRecords().map((r) => r.event.value)).toEqual([3, 4, 5]);
    expect(recorder.getTotal()).toBe(5);
  });

  it('takes what came since the last take, counting what the ring or a clear lost', () => {
    const recorder = record({ capacity: 3, channels: ['recorderTest.plain'] });
    emitEvent(plain, { value: 1 });
    expect(recorder.take()).toMatchObject({ records: [{ seq: 1 }], dropped: 0 });
    expect(recorder.take()).toEqual({ records: [], dropped: 0 });
    for (let i = 2; i <= 6; i++) emitEvent(plain, { value: i });
    const take = recorder.take();
    expect(take.records.map((r) => r.event.value)).toEqual([4, 5, 6]);
    expect(take.dropped).toBe(2);
    emitEvent(plain, { value: 7 });
    recorder.clear();
    expect(recorder.getRecords()).toEqual([]);
    emitEvent(plain, { value: 8 });
    expect(recorder.take()).toMatchObject({ records: [{ seq: 8 }], dropped: 1 });
  });

  it("records one entity's events through its own listener", () => {
    const recorder = record({ capacity: 8, channels: ['recorderTest.step'], entityId: 4 });
    expect(step.entityListeners.get(4)).toHaveLength(1);
    expect(step.listeners).toHaveLength(0);
    emitStep(3, 'L');
    emitStep(4, 'R');
    expect(recorder.getRecords().map((r) => r.entityId)).toEqual([4]);
  });

  it("describes an event by its channel's describe, its fields without one or when it throws", () => {
    expect(formatEventFields({ entityId: 1, name: 'footL', time: 0.5, on: true, x: null })).toBe(
      'name: footL · time: 0.5 · on: true · x: null'
    );
    removers.push(
      registerEventChannelDebug('recorderTest.step', { describe: (e) => `${e.foot} foot` })
    );
    expect(describeEvent('recorderTest.step', { entityId: 1, foot: 'L' })).toBe('L foot');
    removers.push(
      registerEventChannelDebug('recorderTest.plain', {
        describe: () => {
          throw new Error('bad');
        },
      })
    );
    expect(describeEvent('recorderTest.plain', { value: 2 })).toBe('value: 2');
    expect(describeEvent('recorderTest.plain', { value: 3 })).toBe('value: 3');
    expect(state.warnings).toHaveLength(1);
    expect(state.warnings[0]).toContain('recorderTest.plain');
  });
});
