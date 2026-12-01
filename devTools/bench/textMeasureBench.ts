/**
 * The text measurement bench's pure parts (`textMeasure.ts`, p392 Phase 5, p393 Phase 4's
 * effects, p394 Phase 4's labels): its arguments, the
 * cases, a case's URL, the medians and the tables. No browser, no file system:
 * `textMeasureBench.test.ts` covers them.
 */

/** The renderer a case runs on: WebGPU, or WebGL2 on the same GPU (the Renderer tab's
 * `forceWebGL`, set in the page's localStorage) */
export type TextBenchApi = 'webgpu' | 'webgl';
const TEXT_BENCH_APIS: readonly string[] = ['webgpu', 'webgl'];

/** The suites: the station's cases (`src/app/scenes/textShowcase/textShowcaseMeasure.ts`) */
export type TextBenchSuite =
  | 'world'
  | 'behind'
  | 'setText'
  | 'followers'
  | 'effects'
  | 'labels'
  | 'decals'
  | 'decalBake';
const TEXT_BENCH_SUITES: readonly string[] = [
  'world',
  'behind',
  'setText',
  'followers',
  'effects',
  'labels',
  'decals',
  'decalBake',
];
/** The suites run without `--suites`: p392's (`effects`, `labels`, `decals` and `decalBake` are
 * asked for by name) */
const DEFAULT_TEXT_BENCH_SUITES: TextBenchSuite[] = ['world', 'behind', 'setText', 'followers'];

/** The `effects` suite's default cases: the station's `textMeasureEffect` values in
 * `plexSansDisplay` (`none` the reference), and `plexSans`, the fill alone in p392's font
 * (`pxRange` 8: the wider range's own cost). `--effects` also takes a set of the six joined by `+`
 * (`outline+glow`). */
export const TEXT_BENCH_EFFECTS = [
  'none',
  'outline',
  'softness',
  'pulse',
  'gradient',
  'glow',
  'shadow',
  'all',
  'plexSans',
] as const;
/** One of `TEXT_BENCH_EFFECTS`, or effect names joined by `+` */
export type TextBenchEffect = string;
const SINGLE_EFFECTS = ['outline', 'softness', 'pulse', 'gradient', 'glow', 'shadow'];
const isBenchEffect = (value: string) =>
  (TEXT_BENCH_EFFECTS as readonly string[]).includes(value) ||
  value.split('+').every((part) => SINGLE_EFFECTS.includes(part));
const EFFECTS_FONT = 'plexSansDisplay';

/** `npx tsx devTools/bench/textMeasure.ts`' arguments */
export type TextBenchArgs = {
  apis: TextBenchApi[];
  suites: TextBenchSuite[];
  /** The `world` and `behind` suites' text counts (0: the reference every other count's GPU
   * figure is compared with) */
  counts: number[];
  /** The `setText` and `followers` suites' text count */
  dynamicCount: number;
  /** The `followers` suite's large static table (one moving follower in it) */
  staticCount: number;
  /** `setText`: the texts rewritten each frame */
  setTextCount: number;
  /** The `effects` suite's cases (`none`, the reference, is always run) */
  effects: TextBenchEffect[];
  /** The `effects` suite's text counts: every case at each */
  effectCounts: number[];
  /** The `labels` suite's counts: MSDF labels and HTML world anchors at each (0: their
   * references) */
  labelCounts: number[];
  /** The `decals` suite's text decals, on the flat wall and on the rippled one (each against its
   * wall alone) */
  decalCount: number;
  /** The pages' device scale factor: the canvas's pixels per CSS pixel (2: four times the
   * fragments) */
  dpr: number;
  warmupFrames: number;
  frames: number;
  /** Pages per case: each figure is the median of the pages' averages */
  repeat: number;
  /** A running dev server's root, else its own */
  url: string | null;
  headed: boolean;
  /** Writes the results there too, as JSON */
  json: string | null;
};

