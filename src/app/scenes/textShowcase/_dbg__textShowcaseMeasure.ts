// The text showcase measurement station's probe (p392 Phase 5, debug env): systems at fractional
// orders around the engine's bracket the texts' frame without touching the engine, as the instance
// stress scene's probe does:
// - the text sync: everything at `TEXT_SYNC` (-0.6) in APP_RENDER_SYNC, where `updateTexts` is the
//   only system (the queue's layouts and row writes, the followers' rows, the compaction and the
//   flush);
// - the render submit: from the last APP_RENDER_SYNC system to the first LATE_MAIN one (the
//   table's and the glyph buffers' uploads are in it);
// - the CPU frame: from the first MAIN system to the first LATE_MAIN one;
// - LATE_MAIN, after the render: from its first system to its last (the label cases' world
//   anchor sync is there, p394 Phase 4).
// The GPU frame time comes from `onGpuFrameTime`, held for the whole visit (the station is only
// built for measuring). The window global `__aekTextMeasure` is the bench's
// (`devTools/bench/textMeasure.ts`): `measure(frames)` averages the next `frames` frames.
import { APP_RENDER_SYNC_ORDER, ECSSystemStage, getRenderer, type ECSWorld } from 'aekasha';
import { onGpuFrameTime } from 'aekasha/debug';
import { getTextMeasureEffectTexels, type TextMeasureState } from './textShowcaseMeasure';

const PROBE_PREFIX = 'textShowcaseMeasure:';
/** Far above and below anything the engine registers in a stage */
const FIRST = 1e9;
const LAST = -1e9;
/** The text table's rows per texture line, a row's base texels and a texel's bytes (`TextTable.ts`:
 * RGBA32F, a row of 4 texels and its effects') */
const TABLE_ROWS_PER_LINE = 64;
const TABLE_BASE_TEXELS = 4;
const TEXEL_BYTES = 16;
/** A plate's texels past the base (`TextEffectLayout.ts`: its colour, opacity and radius) */
const LABEL_PLATE_TEXELS = 2;
/** GPU figures arrive a few frames late: the first ones after a reset may be the frames before */
const GPU_SKIP_SAMPLES = 4;

/** A frame's figures */
type FrameFigures = {
  textMs: number;
  setTextMs: number;
  renderMs: number;
  cpuMs: number;
  lateMs: number;
  drawCalls: number;
  triangles: number;
};
const FIGURE_KEYS: (keyof FrameFigures)[] = [
  'textMs',
  'setTextMs',
  'renderMs',
  'cpuMs',
  'lateMs',
  'drawCalls',
  'triangles',
];
const createFigures = (): FrameFigures => ({
  textMs: 0,
  setTextMs: 0,
  renderMs: 0,
  cpuMs: 0,
  lateMs: 0,
  drawCalls: 0,
  triangles: 0,
});

/** What `measure(frames)` resolves with */
export type TextMeasureSummary = {
  params: TextMeasureState['params'];
  /** The renderer's: 'WebGPU' or 'WebGL2' */
  backend: string;
  /** Texts the station made */
  texts: number;
  /** The text table's size: what a frame with a changed row uploads (the whole texture, three
   * r187), for the station's batch */
  tableBytes: number;
  frames: number;
  avg: FrameFigures;
  max: FrameFigures;
  /** The GPU frame time's average over the frames' samples, NaN without timer queries */
  gpuMs: number;
  gpuSamples: number;
};

/** The table's bytes for `rows` rows of `texelsPerRow`: one line at first, doubled until they fit;
 * none without a row (no batch) */
const getTableBytes = (rows: number, texelsPerRow: number) => {
  if (rows === 0) return 0;
  let lines = 1;
  while (lines * TABLE_ROWS_PER_LINE < rows) lines *= 2;
  return lines * TABLE_ROWS_PER_LINE * texelsPerRow * TEXEL_BYTES;
};

/**
 * Installs the probe for this visit: the systems, the GPU listener and the window global.
 * @internal
 * @returns what the scene's exit calls: removes them
 */
