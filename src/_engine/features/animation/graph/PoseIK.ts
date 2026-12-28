// The IK solvers (p401, p400 D1): our own, on the pose buffers, beside `PoseMath.ts`. Three's
// `CCDIKSolver` can't solve our pose (it reads and writes `Bone` TRS and world matrices, which our
// bones outside the scene graph never have) and allocates in its loop; p401 Phase 0 measured it
// against `solveCcd` as a reference only (`devTools/bench/ikSpike.ts`).
// - `solveCcd`: cyclic coordinate descent down a path of bones (the top first, the end last), each
//   link from the end up to the top turned so the end's tip points at the target, the
//   iterations until the tip is within the tolerance. A link is free (the shortest arc) or a hinge
//   (its turn about one axis of its own, its angle from the rest pose clamped to a range).
// The bones' transforms in the root's space (`mesh`, `MESH_FLOATS` a bone) must be current for the
// path and its ancestors; a solve leaves them current for the path (a bone off it, a finger below
// the end, is stale). Nothing allocates, and no double crosses a call: a solve's settings and
// results go through its `solve` array (`IK_SOLVE`), its target through an array and an offset.
// Import-free but for `PoseMath.ts`.
import { MESH_FLOATS, writeLocalRotation } from './PoseMath';

const TRS_FLOATS = 10;

/**
 * A joint's kind in a solver's link data: free (turned the shortest way) or a hinge (about one axis
 * of its own, its angle clamped).
 * @internal
 */
export const JOINT_KIND = { FREE: 0, HINGE: 1 } as const;

/**
 * A CCD link's slots in `links` (`CCD_LINK_FLOATS` a link): its `JOINT_KIND`, its hinge's axis (a
 * unit vector in the bone's own frame), and the hinge's range (radians, from the rest pose's local
 * rotation).
 * @internal
 */
export const CCD_LINK = { KIND: 0, AXIS_X: 1, AXIS_Y: 2, AXIS_Z: 3, MIN: 4, MAX: 5 } as const;

/**
 * Doubles a CCD link takes in `links`.
 * @internal
 */
export const CCD_LINK_FLOATS = 6;

/**
 * A solve's slots in its `solve` array: in, the most iterations, the tolerance (metres: done when
 * the tip is that near), the largest turn a link takes a step (radians, 0 none: CCD's damping), the
 * tip (a point in the end bone's own frame, its origin by default); out, the miss (the tip's
 * distance from the target) and the iterations it took.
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

/** A turn smaller than this (radians) isn't taken: a link already pointing at the target */
const MIN_TURN = 1e-6;
/** A vector shorter than this (metres) has no direction */
const EPSILON = 1e-9;

/** The scratch: the tip's position, a link's new local rotation and its new rotation in the
 * root's space */
const TIP = 0;
const LOCAL = 3;
const NEW_MESH = 7;
const scratch = new Float64Array(11);

/** The end's tip (`solve`'s, in its own frame) in the root's space, into `scratch[TIP..]` */
const writeTip = (mesh: Float64Array, end: number, solve: Float64Array) => {
  const o = end * MESH_FLOATS;
  const qx = mesh[o];
  const qy = mesh[o + 1];
  const qz = mesh[o + 2];
  const qw = mesh[o + 3];
  const s = mesh[o + 7];
  const tx = solve[IK_SOLVE.TIP_X];
  const ty = solve[IK_SOLVE.TIP_Y];
  const tz = solve[IK_SOLVE.TIP_Z];
  // t + 2w(u × t) + 2u × (u × t)
  const cx = 2 * (qy * tz - qz * ty);
  const cy = 2 * (qz * tx - qx * tz);
  const cz = 2 * (qx * ty - qy * tx);
  scratch[TIP] = mesh[o + 4] + s * (tx + qw * cx + qy * cz - qz * cy);
  scratch[TIP + 1] = mesh[o + 5] + s * (ty + qw * cy + qz * cx - qx * cz);
  scratch[TIP + 2] = mesh[o + 6] + s * (tz + qw * cz + qx * cy - qy * cx);
};

