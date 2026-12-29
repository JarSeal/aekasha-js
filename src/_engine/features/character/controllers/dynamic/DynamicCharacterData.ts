import type * as THREE from 'three/webgpu';
import type {
  CharacterBodyData,
  CharacterBodyPlan,
  CharacterControlMode,
  CharacterController,
  CharacterControllerConfig,
  CharacterDimensions,
  CharacterIntent,
  CharacterMotionFacts,
  CharacterMovementConfig,
  CharacterObject,
  CharacterProbes,
  LocomotionState,
} from '../../CharacterTypes';
import type { RigidBodyAPI } from '../../../physics/types/PhysicsBodyTypes';
import type {
  ColliderAPI,
  InteractionGroupsAPI,
} from '../../../physics/types/PhysicsColliderTypes';
import type { PhysVector } from '../../../physics/types/PhysicsCommonTypes';
import { lwarn } from '../../../../utils/Logger';
import { createCharacterStepEvents } from '../../CharacterStepEvents';
import type { CharacterCast } from './Casts';

// The dynamic character's data, as three objects on its controller (p610 D5): `state` (written by
// the tick), `config` (the tuning, read live) and `internal` (the tick's memory). The nested
// objects are mutated in place every tick: re-read `state.velocity` etc., never keep a reference to
// one across ticks expecting a snapshot. Durations are in milliseconds and measured in fixed
// physics steps; step stamps are step indices (getPhysicsSubStepIndex), -1 when not set.

/** A dynamic character's state, written by its controller's tick once per physics step: the
 * motion facts every controller gives ({@link CharacterMotionFacts}) and its own. */
export type DynamicCharacterState = CharacterMotionFacts & {
  /** What the body is doing (see {@link LocomotionState}), derived at the end of every tick. */
  locomotionState: LocomotionState;
  /** World position of the body's center. */
  position: { x: number; y: number; z: number };
  /** World linear velocity (m/s) and its length. */
  velocity: { x: number; y: number; z: number; length: number };
  /** Linear velocity relative to the moving platform under the character (= `velocity` elsewhere). */
  relVelocity: { x: number; y: number; z: number; length: number };
  /** Angular velocity (rad/s) and its length. */
  angularVelocity: { x: number; y: number; z: number; length: number };
  /** Facing yaw around the world up axis, in radians (0 faces +X, π/2 faces -Z). */
  charRotation: number;
  /** Whether the body moves or turns (derived from its velocities, not the physics sleep state). */
  isAwake: boolean;
  /** Whether the intent asked for a move this sub-step (moves that cancel out don't count). */
  hasMoveInput: boolean;
  /** Whether the floor sensor touches anything. */
  isGrounded: boolean;
  /** Whether the character has been off the ground for longer than `isFallingThreshold`. */
  isFalling: boolean;
  /** Running (the intent's `run`): raises the max speed by `runningMultiplier` while grounded and
   * standing. */
  isRunning: boolean;
  /** Crouching: from the step the intent's `crouch` turns on until the body is upright again
   * (`crouchBlend` back at 0). */
  isCrouching: boolean;
  /** How far the crouch pose has moved, 0 (standing) to 1 (crouched): toward the intent's
   * `crouch` by the step's length over `crouchTransitionTime`. A body plan without a crouch pose
   * swaps its colliders at once (0 or 1). */
  crouchBlend: number;
  /** Standing up (crouch let go) is waiting: the standing capsule doesn't fit (eg. under a low
   * ceiling), so the character stays crouched. In WORKER_THREAD mode a step or more late. */
  isCrouchBlocked: boolean;
  /** Whether the wall sensor touches a non-dynamic body. */
  isNearWall: boolean;
  /** Whether the floor sensor touches a body whose user data has `isStairs`. */
  isOnStairs: boolean;
  /** Whether the floor sensor touches a body whose user data has `isMovingPlatform`. */
  isOnMovingPlatform: boolean;
  /** Grounded, off stairs and faster than `minSlidingVelocity` without move input (or on
   * unwalkable ground). */
  isSliding: boolean;
  /** Knocked over: rotations are unlocked and the controls do nothing. */
  isTumbling: boolean;
  /** Turning upright again after tumbling (for `gettingUpDuration`). */
  isGettingUp: boolean;
  /** Whether the ground under the character is no steeper than `maxWalkableAngle` (kept from the
   * last ground the floor ray hit while it misses). A jump needs it, or stairs. */
  groundIsWalkable: boolean;
  /** Grounded on ground too steep to walk, with a move that has an uphill part (which the move
   * drops). */
  isMovingTowardsImpossibleSlope: boolean;
  /** Normal of the ground under the character, from the floor ray (in WORKER_THREAD mode a step
   * or more late; kept from the last ground it hit while it misses). */
  groundNormal: { x: number; y: number; z: number };
};

