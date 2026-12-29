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
// support the highest hit. Every foot queued in a frame goes in one ray batch:
// - MAIN_THREAD: `castRayBatchSync`, in the frame (the support is this frame's);
// - WORKER_THREAD: one `castRayBatch` request a frame, answered into a ring of slots; a foot keeps
//   the last answer until the next lands (a frame late, Phase 0: under 1.5 ms a reply). A full
//   ring (a loaded worker) skips a frame's request; a reply older than the last applied, or from a
//   world since replaced (a scene load), is dropped.
// The filter is the reserved groups' `FOOT_CAST_QUERY_GROUPS` (no character capsule, no
// `BODY_ONLY` ramp) without sensors. Render-time queries only: nothing here touches the
// simulation. No allocation on MAIN_THREAD once the scratch has grown; WORKER_THREAD's request
// costs its message (the rays' copy, the reply's array, a promise).

/** The most rays a foot casts. */
export const FOOT_CAST_MAX_RAYS = 3;
/** The heel ray's point: this share of the ankle → ball vector behind the ankle. */
export const FOOT_CAST_HEEL_BACK = 0.35;
/** The toe tip ray's point: this share of the ankle → ball vector past the ball. */
export const FOOT_CAST_TIP_AHEAD = 0.6;
/** How many requests can be in flight on WORKER_THREAD before a frame's is skipped. */
export const FOOT_CAST_RING_SIZE = 4;

/**
 * One foot's casts: the points its rays start over this frame (set by `setFootCastPoints`, queued
 * by `queueFootCast`) and its support, from the last batch answered.
 * @internal
 */
export type FootCast = {
  /** The rays' points, world space, x, y, z each: heel, ball, tip, or the ankle alone. */
  readonly points: Float32Array;
  /** How many of `points` are set (1 or 3). */
  pointCount: number;
  /** How far (m) over each point its ray starts. */
  castUp: number;
  /** How far (m) under each point its ray reaches. */
  castDown: number;
  /** Whether a ray hit (false before the first answer). */
  isHit: boolean;
  /** The support: the highest hit's point. */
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
  counts: Uint8Array;
};

const FILTER: RayBatchFilter = {
  solid: false,
  filterFlags: QueryFilterFlags.EXCLUDE_SENSORS,
  filterGroups: FOOT_CAST_QUERY_GROUPS,
};

const queue: FootCast[] = [];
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
  isHit: false,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 1, z: 0 },
  colliderId: -1,
  resultBatch: -1,
});

/** Writes point `i` of `cast`: `a` plus `t` × (`b` − `a`). */
const setPoint = (cast: FootCast, i: number, a: PhysVector, b: PhysVector, t: number) => {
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
  if (!ball) {
    setPoint(cast, 0, ankle, ankle, 0);
    cast.pointCount = 1;
    return;
  }
  setPoint(cast, 0, ankle, ball, -FOOT_CAST_HEEL_BACK);
  setPoint(cast, 1, ankle, ball, 1);
  setPoint(cast, 2, ankle, ball, 1 + FOOT_CAST_TIP_AHEAD);
  cast.pointCount = 3;
};

/**
 * Queues a foot for this frame's batch (`flushFootCasts`), with the points it has now. A foot
 * without points is skipped.
 * @internal
 */
export const queueFootCast = (cast: FootCast) => {
  if (cast.pointCount > 0) queue.push(cast);
};

/** Grows `array` to hold `length` numbers (doubling), keeping nothing. */
const ensureLength = (array: Float32Array, length: number) =>
  array.length >= length ? array : new Float32Array(Math.max(length, array.length * 2));

/** The queued feet's rays into `rays`; returns their count. */
const writeRays = () => {
  let count = 0;
  for (const cast of queue) count += cast.pointCount;
  rays = ensureLength(rays, count * RAY_BATCH_IN_STRIDE);
  let r = 0;
  for (const cast of queue) {
    const { points, castUp } = cast;
    for (let i = 0; i < cast.pointCount; i++) {
      rays[r] = points[i * 3];
      rays[r + 1] = points[i * 3 + 1] + castUp;
      rays[r + 2] = points[i * 3 + 2];
      rays[r + 3] = 0;
      rays[r + 4] = -1;
      rays[r + 5] = 0;
      rays[r + 6] = castUp + cast.castDown;
      r += RAY_BATCH_IN_STRIDE;
    }
  }
  return count;
};

