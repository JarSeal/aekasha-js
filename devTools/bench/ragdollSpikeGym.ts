/**
 * p406 Phase 0's gym driver (docs/plans/p406_ragdoll.md S6, Section 2, V1): the gym's ragdoll
 * spike (`src/app/scenes/thirdPersonGymScene/_dbg__RagdollSpike.ts`) in each physics target, a
 * page per case, setup and target, printing the figures the page logs at 5 s and 10 s of
 * simulated time. The characters are off (`gymCharacters=off`).
 *
 *   npx tsx devTools/bench/ragdollSpikeGym.ts [--cases drop,pile] [--setups tuned,plan]
 *     [--targets mainThread,workerSab,workerMsg] [--seeds 1] [--url <server>] [--headed]
 *     [--create-gate] [--simulated-only] [--tether off|<slack>,<time>,<maxAcceleration>]
 *     [--hold-yaw]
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
 * p406 Phase 5 section 4's `tumble` (the gym's player's tumbles as its VISUAL ragdoll: the characters
 * on, the course's input script `devTools/verify/inputs/thirdPersonGymScene.json` played through
 * the test bridge, `--tether off` or `--tether <slack>,<time>,<maxAcceleration>` for `ragdollSpikeTether`, `--hold-yaw` for `ragdollSpikeGetUpYaw=hold`) and `death` (two mannequins dying and
 * revived; `--simulated-only` as the character case's): their lines and shots as the character
 * case's, into `.cache/bench/ragdollSpike/`; `death`'s `stats` lines read the animation figures
 * (`AnimationStats.ts` through the dev server's module: held from the first `stats reset`, read at
 * each window's end). `deathClip` (no spike) shoots the animation editor holding `Death01` on the
 * Ækasha mannequin and the MPFB human at the frames round its `ragdoll` notify (0.667 s).
 *
 * It doesn't gather: run `yarn gatherAppData` first after a scene's or an asset's JSON changed (p406
 * Phase 5 section 4's first runs had the toolkit graph without its `death`).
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
import type { Browser, Page } from 'playwright-core';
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
    tether: get('tether'),
    holdYaw: argv.includes('--hold-yaw'),
  };
};

const f = (n: number, digits = 1) => n.toFixed(digits).padStart(6);

/** The cases whose page logs lines until an `end` (no 10 s figures) */
const LINE_CASES = ['pool', 'create', 'soak', 'lie', 'soakLie', 'character', 'tumble', 'death'];
/** The Phase 4-5 look's line tags */
const LOOK_TAG = /\[RagdollSpike\] (character|tumble|death) /;
/** `deathClip`'s clip times and models */
const DEATH_CLIP_TIMES = [0.5, 0.6, 0.667, 0.733, 0.8, 0.9];
const DEATH_CLIP_MODELS = ['aekashaMannequin', 'mpfbHuman'];

/** The animation figures in the page, through the dev server's module (a page expression: the
 * functions inlined, tsx's `__name` isn't there) */
const readAnimationStatsAsync = (page: Page, isReset: boolean) =>
  page.evaluate(async (reset) => {
    const stats = (await import(
      /* @vite-ignore */ '/_engine/features/animation/AnimationStats.ts' as string
    )) as {
      acquireAnimationStats: () => void;
      isAnimationStatsHeld: () => boolean;
      readAnimationStats: () => Record<string, number> | null;
    };
    if (!stats.isAnimationStatsHeld()) stats.acquireAnimationStats();
    const read = stats.readAnimationStats();
    return reset || !read ? null : { ...read };
  }, isReset);

