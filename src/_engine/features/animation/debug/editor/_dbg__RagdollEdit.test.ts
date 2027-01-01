import { expect, test } from 'vitest';
import { getRagdollDefProblems } from '../../ragdoll/RagdollOverrides';
import { createRagdollPlan, type RagdollPlan } from '../../ragdoll/RagdollPlan';
import { HUMANOID_RAGDOLL_SEGMENTS } from '../../ragdoll/RagdollSegments';
import {
  makeRagdollTestFigure,
  RAGDOLL_TEST_BONES,
  RAGDOLL_TEST_ROLES,
} from '../../ragdoll/RagdollTestFigure';
import {
  describeRagdollSegment,
  fitRagdollSegment,
  formatRagdollJoint,
  getBoneRagdollSegment,
  getRagdollSegmentView,
  getSegmentBone,
  getStartedSegment,
  resetRagdollSegment,
  setRagdollJointRange,
  setRagdollMass,
  setRagdollSegmentValue,
} from './_dbg__RagdollEdit';

// p406 Phase 2 section 4: a bone's ragdoll segment, a segment's values, and the rig's `ragdoll`
// edited, on the plan's ring figure

const NAMES = RAGDOLL_TEST_BONES.map(({ name }) => name);
const ROLES = RAGDOLL_TEST_ROLES;
const bone = (name: string) => ({ index: NAMES.indexOf(name), name });
const planOf = (ragdoll?: Parameters<typeof createRagdollPlan>[0]['ragdoll']): RagdollPlan => {
  const result = createRagdollPlan({ ...makeRagdollTestFigure(), ragdoll });
  if (result.error !== undefined) throw new Error(result.error);
  return result.plan;
};
const PLAN = planOf();
const bodyOf = (plan: RagdollPlan, segment: string) =>
  plan.bodies.findIndex((body) => body.segment === segment);

test("a bone's segment: the one it starts, else the body carrying it, a required one first", () => {
  expect(getStartedSegment('spine1', ROLES, NAMES)).toBe('ABDOMEN');
  expect(getStartedSegment('spine3', ROLES, NAMES)).toBe('CHEST');
  expect(getStartedSegment('spine2', ROLES, NAMES)).toBeNull();
  expect(getStartedSegment('hand_l', ROLES, NAMES)).toBe('LEFT_HAND');
  // One spine bone: it starts the chest, not the abdomen
  expect(getStartedSegment('spine1', { HIPS: 'hips', SPINE_1: 'spine1' }, NAMES)).toBe('CHEST');
  // A role whose bone the rig lacks doesn't count: the next candidate's bone starts it
  expect(getStartedSegment('head', { ...ROLES, NECK: 'gone' }, NAMES)).toBe('HEAD');

  // The hand starts its own segment, which is off: the forearm carries it
  expect(getBoneRagdollSegment(bone('hand_l'), ROLES, NAMES, PLAN)).toEqual({
    segment: 'LEFT_HAND',
    body: -1,
    carrier: bodyOf(PLAN, 'LEFT_LOWER_ARM'),
  });
  // A bone inside a segment is its carrier's; the root is none's
  const abdomen = bodyOf(PLAN, 'ABDOMEN');
  expect(getBoneRagdollSegment(bone('spine2'), ROLES, NAMES, PLAN)).toEqual({
    segment: 'ABDOMEN',
    body: abdomen,
    carrier: abdomen,
  });
  expect(getBoneRagdollSegment(bone('root'), ROLES, NAMES, PLAN).segment).toBeNull();
  // Without a plan, only the one it starts
  expect(getBoneRagdollSegment(bone('spine2'), ROLES, NAMES, undefined).segment).toBeNull();
  expect(getSegmentBone('LEFT_FOOT', ROLES, NAMES)).toBe(NAMES.indexOf('foot_l'));
  expect(getSegmentBone('LEFT_FOOT', { HIPS: 'hips' }, NAMES)).toBe(-1);
});

