// The pose modifiers' debug draw's shared parts (p403, split out of `_dbg__ModifierDebugDraw.ts`):
// the drawing's space (`setDrawSpace`: the rig's space into the drawing's, and its scale), the point
// scratch `p` the shapes write into and read from, the shapes (a bone's point, crosses, the bones'
// segments, rays and arcs on the visual's ground, a target's place, a miss, a frame's axes) and the
// sizes. Each modifier type's draw is in `_dbg__ModifierDebugDraw.ts` or a module of its own
// (`_dbg__LookAtDebugDraw.ts`); a two-bone limb's pole is here, `TWO_BONE_IK`'s and `HAND_IK`'s.
// Nothing allocates.
import type { LineWriter } from '../../lines/LineWriter';
import type { AnimationData } from '../AnimationTypes';
import {
  TARGET,
  TARGET_FLOATS,
  TARGET_SOURCE,
  type AnimGraphInstance,
  type AnimModifierInstance,
} from '../graph/AnimGraphSeam';
import { TWO_BONE_POLE } from '../graph/PoseIK';

/**
 * Where the draw puts what it draws: the rig's space into the world (the skin frame's world
 * matrix), and the world into the drawing's space (the identity for the scene's world). Both 4 × 4
 * column-major affine.
 * @internal
 */
export type ModifierDebugSpace = {
  rigToWorld: ArrayLike<number>;
  worldToSpace: ArrayLike<number>;
};

/**
 * The draw's sizes, in metres in the world: a target's cross, a held lock's, a ray, an aim's ray, a
 * floor square's half side, a frame's axis, a pole's arrow, the least miss drawn (in the drawing's
 * space), a joint limit's size against its bone's length and the least one, and an arc's segments
 * a half turn.
 * @internal
 */
export const DRAW_SIZE = {
  CROSS: 0.05,
  HELD_CROSS: 0.08,
  RAY: 0.5,
  AIM_RAY: 0.6,
  FLOOR_HALF: 0.12,
  FRAME_AXIS: 0.12,
  POLE_ARROW: 0.3,
  MIN_MISS: 1e-3,
  LIMIT_SHARE: 0.6,
  MIN_LIMIT: 0.03,
  ARC_SEGMENTS: 24,
} as const;
const { FRAME_AXIS, MIN_MISS, ARC_SEGMENTS, CROSS, POLE_ARROW } = DRAW_SIZE;

/**
 * The rig's space into the drawing's: `worldToSpace` × `rigToWorld` (`setDrawSpace`).
 * @internal
 */
export const rigToSpace = new Float64Array(16);
/**
 * The rig's space's scale in the drawing's (its first column's length) at 0: a length in metres
 * over it is the rig's.
 * @internal
 */
export const drawScale = new Float64Array([1]);
/**
 * Points in the drawing's space: `a` and `b` at 0 and 3, more after.
 * @internal
 */
export const p = new Float64Array(12);

/**
 * a × b into out (4 × 4, column-major)
 * @internal
 */
export const multiply = (a: ArrayLike<number>, b: ArrayLike<number>, out: Float64Array) => {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r] * b[c * 4] +
        a[4 + r] * b[c * 4 + 1] +
        a[8 + r] * b[c * 4 + 2] +
        a[12 + r] * b[c * 4 + 3];
    }
  }
};

/**
 * A point through a matrix into `p` at `o`
 * @internal
 */
