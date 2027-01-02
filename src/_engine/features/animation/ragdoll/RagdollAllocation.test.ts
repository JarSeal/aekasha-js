import v8 from 'node:v8';
import vm from 'node:vm';
import { expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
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
import {
  createGraphTestInstance,
  graphTestRuntime,
  registerGraphTestImport,
} from '../graph/AnimGraphTestRig';
import { createRagdollAsync, getRagdollBodies, startRagdollAsync } from './RagdollApi';
import { createRagdollPlan } from './RagdollPlan';
import { makeRagdollTestFigure, makeRagdollTestImport } from './RagdollTestFigure';

// p406 Phase 3 section 4: a showing ragdoll's frames (the RAGDOLL stage and its sphere) against the
// same instance posed by its player, on real Rapier (MAIN_THREAD). A file of its own: after the
// stage's other tests (other instance shapes through the same code) V8's code for it boxes about
// 50 B a frame that its sampling heap profiler doesn't attribute; alone, about 8 B, under one
// boxed double. The bound catches a boxed double a body a frame (16 bodies: 2.5 MB over the
// frames): `Math.hypot` in `decomposeRigidMatrix`, three calls a body, was 1 KB a frame.

test('a showing ragdoll adds nothing to a posed frame', async () => {
  const FRAMES = 10_000;
  const world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({ physics: { enabled: true, workerTarget: 'MAIN_THREAD' } });
  await initPhysics(true);
  await createPhysicsWorld();
  const { ctx } = createFeatureHost({} as AppConfig);
  installPhysicsEntities(ctx, world);
  animation().install(ctx);
  setAnimationRuntime(graphTestRuntime);
  registerGraphTestImport('ragdollFigure', makeRagdollTestImport());
  const plan = createRagdollPlan(makeRagdollTestFigure()).plan!;
  await createPhysicsEntity(
    {
      colliders: { type: 'BOX', hx: 5, hy: 0.5, hz: 5 },
      body: { rigidType: 'FIXED', translation: { x: 0, y: -0.5, z: 0 } },
    },
    { world }
  );
  // The instance, its skin frame a stand-in skinned mesh with a spawn sphere
  const { id, instance, root } = createGraphTestInstance(world, undefined, 'ragdollFigure');
  root.position.set(0, 0.3, 0);
  world.getComponent(id, ComponentType.TRANSFORM)?.position.set(0, 0.3, 0);
  const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry());
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 0.6);
  root.add(mesh);
  const meshId = world.createEntity();
  world.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
  (instance as { skinFrame: THREE.Object3D }).skinFrame = mesh;
  (instance.meshEntityIds as number[]).push(meshId);
  root.updateMatrixWorld(true);

  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc') as () => void;
  /** The heap's growth over `FRAMES` posed frames after as many to warm up */
  const measure = () => {
    const posed = () => {
      instance.player.dirty = true;
      animationSystem(world, 1 / 60);
    };
    for (let i = 0; i < FRAMES; i++) posed();
    gc();
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < FRAMES; i++) posed();
    return process.memoryUsage().heapUsed - before;
  };
  const plain = measure();
  // Fallen and lying, shown at once
  await createRagdollAsync(id, { mode: 'VISUAL', plan, world });
  const impulse = { value: { x: 0, y: 0, z: 10 }, segment: 'CHEST' as const };
  expect(await startRagdollAsync(id, { mode: 'VISUAL', blendTime: 0, impulse, world })).toBe(true);
  for (let i = 0; i < 60; i++) facade.engAPI!.step();
  for (const b of getRagdollBodies(id, world)!) {
    const body = world.getRigidBody(b.entityId)!;
    const object = world.getComponent(b.entityId, ComponentType.OBJECT3D)!.value;
    const { x, y, z } = body.translation();
    const r = body.rotation();
    object.position.set(x, y, z);
    object.quaternion.set(r.x, r.y, r.z, r.w);
  }
  const ragdolled = measure();
  expect(instance.ragdoll!.isPosing).toBe(true);
  expect(mesh.boundingSphere.radius).not.toBe(0.6);
  expect(ragdolled - plain).toBeLessThan(256 * 1024);
});
