// The animation graph's runtime seam (p384 Phase 2, G10): an instance's graph state, and the
// runtime (`AnimGraphRuntime.ts`, a lazy chunk `setAnimationGraphAsync` loads) the frame's
// evaluator reaches through `getAnimGraphRuntime`, as the instance spawn's chunk is reached through
// `setAnimationRuntime`. Types and a setter: a scene without a graph loads none of the runtime.
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import type {
  AnimationClipRef,
  AnimationData,
  AnimationMount,
  ClipPlayback,
  RigJointLimitDef,
  RigSocketDef,
} from '../AnimationTypes';
import type { BoneList } from '../ClipBinding';
import type { ResolvedAnimationLod } from '../AnimationLod';
import type { CompiledAnimGraph, CompiledAnimLayer } from './AnimGraphCompile';
import type { CharacterObject } from '../../character/CharacterTypes';
import type { AnimGraphDef, BoneRoleMap, ClipSetDef } from './AnimGraphTypes';
import type { CharacterFactSource } from './CharacterFacts';
import type { ClipMetadataRegistry, NamedClipSet, PlaybackCache, ResolvedSlot } from './ClipSets';
import type { FootCast } from './FootCasts';
import type { InertializationState } from './Inertialization';
import type { CompiledAnimModifier } from './PoseModifierCompile';

/**
 * What a value slot holds (`EXPRESSION`: a value's expression's result, worked out each frame).
 * @internal
 */
export const ANIM_VALUE_KIND = {
  NUMBER: 0,
  BOOL: 1,
  ENUM: 2,
  TRIGGER: 3,
  TIMER: 4,
  BUILTIN: 5,
  EXPRESSION: 6,
} as const;

/**
 * How many AnimStates a layer keeps active at once (the current one and those fading out): a
 * transition past it drops the oldest, its weight given to the next.
 * @internal
 */
export const ACTIVE_STATES = 4;

/**
 * `AnimLayerInstance.values`' slots: the seconds the layer has been in its current AnimState, the
 * current one's fade rate (weight a second, 0 when it's in at 1), how many of its outputs the
 * history holds (0-2) and the seconds between them, whether an inertialization waits for this
 * frame's pose (1), a `FROZEN` switch's held pose's weight and its fall a second, whether the
 * debugger holds it (1: its rows don't run), the layer's applied weight (0-1: its weight's value
 * eased by its `weightBlendTime`), and the action its current AnimState plays (an index into the
 * graph's `actions`, -1 for none: what its next switch ends or cuts).
 * @internal
 */
export const LAYER_VALUE = {
  TIME_IN_STATE: 0,
  FADE_RATE: 1,
  HISTORY: 2,
  PREVIOUS_DT: 3,
  INERTIALIZE: 4,
  FROZEN_WEIGHT: 5,
  FROZEN_RATE: 6,
  HELD: 7,
  WEIGHT: 8,
  ACTION: 9,
} as const;

/**
 * How many slots `AnimLayerInstance.values` has.
 * @internal
 */
export const LAYER_VALUE_COUNT = 10;

// p385 L18, L26, L35; p405 Phase 4
/**
 * `AnimGraphInstance.drift`'s slots: the drift (the visual's yaw less the body's, radians, positive
 * left), the body's shown yaw last read, and whether it was read (1); the tilt's weight (0-1) and
 * the rate it moves at (a second: 1 / the last switch's duration on the base layer, Infinity for
 * an instant one), and its target in the root's space: a rotation (x, y, z, w) and a move; the
 * move the tilt last wrote into the presentation (`MOVE_X`-`MOVE_Z`, the root's space); the
 * height (metres up in the world, eased), whether it was set (1), and its move in the root's space
 * (`HEIGHT_X`-`HEIGHT_Z`). The presentation's drift move is the tilt's + the height's. Then a
 * `LEAN` AnimState's lean, eased: the direction the visual's up leans toward in the root's ground
 * plane × its angle (radians), `LEAN_X` and `LEAN_Z`; and what it's worked out from: the
 * character's ground velocity last seen (`VELOCITY_X`, `VELOCITY_Z`), the seconds since it changed,
 * its turn rate then (rad/s, positive left, `TURN`) and how long that's held (s, `TURN_WINDOW`).
 * @internal
 */
