/**
 * p401 Phase 0's spike: three's `CCDIKSolver` (on a copy of the bones, the TRS copied in and out)
 * against our `solveCcd` (`src/_engine/features/animation/graph/PoseIK.ts`) on the robot arm's
 * chain, toward the same seeded targets from the same start pose (`ikSpikeCases.ts`): the tip's
 * miss, the joints' angles apart, and the time a solve, in Node and in a headless Chromium (the
 * cases bundled and minified by esbuild into a blank page: CPU only, no dev server).
 *
 *   npx tsx devTools/bench/ikSpike.ts [--iterations 4,10,20] [--targets 200] [--rounds 15]
 *     [--seed 401] [--no-browser] [--headed] [--json <file>]
 *
 * `npx vitest bench --run --reporter=verbose devTools/bench/ikSpike.bench.ts` times the same solves under Vitest's
 * bench. Output: `.cache/bench/progress.log` too.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ROOT } from '../paths';
import { out, setProgressLogFile } from '../progressLog';
import { launchChromium } from '../verify/browser';
import {
  IK_SPIKE_DEFAULTS,
  runIkSpike,
  timeIkSpike,
  type IkSpikeOptions,
  type IkSpikeResult,
  type IkSpikeRig,
} from './ikSpikeCases';
import { readArmRigAsync } from './ikSpikeRig';

type Figures = { result: IkSpikeResult; time: ReturnType<typeof timeIkSpike> };
type Where = 'node' | 'browser';

const readArgs = (argv: string[]) => {
  const get = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  return {
    iterations: (get('iterations') ?? '4,10,20').split(',').map(Number),
    targets: Number(get('targets') ?? IK_SPIKE_DEFAULTS.targets),
    rounds: Number(get('rounds') ?? 15),
    seed: Number(get('seed') ?? IK_SPIKE_DEFAULTS.seed),
    browser: !argv.includes('--no-browser'),
    headed: argv.includes('--headed'),
    json: get('json'),
  };
};

/** The cases as one minified script defining `window.ikSpike` */
const bundleCasesAsync = async () => {
  const result = await build({
    entryPoints: [path.join(ROOT, 'devTools/bench/ikSpikeCases.ts')],
    bundle: true,
    minify: true,
    format: 'iife',
    globalName: 'ikSpike',
    platform: 'browser',
    target: 'es2022',
    write: false,
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
};

const runInBrowserAsync = async (
  rig: IkSpikeRig,
  runs: (IkSpikeOptions & { rounds: number })[],
  headed: boolean
) => {
  const script = await bundleCasesAsync();
  const browser = await launchChromium({ useWebGL: false, headed });
  try {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><title>ikSpike</title>');
    await page.addScriptTag({ content: script });
    const version = browser.version();
    const figures = await page.evaluate(
      ({ rig, runs }) => {
        type Cases = typeof import('./ikSpikeCases');
        const cases = (window as unknown as { ikSpike: Cases }).ikSpike;
        return runs.map((opts) => ({
          result: cases.runIkSpike(rig, opts),
          time: cases.timeIkSpike(rig, opts),
        }));
      },
      { rig, runs }
    );
    return { version, figures };
  } finally {
    await browser.close();
  }
};

const cm = (m: number) => `${(m * 100).toFixed(2)} cm`;
const pct = (share: number) => `${(share * 100).toFixed(0)}%`;

const printFigures = (where: Where, all: Figures[]) => {
  out(`\n${where === 'node' ? `Node ${process.version}` : where}`, true);
  out(
    '| iterations | solver | miss mean | p95 | max | within 1 mm | past reach: excess | µs a solve |',
    true
  );
  out('|---|---|---|---|---|---|---|---|', true);
  for (const { result, time } of all) {
    const row = (name: string, r: IkSpikeResult['ours'], us: number) =>
      out(
        `| ${result.iterations} | ${name} | ${cm(r.missMean)} | ${cm(r.missP95)} | ${cm(r.missMax)} | ${pct(r.solvedShare)} | ${cm(r.farExcessMean)} | ${us.toFixed(2)} |`,
        true
      );
    row('ours', result.ours, time.ours);
    row('three', result.three, time.three);
  }
  const { converged } = all[0].result;
  out(
    `ours to 1 mm (at most 100): ${converged.iterationsMean.toFixed(1)} iterations on average, miss mean ${cm(converged.missMean)}, max ${cm(converged.missMax)}, ${pct(converged.solvedShare)} within 1 mm, ${all[0].time.oursConverged.toFixed(2)} µs a solve`,
    true
  );
  out('the same pose (both within 1 mm; the yaw and pitches within 1°, the roll left out):', true);
  for (const { result } of all) {
    out(
      `  ${result.iterations} iterations: ${pct(result.sameShare)}, ${result.sameAngleDiffMean.toFixed(3)}° apart on average there`,
      true
    );
  }
};

const mainAsync = async () => {
  const args = readArgs(process.argv.slice(2));
  setProgressLogFile(path.join(ROOT, '.cache/bench/progress.log'));
  const rig = await readArmRigAsync();
  const runs = args.iterations.map((iterations) => ({
    ...IK_SPIKE_DEFAULTS,
    iterations,
    targets: args.targets,
    seed: args.seed,
    rounds: args.rounds,
  }));
  out(
    `ikSpike: the robot arm (turret → wrist), ${args.targets} targets (seed ${args.seed}), iterations ${args.iterations.join(', ')}`,
    true
  );
  const node = runs.map((opts) => ({
    result: runIkSpike(rig, opts),
    time: timeIkSpike(rig, opts),
  }));
  printFigures('node', node);
  let browser: { version: string; figures: Figures[] } | null = null;
  if (args.browser) {
    browser = await runInBrowserAsync(rig, runs, args.headed);
    printFigures(`browser` as Where, browser.figures);
    out(`(Chromium ${browser.version}, headless: ${!args.headed})`, true);
  }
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
