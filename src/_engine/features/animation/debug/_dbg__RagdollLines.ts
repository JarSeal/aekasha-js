// p406 Phase 2 (section 4)
/**
 * A ragdoll body plan drawn as lines at a pose: each body's capsule where its bone puts it (its
 * offset in the bone's frame), each joint's frame on its parent body (x along the child's bone in
 * the reference posture, y the figure's left, z x × y; a hinge's x its axis), and one joint's
 * ranges: a ball joint's two swings as arcs of its x about y and about z and its twist as an arc of
 * its y about x, a hinge's as the arc its child's direction sweeps about the axis. Each range is
 * drawn about one axis alone, which is what Rapier's per-axis limits hold only roughly when a joint
 * is turned about several (`measureRagdollJoint`'s note). The animation editor's Skeleton tab
 * draws the rig's plan with it while its Ragdoll folder shows.
 *
 * Six lines, since a line has one colour: the bodies, the selected body, the frames' three axes
 * and the ranges. Nothing allocates a frame: the bodies' poses and the joints' frames go through
 * arrays made once per plan.
 */
import { createLines } from '../../lines/Lines';
import type { LineObject } from '../../lines/LineObject';
import type { LineAttachment } from '../../lines/LineTypes';
import type { LineWriter } from '../../lines/LineWriter';
import {
  axisAngle,
  centreRotation,
  conjugate,
  mulQuat,
  rotate,
  type Quat,
} from '../ragdoll/RagdollMath';
import type { RagdollPlan } from '../ragdoll/RagdollPlan';
import { HUMANOID_RAGDOLL_SEGMENTS } from '../ragdoll/RagdollSegments';
import { decomposeRigidMatrix } from '../RigMatrices';
import { MODIFIER_DEBUG_COLORS } from './_dbg__ModifierDebugDraw';

/**
 * A ragdoll's lines by what they draw.
 * @internal
 */
export type RagdollLineId = 'bodies' | 'selected' | 'axisX' | 'axisY' | 'axisZ' | 'ranges';

/**
 * Each line's colour: the axes as the skeleton's ticks, the ranges as a joint limit's.
 * @internal
 */
export const RAGDOLL_LINE_COLORS: Readonly<Record<RagdollLineId, number>> = {
  bodies: MODIFIER_DEBUG_COLORS.turn,
  // Not the skeleton's white: it doesn't read on a light model
  selected: 0xff4dd2,
  axisX: 0xff4d4d,
  axisY: 0x4dff6a,
  axisZ: 0x4d8cff,
  ranges: MODIFIER_DEBUG_COLORS.limit,
};
const LINE_IDS = Object.keys(RAGDOLL_LINE_COLORS) as RagdollLineId[];
const AXIS_LINES = ['axisX', 'axisY', 'axisZ'] as const;

/**
 * A writer per line, as `writeRagdollPlan` fills them.
 * @internal
 */
export type RagdollWriters = Record<RagdollLineId, LineWriter>;

const MATRIX_FLOATS = 16;
const POSE_FLOATS = 7;
/** A joint's frame in its parent body (a quaternion), and a hinge's zero direction there */
const JOINT_FLOATS = 7;
const DEGREES = Math.PI / 180;
/** A capsule's rings' and the ranges' arcs' segments a whole turn */
const CIRCLE_SEGMENTS = 24;
/** A joint's frame and ranges against its child body's length along its bone (a limb's capsule's
 * whole length, a torso piece's across it its width), and at least this (the rig's units): the
 * selected bone's IK limit's share */
const JOINT_SHARE = 0.8;
const MIN_JOINT_SIZE = 0.04;
/** Every joint's frame against the selected one's */
const FRAME_SHARE = 0.45;
/** The twist's arc: its radius and its place along x, against the frame's size */
const TWIST_RADIUS = 0.35;
const TWIST_AT = 0.6;

/** A plan's scratch: each body's pose (position, rotation), each joint's frame and its size */
type PlanScratch = { poses: Float64Array; joints: Float64Array; sizes: Float64Array };
const scratches = new WeakMap<RagdollPlan, PlanScratch>();

const DIRECTIONS = { UP: [0, 1, 0], DOWN: [0, -1, 0], FORWARD: [0, 0, 1] } as const;

/** Each joint's frame without its centre in its parent body (`frame1` × the centre's inverse), and
 * a hinge's child direction in the reference posture in the same body */