export const DRIFT = {
  YAW: 0,
  BODY: 1,
  HAS_BODY: 2,
  TILT_WEIGHT: 3,
  TILT_RATE: 4,
  TILT_X: 5,
  TILT_Y: 6,
  TILT_Z: 7,
  TILT_W: 8,
  PLACE_X: 9,
  PLACE_Y: 10,
  PLACE_Z: 11,
  MOVE_X: 12,
  MOVE_Y: 13,
  MOVE_Z: 14,
  HEIGHT: 15,
  HAS_HEIGHT: 16,
  HEIGHT_X: 17,
  HEIGHT_Y: 18,
  HEIGHT_Z: 19,
  LEAN_X: 20,
  LEAN_Z: 21,
  VELOCITY_X: 22,
  VELOCITY_Z: 23,
  VELOCITY_TIME: 24,
  TURN: 25,
  TURN_WINDOW: 26,
} as const;

/**
 * How many slots `AnimGraphInstance.drift` has.
 * @internal
 */
export const DRIFT_COUNT = 27;

// p385 L19
/**
 * `AnimGraphInstance.travel`'s slots: the root's last ground position (x, z of its world matrix),
 * whether it was read (1), and the ground path it has gone since (metres, the odometer a distance
 * match reads).
 * @internal
 */
export const TRAVEL = { X: 0, Z: 1, HAS: 2, PATH: 3 } as const;

/**
 * How many slots `AnimGraphInstance.travel` has.
 * @internal
 */
export const TRAVEL_COUNT = 4;

/**
 * `AnimLayerInstance.distanceMatches`' slots per AnimState: the odometer's path at its entry (a
 * pivot's: at its turn), its stage (0 entered: its next advance jumps to its distance; 1 running;
 * 2 a pivot past its turn) and the least distance left seen (a pivot's turn is where it grows).
 * @internal
 */
export const DISTANCE_MATCH = { ENTRY: 0, STAGE: 1, LEAST: 2 } as const;

/**
 * How many slots each AnimState has in `AnimLayerInstance.distanceMatches`.
 * @internal
 */
export const DISTANCE_MATCH_COUNT = 3;

/**
 * A Body layer of an instance's graph: its machine's state and its pose.
 * @internal
 */
