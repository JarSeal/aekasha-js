import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import { expandUnionIssues } from '../../../../devTools/gather/gatheredJson';
import {
  AnimGraphAssetSchema,
  animationSchemaPart,
  ClipSetAssetSchema,
  RigAssetSchema,
} from './AnimationSchema';
import type { AnimGraphDef, BoneRoleMap, ClipSetDef } from './graph/AnimGraphTypes';
import type { RigJointLimitDef, RigSocketDef } from './AnimationTypes';
import type { RigRagdollDef } from './ragdoll/RagdollOverrides';

// p384 Phase 4: the animation assets' schemas. The gather's own tests are
// devTools/gather/animation.test.ts.

/** The issues the gather would log for a JSON, as `path: message` lines */
const getIssues = (schema: z.ZodType, value: unknown) => {
  const result = schema.safeParse(value);
  if (result.success) return [];
  return expandUnionIssues(result.error.issues).map(
    (issue) => `${issue.path.join('.')}: ${issue.message}`
  );
};

/** Every motion, a Phrase (its parts' matches and yaw modes), a masked additive layer, the Facts'
 * and Vars' types, the drift */
const GRAPH = {
  $schema: '../../../.schemas/animGraph.schema.json',
  name: 'Walk and run',
  facts: {
    speed: { type: 'NUMBER' },
    isGrounded: { type: 'BOOL', default: true },
    stance: { type: 'ENUM', names: ['STAND', 'CROUCH'], default: 'STAND' },
    land: { type: 'TRIGGER' },
    lean: { type: 'NUMBER', default: 0 },
  },
  vars: { fromIdle: { type: 'BOOL', initial: true }, idleTime: { type: 'TIMER' } },
  masks: {
    upper: [
      { role: 'SPINE_1', weight: 1 },
      { bone: 'hand_l', weight: 0, children: false },
    ],
  },
  syncGroups: { feet: { markers: ['footL', 'footR'] } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        {
          name: 'idle',
          motion: { slot: 'idle' },
          onEnter: { fromIdle: true, idleTime: 0 },
          yaw: 'HOLD',
          tilt: 'UPRIGHT',
          height: 'GROUND',
        },
        {
          name: 'walk',
          tilt: 'LEAN',
          sync: 'feet',
          speed: 'max(lean, 0.5)',
          startPhase: 0.5,
          match: { speed: 'speed', clamp: [0.8, 1.5] },
          motion: {
            phrase: {
              start: [
                {
                  slot: 'walkStart',
                  when: 'fromIdle',
                  exitPhase: 0.9,
                  match: { distance: 'START', clamp: [0.5, 2] },
                  yaw: 'CLIP',
                  startPhase: 0.1,
                },
              ],
              loop: { blend1D: { x: 'speed', points: [{ slot: 'walk', at: 1 }] } },
              stop: [
                {
                  slot: 'walkStopL',
                  after: 'footL',
                  kind: 'FROZEN',
                  match: { distance: 'STOP', remaining: 'lean' },
                  startPhase: 0.2,
                },
              ],
              stopWhen: 'speed < 0.1',
              then: 'idle',
              duration: 0.25,
              kind: 'INERTIALIZE',
            },
          },
        },
        {
          name: 'strafe',
          loop: 'PING_PONG',
          motion: {
            blend2D: {
              x: 'speed',
              y: 'lean',
              points: [
                { slot: 'idle', at: [0, 0] },
                { slot: 'walk', at: [1, 0] },
                { slot: 'walkLeft', at: [0, 1] },
              ],
            },
          },
        },
      ],
      transitions: [
        { from: 'idle', to: 'walk', when: 'speed > 0.2', duration: 0.2 },
        { from: '*', to: 'idle', when: "stance == 'CROUCH'", duration: 0, priority: 2 },
        { from: 'walk', to: 'strafe', duration: 0.3, minTimeInState: 1, exitPhase: 0.5 },
      ],
    },
    {
      name: 'lean',
      mask: 'upper',
      blend: 'ADDITIVE',
      space: 'MESH',
      weight: 'lean',
      weightBlendTime: 0.25,
      reference: { slot: 'leanRef', time: 0 },
      entry: 'lean',
      states: [{ name: 'lean', motion: { slot: 'lean' } }],
    },
  ],
  drift: {
    yawRate: 90,
    maxYaw: 135,
    heightHalfLife: 0.08,
    groundReach: 0.6,
    ground: 'FEET',
    lean: { angle: 6, acceleration: 8, maxAngle: 10, halfLife: 0.2 },
  },
  modifiers: [
    { type: 'STRIDE_WARP', clamp: [0.6, 1.4] },
    {
      type: 'ORIENTATION_WARP',
      weight: 'lean',
      direction: { left: 'speed', forward: 'lean' },
      maxAngle: 30,
    },
    { type: 'FOOT_LOCK', weight: 'lean', maxDistance: 0.25, blendTime: 0.2 },
    { type: 'FOOT_IK', weight: 'lean', weightBlendTime: 0.25, maxDrop: 0.2, dropHalfLife: 0.1 },
    { type: 'FOOT_IK', floor: 'CASTS', castUp: 0.4, castDown: 1.1, floorHalfLife: 0.06 },
    { type: 'AIM_YAW', weight: 'lean', layer: 'lean', yaw: 'speed - yawDrift', maxAngle: 75 },
    {
      type: 'TWO_BONE_IK',
      weight: 'lean',
      layer: 'lean',
      root: 'LEFT_UPPER_ARM',
      mid: 'forearm.L',
      end: 'LEFT_HAND',
      target: 'grip',
      pole: { direction: [0, -1, -1] },
      matchRotation: true,
      softReach: 0.05,
    },
    {
      type: 'TWO_BONE_IK',
      root: 'a',
      mid: 'b',
      end: 'c',
      target: 'grip',
      pole: { target: 'elbow' },
    },
    {
      type: 'CHAIN_IK',
      from: 'turret',
      to: 'wrist',
      solver: 'CCD',
      target: 'reach',
      tip: 'grip',
      iterations: 20,
      tolerance: 0.002,
      maxStep: 20,
    },
    { type: 'CHAIN_IK', from: 'a', to: 'b', solver: 'FABRIK', target: 'reach', tip: [0, 0.1, 0] },
    {
      type: 'LIMB_CLAMP',
      weight: 'lean',
      layer: 'lean',
      states: ['lean'],
      bones: ['HEAD', 'LEFT_HAND', 'RIGHT_FOOT'],
      margin: { head: 0.12, feet: 0.01 },
    },
    { type: 'LIMB_CLAMP', margin: 0.05, floor: 'CASTS', castUp: 0.4, castDown: 0.8 },
    { type: 'LOOK_AT', target: 'reach' },
    {
      type: 'LOOK_AT',
      weight: 0.5,
      layer: 'lean',
      target: 'grip',
      shares: { spine: 0.05, neck: 0.3 },
      keepChest: 'lean',
      maxAngle: 80,
      behind: 'HOLD',
      blendTime: 0.2,
      turnRate: 240,
      eyes: false,
    },
    { type: 'AIM_IK', target: 'reach', barrel: 'grip' },
    {
      type: 'AIM_IK',
      weight: 'isAiming',
      layer: 'lean',
      target: 'reach',
      barrel: 'grip',
      maxCorrection: 5,
    },
    { type: 'HAND_IK', side: 'LEFT', target: 'grip' },
    {
      type: 'HAND_IK',
      weight: 'isAiming',
      weightBlendTime: 0.1,
      layer: 'lean',
      side: 'RIGHT',
      target: 'reach',
      tip: 'weaponR',
      pole: { direction: [-1, 0, 0] },
      matchRotation: false,
      softReach: 0.02,
      states: ['lean'],
      curve: 'handR',
    },
    { type: 'SPRING_CHAIN', from: 'tail_01', to: 'tail_05' },
    {
      type: 'SPRING_CHAIN',
      weight: 'isAiming',
      weightBlendTime: 0.2,
      layer: 'lean',
      from: 'HIPS',
      to: 'strap_03',
      tip: [0, 0.1, 0],
      stiffness: 0.4,
      damping: 0.2,
      gravity: 0.5,
      wind: { x: 1.5, z: 'gust' },
      radius: 0.02,
      colliders: [
        { bone: 'SPINE_2', radius: 0.15, offset: [0, 0.05, 0.1] },
        { bone: 'LEFT_UPPER_LEG', end: 'LEFT_LOWER_LEG', radius: 0.08 },
      ],
      rate: 120,
    },
    { type: 'SPRING_CHAIN', from: 'a', to: 'b', tip: 'tailTip' },
    { type: 'JIGGLE', bone: 'ear_L' },
    {
      type: 'JIGGLE',
      weight: 'isAiming',
      weightBlendTime: 0.2,
      layer: 'lean',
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
  targets: { grip: { type: 'TRANSFORM' }, elbow: { type: 'POINT' }, reach: { type: 'POINT' } },
};

describe('AnimGraphAssetSchema', () => {
  it('takes every part of a graph', () => {
    expect(getIssues(AnimGraphAssetSchema, GRAPH)).toEqual([]);
  });

  // p405 Phase 4
  it("refuses the lean's angles out of 0-45, an acceleration of 0, a negative half-life and another key", () => {
    const withLean = (lean: object) => ({ ...GRAPH, drift: { lean } });
    expect(getIssues(AnimGraphAssetSchema, withLean({ angle: 50 }))).toEqual([
      'drift.lean.angle: Too big: expected number to be <=45',
    ]);
    expect(getIssues(AnimGraphAssetSchema, withLean({ maxAngle: 0 }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withLean({ acceleration: 0 }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withLean({ halfLife: -1 }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withLean({ rate: 1 }))).toEqual([
      'drift.lean: Unrecognized key: "rate"',
    ]);
    expect(getIssues(AnimGraphAssetSchema, withLean({ halfLife: 0 }))).toEqual([]);
  });

  // p402 Phase 3
  it("refuses a LIMB_CLAMP's other ends and negative margins", () => {
    const withClamp = (clamp: object) => ({
      ...GRAPH,
      modifiers: [{ type: 'LIMB_CLAMP', ...clamp }],
    });
    expect(getIssues(AnimGraphAssetSchema, withClamp({ bones: ['LEFT_TOES'] }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withClamp({ margin: -0.1 }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withClamp({ margin: { arms: 0.1 } }))).toHaveLength(1);
  });

  // p403 Phase 1
  it("refuses a LOOK_AT's shares out of 0-1, another behind and no target", () => {
    const withLook = (look: object) => ({
      ...GRAPH,
      modifiers: [{ type: 'LOOK_AT', target: 'reach', ...look }],
    });
    expect(getIssues(AnimGraphAssetSchema, withLook({ shares: { spine: 1.5 } }))).toEqual([
      'modifiers.0.shares.spine: Too big: expected number to be <=1',
    ]);
    expect(getIssues(AnimGraphAssetSchema, withLook({ shares: { head: 0.5 } }))).toEqual([
      'modifiers.0.shares: Unrecognized key: "head"',
    ]);
    expect(getIssues(AnimGraphAssetSchema, withLook({ behind: 'TURN' }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withLook({ target: undefined }))).toHaveLength(1);
  });

  // p403 Phase 2
  it('refuses an AIM_IK without a barrel and a correction out of 0-180', () => {
    const withAim = (aim: object) => ({
      ...GRAPH,
      modifiers: [{ type: 'AIM_IK', target: 'reach', barrel: 'grip', ...aim }],
    });
    expect(getIssues(AnimGraphAssetSchema, withAim({ barrel: undefined }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withAim({ maxCorrection: 200 }))).toEqual([
      'modifiers.0.maxCorrection: Too big: expected number to be <=180',
    ]);
    expect(getIssues(AnimGraphAssetSchema, withAim({ maxCorrection: 0 }))).toHaveLength(1);
  });

  // p404 Phase 1
  it('refuses a HAND_IK without a side or a target (or a wall), another side and an empty tip', () => {
    const withHand = (hand: object) => ({
      ...GRAPH,
      modifiers: [{ type: 'HAND_IK', side: 'LEFT', target: 'grip', ...hand }],
    });
    expect(getIssues(AnimGraphAssetSchema, withHand({ side: undefined }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withHand({ side: 'BOTH' }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withHand({ target: undefined }))).toEqual([
      'modifiers.0: A hand reaches for a target or a wall: exactly one of the two.',
    ]);
    // p404 Phase 4: a wall in the target's place, its keys' ranges
    expect(getIssues(AnimGraphAssetSchema, withHand({ target: undefined, wall: {} }))).toEqual([]);
    expect(getIssues(AnimGraphAssetSchema, withHand({ wall: {} }))).toEqual([
      'modifiers.0: A hand reaches for a target or a wall: exactly one of the two.',
    ]);
    const wall = {
      reach: 0.8,
      minReach: 0.3,
      drop: -0.05,
      along: 0.2,
      fingers: -20,
      maxAngle: 45,
      halfLife: 0,
      castBack: 0.2,
    };
    expect(getIssues(AnimGraphAssetSchema, withHand({ target: undefined, wall }))).toEqual([]);
    const bad = { reach: 0, minReach: 1, fingers: 91, maxAngle: 0, halfLife: -1, castBack: -1 };
    expect(
      getIssues(AnimGraphAssetSchema, withHand({ target: undefined, wall: bad })).map(
        (issue) => issue.split(':')[0]
      )
    ).toEqual([
      'modifiers.0.wall.reach',
      'modifiers.0.wall.minReach',
      'modifiers.0.wall.fingers',
      'modifiers.0.wall.maxAngle',
      'modifiers.0.wall.halfLife',
      'modifiers.0.wall.castBack',
    ]);
    expect(
      getIssues(AnimGraphAssetSchema, withHand({ target: undefined, wall: { height: 1 } }))
    ).toEqual(['modifiers.0.wall: Unrecognized key: "height"']);
    expect(getIssues(AnimGraphAssetSchema, withHand({ tip: '' }))).toEqual([
      'modifiers.0.tip: Too small: expected string to have >=1 characters',
    ]);
    expect(getIssues(AnimGraphAssetSchema, withHand({ chain: 'arm' }))).toEqual([
      'modifiers.0: Unrecognized key: "chain"',
    ]);
  });

  // p405 Phase 2
  it('refuses a JIGGLE without a bone, its shares out of 0-1, a negative offset and an angle out of 0-180', () => {
    const withJiggle = (jiggle: object) => ({
      ...GRAPH,
      modifiers: [{ type: 'JIGGLE', bone: 'a', ...jiggle }],
    });
    expect(getIssues(AnimGraphAssetSchema, withJiggle({}))).toEqual([]);
    expect(getIssues(AnimGraphAssetSchema, withJiggle({ bone: undefined }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withJiggle({ stiffness: 1.5 }))).toEqual([
      'modifiers.0.stiffness: Too big: expected number to be <=1',
    ]);
    expect(getIssues(AnimGraphAssetSchema, withJiggle({ damping: -0.1 }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withJiggle({ maxOffset: -0.01 }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withJiggle({ maxAngle: 0 }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withJiggle({ maxAngle: 181 }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withJiggle({ rate: 300 }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withJiggle({ gravity: 1 }))).toEqual([
      'modifiers.0: Unrecognized key: "gravity"',
    ]);
  });

  // p405 Phase 1
  it("refuses a SPRING_CHAIN's shares out of 0-1, a rate out of 10-240 and a collider without a radius", () => {
    const withSpring = (spring: object) => ({
      ...GRAPH,
      modifiers: [{ type: 'SPRING_CHAIN', from: 'a', to: 'b', ...spring }],
    });
    expect(getIssues(AnimGraphAssetSchema, withSpring({ to: undefined }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withSpring({ stiffness: 1.5 }))).toEqual([
      'modifiers.0.stiffness: Too big: expected number to be <=1',
    ]);
    expect(getIssues(AnimGraphAssetSchema, withSpring({ damping: -0.1 }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withSpring({ rate: 5 }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withSpring({ radius: -1 }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withSpring({ wind: { w: 1 } }))).toEqual([
      'modifiers.0.wind: Unrecognized key: "w"',
    ]);
    expect(
      getIssues(AnimGraphAssetSchema, withSpring({ colliders: [{ bone: 'a' }] })).map(
        (issue) => issue.split(':')[0]
      )
    ).toEqual(['modifiers.0.colliders.0.radius']);
    expect(
      getIssues(AnimGraphAssetSchema, withSpring({ colliders: [{ bone: 'a', radius: 0 }] }))
    ).toHaveLength(1);
  });

  it("takes the machine view's layout: [x, y] per AnimState by layer (p387 N13)", () => {
    const layout = { base: { idle: [0, 0], '*': [-120.5, -80] } };
    expect(getIssues(AnimGraphAssetSchema, { ...GRAPH, __layout: layout })).toEqual([]);
    expect(
      getIssues(AnimGraphAssetSchema, { ...GRAPH, __layout: { base: { idle: [0] } } })
    ).toHaveLength(1);
    expect(
      getIssues(AnimGraphAssetSchema, { ...GRAPH, __layout: { base: { idle: { x: 0, y: 0 } } } })
    ).toHaveLength(1);
  });

  it('has the types’ shapes (a schema’s output is the code’s definition)', () => {
    expectTypeOf<z.output<typeof AnimGraphAssetSchema>>().toExtend<AnimGraphDef>();
    expectTypeOf<z.output<typeof ClipSetAssetSchema>>().toExtend<ClipSetDef>();
    expectTypeOf<z.output<typeof RigAssetSchema>>().toExtend<{
      importedAsset: string;
      roles: BoneRoleMap;
    }>();
  });

  it('refuses an unknown key, a wrong kind and a bad mask entry at their paths', () => {
    const layer = GRAPH.layers[0];
    const withBase = (base: object) => ({ ...GRAPH, layers: [{ ...layer, ...base }] });
    const idle = (state: object) => withBase({ states: [{ ...layer.states[0], ...state }] });
    expect(getIssues(AnimGraphAssetSchema, idle({ yaw: 'SPIN' }))).toEqual([
      'layers.0.states.0.yaw: Invalid option: expected one of "BODY"|"HOLD"|"CLIP"|"TRAVEL"',
    ]);
    expect(getIssues(AnimGraphAssetSchema, idle({ tilt: 'FLAT' }))).toEqual([
      'layers.0.states.0.tilt: Invalid option: expected one of "BODY"|"UPRIGHT"|"GROUND"|"LEAN"',
    ]);
    expect(getIssues(AnimGraphAssetSchema, idle({ height: 'FLOAT' }))).toEqual([
      'layers.0.states.0.height: Invalid option: expected one of "BODY"|"GROUND"',
    ]);
    expect(getIssues(AnimGraphAssetSchema, idle({ startPhase: 1 }))).toEqual([
      'layers.0.states.0.startPhase: Too big: expected number to be <1',
    ]);
    // The match's union names the field: a distance match's kind
    expect(getIssues(AnimGraphAssetSchema, idle({ match: { distance: 'SLIDE' } }))).toEqual([
      'layers.0.states.0.match.distance: Invalid option: expected one of "START"|"STOP"|"PIVOT"',
    ]);
    // A phase match: a name or an expression, not empty
    expect(getIssues(AnimGraphAssetSchema, idle({ match: { phase: '1 - crouchBlend' } }))).toEqual(
      []
    );
    expect(getIssues(AnimGraphAssetSchema, idle({ match: { phase: '' } }))).toEqual([
      'layers.0.states.0.match.phase: Too small: expected string to have >=1 characters',
    ]);
    // An action: a trigger's name, not empty (p386 U17)
    expect(getIssues(AnimGraphAssetSchema, idle({ action: 'fire' }))).toEqual([]);
    expect(getIssues(AnimGraphAssetSchema, idle({ action: '' }))).toEqual([
      'layers.0.states.0.action: Too small: expected string to have >=1 characters',
    ]);
    // An additive AnimState's reference and turn (p386 U27, U28)
    for (const reference of ['REST', 'START', 'END', { slot: 'neutral', time: 0.5 }]) {
      const state = { reference, turn: 'hitYaw - yawDrift' };
      expect(getIssues(AnimGraphAssetSchema, idle(state))).toEqual([]);
    }
    expect(getIssues(AnimGraphAssetSchema, idle({ turn: 1.5 }))).toEqual([]);
    expect(getIssues(AnimGraphAssetSchema, idle({ reference: 'MIDDLE' }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, idle({ reference: { slot: 'a' } }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, idle({ turn: '' }))).toHaveLength(1);
    expect(getIssues(AnimGraphAssetSchema, withBase({ weightBlendTime: -0.1 }))).toEqual([
      'layers.0.weightBlendTime: Too small: expected number to be >=0',
    ]);
    expect(getIssues(AnimGraphAssetSchema, { ...GRAPH, extra: 1 })).toEqual([
      ': Unrecognized key: "extra"',
    ]);
    expect(
      getIssues(
        AnimGraphAssetSchema,
        withBase({ transitions: [{ from: 'idle', to: 'walk', duration: 0.2, kind: 'SNAP' }] })
      )
    ).toEqual([
      'layers.0.transitions.0.kind: Invalid option: expected one of "CROSSFADE"|"INERTIALIZE"|"FROZEN"',
    ]);
    expect(
      getIssues(AnimGraphAssetSchema, {
        ...GRAPH,
        masks: {
          both: [{ role: 'HIPS', bone: 'pelvis', weight: 1 }],
          neither: [{ weight: 1 }],
          unknown: [{ role: 'TAIL', weight: 1 }],
        },
      })
    ).toEqual([
      'masks.both.0: Give the bone by role or by bone, one.',
      'masks.neither.0: Give the bone by role or by bone, one.',
      expect.stringMatching(/^masks\.unknown\.0\.role: Invalid option: expected one of "ROOT"/),
    ]);
    expect(
      getIssues(AnimGraphAssetSchema, {
        ...GRAPH,
        modifiers: [
          { type: 'ORIENTATION_WARP', direction: { left: 'speed' } },
          { type: 'STRIDE_WARP', maxAngle: 30 },
          { type: 'FOOT_LOCK', maxDistance: 0 },
          { type: 'AIM_YAW', maxAngle: 270 },
          { type: 'STRIDE_WARP', weightBlendTime: -0.1 },
        ],
      })
    ).toEqual([
      'modifiers.0.direction.forward: Invalid input: expected string, received undefined',
      'modifiers.1: Unrecognized key: "maxAngle"',
      'modifiers.2.maxDistance: Too small: expected number to be >0',
      'modifiers.3.yaw: Invalid input: expected string, received undefined',
      'modifiers.3.maxAngle: Too big: expected number to be <=180',
      'modifiers.4.weightBlendTime: Too small: expected number to be >=0',
    ]);
    // p401: the IK modifiers and the targets
    expect(
      getIssues(AnimGraphAssetSchema, {
        ...GRAPH,
        targets: { a: { type: 'PLANE' }, b: {} },
        modifiers: [
          { type: 'TWO_BONE_IK', root: 'a', mid: 'b', target: 't', softReach: 1 },
          { type: 'TWO_BONE_IK', root: 'a', mid: 'b', end: 'c', target: 't', pole: { up: 1 } },
          { type: 'CHAIN_IK', from: 'a', to: '', solver: 'SPRING', target: 't', tip: [0, 1] },
          { type: 'CHAIN_IK', from: 'a', to: 'b', solver: 'CCD', target: 't', iterations: 1.5 },
        ],
      })
    ).toEqual([
      'modifiers.0.end: Invalid input: expected string, received undefined',
      'modifiers.0.softReach: Too big: expected number to be <1',
      'modifiers.1.pole: Invalid input',
      'modifiers.2.to: Too small: expected string to have >=1 characters',
      'modifiers.2.solver: Invalid option: expected one of "FABRIK"|"CCD"',
      'modifiers.2.tip: Too small: expected array to have >=3 items',
      'modifiers.3.iterations: Invalid input: expected int, received number',
      'targets.a.type: Invalid option: expected one of "POINT"|"TRANSFORM"',
      'targets.b.type: Invalid option: expected one of "POINT"|"TRANSFORM"',
    ]);
    expect(getIssues(AnimGraphAssetSchema, { ...GRAPH, layers: [] })).toEqual([
      'layers: Too small: expected array to have >=1 items',
    ]);
  });
});

describe('ClipSetAssetSchema', () => {
  it('takes clips by name or import, with markers, notifies, speed, contacts, ik curves and variants', () => {
    expect(
      getIssues(ClipSetAssetSchema, {
        importId: 'ualHumanoid',
        clips: {
          idle: { variants: [{ clip: 'Idle_Loop', weight: 2 }, { clip: 'Idle_LookAround_Loop' }] },
          walk: {
            clip: 'Walk_Fwd_Loop',
            markers: [
              { name: 'footL', time: 0 },
              { name: 'footR', time: 0.667 },
            ],
            notifies: [{ name: 'step', time: 0.1, minWeight: 0.5 }],
            speed: 0.9,
            contacts: [
              { foot: 'LEFT_FOOT', start: 0, end: 0.5 },
              { foot: 'foot_r', start: 0.65, end: 0.1 },
            ],
          },
          draw: {
            clip: 'Pistol_Draw',
            ik: [
              { name: 'handR', from: 0.2, peak: 0.45, to: 0.7 },
              { name: 'handL', from: 0.5, peak: 0.5, to: 0.5 },
            ],
          },
          walkStart: { importId: 'ualHumanoid_gapClips', name: 'Walk_Start_Fwd' },
        },
      })
    ).toEqual([]);
  });

  it('refuses a marker without a time, a contact without an end, a curve out of order or without its end, a variant weighted 0 and no variants', () => {
    expect(
      getIssues(ClipSetAssetSchema, {
        clips: {
          walk: {
            clip: 'walk',
            markers: [{ name: 'footL' }],
            contacts: [{ foot: 'footL', start: 0 }],
          },
          idle: { variants: [{ clip: 'idle', weight: 0 }] },
          run: { variants: [] },
          draw: {
            clip: 'draw',
            ik: [
              { name: 'handR', from: 0.5, peak: 0.4, to: 0.7 },
              { name: 'handL', from: 0.1, peak: 0.4 },
            ],
          },
        },
      })
    ).toEqual([
      'clips.walk.markers.0.time: Invalid input: expected number, received undefined',
      'clips.walk.contacts.0.end: Invalid input: expected number, received undefined',
      'clips.idle.variants.0.weight: Too small: expected number to be >0',
      'clips.run.variants: Too small: expected array to have >=1 items',
      'clips.draw.ik.0: a curve rises from from to peak and falls to to: from ≤ peak ≤ to',
      'clips.draw.ik.1.to: Invalid input: expected number, received undefined',
    ]);
  });
});

describe('RigAssetSchema', () => {
  it('takes bone names by role, and refuses a role it doesn’t know', () => {
    expect(
      getIssues(RigAssetSchema, {
        importedAsset: 'aekashaMannequin',
        roles: { HIPS: 'pelvis', LEFT_FOOT: 'foot_l' },
      })
    ).toEqual([]);
    // p403: the eyes and the jaw
    expect(
      getIssues(RigAssetSchema, {
        importedAsset: 'mpfbHuman',
        roles: { HEAD: 'head', LEFT_EYE: 'eye.L', RIGHT_EYE: 'eye.R', JAW: 'jaw' },
      })
    ).toEqual([]);
    expect(
      getIssues(RigAssetSchema, { importedAsset: 'aekashaMannequin', roles: { TAIL: 'tail_01' } })
    ).toEqual([expect.stringMatching(/^roles\.TAIL: Invalid option: expected one of "ROOT"/)]);
  });

  it('takes named sockets by role or bone with an offset, and refuses one naming neither', () => {
    const rig = { importedAsset: 'aekashaMannequin', roles: { RIGHT_HAND: 'hand_r' } };
    const weaponR = {
      role: 'RIGHT_HAND',
      position: { x: 0.08, y: 0.03, z: 0 },
      rotation: { x: 0, y: 0, z: -90 },
      scale: 1,
    };
    expect(
      getIssues(RigAssetSchema, { ...rig, sockets: { weaponR, back: { bone: 'spine_03' } } })
    ).toEqual([]);
    expectTypeOf<z.output<typeof RigAssetSchema>['sockets']>().toExtend<
      Record<string, RigSocketDef> | undefined
    >();
    expect(
      getIssues(RigAssetSchema, {
        ...rig,
        sockets: { hip: { position: { x: 0, y: 0, z: 0 } }, big: { bone: 'pelvis', scale: 0 } },
      })
    ).toEqual([
      'sockets.hip: A socket names its bone: give role or bone.',
      'sockets.big.scale: Too small: expected number to be >0',
    ]);
  });

  // p401 Phase 2
  it('takes joint limits by role or bone: a cone, an ellipse, a twist, a hinge and a free joint', () => {
    const rig = { importedAsset: 'aekashaMannequin', roles: { LEFT_LOWER_LEG: 'calf_l' } };
    const limits = {
      LEFT_LOWER_LEG: { hinge: 'X', twist: [-5, 150] },
      LEFT_UPPER_LEG: { swing: [120, 70], twist: [-45, 45] },
      'clavicle.L': { swing: 60 },
      turret: { hinge: 'Y' },
      HIPS: {},
    };
    expect(getIssues(RigAssetSchema, { ...rig, limits })).toEqual([]);
    expectTypeOf<z.output<typeof RigAssetSchema>['limits']>().toExtend<
      Record<string, RigJointLimitDef> | undefined
    >();
  });

  it('refuses a hinge with a swing, a range the wrong way round, an angle out of range and an axis it doesn’t know', () => {
    const rig = { importedAsset: 'aekashaMannequin', roles: {} };
    expect(
      getIssues(RigAssetSchema, {
        ...rig,
        limits: {
          knee: { hinge: 'X', swing: 30 },
          elbow: { hinge: 'X', twist: [150, 0] },
          hip: { swing: [200, 30], twist: [-190, 0] },
          wrist: { swing: -10 },
          toe: { hinge: 'W' },
          ankle: { bend: 30 },
        },
      })
    ).toEqual([
      'limits.knee: A hinge turns about its axis alone: give swing or hinge, not both.',
      'limits.elbow.twist: The range is [min, max]: min ≤ max.',
      'limits.hip.swing.0: Too big: expected number to be <=180',
      'limits.hip.twist.0: Too small: expected number to be >=-180',
      'limits.wrist.swing: Too small: expected number to be >=0',
      'limits.toe.hinge: Invalid option: expected one of "X"|"Y"|"Z"',
      'limits.ankle: Unrecognized key: "bend"',
    ]);
  });

  // p406 Phase 2
  it('takes a ragdoll: its mass and per segment its shape, sizes, move, share and ranges', () => {
    const rig = { importedAsset: 'aekashaMannequin', roles: { HIPS: 'pelvis' } };
    const ragdoll = {
      totalMass: 80,
      segments: {
        LEFT_HAND: { enabled: true },
        ABDOMEN: { enabled: false },
        CHEST: { capsule: 'ALONG', radius: 0.14, halfHeight: 0.05, massPercent: 18 },
        HEAD: { offset: { x: 0, y: 0.02, z: 0.01 }, joint: { AngY: [-30, 40] } },
        LEFT_LOWER_LEG: { joint: { hinge: [0, 130] } },
      },
    };
    expect(getIssues(RigAssetSchema, { ...rig, ragdoll })).toEqual([]);
    expectTypeOf<z.output<typeof RigAssetSchema>['ragdoll']>().toExtend<
      RigRagdollDef | undefined
    >();
  });

  it('refuses a ragdoll segment it doesn’t know, a size or share not over 0 and a range the wrong way round', () => {
    const rig = { importedAsset: 'aekashaMannequin', roles: {} };
    expect(
      getIssues(RigAssetSchema, {
        ...rig,
        ragdoll: {
          totalMass: 0,
          segments: {
            TAIL: {},
            HEAD: { radius: 0, massPercent: -1, joint: { AngX: [20, -20], bend: [0, 1] } },
            CHEST: { capsule: 'ROUND' },
          },
        },
      })
    ).toEqual([
      'ragdoll.totalMass: Too small: expected number to be >0',
      expect.stringMatching(/^ragdoll\.segments\.TAIL: Invalid option: expected one of "PELVIS"/),
      'ragdoll.segments.HEAD.radius: Too small: expected number to be >0',
      'ragdoll.segments.HEAD.massPercent: Too small: expected number to be >0',
      'ragdoll.segments.HEAD.joint.AngX: The range is [min, max]: min ≤ max.',
      'ragdoll.segments.HEAD.joint: Unrecognized key: "bend"',
      'ragdoll.segments.CHEST.capsule: Invalid option: expected one of "ALONG"|"ACROSS"',
    ]);
  });
});

describe('animationSchemaPart', () => {
  it('takes graph and clip set ids, each once', () => {
    const { animGraphs, clipSets } = animationSchemaPart.scene;
    expect(animGraphs.safeParse(['walkRun']).success).toBe(true);
    expect(getIssues(clipSets, ['base', 'tired', 'base'])).toEqual([
      "2: The clip set 'base' is listed more than once.",
    ]);
  });
});
