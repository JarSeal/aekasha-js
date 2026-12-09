// The `ANIMATION` component's data (p382 Phase 2, the kernel's key names this type with
// `import type`): a skinned import's spawned instance, its bones and its pose.
import type * as THREE from 'three/webgpu';
import type { TransferableAnimation, TransferableClip } from './AnimationGLTF';
import type { BoundClip } from './ClipBinding';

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
  /** 10 floats per bone: its local translation, rotation and scale, as the rig's `restTRS`. */
  readonly pose: Float32Array;
  /** 16 floats per bone (column-major): its matrix from `pose` in the instance root's space, as
   * written into the bone's `matrixWorld` (the skinned meshes bind in that space, so the root's
   * own transform places them) and the pieces' poses are made from. A bone's world matrix is the
   * root's world matrix × this. */
  readonly worldMatrices: Float32Array;
  /** The morph target weights from the clips, in the rig's `restWeights` layout: each skinned
   * mesh with morph targets shows its node's as its `morphTargetInfluences`. */
  readonly morphWeights: Float32Array;
  /** The meshes with morph targets (skinned or a piece), each with its node (a rig index). */
  readonly morphMeshes: readonly { readonly node: number; readonly mesh: THREE.Mesh }[];
  /**
   * The plain meshes that follow the rig's nodes, posed from `worldMatrices`.
   * @internal
   */
  readonly pieces: readonly AnimationPiece[];
  /**
   * Whether a piece is posed in the world's space (a top-level entity, not the root's child): the
   * evaluator then poses the pieces again when the root moves while nothing plays.
   * @internal
   */
  readonly hasWorldPieces: boolean;
  /**
   * The root's world matrix the world-space pieces were last posed under.
   * @internal
   */
  readonly rootMatrix: Float32Array;
  /**
   * The clip player's state: the clips playing, written by the player's functions and the
   * animation system.
   * @internal
   */
  readonly player: AnimationPlayer;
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
  loop: AnimationLoop;
  inPlace: boolean;
  /** Fading out: removed when its weight reaches 0. */
  stopping: boolean;
  /** A `ONCE` clip at its end, holding its last pose. */
  ended: boolean;
  readonly values: Float64Array;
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
};
