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

// p388 Phase 3: the rig's and the skins' products. Unrolled, and with the bottom rows left out,
// it's 2.0-2.2× three's `Matrix4.multiplyMatrices` and 2.4× `multiplyMatrices`' loop (Node, the
// real rigs), and the same floats: a left-out term is a product with an exact 0 or 1.
/**
 * Writes `a` × `b` (each 16 floats at its offset) into `out` at `outOffset`, both affine: their
 * bottom rows are (0, 0, 0, 1), which is read from neither and written into `out`. `out` may be
 * `b` at the same offset (each column of `b` is read before that column of `out` is written),
 * never `a` where they overlap.
 * @internal
 */
export const multiplyAffineMatrices = (
  a: ArrayLike<number>,
  aOffset: number,
  b: ArrayLike<number>,
  bOffset: number,
  out: Float32Array,
  outOffset: number
) => {
  const a11 = a[aOffset];
  const a21 = a[aOffset + 1];
  const a31 = a[aOffset + 2];
  const a12 = a[aOffset + 4];
  const a22 = a[aOffset + 5];
  const a32 = a[aOffset + 6];
  const a13 = a[aOffset + 8];
  const a23 = a[aOffset + 9];
  const a33 = a[aOffset + 10];
  for (let column = 0; column < 12; column += 4) {
    const b0 = b[bOffset + column];
    const b1 = b[bOffset + column + 1];
    const b2 = b[bOffset + column + 2];
    const o = outOffset + column;
    out[o] = a11 * b0 + a12 * b1 + a13 * b2;
    out[o + 1] = a21 * b0 + a22 * b1 + a23 * b2;
    out[o + 2] = a31 * b0 + a32 * b1 + a33 * b2;
    out[o + 3] = 0;
  }
  const b0 = b[bOffset + 12];
  const b1 = b[bOffset + 13];
  const b2 = b[bOffset + 14];
  const o = outOffset + 12;
  out[o] = a11 * b0 + a12 * b1 + a13 * b2 + a[aOffset + 12];
  out[o + 1] = a21 * b0 + a22 * b1 + a23 * b2 + a[aOffset + 13];
  out[o + 2] = a31 * b0 + a32 * b1 + a33 * b2 + a[aOffset + 14];
  out[o + 3] = 1;
};

/**
 * Whether every matrix of an array (16 floats each) is affine, its bottom row exactly (0, 0, 0,
 * 1): what {@link multiplyAffineMatrices} takes. glTF requires it of a skin's inverse bind
 * matrices.
 * @internal
 */
export const areMatricesAffine = (matrices: ArrayLike<number>) => {
  for (let m = 0; m < matrices.length; m += MATRIX_FLOATS) {
    if (matrices[m + 3] !== 0 || matrices[m + 7] !== 0 || matrices[m + 11] !== 0) return false;
    if (matrices[m + 15] !== 1) return false;
  }
  return true;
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
    // In place: the parent's world matrix × this local one, both affine (a TRS, and products of
    // them)
    multiplyAffineMatrices(
      out,
      parent * MATRIX_FLOATS,
      out,
      i * MATRIX_FLOATS,
      out,
      i * MATRIX_FLOATS
    );
  }
};

/**
 * Writes a skin's joint matrices, each joint's world matrix × its inverse bind matrix, into `out`
 * (16 floats a joint): what moves a skinned vertex from its geometry's space (a quantized one's
 * included) into the rig's. Three's `Skeleton.update` makes the same from the bones.
 * @internal
 * @param worldMatrices {@link computeRigWorldMatrices}' output
 * @param joints the skin's joints, indices into the rig
 * @param inverseBindMatrices affine, as glTF requires ({@link areMatricesAffine})
 */
export const computeSkinMatrices = (
  worldMatrices: ArrayLike<number>,
  joints: ArrayLike<number>,
  inverseBindMatrices: ArrayLike<number>,
  out: Float32Array
) => {
  for (let j = 0; j < joints.length; j++) {
    multiplyAffineMatrices(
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

// p382 Phase 4
/**
 * Writes a matrix's translation and rotation (16 floats at `offset`) into `out` (7: x, y, z, then
 * a unit quaternion x, y, z, w), its scale taken out of the rotation: a body's pose from a piece's
 * matrix (a body takes no scale). A mirrored matrix (negative determinant) isn't a rotation:
 * don't pass one.
 * @internal
 */
export const decomposeRigidMatrix = (m: ArrayLike<number>, offset: number, out: Float64Array) => {
  out[0] = m[offset + 12];
  out[1] = m[offset + 13];
  out[2] = m[offset + 14];
  // Not Math.hypot: a builtin call whose arguments V8 boxes (a per-frame caller's allocation)
  const ax = m[offset];
  const ay = m[offset + 1];
  const az = m[offset + 2];
  const bx = m[offset + 4];
  const by = m[offset + 5];
  const bz = m[offset + 6];
  const cx = m[offset + 8];
  const cy = m[offset + 9];
  const cz = m[offset + 10];
  const sx = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
  const sy = Math.sqrt(bx * bx + by * by + bz * bz) || 1;
  const sz = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
  // The rotation's elements, row r column c (three's Quaternion.setFromRotationMatrix)
  const m11 = m[offset] / sx;
  const m21 = m[offset + 1] / sx;
  const m31 = m[offset + 2] / sx;
  const m12 = m[offset + 4] / sy;
  const m22 = m[offset + 5] / sy;
  const m32 = m[offset + 6] / sy;
  const m13 = m[offset + 8] / sz;
  const m23 = m[offset + 9] / sz;
  const m33 = m[offset + 10] / sz;
  const trace = m11 + m22 + m33;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    out[6] = 0.25 / s;
    out[3] = (m32 - m23) * s;
    out[4] = (m13 - m31) * s;
    out[5] = (m21 - m12) * s;
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    out[6] = (m32 - m23) / s;
    out[3] = 0.25 * s;
    out[4] = (m12 + m21) / s;
    out[5] = (m13 + m31) / s;
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    out[6] = (m13 - m31) / s;
    out[3] = (m12 + m21) / s;
    out[4] = 0.25 * s;
    out[5] = (m23 + m32) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    out[6] = (m21 - m12) / s;
    out[3] = (m13 + m31) / s;
    out[4] = (m23 + m32) / s;
    out[5] = 0.25 * s;
  }
};
