import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { CharacterObject } from '../character/CharacterTypes';
import { setAnimationMount } from './AnimationMount';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from './AnimationSystem';
import type { AnimationData } from './AnimationTypes';
import { createGraphTestInstance, graphTestRuntime } from './graph/AnimGraphTestRig';
import { mountOnCharacter } from './graph/CharacterMount';

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 16 });
let entityId = -1;
let meshId = -1;
let mesh: THREE.Object3D;
let data: AnimationData;

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data } = createGraphTestInstance(world));
  // A skinned mesh of the instance: its entity's object, in the root
  meshId = world.createEntity();
  mesh = new THREE.Object3D();
  world.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
  (data.meshEntityIds as number[]).push(meshId);
  warn.mockClear();
});

afterEach(() => {
  world.deleteEntity(entityId);
  world.deleteEntity(meshId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

const character = (height?: number) =>
  ({ controller: { config: { values: { height } } } }) as unknown as CharacterObject;

describe("an instance's mount", () => {
  test('places its skinned meshes in the root at the next evaluation', () => {
    expect(
      setAnimationMount(entityId, { offset: { x: 1, y: -0.9, z: 2 }, yaw: Math.PI / 2, scale: 2 })
    ).toBe(true);
    expect(mesh.position.toArray()).toEqual([0, 0, 0]);
    animationSystem(world, 0.1);
    expect(mesh.position.toArray()).toEqual([1, -0.9, 2]);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion);
    // The rig's +z to the root's +x
    expect(forward.x).toBeCloseTo(1);
    expect(mesh.scale.toArray()).toEqual([2, 2, 2]);
    // Unchanged: not written again
    mesh.position.set(5, 5, 5);
    animationSystem(world, 0.1);
    expect(mesh.position.x).toBe(5);
    setAnimationMount(entityId, null);
    animationSystem(world, 0.1);
    expect(mesh.position.toArray()).toEqual([0, 0, 0]);
    expect(mesh.scale.x).toBe(1);
  });

  test("on a character: down half its height, a quarter turn, fitted to it; the mount's fields over", () => {
    (data as { restHeight: number }).restHeight = 2;
    mountOnCharacter(data, character(1.6), undefined);
    const { values } = data.presentation!;
    expect([...values.subarray(0, 5)]).toEqual([0, -0.8, 0, Math.PI / 2, 0.8]);
    mountOnCharacter(data, character(1.6), { scale: 1, yaw: 0 });
    expect([...values.subarray(0, 5)]).toEqual([0, -0.8, 0, 0, 1]);
    // No height: the turn alone
    mountOnCharacter(data, character(), undefined);
    expect([...values.subarray(0, 5)]).toEqual([0, 0, 0, Math.PI / 2, 1]);
  });

  test("a character's body binds once its controller is on it, then mounts on its height", async () => {
    const { setAnimationGraphAsync } = await import('./graph/AnimGraphApi');
    const graph = {
      facts: {},
      layers: [
        { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
      ],
    };
    // A JSON character's: its root named, its CHARACTER not there yet
    const { attachAnimationGraphAsync } = await import('./graph/AnimGraphApi');
    expect(
      await attachAnimationGraphAsync(entityId, graph, { clips: { idle: 'idle' } }, entityId)
    ).toBe(true);
    // createCharacter's component, before the controller kind put itself on it
    const char = { id: 'walker', entityId } as unknown as CharacterObject;
    world.addComponent(entityId, ComponentType.CHARACTER, char);
    animationSystem(world, 0.1);
    expect(data.graph!.characterRoot).toBe(entityId);
    expect(data.presentation).toBeUndefined();
    (char as { controller?: unknown }).controller = character(1.8).controller;
    animationSystem(world, 0.1);
    expect(data.graph!.characterRoot).toBe(-1);
    expect(data.presentation!.values[1]).toBeCloseTo(-0.9);
    world.removeComponent(entityId, ComponentType.CHARACTER);

    // In code: a character given without its controller waits for it the same way
    const bare = { id: 'coded', entityId } as unknown as CharacterObject;
    world.addComponent(entityId, ComponentType.CHARACTER, bare);
    expect(
      await setAnimationGraphAsync(entityId, graph, { clips: { idle: 'idle' }, character: bare })
    ).toBe(true);
    expect(data.graph!.characterRoot).toBe(entityId);
    (bare as { controller?: unknown }).controller = character(1.6).controller;
    animationSystem(world, 0.1);
    expect(data.graph!.characterRoot).toBe(-1);
    expect(data.presentation!.values[1]).toBeCloseTo(-0.8);
    world.removeComponent(entityId, ComponentType.CHARACTER);
  });

  test('refuses an entity without an animated instance', () => {
    expect(setAnimationMount(meshId, {})).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      `setAnimationMount: entity ${meshId} isn't an animated instance (no ANIMATION).`
    );
  });
});
