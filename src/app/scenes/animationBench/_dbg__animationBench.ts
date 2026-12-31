import { ComponentType, ECSSystemStage, getRenderer } from 'aekasha';
import type { ECSWorld } from 'aekasha';
import { registerStatsSource } from 'aekasha/debug';
import {
  animationBenchSettings,
  animationBenchState,
  onAnimationBenchExit,
} from './animationBench';
import { POSE_CHECK_LIMITS } from './animationBenchCharacters';
import { SPIKE_FIGURE } from './animationBenchWorkerSpike';

// The animation bench's measuring (p382 Phase 0, debug env): systems at the stages' far ends
// bracket the CPU frame (the first MAIN system to the first LATE_MAIN one: the update and the
// render submit, the skeletons' updates in it) and the render submit (the last APP_RENDER_SYNC
// system to the first LATE_MAIN one); the scene's own systems time the animation, the matrices
// and ENGINE's weight writes or GRAPH's and TOOLKIT's Facts (`animationBenchState.frame`), and
// TOOLKIT's skeleton updates in the render (`skeletonMs`, p388). `window.__aekAnimationBench.measure(frames)` gives each
// figure's mean, median and 90th percentile over the next `frames` frames, with the load's facts
// (the path, the count, the pose check). The profiler's App rows show the animation's figures live.

const PREFIX = 'animationBench:';
/** Far above and below anything the engine registers in a stage */
const FIRST = 1e9;
const LAST = -1e9;

type Frame = {
  animMs: number;
  matricesMs: number;
  driveMs: number;
  renderMs: number;
  cpuMs: number;
  intervalMs: number;
  drawCalls: number;
  /** Notifies told this frame (`?animBenchNotifies=true`) */
  notifies: number;
  /** TOOLKIT: the skeletons' `update` calls in this frame's render (ms; the engine's skin write
   * since p388 Phase 3) */
  skeletonMs: number;
  /** ...and how many */
  skeletonCalls: number;
  /** WORKER_SPIKE (p388 Phase 6; 0 on the other paths): the worker's frame and its animation
   * system for the poses read this frame (ms), the frames between this frame's request and the
   * one those poses answer, whether new poses came (1) or the last were held (0), and the
   * requests the worker skipped */
  workerMs: number;
  workerAnimMs: number;
  latencyFrames: number;
  freshPoses: number;
  workerSkips: number;
};
const KEYS: (keyof Frame)[] = [
  'animMs',
  'matricesMs',
  'driveMs',
  'renderMs',
  'cpuMs',
  'intervalMs',
  'drawCalls',
  'notifies',
  'skeletonMs',
  'skeletonCalls',
  'workerMs',
  'workerAnimMs',
  'latencyFrames',
  'freshPoses',
  'workerSkips',
];

/** A figure over the frames measured */
export type AnimationBenchFigure = { mean: number; median: number; p90: number };

/** `measure()`'s result */
export type AnimationBenchSummary = {
  frames: number;
  figures: Record<keyof Frame, AnimationBenchFigure>;
  path: string;
  workload: string;
  /** TOOLKIT's model, shadow and spread (the settings' on the other paths) */
  model: string;
  shadow: boolean;
  spread: string;
  /** The physics worker target the page booted with (CHARACTERS' figure) */
  physicsTarget: string;
  /** The feet's floor CHARACTERS' graph ran (`CASTS`, `RAY`) */
  feet: string;
  /** Whether TOOLKIT's characters looked and aimed by IK (`?animBenchIk=true`) */
  ik: boolean;
  /** The toolkit graph's hands (`?animBenchHands=`: `OFF` without its `HAND_IK`s, `ON` as it is,
   * `SET` with the pistol's hand targets) */
  hands: string;
  /** Whether CREATURES' tentacles ran their graph's SPRING_CHAIN (`?animBenchSprings=off`: not) */
  springs: boolean;
  /** With an animation LOD (p388 Phase 4): its instances a frame (means) on screen at each level
   * and off screen, and the evaluations' share (each one's 1 / its rate, summed) */
  lod: { levels: number[]; offScreen: number; evaluated: number } | null;
  count: number;
  backend: 'WebGPU' | 'WebGL2';
  poseCheck: typeof animationBenchState.poseCheck;
  poseCheckLimits: typeof POSE_CHECK_LIMITS;
};

