// A joint limit drawn as lines (p401 Phase 4, D15): the shapes `PoseIK.ts`' records allow, in the
// bone's rest frame (its parent's frame × its rest local rotation, at the bone's place now), so a
// bone inside them is within its limit. The pose modifiers' draw (`_dbg__ModifierDebugDraw.ts`)
// draws a chain's limits with them, and the animation editor's Skeleton tab a selected bone's.
// - A swing-twist joint: the cone its axis (the bone's length) may swing within (the ellipse of its
//   two half-angles: a rim and four spokes; none when it may swing anywhere), its axis, and the
//   twist's range as an arc about the axis (none for a whole turn).
// - A hinge: the arc the bone's length sweeps about the hinge's axis over its range, a spoke at
//   each end (a whole circle for a whole turn), and the axis.
// - A free joint: nothing.
// Nothing allocates: the frame and the vectors go through module arrays.
import type { LineWriter } from '../../lines/LineWriter';
import { JOINT_KIND, JOINT_LIMIT } from '../graph/PoseIK';

/** The rim's and the arcs' segments a whole turn */
const ARC_SEGMENTS = 32;
/** The twist arc's radius against the cone's length */
const TWIST_RADIUS = 0.35;
/** A swing past this is no limit (the cone would cover every direction) */
const WHOLE_SWING = Math.PI - 1e-6;
/** A range this wide is a whole turn */
const WHOLE_TURN = 2 * Math.PI - 1e-6;

/**
 * A joint's rest frame where its limit is drawn: its three axes (unit vectors in the drawing's
 * space, `X`, `Y`, `Z` at 0, 3, 6) and its origin (at 9): `JOINT_FRAME_FLOATS` doubles.
 * @internal
 */
export const JOINT_FRAME_FLOATS = 12;

/** A vector in the bone's frame, then turned */
const v = new Float64Array(3);
const turned = new Float64Array(3);

/** `turned` = `v` turned about the unit axis (ax, ay, az) by `angle` (Rodrigues) */
const turnAbout = (ax: number, ay: number, az: number, angle: number) => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dot = ax * v[0] + ay * v[1] + az * v[2];
  const cx = ay * v[2] - az * v[1];
  const cy = az * v[0] - ax * v[2];
  const cz = ax * v[1] - ay * v[0];
  turned[0] = v[0] * c + cx * s + ax * dot * (1 - c);
  turned[1] = v[1] * c + cy * s + ay * dot * (1 - c);
  turned[2] = v[2] * c + cz * s + az * dot * (1 - c);
};

/** The point `length` along the bone-frame direction `d` (at `o`), in the drawing's space, into
 * `out` at `oo` */
const place = (
  frame: Float64Array,
  d: ArrayLike<number>,
  o: number,
  length: number,
  out: Float64Array,
  oo: number
) => {
  for (let r = 0; r < 3; r++) {
    out[oo + r] =
      frame[9 + r] + (frame[r] * d[o] + frame[3 + r] * d[o + 1] + frame[6 + r] * d[o + 2]) * length;
  }
};

/** Two points of a segment in the drawing's space */
const ends = new Float64Array(6);
/** A rest rotation's columns */
const rest = new Float64Array(9);

const writeFromOrigin = (writer: LineWriter, frame: Float64Array, length: number) => {
  place(frame, turned, 0, length, ends, 3);
  writer.segment(frame[9], frame[10], frame[11], ends[3], ends[4], ends[5]);
};

/** An arc of `turned` directions about the unit axis (ax, ay, az) from `v` turned by `from` to
 * `to`, at `radius`, its centre `centre` along the axis; spokes from the centre at its ends when
 * `hasSpokes` */
const writeArc = (
  writer: LineWriter,
  frame: Float64Array,
  ax: number,
  ay: number,
  az: number,
  from: number,
  to: number,
  radius: number,
  centre: number,
  hasSpokes: boolean
) => {
  const count = Math.max(2, Math.ceil((ARC_SEGMENTS * (to - from)) / (2 * Math.PI)));
  const cx = frame[9] + (frame[0] * ax + frame[3] * ay + frame[6] * az) * centre;
  const cy = frame[10] + (frame[1] * ax + frame[4] * ay + frame[7] * az) * centre;
  const cz = frame[11] + (frame[2] * ax + frame[5] * ay + frame[8] * az) * centre;
  for (let i = 0; i <= count; i++) {
    turnAbout(ax, ay, az, from + ((to - from) * i) / count);
    for (let r = 0; r < 3; r++) {
      ends[3 + r] =
        (r === 0 ? cx : r === 1 ? cy : cz) +
        (frame[r] * turned[0] + frame[3 + r] * turned[1] + frame[6 + r] * turned[2]) * radius;
    }
    if (i > 0) writer.segment(ends[0], ends[1], ends[2], ends[3], ends[4], ends[5]);
    if (hasSpokes && (i === 0 || i === count)) {
      writer.segment(cx, cy, cz, ends[3], ends[4], ends[5]);
    }
    ends[0] = ends[3];
    ends[1] = ends[4];
    ends[2] = ends[5];
  }
};

