// The Physics API's enums that mirror Rapier's, converted in one place. Their members have Rapier's
// names and numbers (EngineRapier.test.ts checks each pair against the installed Rapier), so a
// conversion is a cast through the number.

import type Rapier from '@dimforge/rapier3d-compat';
import type { RigidBodyType, ShapeType as RapierShapeType } from '@dimforge/rapier3d-compat';
import type { RigidBodyTypeAPI } from '../../types/PhysicsBodyTypes';
import type { ShapeType } from '../../types/PhysicsColliderTypes';
import type { JointAngularAxis, JointMotorModel } from '../../types/PhysicsJointTypes';

type RawImpulseJointSet = Rapier.World['impulseJoints']['raw'];
type RawJointAxis = Parameters<RawImpulseJointSet['jointSetLimits']>[1];
type RawMotorModel = Parameters<RawImpulseJointSet['jointConfigureMotorModel']>[2];

/**
 * The API's body type as Rapier's.
 * @internal
 */
export const toRapierBodyType = (type: RigidBodyTypeAPI) => type as number as RigidBodyType;

/**
 * Rapier's body type as the API's.
 * @internal
 */
export const fromRapierBodyType = (type: RigidBodyType) => type as number as RigidBodyTypeAPI;

/**
 * Rapier's shape type as the API's.
 * @internal
 */
export const fromRapierShapeType = (type: RapierShapeType) => type as number as ShapeType;

// p406 Phase 1: the joint axes and motor models by Rapier's numbers (its JointAxis and MotorModel)
const RAW_JOINT_AXES: Record<JointAngularAxis, number> = { AngX: 3, AngY: 4, AngZ: 5 };
const RAW_MOTOR_MODELS: Record<JointMotorModel, number> = {
  ACCELERATION_BASED: 0,
  FORCE_BASED: 1,
};

/**
 * An angular axis as Rapier's raw joint set takes it (`JointAxis`: `AngX` 3, `AngY` 4, `AngZ` 5).
 * @internal
 */
export const toRawJointAxis = (axis: JointAngularAxis) =>
  RAW_JOINT_AXES[axis] as number as RawJointAxis;

/**
 * A motor model as Rapier takes it (`MotorModel`: `AccelerationBased` 0, `ForceBased` 1), for the
 * raw set's per-axis calls and a unit joint's.
 * @internal
 */
export const toRawMotorModel = (model: JointMotorModel) =>
  RAW_MOTOR_MODELS[model] as number as RawMotorModel;
