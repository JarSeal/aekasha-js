import type { PhysRotation, PhysVector } from './PhysicsCommonTypes';

/**
 * Joint axes bitmask for GENERIC joints: the axes it ORs together are the ones the joint
 * **locks**, in the joint's frame, whose x axis is `JointParams`' `axis` (e.g.
 * `JointAxesMask.AngX | JointAxesMask.AngY` locks the X and Y rotational axes). Mirrors Rapier's
 * own JointAxesMask bit values (its raw binding names the argument `lockedAxes`) so app-facing
 * code never has to import RAPIER directly — consistent with how RigidBodyTypeAPI decouples app
 * code from raw Rapier enums.
 */
export enum JointAxesMask {
  /** Translation along the joint's x axis. */
  LinX = 1,
  /** Translation along the joint's y axis. */
  LinY = 2,
  /** Translation along the joint's z axis. */
  LinZ = 4,
  /** Rotation around the joint's x axis. */
  AngX = 8,
  /** Rotation around the joint's y axis. */
  AngY = 16,
  /** Rotation around the joint's z axis. */
  AngZ = 32,
}

/** Mirrors Rapier's MotorModel enum as a local string union, decoupling app code from the
 * raw Rapier enum: `'ACCELERATION_BASED'` (Rapier's default) reads the motor's stiffness and
 * damping as accelerations, whatever the bodies' mass, `'FORCE_BASED'` as forces. */
export type JointMotorModel = 'ACCELERATION_BASED' | 'FORCE_BASED';

// p406 Phase 1 P1: the per-axis limits and motors of a SPHERICAL or GENERIC joint
/**
 * A rotational axis of a joint's frame, under {@link JointAxesMask}'s names: `AngX` turns about
 * the frame's x axis (a ball joint's twist, along its bone), `AngY` and `AngZ` about its y and z
 * (the swing's two parts).
 */
export type JointAngularAxis = 'AngX' | 'AngY' | 'AngZ';

/**
 * The angular axes in order, for the backend's loops over a joint's per-axis settings.
 * @internal
 */
export const JOINT_ANGULAR_AXES: readonly JointAngularAxis[] = ['AngX', 'AngY', 'AngZ'];

/** A joint axis's range: an angle in radians, or a slider's distance. `min` at most `max`. */
export type JointLimits = {
  /** The lower end. */
  min: number;
  /** The upper end. */
  max: number;
};

/**
 * A joint motor, driving an axis toward `targetPos` like a spring (`stiffness`) and toward
 * `targetVel` (`damping`). Every value defaults to 0, so `{ targetVel: 0, damping: 0.5 }` is joint
 * friction: it resists the axis's motion without holding it anywhere.
 */
export type JointMotorParams = {
  /** How stiffness and damping are read. Default `'ACCELERATION_BASED'`. */
  model?: JointMotorModel;
  /** The target angle (radians) or distance. Default 0. */
  targetPos?: number;
  /** The target velocity. Default 0. */
  targetVel?: number;
  /** How hard it pulls toward `targetPos`. Default 0. */
  stiffness?: number;
  /** How hard it pulls toward `targetVel`. Default 0. */
  damping?: number;
};

/** Per-axis limits of a `SPHERICAL` or `GENERIC` joint: an axis not listed is free. */
export type JointAxisLimits = Partial<Record<JointAngularAxis, JointLimits>>;

/** Per-axis motors of a `SPHERICAL` or `GENERIC` joint: an axis not listed has none. */
export type JointAxisMotors = Partial<Record<JointAngularAxis, JointMotorParams>>;