/** The tip's distance from the target */
const getMiss = (target: Float64Array, to: number) => {
  const dx = target[to] - scratch[TIP];
  const dy = target[to + 1] - scratch[TIP + 1];
  const dz = target[to + 2] - scratch[TIP + 2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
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
    // The position turned about the bone's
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

/** A free link turned the shortest way from the tip's direction to the target's (`v1`, `v2` from
 * the bone), at most `maxStep`: its new rotation in the root's space into `scratch[NEW_MESH..]`;
 * false when there's no turn */
const writeFreeTurn = (
  mesh: Float64Array,
  bone: number,
  target: Float64Array,
  to: number,
  maxStep: number
) => {
  const o = bone * MESH_FLOATS;
  const px = mesh[o + 4];
  const py = mesh[o + 5];
  const pz = mesh[o + 6];
  const ax = scratch[TIP] - px;
  const ay = scratch[TIP + 1] - py;
  const az = scratch[TIP + 2] - pz;
  const bx = target[to] - px;
  const by = target[to + 1] - py;
  const bz = target[to + 2] - pz;
  const la = Math.sqrt(ax * ax + ay * ay + az * az);
  const lb = Math.sqrt(bx * bx + by * by + bz * bz);
  if (la < EPSILON || lb < EPSILON) return false;
  let nx = ay * bz - az * by;
  let ny = az * bx - ax * bz;
  let nz = ax * by - ay * bx;
  const sin = Math.sqrt(nx * nx + ny * ny + nz * nz) / (la * lb);
  const cos = (ax * bx + ay * by + az * bz) / (la * lb);
  let angle = Math.atan2(sin, cos);
  if (angle < MIN_TURN || sin < EPSILON) return false;
  if (maxStep > 0 && angle > maxStep) angle = maxStep;
  const n = Math.sqrt(nx * nx + ny * ny + nz * nz);
  nx /= n;
  ny /= n;
  nz /= n;
  const s = Math.sin(angle * 0.5);
  const rx = nx * s;
  const ry = ny * s;
  const rz = nz * s;
  const rw = Math.cos(angle * 0.5);
  // The new rotation: R × the old
  const qx = mesh[o];
  const qy = mesh[o + 1];
  const qz = mesh[o + 2];
  const qw = mesh[o + 3];
  scratch[NEW_MESH] = rw * qx + rx * qw + ry * qz - rz * qy;
  scratch[NEW_MESH + 1] = rw * qy - rx * qz + ry * qw + rz * qx;
  scratch[NEW_MESH + 2] = rw * qz + rx * qy - ry * qx + rz * qw;
  scratch[NEW_MESH + 3] = rw * qw - rx * qx - ry * qy - rz * qz;
  return true;
};

/** A hinge turned about its axis toward the target, at most `maxStep`, its angle from the rest
 * pose clamped to its range: its new local rotation into `scratch[LOCAL..]` (the rest's turned
 * about the axis by the angle: a hinge's other turns dropped); false when there's no turn */
const writeHingeTurn = (
  pose: Float32Array,
  rest: Float32Array,
  mesh: Float64Array,
  bone: number,
  links: Float64Array,
  l: number,
  target: Float64Array,
  to: number,
  maxStep: number
) => {
  const o = bone * MESH_FLOATS;
  const qx = mesh[o];
  const qy = mesh[o + 1];
  const qz = mesh[o + 2];
  const qw = mesh[o + 3];
  const lx = links[l + CCD_LINK.AXIS_X];
  const ly = links[l + CCD_LINK.AXIS_Y];
  const lz = links[l + CCD_LINK.AXIS_Z];
  // The axis in the root's space
  let cx = 2 * (qy * lz - qz * ly);
  let cy = 2 * (qz * lx - qx * lz);
  let cz = 2 * (qx * ly - qy * lx);
  const hx = lx + qw * cx + qy * cz - qz * cy;
  const hy = ly + qw * cy + qz * cx - qx * cz;
  const hz = lz + qw * cz + qx * cy - qy * cx;
  // The tip's and the target's directions from the bone, flattened onto the hinge's plane
  const px = mesh[o + 4];
  const py = mesh[o + 5];
  const pz = mesh[o + 6];
  let ax = scratch[TIP] - px;
  let ay = scratch[TIP + 1] - py;
  let az = scratch[TIP + 2] - pz;
  let bx = target[to] - px;
  let by = target[to + 1] - py;
  let bz = target[to + 2] - pz;
  const da = ax * hx + ay * hy + az * hz;
  const db = bx * hx + by * hy + bz * hz;
  ax -= da * hx;
  ay -= da * hy;
  az -= da * hz;
  bx -= db * hx;
  by -= db * hy;
  bz -= db * hz;
  if (ax * ax + ay * ay + az * az < EPSILON || bx * bx + by * by + bz * bz < EPSILON) return false;
  cx = ay * bz - az * by;
  cy = az * bx - ax * bz;
  cz = ax * by - ay * bx;
  let turn = Math.atan2(cx * hx + cy * hy + cz * hz, ax * bx + ay * by + az * bz);
  if (maxStep > 0) turn = turn > maxStep ? maxStep : turn < -maxStep ? -maxStep : turn;

  // The hinge's angle now: the local rotation against the rest's, its twist about the axis
  const p = bone * TRS_FLOATS + 3;
  const rx = -rest[p];
  const ry = -rest[p + 1];
  const rz = -rest[p + 2];
  const rw = rest[p + 3];
  const ux = pose[p];
  const uy = pose[p + 1];
  const uz = pose[p + 2];
  const uw = pose[p + 3];
  const dx = rw * ux + rx * uw + ry * uz - rz * uy;
  const dy = rw * uy - rx * uz + ry * uw + rz * ux;
  const dz = rw * uz + rx * uy - ry * ux + rz * uw;
  const dw = rw * uw - rx * ux - ry * uy - rz * uz;
  const along = dx * lx + dy * ly + dz * lz;
  let angle = 2 * Math.atan2(along, dw);
  angle -= 2 * Math.PI * Math.floor((angle + Math.PI) / (2 * Math.PI));
  const before = angle;
  angle += turn;
  // Taken round to within half a turn of the range's centre, then clamped: a turn past one end
  // may land nearer the other (a hinge folded against its limit gets out the other way)
  const min = links[l + CCD_LINK.MIN];
  const max = links[l + CCD_LINK.MAX];
  const centre = (min + max) * 0.5;
  angle -= 2 * Math.PI * Math.floor((angle - centre + Math.PI) / (2 * Math.PI));
  angle = angle < min ? min : angle > max ? max : angle;
  // No turn, and no turn off the axis to drop
  const ox = dx - along * lx;
  const oy = dy - along * ly;
  const oz = dz - along * lz;
  if (Math.abs(angle - before) < MIN_TURN && ox * ox + oy * oy + oz * oz < EPSILON) return false;

  // rest × (axis, angle)
  const s = Math.sin(angle * 0.5);
  const ex = lx * s;
  const ey = ly * s;
  const ez = lz * s;
  const ew = Math.cos(angle * 0.5);
  const fx = -rx;
  const fy = -ry;
  const fz = -rz;
  scratch[LOCAL] = rw * ex + fx * ew + fy * ez - fz * ey;
  scratch[LOCAL + 1] = rw * ey - fx * ez + fy * ew + fz * ex;
  scratch[LOCAL + 2] = rw * ez + fx * ey - fy * ex + fz * ew;
  scratch[LOCAL + 3] = rw * ew - fx * ex - fy * ey - fz * ez;
  return true;
};

/** The bone's rotation in the root's space from its local one in `scratch[LOCAL..]` (its parent's
 * in `mesh`, the root's identity for a top bone), into `scratch[NEW_MESH..]` */
const writeMeshFromLocal = (parents: Int16Array, mesh: Float64Array, bone: number) => {
  const lx = scratch[LOCAL];
  const ly = scratch[LOCAL + 1];
  const lz = scratch[LOCAL + 2];
  const lw = scratch[LOCAL + 3];
  const parent = parents[bone];
  if (parent < 0) {
    scratch[NEW_MESH] = lx;
    scratch[NEW_MESH + 1] = ly;
    scratch[NEW_MESH + 2] = lz;
    scratch[NEW_MESH + 3] = lw;
    return;
  }
  const o = parent * MESH_FLOATS;
  const qx = mesh[o];
  const qy = mesh[o + 1];
  const qz = mesh[o + 2];
  const qw = mesh[o + 3];
  scratch[NEW_MESH] = qw * lx + qx * lw + qy * lz - qz * ly;
  scratch[NEW_MESH + 1] = qw * ly - qx * lz + qy * lw + qz * lx;
  scratch[NEW_MESH + 2] = qw * lz + qx * ly - qy * lx + qz * lw;
  scratch[NEW_MESH + 3] = qw * lw - qx * lx - qy * ly - qz * lz;
};

/**
 * Turns a path of bones (`path`: rig indices, the top first, each below the one before, the end
 * last) so the end's tip reaches the point at `target[to..to + 2]` in the root's space, or as near
 * as the path lets it, by cyclic coordinate descent: each iteration turns each link, from the end
 * up to the top, so the tip points at the target from it (the end turns only a tip off its origin).
 * A link (`links`, `CCD_LINK_FLOATS` for each path bone) is free or a hinge (`CCD_LINK`; its angle
 * from `rest`'s local rotation clamped). Stops at `solve`'s iterations or within its tolerance,
 * writing the miss and the iterations it took into `solve` (`IK_SOLVE`). Writes the links' local
 * rotations into the pose and keeps `mesh` current for the path.
 * @internal
 */
export const solveCcd = (
  pose: Float32Array,
  parents: Int16Array,
  rest: Float32Array,
  mesh: Float64Array,
  path: Int16Array,
  links: Float64Array,
  target: Float64Array,
  to: number,
  solve: Float64Array
) => {
  const end = path[path.length - 1];
  const iterations = solve[IK_SOLVE.ITERATIONS];
  const tolerance = solve[IK_SOLVE.TOLERANCE];
  const maxStep = solve[IK_SOLVE.MAX_STEP];
  writeTip(mesh, end, solve);
  let miss = getMiss(target, to);
  let used = 0;
  for (; used < iterations && miss > tolerance; used++) {
    for (let i = path.length - 1; i >= 0; i--) {
      const bone = path[i];
      const l = i * CCD_LINK_FLOATS;
      if (links[l + CCD_LINK.KIND] === JOINT_KIND.HINGE) {
        if (!writeHingeTurn(pose, rest, mesh, bone, links, l, target, to, maxStep)) continue;
        const p = bone * TRS_FLOATS + 3;
        for (let c = 0; c < 4; c++) pose[p + c] = scratch[LOCAL + c];
        writeMeshFromLocal(parents, mesh, bone);
      } else {
        if (!writeFreeTurn(mesh, bone, target, to, maxStep)) continue;
        writeLocalRotation(pose, bone, parents, mesh, scratch, NEW_MESH);
      }
      turnBelow(mesh, path, i);
      writeTip(mesh, end, solve);
    }
    miss = getMiss(target, to);
  }
  solve[IK_SOLVE.MISS] = miss;
  solve[IK_SOLVE.ITERATIONS_USED] = used;
};
