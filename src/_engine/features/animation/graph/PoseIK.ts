// The IK solvers and joint limits (p401, p400 D1, D4): our own, on the pose buffers, beside
// `PoseMath.ts`. Three's `CCDIKSolver` can't solve our pose (it reads and writes `Bone` TRS and
// world matrices, which our bones outside the scene graph never have) and allocates in its loop;
// p401 Phase 0 measured it against `solveCcd` as a reference only (`devTools/bench/ikSpike.ts`:
// ours 4-5× faster, a smaller miss at every iteration count).
// - `solveTwoBonePole`: `PoseMath.ts`' analytic two-bone solve, its limb twisted about the line to
//   the target so its middle joint points at a pole (a point or a direction), the reach eased near
//   full extension (soft: the limb never snaps straight), the end's rotation kept or matched.
// - `solveCcd`: cyclic coordinate descent down a path of bones, each link from the end up to the
//   top turned so the end's tip points at the target, the iterations until the tip is within the
//   tolerance. Mechanical chains: hinges take their exact best turn on their plane. It can settle in
//   a local minimum against a limit (Phase 0: 2 of 180 targets on the robot arm, the turret turned
//   away with arm1 at its limit, as three's does): a target eased from where the tip is keeps away.
// - `solveFabrik`: forward and backward reaching on the bones' positions, each forward pass turning
//   each bone the shortest way onto its new segment (so its twist is kept) and limiting it there,
//   the positions after it the limited bones'. Free chains: no singularity at full reach.
// - `alignChainToPoints` (p405): FABRIK's forward pass once onto points given for the bones'
//   origins and the tip (a `SPRING_CHAIN`'s simulated points), each bone within its limit.
// - The limits (`JOINT_LIMIT`, a record a joint, the same for every solver and later for look-at
//   and the ragdoll's joints): free, swing-twist (an elliptical cone of two half-angles about the
//   bone's twist axis, and a twist range) or a hinge (a turn about one axis within a range), each
//   against the bone's rest local rotation: `applySwingTwistLimit`, `applyHingeLimit`. A wanted
//   angle past a range is taken round to within half a turn of its centre before the clamp, so a
//   hinge folded against one end may land at the other (as three's does; without it CCD sticks
//   there), which can pop when a target moves near a limit.
// A chain's `path` is a line of bones, each the parent of the next. The bones' transforms in the
// root's space (`mesh`, `MESH_FLOATS` a bone) must be current for the path and its ancestors; CCD
// and FABRIK leave them current for the path (a bone off it, a finger below the end, is stale), the
// two-bone solve leaves them as they were. Nothing allocates, and no double crosses a call: a
// solve's settings and results go through its array (`IK_SOLVE`, `TWO_BONE`), a limit's through
// its record. Import-free but for `PoseMath.ts`. Past 800 lines: the solvers share one scratch and
// one link's turn (`turnLink`, the limits), which a split would export.
import {
  MAX_EXTENSION,
  MESH_FLOATS,
  TWO_BONE_TURN,
  multiplyInverseQuat,
  multiplyQuat,
  twoBoneTurns,
  writeTwoBoneRotations,
  writeTwoBoneTurns,
} from './PoseMath';

const TRS_FLOATS = 10;

/**
 * A joint's kind in a limit record: free, swing-twist (a cone and a twist range) or a hinge (a turn
 * about one axis within a range).
 * @internal
 */
export const JOINT_KIND = { FREE: 0, SWING_TWIST: 1, HINGE: 2 } as const;

/**
 * A joint limit's slots (`JOINT_LIMIT_FLOATS` a joint), against the bone's rest local rotation, in
 * its own frame: its `JOINT_KIND`; its axis (a unit vector: a swing-twist joint's twist axis, the
 * bone's length; a hinge's axis); a swing-twist joint's first swing axis (a unit vector across the
 * axis) and its largest swing about it and about the axis × it (radians; a cone when equal); and
 * the twist's or the hinge's range (radians).
 * @internal
 */
export const JOINT_LIMIT = {
  KIND: 0,
  AXIS_X: 1,
  AXIS_Y: 2,
  AXIS_Z: 3,
  SWING_AXIS_X: 4,
  SWING_AXIS_Y: 5,
  SWING_AXIS_Z: 6,
  SWING_1: 7,
  SWING_2: 8,
  TWIST_MIN: 9,
  TWIST_MAX: 10,
} as const;

/**
 * Doubles a joint limit takes.
 * @internal
 */
export const JOINT_LIMIT_FLOATS = 11;

/**
 * A joint limit to write into a record (`writeJointLimit`), radians, in the bone's own frame.
 * @internal
 */
export type JointLimitInput = {
  readonly kind: keyof typeof JOINT_KIND;
  /** The twist's axis (the bone's length) or the hinge's; +y by default. */
  readonly axis?: readonly [number, number, number];
  /** The first swing axis, made square to `axis`; the frame's x by default (z when `axis` is x). */
  readonly swingAxis?: readonly [number, number, number];
  /** The largest swing: one half-angle (a cone), or about the swing axis and about the other. */
  readonly swing?: number | readonly [number, number];
  /** The twist's or the hinge's range; a whole turn by default. */
  readonly twist?: readonly [number, number];
};

/**
 * Writes a joint limit into `limits` at `l` (at the attach: it reads an object): the axes
 * normalized, the swing axis made square to the axis.
 * @internal
 */
export const writeJointLimit = (limits: Float64Array, l: number, input: JointLimitInput) => {
  const [ax, ay, az] = input.axis ?? [0, 1, 0];
  const a = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
  const tx = ax / a;
  const ty = ay / a;
  const tz = az / a;
  let [sx, sy, sz] = input.swingAxis ?? (Math.abs(tx) > 0.9 ? [0, 0, 1] : [1, 0, 0]);
  const along = sx * tx + sy * ty + sz * tz;
  sx -= along * tx;
  sy -= along * ty;
  sz -= along * tz;
  const s = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
  const swing = input.swing ?? Math.PI;
  const [twistMin, twistMax] = input.twist ?? [-Math.PI, Math.PI];
  limits[l + JOINT_LIMIT.KIND] = JOINT_KIND[input.kind];
  limits[l + JOINT_LIMIT.AXIS_X] = tx;
  limits[l + JOINT_LIMIT.AXIS_Y] = ty;
  limits[l + JOINT_LIMIT.AXIS_Z] = tz;
  limits[l + JOINT_LIMIT.SWING_AXIS_X] = sx / s;
  limits[l + JOINT_LIMIT.SWING_AXIS_Y] = sy / s;
  limits[l + JOINT_LIMIT.SWING_AXIS_Z] = sz / s;
  limits[l + JOINT_LIMIT.SWING_1] = typeof swing === 'number' ? swing : swing[0];
  limits[l + JOINT_LIMIT.SWING_2] = typeof swing === 'number' ? swing : swing[1];
  limits[l + JOINT_LIMIT.TWIST_MIN] = twistMin;
  limits[l + JOINT_LIMIT.TWIST_MAX] = twistMax;
};

