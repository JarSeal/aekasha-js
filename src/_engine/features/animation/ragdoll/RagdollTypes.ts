// A ragdoll instance's types (p406 Phase 3, K1-K9): an animated instance's ragdoll, its bodies and
// joints made once and pooled (disabled until a start), the options of its calls, and the slots of
// its numbers and of a start's root state. Import-free but for types.
import type * as THREE from 'three/webgpu';
import type { CharacterObject } from '../../character/CharacterTypes';
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import type { PhysVector } from '../../physics/types/PhysicsCommonTypes';
import type { AnimationClipRef } from '../AnimationTypes';
import type { RagdollGetUpStart } from './RagdollGetUp';
import type { RagdollPlan, RagdollPlanOptions } from './RagdollPlan';
import type { RagdollSegmentId } from './RagdollSegments';

/**
 * How a ragdoll lives in the world:
 * - `VISUAL`: presentation only. Its bodies meet fixed and kinematic bodies and each other, never
 *   a dynamic body or a character (a collider's `visualGroup`), and the determinism probe leaves
 *   them out, so the rest of the simulation steps as it would without it. Started from any code.
 * - `SIMULATED`: a world object that pushes and is pushed, started and stopped at the physics step
 *   from the step's state, so it's deterministic on `MAIN_THREAD`.
 */
export type RagdollMode = 'VISUAL' | 'SIMULATED';

/** What `createRagdollAsync` makes an instance's ragdoll from. */
export type CreateRagdollOptions = {
  /** The ragdoll's mode: its bodies are made for it. */
  mode: RagdollMode;
  /** The body plan, made with `createRagdollPlan` on the instance's rig (its bones are the rig's
   * indices). Default: the rig's own, from its roles, its skinned meshes and its rig JSON's
   * `ragdoll` (the scene's data must list the rig). */
  plan?: RagdollPlan;
  /** The default plan's options (ignored with `plan`). */
  planOptions?: RagdollPlanOptions;
  /** The instance's world (default: the default world, the only one with physics). */
  world?: ECSWorld;
};

/** One body of an instance's ragdoll: its segment and its physics entity. */
export type RagdollBody = {
  /** The segment it stands for. */
  readonly segment: RagdollSegmentId;
  /** Its physics entity (a group, no mesh), the body's pose its transform. */
  readonly entityId: number;
};

/**
 * The pose a ragdoll's bodies start in:
 * - `'SHOWN'`: the instance's pose as last shown, each body moving as its bone did over the last
 *   posed frames (`VISUAL` only: the shown pose is the frame's, not the step's).
 * - `'REFERENCE'`: the plan's standing posture (arms down), the pelvis where the rest pose has it,
 *   placed by the instance's root and mount.
 * - `{ clip, time }`: the clip's pose at `time` seconds, its root's travel left out, placed the same.
 *
 * `REFERENCE` and a clip start with the root's body's velocity (none without one).
 */
export type RagdollStartPose = 'SHOWN' | 'REFERENCE' | { clip: AnimationClipRef; time: number };

/** A push at a ragdoll's start (or on one already going). */
export type RagdollImpulse = {
  /** The impulse, N·s in world space. */
  value: PhysVector;
  /** The segment whose body takes it, at its centre. Default: every body, by its share of the
   * mass, so each changes by the same velocity. */
  segment?: RagdollSegmentId;
};

/** What every `startRagdollAsync` takes. */
type StartRagdollCommon = {
  /** A push at the start, or on a ragdoll already going. */
  impulse?: RagdollImpulse;
  /** Seconds the pose blends from the animation's to the bodies' (default 0.1). */
  blendTime?: number;
  /** The plan for a ragdoll the start has to make (no pool, or the other mode's): as
   * `createRagdollAsync`'s. */
  plan?: RagdollPlan;
  /** The default plan's options for a ragdoll the start has to make. */
  planOptions?: RagdollPlanOptions;
  /** The instance's world (default: the default world, the only one with physics). */
  world?: ECSWorld;
  /**
   * On an instance whose root is a character's (a JSON character's visual, or a graph attached
   * with `character`), whether the start hands the character's body off (default true): a
   * `SIMULATED` ragdoll's capsule leaves the simulation (`DETACHED`), a `VISUAL` one's stays where
   * it stands, held still (`HELD`), until the stop gives it back. False leaves the character as it
   * is (a ragdoll on a character still standing). Ignored on a ragdoll already going.
   */
  handOff?: boolean;
  /**
   * On a character the start hands off, when it gets up: `'MANUAL'` (the default) at the app's
   * `stopRagdoll`; `'AT_REST'`, or `{ atRest }` with its settings, by itself once the ragdoll lies
   * still, stopped at that physics step with its get-up (so on `MAIN_THREAD` a `SIMULATED` one gets
   * up at the same step on every visit). Ignored elsewhere, and on a ragdoll already going.
   */
  getUp?: 'MANUAL' | 'AT_REST' | { atRest: RagdollAtRestOptions };
};

