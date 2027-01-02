import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

// The logs are stand-ins
const fns = vi.hoisted(() => ({ lwarn: vi.fn(), lerror: vi.fn() }));
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: fns.lwarn,
  lerror: fns.lerror,
}));
// The step clock: the tests step the world themselves, so they say when a call is inside a step
const stepping = vi.hoisted(() => ({ index: -1 }));
vi.mock(import('../../physics/PhysicsStepping'), async (importOriginal) => ({
  ...(await importOriginal()),
  getPhysicsSubStepIndex: () => stepping.index,
}));

import { initEnvironment, loadConfig, type AppConfig } from '../../../kernel/config/Config';
import { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { createFeatureHost } from '../../../kernel/init/Features';
import { setPresentationStepSource } from '../../../kernel/loop/PresentationClock';
import { createGroupEntity } from '../../../kernel/scene/Group';
import { createRootScene } from '../../../kernel/scene/Scene';
import {
  createDynamicCharacter,
  type DynamicCharacter,
} from '../../character/controllers/dynamic/DynamicCharacter';
import { createPhysicsEntity, installPhysicsEntities } from '../../physics/PhysicsEntity';
import { flushPhysicsEvents } from '../../physics/PhysicsMessaging';
import { facade, getPhysicsState } from '../../physics/PhysicsState';
import { createPhysicsWorld, initPhysics } from '../../physics/PhysicsWorld';
import { animation } from '../AnimationFeature';
import { animationSystem, setAnimationRuntime } from '../AnimationSystem';
import { defineAnimGraph, setAnimationGraphAsync } from '../graph/AnimGraphApi';
import {
  createGraphTestInstance,
  graphTestRuntime,
  registerGraphTestImport,
} from '../graph/AnimGraphTestRig';
import { computeRigWorldMatrices } from '../RigMatrices';
import {
  createRagdollAsync,
  deleteRagdoll,
  getRagdollBodies,
  startRagdollAsync,
  stopRagdoll,
} from './RagdollApi';
import { createRagdollPlan, type RagdollPlan } from './RagdollPlan';
import { getRagdollBodyPoses } from './RagdollPoses';
import { RAGDOLL_NUMBER } from './RagdollTypes';
import {
  makeRagdollTestFigure,
  makeRagdollTestImport,
  RAGDOLL_TEST_CLIPS,
  RAGDOLL_TEST_GET_UP_TRAVEL,
} from './RagdollTestFigure';

// p406 Phase 4 section 2 (H1, H3-H5's steps 1-3): a dynamic character whose visual is the ring
// figure on a small graph (its get-up slots the figure's clips), on real Rapier (MAIN_THREAD): the
// start's hand-off of the capsule, the side by facing, the capsule's place at the stop, and the
// stage holding the ragdoll's last pose in the world until the capsule shows at its place. The
// shown step clock is the test's own; physics' interpolation doesn't run (the bodies' poses are
// copied into their Object3Ds, as it would).

const IMPORT_ID = 'ragdollFigureClips';
const HEIGHT = 1.8;
const TRS = 10;
let world: ECSWorld;
let plan: RagdollPlan;
let stepsRun = 0;
/** The step the shown clock is at (null: no clock) */
let shown: number | null = null;
const characters: DynamicCharacter[] = [];

const GRAPH = defineAnimGraph({
  facts: {},
  layers: [
    {
      name: 'base',
      entry: 'stand',
      states: [
        { name: 'stand', motion: { slot: 'stand' } },
        { name: 'getUpFront', motion: { slot: 'getUpFront' } },
        { name: 'getUpBack', motion: { slot: 'getUpBack' } },
      ],
      transitions: [],
    },
  ],
});

beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({
    physics: { enabled: true, workerTarget: 'MAIN_THREAD', gravity: { x: 0, y: -9.81, z: 0 } },
  });
  await initPhysics(true);
  await createPhysicsWorld();
  const { ctx } = createFeatureHost({} as AppConfig);
  installPhysicsEntities(ctx, world);
  animation().install(ctx);
  setAnimationRuntime(graphTestRuntime);
  registerGraphTestImport(IMPORT_ID, makeRagdollTestImport(undefined, true));
  plan = createRagdollPlan(makeRagdollTestFigure()).plan!;
  setPresentationStepSource((_world, out) => {
    if (shown === null) return false;
    out[0] = shown;
    if (out.length > 1) out[1] = getPhysicsState().timestepRatio;
    return true;
  });
  await createPhysicsEntity(
    {
      colliders: { type: 'BOX', hx: 50, hy: 0.5, hz: 50, friction: 2 },
      body: { rigidType: 'FIXED', translation: { x: 0, y: -0.5, z: 0 } },
    },
    { world }
  );
});

