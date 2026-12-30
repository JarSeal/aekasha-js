// The Animation section's lines for the IK modifiers (split out of `_dbg__AnimationSectionView.ts`,
// p404): `TWO_BONE_IK` and `CHAIN_IK` (p401), `LOOK_AT` and `AIM_IK` (p403), `HAND_IK` (p404), each
// from the view's last read. `formatModifier` calls them by type. No DOM.
import {
  ANIM_MODIFIER,
  MODIFIER_VALUE,
  MODIFIER_VALUE_COUNT,
  TARGET,
  TARGET_FLOATS,
  TARGET_SOURCE,
} from '../graph/AnimGraphSeam';
import { HAND_WALL } from '../graph/HandIk';
import { LOOK_BEHIND } from '../graph/PoseModifierCompile';
import type { AnimationView } from './_dbg__AnimationSectionView';

/**
 * What an IK modifier did in the last frame read: "weight 0.80 · miss 1.2 cm · 7 iterations" (its
 * applied weight, × its layer's; the solve's miss in the rig's units as centimetres, before the
 * weight's blend; a chain's iterations), "its target reach is unset", or "skipped (weight 0)".
 * @internal
 */
export const formatIkModifier = (view: AnimationView, m: number) => {
  const { modifier } = view.graph!.modifiers[m];
  const target = view.graph!.graph.targets[modifier.target];
  if (view.targets[modifier.target * TARGET_FLOATS + TARGET.SOURCE] === TARGET_SOURCE.NONE) {
    return `its target ${target?.name ?? modifier.target} is unset`;
  }
  const o = m * MODIFIER_VALUE_COUNT;
  const values = view.modifierValues;
  const weight = values[o + MODIFIER_VALUE.WEIGHT];
  if (!(weight > 0)) return 'skipped (weight 0)';
  const miss = values[o + MODIFIER_VALUE.IK_MISS];
  const missText = Number.isNaN(miss) ? 'no miss read' : `miss ${(miss * 100).toFixed(1)} cm`;
  const iterations =
    modifier.type === ANIM_MODIFIER.CHAIN_IK
      ? ` · ${values[o + MODIFIER_VALUE.IK_ITERATIONS]} iteration${values[o + MODIFIER_VALUE.IK_ITERATIONS] === 1 ? '' : 's'}`
      : '';
  return `weight ${weight.toFixed(2)} · ${missText}${iterations}`;
};

// p403 Phase 1
/** Radians as degrees: "12.5°" */
const formatDegrees = (radians: number) => `${((radians * 180) / Math.PI).toFixed(1)}°`;

/**
 * What a `LOOK_AT` did in the last frame read: "weight 0.80 · ease 0.80 · target 45.0° off forward
 * · head misses 2.0° · eyes 0.0°" (its applied weight, × its layer's and its ease; the target's
 * angle from the visual's forward; the head's look from the point after its turn, and the eyes'
 * when it has them), with ", held at the edge" past `maxAngle` with `HOLD`, "target unset, easing
 * out" while it eases out without one; at weight 0 "its target look is unset", "let go: target
 * 150.0° off forward, past 100.0°" (`RELEASE`), or "skipped (weight 0)".
 * @internal
 */
