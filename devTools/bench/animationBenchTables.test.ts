import { describe, expect, it } from 'vitest';
import {
  type AnimationBenchPath,
  type AnimationBenchResult,
  type AnimationBenchRun,
  buildAnimationBenchUrl,
  combineRuns,
  formatEngineVerdict,
  formatGraphVerdict,
  formatPoseCheck,
  formatVerdict,
  formatWorkloadTable,
  isPoseCheckOver,
  listAnimationBenchCases,
  medianOf,
  parseAnimationBenchArgs,
} from './animationBenchTables';
import {
  type HeapProfileNode,
  isAnimationWorkUrl,
  isEngineAnimationUrl,
  listAllocationSites,
  sumAllocationsUnder,
  summarizeGcEvents,
  type TraceEvent,
} from './animationBenchProfiles';

const parse = (argv: string[]) => {
  const parsed = parseAnimationBenchArgs(argv);
  if ('error' in parsed) throw new Error(parsed.error);
  return parsed.args;
};

const figure = (mean: number) => ({ mean, median: mean, p90: mean * 1.2 });

/** A run whose animation costs `animMs` and the matrices `matricesMs` (ms, per frame) */
const run = (
  count: number,
  animMs: number,
  matricesMs: number,
  opts: {
    cpuMs?: number;
    collectedMB?: number;
    gap?: number;
    bytes?: number;
    engineBytes?: number;
    engineGap?: { exact: number; workload: number | null };
  } = {}
): AnimationBenchRun => ({
  summary: {
    frames: 300,
    figures: {
      animMs: figure(animMs),
      matricesMs: figure(matricesMs),
      driveMs: figure(0),
      renderMs: figure(1),
      cpuMs: figure(opts.cpuMs ?? 2 + animMs + matricesMs),
      intervalMs: figure(1000 / 144),
      drawCalls: figure(count * 2),
      notifies: figure(0),
      skeletonMs: figure(0),
      skeletonCalls: figure(0),
      workerMs: figure(0),
      workerAnimMs: figure(0),
      latencyFrames: figure(0),
      freshPoses: figure(0),
      workerSkips: figure(0),
    },
    path: 'EVAL',
    workload: 'FULL',
    count,
    backend: 'WebGPU',
    poseCheck: {
      exact: { eval: 0.00005, evalDirect: 0.00005, engine: opts.engineGap?.exact ?? null },
      workload: {
        eval: opts.gap ?? 0.012,
        evalDirect: opts.gap ?? 0.012,
        engine: opts.engineGap?.workload ?? null,
      },
      poses: 280,
    },
    poseCheckLimits: { exact: 0.0001, workload: 0.025 },
  },
  seconds: 2,
  gc: { count: 4, major: 0, ms: 2, collectedMB: opts.collectedMB ?? 1 },
  animationBytesPerFrame: opts.bytes ?? 0,
  allocationSites: [],
  engineBytesPerFrame: opts.engineBytes ?? 0,
  engineAllocationSites: [],
  panelCpuMs: 3,
  panelGpuMs: 4,
  profile: null,
  profileBracketMs: NaN,
  profileFunctions: [],
});

const result = (
  count: number,
  path: AnimationBenchPath,
  runs: AnimationBenchRun[]
): AnimationBenchResult => ({ count, path, workload: 'full', runs, errors: [] });

