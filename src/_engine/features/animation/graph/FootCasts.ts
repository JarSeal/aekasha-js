import { FOOT_CAST_QUERY_GROUPS } from '../../physics/InteractionGroups';
import {
  getPhysicsState,
  getPhysicsWorld,
  isPhysicsWorldEnabled,
} from '../../physics/PhysicsState';
import type { PhysVector } from '../../physics/types/PhysicsCommonTypes';
import {
  QueryFilterFlags,
  RAY_BATCH_IN_STRIDE,
  RAY_BATCH_OUT_STRIDE,
  type RayBatchFilter,
} from '../../physics/types/PhysicsQueryTypes';
import type { WorldAPI } from '../../physics/types/PhysicsWorldTypes';

// p402 Phase 1 (p400 D5): the feet's casts. Each foot casts up to three rays straight down (heel,
// ball, toe tip: Phase 0's verdict), from `castUp` over each point to `castDown` under it, its
// support the highest hit. p404 Phase 4: a cast goes along any direction (`setFootCastDirection`,
// default straight down), from `castUp` back along it to `castDown` past each point, its support
// the hit farthest back along it (for a ray down the highest, the same floats), so a hand's ray to
// a wall goes in the same batch. Every cast queued in a frame goes in one ray batch:
// - MAIN_THREAD: `castRayBatchSync`, in the frame (the support is this frame's);
// - WORKER_THREAD: one `castRayBatch` request a frame, answered into a ring of slots; a foot keeps
//   the last answer until the next lands (a frame late, Phase 0: under 1.5 ms a reply). A full
//   ring (a loaded worker) skips a frame's request; a reply older than the last applied, or from a
//   world since replaced (a scene load), is dropped.
// The filter is the reserved groups' `FOOT_CAST_QUERY_GROUPS` (no character capsule, no
// `BODY_ONLY` ramp) without sensors. Render-time queries only: nothing here touches the
// simulation. No allocation on MAIN_THREAD once the scratch has grown; WORKER_THREAD's request
// costs its message (the rays' copy, the reply's array, a promise).

/** The most rays a foot casts: three where it is, three where it will land (`addFootCastPoints`). */
export const FOOT_CAST_MAX_RAYS = 6;
/** The heel ray's point: this share of the ankle → ball vector behind the ankle. */
export const FOOT_CAST_HEEL_BACK = 0.35;
/** The toe tip ray's point: this share of the ankle → ball vector past the ball. */
export const FOOT_CAST_TIP_AHEAD = 0.6;
/** How many requests can be in flight on WORKER_THREAD before a frame's is skipped. */
export const FOOT_CAST_RING_SIZE = 4;
/** Numbers a ray takes in the rays kept as sent (`getOrigins`): its origin, then its direction */
const ORIGIN_STRIDE = 6;

/**
 * A point the feet's casts write or read every frame (a support's point and normal, a foot's ankle
 * and ball): a class of its own, so its fields stay plain doubles. An `{ x, y, z }` literal shares
 * its hidden class with every other one in the program, and once some code stores anything but a
 * double in one of those fields, every double stored there is boxed: an allocation a store.
 * @internal
 */
export class FootPoint implements PhysVector {
  // Declared, not defined: a defined field starts undefined, which widens it before the
  // constructor's number
  /** World x, metres. */
  declare x: number;
  /** World y, metres. */
  declare y: number;
  /** World z, metres. */
  declare z: number;
  /** A point at the origin. */
  constructor() {
    this.x = 0;
    this.y = 0;
    this.z = 0;
  }
}

/**
 * One foot's casts: the points its rays start over this frame (set by `setFootCastPoints`, queued
 * by `queueFootCast`) and its support, from the last batch answered.
 * @internal
 */
