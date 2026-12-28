import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../../kernel/ecs/ECS';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../../AnimationSystem';
import type { AnimationData } from '../../AnimationTypes';
import {
  getAnimState,
  getAnimStatePart,
  loadAnimGraphRuntimeAsync,
  setAnimationFact,
} from '../../graph/AnimGraphApi';
import { Group } from 'three/webgpu';
import { ComponentType } from '../../../../kernel/ecs/ECSCoreComponents';
import { LAYER_VALUE, TARGET, TARGET_FLOATS, TARGET_SOURCE } from '../../graph/AnimGraphSeam';
import { getAnimationTarget, setAnimationTarget } from '../../graph/AnimTargetApi';
import {
  createGraphTestInstance,
  GRAPH_TEST_CLIPS,
  graphTestRuntime,
} from '../../graph/AnimGraphTestRig';
import type { AnimGraphDef, AnimLayerDef } from '../../graph/AnimGraphTypes';
import { carryMomentByNames, formatCarriedMoment } from './_dbg__CarryMoment';

vi.mock(import('../../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: vi.fn(),
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
let entityId: number;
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

const NUMBER = { type: 'NUMBER' } as const;

/** idle → move → run on `speed`, a Var the move sets; `arms` waving on its action */
const BASE: AnimLayerDef = {
  name: 'base',
  entry: 'idle',
  states: [
    { name: 'idle', motion: { slot: 'idle' } },
    { name: 'move', motion: { slot: 'walk' }, onEnter: { moved: true } },
    { name: 'run', motion: { slot: 'run' } },
  ],
  transitions: [
    { from: 'idle', to: 'move', when: 'speed > 0.5', duration: 1 },
    { from: 'move', to: 'run', when: 'speed > 2', duration: 1 },
  ],
};
const ARMS: AnimLayerDef = {
  name: 'arms',
  entry: 'rest',
  states: [
    { name: 'rest', motion: { slot: 'lean' } },
    { name: 'waving', motion: { slot: 'wave' }, action: 'wave' },
  ],
  transitions: [{ from: 'rest', to: 'waving', when: 'wave', duration: 0 }],
};
const GRAPH: AnimGraphDef = {
  facts: {
    speed: NUMBER,
    stance: { type: 'ENUM', names: ['LOW', 'HIGH'] },
    wave: { type: 'TRIGGER' },
  },
  vars: { moved: { type: 'BOOL' } },
  layers: [BASE, ARMS],
};

const attachAsync = async (def: AnimGraphDef) => {
  const runtime = await loadAnimGraphRuntimeAsync();
  expect(runtime.attach(data, def, { clips: GRAPH_TEST_CLIPS, entityId })).toBeNull();
};
/** The graph attached again as edited, settled, the moment carried */
const reattachAsync = async (def: AnimGraphDef) => {
  const before = data.graph!;
  await attachAsync(def);
  animationSystem(world, 0);
  return carryMomentByNames(before, data.graph!);
};

/** A layer's active AnimStates by name, with their weights and phases */
const readLayer = (name: string) => {
  const layer = data.graph!.layers.find((one) => one.layer.name === name)!;
  return [...layer.activeStates.subarray(0, layer.activeCount)].map((s, i) => ({
    state: layer.layer.states[s].name,
    weight: layer.activeWeights[i],
    phase: layer.activePhases[i],
  }));
};
const getLayer = (name: string) => data.graph!.layers.find((one) => one.layer.name === name)!;
const getValue = (name: string) => data.graph!.values[data.graph!.graph.valueSlots.get(name)!];

/** Walking into the move's fade, waving, the stance high */
const startAsync = async (def = GRAPH) => {
  await attachAsync(def);
  animationSystem(world, 0);
  setAnimationFact(entityId, 'speed', 1);
  setAnimationFact(entityId, 'stance', 'HIGH');
  setAnimationFact(entityId, 'wave', true);
  animationSystem(world, 0.25);
  animationSystem(world, 0.25);
};

test('a duration tuned mid-fade: each layer where it was, the Facts, Vars and action too', async () => {
  await startAsync();
  const base = readLayer('base');
  expect(base.map(({ state }) => state)).toEqual(['idle', 'move']);
  const arms = readLayer('arms');
  const fadeRate = getLayer('base').values[LAYER_VALUE.FADE_RATE];
  const time = getLayer('base').values[LAYER_VALUE.TIME_IN_STATE];
  const lastRow = getLayer('base').lastRow;
  const tuned = {
    ...GRAPH,
    layers: [{ ...BASE, transitions: [{ ...BASE.transitions![0], duration: 2 }] }, ARMS],
  };
  expect(await reattachAsync(tuned)).toEqual({ restarted: [] });
  expect(data.graph!.graph.def).toBe(tuned);
  expect(readLayer('base')).toEqual(base);
  expect(readLayer('arms')).toEqual(arms);
  expect(getLayer('base').values[LAYER_VALUE.FADE_RATE]).toBe(fadeRate);
  expect(getLayer('base').values[LAYER_VALUE.TIME_IN_STATE]).toBe(time);
  expect(getLayer('base').lastRow).toBe(lastRow);
  expect(getLayer('arms').values[LAYER_VALUE.ACTION]).toBe(0);
  expect([getValue('speed'), getValue('stance'), getValue('moved')]).toEqual([1, 1, 1]);
  // It goes on from there: the fade at its old rate
  animationSystem(world, 0.25);
  expect(readLayer('base')[1].weight).toBeCloseTo(base[1].weight + 0.25);
  expect(getAnimState(entityId, 'base')).toBe('move');
});

test('by names: an AnimState added before, an enum reordered, a row added before the last fired', async () => {
  await startAsync();
  const [, move] = readLayer('base');
  const edited: AnimGraphDef = {
    ...GRAPH,
    facts: { ...GRAPH.facts, stance: { type: 'ENUM', names: ['HIGH', 'LOW'] } },
    layers: [
      {
        ...BASE,
        states: [{ name: 'crouch', motion: { slot: 'jump' } }, ...BASE.states],
        transitions: [
          { from: 'crouch', to: 'idle', when: 'true', duration: 0 },
          ...BASE.transitions!,
        ],
      },
      // An AnimState before the one waving
      {
        ...ARMS,
        states: [{ name: 'point', motion: { slot: 'wave' } }, ...ARMS.states],
      },
    ],
  } as AnimGraphDef;
  await reattachAsync(edited);
  const base = getLayer('base');
  expect(base.activeStates[1]).toBe(2);
  expect(readLayer('base')[1]).toEqual(move);
  // The stance by its name, now the first
  expect(getValue('stance')).toBe(0);
  // The row idle → move, now the table's second
  expect(base.lastRow).toBe(1);
  expect(readLayer('arms').map(({ state }) => state)).toEqual(['waving']);
});

describe('what it cannot keep', () => {
  test('the current AnimState gone: its layer at its entry, said', async () => {
    await startAsync();
    const states = BASE.states.filter(({ name }) => name !== 'move');
    const without = {
      ...GRAPH,
      layers: [{ ...BASE, states, transitions: [] }, ARMS],
    } as AnimGraphDef;
    const carried = await reattachAsync(without);
    expect(carried).toEqual({ restarted: [{ layer: 'base', state: 'move' }] });
    expect(formatCarriedMoment(carried)).toBe('base at its entry (move is gone)');
    expect(readLayer('base')).toEqual([{ state: 'idle', weight: 1, phase: 0 }]);
    // The other layer carried
    expect(readLayer('arms').map(({ state }) => state)).toEqual(['waving']);
  });

  test("an older one gone: dropped, the others' weights making 1", async () => {
    await startAsync();
    const [, move] = readLayer('base');
    const without = {
      ...GRAPH,
      layers: [{ ...BASE, entry: 'move', states: BASE.states.slice(1), transitions: [] }, ARMS],
    } as AnimGraphDef;
    expect(await reattachAsync(without)).toEqual({ restarted: [] });
    expect(readLayer('base')).toEqual([{ ...move, weight: 1 }]);
    expect(getLayer('base').lastRow).toBe(-1);
  });

  test('a layer renamed starts at its entry, unsaid; a Fact of another type keeps its default', async () => {
    await startAsync();
    const renamed = {
      ...GRAPH,
      facts: { ...GRAPH.facts, stance: NUMBER },
      layers: [BASE, { ...ARMS, name: 'hands' }],
    } as AnimGraphDef;
    expect(await reattachAsync(renamed)).toEqual({ restarted: [] });
    expect(readLayer('hands').map(({ state }) => state)).toEqual(['rest']);
    expect(getValue('stance')).toBe(0);
  });
});

test("a Phrase's part by its slot: a start added before it, the playing one kept", async () => {
  const phrase = (start: { slot: string; when?: string }[]): AnimGraphDef => ({
    facts: { speed: NUMBER },
    layers: [
      {
        name: 'base',
        entry: 'idle',
        states: [
          { name: 'idle', motion: { slot: 'idle' } },
          {
            name: 'go',
            motion: {
              phrase: { start, loop: { slot: 'walk' }, stopWhen: 'speed < 0.2', then: 'idle' },
            },
          },
        ],
        transitions: [{ from: 'idle', to: 'go', when: 'speed > 0.5', duration: 0 }],
      },
    ],
  });
  await attachAsync(phrase([{ slot: 'jump' }]));
  animationSystem(world, 0);
  setAnimationFact(entityId, 'speed', 1);
  animationSystem(world, 0.25);
  animationSystem(world, 0.25);
  expect(getAnimStatePart(entityId, 'base')).toBe('start:jump');
  const [playing] = readLayer('base').slice(-1);
  await reattachAsync(phrase([{ slot: 'lean', when: 'false' }, { slot: 'jump' }]));
  expect(getAnimStatePart(entityId, 'base')).toBe('start:jump');
  expect(readLayer('base').slice(-1)).toEqual([playing]);
});

test('the IK targets by name: a target added before keeps nothing, the others where they were set', async () => {
  const targeted = { ...GRAPH, targets: { reach: { type: 'POINT' }, hand: { type: 'POINT' } } };
  await startAsync(targeted as AnimGraphDef);
  const other = world.createEntity();
  world.addComponent(other, ComponentType.OBJECT3D, { value: new Group(), _lastVersion: 0 });
  setAnimationTarget(entityId, 'reach', { position: { x: 1, y: 2, z: 3 } });
  setAnimationTarget(entityId, 'hand', { entity: other });
  const edited = {
    ...targeted,
    targets: { aim: { type: 'POINT' }, hand: { type: 'POINT' }, reach: { type: 'POINT' } },
  };
  await reattachAsync(edited as AnimGraphDef);
  const at = { x: 0, y: 0, z: 0 };
  expect(getAnimationTarget(entityId, 'aim', at)).toBe(false);
  expect(getAnimationTarget(entityId, 'reach', at)).toBe(true);
  expect(at).toEqual({ x: 1, y: 2, z: 3 });
  const { graph } = data;
  const hand = graph!.graph.targetIndex.get('hand')! * TARGET_FLOATS;
  expect(graph!.targets[hand + TARGET.SOURCE]).toBe(TARGET_SOURCE.ENTITY);
  expect(graph!.targets[hand + TARGET.ENTITY]).toBe(other);
  // An entity's: posed after the others
  expect(graph!.lateTargets).toBe(1);
  world.deleteEntity(other);
});