describe('parseAnimationBenchArgs', () => {
  it("defaults to the plan's counts, every path, the full workload and three runs", () => {
    const args = parse([]);
    expect(args.counts).toEqual([10, 50, 100]);
    expect(args.paths).toEqual(['static', 'mixer', 'eval', 'eval-direct', 'engine', 'graph']);
    expect(args.workloads).toEqual(['full']);
    expect(args.runs).toBe(3);
    expect(args.url).toBeNull();
  });

  it('takes the lists and the numbers', () => {
    const args = parse([
      '--counts',
      '1,400',
      '--paths',
      'mixer,eval',
      '--workloads',
      'single,blend',
      '--runs',
      '1',
      '--warmup',
      '0',
      '--frames',
      '60',
      '--url',
      'http://localhost:8080',
      '--headed',
    ]);
    expect(args).toMatchObject({
      counts: [1, 400],
      paths: ['mixer', 'eval'],
      workloads: ['single', 'blend'],
      runs: 1,
      warmupFrames: 0,
      frames: 60,
      url: 'http://localhost:8080',
      headed: true,
    });
  });

  it('refuses a count past the scene cap, an unknown path or workload, and no frames', () => {
    for (const argv of [
      ['--counts', '401'],
      ['--counts', '0'],
      ['--paths', 'mixer,gpu'],
      ['--workloads', 'graph'],
      ['--frames', '0'],
      ['--runs'],
      ['--nope'],
    ]) {
      expect(parseAnimationBenchArgs(argv)).toHaveProperty('error');
    }
  });

  it("takes the toolkit path's models, shadow, spread, profile and build (p388)", () => {
    expect(parse([])).toMatchObject({
      models: ['ual'],
      shadow: false,
      spread: 'grid',
      profile: false,
      build: false,
      reuseBuild: false,
    });
    expect(
      parse([
        '--paths',
        'toolkit',
        '--models',
        'aekasha,mpfb',
        '--shadow',
        '--spread',
        'crowd',
        '--profile',
      ])
    ).toMatchObject({
      paths: ['toolkit'],
      models: ['aekasha', 'mpfb'],
      shadow: true,
      spread: 'crowd',
      profile: true,
    });
    expect(parse(['--build', '--reuse-build'])).toMatchObject({ build: true, reuseBuild: true });
  });

  it('refuses an unknown model or spread, a reused build without one, and a profiled build', () => {
    for (const argv of [
      ['--models', 'ual,robot'],
      ['--spread', 'ring'],
      ['--reuse-build'],
      ['--build', '--url', 'http://localhost:8080'],
      ['--build', '--profile'],
      ['--worker', 'main,gpu'],
    ]) {
      expect(parseAnimationBenchArgs(argv)).toHaveProperty('error');
    }
  });
});

