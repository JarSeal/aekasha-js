import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

// The logs are stand-ins
const fns = vi.hoisted(() => ({ lwarn: vi.fn(), lerror: vi.fn() }));
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: fns.lwarn,
  lerror: fns.lerror,
}));
// The step clock: the tests step the world themselves, so they say which step a call is in, and
// the gates are recorded (stepPhysics isn't run)
const stepping = vi.hoisted(() => ({ index: -1, gates: [] as number[], released: 0 }));
vi.mock(import('../../physics/PhysicsStepping'), async (importOriginal) => ({
  ...(await importOriginal()),
  getPhysicsSubStepIndex: () => stepping.index,
  addPhysicsStepGate: (step: number) => {
    stepping.gates.push(step);
    return () => {
      stepping.released++;
    };
  },
}));

import { initEnvironment, loadConfig, type AppConfig } from '../../../kernel/config/Config';
import { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { createFeatureHost } from '../../../kernel/init/Features';
import { createGroupEntity } from '../../../kernel/scene/Group';
import { createRootScene } from '../../../kernel/scene/Scene';
import { createPhysicsEntity, installPhysicsEntities } from '../../physics/PhysicsEntity';
import { facade, getPhysicsWorld } from '../../physics/PhysicsState';
import { createPhysicsWorld, deletePhysicsWorld, initPhysics } from '../../physics/PhysicsWorld';
import { animation } from '../AnimationFeature';
import { animationSystem, getAnimationClock } from '../AnimationSystem';
import { createGraphTestInstance, registerGraphTestImport } from '../graph/AnimGraphTestRig';
import { computeRigWorldMatrices } from '../RigMatrices';
import {
  createRagdollAsync,
  getRagdollBodies,
  getRagdollState,
  startRagdollAsync,
  stopRagdoll,
} from './RagdollApi';
import { createRagdollPlan, type RagdollPlan } from './RagdollPlan';
import {
  getRagdollBodyPoses,
  getRagdollReferencePoses,
  getRestWorldMatrices,
} from './RagdollPoses';
import { getRagdollRuntime } from './RagdollSeam';
import { makeRagdollTestFigure, makeRagdollTestImport } from './RagdollTestFigure';

// p406 Phase 3 section 2: a ragdoll's start and stop on real Rapier (MAIN_THREAD), on an instance
// of the ring figure's rig with the figure's plan: the poses as the bodies' own (no stage yet).

const IMPORT_ID = 'ragdollFigure';
let world: ECSWorld;
let plan: RagdollPlan;

beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({ physics: { enabled: true, workerTarget: 'MAIN_THREAD' } });
  await initPhysics(true);
  await createPhysicsWorld();
  const { ctx } = createFeatureHost({} as AppConfig);
  installPhysicsEntities(ctx, world);
  animation().install(ctx);
  registerGraphTestImport(IMPORT_ID, makeRagdollTestImport());
  plan = createRagdollPlan(makeRagdollTestFigure()).plan!;
});

beforeEach(() => {
  world.clearWorld();
  fns.lwarn.mockClear();
  fns.lerror.mockClear();
  stepping.index = -1;
  stepping.gates.length = 0;
  stepping.released = 0;
});

/** An instance of the figure, its root at `position` turned by `yaw` (radians) */
const makeInstance = (position = new THREE.Vector3(), yaw = 0, entityId?: number) => {
  const made = createGraphTestInstance(world, entityId, IMPORT_ID);
  made.root.position.copy(position);
  made.root.rotation.set(0, yaw, 0);
  made.root.updateMatrixWorld(true);
  // Its TRANSFORM too (made with the Object3D): what a start reads without a root body
  const transform = world.getComponent(made.id, ComponentType.TRANSFORM);
  transform?.position.copy(position);
  transform?.quaternion.copy(made.root.quaternion);
  return made;
};

const bodyOf = (entityId: number) => world.getRigidBody(entityId)!;
const warned = (text: string) =>
  fns.lwarn.mock.calls.some((call) => String(call[0]).includes(text));

/** A fixed ground, its top at y 0 */
const createGroundAsync = () =>
  createPhysicsEntity(
    {
      colliders: { type: 'BOX', hx: 5, hy: 0.5, hz: 5 },
      body: { rigidType: 'FIXED', translation: { x: 0, y: -0.5, z: 0 } },
    },
    { world }
  );

