import { describe, expect, it } from 'vitest';
import type { TestBridgeEventRecord } from '../../src/_engine/debug/TestBridge';
import { compareEventCounts, countEvents } from './sceneEvents';

const record = (channel: string, seq: number): TestBridgeEventRecord => ({
  seq,
  frame: seq,
  timeMs: seq,
  channel,
  entityId: 1,
  line: '',
  event: {},
});

const CHANNELS = ['animation.notify', 'character.stepEvent', 'app.footstepCount'];

describe('countEvents', () => {
  it("counts each channel's records in the setting's order, one that told nothing at 0", () => {
    const take = {
      records: [
        record('app.footstepCount', 1),
        record('animation.notify', 2),
        record('animation.notify', 3),
        record('app.footstepCount', 4),
      ],
      dropped: 0,
    };
    const counts = countEvents(take, CHANNELS);
    expect(counts).toEqual({
      'animation.notify': 2,
      'character.stepEvent': 0,
      'app.footstepCount': 2,
    });
    expect(Object.keys(counts)).toEqual(CHANNELS);
  });

  it("leaves out a record of a channel the setting doesn't name", () => {
    const take = { records: [record('other', 1), record('animation.notify', 2)], dropped: 0 };
    expect(countEvents(take, ['animation.notify'])).toEqual({ 'animation.notify': 1 });
  });
});

describe('compareEventCounts', () => {
  const counts = { 'animation.notify': 7, 'character.stepEvent': 2 };
  const base = { eventCounts: { ...counts }, steps: 300, commit: 'abc' };
  const compare = (opts: Partial<Parameters<typeof compareEventCounts>[0]> = {}) =>
    compareEventCounts({ counts, dropped: 0, steps: 300, base, isStrict: true, ...opts });

  it('notes the counts, and finds nothing else when they match the baseline', () => {
    expect(compare()).toEqual({
      failures: [],
      warnings: [],
      notes: ['events: animation.notify 7, character.stepEvent 2'],
    });
  });

  it('fails a changed count on MAIN_THREAD, naming the channel and the baseline', () => {
    const found = compare({ counts: { ...counts, 'animation.notify': 6 } });
    expect(found.failures).toEqual(['animation.notify told 6 event(s), baseline 7 (abc)']);
  });

  it('only notes a changed count elsewhere', () => {
    const found = compare({ counts: { ...counts, 'character.stepEvent': 3 }, isStrict: false });
    expect(found.failures).toEqual([]);
    expect(found.notes[1]).toMatch(
      /^character\.stepEvent told 3 event\(s\), baseline 2 \(abc\): not failed off MAIN_THREAD/
    );
  });

  it("names the baseline it compared with when it is not the run's own", () => {
    const found = compare({
      counts: { ...counts, 'animation.notify': 6 },
      source: 'Chromium webgl',
    });
    expect(found.failures).toEqual([
      'animation.notify told 6 event(s), baseline 7 (Chromium webgl, abc)',
    ]);
  });

  it('is new without baseline counts, at other steps or without a channel', () => {
    expect(compare({ base: undefined }).notes[1]).toBe('no baseline event counts');
    expect(compare({ base: { steps: 300, commit: 'abc' } }).notes[1]).toBe(
      'no baseline event counts'
    );
    expect(compare({ steps: 240 }).notes[1]).toBe(
      'no baseline event counts at 240 steps (baseline: 300)'
    );
    const added = compare({ counts: { ...counts, 'app.footstepCount': 7 } });
    expect(added.notes[1]).toBe('no baseline count of app.footstepCount');
    expect(added.failures).toEqual([]);
  });

  it('compares nothing while recording', () => {
    expect(compare({ base: null, counts: { 'animation.notify': 1 } }).notes).toEqual([
      'events: animation.notify 1',
    ]);
  });

  it('warns on a channel that told nothing, and fails on lost records', () => {
    const found = compare({ counts: { ...counts, 'character.stepEvent': 0 }, dropped: 12 });
    expect(found.warnings).toEqual([
      "character.stepEvent told nothing (is the channel's name right?)",
    ]);
    expect(found.failures[0]).toMatch(/^the test bridge's recorder lost 12 event\(s\)/);
  });
});