/** The plan's counts (100, 1,000, 10,000) and D4's culling threshold's (2,000) */
export const DEFAULT_TEXT_BENCH_COUNTS = [0, 100, 1_000, 2_000, 10_000];
/** The station's own cap (`textShowcaseMeasure.ts`' MAX_COUNT) */
export const MAX_TEXT_BENCH_COUNT = 60_000;

const toCount = (text: string) => {
  const match = /^(\d+(?:\.\d+)?)(k?)$/i.exec(text.trim());
  if (!match) return NaN;
  return Math.round(Number(match[1]) * (match[2] ? 1_000 : 1));
};

const isCount = (n: number) => Number.isInteger(n) && n >= 0 && n <= MAX_TEXT_BENCH_COUNT;

/** The arguments, or the first problem with them */
export const parseTextBenchArgs = (argv: string[]): { args: TextBenchArgs } | { error: string } => {
  const args: TextBenchArgs = {
    apis: ['webgpu', 'webgl'],
    suites: DEFAULT_TEXT_BENCH_SUITES,
    counts: DEFAULT_TEXT_BENCH_COUNTS,
    dynamicCount: 1_000,
    staticCount: 10_000,
    setTextCount: 100,
    effects: [...TEXT_BENCH_EFFECTS],
    effectCounts: [1_000, 10_000],
    labelCounts: [0, 100, 1_000],
    decalCount: 64,
    dpr: 1,
    warmupFrames: 120,
    frames: 300,
    repeat: 3,
    url: null,
    headed: false,
    json: null,
  };
  const withValue = [
    '--apis',
    '--suites',
    '--counts',
    '--dynamic-count',
    '--static-count',
    '--set-text',
    '--decal-count',
    '--effects',
    '--effect-counts',
    '--label-counts',
    '--dpr',
    '--warmup',
    '--frames',
    '--repeat',
    '--url',
    '--json',
  ];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = withValue.includes(arg) ? argv[++i] : undefined;
    if (withValue.includes(arg) && value === undefined) return { error: `${arg} needs a value` };
    if (arg === '--apis') {
      const apis = value!.split(',');
      if (!apis.every((a) => TEXT_BENCH_APIS.includes(a))) {
        return { error: `--apis: webgpu, webgl, comma separated (${value})` };
      }
      args.apis = apis as TextBenchApi[];
    } else if (arg === '--suites') {
      const suites = value!.split(',');
      if (!suites.every((s) => TEXT_BENCH_SUITES.includes(s))) {
        return {
          error: `--suites: ${TEXT_BENCH_SUITES.join(', ')}, comma separated (${value})`,
        };
      }
      args.suites = suites as TextBenchSuite[];
    } else if (arg === '--counts' || arg === '--effect-counts' || arg === '--label-counts') {
      const counts = value!.split(',').map(toCount);
      if (!counts.every(isCount)) {
        return { error: `${arg}: 0 to ${MAX_TEXT_BENCH_COUNT} each, k for thousands (${value})` };
      }
      if (arg === '--counts') args.counts = counts;
      else if (arg === '--effect-counts') args.effectCounts = counts;
      else args.labelCounts = counts;
    } else if (arg === '--effects') {
      const effects = value!.split(',');
      if (!effects.every(isBenchEffect)) {
        return {
          error:
            `--effects: ${TEXT_BENCH_EFFECTS.join(', ')} or effects joined by +, comma ` +
            `separated (${value})`,
        };
      }
      args.effects = effects;
    } else if (arg === '--dpr') {
      const n = Number(value);
      if (!(n >= 0.5 && n <= 4)) return { error: `--dpr: 0.5 to 4 (${value})` };
      args.dpr = n;
    } else if (
      arg === '--dynamic-count' ||
      arg === '--static-count' ||
      arg === '--set-text' ||
      arg === '--decal-count'
    ) {
      const n = toCount(value!);
      if (!isCount(n)) return { error: `${arg}: 0 to ${MAX_TEXT_BENCH_COUNT} (${value})` };
      if (arg === '--dynamic-count') args.dynamicCount = n;
      else if (arg === '--static-count') args.staticCount = n;
      else if (arg === '--decal-count') args.decalCount = n;
      else args.setTextCount = n;
    } else if (arg === '--warmup' || arg === '--frames' || arg === '--repeat') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < (arg === '--warmup' ? 0 : 1)) {
        return { error: `${arg}: a whole number (${value})` };
      }
      if (arg === '--warmup') args.warmupFrames = n;
      else if (arg === '--frames') args.frames = n;
      else args.repeat = n;
    } else if (arg === '--url') args.url = value!;
    else if (arg === '--json') args.json = value!;
    else if (arg === '--headed') args.headed = true;
    else return { error: `Unknown argument: ${arg}` };
  }
  return { args };
};

