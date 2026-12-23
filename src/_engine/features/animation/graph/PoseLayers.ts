// The Body layers' combine (p384 Phase 2, G3): a layer's pose over the pose of the layers under
// it, by its Bone mask's weight per bone × the layer's weight, in one of four modes:
// - OVERRIDE LOCAL: each bone's local transform blended toward the layer's.
// - OVERRIDE MESH: rotations blended in the root's space (mesh space) and taken back into the
//   result's parent, so a masked spine keeps the layer's direction while the hips under it turn
//   with the base (p380's Research: an aim holds while the legs walk).
// - ADDITIVE LOCAL: the layer's difference from its reference pose added in each bone's own space
//   (translation added, rotation `base × (ref⁻¹ × layer)`, scale multiplied).
// - ADDITIVE MESH: the difference's rotation taken in the root's space (`layerMesh × refMesh⁻¹`)
//   and applied there to the base's mesh rotation, so an aim offset turns the chest about the
//   root's axes whatever the hips do. A bone's mesh difference holds its parents' already, so
//   it's applied to the base's own mesh rotation, not chained through the result's parent.
// Translations and scales always blend in the bone's own space. Rotations: nlerp the shorter way
// round. Import-free; nothing allocates (the scratch grows with the rig), and the layer's weight
// comes in through `scratch.input` (a double passed to a function V8 doesn't inline is boxed).
// With a bone list (p388 D6, `BoneLists.ts`) every loop walks it alone: the bones outside it keep
// the base's pose. A `MESH` layer's list holds its bones' ancestors, so the mesh rotations it
// builds parents first are whole.
import type { BoneList } from '../ClipBinding';

const TRS_FLOATS = 10;
const QUAT_FLOATS = 4;

/**
 * How a layer goes over the pose under it.
 * @internal
 */
export const LAYER_BLEND = {
  OVERRIDE_LOCAL: 0,
  OVERRIDE_MESH: 1,
  ADDITIVE_LOCAL: 2,
  ADDITIVE_MESH: 3,
} as const;

/**
 * `LayerBlendScratch.input`'s slots: the layer's weight.
 * @internal
 */
export const LAYER_INPUT = { WEIGHT: 0 } as const;

/**
 * What {@link blendLayerPose} works in: the layer's weight, the mesh rotations (4 floats a bone)
 * of the base, the layer, the reference and the result, and the bones' weights. One serves every instance (the
 * evaluation is sequential); it grows for a larger rig.
 * @internal
 */
export type LayerBlendScratch = {
  /** {@link LAYER_INPUT}'s slots. */
  readonly input: Float64Array;
  baseMesh: Float32Array;
  layerMesh: Float32Array;
  referenceMesh: Float32Array;
  resultMesh: Float32Array;
  /** Each bone's weight in this layer: the mask's × the layer's. */
  weights: Float32Array;
};

/**
 * An empty scratch for {@link blendLayerPose}.
 * @internal
 */
export const createLayerBlendScratch = (): LayerBlendScratch => ({
  input: new Float64Array(1),
  baseMesh: new Float32Array(0),
  layerMesh: new Float32Array(0),
  referenceMesh: new Float32Array(0),
  resultMesh: new Float32Array(0),
  weights: new Float32Array(0),
});

/**
 * Writes `a × b` (quaternions at their offsets) into `out` at `o`; `out` may be `a` or `b`.
 * @internal
 */
