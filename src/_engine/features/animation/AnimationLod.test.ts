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
import { DEFAULT_ECS_WORLD_ID, deleteECSWorld, ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { LOD_LEVEL_NONE, selectLodLevel } from '../../utils/LodRules';
import { CharacterAssetSchema } from '../character/CharacterSchema';
import { getEventChannel, onEvent } from '../../kernel/events/EventChannel';
import { LOD_NUMBER, resetAnimationLodConfig, type AnimationLodState } from './AnimationLod';
import { ANIMATION_LOD_PRESET, getAnimationLodProblem, setAnimationLod } from './AnimationLodApi';
import {
  onAnimationNotify,
  registerClipNotifies,
  unregisterClipNotifies,
} from './AnimationNotifies';
import { playClip } from './AnimationPlayer';
import { acquireAnimationStats, readAnimationStats, releaseAnimationStats } from './AnimationStats';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from './AnimationSystem';
import type { AnimationData, AnimationLodDef } from './AnimationTypes';
import {
  defineAnimGraph,
  getAnimState,
  requestAnimationAction,
  setAnimationFact,
  setAnimationGraphAsync,
} from './graph/AnimGraphApi';
import { LAYER_VALUE } from './graph/AnimGraphSeam';
import {
  createGraphTestInstance,
  GRAPH_TEST_CLIPS,
  graphTestRuntime,
} from './graph/AnimGraphTestRig';
import { isInertializing } from './graph/Inertialization';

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

  test("its level is LodRules' selectLodLevel's, frame by frame (its own copy reads typed arrays)", () => {
    const { id, instance, root } = createInstance();
    setAnimationLod(id, DEF);
    let previous = LOD_LEVEL_NONE;
    // Seeded distances over every band and its hysteresis, back and forth
    let seed = 7;
    for (let frame = 0; frame < 400; frame++) {
      seed = (seed * 16807) % 2147483647;
      placeAhead(root, 3 + (seed / 2147483647) * 27);
      animationSystem(world, 1 / 60);
      const lod = lodOf(instance);
      const size = lod.numbers[LOD_NUMBER.SCREEN_SIZE];
      expect(lod.level).toBe(selectLodLevel(DEF.levels, size, previous, 0.1));
      previous = lod.level;
    }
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
    // Its sphere's edge in view, its centre out: on screen (the 60° view's left edge at 10 m is
    // 5.77 m out; the sphere is a metre round)
    root.position.set(-6.5, -0.9, -10);
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).isOnScreen).toBe(true);
    root.position.set(-7.5, -0.9, -10);
    animationSystem(world, 1 / 60);
    expect(lodOf(instance).isOnScreen).toBe(false);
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

// --- Section 2: the gate ---

/** Every frame on screen at rate 2 (no camera: level 0, on screen) */
const HALF_RATE: AnimationLodDef = { levels: [{ screenSize: 0, rate: 2 }] };
/** Every frame on screen and off it: off screen, the graph's advance alone */
const OFF_SCREEN_EVERY_FRAME: AnimationLodDef = {
  levels: [{ screenSize: 0, rate: 1 }],
  offScreen: { rate: 1 },
};
/** A frame's advance, exact in binary: summed advances are the same floats */
const DT = 1 / 64;

/** The walk blended with the run by `speed`, an `INERTIALIZE` switch into the jump on `go`, and a
 * wave (an action) from the walk */
const GATED = defineAnimGraph({
  facts: {
    speed: { type: 'NUMBER' },
    go: { type: 'BOOL' },
    wave: { type: 'TRIGGER' },
  },
  layers: [
    {
      name: 'base',
      entry: 'walk',
      states: [
        {
          name: 'walk',
          motion: {
            blend1D: {
              x: 'speed',
              points: [
                { slot: 'walk', at: 0 },
                { slot: 'run', at: 1 },
              ],
            },
          },
        },
        { name: 'jump', motion: { slot: 'jump' } },
        { name: 'waving', action: 'wave', loop: 'ONCE', motion: { slot: 'wave' } },
      ],
      transitions: [
        { from: 'walk', to: 'jump', when: 'go', duration: 0.5, kind: 'INERTIALIZE' },
        { from: 'walk', to: 'waving', when: 'wave', duration: 0 },
        { from: 'waving', to: 'walk', exitPhase: 1, duration: 0 },
      ],
    },
  ],
});

/** The largest difference between two poses */
const poseDiff = (a: Float32Array, b: Float32Array) => {
  let most = 0;
  for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i] - b[i]));
  return most;
};

const attachGated = async (id: number) => {
  expect(await setAnimationGraphAsync(id, GATED, { clips: GRAPH_TEST_CLIPS })).toBe(true);
  setAnimationFact(id, 'speed', 0.4);
};

