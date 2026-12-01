import { describe, expect, it } from 'vitest';
import {
  buildTextBenchUrl,
  DEFAULT_TEXT_BENCH_COUNTS,
  formatTextBenchTables,
  getBrowserFigures,
  getTextBenchCases,
  median,
  parseTextBenchArgs,
  TEXT_BENCH_EFFECTS,
  type TextBenchResult,
  type TextMeasureSummary,
} from './textMeasureBench';

const parse = (argv: string[]) => {
  const parsed = parseTextBenchArgs(argv);
  if ('error' in parsed) throw new Error(parsed.error);
  return parsed.args;
};

const summary = (gpuMs: number, textMs = 0.1, texts = 0): TextMeasureSummary => ({
  backend: 'WebGPU',
  texts,
  tableBytes: 65_536,
  frames: 300,
  avg: { textMs, setTextMs: 0, renderMs: 1, cpuMs: 2, lateMs: 0.1, drawCalls: 9, triangles: 100 },
  max: { textMs, setTextMs: 0, renderMs: 1, cpuMs: 2, lateMs: 0.1, drawCalls: 9, triangles: 100 },
  gpuMs,
  gpuSamples: 290,
});

describe('parseTextBenchArgs', () => {
  it("defaults to both APIs, every suite and the plan's counts, three pages a case", () => {
    const args = parse([]);
    expect(args.apis).toEqual(['webgpu', 'webgl']);
    expect(args.suites).toEqual(['world', 'behind', 'setText', 'followers']);
    expect(args.counts).toEqual(DEFAULT_TEXT_BENCH_COUNTS);
    expect(args.repeat).toBe(3);
    expect(args.url).toBeNull();
    // The effects suite only by name, its options' defaults ready for it
    expect(args.effects).toEqual([...TEXT_BENCH_EFFECTS]);
    expect(args.effectCounts).toEqual([1_000, 10_000]);
    expect(args.dpr).toBe(1);
    // So are the labels and decals suites
    expect(args.labelCounts).toEqual([0, 100, 1_000]);
    expect(args.decalCount).toBe(64);
  });

  it("takes the labels suite's counts", () => {
    expect(parse(['--suites', 'labels', '--label-counts', '0,2k'])).toMatchObject({
      suites: ['labels'],
      labelCounts: [0, 2_000],
    });
    expect(parseTextBenchArgs(['--label-counts', 'many'])).toHaveProperty('error');
  });

  it("takes the effects suite's options and the device scale", () => {
    const args = parse([
      '--suites',
      'effects',
      '--effects',
      'glow,shadow,outline+glow',
      '--effect-counts',
      '2k',
      '--dpr',
      '2',
    ]);
    expect(args).toMatchObject({
      suites: ['effects'],
      effects: ['glow', 'shadow', 'outline+glow'],
      effectCounts: [2_000],
      dpr: 2,
    });
  });

  it('takes the APIs, suites, counts with k and the numbers', () => {
    const args = parse([
      '--apis',
      'webgl',
      '--suites',
      'followers,world',
      '--counts',
      '0,2k,10000',
      '--dynamic-count',
      '500',
      '--static-count',
      '20k',
      '--set-text',
      '50',
      '--warmup',
      '0',
      '--frames',
      '60',
      '--repeat',
      '1',
      '--url',
      'http://localhost:8080',
      '--headed',
    ]);
    expect(args).toMatchObject({
      apis: ['webgl'],
      suites: ['followers', 'world'],
      counts: [0, 2_000, 10_000],
      dynamicCount: 500,
      staticCount: 20_000,
      setTextCount: 50,
      warmupFrames: 0,
      frames: 60,
      repeat: 1,
      url: 'http://localhost:8080',
      headed: true,
    });
  });

  it('refuses a bad value, a missing one and an unknown argument', () => {
    expect(parseTextBenchArgs(['--apis', 'vulkan'])).toHaveProperty('error');
    expect(parseTextBenchArgs(['--counts', '100,lots'])).toHaveProperty('error');
    expect(parseTextBenchArgs(['--counts', '100k'])).toHaveProperty('error');
    expect(parseTextBenchArgs(['--frames', '0'])).toHaveProperty('error');
    expect(parseTextBenchArgs(['--repeat'])).toHaveProperty('error');
    expect(parseTextBenchArgs(['--fast'])).toHaveProperty('error');
    expect(parseTextBenchArgs(['--effects', 'outline,sparkle'])).toHaveProperty('error');
    expect(parseTextBenchArgs(['--effects', 'outline+all'])).toHaveProperty('error');
    expect(parseTextBenchArgs(['--effect-counts', 'many'])).toHaveProperty('error');
    expect(parseTextBenchArgs(['--dpr', '8'])).toHaveProperty('error');
  });
});

