// A clip's root motion at runtime (p385 L10): its root's ground path and yaw over the clip's time,
// read from its own buffer (the top bone's translation and rotation tracks, which `inPlace`
// leaves out of the pose), so the graph can match a clip's speed to a body's (L14), time a start
// or a stop to a distance (L2) and take a turn clip's yaw (L3). No manifest or scene data: the
// buffer has the tracks. Import-free (no three), cached per clip buffer.
//
// The lookups give and take their doubles through `rootValue` (V8 boxes a double argument or
// result of a call it doesn't inline).
import type { AnimationRig } from './AnimationTypes';
import { CLIP_TRACK_PATH, readClipBuffer, type ClipTrack } from './ClipFormat';

/**
 * A clip's root motion: its root's ground path (x, z of its parent's space) and yaw (the twist
 * about its parent's y, positive turning +z towards +x: the character's left) from its first key
 * on, at its tracks' keys.
 * @internal
 */
export type ClipRootMotion = {
  /** The ground path's length over the clip, metres. */
  readonly distance: number;
  /** `distance` over the clip's duration, metres a second (0 for a clip of no duration). */
  readonly speed: number;
  /** The yaw at the end less the start, unwrapped, radians. */
  readonly turn: number;
  /** The direction from its start to its end on the ground (x, z), a unit vector; 0, 0 for a
   * clip that ends within 1 cm of its start (an idle, a turn in place). */
  readonly directionX: number;
  readonly directionZ: number;
  /** When its travel ends: the first key whose path is within 1 cm of the whole path's length,
   * seconds (a stop's settle comes after it; 0 without a path). */
  readonly travelEndTime: number;
  /** Its turning point: the key where its path is farthest along the way it started (its first 10
   * cm), its time and its path's length there (a pivot turns back there; a clip that doesn't, its
   * end). */
  readonly turnTime: number;
  readonly turnDistance: number;
  /** The translation track's key times, seconds from the clip's start (empty without one). */
  readonly times: Float32Array;
  /** The ground path's length from the first key to each key. */
  readonly distances: Float32Array;
  /** The ground position from the first key at each key (x, z: the root's place on the ground in
   * the clip's space: a get-up's place, played into the visual's). */
  readonly offsetsX: Float32Array;
  readonly offsetsZ: Float32Array;
  /** The rotation track's key times, seconds from the clip's start (empty without one). */
  readonly yawTimes: Float32Array;
  /** The yaw from the first key to each key, unwrapped. */
  readonly yaws: Float32Array;
};

/**
 * The doubles the lookups take and give: a time in, a distance or yaw out
 * ({@link readRootDistance}, {@link readRootYaw}), or a distance in, a time out
 * ({@link findRootDistanceTime}).
 * @internal
 */
export const rootValue = new Float64Array(1);

const EMPTY = new Float32Array(0);
const NONE: ClipRootMotion = {
  distance: 0,
  speed: 0,
  turn: 0,
  directionX: 0,
  directionZ: 0,
  travelEndTime: 0,
  turnTime: 0,
  turnDistance: 0,
  times: EMPTY,
  distances: EMPTY,
  offsetsX: EMPTY,
  offsetsZ: EMPTY,
  yawTimes: EMPTY,
  yaws: EMPTY,
};

/** A ground path ending closer to its start than this (metres) has no direction; its travel ends
 * this close to its whole length */
const MIN_TRAVEL = 0.01;
/** The path a clip's starting direction is read over (metres) */
const START_DIRECTION_PATH = 0.1;

const cache = new WeakMap<ArrayBuffer, WeakMap<AnimationRig, ClipRootMotion>>();

/** An angle difference in (−π, π] */
const wrapAngle = (angle: number) => {
  const wrapped = angle - 2 * Math.PI * Math.floor((angle + Math.PI) / (2 * Math.PI));
  return wrapped === -Math.PI ? Math.PI : wrapped;
};

/** The twist about y of the rotation from the quaternion at `from` to the one at `at` (`values`'
 * x, y, z, w at their offsets), as the asset pipeline's manifest reads a root's turn */
