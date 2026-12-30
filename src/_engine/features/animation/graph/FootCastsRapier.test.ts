import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { initEnvironment, loadConfig } from '../../../kernel/config/Config';
import { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { createRootScene } from '../../../kernel/scene/Scene';
import {
  BODY_ONLY_COLLISION_GROUPS,
  CHARACTER_COLLISION_GROUPS,
  FEET_ONLY_COLLISION_GROUPS,
  FOOT_CAST_QUERY_GROUPS,
} from '../../physics/InteractionGroups';
import { createPhysicsEntity } from '../../physics/PhysicsEntity';
import { facade, getPhysicsWorld } from '../../physics/PhysicsState';
import { createPhysicsWorld, initPhysics } from '../../physics/PhysicsWorld';
import type { InteractionGroupsAPI } from '../../physics/types/PhysicsColliderTypes';
import {
  QueryFilterFlags,
  RAY_BATCH_IN_STRIDE,
  RAY_BATCH_OUT_STRIDE,
} from '../../physics/types/PhysicsQueryTypes';
import {
  addFootCastPoints,
  createFootCast,
  flushFootCasts,
  FootPoint,
  getFootCastStats,
  queueFootCast,
  resetFootCasts,
  setFootCastDirection,
  setFootCastPoint,
  setFootCastPoints,
  type FootCast,
} from './FootCasts';

// p402 Phase 1: the feet's casts on MAIN_THREAD, on real Rapier: the ray batch, and a foot's three
// rays against a step's edge, the reserved groups and a hole. Each case in a lane of its own
// along z, the ground's top at y = 0 under every lane but the hole's. p404 Phase 4: casts along a
// direction, at a wall in lane 30.

let world: ECSWorld;

/** A fixed box, its top at `top`, over x -1..1 (or `x0`..`x1`) and z from `z0` to `z1` */
const createBoxAsync = (
  top: number,
  z0: number,
  z1: number,
  opts: {
    groups?: InteractionGroupsAPI;
    isSensor?: boolean;
    bottom?: number;
    x0?: number;
    x1?: number;
  } = {}
) => {
  const bottom = opts.bottom ?? -1;
  const x0 = opts.x0 ?? -1;
  const x1 = opts.x1 ?? 1;
  return createPhysicsEntity(
    {
      colliders: {
        type: 'BOX',
        hx: (x1 - x0) / 2,
        hy: (top - bottom) / 2,
        hz: (z1 - z0) / 2,
        ...(opts.groups !== undefined ? { collisionGroups: opts.groups } : {}),
        ...(opts.isSensor ? { isSensor: true } : {}),
      },
      body: {
        rigidType: 'FIXED',
        translation: { x: (x0 + x1) / 2, y: (top + bottom) / 2, z: (z0 + z1) / 2 },
      },
    },
    { world }
  );
};

/** The collider id of the box `createBoxAsync` made as `entityId` */
const colliderOf = (entityId: number) =>
  world.getComponent(entityId, ComponentType.COLLIDER)![0].id;

/** A foot along +z at lane z: the ankle at `ankleZ`, the ball 0.15 m ahead, both 8 cm up */
const footAt = (cast: FootCast, ankleZ: number, withBall = true) =>
  setFootCastPoints(
    cast,
    { x: 0, y: 0.08, z: ankleZ },
    withBall ? { x: 0, y: 0.04, z: ankleZ + 0.15 } : null
  );

/** One frame's casts of these feet */
const castFeet = (...casts: FootCast[]) => {
  for (const cast of casts) queueFootCast(cast);
  flushFootCasts();
};

let stepId = -1;
let groundId = -1;
let wallId = -1;
let pillarId = -1;

beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({ physics: { enabled: true, workerTarget: 'MAIN_THREAD' } });
  await initPhysics(true);
  await createPhysicsWorld();
  // The ground under z -10..10, and from z 20 on: the hole is z 10..20
  groundId = await createBoxAsync(0, -10, 10);
  await createBoxAsync(0, 20, 40);
  // Lane 0 (z 0): a 0.2 m FEET_ONLY step from z 0.1, under a BODY_ONLY ramp
  stepId = await createBoxAsync(0.2, 0.1, 2, { groups: FEET_ONLY_COLLISION_GROUPS, bottom: 0 });
  await createBoxAsync(0.4, -1, 2, { groups: BODY_ONLY_COLLISION_GROUPS, bottom: 0.3 });
  // Lane 5: a character's box 0.25 m over the ground, and a sensor
  await createBoxAsync(0.3, 4.5, 5.5, { groups: CHARACTER_COLLISION_GROUPS, bottom: 0.25 });
  await createBoxAsync(0.3, 4.5, 5.5, { isSensor: true, bottom: 0.2 });
  // Lane 30: a wall 2 m high, its face at z 30 toward -z, and a pillar before it over x 0.3..1
  wallId = await createBoxAsync(2, 30, 31, { bottom: 0 });
  pillarId = await createBoxAsync(2, 29.7, 30, { bottom: 0, x0: 0.3, x1: 1 });
  // Rapier's queries see a collider from the first step after its create
  facade.engAPI!.step();
});

