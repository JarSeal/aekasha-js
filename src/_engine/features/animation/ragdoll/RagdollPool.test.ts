import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

// The logs are stand-ins
const fns = vi.hoisted(() => ({ lwarn: vi.fn(), lerror: vi.fn() }));
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: fns.lwarn,
  lerror: fns.lerror,
}));

import { initEnvironment, loadConfig, type AppConfig } from '../../../kernel/config/Config';
import { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { createFeatureHost } from '../../../kernel/init/Features';
import { createRootScene } from '../../../kernel/scene/Scene';
import { RAGDOLL_COLLISION_GROUPS } from '../../physics/InteractionGroups';
import { installPhysicsEntities, settlePendingPhysicsEntities } from '../../physics/PhysicsEntity';
import { facade } from '../../physics/PhysicsState';
import { createPhysicsWorld, initPhysics } from '../../physics/PhysicsWorld';
import { animation } from '../AnimationFeature';
import { setAnimationMount } from '../AnimationMount';
import { runAnimationSceneExit } from '../AnimationSystem';
import { createGraphTestInstance, registerGraphTestImport } from '../graph/AnimGraphTestRig';
import { computeRigWorldMatrices } from '../RigMatrices';
import { createRagdollAsync, deleteRagdoll, getRagdollBodies } from './RagdollApi';
import { createRagdollPlan, type RagdollPlan } from './RagdollPlan';
import { getRagdollBodyPoses } from './RagdollPoses';
import { makeRagdollTestFigure, makeRagdollTestImport } from './RagdollTestFigure';

// p406 Phase 3 section 1: an instance's ragdoll pooled, on real Rapier (MAIN_THREAD), on an
// instance of the ring figure's rig with the figure's plan.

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
});

/** An instance of the figure, its root at `position` and scaled by `scale` */
const makeInstance = (position = new THREE.Vector3(), scale = new THREE.Vector3(1, 1, 1)) => {
  const made = createGraphTestInstance(world, undefined, IMPORT_ID);
  made.root.position.copy(position);
  made.root.scale.copy(scale);
  made.root.updateMatrixWorld(true);
  return made;
};

const bodyOf = (entityId: number) => world.getRigidBody(entityId)!;
const colliderOf = (entityId: number) => world.getComponent(entityId, ComponentType.COLLIDER)![0];

/** The bodies' poses at the figure's rest, its root at `offset` and scaled by `scale` */
const restPoses = (data: { rig: { parents: Int16Array; restTRS: Float32Array } }) => {
  const matrices = new Float32Array(data.rig.parents.length * 16);
  computeRigWorldMatrices(data.rig.parents, data.rig.restTRS, matrices);
  return getRagdollBodyPoses(plan, matrices);
};

