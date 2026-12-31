/**
 * p382 Phase 0's bench (p380 D1 measured): the `animationBench` scene's paths (`static`, three's
 * `mixer`, the spike evaluator `eval` and `eval-direct`, since Phase 5 the engine's own `engine`,
 * and since p384 Phase 3 the animation graph's `graph`) at each count and workload, printing a
 * table per workload, the verdict on D1 (with `mixer` and `eval`), the engine's against
 * `eval-direct` (with both) and the graph's against `engine` (with both).
 *
 *   npx tsx devTools/bench/animationBench.ts [--counts 10,50,100] [--paths static,mixer,eval,eval-direct,engine,graph]
 *     [--workloads full,blend,single] [--runs 3] [--warmup 120] [--frames 300] [--url <server>]
 *     [--headed] [--webgl] [--notifies] [--json <file>]
 *     [--models aekasha,ual,mpfb] [--worker main,worker] [--feet casts,ray] [--ik off,on] [--hands off,on,set] [--springs on,off] [--shadow] [--spread grid|crowd] [--profile]
 *     [--lod none,preset,custom [--lod-def <json>]] [--pad-ms <ms>] [--mesh-levels 0,1]
 *     [--build [--reuse-build]]
 *
 * Each run is a page of its own in the debug env (its own dev server, the scene runner's, unless
 * `--url`), on WebGPU (on WSL2 the Windows Chrome on the machine's GPU), the test bridge's fixed
 * frame delta posing every character the same way on every run. After `--warmup` frames, two
 * windows of `--frames` frames: the first untraced, the scene's probe (`_dbg__animationBench.ts`)
 * giving the animation's and the matrices' times and the CPU frame, the stats panels' CPU and GPU
 * figures sampled meanwhile; the second under a Chrome trace (`devtools.timeline`), whose
 * collections on the page's main thread are the GC columns, and the sampling heap profiler's,
 * whose allocations under the scene's animation system (`animationBench*.ts`, the mixer's calls
 * from it included) are the bytes the animation allocates a frame, apart from the rest of the page
 * (an instrumented page is slower, so the times come from the first window). On `engine` and
 * `graph` that's their driver (the `setClipWeight` or `setAnimationFact` calls, with the engine's
 * code they run); the engine's animation called from its own system (`isEngineAnimationUrl`, the
 * graph's modules included) is a figure of its own. The tables give each figure's median over `--runs` runs, and the
 * per-character figure's range. `--notifies` (p379 Phase 2): on `engine` and `graph`, footstep
 * notifies (`footL`, `footR`, with their bones) on the walk and jog clips and one listener on the
 * `animation.notify` channel, its count a frame printed with the driver's figures. A pose check over its bar (a path doing less than the mixer) fails
 * the bench.
 *
 * p388 Phase 1's `toolkit` path: the toolkit's `humanoidLocomotion` graph with its upper layers on
 * each of `--models` (a case each; no workload), its Facts scripted (`animationBenchToolkitScript.ts`),
 * no bodies; its `characters` path the same on dynamic character bodies walking circles
 * (`animationBenchBodies.ts`), a case per `--worker main,worker` (the physics worker target, set
 * through the debug boot override before the page's first script, and checked); `--shadow` makes the sun cast, `--spread crowd` places them as a third-person crowd.
 * Its table adds three's `skeleton.update` calls (timed in the scene, per call). `--profile` adds a
 * third window under CDP's sampling `Profiler`, its self time split into the animation's costs
 * (`animationBenchToolkit.ts`' `categorizeFrame`), on the dev server only. `--build` runs a minified
 * test build of the dev data (`benchBuild.ts`, `.cache/bench/build`, built first unless
 * `--reuse-build`), with `?isDebug=true` for the probe: the record (p388 D4). Its allocation
 * figures are unknown (the heap profile's sites are chunks, not modules): measure those on the
 * dev server.
 *
 * p402 Phase 5: `--feet casts,ray` runs the `characters` cases on the toolkit graph as it is (its
 * `FOOT_IK` and `LIMB_CLAMP` on `floor: 'CASTS'`) and on a copy with both on `'RAY'`, a case each:
 * the casts' cost a character, in the animation's time (`MAIN_THREAD` casts inside it; the worker
 * targets send one batch a frame from it).
 *
 * p403 Phase 3: `--ik off,on` runs the `toolkit` cases with the toolkit graph's `LOOK_AT` and
 * `AIM_IK` targets unset (as a game that sets none: both at weight 0) and set (`?animBenchIk=true`:
 * every character looking at a point ahead sweeping aside, the aimers' `barrel` on the `weaponR`
 * socket at the pistol's muzzle and their `aim` 5 m along their aim Facts), a case each.
 *
 * p404 Phase 7: `--hands off,on,set` runs the `toolkit` and `characters` cases on a copy of the
 * toolkit graph without its `HAND_IK`s (`off`), on the graph as it is with no hand target set
 * (`on`, the default: a game that sets none; on bodies the wall hands still cast), or with the
 * pistol's hand targets set (`set`, `?animBenchHands=set`: `holster` at `holsterR`, `supportGrip`
 * the Armed character example's two-hand grip on `weaponR`), a case each.
 *
 * p388 Phase 4: `--lod` runs the toolkit graph's cases with no animation LOD, the engine's
 * `ANIMATION_LOD_PRESET` or `--lod-def`'s (`custom`, an `AnimationLodDef` as JSON), a case each, the
 * instances by level and off screen a frame in a table of their own; `--pad-ms` busy-waits that long
 * in each frame's update (the CPU frame padded: does the GPU figure follow it?).
 *
 * p388 Phase 5: `--mesh-levels` runs the toolkit graph's cases with each character's mesh level
 * forced (a LOD on its root whose every screen size picks that level: the MPFB human's
 * `MpfbHuman__lod1` at 1), a case each; 0 is the base, the default.
 *
 * p388 Phase 6: `--paths worker-spike` (D14's spike) runs the toolkit graph's cases with the
 * evaluation in a module worker (`animationBenchSpikeWorker.ts`): the main thread posts the Facts
 * and reads the poses back through shared memory, a frame late. A table of its own sets each toolkit
 * case's main-thread animation (drive, evaluation or read-back, skeletons) beside the worker's
 * frame, the latency and the frames it fell behind. No `--lod` (the worker evaluates every frame).
 *
 * p405 Phase 3: `--paths creatures` runs the toolkit's tentacle graph on N tentacles (a SPRING_CHAIN
 * over its twelve bones; each strikes every 4 s, staggered, a third in a gusting wind), and
 * `--springs on,off` a case each on the graph as it is and on a copy without its spring: the
 * spring's cost a chain. In the toolkit graph's table.
 *
 * Output: `.cache/bench/progress.log` too.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';
import { ROOT } from '../paths';
import { out, setProgressLogFile } from '../progressLog';
import { EVALUATE_MARGIN_MS, launchVerifyChromiumAsync, withTimeout } from '../verify/browser';
import { startVerifyServerAsync } from '../verify/devServer';
import { BENCH_BUILD_DIR, buildBenchAppAsync, startStaticServerAsync } from './benchBuild';
import {
  type AnimationBenchArgs,
  type AnimationBenchCase,
  type AnimationBenchResult,
  type AnimationBenchRun,
  type AnimationBenchSummary,
  averageSamples,
  buildAnimationBenchUrl,
  formatEngineVerdict,
  formatGraphVerdict,
  formatPoseCheck,
  formatVerdict,
  formatWorkloadTable,
  isPoseCheckOver,
  listAnimationBenchCases,
  parseAnimationBenchArgs,
  TOOLKIT_PATHS,
} from './animationBenchTables';
import {
  isAnimationWorkUrl,
  isEngineAnimationUrl,
  listAllocationSites,
  sumAllocationsUnder,
  summarizeGcEvents,
  type TraceEvent,
} from './animationBenchProfiles';
import {
  type CpuProfile,
  formatLodTable,
  formatSplitTable,
  listAnimationFunctions,
  formatToolkitTable,
  formatWorkerSpikeTable,
  isSplitCovering,
  splitCpuProfile,
  sumAnimationCategories,
} from './animationBenchToolkit';

const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

const LOG_FILE = path.join(ROOT, '.cache/bench/progress.log');
const VIEWPORT = { width: 1600, height: 900 };
const READY_TIMEOUT_MS = 180_000;
const PROBE_TIMEOUT_MS = 60_000;
/** The stats panels' figures change at 4 Hz */
const PANEL_SAMPLE_MS = 250;
/** A frame at 20 fps at worst, for a measurement's timeout */
const SLOWEST_FRAME_MS = 50;

