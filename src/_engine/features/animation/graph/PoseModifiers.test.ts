import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData, AnimationRig } from '../AnimationTypes';
import { defineAnimGraph, setAnimationFact, setAnimationGraphAsync } from './AnimGraphApi';
import { compileAnimGraph } from './AnimGraphCompile';
import { DRIFT, MODIFIER_VALUE } from './AnimGraphSeam';
import type { AnimHandIkDef, AnimModifierDef } from './AnimGraphTypes';
import {
  createGraphTestInstance,
  GRAPH_TEST_HUMANOID_FULL,
  graphTestRuntime,
  HUMANOID,
  HUMANOID_FULL,
  HUMANOID_FULL_ROLES,
  HUMANOID_ROLES,
} from './AnimGraphTestRig';
import {
  HAND_STATE_FLOATS,
  HAND_WALL_RAYS,
  HAND_WALL_STATE,
  HAND_WALL_STATE_FLOATS,
} from './HandIk';
import { HAND_SOLVE, HAND_SOLVE_FLOATS } from './IkModifiers';
import { TWO_BONE } from './PoseIK';
import { createPoseModifiers } from './PoseModifiers';

// p385 L12: the pose modifiers on the test humanoid (its `walk` a held stride, 1 m/s forward),
// through the animation system as a game runs them.

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world, undefined, 'humanoid'));
  warn.mockClear();
});

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** One AnimState walking, matched to `speed` at a rate of 1 (all the rest is stride), with
 * `modifiers`, each at the Fact `warp`'s weight */
const walking = (modifiers: readonly AnimModifierDef[]) =>
  defineAnimGraph({
    facts: {
      speed: { type: 'NUMBER' },
      left: { type: 'NUMBER' },
      forward: { type: 'NUMBER' },
      warp: { type: 'NUMBER', default: 1 },
    },
    layers: [
      {
        name: 'base',
        entry: 'walk',
        states: [
          { name: 'walk', motion: { slot: 'walk' }, match: { speed: 'speed', clamp: [1, 1] } },
        ],
      },
    ],
    modifiers: modifiers.map((modifier) => ({ ...modifier, weight: 'warp' })),
  });

const STRIDE: AnimModifierDef = { type: 'STRIDE_WARP' };
const ORIENT: AnimModifierDef = {
  type: 'ORIENTATION_WARP',
  direction: { left: 'left', forward: 'forward' },
};

const attach = async (modifiers: readonly AnimModifierDef[]) =>
  setAnimationGraphAsync(entityId, walking(modifiers), {
    clips: { walk: 'walk' },
    roles: HUMANOID_ROLES,
  });

/** The Facts set and a frame of 0.25 s run (after a settle) */
const pose = (facts: Record<string, number>) => {
  for (const [name, value] of Object.entries(facts)) setAnimationFact(entityId, name, value);
  data.graph!.needsSettle = true;
  animationSystem(world, 0.25);
  animationSystem(world, 0.25);
};

/** A bone's matrix in the root's space */
const matrixOf = (bone: number) => new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16);
const positionOf = (bone: number) => new THREE.Vector3().setFromMatrixPosition(matrixOf(bone));
const rotationOf = (bone: number) => new THREE.Quaternion().setFromRotationMatrix(matrixOf(bone));
/** A bone's forward (+z) in the root's space, on the ground plane, as a yaw (degrees, left +) */
const yawOf = (bone: number) => {
  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(rotationOf(bone));
  return (Math.atan2(forward.x, forward.z) * 180) / Math.PI;
};
const values = (m: number) => data.graph!.modifiers[m].values;

