import { Group } from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import { type AnimationData, PRESENTATION, PRESENTATION_COUNT } from '../../AnimationTypes';
import { compileAnimGraph } from '../../graph/AnimGraphCompile';
import type { AnimGraphDef, ClipSetDef } from '../../graph/AnimGraphTypes';
import {
  ANIM_MODIFIER,
  DRIFT,
  TARGET,
  TARGET_FLOATS,
  TARGET_SOURCE,
} from '../../graph/AnimGraphSeam';
import { LOCK } from '../../graph/FootModifiers';
import { createBodyControls } from './_dbg__BodyControls';
import { DEFAULT_BODY_CONFIG } from './_dbg__BodyMotion';
import {
  getMomentBody,
  getMomentControls,
  getMomentFacts,
  holdInstanceMoment,
  type InstanceMoment,
  readInstanceGraph,
} from './_dbg__InstanceMoment';

const NUMBER = { type: 'NUMBER' } as const;
const BOOL = { type: 'BOOL' } as const;
const LAYERS = [
  { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
];
/** A moment of a graph with those Facts */
const createMoment = (
  facts: AnimGraphDef['facts'],
  values: Record<string, number>
): InstanceMoment => {
  const graph = compileAnimGraph({ facts, layers: LAYERS });
  const all = graph.initialValues.slice();
  for (const [name, value] of Object.entries(values)) all[graph.valueSlots.get(name)!] = value;
  return {
    graph,
    values: all,
    layers: [],
    driftYaw: 0,
    travelPath: 0,
    locks: [],
    targets: new Float64Array(0),
  };
};

const CHARACTER = {
  ...{ velocityForward: NUMBER, velocityLeft: NUMBER, speed: NUMBER, targetSpeed: NUMBER },
  ...{ intentForward: NUMBER, intentLeft: NUMBER, crouchBlend: NUMBER },
  ...{ groundGap: NUMBER, fallSpeed: NUMBER, isGrounded: BOOL },
  ...{ isRunning: BOOL, wantsCrouch: BOOL, turnsToMove: BOOL },
};
const ON_GROUND = { isGrounded: 1 };

test("the game's Facts by their types, no character's and no trigger", () => {
  const moment = createMoment(
    {
      ...{ speed: NUMBER, aimYaw: NUMBER, armed: BOOL, fire: { type: 'TRIGGER' } },
      stance: { type: 'ENUM', names: ['UNARMED', 'PISTOL'] },
    },
    { speed: 3, aimYaw: -0.4, armed: 1, fire: 1, stance: 1 }
  );
  expect(getMomentFacts(moment)).toEqual({ aimYaw: -0.4, armed: true, stance: 'PISTOL' });
});

describe('the controls', () => {
  const config = { ...DEFAULT_BODY_CONFIG, runningMultiplier: 2, crouchingMultiplier: 0.5 };

  test("go the way the game asked, at the speed it asked for before the run's multiplier", () => {
    // Slowing from a run ahead, asked to strafe left
    const moment = createMoment(CHARACTER, {
      ...ON_GROUND,
      ...{ velocityForward: 5, intentLeft: 0.5, targetSpeed: 4, isRunning: 1 },
    });
    expect(getMomentControls(moment, config)).toEqual({
      ...{ stick: { x: -1, y: 0 }, speed: 2, turnRate: 0 },
      ...{ isRunning: true, isCrouching: false, turnsToMove: null },
    });
  });

  test('stand without an intent, the speed kept; crouch and turn as it did', () => {
    const moment = createMoment(CHARACTER, {
      ...ON_GROUND,
      ...{ velocityForward: 1, wantsCrouch: 1, turnsToMove: 1 },
    });
    const controls = getMomentControls(moment, config);
    expect(controls).not.toHaveProperty('speed');
    expect({ ...createBodyControls(), ...controls }).toMatchObject({
      ...{ stick: { x: 0, y: 0 }, speed: 1.4, isCrouching: true, turnsToMove: true },
    });
  });

  test("go at what it moves at for a graph without the intent's Facts", () => {
    const { stick, speed } = getMomentControls(
      createMoment({ speed: NUMBER }, { speed: 3 }),
      config
    );
    expect([stick, speed]).toEqual([{ x: 0, y: 1 }, 3]);
  });
});

test('the body: its velocity, its crouch and its height over the floor', () => {
  const values = { velocityForward: 2, velocityLeft: -1, crouchBlend: 0.5, groundGap: 1.5 };
  expect(getMomentBody(createMoment(CHARACTER, { ...values, ...ON_GROUND }))).toMatchObject({
    ...{ forward: 2, left: -1, crouchBlend: 0.5, isInAir: false, gap: 0 },
  });
  const air = { ...values, fallSpeed: 4 };
  expect(getMomentBody(createMoment(CHARACTER, air))).toMatchObject({
    ...{ isInAir: true, gap: 1.5, fallSpeed: 4 },
  });
  // Nothing under it
  const high = createMoment(CHARACTER, { ...air, groundGap: Infinity });
  expect(getMomentBody(high).gap).toBe(1);
});

test("only the project's own graph and sets come over, a set under two names once", () => {
  const graph: AnimGraphDef = { facts: {}, layers: LAYERS };
  const [base, pistol, code]: ClipSetDef[] = [{ clips: {} }, { clips: {} }, { clips: {} }];
  const project = { animGraphs: { locomotion: graph }, clipSets: { base, pistol } } as never;
  const read = (def: AnimGraphDef, activeCount = 1) =>
    readInstanceGraph(project, {
      graph: {
        graph: compileAnimGraph(def),
        values: new Float64Array(8),
        targets: new Float64Array(0),
        clipSets: [
          { name: 'one', set: base },
          { name: 'hand', set: pistol },
          { name: 'mine', set: code },
          { name: 'two', set: base },
        ],
        layers: [
          {
            activeStates: new Int16Array(4),
            activeWeights: new Float64Array(4),
            activePhases: new Float64Array(4),
            activeCount,
            values: new Float64Array(10),
            playbacks: [],
            variants: [],
          },
        ],
        drift: new Float64Array(20),
        travel: new Float64Array(4),
        modifiers: [],
      },
    } as unknown as AnimationData);
  expect(read(graph)).toMatchObject({
    setup: { graph: 'locomotion', clipSets: ['pistol', 'base'] },
    missingSets: ['mine'],
  });
  expect(read({ ...graph })).toBeNull();
  expect(read(graph, 0)).toBeNull();
});

test("the visual's turn, a locked foot and the IK targets come over, whatever the world and the body", () => {
  const def: AnimGraphDef = {
    facts: {},
    targets: { reach: { type: 'POINT' }, held: { type: 'POINT' }, own: { type: 'POINT' } },
    layers: LAYERS,
  };
  const graph = compileAnimGraph(def);
  /** On a body whose centre is `height` over the visual's ground */
  const createInstance = (root: Group, height: number) => {
    const values = new Float64Array(PRESENTATION_COUNT);
    values[PRESENTATION.Y] = -height;
    values[PRESENTATION.SCALE] = 1;
    const state = new Float64Array(16);
    const modifiers = [{ modifier: { type: ANIM_MODIFIER.FOOT_LOCK }, state }];
    const instance = {
      ...{ graph, modifiers, clipSets: [], layers: [], character: null },
      ...{ values: graph.initialValues.slice(), drift: new Float64Array(20) },
      travel: new Float64Array(4),
      targets: new Float64Array(3 * TARGET_FLOATS),
      lateTargets: 0,
    };
    const data = { root, graph: instance, player: {}, presentation: { values } };
    return { data: data as unknown as AnimationData, state, targets: instance.targets };
  };
  // At (10, 0, 5), facing +x: its right foot locked a metre ahead, blending back
  const root = new Group();
  root.position.set(10, 0.9, 5);
  root.rotation.y = Math.PI / 2;
  const live = createInstance(root, 0.9);
  live.state.set([11, 0, 5, 0.4, 0, 1], LOCK.SIDE);
  live.state.set([10, 0, 5, 1], LOCK.SIDE * 2);
  live.data.graph!.drift[DRIFT.YAW] = 0.6;
  // A world target a metre ahead at the body's centre; an entity read 2 m over the visual's
  // ground; a bone of its own
  const { targets } = live;
  targets.set([TARGET_SOURCE.WORLD, -1, -1, 0, 11, 0.9, 5, 0, 0, 0, 1, 11, 0.9, 5]);
  targets.set([TARGET_SOURCE.ENTITY, 7, -1, 1], TARGET_FLOATS);
  targets.set([10, 2, 5], TARGET_FLOATS + TARGET.READ_X);
  targets.set([TARGET_SOURCE.BONE, -1, 3], TARGET_FLOATS * 2);
  live.data.graph!.lateTargets = 1;
  const { moment } = readInstanceGraph({ animGraphs: { def } } as never, live.data)!;

  const shown = createInstance(new Group(), 0.5);
  holdInstanceMoment(shown.data, moment);
  const foot = [...shown.state.slice(LOCK.SIDE, LOCK.SIDE * 2)];
  [0, -0.5, 1, 0.4, 0, 1].forEach((value, i) => expect(foot[i]).toBeCloseTo(value));
  expect(shown.data.presentation!.values[PRESENTATION.DRIFT_YAW]).toBe(0.6);
  expect(shown.data.presentation!.dirty).toBe(true);
  // The world places against the visual (on a body 0.5 m up at the origin, facing +z), the entity's
  // as a world place, the bone as it was
  const at = (t: number, from: number = TARGET.X) =>
    [...shown.targets.subarray(t * TARGET_FLOATS + from, t * TARGET_FLOATS + from + 3)].map(
      (value) => Math.round(value * 1e6) / 1e6 + 0
    );
  expect(shown.targets[TARGET.SOURCE]).toBe(TARGET_SOURCE.WORLD);
  expect(at(0)).toEqual([0, 0.4, 1]);
  expect(at(0, TARGET.READ_X)).toEqual([0, 0.4, 1]);
  expect(shown.targets[TARGET_FLOATS + TARGET.SOURCE]).toBe(TARGET_SOURCE.WORLD);
  expect(at(1)).toEqual([0, 1.5, 0]);
  expect([...shown.targets.subarray(TARGET_FLOATS * 2, TARGET_FLOATS * 2 + 3)]).toEqual([
    TARGET_SOURCE.BONE,
    -1,
    3,
  ]);
  expect(shown.data.graph!.lateTargets).toBe(0);
  // No last place: the first frame isn't a teleport
  expect([...shown.state.slice(LOCK.SIDE * 2)]).toEqual([0, 0, 0, 0]);
});