afterAll(() => setPresentationStepSource(null));

beforeEach(() => {
  fns.lwarn.mockClear();
  shown = null;
  stepping.index = -1;
});

/** A character facing `yaw`, standing at x, z, its visual the figure on the graph; its skin frame a
 * stand-in skinned mesh the presentation places */
const makeCharacter = async (id: string, x: number, z: number, yaw: number, isGraph = true) => {
  const entityId = createGroupEntity(
    { appId: `${id}Visual`, position: { x, y: HEIGHT / 2, z }, rotation: { x: 0, y: yaw, z: 0 } },
    { world }
  );
  const { instance, root } = createGraphTestInstance(world, entityId, IMPORT_ID);
  const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry());
  root.add(mesh);
  const meshId = world.createEntity();
  world.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
  (instance as { skinFrame: THREE.Object3D }).skinFrame = mesh;
  (instance.meshEntityIds as number[]).push(meshId);
  const dc = await createDynamicCharacter({
    id,
    visual: root,
    config: { height: HEIGHT, radius: 0.3 },
  });
  characters.push(dc);
  if (isGraph) {
    const clips = {
      stand: RAGDOLL_TEST_CLIPS.stand,
      getUpFront: RAGDOLL_TEST_CLIPS.getUpFront,
      getUpBack: RAGDOLL_TEST_CLIPS.getUpBack,
    };
    const attached = await setAnimationGraphAsync(entityId, GRAPH, {
      clips,
      character: dc.character,
      world,
    });
    expect(attached).toBe(true);
  }
  await createRagdollAsync(entityId, { mode: 'VISUAL', plan, world });
  return { entityId, instance, root, mesh, dc };
};

/** Each character's capsule and each ragdoll's bodies into their Object3Ds (the interpolation's
 * stand-in) */
const syncObjects = () => {
  for (const { character } of characters) {
    if (!world.isAlive(character.entityId)) continue;
    const body = world.getRigidBody(character.entityId)!;
    const object = world.getComponent(character.entityId, ComponentType.OBJECT3D)!.value;
    const { x, y, z } = body.translation();
    const r = body.rotation();
    object.position.set(x, y, z);
    object.quaternion.set(r.x, r.y, r.z, r.w);
    for (const b of getRagdollBodies(character.entityId, world) ?? []) {
      const rb = world.getRigidBody(b.entityId)!;
      const bodyObject = world.getComponent(b.entityId, ComponentType.OBJECT3D)!.value;
      const t = rb.translation();
      const q = rb.rotation();
      bodyObject.position.set(t.x, t.y, t.z);
      bodyObject.quaternion.set(q.x, q.y, q.z, q.w);
    }
  }
};

/** A step as the MAIN_THREAD driver runs it (the events, the ticks, the step), `inStep` run first
 * as an APP_PHYSICS_STEP system at order 0 would be */
const step = (inStep?: () => void) => {
  stepping.index = stepsRun;
  inStep?.();
  flushPhysicsEvents();
  for (const dc of characters) {
    if (world.isAlive(dc.character.entityId)) {
      dc.controller.tick(getPhysicsState().timestepRatio, dc.intent, stepsRun);
    }
  }
  stepping.index = -1;
  stepsRun++;
  facade.engAPI!.step();
  syncObjects();
};

