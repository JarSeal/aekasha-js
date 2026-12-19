import { describe, expect, test } from 'vitest';
import { compileAnimGraph, getAnimGraphProblems } from '../../graph/AnimGraphCompile';
import type { GraphDoc } from './_dbg__GraphEdit';
import {
  ANY_NODE_ID,
  getLayerPlaces,
  getLayoutEdit,
  getMachineEdgeId,
  getMachineGraph,
} from './_dbg__MachineGraph';
import { createEdgeRow, getEdgeRowIndex, removeTransitionRows } from './_dbg__TransitionRows';

// p387 Phase 4 section 2: the machine view's data from a layer of a graph's draft, its places in
// `__layout` and their edits

/** idle and walk, a 1D blend, and a Phrase `go` back to idle; an any-state row to go */
const GRAPH: GraphDoc = {
  facts: { speed: { type: 'NUMBER' } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        {
          name: 'walk',
          motion: {
            blend1D: {
              x: 'speed',
              points: [
                { slot: 'walk', at: 1 },
                { slot: 'run', at: 4 },
              ],
            },
          },
        },
        {
          name: 'go',
          motion: {
            phrase: {
              start: [{ slot: 'jump' }],
              loop: { slot: 'run' },
              stop: [{ slot: 'wave' }],
              stopWhen: 'speed < 1',
              then: 'idle',
            },
          },
        },
      ],
      transitions: [
        { from: 'idle', to: 'walk', when: 'speed > 0.1', duration: 0.2 },
        { from: 'walk', to: 'idle', when: 'speed <= 0.1', duration: 0.25 },
        { from: 'idle', to: 'walk', when: 'speed > 3', duration: 0.1 },
        { from: '*', to: 'go', when: 'speed > 5', duration: 0.3, priority: 1 },
      ],
    },
  ],
};

const getGraph = (doc: GraphDoc, currentPart?: { name: string; part: string }) =>
  getMachineGraph(
    doc,
    0,
    getAnimGraphProblems(doc).length ? null : compileAnimGraph(doc).layers[0],
    getAnimGraphProblems(doc),
    currentPart
  );

describe('getMachineGraph', () => {
  test('a node per AnimState (a Phrase one), the Any node first, its kind under its name', () => {
    const { data } = getGraph(GRAPH);
    expect(data.nodes.map(({ id, label, kind, detail }) => ({ id, label, kind, detail }))).toEqual([
      { id: ANY_NODE_ID, label: 'Any', kind: 'any', detail: undefined },
      { id: 'idle', label: 'idle', kind: undefined, detail: 'entry · clip idle' },
      { id: 'walk', label: 'walk', kind: undefined, detail: '1D blend · speed' },
      { id: 'go', label: 'go', kind: undefined, detail: 'Phrase' },
    ]);
    expect(data.roots).toEqual(['idle']);
    // The running Phrase's part named in it
    expect(getGraph(GRAPH, { name: 'go', part: 'loop' }).data.nodes[3].detail).toBe(
      'Phrase · loop'
    );
    // No any-state row: no Any node
    const noAny = { ...GRAPH, layers: [{ ...GRAPH.layers[0], transitions: [] }] };
    expect(getGraph(noAny).data.nodes.map(({ id }) => id)).toEqual(['idle', 'walk', 'go']);
  });

  test("an edge per from and to, its rows' count; a Phrase's way out, not its parts' rows", () => {
    const { data, edges, rowEdges, links } = getGraph(GRAPH);
    expect(data.edges!.map(({ from, to, count }) => [from, to, count])).toEqual([
      ['idle', 'walk', 2],
      ['walk', 'idle', undefined],
      [ANY_NODE_ID, 'go', undefined],
      // The stop into Then (row 8 of the compiled layer's: the table's 4, then the Phrase's)
      ['go', 'idle', undefined],
    ]);
    expect(edges.get(getMachineEdgeId('idle', 'walk'))!.rows).toEqual([0, 2]);
    const goOut = edges.get(getMachineEdgeId('go', 'idle'))!.rows;
    expect(goOut).toHaveLength(1);
    expect(goOut[0]).toBeGreaterThanOrEqual(4);
    expect(rowEdges.get(3)).toBe(getMachineEdgeId(ANY_NODE_ID, 'go'));
    expect(links.get('idle')).toEqual({ exits: 2, entries: 2 });
    // A draft that doesn't compile: the table's rows alone
    const broken = getMachineGraph(GRAPH, 0, null, []);
    expect(broken.data.edges).toHaveLength(3);
  });

  test("a row's problem on its edge, an AnimState's on its node, the rest counted", () => {
    const doc: GraphDoc = {
      ...GRAPH,
      layers: [
        {
          ...GRAPH.layers[0],
          states: [
            ...GRAPH.layers[0].states.slice(0, 2),
            { name: 'go', motion: { slot: 'go' }, sync: 'nope' },
          ],
          transitions: [
            { from: 'idle', to: 'walk', when: 'sped > 0.1', duration: 0.2 },
            { from: 'walk', to: 'idle', when: 'speed <= 0.1', duration: 0.25 },
            { from: 'idle', to: 'walk', when: 'nope', duration: 0.1 },
          ],
        },
      ],
    };
    const { data } = getMachineGraph(doc, 0, null, getAnimGraphProblems(doc));
    const idleWalk = data.edges!.find(({ from, to }) => from === 'idle' && to === 'walk')!;
    expect(idleWalk.problem).toMatch(/^row 0: .*'sped'.* \(and 1 more\)$/);
    expect(data.edges!.find(({ from }) => from === 'walk')!.problem).toBeUndefined();
    expect(data.nodes.find(({ id }) => id === 'go')!.problem).toContain('nope');
  });

  test("the draft's places by layer and name; the others laid out", () => {
    const doc = { ...GRAPH, __layout: { base: { idle: [10, 20], '*': [-100, -50] } } } as GraphDoc;
    const { data } = getGraph(doc);
    expect(data.nodes.map(({ id, x, y }) => [id, x, y])).toEqual([
      [ANY_NODE_ID, -100, -50],
      ['idle', 10, 20],
      ['walk', undefined, undefined],
      ['go', undefined, undefined],
    ]);
  });
});