/**
 * Sets a foot's support from its `count` rays' hits starting at ray `first` of `out`: the highest
 * hit, or none. `origin` is the foot's ray origins (its points as they were sent).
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
  let bestY = -Infinity;
  for (let i = 0; i < count; i++) {
    const toi = out[(first + i) * RAY_BATCH_OUT_STRIDE];
    if (toi < 0) continue;
    const y = origins[(originsFirst + i) * 3 + 1] - toi;
    if (y > bestY) {
      bestY = y;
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
  const p = (originsFirst + best) * 3;
  cast.isHit = true;
  cast.point.x = origins[p];
  cast.point.y = bestY;
  cast.point.z = origins[p + 2];
  cast.normal.x = out[o + 1];
  cast.normal.y = out[o + 2];
  cast.normal.z = out[o + 3];
  cast.colliderId = out[o + 4];
};

/** The ray origins (y raised by castUp) of the queued feet as sent, kept per ring slot. */
const getOrigins = (slot: { casts: FootCast[] }, out: Float32Array) => {
  let p = 0;
  for (const cast of slot.casts) {
    for (let i = 0; i < cast.pointCount * 3; i++) out[p + i] = cast.points[i];
    for (let i = 0; i < cast.pointCount; i++) out[p + i * 3 + 1] += cast.castUp;
    p += cast.pointCount * 3;
  }
};

/** The origins' and the ray counts' scratch on MAIN_THREAD (a slot keeps its own). */
let origins = new Float32Array(16 * FOOT_CAST_MAX_RAYS * 3);
let counts = new Uint8Array(16);

/** Applies a batch's hits to its feet, `counts[i]` rays each, in order. */
const applyBatch = (
  casts: readonly FootCast[],
  counts: Uint8Array,
  out: Float32Array,
  rayOrigins: Float32Array,
  batch: number
) => {
  let first = 0;
  for (let i = 0; i < casts.length; i++) {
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
    counts: new Uint8Array(16),
  };
  ring.push(slot);
  return slot;
};

/** Each queued foot's ray count into `counts` (grown as needed); returns the array. */
const writeCounts = (counts: Uint8Array) => {
  const out = counts.length >= queue.length ? counts : new Uint8Array(queue.length * 2);
  for (let i = 0; i < queue.length; i++) out[i] = queue[i].pointCount;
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
  slot.casts.length = 0;
  for (const cast of queue) slot.casts.push(cast);
  slot.counts = writeCounts(slot.counts);
  stats.inFlight++;
  stats.rays = count;
  // The origins are kept as sent: the feet's points move before the reply lands
  const slotOrigins = new Float32Array(count * 3);
  getOrigins(slot, slotOrigins);
  world.castRayBatch(rays, count, FILTER).then(
    (reply) => {
      slot.isBusy = false;
      stats.inFlight--;
      const isStale =
        slot.generation !== generation ||
        slot.world !== getPhysicsWorld() ||
        slot.batch <= lastAppliedBatch;
      if (isStale) stats.dropped++;
      else applyBatch(slot.casts, slot.counts, reply, slotOrigins, slot.batch);
      slot.casts.length = 0;
    },
    () => {
      slot.isBusy = false;
      stats.inFlight--;
      stats.failed++;
      slot.casts.length = 0;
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
  if (queue.length === 0) return;
  if (!isPhysicsWorldEnabled()) {
    queue.length = 0;
    return;
  }
  const world = getPhysicsWorld();
  const count = writeRays();
  if (getPhysicsState().workerTarget === 'WORKER_THREAD') {
    sendBatch(world, count);
    queue.length = 0;
    return;
  }
  hits = ensureLength(hits, count * RAY_BATCH_OUT_STRIDE);
  origins = ensureLength(origins, count * 3);
  getOrigins({ casts: queue }, origins);
  counts = writeCounts(counts);
  world.castRayBatchSync(rays, count, hits, FILTER);
  stats.rays = count;
  applyBatch(queue, counts, hits, origins, stats.batches++);
  queue.length = 0;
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