export const installTextMeasureProbe = (world: ECSWorld, state: TextMeasureState) => {
  const frame = createFigures();
  const marks = { frameStart: 0, textStart: 0, renderStart: 0, lateStart: 0 };
  let pending: {
    left: number;
    frames: number;
    sum: FrameFigures;
    max: FrameFigures;
    resolve: (summary: TextMeasureSummary) => void;
  } | null = null;
  const gpu = { sum: 0, count: 0, skip: 0 };
  const removeGpuListener = onGpuFrameTime((gpuMs) => {
    if (gpu.skip > 0) {
      gpu.skip--;
      return;
    }
    gpu.sum += gpuMs;
    gpu.count++;
  });

  const summarize = (p: NonNullable<typeof pending>): TextMeasureSummary => {
    const avg = createFigures();
    for (const key of FIGURE_KEYS) avg[key] = p.sum[key] / p.frames;
    const { params } = state;
    // The station's batch: the grid's texts (and the followers', which share it), the labels'
    // (a plate: 2 texels), none for the anchors and the decals (their pool's table)
    const rows =
      params.case === 'followers'
        ? params.count + params.staticCount
        : params.case === 'anchors' || params.case === 'decals'
          ? 0
          : params.count;
    const effectTexels =
      params.case === 'followers'
        ? 0
        : params.case === 'labels'
          ? LABEL_PLATE_TEXELS
          : getTextMeasureEffectTexels(params.effects);
    return {
      params,
      backend: (getRenderer()?.backend as { isWebGPUBackend?: boolean } | undefined)
        ?.isWebGPUBackend
        ? 'WebGPU'
        : 'WebGL2',
      texts: state.texts,
      tableBytes: getTableBytes(rows, TABLE_BASE_TEXELS + effectTexels),
      frames: p.frames,
      avg,
      max: p.max,
      gpuMs: gpu.count > 0 ? gpu.sum / gpu.count : NaN,
      gpuSamples: gpu.count,
    };
  };

  const systems: [ECSSystemStage, string, () => void, number][] = [
    [ECSSystemStage.MAIN, 'frameStart', () => (marks.frameStart = performance.now()), FIRST],
    [
      ECSSystemStage.APP_RENDER_SYNC,
      'textStart',
      () => (marks.textStart = performance.now()),
      APP_RENDER_SYNC_ORDER.TEXT_SYNC + 0.05,
    ],
    [
      ECSSystemStage.APP_RENDER_SYNC,
      'textEnd',
      () => (frame.textMs = performance.now() - marks.textStart),
      APP_RENDER_SYNC_ORDER.TEXT_SYNC - 0.05,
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
        frame.setTextMs = state.setTextMs;
        const render = getRenderer()?.info.render;
        frame.drawCalls = render?.drawCalls ?? 0;
        frame.triangles = render?.triangles ?? 0;
        marks.lateStart = performance.now();
      },
      FIRST,
    ],
    [
      ECSSystemStage.LATE_MAIN,
      'lateEnd',
      () => {
        frame.lateMs = performance.now() - marks.lateStart;
        if (!pending) return;
        for (const key of FIGURE_KEYS) {
          pending.sum[key] += frame[key];
          if (frame[key] > pending.max[key]) pending.max[key] = frame[key];
        }
        if (--pending.left > 0) return;
        const done = pending;
        pending = null;
        done.resolve(summarize(done));
      },
      LAST,
    ],
  ];
  for (const [stage, id, fn, order] of systems) {
    world.addSystem(stage, PROBE_PREFIX + id, fn, order);
  }

  const api = {
    /** Averages the next `frames` frames, the GPU samples meanwhile (one measurement at a time:
     * a second call replaces the first, which never resolves). */
    measure: (frames: number) =>
      new Promise<TextMeasureSummary>((resolve) => {
        gpu.sum = 0;
        gpu.count = 0;
        gpu.skip = GPU_SKIP_SAMPLES;
        const n = Math.max(1, Math.floor(frames));
        pending = { left: n, frames: n, sum: createFigures(), max: createFigures(), resolve };
      }),
  };
  (window as unknown as { __aekTextMeasure?: typeof api }).__aekTextMeasure = api;

  return () => {
    for (const [, id] of systems) world.removeSystem(PROBE_PREFIX + id);
    removeGpuListener();
    pending = null;
    delete (window as unknown as { __aekTextMeasure?: unknown }).__aekTextMeasure;
  };
};