/** A dynamic character's configuration: the body sizes (`CharacterBodyData`, baked into the
 * colliders at creation), the shared movement settings (`CharacterMovementConfig`) and the
 * controller's own, read live by the tick. Give it with `createDynamicCharacter`'s `config`. */
export type DynamicCharacterConfig = CharacterBodyData &
  CharacterMovementConfig & {
    /** Relative speed (m/s) above which landing starts tumbling. */
    tumblingGroundSpeedThreshold: number;
    /** Relative horizontal speed (m/s) above which touching a wall starts tumbling. */
    tumblingWallSpeedThreshold: number;
    /** Minimum tumbling time (ms) before getting up. */
    tumblingMinTime: number;
    /** Tumbling can end only below this relative speed (m/s). */
    tumblingEndMinVelo: number;
    /** Tumbling can end only below this angular speed (rad/s). */
    tumblingEndMinAngVelo: number;
    /** Max angular speed while tumbling (rad/s). */
    tumblingMaxAngVelo: number;
    /** The body's angular damping while tumbling. */
    tumblingAngularDamping: number;
    /** How long getting up takes (ms). */
    gettingUpDuration: number;
    /** The body's angular damping while getting up. */
    gettingUpAngularDamping: number;
    /** Max angular speed while getting up (rad/s). */
    gettingUpMaxAngVelo: number;
    /** Strength of the uprighting torque impulse (per radian off upright), once fully eased in. */
    gettingUpTorque: number;
    /** Turn speed (rad/s), for turn input and for turning toward a yaw or the move direction. */
    rotateSpeed: number;
    /** Turn toward the move direction while moving (default: the brain's, on for the `WORLD_FIXED`
     * and `CAMERA_RELATIVE` player brains). The intent's `turn` and `faceYaw` override it. */
    turnToMoveDirection: boolean;
    /** With `turnToMoveDirection`: a move that stops before the character faces it is turned all
     * the way (a tap turns it fully); off, it turns only while the move lasts. Read at the
     * release by the `WORLD_FIXED` and `CAMERA_RELATIVE` player brains, which write the last
     * heading to the intent's `faceYaw` (default: the brain's, on for those two). */
    turnToLastMoveDirection: boolean;
    /** Max walking speed (m/s). */
    maxVelocity: number;
    /** Steepest walkable slope (radians). */
    maxWalkableAngle: number;
    /** Speed (m/s) above which a grounded character without move input is sliding. */
    minSlidingVelocity: number;
    /** Upward velocity (m/s) added to grounded moves (eg. 0.15 climbs steeper slopes). */
    moveYOffset: number;
    /** Upward jump impulse: the jump sets the vertical speed to it over the body's mass (times the
     * floor's `jumpMultiplier`, plus a moving platform's vertical speed), so a jump never grows with
     * the speed the body already has. */
    jumpAmount: number;
    /** Minimum time between jumps (ms). */
    jumpCooldown: number;
    /** How fast (m/s²) a move changes the horizontal velocity: each step it moves toward the move
     * direction × the max speed by at most this × the step's length, also when it turns or slows
     * the character. Times `airControl` off the ground or falling, and times
     * 1 + `crouchingMultiplier` while crouching. Grounded speed above the max along the move is cut
     * at once; without move input the contacts' friction slows it, not this. The default 30
     * reaches the walking speed (3.7) in about 0.12 s. */
    accumulateVeloPerInterval: number;
    /** How long (ms) the character can be off the ground before it is falling (`isFalling`). */
    isFallingThreshold: number;
    /** Max speed multiplier while running. */
    runningMultiplier: number;
    /** Max speed multiplier while crouching (the acceleration gets 1 + this). */
    crouchingMultiplier: number;
    /** On a landing with move input (the floor sensor touching again before `isFalling`), the next
     * step zeroes the vertical speed when it's above this (m/s), so the move goes on along the
     * ground at once instead of the contact absorbing the impact. The default -10 takes every
     * landing slower than 10 m/s downward; a touch while still rising in a jump is never one. */
    keepMovingAfterJumpThreshold: number;
    /** Speed (m/s) away from a wall added to a move the wall slide redirects (one into the wall):
     * it breaks the contact, whose friction would otherwise hold the character up against it. */
    wallMicroPush: number;
    /** A wall cast hit is a wall to slide along only when its normal's |y| is at most this, or at
     * most cos(`maxWalkableAngle`) (a slope too steep to walk is always a wall): with the defaults
     * (0.7 and 45°), surfaces steeper than 45°; flatter ones (floors, ceilings, slopes) are left to
     * the floor sensor and the ground normal. */
    wallNormalMaxY: number;
    /** How far (m) the wall cast looks. The cast is a vertical cylinder as wide as the wall sensor,
     * covering the active capsule from 0.25 m above its bottom (a lower edge is a step or a ledge,
     * not a wall) to its top, swept from the body along the move the step is about to write, on every
     * step with a move; the slide takes only a wall that step's move reaches. */
    wallCastDistance: number;
    /** Downhill acceleration (m/s²) on unwalkable slopes, up to `maxVelocity` (gravity can slide
     * the character faster). */
    slopeSlideSpeed: number;
    /** How long (ms) the character must be off the ground, without a jump, before its locomotion
     * state is `FALL` (shorter gaps, like a stair step, keep the grounded state). */
    fallStateDelay: number;
  };