export type AnimLayerInstance = {
  readonly layer: CompiledAnimLayer;
  /** Its Bone mask's weight per bone, null for every bone at 1. */
  readonly mask: Float32Array | null;
  /** An additive layer's reference pose (the rig's rest pose, or a clip's: sampled again in place
   * when a clip set changes its slot), null otherwise. */
  readonly reference: Float32Array | null;
  /** Per AnimState, the reference it names (the rest pose or a slot's; null for its layer's, or
   * its own clip's, which its playback has), null for a layer whose AnimStates name none and turn
   * none. */
  stateReferences: readonly (Float32Array | null)[] | null;
  /** Per AnimState, its difference's turn as read at its last fresh entry (radians), null with
   * `stateReferences`. */
  readonly turns: Float64Array | null;
  /** Its resolved pose: the instance's own `pose` for the base layer. */
  readonly pose: Float32Array;
  /** The active AnimStates, oldest first, the last the current: each one's index, weight and
   * phase (normalized: 1 a clip's length, counting on past 1 while it loops). */
  readonly activeStates: Int16Array;
  readonly activeWeights: Float64Array;
  readonly activePhases: Float64Array;
  activeCount: number;
  /** {@link LAYER_VALUE}'s slots. */
  readonly values: Float64Array;
  /** Per AnimState, a playback per clip it plays (a blend space's in its points' order): its slot's
   * variant drawn when the AnimState last started. */
  readonly playbacks: readonly ClipPlayback[][];
  /** Per AnimState and clip position, its slot's variants' playbacks (one without variants). */
  readonly variants: (readonly ClipPlayback[])[][];
  /** Per AnimState, each clip's weight in it (a blend space's, else 1). */
  readonly pointWeights: readonly Float32Array[];
  /** Per AnimState, its speed match's playback rate (1 without a `match`) and its stride ratio:
   * the rate it wanted over the rate clamped (1 inside the clamp), for a `STRIDE_WARP`; written as
   * it advances. */
  readonly stateRates: Float64Array;
  readonly strideRatios: Float64Array;
  /** Per AnimState, its distance match's state ({@link DISTANCE_MATCH}'s slots, each
   * `DISTANCE_MATCH_COUNT`), null for a layer without one. */
  readonly distanceMatches: Float64Array | null;
  /** The Transition table row that fired last (its index in the table), -1 for none yet. */
  lastRow: number;
  /** Its last output (the resolved pose after its switch, before the combine) and the one before:
   * where an `INERTIALIZE` or `FROZEN` switch starts from. Swapped each frame. */
  previous: Float32Array;
  beforePrevious: Float32Array;
  /** Its `INERTIALIZE` switches' curves. */
  readonly inertia: InertializationState;
  /** The pose a `FROZEN` switch holds, null for a layer without a `FROZEN` row. */
  readonly frozen: Float32Array | null;
  /** The bones it samples, resolves, inertializes and combines (`BoneLists.ts`: its mask's that
   * the instance animates, in `MESH` with their ancestors; the base's every bone a clip tracks or a
   * list holds; less an animation LOD level's drop), null for every bone. Made at the attach and
   * at a clip set's swap; a LOD level's swapped in at a pose. */
  bones: BoneList | null;
};

/**
 * A pose modifier's type (`AnimModifierType`), as a compiled modifier holds it. Here rather than
 * with the compile, so the entry's readers (`getAnimFootLock`) name it without the runtime's code.
 * @internal
 */
export const ANIM_MODIFIER = {
  STRIDE_WARP: 0,
  ORIENTATION_WARP: 1,
  FOOT_LOCK: 2,
  FOOT_IK: 3,
  AIM_YAW: 4,
  TWO_BONE_IK: 5,
  CHAIN_IK: 6,
  LIMB_CLAMP: 7,
  LOOK_AT: 8,
  AIM_IK: 9,
  HAND_IK: 10,
  SPRING_CHAIN: 11,
  JIGGLE: 12,
} as const;