describe('cases and URLs', () => {
  it('lists the cases by workload, then count, then path', () => {
    const args = parse([
      '--counts',
      '10,50',
      '--paths',
      'mixer,eval',
      '--workloads',
      'full,single',
    ]);
    expect(listAnimationBenchCases(args).map((c) => `${c.workload} ${c.count} ${c.path}`)).toEqual([
      'full 10 mixer',
      'full 10 eval',
      'full 50 mixer',
      'full 50 eval',
      'single 10 mixer',
      'single 10 eval',
      'single 50 mixer',
      'single 50 eval',
    ]);
  });

  it("lists the toolkit path's cases after the workloads', by count then model, once", () => {
    const args = parse([
      '--counts',
      '10,50',
      '--paths',
      'graph,toolkit',
      '--workloads',
      'full,single',
      '--models',
      'ual,mpfb',
      '--shadow',
    ]);
    const cases = listAnimationBenchCases(args);
    expect(cases.map((c) => `${c.workload} ${c.count} ${c.path} ${c.model ?? ''}`)).toEqual([
      'full 10 graph ',
      'full 50 graph ',
      'single 10 graph ',
      'single 50 graph ',
      'full 10 toolkit ual',
      'full 10 toolkit mpfb',
      'full 50 toolkit ual',
      'full 50 toolkit mpfb',
    ]);
    expect(cases[4]).toMatchObject({ shadow: true, spread: 'grid' });
  });

  it('lists the characters path per worker target after the toolkit path (p388)', () => {
    const args = parse([
      '--counts',
      '50',
      '--paths',
      'characters,toolkit',
      '--models',
      'ual',
      '--worker',
      'main,worker',
    ]);
    expect(args.workers).toEqual(['main', 'worker']);
    expect(listAnimationBenchCases(args).map((c) => `${c.path} ${c.worker ?? '-'}`)).toEqual([
      'toolkit -',
      'characters main',
      'characters worker',
    ]);
    const url = new URL(
      buildAnimationBenchUrl('http://localhost:8092', {
        count: 50,
        path: 'characters',
        workload: 'full',
        model: 'aekasha',
        worker: 'main',
      })
    );
    expect(url.searchParams.get('animBenchPath')).toBe('characters');
    expect(url.searchParams.get('animBenchModel')).toBe('aekasha');
  });

  it('gives a toolkit case its model, shadow and spread, and none to the other paths', () => {
    const url = new URL(
      buildAnimationBenchUrl('http://localhost:8092', {
        count: 100,
        path: 'toolkit',
        workload: 'full',
        model: 'mpfb',
        shadow: true,
        spread: 'crowd',
      })
    );
    expect(url.searchParams.get('animBenchModel')).toBe('mpfb');
    expect(url.searchParams.get('animBenchShadow')).toBe('true');
    expect(url.searchParams.get('animBenchSpread')).toBe('crowd');
    const plain = new URL(
      buildAnimationBenchUrl('http://localhost:8092', {
        count: 10,
        path: 'toolkit',
        workload: 'full',
      })
    );
    expect(plain.searchParams.get('animBenchModel')).toBe('ual');
    expect(plain.searchParams.has('animBenchShadow')).toBe(false);
    expect(plain.searchParams.has('animBenchSpread')).toBe(false);
  });

  it('gives a toolkit case per animation LOD, its def and the pad in its URL (p388 Phase 4)', () => {
    const def = '{"levels":[{"screenSize":0,"rate":2}]}';
    const args = parse([
      '--paths',
      'toolkit',
      '--counts',
      '100',
      '--lod',
      'none,preset,custom',
      '--lod-def',
      def,
      '--pad-ms',
      '2.15',
    ]);
    const cases = listAnimationBenchCases(args);
    expect(cases.map((c) => c.lod ?? 'none')).toEqual(['none', 'preset', 'custom']);
    const urls = cases.map((c) => new URL(buildAnimationBenchUrl('http://localhost:8092', c)));
    expect(urls.map((u) => u.searchParams.get('animBenchLod'))).toEqual([null, 'preset', def]);
    expect(urls.every((u) => u.searchParams.get('animBenchPadMs') === '2.15')).toBe(true);
    expect(parse([]).lods).toEqual(['none']);
    for (const argv of [
      ['--lod', 'half'],
      ['--lod', 'custom'],
      ['--lod-def', def],
      ['--lod', 'custom', '--lod-def', '{levels'],
      ['--pad-ms', '-1'],
    ]) {
      expect(parseAnimationBenchArgs(argv)).toHaveProperty('error');
    }
  });

  it('gives a toolkit case per mesh level, a forced one in its URL (p388 Phase 5)', () => {
    const args = parse([
      '--paths',
      'toolkit',
      '--counts',
      '100',
      '--models',
      'mpfb',
      '--mesh-levels',
      '0,1',
    ]);
    const cases = listAnimationBenchCases(args);
    expect(cases.map((c) => c.meshLevel ?? 0)).toEqual([0, 1]);
    const urls = cases.map((c) => new URL(buildAnimationBenchUrl('http://localhost:8092', c)));
    expect(urls.map((u) => u.searchParams.get('animBenchMeshLevel'))).toEqual([null, '1']);
    expect(parse([]).meshLevels).toEqual([0]);
    for (const argv of [
      ['--mesh-levels', '-1'],
      ['--mesh-levels', '1.5'],
      ['--mesh-levels', '128'],
    ]) {
      expect(parseAnimationBenchArgs(argv)).toHaveProperty('error');
    }
  });

  it("gives a characters case per feet's floor, the ray's in its URL (p402 Phase 5)", () => {
    const args = parse(['--paths', 'toolkit,characters', '--counts', '50', '--feet', 'casts,ray']);
    const cases = listAnimationBenchCases(args);
    // The toolkit path has no bodies, so no casts: one case
    expect(cases.map((c) => `${c.path} ${c.feet ?? 'casts'}`)).toEqual([
      'toolkit casts',
      'characters casts',
      'characters ray',
    ]);
    const urls = cases.map((c) => new URL(buildAnimationBenchUrl('http://localhost:8092', c)));
    expect(urls.map((u) => u.searchParams.get('animBenchFeet'))).toEqual([null, null, 'ray']);
    expect(parse([]).feet).toEqual(['casts']);
    expect(parseAnimationBenchArgs(['--feet', 'sphere'])).toHaveProperty('error');
  });

  it('gives a toolkit case per IK setting, on in its URL (p403 Phase 3)', () => {
    const args = parse(['--paths', 'toolkit,characters', '--counts', '50', '--ik', 'off,on']);
    const cases = listAnimationBenchCases(args);
    // Only the toolkit path looks and aims: the characters path keeps one case
    expect(cases.map((c) => `${c.path} ${c.ik ?? 'off'}`)).toEqual([
      'toolkit off',
      'toolkit on',
      'characters off',
    ]);
    const urls = cases.map((c) => new URL(buildAnimationBenchUrl('http://localhost:8092', c)));
    expect(urls.map((u) => u.searchParams.get('animBenchIk'))).toEqual([null, 'true', null]);
    expect(parse([]).ik).toEqual(['off']);
    expect(parseAnimationBenchArgs(['--ik', 'maybe'])).toHaveProperty('error');
  });

  it('gives a toolkit and a characters case per hands setting, off and set in its URL (p404 Phase 7)', () => {
    const args = parse([
      '--paths',
      'toolkit,characters,worker-spike',
      '--counts',
      '50',
      '--hands',
      'off,on,set',
    ]);
    const cases = listAnimationBenchCases(args);
    // The worker spike runs the graph as it is: one case
    expect(cases.map((c) => `${c.path} ${c.hands ?? 'on'}`)).toEqual([
      'toolkit off',
      'toolkit on',
      'toolkit set',
      'characters off',
      'characters on',
      'characters set',
      'worker-spike on',
    ]);
    const urls = cases.map((c) => new URL(buildAnimationBenchUrl('http://localhost:8092', c)));
    expect(urls.map((u) => u.searchParams.get('animBenchHands'))).toEqual([
      'off',
      null,
      'set',
      'off',
      null,
      'set',
      null,
    ]);
    expect(parse([]).hands).toEqual(['on']);
    expect(parseAnimationBenchArgs(['--hands', 'both'])).toHaveProperty('error');
  });

  it('gives the creatures a case per count and spring setting, off in its URL, no model (p405 Phase 3)', () => {
    const args = parse([
      '--paths',
      'creatures',
      '--counts',
      '50,100',
      '--springs',
      'on,off',
      '--models',
      'ual,mpfb',
      '--lod',
      'none,preset',
    ]);
    const cases = listAnimationBenchCases(args);
    // No model, LOD or mesh level: the tentacle's graph alone
    expect(cases.map((c) => `${c.path} ${c.count} ${c.springs ?? 'on'}`)).toEqual([
      'creatures 50 on',
      'creatures 50 off',
      'creatures 100 on',
      'creatures 100 off',
    ]);
    expect(cases.every((c) => !c.model && !c.lod)).toBe(true);
    const urls = cases.map((c) => new URL(buildAnimationBenchUrl('http://localhost:8092', c)));
    expect(urls.map((u) => u.searchParams.get('animBenchSprings'))).toEqual([
      null,
      'off',
      null,
      'off',
    ]);
    expect(urls.map((u) => u.searchParams.get('animBenchPath'))).toEqual(
      cases.map(() => 'creatures')
    );
    expect(urls.every((u) => !u.searchParams.has('animBenchModel'))).toBe(true);
    expect(parse([]).springs).toEqual(['on']);
    expect(parseAnimationBenchArgs(['--springs', 'maybe'])).toHaveProperty('error');
  });

  it('gives the worker spike a case per count and model, never with a LOD (p388 Phase 6)', () => {
    const args = parse([
      '--paths',
      'toolkit,worker-spike',
      '--counts',
      '100,200',
      '--spread',
      'crowd',
      '--lod',
      'none,preset',
    ]);
    const cases = listAnimationBenchCases(args);
    expect(cases.map((c) => `${c.path} ${c.count} ${c.lod ?? 'none'}`)).toEqual([
      'toolkit 100 none',
      'toolkit 100 preset',
      'toolkit 200 none',
      'toolkit 200 preset',
      'worker-spike 100 none',
      'worker-spike 200 none',
    ]);
    const url = new URL(buildAnimationBenchUrl('http://localhost:8092', cases[4]));
    expect(url.searchParams.get('animBenchPath')).toBe('worker-spike');
    expect(url.searchParams.get('animBenchModel')).toBe('ual');
    expect(url.searchParams.get('animBenchSpread')).toBe('crowd');
    expect(url.searchParams.get('animBenchLod')).toBeNull();
  });

  it("opens the scene in the debug env with the test bridge and the case's flags", () => {
    const url = new URL(
      buildAnimationBenchUrl('http://localhost:8092/', {
        count: 50,
        path: 'eval-direct',
        workload: 'blend',
      })
    );
    expect(url.pathname).toBe('/');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      isDebug: 'true',
      aekTest: 'true',
      startScene: 'animationBench',
      animBenchPath: 'eval-direct',
      animBenchCount: '50',
      animBenchWorkload: 'blend',
    });
  });
});

