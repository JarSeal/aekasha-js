/**
 * The text measurement bench (p392 Phase 5; p393 Phase 4's effects; p394 Phase 4's labels; p397
 * Phase 2's text decals): the text showcase's
 * measurement station
 * (`?textMeasure=`, `src/app/scenes/textShowcase/textShowcaseMeasure.ts`) measured case by case,
 * on WebGPU and on WebGL2 on the same GPU, the tables printed.
 *
 *   npx tsx devTools/bench/textMeasure.ts [--apis webgpu,webgl]
 *     [--suites world,behind,setText,followers,effects,labels,decals,decalBake] [--counts 0,100,1k,2k,10k]
 *     [--dynamic-count 1000] [--static-count 10000] [--set-text 100] [--decal-count 64]
 *     [--effects none,outline,softness,pulse,gradient,glow,shadow,all,plexSans]
 *     [--effect-counts 1k,10k] [--label-counts 0,100,1k] [--dpr 1]
 *     [--warmup 120] [--frames 300] [--repeat 3] [--url <server>] [--headed] [--json <file>]
 *
 * Suites: `world` (static texts in a grid filling the view; each count's GPU figure against the
 * count 0's), `behind` (the same grid with the camera turned away: what a culling pass would
 * save, p392 D4), `setText` (`--set-text` of `--dynamic-count` texts rewritten each frame) and
 * `followers` (`--dynamic-count` texts attached to entities, none, one or all of them moving; then
 * one follower in a batch with `--static-count` static texts, still and moving: the whole-table
 * upload). `effects` (not run without `--suites` naming it): the `world` grid at each of
 * `--effect-counts` in `plexSansDisplay`, every text with one of `--effects` (or `all` six), each
 * GPU figure against `none`'s at its count; `plexSans` is the fill alone in `plexSans`, the wider
 * range's own cost. `--dpr` is the pages' device scale factor (2: four times the fragments, for a
 * fragment effect lost in the noise at 1). `labels` (by name too): at each of `--label-counts`,
 * that many entities swaying every frame, each with an MSDF label (`createLabel`) or a UI kit HTML
 * world anchor of the same string (the toolkit's `WorldAnchorSync`), each against its count 0: the
 * HTML's cost is mostly the browser's (style, layout, paint), so the tables have the page's main
 * thread per frame from Chrome's performance metrics (`Performance.getMetrics` over the measured
 * frames: every task, and style and layout), and the probe's `LATE_MAIN` (the anchors' sync). The
 * compositor's and the GPU's work on the DOM isn't in any figure. `decals` (by name too):
 * `--decal-count` text decals of the grid's strings on a flat wall (a quad per glyph) and on the
 * same wall rippled 3 mm (the glyph grid over the same area), each against its wall alone.
 * `decalBake` (by name too, p398 Phase 4): a cube filling the view in the baked crates' live
 * material (eight material decals), their baked twin's (one `BAKED` decal) and a plain one of
 * the same params, the reference.
 *
 * Each case is `--repeat` pages of its own (a fresh context: the case's localStorage alone): the
 * test bridge's fixed frame delta, the scene's probe (`_dbg__textShowcaseMeasure.ts`) averaging
 * `--frames` frames after `--warmup`, its GPU figure from `onGpuFrameTime`. Each figure in the
 * tables is the median of the pages' averages. WebGL2 is the Renderer tab's "Force WebGL" (its
 * localStorage key set before the page's first script) on the GPU WebGPU uses, not SwiftShader,
 * whose GPU figures are the CPU's; its GPU figure needs `EXT_disjoint_timer_query_webgl2`, which
 * some platforms don't expose ('—' then).
 *
 * The server: its own dev server (the scene runner's, `devServer.ts`) or `--url`. The figures are
 * the debug env's on an unminified dev server: compare cases, not other benches. Output:
 * `.cache/bench/progress.log` too.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';
import { ROOT } from '../paths';
import { out, setProgressLogFile } from '../progressLog';
import { EVALUATE_MARGIN_MS, launchVerifyChromiumAsync, withTimeout } from '../verify/browser';
import { startVerifyServerAsync } from '../verify/devServer';
import {
  BROWSER_METRICS,
  buildTextBenchUrl,
  getBrowserFigures,
  formatTextBenchTables,
  getResultFigures,
  getTextBenchCases,
  parseTextBenchArgs,
  type TextBenchApi,
  type TextBenchArgs,
  type TextBenchCase,
  type TextBenchResult,
  type TextMeasureSummary,
} from './textMeasureBench';

const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

const LOG_FILE = path.join(ROOT, '.cache/bench/progress.log');
const VIEWPORT = { width: 1600, height: 900 };
const READY_TIMEOUT_MS = 180_000;
const PROBE_TIMEOUT_MS = 60_000;
/** The Renderer tab's saved options (`kernel/render/Renderer.ts`' LS_KEY) */
const RENDERER_LS_KEY = 'debugRenderer';

const fail = (message: string): never => {
  out(`${RED}${message}${RESET}`, true);
  process.exit(2);
};

type MeasureWindow = Window & {
  __aekTextMeasure?: { measure: (frames: number) => Promise<TextMeasureSummary> };
};

