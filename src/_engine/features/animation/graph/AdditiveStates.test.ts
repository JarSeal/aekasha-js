// An additive AnimState's own reference and turn (p386 U27, U28), run on an instance through
// `animationSystem` as `AnimGraphRuntime.test.ts`' graphs are.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import { setAnimationClipSet, setAnimationFact, setAnimationGraphAsync } from './AnimGraphApi';
import type {
  AnimGraphDef,
  AnimLayerDef,
  AnimStateDef,
  AnimTransitionKind,
} from './AnimGraphTypes';
import {
  ARM,
  createGraphTestInstance,
  getTestBoneAngle,
  GRAPH_TEST_CLIPS,
  graphTestRuntime,
  SPINE,
} from './AnimGraphTestRig';

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
let entityId = -1;
let data: AnimationData;

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data } = createGraphTestInstance(world));
});

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

const run = (frames: number, dt = 0.25) => {
  for (let i = 0; i < frames; i++) animationSystem(world, dt);
};
const angle = (bone: number) => getTestBoneAngle(data.pose, bone);

/** The idle under an additive layer of `states`, its first the entry */
const attach = async (
  states: AnimStateDef[],
  layer: Partial<AnimLayerDef> = {},
  clips: Record<string, unknown> = GRAPH_TEST_CLIPS
) => {
  const graph: AnimGraphDef = {
    facts: {
      go: { type: 'BOOL' },
      again: { type: 'TRIGGER' },
      from: { type: 'NUMBER' },
    },
    layers: [
      { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
      { name: 'add', blend: 'ADDITIVE', entry: states[0].name, states, ...layer },
    ],
  };
  const options = { clips: clips as Record<string, string> };
  expect(await setAnimationGraphAsync(entityId, graph, options)).toBe(true);
};

/** The spine's 0-60° in 1 s, once, from `reference` */
const jump = (reference: AnimStateDef['reference'], name = 'jump'): AnimStateDef => ({
  name,
  motion: { slot: 'jump' },
  loop: 'ONCE',
  reference,
});
/** The spine held at 20°, from itself: it adds nothing */
const lean: AnimStateDef = {
  name: 'lean',
  motion: { slot: 'lean' },
  reference: { slot: 'lean', time: 0 },
};

describe("an additive AnimState's reference", () => {
  test.each([
    { reference: undefined, start: 0, end: 60 },
    { reference: 'REST' as const, start: 0, end: 60 },
    { reference: 'START' as const, start: 0, end: 60 },
    // A clip that ends neutral: its start is the struck pose, its end adds nothing
    { reference: 'END' as const, start: -60, end: 0 },
    { reference: { slot: 'jump', time: 0.5 }, start: -30, end: 30 },
    { reference: { slot: 'lean', time: 0 }, start: -20, end: 40 },
  ])('$reference: from $start° to $end°', async ({ reference, start, end }) => {
    for (const space of ['LOCAL', 'MESH'] as const) {
      await attach([jump(reference)], { space });
      run(1);
      expect(angle(SPINE)).toBeCloseTo(start, 2);
      run(8);
      expect(angle(SPINE)).toBeCloseTo(end, 2);
      // The arm under it untouched
      expect(angle(ARM)).toBeCloseTo(0, 2);
    }
  });

  test("END is each variant's own", async () => {
    const variants = [{ clip: 'jump' }, { clip: 'lean' }];
    await attach([jump('END')], {}, { ...GRAPH_TEST_CLIPS, jump: { variants } });
    const [first, second] = data.graph!.layers[1].variants[0][0];
    expect(getTestBoneAngle(first.reference!, SPINE)).toBeCloseTo(60, 2);
    expect(getTestBoneAngle(second.reference!, SPINE)).toBeCloseTo(20, 2);
  });

  test.each<AnimTransitionKind>(['CROSSFADE', 'INERTIALIZE', 'FROZEN'])(
    "%s between two references at their neutrals doesn't move the pose",
    async (kind) => {
      const held: AnimStateDef = { ...jump('END'), startPhase: 0.999, speed: 0 };
      await attach([lean, held], {
        transitions: [{ from: 'lean', to: 'jump', when: 'go', duration: 0.5, kind }],
      });
      run(4);
      expect(angle(SPINE)).toBeCloseTo(0, 2);
      setAnimationFact(entityId, 'go', true);
      for (let i = 0; i < 12; i++) {
        run(1, 0.05);
        expect(Math.abs(angle(SPINE))).toBeLessThan(0.1);
      }
    }
  );

  test('a crossfade blends the differences', async () => {
    // From -60° (a hit's start held) to nothing
    const struck: AnimStateDef = { ...jump('END'), speed: 0 };
    await attach([struck, lean], {
      transitions: [{ from: 'jump', to: 'lean', when: 'go', duration: 1 }],
    });
    run(1);
    expect(angle(SPINE)).toBeCloseTo(-60, 2);
    setAnimationFact(entityId, 'go', true);
    run(3);
    expect(data.graph!.layers[1].activeCount).toBe(2);
    expect(angle(SPINE)).toBeCloseTo(-30, 1);
    run(4);
    expect(angle(SPINE)).toBeCloseTo(0, 2);
  });

  test('a clip set changing its slot samples it again', async () => {
    await attach([{ ...jump({ slot: 'walk', time: 0 }), speed: 0, startPhase: 0.5 }]);
    run(1);
    expect(angle(SPINE)).toBeCloseTo(30, 2);
    expect(setAnimationClipSet(entityId, 'other', { clips: { walk: 'lean' } })).toBe(true);
    run(1);
    expect(angle(SPINE)).toBeCloseTo(10, 2);
    expect(setAnimationClipSet(entityId, 'other', null)).toBe(true);
    run(1);
    expect(angle(SPINE)).toBeCloseTo(30, 2);
  });
});

describe("an additive AnimState's turn", () => {
  /** The spine's axis after a frame: z for the clip's own turn about it */
  const getAxis = () => {
    const [x, y, z] = data.pose.subarray(SPINE * 10 + 3, SPINE * 10 + 6);
    const length = Math.hypot(x, y, z);
    return [x / length, y / length, z / length];
  };
  const expectAxis = (expected: number[]) =>
    getAxis().forEach((value, c) => expect(value).toBeCloseTo(expected[c], 4));
  const struck: AnimStateDef = { ...jump('REST'), startPhase: 0.5, speed: 0, turn: 'from' };

  test('is read at the entry and held, then read again by the next', async () => {
    await attach([struck], {
      space: 'MESH',
      transitions: [{ from: 'jump', to: 'jump', when: 'again', duration: 0 }],
    });
    setAnimationFact(entityId, 'from', Math.PI / 2);
    run(1);
    expectAxis([1, 0, 0]);
    setAnimationFact(entityId, 'from', Math.PI);
    run(2);
    expectAxis([1, 0, 0]);
    setAnimationFact(entityId, 'again', true);
    run(1);
    expectAxis([0, 0, -1]);
  });

  test('a number, without a reference of its own', async () => {
    await attach([{ ...struck, reference: undefined, turn: -Math.PI / 2 }], { space: 'MESH' });
    run(1);
    expectAxis([-1, 0, 0]);
  });
});
