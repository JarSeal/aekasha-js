import { describe, expect, it } from 'vitest';
import {
  formatRulerTick,
  getFrame,
  getItemPlace,
  getMaxZoom,
  getRulerStep,
  getSpanLength,
  moveItem,
  snapAround,
  snapToFrame,
  stepFrames,
} from './TimelineMath';

const CLIP = { start: 0, end: 1.05 };

describe('the timeline’s frames (p383 V2)', () => {
  it('a time is in the frame it started, float noise aside', () => {
    expect(getFrame(0, 30)).toBe(0);
    expect(getFrame(0.1 + 0.2, 10)).toBe(3);
    expect(getFrame(29 / 30, 30)).toBe(29);
    expect(getFrame(0.499, 30)).toBe(14);
    expect(Object.is(getFrame(-1e-9, 30), 0)).toBe(true);
  });

  it('snaps to the nearest frame, and to the range’s end though it’s on none', () => {
    expect(snapToFrame(0.51, 10, CLIP)).toBe(0.5);
    expect(snapToFrame(0.56, 10, CLIP)).toBe(0.6);
    expect(snapToFrame(1.2, 10, CLIP)).toBe(1.05);
    expect(snapToFrame(-1, 10, CLIP)).toBe(0);
  });

  it('steps from between two frames to the next one on its side, never past the range', () => {
    expect(stepFrames(0.5, 1, 10, CLIP)).toBe(0.6);
    expect(stepFrames(0.55, 1, 10, CLIP)).toBe(0.6);
    expect(stepFrames(0.55, -1, 10, CLIP)).toBe(0.5);
    expect(stepFrames(1.05, -1, 10, CLIP)).toBe(1);
    expect(stepFrames(1, 10, 10, CLIP)).toBe(1.05);
    expect(stepFrames(0.2, -10, 10, CLIP)).toBe(0);
  });

  it('every frame is reached, at a rate whose frames aren’t exact', () => {
    const range = { start: 0, end: 4 };
    let time = 0;
    for (let frame = 1; frame <= 120; frame++) {
      time = stepFrames(time, 1, 30, range);
      expect(getFrame(time, 30)).toBe(frame);
    }
    for (let frame = 119; frame >= 0; frame--) {
      time = stepFrames(time, -1, 30, range);
      expect(getFrame(time, 30)).toBe(frame);
    }
  });
});

describe('the ruler’s steps', () => {
  it('nice steps at least 64 px apart', () => {
    for (const pxPerSecond of [3, 20, 70, 150, 333, 1200]) {
      for (const units of ['seconds', 'frames'] as const) {
        const pxPerUnit = units === 'frames' ? pxPerSecond / 30 : pxPerSecond;
        const { step, parts } = getRulerStep(units, pxPerUnit);
        expect(step * pxPerUnit).toBeGreaterThanOrEqual(64 * (1 - 1e-9));
        expect(step * pxPerUnit).toBeLessThan(64 * 2.5 + (units === 'frames' ? pxPerUnit * 5 : 1));
        expect(parts).toBeGreaterThan(0);
      }
    }
  });

  it('frames are whole, and so are the marks between two labels', () => {
    for (const pxPerFrame of [0.1, 0.7, 2, 3, 7, 20, 30, 40, 90]) {
      const { step, parts } = getRulerStep('frames', pxPerFrame);
      expect(Number.isInteger(step)).toBe(true);
      expect(Number.isInteger(step / parts)).toBe(true);
    }
    expect(getRulerStep('frames', 30)).toEqual({ step: 5, parts: 5, decimals: 0 });
  });

  it('a label has the decimals its step needs', () => {
    expect(formatRulerTick(0.5, getRulerStep('seconds', 300))).toBe('0.50');
    expect(formatRulerTick(2, getRulerStep('seconds', 100))).toBe('2');
    expect(formatRulerTick(15, getRulerStep('frames', 30))).toBe('15');
  });

  it('the closest zoom shows a frame 40 px wide, and a range that fits isn’t zoomed', () => {
    expect(getMaxZoom({ start: 0, end: 2 }, 30, 600)).toBe(4);
    expect(getMaxZoom({ start: 0, end: 0.1 }, 30, 600)).toBe(1);
    expect(getMaxZoom({ start: 0, end: 0 }, 30, 600)).toBe(1);
  });
});

describe('an item’s place and moves', () => {
  const range = { start: 0, end: 2 };
  const opts = { range, frame: 0.1, wraps: false };
  const around = { ...opts, wraps: true };
  const near = (item: { time: number; end?: number }) => [
    Math.round(item.time * 1e6) / 1e6,
    Math.round((item.end ?? NaN) * 1e6) / 1e6,
  ];

  it('a span across the range’s end is two parts; what’s outside is nowhere', () => {
    expect(getItemPlace({ time: 1.5, end: 0.4 }, range)).toEqual({
      start: 1.5,
      end: 2,
      restEnd: 0.4,
    });
    expect(getItemPlace({ time: 1.5, end: 3 }, range)).toEqual({
      start: 1.5,
      end: 2,
      restEnd: NaN,
    });
    expect(getItemPlace({ time: 2.1 }, range)).toBe(null);
    expect(getItemPlace({ time: 2.1, end: 3 }, range)).toBe(null);
    expect(getSpanLength({ time: 1.5, end: 0.4 }, range)).toBeCloseTo(0.9);
  });

  it('a span keeps its length, stopping at the ends or going around them', () => {
    const span = { time: 1, end: 1.5 };
    expect(near(moveItem(span, 'both', 1.8, opts))).toEqual([1.5, 2]);
    expect(near(moveItem(span, 'both', -1, opts))).toEqual([0, 0.5]);
    expect(near(moveItem(span, 'both', 1.8, around))).toEqual([1.8, 0.3]);
    expect(near(moveItem(span, 'both', 1.5, around))).toEqual([1.5, 2]);
    expect(near(moveItem(span, 'both', -0.2, around))).toEqual([1.8, 0.3]);
    // One already across goes around without `wraps` too
    expect(near(moveItem({ time: 1.8, end: 0.3 }, 'both', 2.1, opts))).toEqual([0.1, 0.6]);
    expect(moveItem({ time: 0, end: 2 }, 'both', 0.5, around)).toEqual({ time: 0, end: 2 });
  });

  it('its ends stay a frame apart, and a frame short of the whole range around it', () => {
    const span = { time: 1, end: 1.5 };
    expect(near(moveItem(span, 'start', 1.9, opts))).toEqual([1.4, 1.5]);
    expect(near(moveItem(span, 'end', 0.2, opts))).toEqual([1, 1.1]);
    expect(near(moveItem(span, 'end', 2.4, opts))).toEqual([1, 2]);
    expect(near(moveItem(span, 'end', 2.4, around))).toEqual([1, 0.4]);
    expect(near(moveItem(span, 'end', 9, around))).toEqual([1, 0.9]);
    expect(near(moveItem(span, 'start', -0.2, around))).toEqual([1.8, 1.5]);
  });

  it('past an end it snaps to the frames of the next time around', () => {
    const odd = { start: 0, end: 1.05 };
    expect(snapAround(0.52, 10, odd)).toBe(0.5);
    expect(snapAround(1.27, 10, odd)).toBeCloseTo(1.25);
    expect(snapAround(-0.07, 10, odd)).toBeCloseTo(-0.05);
  });
});
