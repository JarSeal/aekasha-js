import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

// The error log is a stand-in
const fns = vi.hoisted(() => ({ lerror: vi.fn() }));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lerror: fns.lerror,
}));

import { initEnvironment, loadConfig } from '../../kernel/config/Config';
import { ECSWorld } from '../../kernel/ecs/ECS';
import type { SceneData } from '../../kernel/scene/Scene';
import { physicsSceneHooks } from './PhysicsFeature';
import { deleteAllPhysicsEntities, getPhysicsEntityBody } from './PhysicsEntity';
import { setJointCreatedListener } from './PhysicsJoints';
import { setMultibodyJointCreatedListener } from './PhysicsMultibodyJoints';
import { joints, multibodyJoints } from './PhysicsRegistry';
import { ScenePhysicsBodySchema, SceneJointSchema } from './PhysicsSchema';
import { isPhysicsSteppingHeld } from './PhysicsStepping';
import { createPhysicsWorld, initPhysics, resetPhysicsWorld } from './PhysicsWorld';
import { toSceneJointParams } from './ScenePhysicsJoints';
import { JointAxesMask } from './types/PhysicsJointTypes';

// The default world and a MAIN_THREAD physics world, once
let world: ECSWorld;
beforeAll(async () => {
  world = new ECSWorld();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({ physics: { enabled: true, workerTarget: 'MAIN_THREAD' } });
  await initPhysics(true);
  await createPhysicsWorld();
});

afterEach(async () => {
  deleteAllPhysicsEntities(world);
  await resetPhysicsWorld();
  fns.lerror.mockClear();
});

/** A scene's data with `physicsBodies` and `joints`, parsed as the gather does */
const sceneWith = (
  id: string,
  bodies: unknown[],
  sceneJoints: unknown[],
  fields: Partial<SceneData> = {}
): SceneData => ({
  id,
  sceneFile: `${id}.ts`,
  physicsBodies: bodies.map((body) => ScenePhysicsBodySchema.parse(body)),
  joints: sceneJoints.map((joint) => SceneJointSchema.parse(joint)),
  ...fields,
});

/** The scene load's steps physics takes part in, from the hold to the release */
const loadAsync = async (sceneData: SceneData) => {
  physicsSceneHooks.loadStart!();
  await physicsSceneHooks.assetsLoaded!(sceneData);
  physicsSceneHooks.objectsCreated!(sceneData);
  await physicsSceneHooks.entered!();
  physicsSceneHooks.loadSettled!();
};

const LINK = [{ type: 'BOX', hx: 0.5, hy: 0.1, hz: 0.1 }];
/** A fixed anchor and two links to its right */
const CHAIN = [
  { id: 'p845Anchor', position: { x: 0, y: 8, z: 0 }, colliders: LINK },
  {
    id: 'p845Link1',
    position: { x: 1.2, y: 8, z: 0 },
    body: { rigidType: 'DYNAMIC' },
    colliders: LINK,
  },
  {
    id: 'p845Link2',
    position: { x: 2.4, y: 8, z: 0 },
    body: { rigidType: 'DYNAMIC' },
    colliders: LINK,
  },
];
const ENDS = { anchor1: { x: 0.6, y: 0, z: 0 }, anchor2: { x: -0.6, y: 0, z: 0 } };
const Z = { x: 0, y: 0, z: 1 };
/** The anchor to the first link on an impulse hinge, the first link to the second on a multibody one */
const CHAIN_JOINTS = [
  {
    id: 'hinge',
    kind: 'IMPULSE',
    type: 'REVOLUTE',
    body1: 'p845Anchor',
    body2: 'p845Link1',
    ...ENDS,
    axis: Z,
    contactsEnabled: false,
    limits: { min: -1, max: 1 },
    motor: { targetVel: 2, damping: 10 },
  },
  { kind: 'MULTIBODY', type: 'REVOLUTE', body1: 'p845Link1', body2: 'p845Link2', ...ENDS, axis: Z },
];

const bodyIdOf = (appId: string) =>
  getPhysicsEntityBody(world, world.getEntityIdByAppId(appId)!)!.id;

