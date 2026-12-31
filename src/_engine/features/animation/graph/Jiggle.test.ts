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
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { setAnimationLod } from '../AnimationLodApi';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { TransferableAnimation } from '../AnimationGLTF';
import type { AnimationData, AnimationRig } from '../AnimationTypes';
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, writeClipBuffer } from '../ClipFormat';
import { JIGGLE_SOLVE, JIGGLE_STATE_FLOATS } from '../JiggleSpring';
import { defineAnimGraph, setAnimationFact, setAnimationGraphAsync } from './AnimGraphApi';
import { compileAnimGraph } from './AnimGraphCompile';
import { MODIFIER_VALUE } from './AnimGraphSeam';
import type { AnimJiggleDef } from './AnimGraphTypes';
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

// p405 Phase 2: the JIGGLE's attach on the test chain (bones by name) and the full test humanoid
// (by role); its frame on the test chain (on `link2`, its tip link3's origin) through the animation
// system, as a game runs it. `AEK_JIGGLE_FIGURES=1` prints the swing's figures.

const chainRig = GRAPH_TEST_CHAIN.rig as AnimationRig;
const humanoidRig = GRAPH_TEST_HUMANOID_FULL.rig as AnimationRig;

/** One AnimState and `jiggles` (on `link2` by default) */
const jiggling = (...jiggles: Partial<AnimJiggleDef>[]) =>
  compileAnimGraph({
    facts: {},
    layers: [
      { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'still' } }] },
    ],
    modifiers: jiggles.map((jiggle) => ({ type: 'JIGGLE', bone: 'link2', ...jiggle })),
  });

/** The made modifiers, or a failure with the attach's problem */
const made = (...args: Parameters<typeof createPoseModifiers>) => {
  const result = createPoseModifiers(...args);
  if (typeof result === 'string') throw new Error(result);
  return result.modifiers;
};

const solveTipOf = (solve: Float64Array) => [
  ...solve.subarray(JIGGLE_SOLVE.TIP_X, JIGGLE_SOLVE.TIP_Z + 1),
];