export type FootCast = {
  /** The rays' points, world space, x, y, z each: heel, ball, tip, or the ankle alone; then the
   * same where the foot will land, when it's predicted (`addFootCastPoints`). */
  readonly points: Float32Array;
  /** How many of `points` are set (1 or 3, 2 or 6 with a landing). */
  pointCount: number;
  /** How far (m) over each point its ray starts (back along `direction`). */
  castUp: number;
  /** How far (m) under each point its ray reaches (on along `direction`). */
  castDown: number;
  /** The rays' direction, a unit vector in the world (default straight down). */
  readonly direction: PhysVector;
  /** Whether a ray hit (false before the first answer). */
  isHit: boolean;
  /** The support: the highest hit's point (the farthest back along `direction`). */
  readonly point: PhysVector;
  /** The highest hit's normal. */
  readonly normal: PhysVector;
  /** The highest hit's collider id, -1 for none. */
  colliderId: number;
  /** The batch (`getFootCastStats().batches` when it was sent) the support is from, -1 none. */
  resultBatch: number;
};

/**
 * The foot casts' counts, for the stats and the tests: the batches sent, applied, dropped (late,
 * or from a replaced world), skipped (the ring full) and failed, those in flight, and the last
 * batch's rays.
 * @internal
 */
export type FootCastStats = {
  batches: number;
  applied: number;
  dropped: number;
  skipped: number;
  failed: number;
  inFlight: number;
  rays: number;
};

/** A request in flight (WORKER_THREAD): its batch, its world and its casts with their counts. */
type RingSlot = {
  isBusy: boolean;
  batch: number;
  generation: number;
  world: WorldAPI | null;
  casts: FootCast[];
  castCount: number;
  counts: Uint8Array;
};

const FILTER: RayBatchFilter = {
  solid: false,
  filterFlags: QueryFilterFlags.EXCLUDE_SENSORS,
  filterGroups: FOOT_CAST_QUERY_GROUPS,
};

/** The feet queued this frame: the first `queueCount` of `queue` (kept, not emptied: an array
 * whose length is set to 0 gives its store back, and the next push makes another a frame) */
const queue: FootCast[] = [];
let queueCount = 0;
let rays = new Float32Array(16 * FOOT_CAST_MAX_RAYS * RAY_BATCH_IN_STRIDE);
let hits = new Float32Array(16 * FOOT_CAST_MAX_RAYS * RAY_BATCH_OUT_STRIDE);
const ring: RingSlot[] = [];
const stats: FootCastStats = {
  batches: 0,
  applied: 0,
  dropped: 0,
  skipped: 0,
  failed: 0,
  inFlight: 0,
  rays: 0,
};
/** Bumped by `resetFootCasts`: the replies to earlier requests are dropped. */
let generation = 0;
/** The batch last applied: an older reply is dropped. */
let lastAppliedBatch = -1;

/**
 * A foot's casts, with no points and no support yet.
 * @internal
 * @param castUp how far (m) over each point its ray starts
 * @param castDown how far (m) under each point its ray reaches
 */
export const createFootCast = (castUp: number, castDown: number): FootCast => ({
  points: new Float32Array(FOOT_CAST_MAX_RAYS * 3),
  pointCount: 0,
  castUp,
  castDown,
  direction: Object.assign(new FootPoint(), { y: -1 }),
  isHit: false,
  point: new FootPoint(),
  normal: Object.assign(new FootPoint(), { y: 1 }),
  colliderId: -1,
  resultBatch: -1,
});

/** Each point's share of the ankle → ball vector: the heel, the ball, the toe tip (read by index:
 * a double argument to a call V8 doesn't inline is boxed, an allocation a frame) */
const POINT_SHARES = Float64Array.of(-FOOT_CAST_HEEL_BACK, 1, 1 + FOOT_CAST_TIP_AHEAD);

/** Writes point `i` of `cast`: `a` plus `POINT_SHARES[share]` × (`b` − `a`). */
const setPoint = (cast: FootCast, i: number, share: number, a: PhysVector, b: PhysVector) => {
  const t = POINT_SHARES[share];
  const p = cast.points;
  p[i * 3] = a.x + (b.x - a.x) * t;
  p[i * 3 + 1] = a.y + (b.y - a.y) * t;
  p[i * 3 + 2] = a.z + (b.z - a.z) * t;
};