/** `deathClip`: the animation editor holding Death01 at each time, on each model, a shot each */
const shootDeathClipAsync = async (browser: Browser, baseUrl: string) => {
  // Tall: the editor's transport and drawer take the page's lower part
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message.slice(0, 300)));
  try {
    const params = new URLSearchParams({
      isDebug: 'true',
      aekTest: 'true',
      startScene: 'thirdPersonGymScene',
      gymCharacters: 'off',
    });
    await page.goto(`${baseUrl}/?${params}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.__AEK_TEST__, null, { timeout: PAGE_TIMEOUT_MS });
    await withTimeout(
      page.evaluate(
        (timeoutMs) => window.__AEK_TEST__!.whenSceneReady({ timeoutMs }),
        PAGE_TIMEOUT_MS
      ),
      PAGE_TIMEOUT_MS,
      'the scene'
    );
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    for (const model of DEATH_CLIP_MODELS) {
      for (const time of DEATH_CLIP_TIMES) {
        const opened = await page.evaluate(
          (opts) => window.__AEK_TEST__!.openAnimationEditor(opts),
          { model, clip: 'Death01', time }
        );
        if (opened.status !== 'OPEN') {
          out(`  deathClip ${model} ${time}: the editor didn't open (${opened.reason})`);
          continue;
        }
        await page.waitForTimeout(500);
        const file = path.join(SHOT_DIR, `deathClip-${model}-${time.toFixed(3)}.png`);
        await page.screenshot({ path: file });
        out(`  deathClip ${model} at ${time} s: ${path.relative(ROOT, file)}`);
        await page.evaluate(() => window.__AEK_TEST__!.closeAnimationEditor());
      }
    }
  } finally {
    for (const e of [...new Set(errors)].slice(0, 5)) out(`    ${e}`);
    await withTimeout(page.close(), 30_000, 'closing the page').catch(() => undefined);
  }
};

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
  const courseInput = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'devTools/verify/inputs/thirdPersonGymScene.json'), 'utf8')
  ) as unknown;
  try {
    if (args.cases.includes('deathClip')) await shootDeathClipAsync(launched.browser, baseUrl);
    for (const spikeCase of args.cases.filter((c) => c !== 'deathClip')) {
      for (const setup of args.setups) {
        for (const target of args.targets) {
          for (let seed = 0; seed < args.seeds; seed++) {
            const name = `${spikeCase} ${setup} ${target}${args.seeds > 1 ? ` #${seed}` : ''}`;
            let i250Done = false;
            const page = await launched.browser.newPage({ viewport: { width: 1024, height: 576 } });
            const errors: string[] = [];
            let figures: Figures | null = null;
            const isI250 = LINE_CASES.includes(spikeCase);
            const isTumble = spikeCase === 'tumble';
            const shots: Promise<unknown>[] = [];
            try {
              await page.addInitScript(
                ({ key, boot, input }) => {
                  localStorage.setItem(key, JSON.stringify(boot));
                  if (input) window.__AEK_TEST_INPUT__ = input as typeof window.__AEK_TEST_INPUT__;
                },
                {
                  key: PHYSICS_BOOT_LS_KEY,
                  boot: TARGETS[target],
                  input: isTumble ? courseInput : null,
                }
              );
              page.on('pageerror', (err) => errors.push((err.stack ?? err.message).slice(0, 600)));
              const done = new Promise<void>((resolve) => {
                page.on('console', (msg) => {
                  const text = msg.text();
                  if (msg.type() === 'error') errors.push(text.slice(0, 300));
                  // The ragdoll API's warnings (a death without its clip, a refused binding)
                  if (msg.type() === 'warning' && /ragdoll/i.test(text)) {
                    out(`  ${name}: warning: ${text.slice(0, 300)}`);
                  }
                  // p406 Phase 4 section 4's character case and Phase 5 section 4's tumble and
                  // death cases: their figures, their shots, their stats, their end
                  const look = LOOK_TAG.exec(text);
                  if (look) {
                    const line = text.slice(look.index + look[0].length);
                    if (line.startsWith('stats ')) {
                      const window = line.slice(6);
                      shots.push(
                        readAnimationStatsAsync(page, window === 'reset')
                          .then((read) => {
                            if (!read) return;
                            out(
                              `  ${name}: stats ${window}: ${read.frames} frames, ${read.instances.toFixed(1)} instances, ${read.posed.toFixed(2)} posed, ${read.idle.toFixed(2)} idle, ${read.frameMs.toFixed(3)} ms a frame, ${read.stepMs.toFixed(3)} ms of steps`
                            );
                          })
                          .catch((err: Error) => out(`  ${name}: stats ${window}: ${err.message}`))
                      );
                      return;
                    }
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
                // The tumble is the gym's player's, and its input comes through the test bridge
                ...(isTumble ? { aekTest: 'true' } : { gymCharacters: 'off' }),
                ragdollSpike: spikeCase,
                ragdollSpikeSetup: setup,
                ragdollSpikeSeed: String(seed),
                ...(args.createGate ? { ragdollSpikeCreate: 'gate' } : {}),
                ...(args.simulatedOnly ? { ragdollSpikeCharacter: 'simulated' } : {}),
                ...(args.tether ? { ragdollSpikeTether: args.tether } : {}),
                ...(args.holdYaw ? { ragdollSpikeGetUpYaw: 'hold' } : {}),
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