/**
 * Params for creating an impulse joint connecting two rigid bodies (by id). A discriminated
 * union on `type`, mirroring ColliderParams' shape/style. Every type has `body1Id` / `body2Id`
 * (the bodies), `anchor1` / `anchor2` (where it holds each, in that body's local space),
 * `contactsEnabled` (whether the two bodies collide, default true), `wakeUp` (wake the bodies,
 * default true) and `userData`.
 * - `'FIXED'`: no relative motion; `frame1` / `frame2` are each side's rotation of the joint.
 * - `'REVOLUTE'`: a hinge turning around `axis`, or around the x axis of `frame1` / `frame2`
 *   when given; `limits` and `motor` on its angle.
 * - `'PRISMATIC'`: a slider along `axis`; `limits` and `motor` on its distance.
 * - `'SPHERICAL'`: a ball joint, free rotation around the anchors, in the frames `frame1` /
 *   `frame2` when given (x the twist); `limits` and `motors` per axis of that frame.
 * - `'ROPE'`: the anchors at most `length` apart.
 * - `'SPRING'`: the anchors pulled toward `restLength` apart with `stiffness` and `damping`.
 * - `'GENERIC'`: the axes in `axesMask` ({@link JointAxesMask}) locked, in a frame whose x axis is
 *   `axis`; `limits` and `motors` on its free rotational axes.
 *
 * Every setting is applied in the create, before the joint's first step, in both worker targets:
 * a joint made inside an `APP_PHYSICS_STEP` system needs no call after it.
 * @remarks A joint's frames are the rotations, in each body's space, of the frame its axes are
 * read in. A ball joint's limits are per axis (a box over its swing, not a cone), so a range
 * centred on 0 holds best: turn `frame1` to the range's centre rather than give an axis an
 * uneven range.
 * @example
 * ```ts
 * // A shoulder: twist ±60°, swing ±80° and ±55° about a frame turned to the arm's range, a little
 * // friction on every axis
 * const deg = Math.PI / 180;
 * const friction = { targetVel: 0, damping: 0.5 };
 * await createJoint({
 *   type: 'SPHERICAL',
 *   body1Id: chest.id,
 *   body2Id: upperArm.id,
 *   anchor1: { x: 0.18, y: 0.2, z: 0 },
 *   anchor2: { x: 0, y: 0.15, z: 0 },
 *   frame1: shoulderCentre,
 *   frame2: armAlongX,
 *   limits: {
 *     AngX: { min: -60 * deg, max: 60 * deg },
 *     AngY: { min: -80 * deg, max: 80 * deg },
 *     AngZ: { min: -55 * deg, max: 55 * deg },
 *   },
 *   motors: { AngX: friction, AngY: friction, AngZ: friction },
 *   contactsEnabled: false,
 * });
 * ```
 */
export type JointParams =
  | {
      type: 'FIXED';
      body1Id: number;
      body2Id: number;
      anchor1: PhysVector;
      frame1: PhysRotation;
      anchor2: PhysVector;
      frame2: PhysRotation;
      contactsEnabled?: boolean;
      wakeUp?: boolean;
      userData?: Record<string, unknown>;
    }
  | {
      type: 'REVOLUTE';
      body1Id: number;
      body2Id: number;
      anchor1: PhysVector;
      anchor2: PhysVector;
      axis: PhysVector;
      frame1?: PhysRotation;
      frame2?: PhysRotation;
      limits?: JointLimits;
      motor?: JointMotorParams;
      contactsEnabled?: boolean;
      wakeUp?: boolean;
      userData?: Record<string, unknown>;
    }
  | {
      type: 'PRISMATIC';
      body1Id: number;
      body2Id: number;
      anchor1: PhysVector;
      anchor2: PhysVector;
      axis: PhysVector;
      limits?: JointLimits;
      motor?: JointMotorParams;
      contactsEnabled?: boolean;
      wakeUp?: boolean;
      userData?: Record<string, unknown>;
    }
  | {
      type: 'SPHERICAL';
      body1Id: number;
      body2Id: number;
      anchor1: PhysVector;
      anchor2: PhysVector;
      frame1?: PhysRotation;
      frame2?: PhysRotation;
      limits?: JointAxisLimits;
      motors?: JointAxisMotors;
      contactsEnabled?: boolean;
      wakeUp?: boolean;
      userData?: Record<string, unknown>;
    }
  | {
      type: 'ROPE';
      body1Id: number;
      body2Id: number;
      length: number;
      anchor1: PhysVector;
      anchor2: PhysVector;
      contactsEnabled?: boolean;
      wakeUp?: boolean;
      userData?: Record<string, unknown>;
    }
  | {
      type: 'SPRING';
      body1Id: number;
      body2Id: number;
      restLength: number;
      stiffness: number;
      damping: number;
      anchor1: PhysVector;
      anchor2: PhysVector;
      contactsEnabled?: boolean;
      wakeUp?: boolean;
      userData?: Record<string, unknown>;
    }
  | {
      type: 'GENERIC';
      body1Id: number;
      body2Id: number;
      anchor1: PhysVector;
      anchor2: PhysVector;
      axis: PhysVector;
      axesMask: number;
      limits?: JointAxisLimits;
      motors?: JointAxisMotors;
      contactsEnabled?: boolean;
      wakeUp?: boolean;
      userData?: Record<string, unknown>;
    };