export const formatLookAt = (view: AnimationView, m: number) => {
  const { modifier } = view.graph!.modifiers[m];
  const isUnset =
    view.targets[modifier.target * TARGET_FLOATS + TARGET.SOURCE] === TARGET_SOURCE.NONE;
  const o = m * MODIFIER_VALUE_COUNT;
  const values = view.modifierValues;
  const weight = values[o + MODIFIER_VALUE.WEIGHT];
  const angle = values[o + MODIFIER_VALUE.LOOK_ANGLE];
  const isPast = angle > modifier.maxAngle;
  if (!(weight > 0)) {
    if (isUnset) {
      const target = view.graph!.graph.targets[modifier.target];
      return `its target ${target?.name ?? modifier.target} is unset`;
    }
    if (isPast && modifier.behind === LOOK_BEHIND.RELEASE) {
      return `let go: target ${formatDegrees(angle)} off forward, past ${formatDegrees(modifier.maxAngle)}`;
    }
    return 'skipped (weight 0)';
  }
  const head = `weight ${weight.toFixed(2)} · ease ${values[o + MODIFIER_VALUE.LOOK_EASE].toFixed(2)}`;
  if (isUnset || Number.isNaN(angle)) return `${head} · target unset, easing out`;
  const edge = isPast ? ', held at the edge' : '';
  const miss = values[o + MODIFIER_VALUE.LOOK_MISS];
  const eyes = values[o + MODIFIER_VALUE.LOOK_EYE_MISS];
  const eyesText = Number.isNaN(eyes) ? '' : ` · eyes ${formatDegrees(eyes)}`;
  return `${head} · target ${formatDegrees(angle)} off forward${edge} · head misses ${formatDegrees(miss)}${eyesText}`;
};

// p403 Phase 2
/** A yaw and a pitch as "2.9° left, 1.8° up" (one that rounds to 0.0° left or up) */
const formatYawPitch = (yaw: number, pitch: number) => {
  const side = (radians: number, negative: string, positive: string) =>
    (radians * 180) / Math.PI <= -0.05 ? negative : positive;
  return `${formatDegrees(Math.abs(yaw))} ${side(yaw, 'right', 'left')}, ${formatDegrees(Math.abs(pitch))} ${side(pitch, 'down', 'up')}`;
};

/**
 * What an `AIM_IK` did in the last frame read: "weight 1.00 · barrel 3.4° off (2.9° left, 1.8° up)
 * · turned 3.4° · misses 0.0°" (its applied weight; the barrel's error before it, and its yaw and
 * pitch toward the point; the correction; the miss after, before the weight's blend), with ", at
 * the max" when the correction is held at `maxCorrection`; at weight 0 "its target aim is unset",
 * "its barrel barrel is unset", "its layer aim is out", "its barrel isn't on a bone its spine
 * turns (a holster, a world place, a free entity)", or "skipped (weight 0)".
 * @internal
 */
export const formatAimIk = (view: AnimationView, m: number) => {
  const { modifier } = view.graph!.modifiers[m];
  const { targets } = view.graph!.graph;
  const isUnset = (t: number) =>
    view.targets[t * TARGET_FLOATS + TARGET.SOURCE] === TARGET_SOURCE.NONE;
  const o = m * MODIFIER_VALUE_COUNT;
  const values = view.modifierValues;
  const weight = values[o + MODIFIER_VALUE.WEIGHT];
  const error = values[o + MODIFIER_VALUE.AIM_ERROR];
  if (!(weight > 0)) {
    // Skipped before its run (its own weight 0): its values zeroed, not NaN
    if (!Number.isNaN(error)) return 'skipped (weight 0)';
    if (isUnset(modifier.target)) return `its target ${targets[modifier.target]?.name} is unset`;
    if (isUnset(modifier.barrelTarget)) {
      return `its barrel ${targets[modifier.barrelTarget]?.name} is unset`;
    }
    const layer = view.layers[modifier.layer];
    if (layer && !(layer.layerWeight > 0)) return `its layer ${layer.layer.name} is out`;
    return "its barrel isn't on a bone its spine turns (a holster, a world place, a free entity)";
  }
  const head = `weight ${weight.toFixed(2)}`;
  if (Number.isNaN(error)) return head;
  const yawPitch = formatYawPitch(
    values[o + MODIFIER_VALUE.AIM_ERROR_YAW],
    values[o + MODIFIER_VALUE.AIM_ERROR_PITCH]
  );
  const correction = values[o + MODIFIER_VALUE.AIM_CORRECTION];
  const miss = values[o + MODIFIER_VALUE.AIM_MISS];
  const isAtMax = miss > 1e-4 && correction >= modifier.maxAngle - 1e-4;
  return `${head} · barrel ${formatDegrees(error)} off (${yawPitch}) · turned ${formatDegrees(correction)}${isAtMax ? ', at the max' : ''} · misses ${formatDegrees(miss)}`;
};

