// The `ANIMATION` component's data (p382 Phase 2, the kernel's key names this type with
// `import type`): a skinned import's spawned instance, its bones and its pose.
import type * as THREE from 'three/webgpu';
import type { TransferableAnimation, TransferableClip } from './AnimationGLTF';
import type { BoneList, BoundClip } from './ClipBinding';
import type { ClipRootMotion } from './RootMotion';
import type { AnimationLodState } from './AnimationLod';
import type { AnimGraphInstance } from './graph/AnimGraphSeam';
import type { BoneRole } from './graph/AnimGraphTypes';
import type { SyncMap } from './graph/SyncMarkers';
import type { RagdollDeath, RagdollInstance, RagdollTumbleBinding } from './ragdoll/RagdollTypes';
import type { RigidBodyAPI } from '../physics/types/PhysicsBodyTypes';

/**
 * An import's rig: the nodes its skins join, its clips animate or whose meshes have morph
 * targets, with their ancestors below the import root, parents before children. Shared by every
 * instance of the import; read it, never write it.
 */
export type AnimationRig = {
  /** Each bone's name in the file (GLTFLoader's renames left out), `node_<index>` without one. */
  readonly names: readonly string[];
  /** Each bone's parent, an index into the rig, -1 for a top bone (its parent is the instance's
   * root). */
  readonly parents: Int16Array;
  /** 10 floats per bone: its rest translation, rotation (a quaternion x, y, z, w) and scale, in
   * its parent's space (a top bone's in the import root's). */
  readonly restTRS: Float32Array;
  /** Each bone's morph target weights' slots in `restWeights` (and an instance's
   * `morphWeights`): bone `i`'s are `morphOffsets[i]` to `morphOffsets[i + 1]`, none for a bone
   * without morph targets (a joint). */
  readonly morphOffsets: Uint16Array;
  /** The morph target weights at rest (the file's, else 0). */
  readonly restWeights: Float32Array;
};

/**
 * A plain mesh entity of an animated instance that follows a rig node, its anchor (a prop's
 * animated node, or a joint holding a rigid mesh).
 * @internal
 */
export type AnimationPiece = {
  /** The mesh's entity. */
  readonly entityId: number;
  /** The mesh. */
  readonly object: THREE.Object3D;
  /** The rig node it follows. */
  readonly anchor: number;
  /** Its matrix in the anchor's space (16 floats, column-major), shared by the import's
   * instances. */
  readonly offset: Float32Array;
  /** A child of the instance's root (a grouped spawn): posed in the root's space, else in the
   * world's. */
  readonly isInRoot: boolean;
  /** Its kinematic (`POS_BASED`) body, moved at the steps by kinematic targets (its mesh follows
   * the body), or null: posed by the evaluator. */
  body: RigidBodyAPI | null;
  /** Its body's last kinematic target: position and rotation (7). */
  readonly target: Float64Array;
  /** Its body's moving platform user data, written when it changes (null without a body). */
  platform: PiecePlatformData | null;
};

/**
 * What a body piece keeps in its body's user data for the dynamic character to ride it (its
 * `Platform.ts`): the moving platform's fields, each step's velocities.
 * @internal
 */
export type PiecePlatformData = {
  /** Always true: the character's floor sensor reads it. */
  isMovingPlatform: true;
  /** The piece's velocity over the last step, m/s. */
  velo: { x: number; y: number; z: number };
  /** Its angular velocity over the last step, an axis scaled by rad/s. */
  angVelo: { x: number; y: number; z: number };
  /** The character's own velocity kept a step without move input: 0 while it turns about y,
   * else 0.8 (as the toolkit's moving platform). */
  friction: number;
};

/**
 * A simulated instance's poses at its last steps, each stamped with the step clock it describes
 * (the step's index + 1, as physics' snapshots): its body-less pieces and morph meshes are posed
 * between two of them at the step clock the bodies are shown at.
 * @internal
 */