export const multiply = (
  a: Float32Array,
  ao: number,
  b: Float32Array,
  bo: number,
  out: Float32Array,
  o: number
) => {
  const ax = a[ao];
  const ay = a[ao + 1];
  const az = a[ao + 2];
  const aw = a[ao + 3];
  const bx = b[bo];
  const by = b[bo + 1];
  const bz = b[bo + 2];
  const bw = b[bo + 3];
  out[o] = aw * bx + ax * bw + ay * bz - az * by;
  out[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
};

/**
 * Writes `a⁻¹ × b` (unit quaternions) into `out` at `o`; `out` may be `b`.
 * @internal
 */
export const multiplyInverseFirst = (
  a: Float32Array,
  ao: number,
  b: Float32Array,
  bo: number,
  out: Float32Array,
  o: number
) => {
  const ax = -a[ao];
  const ay = -a[ao + 1];
  const az = -a[ao + 2];
  const aw = a[ao + 3];
  const bx = b[bo];
  const by = b[bo + 1];
  const bz = b[bo + 2];
  const bw = b[bo + 3];
  out[o] = aw * bx + ax * bw + ay * bz - az * by;
  out[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
};

/**
 * Writes `a × b⁻¹` (unit quaternions) into `out` at `o`; `out` may be `a`.
 * @internal
 */
export const multiplyInverseSecond = (
  a: Float32Array,
  ao: number,
  b: Float32Array,
  bo: number,
  out: Float32Array,
  o: number
) => {
  const ax = a[ao];
  const ay = a[ao + 1];
  const az = a[ao + 2];
  const aw = a[ao + 3];
  const bx = -b[bo];
  const by = -b[bo + 1];
  const bz = -b[bo + 2];
  const bw = b[bo + 3];
  out[o] = aw * bx + ax * bw + ay * bz - az * by;
  out[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
};

/**
 * Each bone's rotation in the root's space (parents first), 4 floats a bone, from a pose. With a
 * bone list, its bones' only (a list holding each of its bones' ancestors).
 * @internal
 */
export const writeMeshRotations = (
  pose: Float32Array,
  parents: Int16Array,
  out: Float32Array,
  bones?: BoneList | null
) => {
  const indices = bones ? bones.indices : null;
  const count = indices ? indices.length : parents.length;
  for (let i = 0; i < count; i++) {
    const b = indices ? indices[i] : i;
    const parent = parents[b];
    const p = b * TRS_FLOATS + 3;
    const o = b * QUAT_FLOATS;
    if (parent < 0) {
      out[o] = pose[p];
      out[o + 1] = pose[p + 1];
      out[o + 2] = pose[p + 2];
      out[o + 3] = pose[p + 3];
    } else multiply(out, parent * QUAT_FLOATS, pose, p, out, o);
  }
};

/**
 * Normalizes the quaternion at `o` (the identity for a zero one).
 * @internal
 */
export const normalize = (q: Float32Array, o: number) => {
  const x = q[o];
  const y = q[o + 1];
  const z = q[o + 2];
  const w = q[o + 3];
  const length = Math.sqrt(x * x + y * y + z * z + w * w);
  if (length < 1e-8) {
    q[o] = 0;
    q[o + 1] = 0;
    q[o + 2] = 0;
    q[o + 3] = 1;
    return;
  }
  const inv = 1 / length;
  q[o] = x * inv;
  q[o + 1] = y * inv;
  q[o + 2] = z * inv;
  q[o + 3] = w * inv;
};

/** Writes the nlerp from the quaternion at `ao` to the one at `bo` by `t` into `out` at `o`, the
 * shorter way round; `out` may be `a`. `t` comes from `weights[ti]`, kept off the arguments. */
const nlerpInto = (
  a: Float32Array,
  ao: number,
  b: Float32Array,
  bo: number,
  out: Float32Array,
  o: number,
  weights: Float32Array,
  ti: number
) => {
  const t = weights[ti];
  const dot = a[ao] * b[bo] + a[ao + 1] * b[bo + 1] + a[ao + 2] * b[bo + 2] + a[ao + 3] * b[bo + 3];
  const tb = dot < 0 ? -t : t;
  const ta = 1 - t;
  out[o] = a[ao] * ta + b[bo] * tb;
  out[o + 1] = a[ao + 1] * ta + b[bo + 1] * tb;
  out[o + 2] = a[ao + 2] * ta + b[bo + 2] * tb;
  out[o + 3] = a[ao + 3] * ta + b[bo + 3] * tb;
  normalize(out, o);
};

/** Scales the rotation of the quaternion at `o` by `t` (the nlerp from the identity), in place */
const scaleRotation = (q: Float32Array, o: number, weights: Float32Array, ti: number) => {
  const t = weights[ti];
  const sign = q[o + 3] < 0 ? -t : t;
  q[o] *= sign;
  q[o + 1] *= sign;
  q[o + 2] *= sign;
  q[o + 3] = 1 - t + q[o + 3] * sign;
  normalize(q, o);
};

/** The quaternion scratch for a difference */
const delta = new Float32Array(4);

const growScratch = (scratch: LayerBlendScratch, boneCount: number) => {
  const size = boneCount * QUAT_FLOATS;
  if (scratch.resultMesh.length < size) {
    scratch.baseMesh = new Float32Array(size);
    scratch.layerMesh = new Float32Array(size);
    scratch.referenceMesh = new Float32Array(size);
    scratch.resultMesh = new Float32Array(size);
  }
  if (scratch.weights.length < boneCount) scratch.weights = new Float32Array(boneCount);
};

/** Each bone's translation and scale: blended toward the layer's (override), or the layer's
 * difference from the reference added (additive) */
const blendTranslationsAndScales = (
  base: Float32Array,
  layer: Float32Array,
  reference: Float32Array | null,
  boneWeights: Float32Array,
  boneCount: number,
  indices: Uint16Array | null
) => {
  const count = indices ? indices.length : boneCount;
  for (let i = 0; i < count; i++) {
    const b = indices ? indices[i] : i;
    const w = boneWeights[b];
    if (!(w > 0)) continue;
    const o = b * TRS_FLOATS;
    if (!reference) {
      for (let c = 0; c < 3; c++) base[o + c] += (layer[o + c] - base[o + c]) * w;
      for (let c = 7; c < 10; c++) base[o + c] += (layer[o + c] - base[o + c]) * w;
      continue;
    }
    for (let c = 0; c < 3; c++) base[o + c] += (layer[o + c] - reference[o + c]) * w;
    for (let c = 7; c < 10; c++) {
      const ref = reference[o + c];
      // A zero reference scale has no ratio: the layer's scale adds nothing there
      if (ref !== 0) base[o + c] *= 1 + (layer[o + c] / ref - 1) * w;
    }
  }
};

/**
 * Puts a layer's pose over `base` (both poses of 10 floats a bone, the rig's), in place: each
 * bone by `mask[bone]` (every bone at 1 without one) × the layer's weight
 * (`scratch.input[LAYER_INPUT.WEIGHT]`), in one of {@link LAYER_BLEND}'s modes. An additive mode
 * needs `reference`, the pose the layer's difference is taken from (its untracked channels should
 * resolve to it: `resetPoseAccumulator`'s `reference`); an override ignores it. With a bone list,
 * only its bones are combined (in `MESH` it must hold each of its bones' ancestors); the others
 * keep `base`'s.
 * @internal
 * @param parents the rig's parents (parents before children)
 * @param bones the bones to combine (default: every bone)
 */
export const blendLayerPose = (
  base: Float32Array,
  layer: Float32Array,
  reference: Float32Array | null,
  mask: Float32Array | null,
  mode: number,
  parents: Int16Array,
  scratch: LayerBlendScratch,
  bones?: BoneList | null
) => {
  const weight = scratch.input[LAYER_INPUT.WEIGHT];
  if (!(weight > 0)) return;
  const boneCount = parents.length;
  growScratch(scratch, boneCount);
  const indices = bones ? bones.indices : null;
  const count = indices ? indices.length : boneCount;
  const capped = weight > 1 ? 1 : weight;
  const boneWeights = scratch.weights;
  for (let i = 0; i < count; i++) {
    const b = indices ? indices[i] : i;
    boneWeights[b] = mask ? mask[b] * capped : capped;
  }
  const isAdditive = mode === LAYER_BLEND.ADDITIVE_LOCAL || mode === LAYER_BLEND.ADDITIVE_MESH;
  if (isAdditive && !reference) return;
  const { baseMesh, layerMesh, referenceMesh, resultMesh } = scratch;

  if (mode === LAYER_BLEND.OVERRIDE_LOCAL) {
    for (let i = 0; i < count; i++) {
      const b = indices ? indices[i] : i;
      if (!(boneWeights[b] > 0)) continue;
      const r = b * TRS_FLOATS + 3;
      nlerpInto(base, r, layer, r, base, r, boneWeights, b);
    }
  } else if (mode === LAYER_BLEND.ADDITIVE_LOCAL) {
    for (let i = 0; i < count; i++) {
      const b = indices ? indices[i] : i;
      if (!(boneWeights[b] > 0)) continue;
      const r = b * TRS_FLOATS + 3;
      multiplyInverseFirst(reference!, r, layer, r, delta, 0);
      scaleRotation(delta, 0, boneWeights, b);
      multiply(base, r, delta, 0, base, r);
      normalize(base, r);
    }
  } else {
    // Mesh space: the result's rotations built parents first, each local one from its parent's
    writeMeshRotations(base, parents, baseMesh, bones);
    writeMeshRotations(layer, parents, layerMesh, bones);
    if (reference) writeMeshRotations(reference, parents, referenceMesh, bones);
    const isOverride = mode === LAYER_BLEND.OVERRIDE_MESH;
    for (let i = 0; i < count; i++) {
      const b = indices ? indices[i] : i;
      const parent = parents[b];
      const r = b * TRS_FLOATS + 3;
      const q = b * QUAT_FLOATS;
      if (!(boneWeights[b] > 0)) {
        // Its local rotation kept: it follows its parent's result
        if (parent < 0) {
          for (let c = 0; c < 4; c++) resultMesh[q + c] = base[r + c];
        } else multiply(resultMesh, parent * QUAT_FLOATS, base, r, resultMesh, q);
        continue;
      }
      if (isOverride) {
        nlerpInto(baseMesh, q, layerMesh, q, resultMesh, q, boneWeights, b);
      } else {
        multiplyInverseSecond(layerMesh, q, referenceMesh, q, delta, 0);
        scaleRotation(delta, 0, boneWeights, b);
        multiply(delta, 0, baseMesh, q, resultMesh, q);
        normalize(resultMesh, q);
      }
      if (parent < 0) {
        for (let c = 0; c < 4; c++) base[r + c] = resultMesh[q + c];
      } else multiplyInverseFirst(resultMesh, parent * QUAT_FLOATS, resultMesh, q, base, r);
    }
  }
  blendTranslationsAndScales(
    base,
    layer,
    isAdditive ? reference : null,
    boneWeights,
    boneCount,
    indices
  );
};
