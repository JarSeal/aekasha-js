// The `RAGDOLL` stage (p406 Phase 3, K8-K10): while a ragdoll shows, the evaluator's bone write is
// this one. Its weight eases by the instance's own advance; the skinned meshes' place in the root
// goes under the pelvis body (the presentation's `RAGDOLL` slots), so the sockets, the bounds and the
// culling follow the ragdoll whatever the root does; then one parents-first pass over the rig blends
// each body's bone's local pose from the animation's (p407's motor target, as the graph and its
// modifiers left it) to the body's (its Object3D, as physics' interpolation wrote it), or after a
// stop to the stop's snapshot, and writes every bone's matrix. After a stop the skinned meshes stay
// where the ragdoll lay in the world (`heldFrame`), whatever the root does (a character's capsule
// put at its get-up's place, p406 Phase 4); stopped on a character (`HANDING_BACK`), the stage shows
// the snapshot until the capsule shows at its place, then, after that frame's bone write, hands the
// pose over to the graph (`RagdollHandOver.ts`) and ends. The bones a body carries, and those above
// the pelvis, keep their animated locals. In the runtime's chunk; every posed frame of a
// ragdoll runs it, so it allocates nothing and takes its doubles in typed arrays.
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { readPresentationStep } from '../../../kernel/loop/PresentationClock';
import type { CharacterObject } from '../../character/CharacterTypes';
import { fitBoundsSphere, getBoundsPoints } from '../AnimationBounds';
import { getAnimationBoundsState } from '../AnimationBoundsApi';
import {
  presentationTransform,
  writeBoneMatrices,
  writePresentation,
  writePresentationTransform,
} from '../AnimationEvaluate';
import { createPresentation } from '../AnimationMount';
import { BOUNDS_NUMBER, PRESENTATION, type AnimationData } from '../AnimationTypes';
import { composeTRSMatrix, decomposeRigidMatrix, multiplyAffineMatrices } from '../RigMatrices';
import type { RagdollPlan } from './RagdollPlan';
import { handOverRagdoll } from './RagdollHandOver';
import { getOffsets, getRestPelvisHeight, POSE_FLOATS } from './RagdollStart';
import { RAGDOLL_NUMBER, type RagdollInstance } from './RagdollTypes';

const TRS_FLOATS = 10;
const MATRIX_FLOATS = 16;

/** Per plan, each rig bone's body (the body whose `bone` it is), -1 for none */
const planBoneBodies = new WeakMap<RagdollPlan, Int16Array>();

const getBoneBodies = (plan: RagdollPlan, boneCount: number) => {
  let boneBodies = planBoneBodies.get(plan);
  if (boneBodies && boneBodies.length === boneCount) return boneBodies;
  boneBodies = new Int16Array(boneCount).fill(-1);
  plan.bodies.forEach((body, b) => (boneBodies![body.bone] = b));
  planBoneBodies.set(plan, boneBodies);
  return boneBodies;
};

/** The skin frame's world pose and scale: position, rotation, scale */
const frame = new Float64Array(8);
/** A parent bone's rigid pose in the rig's space */
const parentRigid = new Float64Array(POSE_FLOATS);
/** A body's bone's local target: position, rotation */
const target = new Float64Array(POSE_FLOATS);
/** A point taken into an affine matrix's space */
const point = new Float64Array(3);
/** A body's world pose the stage reads: position, rotation */
const bodyPose = new Float64Array(POSE_FLOATS);

/** Whether the stage reads the bodies (going, or frozen and not yet posed), not a stop's snapshot */
const isFromBodies = (ragdoll: RagdollInstance) =>
  ragdoll.phase === 'ACTIVE' || (ragdoll.phase === 'FROZEN' && !ragdoll.isFrozenPosed);

/** Body `b`'s world pose into `bodyPose`: its Object3D's (physics' interpolation), or a frozen
 * ragdoll's at its freeze's step */
