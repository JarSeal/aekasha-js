import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import {
  defineAnimGraph,
  setAnimationClipSet,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import type { AnimGraphDef, AnimModifierDef, BoneRoleMap } from './AnimGraphTypes';
import {
  ARM,
  createGraphTestInstance,
  GRAPH_TEST_CLIPS,
  graphTestRuntime,
  HUMANOID_ROLES,
  LEG,
  SPINE,
} from './AnimGraphTestRig';
import { setAnimationBoneListsEnabled } from './BoneLists';

// p388 Phase 2 section 3: a graph's pose with the layers' bone lists is its pose without them,
// frame by frame: the same graph on two instances, one attached with the lists off (every bone,
// the code without lists), driven alike

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
const DT = 1 / 30;
/** The lists' poses differ from the full ones by rounding alone: a left-out bone's rest against
 * the rest resolved (× the weights' total ÷ it) */
const TOLERANCE = 1e-5;

type Twin = { id: number; data: AnimationData };
let twins: Twin[] = [];

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  warn.mockClear();
});

afterEach(() => {
  setAnimationBoneListsEnabled(true);
  for (const { id } of twins) world.deleteEntity(id);
  twins = [];
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** The graph on two instances of the import: the first without lists, the second with them. The
 * one with lists is made first, so it's evaluated first: the combine's scratch it reads outside
 * its list is the other's last frame, not this one's */
const attachTwinsAsync = async (
  graph: AnimGraphDef,
  opts: { importId?: 'character' | 'humanoid'; clips?: Record<string, string>; roles?: BoneRoleMap }
) => {
  for (const isEnabled of [true, false]) {
    setAnimationBoneListsEnabled(isEnabled);
    const { id, instance } = createGraphTestInstance(world, undefined, opts.importId);
    const isAttached = await setAnimationGraphAsync(id, graph, {
      clips: opts.clips ?? GRAPH_TEST_CLIPS,
      roles: opts.roles,
    });
    expect(isAttached).toBe(true);
    twins.unshift({ id, data: instance });
  }
  setAnimationBoneListsEnabled(true);
  expect(twins[0].data.graph!.layers.every((layer) => layer.bones === null)).toBe(true);
};

const expectSame = (a: Float32Array, b: Float32Array, frame: number) => {
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) > TOLERANCE) {
      expect.fail(`frame ${frame}: [${i}] ${a[i]} without lists, ${b[i]} with them`);
    }
  }
};

/** Runs `frames` frames, `drive` writing each one's Facts (on both), comparing the poses and the
 * bones' matrices */
const runCompared = (
  frames: number,
  drive: (frame: number, set: (name: string, value: number | boolean | string) => void) => void
) => {
  for (let frame = 0; frame < frames; frame++) {
    drive(frame, (name, value) => {
      for (const { id } of twins) setAnimationFact(id, name, value);
    });
    animationSystem(world, DT);
    const [without, withLists] = twins.map(({ data }) => data);
    expectSame(without.pose, withLists.pose, frame);
    expectSame(without.worldMatrices, withLists.worldMatrices, frame);
  }
};

/** The bones in a layer's list of the instance with lists */
const listOf = (layer: number) => Array.from(twins[1].data.graph!.layers[layer].bones!.indices);

/** The base walks the leg (idle ↔ walk: an `INERTIALIZE` in, a `FROZEN` out); a `LOCAL` layer on
 * the arm waves it (an `INERTIALIZE` in, a crossfade out). Neither moves the root or the spine. */
const ARM_LAYER = defineAnimGraph({
  facts: { speed: { type: 'NUMBER' }, wave: { type: 'BOOL' } },
  masks: { arm: [{ bone: 'arm', weight: 0.8 }] },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'walk', motion: { slot: 'walk' } },
      ],
      transitions: [
        { from: 'idle', to: 'walk', when: 'speed > 0.5', duration: 0.3, kind: 'INERTIALIZE' },
        { from: 'walk', to: 'idle', when: 'speed <= 0.5', duration: 0.3, kind: 'FROZEN' },
      ],
    },
    {
      name: 'arm',
      mask: 'arm',
      entry: 'still',
      states: [
        { name: 'still', motion: { slot: 'idle' } },
        { name: 'wave', motion: { slot: 'wave' } },
      ],
      transitions: [
        { from: 'still', to: 'wave', when: 'wave', duration: 0.2, kind: 'INERTIALIZE' },
        { from: 'wave', to: 'still', when: '!wave', duration: 0.2 },
      ],
    },
  ],
});

/** Speed up and back down, the wave on and off in between */
const walkAndWave = (frame: number, set: (name: string, value: number | boolean) => void) => {
  set('speed', frame < 40 ? frame / 20 : Math.max(0, (80 - frame) / 20));
  set('wave', frame % 30 > 10);
};