const getRelativeYaw = (values: Float32Array, at: number, from: number) => {
  const ax = values[at];
  const ay = values[at + 1];
  const az = values[at + 2];
  const aw = values[at + 3];
  const bx = -values[from];
  const by = -values[from + 1];
  const bz = -values[from + 2];
  const bw = values[from + 3];
  const y = aw * by - ax * bz + ay * bw + az * bx;
  const w = aw * bw - ax * bx - ay * by - az * bz;
  return 2 * Math.atan2(y, w);
};

/** The top bone the clip's root motion is on: its first track's of a bone without a parent */
const findRootTarget = (tracks: readonly ClipTrack[], rig: AnimationRig) => {
  for (const track of tracks) {
    if (track.path !== CLIP_TRACK_PATH.TRANSLATION && track.path !== CLIP_TRACK_PATH.ROTATION) {
      continue;
    }
    if (rig.parents[track.target] < 0) return track.target;
  }
  return -1;
};

const readMotion = (buffer: ArrayBuffer, rig: AnimationRig): ClipRootMotion => {
  const { start, duration, tracks } = readClipBuffer(buffer);
  const target = findRootTarget(tracks, rig);
  if (target < 0) return NONE;
  const translation = tracks.find(
    (track) => track.target === target && track.path === CLIP_TRACK_PATH.TRANSLATION
  );
  const rotation = tracks.find(
    (track) => track.target === target && track.path === CLIP_TRACK_PATH.ROTATION
  );
  let times = EMPTY;
  let distances = EMPTY;
  let offsetsX = EMPTY;
  let offsetsZ = EMPTY;
  let directionX = 0;
  let directionZ = 0;
  let distance = 0;
  let travelEndTime = 0;
  let turnTime = 0;
  let turnDistance = 0;
  if (translation && translation.times.length > 1) {
    const { values } = translation;
    const count = translation.times.length;
    times = Float32Array.from(translation.times, (time) => time - start);
    distances = new Float32Array(count);
    offsetsX = new Float32Array(count);
    offsetsZ = new Float32Array(count);
    for (let k = 1; k < count; k++) {
      offsetsX[k] = values[k * 3] - values[0];
      offsetsZ[k] = values[k * 3 + 2] - values[2];
      const dx = values[k * 3] - values[(k - 1) * 3];
      const dz = values[k * 3 + 2] - values[(k - 1) * 3 + 2];
      distance += Math.sqrt(dx * dx + dz * dz);
      distances[k] = distance;
    }
    const travelX = values[(count - 1) * 3] - values[0];
    const travelZ = values[(count - 1) * 3 + 2] - values[2];
    const travel = Math.sqrt(travelX * travelX + travelZ * travelZ);
    if (travel >= MIN_TRAVEL) {
      directionX = travelX / travel;
      directionZ = travelZ / travel;
    }
    let end = count - 1;
    while (end > 0 && distances[end - 1] >= distance - MIN_TRAVEL) end--;
    travelEndTime = times[end];
    // The turning point: farthest along the way its first 10 cm went
    let first = 1;
    while (first < count - 1 && distances[first] < START_DIRECTION_PATH) first++;
    const startX = values[first * 3] - values[0];
    const startZ = values[first * 3 + 2] - values[2];
    const startLength = Math.sqrt(startX * startX + startZ * startZ);
    let turn = count - 1;
    if (startLength > 0) {
      let farthest = -Infinity;
      for (let k = 0; k < count; k++) {
        const along =
          (values[k * 3] - values[0]) * startX + (values[k * 3 + 2] - values[2]) * startZ;
        if (along > farthest) {
          farthest = along;
          turn = k;
        }
      }
    }
    turnTime = times[turn];
    turnDistance = distances[turn];
  }
  let yawTimes = EMPTY;
  let yaws = EMPTY;
  if (rotation && rotation.times.length > 1) {
    const { values } = rotation;
    const count = rotation.times.length;
    yawTimes = Float32Array.from(rotation.times, (time) => time - start);
    yaws = new Float32Array(count);
    let yaw = 0;
    for (let k = 1; k < count; k++) {
      yaw += wrapAngle(getRelativeYaw(values, k * 4, 0) - getRelativeYaw(values, (k - 1) * 4, 0));
      yaws[k] = yaw;
    }
  }
  return {
    distance,
    speed: duration > 0 ? distance / duration : 0,
    turn: yaws.length ? yaws[yaws.length - 1] : 0,
    directionX,
    directionZ,
    travelEndTime,
    turnTime,
    turnDistance,
    times,
    distances,
    offsetsX,
    offsetsZ,
    yawTimes,
    yaws,
  };
};

