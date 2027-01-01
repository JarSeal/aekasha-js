import { describe, expect, it } from 'vitest';
import { createMeshAssetSchema } from '../../schemas/MeshSchema';
import { createSceneAssetSchema } from '../../schemas/SceneSchema';
import {
  PhysicsBodyDataSchema,
  PhysicsColliderDataSchema,
  PhysicsObjectDataSchema,
  physicsSchemaPart,
  SceneJointSchema,
  ScenePhysicsBodySchema,
  SceneWorldBoundsSchema,
} from './PhysicsSchema';

describe('SceneWorldBoundsSchema (p102 Phase 4)', () => {
  it('takes a kill height, a full box and an action', () => {
    expect(SceneWorldBoundsSchema.parse({ min: { y: -50 } })).toEqual({ min: { y: -50 } });
    const box = { min: { x: -10, y: -5, z: -10 }, max: { x: 10, y: 20, z: 10 }, action: 'DISABLE' };
    expect(SceneWorldBoundsSchema.parse(box)).toEqual(box);
    expect(SceneWorldBoundsSchema.parse({})).toEqual({});
  });

  it("refuses 'CALLBACK' (a callback is code), unknown keys and a min not below its max", () => {
    expect(SceneWorldBoundsSchema.safeParse({ action: 'CALLBACK' }).success).toBe(false);
    expect(SceneWorldBoundsSchema.safeParse({ min: { w: 1 } }).success).toBe(false);
    expect(SceneWorldBoundsSchema.safeParse({ ignore: true }).success).toBe(false);
    const flat = SceneWorldBoundsSchema.safeParse({ min: { y: 5 }, max: { y: 5 } });
    expect(flat.success).toBe(false);
    expect(flat.error?.issues[0].path).toEqual(['max', 'y']);
    // Another axis's max alone is fine
    expect(SceneWorldBoundsSchema.safeParse({ min: { y: 5 }, max: { x: 0 } }).success).toBe(true);
  });

  it('is a scene field, null included', () => {
    const SceneSchema = createSceneAssetSchema([physicsSchemaPart]);
    const scene = { id: 'a', sceneFile: 'a.ts' };
    expect(SceneSchema.parse({ ...scene, worldBounds: null }).worldBounds).toBeNull();
    expect(SceneSchema.parse({ ...scene, worldBounds: { min: { y: -1 } } }).worldBounds).toEqual({
      min: { y: -1 },
    });
    expect(SceneSchema.parse(scene).worldBounds).toBeUndefined();
  });
});