/**
 * Sets a foot's ray points from its ankle and its ball (the foot's and the toes' bones, world
 * space): the heel `FOOT_CAST_HEEL_BACK` of ankle → ball behind the ankle, the ball, and the toe
 * tip `FOOT_CAST_TIP_AHEAD` of it past the ball. Without a ball (a rig without toe roles), the
 * ankle alone.
 * @internal
 */
export const setFootCastPoints = (cast: FootCast, ankle: PhysVector, ball: PhysVector | null) => {
  cast.pointCount = 0;
  addFootCastPoints(cast, ankle, ball);
};

/**
 * Adds a second set of points to a foot's (after `setFootCastPoints`), from the ankle and the ball
 * where it will land: its rays cast both places, its support the highest hit of either. A foot
 * that already has two sets keeps them.
 * @internal
 */
export const addFootCastPoints = (cast: FootCast, ankle: PhysVector, ball: PhysVector | null) => {
  const first = cast.pointCount;
  if (first + (ball ? 3 : 1) > FOOT_CAST_MAX_RAYS) return;
  if (!ball) {
    setPoint(cast, first, 0, ankle, ankle);
    cast.pointCount = first + 1;
    return;
  }
  setPoint(cast, first, 0, ankle, ball);
  setPoint(cast, first + 1, 1, ankle, ball);
  setPoint(cast, first + 2, 2, ankle, ball);
  cast.pointCount = first + 3;
};

/**
 * Sets a cast's one point (a hand's shoulder: one ray, along its `direction`).
 * @internal
 */
export const setFootCastPoint = (cast: FootCast, point: PhysVector) => {
  cast.points[0] = point.x;
  cast.points[1] = point.y;
  cast.points[2] = point.z;
  cast.pointCount = 1;
};

/**
 * Sets a cast's rays' direction (a unit vector in the world; `createFootCast`'s is straight down).
 * @internal
 */
export const setFootCastDirection = (cast: FootCast, direction: PhysVector) => {
  cast.direction.x = direction.x;
  cast.direction.y = direction.y;
  cast.direction.z = direction.z;
};

/**
 * Queues a foot for this frame's batch (`flushFootCasts`), with the points it has now. A foot
 * without points is skipped.
 * @internal
 */
export const queueFootCast = (cast: FootCast) => {
  if (cast.pointCount > 0) queue[queueCount++] = cast;
};

/** Grows `array` to hold `length` numbers (doubling), keeping nothing. */
const ensureLength = (array: Float32Array, length: number) =>
  array.length >= length ? array : new Float32Array(Math.max(length, array.length * 2));

/** The queued feet's rays into `rays`; returns their count. */
const writeRays = () => {
  let count = 0;
  for (let q = 0; q < queueCount; q++) count += queue[q].pointCount;
  rays = ensureLength(rays, count * RAY_BATCH_IN_STRIDE);
  let r = 0;
  for (let q = 0; q < queueCount; q++) {
    const cast = queue[q];
    const { points, castUp, direction } = cast;
    for (let i = 0; i < cast.pointCount; i++) {
      rays[r] = points[i * 3] - direction.x * castUp;
      rays[r + 1] = points[i * 3 + 1] - direction.y * castUp;
      rays[r + 2] = points[i * 3 + 2] - direction.z * castUp;
      rays[r + 3] = direction.x;
      rays[r + 4] = direction.y;
      rays[r + 5] = direction.z;
      rays[r + 6] = castUp + cast.castDown;
      r += RAY_BATCH_IN_STRIDE;
    }
  }
  return count;
};

/**
 * Sets a foot's support from its `count` rays' hits starting at ray `first` of `out`: the hit
 * farthest back along the rays' direction (down: the highest), or none. `origins` holds the rays
 * as they were sent, `ORIGIN_STRIDE` a ray: the origin, then the direction.
 */