/** The configuration keys kept as aliases of their new names: `createDynamicCharacter`'s `config`
 * (and a brain's `configDefaults`) may still give them, and each writes its new key. */
export type DynamicCharacterDeprecatedConfig = {
  /** @deprecated Use `airControl` (the same value); removed in engine 7.0.0. */
  inTheAirDiminisher?: number;
};

/** A dynamic character's internal memory: what its tick keeps between steps (not configurable;
 * diagnostics only). */
export type DynamicCharacterInternal = {
  /** The step `locomotionState` last changed in. */
  locomotionStateStartStep: number;
  /** In a jump (locomotionState `JUMP`): from the jump until the character stops rising (a floor
   * sensor touch on the way up doesn't end it). */
  isJumping: boolean;
  /** Whether the current jump has left the ground yet. */
  jumpLeftGround: boolean;
  /** The step the character left the ground in (-1 while grounded). */
  isFallingStartStep: number;
  /** The step tumbling started in (-1 while not tumbling). */
  isTumblingStartStep: number;
  /** The step the last jump was applied in (-1 before the first). */
  jumpStep: number;
  /** No jump of `jumpGraceTime` is left: one was taken since the character left the ground, or the
   * ground it left was too steep to walk. Cleared on the ground. */
  graceJumpUsed: boolean;
  /** `isGrounded` as of the floor sensor's last collision event (the landing logic reads it). */
  lastIsGroundedState: boolean;
  /** cos(`maxWalkableAngle`), derived from the configuration. */
  maxWalkableAngleCos: number;
  /** Ids of the non-dynamic colliders the wall sensor touches. */
  touchingWallColliders: number[];
  /** Ids of the colliders the floor sensor touches. */
  touchingGroundColliders: number[];
  /** The `jumpMultiplier` of each collider in `touchingGroundColliders` (1 without one), in the
   * same order. */
  touchingGroundJumpMultipliers: number[];
  /** The angular damping restored when tumbling ends (the body's default, 0). */
  charAngDamping: number;
  /** The step getting up started in (-1 while not getting up). */
  isGettingUpStartStep: number;
  /** The moving platform's velocity the tick added to the body on the last sub-step. */
  lastAppliedPlatformVelocity: { x: number; y: number; z: number };
  /** The velocity of the moving platform's floor under the character this sub-step. */
  currentPlatformVelocity: { x: number; y: number; z: number };
  /** A sensor saw a hit hard enough to tumble: the next tick starts tumbling (only the tick
   * writes the body). */
  pendingTumble: boolean;
  /** The floor sensor saw a landing with move input: the next tick drops the vertical speed
   * (unless the character is still rising in a jump). */
  pendingLanding: boolean;
  /** The floor sensor touched the ground after the character was off it: the next tick pushes a
   * `LAND` step event when that was from `JUMP` or `FALL` (and not still rising in a jump), with
   * or without a move. */
  pendingLandEvent: boolean;
  /** The vertical speed (m/s) the body had before that touch: the last tick's. */
  pendingLandSpeed: number;
  /** Whether the capsules have their friction (idle and grounded on walkable ground, or moved by
   * physics alone); else they have none, so no contact holds the character up or eats its jump. */
  hasGrip: boolean;
};

