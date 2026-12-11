import { describe, expect, it } from 'vitest';
import { EVENT_STAT, getEventChannel, onEvent } from '../EventChannel';
import type { EventChannel } from '../EventTypes';
import type { EventRecord } from './_dbg__EventRecorder';
import {
  createEventChannelRow,
  filterEventRecords,
  formatListenerSite,
  parseListenerSite,
  toSourcePath,
  updateEventChannelRow,
} from './_dbg__EventsTabData';

declare module '../EventTypes' {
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
