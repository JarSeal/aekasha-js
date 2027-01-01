import { describe, expect, test } from 'vitest';
import type { BoneRoleMap } from '../graph/AnimGraphTypes';
import { axisAngle, conjugate, mulQuat, rotate, type Quat, type Vec3 } from './RagdollMath';
import {
  createRagdollPlan,
  getRagdollBodyPoses,
  getRagdollReferencePoses,
  getRestWorldMatrices,
  measureRagdollJoint,
  type RagdollPlanInput,
} from './RagdollPlan';
import { HUMANOID_RAGDOLL_SEGMENTS } from './RagdollSegments';

// The body plan's maths on a hand-made T-pose figure: every bone unrotated, each one a ring of
// vertices round its line to its child (weight 1), so each capsule's radius and span are known.

const DEGREES = Math.PI / 180;

type BoneDef = { name: string; parent: string | null; at: Vec3; radius?: number; to?: Vec3 };

/** Left side's bones, mirrored for the right: [name, parent, offset, ring radius] */
const side = (s: 'l' | 'r'): BoneDef[] => {
  const x = s === 'l' ? 1 : -1;
  return [
    { name: `clav_${s}`, parent: 'spine3', at: [0.05 * x, 0.1, 0] },
    { name: `upperarm_${s}`, parent: `clav_${s}`, at: [0.1 * x, 0, 0], radius: 0.05 },
    { name: `lowerarm_${s}`, parent: `upperarm_${s}`, at: [0.28 * x, 0, 0], radius: 0.04 },
    { name: `hand_${s}`, parent: `lowerarm_${s}`, at: [0.25 * x, 0, 0], radius: 0.03 },
    {
      name: `finger_${s}`,
      parent: `hand_${s}`,
      at: [0.1 * x, 0, 0],
      radius: 0.015,
      to: [0.05 * x, 0, 0],
    },
    { name: `thigh_${s}`, parent: 'hips', at: [0.1 * x, -0.05, 0], radius: 0.08 },
    { name: `calf_${s}`, parent: `thigh_${s}`, at: [0, -0.42, 0], radius: 0.055 },
    { name: `foot_${s}`, parent: `calf_${s}`, at: [0, -0.42, 0], radius: 0.04 },
    {
      name: `toes_${s}`,
      parent: `foot_${s}`,
      at: [0, -0.06, 0.12],
      radius: 0.03,
      to: [0, 0, 0.05],
    },
  ];
};

const BONES: BoneDef[] = [
  { name: 'root', parent: null, at: [0, 0, 0] },
  { name: 'hips', parent: 'root', at: [0, 1, 0], radius: 0.12 },
  { name: 'spine1', parent: 'hips', at: [0, 0.1, 0], radius: 0.12 },
  { name: 'spine2', parent: 'spine1', at: [0, 0.15, 0], radius: 0.12 },
  { name: 'spine3', parent: 'spine2', at: [0, 0.15, 0], radius: 0.13 },
  { name: 'neck', parent: 'spine3', at: [0, 0.15, 0], radius: 0.05 },
  { name: 'head', parent: 'neck', at: [0, 0.1, 0], radius: 0.1, to: [0, 0.2, 0] },
  ...side('l'),
  ...side('r'),
];

const ROLES: BoneRoleMap = {
  ROOT: 'root',
  HIPS: 'hips',
  SPINE_1: 'spine1',
  SPINE_2: 'spine2',
  SPINE_3: 'spine3',
  NECK: 'neck',
  HEAD: 'head',
  LEFT_SHOULDER: 'clav_l',
  LEFT_UPPER_ARM: 'upperarm_l',
  LEFT_LOWER_ARM: 'lowerarm_l',
  LEFT_HAND: 'hand_l',
  LEFT_INDEX_1: 'finger_l',
  LEFT_UPPER_LEG: 'thigh_l',
  LEFT_LOWER_LEG: 'calf_l',
  LEFT_FOOT: 'foot_l',
  LEFT_TOES: 'toes_l',
  RIGHT_SHOULDER: 'clav_r',
  RIGHT_UPPER_ARM: 'upperarm_r',
  RIGHT_LOWER_ARM: 'lowerarm_r',
  RIGHT_HAND: 'hand_r',
  RIGHT_INDEX_1: 'finger_r',
  RIGHT_UPPER_LEG: 'thigh_r',
  RIGHT_LOWER_LEG: 'calf_r',
  RIGHT_FOOT: 'foot_r',
  RIGHT_TOES: 'toes_r',
};

