import v8 from 'node:v8';
import vm from 'node:vm';
import * as THREE from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import {
  alignChainToPoints,
  IK_SOLVE,
  IK_SOLVE_FLOATS,
  JOINT_LIMIT_FLOATS,
  MAX_IK_CHAIN,
  TWO_BONE,
  TWO_BONE_FLOATS,
  TWO_BONE_POLE,
  applyHingeLimit,
  applySwingTwistLimit,
  solveCcd,
  solveFabrik,
  solveTwoBonePole,
  writeJointLimit,
  type JointLimitInput,
} from './PoseIK';
import { MAX_EXTENSION, MESH, MESH_FLOATS, solveTwoBone, writeChainMesh } from './PoseMath';

// p401 Phase 1: the solvers and the joint limits. A chain of four bones straight up, 0.5 m apart
// (a base at the root, two links and an end), and a leg: a hip 1 m up, a knee 0.5 m below, a twist
// bone and a foot 0.25 m below each (MPFB's lower leg, its twist bone between it and the foot).

const DEG = Math.PI / 180;
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const axisAngle = (axis: THREE.Vector3, angle: number) =>
  new THREE.Quaternion().setFromAxisAngle(axis, angle);

const chainParents = Int16Array.of(-1, 0, 1, 2);
const chainPath = Int16Array.of(0, 1, 2, 3);
const BONE = [0, 0.5, 0, 0, 0, 0, 1, 1, 1, 1];
const createChainPose = () =>
  Float32Array.of(...BONE.map((v, i) => (i === 1 ? 0 : v)), ...BONE, ...BONE, ...BONE);
const chainRest = createChainPose();

const positionOf = (mesh: Float64Array, bone: number) =>
  new THREE.Vector3().fromArray(mesh, bone * MESH_FLOATS + MESH.X);
const rotationOf = (mesh: Float64Array, bone: number) =>
  new THREE.Quaternion().fromArray(mesh, bone * MESH_FLOATS);
const localOf = (pose: ArrayLike<number>, bone: number) =>
  new THREE.Quaternion().fromArray(pose, bone * 10 + 3);
/** Two rotations apart, by their components (q and −q the same): `angleTo`'s acos reads a float32
 * rounding as 1e-4 rad */
const apart = (a: THREE.Quaternion, b: THREE.Quaternion) => {
  const minus = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z, a.w - b.w);
  const plus = Math.hypot(a.x + b.x, a.y + b.y, a.z + b.z, a.w + b.w);
  return Math.min(minus, plus);
};

/** A limit record a bone, the same for each */
const createLimits = (count: number, input: JointLimitInput) => {
  const limits = new Float64Array(count * JOINT_LIMIT_FLOATS);
  for (let i = 0; i < count; i++) writeJointLimit(limits, i * JOINT_LIMIT_FLOATS, input);
  return limits;
};

const createSolve = (iterations: number, tolerance = 1e-4) => {
  const solve = new Float64Array(IK_SOLVE_FLOATS);
  solve[IK_SOLVE.ITERATIONS] = iterations;
  solve[IK_SOLVE.TOLERANCE] = tolerance;
  return solve;
};

type ChainSolver = typeof solveCcd;
/** Solves the chain from straight up toward a point; the pose, the solver's mesh and a fresh one */
const solveChain = (
  solver: ChainSolver,
  limits: Float64Array,
  point: [number, number, number],
  solve = createSolve(50),
  pose = createChainPose()
) => {
  const mesh = new Float64Array(4 * MESH_FLOATS);
  writeChainMesh(pose, chainParents, chainPath, mesh);
  solver(
    pose,
    chainParents,
    chainRest,
    mesh,
    chainPath,
    limits,
    Float64Array.from(point),
    0,
    solve
  );
  const check = new Float64Array(4 * MESH_FLOATS);
  writeChainMesh(pose, chainParents, chainPath, check);
  return { pose, mesh, check, solve };
};

/** The swing and twist (radians) of a local rotation against the rest's, about an axis */
const splitSwingTwist = (q: THREE.Quaternion, rest: THREE.Quaternion, axis: THREE.Vector3) => {
  const delta = rest.clone().invert().multiply(q);
  if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
  const along = delta.x * axis.x + delta.y * axis.y + delta.z * axis.z;
  const twist = new THREE.Quaternion(axis.x * along, axis.y * along, axis.z * along, delta.w);
  twist.normalize();
  const swing = delta.clone().multiply(twist.clone().invert());
  const twistAngle = 2 * Math.atan2(along, delta.w);
  return { swing: 2 * Math.acos(Math.min(1, Math.abs(swing.w))), twist: twistAngle, swingQ: swing };
};