/** When a ragdoll lies still enough to get up by itself (`getUp: { atRest }`). */
export type RagdollAtRestOptions = {
  /** Seconds after the start before it may get up (default 1.5). */
  minTime?: number;
  /** Metres: it lies still once no body's position has moved more than this over the last half
   * second (default 0.02). */
  still?: number;
};

/**
 * `startRagdollAsync`'s options: a `VISUAL` start from any code, from the shown pose by default; a
 * `SIMULATED` one inside an `APP_PHYSICS_STEP` system, from a pose the step's state places.
 */
export type StartRagdollOptions =
  | (StartRagdollCommon & {
      /** The ragdoll's mode. */
      mode: 'VISUAL';
      /** The pose the bodies start in (default `'SHOWN'`). */
      from?: RagdollStartPose;
    })
  | (StartRagdollCommon & {
      /** The ragdoll's mode. */
      mode: 'SIMULATED';
      /** The pose the bodies start in: the step's, so not `'SHOWN'`. */
      from: Exclude<RagdollStartPose, 'SHOWN'>;
    });

/** A get-up's clip slots on the instance's animation graph, by the side the ragdoll lies on. */
export type RagdollGetUpSlots = {
  /** The slot of the get-up from lying on the front (default `'getUpFront'`). */
  front?: string;
  /** The slot of the get-up from lying on the back (default `'getUpBack'`). */
  back?: string;
};

/**
 * Where a character's get-up from a ragdoll starts, and its clips' slots (`stopRagdoll`'s `getUp`).
 */
export type RagdollGetUpOptions = RagdollGetUpSlots & {
  /**
   * Where the get-up plays:
   * - `'RAGDOLL'` (the default): the capsule is put where the get-up clip ends, turned so the clip's
   *   first frame lies on the ragdoll, and the pose is handed over once the capsule shows there.
   * - `'CAPSULE'`: the capsule is left where it is (a tumble's, which the controller rights by
   *   itself); the clip plays where `UPRIGHT` puts it on the capsule, the visual turned to lie as the
   *   ragdoll lies and turning back onto the capsule's facing as the get-up's yaw eases, and the pose
   *   is handed over at once. A character the start held is given back where it stands.
   */
  at?: 'RAGDOLL' | 'CAPSULE';
};

/** How `stopRagdoll` hands the pose back, and in which world. */
export type StopRagdollOptions = {
  /** Seconds the pose blends from where the ragdoll lay back to the animation's (default 0.2). */
  blendTime?: number;
  /**
   * On a character's instance: whether it gets up by its graph's get-up clip (default true). The
   * side it lies on picks the clip (its slots, `getUpFront` and `getUpBack` by default, or these),
   * and the capsule is put where that clip ends, turned so the clip's first frame lies on the
   * ragdoll (or left where it is: `at: 'CAPSULE'`). False, or an instance without the clip: the
   * capsule under the pelvis along the trunk. Ignored on an instance that isn't a character's, and
   * (but for `at: 'CAPSULE'`) on a character the start didn't hand off.
   */
  getUp?: boolean | RagdollGetUpOptions;
  /** The instance's world (default: the default world). */
  world?: ECSWorld;
};

/**
 * How a tumble's ragdoll is pulled toward where its character's get-up will start
 * (`setRagdollOnTumble`'s `tether`): at each physics step, past `slack` on the ground, every body is
 * pushed alike toward the spot the get-up at the capsule puts the pelvis (the ground under the
 * capsule's centre plus the get-up clip's own pelvis offset, the clip by the side the ragdoll lies
 * on, turned as it lies), as a critically damped spring of time constant `time`, at most
 * `maxAcceleration`.
 */
export type RagdollTetherOptions = {
  /** Metres on the ground the pelvis may be from its spot before the pull (default 0.1). */
  slack?: number;
  /** The spring's time constant, seconds (default 0.3). */
  time?: number;
  /** The most the pull accelerates the ragdoll, m/s² (default 12: under a lying body's friction on
   * grounds of friction 1.25 and up, so it steers a fall or a roll and doesn't drag a body at rest;
   * on a slipperier ground it can drag a body lying still). */
  maxAcceleration?: number;
};

