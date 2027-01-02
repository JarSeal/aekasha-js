// A clip's pose at a time (p384 G3, moved out of the graph's additive references by p406 Phase 3):
// the additive layers' references, the feet's predicted landings and a ragdoll's start from a clip
// sample through it. Import-free but for the evaluator's binding and the blend.
import { getBoundClip } from './AnimationEvaluate';
import { PLAYBACK } from './AnimationPlayer';
import type { AnimationData, ClipPlayback } from './AnimationTypes';
import {
  accumulateClip,
  createPoseAccumulator,
  POSE_INPUT,
  resetPoseAccumulator,
  resolvePose,
} from './PoseBlend';

const acc = createPoseAccumulator();

/**
 * A clip's pose at a time (clamped to the clip), into `out` (made when null).
 * @internal
 */
export const sampleClipPose = (
  data: AnimationData,
  playback: ClipPlayback,
  time: number,
  out: Float32Array | null
) => {
  const bound = getBoundClip(playback, data);
  const duration = playback.values[PLAYBACK.DURATION];
  resetPoseAccumulator(acc, data.rig);
  acc.input[POSE_INPUT.TIME] = bound.start + Math.min(Math.max(time, 0), duration);
  acc.input[POSE_INPUT.WEIGHT] = 1;
  acc.input[POSE_INPUT.IN_PLACE] = playback.inPlace ? 1 : 0;
  accumulateClip(acc, bound);
  const pose = out ?? new Float32Array(data.rig.restTRS.length);
  resolvePose(acc, pose, new Float32Array(data.rig.restWeights.length));
  return pose;
};