beforeEach(() => resetFootCasts());

describe('the ray batch (MAIN_THREAD)', () => {
  test('answers each ray as castRayAndGetNormal does, a miss as -1', () => {
    const rays = new Float32Array([
      ...[0, 1, -5, 0, -1, 0, 3], // the ground, 1 m down
      ...[0, 1, 15, 0, -1, 0, 3], // the hole: a miss
      ...[0, 1, -5, 0, -1, 0, 0.5], // too short
    ]);
    const out = new Float32Array(3 * RAY_BATCH_OUT_STRIDE);
    getPhysicsWorld().castRayBatchSync(rays, 3, out);
    expect(out[0]).toBeCloseTo(1, 5);
    expect([out[1], out[2], out[3]]).toEqual([0, 1, 0]);
    expect(out[4]).toBe(colliderOf(groundId));
    expect(out[RAY_BATCH_OUT_STRIDE]).toBe(-1);
    expect(out[RAY_BATCH_OUT_STRIDE + 4]).toBe(-1);
    expect(out[2 * RAY_BATCH_OUT_STRIDE]).toBe(-1);
    // The same as the single cast
    const single = getPhysicsWorld().castRayAndGetNormalSync(
      { origin: { x: 0, y: 1, z: -5 }, dir: { x: 0, y: -1, z: 0 } },
      3,
      false
    );
    expect(single?.timeOfImpact).toBeCloseTo(out[0], 6);
    expect(RAY_BATCH_IN_STRIDE).toBe(7);
  });

  test('reads only the first count rays', () => {
    const rays = new Float32Array(2 * RAY_BATCH_IN_STRIDE).fill(Number.NaN);
    rays.set([0, 1, -5, 0, -1, 0, 3]);
    const out = new Float32Array(2 * RAY_BATCH_OUT_STRIDE).fill(7);
    getPhysicsWorld().castRayBatchSync(rays, 1, out);
    expect(out[0]).toBeCloseTo(1, 5);
    expect(out[RAY_BATCH_OUT_STRIDE]).toBe(7);
  });
});