const getScratch = (plan: RagdollPlan): PlanScratch => {
  let scratch = scratches.get(plan);
  if (scratch) return scratch;
  const joints = new Float64Array(plan.joints.length * JOINT_FLOATS);
  plan.joints.forEach((joint, j) => {
    const { params, centre } = joint;
    const f = params.frame1!;
    const frame1: Quat = [f.x, f.y, f.z, f.w];
    const uncentre =
      params.type === 'REVOLUTE'
        ? axisAngle([1, 0, 0], -centre[0])
        : conjugate(centreRotation(centre[0], centre[1], centre[2]));
    joints.set(mulQuat(frame1, uncentre), j * JOINT_FLOATS);
    const parent = plan.bodies[joint.parent].reference;
    const direction =
      DIRECTIONS[HUMANOID_RAGDOLL_SEGMENTS[plan.bodies[joint.child].segment].direction];
    const zero = rotate(conjugate([parent.x, parent.y, parent.z, parent.w]), direction);
    joints.set(zero, j * JOINT_FLOATS + 4);
  });
  // A body lying across (its capsule's y along the figure's left) is as long as it's wide
  const sizes = Float64Array.from(plan.joints, ({ child }) => {
    const { radius, halfHeight, reference: r } = plan.bodies[child];
    const isAcross = Math.abs(rotate([r.x, r.y, r.z, r.w], [0, 1, 0])[0]) > 0.9;
    const length = isAcross ? 2 * radius : 2 * (halfHeight + radius);
    return Math.max(MIN_JOINT_SIZE, JOINT_SHARE * length);
  });
  scratch = { poses: new Float64Array(plan.bodies.length * POSE_FLOATS), joints, sizes };
  scratches.set(plan, scratch);
  return scratch;
};

const rigid = new Float64Array(7);
/** A rotation's columns: x at 0, y at 3, z at 6 */
const basis = new Float64Array(9);
/** A point and the vectors an arc turns */
const origin = new Float64Array(3);
const v = new Float64Array(3);
const turned = new Float64Array(3);
const axis = new Float64Array(3);
/** The twist arc's centre */
const twistCentre = new Float64Array(3);
/** The last point written, in the rig's space */
const last = new Float64Array(3);

/** `basis` = the columns of the rotation (x, y, z, w) */
const writeBasis = (x: number, y: number, z: number, w: number) => {
  basis[0] = 1 - 2 * (y * y + z * z);
  basis[1] = 2 * (x * y + z * w);
  basis[2] = 2 * (x * z - y * w);
  basis[3] = 2 * (x * y - z * w);
  basis[4] = 1 - 2 * (x * x + z * z);
  basis[5] = 2 * (y * z + x * w);
  basis[6] = 2 * (x * z + y * w);
  basis[7] = 2 * (y * z - x * w);
  basis[8] = 1 - 2 * (x * x + y * y);
};

/** Each body's pose for the bones' world matrices: its bone's without its scale × its offset */
const writePoses = (plan: RagdollPlan, worldMatrices: ArrayLike<number>, poses: Float64Array) => {
  for (let b = 0; b < plan.bodies.length; b++) {
    const { bone, offset } = plan.bodies[b];
    decomposeRigidMatrix(worldMatrices, bone * MATRIX_FLOATS, rigid);
    const qx = rigid[3];
    const qy = rigid[4];
    const qz = rigid[5];
    const qw = rigid[6];
    writeBasis(qx, qy, qz, qw);
    const { x: px, y: py, z: pz } = offset.position;
    const o = b * POSE_FLOATS;
    poses[o] = rigid[0] + basis[0] * px + basis[3] * py + basis[6] * pz;
    poses[o + 1] = rigid[1] + basis[1] * px + basis[4] * py + basis[7] * pz;
    poses[o + 2] = rigid[2] + basis[2] * px + basis[5] * py + basis[8] * pz;
    // The bone's rotation × the offset's
    const { x: rx, y: ry, z: rz, w: rw } = offset.rotation;
    poses[o + 3] = qw * rx + qx * rw + qy * rz - qz * ry;
    poses[o + 4] = qw * ry - qx * rz + qy * rw + qz * rx;
    poses[o + 5] = qw * rz + qx * ry - qy * rx + qz * rw;
    poses[o + 6] = qw * rw - qx * rx - qy * ry - qz * rz;
  }
};

/** A segment from `last` to (x, y, z), both in the rig's space, written in the group's; `last`
 * becomes its end */
