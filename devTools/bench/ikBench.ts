/**
 * p401 Phase 6's IK bench: the IK modifiers' solves (`ikBenchCases.ts`) on the toolkit's rigs, in
 * Node and in a headless Chromium (the cases bundled and minified by esbuild into a blank page: CPU
 * only, no dev server), each solve from the case's start pose toward one of its seeded targets:
 * - `arm`: the robot arm's graph (`roboticArm.animGraph.json`), its three CCD `CHAIN_IK`s with the
 *   rig JSON's limits, from `Idle_Loop`'s first frame, toward points in the IK reach example's
 *   band (0.06-0.5 m up, 0.45-1.1 m out, all round), the wrist's target 0.24 m over the grip's;
 * - `tentacle`: `tentacle_01` to `tentacle_12`, its tip 0.125 m along the last (a 1.5 m chain),
 *   from its `Idle_Loop`, toward points 0.3-0.9 of its reach above its base: FABRIK with free
 *   joints, FABRIK with a cone at each joint (`--cone`, by bone name, as a rig JSON's), and CCD with
 *   the cones;
 * - `leg`: the UAL mannequin's left leg (`TWO_BONE_IK` by its rig's roles, the knee's pole
 *   forward), from `ualHumanoid`'s `Idle_Loop`, toward points round where the foot stands.
 * Every chain at the defaults its graph or the modifier gives (10 iterations, 1 mm).
 *
 *   npx tsx devTools/bench/ikBench.ts [--cases arm,tentacle,tentacleCones,tentacleCcd,leg]
 *     [--targets 200] [--rounds 15] [--seed 401] [--iterations <n>] [--cone 30] [--no-browser]
 *     [--headed] [--json <file>]
 *
 * `--cone` is the tentacle's cones' half-angle in degrees (30: FABRIK stalls short of targets CCD
 * reaches with more iterations; from 45-60 it converges). `--iterations` gives every chain that
 * many (the arm's turret keeps its one), to see how a solver converges.
 *
 * Output: `.cache/bench/progress.log` too.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { RigJointLimitDef } from 'aekasha/animation';
import type { AnimChainIkDef } from '../../src/_engine/features/animation/graph/AnimGraphTypes';
import { createRigJointLimits } from '../../src/_engine/features/animation/graph/JointLimits';
import {
  IK_SOLVE,
  IK_SOLVE_FLOATS,
  JOINT_LIMIT_FLOATS,
  TWO_BONE,
  TWO_BONE_FLOATS,
  TWO_BONE_POLE,
} from '../../src/_engine/features/animation/graph/PoseIK';
import {
  MESH,
  MESH_FLOATS,
  writeChainMesh,
} from '../../src/_engine/features/animation/graph/PoseMath';
import { AnimGraphAssetSchema, RigAssetSchema } from '../../src/_engine/schemas';
import { ROOT, SRC_DIR } from '../paths';
import { out, setProgressLogFile } from '../progressLog';
import { launchChromium } from '../verify/browser';
import { runIkBenchCase, type IkBenchCase, type IkBenchResult } from './ikBenchCases';
import { readGlbRigAsync } from './ikSpikeRig';
import type { IkSpikeRig } from './ikSpikeCases';

const TOOLKIT = path.join(SRC_DIR, 'toolkit');
const ARM_DIR = path.join(TOOLKIT, 'models/machines/roboticArm');
const CASE_NAMES = ['arm', 'tentacle', 'tentacleCones', 'tentacleCcd', 'leg'] as const;
type CaseName = (typeof CASE_NAMES)[number];

const readArgs = (argv: string[]) => {
  const get = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const cases = (get('cases') ?? CASE_NAMES.join(',')).split(',') as CaseName[];
  const unknown = cases.filter((name) => !CASE_NAMES.includes(name));
  if (unknown.length) throw new Error(`Unknown cases: ${unknown.join(', ')}`);
  return {
    cases,
    targets: Number(get('targets') ?? 200),
    rounds: Number(get('rounds') ?? 15),
    seed: Number(get('seed') ?? 401),
    iterations: get('iterations') === undefined ? null : Number(get('iterations')),
    cone: Number(get('cone') ?? 30),
    browser: !argv.includes('--no-browser'),
    headed: argv.includes('--headed'),
    json: get('json'),
  };
};

const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));

/** A small seeded stream (mulberry32), as the spike's */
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

