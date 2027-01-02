import type { ColliderParams } from '../physics/types/PhysicsColliderTypes';
import type { ActorBrain, ActorController } from './ActorTypes';

/**
 * What a character wants to do, written by its input scheme, AI, cutscene or network code and
 * read only by its controller's tick (once per fixed physics sub-step).
 *
 * Yaw convention: forward is `(cos yaw, 0, -sin yaw)`, so yaw 0 faces +X (East) and yaw π/2
 * faces -Z (North).
 *
 * The move and turn fields are per sub-step: writers add to them (opposite keys cancel out) and
 * the tick clears them, along with `jump`. The tick clamps the summed move to length 1 and `turn`
 * to -1..1. `faceYaw`, `run` and `crouch` persist until changed.
 */
export type CharacterIntent = {
  /** World-space move direction (X = East), summed per sub-step. */
  moveX: number;
  /** World-space move direction (Z = South, -Z = North), summed per sub-step. */
  moveZ: number;
  /** Move along the facing, after this sub-step's turn (+1 forward, -1 backward). Added to
   * `moveX`/`moveZ`. */
  moveForward: number;
  /** Turn input, -1..1 (positive = left / counter-clockwise), at `rotateSpeed`. Overrides
   * `faceYaw` and turning to the move direction for this sub-step. */
  turn: number;
  /** Yaw to turn toward (radians, along the shortest way at `rotateSpeed`), or null. Overrides
   * turning to the move direction. */
  faceYaw: number | null;
  /** Edge-triggered: the tick tries one jump and clears it. */
  jump: boolean;
  /** Persistent: run while true. */
  run: boolean;
  /** Persistent: crouch while true. */
  crouch: boolean;
};

/** The sizes a body plan derives its colliders and probes from (lengths in m): the matching keys
 * of a controller's configuration (eg. `DynamicCharacterConfig`). */
export type CharacterBodyData = {
  /** Standing height, from the bottom of the body to its top. */
  height: number;
  /** Body radius. */
  radius: number;
  /** Crouching height, from the bottom of the body to its top. */
  crouchHeight: number;
  /** How far the body moves back as it crouches, 0..1: the share of the lean's forward reach of
   * the body's middle (0: the feet stay and the body bows over them, 1: its middle stays over
   * where it stood). Standing up moves it forward as much. */
  crouchBalance: number;
  /** How much wider than the body the wall sensor is, as a fraction of `radius`. */
  skinThickness: number;
  /** Height of the floor sensor's center above the bottom of the body. */
  groundDetectorOffset: number;
  /** Floor sensor radius, as a fraction of `radius`. */
  groundDetectorRadius: number;
};

/** The movement settings every character controller takes by these names (the matching keys of
 * its configuration, eg. `DynamicCharacterConfig`), so a brain's `configDefaults` or a game's
 * tuning works on any of them. */
export type CharacterMovementConfig = {
  /** How long (ms) after leaving walkable ground without a jump the character can still jump,
   * once (coyote time). 0: only from the ground. */
  jumpGraceTime: number;
  /** How much of the ground acceleration the character has in the air, 0..1: 0 can't change the
   * velocity it left the ground with (it still turns), 1 steers as on the ground. */
  airControl: number;
  /** Crouching height, from the bottom of the body to its top (m). */
  crouchHeight: number;
  /** How long (ms) crouching down or standing up takes: the body plan's crouch pose (eg. the
   * standing capsule leaning forward) moves over it. 0: at once. */
  crouchTransitionTime: number;
};

/** The sizes of a character's probes in one stance (standing or crouching), in body space. */
export type CharacterProbeDimensions = {
  /** Y of the wall cast's center (above the body's center). */
  wallCastOffsetY: number;
  /** Half the height of the wall cast's cylinder. */
  wallCastHalfHeight: number;
  /** Radius of the wall cast's cylinder. */
  wallCastRadius: number;
  /** Length of the floor ray, cast straight down from the body's center. */
  floorRayLength: number;
};

/** What a body plan derives from the character's data: at least the probe sizes of both stances.
 * A plan adds its own sizes (eg. `HumanoidCapsuleDimensions`). */
export type CharacterDimensions = {
  /** The probes while standing. */
  standing: CharacterProbeDimensions;
  /** The probes while crouching. */
  crouching: CharacterProbeDimensions;
};

/** A controller cast's last result, as the controller used it: the cast as it was fired (origin,
 * direction, length, stance) together with what it found. Mutated in place (re-read it, never
 * keep a nested object), and updated as a whole when a result arrives, so its fields always
 * belong to one cast. In WORKER_THREAD mode a result arrives a physics step or so late. */
