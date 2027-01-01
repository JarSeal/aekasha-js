/**
 * p406 Phase 0's Node sweep (docs/plans/p406_ragdoll.md S5, V1): the gym spike's hand-made 13-body
 * ragdoll (`src/app/scenes/thirdPersonGymScene/ragdollSpikeLayout.ts`) on raw Rapier in Node, the
 * way the backend makes it (spherical joints with their frames and per-axis limits through the
 * raw set, revolute ones with theirs, contacts off between joined bodies), over solver settings
 * and masses, printing S4's figures per case.
 *
 *   npx tsx devTools/bench/ragdollSpike.ts [--cases drop,pile,lie] [--iterations 4,10,20]
 *     [--pgs 1,2,4] [--masses DELEVA,UNIFORM,LIGHT_LIMBS] [--swing-caps 180] [--seeds 8]
 *     [--limit-sets ALL,NO_TWIST,NO_SWING,NO_HINGE,NONE,ANATOMICAL,ANATOMICAL_CENTRED] [--angular-dampings 0]
 *     [--joint-frictions 0] [--inertia-floors 0] [--hz 60] [--seconds 10]
 *     [--steps 600]
 *     [--plan ualMannequin,aekashaMannequin,mpfbHuman] [--mass-uniformities 0,0.5]
 *     [--spine-scales 1] [--radius-scales 1]
 *     [--json <file>]
 *
 * `--plan` (p406 Phase 2 section 2) sweeps the body plans of the toolkit's humanoids instead
 * (`createRagdollPlan` on each GLB, `ragdollSpikePlan.ts`): their bodies, masses and joints as the
 * plan makes them, standing in the plan's reference posture with the arms 10° out (the drop's
 * 20° tilt and the lying poses turned from it), lowest point 2 m up (`drop`), 1 cm (`lie`), and
 * 0.15, 0.85 and 1.55 m (`pile`). Its rows go over `--mass-uniformities` (the plan's
 * `massUniformity`: 0 de Leva's, 1 all alike), `--spine-scales` (the two spine joints' limits
 * about their centres × this) and `--radius-scales` (the plan's `radiusScale`); `--limit-sets`,
 * `--masses` and `--swing-caps` don't apply. Its `cone°` column is 0 (no p401 cone).
 *
 * The cases: `drop` (one ragdoll standing, tilted 20°, its feet 2 m up), `pile` (three lying,
 * dropped one over the other at 0.3, 1.0 and 1.7 m, turned 60° apart), `lie` (one lying 1 cm
 * over the floor). The rest window is the last 2 s (`lie`: from 2 s). Two limit columns: `axis°`,
 * how far past Rapier's own per-axis limits a joint went (what its solver holds: each axis of the
 * frame alone, a box), and `cone°`, past p401's (the swing's ellipse and the twist), the shape
 * the rig's limits mean. A row passes V1 when no body went over 30 m/s, no joint was 10° past
 * Rapier's limits at the peak or 3° at rest, no anchor gap was over 1 cm at rest, and every body
 * slept at the end or moved under 1 cm/s and 0.05 rad/s. `--swing-caps` caps the swing Rapier's
 * limits allow on either axis (degrees; the `cone°` column keeps p401's). Each row runs `--seeds`
 * times, the case turned by seed about y (the fall's direction), and gives the worst figures of
 * its runs (`asleep` summed), how many passed, and how many were pumped (a body still turning
 * over 1 rad/s at the run's end: a spin nothing damps). `--angular-dampings` is the bodies' angular damping,
 * `--joint-frictions` a velocity motor toward 0 on each joint axis (its factor, the acceleration
 * model: Rapier's default), the joints' own damping, `--inertia-floors` angular inertia added to
 * every body on each axis (kg·m²: a thin limb's about its length is ~0.001), `--hz` the step rate.
 * The time (`µs`) is the stepping a 60 Hz frame holds (two steps at 120 Hz).
 * The time is the mean of `world.step()` over the run, per 60 Hz frame. Output: `.cache/bench/progress.log` too.
 */

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import RAPIER from '@dimforge/rapier3d-compat';
import { ROOT } from '../paths';
import { out, setProgressLogFile } from '../progressLog';
import {
  SPIKE_LIMIT_SETS,
  SPIKE_MASS_CASES,
  axisAngle,
  buildSpikeRagdoll,
  createSpikeRunStats,
  mul,
  sampleSpikeRagdoll,
  type SpikeBodyState,
  type SpikeLimitSet,
  type SpikeMassCase,
  type SpikeRagdoll,
  type SpikeRunStats,
} from '../../src/app/scenes/thirdPersonGymScene/ragdollSpikeLayout';
import type { RagdollPlan } from '../../src/_engine/features/animation/ragdoll/RagdollPlan';
import { PLAN_RIGS, readRigPlanAsync, toSpikeRagdoll, type PlanRigId } from './ragdollSpikePlan';