const readBodyPose = (ragdoll: RagdollInstance, b: number) => {
  if (ragdoll.phase === 'FROZEN') {
    const poses = ragdoll.scratch.poses;
    const o = b * POSE_FLOATS;
    for (let k = 0; k < POSE_FLOATS; k++) bodyPose[k] = poses[o + k];
    return;
  }
  const { position: p, quaternion: q } = ragdoll.bodyObjects[b];
  bodyPose[0] = p.x;
  bodyPose[1] = p.y;
  bodyPose[2] = p.z;
  bodyPose[3] = q.x;
  bodyPose[4] = q.y;
  bodyPose[5] = q.z;
  bodyPose[6] = q.w;
};

/** `point` into the space of the affine matrix at `m[o]` (its inverse applied), in place */
const toMatrixSpace = (m: ArrayLike<number>, o: number) => {
  const ax = m[o];
  const ay = m[o + 1];
  const az = m[o + 2];
  const bx = m[o + 4];
  const by = m[o + 5];
  const bz = m[o + 6];
  const cx = m[o + 8];
  const cy = m[o + 9];
  const cz = m[o + 10];
  const dx = point[0] - m[o + 12];
  const dy = point[1] - m[o + 13];
  const dz = point[2] - m[o + 14];
  // The inverse's rows: b × c, c × a, a × b, over the determinant
  const bcx = by * cz - bz * cy;
  const bcy = bz * cx - bx * cz;
  const bcz = bx * cy - by * cx;
  const det = ax * bcx + ay * bcy + az * bcz;
  point[0] = (bcx * dx + bcy * dy + bcz * dz) / det;
  point[1] = ((cy * az - cz * ay) * dx + (cz * ax - cx * az) * dy + (cx * ay - cy * ax) * dz) / det;
  point[2] = ((ay * bz - az * by) * dx + (az * bx - ax * bz) * dy + (ax * by - ay * bx) * dz) / det;
};

/** `point` into `target`'s place (not `target.set(point)`: a typed array's `set` allocated once its
 * call site had seen other arrays) */
const writeTargetPlace = () => {
  target[0] = point[0];
  target[1] = point[1];
  target[2] = point[2];
};

/** Body `b`'s bone's local pose (its parent's matrix at `parent` in `matrices`, -1 for none) from
 * the body's pose (`readBodyPose`), into `target` */
const writeBodyTarget = (
  ragdoll: RagdollInstance,
  b: number,
  parent: number,
  matrices: Float32Array
) => {
  readBodyPose(ragdoll, b);
  const offsets = getOffsets(ragdoll.plan);
  const o = b * POSE_FLOATS;
  // The body into the rig's space: the skin frame's rotation and scale undone
  const fx = -frame[3];
  const fy = -frame[4];
  const fz = -frame[5];
  const fw = frame[6];
  const dx = (bodyPose[0] - frame[0]) / frame[7];
  const dy = (bodyPose[1] - frame[1]) / frame[7];
  const dz = (bodyPose[2] - frame[2]) / frame[7];
  // d turned by the frame's inverse: d + 2w (f × d) + 2 f × (f × d)
  let cx = 2 * (fy * dz - fz * dy);
  let cy = 2 * (fz * dx - fx * dz);
  let cz = 2 * (fx * dy - fy * dx);
  const px = dx + fw * cx + (fy * cz - fz * cy);
  const py = dy + fw * cy + (fz * cx - fx * cz);
  const pz = dz + fw * cz + (fx * cy - fy * cx);
  const qx = bodyPose[3];
  const qy = bodyPose[4];
  const qz = bodyPose[5];
  const qw = bodyPose[6];
  const rx = fw * qx + fx * qw + fy * qz - fz * qy;
  const ry = fw * qy - fx * qz + fy * qw + fz * qx;
  const rz = fw * qz + fx * qy - fy * qx + fz * qw;
  const rw = fw * qw - fx * qx - fy * qy - fz * qz;
  // The bone's rotation: the body's × the offset's inverse
  const ox = -offsets[o + 3];
  const oy = -offsets[o + 4];
  const oz = -offsets[o + 5];
  const ow = offsets[o + 6];
  const bx = rw * ox + rx * ow + ry * oz - rz * oy;
  const by = rw * oy - rx * oz + ry * ow + rz * ox;
  const bz = rw * oz + rx * oy - ry * ox + rz * ow;
  const bw = rw * ow - rx * ox - ry * oy - rz * oz;
  // Its place: the body's less the offset turned by the bone's rotation
  const vx = offsets[o];
  const vy = offsets[o + 1];
  const vz = offsets[o + 2];
  cx = 2 * (by * vz - bz * vy);
  cy = 2 * (bz * vx - bx * vz);
  cz = 2 * (bx * vy - by * vx);
  point[0] = px - (vx + bw * cx + (by * cz - bz * cy));
  point[1] = py - (vy + bw * cy + (bz * cx - bx * cz));
  point[2] = pz - (vz + bw * cz + (bx * cy - by * cx));
  if (parent < 0) {
    writeTargetPlace();
    target[3] = bx;
    target[4] = by;
    target[5] = bz;
    target[6] = bw;
    return;
  }
  // Into the parent's space: its matrix's inverse on the place, its rotation's on the rotation
  const m = parent * MATRIX_FLOATS;
  toMatrixSpace(matrices, m);
  writeTargetPlace();
  decomposeRigidMatrix(matrices, m, parentRigid);
  const ax = -parentRigid[3];
  const ay = -parentRigid[4];
  const az = -parentRigid[5];
  const aw = parentRigid[6];
  target[3] = aw * bx + ax * bw + ay * bz - az * by;
  target[4] = aw * by - ax * bz + ay * bw + az * bx;
  target[5] = aw * bz + ax * by - ay * bx + az * bw;
  target[6] = aw * bw - ax * bx - ay * by - az * bz;
};

