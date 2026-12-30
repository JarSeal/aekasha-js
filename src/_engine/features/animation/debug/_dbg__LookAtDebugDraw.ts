// `LOOK_AT`'s debug draw (p403, p400 D15), which `drawModifierDebug` calls for its type: the chain
// from `SPINE_1` to the head, the `maxAngle` cone about the visual's forward at the head (a ring and
// four lines), the head's look (its look axis in this pose) and the eased direction it turns
// toward, the target (a cross) and the miss (from the head's look at the target's distance to it),
// and each eye's look as far as the target. Nothing allocates.
import type { AnimationData } from '../AnimationTypes';
import type { AnimGraphInstance, AnimModifierInstance } from '../graph/AnimGraphSeam';
import { LOOK_REST, LOOK_STATE } from '../graph/LookAt';
import { LOOK_BONE } from '../graph/PoseModifierCompile';
import type { ModifierDebugWriters } from './_dbg__ModifierDebugDraw';
import {
  DRAW_SIZE,
  bonePoint,
  drawScale,
  p,
  rigToSpace,
  segment,
  targetPoint,
  writeBones,
  writeCross,
  writeMiss,
  type ModifierDebugSpace,
} from './_dbg__ModifierDebugShapes';
import type { LineWriter } from '../../lines/LineWriter';

const { CROSS, RAY, AIM_RAY, ARC_SEGMENTS } = DRAW_SIZE;

/** The chain's bones from the spine up, then the head */
const chain = new Int16Array(5);
/** A direction in the rig's space: x, y, z */
const direction = new Float64Array(3);

/** A bone's look in this pose (its world rotation on its look axis, `rest` at `ro`) into
 * `direction`, normalized */
const writeBoneLook = (data: AnimationData, bone: number, rest: Float64Array, ro: number) => {
  const w = data.worldMatrices;
  const b = bone * 16;
  const x = rest[ro];
  const y = rest[ro + 1];
  const z = rest[ro + 2];
  const dx = w[b] * x + w[b + 4] * y + w[b + 8] * z;
  const dy = w[b + 1] * x + w[b + 5] * y + w[b + 9] * z;
  const dz = w[b + 2] * x + w[b + 6] * y + w[b + 10] * z;
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
  direction[0] = dx / length;
  direction[1] = dy / length;
  direction[2] = dz / length;
};

/** The point `length` (the drawing's space) from `p` at `o` along `direction` (the rig's space)
 * into `p` at `to` */
const writeAlong = (o: number, length: number, to: number) => {
  const k = length / drawScale[0];
  const m = rigToSpace;
  const x = direction[0];
  const y = direction[1];
  const z = direction[2];
  p[to] = p[o] + (m[0] * x + m[4] * y + m[8] * z) * k;
  p[to + 1] = p[o + 1] + (m[1] * x + m[5] * y + m[9] * z) * k;
  p[to + 2] = p[o + 2] + (m[2] * x + m[6] * y + m[10] * z) * k;
};

/** The cone `maxAngle` (radians) about the visual's forward (+z) from `p` at 0: a ring at `RAY`
 * / 2 and four lines out to it. Nothing at a half turn or more (no cone). */
const writeCone = (writer: LineWriter, maxAngle: number) => {
  if (!(maxAngle < Math.PI - 1e-3)) return;
  const s = Math.sin(maxAngle);
  const c = Math.cos(maxAngle);
  const count = ARC_SEGMENTS * 2;
  for (let i = 0; i <= count; i++) {
    const around = (2 * Math.PI * i) / count;
    direction[0] = s * Math.cos(around);
    direction[1] = s * Math.sin(around);
    direction[2] = c;
    writeAlong(0, RAY * 0.5, 9);
    if (i > 0) segment(writer, 6, 9);
    if (i % (count / 4) === 0 && i < count) segment(writer, 0, 9);
    p[6] = p[9];
    p[7] = p[10];
    p[8] = p[11];
  }
};

/** The distance between the points of `p` at `a` and `b` */
const distance = (a: number, b: number) => {
  const dx = p[b] - p[a];
  const dy = p[b + 1] - p[a + 1];
  const dz = p[b + 2] - p[a + 2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};

/**
 * Appends a `LOOK_AT`'s draw (the file comment) to the writers, in the drawing's space that
 * `setDrawSpace` set.
 * @internal
 */
export const drawLookAt = (
  writers: ModifierDebugWriters,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  space: ModifierDebugSpace
) => {
  const { bones } = modifier;
  const compiled = modifier.modifier;
  const state = modifier.state!;
  const rest = modifier.rest!;
  for (let i = 0; i < 4; i++) chain[i] = bones[LOOK_BONE.SPINE_1 + i];
  const head = bones[LOOK_BONE.HEAD];
  chain[4] = head;
  writeBones(writers.chain, data, chain);
  bonePoint(data, head, 0);
  writeCone(writers.limit, compiled.maxAngle);
  // The eased direction (the rig's space), while it has one
  if (state[LOOK_STATE.HAS_DIR] > 0) {
    direction[0] = state[LOOK_STATE.DIR_X];
    direction[1] = state[LOOK_STATE.DIR_Y];
    direction[2] = state[LOOK_STATE.DIR_Z];
    writeAlong(0, AIM_RAY, 9);
    segment(writers.pole, 0, 9);
  }
  writeBoneLook(data, head, rest, LOOK_REST.HEAD);
  writeAlong(0, AIM_RAY, 9);
  segment(writers.turn, 0, 9);
  const isRead = targetPoint(space, instance, compiled.target, 3);
  if (isRead) {
    writeCross(writers.target, 3, CROSS);
    // The miss at the target's distance: the head's look that far, to the target
    writeAlong(0, distance(0, 3), 6);
    writeMiss(writers.miss, 6, 3);
  }
  if (!compiled.hasEyes) return;
  for (let eye: number = LOOK_BONE.LEFT_EYE; eye <= LOOK_BONE.RIGHT_EYE; eye++) {
    const bone = bones[eye];
    if (bone < 0) continue;
    bonePoint(data, bone, 0);
    writeBoneLook(
      data,
      bone,
      rest,
      eye === LOOK_BONE.LEFT_EYE ? LOOK_REST.LEFT_EYE : LOOK_REST.RIGHT_EYE
    );
    // Each eye's own distance to the target, else a ray's
    writeAlong(0, isRead ? distance(0, 3) : AIM_RAY, 9);
    segment(writers.turn, 0, 9);
  }
};