export type AnimationStepHistory = {
  /** A pose per slot (as `pose`). */
  readonly poses: Float32Array[];
  /** The morph target weights per slot (as `morphWeights`). */
  readonly weights: Float32Array[];
  /** Each slot's step clock, NaN for an empty one. */
  readonly stamps: Float64Array;
  /** The slot written last. */
  newest: number;
};

/**
 * An animated import's spawned instance (the `ANIMATION` component, made by `spawnImportedAsset`
 * with the `animation()` feature): its pose, one set of bones its skinned meshes share with a
 * three `Skeleton` per skin over them, and the plain meshes that follow its nodes (a prop's
 * pieces). The bones are outside the scene graph and skip three's matrix updates: their
 * `matrixWorld` is written from the pose, in the instance root's space (their `position`,
 * `quaternion` and `scale` aren't, so read a bone's local transform from `pose`, and three's
 * `getWorldPosition` gives the root-space one). Read it; don't add it.
 */
export type AnimationData = {
  /** The import it was spawned from. */
  readonly importId: string;
  /** The instance's root object (its entity's), whose transform places it. */
  readonly root: THREE.Object3D;
  /** The import's rig, shared by its instances. */
  readonly rig: AnimationRig;
  /** A bone per rig node, by rig index (none for an import without skins: a prop). */
  readonly bones: readonly THREE.Bone[];
  /** A skeleton per skin of the file (its joints a subset of `bones`, in the skin's order). */
  readonly skeletons: readonly THREE.Skeleton[];
  /** The instance's skinned mesh entities. */
  readonly meshEntityIds: readonly number[];
  /** What draws the bones: its first skinned mesh (bound at identity in the root, so the bones'
   * root-space matrices are in its space, wherever it's moved in the root), else the root. */
  readonly skinFrame: THREE.Object3D;
  /** 10 floats per bone: its local translation, rotation and scale, as the rig's `restTRS`. */
  readonly pose: Float32Array;
  /** 16 floats per bone (column-major): its matrix from `pose` in the instance root's space, which
   * the bone's `matrixWorld` is a view of (its `elements` a `Float32Array` on these floats; the
   * skinned meshes bind in that space, so the root's own transform places them) and the pieces'
   * poses are made from. A bone's world matrix is the root's world matrix × this. */
  readonly worldMatrices: Float32Array;
  /**
   * How many times `worldMatrices` was written (`writeBoneMatrices`): a skeleton's update writes
   * its skin's matrices only when it's moved on since its last.
   * @internal
   */
  matricesVersion: number;
  /**
   * How far the instance's own clock advanced this frame, seconds (one slot, written by the
   * evaluation): the animation clock's delta × the debugger's time scale, its step, 0 paused; not
   * an animation LOD's held frames (an attachment's jiggle moves with the root every frame).
   * @internal
   */
  readonly frameAdvance: Float64Array;
  /** The morph target weights from the clips, in the rig's `restWeights` layout: each skinned
   * mesh with morph targets shows its node's as its `morphTargetInfluences`. */
  readonly morphWeights: Float32Array;
  /** The meshes with morph targets (skinned or a piece), each with its node (a rig index). */
  readonly morphMeshes: readonly { readonly node: number; readonly mesh: THREE.Mesh }[];
  /**
   * The plain meshes that follow the rig's nodes, posed from `worldMatrices`.
   * @internal
   */
  pieces: AnimationPiece[];
  /**
   * Whether a piece is posed in the world's space (a top-level entity, not the root's child): the
   * evaluator then poses the pieces again when the root moves while nothing plays.
   * @internal
   */
  hasWorldPieces: boolean;
  /**
   * The root's world matrix the world-space pieces were last posed under.
   * @internal
   */
  readonly rootMatrix: Float32Array;
  /**
   * Whether a piece has a kinematic body: the instance is then posed at `APP_PHYSICS_STEP` from
   * the step clock, not by the animation system (E6).
   * @internal
   */
  isSimulated: boolean;
  /**
   * A simulated instance's poses at its last steps (null until it's simulated).
   * @internal
   */
  stepHistory: AnimationStepHistory | null;
  /**
   * The root's pose (position and rotation, 7) its body pieces were last stepped under.
   * @internal
   */
  readonly rootStepPose: Float64Array;
  /**
   * The clip player's state: the clips playing, written by the player's functions and the
   * animation system.
   * @internal
   */
  readonly player: AnimationPlayer;
  /**
   * The animation graph driving the instance (`setAnimationGraphAsync`), its clip player's calls
   * refused meanwhile; none (null or left out) for a clip player's instance.
   * @internal
   */
  graph?: AnimGraphInstance | null;
  /** How tall its skinned meshes stand at the rig's rest pose above the root's origin (their
   * rest box's top), metres; 0 without skins. A character's mount fits it to the body's height. */
  readonly restHeight: number;
  /**
   * Where its skinned meshes sit in the root (its mount and drift), written into their
   * transforms when it changes; none (null or left out) leaves them where they are.
   * @internal
   */
  presentation?: AnimationPresentation | null;
  /**
   * The LOD `setAnimationLod` gave it: a def, `'NONE'` (always full rate), or none (null or left
   * out): the app's (`AppConfig.animation.lod`).
   * @internal
   */
  lodSource?: AnimationLodDef | 'NONE' | null;
  /**
   * Its LOD's state (`AnimationLod.ts`): made from `lodSource` at its first evaluation and again
   * when that changes.
   * @internal
   */
  lod?: AnimationLodState | null;
  /**
   * Its skinned meshes' levels (an import's `<mesh>__lod<n>`, `AnimationMeshLevels.ts`), made by
   * the spawn for an instance with skinned meshes; none (left out) for a prop.
   * @internal
   */
  meshLevels?: AnimationMeshLevels;
  /**
   * Its ragdoll (`createRagdollAsync`, `ragdoll/RagdollRuntime.ts`): its bodies and joints, pooled
   * until a start; none (null or left out) without one.
   * @internal
   */
  ragdoll?: RagdollInstance | null;
  /**
   * Its character's tumbles shown as its ragdoll (`setRagdollOnTumble`): the binding's settings and
   * its listener's remover; none (null or left out) without one.
   * @internal
   */
  ragdollTumble?: RagdollTumbleBinding | null;
  /**
   * Its death (`startRagdollDeathAsync`): its clip's schedule, then its dead ragdoll's rest, until
   * a stop revives it; none (null or left out) while it lives.
   * @internal
   */
  ragdollDeath?: RagdollDeath | null;
  /**
   * Its bounds while they follow its pose (`setAnimationBounds`, a ragdoll showing): the spheres
   * written and the spawn's kept; none (null or left out) keeps the spawn's spheres.
   * @internal
   */
  bounds?: AnimationBoundsState | null;
};