/** Bone `i`'s local position and rotation in `pose` blended toward `target` by the weight */
const blendLocal = (pose: Float32Array, i: number, numbers: Float64Array) => {
  const w = numbers[RAGDOLL_NUMBER.WEIGHT];
  const o = i * TRS_FLOATS;
  pose[o] += (target[0] - pose[o]) * w;
  pose[o + 1] += (target[1] - pose[o + 1]) * w;
  pose[o + 2] += (target[2] - pose[o + 2]) * w;
  const ax = pose[o + 3];
  const ay = pose[o + 4];
  const az = pose[o + 5];
  const aw = pose[o + 6];
  // The shorter way: the target's sign flipped when it's on the other side
  const sign = ax * target[3] + ay * target[4] + az * target[5] + aw * target[6] < 0 ? -1 : 1;
  const x = ax + (sign * target[3] - ax) * w;
  const y = ay + (sign * target[4] - ay) * w;
  const z = az + (sign * target[5] - az) * w;
  const qw = aw + (sign * target[6] - aw) * w;
  const length = Math.sqrt(x * x + y * y + z * z + qw * qw) || 1;
  pose[o + 3] = x / length;
  pose[o + 4] = y / length;
  pose[o + 5] = z / length;
  pose[o + 6] = qw / length;
};

/** Eases a ragdoll's weight toward its target at its rate by the instance's advance */
const easeWeight = (data: AnimationData, numbers: Float64Array) => {
  const goal = numbers[RAGDOLL_NUMBER.TARGET];
  const rate = numbers[RAGDOLL_NUMBER.RATE];
  const weight = numbers[RAGDOLL_NUMBER.WEIGHT];
  if (rate === Infinity) {
    numbers[RAGDOLL_NUMBER.WEIGHT] = goal;
    return;
  }
  const change = rate * data.frameAdvance[0];
  // Comparisons, not Math.min / Math.max: their doubles are boxed where V8 doesn't inline the call
  let next = weight < goal ? weight + change : weight - change;
  if (weight < goal ? next > goal : next < goal) next = goal;
  numbers[RAGDOLL_NUMBER.WEIGHT] = next;
};

/** The skin frame's world pose and scale into `frame` (its world matrix updated first) */
const readSkinFrame = (data: AnimationData) => {
  data.skinFrame.updateWorldMatrix(true, false);
  const m = data.skinFrame.matrixWorld.elements;
  decomposeRigidMatrix(m, 0, frame);
  frame[7] = Math.sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]);
};

/** The root's rigid world pose (its world matrix without its scale) */
const rootRigid = new Float64Array(POSE_FLOATS);

/**
 * Keeps the skinned meshes' world pose as the presentation places them now (the root's world
 * matrix × the presentation's transform, its scale left out) in `heldFrame`: where a stop's stage
 * holds them.
 * @internal
 */
