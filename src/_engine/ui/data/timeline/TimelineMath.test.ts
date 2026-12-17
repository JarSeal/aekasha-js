import { describe, expect, it } from 'vitest';
import {
  formatRulerTick,
  getFrame,
  getMaxZoom,
  getRulerStep,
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
