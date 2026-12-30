import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

// p402 Phase 1: the feet's casts on WORKER_THREAD, against the real worker module and Rapier in
// Node behind a fake `Worker` that structured-clones every message both ways on a macrotask
// (`PhysicsWorkerRequests.test.ts`' bridge, with its holds of a type's replies): the ray batch's
// one message each way, the ring's frame-late answers, a held reply, a full ring, and the replies
// dropped (an older one than the last applied, one from a replaced world). p404 Phase 4: a cast
// along a direction keeps the direction it was sent with.
const bridge = vi.hoisted(() => {
  type Listener = (event: { data: unknown }) => unknown;
  const state = {
    /** Queue the worker's replies to these request types until `releaseReplies()`. */
    holdTypes: null as Set<number> | null,
    held: [] as unknown[],
    /** Every message posted to the worker, as it arrived there. */
    sent: [] as { type: number; [key: string]: unknown }[],
    /** The transfer list of every message the worker posted with one, by the message's type. */
    transfers: [] as { type: number; transfer: unknown[] }[],
    instance: undefined as { deliver: (data: unknown) => void } | undefined,
    /** Delivers the held replies, in the order `held` has them then. */
    releaseReplies() {
      state.holdTypes = null;
      const held = state.held;
      state.held = [];
      for (const message of held) setTimeout(() => state.instance?.deliver(message));
    },
  };
  class InProcessWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((err: unknown) => void) | null = null;
    private listeners: Listener[] = [];
    private mainListeners: Listener[] = [];
    constructor() {
      state.instance = this;
      vi.stubGlobal('self', {
        crossOriginIsolated: false,
        // Rapier's step reads its clock through `self`
        performance: globalThis.performance,
        addEventListener: (_type: string, fn: Listener) => this.listeners.push(fn),
        removeEventListener: () => {},
        postMessage: (message: unknown, transfer?: unknown[]) => {
          const type = (message as { type: number }).type;
          if (transfer) state.transfers.push({ type, transfer });
          const copy = structuredClone(message);
          if (state.holdTypes?.has(type)) state.held.push(copy);
          else setTimeout(() => this.deliver(copy));
        },
      });
      void import('../../physics/worker/PhysicsWorker');
    }
    deliver(data: unknown) {
      this.onmessage?.({ data });
      this.mainListeners.forEach((fn) => fn({ data }));
    }
    addEventListener(_type: string, fn: Listener) {
      this.mainListeners.push(fn);
    }
    removeEventListener() {}
    postMessage(message: unknown) {
      const copy = structuredClone(message);
      state.sent.push(copy as (typeof state.sent)[number]);
      setTimeout(() => this.listeners.forEach((fn) => fn({ data: copy })));
    }
    terminate() {}
  }
  return { state, InProcessWorker };
});
vi.mock('../../physics/worker/PhysicsWorker?worker', () => ({
  default: bridge.InProcessWorker,
}));

import { initEnvironment, loadConfig } from '../../../kernel/config/Config';
import { FEET_ONLY_COLLISION_GROUPS } from '../../physics/InteractionGroups';
import { createCollider } from '../../physics/PhysicsColliders';
import { messageWorker } from '../../physics/PhysicsMessaging';
import { getPhysicsWorld } from '../../physics/PhysicsState';
import {
  createPhysicsWorld,
  flushPhysics,
  initPhysics,
  resetPhysicsWorld,
} from '../../physics/PhysicsWorld';
import { PhysicsProtocolType } from '../../physics/protocol/PhysicsProtocolType';
import { RAY_BATCH_IN_STRIDE, RAY_BATCH_OUT_STRIDE } from '../../physics/types/PhysicsQueryTypes';
import {
  createFootCast,
  FOOT_CAST_RING_SIZE,
  flushFootCasts,
  getFootCastStats,
  queueFootCast,
  resetFootCasts,
  FootPoint,
  setFootCastDirection,
  setFootCastPoint,
  setFootCastPoints,
  type FootCast,
} from './FootCasts';

let groundId = -1;
let stepId = -1;

/** The ray batch requests the worker got */
const batchesSent = () =>
  bridge.state.sent.filter((m) => m.type === PhysicsProtocolType.WORLD_CAST_RAY_BATCH);

/** A foot with its ankle at z, 8 cm up, its ball 0.15 m ahead along +z */
const footAt = (cast: FootCast, z: number) =>
  setFootCastPoints(cast, { x: 0, y: 0.08, z }, { x: 0, y: 0.04, z: z + 0.15 });

/** One frame's casts of these feet (sent, not answered yet) */
const castFeet = (...casts: FootCast[]) => {
  for (const cast of casts) queueFootCast(cast);
  flushFootCasts();
};

/** Waits for every reply posted so far (the transport is in order) */
const settleAsync = () => flushPhysics();

