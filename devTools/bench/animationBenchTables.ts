/**
 * The animation bench's pure parts (`animationBench.ts`, p382 Phase 0): its arguments, a case's URL,
 * the GC figures from a trace's events, the runs combined, the tables, the verdict on p380 D1,
 * (Phase 5) the engine's against the spike and (p384 Phase 3) the graph's against the engine; p388
 * Phase 1's `toolkit` path's models and flags (its tables and the profile's split are
 * `animationBenchToolkit.ts`').
 * No browser, no file system: `animationBenchTables.test.ts` covers them.
 */
import type { AnimationFunctionCost, CostSplit } from './animationBenchToolkit';

/** The scene's paths (`?animBenchPath=`) */
export type AnimationBenchPath =
  | 'static'
  | 'mixer'
  | 'eval'
  | 'eval-direct'
  | 'engine'
  | 'graph'
  | 'toolkit'
  | 'characters';
const PATHS: readonly string[] = [
  'static',
  'mixer',
  'eval',
  'eval-direct',
  'engine',
  'graph',
  'toolkit',
  'characters',
];

/** The paths on the toolkit graph: a case per model (and, `characters`, per worker target), no
 * workload */
export const TOOLKIT_PATHS: readonly AnimationBenchPath[] = ['toolkit', 'characters'];

/** The `characters` path's physics worker targets (`--worker`) */
export type AnimationBenchWorker = 'main' | 'worker';

/** The `toolkit` path's test characters (`?animBenchModel=`) */
export type AnimationBenchModel = 'aekasha' | 'ual' | 'mpfb';
const MODELS: readonly string[] = ['aekasha', 'ual', 'mpfb'];

/** Where the `toolkit` path's characters stand (`?animBenchSpread=`) */
export type AnimationBenchSpread = 'grid' | 'crowd';

/** The toolkit graph's animation LOD (`?animBenchLod=`, p388 Phase 4): none, the engine's
 * preset, or `--lod-def`'s */
export type AnimationBenchLod = 'none' | 'preset' | 'custom';
const LODS: readonly string[] = ['none', 'preset', 'custom'];

/** The scene's workloads (`?animBenchWorkload=`) */
export type AnimationBenchWorkload = 'full' | 'blend' | 'single';
const WORKLOADS: readonly string[] = ['full', 'blend', 'single'];

/** The scene's own cap (`animationBench.ts`' MAX_COUNT) */
export const MAX_ANIMATION_BENCH_COUNT = 400;

/** p380 D1 stands when the evaluator costs at most this share of the mixer per character */
export const VERDICT_SHARE = 2 / 3;
/** ...and its animation allocates at most this much more than the static path's, a character a
 * frame (bytes, sampled; the harness's own `performance.now()` calls are the static path's). The
 * smallest real leak, one double boxed per character, is 16; one per track about 3 KB. */
export const VERDICT_EXTRA_BYTES_PER_CHARACTER = 1;
/** p382 Phase 5: the engine's evaluator costs at most this share of the spike's `eval-direct` per
 * character (it adds the playbacks' times, fades and the in-place channels), allocating at most
 * `VERDICT_EXTRA_BYTES_PER_CHARACTER` a character a frame */
export const ENGINE_VERDICT_SHARE = 1.1;

/** `npx tsx devTools/bench/animationBench.ts`' arguments */
export type AnimationBenchArgs = {
  counts: number[];
  paths: AnimationBenchPath[];
  workloads: AnimationBenchWorkload[];
  /** Pages per case: the tables give the median of their figures */
  runs: number;
  warmupFrames: number;
  frames: number;
  /** A running dev server's root, else its own */
  url: string | null;
  headed: boolean;
  webgl: boolean;
  /** Writes the results there too, as JSON */
  json: string | null;
  /** ENGINE and GRAPH: footstep notifies on the walk and jog clips, and a listener (p379) */
  notifies: boolean;
  /** `toolkit` and `characters`: the test characters, each a case */
  models: AnimationBenchModel[];
  /** `characters`: the physics worker targets, each a case */
  workers: AnimationBenchWorker[];
  /** `toolkit`: the sun casts, and the characters */
  shadow: boolean;
  spread: AnimationBenchSpread;
  /** A sampling CPU profile over a third window, its time split by category (the dev server) */
  profile: boolean;
  /** `toolkit` and `characters`: the animation LODs, each a case (p388 Phase 4) */
  lods: AnimationBenchLod[];
  /** `custom`'s def, as JSON (an `AnimationLodDef`) */
  lodDef: string | null;
  /** A busy wait this long in each frame's update (ms; 0 none): the CPU frame padded, to see
   * whether the GPU figure follows it (p388 Phase 3's open question) */
  padMs: number;
  /** Runs a minified test build of the dev data (`.cache/bench/build`), built first */
  build: boolean;
  /** With `build`: the last build, not built again */
  reuseBuild: boolean;
};

