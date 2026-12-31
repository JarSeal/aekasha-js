/**
 * The animation bench's toolkit parts (p388 Phase 1): where a frame's time goes, from a sampling CPU
 * profile of the page (CDP's `Profiler`), grouped into the animation's costs by module and
 * function (`categorizeFrame`), and the `toolkit` path's tables. Pure: `animationBenchToolkit.test.ts`
 * covers it.
 *
 * The profile is read on the dev server, which serves each engine file at its own URL. A build's
 * chunks would need source maps, so `--profile` refuses `--build`. Three's `skeleton.update` sits
 * in Vite's prebundled three (its `.vite/deps/` chunks), so the scene times it apart (`skeletonMs`,
 * a wrapper per skeleton). A library's code the animation calls (three's maths, an `Object3D`'s
 * matrices) counts as the animation's (`animationLibraries`), found from the profile's call tree; the
 * page's idle time is a category of its own. V8 counts an inlined function's samples in the
 * function it's inlined into, so a category is the code that ran under its modules' names as
 * compiled.
 */
import type { AnimationBenchResult } from './animationBenchTables';
import { combineRuns, medianOf } from './animationBenchTables';

/** The animation's costs a profile's self time is grouped into, in the split's order */
export const COST_CATEGORIES = [
  'facts',
  'graph',
  'sampling',
  'combine',
  'modifiers',
  'boneWrite',
  'sockets',
  'animationOther',
  'animationLibraries',
  'driver',
  'skeletons',
  'physics',
  'libraries',
  'rest',
  'idle',
] as const;

/** One of `COST_CATEGORIES` */
export type CostCategory = (typeof COST_CATEGORIES)[number];

/** The split's column names */
export const COST_CATEGORY_LABELS: Record<CostCategory, string> = {
  facts: 'Facts',
  graph: 'Graph',
  sampling: 'Sampling',
  combine: 'Combine',
  modifiers: 'Modifiers',
  boneWrite: 'Bone write',
  sockets: 'Sockets',
  animationOther: 'Other animation',
  animationLibraries: 'three.js from animation',
  driver: 'Driver',
  skeletons: 'Skeleton updates',
  physics: 'Physics and characters',
  libraries: 'Libraries',
  rest: 'Rest',
  idle: 'Idle',
};

/** The categories that are the engine's animation (the probe's bracket, `animMs`) */
export const ANIMATION_CATEGORIES: readonly CostCategory[] = [
  'facts',
  'graph',
  'sampling',
  'combine',
  'modifiers',
  'boneWrite',
  'sockets',
  'animationOther',
  'animationLibraries',
];

const ANIMATION_DIR = /\/_engine\/features\/animation\/((?:graph\/)?[A-Za-z]+)\.ts/;

/** Modules of the animation feature (`graph/` ones with the prefix) by category */
const MODULE_CATEGORIES: Record<string, CostCategory> = {
  'graph/CharacterFacts': 'facts',
  'graph/AnimGraphRuntime': 'graph',
  'graph/AnimCondition': 'graph',
  'graph/SyncGroups': 'graph',
  'graph/SyncMarkers': 'graph',
  'graph/Phrases': 'graph',
  'graph/AnimActions': 'graph',
  'graph/ClipSets': 'graph',
  'graph/BlendSpace': 'graph',
  'graph/DistanceMatch': 'graph',
  'graph/RootDrift': 'graph',
  'graph/RootTilt': 'graph',
  'graph/RootHeight': 'graph',
  'graph/AnimGraphSeam': 'graph',
  AnimationEvaluate: 'graph',
  AnimationSystem: 'graph',
  AnimationNotifies: 'graph',
  AnimationStats: 'graph',
  PoseBlend: 'sampling',
  ClipBinding: 'sampling',
  ClipFormat: 'sampling',
  'graph/AdditiveReferences': 'sampling',
  'graph/PoseLayers': 'combine',
  'graph/AdditiveRebase': 'combine',
  'graph/Inertialization': 'combine',
  'graph/BoneMask': 'combine',
  'graph/PoseModifiers': 'modifiers',
  'graph/FootModifiers': 'modifiers',
  'graph/PoseMath': 'modifiers',
  RigMatrices: 'boneWrite',
  AnimationMount: 'boneWrite',
  BoneSockets: 'sockets',
  // The driver's calls (`setAnimationFact`, `requestAnimationAction`) and the player's API
  'graph/AnimGraphApi': 'driver',
  AnimationPlayer: 'driver',
};