describe('createRagdollAsync (the pool)', () => {
  test('makes a body per segment and a joint per child, disabled, at the shown pose', async () => {
    const { id, instance } = makeInstance(new THREE.Vector3(3, 0, -2));
    expect(await createRagdollAsync(id, { mode: 'SIMULATED', plan, world })).toBe(true);
    const bodies = getRagdollBodies(id, world)!;
    expect(bodies.map((b) => b.segment)).toEqual(plan.bodies.map((b) => b.segment));
    expect(instance.ragdoll!.jointIds).toHaveLength(plan.joints.length);
    const poses = restPoses(instance);
    bodies.forEach((b, i) => {
      const body = bodyOf(b.entityId);
      expect(body.isEnabledSync()).toBe(false);
      expect(body.bodyTypeSync()).toBe(world.getRigidBody(b.entityId)!.bodyTypeSync());
      const { x, y, z } = body.translation();
      expect(x).toBeCloseTo(poses[i].position[0] + 3, 5);
      expect(y).toBeCloseTo(poses[i].position[1], 5);
      expect(z).toBeCloseTo(poses[i].position[2] - 2, 5);
      expect(body.massSync()).toBeCloseTo(plan.bodies[i].mass, 3);
      expect(colliderOf(b.entityId).collisionGroupsSync()).toBe(RAGDOLL_COLLISION_GROUPS);
      // SIMULATED: no visual group, in the probe
      expect(colliderOf(b.entityId).visualGroupSync()).toBeUndefined();
      expect(body.getUserDataSync().excludeFromProbe).toBeUndefined();
      // Its own entity with an Object3D (interpolated), managed by the instance
      expect(world.getComponent(b.entityId, ComponentType.OBJECT3D)).toBeDefined();
      expect(world.getComponent(b.entityId, ComponentType.MANAGED_BY)).toEqual({
        manager: 'RAGDOLL',
        ownerId: String(id),
        role: b.segment,
      });
    });
  });

  test('a VISUAL one: its own visual group on every collider, its bodies out of the probe', async () => {
    const a = makeInstance();
    const b = makeInstance(new THREE.Vector3(2, 0, 0));
    expect(await createRagdollAsync(a.id, { mode: 'VISUAL', plan, world })).toBe(true);
    expect(await createRagdollAsync(b.id, { mode: 'VISUAL', plan, world })).toBe(true);
    const groupA = a.instance.ragdoll!.visualGroup;
    const groupB = b.instance.ragdoll!.visualGroup;
    expect(groupA).toBeDefined();
    expect(groupB).not.toBe(groupA);
    for (const body of getRagdollBodies(a.id, world)!) {
      expect(colliderOf(body.entityId).visualGroupSync()).toBe(groupA);
      expect(bodyOf(body.entityId).getUserDataSync().excludeFromProbe).toBe(true);
    }
  });

  test('stays where it was made through the steps (disabled)', async () => {
    const { id } = makeInstance();
    await createRagdollAsync(id, { mode: 'SIMULATED', plan, world });
    const head = getRagdollBodies(id, world)!.find((b) => b.segment === 'HEAD')!;
    const before = bodyOf(head.entityId).translation();
    for (let i = 0; i < 60; i++) facade.engAPI!.step();
    expect(bodyOf(head.entityId).translation()).toEqual(before);
  });

  test("a load's settle waits for the joints and the disable, awaited or not", async () => {
    const { id, instance } = makeInstance();
    const created = createRagdollAsync(id, { mode: 'SIMULATED', plan, world });
    await settlePendingPhysicsEntities();
    expect(instance.ragdoll?.phase).toBe('POOLED');
    expect(await created).toBe(true);
  });

  test("a scaled instance's bodies: the plan's sizes and places × its scale, its masses kept", async () => {
    const { id, instance } = makeInstance(new THREE.Vector3(), new THREE.Vector3(2, 2, 2));
    await createRagdollAsync(id, { mode: 'SIMULATED', plan, world });
    expect(instance.ragdoll!.scale).toBeCloseTo(2, 6);
    const poses = restPoses(instance);
    getRagdollBodies(id, world)!.forEach((b, i) => {
      const body = bodyOf(b.entityId);
      expect(body.translation().y).toBeCloseTo(poses[i].position[1] * 2, 5);
      expect(body.massSync()).toBeCloseTo(plan.bodies[i].mass, 3);
    });
  });

  test("a mounted instance's scale: the mount's, before the evaluation writes it", async () => {
    // A character graph's attach sets the mount; the skin frame takes it at the next evaluation,
    // so a pool made in between reads the mount's scale from the presentation
    const { id, instance } = makeInstance(new THREE.Vector3(), new THREE.Vector3(2, 2, 2));
    expect(setAnimationMount(id, { scale: 0.8 }, world)).toBe(true);
    await createRagdollAsync(id, { mode: 'SIMULATED', plan, world });
    expect(instance.ragdoll!.scale).toBeCloseTo(1.6, 6);
  });

  test('the same call again is the same ragdoll; another mode makes it again', async () => {
    const { id, instance } = makeInstance();
    await createRagdollAsync(id, { mode: 'SIMULATED', plan, world });
    const first = instance.ragdoll!;
    expect(await createRagdollAsync(id, { mode: 'SIMULATED', plan, world })).toBe(true);
    expect(instance.ragdoll).toBe(first);
    const firstBodies = [...first.bodies];
    expect(await createRagdollAsync(id, { mode: 'VISUAL', plan, world })).toBe(true);
    expect(instance.ragdoll).not.toBe(first);
    expect(instance.ragdoll!.mode).toBe('VISUAL');
    for (const b of firstBodies) expect(world.isAlive(b.entityId)).toBe(false);
  });

  test('deleteRagdoll, the instance delete and a delete during the create take the bodies', async () => {
    const a = makeInstance();
    await createRagdollAsync(a.id, { mode: 'VISUAL', plan, world });
    const aBodies = [...getRagdollBodies(a.id, world)!];
    expect(deleteRagdoll(a.id, world)).toBe(true);
    expect(a.instance.ragdoll).toBeNull();
    for (const b of aBodies) expect(world.isAlive(b.entityId)).toBe(false);
    expect(deleteRagdoll(a.id, world)).toBe(false);

    const b = makeInstance();
    await createRagdollAsync(b.id, { mode: 'VISUAL', plan, world });
    const bBodies = [...getRagdollBodies(b.id, world)!];
    world.deleteEntity(b.id);
    for (const body of bBodies) expect(world.isAlive(body.entityId)).toBe(false);

    const c = makeInstance();
    const created = createRagdollAsync(c.id, { mode: 'VISUAL', plan, world });
    // Its bodies are being made: deleted, the create undoes them
    await Promise.resolve();
    const cBodies = [...(c.instance.ragdoll?.bodies ?? [])];
    deleteRagdoll(c.id, world);
    expect(await created).toBe(false);
    for (const body of cBodies) expect(world.isAlive(body.entityId)).toBe(false);
    expect(c.instance.ragdoll).toBeNull();
    expect(fns.lerror).not.toHaveBeenCalled();
  });

  test("a scene's exit drops the ragdolls' state", async () => {
    const { id, instance } = makeInstance();
    await createRagdollAsync(id, { mode: 'VISUAL', plan, world });
    const ragdoll = instance.ragdoll!;
    runAnimationSceneExit('aScene');
    expect(instance.ragdoll).toBeNull();
    expect(ragdoll.isDeleted).toBe(true);
  });

  test('refuses, warned: no instance, a simulated prop, no roles, a plan of another rig, uneven scale', async () => {
    expect(await createRagdollAsync(world.createEntity(), { mode: 'VISUAL', plan, world })).toBe(
      false
    );
    const prop = makeInstance();
    prop.instance.isSimulated = true;
    expect(await createRagdollAsync(prop.id, { mode: 'VISUAL', plan, world })).toBe(false);
    // No plan given, and no scene lists the figure's rig
    const bare = makeInstance();
    expect(await createRagdollAsync(bare.id, { mode: 'VISUAL', world })).toBe(false);
    const wrong = {
      ...plan,
      bodies: plan.bodies.map((b) => ({ ...b, bone: b.bone + 100 })),
    };
    expect(await createRagdollAsync(bare.id, { mode: 'VISUAL', plan: wrong, world })).toBe(false);
    const stretched = makeInstance(new THREE.Vector3(), new THREE.Vector3(1, 2, 1));
    expect(await createRagdollAsync(stretched.id, { mode: 'VISUAL', plan, world })).toBe(false);
    const warnings = fns.lwarn.mock.calls.map((call) => String(call[0]));
    expect(warnings).toEqual([
      expect.stringContaining("isn't an animated instance"),
      expect.stringContaining('kinematic bodies'),
      expect.stringContaining("has to list the import's rig"),
      expect.stringContaining("bones aren't the instance's rig's"),
      expect.stringContaining("isn't uniform"),
    ]);
    expect(bare.instance.ragdoll ?? null).toBeNull();
  });
});