/**
 * A CCD or FABRIK solve's slots in its `solve` array: in, the most iterations, the tolerance
 * (metres: done when the tip is that near), the largest turn a link takes a step (radians, 0 none:
 * the damping), the tip (a point in the end bone's own frame, its origin by default); out, the miss
 * (the tip's distance from the target) and the iterations it took.
 * @internal
 */
export const IK_SOLVE = {
  ITERATIONS: 0,
  TOLERANCE: 1,
  MAX_STEP: 2,
  TIP_X: 3,
  TIP_Y: 4,
  TIP_Z: 5,
  MISS: 6,
  ITERATIONS_USED: 7,
} as const;

/**
 * Doubles a solve's `solve` array takes.
 * @internal
 */
export const IK_SOLVE_FLOATS = 8;

/**
 * The most bones a FABRIK path takes (its scratch is sized for it).
 * @internal
 */
export const MAX_IK_CHAIN = 64;

/**
 * A two-bone solve's pole: none (the limb bends in the plane it bends in now, a straight one toward
 * the root's +z), a point its middle joint points at, or a direction.
 * @internal
 */
export const TWO_BONE_POLE = { NONE: 0, POINT: 1, DIRECTION: 2 } as const;

/**
 * A two-bone solve's slots in its `twoBone` array (the root's space): in, the target; the pole (a
 * point or a direction) and its kind (`TWO_BONE_POLE`); the soft reach (the share of the limb's
 * length over which the reach eases toward full extension, 0 none); whether the end takes the
 * rotation at `END_QX..` (1) or keeps its own (0); out, the miss (the end's distance from the
 * target).
 * @internal
 */
export const TWO_BONE = {
  TARGET_X: 0,
  TARGET_Y: 1,
  TARGET_Z: 2,
  POLE_X: 3,
  POLE_Y: 4,
  POLE_Z: 5,
  POLE: 6,
  SOFT: 7,
  MATCH: 8,
  END_QX: 9,
  END_QY: 10,
  END_QZ: 11,
  END_QW: 12,
  MISS: 13,
} as const;

/**
 * Doubles a two-bone solve's `twoBone` array takes.
 * @internal
 */
export const TWO_BONE_FLOATS = 14;

/** A turn smaller than this (radians) isn't taken */
const MIN_TURN = 1e-6;
/** A vector shorter than this (metres, or squared) has no direction */
const EPSILON = 1e-9;
/** A quaternion's dot with another past this is no change */
const SAME = 1 - 1e-14;

/** The scratch: the tip's position; the vectors a link turns from and toward; its new local
 * rotation, its new rotation in the root's space and its old local one; the soft target; the
 * pole's twist */
const TIP = 0;
const FROM = 3;
const TO = 6;
const LOCAL = 9;
const NEW_MESH = 13;
const OLD = 17;
const SOFT_TARGET = 21;
const POLE_TWIST = 24;
/** The doubles the helpers pass (none crosses a call): an angle to clamp, the solve's damping, the
 * tip's miss, FABRIK's chain length */
const ANGLE = 28;
const MAX_STEP = 29;
const MISS = 30;
const TOTAL = 31;
const scratch = new Float64Array(32);
/** FABRIK's points (the path's bones' origins and the tip) and segments (each bone's: its
 * direction in its own frame, its length) */
const points = new Float64Array((MAX_IK_CHAIN + 1) * 3);
const segments = new Float64Array(MAX_IK_CHAIN * 4);

// --- The limits ---

/** The wanted angle in `scratch[ANGLE]` taken round to within half a turn of the range's centre,
 * then clamped, in place */
const clampAngle = (limits: Float64Array, l: number) => {
  const min = limits[l + JOINT_LIMIT.TWIST_MIN];
  const max = limits[l + JOINT_LIMIT.TWIST_MAX];
  const centre = (min + max) * 0.5;
  const angle = scratch[ANGLE];
  const a = angle - 2 * Math.PI * Math.floor((angle - centre + Math.PI) / (2 * Math.PI));
  scratch[ANGLE] = a < min ? min : a > max ? max : a;
};

/**
 * Limits the local rotation at `q[qo..qo + 3]` (a bone's, `bone`) in place to its swing-twist
 * record (`limits` at `l`) against the bone's rest local rotation (`rest`, the rig's TRS): its
 * change from the rest split into a twist about the axis and a swing across it, the swing brought
 * back into the ellipse of its two half-angles (along its own direction; onto the segment when a
 * half-angle is 0), the twist clamped to its range. True when it changed the rotation.
 * @internal
 */
