import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { compileAnimGraph, getAnimGraphProblems } from '../../graph/AnimGraphCompile';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import {
  convertFact,
  convertMotion,
  createModifier,
  renameTarget,
  duplicateState,
  formatOnEnter,
  getEditRoot,
  getFreeName,
  getStateNameError,
  getValueNameError,
  mapGraphTexts,
  moveItem,
  parseOnEnter,
  removeState,
  renameEnumInText,
  renameEnumName,
  renameInText,
  renameLayer,
  renameMask,
  renameState,
  renameSyncGroup,
  renameValue,
  setStateMotion,
  type GraphDoc,
} from './_dbg__GraphEdit';

const TOOLKIT = JSON.parse(
  readFileSync(
    new URL(
      '../../../../../toolkit/animations/humanoidLocomotion/humanoidLocomotion.animGraph.json',
      import.meta.url
    ),
    'utf8'
  )
) as GraphDoc;

/** A compiled graph's programs and indices, comparable across renames */
const getPrograms = (def: AnimGraphDef) => {
  const graph = compileAnimGraph(def);
  return {
    layers: graph.layers.map((layer) => ({
      entry: layer.entry,
      rows: layer.rows.map((rows) =>
        rows.map((row) => ({
          to: row.to,
          choice: row.choice,
          ops: row.condition ? [...row.condition.ops] : null,
          constants: row.condition ? [...row.condition.constants] : null,
        }))
      ),
      states: layer.states.map((state) => [
        state.xSlot,
        state.ySlot,
        state.speedSlot,
        state.action,
      ]),
      weightSlot: layer.weightSlot,
      mask: layer.mask,
    })),
    expressions: graph.expressions.map(({ slot, program }) => [slot, [...program.ops]]),
    modifiers: graph.modifiers,
  };
};

const GRAPH: GraphDoc = {
  facts: {
    speed: { type: 'NUMBER' },
    mode: { type: 'ENUM', names: ['IDLE', 'RUN'], default: 'IDLE' },
    hit: { type: 'TRIGGER' },
  },
  vars: { airborne: { type: 'BOOL' } },
  masks: { upper: [{ role: 'SPINE_1', weight: 1 }] },
  syncGroups: { feet: { markers: ['footL', 'footR'] } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' }, onEnter: { airborne: false } },
        {
          name: 'move',
          sync: 'feet',
          speed: 'max(speed, 1)',
          motion: { blend1D: { x: 'speed', points: [{ slot: 'walk', at: 1 }] } },
        },
      ],
      transitions: [
        { from: 'idle', to: 'move', when: "speed > 0.1 && mode == 'RUN'", duration: 0.2 },
        { from: 'move', to: 'idle', when: "'IDLE' == mode || !airborne", duration: 0.2 },
      ],
    },
    {
      name: 'upper',
      mask: 'upper',
      weight: 'speed',
      entry: 'react',
      states: [{ name: 'react', motion: { slot: 'hit' }, action: 'hit', loop: 'ONCE' }],
    },
  ],
  modifiers: [{ type: 'STRIDE_WARP', layer: 'base' }],
};

describe('the texts', () => {
  test('a name renamed where read, not a function call nor inside a quote', () => {
    expect(renameInText('speed > 0.1 && speedRatio < speed', 'speed', 'pace')).toBe(
      'pace > 0.1 && speedRatio < pace'
    );
    expect(renameInText("min(min, 1) > 0 && mode == 'min'", 'min', 'least')).toBe(
      "min(least, 1) > 0 && mode == 'min'"
    );
  });

  test("an enum's quoted name renamed beside its Fact, either side, any quote", () => {
    expect(
      renameEnumInText(`mode == 'RUN' || "RUN" != mode || x == 'RUN'`, 'mode', 'RUN', 'SPRINT')
    ).toBe(`mode == 'SPRINT' || "SPRINT" != mode || x == 'RUN'`);
  });

  test('every text of the toolkit graph is reached, and kept by an identity map', () => {
    const texts: string[] = [];
    const mapped = mapGraphTexts(TOOLKIT, (text) => {
      texts.push(text);
      return text;
    });
    expect(mapped).toEqual(TOOLKIT);
    expect(mapped).not.toBe(TOOLKIT);
    expect(texts.length).toBeGreaterThan(150);
  });
});

