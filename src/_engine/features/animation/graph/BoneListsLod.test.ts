import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// p388 Phase 5 section 1: bone LOD, an animation LOD level's drop taken out of the layers' bone
// lists (`BoneLists.ts`)

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));
// The main camera and the main loop's frame, the test's
const state = vi.hoisted(() => ({ camera: undefined as THREE.Camera | undefined, frame: 0 }));
vi.mock(import('../../../kernel/camera/Camera'), async (importOriginal) => ({
  ...(await importOriginal()),
  getMainCamera: () => state.camera,
}));
vi.mock(import('../../../kernel/loop/MainLoop'), async (importOriginal) => ({
  ...(await importOriginal()),
  getMainLoopFrame: () => state.frame,
}));
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { ANIMATION_LOD_PRESET, getAnimationLodProblem, setAnimationLod } from '../AnimationLodApi';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData, AnimationLodDef, AnimationLodDropEntry } from '../AnimationTypes';
import {
  defineAnimGraph,
  setAnimationClipSet,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import type { AnimGraphDef, BoneRoleMap } from './AnimGraphTypes';
import {
  ARM,
  createGraphTestInstance,
  getTestBoneAngle,
  GRAPH_TEST_CLIPS,
  graphTestRuntime,
  HUMANOID,
  HUMANOID_ROLES,
  LEG,
  SPINE,
} from './AnimGraphTestRig';

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
const DT = 1 / 30;
/** At the origin looking down -z, a 60° field of view: a screen size is √3 × radius / distance */
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
/** Level 0 at a screen size over 0.25 (nearer than 6.9 m), level 1 beyond, both every frame */
const NEAR = 3;
const FAR = 20;
const created: number[] = [];

/** A def at full rate whose level 1 drops `drop` */
const dropping = (drop: readonly AnimationLodDropEntry[], offScreenRate = 1): AnimationLodDef => ({
  levels: [
    { screenSize: 0.25, rate: 1 },
    { screenSize: 0, rate: 1, drop },
  ],
  offScreen: { rate: offScreenRate },
  hysteresis: 0,
});

/** The base turns the spine (`jump`, 0-60° each second); a `LOCAL` layer on the arm waves it
 * (45°) while `wave`, else leaves it at rest (its `still` plays the idle, which turns the leg: in
 * the base's list too) */
const ARM_WAVE = defineAnimGraph({
  facts: { wave: { type: 'BOOL', default: true } },
  masks: { arm: [{ bone: 'arm', weight: 1 }] },
  layers: [
    { name: 'base', entry: 'lean', states: [{ name: 'lean', motion: { slot: 'jump' } }] },
    {
      name: 'arm',
      mask: 'arm',
      entry: 'wave',
      states: [
        { name: 'still', motion: { slot: 'idle' } },
        { name: 'wave', motion: { slot: 'wave' } },
      ],
      transitions: [
        { from: 'still', to: 'wave', when: 'wave', duration: 0 },
        { from: 'wave', to: 'still', when: '!wave', duration: 0 },
      ],
    },
  ],
});

/** An instance of the test character with a skinned mesh in its root (its sphere a metre round),
 * on `graph`, `distance` m ahead of the camera, with `lod` */
const createAsync = async (
  graph: AnimGraphDef,
  lod: AnimationLodDef,
  distance: number,
  opts: {
    importId?: 'character' | 'humanoid';
    clips?: Record<string, string>;
    roles?: BoneRoleMap;
  } = {}
) => {
  const { id, instance, root } = createGraphTestInstance(world, undefined, opts.importId);
  const meshId = world.createEntity();
  const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  root.add(mesh);
  world.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
  (instance.meshEntityIds as number[]).push(meshId);
  (instance as { skinFrame: THREE.Object3D }).skinFrame = mesh;
  created.push(id, meshId);
  const isAttached = await setAnimationGraphAsync(id, graph, {
    clips: opts.clips ?? GRAPH_TEST_CLIPS,
    roles: opts.roles,
  });
  expect(isAttached, String(warn.mock.calls.at(-1))).toBe(true);
  expect(setAnimationLod(id, lod)).toBe(true);
  root.position.set(0, 0, -distance);
  return { id, instance, root };
};

/** Runs `frames` frames */
const run = (frames: number) => {
  for (let frame = 0; frame < frames; frame++) {
    state.frame++;
    animationSystem(world, DT);
  }
};

/** A bone's local transform in the pose, as a matrix */
const localMatrix = (pose: Float32Array, bone: number) => {
  const o = bone * 10;
  return new THREE.Matrix4().compose(
    new THREE.Vector3().fromArray(pose, o),
    new THREE.Quaternion().fromArray(pose, o + 3),
    new THREE.Vector3().fromArray(pose, o + 7)
  );
};

const worldMatrix = (data: AnimationData, bone: number) =>
  new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16);