describe('getTextBenchCases', () => {
  it('adds the count 0 reference to a grid suite, sorted, each count pointing at it', () => {
    const cases = getTextBenchCases(parse(['--suites', 'behind', '--counts', '1k,100']));
    expect(cases.map((c) => c.label)).toEqual(['behind 0', 'behind 100', 'behind 1,000']);
    expect(cases[0].reference).toBeUndefined();
    expect(cases[2].reference).toBe('behind 0');
    expect(cases[2].params).toEqual({
      textMeasure: 'world',
      textMeasureCount: '1000',
      textMeasureView: 'behind',
    });
  });

  it('makes the setText case and the followers cases with the large static table', () => {
    const cases = getTextBenchCases(parse(['--suites', 'setText,followers']));
    expect(cases.map((c) => c.label)).toEqual([
      'setText 100 of 1,000',
      'followers 1,000, none moving',
      'followers 1,000, one moving',
      'followers 1,000, all moving',
      '1 follower still + 10,000 static',
      '1 follower moving + 10,000 static',
    ]);
    expect(cases[0].params.textMeasureSetText).toBe('100');
    expect(cases[5].params).toEqual({
      textMeasure: 'followers',
      textMeasureCount: '1',
      textMeasureMove: 'one',
      textMeasureStatic: '10000',
    });
    // No static table: its two cases left out
    expect(getTextBenchCases(parse(['--suites', 'followers', '--static-count', '0']))).toHaveLength(
      3
    );
  });

  it("makes each effect's case per count, none first as their reference, the font's own", () => {
    const cases = getTextBenchCases(
      parse(['--suites', 'effects', '--effects', 'glow,all,plexSans', '--effect-counts', '1k,10k'])
    );
    expect(cases.map((c) => c.label)).toEqual([
      'effects none 1,000',
      'effects glow 1,000',
      'effects all 1,000',
      'effects none in plexSans 1,000',
      'effects none 10,000',
      'effects glow 10,000',
      'effects all 10,000',
      'effects none in plexSans 10,000',
    ]);
    expect(cases[0].reference).toBeUndefined();
    expect(cases[1].reference).toBe('effects none 1,000');
    expect(cases[7].reference).toBe('effects none 10,000');
    expect(cases[5].params).toEqual({
      textMeasure: 'world',
      textMeasureCount: '10000',
      textMeasureFont: 'plexSansDisplay',
      textMeasureEffect: 'glow',
    });
    expect(cases[3].params).toMatchObject({
      textMeasureFont: 'plexSans',
      textMeasureEffect: 'none',
    });
    // `none` named too: once
    expect(
      getTextBenchCases(parse(['--suites', 'effects', '--effects', 'none,outline'])).map(
        (c) => c.label
      )
    ).toEqual([
      'effects none 1,000',
      'effects outline 1,000',
      'effects none 10,000',
      'effects outline 10,000',
    ]);
  });

  it("builds a case's URL: the debug env, the test bridge, the scene and its parameters", () => {
    const [c] = getTextBenchCases(parse(['--suites', 'world', '--counts', '0']));
    const url = new URL(buildTextBenchUrl('http://localhost:8092/', c));
    expect(url.pathname).toBe('/');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      isDebug: 'true',
      aekTest: 'true',
      startScene: 'textShowcase',
      textMeasure: 'world',
      textMeasureCount: '0',
      textMeasureView: 'front',
    });
  });
});

describe('the decals suite', () => {
  it('makes the flat wall’s cases, then the rippled one’s, each against its wall alone', () => {
    const cases = getTextBenchCases(parse(['--suites', 'decals', '--decal-count', '100']));
    expect(cases.map((c) => c.label)).toEqual([
      'decals flat 0',
      'decals flat 100',
      'decals ripple 0',
      'decals ripple 100',
    ]);
    expect(cases[0].reference).toBeUndefined();
    expect(cases[3]).toMatchObject({
      suite: 'decals',
      reference: 'decals ripple 0',
      params: { textMeasure: 'decals', textMeasureCount: '100', textMeasureDecalSurface: 'ripple' },
    });
    expect(parseTextBenchArgs(['--decal-count', 'many'])).toHaveProperty('error');
  });
});

