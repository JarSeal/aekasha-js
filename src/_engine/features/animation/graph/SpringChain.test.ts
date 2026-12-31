import v8 from 'node:v8';
import vm from 'node:vm';
import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
// The main camera and the main loop's frame, the test's (animation LOD's gate)
const lodState = vi.hoisted(() => ({ camera: undefined as THREE.Camera | undefined, frame: 0 }));
vi.mock(import('../../../kernel/camera/Camera'), async (importOriginal) => ({
  ...(await importOriginal()),
  getMainCamera: () => lodState.camera,
}));
vi.mock(import('../../../kernel/loop/MainLoop'), async (importOriginal) => ({
  ...(await importOriginal()),
  getMainLoopFrame: () => lodState.frame,
}));
import { loadConfig } from '../../../kernel/config/Config';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { setAnimationLod } from '../AnimationLodApi';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { TransferableAnimation } from '../AnimationGLTF';
import type { AnimationData, AnimationRig } from '../AnimationTypes';
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, writeClipBuffer } from '../ClipFormat';
import { defineAnimGraph, setAnimationFact, setAnimationGraphAsync } from './AnimGraphApi';
import { compileAnimGraph } from './AnimGraphCompile';
import { MODIFIER_VALUE } from './AnimGraphSeam';
import type { AnimSpringChainDef } from './AnimGraphTypes';
import {
  CHAIN,
  createGraphTestInstance,
  GRAPH_TEST_CHAIN,
  GRAPH_TEST_HUMANOID_FULL,
  graphTestRuntime,
  HUMANOID_FULL,
  HUMANOID_FULL_ROLES,
  registerGraphTestImport,
} from './AnimGraphTestRig';
import { createPoseModifiers } from './PoseModifiers';
import {
  COLLIDER_END_FLOATS,
  COLLIDER_FLOATS,
  getSpringCollidersAt,
  POINT_FLOATS,
  SPRING_COLLIDER,
  SPRING_POINT,
  SPRING_SOLVE,
  SPRING_STATE,
} from './SpringChain';

// p405 Phase 1: the SPRING_CHAIN's attach on the test chain (bones by name) and the full test
// humanoid (by role); its frame on the test chain through the animation system, as a game runs it.

const chainRig = GRAPH_TEST_CHAIN.rig as AnimationRig;
const humanoidRig = GRAPH_TEST_HUMANOID_FULL.rig as AnimationRig;

/** One AnimState and `springs` */
const swinging = (...springs: Partial<AnimSpringChainDef>[]) =>
  compileAnimGraph({
    facts: {},
    layers: [
      { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'still' } }] },
    ],
    modifiers: springs.map((spring) => ({
      type: 'SPRING_CHAIN',
      from: 'base',
      to: 'link4',
      ...spring,
    })),
  });

/** The made modifiers, or a failure with the attach's problem */
const made = (...args: Parameters<typeof createPoseModifiers>) => {
  const result = createPoseModifiers(...args);
  if (typeof result === 'string') throw new Error(result);
  return result.modifiers;
};

afterEach(() => loadConfig());