/** A dynamic box of `half` half size standing on the ground at (x, z) */
const createBoxAsync = async (x: number, z: number, half: number) => {
  const id = await createPhysicsEntity(
    {
      colliders: { type: 'BOX', hx: half, hy: half, hz: half },
      body: { rigidType: 'DYNAMIC', translation: { x, y: half, z } },
    },
    { world }
  );
  return bodyOf(id);
};

/** Steps the world `count` times, the step clock along (from `from`) */
const stepWorld = (count: number, from = 0, each?: (step: number) => void) => {
  for (let i = 0; i < count; i++) {
    stepping.index = from + i;
    each?.(from + i);
    stepping.index = -1;
    facade.engAPI!.step();
  }
};

/** The figure's bodies at its rest pose in the rig's space */
const restPoses = (data: { rig: { parents: Int16Array; restTRS: Float32Array } }) => {
  const matrices = new Float32Array(data.rig.parents.length * 16);
  computeRigWorldMatrices(data.rig.parents, data.rig.restTRS, matrices);
  return getRagdollBodyPoses(plan, matrices);
};

/** Waits (microtasks) until a fallback start is waiting for its ragdoll's bodies */
const waitForPendingAsync = async (id: number) => {
  for (let i = 0; i < 20 && !getRagdollState(id, world)?.isActive; i++) await Promise.resolve();
  expect(getRagdollState(id, world)?.isActive).toBe(true);
};

const totalMass = () => plan.bodies.reduce((sum, body) => sum + body.mass, 0);

describe('startRagdollAsync: VISUAL', () => {
  test('starts the pool where the pose shows it, falling through a dynamic box onto the ground', async () => {
    await createGroundAsync();
    const box = await createBoxAsync(0, 0, 0.25);
    // Its twin, far off: what the box does settling on the ground alone
    const twin = await createBoxAsync(3, 3, 0.25);
    const { id } = makeInstance(new THREE.Vector3(0, 0.5, 0));
    expect(await createRagdollAsync(id, { mode: 'VISUAL', plan, world })).toBe(true);
    const push = { value: { x: 0, y: 0, z: 0.8 * totalMass() }, segment: undefined };
    expect(await startRagdollAsync(id, { mode: 'VISUAL', impulse: push, world })).toBe(true);
    const bodies = getRagdollBodies(id, world)!;
    const poses = restPoses(makeInstance().instance);
    bodies.forEach((b, i) => {
      const body = bodyOf(b.entityId);
      expect(body.isEnabledSync()).toBe(true);
      const { x, y, z } = body.translation();
      expect(x).toBeCloseTo(poses[i].position[0], 5);
      expect(y).toBeCloseTo(poses[i].position[1] + 0.5, 5);
      expect(z).toBeCloseTo(poses[i].position[2], 5);
      // No records and no root body: the push alone, the same velocity on each
      expect(body.linvel().z).toBeCloseTo(0.8, 4);
    });
    stepWorld(150);
    // The box moved as its twin did: a VISUAL ragdoll meets fixed bodies only
    // (to a float's rounding at the twin's place: the box alone drifts some µm as it settles)
    const { x, y, z } = twin.translation();
    const moved = box.translation();
    expect(Math.abs(moved.x - (x - 3)) + Math.abs(moved.z - (z - 3))).toBeLessThan(1e-5);
    expect(moved.y).toBe(y);
    const heights = bodies.map((b) => bodyOf(b.entityId).translation().y);
    // It fell through the box (its top at 0.5) onto the ground, not through it
    expect(Math.min(...heights)).toBeLessThan(0.3);
    expect(Math.min(...heights)).toBeGreaterThan(0);
    expect(getRagdollState(id, world)).toMatchObject({
      mode: 'VISUAL',
      isActive: true,
      // No frame posed it: the stage's weight eases with the frames
      weight: 0,
      bodyCount: plan.bodies.length,
    });
  });

  test('from SHOWN, each body moving as its bone did over the two records', async () => {
    const { id, instance, root } = makeInstance();
    await createRagdollAsync(id, { mode: 'VISUAL', plan, world });
    const runtime = getRagdollRuntime()!;
    const clock = getAnimationClock(world);
    const record = () => {
      root.updateMatrixWorld(true);
      computeRigWorldMatrices(instance.rig.parents, instance.pose, instance.worldMatrices);
      runtime.recordPose(instance, world);
    };
    record();
    // A 60th of a second later: moved 5 cm on x, turned 0.02 rad about y
    clock.time += 1 / 60;
    root.position.x = 0.05;
    root.rotation.y = 0.02;
    record();
    expect(await startRagdollAsync(id, { mode: 'VISUAL', world })).toBe(true);
    const bodies = getRagdollBodies(id, world)!;
    const pelvis = bodyOf(bodies[0].entityId);
    const omega = pelvis.angvel();
    expect(omega.y).toBeCloseTo(0.02 * 60, 3);
    expect(Math.abs(omega.x) + Math.abs(omega.z)).toBeLessThan(1e-4);
    // The body's own velocity: the root's move and the turn about the root's origin
    const p = pelvis.translation();
    const v = pelvis.linvel();
    expect(v.y).toBeCloseTo(0, 4);
    // About 3 m/s on x, less the turn's share at the pelvis' distance from the axis
    expect(v.x).toBeCloseTo(3 + 1.2 * p.z, 1);
  });

  test('stale records: no velocity', async () => {
    const { id, instance, root } = makeInstance();
    await createRagdollAsync(id, { mode: 'VISUAL', plan, world });
    const clock = getAnimationClock(world);
    const record = () => {
      root.updateMatrixWorld(true);
      getRagdollRuntime()!.recordPose(instance, world);
    };
    record();
    clock.time += 1 / 60;
    root.position.x = 0.05;
    record();
    clock.time += 1;
    expect(await startRagdollAsync(id, { mode: 'VISUAL', world })).toBe(true);
    for (const b of getRagdollBodies(id, world)!) {
      expect(bodyOf(b.entityId).linvel()).toEqual({ x: 0, y: 0, z: 0 });
    }
  });

  test('an impulse on one segment: only its body', async () => {
    const { id } = makeInstance();
    await createRagdollAsync(id, { mode: 'VISUAL', plan, world });
    const headIndex = plan.bodies.findIndex((body) => body.segment === 'HEAD');
    const impulse = { value: { x: plan.bodies[headIndex].mass * 2, y: 0, z: 0 }, segment: 'HEAD' };
    await startRagdollAsync(id, { mode: 'VISUAL', impulse: impulse as never, world });
    getRagdollBodies(id, world)!.forEach((b, i) => {
      expect(bodyOf(b.entityId).linvel().x).toBeCloseTo(i === headIndex ? 2 : 0, 4);
    });
    // Started again while going: it keeps going, the push applied
    expect(await startRagdollAsync(id, { mode: 'VISUAL', impulse: impulse as never, world })).toBe(
      true
    );
    const head = bodyOf(getRagdollBodies(id, world)![headIndex].entityId);
    expect(head.linvel().x).toBeCloseTo(4, 4);
  });

  test('without a pool: made, then started (a waiting start shows as active)', async () => {
    const { id } = makeInstance(new THREE.Vector3(1, 0, 0));
    const started = startRagdollAsync(id, { mode: 'VISUAL', plan, world });
    // The chunk's load and the create: the start waits for them
    await waitForPendingAsync(id);
    expect(getRagdollState(id, world)).toMatchObject({ isActive: true, bodyCount: 0 });
    expect(await started).toBe(true);
    for (const b of getRagdollBodies(id, world)!) {
      expect(bodyOf(b.entityId).isEnabledSync()).toBe(true);
    }
    expect(stepping.gates).toEqual([]);
  });
});