const fail = (message: string): never => {
  out(`${RED}${message}${RESET}`, true);
  process.exit(2);
};

/** The stats panels with the CPU and GPU figures on, before the page's first script */
const STATS_SETTINGS = JSON.stringify({
  enabled: true,
  trackTFPS: true,
  trackFPS: true,
  trackCPU: true,
  trackHz: false,
  trackGPU: true,
  trackCPT: false,
  horizontal: false,
});

type BenchWindow = Window & {
  __aekAnimationBench?: { measure: (frames: number) => Promise<AnimationBenchSummary> };
  __benchPanels?: { cpu: number[]; gpu: number[]; timer: number };
};

const measureAsync = (page: Page, frames: number, label: string) =>
  withTimeout(
    page.evaluate((n) => (window as BenchWindow).__aekAnimationBench!.measure(n), frames),
    frames * SLOWEST_FRAME_MS + EVALUATE_MARGIN_MS,
    label
  );

/** The sampling heap profiler's interval (bytes): a sample per this much allocated, on average */
const HEAP_SAMPLING_INTERVAL = 256;

/** The CPU profile's sampling interval (µs) */
const PROFILE_INTERVAL_US = 100;

/** A measurement under CDP's sampling profiler: its self time by category, ms a frame, and that
 * window's own bracket (the animation's ms a frame: what the split is checked against) */