/**
 * Appends a joint's limit (the record in `limits` at `l`) in its rest frame `frame`
 * (`JOINT_FRAME_FLOATS`), `length` long in the drawing's space: a swing-twist joint's cone, axis
 * and twist arc, a hinge's arc of its bone's length (`lengthAxis` at `lo`, a unit vector in the
 * bone's frame) over its range. A free joint writes nothing.
 * @internal
 */
export const writeJointLimitShape = (
  writer: LineWriter,
  limits: Float64Array,
  l: number,
  frame: Float64Array,
  lengthAxis: ArrayLike<number>,
  lo: number,
  length: number
) => {
  const kind = limits[l + JOINT_LIMIT.KIND];
  if (kind === JOINT_KIND.FREE || !(length > 0)) return;
  const tx = limits[l + JOINT_LIMIT.AXIS_X];
  const ty = limits[l + JOINT_LIMIT.AXIS_Y];
  const tz = limits[l + JOINT_LIMIT.AXIS_Z];
  const min = limits[l + JOINT_LIMIT.TWIST_MIN];
  const max = limits[l + JOINT_LIMIT.TWIST_MAX];
  const isWhole = max - min >= WHOLE_TURN;
  if (kind === JOINT_KIND.HINGE) {
    // The bone's length flattened onto the hinge's plane (the axis itself when it lies along it)
    const along = lengthAxis[lo] * tx + lengthAxis[lo + 1] * ty + lengthAxis[lo + 2] * tz;
    v[0] = lengthAxis[lo] - along * tx;
    v[1] = lengthAxis[lo + 1] - along * ty;
    v[2] = lengthAxis[lo + 2] - along * tz;
    const size = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    if (size < 1e-6) {
      // Any vector square to the axis
      v[0] = Math.abs(tx) > 0.9 ? 0 : 1;
      v[1] = 0;
      v[2] = Math.abs(tx) > 0.9 ? 1 : 0;
      const d = v[0] * tx + v[2] * tz;
      v[0] -= d * tx;
      v[1] -= d * ty;
      v[2] -= d * tz;
    }
    const n = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    v[0] /= n;
    v[1] /= n;
    v[2] /= n;
    writeArc(
      writer,
      frame,
      tx,
      ty,
      tz,
      isWhole ? 0 : min,
      isWhole ? 2 * Math.PI : max,
      length,
      0,
      !isWhole
    );
    // The axis, a third of the arc's radius each way
    turned[0] = tx;
    turned[1] = ty;
    turned[2] = tz;
    place(frame, turned, 0, -length / 3, ends, 0);
    place(frame, turned, 0, length / 3, ends, 3);
    writer.segment(ends[0], ends[1], ends[2], ends[3], ends[4], ends[5]);
    return;
  }
  // Swing-twist: the axis
  turned[0] = tx;
  turned[1] = ty;
  turned[2] = tz;
  writeFromOrigin(writer, frame, length);
  const sx = limits[l + JOINT_LIMIT.SWING_AXIS_X];
  const sy = limits[l + JOINT_LIMIT.SWING_AXIS_Y];
  const sz = limits[l + JOINT_LIMIT.SWING_AXIS_Z];
  // The other swing axis: axis × the first
  const bx = ty * sz - tz * sy;
  const by = tz * sx - tx * sz;
  const bz = tx * sy - ty * sx;
  const swing1 = limits[l + JOINT_LIMIT.SWING_1];
  const swing2 = limits[l + JOINT_LIMIT.SWING_2];
  if (swing1 < WHOLE_SWING || swing2 < WHOLE_SWING) {
    // The rim: the axis swung by the ellipse's edge, (swing1 cos φ) about the first axis and
    // (swing2 sin φ) about the other; a spoke at each quarter
    for (let i = 0; i <= ARC_SEGMENTS; i++) {
      const phi = (2 * Math.PI * i) / ARC_SEGMENTS;
      const a = swing1 * Math.cos(phi);
      const b = swing2 * Math.sin(phi);
      const angle = Math.sqrt(a * a + b * b);
      v[0] = tx;
      v[1] = ty;
      v[2] = tz;
      if (angle > 1e-9) {
        turnAbout(
          (sx * a + bx * b) / angle,
          (sy * a + by * b) / angle,
          (sz * a + bz * b) / angle,
          angle
        );
      } else {
        turned[0] = tx;
        turned[1] = ty;
        turned[2] = tz;
      }
      place(frame, turned, 0, length, ends, 3);
      if (i > 0) writer.segment(ends[0], ends[1], ends[2], ends[3], ends[4], ends[5]);
      if (i % (ARC_SEGMENTS / 4) === 0 && i < ARC_SEGMENTS) {
        writer.segment(frame[9], frame[10], frame[11], ends[3], ends[4], ends[5]);
      }
      ends[0] = ends[3];
      ends[1] = ends[4];
      ends[2] = ends[5];
    }
  }
  if (isWhole) return;
  // The twist's range: the first swing axis turned about the axis, partway along it
  v[0] = sx;
  v[1] = sy;
  v[2] = sz;
  writeArc(writer, frame, tx, ty, tz, min, max, length * TWIST_RADIUS, length * 0.5, true);
};