const applyFootHits = (
  cast: FootCast,
  out: Float32Array,
  first: number,
  count: number,
  origins: Float32Array,
  originsFirst: number,
  batch: number
) => {
  let best = -1;
  let bestBack = -Infinity;
  for (let i = 0; i < count; i++) {
    const toi = out[(first + i) * RAY_BATCH_OUT_STRIDE];
    if (toi < 0) continue;
    // How far back along the direction the hit is, -(origin · direction) - toi: a ray down's is
    // the hit's height
    const o = (originsFirst + i) * ORIGIN_STRIDE;
    const back =
      -(
        origins[o] * origins[o + 3] +
        origins[o + 1] * origins[o + 4] +
        origins[o + 2] * origins[o + 5]
      ) - toi;
    if (back > bestBack) {
      bestBack = back;
      best = i;
    }
  }
  cast.resultBatch = batch;
  if (best < 0) {
    cast.isHit = false;
    cast.colliderId = -1;
    return;
  }
  const o = (first + best) * RAY_BATCH_OUT_STRIDE;
  const p = (originsFirst + best) * ORIGIN_STRIDE;
  const toi = out[o];
  cast.isHit = true;
  cast.point.x = origins[p] + origins[p + 3] * toi;
  cast.point.y = origins[p + 1] + origins[p + 4] * toi;
  cast.point.z = origins[p + 2] + origins[p + 5] * toi;
  cast.normal.x = out[o + 1];
  cast.normal.y = out[o + 2];
  cast.normal.z = out[o + 3];
  cast.colliderId = out[o + 4];
};

/** The rays of the first `castCount` of `casts` as sent (each origin, `castUp` back along its
 * direction, then the direction: `writeRays`' numbers), kept per ring slot. */
const getOrigins = (casts: readonly FootCast[], castCount: number, out: Float32Array) => {
  let p = 0;
  for (let c = 0; c < castCount; c++) {
    const { points, castUp, direction, pointCount } = casts[c];
    for (let i = 0; i < pointCount; i++) {
      out[p] = points[i * 3] - direction.x * castUp;
      out[p + 1] = points[i * 3 + 1] - direction.y * castUp;
      out[p + 2] = points[i * 3 + 2] - direction.z * castUp;
      out[p + 3] = direction.x;
      out[p + 4] = direction.y;
      out[p + 5] = direction.z;
      p += ORIGIN_STRIDE;
    }
  }
};

/** The rays' and the ray counts' scratch on MAIN_THREAD (a slot keeps its own). */
let origins = new Float32Array(16 * FOOT_CAST_MAX_RAYS * ORIGIN_STRIDE);
let counts = new Uint8Array(16);

/** Applies a batch's hits to its first `castCount` feet, `counts[i]` rays each, in order. */
const applyBatch = (
  casts: readonly FootCast[],
  castCount: number,
  counts: Uint8Array,
  out: Float32Array,
  rayOrigins: Float32Array,
  batch: number
) => {
  let first = 0;
  for (let i = 0; i < castCount; i++) {
    applyFootHits(casts[i], out, first, counts[i], rayOrigins, first, batch);
    first += counts[i];
  }
  lastAppliedBatch = batch;
  stats.applied++;
};

/** A free ring slot, or null when every one is in flight. */
const getFreeSlot = (): RingSlot | null => {
  for (const slot of ring) if (!slot.isBusy) return slot;
  if (ring.length >= FOOT_CAST_RING_SIZE) return null;
  const slot: RingSlot = {
    isBusy: false,
    batch: -1,
    generation: 0,
    world: null,
    casts: [],
    castCount: 0,
    counts: new Uint8Array(16),
  };
  ring.push(slot);
  return slot;
};