describe('STRIDE_WARP', () => {
  test("scales each foot's stride about the hips, keeps its height and rotation, lowers the pelvis", async () => {
    expect(await attach([STRIDE])).toBe(true);
    pose({ speed: 1, warp: 1 });
    const footL = positionOf(HUMANOID.footL);
    const footR = positionOf(HUMANOID.footR);
    const footRotation = rotationOf(HUMANOID.footR);
    expect(values(0)[MODIFIER_VALUE.STRIDE]).toBe(1);

    // 1.4 m/s at a rate of 1: a stride 1.4 times as long
    pose({ speed: 1.4 });
    expect(values(0)[MODIFIER_VALUE.STRIDE]).toBeCloseTo(1.4);
    const hips = positionOf(HUMANOID.hips);
    for (const [foot, before] of [
      [HUMANOID.footL, footL],
      [HUMANOID.footR, footR],
    ] as const) {
      const after = positionOf(foot);
      expect(after.x).toBeCloseTo(before.x, 5);
      expect(after.y).toBeCloseTo(before.y, 5);
      expect(after.z - hips.z).toBeCloseTo(before.z * 1.4, 5);
    }
    expect(rotationOf(HUMANOID.footR).angleTo(footRotation)).toBeCloseTo(0, 3);
    // The right leg's longer stride is past its reach: the pelvis lowers for it
    const drop = values(0)[MODIFIER_VALUE.PELVIS_DROP];
    expect(drop).toBeGreaterThan(0.1);
    expect(hips.y).toBeCloseTo(1 - drop, 5);
  });

  test("past its clamp, the rate leaves the match's; at weight 0 it does nothing", async () => {
    expect(await attach([STRIDE])).toBe(true);
    // 3 m/s: the stride's 1.5, the rate 2
    pose({ speed: 3 });
    const base = data.graph!.layers[0];
    expect(base.strideRatios[0]).toBeCloseTo(1.5);
    expect(base.stateRates[0]).toBeCloseTo(2);
    expect(base.activePhases[0]).toBeCloseTo(0.5);
    const footL = positionOf(HUMANOID.footL);

    pose({ speed: 3, warp: 0 });
    expect(base.stateRates[0]).toBe(1);
    expect(base.strideRatios[0]).toBeCloseTo(3);
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0);
    expect(positionOf(HUMANOID.footL).z).toBeLessThan(footL.z);

    // Half the weight: half the stride's change
    pose({ speed: 1.4, warp: 0.5 });
    expect(values(0)[MODIFIER_VALUE.STRIDE]).toBeCloseTo(1.2);
  });
});