beforeAll(async () => {
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  // useSAB: the stubbed `self` isn't cross-origin isolated, so the transforms come by message
  loadConfig({ physics: { enabled: true, workerTarget: 'WORKER_THREAD', useSAB: true } });
  await initPhysics(true);
  await createPhysicsWorld();
  // The ground's top at y = 0 over z -10..10, and a 0.2 m FEET_ONLY step from z 2 to 4
  groundId = (
    await createCollider({
      type: 'BOX',
      hx: 2,
      hy: 0.5,
      hz: 10,
      translation: { x: 0, y: -0.5, z: 0 },
    })
  ).id;
  stepId = (
    await createCollider({
      type: 'BOX',
      hx: 2,
      hy: 0.1,
      hz: 1,
      translation: { x: 0, y: 0.1, z: 3 },
      collisionGroups: FEET_ONLY_COLLISION_GROUPS,
    })
  ).id;
  // Rapier's queries see a collider from the first step after its create
  messageWorker({ type: PhysicsProtocolType.STEP, steps: 1, isOneWay: true });
  await settleAsync();
});

beforeEach(() => {
  resetFootCasts();
  bridge.state.sent.length = 0;
  bridge.state.transfers.length = 0;
});

describe('the ray batch (WORKER_THREAD)', () => {
  test('goes as one message of exactly its rays, and comes back as one transferred array', async () => {
    const rays = new Float32Array(4 * RAY_BATCH_IN_STRIDE);
    rays.set([0, 1, 0, 0, -1, 0, 3, 0, 1, 3, 0, -1, 0, 3, 0, 1, 20, 0, -1, 0, 3]);
    const hits = await getPhysicsWorld().castRayBatch(rays, 3);
    const [sent] = batchesSent();
    expect(batchesSent()).toHaveLength(1);
    expect((sent.rays as Float32Array).length).toBe(3 * RAY_BATCH_IN_STRIDE);
    expect(sent.count).toBe(3);
    expect(hits).toHaveLength(3 * RAY_BATCH_OUT_STRIDE);
    expect(hits[0]).toBeCloseTo(1, 5);
    expect(hits[4]).toBe(groundId);
    // The step: no filter, so the FEET_ONLY step is hit like any collider
    expect(hits[RAY_BATCH_OUT_STRIDE]).toBeCloseTo(0.8, 5);
    expect(hits[RAY_BATCH_OUT_STRIDE + 4]).toBe(stepId);
    expect(hits[2 * RAY_BATCH_OUT_STRIDE]).toBe(-1);
    expect(
      bridge.state.transfers.some((t) => t.type === PhysicsProtocolType.WORLD_CAST_RAY_BATCH)
    ).toBe(true);
    // The caller's array is still its own
    expect(rays.length).toBe(4 * RAY_BATCH_IN_STRIDE);
    expect(rays[1]).toBe(1);
  });

  test('throws on castRayBatchSync', () => {
    expect(() =>
      getPhysicsWorld().castRayBatchSync(new Float32Array(7), 1, new Float32Array(5))
    ).toThrow('async in Worker mode');
  });
});