describe("a SPRING_CHAIN's attach", () => {
  test("takes its path top first, the rig's limits and its settings", () => {
    const [spring] = made(
      swinging({ stiffness: 0.3, damping: 0.2, rate: 120 }),
      chainRig,
      undefined
    );
    expect(spring.bones).toEqual(Int16Array.of(0, 1, 2, 3, 4));
    expect(spring.chain).toEqual(Int16Array.of(0, 1, 2, 3, 4));
    // The chain's bones have no limits: all free
    expect(spring.limits!.every((value) => value === 0)).toBe(true);
    const solve = spring.solve!;
    expect([...solve.subarray(SPRING_SOLVE.GRAVITY_X, SPRING_SOLVE.GRAVITY_Z + 1)]).toEqual([
      0, -9.81, 0,
    ]);
    expect(solve[SPRING_SOLVE.STIFFNESS]).toBe(0.3);
    expect(solve[SPRING_SOLVE.DAMPING]).toBe(0.2);
    expect(solve[SPRING_SOLVE.STEP]).toBe(1 / 120);
    expect(solve[SPRING_SOLVE.COLLIDERS]).toBe(0);
    // Five bones and the tip, at rest: no state yet
    expect(spring.state).toHaveLength(SPRING_STATE.POINTS + 6 * POINT_FLOATS);
    expect(spring.state!.every((value) => value === 0)).toBe(true);
    expect(spring.casts).toBeNull();
  });

  test("its default tip: the end's first child's rest place, else its own segment continued", () => {
    const tipOf = (spring: Partial<AnimSpringChainDef>) => [
      ...made(swinging(spring), chainRig, undefined)[0].solve!.subarray(
        SPRING_SOLVE.TIP_X,
        SPRING_SOLVE.TIP_Z + 1
      ),
    ];
    // link4 has no child: its 0.25 m from link3 continued; link2's child is link3
    expect(tipOf({})).toEqual([0, 0.25, 0]);
    expect(tipOf({ to: 'link2' })).toEqual([0, 0.25, 0]);
    expect(made(swinging({ to: 'link2' }), chainRig, undefined)[0].bones).toEqual(
      Int16Array.of(CHAIN.base, CHAIN.link1, CHAIN.link2)
    );
    // A point, or a rig socket's on the end, over it
    expect(tipOf({ tip: [0.1, 0.2, 0] })).toEqual([0.1, 0.2, 0]);
    const sockets = { tailTip: { bone: 'link4', position: { x: 0, y: 0.4, z: 0.05 } } };
    const [spring] = made(swinging({ tip: 'tailTip' }), chainRig, undefined, { sockets });
    expect([...spring.solve!.subarray(SPRING_SOLVE.TIP_X, SPRING_SOLVE.TIP_Z + 1)]).toEqual([
      0, 0.4, 0.05,
    ]);
    // The rest place of a turned end is taken into its frame: the same line
    const turnedRig: AnimationRig = { ...chainRig, restTRS: chainRig.restTRS.slice() };
    // link4 turned 90° about z: its parent's +y is its -x
    turnedRig.restTRS.set([0, 0, Math.SQRT1_2, Math.SQRT1_2], CHAIN.link4 * 10 + 3);
    const [turned] = made(swinging({}), turnedRig, undefined);
    const tip = turned.solve!.subarray(SPRING_SOLVE.TIP_X, SPRING_SOLVE.TIP_Z + 1);
    // The rest rotation is float32's
    [0.25, 0, 0].forEach((value, i) => expect(tip[i]).toBeCloseTo(value, 6));
  });

  test("the app's gravity × its scale", () => {
    loadConfig({ physics: { gravity: { x: 1, y: -20, z: 0 } } });
    const [spring] = made(swinging({ gravity: 0.5 }), chainRig, undefined);
    expect([...spring.solve!.subarray(SPRING_SOLVE.GRAVITY_X, SPRING_SOLVE.GRAVITY_Z + 1)]).toEqual(
      [0.5, -10, 0]
    );
  });

  test("its colliders' bones by role or name, in its chain's mesh, their state after the points", () => {
    const graph = compileAnimGraph({
      facts: {},
      layers: [
        { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'walk' } }] },
      ],
      modifiers: [
        {
          type: 'SPRING_CHAIN',
          from: 'NECK',
          to: 'head',
          radius: 0.01,
          colliders: [
            { bone: 'LEFT_UPPER_LEG', end: 'LEFT_LOWER_LEG', radius: 0.08 },
            { bone: 'chest', radius: 0.2, offset: [0, 0.1, 0.05] },
          ],
        },
      ],
    });
    const [spring] = made(graph, humanoidRig, HUMANOID_FULL_ROLES);
    const { neck, head, upperL, lowerL, chest } = HUMANOID_FULL;
    expect(spring.bones).toEqual(Int16Array.of(neck, head));
    for (const bone of [upperL, lowerL, chest, neck, head]) {
      expect([...spring.chain]).toContain(bone);
    }
    const solve = spring.solve!;
    expect(solve[SPRING_SOLVE.RADIUS]).toBe(0.01);
    expect(solve[SPRING_SOLVE.COLLIDERS]).toBe(2);
    const at = (c: number, key: keyof typeof SPRING_COLLIDER) =>
      solve[SPRING_SOLVE.COLLIDER + c * COLLIDER_FLOATS + SPRING_COLLIDER[key]];
    expect([at(0, 'BONE'), at(0, 'END'), at(0, 'RADIUS')]).toEqual([upperL, lowerL, 0.08]);
    expect([at(1, 'BONE'), at(1, 'END'), at(1, 'RADIUS')]).toEqual([chest, -1, 0.2]);
    expect([at(1, 'X'), at(1, 'Y'), at(1, 'Z')]).toEqual([0, 0.1, 0.05]);
    // The head has no child: its segment from the neck continued
    const tip = solve.subarray(SPRING_SOLVE.TIP_X, SPRING_SOLVE.TIP_Z + 1);
    expect(Math.hypot(...tip)).toBeGreaterThan(0);
    expect(spring.state).toHaveLength(getSpringCollidersAt(2) + 2 * COLLIDER_END_FLOATS);
  });

  test('refuses a bone, a collider bone or a tip socket the rig lacks, and an end without a length', () => {
    const problemOf = (spring: Partial<AnimSpringChainDef>, rig = chainRig) =>
      createPoseModifiers(swinging(spring), rig, undefined, { sockets: {} });
    expect(problemOf({ to: 'tail' })).toBe(
      'modifiers[0] (SPRING_CHAIN) names the bone "tail", which the rig hasn\'t'
    );
    expect(problemOf({ from: 'link2', to: 'link1' })).toBe(
      "modifiers[0] (SPRING_CHAIN) its to bone isn't from or below it"
    );
    expect(problemOf({ colliders: [{ bone: 'link1', end: 'HIPS', radius: 0.1 }] })).toBe(
      "modifiers[0] (SPRING_CHAIN) its colliders[0]'s end needs the bone role HIPS: the instance has no role map (its import's *.rig.json, or the roles option)"
    );
    expect(problemOf({ colliders: [{ bone: 'knee', radius: 0.1 }] })).toBe(
      'modifiers[0] (SPRING_CHAIN) its colliders[0] names the bone "knee", which the rig hasn\'t'
    );
    expect(problemOf({ tip: 'tailTip' })).toBe(
      'modifiers[0] (SPRING_CHAIN) its tip names the socket "tailTip", which the rig\'s sockets haven\'t (its *.rig.json, or the sockets option)'
    );
    // A one-bone chain at its parent's origin, without a child
    const flat: AnimationRig = { ...chainRig, restTRS: chainRig.restTRS.slice() };
    flat.restTRS.set([0, 0, 0], CHAIN.link4 * 10);
    expect(problemOf({ from: 'link4' }, flat)).toBe(
      'modifiers[0] (SPRING_CHAIN) its end "link4" has no child and no length of its own: give it a tip'
    );
  });
});

