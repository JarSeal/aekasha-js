import { describe, expect, test } from 'vitest';
import { defineAnimGraph } from './AnimGraphApi';
import {
  ANIM_DISTANCE,
  ANIM_MOTION,
  ANIM_DRIFT_GROUND,
  ANIM_HEIGHT,
  ANIM_REFERENCE,
  ANIM_TILT,
  ANIM_TRANSITION_KIND,
  ANIM_YAW,
  compileAnimGraph,
  formatAnimGraphPath,
  getAnimGraphProblems,
  LEAN_DEFAULTS,
} from './AnimGraphCompile';
import { ANIM_MODIFIER, ANIM_VALUE_KIND } from './AnimGraphSeam';
import { FOOT_FLOOR, IK_POLE, IK_SOLVER, LIMB, LOOK_BEHIND } from './PoseModifierCompile';
import type { AnimGraphDef, AnimLayerDef, AnimStateDef } from './AnimGraphTypes';

/** A base layer of idle, a walk-run blend and a jump, and an upper-body layer */
const GRAPH = defineAnimGraph({
  facts: {
    speed: { type: 'NUMBER' },
    moveAngle: { type: 'NUMBER' },
    isGrounded: { type: 'BOOL', default: true },
    locomotionState: { type: 'ENUM', names: ['IDLE', 'WALK', 'JUMP'], default: 'WALK' },
    land: { type: 'TRIGGER' },
    aim: { type: 'NUMBER', default: 0.5 },
  },
  vars: { sinceLand: { type: 'TIMER' }, hasLanded: { type: 'BOOL', initial: true } },
  masks: { upperBody: [{ role: 'SPINE_1', weight: 1 }] },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        {
          name: 'move',
          speed: 'speed',
          motion: {
            blend2D: {
              x: 'moveAngle',
              y: 'speed',
              points: [
                { slot: 'walk', at: [0, 1.4] },
                { slot: 'run', at: [0, 4] },
                { slot: 'strafe', at: [1.57, 1.4] },
              ],
            },
          },
        },
        {
          name: 'jump',
          loop: 'ONCE',
          motion: { slot: 'jump' },
          onEnter: { hasLanded: false, sinceLand: 0 },
        },
      ],
      transitions: [
        { from: 'idle', to: 'move', when: 'speed > 0.2', duration: 0.2 },
        { from: 'move', to: 'idle', when: 'speed < 0.1', duration: 0.25, minTimeInState: 0.1 },
        { from: '*', to: 'jump', when: "locomotionState == 'JUMP'", duration: 0.1 },
        { from: 'jump', to: 'idle', when: 'land', duration: 0.15, priority: 1 },
        { from: 'jump', to: 'move', exitPhase: 1, duration: 0.2 },
      ],
    },
    {
      name: 'upper',
      mask: 'upperBody',
      space: 'MESH',
      weight: 'aim',
      weightBlendTime: 0.25,
      entry: 'aiming',
      states: [
        {
          name: 'aiming',
          motion: {
            blend1D: {
              x: 'aim',
              points: [
                { slot: 'aimDown', at: -1 },
                { slot: 'aimUp', at: 1 },
              ],
            },
          },
        },
      ],
    },
  ],
});

const problemsOf = (def: AnimGraphDef) => {
  try {
    compileAnimGraph(def);
  } catch (error) {
    return (error as Error).message.split('\n').slice(1);
  }
  throw new Error('no problem found');
};

/** `GRAPH` with its base layer changed */
const withBase = (base: Partial<AnimGraphDef['layers'][number]>): AnimGraphDef => ({
  ...GRAPH,
  layers: [{ ...GRAPH.layers[0], ...base }, GRAPH.layers[1]],
});