describe('the feet casts (WORKER_THREAD)', () => {
  test("answers a frame's feet in one request, a frame late", async () => {
    const left = createFootCast(0.5, 1);
    const right = createFootCast(0.5, 1);
    footAt(left, 0);
    footAt(right, 1.95);
    castFeet(left, right);
    expect(batchesSent()).toHaveLength(1);
    expect(batchesSent()[0].count).toBe(6);
    // Not answered within the frame
    expect(left.isHit).toBe(false);
    expect(left.resultBatch).toBe(-1);
    expect(getFootCastStats().inFlight).toBe(1);
    await settleAsync();
    expect(left.isHit).toBe(true);
    expect(left.point.y).toBeCloseTo(0, 4);
    expect(left.colliderId).toBe(groundId);
    // The right foot's ball and tip are over the step: the reserved groups' FEET_ONLY is seen
    expect(right.point.y).toBeCloseTo(0.2, 4);
    expect(right.colliderId).toBe(stepId);
    expect(getFootCastStats()).toMatchObject({ batches: 1, applied: 1, inFlight: 0 });
  });

  test('keeps the last answer while a reply is held, then applies them in order', async () => {
    const cast = createFootCast(0.5, 1);
    footAt(cast, 0);
    castFeet(cast);
    await settleAsync();
    expect(cast.point.y).toBeCloseTo(0, 4);

    bridge.state.holdTypes = new Set([PhysicsProtocolType.WORLD_CAST_RAY_BATCH]);
    // Onto the step, and a frame later its origin as sent: the foot's points move on meanwhile
    footAt(cast, 2.5);
    castFeet(cast);
    footAt(cast, 3);
    castFeet(cast);
    footAt(cast, -3);
    await settleAsync();
    expect(cast.point.y).toBeCloseTo(0, 4);
    expect(cast.resultBatch).toBe(0);
    expect(getFootCastStats().inFlight).toBe(2);

    bridge.state.releaseReplies();
    await settleAsync();
    expect(cast.resultBatch).toBe(2);
    expect(cast.point.y).toBeCloseTo(0.2, 4);
    // The point is where its ray was sent from, not where the foot is now
    expect(cast.point.z).toBeGreaterThan(2.9);
    expect(getFootCastStats()).toMatchObject({ applied: 3, dropped: 0, inFlight: 0 });
  });

  test('applies a reply along the direction its rays were sent with', async () => {
    const cast = createFootCast(0.1, 2);
    // Along +z at the step's face (z 2, 0.2 m high), then turned before the reply lands
    setFootCastDirection(cast, Object.assign(new FootPoint(), { z: 1 }));
    setFootCastPoint(cast, { x: 0, y: 0.1, z: 1 });
    castFeet(cast);
    setFootCastDirection(cast, Object.assign(new FootPoint(), { x: -1 }));
    setFootCastPoint(cast, { x: 1, y: 0.1, z: -3 });
    await settleAsync();
    expect(cast.isHit).toBe(true);
    expect(cast.point.z).toBeCloseTo(2, 4);
    expect([cast.point.x, cast.point.y]).toEqual([0, expect.closeTo(0.1, 5)]);
    expect([cast.normal.x, cast.normal.y, cast.normal.z]).toEqual([0, 0, -1]);
    expect(cast.colliderId).toBe(stepId);
    expect(batchesSent()[0].rays).toEqual(new Float32Array([0, 0.1, 0.9, 0, 0, 1, 2.1]));
  });

  test("skips a frame's request while the ring is full", async () => {
    const cast = createFootCast(0.5, 1);
    footAt(cast, 0);
    bridge.state.holdTypes = new Set([PhysicsProtocolType.WORLD_CAST_RAY_BATCH]);
    for (let i = 0; i < FOOT_CAST_RING_SIZE + 2; i++) castFeet(cast);
    await settleAsync();
    expect(batchesSent()).toHaveLength(FOOT_CAST_RING_SIZE);
    expect(getFootCastStats()).toMatchObject({ skipped: 2, inFlight: FOOT_CAST_RING_SIZE });
    bridge.state.releaseReplies();
    await settleAsync();
    // A slot freed: the next frame goes out again
    castFeet(cast);
    await settleAsync();
    expect(batchesSent()).toHaveLength(FOOT_CAST_RING_SIZE + 1);
    expect(getFootCastStats()).toMatchObject({ applied: FOOT_CAST_RING_SIZE + 1, inFlight: 0 });
  });

  test('drops a reply older than the last applied', async () => {
    const cast = createFootCast(0.5, 1);
    bridge.state.holdTypes = new Set([PhysicsProtocolType.WORLD_CAST_RAY_BATCH]);
    footAt(cast, 0);
    castFeet(cast);
    footAt(cast, 3);
    castFeet(cast);
    await settleAsync();
    // The newer reply lands first, the older after it
    bridge.state.held.reverse();
    bridge.state.releaseReplies();
    await settleAsync();
    expect(cast.resultBatch).toBe(1);
    expect(cast.point.y).toBeCloseTo(0.2, 4);
    expect(getFootCastStats()).toMatchObject({ applied: 1, dropped: 1, inFlight: 0 });
  });

  test('drops a reply from a world since replaced (a scene load), and one after a reset', async () => {
    const cast = createFootCast(0.5, 1);
    footAt(cast, 0);
    bridge.state.holdTypes = new Set([PhysicsProtocolType.WORLD_CAST_RAY_BATCH]);
    castFeet(cast);
    await settleAsync();
    resetFootCasts();
    castFeet(cast);
    await settleAsync();
    // The second is the reset's new count's first batch: only the older generation's is dropped
    const replies = bridge.state.held.splice(0);
    bridge.state.held.push(replies[0]);
    bridge.state.releaseReplies();
    await settleAsync();
    expect(cast.resultBatch).toBe(-1);
    expect(getFootCastStats()).toMatchObject({ applied: 0, dropped: 1 });

    // Its world replaced while the other is held
    bridge.state.holdTypes = new Set([PhysicsProtocolType.WORLD_CAST_RAY_BATCH]);
    bridge.state.held.push(replies[1]);
    await resetPhysicsWorld();
    bridge.state.releaseReplies();
    await settleAsync();
    expect(cast.resultBatch).toBe(-1);
    expect(getFootCastStats()).toMatchObject({ applied: 0, dropped: 2, inFlight: 0 });
  });
});