/**
 * `AnimationBoundsState.numbers`' slots: the sphere written (the meshes' space: x, y, z, radius),
 * the ragdoll's, whether a ragdoll gave one, `setAnimationBounds`' margin (metres) and whether the
 * spawn's spheres are replaced.
 * @internal
 */
export const BOUNDS_NUMBER = {
  X: 0,
  RADIUS: 3,
  RAGDOLL_X: 4,
  RAGDOLL_RADIUS: 7,
  HAS_RAGDOLL: 8,
  MARGIN: 9,
  IS_APPLIED: 10,
} as const;

/**
 * An instance's bounds that follow its pose (`AnimationBounds.ts`): each posed frame a sphere, from
 * a showing ragdoll's capsules or else `setAnimationBounds`' bones, is written on every skinned
 * mesh's `boundingSphere`, on the mesh levels' sphere and on the animation LOD's; with neither the
 * spawn's are put back and the state dropped.
 * @internal
 */
export type AnimationBoundsState = {
  /** The instance's skinned meshes with a bounding sphere (distant levels too). */
  readonly meshes: readonly THREE.SkinnedMesh[];
  /** Each mesh's spawn sphere, 4 floats a mesh (x, y, z, radius). */
  readonly spawn: Float64Array;
  /** The mesh levels' spawn sphere (zeros without levels). */
  readonly levelSpawn: Float64Array;
  /** `setAnimationBounds`' bones (rig indices); null for none. */
  bones: Int16Array | null;
  /** `BOUNDS_NUMBER`'s slots. */
  readonly numbers: Float64Array;
};

