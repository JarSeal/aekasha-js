// Simulated instances (p382 Phase 4, E6): a prop whose pieces have kinematic bodies is posed at
// `APP_PHYSICS_STEP`, its clips advanced by the fixed step, so its clip time is a function of the
// steps since `playClip` (deterministic on every visit and in both worker targets: the commands
// are captured per sub-step), and each body piece gets the pose of the step's end as its kinematic
// target (the physics sync and interpolation move its mesh) with the moving platform's velocities
// in its user data, which the dynamic character rides. Its pose at each step is kept, stamped
// with the step clock physics' snapshot of it carries, and its body-less parts (bones, pieces
// without a body, morph meshes) are posed between two of them at the step clock the bodies are
// shown at, so they stay on their bodies. In the instance spawn's lazy chunk; three-free (its
// types only).
//
// Nothing allocates per step but what physics' commands do (`WORKER_THREAD` clones each): the
// targets and velocities are written into reused objects, the user data only when it changes.
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { readPresentationStep } from '../../kernel/loop/PresentationClock';
import { getSimulationStepIndex } from '../../kernel/loop/SimulationStep';
import {
  advancePlaybacks,
  samplePose,
  stepDelta,
  writeBoneMatrices,
  writeMorphWeights,
  writePieces,
} from './AnimationEvaluate';
import { hasAnimationNotifyListeners } from './AnimationNotifies';
import { hasAnimationClipListeners } from './AnimationPlayer';
import { ANIMATION_COUNT, animationFrameCounts } from './AnimationStats';
import type { AnimationInstances } from './AnimationSystem';
import type { AnimationData, AnimationPiece, AnimationStepHistory } from './AnimationTypes';
import { blendPoses } from './PoseBlend';
import {
  composeTRSMatrix,
  computeRigWorldMatrices,
  decomposeRigidMatrix,
  multiplyMatrices,
} from './RigMatrices';

const MATRIX_FLOATS = 16;
const POSE_FLOATS = 7;
/** The steps of poses kept: the shown step clock trails the steps issued by the interpolation's
 * delay, more on `WORKER_THREAD` (a snapshot arrives a frame or more after its step) */
const HISTORY_SLOTS = 8;
/** Below this (rad/s), the piece's turn about y doesn't count as one (the character's own
 * `PLATFORM_ROTATION_EPSILON`) */
const TURN_EPSILON = 0.001;
/** The moving platform's friction while it doesn't turn about y (the toolkit's) */
const PLATFORM_FRICTION = 0.8;

/**
 * A simulated instance's step history, its slots empty.
 * @internal
 */
export const createStepHistory = (data: AnimationData): AnimationStepHistory => ({
  poses: Array.from({ length: HISTORY_SLOTS }, () => data.pose.slice()),
  weights: Array.from({ length: HISTORY_SLOTS }, () => data.morphWeights.slice()),
  stamps: new Float64Array(HISTORY_SLOTS).fill(NaN),
  newest: 0,
});

/** Keeps the pose and weights now at step clock `stamp[0]` (an idle gap's last pose is kept at
 * the clock before it first, so the blend doesn't spread this step's change over the gap) */
const recordStep = (data: AnimationData, history: AnimationStepHistory, stamp: Float64Array) => {
  const { stamps, poses, weights } = history;
  const newestStamp = stamps[history.newest];
  if (newestStamp < stamp[0] - 1) {
    const gap = (history.newest + 1) % HISTORY_SLOTS;
    poses[gap].set(poses[history.newest]);
    weights[gap].set(weights[history.newest]);
    stamps[gap] = stamp[0] - 1;
    history.newest = gap;
  }
  const slot = (history.newest + 1) % HISTORY_SLOTS;
  poses[slot].set(data.pose);
  weights[slot].set(data.morphWeights);
  stamps[slot] = stamp[0];
  history.newest = slot;
};

/** Reads an entity's position and rotation from its `TRANSFORM` (either storage mode) into `out`
 * (7); false without one */
const readTransformPose = (world: ECSWorld, entityId: number, out: Float64Array) => {
  const store = world.getTypedTransformStore();
  if (store) {
    const slot = store.getSlot(entityId);
    if (slot === -1) return false;
    out[0] = store.posX[slot];
    out[1] = store.posY[slot];
    out[2] = store.posZ[slot];
    out[3] = store.quatX[slot];
    out[4] = store.quatY[slot];
    out[5] = store.quatZ[slot];
    out[6] = store.quatW[slot];
    return true;
  }
  const transform = world.getComponent(entityId, ComponentType.TRANSFORM);
  if (!transform) return false;
  const { position: p, quaternion: q } = transform;
  out[0] = p.x;
  out[1] = p.y;
  out[2] = p.z;
  out[3] = q.x;
  out[4] = q.y;
  out[5] = q.z;
  out[6] = q.w;
  return true;
};

/**
 * Starts a body piece's target and user data at its mesh's pose (the body's at its creation).
 * @internal
 */
