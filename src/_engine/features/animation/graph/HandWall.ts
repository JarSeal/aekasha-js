// p404 Phase 4: a `HAND_IK` with a `wall`, its target found by its casts (`HandIk.ts` solves the
// arm to it), run by `PoseModifiers.ts`' `applyPoseModifiers` before its weight's ease:
// - The casts: three rays from the shoulder (its `UPPER_ARM`'s origin), level in the world, along
//   the visual's forward (+z), 45° out to the hand's side and out to its side (±x: the left hand's
//   +x), each `castBack` behind it and reaching the arm's length × `reach` past it, in the feet's
//   batch (`FootCasts.ts`: `MAIN_THREAD` at once, `WORKER_THREAD` a frame late). Cast only when the
//   graph's character is a physics object (`isCasting`), and while the hand's weight before its
//   contact (its own × its share × its layer's) or its applied weight from the last frame is over
//   0: an eased-in hand keeps its wall while it eases out.
// - The wall: of the rays' supports (`hasSupport`: near the shoulder, so a teleport's stale reply
//   isn't taken), the one whose plane is nearest the shoulder, its normal within `maxAngle` of the
//   ray back. Its plane (a point and the normal) is eased in the `state` (`HAND_WALL_STATE`): the
//   shoulder's foot on the last plane toward its foot on the new by the half-life's share, the
//   normal nlerped by it, at once the first time. A frame without a wall keeps the last plane.
// - The place: the shoulder's foot on the eased plane, moved `along` the wall toward the visual's
//   forward plus the hand's side (on the wall; on a wall straight across that, the side's way) and
//   `drop` down the wall. The tip's rotation: its +z into the wall, its +y the wall's up turned
//   `fingers` toward `along`'s way. Both into the rig's space (`visualInverse`), the state's target.
// - The contact: a wall found this frame and the place within `minReach`-`reach` of the arm's
//   length from the shoulder (a hand on it already: 0.05 of the arm past either, `CONTACT_HOLD`):
//   1, else 0, × the weight before its ease, so `weightBlendTime` eases the hand on and off. `values` the wall's status (`HAND_WALL`) and the reach.
// Nothing allocates, and no double crosses a call: the points through `FootPoint`s and this
// module's scratch.
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import type { AnimationData } from '../AnimationTypes';
import {
  LAYER_VALUE,
  MODIFIER_VALUE,
  type AnimGraphInstance,
  type AnimModifierInstance,
} from './AnimGraphSeam';
import {
  flushFootCastsInFrame,
  FootPoint,
  queueFootCast,
  setFootCastDirection,
  setFootCastPoint,
} from './FootCasts';
import {
  hasSupport,
  isCasting,
  visualFrame,
  visualInverse,
  writeVisualFrame,
} from './FootModifiers';
import { HAND_WALL, HAND_WALL_RAYS, HAND_WALL_STATE } from './HandIk';
import type { CompiledHandWall } from './HandIkCompile';
import { MESH, MESH_FLOATS, writeChainMesh } from './PoseMath';
import { SYNC_NUMBER, syncNumbers } from './SyncGroups';

/** How far (of the arm's length) a hand on the wall may go past `minReach` or `reach` before it
 * lets go: a body standing at a bound would flicker on and off (the showcase's beside the ledge,
 * its capsule against the face: 0.34-0.36 of the arm) */
const CONTACT_HOLD = 0.05;

/** The shoulder in the world, and a ray's direction as it's set */
const shoulder = new FootPoint();
const direction = new FootPoint();

/** The scratch: the level forward and side (x, z), the wall's up and along (x, y, z), the place,
 * the tip's axes in the world (x, y, z each) */
const v = new Float64Array(24);
const FWD = 0;
const SIDE = 2;
const UP = 4;
const ALONG = 7;
const PLACE = 10;
const AXES = 13;
/** A ray's reach (m), and `writeOnWall`'s length before (a double returned is boxed) */
const REACH = 22;
const LENGTH = 23;
/** The picked hit's plane this frame: its point and normal */
const hit = new Float64Array(6);

