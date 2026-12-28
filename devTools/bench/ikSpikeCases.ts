/**
 * p401 Phase 0's spike (`ikSpike.ts`): the robot arm's chain (turret → arm1 → arm2 → arm3 →
 * wrist: a yaw, two pitch hinges and a roll, the wrist's origin the tip) solved toward the same
 * seeded targets by our `solveCcd` (`graph/PoseIK.ts`) and by three's `CCDIKSolver` on a copy of
 * the bones (the pose's TRS copied in, the links' rotations copied out, as an engine use would have
 * to), each from the arm's start pose. Browser-safe (no Node module): `ikSpike.ts` runs it in Node
 * and bundles it into a page; `ikSpike.bench.ts` times it under Vitest.
 */
import { Bone, BufferGeometry, MeshBasicMaterial, Skeleton, SkinnedMesh, Vector3 } from 'three';
import { CCDIKSolver, type IK } from 'three/addons/animation/CCDIKSolver.js';
import {
  CCD_LINK,
  CCD_LINK_FLOATS,
  IK_SOLVE,
  IK_SOLVE_FLOATS,
  JOINT_KIND,
  solveCcd,
} from '../../src/_engine/features/animation/graph/PoseIK';
import { MESH_FLOATS, writeChainMesh } from '../../src/_engine/features/animation/graph/PoseMath';

/** A rig as plain arrays: joints' names, parents (-1 a top bone), 10 floats a bone each pose */
export type IkSpikeRig = {
  names: string[];
  parents: number[];
  restTRS: number[];
  /** The pose the solves start from */
  startTRS: number[];
};

/** What a run solves: the iterations (no tolerance, so both solvers do as many), the targets */
export type IkSpikeOptions = {
  iterations: number;
  targets: number;
  seed: number;
  /** Our tolerance (metres) for the convergence row; the comparison runs at 0 */
  tolerance: number;
};

export const IK_SPIKE_DEFAULTS: IkSpikeOptions = {
  iterations: 10,
  targets: 200,
  seed: 401,
  tolerance: 0.001,
};

/** The chain's bones, the top first, the tip's bone last */
const PATH = ['turret', 'arm1', 'arm2', 'arm3', 'wrist'];
const DEG = Math.PI / 180;
/** Each path bone's hinge (the arm's joints): its axis and range, radians from the rest pose */
const HINGES: { axis: [number, number, number]; min: number; max: number }[] = [
  { axis: [0, 1, 0], min: -Math.PI, max: Math.PI },
  { axis: [1, 0, 0], min: -100 * DEG, max: 100 * DEG },
  { axis: [1, 0, 0], min: -150 * DEG, max: 150 * DEG },
  { axis: [0, 1, 0], min: -Math.PI, max: Math.PI },
  // The wrist: a link of ours only (the tip is its origin, so it never turns; three's effector
  // isn't a link)
  { axis: [1, 0, 0], min: -120 * DEG, max: 120 * DEG },
];
/** The arm1 joint, the reach's centre, and how far its chain reaches (arm2 + arm3 + wrist) */
const SHOULDER = [0, 0.3, 0];
const REACH = 1.32;
/** A share of the targets past the reach */
const OUT_OF_REACH = 0.1;

/** A small seeded stream (mulberry32): the same targets in Node and in the browser */
const createRandom = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** The targets: points around the shoulder within its reach (above the floor), some past it */
export const createIkSpikeTargets = (opts: IkSpikeOptions) => {
  const random = createRandom(opts.seed);
  const targets = new Float64Array(opts.targets * 3);
  for (let i = 0; i < opts.targets; i++) {
    const far = random() < OUT_OF_REACH;
    const r = far ? REACH * (1.1 + random() * 0.4) : REACH * (0.3 + random() * 0.65);
    let x = 0;
    let y = -1;
    let z = 0;
    while (SHOULDER[1] + y * r < 0.05) {
      const u = random() * 2 - 1;
      const phi = random() * 2 * Math.PI;
      const s = Math.sqrt(1 - u * u);
      x = s * Math.cos(phi);
      y = u;
      z = s * Math.sin(phi);
    }
    targets[i * 3] = SHOULDER[0] + x * r;
    targets[i * 3 + 1] = SHOULDER[1] + y * r;
    targets[i * 3 + 2] = SHOULDER[2] + z * r;
  }
  return targets;
};

