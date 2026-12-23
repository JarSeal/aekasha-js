import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));
// The main camera and the main loop's frame, the test's
const state = vi.hoisted(() => ({ camera: undefined as THREE.Camera | undefined, frame: 0 }));
vi.mock(import('../../kernel/camera/Camera'), async (importOriginal) => ({
  ...(await importOriginal()),
  getMainCamera: () => state.camera,
}));
vi.mock(import('../../kernel/loop/MainLoop'), async (importOriginal) => ({
  ...(await importOriginal()),
  getMainLoopFrame: () => state.frame,
}));
import { loadConfig } from '../../kernel/config/Config';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { LOD_LEVEL_NONE } from '../../utils/LodRules';
import { CharacterAssetSchema } from '../character/CharacterSchema';
import { LOD_NUMBER, resetAnimationLodConfig, type AnimationLodState } from './AnimationLod';
import { ANIMATION_LOD_PRESET, getAnimationLodProblem, setAnimationLod } from './AnimationLodApi';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from './AnimationSystem';
import type { AnimationData, AnimationLodDef } from './AnimationTypes';
import { createGraphTestInstance, graphTestRuntime } from './graph/AnimGraphTestRig';

const DEF: AnimationLodDef = {
  levels: [
    { screenSize: 0.25, rate: 1 },
    { screenSize: 0.12, rate: 2 },
    { screenSize: 0, rate: 4 },
  ],
  offScreen: { rate: 3 },
  hysteresis: 0.1,
};

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 16 });
/** At the origin looking down -z, a 60° field of view: a screen size is √3 × radius / distance */
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
const created: number[] = [];

/** An instance with a skinned mesh in its root, its sphere a metre round 0.9 m up */
const createInstance = () => {
  const { id, instance, root } = createGraphTestInstance(world);
  const meshId = world.createEntity();
  const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1);
  root.add(mesh);
  world.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
  (instance.meshEntityIds as number[]).push(meshId);
  (instance as { skinFrame: THREE.Object3D }).skinFrame = mesh;
  created.push(id, meshId);
  return { id, instance, root, mesh };
};

/** Places the sphere's centre `distance` m ahead of the camera (negative: behind it) */
const placeAhead = (root: THREE.Object3D, distance: number) =>
  root.position.set(0, -0.9, -distance);

const lodOf = (data: AnimationData) => data.lod as AnimationLodState;

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  state.camera = camera;
  state.frame = 0;
  warn.mockClear();
});

afterEach(() => {
  for (const id of created) world.deleteEntity(id);
  created.length = 0;
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
  loadConfig({});
  resetAnimationLodConfig();
});

describe("an instance's significance", () => {
  test('its level by screen size, a coarser one past the hysteresis', () => {
    const { id, instance, root } = createInstance();
    expect(setAnimationLod(id, DEF)).toBe(true);
    const levelAt = (distance: number) => {
      placeAhead(root, distance);
      animationSystem(world, 1 / 60);
      return lodOf(instance).level;
    };
    expect(levelAt(5)).toBe(0);
    expect(lodOf(instance).numbers[LOD_NUMBER.SCREEN_SIZE]).toBeCloseTo(Math.sqrt(3) / 5);
    // 0.241: under 0.25, not under 0.25 × 0.9
    expect(levelAt(7.2)).toBe(0);
    expect(levelAt(8)).toBe(1);
    // Back to 0 only at 0.25
    expect(levelAt(7.2)).toBe(1);
    expect(levelAt(6.9)).toBe(0);
    expect(levelAt(20)).toBe(2);
    // The root's scale grows the sphere
    root.scale.setScalar(3);
    expect(levelAt(20)).toBe(0);
  });

  test('on screen: in the frustum, or a skinned mesh drawn last frame (a shadow)', () => {
    const { id, instance, root, mesh } = createInstance();
    setAnimationLod(id, DEF);
    placeAhead(root, 10);
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).isOnScreen).toBe(true);
    placeAhead(root, -10);
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).isOnScreen).toBe(false);
    // Drawn in frame 10's passes: on screen in frame 11, not 12
    state.frame = 10;
    mesh.onBeforeRender(null!, null!, null!, null!, null!, null!);
    state.frame = 11;
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).isOnScreen).toBe(true);
    state.frame = 12;
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).isOnScreen).toBe(false);
    // Turning into view: at once
    placeAhead(root, 10);
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).isOnScreen).toBe(true);
  });

  test('without a camera: level 0, on screen', () => {
    const { id, instance, root } = createInstance();
    setAnimationLod(id, DEF);
    placeAhead(root, 50);
    state.camera = undefined;
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).level).toBe(0);
    expect(lodOf(instance).isOnScreen).toBe(true);
  });

  test("a mesh's own onBeforeRender still runs after the stamp", () => {
    const { id, mesh } = createInstance();
    const own = vi.fn();
    mesh.onBeforeRender = own;
    setAnimationLod(id, DEF);
    animationSystem(world, 1 / 60);
    expect(mesh.onBeforeRender).not.toBe(own);
    mesh.onBeforeRender(null!, null!, null!, null!, null!, null!);
    expect(own).toHaveBeenCalledOnce();
  });

  test('each instance its own phase', () => {
    const a = createInstance();
    const b = createInstance();
    setAnimationLod(a.id, DEF);
    setAnimationLod(b.id, DEF);
    animationSystem(world, 1 / 60);
    expect(lodOf(a.instance).phase).not.toBe(lodOf(b.instance).phase);
  });
});