describe("a JIGGLE's attach", () => {
  test('takes its bone, its settings and an empty state; its chain the bone and its ancestors', () => {
    const [jiggle] = made(
      jiggling({ stiffness: 0.3, damping: 0.05, maxOffset: 0.02, maxAngle: 30, rate: 120 }),
      chainRig,
      undefined
    );
    expect(jiggle.bones).toEqual(Int16Array.of(CHAIN.link2));
    expect(jiggle.chain).toEqual(Int16Array.of(CHAIN.base, CHAIN.link1, CHAIN.link2));
    const solve = jiggle.solve!;
    expect(solve[JIGGLE_SOLVE.STIFFNESS]).toBe(0.3);
    expect(solve[JIGGLE_SOLVE.DAMPING]).toBe(0.05);
    expect(solve[JIGGLE_SOLVE.STEP]).toBe(1 / 120);
    expect(solve[JIGGLE_SOLVE.MAX_OFFSET]).toBe(0.02);
    expect(solve[JIGGLE_SOLVE.MAX_ANGLE]).toBeCloseTo(Math.PI / 6, 12);
    // A bone's pivot is its origin
    expect([...solve.subarray(JIGGLE_SOLVE.PIVOT_X, JIGGLE_SOLVE.PIVOT_Z + 1)]).toEqual([0, 0, 0]);
    expect(jiggle.state).toHaveLength(JIGGLE_STATE_FLOATS);
    expect(jiggle.state!.every((value) => value === 0)).toBe(true);
    expect(jiggle.limits).toBeNull();
    expect(jiggle.casts).toBeNull();
  });

  test('its default tip: its first child’s rest place, else its own segment continued; a point or a socket over it', () => {
    const solveOf = (jiggle: Partial<AnimJiggleDef>, sockets = {}) =>
      made(jiggling(jiggle), chainRig, undefined, { sockets })[0].solve!;
    // link2's child is link3, 0.25 m up; link4 has none: its 0.25 m from link3 continued
    expect(solveTipOf(solveOf({}))).toEqual([0, 0.25, 0]);
    expect(solveTipOf(solveOf({ bone: 'link4' }))).toEqual([0, 0.25, 0]);
    expect(solveTipOf(solveOf({ tip: [0.1, 0.2, 0] }))).toEqual([0.1, 0.2, 0]);
    const sockets = { earTip: { bone: 'link2', position: { x: 0, y: 0.3, z: 0.05 } } };
    expect(solveTipOf(solveOf({ tip: 'earTip' }, sockets))).toEqual([0, 0.3, 0.05]);
  });

  test('its bone by role', () => {
    const graph = compileAnimGraph({
      facts: {},
      layers: [
        { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'walk' } }] },
      ],
      modifiers: [{ type: 'JIGGLE', bone: 'HEAD' }],
    });
    const [jiggle] = made(graph, humanoidRig, HUMANOID_FULL_ROLES);
    expect(jiggle.bones).toEqual(Int16Array.of(HUMANOID_FULL.head));
    expect([...jiggle.chain]).toContain(HUMANOID_FULL.neck);
    // The head has no child: its segment from the neck continued
    expect(Math.hypot(...solveTipOf(jiggle.solve!))).toBeGreaterThan(0);
  });

  test('refuses a bone or a tip socket the rig lacks, a socket on another bone, and a bone with no tip and no offset', () => {
    const problemOf = (jiggle: Partial<AnimJiggleDef>, rig = chainRig, sockets = {}) =>
      createPoseModifiers(jiggling(jiggle), rig, undefined, { sockets });
    expect(problemOf({ bone: 'ear' })).toBe(
      'modifiers[0] (JIGGLE) names the bone "ear", which the rig hasn\'t'
    );
    expect(problemOf({ bone: 'HEAD' })).toBe(
      "modifiers[0] (JIGGLE) needs the bone role HEAD: the instance has no role map (its import's *.rig.json, or the roles option)"
    );
    expect(problemOf({ tip: 'earTip' })).toBe(
      'modifiers[0] (JIGGLE) its tip names the socket "earTip", which the rig\'s sockets haven\'t (its *.rig.json, or the sockets option)'
    );
    const elsewhere = { earTip: { bone: 'link3', position: { x: 0, y: 0.1, z: 0 } } };
    expect(problemOf({ tip: 'earTip' }, chainRig, elsewhere)).toBe(
      'modifiers[0] (JIGGLE) its tip\'s socket "earTip" is on "link3", not on its bone "link2"'
    );
    // A leaf at its parent's origin: nothing to turn it by
    const flat: AnimationRig = { ...chainRig, restTRS: chainRig.restTRS.slice() };
    flat.restTRS.set([0, 0, 0], CHAIN.link4 * 10);
    expect(problemOf({ bone: 'link4' }, flat)).toBe(
      'modifiers[0] (JIGGLE) its bone "link4" has no child and no length of its own, and no maxOffset: give it a tip'
    );
    // With an offset it moves, turning nothing
    expect(problemOf({ bone: 'link4', maxOffset: 0.02 }, flat)).not.toBeTypeOf('string');
  });
});

// --- The frame ---

/** The test chain with `wave`: still for 1 s, then link1 turned about z, ±30° once a second */
const WAVE_KEYS = Array.from({ length: 51 }, (_, i) => i * 0.1);
const CHAIN_WAVE: TransferableAnimation = {
  ...GRAPH_TEST_CHAIN,
  clips: [
    GRAPH_TEST_CHAIN.clips[0],
    {
      name: 'wave',
      buffer: writeClipBuffer([
        {
          target: CHAIN.link1,
          path: CLIP_TRACK_PATH.ROTATION,
          interpolation: CLIP_INTERPOLATION.LINEAR,
          times: Float32Array.from(WAVE_KEYS),
          values: Float32Array.from(
            WAVE_KEYS.flatMap((t) => {
              const half = t < 1 ? 0 : (Math.sin((t - 1) * 2 * Math.PI) * Math.PI) / 12;
              return [0, 0, Math.sin(half), Math.cos(half)];
            })
          ),
        },
      ]),
    },
  ],
};
registerGraphTestImport('chainWave', CHAIN_WAVE);

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

/** One AnimState playing the slot `motion` and a jiggle on `link2` at the Fact `w`'s weight */
const jiggleGraph = (jiggle: Partial<AnimJiggleDef>) =>
  defineAnimGraph({
    facts: { w: { type: 'NUMBER', default: 1 } },
    layers: [
      { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'motion' } }] },
    ],
    modifiers: [{ weight: 'w', bone: 'link2', ...jiggle, type: 'JIGGLE' }],
  });

/** The jiggle on an instance of `importId` playing `clip` */
const attachAsync = async (jiggle: Partial<AnimJiggleDef>, importId = 'chain', clip = 'still') => {
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world, undefined, importId));
  const isAttached = await setAnimationGraphAsync(entityId, jiggleGraph(jiggle), {
    clips: { motion: clip },
  });
  expect(isAttached).toBe(true);
};