// --- The frame ---

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

/** The test chain on one AnimState and a spring from `base` to `link4` (its default tip 0.25 m on
 * up `link4`) at the Fact `w`'s weight, the Fact `gust` for its wind */
const springGraph = (spring: Partial<AnimSpringChainDef>, slot: string) =>
  defineAnimGraph({
    facts: { w: { type: 'NUMBER', default: 1 }, gust: { type: 'NUMBER', default: 0 } },
    layers: [{ name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot } }] }],
    modifiers: [{ weight: 'w', ...spring, type: 'SPRING_CHAIN', from: 'base', to: 'link4' }],
  });

/** The spring on an instance of `importId` (the test chain, or `chainPost`) playing `clip` */
const attachAsync = async (
  spring: Partial<AnimSpringChainDef>,
  opts: Parameters<typeof setAnimationGraphAsync>[2] = {},
  importId = 'chain',
  clip = 'still'
) => {
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world, undefined, importId));
  const isAttached = await setAnimationGraphAsync(entityId, springGraph(spring, 'motion'), {
    clips: { motion: clip },
    ...opts,
  });
  expect(isAttached).toBe(true);
};

const values = () => data.graph!.modifiers[0].values;
const stateOf = () => data.graph!.modifiers[0].state!;
const rootMatrix = () => {
  root.updateWorldMatrix(true, false);
  return root.matrixWorld;
};
/** A point in a bone's frame, in the world */
const boneAt = (bone: number, y = 0, x = 0, z = 0) =>
  new THREE.Vector3(x, y, z)
    .applyMatrix4(new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16))
    .applyMatrix4(rootMatrix());
/** The shown points: the bones' origins and the tip */
const pointsOf = () => [
  ...[CHAIN.base, CHAIN.link1, CHAIN.link2, CHAIN.link3, CHAIN.link4].map((bone) => boneAt(bone)),
  boneAt(CHAIN.link4, 0.25),
];
const tipOf = () => boneAt(CHAIN.link4, 0.25);
/** The pose's tip: the chain straight up its root's +y */
const poseTipOf = () => new THREE.Vector3(0, 1.25, 0).applyMatrix4(rootMatrix());
/** The state's tip: the last step's */
const stepTipOf = () =>
  new THREE.Vector3().fromArray(stateOf(), SPRING_STATE.POINTS + 5 * POINT_FLOATS + SPRING_POINT.X);

/** Frames over `seconds` at `dt` a frame, `each` first with the time the frame shows */
const run = (seconds: number, dt = 1 / 60, each?: (t: number) => void) => {
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i++) {
    each?.((i + 1) * dt);
    lodState.frame++;
    animationSystem(world, dt);
  }
};

/** The chain along the world's +x: its root turned a quarter about z */
const lieDown = () => {
  root.rotation.z = -Math.PI / 2;
};

