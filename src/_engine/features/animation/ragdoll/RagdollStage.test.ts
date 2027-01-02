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
import { createPhysicsEntity, installPhysicsEntities } from '../../physics/PhysicsEntity';
import { facade } from '../../physics/PhysicsState';
import { createPhysicsWorld, initPhysics } from '../../physics/PhysicsWorld';
import { animation } from '../AnimationFeature';
import { animationSystem, setAnimationRuntime } from '../AnimationSystem';
import { setAnimationBounds } from '../AnimationBoundsApi';
import { PRESENTATION } from '../AnimationTypes';
import {
  createGraphTestInstance,
  graphTestRuntime,
  registerGraphTestImport,
} from '../graph/AnimGraphTestRig';
import {
  createRagdollAsync,
  deleteRagdoll,
  getRagdollBodies,
  getRagdollState,
  startRagdollAsync,
  stopRagdoll,
} from './RagdollApi';
import { createRagdollPlan, type RagdollPlan } from './RagdollPlan';
import { getRestPelvisHeight } from './RagdollStart';
import { RAGDOLL_NUMBER } from './RagdollTypes';
import { makeRagdollTestFigure, makeRagdollTestImport } from './RagdollTestFigure';

// p406 Phase 3 section 3: the RAGDOLL stage and the skin frame on real Rapier (MAIN_THREAD), on an
// instance of the ring figure's rig with the figure's plan (nothing playing: the animated pose is
// the rest pose). Physics' interpolation doesn't run here: `syncBodies` copies each body's pose
// into its Object3D, as it would.

const IMPORT_ID = 'ragdollFigure';
const TRS = 10;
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
  setAnimationRuntime(graphTestRuntime);
  registerGraphTestImport(IMPORT_ID, makeRagdollTestImport());
  plan = createRagdollPlan(makeRagdollTestFigure()).plan!;
});

beforeEach(() => {
  world.clearWorld();
  fns.lwarn.mockClear();
  fns.lerror.mockClear();
});

/** An instance of the figure, its root at `position`; with `hasMesh` a stand-in skinned mesh in the
 * root as its skin frame (the presentation's target) */
const makeInstance = (position: THREE.Vector3, hasMesh = false) => {
  const made = createGraphTestInstance(world, undefined, IMPORT_ID);
  made.root.position.copy(position);
  world.getComponent(made.id, ComponentType.TRANSFORM)?.position.copy(position);
  let mesh: THREE.SkinnedMesh | null = null;
  if (hasMesh) {
    mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry());
    mesh.boundingSphere = SPAWN_SPHERE.clone();
    made.root.add(mesh);
    const meshId = world.createEntity();
    world.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
    (made.instance as { skinFrame: THREE.Object3D }).skinFrame = mesh;
    (made.instance.meshEntityIds as number[]).push(meshId);
  }
  made.root.updateMatrixWorld(true);
  return { ...made, mesh };
};

/** The stand-in mesh's spawn sphere */
const SPAWN_SPHERE = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 0.6);

/** A fixed ground, its top at y 0 */
const createGroundAsync = () =>
  createPhysicsEntity(
    {
      colliders: { type: 'BOX', hx: 5, hy: 0.5, hz: 5 },
      body: { rigidType: 'FIXED', translation: { x: 0, y: -0.5, z: 0 } },
    },
    { world }
  );

/** Each body's pose into its Object3D (physics' interpolation's stand-in) */
const syncBodies = (id: number) => {
  for (const b of getRagdollBodies(id, world)!) {
    const body = world.getRigidBody(b.entityId)!;
    const object = world.getComponent(b.entityId, ComponentType.OBJECT3D)!.value;
    const { x, y, z } = body.translation();
    const r = body.rotation();
    object.position.set(x, y, z);
    object.quaternion.set(r.x, r.y, r.z, r.w);
  }
};

const stepWorld = (count: number) => {
  for (let i = 0; i < count; i++) facade.engAPI!.step();
};

/** A frame of `dt` seconds: the animation system poses the instances */
const frame = (dt = 1 / 60) => animationSystem(world, dt);

/** Each body's pose as its bone shows it: the skin frame × the bone's matrix, its scale out, ×
 * the body's offset */
const shownBodyPoses = (data: ReturnType<typeof makeInstance>['instance']) => {
  data.skinFrame.updateWorldMatrix(true, false);
  return plan.bodies.map((body) => {
    const bone = new THREE.Matrix4().fromArray(data.worldMatrices, body.bone * 16);
    const world = data.skinFrame.matrixWorld.clone().multiply(bone);
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    world.decompose(position, rotation, new THREE.Vector3());
    const { position: p, rotation: r } = body.offset;
    return {
      position: new THREE.Vector3(p.x, p.y, p.z).applyQuaternion(rotation).add(position),
      rotation: rotation.multiply(new THREE.Quaternion(r.x, r.y, r.z, r.w)),
    };
  });
};

/** The angle between two rotations, degrees */
const angleBetween = (a: THREE.Quaternion, b: THREE.Quaternion) =>
  (2 * Math.acos(Math.min(1, Math.abs(a.dot(b)))) * 180) / Math.PI;