describe('the joint limits', () => {
  const rest = new Float32Array(10);
  rest[6] = 1;
  const limit = (input: JointLimitInput) => createLimits(1, input);
  const apply = (q: THREE.Quaternion, limits: Float64Array, restQ = rest) => {
    const buffer = Float64Array.from(q.toArray());
    const changed = applySwingTwistLimit(buffer, 0, restQ, 0, limits, 0);
    return { q: new THREE.Quaternion().fromArray(buffer), changed };
  };

  test('a rotation inside the cone and the twist range is left as it is', () => {
    const limits = limit({ kind: 'SWING_TWIST', swing: 45 * DEG, twist: [-30 * DEG, 30 * DEG] });
    const q = axisAngle(X, 30 * DEG).multiply(axisAngle(Y, 20 * DEG));
    expect(apply(q, limits).changed).toBe(false);
  });

  test('a swing past a cone comes back onto it, the same way round, its twist kept', () => {
    const limits = limit({ kind: 'SWING_TWIST', swing: 45 * DEG });
    const swingAxis = new THREE.Vector3(1, 0, 1).normalize();
    const q = axisAngle(swingAxis, 80 * DEG).multiply(axisAngle(Y, 20 * DEG));
    const { q: limited, changed } = apply(q, limits);
    expect(changed).toBe(true);
    const split = splitSwingTwist(limited, new THREE.Quaternion(), Y);
    expect(split.swing).toBeCloseTo(45 * DEG, 6);
    expect(split.twist).toBeCloseTo(20 * DEG, 6);
    const axis = new THREE.Vector3(split.swingQ.x, split.swingQ.y, split.swingQ.z).normalize();
    expect(axis.dot(swingAxis)).toBeCloseTo(1, 6);
  });

  test('an elliptical cone: each half-angle about its own axis', () => {
    // About x 20°, about y × x (−z) 60°
    const limits = limit({ kind: 'SWING_TWIST', swing: [20 * DEG, 60 * DEG] });
    expect(apply(axisAngle(Z, 50 * DEG), limits).changed).toBe(false);
    const { q } = apply(axisAngle(X, 50 * DEG), limits);
    expect(apart(q, axisAngle(X, 20 * DEG))).toBeLessThan(1e-9);
    // A half-angle of 0: no swing about that axis at all
    const flat = limit({ kind: 'SWING_TWIST', swing: [0, 60 * DEG] });
    const { q: kept } = apply(axisAngle(new THREE.Vector3(1, 0, 1).normalize(), 40 * DEG), flat);
    const split = splitSwingTwist(kept, new THREE.Quaternion(), Y);
    expect(Math.abs(split.swingQ.x)).toBeLessThan(1e-9);
  });

  test('the twist is clamped to its range, the swing kept', () => {
    const limits = limit({ kind: 'SWING_TWIST', swing: 90 * DEG, twist: [-30 * DEG, 30 * DEG] });
    const q = axisAngle(X, 40 * DEG).multiply(axisAngle(Y, 90 * DEG));
    const split = splitSwingTwist(apply(q, limits).q, new THREE.Quaternion(), Y);
    expect(split.twist).toBeCloseTo(30 * DEG, 6);
    expect(split.swing).toBeCloseTo(40 * DEG, 6);
  });

  test('against the rest pose’s local rotation', () => {
    const restQ = axisAngle(Z, 70 * DEG);
    const restTRS = Float32Array.of(0, 0, 0, ...restQ.toArray(), 1, 1, 1);
    const limits = limit({ kind: 'SWING_TWIST', swing: 45 * DEG });
    expect(apply(restQ, limits, restTRS).changed).toBe(false);
    const { q } = apply(restQ.clone().multiply(axisAngle(X, 80 * DEG)), limits, restTRS);
    const expected = new THREE.Quaternion().fromArray(restTRS, 3).multiply(axisAngle(X, 45 * DEG));
    expect(apart(q, expected)).toBeLessThan(1e-6);
  });

  test('a hinge drops the turns off its axis and clamps its angle, a turn past one end landing at the nearer', () => {
    const limits = limit({ kind: 'HINGE', axis: [1, 0, 0], twist: [-150 * DEG, 150 * DEG] });
    const buffer = Float64Array.from(
      axisAngle(X, 60 * DEG)
        .multiply(axisAngle(Y, 30 * DEG))
        .toArray()
    );
    expect(applyHingeLimit(buffer, 0, rest, 0, limits, 0)).toBe(true);
    const projected = new THREE.Quaternion().fromArray(buffer);
    expect(Math.abs(projected.y) + Math.abs(projected.z)).toBeLessThan(1e-12);
    expect(2 * Math.atan2(projected.x, projected.w)).toBeCloseTo(60 * DEG, 6);
    // 190° (−170°) is nearer −150° than 150° round the circle
    buffer.set(axisAngle(X, 190 * DEG).toArray());
    applyHingeLimit(buffer, 0, rest, 0, limits, 0);
    expect(2 * Math.atan2(buffer[0], buffer[3])).toBeCloseTo(-150 * DEG, 6);
    buffer.set(axisAngle(X, 100 * DEG).toArray());
    expect(applyHingeLimit(buffer, 0, rest, 0, limits, 0)).toBe(false);
  });
});