describe('the def in force', () => {
  test('none: every frame, no stamp on its meshes', () => {
    const { instance, mesh } = createInstance();
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).lod).toBeNull();
    expect(lodOf(instance).level).toBe(LOD_LEVEL_NONE);
    expect(mesh.onBeforeRender).toBe(THREE.Object3D.prototype.onBeforeRender);
  });

  test("the app's, an instance's own over it, 'NONE', and null back to the app's", () => {
    loadConfig({ animation: { lod: ANIMATION_LOD_PRESET } });
    resetAnimationLodConfig();
    const { id, instance } = createInstance();
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).lod?.def).toBe(ANIMATION_LOD_PRESET);
    expect(lodOf(instance).lod?.offScreenRate).toBe(4);
    setAnimationLod(id, DEF);
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).lod?.def).toBe(DEF);
    expect([...lodOf(instance).lod!.rates]).toEqual([1, 2, 4]);
    setAnimationLod(id, 'NONE');
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).lod).toBeNull();
    setAnimationLod(id, null);
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).lod?.def).toBe(ANIMATION_LOD_PRESET);
  });

  test('a def resolved once for every instance; the defaults', () => {
    const a = createInstance();
    const b = createInstance();
    const def: AnimationLodDef = { levels: [{ screenSize: 0, rate: 2 }] };
    setAnimationLod(a.id, def);
    setAnimationLod(b.id, def);
    animationSystem(world, 1 / 60);
    expect(lodOf(a.instance).lod).toBe(lodOf(b.instance).lod);
    expect(lodOf(a.instance).lod?.offScreenRate).toBe(1);
    expect(lodOf(a.instance).lod?.hysteresis).toBe(0.1);
  });

  test("an app's def with a problem is left out, warned once", () => {
    loadConfig({ animation: { lod: { levels: [] } } });
    resetAnimationLodConfig();
    const { instance } = createInstance();
    animationSystem(world, 1 / 60);
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).lod).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain(
      'AppConfig.animation.lod is left out: it has no levels'
    );
  });

  test('an instance without a skinned mesh has none: nothing to measure', () => {
    const { id, instance } = createGraphTestInstance(world);
    created.push(id);
    setAnimationLod(id, DEF);
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).lod).toBeNull();
  });
});

describe('setAnimationLod', () => {
  test('refuses a non-instance, a simulated instance and a def with a problem', () => {
    const { id, instance } = createInstance();
    expect(setAnimationLod(world.createEntity(), DEF)).toBe(false);
    expect(warn.mock.calls[0][0]).toContain("isn't an animated instance");
    expect(setAnimationLod(id, { levels: [{ screenSize: 0, rate: 0 }] })).toBe(false);
    expect(warn.mock.calls[1][0]).toContain("level 0's rate isn't a whole number");
    expect(instance.lodSource).toBeUndefined();
    instance.isSimulated = true;
    expect(setAnimationLod(id, DEF)).toBe(false);
    expect(warn.mock.calls[2][0]).toContain('is simulated');
  });

  test("the preset is a character asset's animation.lod too", () => {
    const asset = {
      controller: { kind: 'DYNAMIC_CHARACTER' },
      visual: { mesh: 'mannequin' },
      animation: { graph: 'humanoidLocomotion', lod: ANIMATION_LOD_PRESET },
    };
    expect(CharacterAssetSchema.safeParse(asset).success).toBe(true);
  });

  test("a def's problems", () => {
    expect(getAnimationLodProblem(ANIMATION_LOD_PRESET)).toBeNull();
    expect(getAnimationLodProblem(DEF)).toBeNull();
    const problem = (def: unknown) => getAnimationLodProblem(def as AnimationLodDef);
    expect(problem({ levels: [] })).toBe('it has no levels');
    expect(problem({})).toBe('it has no levels');
    expect(problem({ levels: [{ screenSize: -1, rate: 1 }] })).toContain("level 0's screenSize");
    expect(problem({ levels: [{ screenSize: Infinity, rate: 1 }] })).toContain('finite');
    expect(
      problem({
        levels: [
          { screenSize: 0.2, rate: 1 },
          { screenSize: 0.2, rate: 2 },
        ],
      })
    ).toBe("level 1's screenSize isn't below level 0's");
    expect(problem({ levels: [{ screenSize: 0, rate: 1.5 }] })).toContain("level 0's rate");
    expect(problem({ levels: [{ screenSize: 0, rate: 1 }], offScreen: { rate: 0 } })).toContain(
      "offScreen's rate"
    );
    expect(problem({ levels: [{ screenSize: 0, rate: 1 }], hysteresis: 1 })).toContain(
      'hysteresis'
    );
  });
});