const profileAsync = async (page: Page, frames: number) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: PROFILE_INTERVAL_US });
  await cdp.send('Profiler.start');
  const summary = await measureAsync(page, frames, 'the profiled measuring');
  const { profile } = await cdp.send('Profiler.stop');
  await cdp.detach();
  return {
    split: splitCpuProfile(profile as CpuProfile, summary.frames),
    functions: listAnimationFunctions(profile as CpuProfile, summary.frames),
    bracketMs: summary.figures.animMs.mean,
  };
};

/** The page's collections over a measurement, from a trace of its main thread, and what the
 * animation's own code allocated meanwhile, from the sampling heap profiler (the objects
 * collected since counted too) */
const traceGcAsync = async (page: Page, frames: number) => {
  const cdp = await page.context().newCDPSession(page);
  const events: TraceEvent[] = [];
  cdp.on('Tracing.dataCollected', ({ value }) =>
    events.push(...(value as unknown as TraceEvent[]))
  );
  const complete = new Promise<void>((resolve) =>
    cdp.once('Tracing.tracingComplete', () => resolve())
  );
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.startSampling', {
    samplingInterval: HEAP_SAMPLING_INTERVAL,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  await cdp.send('Tracing.start', {
    categories: 'devtools.timeline',
    transferMode: 'ReportEvents',
  });
  const summary = await measureAsync(page, frames, 'the traced measuring');
  await cdp.send('Tracing.end');
  const { profile } = await cdp.send('HeapProfiler.stopSampling');
  await withTimeout(complete, 60_000, 'the trace');
  await cdp.detach();
  return {
    gc: summarizeGcEvents(events),
    seconds: (summary.figures.intervalMs.mean * summary.frames) / 1000,
    animationBytesPerFrame:
      sumAllocationsUnder(profile.head, isAnimationWorkUrl) / Math.max(1, summary.frames),
    allocationSites: listAllocationSites(profile.head, isAnimationWorkUrl),
    engineBytesPerFrame:
      sumAllocationsUnder(profile.head, isEngineAnimationUrl, isAnimationWorkUrl) /
      Math.max(1, summary.frames),
    engineAllocationSites: listAllocationSites(
      profile.head,
      isEngineAnimationUrl,
      10,
      isAnimationWorkUrl
    ),
  };
};

/** The debug boot override of the physics worker target (`Config.ts`' `DEBUG_PHYSICS_API_BOOT_LS_KEY`) */
const PHYSICS_BOOT_KEY = 'AEK_debugPhysicsApiBoot';

