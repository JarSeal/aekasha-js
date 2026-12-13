import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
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

test("the showcase's clip set gives its clips the toolkit set's metadata", () => {
  // A clip's markers, notifies, speed and contacts are the first set's naming it, and this set
  // comes before the toolkit's in the scene: what differs here would be the locomotion row's too.
  // Read as data: the app imports no toolkit file
  type ClipRef = string | { importId: string; name: string };
  type ClipDef = { clip: ClipRef } & Record<string, unknown>;
  // A slot is a clip, a clip with its metadata, or variants
  type ClipSet = { importId: string; clips: Record<string, ClipRef | ClipDef | object> };
  const read = (url: URL) => JSON.parse(readFileSync(url, 'utf8')) as ClipSet;
  const toolkit = read(
    new URL(
      '../../../toolkit/animations/humanoidLocomotion/humanoidLocomotion.clipSet.json',
      import.meta.url
    )
  );
  const base = read(new URL('./animationShowcaseBase.clipSet.json', import.meta.url));
  const nameOf = (set: ClipSet, clip: ClipRef) =>
    typeof clip === 'string' ? `${set.importId}/${clip}` : `${clip.importId}/${clip.name}`;
  const byClip = (set: ClipSet) => {
    const clips = new Map<string, Record<string, unknown>>();
    for (const def of Object.values(set.clips)) {
      if (typeof def === 'string' || 'name' in def) clips.set(nameOf(set, def as ClipRef), {});
      else if ('clip' in def) clips.set(nameOf(set, (def as ClipDef).clip), def);
    }
    return clips;
  };
  const toolkitClips = byClip(toolkit);
  const shared = [...byClip(base)].filter(([clip]) => toolkitClips.has(clip));
  expect(shared.length).toBeGreaterThan(5);
  for (const [clip, def] of shared) {
    const theirs = toolkitClips.get(clip)!;
    for (const field of ['markers', 'notifies', 'speed', 'contacts']) {
      expect(def[field], `${clip} ${field}`).toEqual(theirs[field]);
    }
  }
});