const values = () => data.graph!.modifiers[0].values;
const stateOf = () => data.graph!.modifiers[0].state!;
const rootMatrix = () => {
  root.updateWorldMatrix(true, false);
  return root.matrixWorld;
};
/** A bone's origin in the world */
const boneAt = (bone: number) =>
  new THREE.Vector3()
    .applyMatrix4(new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16))
    .applyMatrix4(rootMatrix());
/** link2's origin and its tip (link3's origin) */
const originOf = () => boneAt(CHAIN.link2);
const tipOf = () => boneAt(CHAIN.link3);
/** The pose's, on the still clip: the chain straight up its root's +y */
const poseOriginOf = () => new THREE.Vector3(0, 0.5, 0).applyMatrix4(rootMatrix());
const poseTipOf = () => new THREE.Vector3(0, 0.75, 0).applyMatrix4(rootMatrix());
/** The shown bone's angle from the pose's (radians), signed by its tip's lead along the world's x */
const swingOf = () => {
  const shown = tipOf().sub(originOf());
  const posed = poseTipOf().sub(poseOriginOf());
  const angle = shown.angleTo(posed);
  return tipOf().x < poseTipOf().x ? -angle : angle;
};

/** Frames over `seconds` at `dt` a frame, `each` first with the time the frame shows */
const run = (seconds: number, dt = 1 / 60, each?: (t: number) => void) => {
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i++) {
    each?.((i + 1) * dt);
    lodState.frame++;
    animationSystem(world, dt);
  }
};

/** The swing after a stop (the root 0.3 s at 1 m/s along +x) over 3 s, each frame's */
const recordSwing = (dt = 1 / 60) => {
  run(0.3, dt, (t) => root.position.set(t, 0, 0));
  const series: number[] = [];
  run(3, dt, () => series.push(swingOf()));
  return series;
};

/** A swing's figures: its frequency (Hz, from its first three zero crossings), its largest angle
 * (degrees) and the time from the stop it stays under a tenth of it (seconds) */
const figuresOf = (series: readonly number[], dt = 1 / 60) => {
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
  return { frequency, largest: (largest * 180) / Math.PI, settle };
};

const printFigures = (name: string, figures: ReturnType<typeof figuresOf>) => {
  if (!process.env.AEK_JIGGLE_FIGURES) return;
  // eslint-disable-next-line no-console -- the measurement's figures, run only by hand
  console.info(
    `${name}: ${figures.frequency.toFixed(2)} Hz, largest ${figures.largest.toFixed(1)}°, under a tenth after ${figures.settle.toFixed(2)} s`
  );
};