test("a segment's view: its body, its joint, the chest's whole spine without an abdomen", () => {
  const elbow = getRagdollSegmentView('LEFT_LOWER_ARM', undefined, PLAN);
  expect(elbow.body?.segment).toBe('LEFT_LOWER_ARM');
  expect(elbow.jointDef).toEqual(HUMANOID_RAGDOLL_SEGMENTS.LEFT_LOWER_ARM.joint);
  expect(formatRagdollJoint(elbow.jointDef)).toBe('hinge 0° to 145°');
  expect(formatRagdollJoint(getRagdollSegmentView('PELVIS', undefined, PLAN).jointDef)).toBe(
    'none (the root)'
  );
  expect(
    formatRagdollJoint(getRagdollSegmentView('LEFT_UPPER_ARM', undefined, PLAN).jointDef)
  ).toBe('ball: twist ±60°, swing Y -120° to 45°, swing Z -20° to 90°');
  expect(getRagdollSegmentView('CHEST', undefined, PLAN).isWholeSpine).toBe(false);

  const ragdoll = { segments: { ABDOMEN: { enabled: false } } };
  const chest = getRagdollSegmentView('CHEST', ragdoll, planOf(ragdoll));
  expect(chest.isWholeSpine).toBe(true);
  expect(chest.jointDef).toEqual(HUMANOID_RAGDOLL_SEGMENTS.CHEST.jointOnLastParent);
  // An override over the default shows in the view
  const bent = { segments: { LEFT_LOWER_ARM: { joint: { hinge: [5, 120] as const } } } };
  expect(getRagdollSegmentView('LEFT_LOWER_ARM', bent, planOf(bent)).jointDef).toMatchObject({
    limits: [5, 120],
  });
});

test("a segment's values set: a default left out, the segments' and keys' order, emptied away", () => {
  // The hand on; off again is its default, so the ragdoll is gone
  const on = setRagdollSegmentValue(undefined, 'LEFT_HAND', 'enabled', true);
  expect(on).toEqual({ segments: { LEFT_HAND: { enabled: true } } });
  expect(setRagdollSegmentValue(on, 'LEFT_HAND', 'enabled', false)).toBeUndefined();

  // The table's order of segments, the schema's of keys, whatever order they were set in
  let ragdoll = setRagdollSegmentValue(undefined, 'HEAD', 'radius', 0.11);
  ragdoll = setRagdollSegmentValue(ragdoll, 'PELVIS', 'massPercent', 12);
  ragdoll = setRagdollSegmentValue(ragdoll, 'HEAD', 'capsule', 'ACROSS');
  ragdoll = setRagdollMass(ragdoll, 80);
  expect(JSON.stringify(ragdoll)).toBe(
    '{"totalMass":80,"segments":{"PELVIS":{"massPercent":12},"HEAD":{"capsule":"ACROSS","radius":0.11}}}'
  );
  // Each default takes its key out: the capsule, the share, an offset of 0, the mass
  ragdoll = setRagdollSegmentValue(ragdoll, 'HEAD', 'capsule', 'ALONG');
  ragdoll = setRagdollSegmentValue(ragdoll, 'PELVIS', 'massPercent', 11.17);
  ragdoll = setRagdollSegmentValue(ragdoll, 'HEAD', 'offset', { x: 0, y: 0, z: 0 });
  ragdoll = setRagdollMass(ragdoll, 70);
  expect(ragdoll).toEqual({ segments: { HEAD: { radius: 0.11 } } });

  // Fit again: the size and the move out, the rest kept; a reset: all of it
  ragdoll = setRagdollSegmentValue(ragdoll, 'HEAD', 'offset', { x: 0, y: 0.02, z: 0 });
  ragdoll = setRagdollSegmentValue(ragdoll, 'HEAD', 'massPercent', 7);
  expect(fitRagdollSegment(ragdoll, 'HEAD')).toEqual({ segments: { HEAD: { massPercent: 7 } } });
  expect(resetRagdollSegment(ragdoll, 'HEAD')).toBeUndefined();
  expect(resetRagdollSegment(setRagdollMass(ragdoll, 60), 'HEAD')).toEqual({ totalMass: 60 });
});