describe('ORIENTATION_WARP', () => {
  test('turns the hips toward the move, the spine back in steps, the chest keeps the facing', async () => {
    expect(await attach([ORIENT])).toBe(true);
    pose({ speed: 1, left: 1, forward: 1 });
    expect(values(0)[MODIFIER_VALUE.MOVE_YAW]).toBeCloseTo(Math.PI / 4);
    expect(values(0)[MODIFIER_VALUE.CLIPS_YAW]).toBeCloseTo(0);
    expect(yawOf(HUMANOID.hips)).toBeCloseTo(45, 4);
    expect(yawOf(HUMANOID.footL)).toBeCloseTo(45, 4);
    expect(yawOf(HUMANOID.spine1)).toBeCloseTo(30, 4);
    expect(yawOf(HUMANOID.spine2)).toBeCloseTo(15, 4);
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(0, 4);
    expect(rotationOf(HUMANOID.chest).angleTo(new THREE.Quaternion())).toBeCloseTo(0, 3);

    // Straight left: past its largest turn (45°)
    pose({ left: 1, forward: 0 });
    expect(yawOf(HUMANOID.hips)).toBeCloseTo(45, 4);
    // To the right, at half the weight
    pose({ left: -1, forward: 3 ** 0.5, warp: 0.5 });
    expect(yawOf(HUMANOID.hips)).toBeCloseTo(-15, 4);
    // No move: no turn
    pose({ left: 0, forward: 0, warp: 1 });
    expect(values(0)[MODIFIER_VALUE.YAW]).toBe(0);
    expect(values(0)[MODIFIER_VALUE.MOVE_YAW]).toBeNaN();
    expect(yawOf(HUMANOID.hips)).toBeCloseTo(0, 5);
  });

  test("leaves out a CLIP AnimState's turning clip: its travel turns with it", async () => {
    const sidestepping = (yaw: 'BODY' | 'CLIP') =>
      defineAnimGraph({
        facts: { left: { type: 'NUMBER' }, forward: { type: 'NUMBER' } },
        layers: [
          {
            name: 'base',
            entry: 'step',
            states: [{ name: 'step', motion: { slot: 'sidestep' }, yaw }],
          },
        ],
        modifiers: [ORIENT],
      });
    const attachStep = async (yaw: 'BODY' | 'CLIP') =>
      setAnimationGraphAsync(entityId, sidestepping(yaw), {
        clips: { sidestep: 'sidestep' },
        roles: HUMANOID_ROLES,
      });
    // Moving forward: against its clip's travel (left), the hips turned its largest, right
    expect(await attachStep('BODY')).toBe(true);
    pose({ left: 0, forward: 1 });
    expect(values(0)[MODIFIER_VALUE.CLIPS_YAW]).toBeCloseTo(Math.PI / 2);
    expect(values(0)[MODIFIER_VALUE.YAW]).toBeCloseTo(-Math.PI / 4);
    // Its turn the drift's: no travelling clip, no turn
    expect(await attachStep('CLIP')).toBe(true);
    pose({ left: 0, forward: 1 });
    expect(values(0)[MODIFIER_VALUE.MOVE_YAW]).toBeNaN();
    expect(values(0)[MODIFIER_VALUE.YAW]).toBe(0);
  });

  test("takes the move from the visual's facing: the drift out of the body's", async () => {
    const holding = defineAnimGraph({
      facts: { left: { type: 'NUMBER' }, forward: { type: 'NUMBER' } },
      drift: { maxYaw: 90 },
      layers: [
        {
          name: 'base',
          entry: 'walk',
          states: [{ name: 'walk', motion: { slot: 'walk' }, yaw: 'HOLD' }],
        },
      ],
      modifiers: [ORIENT],
    });
    expect(
      await setAnimationGraphAsync(entityId, holding, {
        clips: { walk: 'walk' },
        roles: HUMANOID_ROLES,
      })
    ).toBe(true);
    pose({ left: 0, forward: 1 });
    expect(values(0)[MODIFIER_VALUE.YAW]).toBeCloseTo(0);
    // The body (the root) turns 30° right; the visual holds its yaw, 30° left of it
    root.rotation.y = -Math.PI / 6;
    animationSystem(world, 0.25);
    expect(data.graph!.drift[DRIFT.YAW]).toBeCloseTo(Math.PI / 6);
    // Straight ahead of the body is 30° right of the visual
    expect(values(0)[MODIFIER_VALUE.MOVE_YAW]).toBeCloseTo(-Math.PI / 6);
    expect(yawOf(HUMANOID.hips)).toBeCloseTo(-30, 4);
  });

  test('with a STRIDE_WARP, either order strides along the turned legs', async () => {
    const feet = async (modifiers: readonly AnimModifierDef[]) => {
      expect(await attach(modifiers)).toBe(true);
      pose({ speed: 1.4, left: 1, forward: 1, warp: 1 });
      return [positionOf(HUMANOID.footL), positionOf(HUMANOID.footR)];
    };
    const strideFirst = await feet([STRIDE, ORIENT]);
    const turnFirst = await feet([ORIENT, STRIDE]);
    strideFirst.forEach((foot, i) => expect(foot.distanceTo(turnFirst[i])).toBeCloseTo(0, 5));
    // The left foot 1.4 times its stride ahead, along the move (45° left)
    const hips = positionOf(HUMANOID.hips);
    const along = new THREE.Vector3(Math.SQRT1_2, 0, Math.SQRT1_2);
    const ahead = strideFirst[0].clone().sub(hips).dot(along);
    expect(ahead).toBeGreaterThan(0.3);
  });
});