describe('startRagdollAsync: SIMULATED', () => {
  test('at a step from REFERENCE, placed by the root, pushing a box', async () => {
    await createGroundAsync();
    const box = await createBoxAsync(0.3, 0, 0.15);
    const { id, instance } = makeInstance(new THREE.Vector3(0, 0.3, 0), Math.PI / 2);
    expect(await createRagdollAsync(id, { mode: 'SIMULATED', plan, world })).toBe(true);
    stepping.index = 0;
    const started = startRagdollAsync(id, {
      mode: 'SIMULATED',
      from: 'REFERENCE',
      impulse: { value: { x: 1.5 * totalMass(), y: 0, z: 0 } },
      world,
    });
    stepping.index = -1;
    expect(await started).toBe(true);
    // The plan's posture, the pelvis at the rest pose's, turned and moved by the root
    const rest = getRagdollBodyPoses(plan, getRestWorldMatrices(instance.rig));
    const reference = getRagdollReferencePoses(plan, rest[0].position);
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    getRagdollBodies(id, world)!.forEach((b, i) => {
      const body = bodyOf(b.entityId);
      const [x, y, z] = reference[i].position;
      const place = new THREE.Vector3(x, y, z).applyQuaternion(turn).add({ x: 0, y: 0.3, z: 0 });
      const { x: bx, y: by, z: bz } = body.translation();
      expect(new THREE.Vector3(bx, by, bz).distanceTo(place)).toBeLessThan(1e-5);
      const [qx, qy, qz, qw] = reference[i].rotation;
      const rotation = turn.clone().multiply(new THREE.Quaternion(qx, qy, qz, qw));
      const { x: rx, y: ry, z: rz, w: rw } = body.rotation();
      expect(Math.abs(new THREE.Quaternion(rx, ry, rz, rw).dot(rotation))).toBeCloseTo(1, 5);
    });
    const boxStart = box.translation();
    stepWorld(120, 1);
    const moved = box.translation();
    expect(Math.hypot(moved.x - boxStart.x, moved.z - boxStart.z)).toBeGreaterThan(0.01);
    // The world's PGS iterations under 4: warned once per world
    expect(getPhysicsWorld()!.getNumInternalPgsIterationsSync()).toBeLessThan(4);
    expect(warned('internal PGS iteration')).toBe(true);
  });

  test('from the root body: its velocity and its turn about it', async () => {
    const groupId = createGroupEntity({ position: { x: 0, y: 2, z: 0 } }, { world });
    await createPhysicsEntity(
      {
        colliders: { type: 'BALL', radius: 0.1, collisionGroups: 0 },
        body: {
          rigidType: 'DYNAMIC',
          translation: { x: 0, y: 2, z: 0 },
          gravityScale: 0,
          linvel: { x: 1, y: 0, z: 0 },
          angvel: { x: 0, y: 2, z: 0 },
        },
        target: groupId,
      },
      { world }
    );
    const { id } = makeInstance(new THREE.Vector3(0, 2, 0), 0, groupId);
    await createRagdollAsync(id, { mode: 'SIMULATED', plan, world });
    stepping.index = 3;
    const started = startRagdollAsync(id, { mode: 'SIMULATED', from: 'REFERENCE', world });
    stepping.index = -1;
    expect(await started).toBe(true);
    const root = bodyOf(groupId).translation();
    for (const b of getRagdollBodies(id, world)!) {
      const body = bodyOf(b.entityId);
      const p = body.translation();
      const v = body.linvel();
      // v + ω × r, ω = 2 about y: (2 rz, 0, -2 rx)
      expect(v.x).toBeCloseTo(1 + 2 * (p.z - root.z), 4);
      expect(v.z).toBeCloseTo(-2 * (p.x - root.x), 4);
      expect(body.angvel().y).toBeCloseTo(2, 4);
    }
  });

  test('refused outside a step, from SHOWN, and with a clip not found', async () => {
    const { id } = makeInstance();
    await createRagdollAsync(id, { mode: 'SIMULATED', plan, world });
    expect(await startRagdollAsync(id, { mode: 'SIMULATED', from: 'REFERENCE', world })).toBe(
      false
    );
    expect(warned('inside an APP_PHYSICS_STEP system')).toBe(true);
    stepping.index = 0;
    const shown = { mode: 'SIMULATED', from: 'SHOWN', world } as never;
    expect(await startRagdollAsync(id, shown)).toBe(false);
    expect(warned("can't be from the SHOWN pose")).toBe(true);
    const clip = { clip: 'noSuchClip', time: 0 };
    expect(await startRagdollAsync(id, { mode: 'SIMULATED', from: clip, world })).toBe(false);
    expect(warned('not started: its clip was not found')).toBe(true);
    for (const b of getRagdollBodies(id, world)!) {
      expect(bodyOf(b.entityId).isEnabledSync()).toBe(false);
    }
  });

  test('without a pool: made behind a gate at the next step, then started', async () => {
    const { id } = makeInstance();
    stepping.index = 5;
    const started = startRagdollAsync(id, { mode: 'SIMULATED', from: 'REFERENCE', plan, world });
    stepping.index = -1;
    expect(stepping.gates).toEqual([6]);
    expect(stepping.released).toBe(0);
    expect(await started).toBe(true);
    expect(stepping.released).toBe(1);
    // Made between the steps, not warned as made outside a load
    expect(warned('outside a scene')).toBe(false);
    for (const b of getRagdollBodies(id, world)!) {
      expect(bodyOf(b.entityId).isEnabledSync()).toBe(true);
    }
  });

  test('a stop before the fallback is made drops its start (the gate released)', async () => {
    const { id } = makeInstance();
    stepping.index = 5;
    const started = startRagdollAsync(id, { mode: 'SIMULATED', from: 'REFERENCE', plan, world });
    await waitForPendingAsync(id);
    expect(stopRagdoll(id, { world })).toBe(true);
    stepping.index = -1;
    expect(await started).toBe(false);
    expect(stepping.released).toBe(1);
    expect(getRagdollState(id, world)).toMatchObject({ isActive: false, weight: 0 });
    for (const b of getRagdollBodies(id, world)!) {
      expect(bodyOf(b.entityId).isEnabledSync()).toBe(false);
    }
  });
});