/** How a character's tumbles show as its ragdoll (`setRagdollOnTumble`). */
export type RagdollTumbleOptions = {
  /** The pull toward the tumbling capsule, or false for none (default: the tether's defaults). */
  tether?: RagdollTetherOptions | false;
};

/**
 * How a dead ragdoll rests once it lies still (`startRagdollDeathAsync`'s `rest`):
 * - `FREEZE`: its bodies leave the simulation where they lie and its pose is held, so the instance
 *   is no longer posed (no bone, graph or body work a frame) until a stop, a start or a delete.
 * - `SLEEP`: its bodies stay in the world and the physics world puts them to sleep; a hit wakes
 *   them. Each posed frame reads them.
 */
export type RagdollRest = 'FREEZE' | 'SLEEP';

/**
 * `startRagdollDeathAsync`'s options: the ragdoll's mode, the death clip's slot and notify on the
 * instance's graph, the start's pose, push and blend, and how it rests.
 */
export type StartRagdollDeathOptions = {
  /** The ragdoll's mode (default: its pooled ragdoll's; required without one). */
  mode?: RagdollMode;
  /** The instance's graph's clip slot its death AnimState plays (default `'death'`). */
  slot?: string;
  /** The clip's notify the ragdoll starts at (default `'ragdoll'`): where the knees give. */
  notify?: string;
  /** The pose the bodies start in (default: a `SIMULATED` one the clip's at the notify's time,
   * placed by the root at the step, else the plan's `'REFERENCE'`; a `VISUAL` one the shown pose,
   * moving as it moved). */
  from?: RagdollStartPose;
  /** A push at the start. */
  impulse?: RagdollImpulse;
  /** How it rests once it lies still (default `FREEZE` for `VISUAL`, `SLEEP` for `SIMULATED`). */
  rest?: RagdollRest;
  /** When it lies still enough to freeze (`rest: 'FREEZE'`). */
  atRest?: RagdollAtRestOptions;
  /** Seconds the pose blends from the animation's to the bodies' (default 0: the bodies start at
   * the clip's pose, and the graph's ragdoll AnimState would show under a blend). */
  blendTime?: number;
  /** The instance's world (default: the default world, the only one with physics). */
  world?: ECSWorld;
};

/** An instance's ragdoll as `getRagdollState` reads it. */
export type RagdollState = {
  /** Its mode. */
  mode: RagdollMode;
  /** Whether its bodies are in the simulation (started, not stopped, not frozen), or a start is
   * waiting for them to be made. */
  isActive: boolean;
  /** Whether it's dead (`startRagdollDeathAsync`, its clip playing included) until a stop. */
  isDead: boolean;
  /** Whether a dead ragdoll lies frozen (`rest: 'FREEZE'`): its bodies out of the simulation, its
   * pose held. */
  isFrozen: boolean;
  /** Whether it shows its character's tumble (`setRagdollOnTumble`). */
  isTumble: boolean;
  /** The weight the pose takes the bodies' at, 0 to 1. */
  weight: number;
  /** Its bodies' count (0 while they're being made). */
  bodyCount: number;
  /** How many of its bodies sleep while it's active (`MAIN_THREAD` only: undefined on a worker). */
  sleeping: number | undefined;
};

/**
 * Where a ragdoll is in its life: its bodies being made, made and pooled (disabled), started,
 * stopped on a character and showing its last pose until the capsule shows at the get-up's place
 * (its bodies pooled meanwhile), or dead and frozen where it lay (its bodies disabled, its pose
 * held).
 * @internal
 */
export type RagdollPhase = 'CREATING' | 'POOLED' | 'ACTIVE' | 'HANDING_BACK' | 'FROZEN';

/**
 * The side a ragdoll lies on at a stop: its get-up's.
 * @internal
 */
export type RagdollSide = 'FRONT' | 'BACK';

/**
 * A ragdoll waiting to get up at rest: its settings, the step it was first seen going at and the
 * step its bodies' positions were last taken at (`anchor`, 3 floats a body), which a body moving
 * past `still` from them takes again.
 * @internal
 */
export type RagdollAtRest = {
  /** The instance's entity (the stop's). */
  readonly entityId: number;
  /** Whether it freezes at rest (a death's `FREEZE`) rather than stopping with its get-up. */
  readonly isFreeze: boolean;
  /** Seconds from the start before it may get up. */
  readonly minTime: number;
  /** Metres a body may move and still lie still. */
  readonly still: number;
  /** The step it was first seen at (-1 until then). */
  startStep: number;
  /** The step `anchor` was taken at. */
  anchorStep: number;
  /** The bodies' positions at `anchorStep` (3 floats a body). */
  readonly anchor: Float64Array;
};