describe('physics objects as data (p845 D1-D4)', () => {
  const box = { type: 'BOX' as const };

  it('takes each collider shape, its sizes optional on a mesh', () => {
    const shapes = [
      { type: 'BOX', hx: 1, hy: 0.5, hz: 2, borderRadius: 0.05 },
      { type: 'CUBOID' },
      { type: 'BALL', radius: 0.4 },
      { type: 'SPHERE' },
      { type: 'CAPSULE', halfHeight: 0.5, radius: 0.3 },
      { type: 'CONE' },
      { type: 'CYLINDER', halfHeight: 1, radius: 1, borderRadius: 0.1 },
      { type: 'TRIMESH', fromGeometry: true },
      { type: 'CONVEXHULL', fromGeometry: true },
    ];
    for (const shape of shapes) {
      expect(PhysicsColliderDataSchema.safeParse(shape).success, shape.type).toBe(true);
    }
    const material = {
      type: 'BALL',
      friction: 0.2,
      frictionCombineRule: 'MIN',
      restitution: 0.8,
      restitutionCombineRule: 'MAX',
      density: 2,
      isSensor: true,
      enableCollisionActiveEvents: true,
      translation: { x: 0, y: 1, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      userData: { kind: 'ball' },
    };
    expect(PhysicsColliderDataSchema.parse(material)).toEqual(material);
  });

  it('refuses the shapes that are code, arrays, callbacks and a size on the wrong shape', () => {
    const refused = [
      { type: 'TRIANGLE', a: { x: 0, y: 0, z: 0 } },
      { type: 'HEIGHTFIELD', nrows: 2 },
      { type: 'TRIMESH' },
      { type: 'TRIMESH', fromGeometry: false },
      { type: 'TRIMESH', fromGeometry: true, vertices: [0, 0, 0] },
      { type: 'BALL', hx: 1 },
      { type: 'BOX', hx: 0 },
      { type: 'BOX', hx: -1 },
      { type: 'BOX', collisionEventFn: 'x' },
      { type: 'BOX', parentId: 3 },
    ];
    for (const shape of refused) {
      expect(PhysicsColliderDataSchema.safeParse(shape).success, JSON.stringify(shape)).toBe(false);
    }
  });

  it("takes a collider's collision and solver groups as group numbers or packed (p845 D5)", () => {
    const taken = [
      { memberships: [0, 15], filter: [1] },
      { memberships: [], filter: [] },
      0,
      0x0001_0002,
      0xffff_ffff,
    ];
    for (const groups of taken) {
      const collider = { type: 'BALL', collisionGroups: groups, solverGroups: groups };
      expect(PhysicsColliderDataSchema.parse(collider), JSON.stringify(groups)).toEqual(collider);
    }
    const refused = [
      { memberships: [16], filter: [] },
      { memberships: [], filter: [-1] },
      { memberships: [1.5], filter: [] },
      { memberships: [1] },
      { memberships: [1], filter: [1], extra: true },
      -1,
      0x1_0000_0000,
      0.5,
      '0x00010002',
    ];
    for (const groups of refused) {
      for (const key of ['collisionGroups', 'solverGroups']) {
        expect(
          PhysicsColliderDataSchema.safeParse({ type: 'BOX', [key]: groups }).success,
          `${key}: ${JSON.stringify(groups)}`
        ).toBe(false);
      }
    }
  });

  it("takes a body's state, without its pose, forces or impulses", () => {
    const body = {
      rigidType: 'DYNAMIC',
      linvel: { x: 1, y: 0, z: 0 },
      gravityScale: 0.5,
      additionalMass: 2,
      lockRotations: { x: true, y: false, z: true },
      linearDamping: 0.1,
      dominance: -5,
      ccdEnabled: true,
    };
    expect(PhysicsBodyDataSchema.parse(body)).toEqual(body);
    for (const field of ['translation', 'rotation', 'force', 'impulse', 'torqueImpulse']) {
      const value = field === 'rotation' ? { x: 0, y: 0, z: 0, w: 1 } : { x: 0, y: 1, z: 0 };
      expect(PhysicsBodyDataSchema.safeParse({ ...body, [field]: value }).success, field).toBe(
        false
      );
    }
    expect(PhysicsBodyDataSchema.safeParse({}).success).toBe(false);
    expect(PhysicsBodyDataSchema.safeParse({ rigidType: 'KINEMATIC' }).success).toBe(false);
    expect(PhysicsBodyDataSchema.safeParse({ rigidType: 'FIXED', dominance: 128 }).success).toBe(
      false
    );
  });

  it("takes a dynamic body's tier and world bounds action, and refuses them on another", () => {
    const dynamic = {
      body: { rigidType: 'DYNAMIC' },
      colliders: [box],
      tier: { initial: 'STATIC', policy: true },
      worldBounds: { action: 'DISABLE' },
    };
    expect(PhysicsObjectDataSchema.parse(dynamic)).toEqual(dynamic);
    const fixed = PhysicsObjectDataSchema.safeParse({ ...dynamic, body: { rigidType: 'FIXED' } });
    expect(fixed.error?.issues.map(({ path }) => path)).toEqual([['tier'], ['worldBounds']]);
    // No body is a fixed one
    expect(PhysicsObjectDataSchema.safeParse({ colliders: [box], tier: {} }).success).toBe(false);
    expect(
      PhysicsObjectDataSchema.safeParse({ ...dynamic, worldBounds: { action: 'CALLBACK' } }).success
    ).toBe(false);
    expect(PhysicsObjectDataSchema.safeParse({ colliders: [] }).success).toBe(false);
  });

  it("is a mesh's physics, inline in a scene too", () => {
    const MeshSchema = createMeshAssetSchema([physicsSchemaPart]);
    const physics = { body: { rigidType: 'DYNAMIC' }, colliders: [{ type: 'BALL' }] };
    const props = { geo: 'ball', mat: 'ball', physics };
    expect(MeshSchema.parse({ props }).props.physics).toEqual(physics);
    const SceneSchema = createSceneAssetSchema([physicsSchemaPart]);
    const scene = SceneSchema.parse({ id: 'a', sceneFile: 'a.ts', meshes: [{ props }] });
    expect(scene.meshes?.[0]).toEqual({ props });
  });

  it("takes a scene's physics bodies with their sizes, each id once", () => {
    const SceneSchema = createSceneAssetSchema([physicsSchemaPart]);
    const wall = {
      id: 'wall',
      position: { x: 0, y: 1, z: 5 },
      rotation: { x: 0, y: Math.PI / 2, z: 0 },
      colliders: [{ type: 'BOX', hx: 5, hy: 1, hz: 0.1 }],
    };
    const trigger = {
      id: 'trigger',
      name: 'Goal',
      body: { rigidType: 'FIXED' },
      colliders: [{ type: 'BALL', radius: 2, isSensor: true }],
    };
    const scene = { id: 'a', sceneFile: 'a.ts', physicsBodies: [wall, trigger] };
    expect(SceneSchema.parse(scene).physicsBodies).toEqual([wall, trigger]);

    const twice = SceneSchema.safeParse({ ...scene, physicsBodies: [wall, wall] });
    expect(twice.error?.issues[0].path).toEqual(['physicsBodies', 1, 'id']);
    const sizeless = ScenePhysicsBodySchema.safeParse({
      id: 'b',
      colliders: [{ type: 'CAPSULE', radius: 1 }],
    });
    expect(sizeless.error?.issues[0].message).toContain('needs its halfHeight');
    const fromGeometry = ScenePhysicsBodySchema.safeParse({
      id: 'b',
      colliders: [{ type: 'TRIMESH', fromGeometry: true }],
    });
    expect(fromGeometry.error?.issues[0].path).toEqual(['colliders', 0, 'type']);
    expect(ScenePhysicsBodySchema.safeParse({ colliders: [box] }).success).toBe(false);
  });

  it("takes a scene's joints of either kind, and refuses what a multibody can't be", () => {
    const SceneSchema = createSceneAssetSchema([physicsSchemaPart]);
    const axis = { x: 0, y: 1, z: 0 };
    const joints = [
      { kind: 'IMPULSE', type: 'FIXED', body1: 'a', body2: 'b' },
      {
        kind: 'IMPULSE',
        type: 'REVOLUTE',
        body1: 'frame',
        body2: 'door',
        anchor2: { x: -0.5, y: 0, z: 0 },
        axis,
        limits: { min: -1.5, max: 1.5 },
        motor: { targetVel: 0, damping: 2 },
      },
      { kind: 'IMPULSE', type: 'ROPE', body1: 'a', body2: 'b', length: 3 },
      {
        kind: 'IMPULSE',
        type: 'SPRING',
        body1: 'a',
        body2: 'b',
        restLength: 1,
        stiffness: 10,
        damping: 1,
      },
      {
        kind: 'IMPULSE',
        type: 'GENERIC',
        body1: 'a',
        body2: 'b',
        axis,
        axesMask: ['LinX', 'AngY'],
      },
      { kind: 'IMPULSE', type: 'GENERIC', body1: 'a', body2: 'b', axis, axesMask: 9 },
      { kind: 'MULTIBODY', type: 'SPHERICAL', body1: 'a', body2: 'b' },
      { kind: 'MULTIBODY', type: 'PRISMATIC', body1: 'a', body2: 'b', axis },
      // p406 Phase 1: a revolute's frames, a spherical's and a generic's per-axis settings
      {
        kind: 'IMPULSE',
        type: 'REVOLUTE',
        body1: 'a',
        body2: 'b',
        axis,
        frame1: { x: 0, y: -0.7071, z: 0, w: 0.7071 },
        frame2: { x: 0, y: -0.7071, z: 0, w: 0.7071 },
      },
      {
        kind: 'IMPULSE',
        type: 'SPHERICAL',
        body1: 'a',
        body2: 'b',
        frame1: { x: 0, y: 0, z: -0.2164, w: 0.9763 },
        frame2: { x: 0, y: 0, z: 0, w: 1 },
        limits: { AngX: { min: -0.2, max: 0.2 }, AngZ: { min: -0.6, max: 0.6 } },
        motors: { AngY: { model: 'FORCE_BASED', targetVel: 0, damping: 0.5 } },
      },
      {
        kind: 'IMPULSE',
        type: 'GENERIC',
        body1: 'a',
        body2: 'b',
        axis,
        axesMask: ['LinX', 'LinY', 'LinZ'],
        limits: { AngY: { min: -0.1, max: 0.1 } },
        motors: { AngZ: { targetPos: 0.2, stiffness: 5 } },
      },
      {
        kind: 'MULTIBODY',
        type: 'FIXED',
        body1: 'a',
        body2: 'b',
        frame1: { x: 0, y: 0, z: 0, w: 1 },
      },
    ];
    const scene = { id: 'a', sceneFile: 'a.ts', joints };
    expect(SceneSchema.parse(scene).joints).toEqual(joints);

    const refused = [
      { kind: 'MULTIBODY', type: 'ROPE', body1: 'a', body2: 'b', length: 1 },
      {
        kind: 'MULTIBODY',
        type: 'REVOLUTE',
        body1: 'a',
        body2: 'b',
        axis,
        limits: { min: 0, max: 1 },
      },
      { kind: 'IMPULSE', type: 'REVOLUTE', body1: 'a', body2: 'b' },
      {
        kind: 'IMPULSE',
        type: 'REVOLUTE',
        body1: 'a',
        body2: 'b',
        axis,
        limits: { min: 1, max: 0 },
      },
      { kind: 'IMPULSE', type: 'SPHERICAL', body1: 'a', body2: 'a' },
      { kind: 'IMPULSE', type: 'SPHERICAL', body1: 'a', body2: 'b', limits: { min: 0, max: 1 } },
      { kind: 'IMPULSE', type: 'GENERIC', body1: 'a', body2: 'b', axis, axesMask: [] },
      { kind: 'IMPULSE', type: 'GENERIC', body1: 'a', body2: 'b', axis, axesMask: 64 },
      { type: 'FIXED', body1: 'a', body2: 'b' },
      { kind: 'IMPULSE', type: 'FIXED', body1: 'a', body2: 'b', body1Id: 3 },
      // p406 Phase 1: the impulse joints' frames, limits and motors
      {
        kind: 'MULTIBODY',
        type: 'SPHERICAL',
        body1: 'a',
        body2: 'b',
        frame1: { x: 0, y: 0, z: 0, w: 1 },
      },
      {
        kind: 'MULTIBODY',
        type: 'SPHERICAL',
        body1: 'a',
        body2: 'b',
        motors: { AngX: { damping: 1 } },
      },
      {
        kind: 'IMPULSE',
        type: 'SPHERICAL',
        body1: 'a',
        body2: 'b',
        limits: { AngW: { min: 0, max: 1 } },
      },
      {
        kind: 'IMPULSE',
        type: 'SPHERICAL',
        body1: 'a',
        body2: 'b',
        limits: { AngX: { min: 1, max: 0 } },
      },
      { kind: 'IMPULSE', type: 'SPHERICAL', body1: 'a', body2: 'b', motor: { damping: 1 } },
      { kind: 'IMPULSE', type: 'REVOLUTE', body1: 'a', body2: 'b', axis, motors: {} },
      {
        kind: 'IMPULSE',
        type: 'PRISMATIC',
        body1: 'a',
        body2: 'b',
        axis,
        frame1: { x: 0, y: 0, z: 0, w: 1 },
      },
    ];
    for (const joint of refused) {
      expect(SceneJointSchema.safeParse(joint).success, JSON.stringify(joint)).toBe(false);
    }
  });
});
