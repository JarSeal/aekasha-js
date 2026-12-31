// The `JIGGLE` pose modifier (p405 Phase 2): one bone on a damped spring from its pose, its origin
// and its tip the two points of `JiggleSpring.ts`' spring in the world.
// - The attach (`createJiggleParts`): the bone by role or name (`IkModifiers.ts`' `findBone`), its
//   tip (a point or a rig socket on it, `writeTip`; default `SpringChain.ts`' `writeDefaultTip`:
//   its first child's rest place, else its segment continued), the settings into its `solve`
//   (`JIGGLE_SOLVE`) and its empty state (`JIGGLE_STATE`). A bone without a tip turns nothing: with
//   `maxOffset` 0 too, nothing jiggles and the graph is refused.
// Nothing allocates a frame; no double crosses a call.
import type { AnimationRig } from '../AnimationTypes';
import {
  JIGGLE_SOLVE,
  JIGGLE_SOLVE_FLOATS,
  JIGGLE_STATE_FLOATS,
  writeJiggleSolve,
} from '../JiggleSpring';
import type { BoneRoleMap } from './AnimGraphTypes';
import { findBone, writeTip, type IkRigData } from './IkModifiers';
import type { CompiledAnimModifier } from './PoseModifierCompile';
import { writeDefaultTip } from './SpringChain';

/**
 * What a `JIGGLE`'s attach makes, or why it can't.
 * @internal
 */
export type JiggleParts = {
  /** Its bone, alone. */
  readonly bones: Int16Array;
  readonly solve: Float64Array;
  readonly state: Float64Array;
};

/**
 * A `JIGGLE`'s bone, its settings (its `solve`, `JIGGLE_SOLVE`) and its empty state, or why the
 * rig can't take it: a bone or the tip's socket it lacks, a bone with no tip and no offset.
 * @internal
 */
export const createJiggleParts = (
  rig: AnimationRig,
  roles: BoneRoleMap | undefined,
  compiled: CompiledAnimModifier,
  data: IkRigData
): JiggleParts | string => {
  const bone = findBone(rig, roles, compiled.boneNames[0]);
  if (typeof bone === 'string') return bone;
  const jiggle = compiled.jiggle!;
  const solve = new Float64Array(JIGGLE_SOLVE_FLOATS);
  writeJiggleSolve(jiggle, solve);
  const hasTip = compiled.tipSocket !== null || compiled.tip.some((value) => value !== 0);
  if (hasTip) {
    const problem = writeTip(
      rig,
      roles,
      compiled,
      data,
      bone,
      'its bone',
      solve,
      JIGGLE_SOLVE.TIP_X
    );
    if (problem) return problem;
  } else if (!writeDefaultTip(rig, bone, solve, JIGGLE_SOLVE.TIP_X) && !(jiggle.maxOffset > 0)) {
    return `its bone "${rig.names[bone]}" has no child and no length of its own, and no maxOffset: give it a tip`;
  }
  return { bones: Int16Array.of(bone), solve, state: new Float64Array(JIGGLE_STATE_FLOATS) };
};