const LOG_FILE = path.join(ROOT, '.cache/bench/progress.log');
const CASES = ['drop', 'pile', 'lie'] as const;
type SpikeCase = (typeof CASES)[number];

/** The rest window's length, seconds */
const REST_SECONDS = 2;
// The engine's RAGDOLL group (12), filtering all but CHARACTER (15)
const RAGDOLL_GROUPS = process.env.SPIKE_NO_SELF
  ? (((1 << 12) << 16) | (0xffff & ~(1 << 15) & ~(1 << 12))) >>> 0
  : (((1 << 12) << 16) | (0xffff & ~(1 << 15))) >>> 0;

// V1's limits
const MAX_SPEED = 30;
const MAX_PEAK_EXCESS = 10;
const MAX_REST_EXCESS = 3;
const MAX_REST_GAP = 0.01;
const MAX_REST_LINEAR = 0.01;
const MAX_REST_ANGULAR = 0.05;

type Args = {
  cases: SpikeCase[];
  iterations: number[];
  pgs: number[];
  masses: SpikeMassCase[];
  swingCaps: number[];
  limitSets: SpikeLimitSet[];
  angularDampings: number[];
  jointFrictions: number[];
  seeds: number;
  seconds: number;
  inertiaFloors: number[];
  hzs: number[];
  plans: PlanRigId[];
  massUniformities: number[];
  spineScales: number[];
  radiusScales: number[];
  json?: string;
};

const parseArgs = (argv: string[]): Args => {
  const get = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const list = (name: string) => get(name)?.split(',').filter(Boolean);
  const numbers = (name: string, fallback: number[]) => list(name)?.map(Number) ?? fallback;
  const cases = (list('cases') ?? [...CASES]) as SpikeCase[];
  const masses = (list('masses') ?? SPIKE_MASS_CASES) as SpikeMassCase[];
  for (const c of cases) if (!CASES.includes(c)) throw new Error(`Unknown case "${c}"`);
  for (const m of masses)
    if (!SPIKE_MASS_CASES.includes(m)) throw new Error(`Unknown masses "${m}"`);
  const limitSets = (list('limit-sets') ?? ['ALL']) as SpikeLimitSet[];
  for (const l of limitSets) {
    if (!SPIKE_LIMIT_SETS.includes(l)) throw new Error(`Unknown limit set "${l}"`);
  }
  return {
    cases,
    iterations: numbers('iterations', [4, 10, 20]),
    pgs: numbers('pgs', [1, 2, 4]),
    masses,
    swingCaps: numbers('swing-caps', [180]),
    seeds: Number(get('seeds') ?? 8),
    limitSets,
    angularDampings: numbers('angular-dampings', [0]),
    jointFrictions: numbers('joint-frictions', [0]),
    seconds: Number(get('seconds') ?? 10),
    inertiaFloors: numbers('inertia-floors', [0]),
    hzs: numbers('hz', [60]),
    plans: (list('plan') ?? []).map((id) => {
      if (!(id in PLAN_RIGS)) throw new Error(`Unknown plan rig "${id}"`);
      return id as PlanRigId;
    }),
    massUniformities: numbers('mass-uniformities', [0]),
    spineScales: numbers('spine-scales', [1]),
    radiusScales: numbers('radius-scales', [1]),
    json: get('json'),
  };
};

const X = { x: 1, y: 0, z: 0 };
const Y = { x: 0, y: 1, z: 0 };