/** Clears a wall hand's plane, contact and ray: it starts afresh at its next wall */
const clearWall = (state: Float64Array) => {
  for (let i = HAND_WALL_STATE.HAS; i <= HAND_WALL_STATE.CONTACT; i++) state[i] = 0;
  state[HAND_WALL_STATE.RAY] = -1;
};

/** Each ray set from the shoulder (forward, 45° out, out to the side) and queued; cast at once
 * on MAIN_THREAD */
const castRays = (modifier: AnimModifierInstance) => {
  const casts = modifier.casts!;
  for (let r = 0; r < HAND_WALL_RAYS; r++) {
    const f = r === 2 ? 0 : r === 1 ? Math.SQRT1_2 : 1;
    const s = r === 0 ? 0 : r === 1 ? Math.SQRT1_2 : 1;
    direction.x = v[FWD] * f + v[SIDE] * s;
    direction.y = 0;
    direction.z = v[FWD + 1] * f + v[SIDE + 1] * s;
    const cast = casts[r];
    setFootCastDirection(cast, direction);
    setFootCastPoint(cast, shoulder);
    cast.castDown = v[REACH];
    queueFootCast(cast);
  }
  flushFootCastsInFrame();
};

/** The nearest support facing the shoulder into `hit`; the ray's index, -1 none */
const pickWall = (modifier: AnimModifierInstance, wall: CompiledHandWall) => {
  const casts = modifier.casts!;
  let best = -1;
  let bestDistance = Infinity;
  for (let r = 0; r < HAND_WALL_RAYS; r++) {
    const cast = casts[r];
    if (!hasSupport(cast)) continue;
    const { normal, point } = cast;
    const d = cast.direction;
    if (-(normal.x * d.x + normal.y * d.y + normal.z * d.z) < wall.minFacing) continue;
    const distance =
      (shoulder.x - point.x) * normal.x +
      (shoulder.y - point.y) * normal.y +
      (shoulder.z - point.z) * normal.z;
    if (!(distance > 0) || distance >= bestDistance) continue;
    bestDistance = distance;
    best = r;
    hit[0] = point.x;
    hit[1] = point.y;
    hit[2] = point.z;
    hit[3] = normal.x;
    hit[4] = normal.y;
    hit[5] = normal.z;
  }
  return best;
};

/** The state's plane eased toward `hit` (at once without one, or at a half-life of 0) */
const easePlane = (state: Float64Array, wall: CompiledHandWall) => {
  const W = HAND_WALL_STATE;
  const { halfLife } = wall;
  const dt = syncNumbers[SYNC_NUMBER.DT];
  const k =
    state[W.HAS] !== 1 || !(halfLife > 0) ? 1 : dt > 0 ? 1 - Math.pow(2, -dt / halfLife) : 0;
  // The shoulder's foot on the last plane and on the new, then the eased point between them
  const oldDistance =
    (shoulder.x - state[W.X]) * state[W.NX] +
    (shoulder.y - state[W.Y]) * state[W.NY] +
    (shoulder.z - state[W.Z]) * state[W.NZ];
  const newDistance =
    (shoulder.x - hit[0]) * hit[3] +
    (shoulder.y - hit[1]) * hit[4] +
    (shoulder.z - hit[2]) * hit[5];
  const ox = shoulder.x - oldDistance * state[W.NX];
  const oy = shoulder.y - oldDistance * state[W.NY];
  const oz = shoulder.z - oldDistance * state[W.NZ];
  state[W.X] = ox + (shoulder.x - newDistance * hit[3] - ox) * k;
  state[W.Y] = oy + (shoulder.y - newDistance * hit[4] - oy) * k;
  state[W.Z] = oz + (shoulder.z - newDistance * hit[5] - oz) * k;
  const nx = state[W.NX] + (hit[3] - state[W.NX]) * k;
  const ny = state[W.NY] + (hit[4] - state[W.NY]) * k;
  const nz = state[W.NZ] + (hit[5] - state[W.NZ]) * k;
  const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
  state[W.NX] = length > 0 ? nx / length : hit[3];
  state[W.NY] = length > 0 ? ny / length : hit[4];
  state[W.NZ] = length > 0 ? nz / length : hit[5];
  state[W.HAS] = 1;
};