/** The arguments, or the first problem with them */
export const parseAnimationBenchArgs = (
  argv: string[]
): { args: AnimationBenchArgs } | { error: string } => {
  const args: AnimationBenchArgs = {
    counts: [10, 50, 100],
    paths: ['static', 'mixer', 'eval', 'eval-direct', 'engine', 'graph'],
    workloads: ['full'],
    runs: 3,
    warmupFrames: 120,
    frames: 300,
    url: null,
    headed: false,
    webgl: false,
    json: null,
    notifies: false,
    models: ['ual'],
    workers: ['worker'],
    shadow: false,
    spread: 'grid',
    lods: ['none'],
    lodDef: null,
    padMs: 0,
    profile: false,
    build: false,
    reuseBuild: false,
  };
  const withValue = [
    '--counts',
    '--paths',
    '--workloads',
    '--runs',
    '--warmup',
    '--frames',
    '--url',
    '--json',
    '--models',
    '--spread',
    '--worker',
    '--lod',
    '--lod-def',
    '--pad-ms',
  ];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = withValue.includes(arg) ? argv[++i] : undefined;
    if (withValue.includes(arg) && value === undefined) return { error: `${arg} needs a value` };
    if (arg === '--counts') {
      const counts = value!.split(',').map(Number);
      if (!counts.every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_ANIMATION_BENCH_COUNT)) {
        return {
          error: `--counts: whole numbers from 1 to ${MAX_ANIMATION_BENCH_COUNT} (${value})`,
        };
      }
      args.counts = counts;
    } else if (arg === '--paths') {
      const paths = value!.split(',');
      if (!paths.every((p) => PATHS.includes(p))) {
        return { error: `--paths: ${PATHS.join(', ')}, comma separated (${value})` };
      }
      args.paths = paths as AnimationBenchPath[];
    } else if (arg === '--workloads') {
      const workloads = value!.split(',');
      if (!workloads.every((w) => WORKLOADS.includes(w))) {
        return { error: `--workloads: ${WORKLOADS.join(', ')}, comma separated (${value})` };
      }
      args.workloads = workloads as AnimationBenchWorkload[];
    } else if (arg === '--runs' || arg === '--warmup' || arg === '--frames') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < (arg === '--warmup' ? 0 : 1)) {
        return { error: `${arg}: a whole number (${value})` };
      }
      if (arg === '--runs') args.runs = n;
      else if (arg === '--warmup') args.warmupFrames = n;
      else args.frames = n;
    } else if (arg === '--url') args.url = value!;
    else if (arg === '--json') args.json = value!;
    else if (arg === '--headed') args.headed = true;
    else if (arg === '--webgl') args.webgl = true;
    else if (arg === '--notifies') args.notifies = true;
    else if (arg === '--models') {
      const models = value!.split(',');
      if (!models.every((m) => MODELS.includes(m))) {
        return { error: `--models: ${MODELS.join(', ')}, comma separated (${value})` };
      }
      args.models = models as AnimationBenchModel[];
    } else if (arg === '--worker') {
      const workers = value!.split(',');
      if (!workers.every((w) => w === 'main' || w === 'worker')) {
        return { error: `--worker: main, worker, comma separated (${value})` };
      }
      args.workers = workers as AnimationBenchWorker[];
    } else if (arg === '--spread') {
      if (value !== 'grid' && value !== 'crowd')
        return { error: `--spread: grid or crowd (${value})` };
      args.spread = value;
    } else if (arg === '--lod') {
      const lods = value!.split(',');
      if (!lods.every((l) => LODS.includes(l))) {
        return { error: `--lod: ${LODS.join(', ')}, comma separated (${value})` };
      }
      args.lods = lods as AnimationBenchLod[];
    } else if (arg === '--lod-def') {
      try {
        JSON.parse(value!);
      } catch {
        return { error: `--lod-def: an AnimationLodDef as JSON (${value})` };
      }
      args.lodDef = value!;
    } else if (arg === '--pad-ms') {
      const ms = Number(value);
      if (!(ms >= 0)) return { error: `--pad-ms: milliseconds, 0 or more (${value})` };
      args.padMs = ms;
    } else if (arg === '--shadow') args.shadow = true;
    else if (arg === '--profile') args.profile = true;
    else if (arg === '--build') args.build = true;
    else if (arg === '--reuse-build') args.reuseBuild = true;
    else return { error: `Unknown argument: ${arg}` };
  }
  if (args.reuseBuild && !args.build) return { error: '--reuse-build needs --build' };
  if (args.lods.includes('custom') !== Boolean(args.lodDef)) {
    return { error: '--lod custom and --lod-def: both or neither' };
  }
  if (args.build && args.url) return { error: '--build and --url: one server' };
  if (args.profile && args.build) {
    return {
      error:
        "--profile reads the dev server's module URLs (a build's chunks would need source maps): run it without --build",
    };
  }
  return { args };
};

