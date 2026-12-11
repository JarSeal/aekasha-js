import { describe, expect, test } from 'vitest';
import { isNotifyPassed, NOTIFY_SPAN } from './AnimationNotifies';
import type { ClipNotifyList } from './AnimationTypes';

const list = (...times: number[]): ClipNotifyList => ({
  times: Float64Array.from(times),
  minWeights: new Float64Array(times.length),
  names: times.map(String),
  ids: new Int32Array(times.length),
  bones: times.map(() => null),
});

/** The notifies of `notifies` passed by an advance from `from` to `to` on a phase of `period` (0:
 * none) of a clip of `duration` */
const passed = (notifies: ClipNotifyList, from: number, to: number, period = 0, duration = 1) => {
  const span = new Float64Array(4);
  span[NOTIFY_SPAN.FROM] = from;
  span[NOTIFY_SPAN.TO] = to;
  span[NOTIFY_SPAN.PERIOD] = period;
  span[NOTIFY_SPAN.DURATION] = duration;
  return notifies.names.filter((_, i) => isNotifyPassed(notifies, i, span));
};

describe('a notify passed', () => {
  const notifies = list(0, 0.25, 0.5, 1);

  test('without a period: in (from, to], or [to, from) in reverse', () => {
    expect(passed(notifies, 0, 0.5)).toEqual(['0.25', '0.5']);
    expect(passed(notifies, 0.5, 0)).toEqual(['0', '0.25']);
    expect(passed(notifies, 0.25, 0.25)).toEqual([]);
  });

  test("a loop's: across its wrap, and once however far the advance", () => {
    expect(passed(notifies, 0.75, 1.3, 1)).toEqual(['0', '0.25', '1']);
    expect(passed(notifies, 0.1, 5.2, 1)).toEqual(['0', '0.25', '0.5', '1']);
    expect(passed(notifies, 0.3, -0.8, 1)).toEqual(['0', '0.25', '0.5', '1']);
    expect(passed(list(0.25), 2.3, 2.2, 1)).toEqual(['0.25']);
  });

  test("a ping-pong's: on the way there and back, its ends once", () => {
    // The phase is 0..2: there, then back (the time 2 - phase)
    expect(passed(notifies, 0.9, 1.1, 2)).toEqual(['1']);
    expect(passed(notifies, 1.2, 1.6, 2)).toEqual(['0.5']);
    expect(passed(notifies, 1.6, 2.1, 2)).toEqual(['0', '0.25']);
    expect(passed(list(0.5), 0, 2, 2)).toEqual(['0.5']);
  });
});