/**
 * `AnimModifierInstance.values`' slots, what a modifier did in the last frame (the debug views'):
 * its weight (0: skipped), then a `STRIDE_WARP`'s stride ratio applied and pelvis drop (metres),
 * an `ORIENTATION_WARP`'s turn, the move's angle from the visual's facing (the drift taken out)
 * and its clips' (radians, positive left; the angles NaN without a move or a clip that travels),
 * a `FOOT_LOCK`'s per foot (the left's, then the right's `FOOT_SIDE` on): its planted share
 * (0-1), its lock's weight (0-1: 1 held, falling while it blends back) and its stretch (metres in
 * the world from the pose's foot to its lock, 0 unlocked), and its pelvis drop; a `FOOT_IK`'s per
 * foot its planted share, its lift (metres in the world from the pose's foot to its target, NaN
 * without a floor) and its tilt (radians toward the floor's normal), and its pelvis drop (metres in
 * the world, eased); an `AIM_YAW`'s turn and the aim against the visual's facing before its clamp
 * (radians, positive left); a `TWO_BONE_IK`'s or a `CHAIN_IK`'s miss (the solve's, before the
 * weight's blend: rig units from the end or the tip to the target; NaN while its target is unset)
 * and the iterations it took (a chain's; 0 for two bones); a `LIMB_CLAMP`'s lift per end from
 * `LIMB_LIFT` on (the head, the left hand, the right hand, the left foot, the right foot: metres
 * up in the world, × the weight; 0 over its margin, NaN not clamped: no floor, not in its `bones`
 * or not mapped); a `LOOK_AT`'s target's angle from the visual's forward (radians, NaN unset), its
 * eased weight (0-1), its head's miss (radians from where the head looks to the goal, after the
 * chain: what the limits left) and its eyes' larger miss (NaN without eyes); an `AIM_IK`'s
 * barrel's error before it (the angle from the barrel to the direction from the muzzle to the aim
 * point, and its yaw and pitch, positive left and up), the correction it turned the barrel by
 * and the barrel's miss after it (before the weight's blend), radians, NaN while not run; a
 * `HAND_IK`'s miss as a `TWO_BONE_IK`'s, its gap (rig units from the hand, or its tip, to the
 * target before the solve: how far the pose missed; NaN while not run) and its share (its states'
 * share of the layer's blend × its curves', 0-1), and with a wall where it is against it (`HAND_WALL`,
 * `HandIk.ts`') and its place's distance from the shoulder in the arm's lengths (`HAND_REACH`, NaN
 * without a wall); a `SPRING_CHAIN`'s steps this frame (its fixed rate's), its shown tip's
 * distance from the pose's (metres in the world), the most points a collider pushed in one of its steps this frame and
 * whether it started afresh this frame (1: a settle, a teleport, weight 0 before); a `JIGGLE`'s
 * steps this frame, its shown origin's distance from the pose's (metres in the world), its shown
 * direction's angle from the pose's (radians) and whether it started afresh this frame. An IK
 * modifier's, a `SPRING_CHAIN`'s, a `JIGGLE`'s, a `LIMB_CLAMP`'s, a
 * `LOOK_AT`'s and an `AIM_IK`'s weight is the applied one: × its layer's (a `LIMB_CLAMP`'s × its
 * states' share too, a `HAND_IK`'s × its share, a `LOOK_AT`'s × its eased weight), 0 while an IK
 * modifier's target is unset (an `AIM_IK`'s barrel too, or on a bone its spine doesn't move).
 * @internal
 */
export const MODIFIER_VALUE = {
  WEIGHT: 0,
  STRIDE: 1,
  PELVIS_DROP: 2,
  YAW: 1,
  MOVE_YAW: 2,
  CLIPS_YAW: 3,
  FOOT_SHARE: 1,
  FOOT_LOCK: 2,
  FOOT_STRETCH: 3,
  FOOT_SIDE: 3,
  LOCK_DROP: 7,
  FOOT_LIFT: 2,
  FOOT_TILT: 3,
  IK_DROP: 7,
  AIM_TURN: 1,
  AIM_ANGLE: 2,
  IK_MISS: 1,
  IK_ITERATIONS: 2,
  LIMB_LIFT: 1,
  LOOK_ANGLE: 1,
  LOOK_EASE: 2,
  LOOK_MISS: 3,
  LOOK_EYE_MISS: 4,
  AIM_ERROR: 1,
  AIM_ERROR_YAW: 2,
  AIM_ERROR_PITCH: 3,
  AIM_CORRECTION: 4,
  AIM_MISS: 5,
  HAND_GAP: 3,
  HAND_SHARE: 4,
  HAND_WALL: 5,
  HAND_REACH: 6,
  SPRING_STEPS: 1,
  SPRING_OFFSET: 2,
  SPRING_HITS: 3,
  SPRING_RESET: 4,
  JIGGLE_STEPS: 1,
  JIGGLE_OFFSET: 2,
  JIGGLE_ANGLE: 3,
  JIGGLE_RESET: 4,
} as const;

/**
 * How many slots `AnimModifierInstance.values` has.
 * @internal
 */
export const MODIFIER_VALUE_COUNT = 8;

