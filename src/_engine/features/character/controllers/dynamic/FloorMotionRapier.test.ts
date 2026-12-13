import * as THREE from 'three/webgpu';
import { beforeAll, describe, expect, test } from 'vitest';
import { initEnvironment, loadConfig } from '../../../../kernel/config/Config';
import { ECSWorld } from '../../../../kernel/ecs/ECS';
import { createGroupEntity, getGroupByAppId } from '../../../../kernel/scene/Group';
import { createRootScene } from '../../../../kernel/scene/Scene';
import { createPhysicsEntity } from '../../../physics/PhysicsEntity';
import { flushPhysicsEvents } from '../../../physics/PhysicsMessaging';
import { facade, getPhysicsState } from '../../../physics/PhysicsState';
import { createPhysicsWorld, initPhysics } from '../../../physics/PhysicsWorld';
import { createDynamicCharacter, type DynamicCharacter } from './DynamicCharacter';

// p385 Phase 4: the capsule's crouch, and the capsule on steps, the gym's ramp stairs and a slope,
// on the gym's ground (friction 2) with the gym's character config: the figures the locomotion
// graph's crouch and its feet are built against (the plan's Phase 4 "Measured"). Each character
// has a lane of its own along +x (its facing at yaw 0).

let world: ECSWorld;
let stepsRun = 0;
const characters: DynamicCharacter[] = [];

/** The gym's character, standing at x 0 in the lane at z */
const createAt = async (id: string, z: number) => {
  createGroupEntity({ appId: `${id}Visual`, position: { x: 0, y: 0.82, z } });
  const dc = await createDynamicCharacter({
    id,
    visual: getGroupByAppId(`${id}Visual`)!,
    config: { height: 1.6, radius: 0.5 },
  });
  characters.push(dc);
  return dc;
};

/** A fixed box, turned `angle` about z */
const createBox = (
  half: { x: number; y: number; z: number },
  at: { x: number; y: number; z: number },
  opts: { angle?: number; isStairs?: boolean; friction?: number } = {}
) => {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), opts.angle ?? 0);
  return createPhysicsEntity(
    {
      colliders: {
        type: 'BOX',
        hx: half.x,
        hy: half.y,
        hz: half.z,
        friction: opts.friction ?? 2,
        rotation: { x: q.x, y: q.y, z: q.z, w: q.w },
      },
      body: {
        rigidType: 'FIXED',
        translation: at,
        ...(opts.isStairs ? { userData: { isStairs: true } } : {}),
      },
    },
    { world }
  );
};

/** Where the lanes' climbs start, and how high they go */
const CLIMB_X = 3;
const CLIMB_RISE = 2;
/** The steps: ten 0.2 m risers 0.4 m apart, as the gym's, without its ramp */
const STEP_RISE = 0.2;
const STEP_RUN = 0.4;

/** A lane's ground: its height under x, and where its climb ends */
type Lane = { dc: DynamicCharacter; ground: (x: number) => number; top: number };

/** A slope rising along +x at `degrees` from `CLIMB_X`, `CLIMB_RISE` high, then a landing */
const createSlopeAsync = async (z: number, degrees: number, isStairs: boolean) => {
  const angle = THREE.MathUtils.degToRad(degrees);
  const length = CLIMB_RISE / Math.sin(angle);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle);
  const centre = new THREE.Vector3(length / 2, -0.5, 0).applyQuaternion(q);
  const half = { x: length / 2, y: 0.5, z: 2 };
  await createBox(half, { x: CLIMB_X + centre.x, y: centre.y, z }, { angle, isStairs });
  const top = CLIMB_X + length * Math.cos(angle);
  const landing = { x: top + 3, y: CLIMB_RISE / 2, z };
  await createBox({ x: 3, y: CLIMB_RISE / 2, z: 2 }, landing, { isStairs });
  const tan = Math.tan(angle);
  return {
    top,
    ground: (x: number) => (x < CLIMB_X ? 0 : x > top ? CLIMB_RISE : (x - CLIMB_X) * tan),
  };
};

let crouchDc: DynamicCharacter;
let roofDc: DynamicCharacter;
let steps: Lane;
let ramp: Lane;
let slope: Lane;

beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({
    physics: { enabled: true, workerTarget: 'MAIN_THREAD', gravity: { x: 0, y: -9.81, z: 0 } },
  });
  await initPhysics(true);
  await createPhysicsWorld();
  // The gym's ground: a box, friction 2, its top at y = 0
  await createBox({ x: 100, y: 0.5, z: 100 }, { x: 0, y: -0.5, z: 0 });
  // A roof whose bottom is 1.3 m up, from x 1.5 on: a crouch fits under it, a stand doesn't
  await createBox({ x: 3, y: 0.1, z: 2 }, { x: 4.5, y: 1.4, z: 10 });
  // The steps, each a box from the ground to its tread, as the course's `StairSide`
  const stepsEnd = CLIMB_X + STEP_RUN * 10;
  for (let i = 0; i < 10; i++) {
    const top = STEP_RISE * (i + 1);
    const from = CLIMB_X + STEP_RUN * i;
    const to = stepsEnd + 3;
    const half = { x: (to - from) / 2, y: top / 2, z: 2 };
    await createBox(
      half,
      { x: (from + to) / 2, y: top / 2, z: 20 },
      {
        isStairs: true,
        friction: 1,
      }
    );
  }
  crouchDc = await createAt('crouch', 0);
  roofDc = await createAt('roof', 10);
  steps = {
    dc: await createAt('steps', 20),
    top: stepsEnd,
    ground: (x) => {
      const i = Math.floor((x - CLIMB_X) / STEP_RUN);
      return i < 0 ? 0 : STEP_RISE * Math.min(10, i + 1);
    },
  };
  // The gym's ramp stairs' angle (its ramp collider's, `isStairs`), and a walkable slope
  ramp = { dc: await createAt('ramp', 30), ...(await createSlopeAsync(30, 26.47, true)) };
  slope = { dc: await createAt('slope', 40), ...(await createSlopeAsync(40, 25, false)) };
  for (let i = 0; i < 30; i++) step();
});

/** One step as the MAIN_THREAD driver runs it: the events, every tick (each intent written
 * first), the step */
const step = (write?: (dc: DynamicCharacter) => void) => {
  const dt = getPhysicsState().timestepRatio;
  flushPhysicsEvents();
  for (const dc of characters) {
    write?.(dc);
    dc.controller.tick(dt, dc.intent, stepsRun);
  }
  stepsRun++;
  facade.engAPI!.step();
};

/** Steps with one character's intent written by `write` */
const stepOne = (dc: DynamicCharacter, write: (dc: DynamicCharacter) => void) =>
  step((c) => {
    if (c === dc) write(c);
  });

/** What a climb or a descent did, over the climb's x (the steps or the slope) */
type Traverse = {
  /** The steps on the climb, those off the ground, those in FALL, and the longest FALL run */
  steps: number;
  air: number;
  fall: number;
  longestFall: number;
  /** The LAND events on the climb */
  lands: number;
  /** The capsule's bottom over the ground under its centre, m: its least and its most */
  minGap: number;
  maxGap: number;
  /** The most the floor ray read under the capsule's bottom (its distance less the half
   * height): what the animation's `groundGap` reads; and the same over the climb's middle (half a
   * metre in from each end: not the foot nor the crest) */
  maxRayGap: number;
  maxMiddleRayGap: number;
  /** Its fastest climb or fall, m/s */
  maxVerticalSpeed: number;
  /** Whether every hit on the climb had a level normal (the steps: their treads) */
  isLevel: boolean;
};