export type CharacterCastRecord = {
  /** The physics step the result belongs to (getPhysicsSubStepIndex; in WORKER_THREAD mode the
   * snapshot step when it arrived), -1 = no result yet. */
  resolvedAtStep: number;
  /** The stance the cast was sized for. */
  isCrouching: boolean;
  /** World origin of the cast. */
  origin: { x: number; y: number; z: number };
  /** Unit direction of the cast. */
  dir: { x: number; y: number; z: number };
  /** The cast's length along `dir` (m). */
  maxDistance: number;
  /** The cast's shape: a `RAY`, or a `CYLINDER` or `CAPSULE` centered at `origin`, its axis along
   * `rotation`'s Y (a capsule's `halfHeight` without its caps). */
  shape: 'RAY' | 'CYLINDER' | 'CAPSULE';
  /** Half the shape's height (0 for a ray). */
  halfHeight: number;
  /** The shape's radius (0 for a ray). */
  radius: number;
  /** The shape's world rotation (the identity for a ray and an upright cylinder). */
  rotation: { x: number; y: number; z: number; w: number };
  /** Whether the cast hit something (a hit the controller then rejected counts too). */
  isHit: boolean;
  /** Distance to the hit along `dir` (valid when `isHit`). */
  distance: number;
  /** World hit point (valid when `isHit`). */
  point: { x: number; y: number; z: number };
  /** World normal of the hit surface (valid when `isHit`). */
  normal: { x: number; y: number; z: number };
};

/** What a controller's body and probes look like at runtime: read-only diagnostics (eg. for
 * debug gizmos). Never write to it. */
export type CharacterProbes = {
  /** The body plan the character was created with. */
  body: CharacterBodyPlan;
  /** The body plan's dimensions for the character's creation-time data. */
  dims: CharacterDimensions;
  /** The body plan's collider roles, by index into the entity's `COLLIDER` array. */
  colliderRoles: readonly string[];
  /** The last floor ray (straight down from the body's center). */
  floorRay: CharacterCastRecord;
  /** The last wall shape-cast (along the horizontal move direction: an upright cylinder, or a
   * capsule leaning with the crouch pose). Fired only on steps with a move, so it can be old:
   * check `resolvedAtStep`. */
  wallCast: CharacterCastRecord;
};

/** The collider roles the dynamic controller looks up. A body plan has exactly one collider for
 * each of them (`CROUCH` only without `getCrouchPose`), and can add colliders with roles of its
 * own (eg. `'TAIL'`).
 * - `MAIN`: the solid body (enabled at creation), posed by `getCrouchPose` while crouching.
 * - `CROUCH`: the solid body while crouching, for a plan without `getCrouchPose` (the controller
 *   creates it disabled and swaps it with `MAIN`).
 * - `WALL_SENSOR`: a sensor around the body that tells when a wall is near.
 * - `FLOOR_SENSOR`: a sensor under the body that tells when it is grounded. */
export type CharacterColliderRole = 'MAIN' | 'CROUCH' | 'WALL_SENSOR' | 'FLOOR_SENSOR';

/** A body plan's crouch pose at one blend: a rotation about a pivot, then a move, all in body
 * space. The solid body (the dynamic controller's `MAIN`) and a visual that follows it are turned
 * by `rotation` about `pivot` and moved by `translation`: a part at rest at `t` is at
 * `pivot + rotation × (t − pivot) + translation`. The dynamic controller's `WALL_SENSOR` turns
 * with `MAIN` and keeps its rest offset from it upright (its lift off the floor). */
export type CharacterCrouchPose = {
  /** The point the body turns about (eg. the capsule's bottom sphere's center). */
  pivot: { x: number; y: number; z: number };
  /** The turn, a unit quaternion (the identity standing). */
  rotation: { x: number; y: number; z: number; w: number };
  /** The move after the turn (eg. back, so a leaning body keeps its balance; zero standing). */
  translation: { x: number; y: number; z: number };
};

/** One collider of a body plan. */
export type CharacterBodyCollider = {
  /** A `CharacterColliderRole`, or a role of the plan's own. */
  role: string;
  /** The collider's shape, size, offset (`translation`) and material. */
  params: ColliderParams;
};

/** A body's kind (eg. `'HUMANOID'`): a body plan's and `createCharacter`'s. */
export type CharacterBodyKindField = {
  /** The body's kind (eg. `'HUMANOID'`): data for game code, not a code path. */
  bodyKind: string;
};