describe('summarizeGcEvents', () => {
  const thread = (pid: number, tid: number, name: string): TraceEvent => ({
    name: 'thread_name',
    ph: 'M',
    pid,
    tid,
    args: { name },
  });
  const gc = (name: string, pid: number, tid: number, before: number, after: number) => ({
    name,
    ph: 'X',
    pid,
    tid,
    dur: 500,
    args: { usedHeapSizeBefore: before, usedHeapSizeAfter: after },
  });
  const busy = (pid: number, tid: number, n: number): TraceEvent[] =>
    Array.from({ length: n }, () => ({ name: 'RunTask', ph: 'X', pid, tid, dur: 10 }));
  const MB = 1024 * 1024;

  it("counts the busiest renderer main thread's collections, not a worker's or another tab's", () => {
    const events: TraceEvent[] = [
      thread(1, 10, 'CrRendererMain'),
      thread(1, 11, 'DedicatedWorker thread'),
      thread(2, 20, 'CrRendererMain'),
      ...busy(1, 10, 50),
      ...busy(2, 20, 5),
      gc('MinorGC', 1, 10, 12 * MB, 10 * MB),
      gc('MajorGC', 1, 10, 30 * MB, 20 * MB),
      gc('MinorGC', 1, 11, 9 * MB, 1 * MB),
      gc('MinorGC', 2, 20, 9 * MB, 1 * MB),
      { name: 'V8.GCScavenger', ph: 'X', pid: 1, tid: 10, dur: 400 },
    ];
    expect(summarizeGcEvents(events)).toEqual({ count: 2, major: 1, ms: 1, collectedMB: 12 });
  });

  it('is null without a renderer main thread, and zero without collections', () => {
    expect(summarizeGcEvents(busy(1, 10, 3))).toBeNull();
    expect(summarizeGcEvents([thread(1, 10, 'CrRendererMain'), ...busy(1, 10, 3)])).toEqual({
      count: 0,
      major: 0,
      ms: 0,
      collectedMB: 0,
    });
  });
});