export const transform = (m: ArrayLike<number>, x: number, y: number, z: number, o: number) => {
  p[o] = m[0] * x + m[4] * y + m[8] * z + m[12];
  p[o + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  p[o + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
};

/**
 * A bone's origin (the rig's space) in the drawing's space, into `p` at `o`
 * @internal
 */
export const bonePoint = (data: AnimationData, bone: number, o: number) => {
  const w = data.worldMatrices;
  const b = bone * 16;
  transform(rigToSpace, w[b + 12], w[b + 13], w[b + 14], o);
};

/**
 * A segment between the points of `p` at `a` and `b`
 * @internal
 */
export const segment = (writer: LineWriter, a: number, b: number) =>
  writer.segment(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2]);

/**
 * A cross of three segments `half` each way about `p` at `o`
 * @internal
 */
export const writeCross = (writer: LineWriter, o: number, half: number) => {
  const x = p[o];
  const y = p[o + 1];
  const z = p[o + 2];
  writer.segment(x - half, y, z, x + half, y, z);
  writer.segment(x, y - half, z, x, y + half, z);
  writer.segment(x, y, z - half, x, y, z + half);
};

/**
 * Segments between the bones in order, a -1 one skipped
 * @internal
 */
export const writeBones = (writer: LineWriter, data: AnimationData, bones: ArrayLike<number>) => {
  let last = -1;
  for (let i = 0; i < bones.length; i++) {
    if (bones[i] < 0) continue;
    bonePoint(data, bones[i], 3);
    if (last >= 0) segment(writer, 0, 3);
    p[0] = p[3];
    p[1] = p[4];
    p[2] = p[5];
    last = bones[i];
  }
};

/**
 * The legs of a leg modifier (`bones`: the hips, then each side's upper leg, lower leg and foot):
 * from the hips down each one
 * @internal
 */
export const writeLegs = (writer: LineWriter, data: AnimationData, bones: Int16Array) => {
  for (let side = 0; side < 2; side++) {
    bonePoint(data, bones[0], 0);
    for (let i = 1; i <= 3; i++) {
      bonePoint(data, bones[side * 3 + i], 3);
      segment(writer, 0, 3);
      p[0] = p[3];
      p[1] = p[4];
      p[2] = p[5];
    }
  }
};

/**
 * A ray on the visual's ground plane from `p` at `o`, `angle` from its facing (+z, positive left),
 * `length` metres
 * @internal
 */
export const writeYawRay = (writer: LineWriter, o: number, angle: number, length: number) => {
  const k = length / drawScale[0];
  const x = Math.sin(angle) * k;
  const z = Math.cos(angle) * k;
  const m = rigToSpace;
  writer.segment(
    p[o],
    p[o + 1],
    p[o + 2],
    p[o] + m[0] * x + m[8] * z,
    p[o + 1] + m[1] * x + m[9] * z,
    p[o + 2] + m[2] * x + m[10] * z
  );
};

/**
 * An arc on the visual's ground plane about `p` at `o`, from the facing turned by `from` to `to`
 * (radians, positive left), `radius` metres
 * @internal
 */
export const writeYawArc = (
  writer: LineWriter,
  o: number,
  from: number,
  to: number,
  radius: number
) => {
  const count = Math.max(2, Math.ceil((ARC_SEGMENTS * Math.abs(to - from)) / Math.PI));
  const k = radius / drawScale[0];
  const m = rigToSpace;
  for (let i = 0; i <= count; i++) {
    const angle = from + ((to - from) * i) / count;
    const x = Math.sin(angle) * k;
    const z = Math.cos(angle) * k;
    p[9] = p[o] + m[0] * x + m[8] * z;
    p[10] = p[o + 1] + m[1] * x + m[9] * z;
    p[11] = p[o + 2] + m[2] * x + m[10] * z;
    if (i > 0) segment(writer, 6, 9);
    p[6] = p[9];
    p[7] = p[10];
    p[8] = p[11];
  }
};

/**
 * A target's place in the drawing's space into `p` at `o`: false while unset or not read yet
 * @internal
 */
export const targetPoint = (
  space: ModifierDebugSpace,
  instance: AnimGraphInstance,
  t: number,
  o: number
) => {
  if (t < 0) return false;
  const s = t * TARGET_FLOATS;
  const { targets } = instance;
  if (targets[s + TARGET.SOURCE] === TARGET_SOURCE.NONE) return false;
  const x = targets[s + TARGET.READ_X];
  if (Number.isNaN(x)) return false;
  transform(space.worldToSpace, x, targets[s + TARGET.READ_Y], targets[s + TARGET.READ_Z], o);
  return true;
};

/**
 * A two-bone limb's pole (`TWO_BONE_IK`'s, `HAND_IK`'s): a point's cross and a line to it from the
 * middle joint (the modifier's second bone), or a direction's arrow from it; nothing without one.
 * Leaves the middle joint in `p` at 0.
 * @internal
 */
export const writeTwoBonePole = (
  writer: LineWriter,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  space: ModifierDebugSpace
) => {
  const compiled = modifier.modifier;
  bonePoint(data, modifier.bones[1], 0);
  if (compiled.poleKind === TWO_BONE_POLE.POINT) {
    if (targetPoint(space, instance, compiled.poleTarget, 3)) {
      writeCross(writer, 3, CROSS);
      segment(writer, 0, 3);
    }
  } else if (compiled.poleKind === TWO_BONE_POLE.DIRECTION) {
    const [x, y, z] = compiled.poleDirection;
    const length = Math.sqrt(x * x + y * y + z * z);
    const k = POLE_ARROW / drawScale[0] / length;
    const m = rigToSpace;
    p[3] = p[0] + (m[0] * x + m[4] * y + m[8] * z) * k;
    p[4] = p[1] + (m[1] * x + m[5] * y + m[9] * z) * k;
    p[5] = p[2] + (m[2] * x + m[6] * y + m[10] * z) * k;
    segment(writer, 0, 3);
    writeCross(writer, 3, CROSS * 0.4);
  }
};

/**
 * The miss from `p` at `a` to the target at `b`, when it's more than `MIN_MISS`
 * @internal
 */
export const writeMiss = (writer: LineWriter, a: number, b: number) => {
  const dx = p[b] - p[a];
  const dy = p[b + 1] - p[a + 1];
  const dz = p[b + 2] - p[a + 2];
  if (dx * dx + dy * dy + dz * dz > MIN_MISS * MIN_MISS) segment(writer, a, b);
};

/**
 * A rotation in the rig's space (a quaternion in `q` at `o`) as three axes from `p` at 3
 * @internal
 */
export const writeFrameAxes = (writer: LineWriter, q: Float64Array, o: number) => {
  const x = q[o];
  const y = q[o + 1];
  const z = q[o + 2];
  const w = q[o + 3];
  const k = FRAME_AXIS / drawScale[0];
  const m = rigToSpace;
  for (let c = 0; c < 3; c++) {
    // The rotation's column c
    const ax =
      c === 0 ? 1 - 2 * (y * y + z * z) : c === 1 ? 2 * (x * y - w * z) : 2 * (x * z + w * y);
    const ay =
      c === 0 ? 2 * (x * y + w * z) : c === 1 ? 1 - 2 * (x * x + z * z) : 2 * (y * z - w * x);
    const az =
      c === 0 ? 2 * (x * z - w * y) : c === 1 ? 2 * (y * z + w * x) : 1 - 2 * (x * x + y * y);
    writer.segment(
      p[3],
      p[4],
      p[5],
      p[3] + (m[0] * ax + m[4] * ay + m[8] * az) * k,
      p[4] + (m[1] * ax + m[5] * ay + m[9] * az) * k,
      p[5] + (m[2] * ax + m[6] * ay + m[10] * az) * k
    );
  }
};

/**
 * Sets the drawing's space for the next draws: `rigToSpace` and `drawScale` from `space`.
 * @internal
 */
export const setDrawSpace = (space: ModifierDebugSpace) => {
  multiply(space.worldToSpace, space.rigToWorld, rigToSpace);
  // A length k in the rig's space is k × the scale in the drawing's: the draw's sizes (metres)
  // divided by it are the rig's
  drawScale[0] = Math.sqrt(rigToSpace[0] ** 2 + rigToSpace[1] ** 2 + rigToSpace[2] ** 2) || 1;
};