describe('the feet casts (MAIN_THREAD)', () => {
  test('puts the heel, the ball and the toe tip along the foot, or the ankle alone', () => {
    const cast = createFootCast(0.5, 1);
    footAt(cast, 0);
    expect(cast.pointCount).toBe(3);
    const round = (from: number, to: number) =>
      [...cast.points.subarray(from, to)].map((v) => Math.round(v * 1e4) / 1e4);
    // The heel 0.35 of ankle → ball behind the ankle, the tip 0.6 of it past the ball
    expect(round(0, 9)).toEqual([0, 0.094, -0.0525, 0, 0.04, 0.15, 0, 0.016, 0.24]);
    // Where it will land, after them (p402 Phase 2); a third set isn't taken
    addFootCastPoints(cast, { x: 0, y: 0.08, z: 1 }, { x: 0, y: 0.04, z: 1.15 });
    expect(cast.pointCount).toBe(6);
    expect(round(9, 18)).toEqual([0, 0.094, 0.9475, 0, 0.04, 1.15, 0, 0.016, 1.24]);
    addFootCastPoints(cast, { x: 0, y: 0.08, z: 2 }, null);
    expect(cast.pointCount).toBe(6);
    footAt(cast, 0, false);
    expect(cast.pointCount).toBe(1);
    expect(round(0, 3)).toEqual([0, 0.08, 0]);
    addFootCastPoints(cast, { x: 0, y: 0.08, z: 1 }, null);
    expect(cast.pointCount).toBe(2);
    expect(round(3, 6)).toEqual([0, 0.08, 1]);
  });

  test("stands a foot over a step's edge on the step: its toe tip's hit, the highest", () => {
    const cast = createFootCast(0.5, 1);
    // The ankle at z 0, before the step's edge at 0.1; the ball and the tip over the step
    footAt(cast, -0.02);
    castFeet(cast);
    expect(cast.isHit).toBe(true);
    expect(cast.point.y).toBeCloseTo(0.2, 4);
    expect(cast.normal.y).toBeCloseTo(1, 5);
    expect(cast.colliderId).toBe(colliderOf(stepId));
    expect(cast.resultBatch).toBe(0);
    // The ankle's ray alone misses the step: it stands on the ground
    footAt(cast, -0.02, false);
    castFeet(cast);
    expect(cast.point.y).toBeCloseTo(0, 4);
    expect(cast.colliderId).toBe(colliderOf(groundId));
  });

  test("leaves out the BODY_ONLY ramp, a character's collider and a sensor", () => {
    const onStep = createFootCast(0.5, 1);
    const underCharacter = createFootCast(0.5, 1);
    footAt(onStep, 1);
    footAt(underCharacter, 5);
    castFeet(onStep, underCharacter);
    // The ramp's top is 0.4 m up over the step: the step's 0.2 is the support
    expect(onStep.point.y).toBeCloseTo(0.2, 4);
    // The character's box and the sensor are 0.2-0.3 m up, inside the rays' reach: the ground
    expect(underCharacter.point.y).toBeCloseTo(0, 4);
    expect(underCharacter.colliderId).toBe(colliderOf(groundId));
    expect(getFootCastStats().rays).toBe(6);
  });

  test('misses over a hole deeper than castDown, and hits once it reaches', () => {
    const cast = createFootCast(0.5, 1);
    footAt(cast, 15);
    castFeet(cast);
    expect(cast.isHit).toBe(false);
    expect(cast.colliderId).toBe(-1);
    // A foot 0.6 m over the ground reaches it with 1 m down, not with 0.5
    setFootCastPoints(cast, { x: 0, y: 0.6, z: -5 }, null);
    cast.castDown = 0.5;
    castFeet(cast);
    expect(cast.isHit).toBe(false);
    cast.castDown = 1;
    castFeet(cast);
    expect(cast.isHit).toBe(true);
    expect(cast.point.y).toBeCloseTo(0, 4);
  });

  test('applies each frame at once, counting a batch a flush, and skips an empty one', () => {
    const cast = createFootCast(0.5, 1);
    footAt(cast, -5);
    castFeet(cast);
    castFeet(cast);
    flushFootCasts();
    expect(cast.resultBatch).toBe(1);
    expect(getFootCastStats()).toMatchObject({ batches: 2, applied: 2, inFlight: 0 });
    // A foot without points is never queued
    const empty = createFootCast(0.5, 1);
    castFeet(empty);
    expect(getFootCastStats().batches).toBe(2);
  });
});