/**
 * A ragdoll's numbers' slots (`RagdollInstance.numbers`): the weight applied and aimed at and its
 * rate a second, and the shown poses' records (`VISUAL`, pooled: two slots of the bodies' world
 * poses, the latest one's index, how many are kept, each one's animation clock time), and the
 * visual's yaw a stop's get-up starts at (the world heading of the rig's +z).
 * @internal
 */
export const RAGDOLL_NUMBER = {
  WEIGHT: 0,
  TARGET: 1,
  RATE: 2,
  RECORD_LATEST: 3,
  RECORD_COUNT: 4,
  RECORD_TIME_0: 5,
  RECORD_TIME_1: 6,
  GET_UP_YAW: 7,
} as const;

/**
 * `RAGDOLL_NUMBER`'s count.
 * @internal
 */
export const RAGDOLL_NUMBER_COUNT = 8;

/**
 * A start's root state's slots (`startRagdollAsync` reads it at the call): the root's world pose
 * (its body's at the step, else its `TRANSFORM`) and scale, its body's velocities (0 without one),
 * and the presentation's mount (offset, yaw; none without one). The mount's scale is in the
 * ragdoll's.
 * @internal
 */
export const ROOT_STATE = {
  X: 0,
  QX: 3,
  SCALE: 7,
  LINVEL: 8,
  ANGVEL: 11,
  MOUNT_X: 14,
  MOUNT_YAW: 17,
} as const;

/**
 * `ROOT_STATE`'s count.
 * @internal
 */
export const ROOT_STATE_COUNT = 18;

/**
 * A tumble's ragdoll (`setRagdollOnTumble`): the character whose capsule tumbles and the tether's
 * numbers (`slack`, `time`, `maxAcceleration`; null for none).
 * @internal
 */
export type RagdollTumble = {
  /** The character's entity (its capsule's body). */
  readonly characterEntityId: number;
  /** The tether's slack, time and most acceleration, null for none. */
  readonly tether: Float64Array | null;
  /** The get-up's pelvis spots from the capsule by side (`GET_UP_SPOT`), the tether's target. */
  readonly spots: Float64Array;
  /** Whether `spots` is this tumble's (cleared at each start, written at its first pull). */
  hasSpots: boolean;
};

/**
 * `RagdollTumble.spots`' offsets: per side the get-up clip's first frame's pelvis from the clip's
 * end on the ground (x, z: the rig's frame at the ragdoll's scale) and its trunk heading.
 * @internal
 */
export const GET_UP_SPOT = { FRONT: 0, BACK: 3, COUNT: 6 } as const;

/**
 * `writeTrunkFrame`'s out slots: the ragdoll's trunk heading, and 1 on its front (0 on its back).
 * @internal
 */
export const TRUNK_FRAME = { HEADING: 0, FRONT: 1 } as const;

/**
 * A tumble's tether's numbers' slots (`RagdollTumble.tether`): `RagdollTetherOptions`' values.
 * @internal
 */
export const TETHER = { SLACK: 0, TIME: 1, MAX_ACCELERATION: 2 } as const;

/**
 * An instance's binding of its character's tumbles to its ragdoll (`AnimationData.ragdollTumble`).
 * @internal
 */
export type RagdollTumbleBinding = {
  /** The tumble's settings. */
  readonly tumble: RagdollTumble;
  /** Removes the binding's listener. */
  readonly remove: () => void;
};

/**
 * Where a death is (`RagdollDeath.state`): its clip playing toward its notify, its ragdoll's start
 * called but not yet going (a create to wait for), or dead (its ragdoll going or frozen).
 * @internal
 */
export type RagdollDeathState = 'CLIP' | 'STARTING' | 'DEAD';

/**
 * An instance's death (`AnimationData.ragdollDeath`), from `startRagdollDeathAsync` until a stop,
 * a delete or a start that failed: its character, its clip and the step schedule (counted from the
 * call's step), its start's options and its rest.
 * @internal
 */