describe('the decalBake suite', () => {
  it('makes the plain crate, then its decals live and baked against it', () => {
    const cases = getTextBenchCases(parse(['--suites', 'decalBake']));
    expect(cases.map((c) => c.label)).toEqual([
      'decalBake none',
      'decalBake live',
      'decalBake baked',
    ]);
    expect(cases[0].reference).toBeUndefined();
    expect(cases[2]).toMatchObject({
      suite: 'decalBake',
      reference: 'decalBake none',
      params: { textMeasure: 'decalBake', textMeasureDecalBake: 'baked' },
    });
  });
});

describe('the labels suite', () => {
  it("makes MSDF labels, then HTML anchors, at each count with its kind's 0 as the reference", () => {
    const cases = getTextBenchCases(parse(['--suites', 'labels', '--label-counts', '1k,100']));
    expect(cases.map((c) => c.label)).toEqual([
      'labels 0',
      'labels 100',
      'labels 1,000',
      'anchors 0',
      'anchors 100',
      'anchors 1,000',
    ]);
    expect(cases[0].reference).toBeUndefined();
    expect(cases[5]).toMatchObject({
      suite: 'labels',
      reference: 'anchors 0',
      params: { textMeasure: 'anchors', textMeasureCount: '1000', textMeasureMove: 'all' },
    });
  });

  it("takes the browser's figures per frame from its metrics before and after", () => {
    const before = {
      TaskDuration: 1,
      ScriptDuration: 0.5,
      LayoutDuration: 0.1,
      RecalcStyleDuration: 0.2,
    };
    const after = {
      TaskDuration: 4,
      ScriptDuration: 2,
      LayoutDuration: 0.4,
      RecalcStyleDuration: 0.5,
    };
    const f = getBrowserFigures(before, after, 300);
    expect(f.taskMs).toBeCloseTo(10); // 3 s over 300 frames
    expect(f.scriptMs).toBeCloseTo(5);
    expect(f.styleLayoutMs).toBeCloseTo(2);
    expect(getBrowserFigures({}, {}, 300).taskMs).toBeNaN();
  });
});

describe('median and the tables', () => {
  it('takes the median of the finite values', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([NaN, 5])).toBe(5);
    expect(median([NaN])).toBeNaN();
  });

  it("prints a table per API, each GPU figure against its reference's, the medians", () => {
    const [ref, thousand] = getTextBenchCases(parse(['--suites', 'world', '--counts', '1k']));
    const results: TextBenchResult[] = [
      { case: ref, api: 'webgpu', summaries: [summary(1), summary(1.2), summary(5)], errors: [] },
      {
        case: thousand,
        api: 'webgpu',
        summaries: [summary(1.5, 0.04, 1_000), summary(1.6, 0.06, 1_000)],
        errors: [],
      },
      { case: thousand, api: 'webgl', summaries: [], errors: [], failure: 'timed out' },
    ];
    const lines = formatTextBenchTables(results);
    expect(lines[0]).toBe('WebGPU:');
    expect(lines).toHaveLength(6);
    expect(lines[4]).toContain('| world 0 | 0 | 9 | 1.20 ms |  |');
    // 1.55 against the reference's median 1.2
    expect(lines[5]).toContain('| world 1,000 | 1,000 | 9 | 1.55 ms | +0.35 ms | 0.05 ms |');
    expect(lines[5]).toContain('| 64 KiB |');
  });

  it("prints the late main stage and the main thread, against the reference's", () => {
    const [ref, hundred] = getTextBenchCases(
      parse(['--suites', 'labels', '--label-counts', '100'])
    );
    const browser = (taskMs: number) => ({ taskMs, scriptMs: 1, styleLayoutMs: 0.5 });
    const results: TextBenchResult[] = [
      { case: ref, api: 'webgpu', summaries: [{ ...summary(1), browser: browser(3) }], errors: [] },
      {
        case: hundred,
        api: 'webgpu',
        summaries: [{ ...summary(1.2), browser: browser(4.5) }],
        errors: [],
      },
    ];
    const lines = formatTextBenchTables(results);
    expect(lines[5]).toContain('| 2.00 ms | 0.10 ms | 4.50 ms | +1.50 ms | 0.50 ms |');
    // A page without the browser's figures: none
    const plain = formatTextBenchTables([{ ...results[0], summaries: [summary(1)] }]);
    expect(plain[4]).toContain('| 2.00 ms | 0.10 ms | — |  | — |');
  });
});