const boneOf = (rig: IkSpikeRig, name: string) => {
  const bone = rig.names.indexOf(name);
  if (bone < 0) throw new Error(`No bone ${name}`);
  return bone;
};

/** The path from `to` up to `from`, `from` first, and its ancestors and itself, parents first */
const getPath = (rig: IkSpikeRig, from: string, to: string) => {
  const top = boneOf(rig, from);
  const path: number[] = [];
  for (let b = boneOf(rig, to); b >= 0; b = rig.parents[b]) {
    path.unshift(b);
    if (b === top) break;
  }
  if (path[0] !== top) throw new Error(`${to} isn't below ${from}`);
  return { path, chain: getAncestry(rig, path) };
};

/** `path`'s ancestors then `path`, parents first */
const getAncestry = (rig: IkSpikeRig, path: number[]) => {
  const above: number[] = [];
  for (let b = rig.parents[path[0]]; b >= 0; b = rig.parents[b]) above.unshift(b);
  return [...above, ...path];
};

/** A bone's position in the rig's space in the rig's start pose */
const getStartPosition = (rig: IkSpikeRig, bone: number) => {
  const parents = Int16Array.from(rig.parents);
  const mesh = new Float64Array(rig.names.length * MESH_FLOATS);
  writeChainMesh(
    Float32Array.from(rig.startTRS),
    parents,
    Int16Array.from(getAncestry(rig, [bone])),
    mesh
  );
  const o = bone * MESH_FLOATS;
  return [mesh[o + MESH.X], mesh[o + MESH.Y], mesh[o + MESH.Z]];
};

/** A chain's records from the rig's, in the path's order */
const getPathLimits = (records: Float64Array, path: number[]) =>
  path.flatMap((bone) =>
    Array.from(records.subarray(bone * JOINT_LIMIT_FLOATS, (bone + 1) * JOINT_LIMIT_FLOATS))
  );

/** A chain's `IK_SOLVE` settings */
const getSolve = (iterations: number, tolerance: number, tip: number[], maxStep = 0) => {
  const solve = new Array<number>(IK_SOLVE_FLOATS).fill(0);
  solve[IK_SOLVE.ITERATIONS] = iterations;
  solve[IK_SOLVE.TOLERANCE] = tolerance;
  solve[IK_SOLVE.MAX_STEP] = maxStep;
  solve[IK_SOLVE.TIP_X] = tip[0];
  solve[IK_SOLVE.TIP_Y] = tip[1];
  solve[IK_SOLVE.TIP_Z] = tip[2];
  return solve;
};

const toCase = (
  name: string,
  rig: IkSpikeRig,
  rest: Omit<IkBenchCase, 'name' | 'parents' | 'restTRS' | 'startTRS'>
): IkBenchCase => ({
  name,
  parents: rig.parents,
  restTRS: rig.restTRS,
  startTRS: rig.startTRS,
  ...rest,
});

/** The arm's graph's three CHAIN_IKs, toward points in the example's band */
const createArmCaseAsync = async (count: number, seed: number) => {
  const rig = await readGlbRigAsync(path.join(ARM_DIR, 'roboticArm.glb'), { name: 'Idle_Loop' });
  const graph = AnimGraphAssetSchema.parse(
    readJson(path.join(ARM_DIR, 'roboticArm.animGraph.json'))
  );
  const rigJson = RigAssetSchema.parse(readJson(path.join(ARM_DIR, 'roboticArm.rig.json')));
  const records = createRigJointLimits(
    {
      names: rig.names,
      parents: Int16Array.from(rig.parents),
      restTRS: Float32Array.from(rig.restTRS),
    },
    {},
    rigJson.limits
  );
  const grip = rigJson.sockets!.grip.position!;
  const defs = (graph.modifiers ?? []) as AnimChainIkDef[];
  const chains = defs.map((def, c) => {
    const { path: bones, chain } = getPath(rig, def.from, def.to);
    const tip = Array.isArray(def.tip)
      ? [...def.tip]
      : typeof def.tip === 'string'
        ? [grip.x ?? 0, grip.y ?? 0, grip.z ?? 0]
        : [0, 0, 0];
    return {
      solver: def.solver,
      path: bones,
      chain,
      limits: getPathLimits(records, bones),
      solve: getSolve(def.iterations ?? 10, def.tolerance ?? 0.001, tip, def.maxStep ?? 0),
      // The turret's and the arm's target is the wrist's pivot over the grip point
      lift: c < defs.length - 1 ? grip.y ?? 0 : 0,
    };
  });
  const random = createRandom(seed);
  const targets: number[] = [];
  for (let i = 0; i < count; i++) {
    const y = 0.06 + random() * 0.44;
    const r = 0.45 + random() * 0.65;
    const a = random() * 2 * Math.PI;
    targets.push(r * Math.sin(a), y, r * Math.cos(a));
  }
  return toCase('arm', rig, { chains, targets });
};