const steps = (count: number) => {
  for (let i = 0; i < count; i++) step();
};

/** A frame: the animation system poses the instances */
const frame = () => animationSystem(world, 1 / 60);

const bodyPosition = (entityId: number) => {
  const t = world.getRigidBody(entityId)!.translation();
  return new THREE.Vector3(t.x, t.y, t.z);
};

/** A direction's heading on the ground (0 along +z, positive toward +x) */
const headingOf = (x: number, z: number) => Math.atan2(x, z);

/** The angle between two headings, degrees */
const headingError = (a: number, b: number) =>
  (Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180) / Math.PI;

/** The clip's first frame by hand (the rest pose, the hips' translation and turn about x the
 * clip's keys): each body's pose in the rig's space */
const clipStartBodies = (height: number, degrees: number) => {
  const { rig } = makeRagdollTestFigure();
  const pose = Float32Array.from(rig.restTRS);
  const half = (degrees * Math.PI) / 360;
  pose.set([0, height, 0, Math.sin(half), 0, 0, Math.cos(half)], 1 * TRS);
  const matrices = new Float32Array(rig.parents.length * 16);
  computeRigWorldMatrices(rig.parents, pose, matrices);
  return getRagdollBodyPoses(plan, matrices);
};

const CHEST = () => plan.bodies.findIndex((body) => body.segment === 'CHEST');

/** The ragdoll's lowest capsule point (world y) */
const lowestPoint = (entityId: number) =>
  Math.min(
    ...getRagdollBodies(entityId, world)!.map((b, i) => {
      const rb = world.getRigidBody(b.entityId)!;
      const r = rb.rotation();
      const axis = new THREE.Vector3(0, plan.bodies[i].halfHeight, 0).applyQuaternion(
        new THREE.Quaternion(r.x, r.y, r.z, r.w)
      );
      return rb.translation().y - Math.abs(axis.y) - plan.bodies[i].radius;
    })
  );

describe('the hand-off', () => {
  test('a VISUAL start holds the capsule (HELD), still; a push on it going leaves the mode', async () => {
    const { entityId, dc } = await makeCharacter('held', 0, 0, 0);
    steps(30);
    frame();
    const before = bodyPosition(entityId);
    expect(await startRagdollAsync(entityId, { mode: 'VISUAL', world })).toBe(true);
    expect(dc.character.controlMode).toBe('HELD');
    for (let i = 0; i < 30; i++) step(() => (dc.intent.moveForward = 1));
    expect(bodyPosition(entityId).distanceTo(before)).toBeLessThan(1e-3);
    dc.character.controlMode = 'HELD';
    expect(
      await startRagdollAsync(entityId, {
        mode: 'VISUAL',
        impulse: { value: { x: 0, y: 0, z: 5 } },
        world,
      })
    ).toBe(true);
    expect(dc.character.controlMode).toBe('HELD');
    deleteRagdoll(entityId, world);
    // A delete gives the character back where it stands
    expect(dc.character.controlMode).toBe('CONTROLLED');
    expect(dc.character.controlPlace).toBeUndefined();
  });

  test('a SIMULATED start at a step takes the capsule out (DETACHED) in that step', async () => {
    const { entityId, dc } = await makeCharacter('detached', 5, 0, 0);
    await createRagdollAsync(entityId, { mode: 'SIMULATED', plan, world });
    steps(30);
    frame();
    let started: Promise<boolean> | null = null;
    step(() => {
      started = startRagdollAsync(entityId, { mode: 'SIMULATED', from: 'REFERENCE', world });
    });
    expect(await started!).toBe(true);
    expect(dc.character.controlMode).toBe('DETACHED');
    expect(world.getRigidBody(entityId)!.isEnabledSync()).toBe(false);
    deleteRagdoll(entityId, world);
  });

  test('handOff false leaves the character alone', async () => {
    const { entityId, dc } = await makeCharacter('standing', -5, 0, 0);
    steps(30);
    frame();
    expect(await startRagdollAsync(entityId, { mode: 'VISUAL', handOff: false, world })).toBe(true);
    expect(dc.character.controlMode).toBe('CONTROLLED');
    expect(stopRagdoll(entityId, { world })).toBe(true);
    expect(dc.character.controlPlace).toBeUndefined();
    deleteRagdoll(entityId, world);
  });

  test("a start that waits for its ragdoll holds the character at its call; stopped first, it's given back", async () => {
    const { entityId, instance, dc } = await makeCharacter('waiting', 0, 5, 0);
    deleteRagdoll(entityId, world);
    steps(30);
    frame();
    const started = startRagdollAsync(entityId, { mode: 'VISUAL', plan, world });
    expect(dc.character.controlMode).toBe('HELD');
    // Until its create is on its way (a microtask later) and waiting for its bodies
    for (let i = 0; i < 20 && !instance.ragdoll?.pendingStart; i++) await Promise.resolve();
    expect(stopRagdoll(entityId, { world })).toBe(true);
    expect(await started).toBe(false);
    expect(dc.character.controlMode).toBe('CONTROLLED');
    deleteRagdoll(entityId, world);
  });
});