/** Expects every body's bone where its body is: within 1 mm and 0.5° */
const expectPoseOnBodies = (id: number, data: ReturnType<typeof makeInstance>['instance']) => {
  const shown = shownBodyPoses(data);
  getRagdollBodies(id, world)!.forEach((b, i) => {
    const object = world.getComponent(b.entityId, ComponentType.OBJECT3D)!.value;
    expect(shown[i].position.distanceTo(object.position)).toBeLessThan(1e-3);
    expect(angleBetween(shown[i].rotation, object.quaternion)).toBeLessThan(0.5);
  });
};

/** Ragdolls fallen and lying: made, started (blending over their `blendTime`), pushed, 60 steps */
const fallAsync = async (...falls: [id: number, blendTime: number][]) => {
  const impulse = { value: { x: 0, y: 0, z: 10 }, segment: 'CHEST' as const };
  for (const [id, blendTime] of falls) {
    await createRagdollAsync(id, { mode: 'VISUAL', plan, world });
    expect(await startRagdollAsync(id, { mode: 'VISUAL', blendTime, impulse, world })).toBe(true);
  }
  stepWorld(60);
  for (const [id] of falls) syncBodies(id);
};

/** The bones no body's is: a carried one or one above the pelvis */
const freeBones = () => {
  const bodyBones = new Set(plan.bodies.map((body) => body.bone));
  return [...Array(makeRagdollTestFigure().rig.names.length).keys()].filter(
    (bone) => !bodyBones.has(bone)
  );
};

describe('the RAGDOLL stage', () => {
  test('at weight 1 every body bone is where its body is, the other bones keep their locals', async () => {
    await createGroundAsync();
    const { id, instance } = makeInstance(new THREE.Vector3(0, 0.3, 0));
    await fallAsync([id, 0]);
    frame();
    expect(getRagdollState(id, world)!.weight).toBe(1);
    expectPoseOnBodies(id, instance);
    for (const bone of freeBones()) {
      const o = bone * TRS;
      expect([...instance.pose.subarray(o, o + TRS)]).toEqual([
        ...instance.rig.restTRS.subarray(o, o + TRS),
      ]);
    }
    // Still on them frames later, the bodies moved on
    stepWorld(10);
    syncBodies(id);
    frame();
    expectPoseOnBodies(id, instance);
  });

  test('halfway through its blend: each body bone half way from the animation to its body', async () => {
    await createGroundAsync();
    const { id, instance } = makeInstance(new THREE.Vector3(0, 0.3, 0));
    await fallAsync([id, 0.2]);
    frame(0.1);
    expect(getRagdollState(id, world)!.weight).toBeCloseTo(0.5, 9);
    const half = instance.pose.slice();
    // The same bodies at weight 1 (the animated pose sampled again, the rest pose)
    instance.ragdoll!.numbers[RAGDOLL_NUMBER.RATE] = Infinity;
    frame(0.1);
    const full = instance.pose;
    const rest = instance.rig.restTRS;
    // The pelvis (its parent the rig's root, at rest in both): position and rotation halfway
    const o = plan.bodies[0].bone * TRS;
    for (let k = 0; k < 3; k++) expect(half[o + k]).toBeCloseTo((rest[o + k] + full[o + k]) / 2, 5);
    const from = new THREE.Quaternion().fromArray(rest, o + 3);
    const to = new THREE.Quaternion().fromArray(full, o + 3);
    const mid = new THREE.Quaternion().fromArray(half, o + 3);
    expect(angleBetween(from, mid)).toBeCloseTo(angleBetween(mid, to), 1);
    expect(angleBetween(from, mid)).toBeGreaterThan(1);
  });

  test("a stop's blend back holds the snapshot, not the bodies, then hands the pose back", async () => {
    await createGroundAsync();
    const { id, instance } = makeInstance(new THREE.Vector3(0, 0.3, 0));
    await fallAsync([id, 0]);
    frame();
    const lying = instance.pose.slice();
    expect(stopRagdoll(id, { blendTime: 0.2, world })).toBe(true);
    // The bodies moved after the stop (an app's): the blend doesn't follow them
    const pelvis = world.getComponent(
      getRagdollBodies(id, world)![0].entityId,
      ComponentType.OBJECT3D
    )!;
    pelvis.value.position.x += 3;
    frame(0.1);
    expect(getRagdollState(id, world)).toMatchObject({ isActive: false, weight: 0.5 });
    const rest = instance.rig.restTRS;
    for (const body of plan.bodies) {
      const o = body.bone * TRS;
      for (let k = 0; k < 3; k++) {
        expect(instance.pose[o + k]).toBeCloseTo((rest[o + k] + lying[o + k]) / 2, 4);
      }
    }
    frame(0.1);
    expect(getRagdollState(id, world)!.weight).toBe(0);
    expect(instance.ragdoll!.isPosing).toBe(false);
    expect([...instance.pose]).toEqual([...rest]);
    // Handed back: the next frame poses it only when something plays
    expect(instance.player.dirty).toBe(false);
    // Started again from the pool
    expect(await startRagdollAsync(id, { mode: 'VISUAL', world })).toBe(true);
  });

  test('a delete during a blend ends it at once', async () => {
    await createGroundAsync();
    const { id, instance } = makeInstance(new THREE.Vector3(0, 0.3, 0), true);
    await fallAsync([id, 0]);
    frame();
    expect(instance.presentation!.values[PRESENTATION.RAGDOLL]).toBe(1);
    expect(deleteRagdoll(id, world)).toBe(true);
    frame();
    expect(instance.presentation!.values[PRESENTATION.RAGDOLL]).toBe(0);
    expect([...instance.pose]).toEqual([...instance.rig.restTRS]);
  });
});