describe("a SPRING_CHAIN's frame", () => {
  beforeEach(() => {
    setAnimationRuntime(graphTestRuntime);
    lodState.frame = 0;
  });
  afterEach(() => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
  });

  test('hangs under gravity at stiffness 0, each segment its length, the bones on its points', async () => {
    await attachAsync({ stiffness: 0, damping: 0.1 });
    lieDown();
    run(1 / 60);
    // The first frame starts at rest on the pose
    expect(values()[MODIFIER_VALUE.SPRING_RESET]).toBe(1);
    expect(values()[MODIFIER_VALUE.SPRING_STEPS]).toBe(0);
    expect(tipOf().distanceTo(new THREE.Vector3(1.25, 0, 0))).toBeLessThan(1e-5);
    run(1 / 60);
    expect(values()[MODIFIER_VALUE.SPRING_RESET]).toBe(0);
    expect(values()[MODIFIER_VALUE.SPRING_STEPS]).toBe(1);
    run(6);
    const points = pointsOf();
    expect(points[0].length()).toBeLessThan(1e-6);
    expect(points[5].distanceTo(new THREE.Vector3(0, -1.25, 0))).toBeLessThan(0.01);
    for (let i = 0; i < 5; i++) expect(points[i + 1].distanceTo(points[i])).toBeCloseTo(0.25, 5);
    // Free joints: the bones' tip is the shown one
    expect(points[5].distanceTo(poseTipOf())).toBeCloseTo(
      values()[MODIFIER_VALUE.SPRING_OFFSET],
      5
    );
  });

  test('back to the pose by its stiffness; at 0 it stays where it swung', async () => {
    for (const stiffness of [0.3, 0]) {
      await attachAsync({ stiffness, damping: 0.2, gravity: 0 });
      run(0.5);
      expect(tipOf().distanceTo(poseTipOf())).toBeLessThan(1e-5);
      // The root turned a quarter at once: its origin, the first point, stays, the chain lags
      lieDown();
      run(1 / 60);
      expect(values()[MODIFIER_VALUE.SPRING_RESET]).toBe(0);
      expect(values()[MODIFIER_VALUE.SPRING_OFFSET]).toBeGreaterThan(1);
      run(4);
      if (stiffness) {
        expect(values()[MODIFIER_VALUE.SPRING_OFFSET]).toBeLessThan(1e-3);
        expect(tipOf().distanceTo(poseTipOf())).toBeLessThan(1e-3);
      } else {
        // Straight up still, the pose along +x
        expect(tipOf().distanceTo(new THREE.Vector3(0, 1.25, 0))).toBeLessThan(1e-4);
      }
      world.deleteEntity(entityId);
    }
  });

  test('the damping: the less, the farther the chain swings about the pose', async () => {
    const swingFor = async (damping: number) => {
      await attachAsync({ stiffness: 0.2, damping, gravity: 0 });
      run(1 / 60);
      lieDown();
      let path = 0;
      let last = tipOf();
      run(3, 1 / 60, () => {
        const tip = tipOf();
        path += tip.distanceTo(last);
        last = tip;
      });
      world.deleteEntity(entityId);
      return path;
    };
    const loose = await swingFor(0.01);
    const damped = await swingFor(0.3);
    // The pose is 1.77 m from where the tip starts
    expect(damped).toBeGreaterThan(1.7);
    expect(loose).toBeGreaterThan(damped * 1.5);
  });

  test('the wind: a constant, and a Fact read each frame', async () => {
    await attachAsync({ stiffness: 0, damping: 0.1, gravity: 0, wind: { x: 4, z: 'gust' } });
    run(5);
    expect(tipOf().distanceTo(new THREE.Vector3(1.25, 0, 0))).toBeLessThan(0.01);
    // The Fact over a constant 0 on z, the x left at 4: the chain along their sum
    expect(setAnimationFact(entityId, 'gust', 4)).toBe(true);
    run(5);
    const along = new THREE.Vector3(1, 0, 1).normalize().multiplyScalar(1.25);
    expect(tipOf().distanceTo(along)).toBeLessThan(0.01);
  });

  test('a teleport starts afresh on the pose; a fast move under it swings', async () => {
    await attachAsync({ stiffness: 0.01, damping: 0.1 });
    lieDown();
    run(0.5);
    expect(values()[MODIFIER_VALUE.SPRING_OFFSET]).toBeGreaterThan(0.1);
    // 0.3 m in a 60 Hz frame: 18 m/s
    root.position.x += 0.3;
    run(1 / 60);
    expect(values()[MODIFIER_VALUE.SPRING_RESET]).toBe(0);
    // 0.3 m in a 144 Hz frame: 43 m/s
    root.position.x += 0.3;
    run(1 / 144, 1 / 144);
    expect(values()[MODIFIER_VALUE.SPRING_RESET]).toBe(1);
    expect(tipOf().distanceTo(poseTipOf())).toBeLessThan(1e-5);
    run(0.5);
    // 5 m in a long frame
    root.position.x += 5;
    run(0.5, 0.5);
    expect(values()[MODIFIER_VALUE.SPRING_RESET]).toBe(1);
    expect(values()[MODIFIER_VALUE.SPRING_OFFSET]).toBe(0);
    expect(tipOf().distanceTo(poseTipOf())).toBeLessThan(1e-5);
  });

  test('a settle and weight 0 start afresh; under 1 the rotations blend from the pose’s', async () => {
    await attachAsync({ stiffness: 0.1, damping: 0.1 });
    lieDown();
    run(0.5);
    // Hidden, shown again: settled
    root.visible = false;
    run(1 / 60);
    root.visible = true;
    run(1 / 60);
    expect(values()[MODIFIER_VALUE.SPRING_RESET]).toBe(1);
    expect(tipOf().distanceTo(poseTipOf())).toBeLessThan(1e-5);

    run(0.5);
    setAnimationFact(entityId, 'w', 0);
    run(1 / 60);
    expect(values()[MODIFIER_VALUE.WEIGHT]).toBe(0);
    expect(stateOf().every((value) => value === 0)).toBe(true);
    expect(tipOf().distanceTo(poseTipOf())).toBeLessThan(1e-5);
    setAnimationFact(entityId, 'w', 0.5);
    run(1 / 60);
    expect(values()[MODIFIER_VALUE.SPRING_RESET]).toBe(1);
    run(0.3);
    expect(values()[MODIFIER_VALUE.WEIGHT]).toBe(0.5);
    const shown = tipOf().distanceTo(poseTipOf());
    expect(shown).toBeGreaterThan(0.05);
    expect(shown).toBeLessThan(values()[MODIFIER_VALUE.SPRING_OFFSET] - 0.05);
  });

  test('the same chain at 30, 60 and 144 Hz frames, its root moving', async () => {
    // Still for 0.5 s (each rate's start at rest the same), then swinging
    const swing = (t: number) => {
      const s = t > 0.5 ? t - 0.5 : 0;
      root.position.set(0.4 * Math.sin(Math.PI * s), 0, 0.3 * Math.sin(2 * Math.PI * s));
      root.rotation.x = 0.5 * Math.sin(Math.PI * s);
    };
    const pointsAt = async (hz: number) => {
      await attachAsync({ stiffness: 0.05, damping: 0.05 });
      run(2.5, 1 / hz, swing);
      const points = pointsOf();
      world.deleteEntity(entityId);
      return points;
    };
    const at60 = await pointsAt(60);
    const at30 = await pointsAt(30);
    const at144 = await pointsAt(144);
    // Swinging: the tip well off the pose's
    expect(
      at60[5].distanceTo(new THREE.Vector3(0, 1.25, 0).applyMatrix4(rootMatrix()))
    ).toBeGreaterThan(0.1);
    // Measured: the tip 1.5 mm from the 60 Hz frames' at 30 Hz, 4.5 mm at 144 Hz (its steps' grid
    // starts at its first frame, 1/144 s, not 1/60), the root's lerp between frames the rest
    for (let i = 0; i < 6; i++) {
      expect(at30[i].distanceTo(at60[i])).toBeLessThan(0.01);
      expect(at144[i].distanceTo(at60[i])).toBeLessThan(0.01);
    }
    if (process.env.AEK_SPRING_FIGURES) {
      const off = (points: THREE.Vector3[]) =>
        Math.max(...points.map((point, i) => point.distanceTo(at60[i])));
      // eslint-disable-next-line no-console -- the measurement's figures, run only by hand
      console.info(
        `frames: 30 Hz ${(off(at30) * 1000).toFixed(2)} mm, 144 Hz ${(off(at144) * 1000).toFixed(2)} mm`
      );
    }
  });

  test('a long frame is stepped through, at most 0.25 s of it', async () => {
    await attachAsync({ stiffness: 0.1, damping: 0.1, rate: 120 });
    lieDown();
    run(1 / 60);
    run(0.1, 0.1);
    expect(values()[MODIFIER_VALUE.SPRING_STEPS]).toBe(12);
    run(1, 1);
    expect(values()[MODIFIER_VALUE.SPRING_STEPS]).toBe(30);
  });

  test('a limit holds the shown bones; the points swing past it', async () => {
    // Five joints of ±10°: at most 50° of the 90° the chain hangs through
    const hinge = { hinge: 'Z', twist: [-10, 10] } as const;
    const limits = { base: hinge, link1: hinge, link2: hinge, link3: hinge, link4: hinge };
    await attachAsync({ stiffness: 0, damping: 0.1 }, { limits });
    lieDown();
    run(3);
    for (const bone of [CHAIN.base, CHAIN.link1, CHAIN.link2, CHAIN.link3, CHAIN.link4]) {
      const local = new THREE.Quaternion().fromArray(data.pose, bone * 10 + 3);
      expect(Math.abs(local.x) + Math.abs(local.y)).toBeLessThan(1e-6);
      expect(2 * Math.asin(Math.abs(local.z))).toBeLessThanOrEqual((10 * Math.PI) / 180 + 1e-5);
    }
    // The simulated chain hangs; the bones can't follow it
    expect(stepTipOf().distanceTo(new THREE.Vector3(0, -1.25, 0))).toBeLessThan(0.02);
    expect(tipOf().distanceTo(stepTipOf())).toBeGreaterThan(0.1);
  });
});