// p401 D3
/**
 * Where an IK target's place comes from (`TARGET.SOURCE`): unset, a world transform, an entity's
 * Object3D, or a bone of an animated instance (this one or another).
 * @internal
 */
export const TARGET_SOURCE = { NONE: 0, WORLD: 1, ENTITY: 2, BONE: 3 } as const;

/**
 * An IK target's slots in `AnimGraphInstance.targets` (`TARGET_FLOATS` a target, in the graph's
 * `targets` order): its `TARGET_SOURCE`; an entity target's entity, a bone target's instance (-1
 * this one) and bone; whether a world target gave a rotation (1); a world target's position and
 * rotation; where the target was last read, in the world (`getAnimationTarget`'s; NaN before);
 * whether it has an offset (1) and the offset (16 floats, column-major: a socket's × the call's).
 * @internal
 */
export const TARGET = {
  SOURCE: 0,
  ENTITY: 1,
  BONE: 2,
  HAS_ROTATION: 3,
  X: 4,
  Y: 5,
  Z: 6,
  QX: 7,
  QY: 8,
  QZ: 9,
  QW: 10,
  READ_X: 11,
  READ_Y: 12,
  READ_Z: 13,
  HAS_OFFSET: 14,
  OFFSET: 15,
} as const;

/**
 * How many slots each target has in `AnimGraphInstance.targets`.
 * @internal
 */
export const TARGET_FLOATS = 31;

/**
 * A pose modifier on an instance: its bones by role, the bones whose mesh transforms it reads,
 * and what it did last.
 * @internal
 */
export type AnimModifierInstance = {
  readonly modifier: CompiledAnimModifier;
  /** Its roles' bones in the rig, in `ANIM_MODIFIER_ROLES`' order (-1: an optional one the rig
   * lacks). */
  readonly bones: Int16Array;
  /** Its bones and their ancestors, parents first: the mesh transforms it reads. */
  readonly chain: Int16Array;
  /** {@link MODIFIER_VALUE}'s slots. */
  readonly values: Float64Array;
  /** Its applied weight, one slot: its weight's value eased by its `weightBlendTime` (NaN before
   * its first frame and after a settle: its value at once). */
  readonly applied: Float64Array;
  /** What it keeps from frame to frame (a `FOOT_LOCK`'s locks, a `FOOT_IK`'s drop, a `LOOK_AT`'s
   * eases; an `AIM_IK`'s barrel as the frame left it, the draw's; a `HAND_IK`'s tip and target,
   * with a wall its plane and contact, `HandIk.ts`' `HAND_STATE` and `HAND_WALL_STATE`; a
   * `SPRING_CHAIN`'s points and colliders' ends, `SpringChain.ts`' `SPRING_STATE`; a `JIGGLE`'s
   * two points, `JiggleSpring.ts`' `JIGGLE_STATE`), null for a stateless one. */
  readonly state: Float64Array | null;
  /** What it measured on the rig's rest pose at the attach (a `FOOT_IK`'s feet's and toes'
   * heights, then its legs' lengths; a `LIMB_CLAMP`'s feet's and toes' heights; rig units; a
   * `LOOK_AT`'s look's axes of the head and the eyes, `LookAt.ts`' `LOOK_REST`; a `HAND_IK` with a
   * wall's arm's length), null for none. */
  readonly rest: Float64Array | null;
  /** An IK modifier's solve array, its settings written at the attach (`PoseIK.ts`' `TWO_BONE`
   * for a `TWO_BONE_IK`, `IK_SOLVE` for a `CHAIN_IK`: its tip, iterations, tolerance, step;
   * `SpringChain.ts`' `SPRING_SOLVE` for a `SPRING_CHAIN`: its gravity, stiffness, damping, step,
   * radius, tip and colliders; `JiggleSpring.ts`' `JIGGLE_SOLVE` for a `JIGGLE`), null for another
   * type. */
  readonly solve: Float64Array | null;
  /** A `CHAIN_IK`'s (a `SPRING_CHAIN`'s) joint limit records in its path's order, a `LOOK_AT`'s in its bones' order
   * (`PoseIK.ts`' `JOINT_LIMIT_FLOATS` a bone: the rig's `limits` over the humanoid defaults), null
   * for another type. */
  readonly limits: Float64Array | null;
  /** A `FOOT_IK`'s casts with `floor: 'CASTS'` (`FootCasts.ts`): the left foot's, then the right's;
   * a `LIMB_CLAMP`'s: one per end, by `LIMB`; a `HAND_IK` with a wall's: one per ray
   * (`HAND_WALL_RAYS`); null for another type or floor. */
  readonly casts: readonly FootCast[] | null;
  /** Why it never runs on this rig (a `HAND_IK` whose tip socket the rig lacks: warned at the
   * attach), its values held at 0; undefined: it runs. */
  readonly off?: string;
};

