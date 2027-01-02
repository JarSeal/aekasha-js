/**
 * p406 Phase 0's gym driver (docs/plans/p406_ragdoll.md S6, Section 2, V1): the gym's ragdoll
 * spike (`src/app/scenes/thirdPersonGymScene/_dbg__RagdollSpike.ts`) in each physics target, a
 * page per case, setup and target, printing the figures the page logs at 5 s and 10 s of
 * simulated time. The characters are off (`gymCharacters=off`).
 *
 *   npx tsx devTools/bench/ragdollSpikeGym.ts [--cases drop,pile] [--setups tuned,plan]
 *     [--targets mainThread,workerSab,workerMsg] [--seeds 1] [--url <server>] [--headed]
 *     [--create-gate] [--simulated-only]
 *
 * `--seeds` runs each page that many times, the case turned by seed × 45° about y.
 *
 * Section 4's cases: `pool` and `create` (i250; their figures at step 900: the faller's and the
 * lying ragdoll's beside it; `create`'s hold behind the step gate in the worker targets) and
 * `soak` (a line every 1800 steps for 18 000 steps, 5 minutes; run it with `--targets
 * workerSab,workerMsg`), and their controls `lie` and `soakLie` (the lying ragdoll alone). `--create-gate` adds `ragdollSpikeCreate=gate` (the gated create on
 * MAIN_THREAD too).
 *
 * p406 Phase 4 section 4's `character` (two mannequins on the toolkit graph, a SIMULATED and a
 * VISUAL ragdoll, three knockdowns each getting up at rest): its lines printed (a get-up's figures
 * at its end), a screenshot into `.cache/bench/ragdollSpike/` at each `shot` the page asks for,
 * and its `end` line ending the page. Run it with `--cases character --setups tuned`;
 * `--simulated-only` adds `ragdollSpikeCharacter=simulated` (the SIMULATED one alone, as the scene
 * runner's `thirdPersonGymScene@spikeCharacterSimulated` runs it).
 *
 * It starts the scene runner's dev server (unless `--url`) and browser (on WSL2 the Windows
 * Chrome on the real GPU), and sets each target the way the runner does (the debug boot override
 * in localStorage). Output: `.cache/bench/progress.log` too.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from '../paths';
import { out, setProgressLogFile } from '../progressLog';
import { launchVerifyChromiumAsync, withTimeout } from '../verify/browser';
import { startVerifyServerAsync } from '../verify/devServer';

const LOG_FILE = path.join(ROOT, '.cache/bench/progress.log');
/** The character case's screenshots */
const SHOT_DIR = path.join(ROOT, '.cache/bench/ragdollSpike');
/** `DEBUG_PHYSICS_API_BOOT_LS_KEY`, as the scene runner has it */
const PHYSICS_BOOT_LS_KEY = 'AEK_debugPhysicsApiBoot';
const TARGETS = {
  mainThread: { workerTarget: 'MAIN_THREAD' },
  workerSab: { workerTarget: 'WORKER_THREAD', useSAB: true },
  workerMsg: { workerTarget: 'WORKER_THREAD', useSAB: false },
} as const;
type Target = keyof typeof TARGETS;
/** The load and 10 s of simulation, generously */
const PAGE_TIMEOUT_MS = 240_000;
/** The soak's 5 minutes, the load and some slack */
const SOAK_TIMEOUT_MS = 480_000;

type Figures = {
  label: string;
  workerTarget: string;
  peakSpeed: number;
  peakAxisExcess: number;
  peakAxisExcessJoint: string;
  peakExcess: number;
  peakExcessJoint: string;
  restAxisExcess: number;
  restGap: number;
  restLinear: number;
  restAngular: number;
  endAngular: number;
};

const parseArgs = (argv: string[]) => {
  const get = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const list = (name: string, fallback: string[]) => get(name)?.split(',') ?? fallback;
  return {
    cases: list('cases', ['drop', 'pile']),
    setups: list('setups', ['tuned', 'plan']),
    targets: list('targets', Object.keys(TARGETS)) as Target[],
    seeds: Number(get('seeds') ?? 1),
    url: get('url'),
    headed: argv.includes('--headed'),
    createGate: argv.includes('--create-gate'),
    simulatedOnly: argv.includes('--simulated-only'),
  };
};