// p388 Phase 5 section 4
/**
 * An instance's skinned meshes by level: which meshes each LOD level shows (`meshEntityIds`'
 * order), and what the `LOD` on its root measures. Level 0 shows the base meshes and those
 * without levels; level `n` a base's `__lod<n>` in its place, or its finest level below `n`.
 * @internal
 */
export type AnimationMeshLevels = {
  /** Per skinned mesh, the first level showing it. */
  readonly first: Uint8Array;
  /** Per skinned mesh, the last level showing it (255: every level from `first` on). */
  readonly last: Uint8Array;
  /** Per skinned mesh, whether it casts shadows as spawned (1) or not (0). */
  readonly castShadow: Uint8Array;
  /** The level-0 meshes' bounding spheres merged, in the meshes' space: x, y, z, radius. */
  readonly sphere: Float64Array;
  /** The level shown (0 at the spawn). */
  level: number;
  /** Per level of the `LOD` def, whether its meshes cast shadows: the def's `castShadow`, else
   * the level above's; undefined: as spawned. */
  levelShadows: (boolean | undefined)[];
};

// p388 D8-D12
/**
 * An animation LOD level: from the screen size it starts at, how often the instance is evaluated.
 */
export type AnimationLodLevel = {
  /** The screen size it starts at: the instance's bounding sphere's diameter over the viewport's
   * height (0.5: half the view's height), from the main camera. The last level's isn't read. */
  readonly screenSize: number;
  /** Evaluated once every this many frames (1: every frame), the frames between holding the
   * pose, the time they missed added at the next. A whole number, 1 or more. */
  readonly rate: number;
  /** The bones a graph's instance stops posing at this level (bone LOD): each holds its last
   * pose and follows its parent. Never a bone a pose modifier reads, nor one a `MESH` layer needs
   * to place a bone it still poses. Default none. */
  readonly drop?: readonly AnimationLodDropEntry[];
};

// p388 D11
/**
 * A bone an animation LOD level drops, in a Bone mask's syntax: by its `role` (through the rig's
 * roles) or its `bone` name, one of them, and with `children` (default true) every bone below it.
 * A later entry overrides an earlier one: `weight` 0 keeps what an earlier entry dropped (default
 * 1: dropped), so `[{ role: 'HEAD' }, { role: 'HEAD', children: false, weight: 0 }]` drops the
 * head's children (its face) and keeps the head. A role the rig doesn't map drops nothing, so a
 * def serves rigs with and without twist bones.
 */
export type AnimationLodDropEntry = {
  /** The bone's role (the rig's role map names its bone). */
  readonly role?: BoneRole;
  /** The bone's name in the rig. */
  readonly bone?: string;
  /** Whether the bones below it go with it (default true). */
  readonly children?: boolean;
  /** Over 0 (the default, 1) drops it; 0 keeps it. */
  readonly weight?: number;
};

/**
 * How often animated instances are evaluated by their significance (`AppConfig.animation.lod`,
 * `setAnimationLod`, a character asset's `animation.lod`): by levels of their screen size while on
 * screen, and at the off-screen rate while not (their graphs advance without a pose then). An
 * instance is on screen while its bounding sphere is in the main camera's frustum, or its skinned
 * meshes were drawn last frame in any pass (a shadow's). A level may also drop bones (`drop`):
 * a graph's instance stops posing them there.
 */