/** The tentacle as one chain, its joints free or each a 30° cone, toward points above its base */
const createTentacleCaseAsync = async (
  name: CaseName,
  count: number,
  seed: number,
  solver: 'FABRIK' | 'CCD',
  cone: number | null
) => {
  const rig = await readGlbRigAsync(path.join(TOOLKIT, 'models/creatures/tentacle/tentacle.glb'), {
    name: 'Idle_Loop',
  });
  const { path: bones, chain } = getPath(rig, 'tentacle_01', 'tentacle_12');
  const limits: Record<string, RigJointLimitDef> = {};
  if (cone !== null) for (const bone of bones) limits[rig.names[bone]] = { swing: cone };
  const records = createRigJointLimits(
    {
      names: rig.names,
      parents: Int16Array.from(rig.parents),
      restTRS: Float32Array.from(rig.restTRS),
    },
    {},
    limits
  );
  const reach = 12 * 0.125;
  const [bx, by, bz] = getStartPosition(rig, bones[0]);
  const random = createRandom(seed);
  const targets: number[] = [];
  while (targets.length < count * 3) {
    const u = random() * 2 - 1;
    const phi = random() * 2 * Math.PI;
    const s = Math.sqrt(1 - u * u);
    const r = reach * (0.3 + random() * 0.6);
    const y = by + u * r;
    if (y < 0.05) continue;
    targets.push(bx + s * Math.cos(phi) * r, y, bz + s * Math.sin(phi) * r);
  }
  return toCase(name, rig, {
    chains: [
      {
        solver,
        path: bones,
        chain,
        limits: getPathLimits(records, bones),
        solve: getSolve(10, 0.001, [0, 0.125, 0]),
        lift: 0,
      },
    ],
    targets,
  });
};

/** The UAL mannequin's left leg by its roles, the knee's pole forward, toward points round its
 * foot: up to 0.35 m up, 0.15 m either side, 0.2 m back to 0.25 m ahead */
const createLegCaseAsync = async (count: number, seed: number) => {
  const dir = path.join(TOOLKIT, 'models/characters/ualMannequin');
  const rig = await readGlbRigAsync(path.join(dir, 'ualMannequin.glb'), {
    name: 'Idle_Loop',
    file: path.join(TOOLKIT, 'animations/ualHumanoid/ualHumanoid.glb'),
  });
  const { roles } = RigAssetSchema.parse(readJson(path.join(dir, 'ualMannequin.rig.json')));
  const upper = boneOf(rig, roles.LEFT_UPPER_LEG!);
  const lower = boneOf(rig, roles.LEFT_LOWER_LEG!);
  const end = boneOf(rig, roles.LEFT_FOOT!);
  const twoBone = new Array<number>(TWO_BONE_FLOATS).fill(0);
  twoBone[TWO_BONE.POLE] = TWO_BONE_POLE.DIRECTION;
  twoBone[TWO_BONE.POLE_Z] = 1;
  const [fx, fy, fz] = getStartPosition(rig, end);
  const random = createRandom(seed);
  const targets: number[] = [];
  for (let i = 0; i < count; i++) {
    targets.push(fx + (random() - 0.5) * 0.3, fy + random() * 0.35, fz - 0.2 + random() * 0.45);
  }
  return toCase('leg', rig, {
    chains: [],
    twoBone: { upper, lower, end, chain: getAncestry(rig, [end]), twoBone },
    targets,
  });
};

const createCaseAsync = (name: CaseName, count: number, seed: number, cone: number) => {
  switch (name) {
    case 'arm':
      return createArmCaseAsync(count, seed);
    case 'tentacle':
      return createTentacleCaseAsync(name, count, seed, 'FABRIK', null);
    case 'tentacleCones':
      return createTentacleCaseAsync(name, count, seed, 'FABRIK', cone);
    case 'tentacleCcd':
      return createTentacleCaseAsync(name, count, seed, 'CCD', cone);
    case 'leg':
      return createLegCaseAsync(count, seed);
  }
};