// p386 U13
describe('AIM_YAW', () => {
  /** Walking, an OVERRIDE layer `over` at the Fact `on` (the same clip: the pose unchanged), and
   * `modifiers` */
  const aiming = (modifiers: readonly AnimModifierDef[], yaw: 'BODY' | 'HOLD' = 'BODY') =>
    defineAnimGraph({
      facts: {
        aim: { type: 'NUMBER' },
        left: { type: 'NUMBER' },
        forward: { type: 'NUMBER' },
        on: { type: 'NUMBER', default: 1 },
        warp: { type: 'NUMBER', default: 1 },
      },
      drift: { maxYaw: 90 },
      layers: [
        {
          name: 'base',
          entry: 'walk',
          states: [{ name: 'walk', motion: { slot: 'walk' }, yaw }],
        },
        {
          name: 'over',
          weight: 'on',
          entry: 'walk',
          states: [{ name: 'walk', motion: { slot: 'walk' } }],
        },
      ],
      modifiers,
    });
  const AIM: AnimModifierDef = { type: 'AIM_YAW', yaw: 'aim', weight: 'warp', layer: 'over' };
  const attachAim = async (
    modifiers: readonly AnimModifierDef[],
    yaw: 'BODY' | 'HOLD' = 'BODY',
    roles = HUMANOID_ROLES
  ) => setAnimationGraphAsync(entityId, aiming(modifiers, yaw), { clips: { walk: 'walk' }, roles });

  test('turns the spine in even shares: the chest by the whole angle, the hips and legs not at all', async () => {
    expect(await attachAim([AIM])).toBe(true);
    pose({ aim: 0 });
    const hips = rotationOf(HUMANOID.hips);
    const footL = positionOf(HUMANOID.footL);
    const chest = positionOf(HUMANOID.chest);
    expect(values(0)[MODIFIER_VALUE.AIM_TURN]).toBe(0);

    // 30° left
    pose({ aim: Math.PI / 6 });
    expect(values(0)[MODIFIER_VALUE.AIM_ANGLE]).toBeCloseTo(Math.PI / 6);
    expect(values(0)[MODIFIER_VALUE.AIM_TURN]).toBeCloseTo(Math.PI / 6);
    expect(yawOf(HUMANOID.spine1)).toBeCloseTo(10, 4);
    expect(yawOf(HUMANOID.spine2)).toBeCloseTo(20, 4);
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(30, 4);
    expect(rotationOf(HUMANOID.hips).angleTo(hips)).toBeCloseTo(0, 5);
    expect(positionOf(HUMANOID.footL).distanceTo(footL)).toBeCloseTo(0, 5);
    // The spine turns about its own bones: the chest's height kept
    expect(positionOf(HUMANOID.chest).y).toBeCloseTo(chest.y, 5);
  });

  test('clamped to its largest turn; by its weight and its layer’s applied weight', async () => {
    expect(await attachAim([{ ...AIM, maxAngle: 60 }])).toBe(true);
    pose({ aim: 2 });
    expect(values(0)[MODIFIER_VALUE.AIM_ANGLE]).toBeCloseTo(2);
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(60, 4);
    pose({ aim: -2 });
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(-60, 4);
    // Past a half turn: wrapped (300° left is 60° right)
    pose({ aim: (5 * Math.PI) / 3 });
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(-60, 4);

    pose({ aim: Math.PI / 6, warp: 0.5 });
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(15, 4);
    pose({ aim: Math.PI / 6, warp: 1, on: 0.5 });
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(15, 4);
    pose({ aim: Math.PI / 6, on: 0 });
    expect(values(0)[MODIFIER_VALUE.AIM_TURN]).toBe(0);
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(0, 4);
    // At weight 0 it's skipped
    pose({ aim: Math.PI / 6, on: 1, warp: 0 });
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0);
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(0, 4);
  });

  // p403 Phase 3
  test('weightBlendTime eases its applied weight toward its value; a settle takes it at once', async () => {
    expect(await attachAim([{ ...AIM, weightBlendTime: 1 }])).toBe(true);
    pose({ aim: Math.PI / 6 });
    // The settle: at its value (1) at once
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(1);
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(30, 4);

    // Off over a second: 0.25 s a frame
    setAnimationFact(entityId, 'warp', 0);
    animationSystem(world, 0.25);
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBeCloseTo(0.75);
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(22.5, 4);
    animationSystem(world, 0.25);
    animationSystem(world, 0.25);
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBeCloseTo(0.25);
    animationSystem(world, 0.25);
    // At an applied 0 it's skipped
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0);
    expect(values(0)[MODIFIER_VALUE.AIM_TURN]).toBe(0);
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(0, 4);

    // Back toward a half weight, and no further
    setAnimationFact(entityId, 'warp', 0.5);
    animationSystem(world, 0.25);
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBeCloseTo(0.25);
    animationSystem(world, 0.25);
    animationSystem(world, 0.25);
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBeCloseTo(0.5);
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(15, 4);

    // A settle with the value changed: at the new value at once
    pose({ warp: 1 });
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(1);
  });

  test('without weightBlendTime its weight applies at once', async () => {
    expect(await attachAim([AIM])).toBe(true);
    pose({ aim: Math.PI / 6 });
    setAnimationFact(entityId, 'warp', 0.5);
    animationSystem(world, 0.25);
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0.5);
  });

  test("takes the aim against the visual: the drift out of the body's", async () => {
    expect(await attachAim([AIM], 'HOLD')).toBe(true);
    pose({ aim: 0 });
    // The body (the root) turns 30° right; the visual holds its yaw, 30° left of it
    root.rotation.y = -Math.PI / 6;
    animationSystem(world, 0.25);
    expect(data.graph!.drift[DRIFT.YAW]).toBeCloseTo(Math.PI / 6);
    // Straight ahead of the body is 30° right of the visual
    expect(values(0)[MODIFIER_VALUE.AIM_ANGLE]).toBeCloseTo(-Math.PI / 6);
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(-30, 4);
  });

  test('after an ORIENTATION_WARP: the hips at the move, the chest at the aim', async () => {
    expect(await attachAim([ORIENT, AIM])).toBe(true);
    pose({ left: 1, forward: 1, aim: -Math.PI / 6 });
    expect(yawOf(HUMANOID.hips)).toBeCloseTo(45, 4);
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(-30, 4);
  });

  test('a rig without SPINE_2 and SPINE_3: the one spine bone takes it all', async () => {
    const { SPINE_2, SPINE_3, ...oneSpine } = HUMANOID_ROLES;
    expect([SPINE_2, SPINE_3]).toEqual(['spine2', 'chest']);
    expect(await attachAim([AIM], 'BODY', oneSpine)).toBe(true);
    expect(data.graph!.modifiers[0].bones).toEqual(Int16Array.of(HUMANOID.spine1, -1, -1));
    pose({ aim: Math.PI / 6 });
    expect(yawOf(HUMANOID.spine1)).toBeCloseTo(30, 4);
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(30, 4);
  });
});