export type AnimationLodDef = {
  /** The levels, level 0 first, their `screenSize` strictly descending: the finest whose
   * `screenSize` the instance reaches, else the last. */
  readonly levels: readonly AnimationLodLevel[];
  /** Off screen: its graph advances (its Facts, rows, actions, notifies and events) without a
   * pose, once every `rate` frames (a whole number, 1 or more). Default 1. */
  readonly offScreen?: { readonly rate: number };
  /** A move to a coarser level waits until the screen size is below the level's `screenSize` × (1
   * − this), in [0, 1). Default 0.1. */
  readonly hysteresis?: number;
};

/**
 * `AnimationPresentation.values`' slots: the mount (where the rig's origin sits in the root, its
 * turn about the root's y, positive left, and its uniform scale) and the drift over it (a move and
 * a turn the presentation adds frame to frame: a turn in place's lag, a step's smoothing), and the
 * drift's tilt (a rotation about the root's origin, x, y, z, w: a get-up held upright, a slide laid
 * on its slope). The meshes' place in the root is the drift's move + the tilt × the mount's
 * place, turned by the tilt × the mount's and the drift's yaws. While `RAGDOLL` is 1 (a ragdoll
 * showing) it's the ragdoll's place and rotation (`RAGDOLL_X`-`Z`, `RAGDOLL_QX`-`QW`: under its
 * pelvis body, turned by the mount's yaw while the ragdoll is going; after a stop its held world
 * pose taken into the root's space), the drift and the tilt left out, at the mount's scale.
 * @internal
 */
export const PRESENTATION = {
  X: 0,
  Y: 1,
  Z: 2,
  YAW: 3,
  SCALE: 4,
  DRIFT_X: 5,
  DRIFT_Y: 6,
  DRIFT_Z: 7,
  DRIFT_YAW: 8,
  TILT_X: 9,
  TILT_Y: 10,
  TILT_Z: 11,
  TILT_W: 12,
  RAGDOLL_X: 13,
  RAGDOLL_Y: 14,
  RAGDOLL_Z: 15,
  RAGDOLL_QX: 16,
  RAGDOLL_QY: 17,
  RAGDOLL_QZ: 18,
  RAGDOLL_QW: 19,
  RAGDOLL: 20,
} as const;

/**
 * How many slots `AnimationPresentation.values` has.
 * @internal
 */
export const PRESENTATION_COUNT = PRESENTATION.RAGDOLL + 1;

// p380 D6
/**
 * An instance's skinned meshes' place in its root: the only way its visual may leave
 * the root (a character's body); the evaluator writes it into the meshes when `dirty`.
 * @internal
 */
export type AnimationPresentation = {
  /** {@link PRESENTATION}'s slots. */
  readonly values: Float64Array;
  /** Changed since it was last written. */
  dirty: boolean;
};

/**
 * Where an animated instance's skinned meshes sit in its root (`setAnimationMount`, or
 * `setAnimationGraphAsync`'s `mount`): a rig whose origin is its feet and whose forward is +z
 * placed on a body whose origin is its centre and whose forward another axis. A field left out is
 * 0 (`scale` 1), or for a character's graph its body's (down half its height, a quarter turn
 * from +z to the body's +x, scaled from the rig's rest height to the body's height).
 */
export type AnimationMount = {
  /** Where the rig's origin sits in the root, metres. */
  offset?: { x: number; y: number; z: number };
  /** Its turn about the root's y, radians, positive left (+z towards +x). */
  yaw?: number;
  /** Its uniform scale. */
  scale?: number;
};

/**
 * A clip to play: its name in the instance's own import, or a clip of another import (a clip
 * library: a skeleton and clips, no mesh), matched to the instance's bones by name.
 */
export type AnimationClipRef = string | { importId: string; name: string };

