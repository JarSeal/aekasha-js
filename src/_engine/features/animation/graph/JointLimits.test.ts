import { describe, expect, it } from 'vitest';
import { GRAPH_TEST_HUMANOID, HUMANOID, HUMANOID_ROLES } from './AnimGraphTestRig';
import {
  HUMANOID_JOINT_LIMITS,
  createRigJointLimits,
  resolveRigJointLimits,
  writeBoneLengthAxis,
  writeRigForwardIn,
  type JointLimitRig,
} from './JointLimits';
import {
  JOINT_KIND,
  JOINT_LIMIT,
  JOINT_LIMIT_FLOATS,
  applyHingeLimit,
  applySwingTwistLimit,
} from './PoseIK';
import type { BoneRoleMap } from './AnimGraphTypes';

// p401 Phase 2: the rig's joint limits (the defaults, a rig's own over them, the twist axis from
// the rest pose) into the solvers' records. How the defaults hold the toolkit's clips:
// devTools/animation/jointLimitsReport.ts.

const RIG = GRAPH_TEST_HUMANOID.rig;
/** The default thigh's swing about its x and z, degrees */
const THIGH_SWING = HUMANOID_JOINT_LIMITS.LEFT_UPPER_LEG!.swing as readonly [number, number];
const DEGREES = Math.PI / 180;

/** A rig of named bones: `[name, parent, translation, rotation?, scale?]` each */
const makeRig = (
  bones: [string, number, [number, number, number], [number, number, number, number]?, number?][]
): JointLimitRig => ({
  names: bones.map(([name]) => name),
  parents: Int16Array.from(bones, ([, parent]) => parent),
  restTRS: Float32Array.from(
    bones.flatMap(([, , t, q = [0, 0, 0, 1], s = 1]) => [...t, ...q, s, s, s])
  ),
});

/** A quarter turn about an axis, as a quaternion */
const quarter = (x: number, y: number, z: number): [number, number, number, number] => [
  x * Math.SQRT1_2,
  y * Math.SQRT1_2,
  z * Math.SQRT1_2,
  Math.SQRT1_2,
];

/** A bone's length axis */
const lengthOf = (rig: JointLimitRig, roles: BoneRoleMap | undefined, bone: number) =>
  writeBoneLengthAxis(rig, roles, bone, [0, 0, 0]).map((v) => Math.round(v * 1e6) / 1e6 + 0);

/** A turn of `degrees` about a unit axis, as a quaternion in a `Float64Array` */
const turn = (degrees: number, [x, y, z]: [number, number, number]) => {
  const h = (degrees * DEGREES) / 2;
  return Float64Array.of(x * Math.sin(h), y * Math.sin(h), z * Math.sin(h), Math.cos(h));
};

/** The angle of a unit quaternion, degrees */
const angleOf = (q: Float64Array) => (2 * Math.acos(Math.min(1, Math.abs(q[3])))) / DEGREES;