const lineTo = (writer: LineWriter, e: ArrayLike<number>, x: number, y: number, z: number) => {
  const ax = last[0];
  const ay = last[1];
  const az = last[2];
  writer.segment(
    e[0] * ax + e[4] * ay + e[8] * az + e[12],
    e[1] * ax + e[5] * ay + e[9] * az + e[13],
    e[2] * ax + e[6] * ay + e[10] * az + e[14],
    e[0] * x + e[4] * y + e[8] * z + e[12],
    e[1] * x + e[5] * y + e[9] * z + e[13],
    e[2] * x + e[6] * y + e[10] * z + e[14]
  );
  last[0] = x;
  last[1] = y;
  last[2] = z;
};

const moveTo = (x: number, y: number, z: number) => {
  last[0] = x;
  last[1] = y;
  last[2] = z;
};

/** `origin` + `basis` × (a, b, c) × `scale`, into `v` */
const place = (a: number, b: number, c: number) => {
  for (let r = 0; r < 3; r++) v[r] = origin[r] + basis[r] * a + basis[3 + r] * b + basis[6 + r] * c;
};

/**
 * A capsule round the body's y: a ring at each end of its cylinder, four lines along it and a half
 * circle over each cap in the x-y and z-y planes.
 */
const writeCapsule = (
  writer: LineWriter,
  e: ArrayLike<number>,
  poses: Float64Array,
  b: number,
  radius: number,
  halfHeight: number
) => {
  const o = b * POSE_FLOATS;
  origin[0] = poses[o];
  origin[1] = poses[o + 1];
  origin[2] = poses[o + 2];
  writeBasis(poses[o + 3], poses[o + 4], poses[o + 5], poses[o + 6]);
  for (let end = -1; end <= 1; end += 2) {
    const y = end * halfHeight;
    for (let i = 0; i <= CIRCLE_SEGMENTS; i++) {
      const angle = (2 * Math.PI * i) / CIRCLE_SEGMENTS;
      place(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
      if (i === 0) moveTo(v[0], v[1], v[2]);
      else lineTo(writer, e, v[0], v[1], v[2]);
    }
    // The cap: two half circles from the ring's edge over the end
    const half = CIRCLE_SEGMENTS / 2;
    for (let plane = 0; plane < 2; plane++) {
      for (let i = 0; i <= half; i++) {
        const angle = (Math.PI * i) / half;
        const across = Math.cos(angle) * radius;
        place(plane ? 0 : across, y + end * Math.sin(angle) * radius, plane ? across : 0);
        if (i === 0) moveTo(v[0], v[1], v[2]);
        else lineTo(writer, e, v[0], v[1], v[2]);
      }
    }
  }
  for (let side = 0; side < 4; side++) {
    // +x, -x, +z, -z
    const a = side < 2 ? 1 - 2 * side : 0;
    const c = side < 2 ? 0 : 5 - 2 * side;
    place(a * radius, -halfHeight, c * radius);
    moveTo(v[0], v[1], v[2]);
    place(a * radius, halfHeight, c * radius);
    lineTo(writer, e, v[0], v[1], v[2]);
  }
};

/** `turned` = `v` turned about the unit `axis` by `angle` (Rodrigues) */
const turnAbout = (angle: number) => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const ax = axis[0];
  const ay = axis[1];
  const az = axis[2];
  const dot = ax * v[0] + ay * v[1] + az * v[2];
  turned[0] = v[0] * c + (ay * v[2] - az * v[1]) * s + ax * dot * (1 - c);
  turned[1] = v[1] * c + (az * v[0] - ax * v[2]) * s + ay * dot * (1 - c);
  turned[2] = v[2] * c + (ax * v[1] - ay * v[0]) * s + az * dot * (1 - c);
};

/** The arc of `v` (a unit vector) turned about `axis` from `from` to `to` (radians), at `radius`
 * round `centre`, a spoke from the centre at each end */
const writeArc = (
  writer: LineWriter,
  e: ArrayLike<number>,
  centre: ArrayLike<number>,
  from: number,
  to: number,
  radius: number
) => {
  const count = Math.max(2, Math.ceil((CIRCLE_SEGMENTS * (to - from)) / (2 * Math.PI)));
  const cx = centre[0];
  const cy = centre[1];
  const cz = centre[2];
  for (let i = 0; i <= count; i++) {
    turnAbout(from + ((to - from) * i) / count);
    const x = cx + turned[0] * radius;
    const y = cy + turned[1] * radius;
    const z = cz + turned[2] * radius;
    if (i > 0) lineTo(writer, e, x, y, z);
    if (i === 0 || i === count) {
      moveTo(cx, cy, cz);
      lineTo(writer, e, x, y, z);
    }
  }
};

/** The joint's point (its parent body's pose × its anchor) into `origin`, its frame in the rig's
 * space into `basis` */