export const initBodyPiece = (piece: AnimationPiece, world: ECSWorld) => {
  if (!readTransformPose(world, piece.entityId, piece.target)) {
    const { position: p, quaternion: q } = piece.object;
    piece.target.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w]);
  }
  piece.platform = {
    isMovingPlatform: true,
    velo: { x: 0, y: 0, z: 0 },
    angVelo: { x: 0, y: 0, z: 0 },
    friction: PLATFORM_FRICTION,
  };
  piece.body!.setUserData(piece.platform, true);
};

/**
 * Reads a simulated instance's root pose into `rootStepPose` (its `TRANSFORM`: the stepped pose,
 * never the interpolated one).
 * @internal
 */
export const readRootStepPose = (world: ECSWorld, rootEntityId: number, data: AnimationData) =>
  readTransformPose(world, rootEntityId, data.rootStepPose);

const rootPose = new Float64Array(POSE_FLOATS);
/** The root's TRS (10, its scale 1: a group spawned at a transform) and matrix */
const rootTRS = new Float64Array([0, 0, 0, 0, 0, 0, 1, 1, 1, 1]);
const rootMatrix = new Float32Array(MATRIX_FLOATS);
const pieceMatrix = new Float32Array(MATRIX_FLOATS);
const worldMatrix = new Float32Array(MATRIX_FLOATS);
const nextPose = new Float64Array(POSE_FLOATS);
/** This step's clock (the step's index + 1) */
const stamp = new Float64Array(1);
// The kinematic target's arguments, reused (the backend copies them; WORKER_THREAD's capture
// clones them)
const translation = { x: 0, y: 0, z: 0 };
const rotation = { x: 0, y: 0, z: 0, w: 1 };

/** Whether the root's pose differs from the one the bodies were last stepped under */
const hasRootMoved = (data: AnimationData) => {
  for (let i = 0; i < POSE_FLOATS; i++) if (rootPose[i] !== data.rootStepPose[i]) return true;
  return false;
};

/** Writes a body piece's velocities from its last target to `nextPose` over `stepDelta`, and its
 * user data when they changed */
const writePlatformVelocities = (piece: AnimationPiece) => {
  const platform = piece.platform!;
  const prev = piece.target;
  const inverseDt = 1 / stepDelta[0];
  const vx = (nextPose[0] - prev[0]) * inverseDt;
  const vy = (nextPose[1] - prev[1]) * inverseDt;
  const vz = (nextPose[2] - prev[2]) * inverseDt;
  // The turn over the step: next × conjugate(prev), the shorter way round
  const ax = nextPose[3];
  const ay = nextPose[4];
  const az = nextPose[5];
  const aw = nextPose[6];
  const bx = -prev[3];
  const by = -prev[4];
  const bz = -prev[5];
  const bw = prev[6];
  let dx = ax * bw + aw * bx + ay * bz - az * by;
  let dy = ay * bw + aw * by + az * bx - ax * bz;
  let dz = az * bw + aw * bz + ax * by - ay * bx;
  let dw = aw * bw - ax * bx - ay * by - az * bz;
  if (dw < 0) {
    dx = -dx;
    dy = -dy;
    dz = -dz;
    dw = -dw;
  }
  const sine = Math.hypot(dx, dy, dz);
  const rate = sine > 1e-12 ? (2 * Math.atan2(sine, dw) * inverseDt) / sine : 0;
  const wx = dx * rate;
  const wy = dy * rate;
  const wz = dz * rate;
  const friction = Math.abs(wy) > TURN_EPSILON ? 0 : PLATFORM_FRICTION;
  const { velo, angVelo } = platform;
  if (
    velo.x === vx &&
    velo.y === vy &&
    velo.z === vz &&
    angVelo.x === wx &&
    angVelo.y === wy &&
    angVelo.z === wz &&
    platform.friction === friction
  ) {
    return;
  }
  velo.x = vx;
  velo.y = vy;
  velo.z = vz;
  angVelo.x = wx;
  angVelo.y = wy;
  angVelo.z = wz;
  platform.friction = friction;
  piece.body!.setUserData(platform, true);
};

/** Moves an instance's body pieces to its pose (the rig's matrices in `worldMatrices`) at the
 * step's end, under the root's stepped pose */
const driveBodies = (data: AnimationData) => {
  rootTRS.set(data.rootStepPose);
  composeTRSMatrix(rootTRS, 0, rootMatrix, 0);
  const { pieces, worldMatrices } = data;
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    const { body } = piece;
    if (!body) continue;
    multiplyMatrices(worldMatrices, piece.anchor * MATRIX_FLOATS, piece.offset, 0, pieceMatrix, 0);
    multiplyMatrices(rootMatrix, 0, pieceMatrix, 0, worldMatrix, 0);
    decomposeRigidMatrix(worldMatrix, 0, nextPose);
    translation.x = nextPose[0];
    translation.y = nextPose[1];
    translation.z = nextPose[2];
    rotation.x = nextPose[3];
    rotation.y = nextPose[4];
    rotation.z = nextPose[5];
    rotation.w = nextPose[6];
    body.setNextKinematicTranslation(translation);
    body.setNextKinematicRotation(rotation);
    writePlatformVelocities(piece);
    piece.target.set(nextPose);
  }
};