describe('stopRagdoll', () => {
  test('disables the bodies where they lie, and the pool starts again', async () => {
    await createGroundAsync();
    const { id } = makeInstance(new THREE.Vector3(0, 0.2, 0));
    await createRagdollAsync(id, { mode: 'VISUAL', plan, world });
    await startRagdollAsync(id, { mode: 'VISUAL', world });
    stepWorld(30);
    const bodies = getRagdollBodies(id, world)!;
    const lying = bodies.map((b) => bodyOf(b.entityId).translation());
    expect(stopRagdoll(id, { world })).toBe(true);
    expect(getRagdollState(id, world)).toMatchObject({ isActive: false, weight: 0 });
    stepWorld(30);
    bodies.forEach((b, i) => {
      expect(bodyOf(b.entityId).isEnabledSync()).toBe(false);
      expect(bodyOf(b.entityId).translation()).toEqual(lying[i]);
    });
    expect(stopRagdoll(id, { world })).toBe(false);
    expect(await startRagdollAsync(id, { mode: 'VISUAL', world })).toBe(true);
    expect(bodyOf(bodies[0].entityId).isEnabledSync()).toBe(true);
  });

  test('a SIMULATED one only at a step', async () => {
    const { id } = makeInstance();
    await createRagdollAsync(id, { mode: 'SIMULATED', plan, world });
    stepping.index = 0;
    await startRagdollAsync(id, { mode: 'SIMULATED', from: 'REFERENCE', world });
    stepping.index = -1;
    expect(stopRagdoll(id, { world })).toBe(false);
    expect(warned('not stopped')).toBe(true);
    stepping.index = 1;
    expect(stopRagdoll(id, { world })).toBe(true);
  });

  test("a body's delete: the start deletes the ragdoll, warned", async () => {
    const { id } = makeInstance();
    await createRagdollAsync(id, { mode: 'VISUAL', plan, world });
    world.deleteEntity(getRagdollBodies(id, world)![3].entityId);
    expect(await startRagdollAsync(id, { mode: 'VISUAL', world })).toBe(false);
    expect(warned("the body of its ragdoll's HEAD was deleted")).toBe(true);
    expect(getRagdollBodies(id, world)).toBeUndefined();
  });
});