// p405 Phase 3: the swing's figures, `AEK_SPRING_FIGURES=1` prints them

/** The tip's lag along x behind the pose's (m) each 60 Hz frame after the root, moving at 1 m/s
 * along +x for 0.3 s, stops; the chain upright, no gravity */
const swingSeries = async (spring: Partial<AnimSpringChainDef>) => {
  await attachAsync({ gravity: 0, ...spring });
  run(0.2);
  run(0.3, 1 / 60, (t) => root.position.set(t, 0, 0));
  const series: number[] = [];
  run(3, 1 / 60, () => series.push(tipOf().x - poseTipOf().x));
  world.deleteEntity(entityId);
  return series;
};

/** A swing's figures: its frequency (Hz, from its first three zero crossings), its largest offset
 * (cm) and the time from the stop it stays under a tenth of it (seconds) */
const swingFiguresOf = (series: readonly number[], dt = 1 / 60) => {
  const crossings: number[] = [];
  for (let i = 1; i < series.length; i++) {
    if (Math.sign(series[i]) !== Math.sign(series[i - 1])) crossings.push(i * dt);
  }
  const largest = Math.max(...series.map(Math.abs));
  let settle = 0;
  series.forEach((swing, i) => {
    if (Math.abs(swing) >= largest / 10) settle = (i + 1) * dt;
  });
  const frequency = crossings.length >= 3 ? 1 / (crossings[2] - crossings[0]) : 0;
  if (process.env.AEK_SPRING_SERIES) {
    // eslint-disable-next-line no-console -- the measurement's series, run only by hand
    console.info(
      series
        .filter((_, i) => i % 6 === 0)
        .map((v) => (v * 100).toFixed(1))
        .join(' ')
    );
  }
  return { frequency, largest: largest * 100, settle };
};