describe('sumAllocationsUnder', () => {
  const node = (url: string, selfSize: number, children: HeapProfileNode[] = []) => ({
    callFrame: { functionName: '', url },
    selfSize,
    children,
  });
  const SCENE = 'http://localhost:8092/app/scenes/animationBench/';

  it("sums the animation code's subtrees (what it calls included), each once, not the probe's", () => {
    const head = node('', 1000, [
      node('http://localhost:8092/_engine/kernel/ecs/ECS.ts', 50, [
        node(`${SCENE}animationBench.ts?t=1`, 8, [
          node('http://localhost:8092/node_modules/.vite-verify/deps/three.js', 32),
          node(`${SCENE}animationBenchCharacters.ts`, 16),
        ]),
        node(`${SCENE}_dbg__animationBench.ts`, 64),
      ]),
      node(`${SCENE}animationBenchEvaluator.ts`, 4),
    ]);
    expect(sumAllocationsUnder(head, isAnimationWorkUrl)).toBe(8 + 32 + 16 + 4);
    expect(listAllocationSites(head, isAnimationWorkUrl, 2)).toEqual([
      { site: '(anonymous) three.js', bytes: 32 },
      { site: '(anonymous) animationBenchCharacters.ts', bytes: 16 },
    ]);
    expect(isAnimationWorkUrl(`${SCENE}_dbg__animationBench.ts`)).toBe(false);
  });

  it("sums the engine's animation from its own system, not the driver's calls into it", () => {
    const ENGINE = 'http://localhost:8092/_engine/features/animation/';
    const head = node('', 1000, [
      node('http://localhost:8092/_engine/kernel/loop/MainLoop.ts', 50, [
        node(`${ENGINE}AnimationSystem.ts`, 4, [node(`${ENGINE}PoseBlend.ts`, 16)]),
        node(`${SCENE}animationBenchEngine.ts`, 8, [node(`${ENGINE}AnimationPlayer.ts`, 32)]),
      ]),
    ]);
    expect(sumAllocationsUnder(head, isEngineAnimationUrl, isAnimationWorkUrl)).toBe(4 + 16);
    expect(sumAllocationsUnder(head, isAnimationWorkUrl)).toBe(8 + 32);
    expect(listAllocationSites(head, isEngineAnimationUrl, 5, isAnimationWorkUrl)).toEqual([
      { site: '(anonymous) PoseBlend.ts', bytes: 16 },
      { site: '(anonymous) AnimationSystem.ts', bytes: 4 },
    ]);
    // The graph's modules are the engine's animation too
    expect(isEngineAnimationUrl(`${ENGINE}graph/AnimGraphRuntime.ts?t=2`)).toBe(true);
  });
});