const runOnceAsync = async (
  page: Page,
  url: string,
  args: AnimationBenchArgs,
  c: AnimationBenchCase,
  errors: string[]
): Promise<AnimationBenchRun> => {
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await page.addInitScript(
    (stats) => localStorage.setItem('AEK_debugStats', stats),
    STATS_SETTINGS
  );
  // `characters`: the case's worker target; any other case the app's own
  const physicsBoot = c.worker
    ? JSON.stringify({ workerTarget: c.worker === 'main' ? 'MAIN_THREAD' : 'WORKER_THREAD' })
    : null;
  await page.addInitScript(
    ([key, boot]) => (boot ? localStorage.setItem(key, boot) : localStorage.removeItem(key)),
    [PHYSICS_BOOT_KEY, physicsBoot] as const
  );
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__AEK_TEST__), null, { timeout: 60_000 });
  const ready = await withTimeout(
    page.evaluate((ms) => window.__AEK_TEST__!.whenSceneReady({ timeoutMs: ms }), READY_TIMEOUT_MS),
    READY_TIMEOUT_MS + EVALUATE_MARGIN_MS,
    'whenSceneReady'
  );
  if (ready.status !== 'READY') throw new Error(`the scene didn't load (${ready.status})`);
  await page
    .waitForFunction(() => Boolean((window as BenchWindow).__aekAnimationBench), null, {
      timeout: PROBE_TIMEOUT_MS,
    })
    .catch(() => {
      throw new Error("the scene's probe didn't load (window.__aekAnimationBench) in 60 s");
    });
  if (args.warmupFrames > 0) await measureAsync(page, args.warmupFrames, 'the warm-up');

  // No named function in the page's code: tsx's `__name` helper isn't there
  await page.evaluate((everyMs) => {
    const panels = { cpu: [] as number[], gpu: [] as number[], timer: 0 };
    panels.timer = window.setInterval(() => {
      for (const [panel, list] of [
        ['CPU', panels.cpu],
        ['GPU', panels.gpu],
      ] as const) {
        const figure = document.querySelector(`[data-panel="${panel}"] .statsLive`);
        list.push(parseFloat(figure?.textContent ?? ''));
      }
    }, everyMs);
    (window as BenchWindow).__benchPanels = panels;
  }, PANEL_SAMPLE_MS);
  const summary = await measureAsync(page, args.frames, 'the measuring');
  const panels = await page.evaluate(() => {
    const p = (window as BenchWindow).__benchPanels!;
    window.clearInterval(p.timer);
    return { cpu: p.cpu, gpu: p.gpu };
  });
  const traced = await traceGcAsync(page, args.frames);
  // A build's chunks have no module URLs to attribute allocations by: unknown, not 0
  if (args.build) {
    traced.animationBytesPerFrame = NaN;
    traced.engineBytesPerFrame = NaN;
  }
  const { gc, seconds, animationBytesPerFrame, allocationSites, ...engine } = traced;
  const profiled = args.profile ? await profileAsync(page, args.frames) : null;
  // The first second's figures still average the warm-up's frames
  const skip = Math.ceil(1000 / PANEL_SAMPLE_MS);
  return {
    profile: profiled?.split ?? null,
    profileFunctions: profiled?.functions ?? [],
    profileBracketMs: profiled?.bracketMs ?? NaN,
    summary,
    seconds,
    gc,
    animationBytesPerFrame,
    allocationSites,
    ...engine,
    panelCpuMs: averageSamples(panels.cpu.slice(skip)),
    panelGpuMs: averageSamples(panels.gpu.slice(skip)),
  };
};

/** A Vite dependency found at runtime reloads the page once: such a run goes again */
const isReload = (err: Error) => /Execution context was destroyed|navigat/i.test(err.message);