describe('the attach', () => {
  test('a rig without a role refuses the graph, warned', async () => {
    const { LEFT_FOOT, ...withoutFoot } = HUMANOID_ROLES;
    expect(LEFT_FOOT).toBe('footL');
    const graph = walking([STRIDE, ORIENT]);
    expect(
      await setAnimationGraphAsync(entityId, graph, { clips: { walk: 'walk' }, roles: withoutFoot })
    ).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('modifiers[0] (STRIDE_WARP) needs the bone role(s) LEFT_FOOT')
    );
    // Without SPINE_2 and SPINE_3 the one spine bone turns back alone
    const { SPINE_2, SPINE_3, ...oneSpine } = HUMANOID_ROLES;
    expect([SPINE_2, SPINE_3]).toEqual(['spine2', 'chest']);
    expect(
      await setAnimationGraphAsync(entityId, walking([ORIENT]), {
        clips: { walk: 'walk' },
        roles: oneSpine,
      })
    ).toBe(true);
    pose({ speed: 1, left: 1, forward: 1 });
    expect(yawOf(HUMANOID.spine1)).toBeCloseTo(0, 4);
    expect(data.graph!.modifiers[0].bones).toEqual(
      Int16Array.of(HUMANOID.hips, HUMANOID.spine1, -1, -1)
    );
  });
});

// p403 Phase 2
describe("an AIM_IK's attach", () => {
  const rig = GRAPH_TEST_HUMANOID_FULL.rig as AnimationRig;
  const aiming = compileAnimGraph({
    facts: {},
    layers: [{ name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'walk' } }] }],
    targets: { aim: { type: 'POINT' }, barrel: { type: 'TRANSFORM' } },
    modifiers: [{ type: 'AIM_IK', target: 'aim', barrel: 'barrel' }],
  });

  test('takes the spine as AIM_YAW does, SPINE_1 alone enough', () => {
    const made = createPoseModifiers(aiming, rig, HUMANOID_FULL_ROLES);
    expect(typeof made).not.toBe('string');
    const { bones, state } = (made as Exclude<typeof made, string>).modifiers[0];
    const { spine1, spine2, chest } = HUMANOID_FULL;
    expect(bones).toEqual(Int16Array.of(spine1, spine2, chest));
    // The barrel as the last frame left it, for the draw
    expect(state).toHaveLength(10);
    const { SPINE_1 } = HUMANOID_FULL_ROLES;
    expect(typeof createPoseModifiers(aiming, rig, { SPINE_1 })).not.toBe('string');
  });

  test('refuses a rig without SPINE_1, and a spine out of order', () => {
    const { SPINE_1, ...spineless } = HUMANOID_FULL_ROLES;
    expect(SPINE_1).toBeDefined();
    expect(createPoseModifiers(aiming, rig, spineless)).toBe(
      'modifiers[0] (AIM_IK) needs the bone role(s) SPINE_1'
    );
    expect(createPoseModifiers(aiming, rig, { ...HUMANOID_FULL_ROLES, SPINE_2: 'handL' })).toBe(
      "modifiers[0] (AIM_IK): the spine's bones aren't each below the one before"
    );
  });
});