/** Functions whose module's category isn't theirs: `module#function` */
const FUNCTION_CATEGORIES: Record<string, CostCategory> = {
  'PoseBlend#blendPoses': 'combine',
  'AnimationEvaluate#writeBoneMatrices': 'boneWrite',
  'AnimationEvaluate#writePose': 'boneWrite',
  'AnimationEvaluate#writePieces': 'boneWrite',
  'AnimationEvaluate#writePresentation': 'boneWrite',
  'AnimationEvaluate#writePresentationTransform': 'boneWrite',
  'AnimationEvaluate#writeMorphWeights': 'boneWrite',
};

/**
 * A profile node's category, by its script's URL and its function's name: the animation feature's
 * modules by `MODULE_CATEGORIES` (and `FUNCTION_CATEGORIES`), the bench scene's code and the
 * animation's API it calls as the driver, the libraries (`node_modules`: three.js, prebundled or
 * not), the page's idle time and the rest. One frame alone: `splitCpuProfile` gives a library
 * frame under an animation frame to the animation.
 */
export const categorizeFrame = (url: string, functionName: string): CostCategory => {
  if (functionName === '(idle)') return 'idle';
  // The scene's wrapper around three's `skeleton.update` (`animationBenchToolkit.ts`)
  if (functionName === 'timedUpdate' && url.includes('/scenes/animationBench/')) return 'skeletons';
  const module = ANIMATION_DIR.exec(url)?.[1];
  if (module !== undefined) {
    return (
      FUNCTION_CATEGORIES[`${module}#${functionName}`] ??
      MODULE_CATEGORIES[module] ??
      'animationOther'
    );
  }
  if (/\/scenes\/animationBench\/animationBench[A-Za-z]*\.ts/.test(url)) return 'driver';
  // The physics facade and backend on the main thread, and the characters' brains and controllers
  if (/\/_engine\/features\/(?:physics|character)\//.test(url)) return 'physics';
  if (url.includes('/node_modules/')) return 'libraries';
  return 'rest';
};

/** CDP's `Profiler.Profile`, the fields read here */
export type CpuProfile = {
  nodes: {
    id: number;
    callFrame: { functionName: string; url: string };
    /** Its callees' ids */
    children?: number[];
  }[];
  startTime: number;
  endTime: number;
  samples?: number[];
  /** µs before each sample */
  timeDeltas?: number[];
};

/** The milliseconds a frame each category took, from a profile over `frames` frames */
export type CostSplit = Record<CostCategory, number>;

/** An empty split */
export const createCostSplit = (): CostSplit =>
  Object.fromEntries(COST_CATEGORIES.map((c) => [c, 0])) as CostSplit;

/**
 * Each node's category in its call tree: its own frame's (`categorizeFrame`), except a library's
 * or the rest's frame called (at any depth) from the animation's, which is the animation's
 * (`animationLibraries`), from the driver's, the driver's, from the skeleton updates' wrapper,
 * theirs, and from physics' (Rapier on `MAIN_THREAD`), physics'.
 */
const categorizeNodes = (profile: CpuProfile) => {
  const parents = new Map<number, number>();
  for (const node of profile.nodes) {
    for (const child of node.children ?? []) parents.set(child, node.id);
  }
  const own = new Map<number, CostCategory>();
  for (const node of profile.nodes) {
    own.set(node.id, categorizeFrame(node.callFrame.url, node.callFrame.functionName));
  }
  const isCallee = (category: CostCategory) => category === 'libraries' || category === 'rest';
  const categories = new Map<number, CostCategory>();
  for (const node of profile.nodes) {
    const category = own.get(node.id)!;
    if (!isCallee(category)) {
      categories.set(node.id, category);
      continue;
    }
    let found = category;
    let id = parents.get(node.id);
    while (id !== undefined) {
      const caller = own.get(id)!;
      id = parents.get(id);
      if (isCallee(caller) || caller === 'idle') continue;
      found =
        caller === 'driver' || caller === 'skeletons' || caller === 'physics'
          ? caller
          : 'animationLibraries';
      break;
    }
    categories.set(node.id, found);
  }
  return categories;
};

/**
 * A profile's self time by category (ms a frame, `categorizeNodes`): each sample lasts until the
 * next (the last one the mean interval); the program and GC nodes count as `rest`.
 */
export const splitCpuProfile = (profile: CpuProfile, frames: number): CostSplit => {
  const split = createCostSplit();
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  if (!samples.length || frames <= 0) return split;
  const categories = categorizeNodes(profile);
  const meanDelta = (profile.endTime - profile.startTime) / samples.length;
  for (let k = 0; k < samples.length; k++) {
    const duration = k + 1 < deltas.length ? deltas[k + 1] : meanDelta;
    split[categories.get(samples[k]) ?? 'rest'] += duration / 1000;
  }
  for (const c of COST_CATEGORIES) split[c] /= frames;
  return split;
};

/** A function's self time in the animation (`listAnimationFunctions`): `module#function`, its
 * category and its ms a frame */
export type AnimationFunctionCost = { name: string; category: CostCategory; ms: number };

/**
 * The animation's functions by self time (ms a frame, the most first, `top` of them): the frames
 * of the animation's categories (`ANIMATION_CATEGORIES`) by their module and function (a library's
 * frame under the animation as `animationLibraries`, by its own name). What a category holds.
 */
export const listAnimationFunctions = (
  profile: CpuProfile,
  frames: number,
  top = 15
): AnimationFunctionCost[] => {
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  if (!samples.length || frames <= 0) return [];
  const categories = categorizeNodes(profile);
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const meanDelta = (profile.endTime - profile.startTime) / samples.length;
  const costs = new Map<string, AnimationFunctionCost>();
  for (let k = 0; k < samples.length; k++) {
    const category = categories.get(samples[k]) ?? 'rest';
    if (!ANIMATION_CATEGORIES.includes(category)) continue;
    const { url, functionName } = nodes.get(samples[k])!.callFrame;
    const module = /\/([^/?]+)\.(?:ts|js)(?:\?|$)/.exec(url)?.[1] ?? '(native)';
    const name = `${module}#${functionName || '(anonymous)'}`;
    const cost = costs.get(name) ?? { name, category, ms: 0 };
    cost.ms += (k + 1 < deltas.length ? deltas[k + 1] : meanDelta) / 1000;
    costs.set(name, cost);
  }
  return [...costs.values()]
    .map((cost) => ({ ...cost, ms: cost.ms / frames }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, top);
};

/** The animation's own categories summed (ms a frame) */
export const sumAnimationCategories = (split: CostSplit) =>
  ANIMATION_CATEGORIES.reduce((sum, c) => sum + split[c], 0);

// --- Tables ---

const fixed = (n: number, digits = 2) => (Number.isFinite(n) ? n.toFixed(digits) : '—');

const table = (header: string[], rows: string[][], rightFrom: number) => [
  `| ${header.join(' | ')} |`,
  `| ${header.map((_, i) => (i >= rightFrom ? '---:' : '---')).join(' | ')} |`,
  ...rows.map((row) => `| ${row.join(' | ')} |`),
];

const caseLabel = (r: AnimationBenchResult) =>
  r.path === 'creatures'
    ? `tentacle, spring ${r.springs ?? 'on'}`
    : `${r.model ?? 'ual'}${r.path === 'characters' ? `, bodies (${r.worker ?? 'worker'})` : ''}` +
      `${r.path === 'worker-spike' ? ', in a worker' : ''}` +
      `${r.feet === 'ray' ? ', feet on the ray' : ''}` +
      `${r.ik === 'on' ? ', looking and aiming (IK)' : ''}` +
      `${r.hands === 'off' ? ', no hands' : r.hands === 'set' ? ', hand targets set' : ''}` +
      `${r.shadow ? ', shadow' : ''}${r.spread === 'crowd' ? ', crowd' : ''}` +
      `${r.lod && r.lod !== 'none' ? `, LOD ${r.lod}` : ''}${r.padMs ? `, pad ${r.padMs} ms` : ''}` +
      `${r.meshLevel ? `, mesh level ${r.meshLevel}` : ''}`;

/** The skeleton updates' figure a case's runs give (ms a frame, the median) */
const skeletonMsOf = (r: AnimationBenchResult) =>
  medianOf(r.runs.map((run) => run.summary.figures.skeletonMs.mean));

/** A case's split, each category the median of its runs' (null without a profiled run) */
export const combineSplits = (r: AnimationBenchResult): CostSplit | null => {
  const splits = r.runs.map((run) => run.profile).filter((s): s is CostSplit => Boolean(s));
  if (!splits.length) return null;
  const split = createCostSplit();
  for (const c of COST_CATEGORIES) split[c] = medianOf(splits.map((s) => s[c]));
  return split;
};

/**
 * The `toolkit` cases' table, as Markdown: per count and model, the animation a frame (the
 * probe's bracket) and a character, three's skeleton updates, the driver, the CPU frame, the
 * stats panels' CPU and GPU, and what the engine's animation allocates.
 */
export const formatToolkitTable = (results: AnimationBenchResult[]) => {
  const rows = results.map((r) => {
    const f = combineRuns(r.runs);
    if (!f) return [String(r.count), caseLabel(r), `failed: ${r.failure ?? 'no runs'}`];
    const skeletonMs = skeletonMsOf(r);
    const [low, high] = f.perCharacterSpread;
    return [
      String(r.count),
      caseLabel(r),
      fixed(f.animMs, 3),
      `${fixed(f.perCharacterUs, 1)} (${fixed(low, 1)}-${fixed(high, 1)})`,
      fixed(skeletonMs, 3),
      fixed((skeletonMs * 1000) / r.count, 1),
      fixed(medianOf(r.runs.map((run) => run.summary.figures.skeletonCalls.mean)) / r.count, 2),
      fixed(f.driveMs, 3),
      `${fixed(f.cpuMs)} / ${fixed(f.cpuP90Ms)}`,
      fixed(medianOf(r.runs.map((run) => run.summary.figures.drawCalls.mean)), 0),
      fixed(f.renderMs),
      fixed(f.panelCpuMs),
      fixed(f.panelGpuMs),
      fixed(f.engineBytesPerFrame, 0),
    ];
  });
  return table(
    [
      'Count',
      'Model',
      'Anim ms',
      'Anim µs a character (runs)',
      'Skeletons ms',
      'Skeletons µs a character',
      'Skeleton updates a character',
      'Drive ms',
      'CPU frame mean / p90 ms',
      'Draws',
      'Render submit ms',
      'CPU panel ms',
      'GPU panel ms',
      'Engine animation allocates B/frame',
    ],
    rows,
    2
  );
};

/**
 * The profiled `toolkit` cases' split, as Markdown: µs a character a frame per animation category,
 * their sum against the probe's bracket (the profile's coverage), and the driver's, three's and the
 * rest's ms a frame.
 */
export const formatSplitTable = (results: AnimationBenchResult[]) => {
  const rows = results.flatMap((r) => {
    const split = combineSplits(r);
    const f = combineRuns(r.runs);
    if (!split || !f) return [];
    const perCharacter = (ms: number) => fixed((ms * 1000) / r.count, 1);
    const profiled = sumAnimationCategories(split);
    return [
      [
        String(r.count),
        caseLabel(r),
        ...ANIMATION_CATEGORIES.map((c) => perCharacter(split[c])),
        `${perCharacter(profiled)} / ${perCharacter(medianOf(r.runs.map((run) => run.profileBracketMs)))}`,
        fixed(split.driver, 3),
        fixed(split.skeletons, 3),
        fixed(split.physics, 3),
        fixed(split.libraries, 3),
        fixed(split.rest, 3),
      ],
    ];
  });
  if (!rows.length) return ['No profiled case (`--profile`).'];
  return table(
    [
      'Count',
      'Model',
      ...ANIMATION_CATEGORIES.map((c) => `${COST_CATEGORY_LABELS[c]} µs`),
      "Profiled / its window's bracket µs",
      'Driver ms',
      'Skeletons ms',
      'Physics ms',
      'Libraries ms',
      'Rest ms',
    ],
    rows,
    2
  );
};

// p388 Phase 4
/**
 * The animation LOD cases' table, as Markdown: per count and model, the instances a frame (the
 * runs' medians) on screen at each level and off screen, and those evaluated (posed or advanced)
 * a frame, beside the animation and the skeleton updates a frame and their sum. Empty without a
 * LOD case.
 */
export const formatLodTable = (results: AnimationBenchResult[]) => {
  const withLod = results.filter((r) => r.lod && r.lod !== 'none');
  if (!withLod.length) return [];
  const levelCount = Math.max(
    1,
    ...withLod.flatMap((r) => r.runs.map((run) => run.summary.lod?.levels.length ?? 0))
  );
  const rows = withLod.map((r) => {
    const lods = r.runs.map((run) => run.summary.lod).filter((l) => l);
    const f = combineRuns(r.runs);
    const animMs = f ? f.animMs : NaN;
    const skeletonMs = skeletonMsOf(r);
    return [
      String(r.count),
      caseLabel(r),
      ...Array.from({ length: levelCount }, (_, l) =>
        fixed(medianOf(lods.map((lod) => lod!.levels[l] ?? 0)), 1)
      ),
      fixed(medianOf(lods.map((lod) => lod!.offScreen)), 1),
      fixed(medianOf(lods.map((lod) => lod!.evaluated)), 1),
      fixed(animMs, 3),
      fixed(skeletonMs, 3),
      fixed(animMs + skeletonMs, 3),
    ];
  });
  return table(
    [
      'Count',
      'Model',
      ...Array.from({ length: levelCount }, (_, l) => `Level ${l}`),
      'Off screen',
      'Evaluated a frame',
      'Anim ms',
      'Skeletons ms',
      'Anim + skeletons ms',
    ],
    rows,
    2
  );
};

/** A figure's median over a case's runs (each run's mean, or its `p90`) */
const figureOf = (
  r: AnimationBenchResult,
  key: keyof AnimationBenchResult['runs'][number]['summary']['figures'],
  of: 'mean' | 'p90' = 'mean'
) => medianOf(r.runs.map((run) => run.summary.figures[key][of]));

/**
 * The worker spike's table (p388 Phase 6, D14), as Markdown: each toolkit graph case's main-thread
 * animation (the Facts written, the evaluation or, `worker-spike`, the poses read back, and the
 * skeletons' skin writes), and on `worker-spike` the worker's frame and its animation system, the
 * frames of latency, the frames with new poses and the requests the worker skipped. Only when a
 * `worker-spike` case ran.
 */
export const formatWorkerSpikeTable = (results: AnimationBenchResult[]) => {
  if (!results.some((r) => r.path === 'worker-spike')) return [];
  const rows = results.map((r) => {
    const f = combineRuns(r.runs);
    if (!f) return [String(r.count), caseLabel(r), `failed: ${r.failure ?? 'no runs'}`];
    const isSpike = r.path === 'worker-spike';
    const skeletonMs = skeletonMsOf(r);
    const spike = (text: string) => (isSpike ? text : '—');
    return [
      String(r.count),
      caseLabel(r),
      fixed(f.driveMs, 3),
      fixed(f.animMs, 3),
      isSpike ? fixed(f.matricesMs, 3) : '—',
      fixed(skeletonMs, 3),
      fixed(f.driveMs + f.animMs + f.matricesMs + skeletonMs, 3),
      spike(`${fixed(figureOf(r, 'workerMs'), 2)} / ${fixed(figureOf(r, 'workerMs', 'p90'), 2)}`),
      spike(fixed(figureOf(r, 'workerAnimMs'), 2)),
      spike(
        `${fixed(figureOf(r, 'latencyFrames'), 2)} / ${fixed(figureOf(r, 'latencyFrames', 'p90'), 0)}`
      ),
      spike(fixed(figureOf(r, 'freshPoses'), 2)),
      spike(fixed(figureOf(r, 'workerSkips'), 2)),
      `${fixed(f.cpuMs)} / ${fixed(f.cpuP90Ms)}`,
      fixed(f.panelGpuMs),
    ];
  });
  return table(
    [
      'Count',
      'Model',
      'Drive ms',
      'Anim ms',
      'Read-back ms',
      'Skeletons ms',
      'Main-thread animation ms',
      'Worker frame mean / p90 ms',
      'Worker anim ms',
      'Latency mean / p90 frames',
      'New poses a frame',
      'Skipped a frame',
      'CPU frame mean / p90 ms',
      'GPU panel ms',
    ],
    rows,
    2
  );
};

/** Whether a split's animation sum is within `tolerance` of the bracket's (the section's smoke
 * check: the profile accounts for the bracket) */
export const isSplitCovering = (split: CostSplit, bracketMs: number, tolerance = 0.1) =>
  bracketMs > 0 && Math.abs(sumAnimationCategories(split) - bracketMs) <= tolerance * bracketMs;