export const holdRagdollFrame = (data: AnimationData, ragdoll: RagdollInstance) => {
  const held = ragdoll.heldFrame;
  const values = (data.presentation ??= createPresentation()).values;
  writePresentationTransform(values);
  const t = presentationTransform;
  data.root.updateWorldMatrix(true, false);
  const m = data.root.matrixWorld.elements;
  held[0] = m[0] * t[0] + m[4] * t[1] + m[8] * t[2] + m[12];
  held[1] = m[1] * t[0] + m[5] * t[1] + m[9] * t[2] + m[13];
  held[2] = m[2] * t[0] + m[6] * t[1] + m[10] * t[2] + m[14];
  decomposeRigidMatrix(m, 0, rootRigid);
  const ax = rootRigid[3];
  const ay = rootRigid[4];
  const az = rootRigid[5];
  const aw = rootRigid[6];
  held[3] = aw * t[3] + ax * t[6] + ay * t[5] - az * t[4];
  held[4] = aw * t[4] - ax * t[5] + ay * t[6] + az * t[3];
  held[5] = aw * t[5] + ax * t[4] - ay * t[3] + az * t[6];
  held[6] = aw * t[6] - ax * t[3] - ay * t[4] - az * t[5];
};

/** The skinned meshes' place under the pelvis body while the ragdoll is going, turned by the
 * mount's yaw; after a stop, its held world pose taken into the root's space (the root may move) */
const placeSkinFrame = (data: AnimationData, ragdoll: RagdollInstance, world: ECSWorld) => {
  const presentation = (data.presentation ??= createPresentation());
  const { values } = presentation;
  data.root.updateWorldMatrix(true, false);
  const m = data.root.matrixWorld.elements;
  if (isFromBodies(ragdoll)) {
    readBodyPose(ragdoll, 0);
    point[0] = bodyPose[0];
    point[1] = bodyPose[1];
    point[2] = bodyPose[2];
    toMatrixSpace(m, 0);
    // The origin under the pelvis along the root's up, by the rest pose's pelvis height
    const height = getRestPelvisHeight(ragdoll.plan, data) * values[PRESENTATION.SCALE];
    values[PRESENTATION.RAGDOLL_X] = point[0];
    values[PRESENTATION.RAGDOLL_Y] = point[1] - height;
    values[PRESENTATION.RAGDOLL_Z] = point[2];
    const half = values[PRESENTATION.YAW] / 2;
    values[PRESENTATION.RAGDOLL_QX] = 0;
    values[PRESENTATION.RAGDOLL_QY] = Math.sin(half);
    values[PRESENTATION.RAGDOLL_QZ] = 0;
    values[PRESENTATION.RAGDOLL_QW] = Math.cos(half);
  } else {
    const held = ragdoll.heldFrame;
    point[0] = held[0];
    point[1] = held[1];
    point[2] = held[2];
    toMatrixSpace(m, 0);
    values[PRESENTATION.RAGDOLL_X] = point[0];
    values[PRESENTATION.RAGDOLL_Y] = point[1];
    values[PRESENTATION.RAGDOLL_Z] = point[2];
    // The root's rotation undone: its inverse × the held one
    decomposeRigidMatrix(m, 0, rootRigid);
    const ax = -rootRigid[3];
    const ay = -rootRigid[4];
    const az = -rootRigid[5];
    const aw = rootRigid[6];
    values[PRESENTATION.RAGDOLL_QX] = aw * held[3] + ax * held[6] + ay * held[5] - az * held[4];
    values[PRESENTATION.RAGDOLL_QY] = aw * held[4] - ax * held[5] + ay * held[6] + az * held[3];
    values[PRESENTATION.RAGDOLL_QZ] = aw * held[5] + ax * held[4] - ay * held[3] + az * held[6];
    values[PRESENTATION.RAGDOLL_QW] = aw * held[6] - ax * held[3] - ay * held[4] - az * held[5];
  }
  values[PRESENTATION.RAGDOLL] = 1;
  writePresentation(data, world);
};

/** The shown step clock and a step's length */
const shownStep = new Float64Array(2);