describe("a graph's bone lists", () => {
  test('leave out the bones no clip moves, which hold their rest pose: the pose is the same', async () => {
    await attachTwinsAsync(ARM_LAYER, {});
    expect(listOf(0)).toEqual([ARM, LEG]);
    expect(listOf(1)).toEqual([ARM]);
    runCompared(90, walkAndWave);
    // The root and the spine at rest
    const { pose } = twins[1].data;
    const { restTRS } = twins[1].data.rig;
    expect(Array.from(pose.subarray(0, 20))).toEqual(Array.from(restTRS.subarray(0, 20)));
  });

  test('a MESH layer, an additive one with a rebased AnimState and a turn: the same pose', async () => {
    const graph = defineAnimGraph({
      facts: {
        speed: { type: 'NUMBER' },
        lean: { type: 'BOOL' },
        hit: { type: 'BOOL' },
        turn: { type: 'NUMBER' },
      },
      masks: {
        upper: [
          { bone: 'spine', weight: 0.5 },
          { bone: 'arm', weight: 1 },
        ],
      },
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' } },
            { name: 'walk', motion: { slot: 'walk' } },
          ],
          transitions: [
            { from: 'idle', to: 'walk', when: 'speed > 0.5', duration: 0.2 },
            { from: 'walk', to: 'idle', when: 'speed <= 0.5', duration: 0.2 },
          ],
        },
        {
          name: 'upper',
          mask: 'upper',
          space: 'MESH',
          entry: 'wave',
          states: [
            { name: 'wave', motion: { slot: 'wave' } },
            { name: 'lean', motion: { slot: 'lean' } },
          ],
          transitions: [
            { from: 'wave', to: 'lean', when: 'lean', duration: 0.25, kind: 'INERTIALIZE' },
            { from: 'lean', to: 'wave', when: '!lean', duration: 0.25, kind: 'FROZEN' },
          ],
        },
        {
          name: 'add',
          mask: 'upper',
          space: 'MESH',
          blend: 'ADDITIVE',
          reference: { slot: 'lean', time: 0 },
          entry: 'off',
          states: [
            { name: 'off', motion: { slot: 'lean' }, speed: 0 },
            { name: 'hit', motion: { slot: 'jump' }, reference: 'START', turn: 'turn' },
          ],
          transitions: [
            { from: 'off', to: 'hit', when: 'hit', duration: 0.1 },
            { from: 'hit', to: 'off', when: '!hit', duration: 0.1, kind: 'INERTIALIZE' },
          ],
        },
      ],
    });
    await attachTwinsAsync(graph, {});
    runCompared(90, (frame, set) => {
      set('speed', frame < 45 ? frame / 20 : 0);
      set('lean', frame % 40 > 15);
      set('hit', frame % 25 > 12);
      set('turn', Math.sin(frame / 7));
    });
  });

  test("a MESH layer's list holds its bones' ancestors, which the base moves", async () => {
    const graph = defineAnimGraph({
      facts: { wave: { type: 'BOOL' } },
      masks: { arm: [{ bone: 'arm', weight: 0.7 }] },
      layers: [
        { name: 'base', entry: 'lean', states: [{ name: 'lean', motion: { slot: 'jump' } }] },
        {
          name: 'arm',
          mask: 'arm',
          space: 'MESH',
          entry: 'still',
          states: [
            { name: 'still', motion: { slot: 'idle' } },
            { name: 'wave', motion: { slot: 'wave' } },
          ],
          transitions: [{ from: 'still', to: 'wave', when: 'wave', duration: 0.2 }],
        },
      ],
    });
    await attachTwinsAsync(graph, {});
    // The arm and its ancestors; the leg (the idle's, filtered out of the arm layer) in the base's
    expect(listOf(1)).toEqual([0, SPINE, ARM]);
    runCompared(40, (frame, set) => set('wave', frame > 5));
  });

  test("a clip set's swap makes the lists again: a bone it moves taken in, then left out at rest", async () => {
    await attachTwinsAsync(ARM_LAYER, {});
    expect(listOf(0)).not.toContain(SPINE);
    runCompared(60, (frame, set) => {
      // The idle leaning the spine, blended in, then taken off, blended out
      if (frame === 10 || frame === 40) {
        twins.forEach(({ id }, i) => {
          setAnimationBoneListsEnabled(i === 1);
          const set = frame === 10 ? { clips: { idle: 'lean' } } : null;
          expect(setAnimationClipSet(id, 'lean', set, { blend: 0.2 })).toBe(true);
        });
        expect(twins[0].data.graph!.layers[0].bones).toBe(null);
        expect(listOf(0).includes(SPINE)).toBe(frame === 10);
      }
      walkAndWave(frame, set);
    });
    const { pose, rig } = twins[1].data;
    expect(Array.from(pose.subarray(SPINE * 10, SPINE * 10 + 10))).toEqual(
      Array.from(rig.restTRS.subarray(SPINE * 10, SPINE * 10 + 10))
    );
  });

  test("the pose modifiers' bones are in the base's list: the same pose", async () => {
    const modifiers: AnimModifierDef[] = [
      { type: 'STRIDE_WARP' },
      { type: 'ORIENTATION_WARP', direction: { left: 'left', forward: 'forward' } },
      { type: 'AIM_YAW', yaw: 'aim', layer: 'over' },
    ];
    const graph = defineAnimGraph({
      facts: {
        speed: { type: 'NUMBER' },
        left: { type: 'NUMBER' },
        forward: { type: 'NUMBER' },
        aim: { type: 'NUMBER' },
      },
      layers: [
        {
          name: 'base',
          entry: 'walk',
          states: [
            { name: 'walk', motion: { slot: 'walk' }, match: { speed: 'speed', clamp: [1, 1] } },
          ],
        },
        { name: 'over', entry: 'walk', states: [{ name: 'walk', motion: { slot: 'walk' } }] },
      ],
      modifiers,
    });
    await attachTwinsAsync(graph, {
      importId: 'humanoid',
      clips: { walk: 'walk' },
      roles: HUMANOID_ROLES,
    });
    runCompared(60, (frame, set) => {
      set('speed', 0.6 + frame / 50);
      set('left', Math.sin(frame / 9));
      set('forward', Math.cos(frame / 9));
      set('aim', Math.sin(frame / 5) * 0.8);
    });
  });
});