describe('solveCcd', () => {
  test('free links reach a point within reach, the mesh kept current for the path', () => {
    const { mesh, check, solve } = solveChain(
      solveCcd,
      createLimits(4, { kind: 'FREE' }),
      [0.6, 0.4, 0.5]
    );
    expect(solve[IK_SOLVE.MISS]).toBeLessThan(1e-4);
    expect(positionOf(check, 3).distanceTo(new THREE.Vector3(0.6, 0.4, 0.5))).toBeLessThan(1e-4);
    for (let b = 0; b < 4; b++) {
      expect(positionOf(mesh, b).distanceTo(positionOf(check, b))).toBeLessThan(1e-5);
    }
  });

  test('hinges stay on their axis: a point off their plane is reached as near as it can be', () => {
    const hinges = createLimits(4, { kind: 'HINGE', axis: [1, 0, 0] });
    const { pose, check, solve } = solveChain(solveCcd, hinges, [0.3, 0.6, 0.6]);
    expect(positionOf(check, 3).x).toBeCloseTo(0, 5);
    expect(solve[IK_SOLVE.MISS]).toBeCloseTo(0.3, 3);
    for (let b = 0; b < 3; b++) {
      expect(Math.abs(pose[b * 10 + 4]) + Math.abs(pose[b * 10 + 5])).toBeLessThan(1e-6);
    }
  });

  test('a hinge’s range holds', () => {
    const range = 30 * DEG;
    const hinges = createLimits(4, { kind: 'HINGE', axis: [1, 0, 0], twist: [-range, range] });
    const { pose } = solveChain(solveCcd, hinges, [0, 0.2, 1.2]);
    for (let b = 0; b < 3; b++) {
      expect(Math.abs(2 * Math.atan2(pose[b * 10 + 3], pose[b * 10 + 6]))).toBeLessThanOrEqual(
        range + 1e-6
      );
    }
  });

  test('swing-twist cones hold on every link', () => {
    const cones = createLimits(4, { kind: 'SWING_TWIST', swing: 25 * DEG, twist: [0, 0] });
    const { pose, solve } = solveChain(solveCcd, cones, [0.9, 0.3, 0]);
    // Out of what three 25° bends reach: as near as it gets
    expect(solve[IK_SOLVE.MISS]).toBeGreaterThan(0.01);
    for (let b = 0; b < 4; b++) {
      const split = splitSwingTwist(localOf(pose, b), localOf(chainRest, b), Y);
      expect(split.swing).toBeLessThanOrEqual(25 * DEG + 1e-5);
      expect(Math.abs(split.twist)).toBeLessThan(1e-5);
    }
  });

  test('a point past its reach: the chain straight toward it', () => {
    const { check } = solveChain(
      solveCcd,
      createLimits(4, { kind: 'FREE' }),
      [2, 0, 1],
      createSolve(100)
    );
    const reach = positionOf(check, 3).sub(positionOf(check, 0));
    expect(reach.length()).toBeCloseTo(1.5, 3);
    expect(reach.normalize().distanceTo(new THREE.Vector3(2, 0, 1).normalize())).toBeLessThan(1e-3);
  });

  test('the tip: a point in the end’s frame reaches the target', () => {
    const solve = createSolve(50);
    solve[IK_SOLVE.TIP_Y] = 0.25;
    const { solve: done } = solveChain(
      solveCcd,
      createLimits(4, { kind: 'FREE' }),
      [0.5, 0.8, 0],
      solve
    );
    expect(done[IK_SOLVE.MISS]).toBeLessThan(1e-4);
  });

  test('the damping: a smaller turn a step takes more iterations to the same point', () => {
    const free = createLimits(4, { kind: 'FREE' });
    const undamped = solveChain(solveCcd, free, [0.6, 0.4, 0.5], createSolve(200)).solve;
    const solve = createSolve(200);
    solve[IK_SOLVE.MAX_STEP] = 2 * DEG;
    const damped = solveChain(solveCcd, free, [0.6, 0.4, 0.5], solve).solve;
    expect(damped[IK_SOLVE.MISS]).toBeLessThan(1e-4);
    expect(damped[IK_SOLVE.ITERATIONS_USED]).toBeGreaterThan(undamped[IK_SOLVE.ITERATIONS_USED]);
  });
});