export const applySwingTwistLimit = (
  q: Float64Array,
  qo: number,
  rest: Float32Array,
  bone: number,
  limits: Float64Array,
  l: number
) => {
  const p = bone * TRS_FLOATS + 3;
  const rx = rest[p];
  const ry = rest[p + 1];
  const rz = rest[p + 2];
  const rw = rest[p + 3];
  const qx = q[qo];
  const qy = q[qo + 1];
  const qz = q[qo + 2];
  const qw = q[qo + 3];
  // The change from the rest: rest⁻¹ × q, its w kept positive
  let dx = rw * qx - rx * qw - ry * qz + rz * qy;
  let dy = rw * qy + rx * qz - ry * qw - rz * qx;
  let dz = rw * qz - rx * qy + ry * qx - rz * qw;
  let dw = rw * qw + rx * qx + ry * qy + rz * qz;
  if (dw < 0) {
    dx = -dx;
    dy = -dy;
    dz = -dz;
    dw = -dw;
  }
  const tx = limits[l + JOINT_LIMIT.AXIS_X];
  const ty = limits[l + JOINT_LIMIT.AXIS_Y];
  const tz = limits[l + JOINT_LIMIT.AXIS_Z];
  // The twist: the change's part about the axis, (axis × sin, cos) of its half-angle
  const along = dx * tx + dy * ty + dz * tz;
  const n = Math.sqrt(along * along + dw * dw);
  const ts = n > 1e-12 ? along / n : 0;
  const tc = n > 1e-12 ? dw / n : 1;
  // The swing: the change × the twist⁻¹, its w kept positive
  const kx = -tx * ts;
  const ky = -ty * ts;
  const kz = -tz * ts;
  let sx = dw * kx + dx * tc + dy * kz - dz * ky;
  let sy = dw * ky - dx * kz + dy * tc + dz * kx;
  let sz = dw * kz + dx * ky - dy * kx + dz * tc;
  let sw = dw * tc - dx * kx - dy * ky - dz * kz;
  if (sw < 0) {
    sx = -sx;
    sy = -sy;
    sz = -sz;
    sw = -sw;
  }
  // The swing as a vector in the plane of its two axes
  const ax = limits[l + JOINT_LIMIT.SWING_AXIS_X];
  const ay = limits[l + JOINT_LIMIT.SWING_AXIS_Y];
  const az = limits[l + JOINT_LIMIT.SWING_AXIS_Z];
  const bx = ty * az - tz * ay;
  const by = tz * ax - tx * az;
  const bz = tx * ay - ty * ax;
  const sinHalf = Math.sqrt(sx * sx + sy * sy + sz * sz);
  let x = 0;
  let y = 0;
  if (sinHalf > 1e-12) {
    const k = (2 * Math.atan2(sinHalf, sw)) / sinHalf;
    x = k * (sx * ax + sy * ay + sz * az);
    y = k * (sx * bx + sy * by + sz * bz);
  }
  const a = limits[l + JOINT_LIMIT.SWING_1];
  const b = limits[l + JOINT_LIMIT.SWING_2];
  let changed = false;
  if (a <= 0 || b <= 0) {
    const cx = a <= 0 ? 0 : x > a ? a : x < -a ? -a : x;
    const cy = b <= 0 ? 0 : y > b ? b : y < -b ? -b : y;
    if (cx !== x || cy !== y) {
      x = cx;
      y = cy;
      changed = true;
    }
  } else {
    const r = (x / a) * (x / a) + (y / b) * (y / b);
    if (r > 1) {
      const k = 1 / Math.sqrt(r);
      x *= k;
      y *= k;
      changed = true;
    }
  }
  let twist = 2 * Math.atan2(ts, tc);
  twist -= 2 * Math.PI * Math.floor((twist + Math.PI) / (2 * Math.PI));
  scratch[ANGLE] = twist;
  clampAngle(limits, l);
  const clamped = scratch[ANGLE];
  const wrapped = twist - 2 * Math.PI * Math.round((twist - clamped) / (2 * Math.PI));
  if (Math.abs(clamped - wrapped) > 1e-12) changed = true;
  if (!changed) return false;

  // The limited swing and twist, swing × twist, the rest × that
  const angle = Math.sqrt(x * x + y * y);
  let ux = 0;
  let uy = 0;
  let uz = 0;
  let uw = 1;
  if (angle > 1e-12) {
    const k = Math.sin(angle * 0.5) / angle;
    ux = (x * ax + y * bx) * k;
    uy = (x * ay + y * by) * k;
    uz = (x * az + y * bz) * k;
    uw = Math.cos(angle * 0.5);
  }
  const h = Math.sin(clamped * 0.5);
  const vx = tx * h;
  const vy = ty * h;
  const vz = tz * h;
  const vw = Math.cos(clamped * 0.5);
  const ex = uw * vx + ux * vw + uy * vz - uz * vy;
  const ey = uw * vy - ux * vz + uy * vw + uz * vx;
  const ez = uw * vz + ux * vy - uy * vx + uz * vw;
  const ew = uw * vw - ux * vx - uy * vy - uz * vz;
  q[qo] = rw * ex + rx * ew + ry * ez - rz * ey;
  q[qo + 1] = rw * ey - rx * ez + ry * ew + rz * ex;
  q[qo + 2] = rw * ez + rx * ey - ry * ex + rz * ew;
  q[qo + 3] = rw * ew - rx * ex - ry * ey - rz * ez;
  return true;
};

/**
 * Limits the local rotation at `q[qo..qo + 3]` (a bone's, `bone`) in place to its hinge record
 * (`limits` at `l`) against the bone's rest local rotation: its change from the rest kept only about
 * the hinge's axis (its other turns dropped), its angle clamped to the range. True when it changed
 * the rotation.
 * @internal
 */
export const applyHingeLimit = (
  q: Float64Array,
  qo: number,
  rest: Float32Array,
  bone: number,
  limits: Float64Array,
  l: number
) => {
  const p = bone * TRS_FLOATS + 3;
  const rx = rest[p];
  const ry = rest[p + 1];
  const rz = rest[p + 2];
  const rw = rest[p + 3];
  const qx = q[qo];
  const qy = q[qo + 1];
  const qz = q[qo + 2];
  const qw = q[qo + 3];
  const dx = rw * qx - rx * qw - ry * qz + rz * qy;
  const dy = rw * qy + rx * qz - ry * qw - rz * qx;
  const dz = rw * qz - rx * qy + ry * qx - rz * qw;
  const dw = rw * qw + rx * qx + ry * qy + rz * qz;
  const tx = limits[l + JOINT_LIMIT.AXIS_X];
  const ty = limits[l + JOINT_LIMIT.AXIS_Y];
  const tz = limits[l + JOINT_LIMIT.AXIS_Z];
  const along = dx * tx + dy * ty + dz * tz;
  const ox = dx - along * tx;
  const oy = dy - along * ty;
  const oz = dz - along * tz;
  let angle = 2 * Math.atan2(along, dw);
  angle -= 2 * Math.PI * Math.floor((angle + Math.PI) / (2 * Math.PI));
  scratch[ANGLE] = angle;
  clampAngle(limits, l);
  const clamped = scratch[ANGLE];
  const wrapped = angle - 2 * Math.PI * Math.round((angle - clamped) / (2 * Math.PI));
  if (Math.abs(clamped - wrapped) <= 1e-12 && ox * ox + oy * oy + oz * oz < 1e-18) return false;
  // rest × (axis, angle)
  const h = Math.sin(clamped * 0.5);
  const ex = tx * h;
  const ey = ty * h;
  const ez = tz * h;
  const ew = Math.cos(clamped * 0.5);
  q[qo] = rw * ex + rx * ew + ry * ez - rz * ey;
  q[qo + 1] = rw * ey - rx * ez + ry * ew + rz * ex;
  q[qo + 2] = rw * ez + rx * ey - ry * ex + rz * ew;
  q[qo + 3] = rw * ew - rx * ex - ry * ey - rz * ez;
  return true;
};

