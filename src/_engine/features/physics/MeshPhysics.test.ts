import { beforeAll, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

// The logs are stand-ins
const fns = vi.hoisted(() => ({ lwarn: vi.fn(), lerror: vi.fn() }));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: fns.lwarn,
  lerror: fns.lerror,
}));

import { createGeometry } from '../../kernel/assets/Geometry';
import { initEnvironment, loadConfig } from '../../kernel/config/Config';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { runInPhysicsCreationScope } from '../../kernel/ecs/PhysicsTierAccess';
import { createMeshEntity, setMeshPhysicsHandler } from '../../kernel/mesh/Mesh';
import { createRootScene } from '../../kernel/scene/Scene';
import { deriveColliderDimensionsFromMesh } from './ColliderDimensions';
import { completeMeshCollider, spawnMeshPhysics } from './MeshPhysics';
import { settlePendingPhysicsEntities } from './PhysicsEntity';
import type { PhysicsObjectData } from './PhysicsSchema';
import { facade } from './PhysicsState';
import { createPhysicsWorld, initPhysics } from './PhysicsWorld';
import { getColliderAPIWithId, getRigidBodyAPIWithId } from './backends/rapier/EngineRapier';

const ONE = { x: 1, y: 1, z: 1 };

/** The warnings naming `text` (the debug env also warns about the tests' unregistered geometries) */
const warned = (text: string) =>
  fns.lwarn.mock.calls.filter(([message]) => String(message).includes(text));

