// The pose modifiers' maths (p385 L12): bones' transforms in the root's space from a pose, built
// down a chain of bones (each one's ancestors before it), a local rotation written back from a
// rotation in the root's space, and a two-bone solve (Daniel Holden's analytic one) that bends a
// limb to reach a point, its end keeping its rotation. Phase 4's foot lock and foot IK use the
// same solve, and `PoseIK.ts`' two-bone solve with a pole its turns (p401). A transform in the
// root's space is `MESH_FLOATS` doubles: a rotation (x, y, z, w), a position and a uniform scale
// (each bone's x scale: a rig's scales are taken as uniform). The legs' pelvis drop
// (`writeLegDrop`, `lowerBone`) is the leg modifiers' shared step.
// Import-free; nothing allocates, and no double crosses a call (V8 boxes a double argument or
// result of a call it doesn't inline): an angle goes in through the quaternion slot it becomes.

const TRS_FLOATS = 10;

/**
 * Doubles a bone's transform in the root's space takes (`MESH`'s slots).
 * @internal
 */
export const MESH_FLOATS = 8;

/**
 * A bone's transform in the root's space: its rotation, position and scale.
 * @internal
 */
export const MESH = { QX: 0, QY: 1, QZ: 2, QW: 3, X: 4, Y: 5, Z: 6, SCALE: 7 } as const;

/** A limb shorter than this (metres) or a target closer isn't solved */
const EPSILON = 1e-6;
/**
 * How far a solved limb may straighten, of its length: a straight knee has no bend direction.
 * @internal
 */
export const MAX_EXTENSION = 0.9999;

/**
 * Writes `a × b` (quaternions at their offsets) into `out` at `o`; `out` may be `a` or `b`.
 * @internal
 */