// p250
/**
 * Params for creating a multibody joint: {@link JointParams}' `FIXED`, `REVOLUTE`,
 * `PRISMATIC` and `SPHERICAL` shapes without the impulse joints' frames (but `FIXED`'s), limits
 * and motors, with `body1Id` the parent and `body2Id` the child. Joined
 * this way, bodies form a tree (a multibody) solved in reduced coordinates: no drift between them.
 * @remarks Rapier panics on what a multibody can't be, so the engine refuses it first, throwing
 * (rejecting on `WORKER_THREAD`): a child that isn't `DYNAMIC` or already has a parent, a parent
 * that isn't `DYNAMIC` unless it's its multibody's root, and a joint closing a loop (an impulse
 * joint closes one). A link with a parent can't be made fixed or kinematic later either
 * (`setBodyType` throws), and ignores `setTranslation` / `setRotation`: move its root, which takes
 * the chain along. A kinematic root ignores kinematic targets and velocities: move it with
 * `setTranslation`.
 */
export type MultibodyJointParams =
  | Extract<JointParams, { type: 'FIXED' }>
  | Omit<Extract<JointParams, { type: 'REVOLUTE' }>, 'frame1' | 'frame2' | 'limits' | 'motor'>
  | Omit<Extract<JointParams, { type: 'PRISMATIC' }>, 'limits' | 'motor'>
  | Omit<Extract<JointParams, { type: 'SPHERICAL' }>, 'frame1' | 'frame2' | 'limits' | 'motors'>;

// p250
/**
 * A multibody joint connecting a parent and a child rigid body (by id). Rapier's multibody
 * joints have no anchor getters, limits or motors, so it has fewer methods than {@link JointAPI}.
 * @remarks On MAIN_THREAD every query answers at once. On WORKER_THREAD the async forms ask the
 * worker and the `*Sync` twins throw, except `getUserDataSync`, `body1IdSync` and `body2IdSync`,
 * which answer from the proxy's own copy. Setters are one-way: on WORKER_THREAD they apply at the
 * worker's next step.
 */
export type MultibodyJointAPI = {
  /** Multibody joint id (a running integer id, its own: not an impulse joint's). */
  readonly id: number;

  /** Set when the facade deletes the joint, with a body it joins or its world too: true for a
   * reference kept past the delete. */
  isBeingDeleted: boolean;

  /** The user data as this side last saw it (set here, or fetched by `getUserData`). */
  uData: Record<string, unknown>;
  /** The user data, fetched from the worker on WORKER_THREAD (and kept in `uData`). */
  getUserData(): Promise<Record<string, unknown>>;
  /** The user data as `uData` holds it, in both worker targets. */
  getUserDataSync(): Record<string, unknown>;
  /** Replaces the user data, or merges `userData` into it with `addToExisting`. */
  setUserData(userData?: Record<string, unknown>, addToExisting?: boolean): void;

  /** Whether the joint still exists in the world. */
  isValid(): Promise<boolean>;
  /** `isValid()` without the wait: MAIN_THREAD only. */
  isValidSync(): boolean;

  /** The parent body's id. */
  body1Id(): Promise<number>;
  /** The parent body's id, in both worker targets. */
  body1IdSync(): number;
  /** The child body's id. */
  body2Id(): Promise<number>;
  /** The child body's id, in both worker targets. */
  body2IdSync(): number;

  /** Whether the two bodies collide with each other (true by default). */
  contactsEnabled(): Promise<boolean>;
  /** `contactsEnabled()` without the wait: MAIN_THREAD only. */
  contactsEnabledSync(): boolean;
  /** Lets the two bodies collide with each other or not. */
  setContactsEnabled(enabled: boolean): void;
};

/**
 * An impulse joint connecting two rigid bodies (by id): its bodies, anchors and contacts, a
 * `REVOLUTE` or `PRISMATIC` joint's limits and motor, and a `SPHERICAL` or `GENERIC` joint's
 * limits and motors per angular axis ({@link JointAngularAxis}). Each group throws on the joint
 * types that aren't its own. Every setting can also be given in the create ({@link JointParams}),
 * which a joint made inside a step needs.
 * @remarks Every query has an async form and a `*Sync` twin. On MAIN_THREAD both answer at
 * once. On WORKER_THREAD the async form asks the worker and the `*Sync` twin throws, except
 * `getUserDataSync`, `body1IdSync` and `body2IdSync`, which answer from the proxy's own copy.
 * Setters are one-way: on WORKER_THREAD they apply at the worker's next step.
 */
