import { describe, expect, it } from 'vitest';
import { EVENT_STAT, getEventChannel, onEvent } from '../EventChannel';
import type { EventChannel } from '../EventTypes';
import type { EventRecord } from './_dbg__EventRecorder';
import {
  createEventChannelRow,
  filterEventRecords,
  formatEventStats,
  formatListenerSite,
  parseListenerSite,
  sumEventStats,
  toSourcePath,
  updateEventChannelRow,
  type EventStatsFigures,
} from './_dbg__EventsTabData';

// Through 'aekasha' only: a second path to the interface drops the app's channels' keys
declare module 'aekasha' {
  interface EngineEventMap {
    'tabTest.entity': { entityId: number };
  }
}

describe("the Events tab's channel rows", () => {
  it('counts the listeners, then the rates from the stats since the last read', () => {
    const channel = getEventChannel('tabTest.entity');
    const removers = [
      onEvent(channel, () => {}),
      onEvent(channel, () => {}, { entityId: 1 }),
      onEvent(channel, () => {}, { entityId: 1 }),
      onEvent(channel, () => {}, { entityId: 2 }),
    ];
    // The tab's rows hold any channel
    const any = channel as unknown as EventChannel;
    const row = createEventChannelRow(any);
    updateEventChannelRow(row, any, null, 500, 30);
    expect(row).toMatchObject({
      id: 'tabTest.entity',
      domain: 'FRAME',
      listeners: 1,
      entityListeners: 3,
      entities: 2,
      perSecond: null,
      msPerFrame: null,
    });
    const prev = Float64Array.from(channel.stats);
    channel.stats[EVENT_STAT.EMITTED] += 60;
    channel.stats[EVENT_STAT.MS] += 1.5;
    updateEventChannelRow(row, any, prev, 500, 30);
    expect(row.perSecond).toBe(120);
    expect(row.msPerFrame).toBeCloseTo(0.05);
    expect([...prev]).toEqual([...channel.stats]);
    updateEventChannelRow(row, any, prev, 0, 0);
    expect(row.perSecond).toBeNull();
    removers.forEach((remove) => remove());
  });
});

describe('the events stats source', () => {
  /** A channel as the sum reads it: its stats and its listener count */
  const channel = (emitted: number, told: number, ms: number, listenerCount: number) =>
    ({ stats: Float64Array.of(emitted, told, ms), listenerCount }) as unknown as EventChannel;
  const out = (): EventStatsFigures => ({
    emittedPerSecond: 0,
    toldPerSecond: 0,
    heard: 0,
    channels: 0,
    msPerFrame: 0,
  });

  it("sums the channels' change since the last read, a new channel's from 0", () => {
    const a = channel(10, 30, 0.6, 2);
    const b = channel(0, 0, 0, 0);
    const prev = new Map<EventChannel, Float64Array>();
    const figures = sumEventStats([a, b], prev, 500, 30, out());
    expect(figures).toEqual({
      emittedPerSecond: 20,
      toldPerSecond: 60,
      heard: 1,
      channels: 2,
      msPerFrame: 0.02,
    });
    a.stats.set([15, 40, 0.9]);
    const c = channel(4, 4, 0.3, 1);
    sumEventStats([a, b, c], prev, 1000, 60, figures);
    expect(figures.emittedPerSecond).toBe(9);
    expect(figures.toldPerSecond).toBe(14);
    expect(figures.heard).toBe(2);
    expect(figures.channels).toBe(3);
    expect(figures.msPerFrame).toBeCloseTo(0.01);
    sumEventStats([a], prev, 0, 0, figures);
    expect(figures).toMatchObject({ emittedPerSecond: 0, toldPerSecond: 0, msPerFrame: 0 });
  });

  it('writes the Overview row: told a second, the channels heard, the ms a frame', () => {
    const figures = { ...out(), toldPerSecond: 142.4, heard: 4, channels: 6, msPerFrame: 0.0412 };
    expect(formatEventStats(figures)).toBe('142 told/s · 4 of 6 channels heard · 0.04 ms');
    expect(formatEventStats({ ...figures, toldPerSecond: 7.56 })).toBe(
      '7.6 told/s · 4 of 6 channels heard · 0.04 ms'
    );
  });
});

