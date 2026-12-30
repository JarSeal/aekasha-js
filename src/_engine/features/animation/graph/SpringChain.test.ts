import { afterEach, describe, expect, test } from 'vitest';
import { loadConfig } from '../../../kernel/config/Config';
import type { AnimationRig } from '../AnimationTypes';
import { compileAnimGraph } from './AnimGraphCompile';
import type { AnimSpringChainDef } from './AnimGraphTypes';
import {
  CHAIN,
  GRAPH_TEST_CHAIN,
  GRAPH_TEST_HUMANOID_FULL,
  HUMANOID_FULL,
  HUMANOID_FULL_ROLES,
} from './AnimGraphTestRig';
import { createPoseModifiers } from './PoseModifiers';
import {
  COLLIDER_END_FLOATS,
  COLLIDER_FLOATS,
  getSpringCollidersAt,
  POINT_FLOATS,
  SPRING_COLLIDER,
  SPRING_SOLVE,
  SPRING_STATE,
} from './SpringChain';

// p405 Phase 1: the SPRING_CHAIN's attach on the test chain (bones by name) and the full test
// humanoid (by role).

const chainRig = GRAPH_TEST_CHAIN.rig as AnimationRig;
const humanoidRig = GRAPH_TEST_HUMANOID_FULL.rig as AnimationRig;

/** One AnimState and `springs` */
const swinging = (...springs: Partial<AnimSpringChainDef>[]) =>
  compileAnimGraph({
    facts: {},
    layers: [
      { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'still' } }] },
    ],
    modifiers: springs.map((spring) => ({
      type: 'SPRING_CHAIN',
      from: 'base',
      to: 'link4',
      ...spring,
    })),
  });

/** The made modifiers, or a failure with the attach's problem */
const made = (...args: Parameters<typeof createPoseModifiers>) => {
  const result = createPoseModifiers(...args);
  if (typeof result === 'string') throw new Error(result);
  return result.modifiers;
};

afterEach(() => loadConfig());