const runCaseAsync = async (
  launched: Awaited<ReturnType<typeof launchVerifyChromiumAsync>>,
  baseUrl: string,
  args: AnimationBenchArgs,
  c: AnimationBenchCase
): Promise<AnimationBenchResult> => {
  const result: AnimationBenchResult = { ...c, runs: [], errors: [] };
  const url = buildAnimationBenchUrl(baseUrl, c);
  for (let run = 0; run < args.runs; run++) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const page = await launched.browser.newPage({ viewport: VIEWPORT });
      const started = Date.now();
      try {
        const r = await runOnceAsync(page, url, args, c, result.errors);
        result.runs.push(r);
        const f = r.summary.figures;
        const perCharacter = ((f.animMs.mean + f.matricesMs.mean) * 1000) / r.summary.count;
        const isToolkit = TOOLKIT_PATHS.includes(c.path);
        const label =
          c.path === 'creatures'
            ? `tentacle, spring ${c.springs ?? 'on'}`
            : isToolkit
              ? `${c.model ?? 'ual'}${c.worker ? `, ${r.summary.physicsTarget ?? '?'}` : ''}`
              : c.workload;
        out(
          `  ${c.count} ${c.path} (${label}) ${run + 1}/${args.runs}: anim ${f.animMs.mean.toFixed(3)} ms, ` +
            `matrices ${f.matricesMs.mean.toFixed(3)} ms, ${perCharacter.toFixed(1)} µs a character, ` +
            `CPU frame ${f.cpuMs.mean.toFixed(2)} ms, ${r.gc ? `${r.gc.count} GCs` : 'no trace'}, ` +
            `the animation allocates ${r.animationBytesPerFrame.toFixed(0)} B a frame ` +
            `${DIM}(${((Date.now() - started) / 1000).toFixed(1)} s)${RESET}`
        );
        if (r.animationBytesPerFrame > 0) {
          const sites = r.allocationSites.map((a) => `${a.site} ${a.bytes} B`).join(', ');
          out(`    ${DIM}allocated by: ${sites}${RESET}`);
        }
        if (isToolkit) {
          out(
            `    skeleton updates ${f.skeletonMs.mean.toFixed(3)} ms, the driver ${f.driveMs.mean.toFixed(3)} ms, ` +
              `GPU panel ${r.panelGpuMs.toFixed(2)} ms`
          );
        }
        if (c.path === 'worker-spike') {
          out(
            `    the worker ${f.workerMs.mean.toFixed(3)} ms a frame (p90 ${f.workerMs.p90.toFixed(3)}; ` +
              `its animation ${f.workerAnimMs.mean.toFixed(3)}), latency ${f.latencyFrames.mean.toFixed(2)} frames, ` +
              `new poses ${f.freshPoses.mean.toFixed(2)} a frame, skipped ${f.workerSkips.mean.toFixed(2)} a frame`
          );
        }
        if (r.profile) {
          const profiled = sumAnimationCategories(r.profile);
          const isCovering = isSplitCovering(r.profile, r.profileBracketMs);
          out(
            `    ${isCovering ? DIM : YELLOW}the profile's animation ${profiled.toFixed(3)} ms a frame against its window's bracket ` +
              `${r.profileBracketMs.toFixed(3)} ms${isCovering ? '' : ' (over 10 % apart)'}${RESET}`
          );
          const perCharacter = (ms: number) => ((ms * 1000) / c.count).toFixed(2);
          const functions = r.profileFunctions
            .map((fn) => `${fn.name} ${perCharacter(fn.ms)}`)
            .join(', ');
          out(`    ${DIM}its functions (µs a character): ${functions}${RESET}`);
        }
        if (c.path === 'engine' || c.path === 'graph' || isToolkit) {
          const sites = r.engineAllocationSites.map((a) => `${a.site} ${a.bytes} B`).join(', ');
          out(
            `    the driver ${f.driveMs.mean.toFixed(3)} ms` +
              (c.notifies ? `, ${f.notifies.mean.toFixed(1)} notifies told a frame` : '') +
              `; the engine's animation allocates ` +
              `${r.engineBytesPerFrame.toFixed(0)} B a frame${sites ? ` ${DIM}(${sites})${RESET}` : ''}`
          );
        }
        const wanted = c.worker === 'main' ? 'MAIN_THREAD' : 'WORKER_THREAD';
        if (c.worker && r.summary.physicsTarget !== wanted) {
          result.failure = `the page booted on ${r.summary.physicsTarget ?? '?'}, not ${wanted}`;
        }
        const feet = c.feet === 'ray' ? 'RAY' : 'CASTS';
        if (c.path === 'characters' && r.summary.feet !== feet) {
          result.failure = `the graph's feet were on ${r.summary.feet ?? '?'}, not ${feet}`;
        } else if (c.path === 'toolkit' && r.summary.ik !== (c.ik === 'on')) {
          result.failure = `the page's IK was ${r.summary.ik ? 'on' : 'off'}, not ${c.ik ?? 'off'}`;
        } else if (c.path === 'creatures' && r.summary.springs !== (c.springs !== 'off')) {
          result.failure = `the page's spring was ${r.summary.springs ? 'on' : 'off'}, not ${c.springs ?? 'on'}`;
        } else if (
          isToolkit &&
          c.path !== 'creatures' &&
          r.summary.hands !== (c.hands ?? 'on').toUpperCase()
        ) {
          result.failure = `the page's hands were ${r.summary.hands ?? '?'}, not ${c.hands ?? 'on'}`;
        }
        if (!isToolkit && isPoseCheckOver(r.summary)) {
          result.failure = `the pose check is over its bar: ${formatPoseCheck([result]).join(' ')}`;
        }
        break;
      } catch (err) {
        if (attempt === 0 && isReload(err as Error)) {
          out(
            `${YELLOW}  ${c.count} ${c.path}: the page reloaded (a dependency optimized): again${RESET}`
          );
          continue;
        }
        result.failure = (err as Error).message;
        break;
      } finally {
        await withTimeout(page.close(), 30_000, 'closing the page').catch(() => undefined);
      }
    }
    if (result.failure) break;
  }
  if (result.failure)
    out(`${RED}✗ ${c.count} ${c.path} (${c.workload}): ${result.failure}${RESET}`);
  for (const e of result.errors.slice(0, 5)) out(`    ${RED}${e.slice(0, 300)}${RESET}`);
  return result;
};