/** `v[o..o + 2]` less its part along the state's normal (and with `isUpRemoved` along `v[UP..]`),
 * made unit length; its length before into `v[LENGTH]` */
const writeOnWall = (state: Float64Array, o: number, isUpRemoved: boolean) => {
  const W = HAND_WALL_STATE;
  let d = v[o] * state[W.NX] + v[o + 1] * state[W.NY] + v[o + 2] * state[W.NZ];
  v[o] -= d * state[W.NX];
  v[o + 1] -= d * state[W.NY];
  v[o + 2] -= d * state[W.NZ];
  if (isUpRemoved) {
    d = v[o] * v[UP] + v[o + 1] * v[UP + 1] + v[o + 2] * v[UP + 2];
    v[o] -= d * v[UP];
    v[o + 1] -= d * v[UP + 1];
    v[o + 2] -= d * v[UP + 2];
  }
  v[LENGTH] = Math.sqrt(v[o] * v[o] + v[o + 1] * v[o + 1] + v[o + 2] * v[o + 2]);
  if (v[LENGTH] > 1e-9) {
    v[o] /= v[LENGTH];
    v[o + 1] /= v[LENGTH];
    v[o + 2] /= v[LENGTH];
  }
};

/** The place and the tip's axes on the eased plane (`v[PLACE..]`, `v[AXES..]`, the world; the
 * hand's side in `v[SIDE..]`), the target in the rig's space into the state; false for a plane
 * with no up (a floor) */
const writeWallTarget = (state: Float64Array, compiled: CompiledHandWall) => {
  const W = HAND_WALL_STATE;
  // The wall's up: the world's on it
  v[UP] = 0;
  v[UP + 1] = 1;
  v[UP + 2] = 0;
  writeOnWall(state, UP, false);
  if (v[LENGTH] < 0.1) return false;
  // Along it: the forward plus the hand's side on the wall, else the side alone
  v[ALONG] = v[FWD] + v[SIDE];
  v[ALONG + 1] = 0;
  v[ALONG + 2] = v[FWD + 1] + v[SIDE + 1];
  writeOnWall(state, ALONG, true);
  if (v[LENGTH] < 0.1) {
    v[ALONG] = v[SIDE];
    v[ALONG + 1] = 0;
    v[ALONG + 2] = v[SIDE + 1];
    writeOnWall(state, ALONG, true);
    if (v[LENGTH] < 0.1) v[ALONG] = v[ALONG + 1] = v[ALONG + 2] = 0;
  }
  const distance =
    (shoulder.x - state[W.X]) * state[W.NX] +
    (shoulder.y - state[W.Y]) * state[W.NY] +
    (shoulder.z - state[W.Z]) * state[W.NZ];
  const { along, drop, fingers } = compiled;
  v[PLACE] = shoulder.x - distance * state[W.NX] + along * v[ALONG] - drop * v[UP];
  v[PLACE + 1] = shoulder.y - distance * state[W.NY] + along * v[ALONG + 1] - drop * v[UP + 1];
  v[PLACE + 2] = shoulder.z - distance * state[W.NZ] + along * v[ALONG + 2] - drop * v[UP + 2];
  // The tip's axes: +z into the wall, +y up turned toward along's way, +x = y × z
  const c = Math.cos(fingers);
  const s = Math.sin(fingers);
  const zx = -state[W.NX];
  const zy = -state[W.NY];
  const zz = -state[W.NZ];
  const yx = v[UP] * c + v[ALONG] * s;
  const yy = v[UP + 1] * c + v[ALONG + 1] * s;
  const yz = v[UP + 2] * c + v[ALONG + 2] * s;
  v[AXES] = yy * zz - yz * zy;
  v[AXES + 1] = yz * zx - yx * zz;
  v[AXES + 2] = yx * zy - yy * zx;
  v[AXES + 3] = yx;
  v[AXES + 4] = yy;
  v[AXES + 5] = yz;
  v[AXES + 6] = zx;
  v[AXES + 7] = zy;
  v[AXES + 8] = zz;
  writeRigTarget(state);
  return true;
};