const quantile = (sorted: Float64Array, q: number) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : NaN;

const summarizeFigure = (values: Float64Array): AnimationBenchFigure => {
  let sum = 0;
  for (const value of values) sum += value;
  const sorted = values.slice().sort();
  return {
    mean: values.length ? sum / values.length : NaN,
    median: quantile(sorted, 0.5),
    p90: quantile(sorted, 0.9),
  };
};

/** An instance's LOD state as the probe reads it (`AnimationData.lod`, the engine's) */
type LodRead = { lod: unknown; level: number; rate: number; isOnScreen: boolean } | null;

/** The LOD figures' sums over a measurement: per level on screen, off screen, evaluated */
const MAX_LEVELS = 8;
const createLodSums = () => ({ levels: new Float64Array(MAX_LEVELS), offScreen: 0, evaluated: 0 });

/** Adds this frame's LOD figures of the bench's characters to `sums` */
const addLodFrame = (world: ECSWorld, sums: ReturnType<typeof createLodSums>) => {
  for (const { entityId } of animationBenchState.engineCharacters) {
    const data = world.getComponent(entityId, ComponentType.ANIMATION);
    const lod = (data as { lod?: LodRead } | undefined)?.lod;
    if (!lod?.lod) {
      sums.levels[0]++;
      sums.evaluated++;
      continue;
    }
    if (lod.isOnScreen) sums.levels[Math.min(lod.level, MAX_LEVELS - 1)]++;
    else sums.offScreen++;
    sums.evaluated += 1 / lod.rate;
  }
};

/** Installs the measuring systems, the window global and the stats sources for this load of the
 * scene (removed on its exit). */