/**
 * How a clip goes on at its end: `LOOP` from its start again, `PING_PONG` back and forth, `ONCE`
 * holds its last pose.
 */
export type AnimationLoop = 'LOOP' | 'PING_PONG' | 'ONCE';

/**
 * A clip reaching its end: `LOOP` each time a looping clip wraps or a ping-pong one turns (once a
 * frame at most), `END` once when a `ONCE` clip stops (at its start when it plays in reverse).
 */
export type AnimationClipEvent = {
  /** What happened. */
  type: 'LOOP' | 'END';
  /** The instance's entity (its `ANIMATION` root). */
  entityId: number;
  /** The import the clip is from. */
  importId: string;
  /** The clip's name. */
  clip: string;
};

/**
 * What happened to an action of an instance's graph (an AnimState's `action`): `START` when an
 * AnimState naming it becomes its layer's current one; `END` when that AnimState is left at or past
 * its end (a `ONCE` clip played out); `CUT` when it's left before (a looping one always), entered
 * again, or its layer restarts (shown again after it was hidden); `REFUSED` when a
 * `requestAnimationAction` wasn't taken within its `wait`. Every `START` gets one `END` or `CUT`
 * while the instance and its graph live (a graph cleared or replaced, or the instance deleted,
 * tells nothing more).
 */
export type AnimationActionEvent = {
  /** What happened. */
  type: 'START' | 'END' | 'CUT' | 'REFUSED';
  /** The instance's entity (its `ANIMATION` root). */
  entityId: number;
  /** The action's name (its `TRIGGER` Fact's). */
  action: string;
  /** The layer the AnimState is in ('' for `REFUSED`). */
  layer: string;
  /** The AnimState that started or was left ('' for `REFUSED`). */
  state: string;
};

/**
 * One clip on an instance's player. Its numbers are in `values` (`PLAYBACK`'s slots, in
 * `AnimationPlayer.ts`), so the evaluator keeps them off the call boundaries.
 * @internal
 */
export type ClipPlayback = {
  /** The import the clip is from, and its skins and clips (the clip's rig binds it). */
  readonly importId: string;
  readonly animation: TransferableAnimation;
  readonly clip: TransferableClip;
  /** The clip's notifies. */
  readonly notifies: ClipNotifyList;
  /** The clip bound to the instance's rig, by the evaluator on its first use. */
  bound: BoundClip | null;
  /** An animation graph's playback: its bound clip filtered to its layer's bone list
   * (`getFilteredClip`), and the list it was filtered for (filtered again when the layer's list
   * changes). */
  listed?: BoundClip;
  listedFor?: BoneList;
  loop: AnimationLoop;
  inPlace: boolean;
  /** Fading out: removed when its weight reaches 0. */
  stopping: boolean;
  /** A `ONCE` clip at its end, holding its last pose. */
  ended: boolean;
  readonly values: Float64Array;
  /** Its notifies' bone indices in the instance's rig (-1: none or missing), shared by the clip's
   * playbacks on the rig and found on the first notify told, from `notifyBonesOf`, the list's
   * `bones` then (a registration replaces it). */
  notifyBones: Int32Array | null;
  notifyBonesOf: readonly (string | null)[] | null;
  /** An animation graph's playback in a synced AnimState: its clip's map to the group's position
   * (null: its markers don't make one, it plays on the AnimState's phase as one cycle). */
  syncMap?: SyncMap | null;
  /** An animation graph's playback: its clip's root motion, and the speed an AnimState's `match`
   * takes for it (its clip set's `speed`, else the root motion's), metres a second. */
  rootMotion?: ClipRootMotion;
  rootSpeed?: number;
  /** An animation graph's playback with a `FOOT_LOCK` or `FOOT_IK`: its clip's feet's contacts (its clip set's
   * `contacts`) on the instance's rig, null for none. */
  contacts?: PlaybackContacts | null;
  /** An animation graph's playback with a `HAND_IK` reading curves: its clip's hand IK curves (its
   * clip set's `ik`) that the graph reads, null for none. */
  ik?: PlaybackIkCurves | null;
  /** An animation graph's playback in an additive layer's AnimState taken from its own clip's
   * `START` or `END`: that frame's pose. */
  reference?: Float32Array;
};

