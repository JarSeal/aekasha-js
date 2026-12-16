// The additive layers' reference poses (p384 G3; per AnimState, p386 U27): what a layer's or an
// AnimState's difference is taken from, each a clip's pose at a time, sampled once at the attach
// and again when a clip set changes its slot. A layer's and an AnimState's `{ slot, time }` are
// kept by the layer instance; a `START` or `END`, the AnimState's own clip's first or last frame,
// by the clip's playback, so each of a slot's variants has its own.
import { getBoundClip } from '../AnimationEvaluate';
import { PLAYBACK } from '../AnimationPlayer';
import type { AnimationData, ClipPlayback } from '../AnimationTypes';
import {
  accumulateClip,
  createPoseAccumulator,
  POSE_INPUT,
  resetPoseAccumulator,
  resolvePose,
} from '../PoseBlend';
import { ANIM_REFERENCE, type CompiledAnimLayer } from './AnimGraphCompile';
import { getSlotPlaybacks, type PlaybackBuild, type ResolvedSlot } from './ClipSets';

const acc = createPoseAccumulator();

/**
 * A clip's pose at a time (clamped to the clip), into `out` (made when null).
 * @internal
 */
export const sampleReferencePose = (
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

/** A reference clip's playback at a place of the instance, from the slot's first variant */
const getPlayback = (build: PlaybackBuild, place: string, slot: ResolvedSlot) =>
  getSlotPlaybacks(build, place, slot.slice(0, 1), 'ONCE', null)[0] as ClipPlayback | undefined;

/**
 * An additive layer's reference clip's playback.
 * @internal
 */
export const getReferencePlayback = (
  build: PlaybackBuild,
  slots: readonly ResolvedSlot[],
  layer: CompiledAnimLayer,
  l: number
) => getPlayback(build, `${l}/reference`, slots[layer.referenceSlot]);

/**
 * Per AnimState of a layer, its `{ slot, time }` reference's clip's playback (undefined without
 * one).
 * @internal
 */
export const getStateReferencePlaybacks = (
  build: PlaybackBuild,
  slots: readonly ResolvedSlot[],
  layer: CompiledAnimLayer,
  l: number
) =>
  layer.states.map((state, s) =>
    state.reference === ANIM_REFERENCE.SLOT
      ? getPlayback(build, `${l}/${s}/reference`, slots[state.referenceSlot])
      : undefined
  );

/**
 * Samples the references of a layer's AnimStates that name their own: a `{ slot, time }`'s into
 * the returned list (in place into `previous`'s, the instance's), a `START`'s or `END`'s onto each of
 * its clip's variants' playbacks without one yet. Null for a layer whose AnimStates take its own.
 * @internal
 */
export const sampleStateReferences = (
  data: AnimationData,
  layer: CompiledAnimLayer,
  variants: readonly (readonly (readonly ClipPlayback[])[])[],
  references: readonly (ClipPlayback | undefined)[],
  previous: readonly (Float32Array | null)[] | null
) => {
  if (!layer.hasRebase) return null;
  return layer.states.map((state, s) => {
    if (state.reference === ANIM_REFERENCE.REST) return data.rig.restTRS;
    if (state.reference === ANIM_REFERENCE.SLOT) {
      const playback = references[s];
      return playback
        ? sampleReferencePose(data, playback, state.referenceTime, previous?.[s] ?? null)
        : null;
    }
    if (state.reference !== ANIM_REFERENCE.LAYER) {
      for (const playback of variants[s][0]) {
        const isEnd = state.reference === ANIM_REFERENCE.END;
        const time = isEnd ? playback.values[PLAYBACK.DURATION] : 0;
        playback.reference ??= sampleReferencePose(data, playback, time, null);
      }
    }
    return null;
  });
};