export type JointAPI = {
  /** Joint id (a running integer id). */
  readonly id: number;

  /** Set when the facade deletes the joint, with a body it joins or its world too: true for a
   * reference kept past the delete. */
  isBeingDeleted: boolean;

  /** The user data as this side last saw it (set here, or fetched by `getUserData`). */
  uData: Record<string, unknown>;
  /** The user data, fetched from the worker on WORKER_THREAD (and kept in `uData`). */
  getUserData(): Promise<Record<string, unknown>>;
  /** The user data as `uData` holds it, in both worker targets. */
  getUserDataSync(): Record<string, unknown>;
  /** Replaces the user data, or merges `userData` into it with `addToExisting`. */
  setUserData(userData?: Record<string, unknown>, addToExisting?: boolean): void;

  /** Whether the joint still exists in the world. */
  isValid(): Promise<boolean>;
  /** `isValid()` without the wait: MAIN_THREAD only. */
  isValidSync(): boolean;

  /** The first body's id. */
  body1Id(): Promise<number>;
  /** The first body's id, in both worker targets. */
  body1IdSync(): number;
  /** The second body's id. */
  body2Id(): Promise<number>;
  /** The second body's id, in both worker targets. */
  body2IdSync(): number;

  /** Where the joint holds the first body, in its local space. */
  anchor1(): Promise<PhysVector>;
  /** `anchor1()` without the wait: MAIN_THREAD only. */
  anchor1Sync(): PhysVector;
  /** Where the joint holds the second body, in its local space. */
  anchor2(): Promise<PhysVector>;
  /** `anchor2()` without the wait: MAIN_THREAD only. */
  anchor2Sync(): PhysVector;

  /** Whether the two bodies collide with each other (true by default). */
  contactsEnabled(): Promise<boolean>;
  /** `contactsEnabled()` without the wait: MAIN_THREAD only. */
  contactsEnabledSync(): boolean;
  /** Lets the two bodies collide with each other or not. */
  setContactsEnabled(enabled: boolean): void;

  // REVOLUTE / PRISMATIC (UnitImpulseJoint) only: throws for every other joint type
  /** Whether `setLimits` limits the joint (`REVOLUTE` / `PRISMATIC` only). */
  limitsEnabled(): Promise<boolean>;
  /** `limitsEnabled()` without the wait: MAIN_THREAD only. */
  limitsEnabledSync(): boolean;
  /** Limits the angle (`REVOLUTE`, radians) or the distance (`PRISMATIC`) to [min, max]. */
  setLimits(min: number, max: number): void;
  /** Sets how the motor's stiffness and damping are read (`REVOLUTE` / `PRISMATIC` only). */
  configureMotorModel(model: JointMotorModel): void;
  /** Drives the joint toward `targetVel` with the strength `factor` (`REVOLUTE` / `PRISMATIC`
   * only); a `targetVel` of 0 is joint friction. */
  configureMotorVelocity(targetVel: number, factor: number): void;
  /** Drives the joint toward `targetPos` like a spring (`REVOLUTE` / `PRISMATIC` only). */
  configureMotorPosition(targetPos: number, stiffness: number, damping: number): void;
  /** Drives the joint toward a position and a velocity at once (`REVOLUTE` / `PRISMATIC` only). */
  configureMotor(targetPos: number, targetVel: number, stiffness: number, damping: number): void;

  // p406 Phase 1 P3: SPHERICAL / GENERIC only, per angular axis: throws for every other joint type
  /** An angular axis's limits, or null when it has none (`SPHERICAL` / `GENERIC` only). */
  axisLimits(axis: JointAngularAxis): Promise<JointLimits | null>;
  /** `axisLimits()` without the wait: MAIN_THREAD only. */
  axisLimitsSync(axis: JointAngularAxis): JointLimits | null;
  /** Limits an angular axis to [min, max] radians, about the joint's frame (`SPHERICAL` /
   * `GENERIC` only; a `GENERIC` joint's free axes). */
  setAxisLimits(axis: JointAngularAxis, min: number, max: number): void;
  /** Sets how an axis motor's stiffness and damping are read (`SPHERICAL` / `GENERIC` only). */
  configureAxisMotorModel(axis: JointAngularAxis, model: JointMotorModel): void;
  /** Drives an angular axis toward `targetVel` with the strength `factor` (`SPHERICAL` /
   * `GENERIC` only); a `targetVel` of 0 is joint friction. */
  configureAxisMotorVelocity(axis: JointAngularAxis, targetVel: number, factor: number): void;
  /** Drives an angular axis toward `targetPos` like a spring (`SPHERICAL` / `GENERIC` only). */
  configureAxisMotorPosition(
    axis: JointAngularAxis,
    targetPos: number,
    stiffness: number,
    damping: number
  ): void;
  /** Drives an angular axis toward a position and a velocity at once (`SPHERICAL` / `GENERIC`
   * only). */
  configureAxisMotor(
    axis: JointAngularAxis,
    targetPos: number,
    targetVel: number,
    stiffness: number,
    damping: number
  ): void;
};