describe("a SPRING_CHAIN's attach", () => {
  test("takes its path top first, the rig's limits and its settings", () => {
    const [spring] = made(
      swinging({ stiffness: 0.3, damping: 0.2, rate: 120 }),
      chainRig,
      undefined
    );
    expect(spring.bones).toEqual(Int16Array.of(0, 1, 2, 3, 4));
    expect(spring.chain).toEqual(Int16Array.of(0, 1, 2, 3, 4));
    // The chain's bones have no limits: all free
    expect(spring.limits!.every((value) => value === 0)).toBe(true);
    const solve = spring.solve!;
    expect([...solve.subarray(SPRING_SOLVE.GRAVITY_X, SPRING_SOLVE.GRAVITY_Z + 1)]).toEqual([
      0, -9.81, 0,
    ]);
    expect(solve[SPRING_SOLVE.STIFFNESS]).toBe(0.3);
    expect(solve[SPRING_SOLVE.DAMPING]).toBe(0.2);
    expect(solve[SPRING_SOLVE.STEP]).toBe(1 / 120);
    expect(solve[SPRING_SOLVE.COLLIDERS]).toBe(0);
    // Five bones and the tip, at rest: no state yet
    expect(spring.state).toHaveLength(SPRING_STATE.POINTS + 6 * POINT_FLOATS);
    expect(spring.state!.every((value) => value === 0)).toBe(true);
    expect(spring.casts).toBeNull();
  });

  test("its default tip: the end's first child's rest place, else its own segment continued", () => {
    const tipOf = (spring: Partial<AnimSpringChainDef>) => [
      ...made(swinging(spring), chainRig, undefined)[0].solve!.subarray(
        SPRING_SOLVE.TIP_X,
        SPRING_SOLVE.TIP_Z + 1
      ),
    ];
    // link4 has no child: its 0.25 m from link3 continued; link2's child is link3
    expect(tipOf({})).toEqual([0, 0.25, 0]);
    expect(tipOf({ to: 'link2' })).toEqual([0, 0.25, 0]);
    expect(made(swinging({ to: 'link2' }), chainRig, undefined)[0].bones).toEqual(
      Int16Array.of(CHAIN.base, CHAIN.link1, CHAIN.link2)
    );
    // A point, or a rig socket's on the end, over it
    expect(tipOf({ tip: [0.1, 0.2, 0] })).toEqual([0.1, 0.2, 0]);
    const sockets = { tailTip: { bone: 'link4', position: { x: 0, y: 0.4, z: 0.05 } } };
    const [spring] = made(swinging({ tip: 'tailTip' }), chainRig, undefined, { sockets });
    expect([...spring.solve!.subarray(SPRING_SOLVE.TIP_X, SPRING_SOLVE.TIP_Z + 1)]).toEqual([
      0, 0.4, 0.05,
    ]);
    // The rest place of a turned end is taken into its frame: the same line
    const turnedRig: AnimationRig = { ...chainRig, restTRS: chainRig.restTRS.slice() };
    // link4 turned 90° about z: its parent's +y is its -x
    turnedRig.restTRS.set([0, 0, Math.SQRT1_2, Math.SQRT1_2], CHAIN.link4 * 10 + 3);
    const [turned] = made(swinging({}), turnedRig, undefined);
    const tip = turned.solve!.subarray(SPRING_SOLVE.TIP_X, SPRING_SOLVE.TIP_Z + 1);
    // The rest rotation is float32's
    [0.25, 0, 0].forEach((value, i) => expect(tip[i]).toBeCloseTo(value, 6));
  });

  test("the app's gravity × its scale", () => {
    loadConfig({ physics: { gravity: { x: 1, y: -20, z: 0 } } });
    const [spring] = made(swinging({ gravity: 0.5 }), chainRig, undefined);
    expect([...spring.solve!.subarray(SPRING_SOLVE.GRAVITY_X, SPRING_SOLVE.GRAVITY_Z + 1)]).toEqual(
      [0.5, -10, 0]
    );
  });

  test("its colliders' bones by role or name, in its chain's mesh, their state after the points", () => {
    const graph = compileAnimGraph({
      facts: {},
      layers: [
        { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'walk' } }] },
      ],
      modifiers: [
        {
          type: 'SPRING_CHAIN',
          from: 'NECK',
          to: 'head',
          radius: 0.01,
          colliders: [
            { bone: 'LEFT_UPPER_LEG', end: 'LEFT_LOWER_LEG', radius: 0.08 },
            { bone: 'chest', radius: 0.2, offset: [0, 0.1, 0.05] },
          ],
        },
      ],
    });
    const [spring] = made(graph, humanoidRig, HUMANOID_FULL_ROLES);
    const { neck, head, upperL, lowerL, chest } = HUMANOID_FULL;
    expect(spring.bones).toEqual(Int16Array.of(neck, head));
    for (const bone of [upperL, lowerL, chest, neck, head]) {
      expect([...spring.chain]).toContain(bone);
    }
    const solve = spring.solve!;
    expect(solve[SPRING_SOLVE.RADIUS]).toBe(0.01);
    expect(solve[SPRING_SOLVE.COLLIDERS]).toBe(2);
    const at = (c: number, key: keyof typeof SPRING_COLLIDER) =>
      solve[SPRING_SOLVE.COLLIDER + c * COLLIDER_FLOATS + SPRING_COLLIDER[key]];
    expect([at(0, 'BONE'), at(0, 'END'), at(0, 'RADIUS')]).toEqual([upperL, lowerL, 0.08]);
    expect([at(1, 'BONE'), at(1, 'END'), at(1, 'RADIUS')]).toEqual([chest, -1, 0.2]);
    expect([at(1, 'X'), at(1, 'Y'), at(1, 'Z')]).toEqual([0, 0.1, 0.05]);
    // The head has no child: its segment from the neck continued
    const tip = solve.subarray(SPRING_SOLVE.TIP_X, SPRING_SOLVE.TIP_Z + 1);
    expect(Math.hypot(...tip)).toBeGreaterThan(0);
    expect(spring.state).toHaveLength(getSpringCollidersAt(2) + 2 * COLLIDER_END_FLOATS);
  });

  test('refuses a bone, a collider bone or a tip socket the rig lacks, and an end without a length', () => {
    const problemOf = (spring: Partial<AnimSpringChainDef>, rig = chainRig) =>
      createPoseModifiers(swinging(spring), rig, undefined, { sockets: {} });
    expect(problemOf({ to: 'tail' })).toBe(
      'modifiers[0] (SPRING_CHAIN) names the bone "tail", which the rig hasn\'t'
    );
    expect(problemOf({ from: 'link2', to: 'link1' })).toBe(
      "modifiers[0] (SPRING_CHAIN) its to bone isn't from or below it"
    );
    expect(problemOf({ colliders: [{ bone: 'link1', end: 'HIPS', radius: 0.1 }] })).toBe(
      "modifiers[0] (SPRING_CHAIN) its colliders[0]'s end needs the bone role HIPS: the instance has no role map (its import's *.rig.json, or the roles option)"
    );
    expect(problemOf({ colliders: [{ bone: 'knee', radius: 0.1 }] })).toBe(
      'modifiers[0] (SPRING_CHAIN) its colliders[0] names the bone "knee", which the rig hasn\'t'
    );
    expect(problemOf({ tip: 'tailTip' })).toBe(
      'modifiers[0] (SPRING_CHAIN) its tip names the socket "tailTip", which the rig\'s sockets haven\'t (its *.rig.json, or the sockets option)'
    );
    // A one-bone chain at its parent's origin, without a child
    const flat: AnimationRig = { ...chainRig, restTRS: chainRig.restTRS.slice() };
    flat.restTRS.set([0, 0, 0], CHAIN.link4 * 10);
    expect(problemOf({ from: 'link4' }, flat)).toBe(
      'modifiers[0] (SPRING_CHAIN) its end "link4" has no child and no length of its own: give it a tip'
    );
  });
});