// --- A link's turn, shared by CCD and FABRIK ---

/** The end's tip (`solve`'s at `tip`, `IK_SOLVE.TIP_X` by default, in its own frame) in the
 * root's space, into `scratch[TIP..]` */
const writeTip = (
  mesh: Float64Array,
  end: number,
  solve: Float64Array,
  tip: number = IK_SOLVE.TIP_X
) => {
  const o = end * MESH_FLOATS;
  const qx = mesh[o];
  const qy = mesh[o + 1];
  const qz = mesh[o + 2];
  const qw = mesh[o + 3];
  const s = mesh[o + 7];
  const tx = solve[tip];
  const ty = solve[tip + 1];
  const tz = solve[tip + 2];
  // t + 2w(u × t) + 2u × (u × t)
  const cx = 2 * (qy * tz - qz * ty);
  const cy = 2 * (qz * tx - qx * tz);
  const cz = 2 * (qx * ty - qy * tx);
  scratch[TIP] = mesh[o + 4] + s * (tx + qw * cx + qy * cz - qz * cy);
  scratch[TIP + 1] = mesh[o + 5] + s * (ty + qw * cy + qz * cx - qx * cz);
  scratch[TIP + 2] = mesh[o + 6] + s * (tz + qw * cz + qx * cy - qy * cx);
};

/** The bone's rotation in the root's space from its local one in `scratch[LOCAL..]` (its parent's
 * in `mesh`, the root's identity for a top bone), into `scratch[NEW_MESH..]` */
const writeMeshFromLocal = (parents: Int16Array, mesh: Float64Array, bone: number) => {
  const parent = parents[bone];
  if (parent >= 0) {
    multiplyQuat(mesh, parent * MESH_FLOATS, scratch, LOCAL, scratch, NEW_MESH);
    return;
  }
  for (let c = 0; c < 4; c++) scratch[NEW_MESH + c] = scratch[LOCAL + c];
};

/**
 * Turns a link (`bone`, its transform in `mesh` current) from `scratch[FROM..]` toward
 * `scratch[TO..]` (two vectors from it, the root's space), at most `scratch[MAX_STEP]` (0 any), limited by
 * its record: a hinge about its axis by the angle between the two flattened onto its plane, any
 * other the shortest way. Writes its local rotation into the pose and its new rotation in the
 * root's space into `scratch[NEW_MESH..]`; false when it didn't change. A link with no turn to take
 * isn't limited either: it keeps the pose's rotation (a clip's own, past a limit or not).
 */
const turnLink = (
  pose: Float32Array,
  parents: Int16Array,
  rest: Float32Array,
  mesh: Float64Array,
  bone: number,
  limits: Float64Array,
  l: number
) => {
  const o = bone * MESH_FLOATS;
  const p = bone * TRS_FLOATS + 3;
  const maxStep = scratch[MAX_STEP];
  for (let c = 0; c < 4; c++) scratch[OLD + c] = pose[p + c];
  const kind = limits[l + JOINT_LIMIT.KIND];
  const qx = mesh[o];
  const qy = mesh[o + 1];
  const qz = mesh[o + 2];
  const qw = mesh[o + 3];
  let ax = scratch[FROM];
  let ay = scratch[FROM + 1];
  let az = scratch[FROM + 2];
  let bx = scratch[TO];
  let by = scratch[TO + 1];
  let bz = scratch[TO + 2];
  if (kind === JOINT_KIND.HINGE) {
    const lx = limits[l + JOINT_LIMIT.AXIS_X];
    const ly = limits[l + JOINT_LIMIT.AXIS_Y];
    const lz = limits[l + JOINT_LIMIT.AXIS_Z];
    // The axis in the root's space
    const cx = 2 * (qy * lz - qz * ly);
    const cy = 2 * (qz * lx - qx * lz);
    const cz = 2 * (qx * ly - qy * lx);
    const hx = lx + qw * cx + qy * cz - qz * cy;
    const hy = ly + qw * cy + qz * cx - qx * cz;
    const hz = lz + qw * cz + qx * cy - qy * cx;
    const da = ax * hx + ay * hy + az * hz;
    const db = bx * hx + by * hy + bz * hz;
    ax -= da * hx;
    ay -= da * hy;
    az -= da * hz;
    bx -= db * hx;
    by -= db * hy;
    bz -= db * hz;
    if (ax * ax + ay * ay + az * az < EPSILON || bx * bx + by * by + bz * bz < EPSILON)
      return false;
    const mx = ay * bz - az * by;
    const my = az * bx - ax * bz;
    const mz = ax * by - ay * bx;
    let turn = Math.atan2(mx * hx + my * hy + mz * hz, ax * bx + ay * by + az * bz);
    if (maxStep > 0) turn = turn > maxStep ? maxStep : turn < -maxStep ? -maxStep : turn;
    if (turn < MIN_TURN && turn > -MIN_TURN) return false;
    // The old local × the turn about the axis in its own frame
    const s = Math.sin(turn * 0.5);
    const ex = lx * s;
    const ey = ly * s;
    const ez = lz * s;
    const ew = Math.cos(turn * 0.5);
    const ox = scratch[OLD];
    const oy = scratch[OLD + 1];
    const oz = scratch[OLD + 2];
    const ow = scratch[OLD + 3];
    scratch[LOCAL] = ow * ex + ox * ew + oy * ez - oz * ey;
    scratch[LOCAL + 1] = ow * ey - ox * ez + oy * ew + oz * ex;
    scratch[LOCAL + 2] = ow * ez + ox * ey - oy * ex + oz * ew;
    scratch[LOCAL + 3] = ow * ew - ox * ex - oy * ey - oz * ez;
    applyHingeLimit(scratch, LOCAL, rest, bone, limits, l);
  } else {
    // The shortest arc from one to the other, as a turn × the bone's rotation in the root's space
    const la = Math.sqrt(ax * ax + ay * ay + az * az);
    const lb = Math.sqrt(bx * bx + by * by + bz * bz);
    if (la < EPSILON || lb < EPSILON) return false;
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
    let angle = Math.atan2(nl / (la * lb), (ax * bx + ay * by + az * bz) / (la * lb));
    if (maxStep > 0 && angle > maxStep) angle = maxStep;
    if (angle < MIN_TURN || nl < EPSILON * la * lb) return false;
    const h = Math.sin(angle * 0.5) / nl;
    const rx = nx * h;
    const ry = ny * h;
    const rz = nz * h;
    const rw = Math.cos(angle * 0.5);
    scratch[NEW_MESH] = rw * qx + rx * qw + ry * qz - rz * qy;
    scratch[NEW_MESH + 1] = rw * qy - rx * qz + ry * qw + rz * qx;
    scratch[NEW_MESH + 2] = rw * qz + rx * qy - ry * qx + rz * qw;
    scratch[NEW_MESH + 3] = rw * qw - rx * qx - ry * qy - rz * qz;
    const parent = parents[bone];
    if (parent >= 0) {
      multiplyInverseQuat(mesh, parent * MESH_FLOATS, scratch, NEW_MESH, scratch, LOCAL);
    } else for (let c = 0; c < 4; c++) scratch[LOCAL + c] = scratch[NEW_MESH + c];
    if (kind === JOINT_KIND.SWING_TWIST) {
      applySwingTwistLimit(scratch, LOCAL, rest, bone, limits, l);
    }
  }
  // Normalized; no change when it's the old one
  const nx = scratch[LOCAL];
  const ny = scratch[LOCAL + 1];
  const nz = scratch[LOCAL + 2];
  const nw = scratch[LOCAL + 3];
  const length = Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
  const ox = scratch[OLD];
  const oy = scratch[OLD + 1];
  const oz = scratch[OLD + 2];
  const ow = scratch[OLD + 3];
  const oldLength = Math.sqrt(ox * ox + oy * oy + oz * oz + ow * ow);
  const dot = (nx * ox + ny * oy + nz * oz + nw * ow) / (length * oldLength);
  if (dot > SAME || dot < -SAME) return false;
  for (let c = 0; c < 4; c++) {
    scratch[LOCAL + c] /= length;
    pose[p + c] = scratch[LOCAL + c];
  }
  writeMeshFromLocal(parents, mesh, bone);
  return true;
};

