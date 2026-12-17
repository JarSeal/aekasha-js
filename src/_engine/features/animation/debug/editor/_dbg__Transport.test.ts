import { beforeEach, describe, expect, test } from 'vitest';
import {
  createTransport,
  DEFAULT_TRANSPORT,
  type Transport,
  type TransportSettings,
} from './_dbg__Transport';

let transport: Transport;
beforeEach(() => {
  transport = createTransport();
});

/** A 2 s clip at 10 fps */
const set = (
  settings: Partial<TransportSettings> = {},
  range?: { start: number; end: number },
  time?: number
) =>
  transport.setClip(
    { duration: 2, frameRate: 10 },
    { ...DEFAULT_TRANSPORT, ...settings },
    range,
    time
  );
/** The times after each of `count` advances of `delta` */
const play = (count: number, delta = 0.5) =>
  Array.from({ length: count }, () => {
    transport.advance(delta);
    return Math.round(transport.getTime() * 1000) / 1000;
  });

describe('LOOP', () => {
  test('goes round the clip, however long the frame', () => {
    set();
    expect(play(5)).toEqual([0.5, 1, 1.5, 0, 0.5]);
    expect(play(1, 21)).toEqual([1.5]);
  });

  test('in reverse starts at the end', () => {
    set({ isReversed: true });
    expect(transport.getTime()).toBe(2);
    expect(play(5)).toEqual([1.5, 1, 0.5, 2, 1.5]);
  });

  test('goes round its range, from outside it into it', () => {
    set({}, { start: 0.5, end: 1.5 });
    expect(transport.getTime()).toBe(0.5);
    expect(play(3, 0.4)).toEqual([0.9, 1.3, 0.7]);
    transport.seek(0);
    expect(play(2, 0.4)).toEqual([0.4, 0.8]);
    transport.seek(1.9);
    expect(play(1, 0.4)).toEqual([0.5]);
    transport.setSettings({ isReversed: true });
    transport.seek(0.2);
    expect(play(1, 0.4)).toEqual([1.5]);
    transport.seek(2);
    expect(play(2, 0.4)).toEqual([1.6, 1.2]);
  });

  test('counts the loops gone round, backwards less, and no jump into the range', () => {
    set({}, { start: 0.5, end: 1.5 });
    play(3, 0.4);
    expect(transport.takeLoops()).toBe(1);
    expect(transport.takeLoops()).toBe(0);
    // Two and a bit in one frame
    play(1, 2.1);
    expect(transport.takeLoops()).toBe(2);
    transport.seek(1.9);
    play(1, 0.4);
    expect(transport.takeLoops()).toBe(0);
    transport.setSettings({ isReversed: true });
    transport.seek(0.7);
    play(1, 0.4);
    expect(transport.takeLoops()).toBe(-1);
    transport.seek(0.2);
    play(1, 0.4);
    expect(transport.takeLoops()).toBe(0);
    // A ping-pong turns, a seek jumps: neither is a loop
    transport.setSettings({ mode: 'PING_PONG', isReversed: false });
    play(6, 0.4);
    expect(transport.takeLoops()).toBe(0);
    // Another clip starts at none
    transport.setSettings({ mode: 'LOOP' });
    play(4, 0.4);
    set();
    expect(transport.takeLoops()).toBe(0);
  });

  test('plays at its speed, kept between a tenth and twice', () => {
    set({ speed: 0.5 });
    expect(play(1)).toEqual([0.25]);
    transport.setSettings({ speed: 9 });
    expect(transport.getSettings().speed).toBe(2);
    transport.setSettings({ speed: 0 });
    expect(transport.getSettings().speed).toBe(0.1);
  });
});

describe('PING_PONG', () => {
  test('turns at both ends, more than once in a long frame', () => {
    set({ mode: 'PING_PONG' });
    expect(play(6, 0.75)).toEqual([0.75, 1.5, 1.75, 1, 0.25, 0.5]);
    // 0.5 on the way up, 4 s a round
    expect(play(1, 4)).toEqual([0.5]);
    expect(play(1, 2)).toEqual([1.5]);
    expect(play(1, 0.5)).toEqual([1]);
  });

  test('in reverse goes to the start first, and a reverse turns it where it is', () => {
    set({ mode: 'PING_PONG', isReversed: true });
    expect(play(2)).toEqual([1.5, 1]);
    transport.setSettings({ isReversed: false });
    expect(play(1)).toEqual([1.5]);
    transport.setSettings({ speed: 2 });
    expect(play(1, 0.5)).toEqual([1.5]);
  });

  test('comes into its range from either side', () => {
    set({ mode: 'PING_PONG' }, { start: 0.5, end: 1.5 }, 2);
    expect(play(3, 0.4)).toEqual([1.6, 1.2, 0.8]);
    transport.seek(0);
    expect(play(2, 0.4)).toEqual([0.4, 0.8]);
    transport.seek(2);
    // 0.5 up to the range, 1 across it, 0.25 back
    expect(play(1, 1.75)).toEqual([0.75]);
    expect(play(1, 0.25)).toEqual([1]);
  });
});

describe('ONCE', () => {
  test('stops at its end, and plays again from its start', () => {
    set({ mode: 'ONCE' });
    expect(play(5, 0.8)).toEqual([0.8, 1.6, 2, 2, 2]);
    expect(transport.isPlaying()).toBe(false);
    transport.play();
    expect(transport.getTime()).toBe(0);
    // Paused on the way, it goes on from there
    play(1);
    transport.pause();
    expect(play(1)).toEqual([0.5]);
    transport.play();
    expect(play(1)).toEqual([1]);
  });

  test('in reverse ends at its start', () => {
    set({ mode: 'ONCE', isReversed: true }, { start: 0.5, end: 1.5 });
    expect(play(2, 0.8)).toEqual([0.7, 0.5]);
    expect(transport.isPlaying()).toBe(false);
    transport.play();
    expect(transport.getTime()).toBe(1.5);
  });
});

test('a step pauses and goes a frame on or back, onto a frame, within the clip', () => {
  set({}, { start: 0.5, end: 1.5 }, 0.63);
  transport.step(1);
  expect(transport.getTime()).toBeCloseTo(0.7);
  expect(transport.isPlaying()).toBe(false);
  transport.step(-10);
  expect(transport.getTime()).toBe(0);
  transport.step(100);
  expect(transport.getTime()).toBe(2);
});

test('a held time stands still while it plays, and goes on from where it is let go', () => {
  set();
  transport.setHeld(true);
  transport.seek(1.2);
  expect(play(2)).toEqual([1.2, 1.2]);
  expect(transport.isPlaying()).toBe(true);
  transport.setHeld(false);
  expect(play(1)).toEqual([1.7]);
});

test('another clip keeps whether it plays, and lets a hold go', () => {
  set();
  transport.setHeld(true);
  transport.setClip({ duration: 1, frameRate: null }, DEFAULT_TRANSPORT, { start: 0.5, end: 9 }, 5);
  expect(transport.getTime()).toBe(1);
  expect(transport.getFrameRate()).toBe(30);
  expect(play(1, 0.25)).toEqual([0.75]);
  transport.pause();
  set();
  expect(transport.isPlaying()).toBe(false);
});

test('no clip, a single pose or an empty range stays where it is', () => {
  expect(play(1)).toEqual([0]);
  transport.setClip({ duration: 0, frameRate: null }, DEFAULT_TRANSPORT);
  expect(play(1)).toEqual([0]);
  set({ mode: 'PING_PONG' }, { start: 1, end: 1 });
  expect(play(1)).toEqual([1]);
});
