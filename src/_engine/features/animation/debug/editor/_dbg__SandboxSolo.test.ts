import { describe, expect, test } from 'vitest';
import { compileAnimGraph } from '../../graph/AnimGraphCompile';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import {
  createSoloGraph,
  createSpaceWeights,
  formatReference,
  listSoloStates,
} from './_dbg__SandboxSolo';

const GRAPH: AnimGraphDef = {
  facts: {
    left: { type: 'NUMBER' },
    forward: { type: 'NUMBER' },
    pitch: { type: 'NUMBER' },
    hitYaw: { type: 'NUMBER' },
    moving: { type: 'BOOL' },
  },
  masks: { chest: [{ bone: 'spine', weight: 1 }] },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        {
          name: 'move',
          motion: {
            phrase: {
              start: [{ slot: 'start' }],
              loop: {
                blend2D: {
                  x: 'left',
                  y: 'forward',
                  points: [
                    { slot: 'idle', at: [0, 0] },
                    { slot: 'walk', at: [0, 1] },
                    { slot: 'side', at: [1, 0] },
                    { slot: 'run', at: [0, 5] },
                  ],
                },
              },
              stopWhen: '!moving',
              then: 'idle',
            },
          },
          speed: 1.5,
          match: { speed: 'forward' },
          yaw: 'HOLD',
        },
      ],
      transitions: [{ from: 'idle', to: 'move', when: 'moving', duration: 0.2 }],
    },
    {
      name: 'aim',
      mask: 'chest',
      blend: 'ADDITIVE',
      reference: { slot: 'aimMid', time: 0.5 },
      entry: 'aim',
      states: [
        {
          name: 'aim',
          motion: {
            blend1D: {
              x: 'pitch',
              points: [
                { slot: 'aimDown', at: -1 },
                { slot: 'aimUp', at: 1 },
              ],
            },
          },
        },
      ],
    },
    {
      name: 'hit',
      blend: 'ADDITIVE',
      space: 'MESH',
      entry: 'hit',
      states: [{ name: 'hit', motion: { slot: 'hit' }, reference: 'END', turn: 'hitYaw' }],
    },
  ],
};
const VALUES = { x: 0.5, y: 1, weight: 0.8 };
const [move, aim, hit] = listSoloStates(GRAPH);

test("lists a graph's blend spaces, a Phrase's loop too, and its additive AnimStates", () => {
  expect([move, aim, hit].map(({ label }) => label)).toEqual([
    'base · move (2D)',
    'aim · aim (1D, additive)',
    'hit · hit (additive)',
  ]);
  expect(listSoloStates(GRAPH)).toHaveLength(3);
  // The points with some room around
  expect(move.space).toMatchObject({
    x: 'left',
    y: 'forward',
    range: { x: { min: -0.08, max: 1.08 }, y: { min: -0.4, max: 5.4 } },
  });
  expect(aim.space?.y).toBeNull();
  expect([move, aim, hit].map(({ reference }) => reference && formatReference(reference))).toEqual([
    null,
    'aimMid at 0.5 s',
    'its own last frame',
  ]);
});

describe('createSoloGraph', () => {
  const create = (solo: typeof move) => createSoloGraph(GRAPH, solo, VALUES, () => 2);

  test('plays a blend space as the base, its parameters its own, without what the body drives', () => {
    const graph = create(move);
    expect(() => compileAnimGraph(graph)).not.toThrow();
    expect(graph.layers).toHaveLength(1);
    const [state] = graph.layers[0].states;
    expect(state).toEqual({
      name: 'move',
      speed: 1.5,
      loop: 'LOOP',
      motion: { blend2D: expect.objectContaining({ x: 'soloX', y: 'soloY' }) },
    });
    expect(graph.facts).toMatchObject({
      hitYaw: { type: 'NUMBER' },
      soloX: { default: 0.5 },
      soloY: { default: 1 },
    });
  });

  test('plays an additive AnimState over its reference held, through its mask', () => {
    const graph = create(aim);
    expect(() => compileAnimGraph(graph)).not.toThrow();
    const [base, layer] = graph.layers;
    expect(base.states[0]).toMatchObject({
      motion: { slot: 'aimMid' },
      speed: 0,
      startPhase: 0.25,
      loop: 'ONCE',
    });
    expect(layer).toMatchObject({ mask: 'chest', weight: 'soloWeight', blend: 'ADDITIVE' });
    expect(graph.facts?.soloWeight).toMatchObject({ default: 0.8 });
  });

  test('keeps its turn, over the end of its own clip', () => {
    const graph = create(hit);
    expect(() => compileAnimGraph(graph)).not.toThrow();
    expect(graph.layers[0].states[0].motion).toEqual({ slot: 'hit' });
    expect(graph.layers[0].states[0].startPhase).toBeCloseTo(1, 3);
    expect(graph.layers[1].states[0]).toMatchObject({ reference: 'END', turn: 'hitYaw' });
  });
});

describe('createSpaceWeights', () => {
  test('weighs the points as the graph does', () => {
    const space = createSpaceWeights(move.space!)!;
    expect(space.triangles.length % 3).toBe(0);
    expect(space.triangles.length).toBeGreaterThan(0);
    expect([...space.read(0, 3)].map((w) => Number(w.toFixed(3)))).toEqual([0, 0.5, 0, 0.5]);
    expect([...createSpaceWeights(aim.space!)!.read(0.5, 0)]).toEqual([0.25, 0.75]);
  });

  test('has none for two points at one place', () => {
    const points = [
      { slot: 'a', x: 0, y: 0 },
      { slot: 'b', x: 0, y: 0 },
    ];
    expect(createSpaceWeights({ ...move.space!, points })).toBeNull();
    expect(createSpaceWeights({ ...aim.space!, points })).toBeNull();
  });
});