describe('compileAnimGraph', () => {
  const graph = compileAnimGraph(GRAPH);

  test('the values: Facts, Vars, then the built-ins, with their kinds and initial values', () => {
    expect(graph.valueNames).toEqual([
      'speed',
      'moveAngle',
      'isGrounded',
      'locomotionState',
      'land',
      'aim',
      'sinceLand',
      'hasLanded',
      'timeInState',
      'phase',
      'syncMarker',
      'yawDrift',
    ]);
    expect([...graph.initialValues]).toEqual([0, 0, 1, 1, 0, 0.5, 0, 1, 0, 0, -1, 0]);
    expect(graph.valueKinds[3]).toBe(ANIM_VALUE_KIND.ENUM);
    expect(graph.enumNames[3]).toEqual(['IDLE', 'WALK', 'JUMP']);
    expect(graph.factCount).toBe(6);
    expect([...graph.triggerSlots]).toEqual([4]);
    expect([...graph.timerSlots]).toEqual([6]);
    expect([graph.timeInStateSlot, graph.phaseSlot, graph.syncMarkerSlot]).toEqual([8, 9, 10]);
    expect(graph.yawDriftSlot).toBe(11);
  });

  test("sync groups: their markers, an AnimState's group, syncMarker's names", () => {
    const synced = compileAnimGraph(
      defineAnimGraph({
        facts: {},
        syncGroups: {
          feet: { markers: ['footL', 'footR'] },
          hands: { markers: ['handR', 'footL'] },
        },
        layers: [
          {
            name: 'base',
            entry: 'walk',
            states: [
              { name: 'walk', motion: { slot: 'walk' }, sync: 'feet' },
              { name: 'wave', motion: { slot: 'wave' }, sync: 'hands', loop: 'ONCE' },
              { name: 'idle', motion: { slot: 'idle' } },
            ],
            transitions: [{ from: 'walk', to: 'idle', when: "syncMarker == 'footR'", duration: 0 }],
          },
        ],
      })
    );
    expect(synced.markerNames).toEqual(['footL', 'footR', 'handR']);
    expect(synced.syncGroups.map(({ name, markerIds }) => [name, [...markerIds]])).toEqual([
      ['feet', [0, 1]],
      ['hands', [2, 0]],
    ]);
    expect(synced.layers[0].states.map(({ syncGroup }) => syncGroup)).toEqual([0, 1, -1]);
    expect(synced.enumNames[synced.syncMarkerSlot]).toBe(synced.markerNames);
  });

  test('the clip slots, each state its own', () => {
    expect(graph.slots).toEqual(['idle', 'walk', 'run', 'strafe', 'jump', 'aimDown', 'aimUp']);
    const [idle, move, jump] = graph.layers[0].states;
    expect([...idle.slots]).toEqual([0]);
    expect(move.motion).toBe(ANIM_MOTION.BLEND_2D);
    expect([...move.slots]).toEqual([1, 2, 3]);
    expect([move.xSlot, move.ySlot, move.speedSlot]).toEqual([1, 0, 0]);
    expect(move.blend2D!.triangles.length).toBe(3);
    expect(jump.loop).toBe('ONCE');
    expect([...jump.onEnterSlots]).toEqual([7, 6]);
    expect([...jump.onEnterValues]).toEqual([0, 0]);
    expect(graph.layers[1].states[0].blend1D!.ats).toEqual(Float64Array.of(-1, 1));
  });

  test('each state its rows and the any-state rows, by priority then order', () => {
    const { rows, entry } = graph.layers[0];
    expect(entry).toBe(0);
    const describeRows = (state: number) => rows[state].map((row) => row.index);
    expect(describeRows(0)).toEqual([0, 2]);
    expect(describeRows(1)).toEqual([1, 2]);
    // Its own any-state row left out, the priority 1 row first
    expect(describeRows(2)).toEqual([3, 4]);
    expect(rows[1][0].minTimeInState).toBe(0.1);
    expect(rows[2][1]).toMatchObject({ condition: null, exitPhase: 1, to: 1 });
    expect(rows[0][1]).toMatchObject({ isAny: true, to: 2, exitPhase: -1 });
    expect(rows[0].map((row) => row.kind)).toEqual([
      ANIM_TRANSITION_KIND.CROSSFADE,
      ANIM_TRANSITION_KIND.CROSSFADE,
    ]);
  });

  test('the layer: its mask, space, weight slot', () => {
    expect(graph.layers[1]).toMatchObject({
      maskName: 'upperBody',
      isMeshSpace: true,
      isAdditive: false,
      weightSlot: 5,
      weightRate: 4,
      referenceSlot: -1,
    });
    expect(graph.layers[0]).toMatchObject({
      mask: null,
      weight: 1,
      weightSlot: -1,
      weightRate: Infinity,
    });
  });

  test('cached per definition', () => {
    expect(compileAnimGraph(GRAPH)).toBe(graph);
  });

  // p387 N7
  test("the problems by path: their keys and indices, a condition's column", () => {
    const def: AnimGraphDef = {
      ...GRAPH,
      facts: { ...GRAPH.facts, 'a.b': { type: 'NUMBER' } },
      layers: [
        {
          ...GRAPH.layers[0],
          transitions: [
            ...GRAPH.layers[0].transitions!,
            { from: 'idle', to: 'move', when: 'speed > 0.2 && sped', duration: 0.2 },
          ],
        },
        GRAPH.layers[1],
      ],
    };
    const problems = getAnimGraphProblems(def);
    expect(problems).toEqual([
      {
        path: ['facts', 'a.b'],
        message: "'a.b' isn't a name a condition can read (letters, digits, _)",
      },
      {
        path: ['layers', 0, 'transitions', 5, 'when'],
        message: "'speed > 0.2 && sped' at 16: no Fact, Var or built-in 'sped'",
        column: 16,
      },
    ]);
    // Cached with the compile, which throws them in its format
    expect(getAnimGraphProblems(def)).toBe(problems);
    expect(problemsOf(def)).toEqual([
      "- facts.a.b: 'a.b' isn't a name a condition can read (letters, digits, _)",
      "- layers[0].transitions[5].when: 'speed > 0.2 && sped' at 16: no Fact, Var or built-in 'sped'",
    ]);
    expect(getAnimGraphProblems(GRAPH)).toEqual([]);
    expect(formatAnimGraphPath(['layers', 0, 'states', 2, 'motion', 'phrase', 'stop', 1])).toBe(
      'layers[0].states[2].motion.phrase.stop[1]'
    );
    expect(formatAnimGraphPath(['modifiers', 3])).toBe('modifiers[3]');
  });

  test('every problem, with its path', () => {
    expect(
      problemsOf({
        facts: {
          speed: { type: 'NUMBER' },
          phase: { type: 'NUMBER' },
          'my-fact': { type: 'BOOL' },
          mode: { type: 'ENUM', names: ['A', 'A'], default: 'B' },
        },
        vars: { speed: { type: 'BOOL' } },
        masks: { m: [{ weight: 2 }, { role: 'TAIL' as 'HIPS', weight: 1 }] },
        layers: [
          {
            name: 'base',
            mask: 'm',
            entry: 'nowhere',
            states: [
              { name: 'a', motion: { slot: 'a' }, speed: 'mode', onEnter: { speed: 1 } },
              { name: 'a', motion: { blend1D: { x: 'nope', points: [] } } },
            ],
            transitions: [
              { from: 'b', to: 'a', when: 'speed >', duration: -1, exitPhase: 2 },
              { from: '*', to: 'c', when: "mode == 'C'", duration: 0, kind: 'FADE' as 'FROZEN' },
            ],
          },
          {
            name: 'base',
            weightBlendTime: -1,
            reference: { slot: 'ref', time: 0 },
            entry: 'x',
            states: [
              {
                name: 'x',
                motion: {
                  blend2D: {
                    x: 'speed',
                    y: 'speed',
                    points: [
                      { slot: 'p', at: [0, 0] },
                      { slot: 'q', at: [0, 0] },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })
    ).toEqual([
      "- facts.phase: 'phase' is reserved",
      "- facts.my-fact: 'my-fact' isn't a name a condition can read (letters, digits, _)",
      '- facts.mode: an enum name is there twice',
      "- facts.mode.default: 'B' isn't one of its names",
      "- vars.speed: 'speed' is a Fact or Var already",
      '- masks.m[0]: name the bone by `role` or by `bone`, one of them',
      '- masks.m[0].weight: a weight is 0-1',
      "- masks.m[1].role: 'TAIL' isn't a bone role",
      '- layers[0]: the first layer is the base: every bone, OVERRIDE (no mask, not ADDITIVE)',
      "- layers[0].states[0].speed: 'mode' isn't a number",
      "- layers[0].states[0].onEnter.speed: no Var 'speed' (a Fact is the game's to set)",
      "- layers[0].states[1]: 'a' is an AnimState already",
      "- layers[0].states[1].motion.blend1D.x: no Fact or Var 'nope'",
      '- layers[0].states[1].motion.blend1D.points: a blend space needs points',
      "- layers[0].entry: no AnimState 'nowhere'",
      "- layers[0].transitions[0].from: no AnimState 'b'",
      '- layers[0].transitions[0].duration: a duration is 0 or more seconds',
      '- layers[0].transitions[0].exitPhase: a phase is 0-1',
      "- layers[0].transitions[0].when: 'speed >' at 8: unexpected the end",
      "- layers[0].transitions[1].to: no AnimState 'c'",
      "- layers[0].transitions[1].kind: unknown kind 'FADE'",
      "- layers[0].transitions[1].when: 'mode == 'C'' at 9: 'C' isn't one of mode's names (A, A)",
      "- layers[1]: 'base' is a layer already",
      '- layers[1].weightBlendTime: a blend time is 0 or more seconds',
      '- layers[1].reference: only an additive layer has a reference',
      '- layers[1].states[0].motion.blend2D.points[1].at: another point is there already',
    ]);
  });

  test("a sync group's and a synced AnimState's problems", () => {
    expect(
      problemsOf({
        facts: {},
        syncGroups: { none: { markers: [] }, twice: { markers: ['a', 'a'] } },
        layers: [
          {
            name: 'base',
            entry: 'a',
            states: [
              { name: 'a', motion: { slot: 'a' }, sync: 'feet' },
              { name: 'b', motion: { slot: 'b' }, sync: 'twice', loop: 'PING_PONG' },
            ],
            transitions: [{ from: 'a', to: 'b', when: "syncMarker == 'c'", duration: 0 }],
          },
        ],
      })
    ).toEqual([
      '- syncGroups.none.markers: a sync group needs a marker',
      '- syncGroups.twice.markers: a marker is there twice',
      "- layers[0].states[0].sync: no sync group 'feet'",
      "- layers[0].states[1].sync: a PING_PONG AnimState can't be synced",
      "- layers[0].transitions[0].when: 'syncMarker == 'c'' at 15: 'c' isn't one of syncMarker's names (a)",
    ]);
  });

  test("a speed match: its value slot and clamp, a Phrase's parts sharing it, its problems", () => {
    const matched = compileAnimGraph({
      facts: { speed: { type: 'NUMBER' }, go: { type: 'BOOL' } },
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' } },
            {
              name: 'walk',
              match: { speed: 'speed', clamp: [0.5, 2] },
              motion: {
                phrase: {
                  start: [{ slot: 'start' }],
                  loop: { slot: 'loop' },
                  stopWhen: '!go',
                  then: 'idle',
                },
              },
            },
          ],
        },
      ],
    });
    const [idle, ...parts] = matched.layers[0].states;
    expect(idle).toMatchObject({ matchSlot: -1, matchMin: 0.8, matchMax: 1.25 });
    const speedSlot = matched.valueSlots.get('speed');
    for (const part of parts) {
      expect(part).toMatchObject({ matchSlot: speedSlot, matchMin: 0.5, matchMax: 2 });
    }
    expect(
      problemsOf({
        facts: { go: { type: 'BOOL' } },
        layers: [
          {
            name: 'base',
            entry: 'a',
            states: [
              { name: 'a', motion: { slot: 'a' }, match: { speed: 'pace' } },
              { name: 'b', motion: { slot: 'b' }, match: { speed: 'go', clamp: [1.5, 1] } },
            ],
          },
        ],
      })
    ).toEqual([
      "- layers[0].states[0].match.speed: no Fact or Var 'pace'",
      "- layers[0].states[1].match.speed: 'go' isn't a number",
      '- layers[0].states[1].match.clamp: a clamp is [min, max], 0 < min ≤ max',
    ]);
  });

  test("a distance match: its kind, its distance left, a Phrase's parts', its problems", () => {
    const matched = compileAnimGraph({
      facts: { speed: { type: 'NUMBER' }, stopDistance: { type: 'NUMBER' }, go: { type: 'BOOL' } },
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' } },
            {
              name: 'walk',
              match: { speed: 'speed' },
              motion: {
                phrase: {
                  start: [{ slot: 'start', match: { distance: 'START' } }],
                  loop: { slot: 'loop' },
                  stop: [{ slot: 'stop', match: { distance: 'STOP', clamp: [1, 2] } }],
                  stopWhen: '!go',
                  then: 'idle',
                },
              },
            },
          ],
        },
      ],
    });
    const [idle, start, loop, stop] = matched.layers[0].states;
    const speedSlot = matched.valueSlots.get('speed');
    expect(idle).toMatchObject({ matchDistance: ANIM_DISTANCE.NONE, remainingSlot: -1 });
    expect(start).toMatchObject({
      matchDistance: ANIM_DISTANCE.START,
      matchSlot: -1,
      remainingSlot: -1,
      matchMin: 0.5,
      matchMax: 3,
    });
    // The loop keeps the Phrase's speed match
    expect(loop).toMatchObject({ matchDistance: ANIM_DISTANCE.NONE, matchSlot: speedSlot });
    expect(stop).toMatchObject({
      matchDistance: ANIM_DISTANCE.STOP,
      remainingSlot: matched.valueSlots.get('stopDistance'),
      matchMin: 1,
      matchMax: 2,
    });
    expect(matched.usesDistance).toBe(true);
    expect(matched.layers[0].hasDistanceMatch).toBe(true);
    expect(
      problemsOf({
        facts: { x: { type: 'NUMBER' } },
        layers: [
          {
            name: 'base',
            entry: 'a',
            states: [
              { name: 'a', motion: { slot: 'a' }, match: { distance: 'STOP' } },
              {
                name: 'b',
                motion: { blend1D: { x: 'x', points: [{ slot: 'b', at: 0 }] } },
                loop: 'ONCE',
                match: { distance: 'START', remaining: 'x' },
              },
              {
                name: 'c',
                motion: { slot: 'c' },
                loop: 'ONCE',
                // @ts-expect-error: an unknown kind
                match: { distance: 'SLIDE' },
              },
            ],
          },
        ],
      })
    ).toEqual([
      "- layers[0].states[0].match: a distance match's clip plays ONCE",
      "- layers[0].states[0].match.remaining: no Fact or Var 'stopDistance'",
      '- layers[0].states[1].match: a distance match plays one clip (`{ slot }`)',
      '- layers[0].states[1].match.remaining: a START match has no distance left',
      "- layers[0].states[2].match.distance: unknown distance match 'SLIDE'",
    ]);
  });

  test('a phase match: its value slot (a name or an expression), its problems', () => {
    const matched = compileAnimGraph({
      facts: { crouchBlend: { type: 'NUMBER' } },
      layers: [
        {
          name: 'base',
          entry: 'enter',
          states: [
            { name: 'enter', motion: { slot: 'a' }, loop: 'ONCE', match: { phase: 'crouchBlend' } },
            {
              name: 'exit',
              motion: { slot: 'b' },
              loop: 'ONCE',
              match: { phase: '1 - crouchBlend' },
            },
            { name: 'idle', motion: { slot: 'c' } },
          ],
        },
      ],
    });
    const [enter, exit, idle] = matched.layers[0].states;
    expect(enter.phaseSlot).toBe(matched.valueSlots.get('crouchBlend'));
    expect(exit.phaseSlot).toBe(matched.expressions[0].slot);
    expect(idle.phaseSlot).toBe(-1);
    expect(matched.layers[0].hasPhaseMatch).toBe(true);
    expect(matched.layers[0].hasDistanceMatch).toBe(false);
    expect(
      problemsOf({
        facts: { x: { type: 'NUMBER' } },
        syncGroups: { feet: { markers: ['footL', 'footR'] } },
        layers: [
          {
            name: 'base',
            entry: 'a',
            states: [
              { name: 'a', motion: { slot: 'a' }, match: { phase: 'x' } },
              {
                name: 'b',
                motion: { blend1D: { x: 'x', points: [{ slot: 'b', at: 0 }] } },
                loop: 'ONCE',
                match: { phase: 'y' },
              },
              {
                name: 'c',
                motion: { slot: 'c' },
                loop: 'ONCE',
                startPhase: 0.5,
                sync: 'feet',
                match: { phase: 'x' },
              },
            ],
          },
        ],
      })
    ).toEqual([
      "- layers[0].states[0].match: a phase match's clip plays ONCE",
      "- layers[0].states[1].match.phase: no Fact or Var 'y'",
      '- layers[0].states[1].match: a phase match plays one clip (`{ slot }`)',
      "- layers[0].states[2].startPhase: a phase match places its clip's phase itself",
      "- layers[0].states[2].sync: a phase match isn't synced",
    ]);
  });

  test("yaw modes: an AnimState's, a Phrase's parts', the drift's settings, their problems", () => {
    const turning = compileAnimGraph({
      facts: { go: { type: 'BOOL' } },
      drift: { yawRate: 90, maxYaw: 45 },
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' }, yaw: 'HOLD' },
            {
              name: 'walk',
              motion: {
                phrase: {
                  start: [{ slot: 'start', yaw: 'CLIP' }, { slot: 'start2' }],
                  loop: { slot: 'loop' },
                  stop: [{ slot: 'stop', yaw: 'HOLD' }],
                  stopWhen: '!go',
                  then: 'idle',
                },
              },
            },
          ],
        },
      ],
    });
    expect(turning.layers[0].states.map((state) => state.yaw)).toEqual([
      ANIM_YAW.HOLD,
      ANIM_YAW.CLIP,
      ANIM_YAW.BODY,
      ANIM_YAW.BODY,
      ANIM_YAW.HOLD,
    ]);
    expect(turning.usesDrift).toBe(true);
    expect(turning.driftYawRate).toBeCloseTo(Math.PI / 2);
    expect(turning.driftMaxYaw).toBeCloseTo(Math.PI / 4);
    // BODY alone needs no drift; the defaults 180°/s and 120°
    const plain = compileAnimGraph({
      facts: {},
      layers: [
        { name: 'base', entry: 'a', states: [{ name: 'a', motion: { slot: 'a' }, yaw: 'BODY' }] },
      ],
    });
    expect(plain.usesDrift).toBe(false);
    expect(plain.driftYawRate).toBeCloseTo(Math.PI);
    expect(plain.driftMaxYaw).toBeCloseTo((2 * Math.PI) / 3);
    expect(
      problemsOf({
        facts: {},
        layers: [
          {
            name: 'base',
            entry: 'a',
            // @ts-expect-error: an unknown mode
            states: [{ name: 'a', motion: { slot: 'a' }, yaw: 'SPIN' }],
          },
          {
            name: 'upper',
            entry: 'b',
            states: [{ name: 'b', motion: { slot: 'b' }, yaw: 'HOLD' }],
          },
        ],
      })
    ).toEqual([
      "- layers[0].states[0].yaw: unknown yaw mode 'SPIN'",
      "- layers[1].states[0].yaw: only the base layer's AnimStates turn the visual",
    ]);
  });

  // p385 L25, L26
  test("tilt modes and TRAVEL: an AnimState's, a Phrase's parts' (the Phrase's), their problems", () => {
    const tilting = compileAnimGraph({
      facts: { go: { type: 'BOOL' } },
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' } },
            { name: 'getUp', motion: { slot: 'getUp' }, loop: 'ONCE', tilt: 'UPRIGHT' },
            {
              name: 'slide',
              tilt: 'GROUND',
              yaw: 'TRAVEL',
              motion: {
                phrase: {
                  start: [{ slot: 'slideStart' }],
                  loop: { slot: 'slideLoop' },
                  stop: [{ slot: 'slideExit' }],
                  stopWhen: '!go',
                  then: 'idle',
                },
              },
            },
          ],
        },
      ],
    });
    const { states } = tilting.layers[0];
    expect(states.map((state) => state.tilt)).toEqual([
      ANIM_TILT.BODY,
      ANIM_TILT.UPRIGHT,
      ANIM_TILT.GROUND,
      ANIM_TILT.GROUND,
      ANIM_TILT.GROUND,
    ]);
    expect(states.map((state) => state.yaw).slice(2)).toEqual([
      ANIM_YAW.TRAVEL,
      ANIM_YAW.TRAVEL,
      ANIM_YAW.TRAVEL,
    ]);
    expect(tilting.usesTilt).toBe(true);
    expect(tilting.usesDrift).toBe(true);
    expect(compileAnimGraph(GRAPH).usesTilt).toBe(false);
    expect(
      problemsOf({
        facts: {},
        layers: [
          {
            name: 'base',
            entry: 'a',
            // @ts-expect-error: an unknown mode
            states: [{ name: 'a', motion: { slot: 'a' }, tilt: 'FLAT' }],
          },
          {
            name: 'upper',
            entry: 'b',
            states: [{ name: 'b', motion: { slot: 'b' }, tilt: 'UPRIGHT' }],
          },
        ],
      })
    ).toEqual([
      "- layers[0].states[0].tilt: unknown tilt mode 'FLAT'",
      "- layers[1].states[0].tilt: only the base layer's AnimStates tilt the visual",
    ]);
  });

  test("an AnimState's height and the drift's height settings; a base layer's only", () => {
    const placing = compileAnimGraph({
      facts: {},
      drift: { heightHalfLife: 0.1, groundReach: 0.5, ground: 'FEET' },
      layers: [
        {
          name: 'base',
          entry: 'a',
          states: [
            { name: 'a', motion: { slot: 'a' }, height: 'GROUND' },
            { name: 'b', motion: { slot: 'b' }, height: 'BODY' },
            { name: 'c', motion: { slot: 'c' } },
          ],
        },
      ],
    });
    expect(placing.layers[0].states.map((state) => state.height)).toEqual([
      ANIM_HEIGHT.GROUND,
      ANIM_HEIGHT.BODY,
      ANIM_HEIGHT.BODY,
    ]);
    expect(placing).toMatchObject({
      usesHeight: true,
      usesDrift: true,
      usesTilt: false,
      driftHeightHalfLife: 0.1,
      driftGroundReach: 0.5,
      driftGround: ANIM_DRIFT_GROUND.FEET,
    });
    expect(compileAnimGraph(GRAPH)).toMatchObject({
      usesHeight: false,
      driftHeightHalfLife: 0.05,
      driftGroundReach: 0.8,
      driftGround: ANIM_DRIFT_GROUND.RAY,
    });
    expect(
      problemsOf({
        facts: {},
        drift: { ground: 'BODY' as 'RAY' },
        layers: [
          {
            name: 'base',
            entry: 'a',
            // @ts-expect-error: an unknown mode
            states: [{ name: 'a', motion: { slot: 'a' }, height: 'FLOAT' }],
          },
          {
            name: 'upper',
            entry: 'b',
            states: [{ name: 'b', motion: { slot: 'b' }, height: 'GROUND' }],
          },
        ],
      })
    ).toEqual([
      "- drift.ground: unknown ground 'BODY'",
      "- layers[0].states[0].height: unknown height mode 'FLOAT'",
      "- layers[1].states[0].height: only the base layer's AnimStates place the visual",
    ]);
  });

  // p405 Phase 4
  test("LEAN: an AnimState's and a Phrase's parts', the drift's lean and its defaults, its problems", () => {
    const leaning = compileAnimGraph({
      facts: { go: { type: 'BOOL' } },
      drift: { lean: { angle: 6, acceleration: 8, maxAngle: 10, halfLife: 0.2 } },
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' } },
            {
              name: 'move',
              tilt: 'LEAN',
              motion: {
                phrase: {
                  start: [{ slot: 'start' }],
                  loop: { slot: 'loop' },
                  stop: [{ slot: 'stop' }],
                  stopWhen: '!go',
                  then: 'idle',
                },
              },
            },
          ],
        },
      ],
    });
    expect(leaning.layers[0].states.map((state) => state.tilt)).toEqual([
      ANIM_TILT.BODY,
      ANIM_TILT.LEAN,
      ANIM_TILT.LEAN,
      ANIM_TILT.LEAN,
    ]);
    const radians = Math.PI / 180;
    expect(leaning).toMatchObject({
      usesTilt: true,
      usesLean: true,
      usesDrift: true,
      leanHalfLife: 0.2,
    });
    expect(leaning.leanGain).toBeCloseTo((6 * radians) / 8, 12);
    expect(leaning.leanMax).toBeCloseTo(10 * radians, 12);
    // The defaults: 7° at 7 m/s², at most 12°, 0.15 s
    const defaults = compileAnimGraph(GRAPH);
    expect(LEAN_DEFAULTS).toEqual({ angle: 7, acceleration: 7, maxAngle: 12, halfLife: 0.15 });
    expect(defaults.leanGain).toBeCloseTo(radians, 12);
    expect(defaults.leanMax).toBeCloseTo(12 * radians, 12);
    expect(defaults.leanHalfLife).toBe(0.15);
    // A half-life of 0 is at once
    expect(compileAnimGraph({ ...GRAPH, drift: { lean: { halfLife: 0 } } }).leanHalfLife).toBe(0);
    expect(
      problemsOf({
        ...GRAPH,
        drift: { lean: { angle: 0, acceleration: -1, maxAngle: 50, halfLife: -0.1 } },
      })
    ).toEqual([
      '- drift.lean.angle: an angle is over 0 to 45 degrees',
      '- drift.lean.acceleration: an acceleration is over 0',
      '- drift.lean.maxAngle: an angle is over 0 to 45 degrees',
      '- drift.lean.halfLife: a half-life is 0 or more seconds',
    ]);
    expect(problemsOf({ ...GRAPH, drift: { lean: { angle: '7' as unknown as number } } })).toEqual([
      '- drift.lean.angle: an angle is over 0 to 45 degrees',
    ]);
  });

  test("the pose modifiers: their values, layer and slots, a layer's STRIDE_WARP, their problems", () => {
    const layer = (name: string) => ({
      name,
      entry: 'a',
      states: [{ name: 'a', motion: { slot: 'a' } }],
    });
    const graph = compileAnimGraph({
      facts: { left: { type: 'NUMBER' }, forward: { type: 'NUMBER' }, on: { type: 'BOOL' } },
      layers: [layer('base'), layer('upper')],
      modifiers: [
        { type: 'STRIDE_WARP', weight: 'on' },
        {
          type: 'ORIENTATION_WARP',
          layer: 'upper',
          weight: 0.5,
          direction: { left: 'left', forward: 'forward' },
          maxAngle: 30,
        },
        { type: 'FOOT_LOCK' },
        { type: 'FOOT_LOCK', maxDistance: 0.2, blendTime: 0 },
        { type: 'FOOT_IK', weight: 'on', weightBlendTime: 0.25, maxDrop: 0.1 },
        { type: 'AIM_YAW', layer: 'upper', yaw: 'left' },
        { type: 'AIM_YAW', yaw: 'left - forward', maxAngle: 60 },
        { type: 'FOOT_IK', floor: 'CASTS' },
        { type: 'FOOT_IK', floor: 'CASTS', castUp: 0.3, castDown: 1.2, floorHalfLife: 0.1 },
      ],
    });
    expect(graph.modifiers[0]).toMatchObject({
      type: ANIM_MODIFIER.STRIDE_WARP,
      typeName: 'STRIDE_WARP',
      weightSlot: graph.valueSlots.get('on'),
      layer: 0,
      strideMin: 0.5,
      strideMax: 1.5,
    });
    expect(graph.modifiers[1]).toMatchObject({
      type: ANIM_MODIFIER.ORIENTATION_WARP,
      weight: 0.5,
      weightSlot: -1,
      layer: 1,
      leftSlot: graph.valueSlots.get('left'),
      forwardSlot: graph.valueSlots.get('forward'),
    });
    expect(graph.modifiers[1].maxAngle).toBeCloseTo(Math.PI / 6);
    expect(graph.modifiers[2]).toMatchObject({
      type: ANIM_MODIFIER.FOOT_LOCK,
      layer: 0,
      maxDistance: 0.15,
      blendTime: 0.15,
    });
    expect(graph.modifiers[3]).toMatchObject({ maxDistance: 0.2, blendTime: 0 });
    expect(graph.modifiers[4]).toMatchObject({
      type: ANIM_MODIFIER.FOOT_IK,
      weightSlot: graph.valueSlots.get('on'),
      maxDrop: 0.1,
      dropHalfLife: 0.08,
      floor: FOOT_FLOOR.RAY,
      castUp: 0,
      castDown: 0,
      floorHalfLife: 0,
    });
    // p402: a FOOT_IK's casts, castDown -1 for the leg's length
    expect(graph.modifiers[7]).toMatchObject({
      floor: FOOT_FLOOR.CASTS,
      castUp: 0.5,
      castDown: -1,
      floorHalfLife: 0.05,
    });
    expect(graph.modifiers[8]).toMatchObject({ castUp: 0.3, castDown: 1.2, floorHalfLife: 0.1 });
    expect(graph.modifiers[5]).toMatchObject({
      type: ANIM_MODIFIER.AIM_YAW,
      typeName: 'AIM_YAW',
      layer: 1,
      yawSlot: graph.valueSlots.get('left'),
    });
    expect(graph.modifiers[5].maxAngle).toBeCloseTo(Math.PI / 2);
    expect(graph.modifiers[6].yawSlot).toBe(graph.expressions[0].slot);
    expect(graph.modifiers[6].maxAngle).toBeCloseTo(Math.PI / 3);
    expect(graph.modifiers[0].yawSlot).toBe(-1);
    expect(graph.layers.map((l) => l.strideWarp)).toEqual([0, -1]);
    // p403 Phase 3: a weight's ease, at once without one
    expect(graph.modifiers.map((m) => m.weightRate)).toEqual(
      graph.modifiers.map((_, m) => (m === 4 ? 4 : Infinity))
    );
    expect(
      problemsOf({
        facts: { mode: { type: 'ENUM', names: ['A'] } },
        layers: [layer('base')],
        modifiers: [
          { type: 'STRIDE_WARP', clamp: [1.2, 2], weight: 2 },
          { type: 'STRIDE_WARP', layer: 'base' },
          { type: 'STRIDE_WARP', layer: 'legs' },
          {
            type: 'ORIENTATION_WARP',
            direction: { left: 'mode', forward: 'pace' },
            maxAngle: 0,
            weight: 'mode',
          },
          { type: 'TWIST' as 'STRIDE_WARP' },
          { type: 'FOOT_LOCK', maxDistance: 0, blendTime: -1 },
          { type: 'FOOT_IK', maxDrop: -1, dropHalfLife: 0 },
          { type: 'AIM_YAW', yaw: 'mode', maxAngle: 200 },
          { type: 'AIM_YAW', yaw: 'phase + 1' },
          { type: 'FOOT_IK', floor: 'CASTS', castUp: 0, castDown: -1, floorHalfLife: 0 },
          { type: 'FOOT_IK', floor: 'PLANE' as 'RAY' },
          { type: 'STRIDE_WARP', layer: 'base', weightBlendTime: -1 },
        ],
      })
    ).toEqual([
      '- modifiers[0].weight: a weight is 0-1',
      '- modifiers[0].clamp: a stride clamp is [min, max], 0 < min ≤ 1 ≤ max',
      "- modifiers[1]: the layer 'base' has a STRIDE_WARP already",
      "- modifiers[2].layer: no layer 'legs'",
      "- modifiers[3].weight: 'mode' isn't a number or a bool",
      "- modifiers[3].direction.left: 'mode' isn't a number",
      "- modifiers[3].direction.forward: no Fact or Var 'pace'",
      '- modifiers[3].maxAngle: an angle is 0-180°',
      "- modifiers[4].type: unknown pose modifier 'TWIST'",
      '- modifiers[5].maxDistance: a distance is over 0',
      '- modifiers[5].blendTime: a time is 0 or more',
      '- modifiers[6].maxDrop: a distance is 0 or more',
      '- modifiers[6].dropHalfLife: a time is over 0',
      "- modifiers[7].yaw: 'mode' isn't a number",
      '- modifiers[7].maxAngle: an angle is 0-180°',
      "- modifiers[8].yaw: 'phase + 1' at 1: no Fact, Var or built-in 'phase'",
      '- modifiers[9].castUp: a distance is over 0',
      '- modifiers[9].castDown: a distance is over 0',
      '- modifiers[9].floorHalfLife: a time is over 0',
      "- modifiers[10].floor: unknown floor 'PLANE'",
      // p403 Phase 3
      '- modifiers[11].weightBlendTime: a blend time is 0 or more seconds',
      "- modifiers[11]: the layer 'base' has a STRIDE_WARP already",
    ]);
  });

  // p401 D2, D3
  test('the IK modifiers and the targets: their bones, target, pole, tip and settings, their problems', () => {
    const layer = { name: 'base', entry: 'a', states: [{ name: 'a', motion: { slot: 'a' } }] };
    const graph = compileAnimGraph({
      facts: { reach: { type: 'NUMBER' } },
      targets: { hand: { type: 'TRANSFORM' }, elbow: { type: 'POINT' } },
      layers: [layer],
      modifiers: [
        {
          type: 'TWO_BONE_IK',
          weight: 'reach',
          root: 'LEFT_UPPER_ARM',
          mid: 'forearm.L',
          end: 'LEFT_HAND',
          target: 'hand',
          pole: { target: 'elbow' },
          matchRotation: true,
          softReach: 0.05,
        },
        {
          type: 'TWO_BONE_IK',
          root: 'a',
          mid: 'b',
          end: 'c',
          target: 'elbow',
          pole: { direction: [0, 0, -1] },
        },
        {
          type: 'CHAIN_IK',
          from: 'turret',
          to: 'wrist',
          solver: 'CCD',
          target: 'elbow',
          tip: 'grip',
        },
        {
          type: 'CHAIN_IK',
          from: 'tentacle_01',
          to: 'tentacle_12',
          solver: 'FABRIK',
          target: 'hand',
          tip: [0, 0.125, 0],
          iterations: 4,
          tolerance: 0,
          maxStep: 30,
        },
      ],
    });
    expect(graph.targets).toEqual([
      { name: 'hand', isTransform: true },
      { name: 'elbow', isTransform: false },
    ]);
    expect([...graph.targetIndex]).toEqual([
      ['hand', 0],
      ['elbow', 1],
    ]);
    expect(graph.modifiers[0]).toMatchObject({
      type: ANIM_MODIFIER.TWO_BONE_IK,
      typeName: 'TWO_BONE_IK',
      weightSlot: graph.valueSlots.get('reach'),
      boneNames: ['LEFT_UPPER_ARM', 'forearm.L', 'LEFT_HAND'],
      target: 0,
      poleKind: IK_POLE.POINT,
      poleTarget: 1,
      matchRotation: true,
      softReach: 0.05,
    });
    expect(graph.modifiers[1]).toMatchObject({
      target: 1,
      poleKind: IK_POLE.DIRECTION,
      poleTarget: -1,
      poleDirection: [0, 0, -1],
      matchRotation: false,
      softReach: 0,
    });
    expect(graph.modifiers[2]).toMatchObject({
      type: ANIM_MODIFIER.CHAIN_IK,
      boneNames: ['turret', 'wrist'],
      solver: IK_SOLVER.CCD,
      target: 1,
      tip: [0, 0, 0],
      tipSocket: 'grip',
      iterations: 10,
      tolerance: 0.001,
      maxStep: 0,
    });
    expect(graph.modifiers[3]).toMatchObject({
      solver: IK_SOLVER.FABRIK,
      target: 0,
      tip: [0, 0.125, 0],
      tipSocket: null,
      iterations: 4,
      tolerance: 0,
    });
    expect(graph.modifiers[3].maxStep).toBeCloseTo(Math.PI / 6);
    // Another type's IK fields at their defaults
    expect(
      compileAnimGraph({ facts: {}, layers: [layer], modifiers: [{ type: 'FOOT_IK' }] })
        .modifiers[0]
    ).toMatchObject({ boneNames: [], target: -1, poleKind: IK_POLE.NONE });

    expect(
      problemsOf({
        facts: {},
        targets: { point: { type: 'POINT' }, odd: { type: 'PLANE' as 'POINT' } },
        layers: [layer],
        modifiers: [
          {
            type: 'TWO_BONE_IK',
            root: 'a',
            mid: 'a',
            end: '',
            target: 'hand',
            pole: { target: 'knee' },
          },
          {
            type: 'TWO_BONE_IK',
            root: 'a',
            mid: 'b',
            end: 'c',
            target: 'point',
            pole: { direction: [0, 0, 0] },
            matchRotation: true,
            softReach: 1,
          },
          {
            type: 'CHAIN_IK',
            from: 'a',
            to: 'a',
            solver: 'JACOBIAN' as 'CCD',
            target: 'point',
            tip: '',
            iterations: 0.5,
            tolerance: -1,
            maxStep: 200,
          },
          {
            type: 'CHAIN_IK',
            from: 'a',
            to: 'b',
            solver: 'CCD',
            target: 'point',
            tip: [0, NaN, 0],
          },
        ],
      })
    ).toEqual([
      "- targets.odd.type: unknown target type 'PLANE'",
      "- modifiers[0].mid: 'a' is the root already",
      '- modifiers[0].end: a bone is a role or a bone name',
      "- modifiers[0].target: no target 'hand' (the graph's targets)",
      "- modifiers[0].pole.target: no target 'knee' (the graph's targets)",
      '- modifiers[1].pole.direction: a direction has a length',
      "- modifiers[1].matchRotation: the target 'point' is a POINT: a rotation to match is a TRANSFORM's",
      '- modifiers[1].softReach: a soft reach is 0 to under 1',
      "- modifiers[2].solver: unknown solver 'JACOBIAN'",
      "- modifiers[2].tip: a tip is a point or a socket's name",
      '- modifiers[2].iterations: iterations are a whole number, 1-100',
      '- modifiers[2].tolerance: a distance is 0 or more',
      '- modifiers[2].maxStep: an angle is 0-180°',
      '- modifiers[3].tip: a point is 3 numbers',
    ]);
  });

  // p402 Phase 3
  test("a LIMB_CLAMP's ends, margins and states, and their problems", () => {
    const states = (...names: string[]) => names.map((name) => ({ name, motion: { slot: name } }));
    const layers = [
      { name: 'base', entry: 'walk', states: states('walk', 'tumble', 'roll') },
      { name: 'upper', entry: 'idle', states: states('idle') },
    ];
    const graph = compileAnimGraph({
      facts: { down: { type: 'BOOL' } },
      layers,
      modifiers: [
        { type: 'LIMB_CLAMP' },
        {
          type: 'LIMB_CLAMP',
          weight: 'down',
          states: ['roll', 'tumble'],
          bones: ['LEFT_HAND', 'RIGHT_FOOT'],
          margin: { head: 0.2, feet: 0.01 },
        },
        { type: 'LIMB_CLAMP', layer: 'upper', states: ['idle'], margin: 0.05 },
        { type: 'FOOT_IK' },
        { type: 'LIMB_CLAMP', floor: 'CASTS' },
        { type: 'LIMB_CLAMP', floor: 'CASTS', castUp: 0.3, castDown: 0.6 },
      ],
    });
    expect(graph.modifiers[0]).toMatchObject({
      type: ANIM_MODIFIER.LIMB_CLAMP,
      typeName: 'LIMB_CLAMP',
      limbs: 0b11111,
      stateMask: null,
    });
    expect(Array.from(graph.modifiers[0].margins)).toEqual([0.1, 0.04, 0.04, 0, 0]);
    expect(graph.modifiers[1]).toMatchObject({
      weightSlot: graph.valueSlots.get('down'),
      limbs: (1 << LIMB.LEFT_HAND) | (1 << LIMB.RIGHT_FOOT),
    });
    expect(Array.from(graph.modifiers[1].margins)).toEqual([0.2, 0.04, 0.04, 0.01, 0.01]);
    expect(Array.from(graph.modifiers[1].stateMask!)).toEqual([0, 1, 1]);
    expect(graph.modifiers[2].layer).toBe(1);
    expect(Array.from(graph.modifiers[2].margins)).toEqual([0.05, 0.05, 0.05, 0.05, 0.05]);
    expect(Array.from(graph.modifiers[2].stateMask!)).toEqual([1]);
    // Another type's: none
    expect(graph.modifiers[3]).toMatchObject({ limbs: 0, stateMask: null });
    expect(graph.modifiers[3].margins).toHaveLength(0);
    // The floor: the plane by default; casts reaching 0.5 over and 1 under each end by default
    expect(graph.modifiers[0]).toMatchObject({ floor: FOOT_FLOOR.RAY, castUp: 0, castDown: 0 });
    expect(graph.modifiers[4]).toMatchObject({
      floor: FOOT_FLOOR.CASTS,
      castUp: 0.5,
      castDown: 1,
      floorHalfLife: 0,
    });
    expect(graph.modifiers[5]).toMatchObject({ castUp: 0.3, castDown: 0.6 });
    expect(
      problemsOf({
        facts: {},
        layers,
        modifiers: [
          { type: 'LIMB_CLAMP', bones: [], states: [] },
          { type: 'LIMB_CLAMP', bones: ['LEFT_TOES' as 'HEAD'], states: ['idle', 'roll'] },
          { type: 'LIMB_CLAMP', margin: -1 },
          { type: 'LIMB_CLAMP', margin: { hands: -0.1 }, layer: 'legs', states: ['walk'] },
          { type: 'LIMB_CLAMP', floor: 'CASTS', castUp: 0, castDown: -1 },
          { type: 'LIMB_CLAMP', floor: 'PLANE' as 'RAY' },
        ],
      })
    ).toEqual([
      '- modifiers[0].bones: an empty list clamps nothing',
      '- modifiers[0].states: an empty list applies nowhere',
      "- modifiers[1].bones[0]: 'LEFT_TOES' isn't HEAD, LEFT_HAND, RIGHT_HAND, LEFT_FOOT, RIGHT_FOOT",
      "- modifiers[1].states[0]: no AnimState 'idle' in 'base'",
      '- modifiers[2].margin: a margin is 0 or more',
      "- modifiers[3].layer: no layer 'legs'",
      '- modifiers[3].margin.hands: a margin is 0 or more',
      '- modifiers[4].castUp: a distance is over 0',
      '- modifiers[4].castDown: a distance is over 0',
      "- modifiers[5].floor: unknown floor 'PLANE'",
    ]);
  });

  // p403 Phase 1
  test("a LOOK_AT's target, shares, chest layer, angle, behind, eases and eyes, and their problems", () => {
    const layers = [
      { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
      { name: 'aim', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'aim' } }] },
    ];
    const targets = { look: { type: 'POINT' }, grip: { type: 'TRANSFORM' } } as const;
    const graph = compileAnimGraph({
      facts: {},
      layers,
      targets,
      modifiers: [
        { type: 'LOOK_AT', target: 'look' },
        {
          type: 'LOOK_AT',
          target: 'grip',
          layer: 'aim',
          shares: { spine: 0.2, neck: 0.3 },
          keepChest: 'aim',
          maxAngle: 60,
          behind: 'HOLD',
          blendTime: 0,
          turnRate: 90,
          eyes: false,
        },
        { type: 'FOOT_IK' },
      ],
    });
    expect(graph.modifiers[0]).toMatchObject({
      type: ANIM_MODIFIER.LOOK_AT,
      typeName: 'LOOK_AT',
      target: 0,
      layer: 0,
      spineShare: 0.1,
      neckShare: 0.25,
      chestLayer: -1,
      behind: LOOK_BEHIND.RELEASE,
      blendTime: 0.3,
      hasEyes: true,
    });
    expect(graph.modifiers[0].maxAngle).toBeCloseTo((100 * Math.PI) / 180);
    expect(graph.modifiers[0].turnRate).toBeCloseTo(2 * Math.PI);
    // A TRANSFORM target is looked at by its position
    expect(graph.modifiers[1]).toMatchObject({
      target: 1,
      layer: 1,
      spineShare: 0.2,
      neckShare: 0.3,
      chestLayer: 1,
      behind: LOOK_BEHIND.HOLD,
      blendTime: 0,
      hasEyes: false,
    });
    expect(graph.modifiers[1].maxAngle).toBeCloseTo(Math.PI / 3);
    expect(graph.modifiers[1].turnRate).toBeCloseTo(Math.PI / 2);
    // Another type's: none
    expect(graph.modifiers[2]).toMatchObject({ spineShare: 0, chestLayer: -1, hasEyes: false });
    expect(
      problemsOf({
        facts: {},
        layers,
        targets,
        modifiers: [
          { type: 'LOOK_AT', target: 'gone' },
          { type: 'LOOK_AT', target: 'look', shares: { spine: 0.3, neck: 0.2 } },
          { type: 'LOOK_AT', target: 'look', shares: { spine: -0.1, neck: 2 } },
          { type: 'LOOK_AT', target: 'look', keepChest: 'legs', maxAngle: 0, blendTime: -1 },
          { type: 'LOOK_AT', target: 'look', behind: 'TURN' as 'HOLD', turnRate: 0 },
        ],
      })
    ).toEqual([
      "- modifiers[0].target: no target 'gone' (the graph's targets)",
      '- modifiers[1].shares: three spine bones and the neck take at most 1 (the head the rest)',
      '- modifiers[2].shares.spine: a share is 0-1',
      '- modifiers[2].shares.neck: a share is 0-1',
      '- modifiers[2].shares: three spine bones and the neck take at most 1 (the head the rest)',
      "- modifiers[3].keepChest: no layer 'legs'",
      '- modifiers[3].maxAngle: an angle is 0-180°',
      '- modifiers[3].blendTime: a time is 0 or more',
      "- modifiers[4].behind: unknown behind 'TURN'",
      '- modifiers[4].turnRate: a rate is over 0',
    ]);
  });

  // p403 Phase 2
  test("an AIM_IK's target, barrel, correction and layer, and their problems", () => {
    const layers = [
      { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
      { name: 'aim', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'aim' } }] },
    ];
    const targets = {
      aim: { type: 'POINT' },
      barrel: { type: 'TRANSFORM' },
      other: { type: 'TRANSFORM' },
    } as const;
    const graph = compileAnimGraph({
      facts: {},
      layers,
      targets,
      modifiers: [
        { type: 'AIM_IK', target: 'aim', barrel: 'barrel' },
        { type: 'AIM_IK', target: 'other', barrel: 'barrel', layer: 'aim', maxCorrection: 4 },
        { type: 'LOOK_AT', target: 'aim' },
      ],
    });
    expect(graph.modifiers[0]).toMatchObject({
      type: ANIM_MODIFIER.AIM_IK,
      typeName: 'AIM_IK',
      target: 0,
      barrelTarget: 1,
      layer: 0,
    });
    expect(graph.modifiers[0].maxAngle).toBeCloseTo((10 * Math.PI) / 180);
    // A TRANSFORM target is aimed at by its position
    expect(graph.modifiers[1]).toMatchObject({ target: 2, barrelTarget: 1, layer: 1 });
    expect(graph.modifiers[1].maxAngle).toBeCloseTo((4 * Math.PI) / 180);
    // Another type's: none
    expect(graph.modifiers[2]).toMatchObject({ barrelTarget: -1 });
    expect(
      problemsOf({
        facts: {},
        layers,
        targets,
        modifiers: [
          { type: 'AIM_IK', target: 'gone', barrel: 'lost' },
          { type: 'AIM_IK', target: 'barrel', barrel: 'aim' },
          { type: 'AIM_IK', target: 'aim', barrel: 'barrel', maxCorrection: 0 },
          { type: 'AIM_IK', target: 'barrel', barrel: 'barrel', maxCorrection: 181 },
        ],
      })
    ).toEqual([
      "- modifiers[0].target: no target 'gone' (the graph's targets)",
      "- modifiers[0].barrel: no target 'lost' (the graph's targets)",
      "- modifiers[1].barrel: the target 'aim' is a POINT: a barrel's direction is a TRANSFORM's rotation",
      '- modifiers[2].maxCorrection: an angle is 0-180°',
      '- modifiers[3].barrel: the barrel and the aim point are one target',
      '- modifiers[3].maxCorrection: an angle is 0-180°',
    ]);
  });

  // p404 Phase 1
  test("a HAND_IK's arm, target, tip, pole, states and curves, and their problems", () => {
    const layers = [
      { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
      {
        name: 'upper',
        entry: 'draw',
        states: [
          { name: 'draw', motion: { slot: 'draw' } },
          { name: 'aim', motion: { slot: 'aim' } },
        ],
      },
    ];
    const targets = {
      grip: { type: 'TRANSFORM' },
      elbow: { type: 'POINT' },
      spot: { type: 'POINT' },
    } as const;
    const graph = compileAnimGraph({
      facts: {},
      layers,
      targets,
      modifiers: [
        { type: 'HAND_IK', side: 'LEFT', target: 'grip' },
        {
          type: 'HAND_IK',
          side: 'RIGHT',
          target: 'grip',
          layer: 'upper',
          tip: 'weaponR',
          pole: { target: 'elbow' },
          softReach: 0.05,
          states: ['aim'],
          curve: 'handR',
        },
        { type: 'HAND_IK', side: 'LEFT', target: 'spot', matchRotation: false, curve: 'handL' },
        { type: 'HAND_IK', side: 'RIGHT', target: 'grip', curve: 'handR' },
        { type: 'AIM_IK', target: 'spot', barrel: 'grip' },
      ],
    });
    // The side's arm by role, the hand turned to the target by default, no tip, curve or states
    expect(graph.modifiers[0]).toMatchObject({
      type: ANIM_MODIFIER.HAND_IK,
      typeName: 'HAND_IK',
      boneNames: ['LEFT_UPPER_ARM', 'LEFT_LOWER_ARM', 'LEFT_HAND'],
      target: 0,
      poleKind: IK_POLE.NONE,
      matchRotation: true,
      softReach: 0,
      tipSocket: null,
      stateMask: null,
      curve: -1,
      layer: 0,
    });
    expect(graph.modifiers[1]).toMatchObject({
      boneNames: ['RIGHT_UPPER_ARM', 'RIGHT_LOWER_ARM', 'RIGHT_HAND'],
      layer: 1,
      tipSocket: 'weaponR',
      poleKind: IK_POLE.POINT,
      poleTarget: 1,
      softReach: 0.05,
      curve: 0,
    });
    expect([...graph.modifiers[1].stateMask!]).toEqual([0, 1]);
    // A POINT target with its rotation kept; the curves' names each once, in their first use's order
    expect(graph.modifiers[2]).toMatchObject({ target: 2, matchRotation: false, curve: 1 });
    expect(graph.modifiers[3].curve).toBe(0);
    expect(graph.ikCurves).toEqual(['handR', 'handL']);
    // Another type's: none
    expect(graph.modifiers[4]).toMatchObject({ curve: -1, tipSocket: null });
    expect(compileAnimGraph({ facts: {}, layers }).ikCurves).toEqual([]);
    expect(
      problemsOf({
        facts: {},
        layers,
        targets,
        modifiers: [
          { type: 'HAND_IK', side: 'UP' as 'LEFT', target: 'gone' },
          { type: 'HAND_IK', side: 'LEFT', target: 'spot' },
          { type: 'HAND_IK', side: 'LEFT', target: 'spot', matchRotation: true },
          { type: 'HAND_IK', side: 'LEFT', target: 'grip', tip: '', curve: '', softReach: 1 },
          {
            type: 'HAND_IK',
            side: 'LEFT',
            target: 'grip',
            layer: 'upper',
            states: ['idle'],
            pole: { direction: [0, 0, 0] },
          },
          { type: 'HAND_IK', side: 'LEFT', target: 'grip', states: [] },
        ],
      })
    ).toEqual([
      "- modifiers[0].side: unknown side 'UP'",
      "- modifiers[0].target: no target 'gone' (the graph's targets)",
      "- modifiers[1].target: the target 'spot' is a POINT: a rotation to match is a TRANSFORM's",
      "- modifiers[2].matchRotation: the target 'spot' is a POINT: a rotation to match is a TRANSFORM's",
      '- modifiers[3].softReach: a soft reach is 0 to under 1',
      "- modifiers[3].tip: a tip is a socket's name",
      "- modifiers[3].curve: a curve is its clips' curves' name",
      '- modifiers[4].pole.direction: a direction has a length',
      "- modifiers[4].states[0]: no AnimState 'idle' in 'upper'",
      '- modifiers[5].states: an empty list applies nowhere',
    ]);
  });

  // p404 Phase 4
  test("a HAND_IK's wall in its target's place: its defaults, its keys and their problems", () => {
    const layers = [
      {
        name: 'base',
        entry: 'idle',
        states: [
          { name: 'idle', motion: { slot: 'idle' } },
          { name: 'walk', motion: { slot: 'walk' } },
        ],
      },
    ];
    const targets = { grip: { type: 'TRANSFORM' }, spot: { type: 'POINT' } } as const;
    const graph = compileAnimGraph({
      facts: {},
      layers,
      targets,
      modifiers: [
        { type: 'HAND_IK', side: 'LEFT', wall: {}, tip: 'palmL', states: ['idle'] },
        {
          type: 'HAND_IK',
          side: 'RIGHT',
          wall: {
            reach: 0.8,
            minReach: 0.2,
            drop: -0.05,
            along: 0.2,
            fingers: -30,
            maxAngle: 45,
            halfLife: 0,
            castBack: 0.25,
          },
          matchRotation: false,
        },
        { type: 'HAND_IK', side: 'LEFT', target: 'grip' },
      ],
    });
    // No target; the hand turned to the wall by default; the defaults' angles in radians
    expect(graph.modifiers[0]).toMatchObject({
      target: -1,
      matchRotation: true,
      tipSocket: 'palmL',
      wall: {
        reach: 0.9,
        minReach: 0.35,
        drop: 0.1,
        along: 0.1,
        fingers: expect.closeTo(Math.PI / 6, 12),
        minFacing: expect.closeTo(0.5, 12),
        halfLife: 0.08,
        castBack: 0.1,
        side: 1,
      },
    });
    expect([...graph.modifiers[0].stateMask!]).toEqual([1, 0]);
    expect(graph.modifiers[1]).toMatchObject({
      matchRotation: false,
      wall: {
        reach: 0.8,
        minReach: 0.2,
        drop: -0.05,
        along: 0.2,
        fingers: expect.closeTo(-Math.PI / 6, 12),
        minFacing: expect.closeTo(Math.SQRT1_2, 12),
        halfLife: 0,
        castBack: 0.25,
        side: -1,
      },
    });
    // A target's hand has none
    expect(graph.modifiers[2]).toMatchObject({ target: 0, wall: null });
    expect(
      problemsOf({
        facts: {},
        layers,
        targets,
        modifiers: [
          { type: 'HAND_IK', side: 'LEFT' },
          { type: 'HAND_IK', side: 'LEFT', target: 'grip', wall: {} },
          // A POINT is only a target's problem
          { type: 'HAND_IK', side: 'LEFT', wall: {}, matchRotation: true },
          {
            type: 'HAND_IK',
            side: 'LEFT',
            wall: {
              reach: 1.5,
              minReach: 0.9,
              drop: Number.NaN,
              along: Infinity,
              fingers: 100,
              maxAngle: 95,
              halfLife: -1,
              castBack: -0.1,
            },
          },
          { type: 'HAND_IK', side: 'LEFT', wall: { reach: 0.3 } },
        ],
      })
    ).toEqual([
      '- modifiers[0]: a hand reaches for a target or a wall: give one',
      '- modifiers[1].wall: a hand reaches for its target or a wall, not both',
      '- modifiers[3].wall.reach: a reach is over 0, up to 1',
      '- modifiers[3].wall.drop: a distance is a number',
      '- modifiers[3].wall.along: a distance is a number',
      '- modifiers[3].wall.fingers: an angle is -90-90°',
      '- modifiers[3].wall.maxAngle: an angle is over 0, up to 90°',
      '- modifiers[3].wall.halfLife: a time is 0 or more',
      '- modifiers[3].wall.castBack: a distance is 0 or more',
      '- modifiers[4].wall.minReach: a least reach is 0 or more and under the reach',
    ]);
  });

  // p405 Phase 1
  test("a SPRING_CHAIN: its bones and tip as a CHAIN_IK's, its own keys' defaults and problems", () => {
    const layers = [
      { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
    ];
    const facts = { gust: { type: 'NUMBER' }, armed: { type: 'BOOL' } } as const;
    const graph = compileAnimGraph({
      facts,
      layers,
      modifiers: [
        { type: 'SPRING_CHAIN', from: 'tail_01', to: 'tail_05' },
        {
          type: 'SPRING_CHAIN',
          from: 'HIPS',
          to: 'strap_03',
          tip: [0, 0.1, 0],
          stiffness: 0.5,
          damping: 0.3,
          gravity: 0.5,
          wind: { x: 2, z: 'gust * 2', y: 'gust' },
          radius: 0.02,
          colliders: [
            { bone: 'SPINE_2', radius: 0.15, offset: [0, 0.05, 0.1] },
            { bone: 'LEFT_UPPER_LEG', end: 'LEFT_LOWER_LEG', radius: 0.08 },
          ],
          rate: 120,
        },
        { type: 'SPRING_CHAIN', from: 'a', to: 'b', tip: 'tailTip' },
      ],
    });
    expect(graph.modifiers[0]).toMatchObject({
      type: ANIM_MODIFIER.SPRING_CHAIN,
      boneNames: ['tail_01', 'tail_05'],
      tip: [0, 0, 0],
      tipSocket: null,
      target: -1,
      spring: {
        stiffness: 0.1,
        damping: 0.1,
        gravity: 1,
        wind: [0, 0, 0],
        windSlots: [-1, -1, -1],
        radius: 0,
        step: 1 / 60,
        colliders: [],
      },
    });
    const { spring } = graph.modifiers[1];
    expect(graph.modifiers[1]).toMatchObject({ tip: [0, 0.1, 0], tipSocket: null });
    expect(spring).toMatchObject({
      stiffness: 0.5,
      damping: 0.3,
      gravity: 0.5,
      wind: [2, 0, 0],
      radius: 0.02,
      step: 1 / 120,
      colliders: [
        { bone: 'SPINE_2', end: null, radius: 0.15, offset: [0, 0.05, 0.1] },
        { bone: 'LEFT_UPPER_LEG', end: 'LEFT_LOWER_LEG', radius: 0.08, offset: [0, 0, 0] },
      ],
    });
    // A bare name its Fact's slot, an expression one of its own
    expect(spring!.windSlots[0]).toBe(-1);
    expect(spring!.windSlots[1]).toBe(graph.valueSlots.get('gust'));
    expect(graph.expressions.map(({ slot }) => slot)).toContain(spring!.windSlots[2]);
    expect(graph.modifiers[2]).toMatchObject({ tip: [0, 0, 0], tipSocket: 'tailTip' });
    // Another type has none
    expect(compileAnimGraph(GRAPH).modifiers.every((m) => m.spring === null)).toBe(true);
    expect(
      problemsOf({
        facts,
        layers,
        modifiers: [
          { type: 'SPRING_CHAIN', from: 'a', to: '', tip: '', stiffness: 2, damping: -0.1 },
          {
            type: 'SPRING_CHAIN',
            from: 'a',
            to: 'b',
            gravity: Number.NaN,
            wind: { x: Infinity, y: 'armed', z: 'nothing' },
            radius: -1,
            rate: 500,
            colliders: [
              { bone: '', radius: 0 },
              { bone: 'a', end: 'a', radius: 0.1, offset: [0, Number.NaN, 0] },
            ],
          },
        ],
      })
    ).toEqual([
      '- modifiers[0].to: a bone is a role or a bone name',
      "- modifiers[0].tip: a tip is a point or a socket's name",
      '- modifiers[0].stiffness: a share is 0-1',
      '- modifiers[0].damping: a share is 0-1',
      '- modifiers[1].gravity: a scale is a number',
      '- modifiers[1].wind.x: a push is a number',
      "- modifiers[1].wind.y: 'armed' isn't a number",
      "- modifiers[1].wind.z: no Fact or Var 'nothing'",
      '- modifiers[1].radius: a radius is 0 or more',
      '- modifiers[1].rate: a rate is 10-240 steps a second',
      '- modifiers[1].colliders[0].bone: a bone is a role or a bone name',
      '- modifiers[1].colliders[0].radius: a radius is over 0',
      "- modifiers[1].colliders[1].end: a capsule's ends are two bones",
      '- modifiers[1].colliders[1].offset: an offset is 3 numbers',
    ]);
  });

  // p405 Phase 2
  test("a JIGGLE: its bone and tip in the shared keys, its spring's defaults and problems", () => {
    const layers = [
      { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
    ];
    const graph = compileAnimGraph({
      facts: {},
      layers,
      modifiers: [
        { type: 'JIGGLE', bone: 'ear_L' },
        {
          type: 'JIGGLE',
          bone: 'SPINE_2',
          tip: [0, 0.1, 0.05],
          stiffness: 0.4,
          damping: 0.05,
          maxOffset: 0.03,
          maxAngle: 20,
          rate: 120,
        },
        { type: 'JIGGLE', bone: 'pouch', tip: 'pouchTip' },
      ],
    });
    expect(graph.modifiers[0]).toMatchObject({
      type: ANIM_MODIFIER.JIGGLE,
      boneNames: ['ear_L'],
      tip: [0, 0, 0],
      tipSocket: null,
      target: -1,
      spring: null,
      jiggle: { stiffness: 0.1, damping: 0.1, maxOffset: 0, step: 1 / 60 },
    });
    expect(graph.modifiers[0].jiggle!.maxAngle).toBeCloseTo(Math.PI / 4, 12);
    expect(graph.modifiers[1]).toMatchObject({
      boneNames: ['SPINE_2'],
      tip: [0, 0.1, 0.05],
      jiggle: { stiffness: 0.4, damping: 0.05, maxOffset: 0.03, step: 1 / 120 },
    });
    expect(graph.modifiers[1].jiggle!.maxAngle).toBeCloseTo((20 * Math.PI) / 180, 12);
    expect(graph.modifiers[2]).toMatchObject({ tip: [0, 0, 0], tipSocket: 'pouchTip' });
    // Another type has none
    expect(compileAnimGraph(GRAPH).modifiers.every((m) => m.jiggle === null)).toBe(true);
    expect(
      problemsOf({
        facts: {},
        layers,
        modifiers: [
          { type: 'JIGGLE', bone: '', tip: '', stiffness: -1, damping: 1.5 },
          { type: 'JIGGLE', bone: 'a', maxOffset: -0.1, maxAngle: 0, rate: 5 },
          { type: 'JIGGLE', bone: 'a', tip: [0, Number.NaN, 0], maxAngle: 190 },
        ],
      })
    ).toEqual([
      '- modifiers[0].bone: a bone is a role or a bone name',
      "- modifiers[0].tip: a tip is a point or a socket's name",
      '- modifiers[0].stiffness: a share is 0-1',
      '- modifiers[0].damping: a share is 0-1',
      '- modifiers[1].maxOffset: a distance is 0 or more',
      '- modifiers[1].maxAngle: an angle is over 0 to 180°',
      '- modifiers[1].rate: a rate is 10-240 steps a second',
      '- modifiers[2].tip: a point is 3 numbers',
      '- modifiers[2].maxAngle: an angle is over 0 to 180°',
    ]);
  });

  // p402 Phase 4: the toolkit graph's mask was by the definition's index, shifted past its Phrase
  test("a LIMB_CLAMP's states by the compiled AnimStates, a Phrase's every part", () => {
    const graph = compileAnimGraph({
      facts: { go: { type: 'BOOL' } },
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
                  loop: { slot: 'loop' },
                  stop: [{ slot: 'stopL' }, { slot: 'stopR' }],
                  stopWhen: '!go',
                  then: 'idle',
                },
              },
            },
            { name: 'tumble', motion: { slot: 'tumble' } },
          ],
        },
      ],
      modifiers: [
        { type: 'LIMB_CLAMP', states: ['tumble'] },
        { type: 'LIMB_CLAMP', states: ['move'] },
      ],
    });
    const names = graph.layers[0].states.map(({ name }) => name);
    expect(names).toEqual(['idle', 'move', 'move', 'move', 'move', 'tumble']);
    const masked = (m: number) => names.filter((_, k) => graph.modifiers[m].stateMask![k] === 1);
    expect(masked(0)).toEqual(['tumble']);
    expect(masked(1)).toEqual(['move', 'move', 'move', 'move']);
  });

  test('a Phrase: its parts, its choices and its rows, a row from it copied to every part', () => {
    const phrased = compileAnimGraph(
      defineAnimGraph({
        facts: { moving: { type: 'BOOL' }, angle: { type: 'NUMBER' }, abort: { type: 'BOOL' } },
        syncGroups: { feet: { markers: ['footL', 'footR'] } },
        layers: [
          {
            name: 'base',
            entry: 'walk',
            states: [
              { name: 'idle', motion: { slot: 'idle' } },
              {
                name: 'walk',
                sync: 'feet',
                motion: {
                  phrase: {
                    start: [
                      { slot: 'turnStart', when: 'angle > 1', duration: 0.3 },
                      { slot: 'start' },
                    ],
                    loop: { slot: 'walk' },
                    stop: [{ slot: 'stopR', after: 'footR', kind: 'FROZEN' }, { slot: 'stopL' }],
                    stopWhen: '!moving',
                    then: 'idle',
                  },
                },
              },
            ],
            transitions: [
              { from: 'idle', to: 'walk', when: 'moving', duration: 0.1 },
              { from: 'walk', to: 'idle', when: 'abort', duration: 0 },
              { from: '*', to: 'walk', when: 'abort && moving', duration: 0 },
            ],
          },
        ],
      })
    );
    const { states, rows, choices, entry } = phrased.layers[0];
    expect(states.map(({ name, part, loop }) => `${name} ${part} ${loop}`)).toEqual([
      'idle null LOOP',
      'walk start:0 ONCE',
      'walk start:1 ONCE',
      'walk loop LOOP',
      'walk stop:0 ONCE',
      'walk stop:1 ONCE',
    ]);
    // A Phrase as the entry starts in its loop
    expect(entry).toBe(3);
    expect(states.slice(1).every(({ syncGroup }) => syncGroup === 0)).toBe(true);
    const [entryChoice, stopChoice] = choices;
    expect(
      entryChoice.candidates.map(({ to, condition, duration }) => [
        to,
        Boolean(condition),
        duration,
      ])
    ).toEqual([
      [1, true, 0.3],
      [2, false, -1],
      [3, false, -1],
    ]);
    expect(stopChoice.candidates.map(({ to, marker, kind }) => [to, marker, kind])).toEqual([
      [4, 1, ANIM_TRANSITION_KIND.FROZEN],
      [5, -1, -1],
      // The first stop when none holds
      [4, -1, ANIM_TRANSITION_KIND.FROZEN],
    ]);
    const rowsOf = (state: number) =>
      rows[state].map(({ index, to, choice, exitPhase }) => [index, to, choice, exitPhase]);
    // idle: into the Phrase's entry choice (its own row, the any-state row)
    expect(rowsOf(0)).toEqual([
      [0, -1, 0, -1],
      [2, -1, 0, -1],
    ]);
    // A start: the table's row from walk, then the stop row, then into the loop at its end; the
    // any-state row into walk left out
    expect(rowsOf(1)).toEqual([
      [1, 0, -1, -1],
      [3, -1, 1, -1],
      [6, 3, -1, 1],
    ]);
    expect(rowsOf(3)).toEqual([
      [1, 0, -1, -1],
      [5, -1, 1, -1],
    ]);
    // A stop: into the Phrase again when moving, else into idle at its end
    expect(rowsOf(4)).toEqual([
      [1, 0, -1, -1],
      [8, -1, 0, -1],
      [9, 0, -1, 1],
    ]);
    expect(rows[3][1].kind).toBe(ANIM_TRANSITION_KIND.INERTIALIZE);
    expect(rows[3][1].duration).toBe(0.2);
  });

  test("a Phrase's problems", () => {
    expect(
      problemsOf({
        facts: { moving: { type: 'BOOL' } },
        syncGroups: { feet: { markers: ['footL', 'footR'] } },
        layers: [
          {
            name: 'base',
            entry: 'walk',
            states: [
              { name: 'a:b', motion: { slot: 'a' } },
              {
                name: 'walk',
                loop: 'ONCE',
                motion: {
                  phrase: {
                    start: [{ slot: 'start', exitPhase: 2, duration: -1 }],
                    loop: { slot: 'walk' },
                    stop: [{ slot: 'stop', after: 'footL' }],
                    stopWhen: '!moving &&',
                    then: 'idle',
                  },
                },
              },
              {
                name: 'run',
                sync: 'feet',
                motion: {
                  phrase: {
                    loop: { slot: 'run' },
                    stop: [{ slot: 'stop', after: 'heel', kind: 'SNAP' as 'FROZEN' }],
                    stopWhen: '!moving',
                    then: 'walk',
                  },
                },
              },
            ],
          },
        ],
      })
    ).toEqual([
      "- layers[0].states[0]: 'a:b': ':' is kept for a Phrase's parts",
      "- layers[0].states[1].loop: a Phrase's parts loop as theirs do (starts and stops ONCE)",
      '- layers[0].states[1].motion.phrase.start[0].duration: a duration is 0 or more seconds',
      '- layers[0].states[1].motion.phrase.start[0].exitPhase: a phase is 0-1',
      "- layers[0].states[1].motion.phrase.stop[0].after: a stop follows a marker of the Phrase's `sync` group: it has none",
      "- layers[0].states[2].motion.phrase.stop[0].after: 'heel' isn't a marker of the sync group 'feet'",
      "- layers[0].states[2].motion.phrase.stop[0].kind: unknown kind 'SNAP'",
      "- layers[0].states[1].motion.phrase.stopWhen: '!moving &&' at 11: unexpected the end",
      "- layers[0].states[1].motion.phrase.then: no AnimState 'idle'",
    ]);
  });

  // p385 L23
  test("values' expressions: each its own slot after the built-ins, a bare name its slot", () => {
    const def: AnimGraphDef = {
      facts: { landSpeed: { type: 'NUMBER' }, speed: { type: 'NUMBER' }, aim: { type: 'BOOL' } },
      modifiers: [
        { type: 'ORIENTATION_WARP', weight: 'aim', direction: { left: 'speed', forward: 'speed' } },
        {
          type: 'STRIDE_WARP',
          weight: 'min(speed, 1)',
          layer: 'base',
        },
      ],
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' }, speed: ' speed ' },
            { name: 'move', motion: { slot: 'move' }, speed: 'max(speed / 4, 0.5)' },
          ],
        },
        {
          name: 'impact',
          blend: 'ADDITIVE',
          weight: 'clamp(landSpeed / 9, 0, 1) * yawDrift',
          entry: 'dip',
          states: [{ name: 'dip', motion: { slot: 'land' }, loop: 'ONCE' }],
        },
      ],
    };
    const compiled = compileAnimGraph(def);
    const builtins = compiled.yawDriftSlot;
    // Compiled in order: the modifiers first, then the layers
    expect(compiled.expressions.map((e) => e.slot)).toEqual([
      builtins + 1,
      builtins + 2,
      builtins + 3,
    ]);
    expect(compiled.valueNames.slice(builtins + 1)).toEqual([
      'min(speed, 1)',
      'max(speed / 4, 0.5)',
      'clamp(landSpeed / 9, 0, 1) * yawDrift',
    ]);
    expect([...compiled.valueKinds.slice(builtins + 1)]).toEqual([
      ANIM_VALUE_KIND.EXPRESSION,
      ANIM_VALUE_KIND.EXPRESSION,
      ANIM_VALUE_KIND.EXPRESSION,
    ]);
    // Not names a condition reads
    expect(compiled.valueSlots.has('min(speed, 1)')).toBe(false);
    expect(compiled.modifiers[0].weightSlot).toBe(compiled.valueSlots.get('aim'));
    expect(compiled.modifiers[1].weightSlot).toBe(builtins + 1);
    // A bare name, spaces trimmed, is its slot
    expect(compiled.layers[0].states[0].speedSlot).toBe(compiled.valueSlots.get('speed'));
    expect(compiled.layers[0].states[1].speedSlot).toBe(builtins + 2);
    expect(compiled.layers[1].weightSlot).toBe(builtins + 3);
    expect(compiled.stackSize).toBeGreaterThanOrEqual(compiled.expressions[2].program.stackSize);

    // A layer's built-ins aren't read before the layers run; a broken one names its path
    expect(
      problemsOf({
        ...def,
        layers: [
          {
            ...def.layers[0],
            states: [
              { name: 'idle', motion: { slot: 'idle' }, speed: 'phase * 2' },
              { name: 'move', motion: { slot: 'move' }, speed: 'max(speed, ' },
            ],
          },
          def.layers[1],
        ],
      })
    ).toEqual([
      "- layers[0].states[0].speed: 'phase * 2' at 1: no Fact, Var or built-in 'phase'",
      "- layers[0].states[1].speed: 'max(speed, ' at 12: unexpected the end",
    ]);
  });

  // p386 U14
  test("a blend space's axes: a Fact's or Var's name, or an expression", () => {
    const graph = compileAnimGraph({
      facts: { aimYaw: { type: 'NUMBER' }, aimPitch: { type: 'NUMBER' } },
      layers: [
        {
          name: 'base',
          entry: 'one',
          states: [
            {
              name: 'one',
              motion: { blend1D: { x: 'aimPitch', points: [{ slot: 'a', at: 0 }] } },
            },
            {
              name: 'two',
              motion: {
                blend2D: {
                  x: 'aimYaw - yawDrift',
                  y: 'aimPitch',
                  points: [
                    { slot: 'a', at: [0, 0] },
                    { slot: 'b', at: [1, 0] },
                    { slot: 'c', at: [0, 1] },
                  ],
                },
              },
            },
          ],
        },
      ],
    });
    const [one, two] = graph.layers[0].states;
    expect(one.xSlot).toBe(graph.valueSlots.get('aimPitch'));
    expect(two.xSlot).toBe(graph.expressions[0].slot);
    expect(graph.valueNames[two.xSlot]).toBe('aimYaw - yawDrift');
    expect(two.ySlot).toBe(graph.valueSlots.get('aimPitch'));
    expect(
      problemsOf({
        facts: { on: { type: 'BOOL' } },
        layers: [
          {
            name: 'base',
            entry: 'one',
            states: [
              {
                name: 'one',
                motion: { blend1D: { x: 'on', points: [{ slot: 'a', at: 0 }] } },
              },
              {
                name: 'two',
                motion: { blend1D: { x: 'timeInState * 2', points: [{ slot: 'a', at: 0 }] } },
              },
            ],
          },
        ],
      })
    ).toEqual([
      "- layers[0].states[0].motion.blend1D.x: 'on' isn't a number",
      "- layers[0].states[1].motion.blend1D.x: 'timeInState * 2' at 1: no Fact, Var or built-in 'timeInState'",
    ]);
  });

  // p385 L24
  test("startPhase: an AnimState's, a Phrase's parts' own, its problems", () => {
    const compiled = compileAnimGraph({
      facts: { go: { type: 'BOOL' } },
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' } },
            { name: 'takeOff', motion: { slot: 'jump' }, loop: 'ONCE', startPhase: 0.1 },
            {
              name: 'walk',
              startPhase: 0.5,
              motion: {
                phrase: {
                  start: [{ slot: 'start', startPhase: 0.25 }],
                  loop: { slot: 'loop' },
                  stop: [{ slot: 'stop' }],
                  stopWhen: '!go',
                  then: 'idle',
                },
              },
            },
          ],
        },
      ],
    });
    expect(compiled.layers[0].states.map((state) => state.startPhase)).toEqual([
      0, 0.1, 0.25, 0.5, 0,
    ]);
    expect(
      problemsOf(
        withBase({
          states: [
            { name: 'idle', motion: { slot: 'idle' }, startPhase: 1 },
            { name: 'move', motion: { slot: 'move' }, startPhase: -0.1 },
            {
              name: 'jump',
              motion: { slot: 'jump' },
              loop: 'ONCE',
              startPhase: 0.2,
              match: { distance: 'START' },
            },
          ],
          transitions: [],
        })
      )
    ).toEqual([
      '- layers[0].states[0].startPhase: a start phase is 0 to under 1',
      '- layers[0].states[1].startPhase: a start phase is 0 to under 1',
      "- layers[0].states[2].startPhase: a distance match places its clip's time itself",
    ]);
  });

  test('a base layer that masks or adds is refused', () => {
    expect(problemsOf(withBase({ blend: 'ADDITIVE' }))).toEqual([
      '- layers[0]: the first layer is the base: every bone, OVERRIDE (no mask, not ADDITIVE)',
    ]);
  });

  test('defineAnimGraph checks the names it can', () => {
    const states = [{ name: 'a', motion: { slot: 'a' } }] as const;
    defineAnimGraph({
      facts: {},
      // @ts-expect-error: no AnimState 'b'
      layers: [{ name: 'l', entry: 'b', states }],
    });
    defineAnimGraph({
      facts: {},
      layers: [
        {
          name: 'l',
          entry: 'a',
          states,
          // @ts-expect-error: a row to an AnimState the layer lacks
          transitions: [{ from: '*', to: 'b', duration: 0 }],
        },
      ],
    });
    defineAnimGraph({
      facts: {},
      // @ts-expect-error: no Bone mask 'm'
      layers: [{ name: 'l', entry: 'a', mask: 'm', states }],
    });
    defineAnimGraph({
      facts: {},
      vars: { v: { type: 'BOOL' } },
      layers: [
        {
          name: 'l',
          entry: 'a',
          // @ts-expect-error: no Var 'w'
          states: [{ name: 'a', motion: { slot: 'a' }, onEnter: { w: true } }],
        },
      ],
    });
    defineAnimGraph({
      facts: {},
      syncGroups: { feet: { markers: ['footL'] } },
      layers: [
        {
          name: 'l',
          entry: 'a',
          // @ts-expect-error: no sync group 'hands'
          states: [{ name: 'a', motion: { slot: 'a' }, sync: 'hands' }],
        },
      ],
    });
    defineAnimGraph({
      facts: {},
      layers: [
        {
          name: 'l',
          entry: 'p',
          // @ts-expect-error: a Phrase's `then` names an AnimState of its layer
          states: [
            { name: 'p', motion: { phrase: { loop: { slot: 'w' }, stopWhen: 'true', then: 'b' } } },
          ],
        },
      ],
    });
  });
});

