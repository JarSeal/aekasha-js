// p386 U27, U28: an additive AnimState with a reference of its own, or a turn, taken onto its
// layer's reference. The layer's switches (an `INERTIALIZE`'s offsets, a `FROZEN` pose) compare its
// poses across AnimStates, and the combine (`PoseLayers.ts`) takes the layer's difference from one
// reference, so a pose sampled against another is rewritten before either sees it: into the pose
// whose difference from the layer's reference is the AnimState's from its own, in the layer's
// space. In `LOCAL` each bone's rotation is `layerRef × (ref⁻¹ × pose)`; in `MESH` the difference is
// the root space's (`poseMesh × refMesh⁻¹`), turned about the root's up by the AnimState's turn,
// then applied to the layer's reference there and taken back into the result's parent.
// Translations and scales go over in the bone's own space, as the combine takes them.
// Import-free but for the quaternion helpers; nothing allocates (the scratch grows with the rig),
// and the turn comes in by its array and index (a double passed to a function V8 doesn't inline is
// boxed). With a bone list (p388 D6, a layer's) both passes walk it alone; it holds each of its
// bones' ancestors, so the mesh rotations are whole.
import type { BoneList } from '../ClipBinding';
import {
  multiply,
  multiplyInverseFirst,
  multiplyInverseSecond,
  normalize,
  writeMeshRotations,
} from './PoseLayers';

const TRS_FLOATS = 10;
const QUAT_FLOATS = 4;

/**
 * What {@link rebaseAdditivePose} works in: the mesh rotations (4 floats a bone) of the pose, its
 * reference, the layer's and the result. One serves every instance; it grows for a larger rig.
 * @internal
 */
export type RebaseScratch = {
  poseMesh: Float32Array;
  referenceMesh: Float32Array;
  layerMesh: Float32Array;
  resultMesh: Float32Array;
};

/**
 * An empty scratch for {@link rebaseAdditivePose}.
 * @internal
 */
export const createRebaseScratch = (): RebaseScratch => ({
  poseMesh: new Float32Array(0),
  referenceMesh: new Float32Array(0),
  layerMesh: new Float32Array(0),
  resultMesh: new Float32Array(0),
});

/** A bone's rotation difference */
const delta = new Float32Array(QUAT_FLOATS);

/**
 * Rewrites `pose` (10 floats a bone, as the rig's), sampled against `reference`, into the pose
 * whose difference from `layerReference` is the same, in place; in mesh space its rotations'
 * differences turned about the root's up by `turns[turnIndex]` first (radians, positive left: a
 * lean back turned a quarter left leans right; a twist about the up stays itself). In local space
 * the turn isn't read.
 * @internal
 * @param parents the rig's parents (parents before children)
 * @param bones the bones to rewrite (default: every bone)
 */
export const rebaseAdditivePose = (
  pose: Float32Array,
  reference: Float32Array,
  layerReference: Float32Array,
  turns: Float64Array,
  turnIndex: number,
  isMeshSpace: boolean,
  parents: Int16Array,
  scratch: RebaseScratch,
  bones?: BoneList | null
) => {
  const boneCount = parents.length;
  const indices = bones ? bones.indices : null;
  const count = indices ? indices.length : boneCount;
  if (isMeshSpace) {
    const size = boneCount * QUAT_FLOATS;
    if (scratch.resultMesh.length < size) {
      scratch.poseMesh = new Float32Array(size);
      scratch.referenceMesh = new Float32Array(size);
      scratch.layerMesh = new Float32Array(size);
      scratch.resultMesh = new Float32Array(size);
    }
    const { poseMesh, referenceMesh, layerMesh, resultMesh } = scratch;
    writeMeshRotations(pose, parents, poseMesh, bones);
    writeMeshRotations(reference, parents, referenceMesh, bones);
    writeMeshRotations(layerReference, parents, layerMesh, bones);
    const turn = turns[turnIndex];
    const sin = Math.sin(turn);
    const cos = Math.cos(turn);
    for (let i = 0; i < count; i++) {
      const b = indices ? indices[i] : i;
      const q = b * QUAT_FLOATS;
      const r = b * TRS_FLOATS + 3;
      multiplyInverseSecond(poseMesh, q, referenceMesh, q, delta, 0);
      // The turn's own rotation on both sides of it: its axis turned about y
      const x = delta[0];
      const z = delta[2];
      delta[0] = x * cos + z * sin;
      delta[2] = z * cos - x * sin;
      multiply(delta, 0, layerMesh, q, resultMesh, q);
      normalize(resultMesh, q);
      const parent = parents[b];
      if (parent < 0) {
        for (let c = 0; c < QUAT_FLOATS; c++) pose[r + c] = resultMesh[q + c];
      } else multiplyInverseFirst(resultMesh, parent * QUAT_FLOATS, resultMesh, q, pose, r);
    }
  }
  for (let i = 0; i < count; i++) {
    const o = (indices ? indices[i] : i) * TRS_FLOATS;
    if (!isMeshSpace) {
      multiplyInverseFirst(reference, o + 3, pose, o + 3, delta, 0);
      multiply(layerReference, o + 3, delta, 0, pose, o + 3);
      normalize(pose, o + 3);
    }
    for (let c = 0; c < 3; c++) pose[o + c] += layerReference[o + c] - reference[o + c];
    for (let c = 7; c < 10; c++) {
      const scale = reference[o + c];
      // A zero reference scale has no ratio: nothing added there, as in the combine
      pose[o + c] =
        scale !== 0 ? (layerReference[o + c] * pose[o + c]) / scale : layerReference[o + c];
    }
  }
};
