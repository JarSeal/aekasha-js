import { expect, test } from 'vitest';
import type { LineWriter } from '../../lines/LineWriter';
import { createRagdollPlan, type RagdollPlan } from '../ragdoll/RagdollPlan';
import { getRagdollBodyPoses, getRestWorldMatrices } from '../ragdoll/RagdollPoses';
import { rotate, type Vec3 } from '../ragdoll/RagdollMath';
import { makeRagdollTestFigure } from '../ragdoll/RagdollTestFigure';
import {
  type RagdollLineId,
  type RagdollWriters,
  writeRagdollBodies,
  writeRagdollPlan,
} from './_dbg__RagdollLines';

// p406 Phase 2 section 4: the body plan drawn at a pose, on the plan's ring figure at rest

const figure = makeRagdollTestFigure();
const result = createRagdollPlan(figure);
if (result.error !== undefined) throw new Error(result.error);
const PLAN: RagdollPlan = result.plan;
const WORLD = getRestWorldMatrices(figure.rig);
const POSES = getRagdollBodyPoses(PLAN, WORLD);
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** A capsule's segments: two rings of 24, four half circles of 12, four lines along it */
const CAPSULE_SEGMENTS = 100;
const DEGREES = Math.PI / 180;

type Segment = [Vec3, Vec3];
/** A writer per line collecting its segments; with `poses` at those body poses
 * (`writeRagdollBodies`), else at the rest pose's bones */
const draw = (
  selected: number,
  toGroup: ArrayLike<number> = IDENTITY,
  poses?: ArrayLike<number>
) => {
  const segments = {} as Record<RagdollLineId, Segment[]>;
  const writers = {} as Record<string, unknown>;
  for (const id of ['bodies', 'selected', 'axisX', 'axisY', 'axisZ', 'ranges'] as const) {
    segments[id] = [];
    writers[id] = {
      segment(ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
        segments[id].push([
          [ax, ay, az],
          [bx, by, bz],
        ]);
        return this;
      },
    } as unknown as LineWriter;
  }
  if (poses) writeRagdollBodies(writers as RagdollWriters, PLAN, poses, toGroup, selected);
  else writeRagdollPlan(writers as RagdollWriters, PLAN, WORLD, toGroup, selected);
  return segments;
};

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.sqrt(dot(a, a));
const angle = (a: Vec3, b: Vec3) =>
  Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (len(a) * len(b))))) / DEGREES;
const bodyOf = (segment: string) => PLAN.bodies.findIndex((body) => body.segment === segment);
const jointOf = (segment: string) => PLAN.joints.findIndex((j) => j.child === bodyOf(segment));

/** A point's distance from a body's capsule's axis (its y from -halfHeight to halfHeight) */
const distanceFromAxis = (b: number, p: Vec3) => {
  const { position, rotation } = POSES[b];
  const up = rotate(rotation, [0, 1, 0]);
  const h = PLAN.bodies[b].halfHeight;
  const t = Math.max(-h, Math.min(h, dot(sub(p, position), up)));
  const onAxis: Vec3 = [position[0] + up[0] * t, position[1] + up[1] * t, position[2] + up[2] * t];
  return len(sub(p, onAxis));
};

test("each body's capsule where its bone puts it: every point on its surface", () => {
  const { bodies, selected } = draw(-1);
  expect(selected).toEqual([]);
  expect(bodies).toHaveLength(PLAN.bodies.length * CAPSULE_SEGMENTS);
  PLAN.bodies.forEach((body, b) => {
    for (const [a, c] of bodies.slice(b * CAPSULE_SEGMENTS, (b + 1) * CAPSULE_SEGMENTS)) {
      expect(distanceFromAxis(b, a)).toBeCloseTo(body.radius, 6);
      expect(distanceFromAxis(b, c)).toBeCloseTo(body.radius, 6);
    }
  });
  // The selected one in its own line, the others' order kept
  const head = bodyOf('HEAD');
  const lines = draw(head);
  expect(lines.selected).toEqual(
    bodies.slice(head * CAPSULE_SEGMENTS, (head + 1) * CAPSULE_SEGMENTS)
  );
  expect(lines.bodies).toHaveLength((PLAN.bodies.length - 1) * CAPSULE_SEGMENTS);
  // Drawn again, the same (the scratch reused)
  expect(draw(head)).toEqual(lines);
});