describe('solveFabrik', () => {
  const free = createLimits(4, { kind: 'FREE' });

  test('reaches a point within reach, the mesh kept current for the path', () => {
    const { mesh, check, solve } = solveChain(solveFabrik, free, [0.6, 0.4, 0.5]);
    expect(solve[IK_SOLVE.MISS]).toBeLessThan(1e-4);
    expect(positionOf(check, 3).distanceTo(new THREE.Vector3(0.6, 0.4, 0.5))).toBeLessThan(1e-4);
    for (let b = 0; b < 4; b++) {
      expect(positionOf(mesh, b).distanceTo(positionOf(check, b))).toBeLessThan(1e-5);
      expect(apart(rotationOf(mesh, b), rotationOf(check, b))).toBeLessThan(1e-5);
    }
  });

  test('a point past its reach: the chain straight toward it, in one iteration', () => {
    const { check, solve } = solveChain(solveFabrik, free, [2, 0, 1], createSolve(1, 0));
    const reach = positionOf(check, 3).sub(positionOf(check, 0));
    expect(reach.length()).toBeCloseTo(1.5, 5);
    expect(reach.normalize().distanceTo(new THREE.Vector3(2, 0, 1).normalize())).toBeLessThan(1e-5);
    expect(solve[IK_SOLVE.ITERATIONS_USED]).toBe(1);
  });

  test('the bones’ twist is kept: each turn is across the bone, none about it', () => {
    const pose = createChainPose();
    // The links twisted about their length to start with
    for (let b = 1; b < 3; b++) pose.set(axisAngle(Y, 35 * DEG).toArray(), b * 10 + 3);
    const before = Array.from({ length: 4 }, (_, b) => localOf(pose, b));
    solveChain(solveFabrik, free, [0.5, 0.6, -0.4], createSolve(50), pose);
    for (let b = 0; b < 3; b++) {
      // The local change (in the parent's frame) has no part along the bone's direction there
      const change = localOf(pose, b).multiply(before[b].clone().invert());
      const direction = Y.clone().applyQuaternion(before[b]);
      const along = change.x * direction.x + change.y * direction.y + change.z * direction.z;
      expect(Math.abs(along)).toBeLessThan(1e-6);
    }
  });

  test('cone limits hold on every bone', () => {
    const cones = createLimits(4, { kind: 'SWING_TWIST', swing: 25 * DEG });
    const { pose } = solveChain(solveFabrik, cones, [0.9, 0.3, 0]);
    for (let b = 0; b < 4; b++) {
      const split = splitSwingTwist(localOf(pose, b), localOf(chainRest, b), Y);
      expect(split.swing).toBeLessThanOrEqual(25 * DEG + 1e-5);
    }
  });

  test('the tip turns the end too', () => {
    const solve = createSolve(50);
    solve[IK_SOLVE.TIP_Y] = 0.25;
    const { solve: done, pose } = solveChain(solveFabrik, free, [0.5, 0.8, 0.3], solve);
    expect(done[IK_SOLVE.MISS]).toBeLessThan(1e-4);
    expect(apart(localOf(pose, 3), new THREE.Quaternion())).toBeGreaterThan(1e-3);
  });

  test('a path longer than it takes: no solve, the miss NaN', () => {
    const count = MAX_IK_CHAIN + 1;
    const parents = Int16Array.from({ length: count }, (_, b) => b - 1);
    const path = Int16Array.from({ length: count }, (_, b) => b);
    const pose = new Float32Array(count * 10);
    const solve = createSolve(10);
    solveFabrik(
      pose,
      parents,
      pose,
      new Float64Array(count * MESH_FLOATS),
      path,
      new Float64Array(count * JOINT_LIMIT_FLOATS),
      Float64Array.of(1, 1, 1),
      0,
      solve
    );
    expect(solve[IK_SOLVE.MISS]).toBeNaN();
  });
});