/** What each case is, for the table */
const DESCRIPTIONS: Record<CaseName, string> = {
  arm: 'robot arm, 3 CHAIN_IK (CCD), 1 + 4 + 2 bones',
  tentacle: 'tentacle, CHAIN_IK (FABRIK), 12 bones, free',
  tentacleCones: 'tentacle, CHAIN_IK (FABRIK), 12 bones, cones',
  tentacleCcd: 'tentacle, CHAIN_IK (CCD), 12 bones, cones',
  leg: 'UAL leg, TWO_BONE_IK, a pole',
};

/** The cases as one minified script defining `window.ikBench` */
const bundleCasesAsync = async () => {
  const result = await build({
    entryPoints: [path.join(ROOT, 'devTools/bench/ikBenchCases.ts')],
    bundle: true,
    minify: true,
    format: 'iife',
    globalName: 'ikBench',
    platform: 'browser',
    target: 'es2022',
    write: false,
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
};

const runInBrowserAsync = async (cases: IkBenchCase[], rounds: number, headed: boolean) => {
  const script = await bundleCasesAsync();
  const browser = await launchChromium({ useWebGL: false, headed });
  try {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><title>ikBench</title>');
    await page.addScriptTag({ content: script });
    const version = browser.version();
    const results = await page.evaluate(
      ({ cases, rounds }) => {
        type Cases = typeof import('./ikBenchCases');
        const bench = (window as unknown as { ikBench: Cases }).ikBench;
        return cases.map((input) => bench.runIkBenchCase(input, rounds));
      },
      { cases, rounds }
    );
    return { version, results };
  } finally {
    await browser.close();
  }
};

const mm = (m: number) => `${(m * 1000).toFixed(2)} mm`;

const printTable = (node: IkBenchResult[], browser: IkBenchResult[] | null) => {
  out('\n| case | iterations | miss mean | p95 | max | µs (Node) | µs (Chromium) |', true);
  out('|---|---|---|---|---|---|---|', true);
  node.forEach((result, i) => {
    const name = DESCRIPTIONS[result.name as CaseName];
    const chromium = browser ? browser[i].us.toFixed(2) : '';
    out(
      `| ${name} | ${result.iterationsMean.toFixed(1)} | ${mm(result.missMean)} | ${mm(result.missP95)} | ${mm(result.missMax)} | ${result.us.toFixed(2)} | ${chromium} |`,
      true
    );
  });
};

const mainAsync = async () => {
  const args = readArgs(process.argv.slice(2));
  setProgressLogFile(path.join(ROOT, '.cache/bench/progress.log'));
  out(
    `ikBench: ${args.cases.join(', ')}, ${args.targets} targets each (seed ${args.seed}), ${args.rounds} rounds${args.iterations === null ? '' : `, ${args.iterations} iterations a chain`}`,
    true
  );
  const cases: IkBenchCase[] = [];
  for (const name of args.cases)
    cases.push(await createCaseAsync(name, args.targets, args.seed, args.cone));
  if (args.iterations !== null) {
    for (const input of cases) {
      for (const chain of input.chains) {
        // The arm's turret is one iteration by design: it only turns the plane
        if (chain.solve[IK_SOLVE.ITERATIONS] > 1)
          chain.solve[IK_SOLVE.ITERATIONS] = args.iterations;
      }
    }
  }
  const node = cases.map((input) => runIkBenchCase(input, args.rounds));
  let browser: { version: string; results: IkBenchResult[] } | null = null;
  if (args.browser) browser = await runInBrowserAsync(cases, args.rounds, args.headed);
  printTable(node, browser?.results ?? null);
  out(
    `(Node ${process.version}${browser ? `; Chromium ${browser.version}, headless: ${!args.headed}` : ''}; the miss is the last modifier's, the iterations every chain's)`,
    true
  );
  if (args.json) {
    fs.writeFileSync(args.json, JSON.stringify({ node, browser }, null, 2));
    out(`Wrote ${args.json}`, true);
  }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mainAsync().catch((err) => {
    out(String(err?.stack ?? err), true);
    process.exit(2);
  });
}