/** A hinge's angle (about its axis, from identity: the arm's rest) of a local rotation */
const getHingeAngle = (q: ArrayLike<number>, o: number, axis: [number, number, number]) => {
  const along = q[o] * axis[0] + q[o + 1] * axis[1] + q[o + 2] * axis[2];
  let angle = 2 * Math.atan2(along, q[o + 3]);
  angle -= 2 * Math.PI * Math.floor((angle + Math.PI) / (2 * Math.PI));
  return angle;
};

/** Ours, set up once: the pose, the chain, the links, the solve's slots */
export const createOurSolver = (rig: IkSpikeRig) => {
  const parents = Int16Array.from(rig.parents);
  const rest = Float32Array.from(rig.restTRS);
  const start = Float32Array.from(rig.startTRS);
  const pose = new Float32Array(start);
  const path = Int16Array.from(PATH.map((name) => rig.names.indexOf(name)));
  // The path and its ancestors, parents first
  const chain = Int16Array.from([rig.names.indexOf('base'), ...path]);
  const mesh = new Float64Array(rig.names.length * MESH_FLOATS);
  const links = new Float64Array(HINGES.length * CCD_LINK_FLOATS);
  HINGES.forEach((hinge, i) => {
    const l = i * CCD_LINK_FLOATS;
    links[l + CCD_LINK.KIND] = JOINT_KIND.HINGE;
    links[l + CCD_LINK.AXIS_X] = hinge.axis[0];
    links[l + CCD_LINK.AXIS_Y] = hinge.axis[1];
    links[l + CCD_LINK.AXIS_Z] = hinge.axis[2];
    links[l + CCD_LINK.MIN] = hinge.min;
    links[l + CCD_LINK.MAX] = hinge.max;
  });
  const solve = new Float64Array(IK_SOLVE_FLOATS);
  /** Solves toward the target at `targets[to..]` from the start pose; the miss in `solve` */
  const run = (targets: Float64Array, to: number, iterations: number, tolerance: number) => {
    pose.set(start);
    writeChainMesh(pose, parents, chain, mesh);
    solve[IK_SOLVE.ITERATIONS] = iterations;
    solve[IK_SOLVE.TOLERANCE] = tolerance;
    solveCcd(pose, parents, rest, mesh, path, links, targets, to, solve);
  };
  /** The compared joints. hinge angles now (the wrist left out: three. effector) */
  const readAngles = () =>
    HINGES.slice(0, -1).map((hinge, i) => getHingeAngle(pose, path[i] * 10 + 3, hinge.axis));
  return { run, readAngles, solve };
};