/** The place and the axes (`v`, the world) into the rig's space: the state's target */
const writeRigTarget = (state: Float64Array) => {
  const W = HAND_WALL_STATE;
  const m = visualInverse;
  const x = v[PLACE];
  const y = v[PLACE + 1];
  const z = v[PLACE + 2];
  state[W.TARGET_X] = m[0] * x + m[3] * y + m[6] * z + m[9];
  state[W.TARGET_Y] = m[1] * x + m[4] * y + m[7] * z + m[10];
  state[W.TARGET_Z] = m[2] * x + m[5] * y + m[8] * z + m[11];
  // Each axis through the inverse's 3 × 3 (a rotation over the scale), made unit length again
  for (let a = 0; a < 3; a++) {
    const o = AXES + a * 3;
    const ax = v[o];
    const ay = v[o + 1];
    const az = v[o + 2];
    const rx = m[0] * ax + m[3] * ay + m[6] * az;
    const ry = m[1] * ax + m[4] * ay + m[7] * az;
    const rz = m[2] * ax + m[5] * ay + m[8] * az;
    const length = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
    v[o] = rx / length;
    v[o + 1] = ry / length;
    v[o + 2] = rz / length;
  }
  // The rotation matrix (columns x, y, z) as a quaternion (Shepperd's)
  const m00 = v[AXES];
  const m10 = v[AXES + 1];
  const m20 = v[AXES + 2];
  const m01 = v[AXES + 3];
  const m11 = v[AXES + 4];
  const m21 = v[AXES + 5];
  const m02 = v[AXES + 6];
  const m12 = v[AXES + 7];
  const m22 = v[AXES + 8];
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    state[W.TARGET_QW] = 0.25 / s;
    state[W.TARGET_QX] = (m21 - m12) * s;
    state[W.TARGET_QY] = (m02 - m20) * s;
    state[W.TARGET_QZ] = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    state[W.TARGET_QW] = (m21 - m12) / s;
    state[W.TARGET_QX] = 0.25 * s;
    state[W.TARGET_QY] = (m01 + m10) / s;
    state[W.TARGET_QZ] = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    state[W.TARGET_QW] = (m02 - m20) / s;
    state[W.TARGET_QX] = (m01 + m10) / s;
    state[W.TARGET_QY] = 0.25 * s;
    state[W.TARGET_QZ] = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    state[W.TARGET_QW] = (m10 - m01) / s;
    state[W.TARGET_QX] = (m02 + m20) / s;
    state[W.TARGET_QY] = (m12 + m21) / s;
    state[W.TARGET_QZ] = 0.25 * s;
  }
};

/** The visual's forward and its left, level in the world (`v[FWD..]`, `v[SIDE..]`: x, z); false for
 * a visual turned straight up or down */
const writeLevelAxes = () => {
  const fx = visualFrame[6];
  const fz = visualFrame[8];
  const fl = Math.sqrt(fx * fx + fz * fz);
  const sx = visualFrame[0];
  const sz = visualFrame[2];
  const sl = Math.sqrt(sx * sx + sz * sz);
  if (!(fl > 1e-6) || !(sl > 1e-6)) return false;
  v[FWD] = fx / fl;
  v[FWD + 1] = fz / fl;
  v[SIDE] = sx / sl;
  v[SIDE + 1] = sz / sl;
  return true;
};

/**
 * A `HAND_IK` with a `wall` before its weight's ease (the file comment): its casts, the wall's
 * plane eased, its target and its contact into its `state`, its weight (its own × its share, in
 * `values`) × the contact; `values` its status and reach.
 * @internal
 */