/** One measured case */
export type AnimationBenchCase = {
  count: number;
  path: AnimationBenchPath;
  workload: AnimationBenchWorkload;
  /** With the footstep notifies and their listener */
  notifies?: boolean;
  /** `toolkit`'s and `characters`' */
  model?: AnimationBenchModel;
  shadow?: boolean;
  spread?: AnimationBenchSpread;
  /** `characters`' */
  worker?: AnimationBenchWorker;
  /** `toolkit`'s and `characters`': the animation LOD ('none' or left out: none), `custom`'s def
   * as JSON, and the frame's CPU pad (ms) */
  lod?: AnimationBenchLod;
  lodDef?: string;
  padMs?: number;
};

/** Every case: the workloads' paths by workload, then count, then path; then the toolkit graph's
 * (`TOOLKIT_PATHS`, no workload) by path, count, model, (`characters`) worker target and LOD */
export const listAnimationBenchCases = (args: AnimationBenchArgs): AnimationBenchCase[] => [
  ...args.workloads.flatMap((workload) =>
    args.counts.flatMap((count) =>
      args.paths
        .filter((path) => !TOOLKIT_PATHS.includes(path))
        .map((path) => ({ count, path, workload, notifies: args.notifies }))
    )
  ),
  ...TOOLKIT_PATHS.filter((path) => args.paths.includes(path)).flatMap((path) =>
    args.counts.flatMap((count) =>
      args.models.flatMap((model) =>
        (path === 'characters' ? args.workers : [undefined]).flatMap((worker) =>
          args.lods.map(
            (lod): AnimationBenchCase => ({
              count,
              path,
              workload: 'full',
              model,
              shadow: args.shadow,
              spread: args.spread,
              ...(worker ? { worker } : {}),
              ...(lod !== 'none' ? { lod } : {}),
              ...(lod === 'custom' ? { lodDef: args.lodDef! } : {}),
              ...(args.padMs > 0 ? { padMs: args.padMs } : {}),
            })
          )
        )
      )
    )
  ),
];

/** A case's page: the debug env, the test bridge (its fixed frame delta: the same poses on every
 * run), the scene and its flags */
export const buildAnimationBenchUrl = (baseUrl: string, c: AnimationBenchCase) => {
  const params = new URLSearchParams();
  params.set('isDebug', 'true');
  params.set('aekTest', 'true');
  params.set('startScene', 'animationBench');
  params.set('animBenchPath', c.path);
  params.set('animBenchCount', String(c.count));
  params.set('animBenchWorkload', c.workload);
  if (c.notifies) params.set('animBenchNotifies', 'true');
  if (TOOLKIT_PATHS.includes(c.path)) {
    params.set('animBenchModel', c.model ?? 'ual');
    if (c.shadow) params.set('animBenchShadow', 'true');
    if (c.spread === 'crowd') params.set('animBenchSpread', 'crowd');
    if (c.lod === 'preset') params.set('animBenchLod', 'preset');
    if (c.lod === 'custom') params.set('animBenchLod', c.lodDef!);
    if (c.padMs) params.set('animBenchPadMs', String(c.padMs));
  }
  return `${baseUrl.replace(/\/$/, '')}/?${params}`;
};

// --- GC from a trace ---

/** A Chrome trace event, the fields read here */
export type TraceEvent = {
  name: string;
  ph: string;
  pid: number;
  tid: number;
  /** Microseconds, on a complete event (`X`) */
  dur?: number;
  args?: { name?: string; usedHeapSizeBefore?: number; usedHeapSizeAfter?: number };
};

/** The page's main thread's collections over the trace */
export type GcFigures = {
  /** Collections (minor and major), and the major ones alone */
  count: number;
  major: number;
  /** Their time, ms */
  ms: number;
  /** The heap they freed, MB: over a steady window, what the thread allocated */
  collectedMB: number;
};

const GC_EVENTS = new Set(['MinorGC', 'MajorGC']);