// p405 Phase 1
describe('alignChainToPoints', () => {
  const free = createLimits(4, { kind: 'FREE' });
  /** The chain's pose and mesh, and a solve with its tip 0.5 m on along the end at `TIP` */
  const TIP = 5;
  const setUp = (pose = createChainPose()) => {
    const mesh = new Float64Array(4 * MESH_FLOATS);
    writeChainMesh(pose, chainParents, chainPath, mesh);
    const solve = new Float64Array(8);
    solve[TIP + 1] = 0.5;
    return { pose, mesh, solve };
  };
  /** A bone's origin from the pose alone (a fresh mesh), and the tip */
  const pointsOf = (pose: Float32Array) => {
    const check = new Float64Array(4 * MESH_FLOATS);
    writeChainMesh(pose, chainParents, chainPath, check);
    const tip = new THREE.Vector3(0, 0.5, 0)
      .applyQuaternion(rotationOf(check, 3))
      .add(positionOf(check, 3));
    return [0, 1, 2, 3].map((b) => positionOf(check, b)).concat(tip);
  };

  test('the bones and the tip onto points at their lengths; the mesh kept current', () => {
    const { pose, mesh, solve } = setUp();
    // An arc in the x-y plane, each point 0.5 m from the one before
    const wanted = new Float64Array(15);
    let angle = 0;
    for (let i = 1; i < 5; i++) {
      angle += 20 * DEG;
      wanted[i * 3] = wanted[i * 3 - 3] + 0.5 * Math.sin(angle);
      wanted[i * 3 + 1] = wanted[i * 3 - 2] + 0.5 * Math.cos(angle);
    }
    const before = Float64Array.from(wanted);
    alignChainToPoints(pose, chainParents, chainRest, mesh, chainPath, free, wanted, solve, TIP);
    const points = pointsOf(pose);
    for (let i = 0; i < 5; i++) {
      expect(points[i].distanceTo(new THREE.Vector3().fromArray(wanted, i * 3))).toBeLessThan(1e-6);
    }
    for (let b = 0; b < 4; b++) {
      expect(positionOf(mesh, b).distanceTo(points[b])).toBeLessThan(1e-6);
    }
    expect(wanted).toEqual(before);
  });

  test("points on the pose's turn nothing; a limit holds, the points left where they are", () => {
    const { pose, mesh, solve } = setUp();
    const wanted = new Float64Array(15);
    for (let i = 0; i < 5; i++) wanted[i * 3 + 1] = i * 0.5;
    const unchanged = Float32Array.from(pose);
    alignChainToPoints(pose, chainParents, chainRest, mesh, chainPath, free, wanted, solve, TIP);
    expect(pose).toEqual(unchanged);

    const cones = createLimits(4, { kind: 'SWING_TWIST', swing: 10 * DEG });
    // Bent 40° a joint: past the cones
    for (let i = 1; i < 5; i++) {
      wanted[i * 3] = wanted[i * 3 - 3] + 0.5 * Math.sin(i * 40 * DEG);
      wanted[i * 3 + 1] = wanted[i * 3 - 2] + 0.5 * Math.cos(i * 40 * DEG);
    }
    alignChainToPoints(pose, chainParents, chainRest, mesh, chainPath, cones, wanted, solve, TIP);
    for (let b = 0; b < 4; b++) {
      const split = splitSwingTwist(localOf(pose, b), localOf(chainRest, b), Y);
      expect(split.swing).toBeLessThanOrEqual(10 * DEG + 1e-5);
    }
    expect(pointsOf(pose)[4].distanceTo(new THREE.Vector3().fromArray(wanted, 12))).toBeGreaterThan(
      0.5
    );
  });
});