// p404 Phase 1
/**
 * What a `HAND_IK` did in the last frame read: "weight 0.80 · share 0.80 · gap 12.3 cm · miss 0.0
 * cm" (its applied weight, × its layer's and its share; the share of its AnimStates and curve when
 * it has either; how far the pose's tip was from the target; the solve's miss before the weight's
 * blend); at weight 0 "its target grip is unset", "its layer upper is out", "out of
 * its AnimStates", "its curve reach is at 0" (its AnimStates', with both), or "skipped (weight 0)".
 * @internal
 */
export const formatHandIk = (view: AnimationView, m: number) => {
  const { modifier, off } = view.graph!.modifiers[m];
  if (off !== undefined) return `off: ${off.replace(/: it's off$/, '')}`;
  const o = m * MODIFIER_VALUE_COUNT;
  const values = view.modifierValues;
  const weight = values[o + MODIFIER_VALUE.WEIGHT];
  const share = values[o + MODIFIER_VALUE.HAND_SHARE];
  const hasShare = modifier.stateMask !== null || modifier.curve >= 0;
  const wall = modifier.wall ? describeWall(values, o) : '';
  if (!(weight > 0)) {
    // Skipped before its run (its own weight 0): its values zeroed, not NaN
    if (!Number.isNaN(values[o + MODIFIER_VALUE.HAND_GAP])) return 'skipped (weight 0)';
    if (
      !modifier.wall &&
      view.targets[modifier.target * TARGET_FLOATS + TARGET.SOURCE] === TARGET_SOURCE.NONE
    ) {
      return `its target ${view.graph!.graph.targets[modifier.target]?.name} is unset`;
    }
    const layer = view.layers[modifier.layer];
    if (layer && !(layer.layerWeight > 0)) return `its layer ${layer.layer.name} is out`;
    if (hasShare && !(share > 0)) {
      return modifier.curve < 0
        ? 'out of its AnimStates'
        : `its curve ${view.graph!.graph.ikCurves[modifier.curve]} is at 0`;
    }
    if (wall) return wall;
    return 'skipped (weight 0)';
  }
  const shareText = hasShare ? ` · share ${share.toFixed(2)}` : '';
  const gap = values[o + MODIFIER_VALUE.HAND_GAP];
  const miss = values[o + MODIFIER_VALUE.IK_MISS];
  const missText = Number.isNaN(miss) ? 'no miss read' : `miss ${(miss * 100).toFixed(1)} cm`;
  const wallText = wall ? ` · ${wall}` : '';
  return `weight ${weight.toFixed(2)}${shareText}${wallText} · gap ${(gap * 100).toFixed(1)} cm · ${missText}`;
};

// p404 Phase 4
/** A wall hand's place against its wall, from its values (`HAND_WALL`, `HAND_REACH`) */
const describeWall = (values: Float64Array, o: number) => {
  const reach = values[o + MODIFIER_VALUE.HAND_REACH];
  const reachText = Number.isNaN(reach) ? '' : ` (${reach.toFixed(2)} of the arm)`;
  switch (values[o + MODIFIER_VALUE.HAND_WALL]) {
    case HAND_WALL.CLEAR:
      return Number.isNaN(reach) ? 'no wall within reach' : `off the wall${reachText}`;
    case HAND_WALL.FAR:
      return `the wall out of reach${reachText}`;
    case HAND_WALL.NEAR:
      return `too near the wall${reachText}`;
    case HAND_WALL.ON:
      return `on the wall${reachText}`;
    default:
      return 'not cast (no physics body)';
  }
};