// p386 U17
describe("an AnimState's action", () => {
  test("compiled to the graph's actions, each once, with its trigger's slot", () => {
    const compiled = compileAnimGraph({
      facts: { speed: { type: 'NUMBER' }, fire: { type: 'TRIGGER' }, wave: { type: 'TRIGGER' } },
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' } },
            { name: 'pistolFire', action: 'fire', loop: 'ONCE', motion: { slot: 'pistolFire' } },
            { name: 'rifleFire', action: 'fire', loop: 'ONCE', motion: { slot: 'rifleFire' } },
            { name: 'wave', action: 'wave', loop: 'ONCE', motion: { slot: 'wave' } },
          ],
        },
      ],
    });
    expect(compiled.actions).toEqual(['fire', 'wave']);
    expect(Array.from(compiled.actionTriggerSlots)).toEqual([
      compiled.valueSlots.get('fire'),
      compiled.valueSlots.get('wave'),
    ]);
    expect(compiled.layers[0].states.map((state) => state.action)).toEqual([-1, 0, 0, 1]);
  });

  test("a name that isn't a TRIGGER Fact, and a Phrase, are problems", () => {
    expect(
      problemsOf({
        facts: { speed: { type: 'NUMBER' } },
        vars: { busy: { type: 'BOOL' } },
        layers: [
          {
            name: 'base',
            entry: 'a',
            states: [
              { name: 'a', action: 'speed', motion: { slot: 'a' } },
              { name: 'b', action: 'busy', motion: { slot: 'b' } },
              { name: 'c', action: 'nope', motion: { slot: 'c' } },
              {
                name: 'd',
                action: 'speed',
                motion: { phrase: { loop: { slot: 'd' }, stopWhen: 'true', then: 'a' } },
              },
            ],
          },
        ],
      })
    ).toEqual([
      "- layers[0].states[0].action: no TRIGGER Fact 'speed' (an action is its trigger)",
      "- layers[0].states[1].action: no TRIGGER Fact 'busy' (an action is its trigger)",
      "- layers[0].states[2].action: no TRIGGER Fact 'nope' (an action is its trigger)",
      "- layers[0].states[3].action: a Phrase isn't an action (its parts start and end apart)",
    ]);
  });
});