describe('solveTwoBonePole', () => {
  // The leg: a hip, a knee 0.5 below, a twist bone (turned 40° about its length) and a foot 0.25
  // below each; the foot turned 30° about y
  const legParents = Int16Array.of(-1, 0, 1, 2);
  const legChain = Int16Array.of(0, 1, 2, 3);
  const createLegPose = () =>
    Float32Array.of(
      ...[0, 1, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, -0.5, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, -0.25, 0, ...axisAngle(Y, 40 * DEG).toArray(), 1, 1, 1],
      ...[0, -0.25, 0, ...axisAngle(Y, 30 * DEG).toArray(), 1, 1, 1]
    );
  const solveLeg = (set: (twoBone: Float64Array) => void) => {
    const pose = createLegPose();
    const mesh = new Float64Array(4 * MESH_FLOATS);
    writeChainMesh(pose, legParents, legChain, mesh);
    const before = new Float64Array(mesh);
    const twoBone = new Float64Array(TWO_BONE_FLOATS);
    set(twoBone);
    solveTwoBonePole(pose, legParents, mesh, 0, 1, 3, twoBone);
    const check = new Float64Array(4 * MESH_FLOATS);
    writeChainMesh(pose, legParents, legChain, check);
    return { pose, before, check, twoBone };
  };
  const setTarget = (twoBone: Float64Array, x: number, y: number, z: number) => {
    twoBone[TWO_BONE.TARGET_X] = x;
    twoBone[TWO_BONE.TARGET_Y] = y;
    twoBone[TWO_BONE.TARGET_Z] = z;
  };
  /** The knee's side: its offset from the hip-foot line, a unit vector */
  const kneeSide = (mesh: Float64Array) => {
    const hip = positionOf(mesh, 0);
    const line = positionOf(mesh, 3).sub(hip).normalize();
    const toKnee = positionOf(mesh, 1).sub(hip);
    return toKnee.sub(line.multiplyScalar(toKnee.dot(line))).normalize();
  };

  test('without a pole: as solveTwoBone, the twist bone between left as it was', () => {
    const { pose, before, check, twoBone } = solveLeg((t) => setTarget(t, 0.3, 0.3, 0.2));
    expect(twoBone[TWO_BONE.MISS]).toBe(0);
    expect(positionOf(check, 3).distanceTo(new THREE.Vector3(0.3, 0.3, 0.2))).toBeLessThan(1e-5);
    expect(apart(localOf(pose, 2), axisAngle(Y, 40 * DEG))).toBeLessThan(1e-7);
    expect(apart(rotationOf(check, 3), rotationOf(before, 3))).toBeLessThan(1e-6);
    const plain = createLegPose();
    const mesh = new Float64Array(before);
    solveTwoBone(plain, legParents, mesh, 0, 1, 3, Float64Array.of(0.3, 0.3, 0.2), 0);
    for (let i = 0; i < plain.length; i++) expect(pose[i]).toBeCloseTo(plain[i], 6);
  });

  test('a pole point: the knee bends toward it, the end on the target', () => {
    const { check } = solveLeg((t) => {
      setTarget(t, 0.2, 0.3, 0);
      t[TWO_BONE.POLE] = TWO_BONE_POLE.POINT;
      t[TWO_BONE.POLE_X] = -2;
      t[TWO_BONE.POLE_Y] = 0.6;
      t[TWO_BONE.POLE_Z] = 1;
    });
    expect(positionOf(check, 3).distanceTo(new THREE.Vector3(0.2, 0.3, 0))).toBeLessThan(1e-5);
    const hip = positionOf(check, 0);
    const line = new THREE.Vector3(0.2, 0.3, 0).sub(hip).normalize();
    const toPole = new THREE.Vector3(-2, 0.6, 1).sub(hip);
    const poleSide = toPole.sub(line.clone().multiplyScalar(toPole.dot(line))).normalize();
    expect(kneeSide(check).dot(poleSide)).toBeCloseTo(1, 5);
  });

  test('a pole direction: the knee bends that way', () => {
    const { check } = solveLeg((t) => {
      setTarget(t, 0, 0.3, 0);
      t[TWO_BONE.POLE] = TWO_BONE_POLE.DIRECTION;
      t[TWO_BONE.POLE_X] = -1;
    });
    expect(kneeSide(check).dot(new THREE.Vector3(-1, 0, 0))).toBeCloseTo(1, 5);
  });

  test('the soft reach: near full extension the end lags, the knee never straight', () => {
    // The target at the leg's whole length below the hip
    const hard = solveLeg((t) => setTarget(t, 0, 0, 0)).twoBone;
    expect(hard[TWO_BONE.MISS]).toBeCloseTo(1 - MAX_EXTENSION, 6);
    const { twoBone, check } = solveLeg((t) => {
      setTarget(t, 0, 0, 0);
      t[TWO_BONE.SOFT] = 0.1;
    });
    // At the start of the ease plus its share: start + soft × (1 − e⁻¹)
    expect(twoBone[TWO_BONE.MISS]).toBeCloseTo(0.1 - 0.1 * (1 - Math.exp(-1)), 6);
    expect(positionOf(check, 3).distanceTo(new THREE.Vector3(0, 0, 0))).toBeCloseTo(
      twoBone[TWO_BONE.MISS],
      5
    );
    // Closer than the ease's start: reached
    const near = solveLeg((t) => {
      setTarget(t, 0, 0.2, 0);
      t[TWO_BONE.SOFT] = 0.1;
    }).twoBone;
    expect(near[TWO_BONE.MISS]).toBe(0);
  });

  test('a matched end: the end takes the given rotation in the root’s space', () => {
    const wanted = axisAngle(new THREE.Vector3(1, 1, 0).normalize(), 50 * DEG);
    const { check } = solveLeg((t) => {
      setTarget(t, 0.3, 0.3, 0.2);
      t[TWO_BONE.MATCH] = 1;
      t.set(wanted.toArray(), TWO_BONE.END_QX);
    });
    expect(apart(rotationOf(check, 3), wanted)).toBeLessThan(1e-6);
  });

  test('past its reach: straight toward the target', () => {
    const { check, twoBone } = solveLeg((t) => setTarget(t, 2, 1, 0));
    const reach = positionOf(check, 3).sub(positionOf(check, 0));
    expect(reach.normalize().dot(X)).toBeCloseTo(1, 3);
    expect(twoBone[TWO_BONE.MISS]).toBeCloseTo(2 - MAX_EXTENSION, 5);
  });
});