/** The figure: the rig, and one mesh of rings (8 vertices at 5 places along each bone's line, the
 * rig's space = the bind space, so each inverse bind matrix is the bone's place negated) */
const makeFigure = (bones: BoneDef[] = BONES): RagdollPlanInput => {
  const names = bones.map((b) => b.name);
  const parents = Int16Array.from(bones, (b) => (b.parent ? names.indexOf(b.parent) : -1));
  const restTRS = new Float32Array(bones.length * 10);
  const world: Vec3[] = [];
  bones.forEach((bone, i) => {
    restTRS.set([...bone.at, 0, 0, 0, 1, 1, 1, 1], i * 10);
    const parent = parents[i];
    world.push(
      parent < 0
        ? bone.at
        : [
            world[parent][0] + bone.at[0],
            world[parent][1] + bone.at[1],
            world[parent][2] + bone.at[2],
          ]
    );
  });
  const positions: number[] = [];
  const skinIndex: number[] = [];
  const skinWeight: number[] = [];
  bones.forEach((bone, i) => {
    if (bone.radius === undefined) return;
    const child = bones.findIndex((b) => b.parent === bone.name);
    const to: Vec3 = bone.to ?? bones[child].at;
    const length = Math.hypot(...to);
    const axis: Vec3 = [to[0] / length, to[1] / length, to[2] / length];
    // Two directions square to the line
    const other: Vec3 = Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const a = normalize(crossV(axis, other));
    const b = crossV(axis, a);
    for (let step = 0; step <= 4; step++) {
      const t = (step / 4) * length;
      for (let k = 0; k < 8; k++) {
        const angle = (k / 8) * Math.PI * 2;
        const c = Math.cos(angle) * bone.radius;
        const s = Math.sin(angle) * bone.radius;
        for (let d = 0; d < 3; d++) {
          positions.push(world[i][d] + axis[d] * t + a[d] * c + b[d] * s);
        }
        skinIndex.push(i, 0, 0, 0);
        skinWeight.push(1, 0, 0, 0);
      }
    }
  });
  const inverseBindMatrices = new Float32Array(bones.length * 16);
  world.forEach((p, i) => {
    inverseBindMatrices.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], i * 16);
  });
  return {
    rig: { names, parents, restTRS },
    roles: ROLES,
    meshes: [
      {
        positions,
        skinIndex,
        skinWeight,
        joints: Int16Array.from(bones, (_, i) => i),
        inverseBindMatrices,
      },
    ],
  };
};

const crossV = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const toQuat = (q: { x: number; y: number; z: number; w: number }): Quat => [q.x, q.y, q.z, q.w];

/** A plan on de Leva's own fractions unless asked otherwise, so the shares read exactly */
const planOf = (input: RagdollPlanInput, opts?: Parameters<typeof createRagdollPlan>[1]) => {
  const result = createRagdollPlan(input, { massUniformity: 0, ...opts });
  if (result.error !== undefined) throw new Error(result.error);
  return result.plan;
};

