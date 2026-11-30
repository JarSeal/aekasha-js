import { describe, expect, test } from 'vitest';
import { toDebugTextColor } from './_dbg__DebugTextView';

describe('toDebugTextColor (p394 D4)', () => {
  test('40 % of the way to white per channel, white and its hue kept', () => {
    expect(toDebugTextColor(0x000000)).toBe(0x666666);
    expect(toDebugTextColor(0xffffff)).toBe(0xffffff);
    expect(toDebugTextColor(0xff0000)).toBe(0xff6666);
    // The wireframes' kinematic blue and sleeping dark red
    expect(toDebugTextColor(0x2266ff).toString(16)).toBe('7aa3ff');
    expect(toDebugTextColor(0x8b0000).toString(16)).toBe('b96666');
  });
});