/**
 * The collections of the page's main thread in a trace (categories `devtools.timeline`): its
 * `MinorGC` and `MajorGC` complete events, their time and the heap they freed. The main thread is
 * the renderer main thread (`CrRendererMain`) with the most events, the measured page's, apart from
 * its workers' (physics, assets) and another tab's. Null without one.
 */
export const summarizeGcEvents = (events: readonly TraceEvent[]): GcFigures | null => {
  const mains = new Set<string>();
  for (const e of events) {
    if (e.ph === 'M' && e.name === 'thread_name' && e.args?.name === 'CrRendererMain') {
      mains.add(`${e.pid}:${e.tid}`);
    }
  }
  const eventCounts = new Map<string, number>();
  for (const e of events) {
    const key = `${e.pid}:${e.tid}`;
    if (mains.has(key)) eventCounts.set(key, (eventCounts.get(key) ?? 0) + 1);
  }
  let main: string | null = null;
  for (const [key, n] of eventCounts) if (!main || n > eventCounts.get(main)!) main = key;
  if (!main) return null;
  const figures: GcFigures = { count: 0, major: 0, ms: 0, collectedMB: 0 };
  for (const e of events) {
    if (e.ph !== 'X' || !GC_EVENTS.has(e.name) || `${e.pid}:${e.tid}` !== main) continue;
    figures.count++;
    if (e.name === 'MajorGC') figures.major++;
    figures.ms += (e.dur ?? 0) / 1000;
    const before = e.args?.usedHeapSizeBefore;
    const after = e.args?.usedHeapSizeAfter;
    if (before !== undefined && after !== undefined) {
      figures.collectedMB += Math.max(0, before - after) / (1024 * 1024);
    }
  }
  return figures;
};

// --- Allocations from a sampling heap profile ---

/** A node of a sampling heap profile (CDP `HeapProfiler.SamplingHeapProfileNode`), the fields read */
export type HeapProfileNode = {
  callFrame: { functionName: string; url: string };
  /** Bytes allocated in this frame itself (sampled) */
  selfSize: number;
  children: HeapProfileNode[];
};

const subtreeSize = (node: HeapProfileNode): number =>
  node.children.reduce((sum, child) => sum + subtreeSize(child), node.selfSize);

const NEVER = () => false;

/** The bytes allocated under the frames whose URL matches: each matching frame's whole subtree
 * (what it called included), a match below a match counted once, nothing under a frame `isSkipped`
 * matches above a match (the engine's animation called by the bench's driver is the driver's) */
export const sumAllocationsUnder = (
  head: HeapProfileNode,
  isMatch: (url: string) => boolean,
  isSkipped: (url: string) => boolean = NEVER
): number => {
  if (isSkipped(head.callFrame.url)) return 0;
  if (isMatch(head.callFrame.url)) return subtreeSize(head);
  return head.children.reduce(
    (sum, child) => sum + sumAllocationsUnder(child, isMatch, isSkipped),
    0
  );
};

/** A function's own allocations under the matching frames (bytes, sampled) */
export type AllocationSite = { site: string; bytes: number };

/** The functions that allocated under the frames whose URL matches, largest first (their own
 * bytes, summed over every call path; a site is the function's name and its file's last part;
 * `isSkipped` as `sumAllocationsUnder`'s) */