/** The `DYNAMIC_CHARACTER` controller (`character.controller` of a dynamic character): its state,
 * configuration and internal memory, and its probes' last results. */
export type DynamicCharacterController = CharacterController<
  DynamicCharacterState,
  DynamicCharacterConfig,
  DynamicCharacterInternal
> & {
  /** What the tick writes every step (read-only from outside). */
  state: Readonly<DynamicCharacterState>;
  /** The configuration values and how to edit them from outside. */
  config: CharacterControllerConfig<DynamicCharacterConfig>;
  /** The tick's memory (read-only from outside). */
  internal: Readonly<DynamicCharacterInternal>;
  /** The body and the probes' last results, for diagnostics (read-only). */
  probes: Readonly<CharacterProbes>;
};

/** The state's defaults; its ring of step events is made per character
 * (`createDynamicCharacterData`). */
const DEFAULT_STATE: Readonly<Omit<DynamicCharacterState, 'events'>> = {
  locomotionState: 'IDLE',
  locomotionStateStep: -1,
  lastIntent: { moveX: 0, moveZ: 0, moveForward: 0, turn: 0, run: false, crouch: false },
  yawRate: 0,
  position: { x: 0, y: 0, z: 0 },
  velocity: { x: 0, y: 0, z: 0, length: 0 },
  relVelocity: { x: 0, y: 0, z: 0, length: 0 },
  angularVelocity: { x: 0, y: 0, z: 0, length: 0 },
  charRotation: 0,
  isAwake: false,
  hasMoveInput: false,
  isGrounded: false,
  isFalling: false,
  isRunning: false,
  isCrouching: false,
  crouchBlend: 0,
  isCrouchBlocked: false,
  isNearWall: false,
  isOnStairs: false,
  isOnMovingPlatform: false,
  isSliding: false,
  isTumbling: false,
  isGettingUp: false,
  groundIsWalkable: true,
  isMovingTowardsImpossibleSlope: false,
  groundNormal: { x: 0, y: 1, z: 0 },
};

/**
 * The dynamic controller's configuration defaults (a JSON character's visual factory gets its
 * `height` and `radius` from them when its config doesn't give them).
 * @internal
 */
export const DEFAULT_CONFIG: Readonly<DynamicCharacterConfig> = {
  height: 1.6,
  radius: 0.5,
  crouchHeight: 1.2,
  crouchBalance: 0.5,
  crouchTransitionTime: 250,
  skinThickness: 0.05,
  groundDetectorOffset: 0.3,
  groundDetectorRadius: 0.8,
  tumblingGroundSpeedThreshold: 9,
  tumblingWallSpeedThreshold: 6,
  tumblingMinTime: 2200,
  tumblingEndMinVelo: 1.4,
  tumblingEndMinAngVelo: 0.5,
  tumblingMaxAngVelo: 4.6,
  tumblingAngularDamping: 2.5,
  gettingUpDuration: 1000,
  gettingUpAngularDamping: 25,
  gettingUpMaxAngVelo: 2,
  gettingUpTorque: 0.2,
  rotateSpeed: 5,
  turnToMoveDirection: false,
  turnToLastMoveDirection: false,
  maxVelocity: 3.7,
  maxWalkableAngle: Math.PI / 4, // 45 degrees (radians)
  minSlidingVelocity: 2,
  moveYOffset: 0,
  jumpAmount: 5,
  jumpCooldown: 100,
  jumpGraceTime: 0,
  airControl: 0.6,
  accumulateVeloPerInterval: 30,
  isFallingThreshold: 1200,
  runningMultiplier: 1.5,
  crouchingMultiplier: 0.9,
  keepMovingAfterJumpThreshold: -10,
  wallMicroPush: 0.05,
  wallNormalMaxY: 0.7,
  wallCastDistance: 0.2,
  slopeSlideSpeed: 15,
  fallStateDelay: 100,
};

