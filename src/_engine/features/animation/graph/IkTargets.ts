// The IK targets read in the modifier stage (p401 D3): a target's slot (`AnimGraphInstance.targets`,
// `TARGET`'s, written by `setAnimationTarget`) as a place in the rig's space, the space the
// modifiers' mesh is in, into `ikTarget`, each time a modifier reads it (so a bone of this
// instance is where the modifiers before it left it). Each read also writes where the target was,
// in the world, into its slot (`getAnimationTarget`'s). By source:
// - A world target, an entity's Object3D (its world matrix × the offset) and a bone of another
//   instance (its skin frame's world matrix × the bone's × the offset) are taken into the rig's
//   space through the visual's frame (the root's world matrix × the presentation:
//   `FootModifiers.ts`' `writeVisualFrame`), so they hold while the body moves or the visual turns.
// - A bone of this instance is read from its pose as the modifiers left it (its parents' local
//   transforms composed up to the top), × the offset: already in the rig's space.
// - An entity attached to a bone (`attachToBone`) is read from its socket, as the socket writer
//   will place it after the animation: its Object3D still holds last frame's place.
// A read of this instance's bone (a bone target, or an entity attached to one) gives the bone too
// (`IK_TARGET.BONE`, p403: an `AIM_IK`'s barrel turns with the spine only on a bone below it).
// An entity or an instance not alive reads as unset. Another instance's bones are this frame's
// when it was posed first: the evaluator poses an instance with such targets (`lateTargets`) after
// the others (two instances reading each other: one of them a frame behind). Nothing allocates, and
// no double crosses a call (the place through `ikTarget`, the matrices through module arrays).
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import type { AnimationData } from '../AnimationTypes';
import { TARGET, TARGET_FLOATS, TARGET_SOURCE, type AnimGraphInstance } from './AnimGraphSeam';
import { visualFrame, visualInverse, writeVisualFrame } from './FootModifiers';

const TRS_FLOATS = 10;

/**
 * `ikTarget`'s slots: the target's position and rotation in the rig's space (the rotation the
 * identity for a target without one), and the bone of this instance it was read from (-1: a world
 * place, an entity not attached to one of its bones, another instance's bone).
 * @internal
 */
export const IK_TARGET = { X: 0, Y: 1, Z: 2, QX: 3, QY: 4, QZ: 5, QW: 6, BONE: 7 } as const;

/**
 * The last target read (`readIkTarget`), in the rig's space.
 * @internal
 */
export const ikTarget = new Float64Array(8);

/** The target's transform in the world (or the rig's space, for this instance's bone), a 4 × 4
 * column-major */
const world = new Float64Array(16);
/** A product's scratch */
const product = new Float64Array(16);

/** `world` = `a` (at `ao`) × `b` (at `bo`), both 4 × 4 column-major affine */
const writeProduct = (a: ArrayLike<number>, ao: number, b: ArrayLike<number>, bo: number) => {
  for (let c = 0; c < 4; c++) {
    const b0 = b[bo + c * 4];
    const b1 = b[bo + c * 4 + 1];
    const b2 = b[bo + c * 4 + 2];
    const b3 = b[bo + c * 4 + 3];
    for (let r = 0; r < 4; r++) {
      product[c * 4 + r] =
        a[ao + r] * b0 + a[ao + 4 + r] * b1 + a[ao + 8 + r] * b2 + a[ao + 12 + r] * b3;
    }
  }
  for (let i = 0; i < 16; i++) world[i] = product[i];
};

/** `world` × the slot's offset, when it has one */
const applyOffset = (targets: Float64Array, o: number) => {
  if (targets[o + TARGET.HAS_OFFSET] > 0) writeProduct(world, 0, targets, o + TARGET.OFFSET);
};

/** A bone of this instance in the rig's space from its pose (its local transforms composed up to
 * the top, each scale taken as its x), into `world` */