// --- CCD ---

/** The tip's distance from the target, into `scratch[MISS]` */
const writeMiss = (target: Float64Array, to: number) => {
  const dx = target[to] - scratch[TIP];
  const dy = target[to + 1] - scratch[TIP + 1];
  const dz = target[to + 2] - scratch[TIP + 2];
  scratch[MISS] = Math.sqrt(dx * dx + dy * dy + dz * dz);
};

/**
 * A link's turn (its new rotation in the root's space, `scratch[NEW_MESH..]`, against its old in
 * `mesh`) applied to the path's bones below `i`, about the link's position; the link's own rotation
 * set to its new one.
 */
const turnBelow = (mesh: Float64Array, path: Int16Array, i: number) => {
  const o = path[i] * MESH_FLOATS;
  // The turn: new × old⁻¹
  const nx = scratch[NEW_MESH];
  const ny = scratch[NEW_MESH + 1];
  const nz = scratch[NEW_MESH + 2];
  const nw = scratch[NEW_MESH + 3];
  const ox = -mesh[o];
  const oy = -mesh[o + 1];
  const oz = -mesh[o + 2];
  const ow = mesh[o + 3];
  const rx = nw * ox + nx * ow + ny * oz - nz * oy;
  const ry = nw * oy - nx * oz + ny * ow + nz * ox;
  const rz = nw * oz + nx * oy - ny * ox + nz * ow;
  const rw = nw * ow - nx * ox - ny * oy - nz * oz;
  mesh[o] = nx;
  mesh[o + 1] = ny;
  mesh[o + 2] = nz;
  mesh[o + 3] = nw;
  const px = mesh[o + 4];
  const py = mesh[o + 5];
  const pz = mesh[o + 6];
  for (let j = i + 1; j < path.length; j++) {
    const b = path[j] * MESH_FLOATS;
    // The position turned about the link's
    const tx = mesh[b + 4] - px;
    const ty = mesh[b + 5] - py;
    const tz = mesh[b + 6] - pz;
    const cx = 2 * (ry * tz - rz * ty);
    const cy = 2 * (rz * tx - rx * tz);
    const cz = 2 * (rx * ty - ry * tx);
    mesh[b + 4] = px + tx + rw * cx + ry * cz - rz * cy;
    mesh[b + 5] = py + ty + rw * cy + rz * cx - rx * cz;
    mesh[b + 6] = pz + tz + rw * cz + rx * cy - ry * cx;
    // The rotation: the turn × it
    const bx = mesh[b];
    const by = mesh[b + 1];
    const bz = mesh[b + 2];
    const bw = mesh[b + 3];
    mesh[b] = rw * bx + rx * bw + ry * bz - rz * by;
    mesh[b + 1] = rw * by - rx * bz + ry * bw + rz * bx;
    mesh[b + 2] = rw * bz + rx * by - ry * bx + rz * bw;
    mesh[b + 3] = rw * bw - rx * bx - ry * by - rz * bz;
  }
};

/**
 * Turns a path of bones (`path`: rig indices, the top first, each the parent of the next) so the
 * end's tip reaches the point at `target[to..to + 2]` in the root's space, or as near as the path
 * lets it, by cyclic coordinate descent: each iteration turns each link, from the end up to the top,
 * so the tip points at the target from it (the end turns only a tip off its origin), limited by its
 * record (`limits`, `JOINT_LIMIT_FLOATS` for each path bone). Stops at `solve`'s iterations or
 * within its tolerance, writing the miss and the iterations it took into `solve` (`IK_SOLVE`).
 * Writes the links' local rotations into the pose and keeps `mesh` current for the path.
 * @internal
 */
