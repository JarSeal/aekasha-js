// The IK targets read in the modifier stage (p401 D3): a target's slot (`AnimGraphInstance.targets`,
// `TARGET`'s, written by `setAnimationTarget`) as a place in the rig's space, the space the
// modifiers' mesh is in, into `ikTarget`. A world target is taken through the visual's frame (the
// root's world matrix × the presentation: `FootModifiers.ts`' `writeVisualFrame`), so it holds
// while the body moves, the root turns or the drift turns the visual. Each read also writes where
// the target was, in the world, into its slot (`getAnimationTarget`'s). Nothing allocates, and no
// double crosses a call (the place through `ikTarget`, the matrices through module arrays).
import type { AnimationData } from '../AnimationTypes';
import { TARGET, TARGET_FLOATS, TARGET_SOURCE, type AnimGraphInstance } from './AnimGraphSeam';
import { visualInverse, writeVisualFrame } from './FootModifiers';

/**
 * `ikTarget`'s slots: the target's position and rotation in the rig's space (the rotation the
 * identity for a target without one).
 * @internal
 */
export const IK_TARGET = { X: 0, Y: 1, Z: 2, QX: 3, QY: 4, QZ: 5, QW: 6 } as const;

/**
 * The last target read (`readIkTarget`), in the rig's space.
 * @internal
 */
export const ikTarget = new Float64Array(7);

/** The target's transform in the world, a 4 × 4 column-major */
const world = new Float64Array(16);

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

/** `world` (the visual's frame written) taken into the rig's space, into `ikTarget`; `world` left
 * as the rig's transform, its columns normalized */
const writeRigFromWorld = () => {
  const inv = visualInverse;
  const px = world[12];
  const py = world[13];
  const pz = world[14];
  ikTarget[IK_TARGET.X] = inv[0] * px + inv[3] * py + inv[6] * pz + inv[9];
  ikTarget[IK_TARGET.Y] = inv[1] * px + inv[4] * py + inv[7] * pz + inv[10];
  ikTarget[IK_TARGET.Z] = inv[2] * px + inv[5] * py + inv[8] * pz + inv[11];
  // The rotation: the inverse's 3 × 3 × the target's, each column brought to unit length (the
  // frame's and the target's scales out)
  for (let c = 0; c < 3; c++) {
    const o = c * 4;
    const a = world[o];
    const b = world[o + 1];
    const d = world[o + 2];
    const x = inv[0] * a + inv[3] * b + inv[6] * d;
    const y = inv[1] * a + inv[4] * b + inv[7] * d;
    const z = inv[2] * a + inv[5] * b + inv[8] * d;
    const length = Math.sqrt(x * x + y * y + z * z);
    const k = length > 1e-12 ? 1 / length : 0;
    world[o] = x * k;
    world[o + 1] = y * k;
    world[o + 2] = z * k;
  }
  writeQuaternion(world);
};

/**
 * Reads an instance's target `t` (an index into its graph's `targets`) into `ikTarget`, in the
 * rig's space, and where it was in the world into its slot: false (`ikTarget` as it was) while
 * it's unset.
 * @internal
 */
export const readIkTarget = (data: AnimationData, instance: AnimGraphInstance, t: number) => {
  const { targets } = instance;
  const o = t * TARGET_FLOATS;
  const source = targets[o + TARGET.SOURCE];
  if (source === TARGET_SOURCE.WORLD) {
    writeWorldFromSlot(targets, o);
  } else return false;
  targets[o + TARGET.READ_X] = world[12];
  targets[o + TARGET.READ_Y] = world[13];
  targets[o + TARGET.READ_Z] = world[14];
  writeVisualFrame(data);
  writeRigFromWorld();
  return true;
};