/** A row's settings */
type Setup = {
  iterations: number;
  pgs: number;
  masses: SpikeMassCase;
  swingCap: number;
  limitSet: SpikeLimitSet;
  /** The bodies' angular damping (Rapier's, 1/s) */
  angularDamping: number;
  /** Joint friction: a velocity motor toward 0 on each angular axis, its factor (0 none) */
  jointFriction: number;
  /** Angular inertia added to every body on each axis, kg·m² (0 none) */
  inertiaFloor: number;
  /** The steps a second */
  hz: number;
  /** A rig's body plan in the spike's place */
  plan?: PlanRigId;
  /** The plan's `massUniformity` */
  massUniformity: number;
  /** The plan's spine joints' limits × this */
  spineScale: number;
  /** The plan's `radiusScale` */
  radiusScale: number;
};

/** The plans made before the runs, by `planKey` */
const plans = new Map<string, RagdollPlan>();
const planKey = ({ plan, massUniformity, radiusScale }: Setup) =>
  `${plan}/${massUniformity}/${radiusScale}`;

/** A seed's turn of the case about y (the fall's direction), radians */
const seedYaw = (seed: number, seeds: number) => (seed * 2 * Math.PI) / seeds;

/** The ragdolls of a case: where each stands, turned how */
const getCaseRagdolls = (spikeCase: SpikeCase, setup: Setup, yaw: number): SpikeRagdoll[] => {
  const { masses, swingCap, limitSet } = setup;
  const turn = axisAngle(Y, yaw);
  if (setup.plan) return getPlanCaseRagdolls(spikeCase, setup, turn, yaw);
  if (spikeCase === 'drop') {
    return [
      buildSpikeRagdoll({
        origin: { x: 0, y: 2, z: 0 },
        rotation: mul(turn, axisAngle(X, 20 * (Math.PI / 180))),
        masses,
        swingCap,
        limitSet,
      }),
    ];
  }
  // Lying on its back, head toward +z: -90° about x turns +y onto +z
  const onBack = mul(turn, axisAngle(X, -Math.PI / 2));
  if (spikeCase === 'lie') {
    return [
      buildSpikeRagdoll({
        origin: { x: 0, y: 0.16, z: 0 },
        rotation: onBack,
        masses,
        swingCap,
        limitSet,
      }),
    ];
  }
  return [0.3, 1.0, 1.7].map((y, i) =>
    buildSpikeRagdoll({
      origin: { x: 0, y, z: 0 },
      rotation: mul(axisAngle(Y, (i * 60 * Math.PI) / 180 + yaw / 3), onBack),
      masses,
      swingCap,
      limitSet,
    })
  );
};

/** A plan's ragdolls for a case, as the spike's stand (its lowest point where the spike's was) */
const getPlanCaseRagdolls = (
  spikeCase: SpikeCase,
  setup: Setup,
  turn: ReturnType<typeof axisAngle>,
  yaw: number
): SpikeRagdoll[] => {
  const plan = plans.get(planKey(setup))!;
  const { spineScale } = setup;
  if (spikeCase === 'drop') {
    const rotation = mul(turn, axisAngle(X, 20 * (Math.PI / 180)));
    return [toSpikeRagdoll(plan, { rotation, lowest: 2, spineScale })];
  }
  const onBack = mul(turn, axisAngle(X, -Math.PI / 2));
  if (spikeCase === 'lie')
    return [toSpikeRagdoll(plan, { rotation: onBack, lowest: 0.01, spineScale })];
  return [0.15, 0.85, 1.55].map((lowest, i) =>
    toSpikeRagdoll(plan, {
      rotation: mul(axisAngle(Y, (i * 60 * Math.PI) / 180 + yaw / 3), onBack),
      lowest,
      spineScale,
    })
  );
};

// Rapier's raw set takes its own axis enum (the same numbers as JointAxis)
type RawJointAxis = Parameters<RAPIER.World['impulseJoints']['raw']['jointSetLimits']>[1];
const AXES = { ANG_X: 3, ANG_Y: 4, ANG_Z: 5 } as unknown as Record<
  'ANG_X' | 'ANG_Y' | 'ANG_Z',
  RawJointAxis
>;