describe("the stop's place", () => {
  /** Started on the get-up clip's first frame, then stopped at once: the place is the clip's own,
   * exactly (the capsule where it stood, moved along the clip's root path, facing as it did) */
  test.each([
    ['BACK', RAGDOLL_TEST_CLIPS.getUpBack, RAGDOLL_TEST_GET_UP_TRAVEL.getUpBack, 'VISUAL'],
    ['FRONT', RAGDOLL_TEST_CLIPS.getUpFront, RAGDOLL_TEST_GET_UP_TRAVEL.getUpFront, 'SIMULATED'],
  ] as const)(
    'on its %s: the side, the clip, the place and the yaw from its first frame',
    async (side, clip, travel, mode) => {
      const yaw = 0.7;
      const { entityId, instance, dc } = await makeCharacter(`lies${side}`, 10, 10, yaw);
      if (mode === 'SIMULATED') await createRagdollAsync(entityId, { mode, plan, world });
      steps(30);
      frame();
      const capsule = bodyPosition(entityId);
      const yawNow = dc.controller.state.charRotation;
      stepping.index = stepsRun;
      expect(
        await startRagdollAsync(entityId, { mode, from: { clip, time: 0 }, blendTime: 0, world })
      ).toBe(true);
      expect(stopRagdoll(entityId, { world })).toBe(true);
      stepping.index = -1;
      const ragdoll = instance.ragdoll!;
      expect(ragdoll.side).toBe(side);
      expect(ragdoll.phase).toBe('HANDING_BACK');
      expect(dc.character.controlMode).toBe('CONTROLLED');
      const place = dc.character.controlPlace!;
      // The clip's root path turned by the visual's yaw (the body's yaw and the mount's quarter)
      const turn = yawNow + Math.PI / 2;
      const [tx, tz] = travel;
      expect(place.position.x).toBeCloseTo(
        capsule.x + tx * Math.cos(turn) + tz * Math.sin(turn),
        4
      );
      expect(place.position.z).toBeCloseTo(
        capsule.z + tz * Math.cos(turn) - tx * Math.sin(turn),
        4
      );
      expect(place.yaw).toBeCloseTo(yawNow, 5);
      expect(place.position.y).toBeCloseTo(lowestPoint(entityId) + HEIGHT / 2 + 0.02, 5);
      deleteRagdoll(entityId, world);
    }
  );

  test('lying where it fell: the clip start pelvis on the ragdoll within 1 cm, the trunk within 1°', async () => {
    const { entityId, instance, dc } = await makeCharacter('fallen', -10, 10, -0.4);
    steps(30);
    frame();
    // Pushed over sideways and left to lie
    expect(
      await startRagdollAsync(entityId, {
        mode: 'VISUAL',
        impulse: { value: { x: 40, y: 0, z: -25 }, segment: 'CHEST' },
        world,
      })
    ).toBe(true);
    steps(180);
    frame();
    const pelvis = bodyPosition(getRagdollBodies(entityId, world)![0].entityId);
    const chest = bodyPosition(getRagdollBodies(entityId, world)![CHEST()].entityId);
    expect(stopRagdoll(entityId, { world })).toBe(true);
    const side = instance.ragdoll!.side!;
    const place = dc.character.controlPlace!;
    const [height, degrees] = side === 'BACK' ? [0.15, -90] : [0.2, 90];
    const start = clipStartBodies(height, degrees);
    const [tx, tz] = RAGDOLL_TEST_GET_UP_TRAVEL[side === 'BACK' ? 'getUpBack' : 'getUpFront'];
    // The visual's yaw: the place's and the mount's; its origin the clip's path back from the place
    const visualYaw = place.yaw + Math.PI / 2;
    const turn = (x: number, z: number) =>
      new THREE.Vector2(
        x * Math.cos(visualYaw) + z * Math.sin(visualYaw),
        z * Math.cos(visualYaw) - x * Math.sin(visualYaw)
      );
    const end = turn(tx, tz);
    const origin = new THREE.Vector2(place.position.x - end.x, place.position.z - end.y);
    const clipPelvis = turn(start[0].position[0], start[0].position[2]).add(origin);
    expect(Math.hypot(clipPelvis.x - pelvis.x, clipPelvis.y - pelvis.z)).toBeLessThan(0.01);
    const clipChest = turn(start[CHEST()].position[0], start[CHEST()].position[2]).add(origin);
    const clipTrunk = headingOf(clipChest.x - clipPelvis.x, clipChest.y - clipPelvis.y);
    const trunk = headingOf(chest.x - pelvis.x, chest.z - pelvis.z);
    expect(headingError(clipTrunk, trunk)).toBeLessThan(1);
    deleteRagdoll(entityId, world);
  });

  test('getUp false: under the pelvis along the trunk, the blend back at once', async () => {
    const { entityId, instance, dc } = await makeCharacter('noGetUp', 20, 0, 0);
    steps(30);
    frame();
    stepping.index = stepsRun;
    await startRagdollAsync(entityId, {
      mode: 'VISUAL',
      from: { clip: RAGDOLL_TEST_CLIPS.getUpBack, time: 0 },
      world,
    });
    const pelvis = bodyPosition(getRagdollBodies(entityId, world)![0].entityId);
    const chest = bodyPosition(getRagdollBodies(entityId, world)![CHEST()].entityId);
    expect(stopRagdoll(entityId, { getUp: false, world })).toBe(true);
    const ragdoll = instance.ragdoll!;
    expect(ragdoll.phase).toBe('POOLED');
    expect(ragdoll.side).toBeNull();
    expect(ragdoll.numbers[RAGDOLL_NUMBER.TARGET]).toBe(0);
    const place = dc.character.controlPlace!;
    expect(place.position.x).toBeCloseTo(pelvis.x, 5);
    expect(place.position.z).toBeCloseTo(pelvis.z, 5);
    // The visual's yaw is the trunk's heading, the body's a quarter less
    expect(
      headingError(place.yaw + Math.PI / 2, headingOf(chest.x - pelvis.x, chest.z - pelvis.z))
    ).toBeLessThan(1e-3);
    expect(fns.lwarn).not.toHaveBeenCalled();
    deleteRagdoll(entityId, world);
  });

  test('an instance whose graph plays no get-up: under the pelvis, warned once', async () => {
    const { entityId, instance, dc } = await makeCharacter('noClip', 20, 10, 0, false);
    steps(30);
    frame();
    for (let i = 0; i < 2; i++) {
      await startRagdollAsync(entityId, { mode: 'VISUAL', world });
      expect(stopRagdoll(entityId, { world })).toBe(true);
    }
    expect(instance.ragdoll!.phase).toBe('POOLED');
    const pelvis = bodyPosition(getRagdollBodies(entityId, world)![0].entityId);
    expect(dc.character.controlPlace!.position.x).toBeCloseTo(pelvis.x, 5);
    expect(fns.lwarn).toHaveBeenCalledTimes(1);
    expect(fns.lwarn.mock.calls[0][0]).toContain('getUpBack');
    deleteRagdoll(entityId, world);
  });
});

