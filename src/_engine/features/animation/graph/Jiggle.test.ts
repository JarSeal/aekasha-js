import { describe, expect, test } from 'vitest';
import type { AnimationRig } from '../AnimationTypes';
import { JIGGLE_SOLVE, JIGGLE_STATE_FLOATS } from '../JiggleSpring';
import { compileAnimGraph } from './AnimGraphCompile';
import type { AnimJiggleDef } from './AnimGraphTypes';
import {
  CHAIN,
  GRAPH_TEST_CHAIN,
  GRAPH_TEST_HUMANOID_FULL,
  HUMANOID_FULL,
  HUMANOID_FULL_ROLES,
} from './AnimGraphTestRig';
import { createPoseModifiers } from './PoseModifiers';

// p405 Phase 2: the JIGGLE's attach on the test chain (bones by name) and the full test humanoid
// (by role).

const chainRig = GRAPH_TEST_CHAIN.rig as AnimationRig;
const humanoidRig = GRAPH_TEST_HUMANOID_FULL.rig as AnimationRig;

/** One AnimState and `jiggles` (on `link2` by default) */
const jiggling = (...jiggles: Partial<AnimJiggleDef>[]) =>
  compileAnimGraph({
    facts: {},
    layers: [
      { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'still' } }] },
    ],
    modifiers: jiggles.map((jiggle) => ({ type: 'JIGGLE', bone: 'link2', ...jiggle })),
  });

/** The made modifiers, or a failure with the attach's problem */
const made = (...args: Parameters<typeof createPoseModifiers>) => {
  const result = createPoseModifiers(...args);
  if (typeof result === 'string') throw new Error(result);
  return result.modifiers;
};

const tipOf = (solve: Float64Array) => [
  ...solve.subarray(JIGGLE_SOLVE.TIP_X, JIGGLE_SOLVE.TIP_Z + 1),
];

describe("a JIGGLE's attach", () => {
  test('takes its bone, its settings and an empty state; its chain the bone and its ancestors', () => {
    const [jiggle] = made(
      jiggling({ stiffness: 0.3, damping: 0.05, maxOffset: 0.02, maxAngle: 30, rate: 120 }),
      chainRig,
      undefined
    );
    expect(jiggle.bones).toEqual(Int16Array.of(CHAIN.link2));
    expect(jiggle.chain).toEqual(Int16Array.of(CHAIN.base, CHAIN.link1, CHAIN.link2));
    const solve = jiggle.solve!;
    expect(solve[JIGGLE_SOLVE.STIFFNESS]).toBe(0.3);
    expect(solve[JIGGLE_SOLVE.DAMPING]).toBe(0.05);
    expect(solve[JIGGLE_SOLVE.STEP]).toBe(1 / 120);
    expect(solve[JIGGLE_SOLVE.MAX_OFFSET]).toBe(0.02);
    expect(solve[JIGGLE_SOLVE.MAX_ANGLE]).toBeCloseTo(Math.PI / 6, 12);
    // A bone's pivot is its origin
    expect([...solve.subarray(JIGGLE_SOLVE.PIVOT_X, JIGGLE_SOLVE.PIVOT_Z + 1)]).toEqual([0, 0, 0]);
    expect(jiggle.state).toHaveLength(JIGGLE_STATE_FLOATS);
    expect(jiggle.state!.every((value) => value === 0)).toBe(true);
    expect(jiggle.limits).toBeNull();
    expect(jiggle.casts).toBeNull();
  });

  test('its default tip: its first child’s rest place, else its own segment continued; a point or a socket over it', () => {
    const solveOf = (jiggle: Partial<AnimJiggleDef>, sockets = {}) =>
      made(jiggling(jiggle), chainRig, undefined, { sockets })[0].solve!;
    // link2's child is link3, 0.25 m up; link4 has none: its 0.25 m from link3 continued
    expect(tipOf(solveOf({}))).toEqual([0, 0.25, 0]);
    expect(tipOf(solveOf({ bone: 'link4' }))).toEqual([0, 0.25, 0]);
    expect(tipOf(solveOf({ tip: [0.1, 0.2, 0] }))).toEqual([0.1, 0.2, 0]);
    const sockets = { earTip: { bone: 'link2', position: { x: 0, y: 0.3, z: 0.05 } } };
    expect(tipOf(solveOf({ tip: 'earTip' }, sockets))).toEqual([0, 0.3, 0.05]);
  });

  test('its bone by role', () => {
    const graph = compileAnimGraph({
      facts: {},
      layers: [
        { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'walk' } }] },
      ],
      modifiers: [{ type: 'JIGGLE', bone: 'HEAD' }],
    });
    const [jiggle] = made(graph, humanoidRig, HUMANOID_FULL_ROLES);
    expect(jiggle.bones).toEqual(Int16Array.of(HUMANOID_FULL.head));
    expect([...jiggle.chain]).toContain(HUMANOID_FULL.neck);
    // The head has no child: its segment from the neck continued
    expect(Math.hypot(...tipOf(jiggle.solve!))).toBeGreaterThan(0);
  });

  test('refuses a bone or a tip socket the rig lacks, a socket on another bone, and a bone with no tip and no offset', () => {
    const problemOf = (jiggle: Partial<AnimJiggleDef>, rig = chainRig, sockets = {}) =>
      createPoseModifiers(jiggling(jiggle), rig, undefined, { sockets });
    expect(problemOf({ bone: 'ear' })).toBe(
      'modifiers[0] (JIGGLE) names the bone "ear", which the rig hasn\'t'
    );
    expect(problemOf({ bone: 'HEAD' })).toBe(
      "modifiers[0] (JIGGLE) needs the bone role HEAD: the instance has no role map (its import's *.rig.json, or the roles option)"
    );
    expect(problemOf({ tip: 'earTip' })).toBe(
      'modifiers[0] (JIGGLE) its tip names the socket "earTip", which the rig\'s sockets haven\'t (its *.rig.json, or the sockets option)'
    );
    const elsewhere = { earTip: { bone: 'link3', position: { x: 0, y: 0.1, z: 0 } } };
    expect(problemOf({ tip: 'earTip' }, chainRig, elsewhere)).toBe(
      'modifiers[0] (JIGGLE) its tip\'s socket "earTip" is on "link3", not on its bone "link2"'
    );
    // A leaf at its parent's origin: nothing to turn it by
    const flat: AnimationRig = { ...chainRig, restTRS: chainRig.restTRS.slice() };
    flat.restTRS.set([0, 0, 0], CHAIN.link4 * 10);
    expect(problemOf({ bone: 'link4' }, flat)).toBe(
      'modifiers[0] (JIGGLE) its bone "link4" has no child and no length of its own, and no maxOffset: give it a tip'
    );
    // With an offset it moves, turning nothing
    expect(problemOf({ bone: 'link4', maxOffset: 0.02 }, flat)).not.toBeTypeOf('string');
  });
});