test("a joint's range set: rounded, its default left out, the chest's by the joint it has", () => {
  let ragdoll = setRagdollJointRange(undefined, 'LEFT_LOWER_ARM', 'hinge', [4.6, 120.2]);
  expect(ragdoll).toEqual({ segments: { LEFT_LOWER_ARM: { joint: { hinge: [5, 120] } } } });
  ragdoll = setRagdollJointRange(ragdoll, 'LEFT_UPPER_ARM', 'AngZ', [-10, 80]);
  ragdoll = setRagdollJointRange(ragdoll, 'LEFT_UPPER_ARM', 'AngX', [-50, 50]);
  // The axes in the schema's order
  expect(Object.keys(ragdoll!.segments!.LEFT_UPPER_ARM!.joint!)).toEqual(['AngX', 'AngZ']);
  // Back to its default: the axis, then the joint and the segment go
  ragdoll = setRagdollJointRange(ragdoll, 'LEFT_LOWER_ARM', 'hinge', [0, 145]);
  expect(ragdoll!.segments!.LEFT_LOWER_ARM).toBeUndefined();
  ragdoll = setRagdollJointRange(ragdoll, 'LEFT_UPPER_ARM', 'AngX', undefined);
  expect(ragdoll).toEqual({ segments: { LEFT_UPPER_ARM: { joint: { AngZ: [-10, 80] } } } });

  // The chest on the abdomen: the half spine's range is its default; on the pelvis, the whole's
  expect(setRagdollJointRange(undefined, 'CHEST', 'AngY', [-15, 25])).toBeUndefined();
  expect(setRagdollJointRange(undefined, 'CHEST', 'AngY', [-15, 25], true)).toEqual({
    segments: { CHEST: { joint: { AngY: [-15, 25] } } },
  });
  expect(setRagdollJointRange(undefined, 'CHEST', 'AngY', [-30, 50], true)).toBeUndefined();
});

test('what the edits write, the gather passes and the plan makes', () => {
  let ragdoll = setRagdollSegmentValue(undefined, 'LEFT_HAND', 'enabled', true);
  ragdoll = setRagdollSegmentValue(ragdoll, 'HEAD', 'radius', 0.15);
  ragdoll = setRagdollJointRange(ragdoll, 'LEFT_LOWER_LEG', 'hinge', [2, 130]);
  ragdoll = setRagdollMass(ragdoll, 85);
  expect(getRagdollDefProblems(ragdoll!, ROLES)).toEqual([]);
  const plan = planOf(ragdoll);
  expect(plan.bodies.map(({ segment }) => segment)).toContain('LEFT_HAND');
  expect(plan.bodies[bodyOf(plan, 'HEAD')].radius).toBe(0.15);
  expect(plan.totalMass).toBeCloseTo(85, 9);
  const knee = plan.joints.find(({ child }) => child === bodyOf(plan, 'LEFT_LOWER_LEG'))!;
  expect(knee.ranges).toEqual([2, 130]);
});

test('a segment described: its body, off in its carrier, no bone, no plan', () => {
  const rig = { roles: ROLES, boneNames: NAMES };
  const elbow = describeRagdollSegment(
    getRagdollSegmentView('LEFT_LOWER_ARM', undefined, PLAN),
    PLAN,
    rig
  );
  expect(elbow).toMatch(
    /^\d+\.\d\d kg, a capsule 4\.0 cm × \d+\.\d cm \(radius × half height\) along its bones, fitted to 120 vertices\ncarries lowerarm_l, hand_l, finger_l$/
  );
  const sized = { segments: { LEFT_LOWER_ARM: { radius: 0.05 } } };
  expect(
    describeRagdollSegment(getRagdollSegmentView('LEFT_LOWER_ARM', sized, PLAN), PLAN, rig)
  ).toContain("along its bones, the rig's size");
  expect(
    describeRagdollSegment(getRagdollSegmentView('LEFT_HAND', undefined, PLAN), PLAN, rig)
  ).toBe('Off: its bones in LEFT_LOWER_ARM');
  /** A plan of the figure on other roles, and its rig */
  const onRoles = (roles: typeof ROLES) => {
    const result = createRagdollPlan({ ...makeRagdollTestFigure(), roles });
    if (result.error !== undefined) throw new Error(result.error);
    return { plan: result.plan, rig: { roles, boneNames: NAMES } };
  };
  const noFoot = onRoles({ ...ROLES, LEFT_FOOT: undefined });
  expect(
    describeRagdollSegment(
      getRagdollSegmentView('LEFT_FOOT', undefined, noFoot.plan),
      noFoot.plan,
      noFoot.rig
    )
  ).toBe('Not in the plan: the rig has no LEFT_FOOT');
  // One spine bone: the abdomen's bone is the chest's
  const oneSpine = onRoles({ ...ROLES, SPINE_2: undefined, SPINE_3: undefined });
  expect(
    describeRagdollSegment(
      getRagdollSegmentView('ABDOMEN', undefined, oneSpine.plan),
      oneSpine.plan,
      oneSpine.rig
    )
  ).toBe('Not in the plan: its bone spine1 starts CHEST');
  expect(
    describeRagdollSegment(
      getRagdollSegmentView('HEAD', undefined, undefined),
      undefined,
      rig,
      'it lacks HEAD'
    )
  ).toBe('No plan: it lacks HEAD');
});