// p404 Phase 1
describe("a HAND_IK's attach", () => {
  const rig = GRAPH_TEST_HUMANOID_FULL.rig as AnimationRig;
  const reaching = (hand: Partial<AnimHandIkDef>) =>
    compileAnimGraph({
      facts: {},
      layers: [
        { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'walk' } }] },
      ],
      targets: { grip: { type: 'TRANSFORM' } },
      modifiers: [{ type: 'HAND_IK', side: 'LEFT', target: 'grip', ...hand }],
    });
  const sockets = {
    gripL: {
      role: 'LEFT_HAND',
      position: { x: 0, y: 0.08, z: 0.02 },
      rotation: { x: 90, y: 0, z: 0 },
    },
    gripR: { bone: 'handR', position: { x: 0, y: 0.08, z: 0 } },
  } as const;

  test("takes its side's arm, its tip the socket's place and turn on the hand", () => {
    const made = createPoseModifiers(reaching({ tip: 'gripL' }), rig, HUMANOID_FULL_ROLES, {
      sockets,
    });
    expect(typeof made).not.toBe('string');
    const { bones, solve } = (made as Exclude<typeof made, string>).modifiers[0];
    const { upperArmL, lowerArmL, handL } = HUMANOID_FULL;
    expect(bones).toEqual(Int16Array.of(upperArmL, lowerArmL, handL));
    expect(solve).toHaveLength(HAND_SOLVE_FLOATS);
    expect([...solve!.subarray(HAND_SOLVE.TIP_X, HAND_SOLVE.TIP_Z + 1)]).toEqual([0, 0.08, 0.02]);
    // 90° about x, as three's Euler XYZ makes it
    const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0, 'XYZ'));
    const tipTurn = solve!.subarray(HAND_SOLVE.TIP_QX, HAND_SOLVE.TIP_QW + 1);
    [turn.x, turn.y, turn.z, turn.w].forEach((c, i) => expect(tipTurn[i]).toBeCloseTo(c, 12));
    // Without a tip: the hand's own frame; the right side's arm
    const right = createPoseModifiers(reaching({ side: 'RIGHT' }), rig, HUMANOID_FULL_ROLES);
    const { bones: rightBones, solve: rightSolve } = (right as Exclude<typeof right, string>)
      .modifiers[0];
    const { upperArmR, lowerArmR, handR } = HUMANOID_FULL;
    expect(rightBones).toEqual(Int16Array.of(upperArmR, lowerArmR, handR));
    expect([...rightSolve!.subarray(HAND_SOLVE.TIP_X)]).toEqual([0, 0, 0, 0, 0, 0, 1]);
    // A hand's matchRotation is on by default
    expect(rightSolve![TWO_BONE.MATCH]).toBe(1);
  });

  test("refuses a rig without the side's roles or a tip on another bone, and leaves it off without its tip", () => {
    const { LEFT_HAND, ...handless } = HUMANOID_FULL_ROLES;
    expect(LEFT_HAND).toBe('handL');
    expect(createPoseModifiers(reaching({}), rig, handless)).toBe(
      'modifiers[0] (HAND_IK) needs the bone role LEFT_HAND'
    );
    // p404 Phase 2: a tip the rig's sockets lack leaves the modifier off, the graph taken
    const tipless = createPoseModifiers(reaching({ tip: 'gone' }), rig, HUMANOID_FULL_ROLES, {
      sockets,
    });
    expect(typeof tipless).not.toBe('string');
    const { modifiers, warnings } = tipless as Exclude<typeof tipless, string>;
    const why =
      "its tip names the socket \"gone\", which the rig's sockets haven't (its *.rig.json, or the sockets option): it's off";
    expect(warnings).toEqual([`modifiers[0] (HAND_IK) ${why}`]);
    expect(modifiers[0].off).toBe(why);
    // Its arm still the side's (the draw's), the others on
    expect(modifiers[0].bones).toHaveLength(3);
    const made = createPoseModifiers(reaching({ tip: 'gripL' }), rig, HUMANOID_FULL_ROLES, {
      sockets,
    });
    expect((made as Exclude<typeof made, string>).modifiers[0].off).toBeUndefined();
    expect((made as Exclude<typeof made, string>).warnings).toEqual([]);
    expect(
      createPoseModifiers(reaching({ tip: 'gripR' }), rig, HUMANOID_FULL_ROLES, { sockets })
    ).toBe(
      'modifiers[0] (HAND_IK) its tip\'s socket "gripR" is on "handR", not on the hand "handL"'
    );
  });
  // p404 Phase 4
  test('makes a wall hand three casts, its plane in its state and its arm’s length at rest', () => {
    const walled = compileAnimGraph({
      facts: {},
      layers: [
        { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'walk' } }] },
      ],
      modifiers: [
        { type: 'HAND_IK', side: 'LEFT', wall: { castBack: 0.2 } },
        { type: 'HAND_IK', side: 'RIGHT', target: 'grip' },
      ],
      targets: { grip: { type: 'TRANSFORM' } },
    });
    const made = createPoseModifiers(walled, rig, HUMANOID_FULL_ROLES);
    expect(typeof made).not.toBe('string');
    const [wall, held] = (made as Exclude<typeof made, string>).modifiers;
    expect(wall.casts).toHaveLength(HAND_WALL_RAYS);
    for (const cast of wall.casts!) {
      expect(cast.castUp).toBe(0.2);
      expect(cast.pointCount).toBe(0);
    }
    expect(wall.state).toHaveLength(HAND_WALL_STATE_FLOATS);
    expect(wall.state![HAND_WALL_STATE.HAS]).toBe(0);
    // The shoulder to the elbow to the wrist in the rest pose
    const world: THREE.Matrix4[] = [];
    const { restTRS, parents } = rig;
    for (let b = 0; b < parents.length; b++) {
      const o = b * 10;
      const local = new THREE.Matrix4().compose(
        new THREE.Vector3(restTRS[o], restTRS[o + 1], restTRS[o + 2]),
        new THREE.Quaternion(restTRS[o + 3], restTRS[o + 4], restTRS[o + 5], restTRS[o + 6]),
        new THREE.Vector3(restTRS[o + 7], restTRS[o + 8], restTRS[o + 9])
      );
      world.push(parents[b] >= 0 ? world[parents[b]].clone().multiply(local) : local);
    }
    const at = (bone: number) => new THREE.Vector3().setFromMatrixPosition(world[bone]);
    const { upperArmL, lowerArmL, handL } = HUMANOID_FULL;
    const length = at(upperArmL).distanceTo(at(lowerArmL)) + at(lowerArmL).distanceTo(at(handL));
    expect(wall.rest![0]).toBeCloseTo(length, 6);
    expect(length).toBeGreaterThan(0.3);
    // A target's hand: no casts, no rest, its state the tip's alone
    expect(held).toMatchObject({ casts: null, rest: null });
    expect(held.state).toHaveLength(HAND_STATE_FLOATS);
  });
});