/**
 * An instance's graph (`AnimationData.graph`): the compiled graph, its values and its layers.
 * @internal
 */
export type AnimGraphInstance = {
  readonly graph: CompiledAnimGraph;
  /** The instance's entity (its `ANIMATION` root), -1 when the attach wasn't given it: its action
   * events' `entityId`. */
  readonly entityId: number;
  /** Per action of the graph, a `requestAnimationAction`'s wait: the seconds left (0: its next
   * evaluation only), -1 for none waiting. */
  readonly actionWaits: Float64Array;
  /** How many of `actionWaits` wait (0: the frame skips them). */
  actionsWaiting: number;
  /** Per action, whether an AnimState naming it started in this evaluation (a request taken). */
  readonly actionStarts: Uint8Array;
  /** The Facts, Vars and built-ins, by the graph's value slots. */
  readonly values: Float64Array;
  /** The conditions' stack. */
  readonly stack: Float64Array;
  readonly layers: readonly AnimLayerInstance[];
  /** Its pose modifiers, in their order. */
  readonly modifiers: readonly AnimModifierInstance[];
  /** Its IK targets' slots ({@link TARGET}'s, `TARGET_FLOATS` each, in the graph's `targets`
   * order), every one unset at the attach. */
  readonly targets: Float64Array;
  /** How many of its targets read another entity (an entity's, or a bone of another instance):
   * the frame's evaluator poses it after the instances without, so they read this frame's poses. */
  lateTargets: number;
  /** The modifiers' bones' transforms in the root's space (`PoseMath.ts`' `MESH_FLOATS` a bone of
   * the rig), null without modifiers. */
  readonly modifierMesh: Float64Array | null;
  /** The morph target weights of the layers above the base (not used: the base's are the
   * instance's). */
  readonly morphScratch: Float32Array;
  /** The character whose state fills its Facts, null for none (yet). */
  character: CharacterFactSource | null;
  /** The entity whose `CHARACTER` the evaluation binds as `character` once a create puts it
   * there (a scene JSON's character), -1 for none or once bound. */
  characterRoot: number;
  /** Whether its clips play in place (an instance with skins). */
  readonly inPlace: boolean;
  /** Its clip sets by name, in priority order (the last over the others), over `clips`. */
  readonly clipSets: NamedClipSet[];
  /** The clips the attach gave by slot, under the sets. */
  readonly clips: Readonly<Record<string, AnimationClipRef>> | undefined;
  /** Each of the graph's clip slots as resolved now, by its slot index. */
  slots: readonly ResolvedSlot[];
  /** Its playbacks, by place and clip: a set swapped back finds its own. */
  readonly playbackCache: PlaybackCache;
  /** Where its clips' metadata is registered: the page's registry, or the attach's own. */
  readonly metadata: ClipMetadataRegistry;
  /** The seeded stream its variants are drawn from: `anim:<id>`. */
  readonly streamName: string;
  /** The rig's bone per role it was attached with (its masks' and its notifies' roles). */
  readonly roles: BoneRoleMap | undefined;
  /** The scale its visual shows its rig at (its mount's, 1 unscaled): a speed match takes its
   * clips' speeds × it. */
  visualScale: number;
  /** The mount the attach gave: over a character's derived one when its character binds. */
  readonly mount: AnimationMount | undefined;
  /** Start from the current values at the next evaluation: every layer in its entry AnimState,
   * its rows run without fades (a new graph, or one shown again after it was hidden). */
  needsSettle: boolean;
  /** Advanced off screen without a pose (an animation LOD's off-screen frames) since its last
   * pose: the next one starts its pose modifiers, tilt and height afresh. */
  wasAdvanced: boolean;
  /** Each layer's bone list with no bone dropped (`BoneLists.ts`), by layer. */
  fullBones: readonly (BoneList | null)[];
  /** Per level of `lodBonesFor`, each layer's list less the level's drop (a level dropping
   * nothing: `fullBones`), null until a def with drops applies. */
  lodBones: readonly (readonly (BoneList | null)[])[] | null;
  /** The animation LOD def `lodBones` were made for. */
  lodBonesFor: ResolvedAnimationLod | null;
  /** Pose every bone at the next pose (a settle, the first pose after an off-screen advance, a
   * clip set's swap), so the bones a LOD level drops hold a pose of now. */
  needsFullBones: boolean;
  /** The visual's yaw against its root's ({@link DRIFT}'s slots). */
  readonly drift: Float64Array;
  /** Its root's ground path ({@link TRAVEL}'s slots). */
  readonly travel: Float64Array;
};