describe('resolveRigJointLimits', () => {
  it('gives each role the rig maps its default, the hips and root none', () => {
    const resolved = resolveRigJointLimits(RIG, HUMANOID_ROLES, undefined);
    expect(resolved[HUMANOID.lowerL]).toEqual({
      limit: HUMANOID_JOINT_LIMITS.LEFT_LOWER_LEG,
      key: 'LEFT_LOWER_LEG',
      isDefault: true,
    });
    expect(resolved[HUMANOID.spine1]?.limit).toBe(HUMANOID_JOINT_LIMITS.SPINE_1);
    expect(resolved[HUMANOID.hips]).toBeUndefined();
    expect(resolved[HUMANOID.root]).toBeUndefined();
    // No roles: no defaults
    expect(resolveRigJointLimits(RIG, undefined, undefined).every((r) => !r)).toBe(true);
  });

  it('puts the rig’s own over the defaults, by role or bone name; an empty one frees a joint', () => {
    const knee = { hinge: 'X', twist: [0, 120] } as const;
    const resolved = resolveRigJointLimits(RIG, HUMANOID_ROLES, {
      LEFT_LOWER_LEG: knee,
      lowerR: { hinge: 'X', twist: [0, 100] },
      SPINE_1: {},
      hips: { swing: 20 },
      // Neither a bone nor a role the rig maps: skipped
      tail: { swing: 10 },
      HEAD: { swing: 10 },
    });
    expect(resolved[HUMANOID.lowerL]).toEqual({
      limit: knee,
      key: 'LEFT_LOWER_LEG',
      isDefault: false,
    });
    expect(resolved[HUMANOID.lowerR]).toMatchObject({ key: 'lowerR', isDefault: false });
    expect(resolved[HUMANOID.spine1]).toEqual({ limit: {}, key: 'SPINE_1', isDefault: false });
    expect(resolved[HUMANOID.hips]).toMatchObject({ limit: { swing: 20 }, key: 'hips' });
    // The nine roles the humanoid maps, and the hips
    expect(resolved.filter(Boolean)).toHaveLength(10);
  });

  it('takes other defaults', () => {
    const resolved = resolveRigJointLimits(RIG, HUMANOID_ROLES, undefined, { HIPS: { swing: 5 } });
    expect(resolved.filter(Boolean)).toEqual([
      { limit: { swing: 5 }, key: 'HIPS', isDefault: true },
    ]);
  });
});