describe('the casts along a direction (MAIN_THREAD)', () => {
  /** A unit vector as the casts take it */
  const along = (x: number, y: number, z: number) => Object.assign(new FootPoint(), { x, y, z });

  test("starts castUp back along the direction, and finds a wall's face", () => {
    const cast = createFootCast(0.1, 1);
    expect([cast.direction.x, cast.direction.y, cast.direction.z]).toEqual([0, -1, 0]);
    // A shoulder 0.6 m from the wall, its ray along +z from 0.1 m behind it
    setFootCastDirection(cast, along(0, 0, 1));
    setFootCastPoint(cast, { x: 0, y: 1.4, z: 29.4 });
    expect(cast.pointCount).toBe(1);
    castFeet(cast);
    expect(cast.isHit).toBe(true);
    expect([cast.point.x, cast.point.y]).toEqual([0, expect.closeTo(1.4, 5)]);
    expect(cast.point.z).toBeCloseTo(30, 4);
    expect([cast.normal.x, cast.normal.y, cast.normal.z]).toEqual([0, 0, -1]);
    expect(cast.colliderId).toBe(colliderOf(wallId));
    // Out of reach: 0.1 back and 0.5 on doesn't get there
    cast.castDown = 0.5;
    castFeet(cast);
    expect(cast.isHit).toBe(false);
  });

  test('takes the hit farthest back along the direction: the nearest face', () => {
    const cast = createFootCast(0.1, 1);
    setFootCastDirection(cast, along(0, 0, 1));
    // Three rays along x (-0.71, 0.1, 0.46): only the last meets the pillar, 0.3 m nearer
    setFootCastPoints(cast, { x: -0.5, y: 1.4, z: 29.4 }, { x: 0.1, y: 1.4, z: 29.4 });
    castFeet(cast);
    expect(cast.point.z).toBeCloseTo(29.7, 4);
    expect(cast.point.x).toBeCloseTo(0.46, 4);
    expect(cast.colliderId).toBe(colliderOf(pillarId));
  });

  test('gives rays down the same floats as before the direction', () => {
    // The old rule: each ray from its point castUp up, its hit's height the origin's less its time
    // of impact, the highest (the first of equals) the support at its point's x and z
    const cast = createFootCast(0.5, 1);
    footAt(cast, 0.02);
    castFeet(cast);
    const rays = new Float32Array(3 * RAY_BATCH_IN_STRIDE);
    for (let i = 0; i < 3; i++) {
      rays.set(
        [cast.points[i * 3], cast.points[i * 3 + 1] + 0.5, cast.points[i * 3 + 2], 0, -1, 0, 1.5],
        i * RAY_BATCH_IN_STRIDE
      );
    }
    const out = new Float32Array(3 * RAY_BATCH_OUT_STRIDE);
    getPhysicsWorld().castRayBatchSync(rays, 3, out, {
      solid: false,
      filterFlags: QueryFilterFlags.EXCLUDE_SENSORS,
      filterGroups: FOOT_CAST_QUERY_GROUPS,
    });
    // The step under the ball and the tip, the ground under the heel, the ramp left out
    expect(out[4]).toBe(colliderOf(groundId));
    expect(out[RAY_BATCH_OUT_STRIDE + 4]).toBe(colliderOf(stepId));
    let best = -1;
    for (let i = 0; i < 3; i++) {
      const y = rays[i * RAY_BATCH_IN_STRIDE + 1] - out[i * RAY_BATCH_OUT_STRIDE];
      if (best < 0 || y > rays[best * RAY_BATCH_IN_STRIDE + 1] - out[best * RAY_BATCH_OUT_STRIDE]) {
        best = i;
      }
    }
    const r = best * RAY_BATCH_IN_STRIDE;
    expect(cast.point.y).toBe(rays[r + 1] - out[best * RAY_BATCH_OUT_STRIDE]);
    expect(cast.point.x).toBe(rays[r]);
    expect(cast.point.z).toBe(rays[r + 2]);
  });
});