export const listAllocationSites = (
  head: HeapProfileNode,
  isMatch: (url: string) => boolean,
  top = 5,
  isSkipped: (url: string) => boolean = NEVER
): AllocationSite[] => {
  const sites = new Map<string, number>();
  const add = (node: HeapProfileNode) => {
    if (node.selfSize > 0) {
      const file = node.callFrame.url.split('?')[0].split('/').pop() || '(native)';
      const site = `${node.callFrame.functionName || '(anonymous)'} ${file}`;
      sites.set(site, (sites.get(site) ?? 0) + node.selfSize);
    }
    for (const child of node.children) add(child);
  };
  const visit = (node: HeapProfileNode) => {
    if (isSkipped(node.callFrame.url)) return;
    if (isMatch(node.callFrame.url)) add(node);
    else for (const child of node.children) visit(child);
  };
  visit(head);
  return [...sites]
    .map(([site, bytes]) => ({ site, bytes }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, top);
};

/** The scene's animation code (its system and the paths' modules; ENGINE's driver, with the
 * engine's player it calls), not its probe */
export const isAnimationWorkUrl = (url: string) =>
  /\/scenes\/animationBench\/animationBench[A-Za-z]*\.ts/.test(url);

/** The engine's animation feature, its graph's modules too (ENGINE's and GRAPH's evaluation, from
 * its system: the driver's calls into it are skipped, `isAnimationWorkUrl`'s) */
export const isEngineAnimationUrl = (url: string) =>
  /\/_engine\/features\/animation\/(?:graph\/)?[A-Za-z]+\.ts/.test(url);

// --- Results ---

/** A figure over a measurement's frames: the probe's (`_dbg__animationBench.ts`) */
export type BenchFigure = { mean: number; median: number; p90: number };
type FrameKey =
  | 'animMs'
  | 'matricesMs'
  | 'driveMs'
  | 'renderMs'
  | 'cpuMs'
  | 'intervalMs'
  | 'drawCalls'
  | 'notifies'
  | 'skeletonMs'
  | 'skeletonCalls';

/** A path's largest gap from the mixer's bones (metres; the engine's workload part from eval's,
 * null where it isn't measured: another path, or the full workload) */
export type PoseGap = { eval: number; evalDirect: number; engine: number | null };

/** The probe's `measure()` result, the fields the bench reads */
export type AnimationBenchSummary = {
  frames: number;
  figures: Record<FrameKey, BenchFigure>;
  path: string;
  workload: string;
  model?: string;
  shadow?: boolean;
  spread?: string;
  physicsTarget?: string;
  /** With an animation LOD: its instances a frame (means) on screen at each level and off screen,
   * and the evaluations' share (each instance's 1 / its rate, summed: posed and advanced a
   * frame) */
  lod?: { levels: number[]; offScreen: number; evaluated: number } | null;
  count: number;
  backend: string;
  poseCheck: { exact: PoseGap; workload: PoseGap; poses: number } | null;
  poseCheckLimits: { exact: number; workload: number };
};

/** One page's figures */
export type AnimationBenchRun = {
  summary: AnimationBenchSummary;
  /** The measuring window's wall time, s (the GC figures' rate) */
  seconds: number;
  gc: GcFigures | null;
  /** The bytes the animation's code allocated a frame (`sumAllocationsUnder`), sampled */
  animationBytesPerFrame: number;
  /** Where it allocated, over the whole window (`listAllocationSites`) */
  allocationSites: AllocationSite[];
  /** The bytes the engine's animation allocated a frame from its own system, the driver's calls
   * apart (`isEngineAnimationUrl`), sampled */
  engineBytesPerFrame: number;
  engineAllocationSites: AllocationSite[];
  /** The stats panels' CPU and GPU figures (ms), sampled while measuring */
  panelCpuMs: number;
  panelGpuMs: number;
  /** `--profile`: the third window's split (ms a frame by category), else null */
  profile: CostSplit | null;
  /** ...and that window's bracket (`animMs`' mean), NaN without */
  profileBracketMs: number;
  /** ...and the animation's functions by self time (`listAnimationFunctions`), [] without */
  profileFunctions: AnimationFunctionCost[];
};

/** A case's runs, or why it has none */
export type AnimationBenchResult = AnimationBenchCase & {
  runs: AnimationBenchRun[];
  errors: string[];
  failure?: string;
};

/** A case's figures: each the median of its runs' */
export type CombinedFigures = {
  animMs: number;
  matricesMs: number;
  /** ENGINE's weight writes or GRAPH's Facts (ms; 0 on the other paths) */
  driveMs: number;
  /** (animMs + matricesMs) / count, µs */
  perCharacterUs: number;
  /** The runs' lowest and highest `perCharacterUs` */
  perCharacterSpread: [number, number];
  cpuMs: number;
  cpuP90Ms: number;
  renderMs: number;
  panelCpuMs: number;
  panelGpuMs: number;
  gcPerSecond: number;
  gcMsPerSecond: number;
  collectedMBPerSecond: number;
  majorGcs: number;
  animationBytesPerFrame: number;
  engineBytesPerFrame: number;
};

/** The median of the numbers that are finite, NaN for none */
export const medianOf = (values: number[]) => {
  const valid = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!valid.length) return NaN;
  const mid = valid.length >> 1;
  return valid.length % 2 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
};

/** The mean of the samples that are numbers (NaN: a figure the panel showed as n/a), NaN for none */
export const averageSamples = (samples: number[]) => {
  const valid = samples.filter((n) => Number.isFinite(n));
  return valid.length ? valid.reduce((sum, n) => sum + n, 0) / valid.length : NaN;
};