describe("a JIGGLE's frame", () => {
  beforeEach(() => {
    setAnimationRuntime(graphTestRuntime);
    lodState.frame = 0;
  });
  afterEach(() => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
  });

  test('on the pose at rest; a move and a stop swing it back to the pose: about 3 Hz, gone in under a second', async () => {
    await attachAsync({});
    run(0.5);
    expect(values()[MODIFIER_VALUE.JIGGLE_ANGLE]).toBeLessThan(1e-9);
    expect(tipOf().distanceTo(poseTipOf())).toBeLessThan(1e-6);
    // The start lags: the tip behind (-x), then the stop swings it ahead
    run(0.1, 1 / 60, (t) => root.position.set(t, 0, 0));
    expect(swingOf()).toBeLessThan(-0.05);
    root.position.set(0, 0, 0);
    run(1);
    const figures = figuresOf(recordSwing());
    printFigures('the defaults (0.1, 0.1)', figures);
    expect(figures.frequency).toBeGreaterThan(2.7);
    expect(figures.frequency).toBeLessThan(3.3);
    expect(figures.settle).toBeLessThan(1);
    // Back on the pose: its origin never left it (no maxOffset)
    expect(Math.abs(swingOf())).toBeLessThan(1e-3);
    expect(originOf().distanceTo(poseOriginOf())).toBeLessThan(1e-6);
    expect(values()[MODIFIER_VALUE.JIGGLE_OFFSET]).toBeLessThan(1e-9);
  });

  test('the stiffness sets the swing’s rate, the damping how long it lasts', async () => {
    const swingOfJiggle = async (jiggle: Partial<AnimJiggleDef>) => {
      await attachAsync(jiggle);
      run(0.5);
      const figures = figuresOf(recordSwing());
      printFigures(`stiffness ${jiggle.stiffness}, damping ${jiggle.damping}`, figures);
      world.deleteEntity(entityId);
      getAnimationInstances(world).entityIds.length = 0;
      getAnimationInstances(world).data.length = 0;
      return figures;
    };
    const soft = await swingOfJiggle({ stiffness: 0.05, damping: 0.1 });
    const stiff = await swingOfJiggle({ stiffness: 0.4, damping: 0.1 });
    const lively = await swingOfJiggle({ stiffness: 0.1, damping: 0.03 });
    const dead = await swingOfJiggle({ stiffness: 0.1, damping: 0.3 });
    // About 9.5 × √stiffness Hz
    expect(soft.frequency).toBeCloseTo(9.5 * Math.sqrt(0.05), 0);
    expect(stiff.frequency).toBeGreaterThan(soft.frequency * 2);
    expect(lively.settle).toBeGreaterThan(dead.settle * 2);
    expect(stiff.largest).toBeLessThan(soft.largest);
    await attachAsync({});
  });

  test('maxOffset: the origin on the pose at 0, lagging it within the offset over 0', async () => {
    await attachAsync({ maxOffset: 0.04 });
    run(0.5);
    let farthest = 0;
    run(0.6, 1 / 60, (t) => {
      root.position.set(t < 0.3 ? t * 2 : 0.6, 0, 0);
    });
    run(1, 1 / 60, () => {
      farthest = Math.max(farthest, originOf().distanceTo(poseOriginOf()));
    });
    expect(farthest).toBeGreaterThan(0.01);
    expect(farthest).toBeLessThan(0.04 + 1e-6);
    // The bones below it follow it
    expect(boneAt(CHAIN.link4).distanceTo(originOf())).toBeCloseTo(0.5, 5);
  });

  test('maxAngle holds it under a hard move', async () => {
    await attachAsync({ maxAngle: 20, stiffness: 0.02, damping: 0 });
    run(0.5);
    let largest = 0;
    run(1, 1 / 60, (t) => {
      root.position.set(Math.sin(t * 20) * 0.3, 0, 0);
      largest = Math.max(largest, values()[MODIFIER_VALUE.JIGGLE_ANGLE]);
    });
    expect((largest * 180) / Math.PI).toBeGreaterThan(19.9);
    expect((largest * 180) / Math.PI).toBeLessThan(20 + 1e-6);
    expect(Math.abs((swingOf() * 180) / Math.PI)).toBeLessThan(20 + 1e-4);
  });

  test('a clip turning its parent swings it, the root still; at stiffness 1 it lags less', async () => {
    const lagOf = async (stiffness: number) => {
      await attachAsync({ stiffness }, 'chainWave', 'wave');
      let largest = 0;
      run(3, 1 / 60, () => {
        largest = Math.max(largest, values()[MODIFIER_VALUE.JIGGLE_ANGLE]);
      });
      world.deleteEntity(entityId);
      getAnimationInstances(world).entityIds.length = 0;
      getAnimationInstances(world).data.length = 0;
      return largest;
    };
    const soft = await lagOf(0.1);
    const stiff = await lagOf(1);
    expect(soft).toBeGreaterThan(0.05);
    expect(stiff).toBeLessThan(soft / 2);
    await attachAsync({});
  });

  test('a teleport, a settle and weight 0 start afresh; under 1 it swings part of the way', async () => {
    await attachAsync({});
    run(0.5);
    run(0.2, 1 / 60, (t) => root.position.set(t, 0, 0));
    // 0.3 m in a 60 Hz frame swings; 5 m starts afresh on the pose
    root.position.x += 0.3;
    run(1 / 60);
    expect(values()[MODIFIER_VALUE.JIGGLE_RESET]).toBe(0);
    root.position.x += 5;
    run(1 / 60);
    expect(values()[MODIFIER_VALUE.JIGGLE_RESET]).toBe(1);
    expect(tipOf().distanceTo(poseTipOf())).toBeLessThan(1e-6);
    // Hidden, shown again: settled
    run(0.2, 1 / 60, (t) => root.position.set(5 + t, 0, 0));
    root.visible = false;
    run(1 / 60);
    root.visible = true;
    run(1 / 60);
    expect(values()[MODIFIER_VALUE.JIGGLE_RESET]).toBe(1);
    // Weight 0: the state cleared
    setAnimationFact(entityId, 'w', 0);
    run(1 / 60);
    expect(values()[MODIFIER_VALUE.WEIGHT]).toBe(0);
    expect(stateOf().every((value) => value === 0)).toBe(true);
    // Half: the bone halfway to the spring's direction
    setAnimationFact(entityId, 'w', 0.5);
    run(1 / 60);
    run(0.1, 1 / 60, (t) => root.position.set(5.2 + t, 0, 0));
    const shown = Math.abs(swingOf());
    expect(shown).toBeGreaterThan(0.02);
    expect(shown).toBeCloseTo(values()[MODIFIER_VALUE.JIGGLE_ANGLE] / 2, 3);
  });

  test('the same swing at 30, 60 and 120 Hz frames, the root moving and turning', async () => {
    const tipAt = async (dt: number) => {
      await attachAsync({});
      run(0.5, dt);
      const tips: THREE.Vector3[] = [];
      // After each frame at 1/30 s steps of the time, each rate's frames landing on them
      const frames = Math.round(1 / 30 / dt);
      for (let frame = 1; frame <= Math.round(1.5 / dt); frame++) {
        const t = frame * dt;
        root.position.set(0.3 * Math.sin(t * 4), 0, 0.2 * t);
        root.rotation.set(0, t * 0.5, 0);
        lodState.frame++;
        animationSystem(world, dt);
        if (frame % frames === 0) tips.push(tipOf());
      }
      world.deleteEntity(entityId);
      getAnimationInstances(world).entityIds.length = 0;
      getAnimationInstances(world).data.length = 0;
      return tips;
    };
    const at60 = await tipAt(1 / 60);
    const at30 = await tipAt(1 / 30);
    const at120 = await tipAt(1 / 120);
    let far30 = 0;
    let far120 = 0;
    for (let i = 0; i < at30.length; i++) {
      far30 = Math.max(far30, at30[i].distanceTo(at60[i]));
      far120 = Math.max(far120, at120[i].distanceTo(at60[i]));
    }
    if (process.env.AEK_JIGGLE_FIGURES) {
      // eslint-disable-next-line no-console -- the measurement's figures, run only by hand
      console.info(
        `30 Hz frames ${(far30 * 1000).toFixed(2)} mm, 120 ${(far120 * 1000).toFixed(2)} mm from 60's`
      );
    }
    expect(far30).toBeLessThan(0.002);
    expect(far120).toBeLessThan(0.002);
    await attachAsync({});
  });

  test('a long frame is stepped through, at most 0.25 s of it', async () => {
    await attachAsync({ rate: 120 });
    run(0.5);
    run(0.1, 0.1);
    expect(values()[MODIFIER_VALUE.JIGGLE_STEPS]).toBe(12);
    run(1, 1);
    expect(values()[MODIFIER_VALUE.JIGGLE_STEPS]).toBe(30);
  });
});

