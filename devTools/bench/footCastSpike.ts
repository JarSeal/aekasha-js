/**
 * p402 Phase 0's spike: per-foot casts on the gym's spike course, in each physics target.
 *
 *   npx tsx devTools/bench/footCastSpike.ts [--configs mainThread,workerSab,workerMsg]
 *     [--url <url>] [--headed] [--webgl]
 *
 * Opens the gym with `?footCastSpike=true` (its `_dbg__FootCastSpike.ts`): the player walks and
 * runs the spike course up and down while the page casts at its feet, and reports by section and
 * direction, in cm: on `MAIN_THREAD` the cast's shapes against the support under the sole (one ray
 * at the ankle, heel and ball rays, sphere casts) and a frame of latency simulated (`late1`,
 * `predicted1`); on `WORKER_THREAD` the real replies' latency, without (`late`) and with the
 * predicted places (`predicted`), against each frame's truth. While a foot is held (`planted`) and
 * at its first held frame (`plant`). The verdict goes into the plan.
 *
 * Output: `.cache/bench/progress.log` too, and the rows as JSON in
 * `.cache/bench/footCastSpike.json`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';
import { ROOT } from '../paths';
import { out, setProgressLogFile } from '../progressLog';
import { launchVerifyChromiumAsync, withTimeout } from '../verify/browser';
import { startVerifyServerAsync } from '../verify/devServer';
/** The page's result (`_dbg__FootCastSpike.ts`' `FootCastSpikeResult`, its shape repeated: dev
 * tools don't import the app) */
type FootCastSpikeRow = {
  phase: string;
  mode: string;
  where: string;
  method: string;
  n: number;
  p50: number;
  p95: number;
  max: number;
  mean: number;
};
type FootCastSpikeResult = {
  status: 'RUNNING' | 'DONE' | 'FAILED';
  message?: string;
  workerTarget: string;
  frames: number;
  rows: FootCastSpikeRow[];
  diagnostics?: Record<string, unknown>[];
  latency: {
    framesP50: number;
    framesP95: number;
    framesMax: number;
    msP50: number;
    msP95: number;
  };
};
type SpikeWindow = Window & { __aekFootCastSpike?: FootCastSpikeResult };

const LOG_FILE = path.join(ROOT, '.cache/bench/progress.log');
const JSON_FILE = path.join(ROOT, '.cache/bench/footCastSpike.json');
const PHYSICS_BOOT_KEY = 'AEK_debugPhysicsApiBoot';
const READY_TIMEOUT_MS = 180_000;
const RUN_TIMEOUT_MS = 300_000;
const VIEWPORT = { width: 1280, height: 720 };

const CONFIGS = {
  mainThread: { workerTarget: 'MAIN_THREAD' },
  workerSab: { workerTarget: 'WORKER_THREAD', useSAB: true },
  workerMsg: { workerTarget: 'WORKER_THREAD', useSAB: false },
} as const;
type ConfigName = keyof typeof CONFIGS;

type Args = { configs: ConfigName[]; url: string | null; headed: boolean; webgl: boolean };

const parseArgs = (argv: string[]): Args | { error: string } => {
  const args: Args = {
    configs: ['mainThread', 'workerSab', 'workerMsg'],
    url: null,
    headed: false,
    webgl: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--headed') args.headed = true;
    else if (arg === '--webgl') args.webgl = true;
    else if (arg === '--url') args.url = argv[++i] ?? null;
    else if (arg === '--configs') {
      const names = (argv[++i] ?? '').split(',').filter(Boolean);
      const unknown = names.filter((n) => !(n in CONFIGS));
      if (unknown.length) return { error: `unknown config(s): ${unknown.join(', ')}` };
      args.configs = names as ConfigName[];
    } else return { error: `unknown argument: ${arg}` };
  }
  return args;
};

const runConfigAsync = async (page: Page, baseUrl: string, config: ConfigName) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await page.addInitScript(([key, boot]) => localStorage.setItem(key, boot), [
    PHYSICS_BOOT_KEY,
    JSON.stringify(CONFIGS[config]),
  ] as const);
  const url = new URL(baseUrl);
  url.searchParams.set('isDebug', 'true');
  url.searchParams.set('aekTest', 'true');
  url.searchParams.set('startScene', 'thirdPersonGymScene');
  url.searchParams.set('footCastSpike', 'true');
  await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__AEK_TEST__), null, { timeout: 60_000 });
  const ready = await withTimeout(
    page.evaluate((ms) => window.__AEK_TEST__!.whenSceneReady({ timeoutMs: ms }), READY_TIMEOUT_MS),
    READY_TIMEOUT_MS + 30_000,
    'whenSceneReady'
  );
  if (ready.status !== 'READY') throw new Error(`the scene didn't load (${ready.status})`);
  await page.waitForFunction(
    () => {
      const r = (window as SpikeWindow).__aekFootCastSpike;
      return Boolean(r && r.status !== 'RUNNING');
    },
    null,
    { timeout: RUN_TIMEOUT_MS, polling: 1000 }
  );
  const result = await page.evaluate(() => (window as SpikeWindow).__aekFootCastSpike!);
  return { result, errors };
};