/** A case's figures from its runs (the frames' means: a frame's cost with its collections) */
export const combineRuns = (runs: AnimationBenchRun[]): CombinedFigures | null => {
  if (!runs.length) return null;
  const of = (read: (run: AnimationBenchRun) => number) => medianOf(runs.map(read));
  const perCharacter = runs.map(
    (r) =>
      ((r.summary.figures.animMs.mean + r.summary.figures.matricesMs.mean) * 1000) /
      Math.max(1, r.summary.count)
  );
  const rate = (read: (gc: GcFigures) => number) =>
    of((r) => (r.gc ? read(r.gc) / r.seconds : NaN));
  return {
    animMs: of((r) => r.summary.figures.animMs.mean),
    matricesMs: of((r) => r.summary.figures.matricesMs.mean),
    driveMs: of((r) => r.summary.figures.driveMs.mean),
    perCharacterUs: medianOf(perCharacter),
    perCharacterSpread: [Math.min(...perCharacter), Math.max(...perCharacter)],
    cpuMs: of((r) => r.summary.figures.cpuMs.mean),
    cpuP90Ms: of((r) => r.summary.figures.cpuMs.p90),
    renderMs: of((r) => r.summary.figures.renderMs.mean),
    panelCpuMs: of((r) => r.panelCpuMs),
    panelGpuMs: of((r) => r.panelGpuMs),
    gcPerSecond: rate((gc) => gc.count),
    gcMsPerSecond: rate((gc) => gc.ms),
    collectedMBPerSecond: rate((gc) => gc.collectedMB),
    majorGcs: of((r) => r.gc?.major ?? NaN),
    animationBytesPerFrame: of((r) => r.animationBytesPerFrame),
    engineBytesPerFrame: of((r) => r.engineBytesPerFrame),
  };
};

const fixed = (n: number, digits = 2) => (Number.isFinite(n) ? n.toFixed(digits) : '—');
const mm = (metres: number) => `${(metres * 1000).toFixed(3)} mm`;

const table = (header: string[], rows: string[][], rightFrom: number) => {
  const lines = [`| ${header.join(' | ')} |`];
  lines.push(`| ${header.map((_, i) => (i >= rightFrom ? '---:' : '---')).join(' | ')} |`);
  for (const row of rows) lines.push(`| ${row.join(' | ')} |`);
  return lines;
};

/** The pose check's lines for a workload (the same on every case of it: read from the first;
 * the engine's from an engine case) */
export const formatPoseCheck = (results: AnimationBenchResult[]) => {
  const summary = results.find((r) => r.runs[0]?.summary.poseCheck)?.runs[0].summary;
  if (!summary?.poseCheck) return ['Pose check: none read.'];
  const { exact, workload, poses } = summary.poseCheck;
  const limits = summary.poseCheckLimits;
  const lines = [
    `Pose check against the mixer (${poses} poses): exact eval ${mm(exact.eval)}, eval-direct ${mm(exact.evalDirect)} (bar ${mm(limits.exact)}); ` +
      `the workload's eval ${mm(workload.eval)}, eval-direct ${mm(workload.evalDirect)} (bar ${mm(limits.workload)}).`,
  ];
  const engine = results.find((r) => r.path === 'engine' && r.runs[0]?.summary.poseCheck)?.runs[0]
    .summary.poseCheck;
  if (engine && engine.exact.engine !== null) {
    const fromEval =
      engine.workload.engine === null
        ? 'n/a (the layer plays whole: the evaluator has no per-bone weights)'
        : `${mm(engine.workload.engine)} (bar ${mm(limits.workload)})`;
    lines.push(
      `The engine: exact ${mm(engine.exact.engine)} from the mixer (bar ${mm(limits.exact)}); the workload's from eval (the same method) ${fromEval}.`
    );
  }
  return lines;
};

/** Whether a pose check is over either bar (the bench fails then: a path doing less work) */
export const isPoseCheckOver = (summary: AnimationBenchSummary) => {
  const check = summary.poseCheck;
  if (!check) return true;
  const limits = summary.poseCheckLimits;
  return (
    Math.max(check.exact.eval, check.exact.evalDirect, check.exact.engine ?? 0) > limits.exact ||
    Math.max(check.workload.eval, check.workload.evalDirect, check.workload.engine ?? 0) >
      limits.workload
  );
};

/** A workload's table, as Markdown: a row per count and path, the CPU frame's excess over the
 * static path's at the same count */
