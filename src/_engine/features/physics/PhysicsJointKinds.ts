// p406 Phase 1 P3: the joint types each group of JointAPI's methods takes, checked alike by both
// worker targets' proxies (the backend's and the WORKER_THREAD one), so a call on the wrong type
// throws at the call in both. A leaf: the worker bundles it.

import type { JointParams } from './types/PhysicsJointTypes';

/**
 * Throws unless the joint is a `REVOLUTE` or `PRISMATIC` one: the single-axis limits and motor
 * (Rapier's UnitImpulseJoint).
 * @internal
 */
export const assertUnitJoint = (type: JointParams['type'], id: number) => {
  if (type === 'REVOLUTE' || type === 'PRISMATIC') return;
  throw new Error(
    `Joint (id: ${id}) is a ${type} joint, not a REVOLUTE or PRISMATIC one: its limits and motor config are per axis (SPHERICAL, GENERIC) or none.`
  );
};

/**
 * Throws unless the joint is a `SPHERICAL` or `GENERIC` one: the per-axis limits and motors.
 * @internal
 */
export const assertAxisJoint = (type: JointParams['type'], id: number) => {
  if (type === 'SPHERICAL' || type === 'GENERIC') return;
  throw new Error(
    `Joint (id: ${id}) is a ${type} joint, not a SPHERICAL or GENERIC one: per-axis limits and motors are theirs (a REVOLUTE or PRISMATIC joint has setLimits and configureMotor*).`
  );
};