const printSwing = (name: string, figures: ReturnType<typeof swingFiguresOf>) => {
  if (!process.env.AEK_SPRING_FIGURES) return;
  // eslint-disable-next-line no-console -- the measurement's figures, run only by hand
  console.info(
    `${name}: ${figures.frequency.toFixed(2)} Hz, largest ${figures.largest.toFixed(1)} cm, under a tenth after ${figures.settle.toFixed(2)} s`
  );
};

describe("a SPRING_CHAIN's swing", () => {
  beforeEach(() => {
    setAnimationRuntime(graphTestRuntime);
    lodState.frame = 0;
  });
  afterEach(() => {
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
  });

  test('the same swing at every rate: its frequency, its reach and its decay', async () => {
    const at60 = swingFiguresOf(await swingSeries({ stiffness: 0.1, damping: 0.1 }));
    printSwing('rate 60', at60);
    const others: [number, ReturnType<typeof swingFiguresOf>][] = [];
    for (const rate of [30, 120, 144, 240]) {
      const figures = swingFiguresOf(await swingSeries({ stiffness: 0.1, damping: 0.1, rate }));
      printSwing(`rate ${rate}`, figures);
      others.push([rate, figures]);
    }
    for (const [, figures] of others) {
      expect(Math.abs(figures.frequency / at60.frequency - 1)).toBeLessThan(0.05);
      expect(Math.abs(figures.largest / at60.largest - 1)).toBeLessThan(0.2);
      expect(Math.abs(figures.settle - at60.settle)).toBeLessThan(0.15);
    }
  });

  test.skipIf(!process.env.AEK_SPRING_FIGURES)('the figures by stiffness and damping', async () => {
    for (const [stiffness, damping] of [
      [0.1, 0.1],
      [0.05, 0.1],
      [0.3, 0.1],
      [0.1, 0.03],
      [0.1, 0.3],
    ]) {
      const figures = swingFiguresOf(await swingSeries({ stiffness, damping }));
      printSwing(`stiffness ${stiffness}, damping ${damping}`, figures);
      expect(figures.largest).toBeGreaterThan(0);
    }
  });
});

describe('a SPRING_CHAIN under animation LOD', () => {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
  beforeEach(() => {
    setAnimationRuntime(graphTestRuntime);
    lodState.camera = camera;
    lodState.frame = 0;
  });
  afterEach(() => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
    lodState.camera = undefined;
  });

  test("its held frames' time stepped through at the next pose", async () => {
    await attachAsync({ stiffness: 0, damping: 0.1 });
    // A skinned mesh a metre round, for the LOD's screen size; posed every third frame
    const meshId = world.createEntity();
    const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    root.add(mesh);
    world.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
    (data.meshEntityIds as number[]).push(meshId);
    (data as { skinFrame: THREE.Object3D }).skinFrame = mesh;
    expect(setAnimationLod(entityId, { levels: [{ screenSize: 0, rate: 3 }] })).toBe(true);
    root.position.set(0, 0, -5);
    lieDown();
    run(0.5);
    // Each frame's count: -1 left untouched, a held frame
    const counts: number[] = [];
    const held = (n: number) => n === -1;
    for (let frame = 0; frame < 30; frame++) {
      values()[MODIFIER_VALUE.SPRING_STEPS] = -1;
      run(1 / 60);
      counts.push(values()[MODIFIER_VALUE.SPRING_STEPS]);
    }
    expect(counts.filter(held)).toHaveLength(20);
    expect(counts.filter((n) => !held(n)).every((n) => n === 3)).toBe(true);
    // And it hangs as at full rate
    run(5);
    expect(tipOf().distanceTo(new THREE.Vector3(0, -1.25, -5))).toBeLessThan(0.01);
    world.deleteEntity(meshId);
  });
});