describe("a scene's joints (p845 D4)", () => {
  test('join a chain of three bodies in entered, made before stepping is released', async () => {
    const heldAtCreate: boolean[] = [];
    setJointCreatedListener(() => heldAtCreate.push(isPhysicsSteppingHeld()));
    setMultibodyJointCreatedListener(() => heldAtCreate.push(isPhysicsSteppingHeld()));
    try {
      await loadAsync(sceneWith('p845Chain', CHAIN, CHAIN_JOINTS));
    } finally {
      setJointCreatedListener(null);
      setMultibodyJointCreatedListener(null);
    }
    expect(heldAtCreate).toEqual([true, true]);
    expect(isPhysicsSteppingHeld()).toBe(false);
    expect(fns.lerror).not.toHaveBeenCalled();

    const [hinge] = [...joints.values()];
    expect([hinge.body1IdSync(), hinge.body2IdSync()]).toEqual([
      bodyIdOf('p845Anchor'),
      bodyIdOf('p845Link1'),
    ]);
    expect(hinge.anchor1Sync().x).toBeCloseTo(ENDS.anchor1.x, 6); // Rapier's f32
    // Set after the create
    expect(hinge.contactsEnabledSync()).toBe(false);
    expect(hinge.limitsEnabledSync()).toBe(true);
    const [link] = [...multibodyJoints.values()];
    expect([link.body1IdSync(), link.body2IdSync()]).toEqual([
      bodyIdOf('p845Link1'),
      bodyIdOf('p845Link2'),
    ]);
    expect(link.contactsEnabledSync()).toBe(true);
  });

  test('log and skip a missing app id, a body-less entity and a refused create; make the rest', async () => {
    world.createEntity({ appId: 'p845NoBody' });
    await loadAsync(
      sceneWith('p845Skips', CHAIN, [
        { kind: 'IMPULSE', type: 'SPHERICAL', body1: 'p845Link2', body2: 'p845Nope' },
        {
          id: 'bodiless',
          kind: 'IMPULSE',
          type: 'ROPE',
          body1: 'p845NoBody',
          body2: 'p845X',
          length: 1,
        },
        // A multibody's child must be DYNAMIC: the backend refuses it
        {
          id: 'refused',
          kind: 'MULTIBODY',
          type: 'FIXED',
          body1: 'p845Link1',
          body2: 'p845Anchor',
        },
        CHAIN_JOINTS[0],
      ])
    );
    expect(fns.lerror.mock.calls.map((call) => call[0])).toEqual([
      'The scene "p845Skips"\'s IMPULSE joint 0 (p845Link2 – p845Nope) wasn\'t made: no entity has the app id "p845Nope".',
      'The scene "p845Skips"\'s IMPULSE joint "bodiless" (p845NoBody – p845X) wasn\'t made: the entity "p845NoBody" has no physics body, and no entity has the app id "p845X".',
      'The scene "p845Skips"\'s MULTIBODY joint "refused" (p845Link1 – p845Anchor) couldn\'t be made.',
    ]);
    expect(joints.size).toBe(1);
    expect(multibodyJoints.size).toBe(0);
    expect(isPhysicsSteppingHeld()).toBe(false);
    world.deleteEntity(world.getEntityIdByAppId('p845NoBody')!);
  });

  test("a streaming scene's are skipped with an error", async () => {
    await loadAsync(
      sceneWith('p845Streamed', CHAIN, CHAIN_JOINTS, { streaming: { cellSize: 64 } })
    );
    expect(fns.lerror.mock.calls.map((call) => call[0])).toEqual([
      "The scene \"p845Streamed\"'s joints weren't made: a streaming scene can't have joints in its JSON (a joint between two cells would outlive the first one unloaded).",
    ]);
    expect(joints.size + multibodyJoints.size).toBe(0);
  });

  test("a failed load's joints aren't made by the next load", async () => {
    const failed = sceneWith('p845Failed', CHAIN, CHAIN_JOINTS);
    physicsSceneHooks.loadStart!();
    await physicsSceneHooks.assetsLoaded!(failed);
    physicsSceneHooks.objectsCreated!(failed);
    physicsSceneHooks.loadSettled!(); // no `entered`
    deleteAllPhysicsEntities(world);
    await resetPhysicsWorld();
    await loadAsync({ id: 'p845Next', sceneFile: 'p845Next.ts' });
    expect(joints.size + multibodyJoints.size).toBe(0);
    expect(fns.lerror).not.toHaveBeenCalled();
  });
});

describe('toSceneJointParams', () => {
  test("fills the anchors and a FIXED joint's frames, copying the data", () => {
    const def = SceneJointSchema.parse({
      kind: 'IMPULSE',
      type: 'FIXED',
      body1: 'a',
      body2: 'b',
      anchor2: { x: 1, y: 2, z: 3 },
      userData: { door: true },
    });
    const params = toSceneJointParams(def, 4, 5);
    expect(params).toEqual({
      type: 'FIXED',
      body1Id: 4,
      body2Id: 5,
      anchor1: { x: 0, y: 0, z: 0 },
      anchor2: { x: 1, y: 2, z: 3 },
      frame1: { x: 0, y: 0, z: 0, w: 1 },
      frame2: { x: 0, y: 0, z: 0, w: 1 },
      userData: { door: true },
    });
    expect(params.anchor2).not.toBe(def.anchor2);
    expect(params.userData).not.toBe(def.userData);
  });

  test("turns a GENERIC joint's axis names into JointAxesMask's bits, and keeps its bits", () => {
    const generic = (axesMask: unknown) =>
      toSceneJointParams(
        SceneJointSchema.parse({
          kind: 'IMPULSE',
          type: 'GENERIC',
          body1: 'a',
          body2: 'b',
          axis: { x: 1, y: 0, z: 0 },
          axesMask,
        }),
        0,
        1
      );
    expect(generic(['LinX', 'AngY'])).toMatchObject({
      axesMask: JointAxesMask.LinX | JointAxesMask.AngY,
    });
    expect(generic(7)).toMatchObject({ axesMask: 7 });
  });
});