export const solveCcd = (
  pose: Float32Array,
  parents: Int16Array,
  rest: Float32Array,
  mesh: Float64Array,
  path: Int16Array,
  limits: Float64Array,
  target: Float64Array,
  to: number,
  solve: Float64Array
) => {
  const end = path[path.length - 1];
  const iterations = solve[IK_SOLVE.ITERATIONS];
  const tolerance = solve[IK_SOLVE.TOLERANCE];
  scratch[MAX_STEP] = solve[IK_SOLVE.MAX_STEP];
  writeTip(mesh, end, solve);
  writeMiss(target, to);
  let used = 0;
  for (; used < iterations && scratch[MISS] > tolerance; used++) {
    for (let i = path.length - 1; i >= 0; i--) {
      const bone = path[i];
      const o = bone * MESH_FLOATS;
      for (let c = 0; c < 3; c++) {
        scratch[FROM + c] = scratch[TIP + c] - mesh[o + 4 + c];
        scratch[TO + c] = target[to + c] - mesh[o + 4 + c];
      }
      if (!turnLink(pose, parents, rest, mesh, bone, limits, i * JOINT_LIMIT_FLOATS)) {
        continue;
      }
      turnBelow(mesh, path, i);
      writeTip(mesh, end, solve);
    }
    writeMiss(target, to);
  }
  solve[IK_SOLVE.MISS] = scratch[MISS];
  solve[IK_SOLVE.ITERATIONS_USED] = used;
};

// --- FABRIK ---

/** A bone's rotation in the root's space × the vector at `v[vo..]`, into `out` at `oo` */
const rotateByBone = (
  mesh: Float64Array,
  bone: number,
  v: Float64Array,
  vo: number,
  out: Float64Array,
  oo: number
) => {
  const o = bone * MESH_FLOATS;
  const qx = mesh[o];
  const qy = mesh[o + 1];
  const qz = mesh[o + 2];
  const qw = mesh[o + 3];
  const tx = v[vo];
  const ty = v[vo + 1];
  const tz = v[vo + 2];
  const cx = 2 * (qy * tz - qz * ty);
  const cy = 2 * (qz * tx - qx * tz);
  const cz = 2 * (qx * ty - qy * tx);
  out[oo] = tx + qw * cx + qy * cz - qz * cy;
  out[oo + 1] = ty + qw * cy + qz * cx - qx * cz;
  out[oo + 2] = tz + qw * cz + qx * cy - qy * cx;
};

/** The points' segments: each bone's direction to the next point in its own frame, and the
 * distance; their total into `scratch[TOTAL]` */
const writeSegments = (mesh: Float64Array, path: Int16Array, count: number) => {
  let total = 0;
  for (let i = 0; i < count; i++) {
    const o = path[i] * MESH_FLOATS;
    const vx = points[i * 3 + 3] - points[i * 3];
    const vy = points[i * 3 + 4] - points[i * 3 + 1];
    const vz = points[i * 3 + 5] - points[i * 3 + 2];
    const length = Math.sqrt(vx * vx + vy * vy + vz * vz);
    const s = i * 4;
    segments[s + 3] = length;
    total += length;
    if (length < EPSILON) {
      segments[s] = segments[s + 1] = segments[s + 2] = 0;
      continue;
    }
    // The bone's rotation⁻¹ × the direction
    const qx = -mesh[o];
    const qy = -mesh[o + 1];
    const qz = -mesh[o + 2];
    const qw = mesh[o + 3];
    const tx = vx / length;
    const ty = vy / length;
    const tz = vz / length;
    const cx = 2 * (qy * tz - qz * ty);
    const cy = 2 * (qz * tx - qx * tz);
    const cz = 2 * (qx * ty - qy * tx);
    segments[s] = tx + qw * cx + qy * cz - qz * cy;
    segments[s + 1] = ty + qw * cy + qz * cx - qx * cz;
    segments[s + 2] = tz + qw * cz + qx * cy - qy * cx;
  }
  scratch[TOTAL] = total;
};

/** The backward pass: the last point on the target, each before it at its segment's length toward
 * where it was; a target past the reach puts them on the line from the root toward it */
const reachBackward = (target: Float64Array, to: number, count: number) => {
  const total = scratch[TOTAL];
  const dx = target[to] - points[0];
  const dy = target[to + 1] - points[1];
  const dz = target[to + 2] - points[2];
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (distance >= total) {
    const k = distance > EPSILON ? 1 / distance : 0;
    for (let i = 0; i < count; i++) {
      const length = segments[i * 4 + 3] * k;
      points[i * 3 + 3] = points[i * 3] + dx * length;
      points[i * 3 + 4] = points[i * 3 + 1] + dy * length;
      points[i * 3 + 5] = points[i * 3 + 2] + dz * length;
    }
    return;
  }
  const last = count * 3;
  points[last] = target[to];
  points[last + 1] = target[to + 1];
  points[last + 2] = target[to + 2];
  for (let i = count - 1; i >= 1; i--) {
    const a = i * 3;
    const vx = points[a] - points[a + 3];
    const vy = points[a + 1] - points[a + 4];
    const vz = points[a + 2] - points[a + 5];
    const length = Math.sqrt(vx * vx + vy * vy + vz * vz);
    const k = length > EPSILON ? segments[i * 4 + 3] / length : 0;
    points[a] = points[a + 3] + vx * k;
    points[a + 1] = points[a + 4] + vy * k;
    points[a + 2] = points[a + 5] + vz * k;
  }
};

/** The forward pass on `points` (each bone's next point where it's wanted): from the top, each of
 * the first `count` bones turned the shortest way onto its segment toward its next point (its
 * twist kept) and limited by its record, the next point put where the limited bone puts it, the
 * next bone following (its rotation its parent's × its local one, at that point) */
