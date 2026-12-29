/**
 * p401 Phase 6's IK bench (`ikBench.ts`): the IK modifiers' solves as the runtime runs them
 * (`graph/IkModifiers.ts`' `applyChainIk` and `applyTwoBoneIk`: the chain's mesh written from the
 * pose, then the solver), on the toolkit's rigs, each solve from the case's start pose toward one
 * of its seeded targets. A case is plain data the CLI prepares in Node (the bones, the limits'
 * records, the settings, the targets), so the same case runs in Node and, bundled, in a page.
 * Browser-safe: no Node module.
 */
import {
  IK_SOLVE,
  solveCcd,
  solveFabrik,
  solveTwoBonePole,
  TWO_BONE,
} from '../../src/_engine/features/animation/graph/PoseIK';
import { MESH_FLOATS, writeChainMesh } from '../../src/_engine/features/animation/graph/PoseMath';

/** One `CHAIN_IK` of a case, as its attach sets it up */
export type IkBenchChain = {
  solver: 'CCD' | 'FABRIK';
  /** The path, `from` first */
  path: number[];
  /** The path's ancestors and the path, parents first: the bones the mesh is written for */
  chain: number[];
  /** The path's joint limits' records, in the path's order */
  limits: number[];
  /** The `IK_SOLVE` settings */
  solve: number[];
  /** Metres over the case's target this chain reaches for (the arm's wrist over its grip) */
  lift: number;
};

/** A `TWO_BONE_IK` of a case */
export type IkBenchTwoBone = {
  upper: number;
  lower: number;
  end: number;
  /** The end's ancestors and the end, parents first */
  chain: number[];
  /** The `TWO_BONE` settings (the target written per solve) */
  twoBone: number[];
};

/** A case: a rig's pose, its modifiers in order, and the targets (x, y, z each, the rig's space) */
export type IkBenchCase = {
  name: string;
  parents: number[];
  restTRS: number[];
  startTRS: number[];
  chains: IkBenchChain[];
  twoBone?: IkBenchTwoBone;
  targets: number[];
};

/** A case's figures: the last modifier's miss, the iterations of all its chains, µs a solve of
 * them all (a frame's) */
export type IkBenchResult = {
  name: string;
  missMean: number;
  missP95: number;
  missMax: number;
  iterationsMean: number;
  us: number;
};

/** A round's length for the timing: the passes over the targets to fill it */
const ROUND_MS = 20;

/** A case set up once: its arrays, and a function solving toward one target */
const createRunner = (input: IkBenchCase) => {
  const parents = Int16Array.from(input.parents);
  const rest = Float32Array.from(input.restTRS);
  const start = Float32Array.from(input.startTRS);
  const pose = new Float32Array(start);
  const mesh = new Float64Array(input.parents.length * MESH_FLOATS);
  const targets = Float64Array.from(input.targets);
  const target = new Float64Array(3);
  const chains = input.chains.map((chain) => ({
    isCcd: chain.solver === 'CCD',
    path: Int16Array.from(chain.path),
    chain: Int16Array.from(chain.chain),
    limits: Float64Array.from(chain.limits),
    solve: Float64Array.from(chain.solve),
    lift: chain.lift,
  }));
  const twoBone = input.twoBone && {
    ...input.twoBone,
    chain: Int16Array.from(input.twoBone.chain),
    twoBone: Float64Array.from(input.twoBone.twoBone),
  };
  const result = new Float64Array(2);
  /** Solves toward the target at `t` (its offset): the miss and the iterations into `result` */
  const run = (t: number) => {
    pose.set(start);
    let iterations = 0;
    let miss = 0;
    for (let c = 0; c < chains.length; c++) {
      const chain = chains[c];
      target[0] = targets[t];
      target[1] = targets[t + 1] + chain.lift;
      target[2] = targets[t + 2];
      writeChainMesh(pose, parents, chain.chain, mesh);
      if (chain.isCcd) {
        solveCcd(pose, parents, rest, mesh, chain.path, chain.limits, target, 0, chain.solve);
      } else {
        solveFabrik(pose, parents, rest, mesh, chain.path, chain.limits, target, 0, chain.solve);
      }
      iterations += chain.solve[IK_SOLVE.ITERATIONS_USED];
      miss = chain.solve[IK_SOLVE.MISS];
    }
    if (twoBone) {
      const settings = twoBone.twoBone;
      settings[TWO_BONE.TARGET_X] = targets[t];
      settings[TWO_BONE.TARGET_Y] = targets[t + 1];
      settings[TWO_BONE.TARGET_Z] = targets[t + 2];
      writeChainMesh(pose, parents, twoBone.chain, mesh);
      solveTwoBonePole(pose, parents, mesh, twoBone.upper, twoBone.lower, twoBone.end, settings);
      miss = settings[TWO_BONE.MISS];
    }
    result[0] = miss;
    result[1] = iterations;
  };
  return { run, result, count: targets.length / 3 };
};

/** Runs a case: its misses and iterations over every target, then the median µs a solve of
 * `rounds` rounds, each `ROUND_MS` of passes over the targets after three passes' warm-up */
export const runIkBenchCase = (input: IkBenchCase, rounds: number): IkBenchResult => {
  const { run, result, count } = createRunner(input);
  const misses: number[] = [];
  let iterations = 0;
  for (let i = 0; i < count; i++) {
    run(i * 3);
    misses.push(result[0]);
    iterations += result[1];
  }
  misses.sort((a, b) => a - b);
  const warmStart = performance.now();
  for (let w = 0; w < 3; w++) for (let i = 0; i < count; i++) run(i * 3);
  const passMs = (performance.now() - warmStart) / 3;
  const passes = Math.max(1, Math.ceil(ROUND_MS / Math.max(passMs, 0.01)));
  const times: number[] = [];
  for (let r = 0; r < rounds; r++) {
    const begin = performance.now();
    for (let pass = 0; pass < passes; pass++) for (let i = 0; i < count; i++) run(i * 3);
    times.push(((performance.now() - begin) * 1000) / (count * passes));
  }
  times.sort((a, b) => a - b);
  return {
    name: input.name,
    missMean: misses.reduce((sum, m) => sum + m, 0) / count,
    missP95: misses[Math.floor(count * 0.95)],
    missMax: misses[count - 1],
    iterationsMean: iterations / count,
    us: times[Math.floor(rounds / 2)],
  };
};