describe('createRagdollPlan', () => {
  test("fits each limb's capsule to its ring joint to joint", () => {
    const plan = planOf(makeFigure());
    const body = (segment: string) => plan.bodies.find((b) => b.segment === segment)!;
    // A ring's half widths are its radius; the span is joint to joint, less the two caps
    expect(body('LEFT_UPPER_LEG').radius).toBeCloseTo(0.08, 6);
    expect(body('LEFT_UPPER_LEG').halfHeight).toBeCloseTo(0.21 - 0.08, 6);
    expect(body('LEFT_LOWER_LEG').radius).toBeCloseTo(0.055, 6);
    expect(body('LEFT_UPPER_ARM').radius).toBeCloseTo(0.05, 6);
    expect(body('LEFT_UPPER_ARM').halfHeight).toBeCloseTo(0.14 - 0.05, 6);
    // The upper leg hangs on its bone's line: its centre halfway down the thigh, unturned
    const poses = getRagdollBodyPoses(plan, getRestWorldMatrices(makeFigure().rig));
    const thigh = plan.bodies.findIndex((b) => b.segment === 'LEFT_UPPER_LEG');
    expect(poses[thigh].position[0]).toBeCloseTo(0.1, 6);
    expect(poses[thigh].position[1]).toBeCloseTo(0.95 - 0.21, 6);
    // Its capsule's y points down the leg
    const along = rotate(poses[thigh].rotation, [0, 1, 0]);
    expect(Math.abs(along[1])).toBeCloseTo(1, 6);
    // The forearm carries the hand and the finger, and its length reaches the finger's tip
    const forearm = body('LEFT_LOWER_ARM');
    expect(forearm.bones).toEqual([
      BONES.findIndex((b) => b.name === 'lowerarm_l'),
      BONES.findIndex((b) => b.name === 'hand_l'),
      BONES.findIndex((b) => b.name === 'finger_l'),
    ]);
    // 0.25 + 0.1 + 0.05
    expect(2 * (forearm.halfHeight + forearm.radius)).toBeCloseTo(0.4, 3);
  });

  test("the T-pose's arms are 90° out from the reference posture, the sides mirrored", () => {
    const input = makeFigure();
    const plan = planOf(input);
    const poses = getRagdollBodyPoses(plan, getRestWorldMatrices(input.rig));
    const angles = (segment: string) => {
      const child = plan.bodies.findIndex((b) => b.segment === segment);
      const joint = plan.joints.find((j) => j.child === child)!;
      return measureRagdollJoint(joint, poses[joint.parent].rotation, poses[child].rotation);
    };
    // Straight out to the left is +90° on `AngZ` (toward the figure's left), to the right -90°: as
    // Rapier reads it plus the centre, 86.9° (the centre turns about two axes, and Rapier reads
    // each quaternion part alone)
    const left = angles('LEFT_UPPER_ARM');
    const right = angles('RIGHT_UPPER_ARM');
    expect(Math.abs(left[2] - 90)).toBeLessThan(4);
    for (let i = 0; i < 3; i++) expect(right[i]).toBeCloseTo(i === 1 ? left[i] : -left[i], 6);
    // Elbows and knees straight, the spine straight: the reference posture, exactly where the
    // centre turns about one axis (a hinge's, the abdomen's); the hip's turns about two, so its
    // straight leg reads within 5°
    for (const segment of ['LEFT_LOWER_LEG', 'LEFT_LOWER_ARM', 'ABDOMEN']) {
      for (const angle of angles(segment)) expect(angle, segment).toBeCloseTo(0, 6);
    }
    for (const angle of angles('LEFT_UPPER_LEG')) expect(Math.abs(angle)).toBeLessThan(5);
  });

  test("a joint's frames put the reference posture at its limits' centre", () => {
    const plan = planOf(makeFigure());
    const poses = getRagdollReferencePoses(plan);
    for (const joint of plan.joints) {
      const def = HUMANOID_RAGDOLL_SEGMENTS[plan.bodies[joint.child].segment].joint!;
      const params = joint.params;
      // The frames' relative rotation there is the centre's inverse
      const f1 = toQuat(params.frame1!);
      const f2 = toQuat(params.frame2!);
      const relative = mulQuat(
        conjugate(mulQuat(poses[joint.parent].rotation, f1)),
        mulQuat(poses[joint.child].rotation, f2)
      );
      if (params.type === 'REVOLUTE') {
        expect(def.type).toBe('REVOLUTE');
        const expected = axisAngle([1, 0, 0], -joint.centre[0]);
        for (let i = 0; i < 4; i++) expect(relative[i]).toBeCloseTo(expected[i], 9);
        // The limits are the range about its centre
        const [min, max] = def.type === 'REVOLUTE' ? def.limits : [0, 0];
        expect(params.limits!.min).toBeCloseTo(min * DEGREES - joint.centre[0], 12);
        expect(params.limits!.max).toBeCloseTo(max * DEGREES - joint.centre[0], 12);
        expect(params.motor).toEqual({ targetVel: 0, damping: 0.5 });
      } else {
        if (def.type !== 'SPHERICAL') throw new Error('a ball joint from a hinge');
        (['AngX', 'AngY', 'AngZ'] as const).forEach((axis, i) => {
          const [min, max] = def.limits[axis];
          expect((min + max) / 2).toBeCloseTo(joint.centre[i] / DEGREES, 9);
          expect(params.limits![axis]!.max - params.limits![axis]!.min).toBeCloseTo(
            (max - min) * DEGREES,
            12
          );
          expect(params.limits![axis]!.max).toBeCloseTo(-params.limits![axis]!.min, 12);
          expect(params.motors![axis]).toEqual({ targetVel: 0, damping: 0.5 });
        });
      }
      expect(params.contactsEnabled).toBe(false);
    }
  });

  test("the revolute joints' axis agrees with their frames", () => {
    const plan = planOf(makeFigure());
    for (const joint of plan.joints) {
      if (joint.params.type !== 'REVOLUTE') continue;
      // frame1's x is the hinge (its centre's turn is about x): the axis in body 1
      const x = rotate(toQuat(joint.params.frame1!), [1, 0, 0]);
      const axis = joint.params.axis;
      expect(x[0]).toBeCloseTo(axis.x, 9);
      expect(x[1]).toBeCloseTo(axis.y, 9);
      expect(x[2]).toBeCloseTo(axis.z, 9);
    }
  });

  test("hands make 16 bodies, the forearm giving its hand's share back", () => {
    const plan = planOf(makeFigure(), { hands: true });
    expect(plan.bodies).toHaveLength(16);
    const forearm = plan.bodies.find((b) => b.segment === 'LEFT_LOWER_ARM')!;
    const hand = plan.bodies.find((b) => b.segment === 'LEFT_HAND')!;
    expect(forearm.mass).toBeCloseTo(0.0162 * 70, 9);
    expect(hand.mass).toBeCloseTo(0.0061 * 70, 9);
    expect(hand.radius).toBeCloseTo(0.03, 6);
    expect(plan.joints).toHaveLength(15);
    const wrist = plan.joints.find((j) => plan.bodies[j.child] === hand)!;
    expect(wrist.params.type).toBe('SPHERICAL');
  });

  test("one spine bone: the chest on the pelvis with the whole spine's range", () => {
    const roles = { ...ROLES };
    delete roles.SPINE_2;
    delete roles.SPINE_3;
    const plan = planOf({ ...makeFigure(), roles });
    expect(plan.bodies.map((b) => b.segment)).not.toContain('ABDOMEN');
    const chest = plan.bodies.findIndex((b) => b.segment === 'CHEST');
    const joint = plan.joints.find((j) => j.child === chest)!;
    expect(plan.bodies[joint.parent].segment).toBe('PELVIS');
    expect(joint.ranges).toEqual({ AngX: [-30, 30], AngY: [-30, 50], AngZ: [-30, 30] });
    // It carries the abdomen's share too
    expect(plan.bodies[chest].mass).toBeCloseTo((0.1596 + 0.1633) * 70, 9);
    expect(plan.totalMass).toBeCloseTo(70, 9);
  });

  test('a rig without a required role has no plan, the roles named', () => {
    const roles = { ...ROLES };
    delete roles.LEFT_LOWER_LEG;
    delete roles.HEAD;
    delete roles.NECK;
    const result = createRagdollPlan({ ...makeFigure(), roles });
    expect(result.plan).toBeUndefined();
    expect(result.error).toContain('NECK or HEAD');
    expect(result.error).toContain('LEFT_LOWER_LEG');
  });

  test('the masses go toward all alike, the total kept', () => {
    const plan = planOf(makeFigure(), { totalMass: 50, massUniformity: 1 });
    for (const body of plan.bodies) expect(body.mass).toBeCloseTo(50 / 14, 9);
    expect(plan.bodies[0].angularDamping).toBe(2);
  });
});