/**
 * What a character's body looks like to physics: its kind and its colliders and probes, all sized
 * from the character's data. A controller (eg. createDynamicCharacter) decides how the body moves;
 * the body plan only shapes it, so one controller can move several kinds of bodies. Its kind is
 * set as the character's `bodyKind`.
 */
export type CharacterBodyPlan<Dims extends CharacterDimensions = CharacterDimensions> =
  CharacterBodyKindField & {
    /** Derives every size from the data. Pure: call it again after the data changes. */
    getDimensions(data: CharacterBodyData): Dims;
    /** The colliders, by role, sized from `getDimensions`' result. */
    getColliders(dims: Dims, data: CharacterBodyData): CharacterBodyCollider[];
    /** The crouch pose at `blend` (0 standing, 1 crouched), written into `out` and returned (no
     * allocation: a controller calls it on every step the crouch moves). Without it, crouching
     * swaps the `MAIN` collider for the `CROUCH` one. */
    getCrouchPose?(dims: Dims, blend: number, out: CharacterCrouchPose): CharacterCrouchPose;
  };

/**
 * What a character's body is doing, derived by its controller once per sub-step: what a future
 * animation-state system switches on.
 * - `IDLE`, `WALK`, `RUN`: grounded, without or with move input (RUN while running).
 * - `CROUCH`, `CROUCH_WALK`: crouching, without or with move input.
 * - `JUMP`: from a jump until the character stops rising (touching an edge on the way up doesn't
 *   end it).
 * - `FALL`: in the air without a jump (eg. off a ledge), or after a jump's highest point.
 * - `SLIDE`: grounded and sliding on too steep ground, or faster than the character moves by
 *   itself (eg. pushed). Slowing down after a move is not a slide.
 * - `TUMBLE`, `GET_UP`: knocked over (or in the `PHYSICS_ONLY` or `DETACHED` control mode), and
 *   turning upright again.
 */
export type LocomotionState =
  | 'IDLE'
  | 'WALK'
  | 'RUN'
  | 'CROUCH'
  | 'CROUCH_WALK'
  | 'JUMP'
  | 'FALL'
  | 'SLIDE'
  | 'TUMBLE'
  | 'GET_UP';

/** Called once per locomotion state change, from the controller's tick (inside a physics
 * sub-step: write the intent, don't touch the body). */
export type LocomotionStateListener = (
  next: LocomotionState,
  prev: LocomotionState,
  character: CharacterObject
) => void;

/** A character's locomotion state change, as the `character.locomotionState` event channel tells
 * it: from the controller's tick, in the physics sub-step that changed it. */
export type CharacterLocomotionStateEvent = {
  /** The character's entity. */
  entityId: number;
  /** The character. */
  character: CharacterObject;
  /** The state it entered. */
  state: LocomotionState;
  /** The state it left. */
  prevState: LocomotionState;
};

/** A character's step event as it's shown, as the `character.stepEvent` event channel tells it:
 * at render time, once the bodies are shown at its step (the ring's item, {@link CharacterStepEvent},
 * copied). */
export type CharacterShownStepEvent = {
  /** The character's entity. */
  entityId: number;
  /** The character. */
  character: CharacterObject;
  /** What happened: `TAKE_OFF`, `LAND` or `STATE_ENTERED`. */
  type: CharacterStepEventType;
  /** The physics sub-step it happened in. */
  step: number;
  /** The vertical speed (m/s, up positive): a take-off's, a landing's before the touch (below
   * 0); 0 for a `STATE_ENTERED`. */
  verticalSpeed: number;
  /** A `STATE_ENTERED`'s new locomotion state; the state at the time for the others. */
  state: LocomotionState;
};

/** The intent's fields a controller's tick read in its last step, before it cleared the
 * per-sub-step ones: as written (a move not yet clamped to length 1, `moveForward` along the facing
 * after that step's turn). */
export type CharacterLastIntent = Pick<
  CharacterIntent,
  'moveX' | 'moveZ' | 'moveForward' | 'turn' | 'run' | 'crouch'
>;

/**
 * What happened to a character in a step (a {@link CharacterStepEvent}'s type):
 * - `TAKE_OFF`: a jump, in the step it was applied (the body leaves the ground a step or more
 *   later).
 * - `LAND`: the floor sensor touched the ground in `JUMP` or `FALL` (not while still rising in a
 *   jump), with or without a move, a hard landing that tumbles too; a step down shorter than the
 *   controller's fall state delay isn't one.
 * - `STATE_ENTERED`: the locomotion state changed.
 * - `NONE`: a slot nothing was written to yet.
 */