// p385 L32
/**
 * A clip's feet's contacts on an instance's rig: each contact's foot bone (-1: not in the rig),
 * and the seconds it's down from and lifts at (a loop's end before its start: across the loop's
 * end).
 * @internal
 */
export type PlaybackContacts = {
  readonly bones: Int16Array;
  readonly starts: Float64Array;
  readonly ends: Float64Array;
  /** Where each contact's foot comes down, in the rig's space with the root in place at the
   * contact's start (`FootPrediction.ts`' `LAND_FLOATS` a contact: the foot, then its toes, NaN
   * for none), sampled on a `FOOT_IK`'s first prediction from this playback; null before. */
  lands: Float64Array | null;
};

// p404 Phase 1
/**
 * A clip's hand IK curves that a graph reads: each one's index in the graph's `ikCurves` (a
 * `HAND_IK`'s `curve`), and the seconds it rises from, peaks at and is back at 0 at.
 * @internal
 */
export type PlaybackIkCurves = {
  readonly curves: Int16Array;
  readonly froms: Float64Array;
  readonly peaks: Float64Array;
  readonly tos: Float64Array;
};

/**
 * A clip's notifies, sorted by time (`registerClipNotifies`), kept per clip and held by its
 * playbacks: a registration replaces its arrays in place.
 * @internal
 */
export type ClipNotifyList = {
  /** Each notify's time, seconds from the clip's start. */
  times: Float64Array;
  /** Each notify's weight the clip needs to be over. */
  minWeights: Float64Array;
  /** Each notify's name. */
  names: string[];
  /** Each notify's name's id (`getAnimationNotifyId`). */
  ids: Int32Array;
  /** Each notify's bone, a bone name or a role (null: none). */
  bones: (string | null)[];
};

/**
 * An instance's clip player.
 * @internal
 */
export type AnimationPlayer = {
  /** The clips playing, in the order they started (the blend's order). */
  playbacks: ClipPlayback[];
  /** Paused: no clip's time or fade moves. */
  paused: boolean;
  /** The pose needs evaluating though nothing moves (a clip set, seeked or stopped). */
  dirty: boolean;
  /** The frame's advance × this for the instance (1; the debugger's slow motion, 0.1-1). Not a
   * simulated instance's: its steps are the physics clock's. */
  timeScale: number;
  /** Paused, the next evaluation advances this many seconds once (the debugger's step), then 0. */
  stepSeconds: number;
};

// p386 U11
/**
 * Where an attachment sits on its bone: a move in the bone's space (metres), a turn (Euler angles
 * in degrees, XYZ order) and a uniform scale. A rig's socket (its `*.rig.json`'s `sockets`) holds
 * one, and `attachToBone`'s `offset` goes on after it.
 */
export type BoneSocketOffset = {
  /** The move in the bone's space, metres. Default none. */
  position?: { x: number; y: number; z: number };
  /** The turn after the move, Euler angles in degrees (XYZ). Default none. */
  rotation?: { x: number; y: number; z: number };
  /** A uniform scale. Default 1. */
  scale?: number;
};

/**
 * An attachment's jiggle (`attachToBone`'s `jiggle`): the item swings on a damped spring about
 * where it's held, lagging its bone's motion in the world and settling back on its place (a lantern
 * on its handle). Its spring's keys are a graph's `JIGGLE`'s, with the same defaults.
 */
