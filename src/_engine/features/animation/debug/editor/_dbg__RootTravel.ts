// p383 Phase 3
/**
 * The animation editor's travelling root, pure (no three): where the model stands when a clip's
 * root motion moves it (`RootMotion.ts`' curves) and its loops add up. The preview plays the clip
 * in place, so its root bone keeps its rest place on the ground (`pivot`) and its yaw plays; the
 * model's root is then moved by the curve's ground offset, in the place the loops before took it to.
 *
 * Each loop of the range `[start, end]` goes on from where the last one ended: the root bone's
 * ground frame at the clip's time t is G(t) = (pivot + offset(t), yaw(t)), so a loop moves the
 * place by L = G(end) G(start)⁻¹ (its end's frame over its start's), and backwards by L⁻¹. A
 * transform is a turn about the up axis (yaw, positive left: from +z toward +x) and a move on the
 * ground (x, z), applied turn first.
 */
import {
  type ClipRootMotion,
  readRootOffsetX,
  readRootOffsetZ,
  readRootYaw,
  rootValue,
} from '../../RootMotion';
import type { TimelineRange } from '../../../../ui/data/timeline/TimelineTypes';
import { CLIP_TRACK_PATH, readClipBuffer } from '../../ClipFormat';
import type { AnimationRig } from '../../AnimationTypes';

/** A place on the ground: a turn about the up axis, then a move. */
export type GroundPlace = { x: number; z: number; yaw: number };

/** The most loops either way of the current one the path draws */
export const MAX_PATH_LOOPS = 16;

const IDENTITY: Readonly<GroundPlace> = { x: 0, z: 0, yaw: 0 };

const copyPlace = (out: GroundPlace, from: Readonly<GroundPlace>) => {
  out.x = from.x;
  out.z = from.z;
  out.yaw = from.yaw;
  return out;
};

/** `a` then `b` in `a`'s frame (`a ∘ b`), into `out` (which may be either) */
export const composePlaces = (
  a: Readonly<GroundPlace>,
  b: Readonly<GroundPlace>,
  out: GroundPlace
) => {
  const cos = Math.cos(a.yaw);
  const sin = Math.sin(a.yaw);
  const x = a.x + b.x * cos + b.z * sin;
  const z = a.z - b.x * sin + b.z * cos;
  out.yaw = a.yaw + b.yaw;
  out.x = x;
  out.z = z;
  return out;
};

/** The place that undoes `place`, into `out` */
export const invertPlace = (place: Readonly<GroundPlace>, out: GroundPlace) => {
  const cos = Math.cos(place.yaw);
  const sin = Math.sin(place.yaw);
  const x = -(place.x * cos - place.z * sin);
  const z = -(place.x * sin + place.z * cos);
  out.yaw = -place.yaw;
  out.x = x;
  out.z = z;
  return out;
};

/** A ground point moved by a place, into `out` */
export const movePoint = (place: Readonly<GroundPlace>, x: number, z: number, out: number[]) => {
  const cos = Math.cos(place.yaw);
  const sin = Math.sin(place.yaw);
  out[0] = place.x + x * cos + z * sin;
  out[1] = place.z - x * sin + z * cos;
  return out;
};

/** The curve's ground offset from its first key at a time */
const readOffset = (motion: ClipRootMotion, time: number, out: number[]) => {
  rootValue[0] = time;
  readRootOffsetX(motion);
  out[0] = rootValue[0];
  rootValue[0] = time;
  readRootOffsetZ(motion);
  out[1] = rootValue[0];
  return out;
};

const readYaw = (motion: ClipRootMotion, time: number) => {
  rootValue[0] = time;
  readRootYaw(motion);
  return rootValue[0];
};

/** Below these a clip's root stands still: a prop's root keys can differ by a float's noise */
const MIN_ROOT_DISTANCE = 0.001;
const MIN_ROOT_YAW = (0.1 * Math.PI) / 180;

/** Whether a clip's root moves (1 mm or more) or turns (0.1° or more) */
export const hasRootMotion = (motion: ClipRootMotion) =>
  motion.distance >= MIN_ROOT_DISTANCE || motion.yaws.some((yaw) => Math.abs(yaw) >= MIN_ROOT_YAW);

/**
 * The rig node a clip's root curves are read from (`RootMotion.ts`' rule: the first top node with a
 * translation or rotation track), its name, null without one.
 */
export const getClipRootName = (buffer: ArrayBuffer, clipRig: AnimationRig) => {
  for (const { target, path } of readClipBuffer(buffer).tracks) {
    if (path !== CLIP_TRACK_PATH.TRANSLATION && path !== CLIP_TRACK_PATH.ROTATION) continue;
    if (clipRig.parents[target] < 0) return clipRig.names[target] ?? null;
  }
  return null;
};

/** The ground place of a model's bone at rest (x, z of its rest translation), 0, 0 without it */
export const getRestPivot = (rig: AnimationRig, boneName: string | null) => {
  const index = boneName === null ? -1 : rig.names.indexOf(boneName);
  return index < 0
    ? { x: 0, z: 0 }
    : { x: rig.restTRS[index * 10], z: rig.restTRS[index * 10 + 2] };
};

