// A ragdoll plan's bodies posed and its joints measured (p406 Phase 2): the bodies at a pose's
// bones, the reference posture built from the anchors, a joint's angles as Rapier's limits read
// them. For the tests, the sweep and the debugger's draw; import-free but for the rig maths.
import type { PhysRotation } from '../../physics/types/PhysicsCommonTypes';
import { computeRigWorldMatrices, decomposeRigidMatrix } from '../RigMatrices';
import { add, conjugate, mulQuat, rotate, sub, type Quat, type Vec3 } from './RagdollMath';
import type { RagdollJointPlan, RagdollPlan, RagdollPlanInput } from './RagdollPlan';

const TRS_FLOATS = 10;
const MATRIX_FLOATS = 16;
const DEGREES = Math.PI / 180;

/**
 * A body's pose in the rig's space: its position and its rotation.
 * @internal
 */
export type RagdollBodyPose = { position: Vec3; rotation: Quat };

/**
 * Each body's pose for the rig's bones' world matrices (16 floats a bone, the rig's space): its
 * bone's matrix without its scale × its offset.
 * @internal
 */
export const getRagdollBodyPoses = (
  plan: RagdollPlan,
  worldMatrices: ArrayLike<number>
): RagdollBodyPose[] => {
  const rigid = new Float64Array(7);
  return plan.bodies.map((body) => {
    decomposeRigidMatrix(worldMatrices, body.bone * MATRIX_FLOATS, rigid);
    const rotation: Quat = [rigid[3], rigid[4], rigid[5], rigid[6]];
    const { position: p, rotation: r } = body.offset;
    return {
      position: add([rigid[0], rigid[1], rigid[2]], rotate(rotation, [p.x, p.y, p.z])),
      rotation: mulQuat(rotation, [r.x, r.y, r.z, r.w]),
    };
  });
};

/**
 * Each body's pose in the reference posture (its rotation the plan's `reference`, each child placed
 * by its joint's anchors on its parent), the pelvis at `pelvis`: the figure standing with its arms
 * down.
 * @internal
 */
export const getRagdollReferencePoses = (
  plan: RagdollPlan,
  pelvis: Readonly<Vec3> = [0, 0, 0]
): RagdollBodyPose[] => {
  const poses: RagdollBodyPose[] = [];
  plan.bodies.forEach((body, b) => {
    const rotation: Quat = [body.reference.x, body.reference.y, body.reference.z, body.reference.w];
    if (body.parent < 0) {
      poses.push({ position: [...pelvis], rotation });
      return;
    }
    const joint = plan.joints.find((j) => j.child === b)!;
    const parent = poses[body.parent];
    const a1 = joint.params.anchor1;
    const a2 = joint.params.anchor2;
    const point = add(parent.position, rotate(parent.rotation, [a1.x, a1.y, a1.z]));
    poses.push({ position: sub(point, rotate(rotation, [a2.x, a2.y, a2.z])), rotation });
  });
  return poses;
};

/**
 * A joint's angles in degrees for its bodies' rotations, as Rapier's limits read them (the joint
 * frames' relative rotation, each axis `2 asin` of its quaternion part) plus its centre: a ball
 * joint's `[AngX, AngY, AngZ]`, a hinge's `[angle, 0, 0]`. Inside `ranges` is inside its limits
 * exactly; as the anatomical angle it's exact for a hinge and about one axis, a few degrees off
 * when a centre turns about several (a T-pose's arm, 90° out: 86.9°).
 * @internal
 */
export const measureRagdollJoint = (
  joint: RagdollJointPlan,
  parentRotation: Readonly<Quat>,
  childRotation: Readonly<Quat>
): [number, number, number] => {
  const { frame1: f1, frame2: f2 } = joint.params as {
    frame1: PhysRotation;
    frame2: PhysRotation;
  };
  const world1 = mulQuat(parentRotation, [f1.x, f1.y, f1.z, f1.w]);
  const world2 = mulQuat(childRotation, [f2.x, f2.y, f2.z, f2.w]);
  let r = mulQuat(conjugate(world1), world2);
  if (r[3] < 0) r = [-r[0], -r[1], -r[2], -r[3]];
  const angle = (part: number) => 2 * Math.asin(Math.max(-1, Math.min(1, part)));
  if (joint.params.type === 'REVOLUTE') {
    return [(angle(r[0]) + joint.centre[0]) / DEGREES, 0, 0];
  }
  return [
    (angle(r[0]) + joint.centre[0]) / DEGREES,
    (angle(r[1]) + joint.centre[1]) / DEGREES,
    (angle(r[2]) + joint.centre[2]) / DEGREES,
  ];
};

/**
 * The rig's bones' world matrices at its rest pose (16 floats a bone, the rig's space).
 * @internal
 */
export const getRestWorldMatrices = (rig: RagdollPlanInput['rig']) => {
  const out = new Float32Array((rig.restTRS.length / TRS_FLOATS) * MATRIX_FLOATS);
  computeRigWorldMatrices(rig.parents, rig.restTRS, out);
  return out;
};
