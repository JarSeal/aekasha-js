// p383 V6
/**
 * The animation editor's transport: the clock of the clip preview. A mode, a speed and a direction
 * over a part of the clip (the timeline's loop range) give one time; the preview shows the clip
 * there, so a scrub, a frame step and playing are the same thing to it. Pure: no DOM, no three.
 *
 * - Playing from outside the range goes into it: on up to it when it's ahead, else from its start
 *   (its end in reverse).
 * - The user's hold (a drag of the playhead) stands over playing: the clock goes on from where it's
 *   let go.
 */
import { clamp, stepFrames } from '../../../../ui/data/timeline/TimelineMath';
import type { TimelineRange } from '../../../../ui/data/timeline/TimelineTypes';

/** How the clip goes on at the range's end: round again, back the way it came, or not at all. */
export const TRANSPORT_MODES = ['LOOP', 'PING_PONG', 'ONCE'] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];

export const MIN_TRANSPORT_SPEED = 0.1;
export const MAX_TRANSPORT_SPEED = 2;
/** A clip without a frame rate of its own (single keys) */
export const DEFAULT_FRAME_RATE = 30;

/** How a clip plays. */
export type TransportSettings = {
  mode: TransportMode;
  /** × the clip's own, 0.1 to 2 */
  speed: number;
  /** From its end to its start (a ping-pong: that way first) */
  isReversed: boolean;
};

export const DEFAULT_TRANSPORT: Readonly<TransportSettings> = {
  mode: 'LOOP',
  speed: 1,
  isReversed: false,
};

/** The clip the transport plays, as the manifest has it. */
export type TransportClip = { duration: number; frameRate: number | null };

export type Transport = {
  /** Another clip with its settings and the part of it that plays, at a time (by default where its
   * playing starts). Whether it's playing stays; a hold ends. */
  setClip: (
    clip: TransportClip,
    settings: Readonly<TransportSettings>,
    range?: TimelineRange | null,
    time?: number
  ) => void;
  getDuration: () => number;
  getFrameRate: () => number;
  getSettings: () => Readonly<TransportSettings>;
  /** Changes some of the settings, the clip playing on from where it is. */
  setSettings: (changes: Partial<TransportSettings>) => void;
  /** The part that plays. */
  setRange: (range: TimelineRange) => void;
  /** The part that plays, null for the whole clip. */
  getRange: () => TimelineRange | null;
  /** The part that plays, the whole clip's too: the transport's own object (no copy, for every
   * frame), which the next `setClip` or `setRange` replaces. */
  readRange: () => Readonly<TimelineRange>;
  getTime: () => number;
  /** Moves to a time of the clip (clamped to it), playing or not. */
  seek: (time: number) => void;
  /** Pauses, and moves by whole frames. */
  step: (frames: number) => void;
  isPlaying: () => boolean;
  /** Plays on; a clip that played `ONCE` to its end, from its start. */
  play: () => void;
  pause: () => void;
  /** The user holds the time (true), or lets it go. */
  setHeld: (isHeld: boolean) => void;
  /** Moves the time on by the frame's `delta`, in seconds. */
  advance: (delta: number) => void;
  /** The times a `LOOP` went round its range since the last call (or the clip's start), less
   * those it went round backwards: what a travelling root adds up. A seek, a ping-pong's turn and
   * a play into the range from outside it count none. */
  takeLoops: () => number;
};

const mod = (value: number, period: number) => ((value % period) + period) % period;