export type RagdollDeath = {
  /** The instance's entity. */
  readonly entityId: number;
  /** Its world. */
  readonly world: ECSWorld;
  /** The ragdoll's mode. */
  readonly mode: RagdollMode;
  /** The character it rides on, null for none. */
  readonly character: CharacterObject | null;
  /** The death clip (its slot's), null for none (straight away). */
  readonly clip: AnimationClipRef | null;
  /** The notify's time in the clip (seconds): a `SIMULATED` start's pose. */
  readonly clipTime: number;
  /** Seconds from the call to the notify (its time over the AnimState's speed). */
  readonly wait: number;
  /** The notify's name's number (`getAnimationNotifyId`), -1 for none. */
  readonly notifyId: number;
  /** The call's options (the start's pose, push and blend, the rest). */
  readonly opts: StartRagdollDeathOptions;
  /** How it rests. */
  readonly rest: RagdollRest;
  /** Where it is. */
  state: RagdollDeathState;
  /** The call's step (-1 from frame code, until the first step that sees it). */
  startStep: number;
  /** The step the capsule is `DETACHED` at and a `SIMULATED` ragdoll starts at (-1 until known). */
  fireStep: number;
  /** The step a `VISUAL` ragdoll starts at if the notify never comes (-1 until known). */
  fallbackStep: number;
  /** Removes its notify listener (null for none). */
  removeListener: (() => void) | null;
  /** Resolves the call's promise: whether the ragdoll started (null once resolved). */
  settle: ((isStarted: boolean) => void) | null;
  /** The call's promise (a second call returns it). */
  readonly promise: Promise<boolean>;
};

/**
 * A fallback start waiting for its ragdoll's bodies: a stop or a later start replaces it.
 * @internal
 */
export type RagdollPendingStart = { readonly opts: StartRagdollOptions };

/**
 * An animated instance's ragdoll (`AnimationData.ragdoll`): its plan, mode, scale, its bodies'
 * entities and ids and its joints' ids, in the plan's order.
 * @internal
 */
export type RagdollInstance = {
  /** Its mode, fixed at the create (a collider's visual group is). */
  readonly mode: RagdollMode;
  /** The plan the bodies were made from. */
  readonly plan: RagdollPlan;
  /** The skin frame's uniform world scale at the create: the plan's sizes × it. */
  readonly scale: number;
  /** The visual group of a `VISUAL` ragdoll's colliders, undefined for `SIMULATED`. */
  readonly visualGroup: number | undefined;
  /** Its bodies' entities and segments, in the plan's order (filled as they're made). */
  readonly bodies: RagdollBody[];
  /** Its bodies' physics ids, in the plan's order. */
  readonly bodyIds: number[];
  /** Its joints' ids, in the plan's order. */
  readonly jointIds: number[];
  /** Its phase. */
  phase: RagdollPhase;
  /** A start waiting for the bodies (K5's fallback), null without one. */
  pendingStart: RagdollPendingStart | null;
  /** Its numbers, `RAGDOLL_NUMBER`'s slots. */
  readonly numbers: Float64Array;
  /** The shown poses' records: two slots of 7 floats a body (position, rotation), world space. */
  readonly records: Float64Array;
  /** Whether the `RAGDOLL` stage poses the instance: from a start until its weight is back at 0
   * after a stop. */
  isPosing: boolean;
  /** Its bodies' Object3Ds (their interpolated poses), in the plan's order, once made. */
  readonly bodyObjects: THREE.Object3D[];
  /** The pose (10 floats a bone) as a stop found it: what its blend back holds the body bones at. */
  readonly snapshot: Float32Array;
  /** The skinned meshes' world pose at the stop (position, rotation): where the stage holds them
   * while the root moves under them (the capsule put at the get-up's place). */
  readonly heldFrame: Float64Array;
  /** The character the start handed off (`HELD`, `DETACHED`), until the stop or a delete gives it
   * back; null for none. */
  character: CharacterObject | null;
  /** The side the last stop on a character found it lying on, null before one (or without a
   * get-up). */
  side: RagdollSide | null;
  /** The last stop's get-up clip's start (what the hand-over rebases its pose into), null
   * without one. */
  getUp: RagdollGetUpStart | null;
  /** Whether the last stop's get-up plays on the capsule where it is (`at: 'CAPSULE'`): handed
   * over at once, the drift's yaw turning the visual to lie as the ragdoll lies. */
  isGetUpAtCapsule: boolean;
  /** A tumble's ragdoll: its character and tether, from the start to the stop; null otherwise. */
  tumble: RagdollTumble | null;
  /** A start's get-up at rest (`getUp: 'AT_REST'`), or a death's freeze, null without one. */
  atRest: RagdollAtRest | null;
  /** Whether a frozen ragdoll's pose was posed and held (`FROZEN`): the evaluator then skips the
   * instance. Until then the stage poses it from the bodies' poses at the freeze's step
   * (`scratch.poses`). */
  isFrozenPosed: boolean;
  /** Scratch for a start's or a record's body poses (7 floats a body) and velocities (6). */
  readonly scratch: { readonly poses: Float64Array; readonly velocities: Float64Array };
  /** Whether it was deleted (a create in flight then undoes what it made). */
  isDeleted: boolean;
  /** The create, resolving with whether it made the ragdoll. */
  created: Promise<boolean>;
};