describe('writeBoneLengthAxis', () => {
  it('points a role’s bone at its next role’s, past a missing one', () => {
    expect(lengthOf(RIG, HUMANOID_ROLES, HUMANOID.hips)).toEqual([0, 1, 0]);
    expect(lengthOf(RIG, HUMANOID_ROLES, HUMANOID.upperL)).toEqual([0, -1, 0]);
    expect(lengthOf(RIG, HUMANOID_ROLES, HUMANOID.lowerL)).toEqual([0, -1, 0]);
    // A foot without toes, a chest without a neck: no child, the line from the parent
    expect(lengthOf(RIG, HUMANOID_ROLES, HUMANOID.footL)).toEqual([0, -1, 0]);
    expect(lengthOf(RIG, HUMANOID_ROLES, HUMANOID.chest)).toEqual([0, 1, 0]);
  });

  it('measures the next role’s bone through a turned and scaled twist bone between', () => {
    const rig = makeRig([
      ['upper', -1, [0, 0, 0]],
      ['twist', 0, [0, 0.1, 0], quarter(0, 1, 0), 2],
      ['lower', 1, [0, 0.1, 0.05]],
    ]);
    const roles: BoneRoleMap = {
      LEFT_UPPER_ARM: 'upper',
      LEFT_UPPER_ARM_TWIST: 'twist',
      LEFT_LOWER_ARM: 'lower',
    };
    // twist's translation + its turn of its scale × lower's: (0, 0.1, 0) + (0.1, 0.2, 0)
    const [x, y, z] = lengthOf(rig, roles, 0);
    expect(x).toBeCloseTo(0.1 / Math.hypot(0.1, 0.3), 6);
    expect(y).toBeCloseTo(0.3 / Math.hypot(0.1, 0.3), 6);
    expect(z).toBe(0);
  });

  it('continues the line from the parent for a role ending a chain, whatever its children', () => {
    // The head's child (an eye) is forward of it: the head still points up its neck's line
    const rig = makeRig([
      ['neck', -1, [0, 0, 0]],
      ['head', 0, [0, 0.1, 0], quarter(1, 0, 0)],
      ['eye', 1, [0.03, 0.05, 0.1]],
    ]);
    const roles: BoneRoleMap = { NECK: 'neck', HEAD: 'head' };
    // (0, 0.1, 0) in the head's frame, turned back a quarter about x: (0, 0, -1)
    expect(lengthOf(rig, roles, 1)).toEqual([0, 0, -1]);
    // Without roles, its child's direction
    const [x, y, z] = lengthOf(rig, undefined, 1);
    expect([x, y, z].map((v) => v * Math.hypot(0.03, 0.05, 0.1))).toEqual([
      expect.closeTo(0.03, 6),
      expect.closeTo(0.05, 6),
      expect.closeTo(0.1, 6),
    ]);
  });

  // p403
  it('points an eye along the rig’s forward at rest, whatever its parent and roll', () => {
    // MPFB's: an eye under a face helper, its own +y forward and its roll turned
    const rig = makeRig([
      ['head', -1, [0, 1.6, 0], quarter(1, 0, 0)],
      ['helper', 0, [0.03, 0.02, 0.05], quarter(0, 1, 0)],
      ['eye.L', 1, [0, 0.01, 0], quarter(0, 0, 1)],
    ]);
    const roles: BoneRoleMap = { HEAD: 'head', LEFT_EYE: 'eye.L' };
    // +z of the root in the eye's frame: the three quarter turns' inverses in turn
    const forward = writeRigForwardIn(rig, 2, [0, 0, 0]);
    expect(lengthOf(rig, roles, 2)).toEqual(forward.map((v) => Math.round(v * 1e6) / 1e6 + 0));
    // Taken back into the root's space by the rotations, it's +z
    const back = [...forward] as [number, number, number];
    for (const bone of [2, 1, 0]) {
      const [x, y, z, w] = rig.restTRS.slice(bone * 10 + 3, bone * 10 + 7);
      const [vx, vy, vz] = back;
      const cx = y * vz - z * vy + w * vx;
      const cy = z * vx - x * vz + w * vy;
      const cz = x * vy - y * vx + w * vz;
      back[0] = vx + 2 * (y * cz - z * cy);
      back[1] = vy + 2 * (z * cx - x * cz);
      back[2] = vz + 2 * (x * cy - y * cx);
    }
    expect(back.map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([0, 0, 1]);
    // Without the eye role, the line from its parent: (0, 0.01, 0) turned back a quarter about z
    expect(lengthOf(rig, { HEAD: 'head' }, 2)).toEqual([1, 0, 0]);
    // The defaults: a cone 30° up and down, 35° aside, no roll
    expect(HUMANOID_JOINT_LIMITS.LEFT_EYE).toEqual({ swing: [30, 35], twist: [-5, 5] });
    expect(HUMANOID_JOINT_LIMITS.RIGHT_EYE).toEqual(HUMANOID_JOINT_LIMITS.LEFT_EYE);
    expect(HUMANOID_JOINT_LIMITS.JAW).toBeUndefined();
  });

  it('takes a bone without roles to its child, its children’s mean, its parent’s line, else +y', () => {
    const rig = makeRig([
      ['base', -1, [0, 0, 0]],
      ['arm', 0, [2, 0, 0], quarter(0, 0, 1)],
      ['claw', 1, [0, 0, 3]],
      ['fingerL', 2, [0.1, 1, 0]],
      ['fingerR', 2, [-0.1, 1, 0]],
      ['alone', -1, [0, 0, 0]],
    ]);
    expect(lengthOf(rig, undefined, 0)).toEqual([1, 0, 0]);
    expect(lengthOf(rig, undefined, 1)).toEqual([0, 0, 1]);
    expect(lengthOf(rig, undefined, 2)).toEqual([0, 1, 0]);
    // A finger: its translation from the claw, in its own frame
    const [x, y] = lengthOf(rig, undefined, 3);
    expect(x).toBeCloseTo(0.1 / Math.hypot(0.1, 1), 6);
    expect(y).toBeCloseTo(1 / Math.hypot(0.1, 1), 6);
    // The arm with no child: its parent's line, (2, 0, 0) turned back a quarter about z
    const childless = makeRig([
      ['base', -1, [0, 0, 0]],
      ['arm', 0, [2, 0, 0], quarter(0, 0, 1)],
    ]);
    expect(lengthOf(childless, undefined, 1)).toEqual([0, -1, 0]);
    expect(lengthOf(rig, undefined, 5)).toEqual([0, 1, 0]);
  });
});

describe('createRigJointLimits', () => {
  const limits = createRigJointLimits(RIG, HUMANOID_ROLES, {
    lowerR: {},
    SPINE_2: { twist: [-10, 30] },
  });
  const at = (bone: number) => bone * JOINT_LIMIT_FLOATS;

  it('writes a record a bone: hinges, swing-twist joints on their length, free ones', () => {
    expect(limits).toHaveLength(RIG.names.length * JOINT_LIMIT_FLOATS);
    const knee = at(HUMANOID.lowerL);
    expect(limits[knee + JOINT_LIMIT.KIND]).toBe(JOINT_KIND.HINGE);
    expect([...limits.subarray(knee + JOINT_LIMIT.AXIS_X, knee + JOINT_LIMIT.AXIS_Z + 1)]).toEqual([
      1, 0, 0,
    ]);
    expect(limits[knee + JOINT_LIMIT.TWIST_MIN]).toBeCloseTo(-10 * DEGREES, 12);
    expect(limits[knee + JOINT_LIMIT.TWIST_MAX]).toBeCloseTo(160 * DEGREES, 12);
    // The thigh's twist axis its length (down), its swing about x and about the other
    const hip = at(HUMANOID.upperL);
    expect(limits[hip + JOINT_LIMIT.KIND]).toBe(JOINT_KIND.SWING_TWIST);
    expect(limits[hip + JOINT_LIMIT.AXIS_Y]).toBe(-1);
    expect(limits[hip + JOINT_LIMIT.SWING_AXIS_X]).toBe(1);
    expect(limits[hip + JOINT_LIMIT.SWING_1]).toBeCloseTo(THIGH_SWING[0] * DEGREES, 12);
    expect(limits[hip + JOINT_LIMIT.SWING_2]).toBeCloseTo(THIGH_SWING[1] * DEGREES, 12);
    // A twist alone: any swing
    expect(limits[at(HUMANOID.spine2) + JOINT_LIMIT.SWING_1]).toBeCloseTo(Math.PI, 12);
    expect(limits[at(HUMANOID.spine2) + JOINT_LIMIT.TWIST_MAX]).toBeCloseTo(30 * DEGREES, 12);
    // Freed, and never given one
    expect(limits[at(HUMANOID.lowerR) + JOINT_LIMIT.KIND]).toBe(JOINT_KIND.FREE);
    expect(limits[at(HUMANOID.hips) + JOINT_LIMIT.KIND]).toBe(JOINT_KIND.FREE);
  });

  it('limits a pose as the solvers will: a knee past its bend, a thigh past its swing and twist', () => {
    const knee = turn(175, [1, 0, 0]);
    expect(
      applyHingeLimit(knee, 0, RIG.restTRS, HUMANOID.lowerL, limits, at(HUMANOID.lowerL))
    ).toBe(true);
    expect(angleOf(knee)).toBeCloseTo(160, 6);
    const thigh = turn(150, [1, 0, 0]);
    applySwingTwistLimit(thigh, 0, RIG.restTRS, HUMANOID.upperL, limits, at(HUMANOID.upperL));
    expect(angleOf(thigh)).toBeCloseTo(THIGH_SWING[0], 6);
    // A twist about its length (down)
    const twisted = turn(60, [0, -1, 0]);
    applySwingTwistLimit(twisted, 0, RIG.restTRS, HUMANOID.upperL, limits, at(HUMANOID.upperL));
    expect(angleOf(twisted)).toBeCloseTo(45, 6);
    // Inside: left alone
    const inside = turn(40, [1, 0, 0]);
    expect(
      applySwingTwistLimit(inside, 0, RIG.restTRS, HUMANOID.upperL, limits, at(HUMANOID.upperL))
    ).toBe(false);
  });
});