const f = (n: number, digits = 1) => n.toFixed(digits).padStart(6);

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  const watch = setProgressLogFile(LOG_FILE);
  const server = args.url ? null : await startVerifyServerAsync();
  const baseUrl = server ? server.url : args.url!;
  const launched = await launchVerifyChromiumAsync({
    webgl: false,
    headed: args.headed,
    probeUrl: baseUrl,
    onNote: (note) => out(note),
  });
  out(`p406 Phase 0's gym ragdoll spike against ${baseUrl} (${launched.label}; ${watch})`);
  const rows: { name: string; figures: Figures | null; errors: string[] }[] = [];
  try {
    for (const spikeCase of args.cases) {
      for (const setup of args.setups) {
        for (const target of args.targets) {
          for (let seed = 0; seed < args.seeds; seed++) {
            const name = `${spikeCase} ${setup} ${target}${args.seeds > 1 ? ` #${seed}` : ''}`;
            let i250Done = false;
            const page = await launched.browser.newPage({ viewport: { width: 1024, height: 576 } });
            const errors: string[] = [];
            let figures: Figures | null = null;
            const isI250 = ['pool', 'create', 'soak', 'lie', 'soakLie', 'character'].includes(
              spikeCase
            );
            const shots: Promise<unknown>[] = [];
            try {
              await page.addInitScript(
                ({ key, boot }) => localStorage.setItem(key, JSON.stringify(boot)),
                { key: PHYSICS_BOOT_LS_KEY, boot: TARGETS[target] }
              );
              page.on('pageerror', (err) => errors.push((err.stack ?? err.message).slice(0, 600)));
              const done = new Promise<void>((resolve) => {
                page.on('console', (msg) => {
                  const text = msg.text();
                  if (msg.type() === 'error') errors.push(text.slice(0, 300));
                  // p406 Phase 4 section 4's character case: its figures, its shots, its end
                  const c = text.indexOf('[RagdollSpike] character ');
                  if (c >= 0) {
                    const line = text.slice(c + 25);
                    if (line.startsWith('shot ')) {
                      fs.mkdirSync(SHOT_DIR, { recursive: true });
                      const file = path.join(SHOT_DIR, `${target}-${seed}-${line.slice(5)}.png`);
                      shots.push(page.screenshot({ path: file }).catch(() => undefined));
                      return;
                    }
                    out(`  ${name}: ${line}`);
                    if (
                      line.startsWith('{') &&
                      (JSON.parse(line) as { label: string }).label === 'end'
                    ) {
                      i250Done = true;
                      resolve();
                    }
                    return;
                  }
                  // Section 4: its lines printed as they come, the last one ending the page
                  for (const tag of ['[RagdollSpike] i250 ', '[RagdollSpike] soak ']) {
                    const i = text.indexOf(tag);
                    if (i < 0) continue;
                    const line = text.slice(i + tag.length);
                    out(`  ${name}: ${line}`);
                    const parsed = JSON.parse(line) as { label: string };
                    if (tag.includes('i250') || parsed.label === 'end') {
                      i250Done = true;
                      resolve();
                    }
                  }
                  const at = text.indexOf('[RagdollSpike] figures ');
                  if (at < 0) return;
                  const parsed = JSON.parse(text.slice(at + 23)) as Figures;
                  if (parsed.label.endsWith('at 10 s')) {
                    figures = parsed;
                    resolve();
                  }
                });
              });
              const params = new URLSearchParams({
                isDebug: 'true',
                startScene: 'thirdPersonGymScene',
                gymCharacters: 'off',
                ragdollSpike: spikeCase,
                ragdollSpikeSetup: setup,
                ragdollSpikeSeed: String(seed),
                ...(args.createGate ? { ragdollSpikeCreate: 'gate' } : {}),
                ...(args.simulatedOnly ? { ragdollSpikeCharacter: 'simulated' } : {}),
              });
              await page.goto(`${baseUrl}/?${params}`, { waitUntil: 'domcontentloaded' });
              await withTimeout(
                done,
                spikeCase.startsWith('soak') ? SOAK_TIMEOUT_MS : PAGE_TIMEOUT_MS,
                `${name}: the ${isI250 ? 'last' : '10 s'} figures`
              );
              await Promise.all(shots);
            } catch (err) {
              errors.push((err as Error).message);
            } finally {
              await withTimeout(page.close(), 30_000, 'closing the page').catch(() => undefined);
            }
            const r = figures as Figures | null;
            if (isI250) {
              if (!i250Done) out(`  ${name}: no figures`);
              for (const e of [...new Set(errors)].slice(0, 5)) out(`    ${e}`);
              rows.push({ name, figures: i250Done ? ({} as Figures) : null, errors });
              continue;
            }
            out(
              r
                ? `  ${name.padEnd(28)} (${r.workerTarget}) peak ${f(r.peakSpeed)} m/s, past Rapier's ${f(r.peakAxisExcess)}° (${r.peakAxisExcessJoint}), rest ${f(r.restAxisExcess, 2)}°, gap ${f(r.restGap, 2)} cm, ${f(r.restLinear, 2)} cm/s, ${f(r.restAngular, 3)} rad/s, now ${f(r.endAngular, 3)} rad/s`
                : `  ${name}: no figures`
            );
            for (const e of [...new Set(errors)].slice(0, 5)) out(`    ${e}`);
            rows.push({ name, figures: r, errors });
          }
        }
      }
    }
  } finally {
    await launched.closeAsync().catch(() => undefined);
    await server?.server.close();
  }
  const failed = rows.filter((r) => !r.figures).length;
  out(`\n${rows.length - failed} of ${rows.length} pages gave their figures`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err: Error) => {
    out(`The gym spike stopped: ${err.stack ?? err.message}`, true);
    process.exit(1);
  });
}