export const updateHandWall = (
  world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  mesh: Float64Array
) => {
  const { values, bones } = modifier;
  const compiled = modifier.modifier;
  const wall = compiled.wall!;
  const state = modifier.state!;
  values[MODIFIER_VALUE.HAND_WALL] = HAND_WALL.NONE;
  values[MODIFIER_VALUE.HAND_REACH] = NaN;
  const layerWeight = instance.layers[compiled.layer].values[LAYER_VALUE.WEIGHT];
  const isWanted = values[MODIFIER_VALUE.WEIGHT] > 0 && layerWeight > 0;
  if ((!isWanted && !(modifier.applied[0] > 0)) || !isCasting(world, instance)) {
    clearWall(state);
    values[MODIFIER_VALUE.WEIGHT] = 0;
    return;
  }
  writeChainMesh(data.pose, data.rig.parents, modifier.chain, mesh);
  writeVisualFrame(data);
  if (!writeLevelAxes()) {
    clearWall(state);
    values[MODIFIER_VALUE.WEIGHT] = 0;
    return;
  }
  const scale = Math.sqrt(
    visualFrame[0] * visualFrame[0] +
      visualFrame[1] * visualFrame[1] +
      visualFrame[2] * visualFrame[2]
  );
  const s = bones[0] * MESH_FLOATS;
  const x = mesh[s + MESH.X];
  const y = mesh[s + MESH.Y];
  const z = mesh[s + MESH.Z];
  shoulder.x = visualFrame[0] * x + visualFrame[3] * y + visualFrame[6] * z + visualFrame[9];
  shoulder.y = visualFrame[1] * x + visualFrame[4] * y + visualFrame[7] * z + visualFrame[10];
  shoulder.z = visualFrame[2] * x + visualFrame[5] * y + visualFrame[8] * z + visualFrame[11];
  // The hand's side: the left's the visual's +x
  if (wall.side < 0) {
    v[SIDE] = -v[SIDE];
    v[SIDE + 1] = -v[SIDE + 1];
  }
  const arm = modifier.rest![0] * scale;
  v[REACH] = arm * wall.reach;
  castRays(modifier);
  const ray = pickWall(modifier, wall);
  state[HAND_WALL_STATE.RAY] = ray;
  if (ray >= 0) easePlane(state, wall);
  // No wall, and nothing to ease out from: the last plane dropped (the next wall taken at once)
  else if (!(modifier.applied[0] > 0)) state[HAND_WALL_STATE.HAS] = 0;
  if (state[HAND_WALL_STATE.HAS] !== 1 || !writeWallTarget(state, wall)) {
    state[HAND_WALL_STATE.HAS] = 0;
    state[HAND_WALL_STATE.CONTACT] = 0;
    values[MODIFIER_VALUE.HAND_WALL] = HAND_WALL.CLEAR;
    values[MODIFIER_VALUE.WEIGHT] = 0;
    return;
  }
  const dx = v[PLACE] - shoulder.x;
  const dy = v[PLACE + 1] - shoulder.y;
  const dz = v[PLACE + 2] - shoulder.z;
  values[MODIFIER_VALUE.HAND_REACH] = arm > 0 ? Math.sqrt(dx * dx + dy * dy + dz * dz) / arm : NaN;
  const reach = values[MODIFIER_VALUE.HAND_REACH];
  // On the wall already, its bounds widened by `CONTACT_HOLD`: a body standing at one doesn't flicker
  const hold = state[HAND_WALL_STATE.CONTACT] === 1 ? CONTACT_HOLD : 0;
  values[MODIFIER_VALUE.HAND_WALL] =
    ray < 0
      ? HAND_WALL.CLEAR
      : !(reach <= wall.reach + hold)
        ? HAND_WALL.FAR
        : reach < wall.minReach - hold
          ? HAND_WALL.NEAR
          : HAND_WALL.ON;
  state[HAND_WALL_STATE.CONTACT] = values[MODIFIER_VALUE.HAND_WALL] === HAND_WALL.ON ? 1 : 0;
  values[MODIFIER_VALUE.WEIGHT] *= state[HAND_WALL_STATE.CONTACT];
};