describe("a listener's site", () => {
  const origin = 'http://localhost:8080';

  it('maps a served module to its source, and nothing else', () => {
    expect(toSourcePath(`${origin}/_engine/features/animation/AnimationNotifies.ts?t=12`)).toBe(
      'src/_engine/features/animation/AnimationNotifies.ts'
    );
    expect(toSourcePath(`${origin}/app/scenes/a%20b/x.ts`)).toBe('src/app/scenes/a b/x.ts');
    expect(toSourcePath(`${origin}/node_modules/.vite/deps/three.js?v=1`)).toBeNull();
    expect(toSourcePath(`${origin}/@fs/home/x/y.ts`)).toBeNull();
    expect(toSourcePath(`${origin}/assets/index-abc.js`)).toBeNull();
    expect(toSourcePath('not a url')).toBeNull();
  });

  it("reads V8's and Firefox's frames, the core's left out", () => {
    const v8 = [
      'Error: Event listener added',
      `    at onEvent (${origin}/_engine/kernel/events/EventChannel.ts?t=1:150:22)`,
      `    at onAnimationNotify (${origin}/_engine/features/animation/AnimationNotifies.ts:120:10)`,
      `    at Object.build (${origin}/_engine/features/animation/debug/_dbg__AnimationSection.ts:317:34)`,
      `    at async ${origin}/app/scenes/x/x.ts:5:1`,
      `    at ${origin}/app/scenes/x/x.ts:9:1`,
    ].join('\n');
    const frames = parseListenerSite(v8);
    expect(frames).toEqual([
      {
        fn: 'onAnimationNotify',
        path: 'src/_engine/features/animation/AnimationNotifies.ts',
        url: `${origin}/_engine/features/animation/AnimationNotifies.ts`,
        line: 120,
      },
      expect.objectContaining({ fn: 'Object.build', line: 317 }),
      expect.objectContaining({ fn: null, path: 'src/app/scenes/x/x.ts', line: 5 }),
    ]);
    expect(formatListenerSite(frames)).toBe(
      'onAnimationNotify (AnimationNotifies.ts) ← Object.build (_dbg__AnimationSection.ts)'
    );

    const firefox = [
      `onEvent@${origin}/_engine/kernel/events/EventChannel.ts:150:22`,
      `start@${origin}/app/scenes/x/x.ts:12:3`,
      `@${origin}/assets/index.js:1:2`,
    ].join('\n');
    const ffFrames = parseListenerSite(firefox);
    expect(ffFrames.map((f) => [f.fn, f.path, f.line])).toEqual([
      ['start', 'src/app/scenes/x/x.ts', 12],
      [null, null, 1],
    ]);
    expect(formatListenerSite(ffFrames)).toBe('start (x.ts) ← (anonymous) (index.js)');
    expect(formatListenerSite(parseListenerSite(undefined))).toBe('unknown');
  });
});

describe("the recorder's filter", () => {
  const records = [
    { seq: 1, channel: 'animation.notify', entityId: 3, line: 'footL (Walk)' },
    { seq: 2, channel: 'character.stepEvent', entityId: 3, line: 'LAND 4.2 m/s' },
    { seq: 3, channel: 'animation.notify', entityId: 12, line: 'footR (Run)' },
    { seq: 4, channel: 'app.plain', entityId: null, line: 'value: 1' },
  ] as EventRecord[];
  const seqs = (filter: { channel?: string; entity?: string; text?: string }) =>
    filterEventRecords(records, { channel: '', entity: '', text: '', ...filter }).map((r) => r.seq);

  it('keeps every record newest first without a filter', () => {
    expect(seqs({})).toEqual([4, 3, 2, 1]);
  });

  it('keeps a channel, an entity, a text (any case, in the line or the channel)', () => {
    expect(seqs({ channel: 'animation.notify' })).toEqual([3, 1]);
    expect(seqs({ entity: ' 3 ' })).toEqual([2, 1]);
    expect(seqs({ entity: 'x' })).toEqual([]);
    expect(seqs({ text: 'FOOT' })).toEqual([3, 1]);
    expect(seqs({ text: 'stepevent' })).toEqual([2]);
    expect(seqs({ channel: 'animation.notify', entity: '12', text: 'run' })).toEqual([3]);
  });
});