describe('completeMeshCollider (p845 D2)', () => {
  test("measures a primitive's missing sizes from the geometry × scale, keeping a given one", () => {
    const box = new THREE.BoxGeometry(2, 1, 4);
    expect(completeMeshCollider({ type: 'BOX' }, box, { x: 2, y: 1, z: 1 })).toEqual({
      type: 'BOX',
      hx: 2,
      hy: 0.5,
      hz: 2,
    });
    expect(completeMeshCollider({ type: 'CUBOID', hy: 3 }, box, ONE)).toMatchObject({ hy: 3 });
    const sphere = completeMeshCollider({ type: 'BALL' }, new THREE.SphereGeometry(0.5), ONE);
    expect(sphere.type === 'BALL' && sphere.radius).toBeCloseTo(0.5);
    const cylinder = completeMeshCollider(
      { type: 'CYLINDER' },
      new THREE.CylinderGeometry(0.3, 0.3, 2),
      ONE
    );
    // The radius is the polygon's bounds'
    expect(cylinder.type === 'CYLINDER' && cylinder.halfHeight).toBe(1);
    expect(cylinder.type === 'CYLINDER' && cylinder.radius).toBeCloseTo(0.3, 2);
    // Rapier's capsule halfHeight is its straight part's, as three's capsule `height`
    const capsule = completeMeshCollider(
      { type: 'CAPSULE' },
      new THREE.CapsuleGeometry(0.5, 1),
      ONE
    );
    expect(capsule).toMatchObject({ halfHeight: 0.5, radius: 0.5 });
  });

  test("moves a primitive to an off-centre geometry's bounds, unless it has a translation", () => {
    const raised = new THREE.BoxGeometry(1, 2, 1).translate(0, 1, 0);
    expect(completeMeshCollider({ type: 'BOX' }, raised, { x: 1, y: 2, z: 1 })).toEqual({
      type: 'BOX',
      hx: 0.5,
      hy: 2,
      hz: 0.5,
      translation: { x: 0, y: 2, z: 0 },
    });
    const given = { x: 0, y: 0, z: 0 };
    expect(completeMeshCollider({ type: 'BOX', translation: given }, raised, ONE).translation).toBe(
      given
    );
    // A centred one gets none
    expect(completeMeshCollider({ type: 'BOX' }, new THREE.BoxGeometry(), ONE)).not.toHaveProperty(
      'translation'
    );
  });

  test("sizes a createGeometry primitive from its params, to the bit as code's collider", () => {
    // A 0.35 sphere's bounding sphere is 0.35000001489: one f32 step over Rapier's f32(0.35)
    const sphere = createGeometry({
      id: 'meshPhysicsBall',
      type: 'SPHERE',
      params: { radius: 0.35 },
    });
    const mesh = new THREE.Mesh(sphere);
    const fromCode = deriveColliderDimensionsFromMesh({ type: 'BALL' }, mesh);
    expect(fromCode).toEqual({ type: 'BALL', radius: 0.35 });
    expect(completeMeshCollider({ type: 'BALL' }, sphere, ONE)).toEqual(fromCode);
    // × the largest scale for a ball, as its bounds
    expect(completeMeshCollider({ type: 'BALL' }, sphere, { x: 1, y: 2, z: 1 })).toEqual({
      type: 'BALL',
      radius: 0.7,
    });
    // Not moved to the bounds' centre: five segments put it off the axis on x
    const cylinder = createGeometry({
      id: 'meshPhysicsOddCylinder',
      type: 'CYLINDER',
      params: { radiusTop: 0.3, radiusBottom: 0.3, height: 2, radialSegments: 5 },
    });
    expect(completeMeshCollider({ type: 'CYLINDER' }, cylinder, ONE)).toEqual({
      type: 'CYLINDER',
      halfHeight: 1,
      radius: 0.3,
    });
    // A size the params leave to three's default comes from the bounds
    const box = createGeometry({ id: 'meshPhysicsDefaultBox', type: 'BOX', params: { height: 3 } });
    expect(completeMeshCollider({ type: 'BOX' }, box, ONE)).toEqual({
      type: 'BOX',
      hx: 0.5,
      hy: 1.5,
      hz: 0.5,
    });
    // Another shape than the geometry's: its bounds
    const onBox = completeMeshCollider({ type: 'BALL' }, box, ONE);
    expect(onBox.type === 'BALL' && onBox.radius).toBeCloseTo(Math.hypot(0.5, 1.5, 0.5));
  });

  test("builds a TRIMESH's and a CONVEXHULL's arrays from the geometry × scale", () => {
    const plane = new THREE.PlaneGeometry(2, 2);
    const trimesh = completeMeshCollider({ type: 'TRIMESH' }, plane, { x: 3, y: 1, z: 1 });
    expect(trimesh.type === 'TRIMESH' && Array.from(trimesh.indices!)).toEqual(
      Array.from(plane.index!.array)
    );
    expect(trimesh.type === 'TRIMESH' && trimesh.vertices![0]).toBe(-3);
    const unindexed = completeMeshCollider({ type: 'TRIMESH' }, plane.toNonIndexed(), ONE);
    expect(unindexed.type === 'TRIMESH' && Array.from(unindexed.indices!)).toEqual([
      0, 1, 2, 3, 4, 5,
    ]);
    const hull = completeMeshCollider({ type: 'CONVEXHULL' }, plane, ONE);
    expect(hull.type === 'CONVEXHULL' && hull.vertices?.length).toBe(12);
  });
});

// The default world (createMeshEntity's), the root scene and a MAIN_THREAD physics world, once
let world: ECSWorld;
beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({ physics: { enabled: true, workerTarget: 'MAIN_THREAD' } });
  await initPhysics(true);
  await createPhysicsWorld();
});

const MAT = new THREE.MeshBasicNodeMaterial();
const DYNAMIC_BOX: PhysicsObjectData = {
  body: { rigidType: 'DYNAMIC' },
  colliders: [{ type: 'BOX', friction: 0.2 }],
};

