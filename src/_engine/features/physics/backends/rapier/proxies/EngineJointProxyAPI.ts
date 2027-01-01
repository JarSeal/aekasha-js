// The Rapier backend's impulse joint API object.

import type Rapier from '@dimforge/rapier3d-compat';
import type {
  JointAngularAxis,
  JointAPI,
  JointLimits,
  JointMotorModel,
  JointParams,
} from '../../../types/PhysicsJointTypes';
import type { PhysVector } from '../../../types/PhysicsCommonTypes';
import { existsOrThrow } from '../../../../../utils/Assert';
import { assertAxisJoint, assertUnitJoint } from '../../../PhysicsJointKinds';
import { toRawJointAxis, toRawMotorModel } from '../RapierEnums';
import { backend, getJoint } from '../RapierState';

/**
 * An impulse joint as a {@link JointAPI} on its Rapier joint, knowing its type from its params
 * (the limits' and motors' methods check it). Its async forms run their `*Sync` twins.
 * @internal
 */
export class EngineJointProxyAPI implements JointAPI {
  private joint: Rapier.ImpulseJoint;
  uData: Record<string, unknown> = {};

  isBeingDeleted: boolean = false;

  /** The proxy of a joint createJoint just made (its Rapier joint found by `id`). */
  constructor(
    /** The joint's running id. */
    public id: number,
    private _type: JointParams['type'],
    private _body1Id: number,
    private _body2Id: number,
    userData?: Record<string, unknown>
  ) {
    if (userData) this.uData = userData;
    this.joint = existsOrThrow(
      getJoint(id),
      `Could not find joint in the engineAPI with id: ${id}`
    );
  }

  // p500
  /**
   * Points the proxy at its copy in a restored world.
   * @internal
   */
  _rebind(joint: Rapier.ImpulseJoint) {
    this.joint = joint;
  }

  /** REVOLUTE / PRISMATIC only (Rapier's UnitImpulseJoint). Throws for every other joint type. */
  private asUnitJoint(): Rapier.UnitImpulseJoint {
    assertUnitJoint(this._type, this.id);
    return this.joint as Rapier.UnitImpulseJoint;
  }

  /** SPHERICAL / GENERIC only: the joint's handle in the raw set, whose calls take an axis (Rapier
   * JS types a spherical joint as a plain ImpulseJoint). Throws for every other joint type. */
  private axisHandle(): number {
    assertAxisJoint(this._type, this.id);
    return this.joint.handle;
  }

  // --- Metadata ---
  getUserDataSync() {
    return this.uData;
  }
  async getUserData() {
    return this.getUserDataSync();
  }
  setUserData(userData: Record<string, unknown>, addToExisting?: boolean) {
    this.uData = addToExisting ? { ...this.uData, ...userData } : userData;
  }

  isValidSync() {
    return this.joint.isValid();
  }
  async isValid() {
    return this.isValidSync();
  }

  body1IdSync(): number {
    return this._body1Id;
  }
  async body1Id() {
    return this.body1IdSync();
  }
  body2IdSync(): number {
    return this._body2Id;
  }
  async body2Id() {
    return this.body2IdSync();
  }

  anchor1Sync(): PhysVector {
    const a = this.joint.anchor1();
    return { x: a.x, y: a.y, z: a.z };
  }
  async anchor1() {
    return this.anchor1Sync();
  }
  anchor2Sync(): PhysVector {
    const a = this.joint.anchor2();
    return { x: a.x, y: a.y, z: a.z };
  }
  async anchor2() {
    return this.anchor2Sync();
  }

  contactsEnabledSync() {
    return this.joint.contactsEnabled();
  }
  async contactsEnabled() {
    return this.contactsEnabledSync();
  }
  setContactsEnabled(enabled: boolean) {
    this.joint.setContactsEnabled(enabled);
  }

  // --- Revolute/Prismatic only ---
  limitsEnabledSync() {
    return this.asUnitJoint().limitsEnabled();
  }
  async limitsEnabled() {
    return this.limitsEnabledSync();
  }
  setLimits(min: number, max: number) {
    this.asUnitJoint().setLimits(min, max);
  }
  configureMotorModel(model: JointMotorModel) {
    this.asUnitJoint().configureMotorModel(toRawMotorModel(model) as number);
  }
  configureMotorVelocity(targetVel: number, factor: number) {
    this.asUnitJoint().configureMotorVelocity(targetVel, factor);
  }
  configureMotorPosition(targetPos: number, stiffness: number, damping: number) {
    this.asUnitJoint().configureMotorPosition(targetPos, stiffness, damping);
  }
  configureMotor(targetPos: number, targetVel: number, stiffness: number, damping: number) {
    this.asUnitJoint().configureMotor(targetPos, targetVel, stiffness, damping);
  }

  // --- SPHERICAL / GENERIC only, per angular axis ---
  axisLimitsSync(axis: JointAngularAxis): JointLimits | null {
    const handle = this.axisHandle();
    const raw = backend.world.impulseJoints.raw;
    const rawAxis = toRawJointAxis(axis);
    if (!raw.jointLimitsEnabled(handle, rawAxis)) return null;
    return { min: raw.jointLimitsMin(handle, rawAxis), max: raw.jointLimitsMax(handle, rawAxis) };
  }
  async axisLimits(axis: JointAngularAxis) {
    return this.axisLimitsSync(axis);
  }
  setAxisLimits(axis: JointAngularAxis, min: number, max: number) {
    backend.world.impulseJoints.raw.jointSetLimits(
      this.axisHandle(),
      toRawJointAxis(axis),
      min,
      max
    );
  }
  configureAxisMotorModel(axis: JointAngularAxis, model: JointMotorModel) {
    backend.world.impulseJoints.raw.jointConfigureMotorModel(
      this.axisHandle(),
      toRawJointAxis(axis),
      toRawMotorModel(model)
    );
  }
  configureAxisMotorVelocity(axis: JointAngularAxis, targetVel: number, factor: number) {
    backend.world.impulseJoints.raw.jointConfigureMotorVelocity(
      this.axisHandle(),
      toRawJointAxis(axis),
      targetVel,
      factor
    );
  }
  configureAxisMotorPosition(
    axis: JointAngularAxis,
    targetPos: number,
    stiffness: number,
    damping: number
  ) {
    backend.world.impulseJoints.raw.jointConfigureMotorPosition(
      this.axisHandle(),
      toRawJointAxis(axis),
      targetPos,
      stiffness,
      damping
    );
  }
  configureAxisMotor(
    axis: JointAngularAxis,
    targetPos: number,
    targetVel: number,
    stiffness: number,
    damping: number
  ) {
    backend.world.impulseJoints.raw.jointConfigureMotor(
      this.axisHandle(),
      toRawJointAxis(axis),
      targetPos,
      targetVel,
      stiffness,
      damping
    );
  }
}