/**
 * Writes a bone's rest frame into `frame` (`JOINT_FRAME_FLOATS`): its parent's matrix in the rig's
 * space (`worldMatrices` at the parent's 16, or none for a top bone) × its rest local rotation
 * (`restTRS`' at the bone), its columns made unit, at the bone's place now (its matrix's
 * translation), all through `toSpace` (a 4 × 4 column-major affine, the rig's space into the
 * drawing's).
 * @internal
 */
export const writeJointFrame = (
  frame: Float64Array,
  toSpace: ArrayLike<number>,
  worldMatrices: Float32Array,
  parents: Int16Array,
  restTRS: Float32Array,
  bone: number
) => {
  const parent = parents[bone];
  const p = parent * 16;
  const r = bone * 10 + 3;
  const qx = restTRS[r];
  const qy = restTRS[r + 1];
  const qz = restTRS[r + 2];
  const qw = restTRS[r + 3];
  // The rest rotation's columns
  rest[0] = 1 - 2 * (qy * qy + qz * qz);
  rest[1] = 2 * (qx * qy + qw * qz);
  rest[2] = 2 * (qx * qz - qw * qy);
  rest[3] = 2 * (qx * qy - qw * qz);
  rest[4] = 1 - 2 * (qx * qx + qz * qz);
  rest[5] = 2 * (qy * qz + qw * qx);
  rest[6] = 2 * (qx * qz + qw * qy);
  rest[7] = 2 * (qy * qz - qw * qx);
  rest[8] = 1 - 2 * (qx * qx + qy * qy);
  for (let c = 0; c < 3; c++) {
    const x = rest[c * 3];
    const y = rest[c * 3 + 1];
    const z = rest[c * 3 + 2];
    // Through the parent's linear part (none for a top bone), then the space's
    const px =
      parent < 0 ? x : worldMatrices[p] * x + worldMatrices[p + 4] * y + worldMatrices[p + 8] * z;
    const py =
      parent < 0
        ? y
        : worldMatrices[p + 1] * x + worldMatrices[p + 5] * y + worldMatrices[p + 9] * z;
    const pz =
      parent < 0
        ? z
        : worldMatrices[p + 2] * x + worldMatrices[p + 6] * y + worldMatrices[p + 10] * z;
    const wx = toSpace[0] * px + toSpace[4] * py + toSpace[8] * pz;
    const wy = toSpace[1] * px + toSpace[5] * py + toSpace[9] * pz;
    const wz = toSpace[2] * px + toSpace[6] * py + toSpace[10] * pz;
    const n = Math.sqrt(wx * wx + wy * wy + wz * wz) || 1;
    frame[c * 3] = wx / n;
    frame[c * 3 + 1] = wy / n;
    frame[c * 3 + 2] = wz / n;
  }
  const b = bone * 16;
  const x = worldMatrices[b + 12];
  const y = worldMatrices[b + 13];
  const z = worldMatrices[b + 14];
  frame[9] = toSpace[0] * x + toSpace[4] * y + toSpace[8] * z + toSpace[12];
  frame[10] = toSpace[1] * x + toSpace[5] * y + toSpace[9] * z + toSpace[13];
  frame[11] = toSpace[2] * x + toSpace[6] * y + toSpace[10] * z + toSpace[14];
};