/**
 * Advances every simulated instance's clips by the step (`dt`, the fixed timestep) and moves its
 * bodies to the pose of the step's end (the step system, through the runtime). An instance with
 * nothing playing, nothing changed and its root where it was is skipped: its bodies hold their
 * pose. The clip events and notifies are queued, and told at the frame's animation system.
 * @internal
 */
export const evaluateAnimationStep = (
  world: ECSWorld,
  dt: number,
  { entityIds, data }: AnimationInstances
) => {
  stepDelta[0] = dt;
  stamp[0] = getSimulationStepIndex() + 1;
  const isListening = hasAnimationClipListeners();
  const isNotifying = hasAnimationNotifyListeners();
  for (let i = 0; i < data.length; i++) {
    const instance = data[i];
    if (!instance.isSimulated) continue;
    const { player } = instance;
    if (!readTransformPose(world, entityIds[i], rootPose)) continue;
    const isMoving = !player.paused && player.playbacks.length > 0;
    if (!isMoving && !player.dirty && !hasRootMoved(instance)) continue;
    if (isMoving) advancePlaybacks(instance, entityIds[i], isListening, isNotifying);
    samplePose(instance);
    recordStep(instance, instance.stepHistory!, stamp);
    computeRigWorldMatrices(instance.rig.parents, instance.pose, instance.worldMatrices);
    instance.rootStepPose.set(rootPose);
    driveBodies(instance);
    player.dirty = false;
    animationFrameCounts[ANIMATION_COUNT.STEPS]++;
  }
};

/** The blend between the history's slots, and the slots */
const blendAmount = new Float64Array(1);

/** Finds the slots around the step clock `shown[0]` (NaN: the newest) into `slots` (the one at
 * or before it, the one after; the same slot twice at an end) and the blend; false while no step
 * was kept */
const findSlots = (history: AnimationStepHistory, shown: Float64Array, slots: Int32Array) => {
  const { stamps } = history;
  if (Number.isNaN(stamps[history.newest])) return false;
  let before = -1;
  let after = -1;
  let oldest = history.newest;
  for (let s = 0; s < HISTORY_SLOTS; s++) {
    const at = stamps[s];
    if (Number.isNaN(at)) continue;
    if (at < stamps[oldest]) oldest = s;
    if (at <= shown[0] && (before < 0 || at > stamps[before])) before = s;
    if (at > shown[0] && (after < 0 || at < stamps[after])) after = s;
  }
  if (Number.isNaN(shown[0]) || (before < 0 && after < 0)) before = after = history.newest;
  else if (before < 0) before = after = oldest;
  else if (after < 0) after = before;
  slots[0] = before;
  slots[1] = after;
  blendAmount[0] =
    before === after ? 0 : (shown[0] - stamps[before]) / (stamps[after] - stamps[before]);
  return true;
};

const shownStep = new Float64Array(1);
const slots = new Int32Array(2);

/** Whether an instance has parts the bodies don't move: bones, pieces without a body, morph
 * meshes */
const hasBodylessParts = (data: AnimationData) => {
  if (data.bones.length || data.morphMeshes.length) return true;
  for (let i = 0; i < data.pieces.length; i++) if (!data.pieces[i].body) return true;
  return false;
};

/**
 * Poses every simulated instance's body-less parts (bones, pieces without a body, morph meshes)
 * between two of its steps at the step clock `world`'s bodies are shown at (the newest step's
 * without one), so they stay on their bodies: `pose` and `morphWeights` are then that blend.
 * @internal
 */
export const presentSimulatedInstances = (world: ECSWorld, { data }: AnimationInstances) => {
  if (!readPresentationStep(world, shownStep)) shownStep[0] = NaN;
  for (let i = 0; i < data.length; i++) {
    const instance = data[i];
    if (!instance.isSimulated || !hasBodylessParts(instance)) continue;
    const history = instance.stepHistory!;
    if (!findSlots(history, shownStep, slots)) continue;
    const a = slots[0];
    const b = slots[1];
    blendPoses(history.poses[a], history.poses[b], blendAmount, instance.pose);
    const { morphWeights } = instance;
    const t = blendAmount[0];
    const from = history.weights[a];
    const to = history.weights[b];
    for (let w = 0; w < morphWeights.length; w++) {
      morphWeights[w] = from[w] + (to[w] - from[w]) * t;
    }
    writeBoneMatrices(instance);
    if (instance.pieces.length) writePieces(instance, world);
    if (instance.morphMeshes.length) writeMorphWeights(instance);
    animationFrameCounts[ANIMATION_COUNT.POSED]++;
  }
};