export const formatWorkloadTable = (results: AnimationBenchResult[]) => {
  const combined = results.map((r) => ({ r, f: combineRuns(r.runs) }));
  const staticCpu = new Map<number, number>();
  for (const { r, f } of combined) if (r.path === 'static' && f) staticCpu.set(r.count, f.cpuMs);
  const rows = combined.map(({ r, f }) => {
    if (!f) return [String(r.count), r.path, `failed: ${r.failure ?? 'no runs'}`];
    const base = staticCpu.get(r.count);
    const [low, high] = f.perCharacterSpread;
    return [
      String(r.count),
      r.path,
      fixed(f.animMs, 3),
      fixed(f.matricesMs, 3),
      `${fixed(f.perCharacterUs, 1)} (${fixed(low, 1)}-${fixed(high, 1)})`,
      fixed(f.driveMs, 3),
      `${fixed(f.cpuMs)} / ${fixed(f.cpuP90Ms)}`,
      base === undefined ? '—' : fixed(f.cpuMs - base),
      fixed(f.panelCpuMs),
      fixed(f.panelGpuMs),
      `${fixed(f.gcPerSecond, 1)} / ${fixed(f.gcMsPerSecond, 2)}`,
      fixed(f.collectedMBPerSecond, 2),
      fixed(f.animationBytesPerFrame, 0),
      fixed(f.engineBytesPerFrame, 0),
    ];
  });
  return table(
    [
      'Count',
      'Path',
      'Anim ms',
      'Matrices ms',
      'Per character µs (runs)',
      'Drive ms',
      'CPU frame mean / p90 ms',
      'Over static ms',
      'CPU panel ms',
      'GPU panel ms',
      'GCs/s / GC ms/s',
      'Page collected MB/s',
      'Scene code allocates B/frame',
      'Engine animation allocates B/frame',
    ],
    rows,
    2
  );
};

/** The verdict on p380 D1 for a workload: at its largest count with both, the evaluator's cost per
 * character against the mixer's, and whether it collects more than the static path */
export const formatVerdict = (results: AnimationBenchResult[]) => {
  const at = (count: number, path: AnimationBenchPath) =>
    combineRuns(results.find((r) => r.count === count && r.path === path)?.runs ?? []);
  const counts = [...new Set(results.map((r) => r.count))].sort((a, b) => b - a);
  const count = counts.find((n) => at(n, 'mixer') && at(n, 'eval'));
  if (count === undefined)
    return { lines: ['Verdict: needs the mixer and eval paths.'], stands: null };
  const mixer = at(count, 'mixer')!;
  const lines: string[] = [];
  let stands = true;
  for (const path of ['eval', 'eval-direct'] as const) {
    const f = at(count, path);
    if (!f) continue;
    const share = f.perCharacterUs / mixer.perCharacterUs;
    if (path === 'eval' && !(share <= VERDICT_SHARE)) stands = false;
    lines.push(
      `${path} at ${count}: ${fixed(f.perCharacterUs, 1)} µs a character against the mixer's ${fixed(mixer.perCharacterUs, 1)} µs ` +
        `(${fixed(share * 100, 0)} %, ${fixed(mixer.perCharacterUs / f.perCharacterUs, 2)}× cheaper)`
    );
  }
  const evalFigures = at(count, 'eval')!;
  const still = at(count, 'static');
  const extraPerCharacter =
    (evalFigures.animationBytesPerFrame - (still?.animationBytesPerFrame ?? 0)) / count;
  if (!(extraPerCharacter <= VERDICT_EXTRA_BYTES_PER_CHARACTER)) stands = false;
  lines.push(
    `The animation allocates a frame: eval ${fixed(evalFigures.animationBytesPerFrame, 0)} B, mixer ${fixed(mixer.animationBytesPerFrame, 0)} B, ` +
      `static ${still ? `${fixed(still.animationBytesPerFrame, 0)} B` : '— (not run: eval read alone)'}; ` +
      `eval over static ${fixed(extraPerCharacter, 2)} B a character (sampled)`
  );
  lines.push(
    stands
      ? `Verdict: p380 D1 stands (eval at most ${fixed(VERDICT_SHARE * 100, 0)} % of the mixer a character, allocating at most ${VERDICT_EXTRA_BYTES_PER_CHARACTER} B a character a frame over the static path).`
      : `Verdict: eval isn't clearly cheaper (over ${fixed(VERDICT_SHARE * 100, 0)} % of the mixer a character, or allocating over ${VERDICT_EXTRA_BYTES_PER_CHARACTER} B a character a frame over the static path): p380 D1 goes back to the user.`
  );
  return { lines, stands };
};

/**
 * The verdict on the engine (p382 Phase 5) for a workload: at its largest count with both, the
 * engine's cost per character against the spike's `eval-direct` (`ENGINE_VERDICT_SHARE`), and what
 * its animation allocates from its own system over the static path's; the driver's allocations
 * (the API's calls) reported apart.
 */