const createRagdoll = (world: RAPIER.World, ragdoll: SpikeRagdoll, setup: Setup) => {
  const bodies = ragdoll.bodies.map((b) => {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(b.position.x, b.position.y, b.position.z)
        .setRotation(b.rotation)
        .setAngularDamping(setup.angularDamping)
    );
    world.createCollider(
      RAPIER.ColliderDesc.capsule(b.halfHeight, b.radius)
        .setRotation(b.colliderRotation)
        .setDensity(b.density)
        .setCollisionGroups(RAGDOLL_GROUPS),
      body
    );
    if (setup.inertiaFloor > 0) {
      const f = setup.inertiaFloor;
      body.setAdditionalMassProperties(
        0,
        { x: 0, y: 0, z: 0 },
        { x: f, y: f, z: f },
        { x: 0, y: 0, z: 0, w: 1 },
        true
      );
    }
    return body;
  });
  for (const j of ragdoll.joints) {
    const [body1, body2] = [bodies[j.parent], bodies[j.child]];
    if (j.kind === 'REVOLUTE') {
      const joint = world.createImpulseJoint(
        RAPIER.JointData.revolute(j.anchor1, j.anchor2, j.axis),
        body1,
        body2,
        true
      ) as RAPIER.RevoluteImpulseJoint;
      if (j.frames) {
        joint.setLocalFrame1(j.anchor1, j.frames.frame1);
        joint.setLocalFrame2(j.anchor2, j.frames.frame2);
      }
      if (j.limits) joint.setLimits(j.limits[0], j.limits[1]);
      if (setup.jointFriction > 0) joint.configureMotorVelocity(0, setup.jointFriction);
      joint.setContactsEnabled(false);
      continue;
    }
    const joint = world.createImpulseJoint(
      RAPIER.JointData.spherical(j.anchor1, j.anchor2),
      body1,
      body2,
      true
    );
    joint.setLocalFrame1(j.anchor1, j.frame1);
    joint.setLocalFrame2(j.anchor2, j.frame2);
    for (const { axis, min, max } of j.limits) {
      world.impulseJoints.raw.jointSetLimits(joint.handle, AXES[axis], min, max);
    }
    if (setup.jointFriction > 0) {
      // Rapier JS types a spherical joint as a plain ImpulseJoint: its axis motors through the raw set
      for (const axis of Object.values(AXES)) {
        world.impulseJoints.raw.jointConfigureMotorVelocity(
          joint.handle,
          axis,
          0,
          setup.jointFriction
        );
      }
    }
    joint.setContactsEnabled(false);
  }
  return bodies;
};

const readStates = (bodies: RAPIER.RigidBody[]): SpikeBodyState[] =>
  bodies.map((b) => ({
    position: b.translation(),
    rotation: b.rotation(),
    linvel: b.linvel(),
    angvel: b.angvel(),
  }));

type RunResult = Setup & {
  spikeCase: SpikeCase;
  stats: SpikeRunStats;
  /** When every body slept (the latest of the seeds), -1 never */
  allAsleepSeconds: number;
  stepMicros: number;
  passes: number;
  pumped: number;
  seeds: number;
};

/** A body still turning this fast at rest has been pumped by its limits, not left to settle */
const PUMPED_ANGULAR = 1;