describe('combining runs', () => {
  it('takes the median of finite figures', () => {
    expect(medianOf([3, 1, 2])).toBe(2);
    expect(medianOf([4, 1, 3, 2])).toBe(2.5);
    expect(medianOf([NaN, 5])).toBe(5);
    expect(Number.isNaN(medianOf([]))).toBe(true);
  });

  it('gives the per-character cost in µs with its range, and the GC rates per second', () => {
    const f = combineRuns([run(100, 1, 0.5), run(100, 2, 0.5), run(100, 1.2, 0.5)])!;
    expect(f.animMs).toBe(1.2);
    expect(f.perCharacterUs).toBeCloseTo(17);
    expect(f.perCharacterSpread[0]).toBeCloseTo(15);
    expect(f.perCharacterSpread[1]).toBeCloseTo(25);
    expect(f.gcPerSecond).toBe(2);
    expect(f.collectedMBPerSecond).toBe(0.5);
    expect(combineRuns([])).toBeNull();
  });
});

describe('the tables and the verdict', () => {
  const results = (evalAnimMs: number, evalBytes = 0) => [
    result(100, 'static', [run(100, 0.01, 0.5, { cpuMs: 3, bytes: 30 })]),
    result(100, 'mixer', [run(100, 3, 0.5, { bytes: 900 })]),
    result(100, 'eval', [run(100, evalAnimMs, 0.5, { bytes: evalBytes })]),
    result(100, 'eval-direct', [run(100, evalAnimMs, 0.2)]),
  ];

  it("gives a row per case, the CPU frame's excess over the static path's at its count", () => {
    const lines = formatWorkloadTable(results(1));
    expect(lines).toHaveLength(2 + 4);
    expect(lines[3]).toContain('| 100 | mixer | 3.000 | 0.500 | 35.0 (35.0-35.0) |');
    // The mixer's CPU frame: 2 + 3 + 0.5, the static's 3
    expect(lines[3]).toContain('| 2.50 |');
    expect(formatWorkloadTable([result(10, 'eval', [])])[2]).toContain('failed: no runs');
  });

  it('stands when the evaluator costs at most two thirds of the mixer and allocates nothing', () => {
    const verdict = formatVerdict(results(1));
    expect(verdict.stands).toBe(true);
    expect(verdict.lines[0]).toMatch(
      /^eval at 100: 15\.0 µs a character against the mixer's 35\.0 µs \(43 %/
    );
  });

  it("goes back to the user when the evaluator isn't clearly cheaper, or allocates", () => {
    expect(formatVerdict(results(2.2)).stands).toBe(false);
    // Over the static path's 30 B: 0.9 B a character, then 1.7
    expect(formatVerdict(results(1, 120)).stands).toBe(true);
    expect(formatVerdict(results(1, 200)).stands).toBe(false);
    expect(formatVerdict([result(100, 'mixer', [run(100, 3, 0.5)])]).stands).toBeNull();
  });

  it('prints the pose check, and finds one over its bar', () => {
    expect(formatPoseCheck(results(1))[0]).toContain("the workload's eval 12.000 mm");
    expect(isPoseCheckOver(run(10, 1, 1).summary)).toBe(false);
    expect(isPoseCheckOver(run(10, 1, 1, { gap: 0.03 }).summary)).toBe(true);
  });

  describe('the engine', () => {
    const engineResults = (engineAnimMs: number, engineBytes = 0) => [
      result(100, 'static', [run(100, 0.01, 0.5, { cpuMs: 3 })]),
      result(100, 'eval-direct', [run(100, 1, 0.2)]),
      result(100, 'engine', [
        run(100, engineAnimMs, 0, {
          bytes: 1800,
          engineBytes,
          engineGap: { exact: 0.00004, workload: null },
        }),
      ]),
    ];

    it('stands within 10 % of eval-direct a character, allocating nothing from its system', () => {
      const verdict = formatEngineVerdict(engineResults(1.3));
      expect(verdict.stands).toBe(true);
      expect(verdict.lines[0]).toBe(
        "engine at 100: 13.0 µs a character against eval-direct's 12.0 µs (108 %)"
      );
      expect(verdict.lines[1]).toContain('18.0 B a character a frame');
      expect(formatEngineVerdict(engineResults(1.4)).stands).toBe(false);
      expect(formatEngineVerdict(engineResults(1.3, 200)).stands).toBe(false);
      expect(formatEngineVerdict(engineResults(1.3).slice(2)).stands).toBeNull();
    });

    it('prints its pose check, n/a on the full workload, and finds one over its bar', () => {
      const lines = formatPoseCheck(engineResults(1.3));
      expect(lines[1]).toBe(
        "The engine: exact 0.040 mm from the mixer (bar 0.100 mm); the workload's from eval (the same method) n/a (the layer plays whole: the evaluator has no per-bone weights)."
      );
      const over = run(10, 1, 0, { engineGap: { exact: 0.00004, workload: 0.03 } });
      expect(isPoseCheckOver(over.summary)).toBe(true);
      expect(formatWorkloadTable(engineResults(1.3))[4]).toMatch(/\| 0\.000 \|.*\| 0 \|$/);
    });
  });

  describe('the graph', () => {
    const graphResults = (graphBytes: number) => [
      result(100, 'static', [run(100, 0.01, 0.5, { cpuMs: 3, engineBytes: 20 })]),
      result(100, 'engine', [run(100, 1.3, 0)]),
      result(100, 'graph', [run(100, 1.95, 0, { bytes: 500, engineBytes: graphBytes })]),
    ];

    it("gives its cost against the clip player's, and stands while its evaluation allocates nothing", () => {
      const verdict = formatGraphVerdict(graphResults(20));
      expect(verdict.stands).toBe(true);
      expect(verdict.lines[0]).toBe(
        "graph at 100: 19.5 µs a character against the engine's clip player's 13.0 µs (150 %)"
      );
      expect(verdict.lines[1]).toContain('5.0 B a character a frame');
      // Over the static path's 20 B: 0.9 B a character, then 1.8
      expect(formatGraphVerdict(graphResults(110)).stands).toBe(true);
      expect(formatGraphVerdict(graphResults(200)).stands).toBe(false);
      expect(formatGraphVerdict(graphResults(0).slice(2)).stands).toBeNull();
    });
  });
});