const placeJoint = (plan: RagdollPlan, scratch: PlanScratch, j: number) => {
  const joint = plan.joints[j];
  const o = joint.parent * POSE_FLOATS;
  const { poses, joints } = scratch;
  const qx = poses[o + 3];
  const qy = poses[o + 4];
  const qz = poses[o + 5];
  const qw = poses[o + 6];
  writeBasis(qx, qy, qz, qw);
  const { x: ax, y: ay, z: az } = joint.params.anchor1;
  for (let r = 0; r < 3; r++) {
    origin[r] = poses[o + r] + basis[r] * ax + basis[3 + r] * ay + basis[6 + r] * az;
  }
  // The hinge's zero direction in the rig's space, before `basis` is the joint's
  const f = j * JOINT_FLOATS;
  const dx = joints[f + 4];
  const dy = joints[f + 5];
  const dz = joints[f + 6];
  for (let r = 0; r < 3; r++) turned[r] = basis[r] * dx + basis[3 + r] * dy + basis[6 + r] * dz;
  // The parent's rotation × the joint's frame in it
  const rx = joints[f];
  const ry = joints[f + 1];
  const rz = joints[f + 2];
  const rw = joints[f + 3];
  writeBasis(
    qw * rx + qx * rw + qy * rz - qz * ry,
    qw * ry - qx * rz + qy * rw + qz * rx,
    qw * rz + qx * ry - qy * rx + qz * rw,
    qw * rw - qx * rx - qy * ry - qz * rz
  );
};

const writeAxes = (writers: RagdollWriters, e: ArrayLike<number>, size: number) => {
  for (let a = 0; a < 3; a++) {
    moveTo(origin[0], origin[1], origin[2]);
    lineTo(
      writers[AXIS_LINES[a]],
      e,
      origin[0] + basis[a * 3] * size,
      origin[1] + basis[a * 3 + 1] * size,
      origin[2] + basis[a * 3 + 2] * size
    );
  }
};

/** A joint's ranges in its frame (`basis` at `origin`, `turned` a hinge's zero direction) */
const writeRanges = (
  writer: LineWriter,
  e: ArrayLike<number>,
  plan: RagdollPlan,
  j: number,
  size: number
) => {
  const { ranges } = plan.joints[j];
  const setAxis = (column: number) => {
    axis[0] = basis[column];
    axis[1] = basis[column + 1];
    axis[2] = basis[column + 2];
  };
  if (Array.isArray(ranges)) {
    // The child's direction swept about the hinge (x), and the axis, a third of it each way
    v[0] = turned[0];
    v[1] = turned[1];
    v[2] = turned[2];
    setAxis(0);
    writeArc(writer, e, origin, ranges[0] * DEGREES, ranges[1] * DEGREES, size);
    moveTo(
      origin[0] - axis[0] * (size / 3),
      origin[1] - axis[1] * (size / 3),
      origin[2] - axis[2] * (size / 3)
    );
    lineTo(
      writer,
      e,
      origin[0] + axis[0] * (size / 3),
      origin[1] + axis[1] * (size / 3),
      origin[2] + axis[2] * (size / 3)
    );
    return;
  }
  // The swings: x about y, then about z
  for (let column = 3; column <= 6; column += 3) {
    const range = column === 3 ? ranges.AngY : ranges.AngZ;
    v[0] = basis[0];
    v[1] = basis[1];
    v[2] = basis[2];
    setAxis(column);
    writeArc(writer, e, origin, range[0] * DEGREES, range[1] * DEGREES, size);
  }
  // The twist: y about x, round a point along x
  v[0] = basis[3];
  v[1] = basis[4];
  v[2] = basis[5];
  setAxis(0);
  const at = size * TWIST_AT;
  for (let r = 0; r < 3; r++) twistCentre[r] = origin[r] + axis[r] * at;
  writeArc(
    writer,
    e,
    twistCentre,
    ranges.AngX[0] * DEGREES,
    ranges.AngX[1] * DEGREES,
    size * TWIST_RADIUS
  );
};

/**
 * Appends a plan at a pose: every body's capsule (the selected one's into `selected`, the others'
 * into `bodies`), every joint's frame (the selected body's joint's full size, with its ranges) at
 * its parent body.
 * @internal
 * @param worldMatrices the rig's bones' world matrices, 16 floats a bone in the rig's space
 * @param toGroup the rig's space in the lines' (a column-major 4 × 4)
 * @param selected the selected body, an index into the plan's; -1 for none
 */
