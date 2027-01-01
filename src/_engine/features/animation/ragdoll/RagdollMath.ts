// The body plan's maths (p406 Phase 2): vectors and unit quaternions as plain tuples, and the
// joints' frames as p406 Phase 0's spike built them (`ragdollSpikeLayout.ts`: x along the bone, y
// the figure's left, z x × y; a hinge's x its axis). Import-free, no three. Made once per rig, so
// these allocate.

/**
 * A vector, x, y, z.
 * @internal
 */
export type Vec3 = [number, number, number];
/**
 * A unit quaternion, x, y, z, w.
 * @internal
 */
export type Quat = [number, number, number, number];

/**
 * `a + b`.
 * @internal
 */
export const add = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
/**
 * `a − b`.
 * @internal
 */
export const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
/**
 * `a` times `s`.
 * @internal
 */
export const scale = (a: Readonly<Vec3>, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
/**
 * `a · b`.
 * @internal
 */
export const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/**
 * `a × b`.
 * @internal
 */
export const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
/**
 * `a`'s length.
 * @internal
 */
export const length = (a: Readonly<Vec3>) => Math.hypot(a[0], a[1], a[2]);
/**
 * The unit vector along `a`, or `fallback` when it has no length.
 * @internal
 */
export const normalize = (a: Readonly<Vec3>, fallback: Readonly<Vec3> = [0, 1, 0]): Vec3 => {
  const l = length(a);
  return l < 1e-9 ? [...fallback] : [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * `a × b`.
 * @internal
 */
export const mulQuat = (a: Readonly<Quat>, b: Readonly<Quat>): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
/**
 * The inverse of a unit quaternion.
 * @internal
 */
export const conjugate = (q: Readonly<Quat>): Quat => [-q[0], -q[1], -q[2], q[3]];
/**
 * The same rotation with w ≥ 0.
 * @internal
 */
export const positiveW = (q: Readonly<Quat>): Quat =>
  q[3] < 0 ? [-q[0], -q[1], -q[2], -q[3]] : [q[0], q[1], q[2], q[3]];

/**
 * `p` turned by `q`.
 * @internal
 */
export const rotate = (q: Readonly<Quat>, p: Readonly<Vec3>): Vec3 => {
  // p + 2 q × (q × p + w p)
  const [qx, qy, qz, qw] = q;
  const cx = qy * p[2] - qz * p[1] + qw * p[0];
  const cy = qz * p[0] - qx * p[2] + qw * p[1];
  const cz = qx * p[1] - qy * p[0] + qw * p[2];
  return [
    p[0] + 2 * (qy * cz - qz * cy),
    p[1] + 2 * (qz * cx - qx * cz),
    p[2] + 2 * (qx * cy - qy * cx),
  ];
};

/**
 * The rotation of `angle` radians about a unit axis.
 * @internal
 */
export const axisAngle = (axis: Readonly<Vec3>, angle: number): Quat => {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};

/**
 * The shortest rotation taking the unit vector `from` onto the unit vector `to`; for opposite
 * vectors, a half turn about any axis square to them.
 * @internal
 */
export const shortestArc = (from: Readonly<Vec3>, to: Readonly<Vec3>): Quat => {
  const d = dot(from, to);
  if (d < -1 + 1e-9) {
    const other: Vec3 = Math.abs(from[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    return axisAngle(normalize(cross(from, other)), Math.PI);
  }
  const c = cross(from, to);
  const w = 1 + d;
  const n = Math.hypot(c[0], c[1], c[2], w);
  return [c[0] / n, c[1] / n, c[2] / n, w / n];
};

/**
 * The rotation whose columns are the three axes (orthonormal, right-handed).
 * @internal
 */
export const fromBasis = (x: Readonly<Vec3>, y: Readonly<Vec3>, z: Readonly<Vec3>): Quat => {
  const trace = x[0] + y[1] + z[2];
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return [(y[2] - z[1]) * s, (z[0] - x[2]) * s, (x[1] - y[0]) * s, 0.25 / s];
  }
  if (x[0] > y[1] && x[0] > z[2]) {
    const s = 2 * Math.sqrt(1 + x[0] - y[1] - z[2]);
    return [0.25 * s, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
  }
  if (y[1] > z[2]) {
    const s = 2 * Math.sqrt(1 + y[1] - x[0] - z[2]);
    return [(y[0] + x[1]) / s, 0.25 * s, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
  }
  const s = 2 * Math.sqrt(1 + z[2] - x[0] - y[1]);
  return [(z[0] + x[2]) / s, (z[1] + y[2]) / s, 0.25 * s, (x[1] - y[0]) / s];
};

/**
 * A ball joint's frame in the rig's space: its x the bone (unit), its y the figure's left (+x; +y
 * for a bone along x), its z x × y. The twist is about x, the swings about y and z.
 * @internal
 */
export const frameFromBone = (bone: Readonly<Vec3>): Quat => {
  const lateral: Vec3 = Math.abs(bone[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
  const z = normalize(cross(bone, lateral));
  const y = cross(z, bone);
  return fromBasis(bone, y, z);
};

/**
 * A hinge's frame in the rig's space: its x the (unit) axis, any y square to it.
 * @internal
 */
export const frameFromAxis = (axis: Readonly<Vec3>): Quat => {
  const other: Vec3 = Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const z = normalize(cross(axis, other));
  const y = cross(z, axis);
  return fromBasis(axis, y, z);
};

/**
 * The rotation to a ball joint's range's centre (radians per axis of its frame): about y, then z,
 * then x (the twist), the order the spike's ranges were measured in.
 * @internal
 */
export const centreRotation = (twist: number, swingY: number, swingZ: number): Quat =>
  mulQuat(
    mulQuat(axisAngle([0, 1, 0], swingY), axisAngle([0, 0, 1], swingZ)),
    axisAngle([1, 0, 0], twist)
  );

/**
 * The value at fraction `p` (0-1) of `values`, sorted in place (the nearest rank).
 * @internal
 */
export const percentile = (values: Float64Array, p: number) => {
  if (!values.length) return 0;
  values.sort();
  const i = Math.min(values.length - 1, Math.max(0, Math.round(p * (values.length - 1))));
  return values[i];
};
