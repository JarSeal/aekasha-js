/**
 * An error-bounded keyframe reduction (p381 Phase 2 step 4), in place of gltf-transform 4.5.1's
 * `resampleDebug`, which its `resample` transform takes as its `resample` option.
 *
 * gltf-transform's drops a key when it lies on the interpolation between the last key kept and
 * the next one, a frame away, so over a long smooth change keys go one by one past the tolerance
 * (the library's `Crouch_Idle_Loop` drifted 2.5 mm, 0.42 with this). Here a key goes only when
 * every source key between the two kept around it stays within the tolerance of their
 * interpolation: a span grows from the last kept key while it holds, and the key before the first
 * one that breaks it is kept.
 *
 * A rotation's span must hold under both slerp (glTF's, three's) and nlerp (the components lerped,
 * then normalized: Blender's, a fast evaluator's), so a clip plays the same in either: two keys
 * 176° apart on a constant-speed turn are exact for slerp and 62 mm off at the fingertips in
 * Blender.
 */

/** The interpolations gltf-transform's `resample` asks for: a rotation's is slerp */
export type ResampleInterpolation = 'step' | 'lerp' | 'slerp';

/** A rotation's span is at most this far between its ends (cos of half 180°: a quaternion's dot
 * product over 0), so every runtime interpolates it the same way, flipping the sign or not */
const MIN_ROTATION_DOT = 0;

const dot = (values: Float32Array, a: number, b: number, size: number) => {
  let sum = 0;
  for (let i = 0; i < size; i++) sum += values[a * size + i] * values[b * size + i];
  return sum;
};

/**
 * Whether key `k` is within `tolerance` (each component) of `wa` × key `a` + `wb` × key `b`, that
 * sum normalized for a rotation (sign-aware: q and -q are one rotation)
 */
const isKeyNear = (
  values: Float32Array,
  size: number,
  a: number,
  b: number,
  k: number,
  wa: number,
  wb: number,
  isRotation: boolean,
  tolerance: number,
  sample: Float64Array
) => {
  let length = 0;
  let along = 0;
  for (let i = 0; i < size; i++) {
    sample[i] = values[a * size + i] * wa + values[b * size + i] * wb;
    length += sample[i] * sample[i];
    along += sample[i] * values[k * size + i];
  }
  const scale = isRotation ? (along < 0 ? -1 : 1) / (Math.sqrt(length) || 1) : 1;
  for (let i = 0; i < size; i++) {
    if (Math.abs(sample[i] * scale - values[k * size + i]) > tolerance) return false;
  }
  return true;
};

/**
 * Whether the keys strictly between `a` and `b` are within `tolerance` (each component) of the
 * interpolation of `a`'s and `b`'s values at their times (a rotation's by slerp and by nlerp)
 */
const isSpanWithin = (
  times: Float32Array,
  values: Float32Array,
  size: number,
  a: number,
  b: number,
  interpolation: ResampleInterpolation,
  tolerance: number,
  sample: Float64Array
) => {
  const t0 = times[a];
  const span = times[b] - t0;
  if (!(span > 0)) return false;
  const isRotation = interpolation === 'slerp';
  let theta = 0;
  if (isRotation) {
    const d = dot(values, a, b, size);
    if (d < MIN_ROTATION_DOT) return false;
    theta = Math.acos(Math.min(1, d));
  }
  for (let k = a + 1; k < b; k++) {
    // A repeated time is a jump: its keys stay
    if (times[k] === times[k - 1]) return false;
    if (interpolation === 'step') {
      for (let i = 0; i < size; i++) {
        if (values[k * size + i] !== values[a * size + i]) return false;
      }
      continue;
    }
    const s = (times[k] - t0) / span;
    if (!isKeyNear(values, size, a, b, k, 1 - s, s, isRotation, tolerance, sample)) return false;
    if (isRotation && theta > 1e-6) {
      const sin = Math.sin(theta);
      const wa = Math.sin((1 - s) * theta) / sin;
      const wb = Math.sin(s * theta) / sin;
      if (!isKeyNear(values, size, a, b, k, wa, wb, true, tolerance, sample)) return false;
    }
  }
  return true;
};

/**
 * Removes the keys their kept neighbours interpolate to within `tolerance`, in place: the kept
 * keys are moved to the arrays' fronts and their count returned (the first and last are always
 * kept). `values` holds `times.length` elements of equal size.
 */
export const resampleBounded = (
  times: Float32Array,
  values: Float32Array,
  interpolation: ResampleInterpolation,
  tolerance: number
): number => {
  const count = times.length;
  if (count <= 2) return count;
  const size = values.length / count;
  const sample = new Float64Array(size);
  const kept = [0];
  let anchor = 0;
  for (let next = 2; next < count; next++) {
    if (!isSpanWithin(times, values, size, anchor, next, interpolation, tolerance, sample)) {
      anchor = next - 1;
      kept.push(anchor);
    }
  }
  kept.push(count - 1);
  kept.forEach((source, target) => {
    if (source === target) return;
    times[target] = times[source];
    values.copyWithin(target * size, source * size, (source + 1) * size);
  });
  return kept.length;
};