/** Walks (or runs) a lane's climb the way the character faces, until `isDone` */
const traverse = (lane: Lane, run: boolean, isDone: (x: number) => boolean): Traverse => {
  const { dc, ground, top } = lane;
  const { state } = dc.controller;
  const ray = dc.controller.probes!.floorRay;
  const { events } = state;
  const t: Traverse = {
    steps: 0,
    air: 0,
    fall: 0,
    longestFall: 0,
    lands: 0,
    minGap: Infinity,
    maxGap: -Infinity,
    maxRayGap: 0,
    maxMiddleRayGap: 0,
    maxVerticalSpeed: 0,
    isLevel: true,
  };
  let fallRun = 0;
  let lastY = state.position.y;
  for (let i = 0; i < 300 && !isDone(state.position.x); i++) {
    // The ring holds the state changes too: read each step's own
    const from = events.written;
    stepOne(dc, (c) => {
      c.intent.moveForward = 1;
      c.intent.run = run;
    });
    const { x, y } = state.position;
    const verticalSpeed = Math.abs(y - lastY) / getPhysicsState().timestepRatio;
    lastY = y;
    if (x < CLIMB_X || x > top) continue;
    t.steps++;
    for (let seq = from; seq < events.written; seq++) {
      if (events.items[seq % events.items.length].type === 'LAND') t.lands++;
    }
    if (!state.isGrounded) t.air++;
    fallRun = state.locomotionState === 'FALL' ? fallRun + 1 : 0;
    if (fallRun) t.fall++;
    t.longestFall = Math.max(t.longestFall, fallRun);
    const gap = y - 0.8 - ground(x);
    t.minGap = Math.min(t.minGap, gap);
    t.maxGap = Math.max(t.maxGap, gap);
    const rayGap = ray.isHit ? ray.distance - 0.8 : Infinity;
    t.maxRayGap = Math.max(t.maxRayGap, rayGap);
    if (x > CLIMB_X + 0.5 && x < top - 0.5) t.maxMiddleRayGap = Math.max(t.maxMiddleRayGap, rayGap);
    t.maxVerticalSpeed = Math.max(t.maxVerticalSpeed, verticalSpeed);
    if (ray.isHit && ray.normal.y < 0.9999) t.isLevel = false;
  }
  return t;
};

/** Turns a character to face `yaw`, and waits for it to settle */
const face = (dc: DynamicCharacter, yaw: number) => {
  for (let i = 0; i < 40; i++) stepOne(dc, (c) => (c.intent.faceYaw = yaw));
};

describe('the crouch (gym config)', () => {
  test('down and up in 15 steps each, a fifteenth a step', () => {
    const blends: number[] = [];
    for (let i = 0; i < 16; i++) {
      stepOne(crouchDc, (c) => (c.intent.crouch = true));
      blends.push(crouchDc.controller.state.crouchBlend);
    }
    // Measured 2026-12-13: crouchTransitionTime 250 ms, 15 steps
    expect(blends[0]).toBeCloseTo(1 / 15, 6);
    expect(blends[13]).toBeCloseTo(14 / 15, 6);
    expect(blends.slice(14)).toEqual([1, 1]);
    blends.length = 0;
    for (let i = 0; i < 16; i++) {
      stepOne(crouchDc, (c) => (c.intent.crouch = false));
      blends.push(crouchDc.controller.state.crouchBlend);
    }
    expect(blends[0]).toBeCloseTo(14 / 15, 6);
    expect(blends.slice(14)).toEqual([0, 0]);
    expect(crouchDc.controller.state.isCrouching).toBe(false);
  });

  test('a stand-up under a low roof waits at a full blend, blocked', () => {
    const { state } = roofDc.controller;
    for (let i = 0; i < 200 && state.position.x < 3; i++) {
      stepOne(roofDc, (c) => {
        c.intent.crouch = true;
        c.intent.moveForward = 1;
      });
    }
    for (let i = 0; i < 20; i++) stepOne(roofDc, (c) => (c.intent.crouch = true));
    const blends: number[] = [];
    const blocked: boolean[] = [];
    for (let i = 0; i < 30; i++) {
      stepOne(roofDc, (c) => (c.intent.crouch = false));
      blends.push(state.crouchBlend);
      blocked.push(state.isCrouchBlocked);
    }
    // Measured 2026-12-13: it never starts to stand (no blend under 1)
    expect(Math.min(...blends)).toBe(1);
    expect(blocked.every(Boolean)).toBe(true);
  });
});