const main = async () => {
  const parsed = parseAnimationBenchArgs(process.argv.slice(2));
  if ('error' in parsed) return fail(parsed.error);
  const { args } = parsed;
  const watch = setProgressLogFile(LOG_FILE);
  const cases = listAnimationBenchCases(args);
  if (args.build && !args.reuseBuild) {
    out('Building the bench build (a minified test build of the dev data)…');
    await buildBenchAppAsync().catch((err: Error) => fail(`The build failed: ${err.message}`));
  }
  const server = args.build
    ? await startStaticServerAsync(BENCH_BUILD_DIR).catch((err: Error) => fail(err.message))
    : args.url
      ? null
      : await startVerifyServerAsync()
          .then(({ server: s, url }) => ({ url, close: () => s.close() }))
          .catch((err: Error) => fail(err.message));
  const baseUrl = server ? server.url : args.url!;
  const launched = await launchVerifyChromiumAsync({
    webgl: args.webgl,
    headed: args.headed,
    probeUrl: baseUrl,
    onNote: (note) => out(`${YELLOW}${note}${RESET}`),
  });
  const where = args.build ? 'the bench build' : args.url ? 'a server' : 'a dev server';
  out(
    `Animation bench against ${baseUrl} (${where}, ${launched.label}): ${cases.length} case(s) × ${args.runs} run(s), ` +
      `${args.warmupFrames} + ${args.frames} + ${args.frames} (traced)${args.profile ? ` + ${args.frames} (profiled)` : ''} frames each`
  );
  out(`${DIM}Watch it: cd ${ROOT} && ${watch}${RESET}\n`);

  const results: AnimationBenchResult[] = [];
  try {
    for (const c of cases) results.push(await runCaseAsync(launched, baseUrl, args, c));
  } finally {
    await launched.closeAsync().catch(() => undefined);
    await server?.close();
  }

  const hasWorkloads = args.paths.some((p) => !TOOLKIT_PATHS.includes(p));
  for (const workload of hasWorkloads ? args.workloads : []) {
    const of = results.filter((r) => r.workload === workload && !TOOLKIT_PATHS.includes(r.path));
    out(`\n## Workload ${workload}\n`);
    for (const line of formatPoseCheck(of)) out(line);
    out('');
    for (const line of formatWorkloadTable(of)) out(line);
    if (of.some((r) => r.path === 'eval')) {
      out('');
      for (const line of formatVerdict(of).lines) out(line);
    }
    if (of.some((r) => r.path === 'engine')) {
      out('');
      for (const line of formatEngineVerdict(of).lines) out(line);
    }
    if (of.some((r) => r.path === 'graph')) {
      out('');
      for (const line of formatGraphVerdict(of).lines) out(line);
    }
  }
  const toolkit = results.filter((r) => TOOLKIT_PATHS.includes(r.path));
  if (toolkit.length) {
    out(`\n## The toolkit graph (${where})\n`);
    for (const line of formatToolkitTable(toolkit)) out(line);
    const lodLines = formatLodTable(toolkit);
    if (lodLines.length) {
      out("\nThe animation LOD (instances a frame by level, the runs' medians):\n");
      for (const line of lodLines) out(line);
    }
    const spikeLines = formatWorkerSpikeTable(toolkit);
    if (spikeLines.length) {
      out("\nThe worker spike (p388 D14: the main thread's animation, the worker's frame):\n");
      for (const line of spikeLines) out(line);
    }
    if (args.profile) {
      out('\nWhere the animation goes (µs a character a frame, the profile):\n');
      for (const line of formatSplitTable(toolkit)) out(line);
    }
  }
  if (args.json) {
    fs.writeFileSync(args.json, `${JSON.stringify({ args, results }, null, 2)}\n`);
    out(`\n${DIM}Results: ${args.json}${RESET}`);
  }
  if (results.some((r) => r.failure)) process.exit(1);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err: Error) => fail(`The bench stopped: ${err.stack ?? err.message}`));
}