export const writeRagdollPlan = (
  writers: RagdollWriters,
  plan: RagdollPlan,
  worldMatrices: ArrayLike<number>,
  toGroup: ArrayLike<number>,
  selected: number
) => {
  const scratch = getScratch(plan);
  writePoses(plan, worldMatrices, scratch.poses);
  writePlanAtPoses(writers, plan, scratch, toGroup, selected);
};

// p406 Phase 3 section 5
/**
 * Appends a plan at its bodies' poses (a live ragdoll's, taken into the rig's space), as
 * `writeRagdollPlan` at a bone pose.
 * @internal
 * @param poses each body's position and rotation in the rig's space, 7 floats a body
 * @param toGroup the rig's space in the lines' (a column-major 4 × 4)
 * @param selected the selected body, an index into the plan's; -1 for none
 */
export const writeRagdollBodies = (
  writers: RagdollWriters,
  plan: RagdollPlan,
  poses: ArrayLike<number>,
  toGroup: ArrayLike<number>,
  selected: number
) => {
  const scratch = getScratch(plan);
  for (let i = 0; i < plan.bodies.length * POSE_FLOATS; i++) scratch.poses[i] = poses[i];
  writePlanAtPoses(writers, plan, scratch, toGroup, selected);
};

/** The capsules and the joints' frames at the scratch's poses */
const writePlanAtPoses = (
  writers: RagdollWriters,
  plan: RagdollPlan,
  scratch: PlanScratch,
  toGroup: ArrayLike<number>,
  selected: number
) => {
  for (let b = 0; b < plan.bodies.length; b++) {
    const { radius, halfHeight } = plan.bodies[b];
    const writer = b === selected ? writers.selected : writers.bodies;
    writeCapsule(writer, toGroup, scratch.poses, b, radius, halfHeight);
  }
  for (let j = 0; j < plan.joints.length; j++) {
    placeJoint(plan, scratch, j);
    const size = scratch.sizes[j];
    const isSelected = plan.joints[j].child === selected;
    writeAxes(writers, toGroup, isSelected ? size : size * FRAME_SHARE);
    if (isSelected) writeRanges(writers.ranges, toGroup, plan, j, size);
  }
};

/**
 * A ragdoll's lines: made once and kept, refilled by `write`.
 * @internal
 */
export type RagdollLines = {
  /** Draws a plan at a pose (see `writeRagdollPlan`); null hides them. */
  write: (
    plan: RagdollPlan | null,
    worldMatrices: ArrayLike<number>,
    toGroup: ArrayLike<number>,
    selected: number
  ) => void;
  setOnTop: (isOnTop: boolean) => void;
  /** Starts a refill of several plans (`writeRagdollPlan`, `writeRagdollBodies` into the writers). */
  beginWrite: () => RagdollWriters;
  /** Ends a refill: an empty line hidden. */
  endWrite: () => void;
  /** The lines, one a colour (a scene's overlay marks them as debug helpers). */
  readonly objects: readonly LineObject[];
};

/**
 * Makes a ragdoll's lines, their maker's to keep: a scene change doesn't dispose them. The lines
 * feature has to be installed (`isLinesInstalledFor`).
 * @internal
 */
export const createRagdollLines = (opts: {
  name: string;
  attach: LineAttachment;
  isOnTop: boolean;
  opacity: number;
}): RagdollLines => {
  const lines = {} as Record<RagdollLineId, LineObject>;
  const writers = {} as RagdollWriters;
  for (const id of LINE_IDS) {
    lines[id] = createLines({
      name: `${opts.name}_${id}`,
      backend: 'THIN',
      color: RAGDOLL_LINE_COLORS[id],
      opacity: opts.opacity,
      depthTest: !opts.isOnTop,
      renderOrder: 1000,
      persistent: true,
      attach: opts.attach,
    });
  }
  const beginWrite = () => {
    for (const id of LINE_IDS) writers[id] = lines[id].beginWrite();
    return writers;
  };
  const endWrite = () => {
    // An empty one is hidden: WebGPU warns about a draw without vertices
    for (const id of LINE_IDS) {
      lines[id].endWrite();
      lines[id].setVisible(lines[id].segmentCount > 0);
    }
  };
  return {
    write: (plan, worldMatrices, toGroup, selected) => {
      beginWrite();
      if (plan) writeRagdollPlan(writers, plan, worldMatrices, toGroup, selected);
      endWrite();
    },
    beginWrite,
    endWrite,
    objects: Object.values(lines),
    setOnTop: (isOnTop) => {
      for (const id of LINE_IDS) lines[id].setDepthTest(!isOnTop);
    },
  };
};