describe('the layout', () => {
  test("a layer's every place, whole pixels, in the nodes' order", () => {
    const at = { idle: { x: 10.4, y: -3.6 }, walk: { x: 200, y: 0 } } as Record<
      string,
      { x: number; y: number }
    >;
    expect(getLayerPlaces(['walk', 'idle', 'gone'], (id) => at[id] ?? null)).toEqual({
      walk: [200, 0],
      idle: [10, -4],
    });
  });

  test("its edit: `__layout` whole the first time, the layer's entry after, taken out", () => {
    const places = { idle: [0, 0] as [number, number] };
    expect(getLayoutEdit(GRAPH, 'base', places)).toEqual({
      path: ['__layout'],
      value: { base: places },
    });
    const placed = { ...GRAPH, __layout: { upper: {} } } as GraphDoc;
    expect(getLayoutEdit(placed, 'base', places)).toEqual({
      path: ['__layout'],
      value: { upper: {}, base: places },
    });
    const both = { ...GRAPH, __layout: { upper: {}, base: {} } } as GraphDoc;
    expect(getLayoutEdit(both, 'base', places)).toEqual({
      path: ['__layout', 'base'],
      value: places,
    });
    // Taken out: the layer's entry, and the key with the last one
    expect(getLayoutEdit(both, 'base', null)).toEqual({ path: ['__layout'], value: { upper: {} } });
    const one = { ...GRAPH, __layout: { base: {} } } as GraphDoc;
    expect(getLayoutEdit(one, 'base', null)).toEqual({ path: ['__layout'], value: undefined });
    expect(getLayoutEdit(GRAPH, 'base', null)).toBeNull();
  });
});

describe("an edge's rows", () => {
  test('a new one after the last from its AnimState, else last; several out at once', () => {
    const rows = GRAPH.layers[0].transitions!;
    expect(getEdgeRowIndex(rows, 'idle')).toBe(3);
    expect(getEdgeRowIndex(rows, 'walk')).toBe(2);
    expect(getEdgeRowIndex(rows, 'go')).toBe(4);
    expect(createEdgeRow('walk', 'go')).toEqual({
      from: 'walk',
      to: 'go',
      when: 'false',
      duration: 0.2,
    });
    expect(removeTransitionRows(rows, [0, 2]).map(({ from }) => from)).toEqual(['walk', '*']);
  });
});