describe("SIMULATED's path", () => {
  /** A fall from REFERENCE at step 10 with a push, its bodies' states each step to 200 */
  const runAsync = async (framePattern: readonly number[]) => {
    world.clearWorld();
    await deletePhysicsWorld();
    await createPhysicsWorld();
    await createGroundAsync();
    await createBoxAsync(0.3, 0.1, 0.15);
    const { id } = makeInstance(new THREE.Vector3(0, 0.3, 0), 0.4);
    await createRagdollAsync(id, { mode: 'SIMULATED', plan, world });
    const states: number[] = [];
    let frame = 0;
    let stepsInFrame = 0;
    const out = new Float64Array(7);
    for (let step = 0; step < 200; step++) {
      stepping.index = step;
      if (step === 10) {
        void startRagdollAsync(id, {
          mode: 'SIMULATED',
          from: 'REFERENCE',
          impulse: { value: { x: 30, y: 10, z: 0 }, segment: 'CHEST' },
          world,
        });
      }
      stepping.index = -1;
      facade.engAPI!.step();
      for (const b of getRagdollBodies(id, world)!) {
        bodyOf(b.entityId).readPoseInto(out);
        states.push(...out);
      }
      // The frames between the steps: the animation system's frame code, which mustn't matter
      if (++stepsInFrame === framePattern[frame % framePattern.length]) {
        animationSystem(world, 1 / 60);
        stepsInFrame = 0;
        frame++;
        await Promise.resolve();
      }
    }
    return states;
  };

  test('the same each step with a step a frame, with uneven frames and on a second visit', async () => {
    const even = await runAsync([1]);
    const uneven = await runAsync([1, 3, 2]);
    const again = await runAsync([1]);
    // It fell: the pelvis 5 cm lower or more at the end than before its start
    const stepFloats = plan.bodies.length * 7;
    expect(even[10 * stepFloats + 1] - even[199 * stepFloats + 1]).toBeGreaterThan(0.05);
    expect(uneven).toEqual(even);
    expect(again).toEqual(even);
  });
});