describe("the gate's rates", () => {
  test("a rate-2 graph's pose on its frames is a full-rate one's at the same time; held between", async () => {
    state.camera = undefined;
    const full = createInstance();
    const half = createInstance();
    await attachGated(full.id);
    await attachGated(half.id);
    setAnimationLod(half.id, HALF_RATE);
    let evaluated = 0;
    for (let frame = 0; frame < 24; frame++) {
      const before = half.instance.pose.slice();
      animationSystem(world, DT);
      const lod = lodOf(half.instance);
      expect(lod.rate).toBe(2);
      if (lod.numbers[LOD_NUMBER.PENDING] === 0) {
        evaluated++;
        expect(poseDiff(half.instance.pose, full.instance.pose)).toBeLessThan(1e-6);
      } else {
        expect(half.instance.pose).toEqual(before);
        expect(lod.numbers[LOD_NUMBER.PENDING]).toBe(DT);
      }
    }
    // Every 2nd frame, the first too (its settle) whatever its phase
    expect(evaluated).toBeGreaterThanOrEqual(12);
    expect(evaluated).toBeLessThanOrEqual(13);
  });

  test('posed at once whatever its rate: its first frame, and back on screen', async () => {
    state.camera = camera;
    const slow: AnimationLodDef = { levels: [{ screenSize: 0, rate: 4 }], offScreen: { rate: 4 } };
    for (let start = 0; start < 4; start++) {
      const c = createInstance();
      placeAhead(c.root, 5);
      // The world's frame moved on by 0-3 before its graph: each of its rate's phases
      for (let i = 0; i < start; i++) animationSystem(world, DT);
      await attachGated(c.id);
      setAnimationLod(c.id, slow);
      // Its first frame on screen: settled and posed
      const before = c.instance.matricesVersion;
      expect(c.instance.graph!.needsSettle).toBe(true);
      animationSystem(world, DT);
      expect(c.instance.graph!.needsSettle).toBe(false);
      expect(c.instance.matricesVersion).toBe(before + 1);
    }
    const c = createInstance();
    placeAhead(c.root, 5);
    await attachGated(c.id);
    setAnimationLod(c.id, slow);
    for (let i = 0; i < 8; i++) animationSystem(world, DT);
    placeAhead(c.root, -5);
    for (let i = 0; i < 9; i++) animationSystem(world, DT);
    expect(lodOf(c.instance).isOnScreen).toBe(false);
    // Back on screen: posed in that frame, whichever of its rate's frames it is
    const stale = c.instance.pose.slice();
    placeAhead(c.root, 5);
    animationSystem(world, DT);
    expect(c.instance.pose).not.toEqual(stale);
    expect(lodOf(c.instance).numbers[LOD_NUMBER.PENDING]).toBe(0);
  });

  test("a clip player's too, and each instance on its own frames", () => {
    state.camera = undefined;
    const full = createInstance();
    const a = createInstance();
    const b = createInstance();
    for (const { id } of [full, a, b]) playClip(id, 'walk', { world });
    setAnimationLod(a.id, HALF_RATE);
    setAnimationLod(b.id, HALF_RATE);
    // The first frame poses both (playClip made them dirty)
    animationSystem(world, DT);
    let both = 0;
    for (let frame = 1; frame < 16; frame++) {
      animationSystem(world, DT);
      const isA = lodOf(a.instance).numbers[LOD_NUMBER.PENDING] === 0;
      const isB = lodOf(b.instance).numbers[LOD_NUMBER.PENDING] === 0;
      if (isA) expect(poseDiff(a.instance.pose, full.instance.pose)).toBeLessThan(1e-6);
      if (isA === isB) both++;
    }
    // The phases differ by one: never on the same frame (the first frame resolves both)
    expect(lodOf(a.instance).phase % 2).not.toBe(lodOf(b.instance).phase % 2);
    expect(both).toBe(0);
  });

  test('the figures count the posed, the held and the advanced', () => {
    state.camera = undefined;
    const full = createInstance();
    const half = createInstance();
    const off = createInstance();
    for (const { id } of [full, half, off]) playClip(id, 'walk', { world });
    setAnimationLod(half.id, HALF_RATE);
    setAnimationLod(off.id, OFF_SCREEN_EVERY_FRAME);
    animationSystem(world, DT);
    state.camera = camera;
    placeAhead(full.root, 5);
    placeAhead(half.root, 5);
    placeAhead(off.root, -5);
    acquireAnimationStats();
    for (let frame = 0; frame < 4; frame++) animationSystem(world, DT);
    expect(readAnimationStats()).toMatchObject({ posed: 1.5, held: 0.5, advanced: 1, idle: 0 });
    releaseAnimationStats();
  });

  test('notifies are told once over a held span, as at full rate', () => {
    state.camera = undefined;
    const full = createInstance();
    const slow = createInstance();
    registerClipNotifies({ importId: 'character', name: 'walk' }, [{ name: 'step', time: 0.5 }]);
    const told: number[] = [];
    const remove = onAnimationNotify((event) => told.push(event.entityId));
    for (const { id } of [full, slow]) playClip(id, 'walk', { world });
    setAnimationLod(slow.id, { levels: [{ screenSize: 0, rate: 4 }] });
    // 2.8 s at 1/64 s, past the third (2.5 s) by more than the 3 frames a held one is late
    for (let frame = 0; frame < 180; frame++) animationSystem(world, DT);
    remove();
    unregisterClipNotifies({ importId: 'character', name: 'walk' });
    expect(told.filter((id) => id === full.id)).toHaveLength(3);
    expect(told.filter((id) => id === slow.id)).toHaveLength(3);
  });
});