describe('the hand-back', () => {
  test('the meshes held where the ragdoll lay until the capsule shows at its place, then the blend back', async () => {
    const { entityId, instance, mesh, dc } = await makeCharacter('handBack', 0, -10, 1.1);
    steps(30);
    frame();
    stepping.index = stepsRun;
    await startRagdollAsync(entityId, {
      mode: 'VISUAL',
      from: { clip: RAGDOLL_TEST_CLIPS.getUpBack, time: 0 },
      blendTime: 0,
      world,
    });
    stepping.index = -1;
    frame();
    shown = stepsRun;
    expect(stopRagdoll(entityId, { world })).toBe(true);
    const ragdoll = instance.ragdoll!;
    const held = mesh.getWorldPosition(new THREE.Vector3());
    const heldRotation = mesh.getWorldQuaternion(new THREE.Quaternion());
    frame();
    expect(ragdoll.phase).toBe('HANDING_BACK');
    // The tick takes the place: the capsule moves and turns, the meshes stay
    step();
    const getUpStep = (dc.controller.internal as { isGettingUpStartStep: number })
      .isGettingUpStartStep;
    expect(getUpStep).toBe(stepsRun - 1);
    expect(dc.controller.state.locomotionState).toBe('GET_UP');
    const place = dc.character.controlPlace;
    expect(place).toBeUndefined();
    for (const at of [getUpStep - 1, getUpStep]) {
      shown = at;
      frame();
      expect(ragdoll.phase).toBe('HANDING_BACK');
      expect(ragdoll.numbers[RAGDOLL_NUMBER.WEIGHT]).toBe(1);
      expect(mesh.getWorldPosition(new THREE.Vector3()).distanceTo(held)).toBeLessThan(1e-5);
      const rotation = mesh.getWorldQuaternion(new THREE.Quaternion());
      expect(Math.abs(rotation.dot(heldRotation))).toBeGreaterThan(1 - 1e-9);
      // The body bones at the stop's pose
      for (const body of plan.bodies) {
        const o = body.bone * TRS;
        for (let k = 0; k < 7; k++) {
          expect(instance.pose[o + k]).toBeCloseTo(ragdoll.snapshot[o + k], 5);
        }
      }
    }
    // Shown at its place: the blend back from the stop's pose starts
    shown = getUpStep + 1;
    frame();
    expect(ragdoll.phase).toBe('POOLED');
    expect(ragdoll.character).toBeNull();
    expect(ragdoll.numbers[RAGDOLL_NUMBER.WEIGHT]).toBeLessThan(1);
    deleteRagdoll(entityId, world);
  });

  test('without a shown step clock the hand-over is at once after the tick took the place', async () => {
    const { entityId, instance } = await makeCharacter('noClock', 10, -10, 0);
    steps(30);
    frame();
    stepping.index = stepsRun;
    await startRagdollAsync(entityId, {
      mode: 'VISUAL',
      from: { clip: RAGDOLL_TEST_CLIPS.getUpFront, time: 0 },
      world,
    });
    stepping.index = -1;
    expect(stopRagdoll(entityId, { world })).toBe(true);
    const ragdoll = instance.ragdoll!;
    frame();
    // The place not taken yet: still held
    expect(ragdoll.phase).toBe('HANDING_BACK');
    step();
    frame();
    expect(ragdoll.phase).toBe('POOLED');
    deleteRagdoll(entityId, world);
  });
});
