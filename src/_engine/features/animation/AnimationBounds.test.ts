import v8 from 'node:v8';
import vm from 'node:vm';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

// The logs are stand-ins
const fns = vi.hoisted(() => ({ lwarn: vi.fn() }));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: fns.lwarn,
}));

import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { createFeatureHost } from '../../kernel/init/Features';
import type { AppConfig } from '../../kernel/config/Config';
import { createRootScene } from '../../kernel/scene/Scene';
import { fitBoundsSphere, getBoundsPoints } from './AnimationBounds';
import { setAnimationBounds } from './AnimationBoundsApi';
import { animation } from './AnimationFeature';
import { playClip } from './AnimationPlayer';
import { animationSystem, setAnimationRuntime } from './AnimationSystem';
import type { AnimationMeshLevels } from './AnimationTypes';
import { createGraphTestInstance, graphTestRuntime } from './graph/AnimGraphTestRig';

// p406 Phase 3 section 4 (K11): `setAnimationBounds` on the test character (root → spine → arm, a
// leg off the root; `jump` turns the spine 0-60° in 1 s), its skin frame a stand-in skinned mesh
// with a spawn sphere. The ragdoll's sphere is `ragdoll/RagdollStage.test.ts`'.

let world: ECSWorld;
const SPAWN = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 0.5);

beforeAll(() => {
  world = new ECSWorld();
  createRootScene();
  const { ctx } = createFeatureHost({} as AppConfig);
  animation().install(ctx);
  setAnimationRuntime(graphTestRuntime);
});

beforeEach(() => {
  world.clearWorld();
  fns.lwarn.mockClear();
});

/** An instance of the test character, its skin frame a skinned mesh in the root with the spawn
 * sphere, and with `levels` a mesh levels' sphere */
const makeInstance = (scale = 1, levels = false) => {
  const made = createGraphTestInstance(world);
  made.root.scale.setScalar(scale);
  const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry());
  mesh.boundingSphere = SPAWN.clone();
  made.root.add(mesh);
  const meshId = world.createEntity();
  world.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
  const instance = made.instance as { skinFrame: THREE.Object3D; meshLevels?: unknown };
  instance.skinFrame = mesh;
  (made.instance.meshEntityIds as number[]).push(meshId);
  if (levels) {
    instance.meshLevels = { sphere: Float64Array.of(0, 1, 0, 0.5) } as Partial<AnimationMeshLevels>;
  }
  made.root.updateMatrixWorld(true);
  return { ...made, mesh };
};

const frame = (dt = 1 / 60) => animationSystem(world, dt);

/** A bone's place in the meshes' space */
const bonePlace = (data: ReturnType<typeof makeInstance>['instance'], bone: number) =>
  new THREE.Vector3().fromArray(data.worldMatrices, bone * 16 + 12);

const ARM = 2;
const LEG = 3;

describe('setAnimationBounds', () => {
  test('the sphere holds the bones with their margin each posed frame, and follows them', () => {
    const { id, instance, mesh } = makeInstance(1, true);
    expect(playClip(id, 'jump', { loop: 'ONCE', world })).toBe(true);
    expect(setAnimationBounds(id, { bones: ['arm', 'leg'], margin: 0.2 }, world)).toBe(true);
    const held = () => {
      const sphere = mesh.boundingSphere!;
      for (const bone of [ARM, LEG]) {
        const reach = bonePlace(instance, bone).distanceTo(sphere.center) + 0.2;
        expect(reach).toBeLessThanOrEqual(sphere.radius + 1e-6);
      }
      // The levels' sphere is the same one
      expect([...instance.meshLevels!.sphere]).toEqual([...sphere.center.toArray(), sphere.radius]);
    };
    frame();
    held();
    const before = mesh.boundingSphere!.center.clone();
    frame(0.9);
    held();
    // The spine turned 60° over the jump: the arm and the sphere with it
    expect(mesh.boundingSphere!.center.distanceTo(before)).toBeGreaterThan(0.05);
  });

  test('the margin is in metres on a scaled instance', () => {
    const { id, instance, mesh } = makeInstance(2);
    expect(setAnimationBounds(id, { bones: ['arm', 'leg'], margin: 0.4 }, world)).toBe(true);
    frame();
    const sphere = mesh.boundingSphere!;
    const span = bonePlace(instance, ARM).distanceTo(bonePlace(instance, LEG));
    // The meshes' space is the rig's, the root's scale 2 over it: 0.2 there
    expect(sphere.radius).toBeCloseTo(span / 2 + 0.2, 6);
  });

  test('null puts the spawn sphere back and drops the state', () => {
    const { id, instance, mesh } = makeInstance(1, true);
    expect(setAnimationBounds(id, { bones: ['arm'] }, world)).toBe(true);
    frame();
    expect(mesh.boundingSphere!.radius).toBeCloseTo(0.3, 6);
    expect(setAnimationBounds(id, null, world)).toBe(true);
    frame();
    expect(mesh.boundingSphere!.equals(SPAWN)).toBe(true);
    expect([...instance.meshLevels!.sphere]).toEqual([0, 1, 0, 0.5]);
    expect(instance.bounds).toBeNull();
  });

  test('refused: not an instance, a bone not found, a negative margin, no skinned mesh', () => {
    const { id } = makeInstance();
    const plain = world.createEntity();
    expect(setAnimationBounds(plain, { bones: ['arm'] }, world)).toBe(false);
    expect(setAnimationBounds(id, { bones: ['tail'] }, world)).toBe(false);
    expect(setAnimationBounds(id, { bones: [] }, world)).toBe(false);
    expect(setAnimationBounds(id, { bones: ['arm'], margin: -1 }, world)).toBe(false);
    const bare = createGraphTestInstance(world);
    expect(setAnimationBounds(bare.id, { bones: ['arm'] }, world)).toBe(false);
    const warned = fns.lwarn.mock.calls.flat().join('\n');
    expect(warned).toContain('not an animated instance');
    expect(warned).toContain('the bone "tail" is neither a bone of its rig nor a role it maps');
    expect(warned).toContain('no bones');
    expect(warned).toContain("its margin -1 isn't 0 or more");
    expect(warned).toContain('it has no skinned meshes');
  });

  test('adds nothing to a frame', () => {
    const FRAMES = 10_000;
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    const measure = () => {
      for (let i = 0; i < FRAMES; i++) frame();
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let i = 0; i < FRAMES; i++) frame();
      return process.memoryUsage().heapUsed - before;
    };
    const { id } = makeInstance(1, true);
    expect(playClip(id, 'walk', { loop: 'LOOP', world })).toBe(true);
    const plain = measure();
    expect(setAnimationBounds(id, { bones: ['arm', 'leg', 'spine'] }, world)).toBe(true);
    const bounded = measure();
    // A boxed double a frame would be 10 000 × 16 B: 160 KB
    expect(bounded - plain).toBeLessThan(64 * 1024);
  });
});

describe('fitBoundsSphere', () => {
  test('holds every ball, grown', () => {
    const points = getBoundsPoints(3);
    points.set([0, 0, 0, 0.1, 2, 0, 0, 0.3, 1, 1, 0, 0.2]);
    const out = new Float64Array(4);
    fitBoundsSphere(3, out, 0, 1.1);
    const centre = new THREE.Vector3(out[0], out[1], out[2]);
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Vector3(points[i * 4], points[i * 4 + 1], points[i * 4 + 2]);
      expect(p.distanceTo(centre) + points[i * 4 + 3]).toBeLessThanOrEqual(out[3] / 1.1 + 1e-9);
    }
  });
});
