import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { toPhysicsEntityProps } from './PhysicsObjectData';
import {
  type PhysicsObjectData,
  PhysicsObjectDataSchema,
  type ScenePhysicsBodyDef,
  ScenePhysicsBodySchema,
} from './PhysicsSchema';

describe('toPhysicsEntityProps (p845 D1)', () => {
  it("makes a mesh's props: the target, no pose, a fixed body when the data has none", () => {
    const data: PhysicsObjectData = PhysicsObjectDataSchema.parse({
      colliders: [{ type: 'BOX', friction: 0.3 }],
    });
    expect(toPhysicsEntityProps(data, 7)).toEqual({
      props: {
        colliders: [{ type: 'BOX', friction: 0.3 }],
        body: { rigidType: 'FIXED' },
        target: 7,
      },
      opts: {},
    });
  });

  it("carries a dynamic body's state, tier and world bounds action", () => {
    const data = PhysicsObjectDataSchema.parse({
      body: { rigidType: 'DYNAMIC', linvel: { x: 1, y: 2, z: 3 }, gravityScale: 0.5 },
      colliders: [{ type: 'BALL', radius: 0.5 }],
      tier: { initial: 'DISABLED', policy: true },
      worldBounds: { action: 'DISABLE' },
    });
    const { props, opts } = toPhysicsEntityProps(data, 1);
    expect(props.body).toEqual({
      rigidType: 'DYNAMIC',
      linvel: { x: 1, y: 2, z: 3 },
      gravityScale: 0.5,
    });
    expect(opts).toEqual({
      initialTier: 'DISABLED',
      tierPolicy: true,
      worldBounds: { action: 'DISABLE' },
    });
  });

  it('leaves a fromGeometry shape without the flag (its arrays come from the mesh)', () => {
    const data = PhysicsObjectDataSchema.parse({
      colliders: [{ type: 'TRIMESH', fromGeometry: true, restitution: 0.1 }],
    });
    expect(toPhysicsEntityProps(data, 1).props.colliders).toEqual([
      { type: 'TRIMESH', restitution: 0.1 },
    ]);
  });

  it("packs a collider's group numbers, and passes packed groups as they are, 0 included", () => {
    const data = PhysicsObjectDataSchema.parse({
      colliders: [
        {
          type: 'BALL',
          isSensor: true,
          collisionGroups: { memberships: [2], filter: [0, 1] },
          solverGroups: 0,
        },
        { type: 'BOX', collisionGroups: 0x0001_ffff },
      ],
    });
    expect(toPhysicsEntityProps(data, 1).props.colliders).toEqual([
      { type: 'BALL', isSensor: true, collisionGroups: 0x0004_0003, solverGroups: 0 },
      { type: 'BOX', collisionGroups: 0x0001_ffff },
    ]);
  });

  it('gives a scene entry its pose, app id and name, and no target', () => {
    const entry: ScenePhysicsBodyDef = ScenePhysicsBodySchema.parse({
      id: 'wall',
      position: { x: 1, y: 2, z: 3 },
      rotation: { x: 0.3, y: -1.2, z: 2 },
      colliders: [{ type: 'BOX', hx: 1, hy: 1, hz: 1 }],
    });
    const { props, opts } = toPhysicsEntityProps(entry, null);
    expect(props.target).toBeUndefined();
    expect(props.body?.translation).toEqual({ x: 1, y: 2, z: 3 });
    // The Euler angles as three turns them (XYZ), as a mesh's `rotation`
    const expected = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, -1.2, 2));
    const { x, y, z, w } = props.body!.rotation!;
    expect([x, y, z, w].map((v) => v.toFixed(12))).toEqual(
      [expected.x, expected.y, expected.z, expected.w].map((v) => v.toFixed(12))
    );
    expect(opts).toEqual({ appId: 'wall', debugData: { name: 'wall' } });

    const named = toPhysicsEntityProps(
      { ...entry, name: 'Wall', quaternion: { x: 0, y: 0, z: 0, w: 1 } },
      null
    );
    expect(named.props.body?.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(named.opts.debugData).toEqual({ name: 'Wall' });
    // No position: the origin
    const origin = toPhysicsEntityProps({ id: 'o', colliders: entry.colliders }, null);
    expect(origin.props.body).toEqual({ rigidType: 'FIXED', translation: { x: 0, y: 0, z: 0 } });
  });

  it("hands on nothing of the data by reference (it's reused on every scene visit)", () => {
    const data = PhysicsObjectDataSchema.parse({
      body: {
        rigidType: 'DYNAMIC',
        angvel: { x: 0, y: 1, z: 0 },
        lockTranslations: { x: false, y: true, z: false },
        userData: { a: 1 },
      },
      colliders: [{ type: 'BOX', translation: { x: 0, y: 1, z: 0 }, userData: { b: 2 } }],
    });
    const before = structuredClone(data);
    const { props } = toPhysicsEntityProps(data, 1);
    const body = props.body!;
    body.angvel!.y = 5;
    body.lockTranslations!.x = true;
    body.userData!.a = 9;
    const collider = (props.colliders as { translation: { y: number }; userData: object }[])[0];
    collider.translation.y = 5;
    Object.assign(collider.userData, { b: 9 });
    expect(data).toEqual(before);
  });
});
