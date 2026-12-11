/**
 * The scene runner's event counts (`SceneVerifyConfig.events`, p379 Phase 4): the engine events
 * the test bridge recorded from its install, counted per channel after the probe, and the counts
 * against the baseline entry's. Pure: `sceneEvents.test.ts` covers them.
 */
import type { TestBridgeEventTake } from '../../src/_engine/debug/TestBridge';

/** What comparing a run's event counts found, for the run's result */
export type EventCountFindings = { failures: string[]; warnings: string[]; notes: string[] };

/** The counts a baseline entry keeps, at its probe's steps */
export type EventCountBaseline = {
  eventCounts?: Record<string, number>;
  steps?: number;
  commit: string;
};

/** Each channel's events in a take, in the setting's order, a channel that told nothing at 0 */
export const countEvents = (take: TestBridgeEventTake, channels: readonly string[]) => {
  const counts: Record<string, number> = {};
  for (const channel of channels) counts[channel] = 0;
  for (const record of take.records) {
    if (record.channel in counts) counts[record.channel]++;
  }
  return counts;
};

/**
 * A run's event counts against its baseline's (`base`; none while recording): a note with the
 * counts, a failure for a lost record (the counts would be short), a warning for a channel that
 * told nothing, and per changed count a failure when `isStrict` (`MAIN_THREAD`), else a note. A
 * baseline at other probe steps, or without a channel's count, is a `no baseline` note (the run
 * is NEW).
 * @param source whose baseline it is, when not the run's own (Firefox compares with Chromium's)
 */
export const compareEventCounts = (opts: {
  counts: Record<string, number>;
  dropped: number;
  steps: number | undefined;
  base: EventCountBaseline | undefined | null;
  isStrict: boolean;
  source?: string;
}): EventCountFindings => {
  const { counts, base } = opts;
  const findings: EventCountFindings = { failures: [], warnings: [], notes: [] };
  const entries = Object.entries(counts);
  findings.notes.push(`events: ${entries.map(([channel, n]) => `${channel} ${n}`).join(', ')}`);
  if (opts.dropped) {
    findings.failures.push(
      `the test bridge's recorder lost ${opts.dropped} event(s) (its ring between two takes): fewer channels or probe steps`
    );
  }
  for (const [channel, n] of entries) {
    if (!n) findings.warnings.push(`${channel} told nothing (is the channel's name right?)`);
  }
  if (base === null) return findings; // Recording: nothing to compare with
  const of = opts.source ? ` (${opts.source})` : '';
  if (!base?.eventCounts) {
    findings.notes.push(`no baseline event counts${of}`);
    return findings;
  }
  if (base.steps !== opts.steps) {
    findings.notes.push(
      `no baseline event counts at ${opts.steps} steps${of} (baseline: ${base.steps})`
    );
    return findings;
  }
  for (const [channel, n] of entries) {
    const was = base.eventCounts[channel];
    if (was === undefined) {
      findings.notes.push(`no baseline count of ${channel}${of}`);
    } else if (was !== n) {
      const msg = `${channel} told ${n} event(s), baseline ${was} (${opts.source ? `${opts.source}, ` : ''}${base.commit})`;
      if (opts.isStrict) findings.failures.push(msg);
      else
        findings.notes.push(
          `${msg}: not failed off MAIN_THREAD, where characters aren't deterministic (p428)`
        );
    }
  }
  return findings;
};