/**
 * A clip's root motion (its buffer and the rig of the import it came from: the tracks' targets
 * index it), read once per clip and rig. A clip with no track on a top bone has none (0s, empty
 * curves).
 * @internal
 */
export const getClipRootMotion = (buffer: ArrayBuffer, clipRig: AnimationRig): ClipRootMotion => {
  let byRig = cache.get(buffer);
  if (!byRig) cache.set(buffer, (byRig = new WeakMap()));
  let motion = byRig.get(clipRig);
  if (!motion) byRig.set(clipRig, (motion = readMotion(buffer, clipRig)));
  return motion;
};

/** The last key at or before `time` (0 before the first) */
const findKey = (times: Float32Array, time: number) => {
  let low = 0;
  let high = times.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (times[mid] <= time) low = mid;
    else high = mid - 1;
  }
  return low;
};

/** The curve's value at the time in `rootValue[0]`, into it: linear between keys, held past the
 * ends; 0 without keys */
const readCurve = (times: Float32Array, values: Float32Array) => {
  const time = rootValue[0];
  const count = times.length;
  if (!count) {
    rootValue[0] = 0;
    return;
  }
  const k = findKey(times, time);
  if (k >= count - 1 || time <= times[k]) {
    rootValue[0] = values[time <= times[0] ? 0 : k];
    return;
  }
  const span = times[k + 1] - times[k];
  const t = span > 0 ? (time - times[k]) / span : 0;
  rootValue[0] = values[k] + (values[k + 1] - values[k]) * t;
};

/**
 * The root's ground path from the clip's start to the time in `rootValue[0]` (seconds), into it.
 * @internal
 */
export const readRootDistance = (motion: ClipRootMotion) =>
  readCurve(motion.times, motion.distances);

/**
 * The root's ground position's x from the clip's start to the time in `rootValue[0]` (seconds),
 * into it.
 * @internal
 */
export const readRootOffsetX = (motion: ClipRootMotion) => readCurve(motion.times, motion.offsetsX);

/**
 * The root's ground position's z from the clip's start to the time in `rootValue[0]` (seconds),
 * into it.
 * @internal
 */
export const readRootOffsetZ = (motion: ClipRootMotion) => readCurve(motion.times, motion.offsetsZ);

/**
 * The root's yaw from the clip's start to the time in `rootValue[0]` (seconds), into it.
 * @internal
 */
export const readRootYaw = (motion: ClipRootMotion) => readCurve(motion.yawTimes, motion.yaws);

/**
 * The first time the root's ground path reaches the distance in `rootValue[0]` (metres), into it:
 * the clip's end past its whole path, 0 for a clip without one.
 * @internal
 */
export const findRootDistanceTime = (motion: ClipRootMotion) => {
  const { times, distances } = motion;
  const distance = rootValue[0];
  const count = distances.length;
  if (!count || distance <= 0) {
    rootValue[0] = 0;
    return;
  }
  if (distance >= distances[count - 1]) {
    rootValue[0] = times[count - 1];
    return;
  }
  // The path only grows: the first key past the distance
  let low = 0;
  let high = count - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (distances[mid] < distance) low = mid + 1;
    else high = mid;
  }
  const before = distances[low - 1];
  const span = distances[low] - before;
  const t = span > 0 ? (distance - before) / span : 0;
  rootValue[0] = times[low - 1] + (times[low] - times[low - 1]) * t;
};
