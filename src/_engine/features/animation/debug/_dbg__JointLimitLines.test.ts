import * as THREE from 'three/webgpu';
import { expect, test } from 'vitest';
import { createArrayWriteTarget, LineWriter } from '../../lines/LineWriter';
import { JOINT_LIMIT_FLOATS, writeJointLimit, type JointLimitInput } from '../graph/PoseIK';
import { JOINT_FRAME_FLOATS, writeJointFrame, writeJointLimitShape } from './_dbg__JointLimitLines';

// p401 Phase 4: a joint limit's shape, in a frame at the origin with the world's axes unless said

const DEGREES = Math.PI / 180;

const shape = (
  input: JointLimitInput,
  frame = Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0)
) => {
  const limits = new Float64Array(JOINT_LIMIT_FLOATS);
  writeJointLimit(limits, 0, input);
  const target = createArrayWriteTarget(512);
  const writer = new LineWriter(target);
  writeJointLimitShape(writer, limits, 0, frame, [0, 1, 0], 0, 1);
  const points: THREE.Vector3[] = [];
  for (let i = 0; i < writer.segmentCount * 2; i++) {
    points.push(new THREE.Vector3().fromArray(target.positions, i * 3));
  }
  return { count: writer.segmentCount, points };
};

test('a free joint draws nothing', () => {
  expect(shape({ kind: 'FREE' }).count).toBe(0);
});

test("a swing-twist joint: its cone's rim at the half-angle from its axis, the twist's arc", () => {
  const { points } = shape({
    kind: 'SWING_TWIST',
    swing: 30 * DEGREES,
    twist: [-20 * DEGREES, 40 * DEGREES],
  });
  const up = new THREE.Vector3(0, 1, 0);
  // Every point a length of 1 out: on the axis, or on the rim 30° off it
  const far = points.filter((point) => Math.abs(point.length() - 1) < 1e-5);
  const angles = far.map((point) => (point.angleTo(up) * 180) / Math.PI);
  expect(Math.min(...angles)).toBeCloseTo(0, 2);
  expect(Math.max(...angles)).toBeCloseTo(30, 2);
  expect(angles.filter((angle) => Math.abs(angle - 30) > 1e-3 && angle > 1e-3)).toHaveLength(0);
  // The twist's arc: halfway up, 0.35 out, from -20° to 40° of the swing axis (x) about +y
  const arc = points
    .filter(
      (point) => Math.abs(point.y - 0.5) < 1e-5 && point.x * point.x + point.z * point.z > 0.1
    )
    .map((point) => (Math.atan2(-point.z, point.x) * 180) / Math.PI);
  expect(Math.min(...arc)).toBeCloseTo(-20, 2);
  expect(Math.max(...arc)).toBeCloseTo(40, 2);
});

test('an ellipse: its two half-angles about its two swing axes', () => {
  const { points } = shape({ kind: 'SWING_TWIST', swing: [60 * DEGREES, 20 * DEGREES] });
  const rim = points.filter((point) => Math.abs(point.length() - 1) < 1e-5 && point.y < 1 - 1e-5);
  // About x (the first swing axis) the axis tips toward ±z by 60°; about z toward ±x by 20°
  const tipZ = Math.max(...rim.map((point) => Math.abs(Math.atan2(point.z, point.y))));
  const tipX = Math.max(...rim.map((point) => Math.abs(Math.atan2(point.x, point.y))));
  expect(tipZ / DEGREES).toBeCloseTo(60, 2);
  expect(tipX / DEGREES).toBeCloseTo(20, 2);
});

test("a hinge: its bone's length swept over its range about the axis, a whole circle without one", () => {
  const ranged = shape({ kind: 'HINGE', axis: [1, 0, 0], twist: [-10 * DEGREES, 120 * DEGREES] });
  const swept = ranged.points
    .filter((point) => Math.abs(point.length() - 1) < 1e-5)
    .map((point) => (Math.atan2(point.z, point.y) * 180) / Math.PI);
  // About +x, +y turns toward +z
  expect(Math.min(...swept)).toBeCloseTo(-10, 2);
  expect(Math.max(...swept)).toBeCloseTo(120, 2);
  const whole = shape({ kind: 'HINGE', axis: [1, 0, 0] });
  // The circle and the axis, no spokes: no segment from the origin
  expect(whole.points.filter((point) => point.length() < 1e-5)).toHaveLength(0);
});

test("a bone's rest frame: its parent's turn × its rest rotation, at the bone's place now", () => {
  // A parent turned 90° about z, its child at rest turned 90° about x, 1 m along the parent's x
  const parent = new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(0, 2, 0);
  const child = parent.clone().multiply(new THREE.Matrix4().makeTranslation(1, 0, 0));
  const worldMatrices = new Float32Array(32);
  parent.toArray(worldMatrices, 0);
  child.toArray(worldMatrices, 16);
  const rest = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const restTRS = Float32Array.of(
    ...[0, 2, 0, 0, 0, 0, 1, 1, 1, 1],
    ...[1, 0, 0, rest.x, rest.y, rest.z, rest.w, 1, 1, 1]
  );
  const frame = new Float64Array(JOINT_FRAME_FLOATS);
  const toSpace = new THREE.Matrix4().makeScale(2, 2, 2).elements;
  writeJointFrame(frame, toSpace, worldMatrices, Int16Array.of(-1, 0), restTRS, 1);
  const expected = new THREE.Matrix4()
    .makeRotationZ(Math.PI / 2)
    .multiply(new THREE.Matrix4().makeRotationFromQuaternion(rest));
  const e = expected.elements;
  for (let c = 0; c < 3; c++) {
    for (let r = 0; r < 3; r++) expect(frame[c * 3 + r]).toBeCloseTo(e[c * 4 + r], 6);
  }
  // The child is at (0, 3, 0), × 2
  expect([...frame.subarray(9)].map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([0, 6, 0]);
});