export const formatEngineVerdict = (results: AnimationBenchResult[]) => {
  const at = (count: number, path: AnimationBenchPath) =>
    combineRuns(results.find((r) => r.count === count && r.path === path)?.runs ?? []);
  const counts = [...new Set(results.map((r) => r.count))].sort((a, b) => b - a);
  const count = counts.find((n) => at(n, 'engine') && at(n, 'eval-direct'));
  if (count === undefined) {
    return { lines: ['Engine verdict: needs the engine and eval-direct paths.'], stands: null };
  }
  const engine = at(count, 'engine')!;
  const direct = at(count, 'eval-direct')!;
  const still = at(count, 'static');
  const share = engine.perCharacterUs / direct.perCharacterUs;
  const extraPerCharacter =
    (engine.engineBytesPerFrame - (still?.engineBytesPerFrame ?? 0)) / count;
  const stands =
    share <= ENGINE_VERDICT_SHARE && extraPerCharacter <= VERDICT_EXTRA_BYTES_PER_CHARACTER;
  const lines = [
    `engine at ${count}: ${fixed(engine.perCharacterUs, 1)} µs a character against eval-direct's ${fixed(direct.perCharacterUs, 1)} µs (${fixed(share * 100, 0)} %)`,
    `The engine's animation allocates ${fixed(engine.engineBytesPerFrame, 0)} B a frame from its system (${fixed(extraPerCharacter, 2)} B a character over static, sampled); ` +
      `the driver's weight writes ${fixed(engine.driveMs, 3)} ms and ${fixed(engine.animationBytesPerFrame / count, 1)} B a character a frame`,
    stands
      ? `Engine verdict: within ${fixed((ENGINE_VERDICT_SHARE - 1) * 100, 0)} % of eval-direct a character, its evaluator allocating at most ${VERDICT_EXTRA_BYTES_PER_CHARACTER} B a character a frame.`
      : `Engine verdict: over ${fixed((ENGINE_VERDICT_SHARE - 1) * 100, 0)} % of eval-direct a character, or allocating: find the gap before Phase 5 ends.`,
  ];
  return { lines, stands };
};

/**
 * The graph against the engine (p384 Phase 3) for a workload: at its largest count with both, the
 * graph's cost per character against the clip player's (no bar: a graph does more, its layers'
 * masks, its rows and its own blend spaces' weights), and whether its evaluation allocates from
 * the engine's system over the static path's (the verdict: at most
 * `VERDICT_EXTRA_BYTES_PER_CHARACTER` a character a frame); the driver's Facts reported apart.
 */
export const formatGraphVerdict = (results: AnimationBenchResult[]) => {
  const at = (count: number, path: AnimationBenchPath) =>
    combineRuns(results.find((r) => r.count === count && r.path === path)?.runs ?? []);
  const counts = [...new Set(results.map((r) => r.count))].sort((a, b) => b - a);
  const count = counts.find((n) => at(n, 'graph') && at(n, 'engine'));
  if (count === undefined) {
    return { lines: ['Graph verdict: needs the graph and engine paths.'], stands: null };
  }
  const graph = at(count, 'graph')!;
  const engine = at(count, 'engine')!;
  const still = at(count, 'static');
  const share = graph.perCharacterUs / engine.perCharacterUs;
  const extraPerCharacter = (graph.engineBytesPerFrame - (still?.engineBytesPerFrame ?? 0)) / count;
  const stands = extraPerCharacter <= VERDICT_EXTRA_BYTES_PER_CHARACTER;
  const lines = [
    `graph at ${count}: ${fixed(graph.perCharacterUs, 1)} µs a character against the engine's clip player's ${fixed(engine.perCharacterUs, 1)} µs (${fixed(share * 100, 0)} %)`,
    `The graph's evaluation allocates ${fixed(graph.engineBytesPerFrame, 0)} B a frame from the engine's system (${fixed(extraPerCharacter, 2)} B a character over static, sampled); ` +
      `the driver's Facts ${fixed(graph.driveMs, 3)} ms and ${fixed(graph.animationBytesPerFrame / count, 1)} B a character a frame, ` +
      `the clip player's weights ${fixed(engine.driveMs, 3)} ms`,
    stands
      ? `Graph verdict: its evaluation allocates at most ${VERDICT_EXTRA_BYTES_PER_CHARACTER} B a character a frame.`
      : `Graph verdict: its evaluation allocates (over ${VERDICT_EXTRA_BYTES_PER_CHARACTER} B a character a frame): find it before Phase 3 ends.`,
  ];
  return { lines, stands };
};