export type CharacterStepEventType = 'NONE' | 'TAKE_OFF' | 'LAND' | 'STATE_ENTERED';

/** One event of a character's step event ring ({@link CharacterStepEvents}): an item mutated in
 * place, so read its fields, never keep it. */
export type CharacterStepEvent = {
  /** What happened. */
  type: CharacterStepEventType;
  /** The physics sub-step it happened in (`getPhysicsSubStepIndex`): the snapshot stamped
   * `step + 1` is the first to show it. */
  step: number;
  /** The vertical speed (m/s, up positive): a `TAKE_OFF`'s, set by the jump; a `LAND`'s, the
   * body's before the touch (below 0); 0 for a `STATE_ENTERED`. */
  verticalSpeed: number;
  /** A `STATE_ENTERED`'s new locomotion state; the state at the time for the others. */
  state: LocomotionState;
};

/**
 * A character's last step events, a ring of preallocated items written by its controller's tick,
 * so a reader at render time sees what happened between two frames (a one-step jump, a
 * landing's speed). Item `seq` (0 for the first event ever pushed) is
 * `items[seq % items.length]` while `seq >= written - items.length`: a reader keeps the `written`
 * it read up to and reads from there, or through `getCharacterStepEvent`, which says when an item
 * was overwritten (more events than the ring holds since the last read, eg. in a long frame).
 */
export type CharacterStepEvents = {
  /** How many events were ever pushed. */
  written: number;
  /** The ring's items, each mutated in place. */
  readonly items: readonly CharacterStepEvent[];
};

/**
 * The facts a character controller's `state` gives the animation graph (and any reader at render
 * time), on top of its locomotion state: what the controller's step saw that the body's pose
 * doesn't keep. The intent's moves and turn are cleared after every step, so they read zero at
 * render time; a jump's step and a landing's speed happen between frames. `DynamicCharacterState`
 * has them all.
 */
export type CharacterMotionFacts = {
  /** What the body is doing (see {@link LocomotionState}). */
  locomotionState: LocomotionState;
  /** The physics sub-step `locomotionState` last changed in (-1 before the first change). */
  locomotionStateStep: number;
  /** The intent as the last step read it. */
  lastIntent: CharacterLastIntent;
  /** The last step events: take-offs, landings, locomotion state changes. */
  events: CharacterStepEvents;
  /** How fast the character turns by itself (rad/s, positive left, counter-clockwise from above):
   * the controller's own turn per step (a turn input, a yaw to face, the move direction), not a
   * moving platform's spin, smoothed over about 0.1 s. */
  yawRate: number;
};

/**
 * Who moves the character's body:
 * - `CONTROLLED`: the controller (velocities, turning, upright rotation lock).
 * - `PHYSICS_ONLY`: physics alone (eg. a knock-back). The controller applies no velocities,
 *   torques or rotation locks, and starts no tumbling, but keeps its data and locomotion state up
 *   to date (`TUMBLE`).
 * - `HELD`: the controller keeps the body upright and where it stands, as `CONTROLLED` with no
 *   input: the intent's moves, turn, `faceYaw`, jump and crouch are ignored (the per-step ones
 *   still cleared as read), no tumble starts, and the capsules grip. Other bodies still meet it,
 *   and a tumble already going on gets up as usual. A visual ragdoll's character is held.
 * - `DETACHED`: the body is out of the simulation (disabled): nothing meets it and it doesn't
 *   move. The controller keeps its data; its locomotion state is `TUMBLE`. A simulated ragdoll's
 *   character is detached.
 *
 * From `PHYSICS_ONLY` or `DETACHED` into `CONTROLLED` or `HELD` the character gets up first (the
 * getting-up path, `GET_UP`), and so does a change with a place (`CharacterControlModeOptions`);
 * between `CONTROLLED` and `HELD` nothing else changes.
 */
export type CharacterControlMode = 'CONTROLLED' | 'PHYSICS_ONLY' | 'HELD' | 'DETACHED';

/** Where `setControlMode`'s place puts a character's body: upright, in world space. */
export type CharacterPlace = {
  /** The body's position (its origin: the capsule's centre for `HUMANOID_CAPSULE`). */
  position: { x: number; y: number; z: number };
  /** The facing, radians about +y, 0 facing +x (the controller's `charRotation`). */
  yaw: number;
};