describe('no allocation', () => {
  /** The heap's growth over many solves after a warm-up, with collections before (`gc` exposed) */
  const measure = (solveOnce: (i: number) => void) => {
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    for (let i = 0; i < 20_000; i++) solveOnce(i);
    gc();
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < 20_000; i++) solveOnce(i);
    return process.memoryUsage().heapUsed - before;
  };
  // A boxed double a solve would be 20 000 × 16 B: 320 KB
  const MAX_GROWTH = 64 * 1024;

  test('the chain solvers and the limits', () => {
    const limits = createLimits(4, { kind: 'SWING_TWIST', swing: 60 * DEG, twist: [-0.3, 0.3] });
    const hinges = createLimits(4, { kind: 'HINGE', axis: [1, 0, 0], twist: [-2, 2] });
    const pose = createChainPose();
    const start = createChainPose();
    const mesh = new Float64Array(4 * MESH_FLOATS);
    const targets = Float64Array.of(0.6, 0.4, 0.5, -0.3, 0.9, 0.2, 2, 0, 1);
    const solve = createSolve(10, 0);
    const growth = measure((i) => {
      pose.set(start);
      writeChainMesh(pose, chainParents, chainPath, mesh);
      const to = (i % 3) * 3;
      if (i & 1)
        solveCcd(pose, chainParents, chainRest, mesh, chainPath, hinges, targets, to, solve);
      else solveFabrik(pose, chainParents, chainRest, mesh, chainPath, limits, targets, to, solve);
    });
    expect(growth).toBeLessThan(MAX_GROWTH);
  });

  test('the two-bone solve with a pole', () => {
    const pose = createChainPose();
    const start = createChainPose();
    const mesh = new Float64Array(4 * MESH_FLOATS);
    const twoBone = new Float64Array(TWO_BONE_FLOATS);
    twoBone[TWO_BONE.POLE] = TWO_BONE_POLE.DIRECTION;
    twoBone[TWO_BONE.POLE_Z] = 1;
    twoBone[TWO_BONE.SOFT] = 0.05;
    const growth = measure((i) => {
      pose.set(start);
      writeChainMesh(pose, chainParents, chainPath, mesh);
      twoBone[TWO_BONE.TARGET_X] = 0.1 * (i % 7);
      twoBone[TWO_BONE.TARGET_Y] = 0.5;
      solveTwoBonePole(pose, chainParents, mesh, 1, 2, 3, twoBone);
    });
    expect(growth).toBeLessThan(MAX_GROWTH);
  });
});