/** One measured case: its suite, a label for the tables, the station's URL parameters, and the
 * case its GPU figure is compared with (the same suite's count 0; an effect's `none` at its
 * count), if any */
export type TextBenchCase = {
  suite: TextBenchSuite;
  label: string;
  params: Record<string, string>;
  /** The label of the case whose GPU figure this one's is compared with */
  reference?: string;
};

const fmt = (n: number) => n.toLocaleString('en-US');

/** The cases of the suites asked for, in order (a reference before the cases it's for) */
export const getTextBenchCases = (args: TextBenchArgs): TextBenchCase[] => {
  const cases: TextBenchCase[] = [];
  const grid = (suite: 'world' | 'behind', view: 'front' | 'behind') => {
    const counts = [...new Set([0, ...args.counts])].sort((a, b) => a - b);
    const reference = `${suite} 0`;
    for (const count of counts) {
      cases.push({
        suite,
        label: `${suite} ${fmt(count)}`,
        params: {
          textMeasure: 'world',
          textMeasureCount: String(count),
          textMeasureView: view,
        },
        ...(count > 0 ? { reference } : {}),
      });
    }
  };
  const effects = (count: number) => {
    const reference = `effects none ${fmt(count)}`;
    // `none` first: every other case's reference
    const wanted = [...new Set<TextBenchEffect>(['none', ...args.effects])];
    for (const effect of wanted) {
      const isFont = effect === 'plexSans';
      cases.push({
        suite: 'effects',
        label: isFont
          ? `effects none in plexSans ${fmt(count)}`
          : `effects ${effect} ${fmt(count)}`,
        params: {
          textMeasure: 'world',
          textMeasureCount: String(count),
          textMeasureFont: isFont ? 'plexSans' : EFFECTS_FONT,
          textMeasureEffect: isFont ? 'none' : effect,
        },
        ...(effect !== 'none' ? { reference } : {}),
      });
    }
  };
  // MSDF labels and HTML world anchors on the same moving entities, each against its count 0
  const labels = () => {
    const counts = [...new Set([0, ...args.labelCounts])].sort((a, b) => a - b);
    for (const kind of ['labels', 'anchors'] as const) {
      for (const count of counts) {
        cases.push({
          suite: 'labels',
          label: `${kind} ${fmt(count)}`,
          params: {
            textMeasure: kind,
            textMeasureCount: String(count),
            textMeasureMove: 'all',
          },
          ...(count > 0 ? { reference: `${kind} 0` } : {}),
        });
      }
    }
  };
  // Text decals on the flat wall (a quad per glyph) and the rippled one (the glyph grid), each
  // against its wall alone
  const decals = () => {
    const counts = [...new Set([0, args.decalCount])].sort((a, b) => a - b);
    for (const surface of ['flat', 'ripple'] as const) {
      for (const count of counts) {
        cases.push({
          suite: 'decals',
          label: `decals ${surface} ${fmt(count)}`,
          params: {
            textMeasure: 'decals',
            textMeasureCount: String(count),
            textMeasureDecalSurface: surface,
          },
          ...(count > 0 ? { reference: `decals ${surface} 0` } : {}),
        });
      }
    }
  };
  // A crate's eight material decals live and baked (p398 Phase 4), each against the plain material
  const decalBake = () => {
    for (const bake of ['none', 'live', 'baked'] as const) {
      cases.push({
        suite: 'decalBake',
        label: `decalBake ${bake}`,
        params: { textMeasure: 'decalBake', textMeasureDecalBake: bake },
        ...(bake !== 'none' ? { reference: 'decalBake none' } : {}),
      });
    }
  };
  for (const suite of args.suites) {
    if (suite === 'labels') labels();
    else if (suite === 'decals') decals();
    else if (suite === 'decalBake') decalBake();
    else if (suite === 'effects') {
      for (const count of args.effectCounts) effects(count);
    } else if (suite === 'world') grid('world', 'front');
    else if (suite === 'behind') grid('behind', 'behind');
    else if (suite === 'setText') {
      cases.push({
        suite,
        label: `setText ${fmt(args.setTextCount)} of ${fmt(args.dynamicCount)}`,
        params: {
          textMeasure: 'setText',
          textMeasureCount: String(args.dynamicCount),
          textMeasureSetText: String(args.setTextCount),
        },
      });
    } else {
      for (const move of ['none', 'one', 'all'] as const) {
        cases.push({
          suite,
          label: `followers ${fmt(args.dynamicCount)}, ${move} moving`,
          params: {
            textMeasure: 'followers',
            textMeasureCount: String(args.dynamicCount),
            textMeasureMove: move,
          },
        });
      }
      if (args.staticCount > 0) {
        for (const move of ['none', 'one'] as const) {
          cases.push({
            suite,
            label: `1 follower ${move === 'one' ? 'moving' : 'still'} + ${fmt(args.staticCount)} static`,
            params: {
              textMeasure: 'followers',
              textMeasureCount: '1',
              textMeasureMove: move,
              textMeasureStatic: String(args.staticCount),
            },
          });
        }
      }
    }
  }
  return cases;
};