/**
 * What an instance's graph is made with.
 * @internal
 */
export type AnimGraphAttachOptions = {
  /** The instance's entity, for its action events (default -1). */
  entityId?: number;
  /** Clips by slot, under the clip sets. */
  clips?: Readonly<Record<string, AnimationClipRef>>;
  /** Clip sets by name, in priority order (the last over the others). */
  clipSets?: Readonly<Record<string, ClipSetDef>>;
  /** The instance's name for its variants' stream (`anim:<id>`) without a character. */
  id?: string;
  /** The rig's bone per role, for the Bone masks' roles. */
  roles?: BoneRoleMap;
  /** The rig's joint limits by role or bone name (its `*.rig.json`'s), over the humanoid
   * defaults: a `CHAIN_IK`'s. */
  limits?: Readonly<Record<string, Readonly<RigJointLimitDef>>>;
  /** The rig's named sockets (its `*.rig.json`'s): a `CHAIN_IK`'s `tip` by name. */
  sockets?: Readonly<Record<string, RigSocketDef>>;
  /** The character whose controller's state fills the Facts named as its source's. */
  character?: CharacterObject;
  /** Without `character`: the entity whose `CHARACTER` fills them once it's there (-1: none). */
  characterRoot?: number;
  /** Where its skinned meshes sit in the root: over the character's body's (once it's bound), or
   * the mount itself without a character; neither leaves the instance's as it is. */
  mount?: AnimationMount;
  /** A registry of its own for its clip sets' metadata (the animation editor's sandbox), read in
   * debug builds only; default the page's. */
  metadata?: ClipMetadataRegistry;
};

// p388 D10
/**
 * What the graph runtime's `evaluate` did: skipped (hidden: its root or an ancestor isn't
 * visible), posed, or advanced without a pose (off screen).
 * @internal
 */
export const ANIM_EVALUATED = { HIDDEN: 0, POSED: 1, ADVANCED: 2 } as const;

/**
 * The graph runtime's lazy chunk, as the frame's evaluator and the graph's calls see it.
 * @internal
 */