/** Each queued foot's ray count into `counts` (grown as needed); returns the array. */
const writeCounts = (counts: Uint8Array) => {
  const out = counts.length >= queueCount ? counts : new Uint8Array(queueCount * 2);
  for (let i = 0; i < queueCount; i++) out[i] = queue[i].pointCount;
  return out;
};

/** Sends the queued feet as one request (WORKER_THREAD); a full ring skips the frame. */
const sendBatch = (world: WorldAPI, count: number) => {
  const slot = getFreeSlot();
  if (!slot) {
    stats.skipped++;
    return;
  }
  const batch = stats.batches++;
  slot.isBusy = true;
  slot.batch = batch;
  slot.generation = generation;
  slot.world = world;
  for (let q = 0; q < queueCount; q++) slot.casts[q] = queue[q];
  slot.castCount = queueCount;
  slot.counts = writeCounts(slot.counts);
  stats.inFlight++;
  stats.rays = count;
  // The origins are kept as sent: the feet's points move before the reply lands
  const slotOrigins = new Float32Array(count * ORIGIN_STRIDE);
  getOrigins(slot.casts, slot.castCount, slotOrigins);
  world.castRayBatch(rays, count, FILTER).then(
    (reply) => {
      slot.isBusy = false;
      stats.inFlight--;
      const isStale =
        slot.generation !== generation ||
        slot.world !== getPhysicsWorld() ||
        slot.batch <= lastAppliedBatch;
      if (isStale) stats.dropped++;
      else applyBatch(slot.casts, slot.castCount, slot.counts, reply, slotOrigins, slot.batch);
      slot.castCount = 0;
    },
    () => {
      slot.isBusy = false;
      stats.inFlight--;
      stats.failed++;
      slot.castCount = 0;
    }
  );
};

/**
 * Casts every foot queued this frame in one batch and empties the queue: on MAIN_THREAD each
 * support is this frame's when it returns; on WORKER_THREAD the request goes out and the supports
 * change when its reply lands (a frame late), unless a newer one has. Without a physics world,
 * nothing is cast and the supports stay.
 * @internal
 */
export const flushFootCasts = () => {
  if (queueCount === 0) return;
  if (!isPhysicsWorldEnabled()) {
    queueCount = 0;
    return;
  }
  const world = getPhysicsWorld();
  const count = writeRays();
  if (getPhysicsState().workerTarget === 'WORKER_THREAD') {
    sendBatch(world, count);
    queueCount = 0;
    return;
  }
  hits = ensureLength(hits, count * RAY_BATCH_OUT_STRIDE);
  origins = ensureLength(origins, count * ORIGIN_STRIDE);
  getOrigins(queue, queueCount, origins);
  counts = writeCounts(counts);
  world.castRayBatchSync(rays, count, hits, FILTER);
  stats.rays = count;
  applyBatch(queue, queueCount, counts, hits, origins, stats.batches++);
  queueCount = 0;
};

/**
 * Casts the feet queued so far at once where the supports are the frame's own (`MAIN_THREAD`:
 * `flushFootCasts`), so a `FOOT_IK` reads this frame's; on `WORKER_THREAD` they wait for the
 * frame's end (the graph runtime's `endFrame`), one batch for every instance.
 * @internal
 */
export const flushFootCastsInFrame = () => {
  if (getPhysicsState().workerTarget !== 'WORKER_THREAD') flushFootCasts();
};

/**
 * The foot casts' counts (the object itself, read it at once).
 * @internal
 */
export const getFootCastStats = (): Readonly<FootCastStats> => stats;

/**
 * Empties the queue and drops the replies to every request in flight (they're applied to
 * nothing), and starts the counts over: for a test, or a world the casts' feet left.
 * @internal
 */
export const resetFootCasts = () => {
  queueCount = 0;
  queue.length = 0;
  generation++;
  lastAppliedBatch = -1;
  stats.batches = 0;
  stats.applied = 0;
  stats.dropped = 0;
  stats.skipped = 0;
  stats.failed = 0;
  stats.rays = 0;
};