export const installAnimationBenchProbe = (world: ECSWorld) => {
  const frame: Frame = {
    animMs: 0,
    matricesMs: 0,
    driveMs: 0,
    renderMs: 0,
    cpuMs: 0,
    intervalMs: 0,
    drawCalls: 0,
    notifies: 0,
    skeletonMs: 0,
    skeletonCalls: 0,
    workerMs: 0,
    workerAnimMs: 0,
    latencyFrames: 0,
    freshPoses: 0,
    workerSkips: 0,
  };
  const marks = { frameStart: 0, renderStart: 0 };
  /** The measurement under way: a column of values per figure, filled up to `frames` */
  let pending: {
    columns: Record<keyof Frame, Float64Array>;
    lodSums: ReturnType<typeof createLodSums>;
    at: number;
    resolve: (summary: AnimationBenchSummary) => void;
  } | null = null;

  const backend = () =>
    (getRenderer()?.backend as { isWebGPUBackend?: boolean } | undefined)?.isWebGPUBackend
      ? 'WebGPU'
      : 'WebGL2';

  const finish = () => {
    const { columns, resolve, lodSums } = pending!;
    pending = null;
    const frames = columns.cpuMs.length;
    let lastLevel = MAX_LEVELS - 1;
    while (lastLevel > 0 && lodSums.levels[lastLevel] === 0) lastLevel--;
    const figures = {} as Record<keyof Frame, AnimationBenchFigure>;
    for (const key of KEYS) figures[key] = summarizeFigure(columns[key]);
    resolve({
      frames: columns.cpuMs.length,
      figures,
      path: animationBenchSettings.path,
      workload: animationBenchSettings.workload,
      model: animationBenchSettings.model,
      shadow: animationBenchSettings.shadow,
      spread: animationBenchSettings.spread,
      physicsTarget: animationBenchSettings.physicsTarget,
      feet: animationBenchSettings.feet,
      ik: animationBenchSettings.ik,
      hands: animationBenchSettings.hands,
      springs: animationBenchSettings.springs,
      lod: animationBenchSettings.lod
        ? {
            levels: Array.from(lodSums.levels.subarray(0, lastLevel + 1), (n) => n / frames),
            offScreen: lodSums.offScreen / frames,
            evaluated: lodSums.evaluated / frames,
          }
        : null,
      count: animationBenchState.characters.length || animationBenchState.engineCharacters.length,
      backend: backend(),
      poseCheck: animationBenchState.poseCheck,
      poseCheckLimits: POSE_CHECK_LIMITS,
    });
  };

  const systems: [ECSSystemStage, string, () => void, number][] = [
    [
      ECSSystemStage.MAIN,
      'frameStart',
      () => {
        const now = performance.now();
        frame.intervalMs = marks.frameStart ? now - marks.frameStart : 0;
        marks.frameStart = now;
      },
      FIRST,
    ],
    [
      ECSSystemStage.APP_RENDER_SYNC,
      'renderStart',
      () => (marks.renderStart = performance.now()),
      LAST,
    ],
    [
      ECSSystemStage.LATE_MAIN,
      'frameEnd',
      () => {
        const now = performance.now();
        frame.renderMs = now - marks.renderStart;
        frame.cpuMs = now - marks.frameStart;
        frame.animMs = animationBenchState.frame.animMs;
        frame.matricesMs = animationBenchState.frame.matricesMs;
        frame.driveMs = animationBenchState.frame.driveMs;
        frame.notifies = animationBenchState.frame.notifies;
        animationBenchState.frame.notifies = 0;
        frame.skeletonMs = animationBenchState.skeletonMs[0];
        frame.skeletonCalls = animationBenchState.skeletonMs[1];
        animationBenchState.skeletonMs[0] = 0;
        animationBenchState.skeletonMs[1] = 0;
        const spike = animationBenchState.spike;
        frame.workerMs = spike[SPIKE_FIGURE.WORKER_MS];
        frame.workerAnimMs = spike[SPIKE_FIGURE.WORKER_ANIM_MS];
        frame.latencyFrames = spike[SPIKE_FIGURE.LATENCY];
        frame.freshPoses = spike[SPIKE_FIGURE.FRESH];
        frame.workerSkips = spike[SPIKE_FIGURE.SKIPPED];
        frame.drawCalls = getRenderer()?.info.render.drawCalls ?? 0;
        if (!pending) return;
        for (const key of KEYS) pending.columns[key][pending.at] = frame[key];
        if (animationBenchSettings.lod) addLodFrame(world, pending.lodSums);
        if (++pending.at >= pending.columns.cpuMs.length) finish();
      },
      FIRST,
    ],
  ];
  for (const [stage, id, fn, order] of systems) world.addSystem(stage, PREFIX + id, fn, order);

  const api = {
    /** The figures over the next `frames` frames (one measurement at a time: a second call
     * replaces the first, which never resolves) */
    measure: (frames: number) =>
      new Promise<AnimationBenchSummary>((resolve) => {
        const length = Math.max(1, Math.round(frames));
        const columns = {} as Record<keyof Frame, Float64Array>;
        for (const key of KEYS) columns[key] = new Float64Array(length);
        pending = { columns, lodSums: createLodSums(), at: 0, resolve };
      }),
  };
  (window as unknown as { __aekAnimationBench?: typeof api }).__aekAnimationBench = api;

  const sources = (
    [
      ['animMs', 'Animation (ms)'],
      ['matricesMs', 'Matrices (ms)'],
      ['driveMs', 'Drive (ms)'],
      ['skeletonMs', 'Skeleton updates (ms)'],
    ] as const
  ).map(([key, label]) =>
    registerStatsSource({
      id: `animationBench.${key}`,
      label: `Animation bench: ${label}`,
      read: () => frame[key],
      format: (value) => value.toFixed(3),
    })
  );

  onAnimationBenchExit(() => {
    for (const [, id] of systems) world.removeSystem(PREFIX + id);
    for (const remove of sources) remove();
    delete (window as unknown as { __aekAnimationBench?: unknown }).__aekAnimationBench;
  });
};
