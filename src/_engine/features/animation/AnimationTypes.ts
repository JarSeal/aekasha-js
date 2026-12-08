// The `ANIMATION` component's data (p382 Phase 2, the kernel's key names this type with
// `import type`): a skinned import's spawned instance, its bones and its pose.
import type * as THREE from 'three/webgpu';

/**
 * An import's rig: the nodes its skins join and its clips animate, with their ancestors below the
 * import root, parents before children. Shared by every instance of the import; read it, never
 * write it.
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
};

/**
 * A skinned import's spawned instance (the `ANIMATION` component, made by `spawnImportedAsset`
 * with the `animation()` feature): one set of bones its skinned meshes share, a three `Skeleton`
 * per skin over them, and its pose. The bones skip three's matrix updates: their world matrices
 * are written from the pose (their `position`, `quaternion` and `scale` aren't, so read a bone's
 * local transform from `pose`). Read it; don't add it.
 */
export type AnimationData = {
  /** The import it was spawned from. */
  readonly importId: string;
  /** The import's rig, shared by its instances. */
  readonly rig: AnimationRig;
  /** A bone per rig node, by rig index. */
  readonly bones: readonly THREE.Bone[];
  /** A skeleton per skin of the file (its joints a subset of `bones`, in the skin's order). */
  readonly skeletons: readonly THREE.Skeleton[];
  /** The instance's skinned mesh entities. */
  readonly meshEntityIds: readonly number[];
  /** 10 floats per bone: its local translation, rotation and scale, as the rig's `restTRS`. */
  readonly pose: Float32Array;
  /** 16 floats per bone (column-major): its world matrix from `pose`, as written into the bone's
   * `matrixWorld`. */
  readonly worldMatrices: Float32Array;
};
