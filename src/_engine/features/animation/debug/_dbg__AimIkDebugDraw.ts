// `AIM_IK`'s debug draw (p403 Phase 2, p400 D15), which `drawModifierDebug` calls for its type: the
// spine it turns, the barrel as the frame left it (from its muzzle, as far as the aim point, else a
// ray), its direction before the turn (what the coarse aim left), the aim point (a cross) and the
// miss (from the barrel's line at the point's distance to it). The barrel is the modifier's `state`
// (`AIM_STATE`, the rig's space): nothing when it wasn't read (unset, holstered, at weight 0).
// Nothing allocates.
import type { LineWriter } from '../../lines/LineWriter';
import type { AnimationData } from '../AnimationTypes';
import { AIM_STATE } from '../graph/AimIk';
import type { AnimGraphInstance, AnimModifierInstance } from '../graph/AnimGraphSeam';
import type { ModifierDebugWriters } from './_dbg__ModifierDebugDraw';
import {
  DRAW_SIZE,
  drawScale,
  p,
  rigToSpace,
  segment,
  targetPoint,
  transform,
  writeBones,
  writeCross,
  writeMiss,
  type ModifierDebugSpace,
} from './_dbg__ModifierDebugShapes';

const { CROSS, AIM_RAY } = DRAW_SIZE;

/** The point `length` (the drawing's space) from `p` at 0 along the state's direction at `d` (the
 * rig's space) into `p` at `to` */
const writeAlong = (state: Float64Array, d: number, length: number, to: number) => {
  const k = length / drawScale[0];
  const m = rigToSpace;
  const x = state[d];
  const y = state[d + 1];
  const z = state[d + 2];
  p[to] = p[0] + (m[0] * x + m[4] * y + m[8] * z) * k;
  p[to + 1] = p[1] + (m[1] * x + m[5] * y + m[9] * z) * k;
  p[to + 2] = p[2] + (m[2] * x + m[6] * y + m[10] * z) * k;
};

/** A ray from `p` at 0 along the state's direction at `d`, `length` long, to `p` at `to` */
const writeRay = (
  writer: LineWriter,
  state: Float64Array,
  d: number,
  length: number,
  to: number
) => {
  writeAlong(state, d, length, to);
  segment(writer, 0, to);
};

/**
 * Appends an `AIM_IK`'s draw (the file comment) to the writers, in the drawing's space that
 * `setDrawSpace` set.
 * @internal
 */
export const drawAimIk = (
  writers: ModifierDebugWriters,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  space: ModifierDebugSpace
) => {
  const state = modifier.state!;
  writeBones(writers.chain, data, modifier.bones);
  if (!(state[AIM_STATE.HAS_BARREL] > 0)) return;
  transform(
    rigToSpace,
    state[AIM_STATE.MUZZLE_X],
    state[AIM_STATE.MUZZLE_Y],
    state[AIM_STATE.MUZZLE_Z],
    0
  );
  const isRead = targetPoint(space, instance, modifier.modifier.target, 3);
  let length: number = AIM_RAY;
  if (isRead) {
    const dx = p[3] - p[0];
    const dy = p[4] - p[1];
    const dz = p[5] - p[2];
    length = Math.sqrt(dx * dx + dy * dy + dz * dz);
    writeCross(writers.target, 3, CROSS);
  }
  // Before the turn, then the barrel now and its miss at the point's distance
  writeRay(writers.pole, state, AIM_STATE.START_X, length, 9);
  writeRay(writers.turn, state, AIM_STATE.DIR_X, length, 6);
  if (isRead) writeMiss(writers.miss, 6, 3);
};