/** A case's page: the debug env, the test bridge (its fixed frame delta), the scene and the
 * station's parameters */
export const buildTextBenchUrl = (baseUrl: string, c: TextBenchCase) => {
  const params = new URLSearchParams({
    isDebug: 'true',
    aekTest: 'true',
    startScene: 'textShowcase',
    ...c.params,
  });
  return `${baseUrl.replace(/\/$/, '')}/?${params}`;
};

/** The figures the bench reads from the probe's summary (`_dbg__textShowcaseMeasure.ts`) */
export const TEXT_BENCH_FIGURES = [
  'textMs',
  'setTextMs',
  'renderMs',
  'cpuMs',
  'lateMs',
  'drawCalls',
  'triangles',
] as const;
export type TextBenchFigure = (typeof TEXT_BENCH_FIGURES)[number];

/** What the probe's `measure()` returns, the fields the bench reads */
export type TextMeasureSummary = {
  backend: string;
  texts: number;
  tableBytes: number;
  frames: number;
  avg: Record<TextBenchFigure, number>;
  max: Record<TextBenchFigure, number>;
  gpuMs: number;
  gpuSamples: number;
  /** The page's main thread per frame over the measured frames, ms, from Chrome's performance
   * metrics (the bench's, not the probe's): every task (the frame's script, the style, layout and
   * paint of the DOM), the script alone, and style and layout. Absent where the browser has none. */
  browser?: TextBenchBrowserFigures;
};

/** A page's main thread per frame, ms (`TextMeasureSummary.browser`) */
export type TextBenchBrowserFigures = { taskMs: number; scriptMs: number; styleLayoutMs: number };

/** Chrome's performance metrics (`Performance.getMetrics`, seconds) the browser figures come from */
export const BROWSER_METRICS = [
  'TaskDuration',
  'ScriptDuration',
  'LayoutDuration',
  'RecalcStyleDuration',
] as const;

/** The browser figures per frame from the metrics before and after `frames` frames */
export const getBrowserFigures = (
  before: Record<string, number>,
  after: Record<string, number>,
  frames: number
): TextBenchBrowserFigures => {
  const perFrame = (...names: string[]) =>
    (names.reduce((sum, n) => sum + (after[n] ?? NaN) - (before[n] ?? NaN), 0) * 1000) /
    Math.max(1, frames);
  return {
    taskMs: perFrame('TaskDuration'),
    scriptMs: perFrame('ScriptDuration'),
    styleLayoutMs: perFrame('LayoutDuration', 'RecalcStyleDuration'),
  };
};