const writeOwnBone = (data: AnimationData, b: number) => {
  const { pose } = data;
  const { parents } = data.rig;
  let px = 0;
  let py = 0;
  let pz = 0;
  let qx = 0;
  let qy = 0;
  let qz = 0;
  let qw = 1;
  let s = 1;
  for (let n = b; n >= 0; n = parents[n]) {
    const o = n * TRS_FLOATS;
    const lx = pose[o + 3];
    const ly = pose[o + 4];
    const lz = pose[o + 5];
    const lw = pose[o + 6];
    const ls = pose[o + 7];
    // p ← t + q_n × (s_n p)
    const vx = px * ls;
    const vy = py * ls;
    const vz = pz * ls;
    const cx = 2 * (ly * vz - lz * vy);
    const cy = 2 * (lz * vx - lx * vz);
    const cz = 2 * (lx * vy - ly * vx);
    px = pose[o] + vx + lw * cx + ly * cz - lz * cy;
    py = pose[o + 1] + vy + lw * cy + lz * cx - lx * cz;
    pz = pose[o + 2] + vz + lw * cz + lx * cy - ly * cx;
    // q ← q_n × q
    const nx = lw * qx + lx * qw + ly * qz - lz * qy;
    const ny = lw * qy - lx * qz + ly * qw + lz * qx;
    const nz = lw * qz + lx * qy - ly * qx + lz * qw;
    qw = lw * qw - lx * qx - ly * qy - lz * qz;
    qx = nx;
    qy = ny;
    qz = nz;
    s *= ls;
  }
  world[0] = (1 - 2 * (qy * qy + qz * qz)) * s;
  world[1] = 2 * (qx * qy + qw * qz) * s;
  world[2] = 2 * (qx * qz - qw * qy) * s;
  world[3] = 0;
  world[4] = 2 * (qx * qy - qw * qz) * s;
  world[5] = (1 - 2 * (qx * qx + qz * qz)) * s;
  world[6] = 2 * (qy * qz + qw * qx) * s;
  world[7] = 0;
  world[8] = 2 * (qx * qz + qw * qy) * s;
  world[9] = 2 * (qy * qz - qw * qx) * s;
  world[10] = (1 - 2 * (qx * qx + qy * qy)) * s;
  world[11] = 0;
  world[12] = px;
  world[13] = py;
  world[14] = pz;
  world[15] = 1;
};

/** Another instance's bone in the world into `world`: its skin frame's world matrix × the bone's
 * root-space matrix (its last write: this frame's once it's posed) */
const writeOtherBone = (other: AnimationData, b: number) => {
  const { skinFrame } = other;
  skinFrame.updateWorldMatrix(true, false);
  writeProduct(skinFrame.matrixWorld.elements, 0, other.worldMatrices, b * 16);
};

/** `world` from a world target's slot: its position and rotation (unit scale) */
const writeWorldFromSlot = (targets: Float64Array, o: number) => {
  const x = targets[o + TARGET.QX];
  const y = targets[o + TARGET.QY];
  const z = targets[o + TARGET.QZ];
  const w = targets[o + TARGET.QW];
  world[0] = 1 - 2 * (y * y + z * z);
  world[1] = 2 * (x * y + w * z);
  world[2] = 2 * (x * z - w * y);
  world[3] = 0;
  world[4] = 2 * (x * y - w * z);
  world[5] = 1 - 2 * (x * x + z * z);
  world[6] = 2 * (y * z + w * x);
  world[7] = 0;
  world[8] = 2 * (x * z + w * y);
  world[9] = 2 * (y * z - w * x);
  world[10] = 1 - 2 * (x * x + y * y);
  world[11] = 0;
  world[12] = targets[o + TARGET.X];
  world[13] = targets[o + TARGET.Y];
  world[14] = targets[o + TARGET.Z];
  world[15] = 1;
};

/** A rotation's 3 × 3 (`m`'s columns at 0, 4, 8, each of unit length) into `ikTarget`'s
 * quaternion (three's `setFromRotationMatrix`) */
const writeQuaternion = (m: Float64Array) => {
  const m11 = m[0];
  const m21 = m[1];
  const m31 = m[2];
  const m12 = m[4];
  const m22 = m[5];
  const m32 = m[6];
  const m13 = m[8];
  const m23 = m[9];
  const m33 = m[10];
  const trace = m11 + m22 + m33;
  let x: number;
  let y: number;
  let z: number;
  let w: number;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    w = 0.25 / s;
    x = (m32 - m23) * s;
    y = (m13 - m31) * s;
    z = (m21 - m12) * s;
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    w = (m32 - m23) / s;
    x = 0.25 * s;
    y = (m12 + m21) / s;
    z = (m13 + m31) / s;
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    w = (m13 - m31) / s;
    x = (m12 + m21) / s;
    y = 0.25 * s;
    z = (m23 + m32) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    w = (m21 - m12) / s;
    x = (m13 + m31) / s;
    y = (m23 + m32) / s;
    z = 0.25 * s;
  }
  ikTarget[IK_TARGET.QX] = x;
  ikTarget[IK_TARGET.QY] = y;
  ikTarget[IK_TARGET.QZ] = z;
  ikTarget[IK_TARGET.QW] = w;
};

/** `world` (in the world, the visual's frame written; or with `isRig` in the rig's space already)
 * into `ikTarget` in the rig's space, and its place in the world into the slot at `o`; `world`
 * left as the rig's rotation, its columns normalized */