const DEFAULT_INTERNAL: Readonly<DynamicCharacterInternal> = {
  locomotionStateStartStep: -1,
  isJumping: false,
  jumpLeftGround: false,
  isFallingStartStep: -1,
  isTumblingStartStep: -1,
  jumpStep: -1,
  graceJumpUsed: false,
  lastIsGroundedState: false,
  maxWalkableAngleCos: 0,
  touchingWallColliders: [],
  touchingGroundColliders: [],
  touchingGroundJumpMultipliers: [],
  charAngDamping: 0,
  isGettingUpStartStep: -1,
  lastAppliedPlatformVelocity: { x: 0, y: 0, z: 0 },
  currentPlatformVelocity: { x: 0, y: 0, z: 0 },
  pendingTumble: false,
  pendingLanding: false,
  pendingLandEvent: false,
  pendingLandSpeed: 0,
  hasGrip: true,
};

/** The configuration keys the body plan sizes the colliders and probes from: read only at
 * creation (the config's `bakedKeys`). */
export const BAKED_CONFIG_KEYS: ReadonlySet<string> = new Set(
  Object.keys({
    height: true,
    radius: true,
    crouchHeight: true,
    crouchBalance: true,
    skinThickness: true,
    groundDetectorOffset: true,
    groundDetectorRadius: true,
  } satisfies Record<keyof CharacterBodyData, true>)
);

/** Configuration key → what derives its internal values from it. Run at creation and on the
 * config's `onChange`. */
export const DERIVED_CONFIG = new Map<
  string,
  (config: DynamicCharacterConfig, internal: DynamicCharacterInternal) => void
>([
  [
    'maxWalkableAngle' satisfies keyof DynamicCharacterConfig,
    (config, internal) => {
      internal.maxWalkableAngleCos = Math.cos(config.maxWalkableAngle);
    },
  ],
]);

/** Deprecated configuration key → the key it writes now. */
const DEPRECATED_CONFIG_KEYS = new Map<string, keyof DynamicCharacterConfig>([
  ['inTheAirDiminisher' satisfies keyof DynamicCharacterDeprecatedConfig, 'airControl'],
]);
/** The deprecated keys already warned about (once per page load each). */
const warnedDeprecatedKeys = new Set<string>();

/** The key a configuration key writes: its new name when it's a deprecated alias (warning once
 * per page load), else itself. */
export const toCurrentConfigKey = (key: string): string => {
  const currentKey = DEPRECATED_CONFIG_KEYS.get(key);
  if (currentKey === undefined) return key;
  if (!warnedDeprecatedKeys.has(key)) {
    warnedDeprecatedKeys.add(key);
    lwarn(
      `[Character] The dynamic character's config key '${key}' is deprecated: use '${currentKey}' (the same value). It goes in engine 7.0.0.`
    );
  }
  return currentKey;
};

/** A dynamic character's three data objects. */
export type DynamicCharacterDataObjects = {
  state: DynamicCharacterState;
  config: DynamicCharacterConfig;
  internal: DynamicCharacterInternal;
  /** The configuration keys the creation options gave (a brain's defaults leave them alone). */
  givenConfigKeys: ReadonlySet<string>;
};

/**
 * The three data objects from the defaults (every nested object and array a new copy), with the
 * creation option `config` written over the configuration. Derives the internal values from the
 * configuration.
 */
export const createDynamicCharacterData = (
  configOpts: (Partial<DynamicCharacterConfig> & DynamicCharacterDeprecatedConfig) | undefined
): DynamicCharacterDataObjects => {
  const d = DEFAULT_STATE;
  const state: DynamicCharacterState = {
    ...d,
    lastIntent: { ...d.lastIntent },
    events: createCharacterStepEvents(),
    position: { ...d.position },
    velocity: { ...d.velocity },
    relVelocity: { ...d.relVelocity },
    angularVelocity: { ...d.angularVelocity },
    groundNormal: { ...d.groundNormal },
  };
  const config: DynamicCharacterConfig = { ...DEFAULT_CONFIG };
  const i = DEFAULT_INTERNAL;
  const internal: DynamicCharacterInternal = {
    ...i,
    touchingWallColliders: [...i.touchingWallColliders],
    touchingGroundColliders: [...i.touchingGroundColliders],
    touchingGroundJumpMultipliers: [...i.touchingGroundJumpMultipliers],
    lastAppliedPlatformVelocity: { ...i.lastAppliedPlatformVelocity },
    currentPlatformVelocity: { ...i.currentPlatformVelocity },
  };

  const givenConfigKeys = new Set<string>();
  if (configOpts) {
    const opts = configOpts as Record<string, unknown>;
    const values = config as Record<string, unknown>;
    for (const key of Object.keys(opts)) {
      if (opts[key] === undefined) continue;
      const configKey = toCurrentConfigKey(key);
      // The new name wins over its deprecated alias
      if (configKey !== key && opts[configKey] !== undefined) continue;
      values[configKey] = opts[key];
      givenConfigKeys.add(configKey);
    }
  }
  for (const derive of DERIVED_CONFIG.values()) derive(config, internal);
  return { state, config, internal, givenConfigKeys };
};