describe("a mesh's physics (p845 D2)", () => {
  test('without the physics feature: warned once, no body', () => {
    setMeshPhysicsHandler(null);
    const ids = [0, 1].map(() =>
      createMeshEntity({ geo: new THREE.BoxGeometry(), mat: MAT, physics: DYNAMIC_BOX })
    );
    expect(warned('needs the physics feature')).toHaveLength(1);
    expect(ids.some((id) => world.hasComponent(id, ComponentType.TAG_IS_PHYSICS_OBJECT))).toBe(
      false
    );
  });

  test('makes the body before createMeshEntity returns, at the mesh, its sizes measured', async () => {
    setMeshPhysicsHandler(spawnMeshPhysics);
    const id = createMeshEntity({
      geo: new THREE.BoxGeometry(2, 1, 4),
      mat: MAT,
      position: { x: 3, y: 4, z: 5 },
      scale: { x: 2, y: 1, z: 1 },
      appId: 'meshPhysicsCrate',
      physics: DYNAMIC_BOX,
    });
    // MAIN_THREAD: the body and its colliders exist synchronously, so a scene load's settle
    // (physics' `entered`) waits for nothing more
    const body = world.getComponent(id, ComponentType.BODY_DYNAMIC_VISUAL);
    expect(body).toBeDefined();
    expect(getRigidBodyAPIWithId(body!.id)!.pos).toEqual({ x: 3, y: 4, z: 5 });
    const collider = getColliderAPIWithId(world.getComponent(id, ComponentType.COLLIDER)![0].id)!;
    expect(collider.frictionSync()).toBeCloseTo(0.2);
    expect(collider.halfExtentsSync()).toEqual({ x: 2, y: 0.5, z: 2 });
    await settlePendingPhysicsEntities();
    world.deleteEntity(id);
  });

  test("is made in a streaming cell's creation scope, taking its tier", () => {
    facade.tiersInstalled = true;
    try {
      const id = runInPhysicsCreationScope({ tier: 'DISABLED', holdPolicyMember: null }, () =>
        createMeshEntity({ geo: new THREE.BoxGeometry(), mat: MAT, physics: DYNAMIC_BOX })
      );
      expect(world.getComponent(id, ComponentType.PHYSICS_SIM_TIER)?.tier).toBe('DISABLED');
      world.deleteEntity(id);
    } finally {
      facade.tiersInstalled = false;
    }
  });

  test("a fixed body without one, the data's tier and world bounds options", () => {
    facade.tiersInstalled = true;
    try {
      const fixedId = createMeshEntity({
        geo: new THREE.BoxGeometry(),
        mat: MAT,
        physics: { colliders: [{ type: 'BOX' }] },
      });
      expect(world.hasComponent(fixedId, ComponentType.BODY_STATIC)).toBe(true);
      const tieredId = createMeshEntity({
        geo: new THREE.BoxGeometry(),
        mat: MAT,
        physics: {
          ...DYNAMIC_BOX,
          tier: { initial: 'STATIC' },
          worldBounds: { action: 'DISABLE' },
        },
      });
      expect(world.getComponent(tieredId, ComponentType.PHYSICS_SIM_TIER)?.tier).toBe('STATIC');
      expect(world.getComponent(tieredId, ComponentType.WORLD_BOUNDS)).toEqual({
        action: 'DISABLE',
      });
      world.deleteEntity(fixedId);
      world.deleteEntity(tieredId);
    } finally {
      facade.tiersInstalled = false;
    }
  });

  test('a persistent mesh gets no body (warned), a failed create is logged', async () => {
    const persistentId = createMeshEntity(
      { geo: new THREE.BoxGeometry(), mat: MAT, appId: 'kept', physics: DYNAMIC_BOX },
      { persistent: true }
    );
    expect(world.hasComponent(persistentId, ComponentType.TAG_IS_PHYSICS_OBJECT)).toBe(false);
    expect(warned('"kept" is persistent')).toHaveLength(1);
    world.deleteEntity(persistentId);

    // A geometry without positions gives a TRIMESH nothing to build: the backend refuses it
    const emptyId = createMeshEntity({
      geo: new THREE.BufferGeometry().setIndex([0, 1, 2]),
      mat: MAT,
      appId: 'broken',
      physics: { colliders: [{ type: 'TRIMESH', fromGeometry: true }] },
    });
    await settlePendingPhysicsEntities();
    const logged = fns.lerror.mock.calls.filter(([message]) =>
      String(message).includes('"broken"')
    );
    expect(logged).toHaveLength(1);
    world.deleteEntity(emptyId);
  });
});