describe('no allocation', () => {
  const FRAMES = 10_000;
  /** The heap's growth over `FRAMES` frames after as many to warm up, collected before (`gc`
   * exposed) */
  const measure = (frameOnce: (i: number) => void) => {
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    for (let i = 0; i < FRAMES; i++) frameOnce(i);
    gc();
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < FRAMES; i++) frameOnce(i);
    return process.memoryUsage().heapUsed - before;
  };
  // A boxed double a frame would be 10 000 × 16 B: 160 KB
  const MAX_GROWTH = 64 * 1024;

  afterEach(() => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
  });

  test('a spring adds nothing to a frame: a moving root, the wind from a Fact, blended, a limit, colliders', async () => {
    setAnimationRuntime(graphTestRuntime);
    const cone = { swing: 30 } as const;
    await attachAsync(
      {
        stiffness: 0.1,
        damping: 0.1,
        wind: { x: 1, z: 'gust' },
        radius: 0.02,
        colliders: [
          { bone: 'base', radius: 0.1, offset: [0.1, 0.6, 0] },
          { bone: 'base', end: 'link1', radius: 0.05, offset: [-0.2, 0, 0] },
        ],
      },
      { limits: { link2: cone, link3: cone } }
    );
    // The driver's own (a Fact's double and the root's setters box): its growth at weight 0, the
    // spring skipped, against at 0.7
    const frameOnce = (i: number) => {
      const t = (i % 1000) * 0.011;
      root.position.set(0.5 * Math.sin(t), 0, 0);
      root.rotation.set(0, t * 0.3, 0);
      setAnimationFact(entityId, 'gust', Math.sin(t * 2));
      animationSystem(world, i % 3 ? 1 / 144 : 1 / 30);
    };
    setAnimationFact(entityId, 'w', 0);
    const skipped = measure(frameOnce);
    setAnimationFact(entityId, 'w', 0.7);
    const sprung = measure(frameOnce);
    expect(values()[MODIFIER_VALUE.WEIGHT]).toBeCloseTo(0.7);
    expect(values()[MODIFIER_VALUE.SPRING_OFFSET]).toBeGreaterThan(0);
    // The sphere on the chain's line and the capsule at link1: both push every frame
    expect(values()[MODIFIER_VALUE.SPRING_HITS]).toBeGreaterThan(0);
    expect(sprung - skipped).toBeLessThan(MAX_GROWTH);
  });
});

// --- The colliders ---

/** The test chain and, off its base, `post` (at x 0.5, y -0.4) with `postTop` 0.2 along x and
 * 0.8 up from it (no roles): its clip `still` holds the chain's base, `sweep` moves the post from
 * x -1 to 1 at 0.7 m up over 2 s, then holds it there to 4 s */
const POST = 5;
const POST_TOP = 6;
const CHAIN_POST: TransferableAnimation = {
  ...GRAPH_TEST_CHAIN,
  rig: {
    ...GRAPH_TEST_CHAIN.rig,
    names: [...GRAPH_TEST_CHAIN.rig.names, 'post', 'postTop'],
    nodeIndices: Int32Array.of(1, 2, 3, 4, 5, 6, 7),
    // The post under the base: a top bone's x and z stay at rest (in place)
    parents: Int16Array.of(-1, 0, 1, 2, 3, CHAIN.base, POST),
    restTRS: Float32Array.of(
      ...GRAPH_TEST_CHAIN.rig.restTRS,
      ...[0.5, -0.4, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0.2, 0.8, 0, 0, 0, 0, 1, 1, 1, 1]
    ),
    morphOffsets: new Uint16Array(8),
  },
  clips: [
    GRAPH_TEST_CHAIN.clips[0],
    {
      name: 'sweep',
      buffer: writeClipBuffer([
        {
          target: POST,
          path: CLIP_TRACK_PATH.TRANSLATION,
          interpolation: CLIP_INTERPOLATION.LINEAR,
          times: Float32Array.of(0, 2, 4),
          values: Float32Array.of(-1, 0.7, 0, 1, 0.7, 0, 1, 0.7, 0),
        },
      ]),
    },
  ],
};

/** The shown points but the first: the chain's bones' origins and the tip */
const freePointsOf = () => pointsOf().slice(1);
/** The post's origin + `offset`, or `postTop`'s origin, in the world as the colliders take them:
 * from the clip's pose (the spring turns the base the post hangs from in the shown one; the base
 * holds still at the root's origin) */
const postAt = (offset = new THREE.Vector3(), isTop = false) => {
  const place = new THREE.Vector3().fromArray(data.pose, POST * 10).add(offset);
  if (isTop) place.add(new THREE.Vector3().fromArray(data.pose, POST_TOP * 10));
  return place.applyMatrix4(rootMatrix());
};