export type RootTravel = {
  /** Another clip's curves and its root bone's place at rest; the travel starts again. */
  setMotion: (motion: ClipRootMotion | null, pivot?: { x: number; z: number }) => void;
  getMotion: () => ClipRootMotion | null;
  /** Back to the start: no loop gone round. */
  reset: () => void;
  /** Goes round the range's loops (negative: backwards). */
  addLoops: (count: number, range: TimelineRange) => void;
  /** The loops gone round since the start (backwards less). */
  getLoop: () => number;
  /** The range's loops the path reaches either way of the current one, as far as it travelled. */
  getPathLoops: () => { first: number; last: number };
  /** Where the model's root stands at a time of the current loop, into `out`. */
  placeRoot: (time: number, out: GroundPlace) => GroundPlace;
  /** The place a loop of the range starts the clip's frame in, into `out` (the current one's at
   * `getLoop()`). */
  getLoopPlace: (loop: number, range: TimelineRange, out: GroundPlace) => GroundPlace;
  /** The root bone's ground point at a time in a loop's place, into `out` ([x, z]). */
  readPathPoint: (place: Readonly<GroundPlace>, time: number, out: number[]) => number[];
};

/** Creates a travelling root, without a clip (see the file comment). */
export const createRootTravel = (): RootTravel => {
  let motion: ClipRootMotion | null = null;
  const pivot = { x: 0, z: 0 };
  /** Where the current loop starts the clip's frame */
  const place: GroundPlace = { ...IDENTITY };
  let loop = 0;
  /** The loops reached either way since the start */
  let first = 0;
  let last = 0;
  const offset = [0, 0];
  const loopMove: GroundPlace = { ...IDENTITY };
  const frameStart: GroundPlace = { ...IDENTITY };

  /** The root bone's ground frame at a time, into `out` */
  const readFrame = (time: number, out: GroundPlace) => {
    readOffset(motion!, time, offset);
    out.x = pivot.x + offset[0];
    out.z = pivot.z + offset[1];
    out.yaw = readYaw(motion!, time);
    return out;
  };

  /** What one loop of the range moves the place by: G(end) G(start)⁻¹, into `loopMove` */
  const readLoopMove = ({ start, end }: TimelineRange) => {
    invertPlace(readFrame(start, frameStart), frameStart);
    return composePlaces(readFrame(end, loopMove), frameStart, loopMove);
  };

  const reset = () => {
    copyPlace(place, IDENTITY);
    loop = first = last = 0;
  };

  return {
    setMotion: (next, at) => {
      motion = next;
      pivot.x = at?.x ?? 0;
      pivot.z = at?.z ?? 0;
      reset();
    },
    getMotion: () => motion,
    reset,
    addLoops: (count, range) => {
      if (!motion || !count) return;
      readLoopMove(range);
      if (count < 0) invertPlace(loopMove, loopMove);
      for (let i = Math.abs(count); i > 0; i--) composePlaces(place, loopMove, place);
      loop += count;
      first = Math.min(first, loop);
      last = Math.max(last, loop);
    },
    getLoop: () => loop,
    getPathLoops: () => ({
      first: Math.max(first, loop - MAX_PATH_LOOPS),
      last: Math.min(last, loop + MAX_PATH_LOOPS),
    }),
    placeRoot: (time, out) => {
      if (!motion) return copyPlace(out, IDENTITY);
      readOffset(motion, time, offset);
      movePoint(place, offset[0], offset[1], offset);
      out.x = offset[0];
      out.z = offset[1];
      out.yaw = place.yaw;
      return out;
    },
    getLoopPlace: (at, range, out) => {
      copyPlace(out, place);
      if (!motion || at === loop) return out;
      readLoopMove(range);
      if (at < loop) invertPlace(loopMove, loopMove);
      for (let i = Math.abs(at - loop); i > 0; i--) composePlaces(out, loopMove, out);
      return out;
    },
    readPathPoint: (from, time, out) => {
      if (!motion) return movePoint(from, pivot.x, pivot.z, out);
      readOffset(motion, time, offset);
      return movePoint(from, pivot.x + offset[0], pivot.z + offset[1], out);
    },
  };
};

/** A clip's root speed and turn over its time, per key: what the editor's chart draws. */
export type RootMotionCurves = {
  /** The translation's key times, seconds, and the ground speed at each, metres a second */
  speedTimes: Float32Array;
  speeds: Float32Array;
  /** The rotation's key times and the turn at each, degrees a second, positive left */
  turnTimes: Float32Array;
  turns: Float32Array;
  /** The highest speed, and the largest turn either way */
  maxSpeed: number;
  maxTurn: number;
};

/** A curve's rate of change at each key: the slope across its neighbours (one side at the ends) */
const getRates = (times: Float32Array, values: Float32Array, scale: number) => {
  const count = times.length;
  const rates = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    const before = Math.max(0, k - 1);
    const after = Math.min(count - 1, k + 1);
    const span = times[after] - times[before];
    rates[k] = span > 0 ? ((values[after] - values[before]) / span) * scale : 0;
  }
  return rates;
};

/** A clip's root speed and turn curves (see `RootMotionCurves`). */
export const getRootMotionCurves = (motion: ClipRootMotion): RootMotionCurves => {
  const speeds = getRates(motion.times, motion.distances, 1);
  const turns = getRates(motion.yawTimes, motion.yaws, 180 / Math.PI);
  let maxSpeed = 0;
  let maxTurn = 0;
  for (const speed of speeds) maxSpeed = Math.max(maxSpeed, speed);
  for (const turn of turns) maxTurn = Math.max(maxTurn, Math.abs(turn));
  return { speedTimes: motion.times, speeds, turnTimes: motion.yawTimes, turns, maxSpeed, maxTurn };
};

/** A curve's value at a time: linear between its keys, held past its ends; 0 without keys. */
export const readCurveAt = (times: Float32Array, values: Float32Array, time: number) => {
  const count = times.length;
  if (!count) return 0;
  if (time <= times[0]) return values[0];
  if (time >= times[count - 1]) return values[count - 1];
  let low = 0;
  let high = count - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (times[mid] <= time) low = mid;
    else high = mid;
  }
  const span = times[high] - times[low];
  const t = span > 0 ? (time - times[low]) / span : 0;
  return values[low] + (values[high] - values[low]) * t;
};