test("each joint's frame at its anchor, the selected one's full size with its ranges", () => {
  const { axisX, axisY, axisZ, ranges } = draw(-1);
  expect([axisX.length, axisY.length, axisZ.length, ranges.length]).toEqual(
    Array(4).fill(PLAN.joints.length).fill(0, 3)
  );
  PLAN.joints.forEach((joint, j) => {
    // At the child's anchor, the frame square
    const { position, rotation } = POSES[joint.child];
    const a2 = joint.params.anchor2;
    const at = rotate(rotation, [a2.x, a2.y, a2.z]);
    const anchor: Vec3 = [position[0] + at[0], position[1] + at[1], position[2] + at[2]];
    expect(len(sub(axisX[j][0], anchor))).toBeLessThan(1e-6);
    const x = sub(axisX[j][1], axisX[j][0]);
    const y = sub(axisY[j][1], axisY[j][0]);
    expect(angle(x, y)).toBeCloseTo(90, 6);
  });
  const elbow = jointOf('LEFT_LOWER_ARM');
  const lines = draw(bodyOf('LEFT_LOWER_ARM'));
  const full = len(sub(lines.axisX[elbow][1], lines.axisX[elbow][0]));
  expect(len(sub(axisX[elbow][1], axisX[elbow][0]))).toBeCloseTo(full * 0.45, 9);
  expect(lines.ranges.length).toBeGreaterThan(0);
});

test("a hinge's range: its child's direction swept about its axis, 0° along the straight limb", () => {
  const elbow = jointOf('LEFT_LOWER_ARM');
  const { ranges, axisX } = draw(bodyOf('LEFT_LOWER_ARM'));
  // 145° of a 24-segment turn: 10 segments, a spoke at each end, then the axis
  expect(ranges).toHaveLength(13);
  const origin = axisX[elbow][0];
  const first = sub(ranges[0][1], ranges[0][0]);
  const last = sub(ranges[11][1], ranges[11][0]);
  expect(len(sub(ranges[0][0], origin))).toBeLessThan(1e-9);
  // The T-pose's forearm is straight: 0° is along it (+x on the left), 145° bent forward (+z)
  expect(angle(first, [1, 0, 0])).toBeCloseTo(0, 6);
  expect(angle(first, last)).toBeCloseTo(145, 6);
  expect(last[2]).toBeGreaterThan(0);
  // The axis line along the frame's x
  expect(angle(sub(ranges[12][1], ranges[12][0]), sub(axisX[elbow][1], origin))).toBeCloseTo(0, 6);
});

test("a ball joint's ranges: its x swung about y and about z, its y twisted about x", () => {
  const shoulder = jointOf('LEFT_UPPER_ARM');
  const { ranges, axisX, axisY, axisZ } = draw(bodyOf('LEFT_UPPER_ARM'));
  const x = sub(axisX[shoulder][1], axisX[shoulder][0]);
  const y = sub(axisY[shoulder][1], axisY[shoulder][0]);
  const z = sub(axisZ[shoulder][1], axisZ[shoulder][0]);
  // Swing Y -120°..45° (165°: 11 segments and 2 spokes), swing Z -20°..90° (110°: 8 and 2), the
  // twist ±60° (120°: 8 and 2)
  expect(ranges).toHaveLength(13 + 10 + 10);
  const spoke = (i: number) => sub(ranges[i][1], ranges[i][0]);
  // Swing Y: its spokes at the ends, square to y
  expect(angle(spoke(0), x)).toBeCloseTo(120, 6);
  expect(angle(spoke(12), x)).toBeCloseTo(45, 6);
  expect(angle(spoke(0), y)).toBeCloseTo(90, 6);
  // Swing Z, square to z
  expect(angle(spoke(13), x)).toBeCloseTo(20, 6);
  expect(angle(spoke(22), x)).toBeCloseTo(90, 6);
  expect(angle(spoke(13), z)).toBeCloseTo(90, 6);
  // The twist: y turned ±60° about x
  expect(angle(spoke(23), y)).toBeCloseTo(60, 6);
  expect(angle(spoke(32), y)).toBeCloseTo(60, 6);
  expect(angle(spoke(23), spoke(32))).toBeCloseTo(120, 6);
});

test("drawn in the group's space: every point through its matrix", () => {
  const moved = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 3, -1, 0.5, 1];
  const plain = draw(bodyOf('HEAD'));
  const lines = draw(bodyOf('HEAD'), moved);
  const through = ([x, y, z]: Vec3): Vec3 => [2 * x + 3, 2 * y - 1, 2 * z + 0.5];
  for (const id of Object.keys(plain) as RagdollLineId[]) {
    plain[id].forEach(([a, b], i) => {
      expect(lines[id][i][0]).toEqual(through(a).map((n) => expect.closeTo(n, 9)));
      expect(lines[id][i][1]).toEqual(through(b).map((n) => expect.closeTo(n, 9)));
    });
  }
});

// p406 Phase 3 section 5
test("at the bodies' poses: the same lines as at the bones that put them there", () => {
  const poses = POSES.flatMap(({ position, rotation }) => [...position, ...rotation]);
  const atBodies = draw(bodyOf('CHEST'), IDENTITY, poses);
  const atBones = draw(bodyOf('CHEST'));
  for (const id of Object.keys(atBones) as RagdollLineId[]) {
    expect(atBodies[id]).toHaveLength(atBones[id].length);
    atBodies[id].forEach(([a, b], i) => {
      expect(len(sub(a, atBones[id][i][0]))).toBeLessThan(1e-9);
      expect(len(sub(b, atBones[id][i][1]))).toBeLessThan(1e-9);
    });
  }
});