const cell = (r: FootCastSpikeRow | undefined) =>
  r ? `${r.p50} / ${r.p95} / ${r.max} (${r.mean >= 0 ? '+' : ''}${r.mean}) n${r.n}` : '';

/** A table per phase and mode: a row per place, a column per method */
const formatTables = (rows: FootCastSpikeRow[], methods: string[]) => {
  const lines: string[] = [];
  for (const phase of ['plant', 'planted']) {
    for (const mode of ['walk', 'run']) {
      const of = rows.filter(
        (r) => r.phase === phase && r.mode === mode && methods.includes(r.method)
      );
      if (!of.length) continue;
      const places = [...new Set(of.map((r) => r.where))].sort((a, b) =>
        a === 'all' ? 1 : b === 'all' ? -1 : a.localeCompare(b)
      );
      lines.push(`\n### ${phase}, ${mode} (cm: p50 / p95 / max of |error| (mean) n)\n`);
      lines.push(`| place | ${methods.join(' | ')} |`);
      lines.push(`|---|${methods.map(() => '---').join('|')}|`);
      for (const place of places) {
        const cells = methods.map((m) => cell(of.find((r) => r.where === place && r.method === m)));
        lines.push(`| ${place} | ${cells.join(' | ')} |`);
      }
    }
  }
  return lines;
};

const SHAPE_METHODS = [
  'ankle ray',
  'heel+ball rays',
  'heel+tip rays',
  'heel+ball+tip rays',
  'sphere 5 cm',
  'sphere 8 cm',
];

const main = async () => {
  const parsed = parseArgs(process.argv.slice(2));
  if ('error' in parsed) {
    out(parsed.error);
    process.exit(1);
  }
  const args = parsed;
  const watch = setProgressLogFile(LOG_FILE);
  const server = args.url
    ? null
    : await startVerifyServerAsync().then(({ server: s, url }) => ({
        url,
        close: () => s.close(),
      }));
  const baseUrl = server ? server.url : args.url!;
  const launched = await launchVerifyChromiumAsync({
    webgl: args.webgl,
    headed: args.headed,
    probeUrl: baseUrl,
    onNote: (note) => out(note),
  });
  out(`Foot cast spike against ${baseUrl} (${launched.label}): ${args.configs.join(', ')}`);
  out(`Watch it: cd ${ROOT} && ${watch}\n`);
  const all: Record<string, FootCastSpikeResult> = {};
  try {
    for (const config of args.configs) {
      out(`${config}: running the course…`);
      const page = await launched.browser.newPage({ viewport: VIEWPORT });
      try {
        const { result, errors } = await runConfigAsync(page, baseUrl, config);
        all[config] = result;
        if (errors.length) out(`  ${errors.length} page error(s), the first: ${errors[0]}`);
        out(
          `  ${result.status}${result.message ? `: ${result.message}` : ''}, ${result.frames} frames`
        );
        for (const d of result.diagnostics ?? []) out(`  diagnostic: ${JSON.stringify(d)}`);
      } catch (err) {
        out(`  failed: ${(err as Error).message}`);
      } finally {
        await withTimeout(page.close(), 30_000, 'closing the page').catch(() => undefined);
      }
    }
  } finally {
    await launched.closeAsync().catch(() => undefined);
    await server?.close();
  }
  fs.mkdirSync(path.dirname(JSON_FILE), { recursive: true });
  fs.writeFileSync(JSON_FILE, JSON.stringify(all, null, 2));
  for (const [config, result] of Object.entries(all)) {
    out(`\n## ${config} (${result.workerTarget})`);
    if (result.workerTarget === 'WORKER_THREAD') {
      const l = result.latency;
      out(
        `\nReplies' age: ${l.framesP50} frames p50, ${l.framesP95} p95, ${l.framesMax} max; ${l.msP50} ms p50, ${l.msP95} ms p95`
      );
      for (const line of formatTables(result.rows, ['late', 'predicted'])) out(line);
    } else {
      out('\nThe shapes, against the support under the sole:');
      for (const line of formatTables(result.rows, SHAPE_METHODS)) out(line);
      out("\nA frame of latency simulated (last frame's casts against this frame's):");
      for (const line of formatTables(result.rows, ['late1', 'predicted1'])) out(line);
    }
  }
  out(`\nThe rows: ${JSON_FILE}`);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err: Error) => {
    out(err.stack ?? err.message);
    process.exit(1);
  });
}