export type BoneSocketJiggle = {
  /** How stiff its spring is, 0-1 (default 0.1: a swing of about 3 Hz; about 9.5 × √stiffness
   * Hz, 1 about 10 Hz). */
  stiffness?: number;
  /** The share of its velocity lost a 1/60 s step, 0-1 (default 0.1: a swing gone in under a
   * second). */
  damping?: number;
  /** How far the pivot may move from its place, metres in the world (default 0: it only turns). */
  maxOffset?: number;
  /** How far it may turn from its place, degrees, over 0 to 180 (default 45). */
  maxAngle?: number;
  /** The steps a second, 10-240 (default 60): the same swing at any frame rate. */
  rate?: number;
  /** Where it's held, in the item's own frame (default: the point at the socket, where the call's
   * `offset` puts the bone's point: a lantern offset down by its handle turns about its handle). */
  pivot?: { x: number; y: number; z: number };
  /** The point whose lag turns it, in the item's own frame (default: the centre of its meshes'
   * bounds at the attach). */
  tip?: { x: number; y: number; z: number };
};

/**
 * A rig's named socket: the bone it's on (by humanoid role or by the bone's name) and where on
 * it, so one item attaches to the same socket on every rig, each rig's offset its own.
 */
export type RigSocketDef = BoneSocketOffset & {
  /** The bone by role (its rig's `roles`). */
  role?: BoneRole;
  /** The bone by its name in the file (over `role`). */
  bone?: string;
};

// p401 Phase 2, p400 D4
/**
 * A joint's limit in a rig (its `*.rig.json`'s `limits`, by role or bone name): how far its bone
 * may turn from its rest local rotation, in degrees, in the bone's own frame. The IK solvers read
 * it for each bone they turn, and later look-at and the ragdoll's joints. A swing-twist joint
 * (`swing`, `twist`) splits the turn into a swing of the bone's length away from its rest
 * direction and a twist about it; a hinge (`hinge`) turns about one axis of its frame alone, within
 * `twist`. An empty limit is a free joint (over a default).
 * @remarks The bone's length is measured from the rest pose: the direction to its next role's bone
 * (a humanoid's chain: the lower leg's to the foot), the line from its parent continued for a role
 * ending a chain (the head, the toes, a finger's tip), else the direction to its child, to the mean
 * of its children, the line from its parent, else its +y. A hinge's angle is a right-hand turn
 * about its axis: on Blender-made rigs (each bone along its +y) a knee and an elbow bend about +X,
 * positive.
 */
export type RigJointLimitDef = {
  /**
   * The largest swing: one half-angle (a cone), or two, about the bone's x and about its z (an
   * ellipse; the x made square to the bone's length, the z square to both). 0 to 180, 180 any.
   * Default any; not with `hinge`.
   */
  swing?: number | readonly [number, number];
  /**
   * The twist's range about the bone's length, or with `hinge` the hinge's range: [min, max],
   * each -180 to 180. Default any.
   */
  twist?: readonly [number, number];
  /** A hinge: the axis of the bone's own frame it turns about, within `twist`, and no other. */
  hinge?: 'X' | 'Y' | 'Z';
};

/**
 * An entity attached to an instance's bone (`attachToBone`): the `BONE_SOCKET` component. Its
 * Object3D and `TRANSFORM` are written each frame after the animation, at the bone × `offset`.
 * Read it; don't add it.
 */
export type BoneSocketData = {
  /** The animated instance's entity (its `ANIMATION` root). */
  readonly instanceId: number;
  /** The bone's index in the instance's rig. */
  readonly bone: number;
  /** The socket's name, else the bone's (for the debugger). */
  readonly name: string;
  /** The offset's matrix in the bone's space (column-major, 16 floats); null for none. */
  readonly offset: Float32Array | null;
  /**
   * Its jiggle's settings (`JIGGLE_SOLVE`: the tip and the pivot in the item's frame) and state
   * (`JIGGLE_STATE`, the world); null without one.
   * @internal
   */
  readonly jiggle: { readonly solve: Float64Array; readonly state: Float64Array } | null;
};
