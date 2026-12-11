import { expect, test } from 'vitest';
import type { AnimGraphDef, AnimPhraseDef } from 'aekasha/animation';
import { deriveShowcaseGraph, getScriptedSpeed } from './animationShowcaseGraph';
import walkRun from './animationShowcaseWalkRun.animGraph.json';

test('the scripted speed: idle, a step to the walk, ramps to the jog and the sprint, a stop, again', () => {
  expect(getScriptedSpeed(0)).toBe(0);
  expect(getScriptedSpeed(1.99)).toBe(0);
  expect(getScriptedSpeed(2)).toBeCloseTo(1.01);
  expect(getScriptedSpeed(6.5)).toBeCloseTo((1.01 + 5.36) / 2);
  expect(getScriptedSpeed(12)).toBeCloseTo(8.25);
  expect(getScriptedSpeed(16.99)).toBeCloseTo(1.01);
  expect(getScriptedSpeed(17)).toBe(0);
  expect(getScriptedSpeed(22)).toBeCloseTo(1.01);
});

test('the copies’ graphs derived from the JSON: its own variant the same, others their kind', () => {
  const graph = walkRun as AnimGraphDef;
  expect(deriveShowcaseGraph(graph, { kind: 'INERTIALIZE', isSynced: true })).toEqual(graph);
  const frozen = deriveShowcaseGraph(graph, { kind: 'FROZEN', isSynced: true });
  const [layer] = frozen.layers;
  expect(layer.transitions!.map(({ kind }) => kind)).toEqual(Array(4).fill('FROZEN'));
  const phrase = (def: AnimGraphDef) =>
    (def.layers[0].states[1].motion as { phrase: AnimPhraseDef }).phrase;
  expect(phrase(frozen).kind).toBe('FROZEN');
  const unsynced = deriveShowcaseGraph(graph, { kind: 'CROSSFADE', isSynced: false });
  expect(unsynced.layers[0].states.map(({ sync }) => sync)).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
  expect(phrase(unsynced).stop!.map(({ after }) => after)).toEqual([undefined, undefined]);
  // The JSON's definition is left as it was
  expect(phrase(graph).stop!.map(({ after }) => after)).toEqual(['footL', 'footR']);
});