describe('off screen', () => {
  /** On screen, then behind the camera */
  const goOffScreen = (root: THREE.Object3D) => placeAhead(root, -5);

  test("a graph advances without a pose: its AnimStates and actions go on; back on screen it's sampled fresh", async () => {
    state.camera = camera;
    const seen = createInstance();
    const off = createInstance();
    placeAhead(seen.root, 5);
    placeAhead(off.root, 5);
    await attachGated(seen.id);
    await attachGated(off.id);
    setAnimationLod(off.id, OFF_SCREEN_EVERY_FRAME);
    const actions: string[] = [];
    const remove = onEvent(getEventChannel('animation.action'), (event) => {
      if (event.entityId === off.id) actions.push(`${event.type} ${event.action}`);
    });
    for (let frame = 0; frame < 4; frame++) animationSystem(world, DT);
    goOffScreen(off.root);
    animationSystem(world, DT);
    expect(lodOf(off.instance).isOnScreen).toBe(false);
    const held = off.instance.pose.slice();
    // An action, then the INERTIALIZE switch, while it's off screen
    for (const { id } of [seen, off]) requestAnimationAction(id, 'wave');
    for (let frame = 0; frame < 80; frame++) animationSystem(world, DT);
    expect(actions).toEqual(['START wave', 'END wave']);
    expect(getAnimState(off.id, 'base')).toBe('walk');
    for (const { id } of [seen, off]) setAnimationFact(id, 'go', true);
    animationSystem(world, DT);
    expect(getAnimState(off.id, 'base')).toBe('jump');
    expect(getAnimState(seen.id, 'base')).toBe('jump');
    // Not posed, no switch history kept
    expect(off.instance.pose).toEqual(held);
    const base = off.instance.graph!.layers[0];
    expect(base.values[LAYER_VALUE.HISTORY]).toBe(0);
    expect(base.values[LAYER_VALUE.INERTIALIZE]).toBe(0);
    // Past the on-screen one's 0.5 s switch: back on screen, the same jump, not a switch's blend
    for (let frame = 0; frame < 40; frame++) animationSystem(world, DT);
    placeAhead(off.root, 5);
    animationSystem(world, DT);
    expect(lodOf(off.instance).isOnScreen).toBe(true);
    expect(isInertializing(base.inertia)).toBe(false);
    expect(poseDiff(off.instance.pose, seen.instance.pose)).toBeLessThan(1e-6);
    remove();
  });

  test("a clip player's playbacks advance alone; posed again on screen", () => {
    state.camera = camera;
    const seen = createInstance();
    const off = createInstance();
    placeAhead(seen.root, 5);
    placeAhead(off.root, -5);
    for (const { id } of [seen, off]) playClip(id, 'walk', { world });
    setAnimationLod(off.id, OFF_SCREEN_EVERY_FRAME);
    animationSystem(world, DT);
    const held = off.instance.pose.slice();
    for (let frame = 0; frame < 20; frame++) animationSystem(world, DT);
    expect(off.instance.pose).toEqual(held);
    placeAhead(off.root, 5);
    animationSystem(world, DT);
    expect(poseDiff(off.instance.pose, seen.instance.pose)).toBeLessThan(1e-6);
  });
});

describe('without a def', () => {
  test('nothing is held or advanced: every instance posed every frame', () => {
    state.camera = camera;
    const behind = createInstance();
    placeAhead(behind.root, -5);
    playClip(behind.id, 'walk', { world });
    acquireAnimationStats();
    for (let frame = 0; frame < 3; frame++) animationSystem(world, DT);
    expect(readAnimationStats()).toMatchObject({ posed: 1, held: 0, advanced: 0 });
    releaseAnimationStats();
    expect(lodOf(behind.instance).lod).toBeNull();
  });

  test("the app's def is the default world's alone (not the animation editor's)", () => {
    loadConfig({ animation: { lod: HALF_RATE } });
    resetAnimationLodConfig();
    const other = new ECSWorld({ id: 'animationLodOther', maxEntities: 8 });
    const { id, instance, root } = createGraphTestInstance(other);
    const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    root.add(mesh);
    const meshId = other.createEntity();
    other.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
    (instance.meshEntityIds as number[]).push(meshId);
    animationSystem(other, DT);
    expect(lodOf(instance).lod).toBeNull();
    // Its own def applies there
    setAnimationLod(id, HALF_RATE, other);
    animationSystem(other, DT);
    expect(lodOf(instance).lod?.def).toBe(HALF_RATE);
    deleteECSWorld(other.id);
  });
});