/** The bones in a layer's list now */
const listOf = (data: AnimationData, layer: number) =>
  Array.from(data.graph!.layers[layer].bones!.indices);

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
});

describe('bone LOD', () => {
  test('a dropped bone holds its last pose and follows its parent; the others are as without it', async () => {
    const dropped = await createAsync(ARM_WAVE, dropping([{ bone: 'arm' }]), NEAR);
    const whole = await createAsync(ARM_WAVE, dropping([]), NEAR);
    run(5);
    expect(getTestBoneAngle(dropped.instance.pose, ARM)).toBeCloseTo(45, 4);
    expect(listOf(dropped.instance, 0)).toEqual([SPINE, ARM, LEG]);
    // Far: level 1 drops the arm from every list
    dropped.root.position.z = whole.root.position.z = -FAR;
    run(1);
    expect(listOf(dropped.instance, 0)).toEqual([SPINE, LEG]);
    expect(listOf(dropped.instance, 1)).toEqual([]);
    for (const { id } of [dropped, whole]) setAnimationFact(id, 'wave', false);
    for (let frame = 0; frame < 20; frame++) {
      run(1);
      // Held at its wave, where the whole one went back to rest
      expect(getTestBoneAngle(dropped.instance.pose, ARM)).toBeCloseTo(45, 4);
      expect(getTestBoneAngle(whole.instance.pose, ARM)).toBeCloseTo(0, 4);
      // The spine as without the drop, turning
      const spine = (data: AnimationData) => data.pose.subarray(SPINE * 10, SPINE * 10 + 10);
      expect(Array.from(spine(dropped.instance))).toEqual(Array.from(spine(whole.instance)));
      // Its world matrix its parent's × its held local one
      const expected = worldMatrix(dropped.instance, SPINE).multiply(
        localMatrix(dropped.instance.pose, ARM)
      );
      const actual = worldMatrix(dropped.instance, ARM);
      actual.elements.forEach((value, i) => expect(value).toBeCloseTo(expected.elements[i], 5));
    }
  });

  test('back at a level that poses it, it takes the pose of now', async () => {
    const dropped = await createAsync(ARM_WAVE, dropping([{ bone: 'arm' }]), FAR);
    const whole = await createAsync(ARM_WAVE, dropping([]), FAR);
    run(3);
    for (const { id } of [dropped, whole]) setAnimationFact(id, 'wave', false);
    run(5);
    expect(getTestBoneAngle(dropped.instance.pose, ARM)).toBeCloseTo(45, 4);
    dropped.root.position.z = whole.root.position.z = -NEAR;
    for (let frame = 0; frame < 10; frame++) {
      run(1);
      expect(Array.from(dropped.instance.pose)).toEqual(Array.from(whole.instance.pose));
    }
  });

  test('new, or shown again, it poses every bone once: a dropped bone holds a pose of now', async () => {
    // New far away: the wave, not the rest pose
    const { id, instance, root } = await createAsync(ARM_WAVE, dropping([{ bone: 'arm' }]), FAR);
    run(1);
    expect(getTestBoneAngle(instance.pose, ARM)).toBeCloseTo(45, 4);
    run(1);
    expect(listOf(instance, 0)).toEqual([SPINE, LEG]);
    // Hidden, the wave let go, shown again: its settle poses the arm at rest, then holds it
    root.visible = false;
    run(2);
    setAnimationFact(id, 'wave', false);
    root.visible = true;
    run(1);
    expect(getTestBoneAngle(instance.pose, ARM)).toBeCloseTo(0, 4);
    setAnimationFact(id, 'wave', true);
    run(5);
    expect(getTestBoneAngle(instance.pose, ARM)).toBeCloseTo(0, 4);
  });

  test('the first pose after an off-screen advance poses every bone once', async () => {
    const { id, instance, root } = await createAsync(ARM_WAVE, dropping([{ bone: 'arm' }]), FAR);
    run(3);
    // Behind the camera: advanced without a pose, the wave let go meanwhile
    root.position.z = FAR;
    run(2);
    setAnimationFact(id, 'wave', false);
    run(2);
    expect(getTestBoneAngle(instance.pose, ARM)).toBeCloseTo(45, 4);
    root.position.z = -FAR;
    run(1);
    expect(getTestBoneAngle(instance.pose, ARM)).toBeCloseTo(0, 4);
    run(1);
    expect(listOf(instance, 0)).toEqual([SPINE, LEG]);
  });

  test("a clip set's swap makes the lists again and poses every bone once", async () => {
    const { id, instance } = await createAsync(ARM_WAVE, dropping([{ bone: 'arm' }]), FAR);
    run(3);
    setAnimationFact(id, 'wave', false);
    run(3);
    expect(getTestBoneAngle(instance.pose, ARM)).toBeCloseTo(45, 4);
    // The idle leaning the spine rather than turning the leg: the leg out of the lists
    expect(setAnimationClipSet(id, 'lean', { clips: { idle: 'lean' } })).toBe(true);
    expect(instance.graph!.needsFullBones).toBe(true);
    expect(instance.graph!.lodBones).toBe(null);
    run(1);
    expect(getTestBoneAngle(instance.pose, ARM)).toBeCloseTo(0, 4);
    expect(listOf(instance, 0)).toEqual([SPINE, ARM]);
    run(1);
    expect(listOf(instance, 0)).toEqual([SPINE]);
  });

  test('never a bone a pose modifier reads, nor an ancestor a MESH layer still poses', async () => {
    // The humanoid's stride warp reads the hips and the legs: of all under the hips, the spine goes
    const walk = defineAnimGraph({
      facts: {},
      layers: [
        { name: 'base', entry: 'walk', states: [{ name: 'walk', motion: { slot: 'walk' } }] },
      ],
      modifiers: [{ type: 'STRIDE_WARP' }],
    });
    const { instance } = await createAsync(walk, dropping([{ role: 'HIPS' }]), FAR, {
      importId: 'humanoid',
      clips: { walk: 'walk' },
      roles: HUMANOID_ROLES,
    });
    run(2);
    const kept = listOf(instance, 0);
    expect(kept).not.toContain(HUMANOID.spine1);
    expect(kept).not.toContain(HUMANOID.chest);
    for (const bone of ['hips', 'upperL', 'lowerL', 'footL', 'upperR', 'footR'] as const) {
      expect(kept).toContain(HUMANOID[bone]);
    }

    // A MESH layer on the arm builds its mesh rotation from the spine's: the spine stays
    const mesh = defineAnimGraph({
      facts: {},
      masks: { arm: [{ bone: 'arm', weight: 0.7 }] },
      layers: [
        { name: 'base', entry: 'lean', states: [{ name: 'lean', motion: { slot: 'jump' } }] },
        {
          name: 'arm',
          mask: 'arm',
          space: 'MESH',
          entry: 'wave',
          states: [{ name: 'wave', motion: { slot: 'wave' } }],
        },
      ],
    });
    const meshed = await createAsync(mesh, dropping([{ bone: 'spine', children: false }]), FAR);
    run(2);
    expect(listOf(meshed.instance, 1)).toEqual([0, SPINE, ARM]);
    // Dropping the arm too, nothing needs the spine
    const both = await createAsync(mesh, dropping([{ bone: 'spine' }]), FAR);
    run(2);
    expect(listOf(both.instance, 0)).toEqual([0]);
    expect(listOf(both.instance, 1)).toEqual([0]);
  });

  test('a later entry at weight 0 keeps a bone; levels sharing a drop share its lists', async () => {
    const drop: AnimationLodDropEntry[] = [
      { bone: 'spine' },
      { bone: 'spine', children: false, weight: 0 },
    ];
    const lod: AnimationLodDef = {
      levels: [
        { screenSize: 0.25, rate: 1 },
        { screenSize: 0.1, rate: 1, drop },
        { screenSize: 0, rate: 1, drop },
      ],
      hysteresis: 0,
    };
    const { instance } = await createAsync(ARM_WAVE, lod, FAR);
    run(2);
    expect(listOf(instance, 0)).toEqual([SPINE, LEG]);
    const { lodBones, fullBones } = instance.graph!;
    expect(lodBones![0]).toBe(fullBones);
    expect(lodBones![1]).toBe(lodBones![2]);
    // A layer the drop leaves whole keeps its list (the base's is cut)
    expect(lodBones![1][0]).not.toBe(fullBones[0]);
  });

  test("a role the rig doesn't map drops nothing, unwarned; a name not a role or a missing bone is warned", async () => {
    // The preset on the test character, which has no role map
    const { instance } = await createAsync(ARM_WAVE, ANIMATION_LOD_PRESET, 50);
    run(2);
    expect(instance.lod?.level).toBe(2);
    expect(listOf(instance, 0)).toEqual([SPINE, ARM, LEG]);
    expect(warn).not.toHaveBeenCalled();

    const odd = await createAsync(
      ARM_WAVE,
      dropping([{ role: 'TAIL' as 'HEAD' }, { bone: 'wing' }, { bone: 'arm' }]),
      FAR
    );
    run(2);
    expect(listOf(odd.instance, 0)).toEqual([SPINE, LEG]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('role TAIL (not a bone role), bone "wing"');
  });

  test("an instance without a def, or with one that drops nothing, keeps every bone's list", async () => {
    const { instance } = await createAsync(ARM_WAVE, dropping([]), FAR);
    run(2);
    expect(instance.graph!.layers.map((layer) => layer.bones)).toEqual(instance.graph!.fullBones);
    expect(instance.graph!.lodBones).toBe(null);
  });
});

describe("a level's drop in setAnimationLod", () => {
  test('its problems refuse the def', () => {
    const problem = (drop: unknown) =>
      getAnimationLodProblem({ levels: [{ screenSize: 0, rate: 1, drop }] } as AnimationLodDef);
    expect(problem([{ role: 'HEAD' }, { bone: 'jaw', children: false, weight: 0 }])).toBe(null);
    expect(problem({})).toBe("level 0's drop isn't a list");
    expect(problem([null])).toBe("level 0's drop entry 0 isn't an object");
    expect(problem([{}])).toBe("level 0's drop entry 0 doesn't name one role or bone");
    expect(problem([{ role: 'HEAD', bone: 'head' }])).toBe(
      "level 0's drop entry 0 doesn't name one role or bone"
    );
    expect(problem([{ bone: '' }])).toBe("level 0's drop entry 0 doesn't name one role or bone");
    expect(problem([{ role: 'HEAD', children: 1 }])).toBe(
      "level 0's drop entry 0's children isn't a boolean"
    );
    expect(problem([{ role: 'HEAD', weight: 1.5 }])).toBe(
      "level 0's drop entry 0's weight isn't in [0, 1]"
    );
  });

  test('the preset drops the fingers, the twist bones and the face at its last level', () => {
    const [near, mid, far] = ANIMATION_LOD_PRESET.levels;
    expect(near.drop).toBe(undefined);
    expect(mid.drop).toBe(undefined);
    const roles = far.drop!.map((entry) => entry.role);
    expect(roles).toContain('LEFT_PINKY_1');
    expect(roles).toContain('RIGHT_LOWER_LEG_TWIST');
    expect(far.drop!.slice(-2)).toEqual([
      { role: 'HEAD' },
      { role: 'HEAD', children: false, weight: 0 },
    ]);
    expect(getAnimationLodProblem(ANIMATION_LOD_PRESET)).toBe(null);
  });
});