describe('steps, the ramp stairs and a slope (gym config)', () => {
  let up: Record<'steps' | 'ramp' | 'slope', Traverse>;

  beforeAll(() => {
    up = {
      steps: traverse(steps, false, (x) => x > steps.top + 1),
      ramp: traverse(ramp, false, (x) => x > ramp.top + 1),
      slope: traverse(slope, false, (x) => x > slope.top + 1),
    };
  });

  test('up 0.2 m steps the capsule rides each edge and bounces, the ray on each tread', () => {
    const t = up.steps;
    // Measured 2026-12-13: its bottom 0.04-0.33 m over the tread under its centre, up to 3 m/s
    // up, briefly off the ground (never as long as FALL's 100 ms); the ray reads each tread level
    expect(t.minGap).toBeGreaterThan(0);
    expect(t.maxGap).toBeCloseTo(0.33, 1);
    expect(t.maxVerticalSpeed).toBeGreaterThan(2.9);
    expect(t.fall).toBe(0);
    expect(t.isLevel).toBe(true);
  });

  test('up the ramp stairs and the slope it rides the face, its bottom r (1 / cos θ − 1) over it', () => {
    for (const [t, degrees] of [
      [up.ramp, 26.47],
      [up.slope, 25],
    ] as const) {
      const gap = 0.5 * (1 / Math.cos(THREE.MathUtils.degToRad(degrees)) - 1);
      // Measured 2026-12-13: 0.059 and 0.052 m all the way up, never off the ground
      expect(t.air).toBe(0);
      expect(t.fall).toBe(0);
      expect(t.maxMiddleRayGap).toBeCloseTo(gap, 2);
    }
  });

  test('down every one at the walk, it hops: each landing level, then off the face again', () => {
    const down: Traverse[] = [];
    for (const lane of [steps, ramp, slope]) {
      face(lane.dc, Math.PI);
      down.push(traverse(lane, false, (x) => x < 1));
    }
    // Measured 2026-12-13 (steps, ramp, slope): off the ground 47, 54 and 56 of 65-70 steps on
    // the climb, FALL (100 ms off the ground) for 29-38 of them in runs of up to 11-17 steps, but
    // 2-3 LANDs; the bottom up to 0.45, 0.33 and 0.30 m over the face, the ray reading as much.
    // The hops' figures move by several cm with the world's other bodies (Rapier's rounding)
    for (const t of down) {
      expect(t.air / t.steps).toBeGreaterThan(0.7);
      expect(t.fall / t.steps).toBeGreaterThan(0.4);
      expect(t.longestFall).toBeLessThanOrEqual(20);
      expect(t.lands).toBeLessThanOrEqual(4);
      expect(t.maxGap).toBeGreaterThan(0.2);
      expect(t.maxGap).toBeLessThan(0.5);
      expect(t.maxRayGap).toBeCloseTo(t.maxGap, 3);
    }
  });

  test('down every one at the run, mostly in the air', () => {
    const down: Traverse[] = [];
    for (const lane of [steps, ramp, slope]) {
      face(lane.dc, 0);
      traverse(lane, false, (x) => x > lane.top + 1.5);
      face(lane.dc, Math.PI);
      down.push(traverse(lane, true, (x) => x < 1));
    }
    // Measured 2026-12-13 (steps, ramp, slope): FALL runs up to 24, 34 and 32 steps (0.57 s), 0-1
    // LANDs on the climb, the bottom up to 0.60, 0.84 and 0.65 m over the face (0.60-0.73 m in
    // another world: see the walk's)
    for (const t of down) {
      expect(t.longestFall).toBeGreaterThanOrEqual(20);
      expect(t.lands).toBeLessThanOrEqual(2);
      expect(t.maxGap).toBeGreaterThan(0.5);
      expect(t.maxGap).toBeLessThan(0.9);
    }
  });

  test('standing on the ramp and the slope it holds, the ray under it at the gap', () => {
    for (const lane of [ramp, slope]) {
      face(lane.dc, 0);
      traverse(lane, false, (x) => x > 4.5);
      for (let i = 0; i < 60; i++) step();
      const { x } = lane.dc.controller.state.position;
      for (let i = 0; i < 30; i++) step();
      const { state } = lane.dc.controller;
      const ray = lane.dc.controller.probes!.floorRay;
      // Measured 2026-12-13: IDLE, still; the ray 0.859 and 0.852 m down along cos θ
      expect(state.locomotionState).toBe('IDLE');
      expect(state.position.x).toBeCloseTo(x, 4);
      expect(ray.distance - 0.8).toBeCloseTo(lane === ramp ? 0.059 : 0.052, 3);
      expect(ray.normal.y).toBeCloseTo(lane === ramp ? 0.895 : 0.906, 3);
    }
  });
});