export const multiplyQuat = (
  a: Float64Array,
  ao: number,
  b: Float64Array,
  bo: number,
  out: Float64Array,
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
export const multiplyInverseQuat = (
  a: Float64Array,
  ao: number,
  b: Float64Array,
  bo: number,
  out: Float64Array,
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
 * Turns the axis at `q[o]` (a unit vector) and the angle at `q[o + 3]` (radians) into their
 * rotation's quaternion, in place.
 * @internal
 */
export const writeAxisAngle = (q: Float64Array, o: number) => {
  const half = q[o + 3] * 0.5;
  const s = Math.sin(half);
  q[o] *= s;
  q[o + 1] *= s;
  q[o + 2] *= s;
  q[o + 3] = Math.cos(half);
};

/**
 * The transforms in the root's space of a chain's bones (`chain`: rig indices, each bone's parent
 * before it, a top bone's parent the root), from the pose's local ones, into `mesh`
 * (`MESH_FLOATS` a bone, by rig index).
 * @internal
 */
export const writeChainMesh = (
  pose: Float32Array,
  parents: Int16Array,
  chain: Int16Array,
  mesh: Float64Array
) => {
  for (let i = 0; i < chain.length; i++) {
    const b = chain[i];
    const p = b * TRS_FLOATS;
    const o = b * MESH_FLOATS;
    const parent = parents[b];
    const tx = pose[p];
    const ty = pose[p + 1];
    const tz = pose[p + 2];
    if (parent < 0) {
      mesh[o] = pose[p + 3];
      mesh[o + 1] = pose[p + 4];
      mesh[o + 2] = pose[p + 5];
      mesh[o + 3] = pose[p + 6];
      mesh[o + 4] = tx;
      mesh[o + 5] = ty;
      mesh[o + 6] = tz;
      mesh[o + 7] = pose[p + 7];
      continue;
    }
    const po = parent * MESH_FLOATS;
    const qx = mesh[po];
    const qy = mesh[po + 1];
    const qz = mesh[po + 2];
    const qw = mesh[po + 3];
    const s = mesh[po + 7];
    // The translation turned by the parent's rotation: t + 2w(u × t) + 2u × (u × t)
    const cx = 2 * (qy * tz - qz * ty);
    const cy = 2 * (qz * tx - qx * tz);
    const cz = 2 * (qx * ty - qy * tx);
    mesh[o + 4] = mesh[po + 4] + s * (tx + qw * cx + qy * cz - qz * cy);
    mesh[o + 5] = mesh[po + 5] + s * (ty + qw * cy + qz * cx - qx * cz);
    mesh[o + 6] = mesh[po + 6] + s * (tz + qw * cz + qx * cy - qy * cx);
    mesh[o + 7] = s * pose[p + 7];
    const lx = pose[p + 3];
    const ly = pose[p + 4];
    const lz = pose[p + 5];
    const lw = pose[p + 6];
    mesh[o] = qw * lx + qx * lw + qy * lz - qz * ly;
    mesh[o + 1] = qw * ly - qx * lz + qy * lw + qz * lx;
    mesh[o + 2] = qw * lz + qx * ly - qy * lx + qz * lw;
    mesh[o + 3] = qw * lw - qx * lx - qy * ly - qz * lz;
  }
};

/** A rotation's local form, before it's written */
const local = new Float64Array(4);

/**
 * Writes a bone's local rotation into the pose from the rotation in the root's space it should
 * have (`q` at `qo`), against its parent's in `mesh` (the root's for a top bone), normalized.
 * @internal
 */
export const writeLocalRotation = (
  pose: Float32Array,
  bone: number,
  parents: Int16Array,
  mesh: Float64Array,
  q: Float64Array,
  qo: number
) => {
  const parent = parents[bone];
  if (parent < 0) {
    for (let c = 0; c < 4; c++) local[c] = q[qo + c];
  } else multiplyInverseQuat(mesh, parent * MESH_FLOATS, q, qo, local, 0);
  const length = Math.sqrt(
    local[0] * local[0] + local[1] * local[1] + local[2] * local[2] + local[3] * local[3]
  );
  const inv = length > 0 ? 1 / length : 0;
  const p = bone * TRS_FLOATS + 3;
  for (let c = 0; c < 4; c++) pose[p + c] = local[c] * inv;
};

/** The solve's rotations: the knee's bend at the hip and at the knee, the swing to the target,
 * their product (the upper's whole turn), the limb's whole change below the knee and a result */
const R0 = 0;
const R1 = 4;
const R2 = 8;
const R = 12;
const D = 16;
const Q = 20;
/** The solve's cosines in, their angles out: at the hip and the knee, now and wanted, and the
 * swing's */
const ANGLES = 24;
const AC_AB_0 = ANGLES;
const BA_BC_0 = ANGLES + 1;
const AC_AB_1 = ANGLES + 2;
const BA_BC_1 = ANGLES + 3;
const AC_AT_0 = ANGLES + 4;
const ik = new Float64Array(ANGLES + 5);

/**
 * The two-bone solve's turns (`writeTwoBoneTurns`), in the root's space: the upper's whole turn
 * and the lower's bend (about the same axis), each a quaternion at its offset. A caller may change
 * the upper's turn before `writeTwoBoneRotations` (the pole's twist, `PoseIK.ts`).
 * @internal
 */
export const twoBoneTurns = ik;

/**
 * `twoBoneTurns`' offsets: the upper's turn and the lower's bend.
 * @internal
 */
export const TWO_BONE_TURN = { UPPER: R, LOWER: R1 } as const;

/** The cosines at `ik[ANGLES..]` turned into their angles, each clamped to the cosine's range
 * first */
const writeAngles = () => {
  for (let i = ANGLES; i < ik.length; i++) {
    const cos = ik[i];
    ik[i] = Math.acos(cos < -1 ? -1 : cos > 1 ? 1 : cos);
  }
};

/**
 * The turns that bend a limb (`upper`, `lower` below it, `end` below that, their transforms in
 * `mesh` current) so its end reaches the point at `target[to..to + 2]` in the root's space, or as
 * near as the limb's length lets it, into `twoBoneTurns`: the upper swung and bent at its joint,
 * the lower bent at its own, about the plane the limb bends in (a straight limb's: toward the
 * root's +z). False when there's nothing to solve (a bone or the target's distance about 0).
 * @internal
 */
export const writeTwoBoneTurns = (
  mesh: Float64Array,
  upper: number,
  lower: number,
  end: number,
  target: Float64Array,
  to: number
) => {
  const ua = upper * MESH_FLOATS + 4;
  const la = lower * MESH_FLOATS + 4;
  const ea = end * MESH_FLOATS + 4;
  const ax = mesh[ua];
  const ay = mesh[ua + 1];
  const az = mesh[ua + 2];
  const abx = mesh[la] - ax;
  const aby = mesh[la + 1] - ay;
  const abz = mesh[la + 2] - az;
  const acx = mesh[ea] - ax;
  const acy = mesh[ea + 1] - ay;
  const acz = mesh[ea + 2] - az;
  const bcx = acx - abx;
  const bcy = acy - aby;
  const bcz = acz - abz;
  const atx = target[to] - ax;
  const aty = target[to + 1] - ay;
  const atz = target[to + 2] - az;
  const lab = Math.sqrt(abx * abx + aby * aby + abz * abz);
  const lcb = Math.sqrt(bcx * bcx + bcy * bcy + bcz * bcz);
  const lac = Math.sqrt(acx * acx + acy * acy + acz * acz);
  const latFree = Math.sqrt(atx * atx + aty * aty + atz * atz);
  if (lab < EPSILON || lcb < EPSILON || lac < EPSILON || latFree < EPSILON) return false;
  const reach = (lab + lcb) * MAX_EXTENSION;
  const lat = latFree > reach ? reach : latFree;

  // The angles at the hip and the knee now, the ones that put the end at the target's distance,
  // and the swing from the end's direction to the target's
  ik[AC_AB_0] = (acx * abx + acy * aby + acz * abz) / (lac * lab);
  ik[BA_BC_0] = -(abx * bcx + aby * bcy + abz * bcz) / (lab * lcb);
  ik[AC_AB_1] = (lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat);
  ik[BA_BC_1] = (lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb);
  ik[AC_AT_0] = (acx * atx + acy * aty + acz * atz) / (lac * latFree);
  writeAngles();

  // The bend's axis: across the limb's plane, a straight limb's toward +z
  let nx = acy * abz - acz * aby;
  let ny = acz * abx - acx * abz;
  let nz = acx * aby - acy * abx;
  let n = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (n < EPSILON * lac * lab) {
    nx = acy;
    ny = -acx;
    nz = 0;
    n = Math.sqrt(nx * nx + ny * ny);
    if (n < EPSILON * lac) {
      nx = 1;
      ny = 0;
      n = 1;
    }
  }
  ik[R0] = ik[R1] = nx / n;
  ik[R0 + 1] = ik[R1 + 1] = ny / n;
  ik[R0 + 2] = ik[R1 + 2] = nz / n;
  ik[R0 + 3] = ik[AC_AB_1] - ik[AC_AB_0];
  ik[R1 + 3] = ik[BA_BC_1] - ik[BA_BC_0];
  writeAxisAngle(ik, R0);
  writeAxisAngle(ik, R1);

  // The swing from the end's direction to the target's
  const mx = acy * atz - acz * aty;
  const my = acz * atx - acx * atz;
  const mz = acx * aty - acy * atx;
  const m = Math.sqrt(mx * mx + my * my + mz * mz);
  if (m < EPSILON * lac * latFree) {
    ik[R2] = 0;
    ik[R2 + 1] = 0;
    ik[R2 + 2] = 0;
    ik[R2 + 3] = 1;
  } else {
    ik[R2] = mx / m;
    ik[R2 + 1] = my / m;
    ik[R2 + 2] = mz / m;
    ik[R2 + 3] = ik[AC_AT_0];
    writeAxisAngle(ik, R2);
  }
  // The upper's whole turn: bent, then swung
  multiplyQuat(ik, R2, ik, R0, ik, R);
  return true;
};

/**
 * Writes a limb's three local rotations into the pose from `twoBoneTurns`: the upper turned, the
 * lower bent at its joint in its own frame (its parent carries the upper's change), and the end
 * given the rotation in the root's space at `endRotation[eo..eo + 3]` (its own in `mesh` keeps
 * it). `mesh` is left as it was (stale for the limb).
 * @internal
 */
export const writeTwoBoneRotations = (
  pose: Float32Array,
  parents: Int16Array,
  mesh: Float64Array,
  upper: number,
  lower: number,
  end: number,
  endRotation: Float64Array,
  eo: number
) => {
  multiplyQuat(ik, R, mesh, upper * MESH_FLOATS, ik, Q);
  writeLocalRotation(pose, upper, parents, mesh, ik, Q);
  multiplyQuat(ik, R1, mesh, lower * MESH_FLOATS, ik, Q);
  writeLocalRotation(pose, lower, parents, mesh, ik, Q);
  // The end: its parent turned by R × R1
  multiplyQuat(ik, R, ik, R1, ik, D);
  multiplyInverseQuat(ik, D, endRotation, eo, ik, Q);
  writeLocalRotation(pose, end, parents, mesh, ik, Q);
};

/**
 * Bends a limb (`upper`, `lower` below it, `end` below that, their transforms in `mesh` current)
 * so its end reaches the point at `target[to..to + 2]` in the root's space, or as near as the limb's
 * length lets it: the upper bone swung and bent at its joint, the lower bent at its own, about the
 * plane the limb bends in (a straight limb's: toward the root's +z, a humanoid's knees forward),
 * and the end given the rotation in the root's space it had. Writes the three local rotations into
 * the pose; `mesh` is left as it was (stale for the limb).
 * @internal
 */
export const solveTwoBone = (
  pose: Float32Array,
  parents: Int16Array,
  mesh: Float64Array,
  upper: number,
  lower: number,
  end: number,
  target: Float64Array,
  to: number
) => {
  if (!writeTwoBoneTurns(mesh, upper, lower, end, target, to)) return;
  writeTwoBoneRotations(pose, parents, mesh, upper, lower, end, mesh, end * MESH_FLOATS);
};

// p385 L12, L33, L34: the legs' pelvis drop, shared by `STRIDE_WARP`, `FOOT_LOCK` and `FOOT_IK`
/** How far a solved leg may straighten, of its length, before the pelvis lowers */
const REACH = 0.98;
/** The pelvis lowers at most this much of a leg's length, without a cap */
const MAX_PELVIS_DROP = 0.2;
/** A drop under this (the root's space) is a straight leg's rounding: none */
const MIN_DROP = 1e-6;

/**
 * `legDrop`'s slots: how far the pelvis lowers (the root's space), and the most it may (0: each
 * leg's `MAX_PELVIS_DROP` of its length).
 * @internal
 */
export const LEG_DROP = { DROP: 0, CAP: 1 } as const;

/**
 * The pelvis' drop the legs need, and its cap (`LEG_DROP`'s slots): set by a modifier, read by
 * `writeLegDrop` and `lowerBone`.
 * @internal
 */
export const legDrop = new Float64Array(2);

/**
 * The pelvis' drop a leg needs to reach its target (at `target[to..to + 2]`, the root's space) into
 * `legDrop[DROP]`, the larger of it and what's there: its reach its length × `REACH`, or its
 * stretch now if more; at most `legDrop[CAP]` (0: `MAX_PELVIS_DROP` of the leg's length). `bones`
 * are the hips, then each side's upper leg, lower leg and foot (`side` 0 the left, 1 the right).
 * @internal
 */
export const writeLegDrop = (
  mesh: Float64Array,
  bones: Int16Array,
  side: number,
  target: Float64Array,
  to: number
) => {
  const a = bones[1 + side * 3] * MESH_FLOATS + 4;
  const b = bones[2 + side * 3] * MESH_FLOATS + 4;
  const c = bones[3 + side * 3] * MESH_FLOATS + 4;
  const cx = mesh[c];
  const cy = mesh[c + 1];
  const cz = mesh[c + 2];
  const tx = target[to];
  const ty = target[to + 1];
  const tz = target[to + 2];
  const abx = mesh[b] - mesh[a];
  const aby = mesh[b + 1] - mesh[a + 1];
  const abz = mesh[b + 2] - mesh[a + 2];
  const bcx = cx - mesh[b];
  const bcy = cy - mesh[b + 1];
  const bcz = cz - mesh[b + 2];
  const acx = cx - mesh[a];
  const acy = cy - mesh[a + 1];
  const acz = cz - mesh[a + 2];
  const length =
    Math.sqrt(abx * abx + aby * aby + abz * abz) + Math.sqrt(bcx * bcx + bcy * bcy + bcz * bcz);
  const stretch = Math.sqrt(acx * acx + acy * acy + acz * acz);
  const reach = stretch > length * REACH ? stretch : length * REACH;
  const vx = tx - mesh[a];
  const vy = ty - mesh[a + 1];
  const vz = tz - mesh[a + 2];
  const ground = vx * vx + vz * vz;
  if (ground + vy * vy <= reach * reach) return;
  // The hip lowered until the target is at its reach (to the target's height past its reach)
  let drop = ground < reach * reach ? -vy - Math.sqrt(reach * reach - ground) : -vy;
  const cap = legDrop[LEG_DROP.CAP];
  const limit = cap > 0 ? cap : length * MAX_PELVIS_DROP;
  if (drop > limit) drop = limit;
  if (drop > MIN_DROP && drop > legDrop[LEG_DROP.DROP]) legDrop[LEG_DROP.DROP] = drop;
};

/**
 * Lowers a bone by `legDrop[DROP]` in the root's space (its local translation through its parent's
 * rotation and scale, the parent's transform in `mesh`).
 * @internal
 */
export const lowerBone = (
  pose: Float32Array,
  parents: Int16Array,
  mesh: Float64Array,
  bone: number
) => {
  const drop = legDrop[LEG_DROP.DROP];
  const p = bone * TRS_FLOATS;
  const parent = parents[bone];
  if (parent < 0) {
    pose[p + 1] -= drop;
    return;
  }
  // (0, -drop, 0) turned by the parent's rotation's inverse, over its scale
  const o = parent * MESH_FLOATS;
  const qx = -mesh[o];
  const qy = -mesh[o + 1];
  const qz = -mesh[o + 2];
  const qw = mesh[o + 3];
  const ty = -drop / mesh[o + 7];
  const cx = 2 * (-qz * ty);
  const cz = 2 * (qx * ty);
  pose[p] += qw * cx + qy * cz;
  pose[p + 1] += ty + qz * cx - qx * cz;
  pose[p + 2] += qw * cz - qy * cx;
};