const runSeed = (spikeCase: SpikeCase, setup: Setup, seconds: number, yaw: number) => {
  const steps = Math.round(seconds * setup.hz);
  const restSteps = REST_SECONDS * setup.hz;
  const { iterations, pgs } = setup;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / setup.hz;
  world.numSolverIterations = iterations;
  world.numInternalPgsIterations = pgs;
  world.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.5, 50).setTranslation(0, -0.5, 0));
  const ragdolls = getCaseRagdolls(spikeCase, setup, yaw);
  const made = ragdolls.map((r) => createRagdoll(world, r, setup));
  const stats = createSpikeRunStats();
  const restFrom = spikeCase === 'lie' ? restSteps : steps - restSteps;
  let allAsleepStep = -1;
  let stepTime = 0;
  for (let step = 0; step < steps; step++) {
    const start = performance.now();
    world.step();
    stepTime += performance.now() - start;
    const isRest = step >= restFrom;
    made.forEach((bodies, i) => sampleSpikeRagdoll(stats, ragdolls[i], readStates(bodies), isRest));
    const asleep = made.reduce((n, bodies) => n + bodies.filter((b) => b.isSleeping()).length, 0);
    stats.asleep = asleep;
    const bodyCount = made.reduce((n, bodies) => n + bodies.length, 0);
    if (allAsleepStep < 0 && asleep === bodyCount) allAsleepStep = step;
    if (allAsleepStep >= 0 && asleep < bodyCount) allAsleepStep = -1;
  }
  stats.bodies = made.reduce((n, bodies) => n + bodies.length, 0);
  // The fastest turn at the end: a body still spinning then was pumped, not left to settle
  const endAngular = Math.max(
    ...made.flatMap((bodies) =>
      readStates(bodies).map(({ angvel: a }) => Math.hypot(a.x, a.y, a.z))
    )
  );
  world.free();
  const deg = 180 / Math.PI;
  const isStill =
    stats.asleep === stats.bodies ||
    (stats.restLinear < MAX_REST_LINEAR && stats.restAngular < MAX_REST_ANGULAR);
  const isPass =
    stats.peakSpeed < MAX_SPEED &&
    stats.peakAxisExcess * deg < MAX_PEAK_EXCESS &&
    stats.restAxisExcess * deg < MAX_REST_EXCESS &&
    stats.restGap < MAX_REST_GAP &&
    isStill;
  // µs of stepping a simulated second's 1/60 (so a 120 Hz row's two steps count as one frame's)
  const frameMicros = ((stepTime / steps) * 1000 * setup.hz) / 60;
  return {
    endAngular,
    stats,
    allAsleepSeconds: allAsleepStep < 0 ? -1 : allAsleepStep / setup.hz,
    stepMicros: frameMicros,
    isPass,
  };
};

/** A row: every seed run, its worst figures kept (the latest all-asleep step, -1 if one never) */
const runCase = (spikeCase: SpikeCase, setup: Setup, seconds: number, seeds: number): RunResult => {
  const stats = createSpikeRunStats();
  let allAsleepSeconds = 0;
  let stepTime = 0;
  let passes = 0;
  let pumped = 0;
  for (let seed = 0; seed < seeds; seed++) {
    const run = runSeed(spikeCase, setup, seconds, seedYaw(seed, seeds));
    const r = run.stats;
    if (r.peakExcess > stats.peakExcess) {
      stats.peakExcess = r.peakExcess;
      stats.peakExcessJoint = r.peakExcessJoint;
    }
    if (r.peakAxisExcess > stats.peakAxisExcess) {
      stats.peakAxisExcess = r.peakAxisExcess;
      stats.peakAxisExcessJoint = r.peakAxisExcessJoint;
    }
    for (const key of [
      'peakSpeed',
      'peakGap',
      'restExcess',
      'restAxisExcess',
      'restGap',
      'restLinear',
      'restAngular',
    ] as const) {
      stats[key] = Math.max(stats[key], r[key]);
    }
    stats.bodies += r.bodies;
    stats.asleep += r.asleep;
    allAsleepSeconds =
      allAsleepSeconds < 0 || run.allAsleepSeconds < 0
        ? -1
        : Math.max(allAsleepSeconds, run.allAsleepSeconds);
    stepTime += run.stepMicros;
    if (run.isPass) passes++;
    if (run.endAngular > PUMPED_ANGULAR) pumped++;
  }
  return {
    ...setup,
    spikeCase,
    stats,
    allAsleepSeconds,
    stepMicros: stepTime / seeds,
    passes,
    pumped,
    seeds,
  };
};

const pad = (text: string | number, width: number) => String(text).padStart(width);