/** One page of a case: loaded, warmed up and measured; throws naming the step that failed */
const measurePageAsync = async (
  page: Page,
  url: string,
  api: TextBenchApi,
  args: TextBenchArgs,
  errors: string[]
) => {
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await page.addInitScript(
    ({ key, isWebGL }) => {
      if (isWebGL) localStorage.setItem(key, JSON.stringify({ forceWebGL: true }));
    },
    { key: RENDERER_LS_KEY, isWebGL: api === 'webgl' }
  );
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const readMetricsAsync = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const values: Record<string, number> = {};
    for (const m of metrics) {
      if ((BROWSER_METRICS as readonly string[]).includes(m.name)) values[m.name] = m.value;
    }
    return values;
  };
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__AEK_TEST__), null, { timeout: 60_000 });
  const ready = await withTimeout(
    page.evaluate((ms) => window.__AEK_TEST__!.whenSceneReady({ timeoutMs: ms }), READY_TIMEOUT_MS),
    READY_TIMEOUT_MS + EVALUATE_MARGIN_MS,
    'whenSceneReady'
  );
  if (ready.status !== 'READY') throw new Error(`the scene's load: ${ready.status}`);
  await page
    .waitForFunction(() => Boolean((window as MeasureWindow).__aekTextMeasure), null, {
      timeout: PROBE_TIMEOUT_MS,
    })
    .catch(() => {
      throw new Error("the station's probe didn't load (window.__aekTextMeasure)");
    });
  const measure = (frames: number, what: string) =>
    withTimeout(
      page.evaluate((n) => (window as MeasureWindow).__aekTextMeasure!.measure(n), frames),
      (frames / 20) * 1000 + EVALUATE_MARGIN_MS,
      what
    );
  if (args.warmupFrames > 0) await measure(args.warmupFrames, 'the warm-up');
  const before = await readMetricsAsync();
  const summary = await measure(args.frames, 'the measuring');
  summary.browser = getBrowserFigures(before, await readMetricsAsync(), summary.frames);
  const wanted = api === 'webgl' ? 'WebGL2' : 'WebGPU';
  if (summary.backend !== wanted) {
    throw new Error(`the page rendered on ${summary.backend}, not ${wanted}`);
  }
  return summary;
};

/** A case on one API: `--repeat` pages */
const runCaseAsync = async (
  browser: Awaited<ReturnType<typeof launchVerifyChromiumAsync>>['browser'],
  baseUrl: string,
  args: TextBenchArgs,
  c: TextBenchCase,
  api: TextBenchApi
) => {
  const result: TextBenchResult = { case: c, api, summaries: [], errors: [] };
  for (let i = 0; i < args.repeat; i++) {
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: args.dpr });
    try {
      result.summaries.push(
        await measurePageAsync(page, buildTextBenchUrl(baseUrl, c), api, args, result.errors)
      );
    } catch (err) {
      result.failure = (err as Error).message;
      break;
    } finally {
      await withTimeout(page.close(), 30_000, 'closing the page').catch(() => undefined);
    }
  }
  return result;
};

const main = async () => {
  const parsed = parseTextBenchArgs(process.argv.slice(2));
  if ('error' in parsed) return fail(parsed.error);
  const { args } = parsed;
  const watch = setProgressLogFile(LOG_FILE);
  const cases = getTextBenchCases(args);

  const server = args.url
    ? null
    : await startVerifyServerAsync()
        .then(({ server: s, url }) => ({ url, close: () => s.close() }))
        .catch((err: Error) => fail(err.message));
  const baseUrl = server ? server.url : args.url!;
  const launched = await launchVerifyChromiumAsync({
    webgl: false,
    headed: args.headed,
    probeUrl: baseUrl,
    onNote: (note) => out(`${YELLOW}${note}${RESET}`),
  });
  if (launched.useWebGL) {
    out(
      `${YELLOW}! The browser renders through SwiftShader: its GPU figures are the CPU's${RESET}`
    );
  }

  out(
    `Text measurement bench against ${baseUrl} (${launched.label}): ${cases.length} case(s) on ` +
      `${args.apis.join(' and ')}, ${args.repeat} page(s) each, ${args.warmupFrames} + ${args.frames} frames, ` +
      `${VIEWPORT.width} × ${VIEWPORT.height} at a device scale of ${args.dpr}`
  );
  out(`${DIM}Watch it: cd ${ROOT} && ${watch}${RESET}\n`);

  const results: TextBenchResult[] = [];
  try {
    for (const api of args.apis) {
      for (const c of cases) {
        const started = Date.now();
        const result = await runCaseAsync(launched.browser, baseUrl, args, c, api);
        results.push(result);
        const took = `${((Date.now() - started) / 1000).toFixed(1)} s`;
        if (result.failure) {
          out(`${RED}✗ ${api} ${c.label}: ${result.failure}${RESET}`);
        } else {
          const f = getResultFigures(result);
          const gpu = Number.isFinite(f.gpuMs) ? `${f.gpuMs.toFixed(2)} ms` : 'n/a';
          out(
            `  ${api} ${c.label}: GPU ${gpu}, text sync ${f.avg.textMs.toFixed(3)} ms, ` +
              `render submit ${f.avg.renderMs.toFixed(2)} ms ${DIM}(${took})${RESET}`
          );
        }
        for (const e of result.errors.slice(0, 5)) out(`    ${RED}${e.slice(0, 300)}${RESET}`);
      }
    }
  } finally {
    await launched.closeAsync().catch(() => undefined);
    await server?.close();
  }

  out('');
  for (const line of formatTextBenchTables(results)) out(line);
  if (args.json) {
    fs.writeFileSync(args.json, `${JSON.stringify({ args, results }, null, 2)}\n`);
    out(`\n${DIM}Results: ${args.json}${RESET}`);
  }
  if (results.some((r) => r.failure)) process.exit(1);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err: Error) => fail(`The bench stopped: ${err.stack ?? err.message}`));
}