/**
 * Whether a character's capsule shows at the place a stop gave it: its controller took the place
 * (its tick clears it) and the shown step clock reached the step after the one it was put at
 * (`internal.isGettingUpStartStep`, read by name: the step events' rule); at once without a clock,
 * without that field, or once the get-up is over. A character gone counts as shown.
 * @internal
 */
export const isCapsuleShown = (world: ECSWorld, character: CharacterObject) => {
  if (!world.isAlive(character.entityId)) return true;
  if (character.controlPlace) return false;
  const internal = character.controller?.internal as { isGettingUpStartStep?: unknown } | undefined;
  const start = internal?.isGettingUpStartStep;
  if (typeof start !== 'number' || start < 0) return true;
  if (!readPresentationStep(world, shownStep)) return true;
  return shownStep[0] >= start + 1;
};

/** How much the capsules' sphere is grown: the mesh reaches past its capsules here and there */
const SPHERE_GROW = 1.1;

/** Per plan, each body's bone, half height and radius (3 floats a body): read from a typed array
 * each frame, not the plan's objects (a double field read where V8 has seen more than one shape
 * comes back boxed) */
const planCapsules = new WeakMap<RagdollPlan, Float64Array>();

const getCapsules = (plan: RagdollPlan) => {
  let capsules = planCapsules.get(plan);
  if (capsules) return capsules;
  capsules = new Float64Array(plan.bodies.length * 3);
  plan.bodies.forEach(({ bone, halfHeight, radius }, b) =>
    capsules!.set([bone, halfHeight, radius], b * 3)
  );
  planCapsules.set(plan, capsules);
  return capsules;
};

/** The ragdoll's sphere (K11) into the instance's bounds: each body's capsule as its bone shows it
 * (the bone's matrix × the body's offset, the capsule along the body's y), its two ends ± its
 * radius, in the rig's space (the meshes'), grown by `SPHERE_GROW` */
const writeRagdollSphere = (data: AnimationData, ragdoll: RagdollInstance, world: ECSWorld) => {
  const offsets = getOffsets(ragdoll.plan);
  const capsules = getCapsules(ragdoll.plan);
  // The array's length, a small integer (`capsules.length / 3` is a double to V8, boxed as the
  // fit's argument)
  const count = ragdoll.plan.bodies.length;
  const matrices = data.worldMatrices;
  const at = getBoundsPoints(count * 2);
  for (let b = 0; b < count; b++) {
    const m = capsules[b * 3] * MATRIX_FLOATS;
    const o = b * POSE_FLOATS;
    const px = offsets[o];
    const py = offsets[o + 1];
    const pz = offsets[o + 2];
    // The body's centre: the bone's matrix on the offset's place
    const cx = matrices[m] * px + matrices[m + 4] * py + matrices[m + 8] * pz + matrices[m + 12];
    const cy =
      matrices[m + 1] * px + matrices[m + 5] * py + matrices[m + 9] * pz + matrices[m + 13];
    const cz =
      matrices[m + 2] * px + matrices[m + 6] * py + matrices[m + 10] * pz + matrices[m + 14];
    // Its axis: the offset's rotation on y × the half height, then the bone's matrix on that
    const qx = offsets[o + 3];
    const qy = offsets[o + 4];
    const qz = offsets[o + 5];
    const qw = offsets[o + 6];
    const h = capsules[b * 3 + 1];
    const radius = capsules[b * 3 + 2];
    const ux = 2 * (qx * qy - qw * qz) * h;
    const uy = (1 - 2 * (qx * qx + qz * qz)) * h;
    const uz = 2 * (qy * qz + qw * qx) * h;
    const ax = matrices[m] * ux + matrices[m + 4] * uy + matrices[m + 8] * uz;
    const ay = matrices[m + 1] * ux + matrices[m + 5] * uy + matrices[m + 9] * uz;
    const az = matrices[m + 2] * ux + matrices[m + 6] * uy + matrices[m + 10] * uz;
    const i = b * 8;
    at[i] = cx + ax;
    at[i + 1] = cy + ay;
    at[i + 2] = cz + az;
    at[i + 3] = radius;
    at[i + 4] = cx - ax;
    at[i + 5] = cy - ay;
    at[i + 6] = cz - az;
    at[i + 7] = radius;
  }
  const { numbers } = getAnimationBoundsState(data, world);
  fitBoundsSphere(count * 2, numbers, BOUNDS_NUMBER.RAGDOLL_X, SPHERE_GROW);
  numbers[BOUNDS_NUMBER.HAS_RAGDOLL] = 1;
};