describe('a JIGGLE under animation LOD', () => {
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
    await attachAsync({});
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
    run(0.5);
    const counts: number[] = [];
    const held = (n: number) => n === -1;
    for (let frame = 0; frame < 30; frame++) {
      values()[MODIFIER_VALUE.JIGGLE_STEPS] = -1;
      run(1 / 60, 1 / 60, () => root.position.set(frame * 0.01, 0, -5));
      counts.push(values()[MODIFIER_VALUE.JIGGLE_STEPS]);
    }
    expect(counts.filter(held)).toHaveLength(20);
    expect(counts.filter((n) => !held(n)).every((n) => n === 3)).toBe(true);
    expect(values()[MODIFIER_VALUE.JIGGLE_ANGLE]).toBeGreaterThan(0.01);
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

  test('a jiggle adds nothing to a frame: a moving, turning root, an offset, its cone, blended', async () => {
    setAnimationRuntime(graphTestRuntime);
    await attachAsync({ maxOffset: 0.03, maxAngle: 15, stiffness: 0.05, damping: 0.02 });
    // The driver's own (a Fact's double and the root's setters box): its growth at weight 0, the
    // jiggle skipped, against at 0.7
    const frameOnce = (i: number) => {
      const t = (i % 1000) * 0.011;
      root.position.set(0.5 * Math.sin(t * 3), 0, 0);
      root.rotation.set(0, t * 0.3, 0);
      animationSystem(world, i % 3 ? 1 / 144 : 1 / 30);
    };
    setAnimationFact(entityId, 'w', 0);
    const skipped = measure(frameOnce);
    setAnimationFact(entityId, 'w', 0.7);
    const jiggled = measure(frameOnce);
    expect(values()[MODIFIER_VALUE.WEIGHT]).toBeCloseTo(0.7);
    expect(values()[MODIFIER_VALUE.JIGGLE_ANGLE]).toBeGreaterThan(0);
    expect(values()[MODIFIER_VALUE.JIGGLE_OFFSET]).toBeGreaterThan(0);
    expect(jiggled - skipped).toBeLessThan(MAX_GROWTH);
  });
});