describe("an additive AnimState's reference and turn", () => {
  const compile = (states: AnimStateDef[], layer: Partial<AnimLayerDef>) =>
    compileAnimGraph({
      facts: { hitYaw: { type: 'NUMBER' }, isHit: { type: 'BOOL' } },
      layers: [
        { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
        { name: 'hit', entry: states[0].name, states, ...layer },
      ],
    });
  const ADDITIVE_MESH = { blend: 'ADDITIVE', space: 'MESH' } as const;

  test('compiled to its kind, slot and time, and its value', () => {
    const { layers, slots, valueSlots, expressions } = compile(
      [
        { name: 'none', motion: { slot: 'idle' } },
        { name: 'chest', motion: { slot: 'chest' }, reference: 'END', turn: 'hitYaw' },
        {
          name: 'aim',
          motion: { blend1D: { x: 'hitYaw', points: [{ slot: 'aim', at: 0 }] } },
          reference: { slot: 'neutral', time: 0.5 },
        },
        { name: 'side', motion: { slot: 'side' }, turn: 'hitYaw - yawDrift' },
        { name: 'fixed', motion: { slot: 'side' }, reference: 'REST', turn: 1.5 },
      ],
      ADDITIVE_MESH
    );
    expect(layers.map((layer) => layer.hasRebase)).toEqual([false, true]);
    const [none, chest, aim, side, fixed] = layers[1].states;
    expect(none).toMatchObject({ reference: 0, turn: 0, turnSlot: -1, isRebased: false });
    expect(chest).toMatchObject({
      reference: ANIM_REFERENCE.END,
      referenceSlot: -1,
      turnSlot: valueSlots.get('hitYaw'),
      isRebased: true,
    });
    // Its slot is one of the graph's: a clip set has to fill it
    expect(aim).toMatchObject({
      reference: ANIM_REFERENCE.SLOT,
      referenceSlot: slots.indexOf('neutral'),
      referenceTime: 0.5,
    });
    expect(slots).toContain('neutral');
    expect(side).toMatchObject({
      reference: ANIM_REFERENCE.LAYER,
      turnSlot: expressions[0].slot,
      isRebased: true,
    });
    expect(fixed).toMatchObject({ reference: ANIM_REFERENCE.REST, turn: 1.5, turnSlot: -1 });
  });

  test("a Phrase's parts take its", () => {
    const { layers } = compile(
      [
        { name: 'none', motion: { slot: 'idle' } },
        {
          name: 'shake',
          motion: {
            phrase: {
              start: [{ slot: 'in' }],
              loop: { slot: 'on' },
              stop: [{ slot: 'out' }],
              stopWhen: '!isHit',
              then: 'none',
            },
          },
          reference: 'START',
          turn: 'hitYaw',
        },
      ],
      ADDITIVE_MESH
    );
    expect(layers[1].states.map((state) => state.reference)).toEqual([0, 2, 2, 2]);
    expect(layers[1].states.map((state) => state.turnSlot)).toEqual([-1, 0, 0, 0]);
  });

  test('their problems', () => {
    const getProblems = (state: Partial<AnimStateDef>, layer: Partial<AnimLayerDef>) => {
      try {
        compile([{ name: 'a', motion: { slot: 'a' }, ...state }], layer);
        return [];
      } catch (error) {
        return (error as Error).message.split('\n').slice(1);
      }
    };
    expect(getProblems({ reference: 'END', turn: 1 }, { space: 'MESH' })).toEqual([
      "- layers[1].states[0].reference: only an additive layer's AnimStates have a reference",
      "- layers[1].states[0].turn: only an ADDITIVE MESH layer's AnimStates turn",
    ]);
    expect(getProblems({ reference: 'END', turn: 1 }, { blend: 'ADDITIVE' })).toEqual([
      "- layers[1].states[0].turn: only an ADDITIVE MESH layer's AnimStates turn",
    ]);
    const motion = { blend1D: { x: 'hitYaw', points: [{ slot: 'a', at: 0 }] } };
    expect(getProblems({ motion, reference: 'START' }, ADDITIVE_MESH)).toEqual([
      "- layers[1].states[0].reference: START and END are one clip's (`{ slot }`)",
    ]);
    expect(getProblems({ turn: 'isHit', reference: 'MIDDLE' as 'END' }, ADDITIVE_MESH)).toEqual([
      "- layers[1].states[0].reference: unknown reference 'MIDDLE'",
      "- layers[1].states[0].turn: 'isHit' isn't a number",
    ]);
  });
});