const writeRigFromWorld = (targets: Float64Array, o: number, isRig: boolean) => {
  const m = isRig ? visualFrame : visualInverse;
  const px = world[12];
  const py = world[13];
  const pz = world[14];
  const tx = m[0] * px + m[3] * py + m[6] * pz + m[9];
  const ty = m[1] * px + m[4] * py + m[7] * pz + m[10];
  const tz = m[2] * px + m[5] * py + m[8] * pz + m[11];
  ikTarget[IK_TARGET.X] = isRig ? px : tx;
  ikTarget[IK_TARGET.Y] = isRig ? py : ty;
  ikTarget[IK_TARGET.Z] = isRig ? pz : tz;
  targets[o + TARGET.READ_X] = isRig ? tx : px;
  targets[o + TARGET.READ_Y] = isRig ? ty : py;
  targets[o + TARGET.READ_Z] = isRig ? tz : pz;
  // The rotation: (the inverse's 3 × 3 ×) the target's, each column brought to unit length (the
  // frame's and the target's scales out)
  for (let c = 0; c < 3; c++) {
    const i = c * 4;
    const a = world[i];
    const b = world[i + 1];
    const d = world[i + 2];
    const x = isRig ? a : m[0] * a + m[3] * b + m[6] * d;
    const y = isRig ? b : m[1] * a + m[4] * b + m[7] * d;
    const z = isRig ? d : m[2] * a + m[5] * b + m[8] * d;
    const length = Math.sqrt(x * x + y * y + z * z);
    const k = length > 1e-12 ? 1 / length : 0;
    world[i] = x * k;
    world[i + 1] = y * k;
    world[i + 2] = z * k;
  }
  writeQuaternion(world);
};

/** An entity target's place into `world`: from its socket when it's attached to a bone (this
 * instance's from its pose: true, in the rig's space), else its Object3D's world matrix; null when
 * it isn't alive or has no Object3D */
const writeEntity = (
  ecs: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  entityId: number
) => {
  if (!ecs.isAlive(entityId)) return null;
  const socket = ecs.getComponent(entityId, ComponentType.BONE_SOCKET);
  if (socket) {
    const isOwn = socket.instanceId === instance.entityId;
    const other = isOwn ? data : ecs.getComponent(socket.instanceId, ComponentType.ANIMATION);
    if (!other) return null;
    if (isOwn) {
      writeOwnBone(data, socket.bone);
      ikTarget[IK_TARGET.BONE] = socket.bone;
    } else writeOtherBone(other, socket.bone);
    if (socket.offset) writeProduct(world, 0, socket.offset, 0);
    return isOwn;
  }
  const object = ecs.getComponent(entityId, ComponentType.OBJECT3D)?.value;
  if (!object) return null;
  object.updateWorldMatrix(true, false);
  const e = object.matrixWorld.elements;
  for (let i = 0; i < 16; i++) world[i] = e[i];
  return false;
};

/**
 * Reads an instance's target `t` (an index into its graph's `targets`) into `ikTarget`, in the
 * rig's space, with the bone of this instance it hangs from (-1 none), and where it was in the
 * world into its slot: false (`ikTarget` as it was) while it's unset or its entity or instance
 * isn't alive.
 * @internal
 */
export const readIkTarget = (
  ecs: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  t: number
) => {
  const { targets } = instance;
  const o = t * TARGET_FLOATS;
  const source = targets[o + TARGET.SOURCE];
  let isRig = false;
  if (source === TARGET_SOURCE.WORLD) {
    writeWorldFromSlot(targets, o);
  } else if (source === TARGET_SOURCE.ENTITY) {
    const read = writeEntity(ecs, data, instance, targets[o + TARGET.ENTITY]);
    if (read === null) return false;
    isRig = read;
    applyOffset(targets, o);
  } else if (source === TARGET_SOURCE.BONE) {
    const owner = targets[o + TARGET.ENTITY];
    if (owner < 0) {
      writeOwnBone(data, targets[o + TARGET.BONE]);
      ikTarget[IK_TARGET.BONE] = targets[o + TARGET.BONE];
      isRig = true;
    } else {
      const other = ecs.isAlive(owner) ? ecs.getComponent(owner, ComponentType.ANIMATION) : null;
      if (!other) return false;
      writeOtherBone(other, targets[o + TARGET.BONE]);
    }
    applyOffset(targets, o);
  } else return false;
  // Read from this instance's pose exactly when it's in the rig's space already
  if (!isRig) ikTarget[IK_TARGET.BONE] = -1;
  writeVisualFrame(data);
  writeRigFromWorld(targets, o, isRig);
  return true;
};