describe("a SPRING_CHAIN's colliders", () => {
  beforeEach(() => {
    setAnimationRuntime(graphTestRuntime);
    registerGraphTestImport('chainPost', CHAIN_POST);
  });
  afterEach(() => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
  });

  // Measured: the shown bones' deepest reach into the falling chain's sphere 0.48 mm, its
  // capsule 1.7 µm, the moving sphere 0.04 µm; the chain without the capsule 9.8 cm into its place
  /** Frames over `seconds`, the shown points' deepest reach into a collider (its radius + the
   * chain's less their nearest distance from its core, `core` this frame's), and the most hits */
  const runAgainst = (seconds: number, reach: number, core: () => THREE.Line3) => {
    let deepest = -Infinity;
    let hits = 0;
    run(seconds, 1 / 60, () => {
      // Read after the last frame: the first call sees the pose before any frame
      if (!data.graph || values()[MODIFIER_VALUE.SPRING_RESET]) return;
      const line = core();
      const near = new THREE.Vector3();
      for (const point of freePointsOf()) {
        line.closestPointToPoint(point, true, near);
        deepest = Math.max(deepest, reach - near.distanceTo(point));
      }
      hits = Math.max(hits, values()[MODIFIER_VALUE.SPRING_HITS]);
    });
    return { deepest, hits };
  };

  test('a sphere at its bone + its offset keeps the falling chain out, the chain’s radius too', async () => {
    await attachAsync(
      {
        stiffness: 0,
        damping: 0.1,
        radius: 0.05,
        colliders: [{ bone: 'post', radius: 0.25, offset: [0.1, 0.5, 0] }],
      },
      {},
      'chainPost'
    );
    lieDown();
    run(1 / 60);
    // At world (0.1, -0.6, 0), in the chain's fall
    const centre = postAt(new THREE.Vector3(0.1, 0.5, 0));
    expect(centre.distanceTo(new THREE.Vector3(0.1, -0.6, 0))).toBeLessThan(1e-5);
    const { deepest, hits } = runAgainst(4, 0.3, () => new THREE.Line3(centre, centre));
    expect(hits).toBeGreaterThan(0);
    expect(deepest).toBeLessThan(1e-3);
    // Resting on it: off the free hang
    expect(tipOf().distanceTo(new THREE.Vector3(0, -1.25, 0))).toBeGreaterThan(0.1);
    expect(values()[MODIFIER_VALUE.SPRING_HITS]).toBeGreaterThan(0);
  });

  test('a capsule from its bone to its end keeps it out; a chain without one falls through', async () => {
    const capsule = { bone: 'post', end: 'postTop', radius: 0.1 } as const;
    await attachAsync({ stiffness: 0, damping: 0.1, colliders: [capsule] }, {}, 'chainPost');
    lieDown();
    run(1 / 60);
    // From world (-0.4, -0.5) to (0.4, -0.7): across the chain's hang
    const core = () => new THREE.Line3(postAt(), postAt(undefined, true));
    expect(core().start.distanceTo(new THREE.Vector3(-0.4, -0.5, 0))).toBeLessThan(1e-5);
    expect(core().end.distanceTo(new THREE.Vector3(0.4, -0.7, 0))).toBeLessThan(1e-5);
    const { deepest, hits } = runAgainst(4, 0.1, core);
    expect(hits).toBeGreaterThan(0);
    expect(deepest).toBeLessThan(1e-3);
    world.deleteEntity(entityId);

    await attachAsync({ stiffness: 0, damping: 0.1 }, {}, 'chainPost');
    lieDown();
    run(1 / 60);
    const free = runAgainst(4, 0.1, core);
    expect(free.deepest).toBeGreaterThan(0.05);
    expect(values()[MODIFIER_VALUE.SPRING_HITS]).toBe(0);
  });

  test('a collider moving into a resting chain pushes it aside; gone, the chain comes back', async () => {
    await attachAsync(
      {
        stiffness: 0.3,
        damping: 0.2,
        gravity: 0,
        colliders: [{ bone: 'post', radius: 0.15 }],
      },
      {},
      'chainPost',
      'sweep'
    );
    run(1 / 60);
    let offset = 0;
    const { deepest, hits } = runAgainst(2, 0.15, () => {
      offset = Math.max(offset, values()[MODIFIER_VALUE.SPRING_OFFSET]);
      const centre = postAt();
      return new THREE.Line3(centre, centre);
    });
    expect(hits).toBeGreaterThan(0);
    expect(offset).toBeGreaterThan(0.1);
    expect(deepest).toBeLessThan(1e-3);
    // Past it, held at x 1: back on the pose
    run(1.9);
    expect(values()[MODIFIER_VALUE.SPRING_OFFSET]).toBeLessThan(1e-3);
    expect(values()[MODIFIER_VALUE.SPRING_HITS]).toBe(0);
  });
});