/** `setControlMode`'s options, read when the controller applies the change. */
export type CharacterControlModeOptions = {
  /**
   * Into `CONTROLLED` only: the body is moved there upright with its velocities and forces reset
   * (through `setTransform`, so the render interpolation shows the jump, no streak), then the
   * character gets up (`GET_UP`). Upright already, it turns nothing: the state lasts
   * `gettingUpDuration`, the time a brain's moves wait. Eg. a ragdoll's get-up, the capsule put
   * where the get-up clip ends.
   */
  place?: CharacterPlace;
};

/** Configuration values by key (a controller's, or a brain's suggested defaults). */
export type CharacterConfigValues = Readonly<Record<string, number | boolean | string>>;

/**
 * A controller's configuration: its live values, and how to edit them from outside (eg. the debug
 * tools). Without `onChange`'s recomputing, a value is read live and nothing derives from it.
 * @template TValues the controller's configuration values (eg. `DynamicCharacterConfig`)
 */
export type CharacterControllerConfig<
  TValues extends object = Record<string, number | boolean | string>,
> = {
  /** The live values, read by the controller from its next tick. Write a key, then call
   * `onChange` with it. */
  values: TValues;
  /** The values as the character was created with them (the brain's defaults included): what the
   * scene's code asked for, before any debug edit. Frozen. */
  initial: Readonly<TValues>;
  /** Keys only read at creation (eg. sized into the colliders): writing them changes nothing until
   * the body is rebuilt. */
  bakedKeys: ReadonlySet<string>;
  /** Call it after writing a key of `values`: recomputes what the controller derives from it (eg.
   * the dynamic character's `maxWalkableAngleCos`). A key nothing is derived from is a no-op. */
  onChange: (key: string) => void;
  /** Sets each value whose key the character's creation options didn't give (a brain's
   * {@link ActorBrain.configDefaults}), then recomputes what derives from it. */
  applyDefaults?: (values: CharacterConfigValues) => void;
};

/**
 * What moves a character (eg. createDynamicCharacter's controller, of kind `'DYNAMIC_CHARACTER'`):
 * the actor controller contract, with the character's data and diagnostics.
 * @template TState what the tick writes (eg. `DynamicCharacterState`)
 * @template TConfig the configuration values (eg. `DynamicCharacterConfig`)
 * @template TInternal the tick's memory (eg. `DynamicCharacterInternal`)
 */
export type CharacterController<
  TState extends object = Record<string, unknown>,
  TConfig extends object = Record<string, number | boolean | string>,
  TInternal extends object = Record<string, unknown>,
> = ActorController<CharacterIntent> & {
  /** What the tick writes every step (read-only from outside). The nested objects are mutated in
   * place: re-read them, never keep one expecting a snapshot. */
  state?: Readonly<TState>;
  /** The configuration values and how to edit them from outside. */
  config?: CharacterControllerConfig<TConfig>;
  /** The tick's memory between steps (read-only, diagnostics only). */
  internal?: Readonly<TInternal>;
  /** The body and the probes' last results, for diagnostics and the animation's floor (its
   * `groundGap`, read by field names; read-only). */
  probes?: Readonly<CharacterProbes>;
};

/** A character's registry entry: the data of its entity's `CHARACTER` component. */
export type CharacterObject = {
  /** The character's id: the public handle (`getCharacterById`, `deleteCharacter`). */
  id: string;
  /** A display name (the debug tools show it). */
  name?: string;
  /** The body's kind, from its body plan (eg. `'HUMANOID'`). Data, not a code path: switch on it
   * in game code. */
  bodyKind: string;
  /** The character's entity: the visual's, with the physics components. */
  entityId: number;
  /** App id of the visual root (the Object3D the body moves). */
  visualId: string;
  /** What the character wants to do this sub-step: write it to drive the character. */
  intent: CharacterIntent;
  /** Who moves the body. Change it with `setControlMode`: the controller applies it on its next
   * tick. */
  controlMode: CharacterControlMode;
  /**
   * The place `setControlMode` gave with the mode (a copy), taken and cleared by the controller's
   * tick when it applies the change.
   * @internal
   */
  controlPlace?: CharacterPlace;
  /** Set by the controller's creator once the character exists (until then nothing ticks). */
  controller?: CharacterController;
  /** What writes the intent once per step, before the controller ticks (eg. a player brain on
   * an action map). None: code drives the character. Switch it with `setCharacterBrain`. */
  brain?: ActorBrain<CharacterIntent>;
};