export type AnimGraphRuntime = {
  /** Compiles a graph, binds it to the instance and makes its state (`data.graph`), the clip
   * player's clips cleared: null, or why it couldn't. */
  attach: (data: AnimationData, graph: AnimGraphDef, opts: AnimGraphAttachOptions) => string | null;
  /** Puts a clip set under a name on an instance's graph (null: takes it off) and resolves the
   * slots again, the layers whose shown AnimStates changed inertialized over `blend` seconds:
   * null, or why it couldn't (nothing changed then). */
  setClipSet: (
    data: AnimationData,
    name: string,
    set: ClipSetDef | null,
    blend: number
  ) => string | null;
  /** The debugger's force: a layer into an AnimState (any part of a Phrase) alone at once, as a
   * row of no duration enters it, its rows held (`hold`) or running; -1 enters none, the hold
   * set or released. Null, or why it couldn't. */
  forceState: (data: AnimationData, layer: number, state: number, hold: boolean) => string | null;
  /** Runs an instance's graph for the frame (`stepDelta`'s advance) into its pose and morph
   * target weights, or with `isAdvanceOnly` (off screen) its Facts, values, layers' advance, rows
   * and actions alone, its switches dropped: what it did, an `ANIM_EVALUATED`. */
  evaluate: (
    world: ECSWorld,
    data: AnimationData,
    entityId: number,
    isListening: boolean,
    isNotifying: boolean,
    isAdvanceOnly: boolean
  ) => number;
  /** Reads whether the action events are heard, once a frame before the instances run. */
  beginActionFrame: () => void;
  /** Tells the frame's queued action events, after its notifies. */
  emitActionEvents: () => void;
  /** Ends the frame, after its last instance: sends the feet's casts the `FOOT_IK`s queued (one
   * batch on `WORKER_THREAD`). */
  endFrame: () => void;
};

let runtime: AnimGraphRuntime | null = null;

/**
 * Sets the graph runtime (its chunk, once loaded).
 * @internal
 */
export const setAnimGraphRuntime = (next: AnimGraphRuntime) => {
  runtime = next;
};

/**
 * The graph runtime, null until a graph was first set (no instance has one before).
 * @internal
 */
export const getAnimGraphRuntime = () => runtime;

// p406 Phase 5 (Section 6): here, not in `CharacterFacts.ts`, so `UprightFrame.ts` (shared with the
// ragdoll's runtime) reads it without the fact source's code
/**
 * `CharacterFactSource.numbers`' slots: the events read up to (the ring's count), the seconds in
 * the locomotion state without a step clock, the frame's advance (the runtime writes it), and the
 * grip's observation: its deceleration (m/s²), the time (the shown step clock's seconds, else the
 * advances' sum), the speed a stop started at (-1 outside one) and its time. Then what the drift's
 * tilt and travel read (each evaluation): the ground's normal (world), the capsule's half height
 * and radius (the config's `height` / 2 and `radius`), and the ground velocity (`relVelocity`'s x
 * and z). Then the floor the pose modifiers and the drift's height read: whether the floor ray's
 * last result hit (1 or 0), its world hit point, and `groundGap`. Then the gravity's down part,
 * m/s² (the config's, read at the source's creation), for `timeToGround`. Then the frame's own
 * figures the writes read here rather than take as arguments (a double crossing a call V8 doesn't
 * inline is boxed, an allocation a frame): the ground speed, the move's amount (up to 1) and the
 * vertical velocity.
 * @internal
 */
export const CHARACTER_FACT_NUMBER = {
  READ: 0,
  STATE_TIME: 1,
  DELTA: 2,
  GRIP: 3,
  TIME: 4,
  STOP_SPEED: 5,
  STOP_TIME: 6,
  NORMAL_X: 7,
  NORMAL_Y: 8,
  NORMAL_Z: 9,
  HALF_HEIGHT: 10,
  RADIUS: 11,
  VELOCITY_X: 12,
  VELOCITY_Z: 13,
  FLOOR_HIT: 14,
  FLOOR_X: 15,
  FLOOR_Y: 16,
  FLOOR_Z: 17,
  FLOOR_GAP: 18,
  GRAVITY: 19,
  SPEED: 20,
  AMOUNT: 21,
  VELOCITY_Y: 22,
} as const;