/** A case on one API: its pages' summaries, the page errors, a failure */
export type TextBenchResult = {
  case: TextBenchCase;
  api: TextBenchApi;
  summaries: TextMeasureSummary[];
  errors: string[];
  failure?: string;
};

/** The median of the numbers that are finite, NaN for none */
export const median = (values: number[]) => {
  const valid = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (valid.length === 0) return NaN;
  const mid = valid.length >> 1;
  return valid.length % 2 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
};

/** A result's figures: each the median of its pages' averages */
export const getResultFigures = (result: TextBenchResult) => {
  const pick = (read: (s: TextMeasureSummary) => number) => median(result.summaries.map(read));
  const avg = {} as Record<TextBenchFigure, number>;
  for (const key of TEXT_BENCH_FIGURES) avg[key] = pick((s) => s.avg[key]);
  return {
    avg,
    gpuMs: pick((s) => s.gpuMs),
    taskMs: pick((s) => s.browser?.taskMs ?? NaN),
    styleLayoutMs: pick((s) => s.browser?.styleLayoutMs ?? NaN),
    texts: pick((s) => s.texts),
    tableBytes: pick((s) => s.tableBytes),
    backend: result.summaries[0]?.backend ?? '—',
  };
};

const ms = (n: number) => (Number.isFinite(n) ? `${n.toFixed(2)} ms` : '—');
const signedMs = (n: number) =>
  Number.isFinite(n) ? `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)} ms` : '—';
const bytes = (n: number) =>
  !Number.isFinite(n) || n === 0 ? '—' : n >= 1 << 20 ? `${n / (1 << 20)} MiB` : `${n / 1024} KiB`;

const table = (header: string[], rows: string[][], rightFrom: number) => {
  const lines = [`| ${header.join(' | ')} |`];
  lines.push(`| ${header.map((_, i) => (i >= rightFrom ? '---:' : '---')).join(' | ')} |`);
  for (const row of rows) lines.push(`| ${row.join(' | ')} |`);
  return lines;
};

/** The results as Markdown tables, one per API: each case's figures, and its GPU and main thread
 * figures against its reference's on the same API (the same suite's count 0; an effect's `none`
 * at its count) */
export const formatTextBenchTables = (results: TextBenchResult[]) => {
  const lines: string[] = [];
  for (const api of ['webgpu', 'webgl'] as const) {
    const ok = results.filter((r) => r.api === api && r.summaries.length > 0);
    if (ok.length === 0) continue;
    const byLabel = new Map(ok.map((r) => [r.case.label, getResultFigures(r)]));
    if (lines.length) lines.push('');
    lines.push(`${ok[0].summaries[0].backend}:`, '');
    lines.push(
      ...table(
        [
          'Case',
          'Texts',
          'Draws',
          'GPU frame',
          'GPU vs ref',
          'Text sync',
          'setText calls',
          'Render submit',
          'CPU frame',
          'Late main',
          'Main thread',
          'Main vs ref',
          'Style + layout',
          'Table',
        ],
        ok.map((r) => {
          const f = byLabel.get(r.case.label)!;
          const ref = r.case.reference ? byLabel.get(r.case.reference) : undefined;
          return [
            r.case.label,
            fmt(f.texts),
            fmt(Math.round(f.avg.drawCalls)),
            ms(f.gpuMs),
            ref ? signedMs(f.gpuMs - ref.gpuMs) : '',
            ms(f.avg.textMs),
            r.case.suite === 'setText' ? ms(f.avg.setTextMs) : '',
            ms(f.avg.renderMs),
            ms(f.avg.cpuMs),
            ms(f.avg.lateMs),
            ms(f.taskMs),
            ref ? signedMs(f.taskMs - ref.taskMs) : '',
            ms(f.styleLayoutMs),
            bytes(f.tableBytes),
          ];
        }),
        1
      )
    );
  }
  return lines;
};