/** Three's, set up once on bones of its own: a skinned mesh, a target bone, the IK's links */
export const createThreeSolver = (rig: IkSpikeRig) => {
  const bones = rig.names.map((name) => Object.assign(new Bone(), { name }));
  const mesh = new SkinnedMesh(new BufferGeometry(), new MeshBasicMaterial());
  bones.forEach((bone, b) => (rig.parents[b] < 0 ? mesh : bones[rig.parents[b]]).add(bone));
  const target = new Bone();
  mesh.add(target);
  mesh.bind(new Skeleton([...bones, target]));
  const index = (name: string) => rig.names.indexOf(name);
  // The links from the tip's parent up
  const links = HINGES.slice(0, -1)
    .map((hinge, i) => ({
      index: index(PATH[i]),
      limitation: new Vector3(...hinge.axis),
      rotationMin: new Vector3(...hinge.axis.map((a) => a * hinge.min)),
      rotationMax: new Vector3(...hinge.axis.map((a) => a * hinge.max)),
    }))
    .reverse();
  const ik: IK = {
    target: bones.length,
    effector: index(PATH[PATH.length - 1]),
    links,
    iteration: 1,
  };
  const solver = new CCDIKSolver(mesh, [ik]);
  const pose = new Float32Array(rig.startTRS);
  const start = Float32Array.from(rig.startTRS);
  const tip = new Vector3();
  const targetAt = new Vector3();
  /** The pose's TRS into the bones, the solve, the links' rotations back into the pose */
  const run = (targets: Float64Array, to: number, iterations: number) => {
    pose.set(start);
    for (let b = 0; b < bones.length; b++) {
      const p = b * 10;
      bones[b].position.set(pose[p], pose[p + 1], pose[p + 2]);
      bones[b].quaternion.set(pose[p + 3], pose[p + 4], pose[p + 5], pose[p + 6]);
      bones[b].scale.set(pose[p + 7], pose[p + 8], pose[p + 9]);
    }
    target.position.set(targets[to], targets[to + 1], targets[to + 2]);
    mesh.updateMatrixWorld(true);
    ik.iteration = iterations;
    solver.update();
    for (const link of links) {
      const q = bones[link.index].quaternion;
      const p = link.index * 10 + 3;
      pose[p] = q.x;
      pose[p + 1] = q.y;
      pose[p + 2] = q.z;
      pose[p + 3] = q.w;
    }
  };
  /** The tip's distance from the target after a run */
  const getMiss = () =>
    tip
      .setFromMatrixPosition(bones[ik.effector].matrixWorld)
      .distanceTo(targetAt.setFromMatrixPosition(target.matrixWorld));
  const readAngles = () =>
    HINGES.slice(0, -1).map((hinge, i) => getHingeAngle(pose, index(PATH[i]) * 10 + 3, hinge.axis));
  return { run, readAngles, getMiss };
};

/** One solver's figures over the targets */
export type IkSpikeSolverResult = {
  /** The tip's miss (metres): the mean, the 95th percentile and the largest, within reach */
  missMean: number;
  missP95: number;
  missMax: number;
  /** Within reach, the share solved within 1 mm */
  solvedShare: number;
  /** Past the reach: the miss less the target's distance past the reach (0 straight at it) */
  farExcessMean: number;
};

export type IkSpikeResult = {
  iterations: number;
  ours: IkSpikeSolverResult;
  three: IkSpikeSolverResult;
  /** Of the targets within reach both solved within 1 mm, the share where they found the same
   * pose (the yaw and the two pitches within 1°; arm3's roll left out: it doesn't move the tip),
   * and the joints' mean difference (degrees) there */
  sameShare: number;
  sameAngleDiffMean: number;
  /** Ours with the tolerance: the iterations it took on average and its misses */
  converged: IkSpikeSolverResult & { iterationsMean: number };
};

const summarize = (misses: number[], far: number[]): IkSpikeSolverResult => {
  const sorted = [...misses].sort((a, b) => a - b);
  return {
    missMean: misses.reduce((sum, m) => sum + m, 0) / misses.length,
    missP95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
    missMax: sorted[sorted.length - 1],
    solvedShare: misses.filter((m) => m < 0.001).length / misses.length,
    farExcessMean: far.length ? far.reduce((sum, m) => sum + m, 0) / far.length : 0,
  };
};