/** A capsule's friction and its combine rule while the character grips. */
export type DynamicCharacterGrip = {
  friction: number;
  rule: 'MAX' | 'MULTIPLY' | 'MIN' | 'AVERAGE';
};

/**
 * What every part of the dynamic controller works on: one per character, made at creation. The
 * body and collider fields are set once `createCharacter` resolves, before anything reads them
 * (the sensors fire and the tick runs only after that).
 */
export type DynamicCharacterContext = {
  /** The character's id. */
  readonly id: string;
  /** The registry entry (set once it exists). */
  character: CharacterObject;
  /** The character's rigid body (set once it exists). */
  body: RigidBodyAPI;
  /** Its id (-1 until it exists): the sensors tell their own collider from the other by it. */
  bodyId: number;
  /** Its mass with the standing collider (read once it exists; 1 until then): the jump's speed is
   * `jumpAmount` over it. */
  mass: number;
  /** The body plan the character was made with (its crouch pose, when it has one). */
  readonly bodyPlan: CharacterBodyPlan;
  /** The solid collider (`MAIN`): standing, and posed by the body plan's crouch pose. */
  mainCollider: ColliderAPI;
  /** The crouching collider (`CROUCH`, disabled at creation) of a body plan without a crouch
   * pose; null with one. */
  crouchCollider: ColliderAPI | null;
  /** The wall sensor (`WALL_SENSOR`), posed with `MAIN`. */
  wallSensorCollider: ColliderAPI;
  /** `MAIN`'s capsule (its params' half height and radius; null when it isn't a capsule): the
   * wall cast leans with it in the crouch pose. */
  mainCapsule: { halfHeight: number; radius: number } | null;
  /** `MAIN`'s collision groups (`CHARACTER_COLLISION_GROUPS` unless the body plan gives its own):
   * the floor ray, the wall cast and the stand-up check cast with them, so they see what the body
   * touches (not a `FEET_ONLY` collider). */
  collisionGroups: InteractionGroupsAPI;
  /** The body-space translations `MAIN` and `WALL_SENSOR` have standing (their params'), which
   * the crouch pose turns about its pivot. */
  readonly restTranslations: { readonly main: PhysVector; readonly wallSensor: PhysVector };
  /** The capsules' friction from the body plan, given back while the character grips
   * (`internal.hasGrip`). */
  readonly grip: { readonly main: DynamicCharacterGrip; readonly crouch: DynamicCharacterGrip };
  readonly state: DynamicCharacterState;
  readonly config: DynamicCharacterConfig;
  readonly internal: DynamicCharacterInternal;
  /** The character's intent, written by its brain and code, read by the tick. */
  readonly intent: CharacterIntent;
  /** The body plan's creation-time sizes. */
  readonly dims: CharacterDimensions;
  /** The control mode the tick last applied (the character's `controlMode` takes effect on the
   * next tick). */
  appliedControlMode: CharacterControlMode;
  /** [posX, posY, posZ, rotX, rotY, rotZ, rotW] of the body, read once per tick. */
  readonly pose: Float64Array;
  /** [linvelX, linvelY, linvelZ, angvelX, angvelY, angvelZ] of the body, read once per tick;
   * every velocity write of the tick updates it too. */
  readonly vels: Float64Array;
  /** The wall shape-cast and the wall it last found. */
  readonly wall: {
    readonly cast: CharacterCast;
    readonly hit: { isValid: boolean; normal: THREE.Vector3; distance: number };
  };
  /** The floor ray. */
  readonly floor: { readonly cast: CharacterCast };
  /** The stand-up check's latest result, and whether one is in flight (WORKER_THREAD only). */
  readonly standUp: { inFlight: boolean; isBlocked: boolean };
};
