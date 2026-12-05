import { beforeAll, describe, expect, test, vi } from 'vitest';

// The error log is a stand-in
const fns = vi.hoisted(() => ({ lerror: vi.fn() }));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lerror: fns.lerror,
}));

import { initEnvironment, loadConfig } from '../../kernel/config/Config';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { SceneData } from '../../kernel/scene/Scene';
import { physicsSceneHooks } from './PhysicsFeature';
import { settlePendingPhysicsEntities } from './PhysicsEntity';
import { ScenePhysicsBodySchema } from './PhysicsSchema';
import { facade } from './PhysicsState';
import { createPhysicsWorld, initPhysics } from './PhysicsWorld';
import { getColliderAPIWithId, getRigidBodyAPIWithId } from './backends/rapier/EngineRapier';

// The default world and a MAIN_THREAD physics world, once
let world: ECSWorld;
beforeAll(async () => {
  world = new ECSWorld();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({ physics: { enabled: true, workerTarget: 'MAIN_THREAD' } });
  await initPhysics(true);
  await createPhysicsWorld();
});

/** A scene's data with `physicsBodies`, parsed as the gather does */
const sceneWith = (id: string, bodies: unknown[]): SceneData => ({
  id,
  sceneFile: `${id}.ts`,
  physicsBodies: bodies.map((body) => ScenePhysicsBodySchema.parse(body)),
});

/** The scene load's two steps physics takes part in: the chunk, then the bodies */
const loadAsync = async (sceneData: SceneData) => {
  await physicsSceneHooks.assetsLoaded!(sceneData);
  physicsSceneHooks.objectsCreated!(sceneData);
};

const WALL = {
  id: 'p845Wall',
  name: 'Invisible wall',
  position: { x: 1, y: 2, z: 3 },
  quaternion: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
  colliders: [{ type: 'BOX', hx: 5, hy: 1, hz: 0.1, friction: 0.1 }],
};
const TRIGGER = {
  id: 'p845Trigger',
  colliders: [
    {
      type: 'BALL',
      radius: 2,
      isSensor: true,
      collisionGroups: { memberships: [1], filter: [0] },
    },
  ],
};

describe("a scene's physicsBodies (p845 D3)", () => {
  test('are made in objectsCreated, synchronously, at their place, named, tagged SCENE_JSON', async () => {
    await loadAsync(sceneWith('p845Bodies', [WALL, TRIGGER]));
    const wallId = world.getEntityIdByAppId('p845Wall')!;
    const triggerId = world.getEntityIdByAppId('p845Trigger')!;
    // MAIN_THREAD: the bodies exist as the hook returns, so `entered`'s settle waits for nothing
    const wall = world.getComponent(wallId, ComponentType.BODY_STATIC)!;
    expect(getRigidBodyAPIWithId(wall.id)!.pos).toEqual({ x: 1, y: 2, z: 3 });
    const rot = getRigidBodyAPIWithId(wall.id)!.rot;
    expect([rot.y, rot.w].map((v) => v.toFixed(6))).toEqual(
      [Math.SQRT1_2, Math.SQRT1_2].map((v) => v.toFixed(6))
    );
    const wallCollider = getColliderAPIWithId(
      world.getComponent(wallId, ComponentType.COLLIDER)![0].id
    )!;
    expect(wallCollider.halfExtentsSync()).toEqual({ x: 5, y: 1, z: 0.1 });
    const triggerCollider = getColliderAPIWithId(
      world.getComponent(triggerId, ComponentType.COLLIDER)![0].id
    )!;
    expect(triggerCollider.isSensorSync()).toBe(true);
    // The data's group numbers, packed
    expect(triggerCollider.collisionGroupsSync()).toBe(0x0002_0001);
    expect(world.getComponent(wallId, ComponentType.DEBUG_DATA)).toMatchObject({
      name: 'Invisible wall',
      source: 'SCENE_JSON',
    });
    expect(world.getComponent(triggerId, ComponentType.DEBUG_DATA)?.name).toBe('p845Trigger');
    expect(world.hasComponent(wallId, ComponentType.OBJECT3D)).toBe(false);
    await settlePendingPhysicsEntities();
    world.deleteEntity(wallId);
    world.deleteEntity(triggerId);
  });

  test("give a dynamic body its tier, and skip an id an entity has (logged, the scene's id named)", async () => {
    const taken = world.createEntity({ appId: 'p845Taken' });
    facade.tiersInstalled = true;
    try {
      await loadAsync(
        sceneWith('p845Skips', [
          { id: 'p845Taken', colliders: TRIGGER.colliders },
          {
            id: 'p845Crate',
            position: { x: 0, y: 5, z: 0 },
            body: { rigidType: 'DYNAMIC' },
            colliders: [{ type: 'BOX', hx: 0.5, hy: 0.5, hz: 0.5 }],
            tier: { initial: 'STATIC' },
          },
        ])
      );
    } finally {
      facade.tiersInstalled = false;
    }
    expect(fns.lerror.mock.calls[0][0]).toBe(
      'The scene "p845Skips"\'s physics body "p845Taken" wasn\'t made: an entity with its app id exists already.'
    );
    expect(world.hasComponent(taken, ComponentType.TAG_IS_PHYSICS_OBJECT)).toBe(false);
    const crateId = world.getEntityIdByAppId('p845Crate')!;
    expect(world.getComponent(crateId, ComponentType.PHYSICS_SIM_TIER)?.tier).toBe('STATIC');
    await settlePendingPhysicsEntities();
    world.deleteEntity(crateId);
    world.deleteEntity(taken);
  });

  test('a scene without them, or with none, makes nothing', async () => {
    const before = [...world.getEntitiesWith(ComponentType.TAG_IS_PHYSICS_OBJECT)].length;
    await loadAsync({ id: 'p845None', sceneFile: 'p845None.ts' });
    await loadAsync({ id: 'p845Empty', sceneFile: 'p845Empty.ts', physicsBodies: [] });
    expect([...world.getEntitiesWith(ComponentType.TAG_IS_PHYSICS_OBJECT)].length).toBe(before);
  });
});
