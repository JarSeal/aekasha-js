// A rig's matrices on the CPU (p382): its nodes' world matrices from local TRS, a skin's joint
// matrices and vertices skinned by them, on plain arrays (column-major 4x4 matrices, three's and
// glTF's order). Import-free: the evaluator's core and the bounds (E4) use it on either thread, no
// three. Nothing here allocates.

const TRS_FLOATS = 10;
const MATRIX_FLOATS = 16;

/**
 * Writes the matrix of a translation, rotation (a unit quaternion x, y, z, w) and scale, read from
 * `trs` at `trsOffset` (10 floats), into `out` at `outOffset`.
 * @internal
 */
export const composeTRSMatrix = (
  trs: ArrayLike<number>,
  trsOffset: number,
  out: Float32Array,
  outOffset: number
) => {
  const x = trs[trsOffset + 3];
  const y = trs[trsOffset + 4];
  const z = trs[trsOffset + 5];
  const w = trs[trsOffset + 6];
  const sx = trs[trsOffset + 7];
  const sy = trs[trsOffset + 8];
  const sz = trs[trsOffset + 9];
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;
  out[outOffset] = (1 - (yy + zz)) * sx;
  out[outOffset + 1] = (xy + wz) * sx;
  out[outOffset + 2] = (xz - wy) * sx;
  out[outOffset + 3] = 0;
  out[outOffset + 4] = (xy - wz) * sy;
  out[outOffset + 5] = (1 - (xx + zz)) * sy;
  out[outOffset + 6] = (yz + wx) * sy;
  out[outOffset + 7] = 0;
  out[outOffset + 8] = (xz + wy) * sz;
  out[outOffset + 9] = (yz - wx) * sz;
  out[outOffset + 10] = (1 - (xx + yy)) * sz;
  out[outOffset + 11] = 0;
  out[outOffset + 12] = trs[trsOffset];
  out[outOffset + 13] = trs[trsOffset + 1];
  out[outOffset + 14] = trs[trsOffset + 2];
  out[outOffset + 15] = 1;
};

/**
 * Writes `a` × `b` (each 16 floats at its offset) into `out` at `outOffset`. `out` may be `b` at
 * the same offset (each column of `b` is read before that column of `out` is written), never `a`
 * where they overlap.
 * @internal
 */
export const multiplyMatrices = (
  a: ArrayLike<number>,
  aOffset: number,
  b: ArrayLike<number>,
  bOffset: number,
  out: Float32Array,
  outOffset: number
) => {
  for (let column = 0; column < 4; column++) {
    const b0 = b[bOffset + column * 4];
    const b1 = b[bOffset + column * 4 + 1];
    const b2 = b[bOffset + column * 4 + 2];
    const b3 = b[bOffset + column * 4 + 3];
    for (let row = 0; row < 4; row++) {
      out[outOffset + column * 4 + row] =
        a[aOffset + row] * b0 +
        a[aOffset + 4 + row] * b1 +
        a[aOffset + 8 + row] * b2 +
        a[aOffset + 12 + row] * b3;
    }
  }
};

/**
 * Writes each node's world matrix (in its rig's space, the import root's) from its local TRS (10
 * floats a node, as a rig's `restTRS`) into `out` (16 floats a node). Parents come before their
 * children, as in a rig.
 * @internal
 * @param parents each node's parent index, -1 for a top node
 */
export const computeRigWorldMatrices = (
  parents: ArrayLike<number>,
  localTRS: ArrayLike<number>,
  out: Float32Array
) => {
  for (let i = 0; i < parents.length; i++) {
    composeTRSMatrix(localTRS, i * TRS_FLOATS, out, i * MATRIX_FLOATS);
    const parent = parents[i];
    if (parent < 0) continue;
    // In place: the parent's world matrix × this local one
    multiplyMatrices(out, parent * MATRIX_FLOATS, out, i * MATRIX_FLOATS, out, i * MATRIX_FLOATS);
  }
};

/**
 * Writes a skin's joint matrices, each joint's world matrix × its inverse bind matrix, into `out`
 * (16 floats a joint): what moves a skinned vertex from its geometry's space (a quantized one's
 * included) into the rig's.
 * @internal
 * @param worldMatrices {@link computeRigWorldMatrices}' output
 * @param joints the skin's joints, indices into the rig
 */
export const computeSkinMatrices = (
  worldMatrices: ArrayLike<number>,
  joints: ArrayLike<number>,
  inverseBindMatrices: ArrayLike<number>,
  out: Float32Array
) => {
  for (let j = 0; j < joints.length; j++) {
    multiplyMatrices(
      worldMatrices,
      joints[j] * MATRIX_FLOATS,
      inverseBindMatrices,
      j * MATRIX_FLOATS,
      out,
      j * MATRIX_FLOATS
    );
  }
};

/**
 * Skins vertices on the CPU (linear blend, as three's skinning node does): each position (3
 * floats) by its four joints and weights (a geometry's `skinIndex` and `skinWeight`, the weights
 * as floats), into `out` (3 floats a vertex, in the rig's space).
 * @internal
 * @param skinMatrices {@link computeSkinMatrices}' output
 */
export const skinPositions = (
  positions: ArrayLike<number>,
  skinIndex: ArrayLike<number>,
  skinWeight: ArrayLike<number>,
  skinMatrices: ArrayLike<number>,
  out: Float32Array
) => {
  const count = positions.length / 3;
  for (let v = 0; v < count; v++) {
    const x = positions[v * 3];
    const y = positions[v * 3 + 1];
    const z = positions[v * 3 + 2];
    let ox = 0;
    let oy = 0;
    let oz = 0;
    for (let k = 0; k < 4; k++) {
      const weight = skinWeight[v * 4 + k];
      if (weight === 0) continue;
      const m = skinIndex[v * 4 + k] * MATRIX_FLOATS;
      ox +=
        weight *
        (skinMatrices[m] * x +
          skinMatrices[m + 4] * y +
          skinMatrices[m + 8] * z +
          skinMatrices[m + 12]);
      oy +=
        weight *
        (skinMatrices[m + 1] * x +
          skinMatrices[m + 5] * y +
          skinMatrices[m + 9] * z +
          skinMatrices[m + 13]);
      oz +=
        weight *
        (skinMatrices[m + 2] * x +
          skinMatrices[m + 6] * y +
          skinMatrices[m + 10] * z +
          skinMatrices[m + 14]);
    }
    out[v * 3] = ox;
    out[v * 3 + 1] = oy;
    out[v * 3 + 2] = oz;
  }
};
