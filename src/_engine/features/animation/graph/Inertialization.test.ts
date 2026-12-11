import * as THREE from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import {
  applyInertialization,
  createInertialization,
  INERTIA_INPUT,
  isInertializing,
  startInertialization,
  type InertializationState,
} from './Inertialization';

/** A pose of `bones` bones at rest, translations from `translations` (x per bone) */
const pose = (...translations: number[]) => {
  const out = new Float32Array(translations.length * 10);
  translations.forEach((x, b) => {
    out[b * 10] = x;
    out[b * 10 + 6] = 1;
    out.fill(1, b * 10 + 7, b * 10 + 10);
  });
  return out;
};

const setRotation = (p: Float32Array, bone: number, degrees: number, axis = [0, 0, 1]) => {
  const q = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(...axis),
    (degrees * Math.PI) / 180
  );
  p.set(q.toArray(), bone * 10 + 3);
  return p;
};

const start = (
  state: InertializationState,
  previous: Float32Array,
  beforePrevious: Float32Array,
  target: Float32Array,
  { duration = 0.5, previousDt = 0.1, mask = null as Float32Array | null } = {}
) => {
  state.input[INERTIA_INPUT.DURATION] = duration;
  state.input[INERTIA_INPUT.PREVIOUS_DT] = previousDt;
  startInertialization(state, previous, beforePrevious, target, mask);
};

/** The bone 0's x over frames of `dt` until the curves end: each frame's offset from the target */
const decay = (state: InertializationState, target: Float32Array, dt = 0.05) => {
  const xs: number[] = [];
  state.input[INERTIA_INPUT.DT] = dt;
  for (let i = 0; i < 100; i++) {
    const out = target.slice();
    if (!applyInertialization(state, out)) break;
    xs.push(out[0] - target[0]);
  }
  return xs;
};

describe('inertialization', () => {
  test('an offset decays to 0 by the duration, never passing the target', () => {
    const state = createInertialization(1);
    start(state, pose(1), pose(1), pose(0));
    expect(state.input[INERTIA_INPUT.END]).toBeCloseTo(0.5);
    const xs = decay(state, pose(0));
    // 9 frames of 0.05 s under 0.5 s
    expect(xs.length).toBe(9);
    // No velocity: the smooth quintic, half way at half the time
    expect(xs[4]).toBeCloseTo(0.5, 5);
    xs.forEach((x, i) => {
      expect(x).toBeGreaterThan(0);
      if (i) expect(x).toBeLessThan(xs[i - 1]);
    });
    expect(isInertializing(state)).toBe(false);
  });

  test("a velocity away from the target is taken as none (it'd overshoot)", () => {
    const still = createInertialization(1);
    start(still, pose(1), pose(1), pose(0));
    const away = createInertialization(1);
    start(away, pose(1), pose(0.5), pose(0));
    expect(decay(away, pose(0))).toEqual(decay(still, pose(0)));
  });

  test('a velocity toward it shortens the curve, which keeps going its way', () => {
    const state = createInertialization(1);
    // 20 m/s toward the target: there in 5 × 1 / 20 s
    start(state, pose(1), pose(3), pose(0));
    expect(state.input[INERTIA_INPUT.END]).toBeCloseTo(0.25);
    const xs = decay(state, pose(0), 0.01);
    expect(1 - xs[0]).toBeCloseTo(0.2, 1);
    xs.forEach((x, i) => {
      expect(x).toBeGreaterThanOrEqual(-1e-6);
      if (i) expect(x).toBeLessThan(xs[i - 1]);
    });
  });

  test("a rotation's offset keeps its axis, applied over the target's rotation", () => {
    const state = createInertialization(1);
    const target = setRotation(pose(0), 0, 30, [1, 0, 0]);
    const previous = new THREE.Quaternion()
      .setFromAxisAngle(new THREE.Vector3(0, 0, 1), (40 * Math.PI) / 180)
      .multiply(new THREE.Quaternion().fromArray(target, 3));
    const shown = pose(0);
    shown.set(previous.toArray(), 3);
    start(state, shown, shown, target);
    state.input[INERTIA_INPUT.DT] = 0.25;
    const out = target.slice();
    applyInertialization(state, out);
    const offset = new THREE.Quaternion()
      .fromArray(out, 3)
      .multiply(new THREE.Quaternion().fromArray(target, 3).invert());
    // Half way: 20° about z
    expect((2 * Math.acos(offset.w) * 180) / Math.PI).toBeCloseTo(20, 3);
    expect(offset.z / Math.sin(Math.acos(offset.w))).toBeCloseTo(1, 5);
  });

  test("a rotation's velocity is its twist about the offset's axis", () => {
    const state = createInertialization(1);
    // 40° now, 60° a tenth of a second before: 200°/s toward the target
    start(state, setRotation(pose(0), 0, 40), setRotation(pose(0), 0, 60), pose(0));
    const x0 = (40 * Math.PI) / 180;
    const v0 = (-20 * Math.PI) / 180 / 0.1;
    expect(state.input[INERTIA_INPUT.END]).toBeCloseTo(Math.min(0.5, (-5 * x0) / v0));
  });

  test('a bone at 0 in the mask gets no curve', () => {
    const state = createInertialization(2);
    start(state, pose(1, 1), pose(1, 1), pose(0, 0), { mask: Float32Array.of(1, 0) });
    state.input[INERTIA_INPUT.DT] = 0.1;
    const out = pose(0, 0);
    applyInertialization(state, out);
    expect(out[0]).toBeGreaterThan(0);
    expect(out[10]).toBe(0);
  });

  test('a second request mid-decay goes on from the pose as shown', () => {
    const state = createInertialization(1);
    start(state, pose(1), pose(1), pose(0), { previousDt: 0.05 });
    state.input[INERTIA_INPUT.DT] = 0.05;
    const shown: Float32Array[] = [];
    for (let i = 0; i < 4; i++) {
      const out = pose(0);
      applyInertialization(state, out);
      shown.push(out);
    }
    // A new target at 2: from the last two shown poses (moving toward 0, away from 2, so it
    // starts still)
    start(state, shown[3], shown[2], pose(2), { previousDt: 0.05 });
    const out = pose(2);
    applyInertialization(state, out);
    // Continuous: next to the pose shown last, nowhere near the new target
    expect(Math.abs(out[0] - shown[3][0])).toBeLessThan(0.02);
    expect(out[0]).toBeLessThan(1);
  });
});