describe('the renames', () => {
  test('a Fact: its key in its place, the texts, an action', () => {
    const next = renameValue(GRAPH, 'facts', 'hit', 'struck');
    expect(Object.keys(next.facts)).toEqual(['speed', 'mode', 'struck']);
    expect(next.layers[1].states[0].action).toBe('struck');
    const pace = renameValue(GRAPH, 'facts', 'speed', 'pace');
    expect(pace.layers[0].transitions![0].when).toBe("pace > 0.1 && mode == 'RUN'");
    expect(pace.layers[0].states[1].speed).toBe('max(pace, 1)');
    expect(pace.layers[1].weight).toBe('pace');
    expect(pace.layers[0].states[1].motion).toEqual({
      blend1D: { x: 'pace', points: [{ slot: 'walk', at: 1 }] },
    });
    expect(GRAPH.facts.speed).toBeDefined();
  });

  test("a Var: its key, the texts, the AnimStates' onEnter", () => {
    const next = renameValue(GRAPH, 'vars', 'airborne', 'flying');
    expect(Object.keys(next.vars!)).toEqual(['flying']);
    expect(next.layers[0].states[0].onEnter).toEqual({ flying: false });
    expect(next.layers[0].transitions![1].when).toBe("'IDLE' == mode || !flying");
  });

  test("an enum name: the Fact's names and default, the comparisons", () => {
    const next = renameEnumName(GRAPH, 'mode', 'IDLE', 'REST');
    expect(next.facts.mode).toEqual({ type: 'ENUM', names: ['REST', 'RUN'], default: 'REST' });
    expect(next.layers[0].transitions![1].when).toBe("'REST' == mode || !airborne");
  });

  test("an AnimState: the entry, the rows, a Phrase's then; a layer, a mask, a sync group", () => {
    const state = renameState(GRAPH, 0, 'idle', 'rest');
    expect(state.layers[0].entry).toBe('rest');
    expect(state.layers[0].transitions!.map((row) => [row.from, row.to])).toEqual([
      ['rest', 'move'],
      ['move', 'rest'],
    ]);
    expect(renameLayer(GRAPH, 0, 'body').modifiers![0].layer).toBe('body');
    // A LOOK_AT's keepChest naming it (p403)
    const looking = {
      ...GRAPH,
      modifiers: [{ type: 'LOOK_AT' as const, target: 't', keepChest: GRAPH.layers[0].name }],
    };
    expect(renameLayer(looking, 0, 'body').modifiers![0]).toMatchObject({ keepChest: 'body' });
    // A LIMB_CLAMP's states on that layer (p402 Phase 3), not another layer's
    const clamped = {
      ...GRAPH,
      modifiers: [
        { type: 'LIMB_CLAMP', states: ['idle', 'move'] },
        { type: 'LIMB_CLAMP', layer: 'upper', states: ['idle'] },
        { type: 'HAND_IK', side: 'LEFT', target: 't', states: ['idle'] },
      ],
    } as GraphDoc;
    expect(renameState(clamped, 0, 'idle', 'rest').modifiers).toEqual([
      { type: 'LIMB_CLAMP', states: ['rest', 'move'] },
      { type: 'LIMB_CLAMP', layer: 'upper', states: ['idle'] },
      // A HAND_IK's too (p404)
      { type: 'HAND_IK', side: 'LEFT', target: 't', states: ['rest'] },
    ]);
    // The machine view's places follow both, in their order (p387 N13)
    const placed = {
      ...GRAPH,
      __layout: { base: { idle: [0, 0], move: [160, 0] }, upper: {} },
    } as GraphDoc;
    expect(renameState(placed, 0, 'idle', 'rest').__layout).toEqual({
      base: { rest: [0, 0], move: [160, 0] },
      upper: {},
    });
    expect(Object.keys(renameState(placed, 0, 'idle', 'rest').__layout!.base)).toEqual([
      'rest',
      'move',
    ]);
    expect(Object.keys(renameLayer(placed, 0, 'body').__layout!)).toEqual(['body', 'upper']);
    expect(renameLayer(GRAPH, 0, 'body')).not.toHaveProperty('__layout');
    const mask = renameMask(GRAPH, 'upper', 'chest');
    expect(Object.keys(mask.masks!)).toEqual(['chest']);
    expect(mask.layers[1].mask).toBe('chest');
    const group = renameSyncGroup(GRAPH, 'feet', 'steps');
    expect(group.syncGroups).toEqual({ steps: { markers: ['footL', 'footR'] } });
    expect(group.layers[0].states[1].sync).toBe('steps');
  });

  // Risk 3: every rename on the toolkit graph, compiled with the same programs
  test("every Fact's, Var's, AnimState's, layer's, mask's and group's rename of the toolkit graph compiles the same", () => {
    const programs = getPrograms(TOOLKIT);
    expect(getAnimGraphProblems(TOOLKIT)).toEqual([]);
    for (const kind of ['facts', 'vars'] as const) {
      for (const name of Object.keys(TOOLKIT[kind] ?? {})) {
        const next = renameValue(TOOLKIT, kind, name, `${name}Renamed`);
        expect(getAnimGraphProblems(next), name).toEqual([]);
        expect(getPrograms(next), name).toEqual(programs);
      }
    }
    TOOLKIT.layers.forEach((layer, l) => {
      for (const { name } of layer.states) {
        const next = renameState(TOOLKIT, l, name, `${name}Renamed`);
        expect(getAnimGraphProblems(next), name).toEqual([]);
      }
      const next = renameLayer(TOOLKIT, l, `${layer.name}Renamed`);
      expect(getAnimGraphProblems(next), layer.name).toEqual([]);
    });
    for (const name of Object.keys(TOOLKIT.masks ?? {})) {
      expect(getPrograms(renameMask(TOOLKIT, name, `${name}Renamed`))).toEqual(programs);
    }
    for (const name of Object.keys(TOOLKIT.syncGroups ?? {})) {
      expect(getAnimGraphProblems(renameSyncGroup(TOOLKIT, name, `${name}Renamed`))).toEqual([]);
    }
  });

  test("an enum Fact's names renamed in the toolkit graph compile the same", () => {
    const programs = getPrograms(TOOLKIT);
    for (const [fact, def] of Object.entries(TOOLKIT.facts)) {
      if (def.type !== 'ENUM') continue;
      for (const name of def.names) {
        const next = renameEnumName(TOOLKIT, fact, name, `${name}_X`);
        expect(getAnimGraphProblems(next), `${fact} ${name}`).toEqual([]);
        expect(getPrograms(next)).toEqual(programs);
      }
    }
  });
});