/**
 * Hands an instance's presentation back from its ragdoll (the root's place again, written at its
 * next pose).
 * @internal
 */
export const releaseRagdollPresentation = (data: AnimationData) => {
  const presentation = data.presentation;
  if (presentation && presentation.values[PRESENTATION.RAGDOLL] !== 0) {
    presentation.values[PRESENTATION.RAGDOLL] = 0;
    presentation.dirty = true;
  }
  // Its sphere too: the bounds' bones, or the spawn's, at the next pose
  if (data.bounds) data.bounds.numbers[BOUNDS_NUMBER.HAS_RAGDOLL] = 0;
  data.player.dirty = true;
};

/** The stage's end: the presentation and the sphere the animation's again from the next pose */
const endRagdollPose = (data: AnimationData, ragdoll: RagdollInstance) => {
  ragdoll.isPosing = false;
  releaseRagdollPresentation(data);
};

/**
 * The `RAGDOLL` stage: an instance's bone write while its ragdoll shows (`isPosing`). At weight 0
 * after a stop it ends: the presentation is the root's again and the pose the animation's.
 * @internal
 */
export const applyRagdollPose = (data: AnimationData, world: ECSWorld) => {
  const ragdoll = data.ragdoll!;
  const { numbers } = ragdoll;
  easeWeight(data, numbers);
  if (numbers[RAGDOLL_NUMBER.WEIGHT] <= 0 && ragdoll.phase === 'POOLED') {
    endRagdollPose(data, ragdoll);
    writePresentation(data, world);
    writeBoneMatrices(data);
    return;
  }
  placeSkinFrame(data, ragdoll, world);
  readSkinFrame(data);
  const { parents } = data.rig;
  const { pose, worldMatrices: matrices } = data;
  const boneBodies = getBoneBodies(ragdoll.plan, parents.length);
  const isActive = isFromBodies(ragdoll);
  const { snapshot } = ragdoll;
  for (let i = 0; i < parents.length; i++) {
    const parent = parents[i];
    const b = boneBodies[i];
    if (b >= 0) {
      if (isActive) {
        writeBodyTarget(ragdoll, b, parent, matrices);
      } else {
        // A stop's blend back: from the pose as the stop found it, not the bodies
        const o = i * TRS_FLOATS;
        for (let k = 0; k < POSE_FLOATS; k++) target[k] = snapshot[o + k];
      }
      blendLocal(pose, i, numbers);
    }
    composeTRSMatrix(pose, i * TRS_FLOATS, matrices, i * MATRIX_FLOATS);
    if (parent < 0) continue;
    multiplyAffineMatrices(
      matrices,
      parent * MATRIX_FLOATS,
      matrices,
      i * MATRIX_FLOATS,
      matrices,
      i * MATRIX_FLOATS
    );
  }
  data.matricesVersion++;
  writeRagdollSphere(data, ragdoll, world);
  // A frozen ragdoll's last pose: held from here (the evaluator skips the instance)
  if (ragdoll.phase === 'FROZEN' && !ragdoll.isFrozenPosed) {
    ragdoll.snapshot.set(pose);
    holdRagdollFrame(data, ragdoll);
    ragdoll.isFrozenPosed = true;
  }
  // A stop on a character: once its capsule shows at its place (at once for a get-up where the
  // capsule is), this frame is the ragdoll's last (the graph takes the pose from the next), else the
  // stage's own blend back from the next. The hand-over leaves the stage at weight 0, so it ends at
  // the next frame's write (the branch above), with the graph's pose: ended here, this frame's
  // snapshot bones would show in the mount's place
  if (
    ragdoll.phase === 'HANDING_BACK' &&
    (!ragdoll.character || ragdoll.isGetUpAtCapsule || isCapsuleShown(world, ragdoll.character))
  ) {
    handOverRagdoll(data, ragdoll, world);
  }
};