const printTable = (results: RunResult[]) => {
  const deg = 180 / Math.PI;
  const f = (value: number, digits: number, width: number) => pad(value.toFixed(digits), width);
  out(
    [
      'hz  inert damp fric limits   cap iter pgs masses     ',
      pad('peak m/s', 8),
      pad('axis°', 6),
      'at        ',
      pad('rest', 5),
      pad('cone°', 6),
      'at        ',
      pad('rest', 5),
      pad('gap cm', 6),
      pad('cm/s', 6),
      pad('rad/s', 6),
      pad('asleep', 6),
      pad('all s', 5),
      pad('µs', 5),
      pad('pass', 5),
      pad('pump', 4),
    ].join(' ')
  );
  for (const r of results) {
    const s = r.stats;
    out(
      [
        `${String(r.hz).padEnd(3)} ${String(r.inertiaFloor).padEnd(5)} ${String(r.angularDamping).padEnd(4)} ${String(r.jointFriction).padEnd(4)} ${(r.plan ? `spine×${r.spineScale}` : r.limitSet).padEnd(8)} ${(r.plan ? `r×${r.radiusScale}` : String(r.swingCap)).padEnd(3)} ${String(r.iterations).padEnd(4)} ${String(r.pgs).padEnd(3)} ${(r.plan ? `${r.plan.replace('Mannequin', '').replace('Human', '')} u${r.massUniformity}` : r.masses).padEnd(11)}`,
        f(s.peakSpeed, 1, 8),
        f(s.peakAxisExcess * deg, 1, 6),
        s.peakAxisExcessJoint.padEnd(10),
        f(s.restAxisExcess * deg, 1, 5),
        f(s.peakExcess * deg, 1, 6),
        s.peakExcessJoint.padEnd(10),
        f(s.restExcess * deg, 1, 5),
        f(s.restGap * 100, 2, 6),
        f(s.restLinear * 100, 2, 6),
        f(s.restAngular, 3, 6),
        pad(`${s.asleep}/${s.bodies}`, 6),
        pad(r.allAsleepSeconds < 0 ? '-' : r.allAsleepSeconds.toFixed(1), 5),
        f(r.stepMicros, 0, 5),
        pad(`${r.passes}/${r.seeds}`, 5),
        pad(r.pumped, 4),
      ].join(' ')
    );
  }
};

/** Every row's settings: the product of the lists, the first list outermost */
const getSetups = (args: Args): Setup[] => {
  let setups: Partial<Setup>[] = [{}];
  const by = <K extends keyof Setup>(key: K, values: Setup[K][]) => {
    setups = setups.flatMap((setup) => values.map((value) => ({ ...setup, [key]: value })));
  };
  by('angularDamping', args.angularDampings);
  by('jointFriction', args.jointFrictions);
  if (args.plans.length) {
    by('plan', args.plans);
    by('massUniformity', args.massUniformities);
    by('spineScale', args.spineScales);
    by('radiusScale', args.radiusScales);
    by('limitSet', ['ANATOMICAL_CENTRED']);
    by('swingCap', [180]);
    by('masses', ['DELEVA']);
  } else {
    by('massUniformity', [0]);
    by('spineScale', [1]);
    by('radiusScale', [1]);
    by('limitSet', args.limitSets);
    by('swingCap', args.swingCaps);
    by('masses', args.masses);
  }
  by('iterations', args.iterations);
  by('pgs', args.pgs);
  by('inertiaFloor', args.inertiaFloors);
  by('hz', args.hzs);
  return setups as Setup[];
};

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  const watch = setProgressLogFile(LOG_FILE);
  await RAPIER.init();
  out(`p406's ragdoll sweep on Rapier ${RAPIER.version()} (${watch})`);
  for (const setup of getSetups(args)) {
    if (!setup.plan || plans.has(planKey(setup))) continue;
    const { massUniformity, radiusScale } = setup;
    plans.set(planKey(setup), await readRigPlanAsync(setup.plan, { massUniformity, radiusScale }));
  }
  const results: RunResult[] = [];
  for (const spikeCase of args.cases) {
    out(`\n${spikeCase} (${args.seconds} s, ${args.seeds} seeds a row)`);
    const rows = getSetups(args).map((setup) =>
      runCase(spikeCase, setup, args.seconds, args.seeds)
    );
    printTable(rows);
    results.push(...rows);
  }
  if (args.json) {
    fs.writeFileSync(args.json, `${JSON.stringify({ args, results }, null, 2)}\n`);
    out(`\nResults: ${args.json}`);
  }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err: Error) => {
    out(`The sweep stopped: ${err.stack ?? err.message}`, true);
    process.exit(1);
  });
}