describe('the checks', () => {
  test("a Fact's or Var's name: a name a condition reads, free", () => {
    expect(getValueNameError(GRAPH, 'pace', null)).toBeNull();
    expect(getValueNameError(GRAPH, 'speed', 'speed')).toBeNull();
    expect(getValueNameError(GRAPH, 'airborne', 'speed')).toBe(
      "'airborne' is a Fact or Var already"
    );
    expect(getValueNameError(GRAPH, '2fast', null)).toMatch(/letters, digits/);
    expect(getValueNameError(GRAPH, 'phase', null)).toBe("'phase' is reserved");
    expect(getValueNameError(GRAPH, '', null)).toBe('A name is needed');
  });

  test("an AnimState's: no ':', free in its layer", () => {
    expect(getStateNameError(GRAPH.layers[0], 'run', null)).toBeNull();
    expect(getStateNameError(GRAPH.layers[0], 'move', 'idle')).toBe(
      "'move' is an AnimState already"
    );
    expect(getStateNameError(GRAPH.layers[0], 'a:b', null)).toMatch(/':' is kept/);
  });
});

describe('the edits', () => {
  test('the edit root: the one key or item that differs, else the whole', () => {
    const next = renameState(GRAPH, 0, 'idle', 'rest');
    expect(getEditRoot(GRAPH, next).path).toEqual(['layers', 0]);
    const one = structuredClone(GRAPH);
    (one.layers[0].transitions![1] as { duration: number }).duration = 0.5;
    expect(getEditRoot(GRAPH, one)).toEqual({
      path: ['layers', 0, 'transitions', 1, 'duration'],
      value: 0.5,
    });
    // A key renamed: the record
    expect(getEditRoot(GRAPH, renameMask(GRAPH, 'upper', 'chest')).path).toEqual([]);
    expect(getEditRoot(GRAPH, renameSyncGroup(GRAPH, 'feet', 'f')).path).toEqual([]);
    expect(getEditRoot(GRAPH.facts, renameValue(GRAPH, 'facts', 'hit', 'x').facts).path).toEqual(
      []
    );
  });

  test('an AnimState duplicated after it, removed with its rows (the entry moved)', () => {
    const doubled = duplicateState(GRAPH.layers[0], 0);
    expect(doubled.states.map((s) => s.name)).toEqual(['idle', 'idle2', 'move']);
    const removed = removeState(GRAPH.layers[0], 0);
    expect(removed.states.map((s) => s.name)).toEqual(['move']);
    expect(removed.entry).toBe('move');
    expect(removed.transitions).toEqual([]);
  });

  test("a motion's kinds: from its first slot; a Phrase's loop back; a Phrase drops loop and action", () => {
    const defaults = { axis: 'speed', then: 'idle' };
    expect(convertMotion({ slot: 'walk' }, 'BLEND_2D', defaults)).toEqual({
      blend2D: { x: 'speed', y: 'speed', points: [{ slot: 'walk', at: [0, 0] }] },
    });
    const phrase = convertMotion({ slot: 'walk' }, 'PHRASE', defaults);
    expect(phrase).toEqual({ phrase: { loop: { slot: 'walk' }, stopWhen: 'false', then: 'idle' } });
    expect(convertMotion(phrase, 'SLOT', defaults)).toEqual({ slot: 'walk' });
    const state = setStateMotion(GRAPH.layers[1].states[0], phrase);
    expect(state).toEqual({ name: 'react', motion: phrase });
    expect(
      compileAnimGraph({
        ...GRAPH,
        layers: [
          {
            ...GRAPH.layers[0],
            states: [{ name: 'idle', motion: phrase }, GRAPH.layers[0].states[1]],
          },
        ],
      })
    ).toBeDefined();
  });

  test('a Fact converted; a modifier made; names, moves, onEnter text', () => {
    expect(convertFact({ type: 'BOOL', default: true }, 'NUMBER')).toEqual({
      type: 'NUMBER',
      default: 1,
    });
    expect(convertFact({ type: 'NUMBER' }, 'ENUM')).toEqual({ type: 'ENUM', names: ['A', 'B'] });
    expect(createModifier('AIM_YAW')).toEqual({ type: 'AIM_YAW', yaw: 'aimYaw' });
    expect(createModifier('CHAIN_IK')).toMatchObject({ solver: 'FABRIK', target: 'target' });
    // p401: a target's rename reaches the IK modifiers' targets and poles
    const renamed = renameTarget(
      {
        id: 'g',
        facts: {},
        layers: [],
        targets: { hand: { type: 'POINT' }, other: { type: 'POINT' } },
        modifiers: [
          {
            type: 'TWO_BONE_IK',
            root: 'a',
            mid: 'b',
            end: 'c',
            target: 'hand',
            pole: { target: 'hand' },
          },
          { type: 'CHAIN_IK', from: 'a', to: 'c', solver: 'CCD', target: 'other' },
          { type: 'LOOK_AT', target: 'hand' },
          { type: 'AIM_IK', target: 'other', barrel: 'hand' },
          { type: 'HAND_IK', side: 'LEFT', target: 'hand', pole: { target: 'hand' } },
          { type: 'HAND_IK', side: 'RIGHT', wall: {}, pole: { target: 'hand' } },
        ],
      },
      'hand',
      'grip'
    );
    expect(Object.keys(renamed.targets ?? {})).toEqual(['grip', 'other']);
    expect(renamed.modifiers?.[0]).toMatchObject({ target: 'grip', pole: { target: 'grip' } });
    expect(renamed.modifiers?.[1]).toMatchObject({ target: 'other' });
    // p403: a LOOK_AT's too, and a new one looks at `target`
    expect(renamed.modifiers?.[2]).toMatchObject({ target: 'grip' });
    expect(createModifier('LOOK_AT')).toEqual({ type: 'LOOK_AT', target: 'target' });
    // p403 Phase 2: an AIM_IK's barrel too
    expect(renamed.modifiers?.[3]).toMatchObject({ target: 'other', barrel: 'grip' });
    expect(createModifier('AIM_IK')).toEqual({
      type: 'AIM_IK',
      target: 'target',
      barrel: 'barrel',
    });
    // p404: a HAND_IK's target and pole too; a new one the left hand to `target`
    expect(renamed.modifiers?.[4]).toMatchObject({ target: 'grip', pole: { target: 'grip' } });
    expect(createModifier('HAND_IK')).toEqual({ type: 'HAND_IK', side: 'LEFT', target: 'target' });
    // p404 Phase 4: a hand on a wall gets no target, its pole's renamed
    expect(renamed.modifiers?.[5]).toEqual({
      type: 'HAND_IK',
      side: 'RIGHT',
      wall: {},
      pole: { target: 'grip' },
    });
    expect(getFreeName('idle', (n) => ['idle', 'idle2'].includes(n))).toBe('idle3');
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(parseOnEnter('airborne = false, dip=0.5')).toEqual({
      value: { airborne: false, dip: 0.5 },
    });
    expect(parseOnEnter('dip')).toEqual({
      error: "'dip': write it name = a number, true or false",
    });
    expect(formatOnEnter({ airborne: false, dip: 0.5 })).toBe('airborne = false, dip = 0.5');
  });
});