/** Creates the transport, playing, without a clip. */
export const createTransport = (): Transport => {
  let duration = 0;
  let frameRate = DEFAULT_FRAME_RATE;
  let settings: TransportSettings = { ...DEFAULT_TRANSPORT };
  let range: TimelineRange = { start: 0, end: 0 };
  let time = 0;
  let isPlaying = true;
  let isHeld = false;
  /** Which way it plays now: the settings', turned at each end by a ping-pong */
  let direction = 1;
  /** The loops gone round since the last `takeLoops` */
  let loops = 0;

  const getPlayStart = () => (settings.isReversed ? range.end : range.start);
  const resetDirection = () => (direction = settings.isReversed ? -1 : 1);

  const setRange = (next: TimelineRange) => {
    const start = clamp(next.start, 0, duration);
    range = { start, end: clamp(next.end, start, duration) };
  };

  const seek = (next: number) => (time = clamp(next, 0, duration));

  /** Whether the range is behind it, the way it plays */
  const isPast = () => (direction > 0 ? time >= range.end : time <= range.start);

  /** A ping-pong's way: up to the range from outside it, then there and back on a phase of twice
   * its length */
  const advancePingPong = (distance: number) => {
    const { start, end } = range;
    const length = end - start;
    let left = distance;
    if (time < start || time > end) {
      direction = time < start ? 1 : -1;
      const edge = time < start ? start : end;
      const away = Math.abs(edge - time);
      if (left <= away) {
        time += direction * left;
        return;
      }
      left -= away;
      time = edge;
    }
    const at = direction > 0 ? time - start : end + length - time;
    const phase = mod(at + left, length * 2);
    direction = phase < length ? 1 : -1;
    time = start + (direction > 0 ? phase : length * 2 - phase);
  };

  return {
    setClip: (clip, nextSettings, nextRange, at) => {
      duration = Math.max(0, clip.duration);
      frameRate = clip.frameRate || DEFAULT_FRAME_RATE;
      settings = { ...nextSettings };
      setRange(nextRange ?? { start: 0, end: duration });
      resetDirection();
      isHeld = false;
      loops = 0;
      seek(at ?? getPlayStart());
    },
    getDuration: () => duration,
    getFrameRate: () => frameRate,
    getSettings: () => settings,
    setSettings: (changes) => {
      const { mode, isReversed } = settings;
      settings = { ...settings, ...changes };
      settings.speed = clamp(settings.speed, MIN_TRANSPORT_SPEED, MAX_TRANSPORT_SPEED);
      // A ping-pong turns round where it is, whichever way it was going
      if (
        settings.isReversed !== isReversed &&
        settings.mode === 'PING_PONG' &&
        mode === 'PING_PONG'
      )
        direction = -direction;
      else if (settings.mode !== mode || settings.isReversed !== isReversed) resetDirection();
    },
    setRange,
    getRange: () => (range.start <= 0 && range.end >= duration ? null : { ...range }),
    readRange: () => range,
    getTime: () => time,
    seek,
    step: (frames) => {
      isPlaying = false;
      time = stepFrames(time, frames, frameRate, { start: 0, end: duration });
    },
    isPlaying: () => isPlaying,
    play: () => {
      isPlaying = true;
      if (settings.mode === 'ONCE' && isPast()) time = getPlayStart();
    },
    pause: () => (isPlaying = false),
    setHeld: (next) => (isHeld = next),
    advance: (delta) => {
      const length = range.end - range.start;
      if (!isPlaying || isHeld || !(delta > 0) || !(length > 0)) return;
      const distance = delta * settings.speed;
      if (settings.mode === 'PING_PONG') {
        advancePingPong(distance);
        return;
      }
      const next = time + direction * distance;
      const isOver = direction > 0 ? next >= range.end : next <= range.start;
      if (!isOver) {
        time = next;
      } else if (settings.mode === 'ONCE') {
        time = direction > 0 ? range.end : range.start;
        isPlaying = false;
      } else if (direction > 0) {
        // From past the range it's a jump into it, not a loop
        if (time <= range.end) loops += Math.floor((next - range.start) / length);
        time = time > range.end ? range.start : range.start + mod(next - range.end, length);
      } else {
        if (time >= range.start) loops -= Math.floor((range.end - next) / length);
        time = time < range.start ? range.end : range.end - mod(range.start - next, length);
      }
    },
    takeLoops: () => {
      const taken = loops;
      loops = 0;
      return taken;
    },
  };
};