describe('the skin frame', () => {
  test('follows the pelvis body while the ragdoll shows, then goes back to the root', async () => {
    await createGroundAsync();
    const { id, instance, mesh } = makeInstance(new THREE.Vector3(0.5, 0.3, -1), true);
    await fallAsync([id, 0]);
    frame();
    // Under the pelvis by the rest pose's pelvis height, whatever the root does
    const pelvis = world.getComponent(
      getRagdollBodies(id, world)![0].entityId,
      ComponentType.OBJECT3D
    )!;
    const origin = mesh!.getWorldPosition(new THREE.Vector3());
    const height = getRestPelvisHeight(plan, instance);
    expect(origin.x).toBeCloseTo(pelvis.value.position.x, 5);
    expect(origin.y).toBeCloseTo(pelvis.value.position.y - height, 5);
    expect(origin.z).toBeCloseTo(pelvis.value.position.z, 5);
    // The bones still on their bodies through the moved frame
    expectPoseOnBodies(id, instance);
    // A stop at once: the meshes back at the root's origin
    expect(stopRagdoll(id, { blendTime: 0, world })).toBe(true);
    frame();
    expect(instance.presentation!.values[PRESENTATION.RAGDOLL]).toBe(0);
    expect(mesh!.position.toArray()).toEqual([0, 0, 0]);
  });
});

// p406 Phase 3 section 4 (K11)
describe("the ragdoll's sphere", () => {
  /** Expects every body's capsule (its two ends ± its radius) inside the mesh's sphere, in the
   * mesh's space */
  const expectCapsulesHeld = (id: number, mesh: THREE.SkinnedMesh) => {
    mesh.updateWorldMatrix(true, false);
    const inverse = mesh.matrixWorld.clone().invert();
    const sphere = mesh.boundingSphere!;
    getRagdollBodies(id, world)!.forEach((b, i) => {
      const object = world.getComponent(b.entityId, ComponentType.OBJECT3D)!.value;
      const { halfHeight, radius } = plan.bodies[i];
      for (const sign of [1, -1]) {
        const end = new THREE.Vector3(0, sign * halfHeight, 0)
          .applyQuaternion(object.quaternion)
          .add(object.position)
          .applyMatrix4(inverse);
        expect(end.distanceTo(sphere.center) + radius).toBeLessThanOrEqual(sphere.radius);
      }
    });
  };

  test('holds every body while it shows, then the spawn sphere is back', async () => {
    await createGroundAsync();
    const { id, instance, mesh } = makeInstance(new THREE.Vector3(0, 0.3, 0), true);
    await fallAsync([id, 0]);
    frame();
    expect(mesh!.boundingSphere!.equals(SPAWN_SPHERE)).toBe(false);
    expectCapsulesHeld(id, mesh!);
    // Through a stop's blend, then the spawn's back and the state dropped
    expect(stopRagdoll(id, { blendTime: 0.2, world })).toBe(true);
    frame(0.1);
    expect(mesh!.boundingSphere!.equals(SPAWN_SPHERE)).toBe(false);
    frame(0.1);
    expect(instance.ragdoll!.isPosing).toBe(false);
    expect(mesh!.boundingSphere!.equals(SPAWN_SPHERE)).toBe(true);
    expect(instance.bounds).toBeNull();
  });

  test("wins over setAnimationBounds' bones while it shows; the bones' after it", async () => {
    await createGroundAsync();
    const { id, instance, mesh } = makeInstance(new THREE.Vector3(0, 0.3, 0), true);
    const head = instance.rig.names[plan.bodies.find((b) => b.segment === 'HEAD')!.bone];
    expect(setAnimationBounds(id, { bones: [head], margin: 0.1 }, world)).toBe(true);
    await fallAsync([id, 0]);
    frame();
    expectCapsulesHeld(id, mesh!);
    expect(stopRagdoll(id, { blendTime: 0, world })).toBe(true);
    frame();
    expect(mesh!.boundingSphere!.radius).toBeCloseTo(0.1, 6);
    expect(instance.bounds!.bones).not.toBeNull();
  });

  test('a delete puts the spawn sphere back', async () => {
    await createGroundAsync();
    const { id, instance, mesh } = makeInstance(new THREE.Vector3(0, 0.3, 0), true);
    await fallAsync([id, 0]);
    frame();
    expect(deleteRagdoll(id, world)).toBe(true);
    frame();
    expect(mesh!.boundingSphere!.equals(SPAWN_SPHERE)).toBe(true);
    expect(instance.bounds).toBeNull();
  });
});