const reachForward = (
  pose: Float32Array,
  parents: Int16Array,
  rest: Float32Array,
  mesh: Float64Array,
  path: Int16Array,
  limits: Float64Array,
  count: number
) => {
  const n = path.length;
  for (let i = 0; i < count; i++) {
    const bone = path[i];
    const o = bone * MESH_FLOATS;
    const a = i * 3;
    const s = i * 4;
    const length = segments[s + 3];
    rotateByBone(mesh, bone, segments, s, scratch, FROM);
    for (let c = 0; c < 3; c++) {
      scratch[FROM + c] *= length;
      scratch[TO + c] = points[a + 3 + c] - points[a + c];
    }
    if (turnLink(pose, parents, rest, mesh, bone, limits, i * JOINT_LIMIT_FLOATS)) {
      for (let c = 0; c < 4; c++) mesh[o + c] = scratch[NEW_MESH + c];
    }
    rotateByBone(mesh, bone, segments, s, points, a + 3);
    for (let c = 0; c < 3; c++) points[a + 3 + c] = points[a + c] + points[a + 3 + c] * length;
    if (i + 1 < n) {
      // The next bone follows: its rotation its parent's × its local one, at its point
      const child = path[i + 1];
      const co = child * MESH_FLOATS;
      const p = child * TRS_FLOATS + 3;
      for (let c = 0; c < 4; c++) scratch[LOCAL + c] = pose[p + c];
      multiplyQuat(mesh, o, scratch, LOCAL, mesh, co);
      for (let c = 0; c < 3; c++) mesh[co + 4 + c] = points[a + 3 + c];
    }
  }
};

// p405 Phase 1: a SPRING_CHAIN's rotations from its simulated points
/**
 * Turns a path of bones (`path`, as `solveFabrik`'s) onto points wanted for its bones' origins and
 * its tip (`wanted`, 3 a point from 0, the root's space; the first, the top bone's origin, stays
 * the pose's): FABRIK's forward pass once, each bone turned the shortest way onto its segment
 * toward its next point (its twist kept), limited by its record (`limits`, `JOINT_LIMIT_FLOATS` for
 * each path bone), the next point where the limited bone puts it. The tip is `solve`'s three
 * doubles at `tip` (a point in the end's frame, which turns the end too; at least one non-zero).
 * Writes the bones' local rotations into the pose and keeps `mesh` current for the path;
 * `wanted` is left as it was.
 * @internal
 */
export const alignChainToPoints = (
  pose: Float32Array,
  parents: Int16Array,
  rest: Float32Array,
  mesh: Float64Array,
  path: Int16Array,
  limits: Float64Array,
  wanted: Float64Array,
  solve: Float64Array,
  tip: number
) => {
  const n = path.length;
  if (n > MAX_IK_CHAIN) return;
  // The pose's points, for the bones' segments in their own frames
  for (let i = 0; i < n; i++) {
    const o = path[i] * MESH_FLOATS;
    points[i * 3] = mesh[o + 4];
    points[i * 3 + 1] = mesh[o + 5];
    points[i * 3 + 2] = mesh[o + 6];
  }
  writeTip(mesh, path[n - 1], solve, tip);
  points[n * 3] = scratch[TIP];
  points[n * 3 + 1] = scratch[TIP + 1];
  points[n * 3 + 2] = scratch[TIP + 2];
  writeSegments(mesh, path, n);
  for (let i = 3; i < (n + 1) * 3; i++) points[i] = wanted[i];
  scratch[MAX_STEP] = 0;
  reachForward(pose, parents, rest, mesh, path, limits, n);
};

/**
 * Turns a path of bones (`path`: rig indices, the top first, each the parent of the next, at most
 * `MAX_IK_CHAIN`) so the end's tip reaches the point at `target[to..to + 2]` in the root's space, or
 * as near as the path lets it, by FABRIK: each iteration places the points (the bones' origins and
 * the tip) back from the target at their segments' lengths, then forward from the fixed top, each
 * bone turned the shortest way onto its new segment (its twist kept) and limited by its record
 * (`limits`, `JOINT_LIMIT_FLOATS` for each path bone), the next point where the limited bone puts
 * it. Without a tip the end isn't turned (no segment of its own). Stops at `solve`'s iterations or
 * within its tolerance, writing the miss and the iterations it took into `solve` (`IK_SOLVE`; the
 * miss NaN for a path too long). Writes the bones' local rotations into the pose and keeps `mesh`
 * current for the path.
 * @internal
 */