/** The tip's reach from the turret's yaw axis: how far past it the target is (≤ 0 within) */
const getPastReach = (targets: Float64Array, to: number) => {
  const dx = targets[to] - SHOULDER[0];
  const dy = targets[to + 1] - SHOULDER[1];
  const dz = targets[to + 2] - SHOULDER[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - REACH;
};

/** Both solvers over the targets at the iterations: their misses and whether they agree */
export const runIkSpike = (rig: IkSpikeRig, opts: IkSpikeOptions): IkSpikeResult => {
  const targets = createIkSpikeTargets(opts);
  const ours = createOurSolver(rig);
  const three = createThreeSolver(rig);
  const misses = { ours: [] as number[], three: [] as number[], converged: [] as number[] };
  const far = { ours: [] as number[], three: [] as number[], converged: [] as number[] };
  const diffs: number[] = [];
  let bothSolved = 0;
  let used = 0;
  for (let i = 0; i < opts.targets; i++) {
    const to = i * 3;
    const past = getPastReach(targets, to);
    const isFar = past > 0;
    ours.run(targets, to, opts.iterations, 0);
    const ourMiss = ours.solve[IK_SOLVE.MISS];
    const ourAngles = ours.readAngles();
    three.run(targets, to, opts.iterations);
    const threeMiss = three.getMiss();
    const threeAngles = three.readAngles();
    ours.run(targets, to, 100, opts.tolerance);
    used += ours.solve[IK_SOLVE.ITERATIONS_USED];
    const convergedMiss = ours.solve[IK_SOLVE.MISS];
    if (isFar) {
      far.ours.push(ourMiss - past);
      far.three.push(threeMiss - past);
      far.converged.push(convergedMiss - past);
      continue;
    }
    misses.ours.push(ourMiss);
    misses.three.push(threeMiss);
    misses.converged.push(convergedMiss);
    if (ourMiss >= 0.001 || threeMiss >= 0.001) continue;
    bothSolved++;
    let largest = 0;
    let sum = 0;
    // The roll last: left out
    for (let a = 0; a < ourAngles.length - 1; a++) {
      let d = Math.abs(ourAngles[a] - threeAngles[a]);
      if (d > Math.PI) d = 2 * Math.PI - d;
      largest = Math.max(largest, d / DEG);
      sum += d / DEG;
    }
    if (largest < 1) diffs.push(sum / (ourAngles.length - 1));
  }
  return {
    iterations: opts.iterations,
    ours: summarize(misses.ours, far.ours),
    three: summarize(misses.three, far.three),
    sameShare: bothSolved ? diffs.length / bothSolved : 0,
    sameAngleDiffMean: diffs.length ? diffs.reduce((sum, d) => sum + d, 0) / diffs.length : 0,
    converged: {
      ...summarize(misses.converged, far.converged),
      iterationsMean: used / opts.targets,
    },
  };
};

/** A timed round's least length (ms): a browser's clock is coarse (0.1 ms without cross-origin
 * isolation) */
const ROUND_MS = 20;

/** The time a solve (µs, the median of `rounds` rounds, each over every target as many times as
 * fill `ROUND_MS`), each solver warmed first */
export const timeIkSpike = (
  rig: IkSpikeRig,
  opts: IkSpikeOptions & { rounds: number }
): { ours: number; three: number; oursConverged: number } => {
  const targets = createIkSpikeTargets(opts);
  const ours = createOurSolver(rig);
  const three = createThreeSolver(rig);
  const time = (solveOne: (to: number) => void) => {
    const warmStart = performance.now();
    for (let w = 0; w < 3; w++) for (let i = 0; i < opts.targets; i++) solveOne(i * 3);
    const passMs = (performance.now() - warmStart) / 3;
    const passes = Math.max(1, Math.ceil(ROUND_MS / Math.max(passMs, 0.01)));
    const rounds: number[] = [];
    for (let r = 0; r < opts.rounds; r++) {
      const start = performance.now();
      for (let pass = 0; pass < passes; pass++) {
        for (let i = 0; i < opts.targets; i++) solveOne(i * 3);
      }
      rounds.push(((performance.now() - start) * 1000) / (opts.targets * passes));
    }
    return rounds.sort((a, b) => a - b)[Math.floor(rounds.length / 2)];
  };
  return {
    ours: time((to) => ours.run(targets, to, opts.iterations, 0)),
    three: time((to) => three.run(targets, to, opts.iterations)),
    oursConverged: time((to) => ours.run(targets, to, 100, opts.tolerance)),
  };
};