// p403 Phase 1
describe("a LOOK_AT's attach", () => {
  const rig = GRAPH_TEST_HUMANOID_FULL.rig as AnimationRig;
  const looking = compileAnimGraph({
    facts: {},
    layers: [{ name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'walk' } }] }],
    targets: { look: { type: 'POINT' } },
    modifiers: [{ type: 'LOOK_AT', target: 'look' }],
  });

  test('takes the head, then the spine, the neck and the eyes when mapped', () => {
    const made = createPoseModifiers(looking, rig, HUMANOID_FULL_ROLES);
    expect(typeof made).not.toBe('string');
    const { bones } = (made as Exclude<typeof made, string>).modifiers[0];
    const { head, spine1, spine2, chest, neck } = HUMANOID_FULL;
    expect(bones).toEqual(Int16Array.of(head, spine1, spine2, chest, neck, -1, -1));
    // The head alone is enough
    const { HEAD } = HUMANOID_FULL_ROLES;
    expect(typeof createPoseModifiers(looking, rig, { HEAD })).not.toBe('string');
  });

  test('refuses a rig without a head, a head not under the neck, an eye not under the head', () => {
    const { HEAD, ...headless } = HUMANOID_FULL_ROLES;
    expect(HEAD).toBe('head');
    expect(createPoseModifiers(looking, rig, headless)).toBe(
      'modifiers[0] (LOOK_AT) needs the bone role(s) HEAD'
    );
    expect(createPoseModifiers(looking, rig, { ...HUMANOID_FULL_ROLES, NECK: 'handL' })).toBe(
      "modifiers[0] (LOOK_AT): the head isn't below the spine and the neck"
    );
    expect(createPoseModifiers(looking, rig, { ...HUMANOID_FULL_ROLES, LEFT_EYE: 'chest' })).toBe(
      "modifiers[0] (LOOK_AT): an eye isn't below the head"
    );
  });
});