export const solveFabrik = (
  pose: Float32Array,
  parents: Int16Array,
  rest: Float32Array,
  mesh: Float64Array,
  path: Int16Array,
  limits: Float64Array,
  target: Float64Array,
  to: number,
  solve: Float64Array
) => {
  const n = path.length;
  const end = path[n - 1];
  const hasTip =
    solve[IK_SOLVE.TIP_X] !== 0 || solve[IK_SOLVE.TIP_Y] !== 0 || solve[IK_SOLVE.TIP_Z] !== 0;
  const count = hasTip ? n : n - 1;
  solve[IK_SOLVE.ITERATIONS_USED] = 0;
  if (n > MAX_IK_CHAIN) {
    solve[IK_SOLVE.MISS] = NaN;
    return;
  }
  for (let i = 0; i < n; i++) {
    const o = path[i] * MESH_FLOATS;
    points[i * 3] = mesh[o + 4];
    points[i * 3 + 1] = mesh[o + 5];
    points[i * 3 + 2] = mesh[o + 6];
  }
  if (hasTip) {
    writeTip(mesh, end, solve);
    points[n * 3] = scratch[TIP];
    points[n * 3 + 1] = scratch[TIP + 1];
    points[n * 3 + 2] = scratch[TIP + 2];
  }
  const last = count * 3;
  let dx = target[to] - points[last];
  let dy = target[to + 1] - points[last + 1];
  let dz = target[to + 2] - points[last + 2];
  let miss = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (count < 1) {
    solve[IK_SOLVE.MISS] = miss;
    return;
  }
  writeSegments(mesh, path, count);
  const iterations = solve[IK_SOLVE.ITERATIONS];
  const tolerance = solve[IK_SOLVE.TOLERANCE];
  scratch[MAX_STEP] = solve[IK_SOLVE.MAX_STEP];
  let used = 0;
  for (; used < iterations && miss > tolerance; used++) {
    reachBackward(target, to, count);
    reachForward(pose, parents, rest, mesh, path, limits, count);
    dx = target[to] - points[last];
    dy = target[to + 1] - points[last + 1];
    dz = target[to + 2] - points[last + 2];
    miss = Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  solve[IK_SOLVE.MISS] = miss;
  solve[IK_SOLVE.ITERATIONS_USED] = used;
};

// --- Two bones with a pole ---

/**
 * Bends a limb (`upper`, `lower` below it, `end` below that, their transforms in `mesh` current)
 * so its end reaches the target in `twoBone` (`TWO_BONE`, the root's space), or as near as the
 * limb's length lets it: `PoseMath.ts`' analytic solve (`writeTwoBoneTurns`), toward a target
 * eased near full extension by the soft reach (the limb's length less its soft share, then easing
 * exponentially toward the whole length, so it never snaps straight), the limb then twisted about
 * the line from the upper to the target until its middle joint points at the pole (the knee's
 * hinge kept), and the end given its rotation in the root's space or the one in `twoBone`. Writes
 * the three local rotations into the pose and the miss into `twoBone`; `mesh` is left as it was
 * (stale for the limb). A bone between two of them (a twist bone) keeps its local rotation.
 * @internal
 */
export const solveTwoBonePole = (
  pose: Float32Array,
  parents: Int16Array,
  mesh: Float64Array,
  upper: number,
  lower: number,
  end: number,
  twoBone: Float64Array
) => {
  const ua = upper * MESH_FLOATS + 4;
  const la = lower * MESH_FLOATS + 4;
  const ea = end * MESH_FLOATS + 4;
  const ax = mesh[ua];
  const ay = mesh[ua + 1];
  const az = mesh[ua + 2];
  const tx = twoBone[TWO_BONE.TARGET_X] - ax;
  const ty = twoBone[TWO_BONE.TARGET_Y] - ay;
  const tz = twoBone[TWO_BONE.TARGET_Z] - az;
  const distance = Math.sqrt(tx * tx + ty * ty + tz * tz);
  const bx = mesh[la] - ax;
  const by = mesh[la + 1] - ay;
  const bz = mesh[la + 2] - az;
  const cx = mesh[ea] - mesh[la];
  const cy = mesh[ea + 1] - mesh[la + 1];
  const cz = mesh[ea + 2] - mesh[la + 2];
  const length = Math.sqrt(bx * bx + by * by + bz * bz) + Math.sqrt(cx * cx + cy * cy + cz * cz);
  // The end where it is: its miss when there's nothing to solve
  const ex = mesh[ea] - twoBone[TWO_BONE.TARGET_X];
  const ey = mesh[ea + 1] - twoBone[TWO_BONE.TARGET_Y];
  const ez = mesh[ea + 2] - twoBone[TWO_BONE.TARGET_Z];
  twoBone[TWO_BONE.MISS] = Math.sqrt(ex * ex + ey * ey + ez * ez);
  if (distance < EPSILON) return;

  // The soft reach: past the length less its soft share, the distance eased toward the length
  let reach = distance;
  const soft = twoBone[TWO_BONE.SOFT] * length;
  if (soft > 0) {
    const start = length - soft;
    if (distance > start) reach = start + soft * (1 - Math.exp(-(distance - start) / soft));
  }
  const k = reach / distance;
  scratch[SOFT_TARGET] = ax + tx * k;
  scratch[SOFT_TARGET + 1] = ay + ty * k;
  scratch[SOFT_TARGET + 2] = az + tz * k;
  if (!writeTwoBoneTurns(mesh, upper, lower, end, scratch, SOFT_TARGET)) return;

  // The pole: the middle joint (turned by the upper's turn) twisted about the line to the target
  const pole = twoBone[TWO_BONE.POLE];
  if (pole !== TWO_BONE_POLE.NONE) {
    const dx = tx / distance;
    const dy = ty / distance;
    const dz = tz / distance;
    const u = TWO_BONE_TURN.UPPER;
    const qx = twoBoneTurns[u];
    const qy = twoBoneTurns[u + 1];
    const qz = twoBoneTurns[u + 2];
    const qw = twoBoneTurns[u + 3];
    const rx = 2 * (qy * bz - qz * by);
    const ry = 2 * (qz * bx - qx * bz);
    const rz = 2 * (qx * by - qy * bx);
    let mx = bx + qw * rx + qy * rz - qz * ry;
    let my = by + qw * ry + qz * rx - qx * rz;
    let mz = bz + qw * rz + qx * ry - qy * rx;
    let px = twoBone[TWO_BONE.POLE_X];
    let py = twoBone[TWO_BONE.POLE_Y];
    let pz = twoBone[TWO_BONE.POLE_Z];
    if (pole === TWO_BONE_POLE.POINT) {
      px -= ax;
      py -= ay;
      pz -= az;
    }
    const dm = mx * dx + my * dy + mz * dz;
    const dp = px * dx + py * dy + pz * dz;
    mx -= dm * dx;
    my -= dm * dy;
    mz -= dm * dz;
    px -= dp * dx;
    py -= dp * dy;
    pz -= dp * dz;
    if (mx * mx + my * my + mz * mz > EPSILON && px * px + py * py + pz * pz > EPSILON) {
      const nx = my * pz - mz * py;
      const ny = mz * px - mx * pz;
      const nz = mx * py - my * px;
      const angle = Math.atan2(nx * dx + ny * dy + nz * dz, mx * px + my * py + mz * pz);
      const s = Math.sin(angle * 0.5);
      scratch[POLE_TWIST] = dx * s;
      scratch[POLE_TWIST + 1] = dy * s;
      scratch[POLE_TWIST + 2] = dz * s;
      scratch[POLE_TWIST + 3] = Math.cos(angle * 0.5);
      multiplyQuat(scratch, POLE_TWIST, twoBoneTurns, u, twoBoneTurns, u);
    }
  }
  if (twoBone[TWO_BONE.MATCH] > 0) {
    writeTwoBoneRotations(pose, parents, mesh, upper, lower, end, twoBone, TWO_BONE.END_QX);
  } else {
    writeTwoBoneRotations(pose, parents, mesh, upper, lower, end, mesh, end * MESH_FLOATS);
  }
  // The end lands on the line to the target, at the eased reach or the limb's whole
  const most = length * MAX_EXTENSION;
  const landed = reach < most ? reach : most;
  twoBone[TWO_BONE.MISS] = distance > landed ? distance - landed : 0;
};
