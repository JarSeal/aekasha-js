import { describe, expect, it } from 'vitest';
import type { AnimationBenchResult, AnimationBenchRun } from './animationBenchTables';
import {
  categorizeFrame,
  combineSplits,
  COST_CATEGORIES,
  createCostSplit,
  type CostSplit,
  type CpuProfile,
  formatLodTable,
  formatSplitTable,
  formatToolkitTable,
  formatWorkerSpikeTable,
  isSplitCovering,
  listAnimationFunctions,
  splitCpuProfile,
  sumAnimationCategories,
} from './animationBenchToolkit';

const DEV = 'http://localhost:8092';
const engine = (module: string) => `${DEV}/_engine/features/animation/${module}.ts?t=1734`;

describe('categorizeFrame', () => {
  it("puts the animation feature's modules in their categories", () => {
    expect(categorizeFrame(engine('graph/CharacterFacts'), 'writeCharacterFacts')).toBe('facts');
    expect(categorizeFrame(engine('graph/AnimGraphRuntime'), 'evaluate')).toBe('graph');
    expect(categorizeFrame(engine('graph/AnimCondition'), 'evaluateCondition')).toBe('graph');
    expect(categorizeFrame(engine('PoseBlend'), 'accumulateClip')).toBe('sampling');
    expect(categorizeFrame(engine('ClipBinding'), 'bindClip')).toBe('sampling');
    expect(categorizeFrame(engine('graph/PoseLayers'), 'blendLayerPose')).toBe('combine');
    expect(categorizeFrame(engine('graph/FootModifiers'), 'applyFootLock')).toBe('modifiers');
    expect(categorizeFrame(engine('RigMatrices'), 'computeRigWorldMatrices')).toBe('boneWrite');
    expect(categorizeFrame(engine('BoneSockets'), 'writeBoneSockets')).toBe('sockets');
  });

  it('takes a function out of its module where it belongs elsewhere', () => {
    expect(categorizeFrame(engine('PoseBlend'), 'blendPoses')).toBe('combine');
    expect(categorizeFrame(engine('AnimationEvaluate'), 'writeBoneMatrices')).toBe('boneWrite');
    expect(categorizeFrame(engine('AnimationEvaluate'), 'evaluateAnimation')).toBe('graph');
  });

  it("counts an unlisted module as other animation, the API and the scene's code as the driver", () => {
    expect(categorizeFrame(engine('graph/SomethingNew'), 'run')).toBe('animationOther');
    expect(categorizeFrame(engine('graph/AnimGraphApi'), 'setAnimationFact')).toBe('driver');
    expect(
      categorizeFrame(`${DEV}/app/scenes/animationBench/animationBenchToolkitScript.ts`, 'write')
    ).toBe('driver');
  });

  it('puts the libraries (three.js prebundled or its sources) and the idle time apart from the rest', () => {
    expect(categorizeFrame(`${DEV}/node_modules/.vite/deps/three_webgpu.js?v=1`, 'update')).toBe(
      'libraries'
    );
    expect(categorizeFrame(`${DEV}/node_modules/three/src/objects/Skeleton.js`, 'update')).toBe(
      'libraries'
    );
    expect(categorizeFrame(`${DEV}/_engine/kernel/loop/MainLoop.ts`, 'loop')).toBe('rest');
    expect(categorizeFrame(`${DEV}/_engine/features/physics/PhysicsFacade.ts`, 'step')).toBe(
      'physics'
    );
    expect(
      categorizeFrame(`${DEV}/_engine/features/character/controllers/dynamic/Floor.ts`, 'tick')
    ).toBe('physics');
    expect(categorizeFrame('', '(garbage collector)')).toBe('rest');
    expect(categorizeFrame('', '(idle)')).toBe('idle');
    expect(
      categorizeFrame(`${DEV}/app/scenes/animationBench/animationBenchToolkit.ts`, 'timedUpdate')
    ).toBe('skeletons');
  });
});

describe('splitCpuProfile', () => {
  // (root) → the runtime's evaluate → accumulateClip and a library's multiply; (root) → the
  // driver → the same multiply (another node: a call tree's node is a stack); (root) → (idle) and a
  // library called from no animation
  const lib = `${DEV}/node_modules/.vite/deps/chunk-ABC.js`;
  const profile: CpuProfile = {
    nodes: [
      { id: 1, callFrame: { functionName: '(root)', url: '' }, children: [3, 5, 7, 8] },
      { id: 2, callFrame: { functionName: 'accumulateClip', url: engine('PoseBlend') } },
      {
        id: 3,
        callFrame: { functionName: 'evaluate', url: engine('graph/AnimGraphRuntime') },
        children: [2, 4],
      },
      { id: 4, callFrame: { functionName: 'multiplyMatrices', url: lib } },
      {
        id: 5,
        callFrame: {
          functionName: 'write',
          url: `${DEV}/app/scenes/animationBench/animationBench.ts`,
        },
        children: [6],
      },
      { id: 6, callFrame: { functionName: 'multiplyMatrices', url: lib } },
      { id: 7, callFrame: { functionName: '(idle)', url: '' } },
      { id: 8, callFrame: { functionName: 'render', url: lib } },
    ],
    startTime: 0,
    endTime: 1400,
    // Each sample lasts until the next: 100 µs, 300, 200, 100, 300, 200, then the mean (200)
    samples: [2, 3, 2, 4, 6, 7, 8],
    timeDeltas: [0, 100, 300, 200, 100, 300, 200],
  };

  it("gives each category its samples' time, ms a frame, a library's by its caller", () => {
    const split = splitCpuProfile(profile, 2);
    expect(split.sampling).toBeCloseTo((0.1 + 0.2) / 2);
    expect(split.graph).toBeCloseTo(0.3 / 2);
    expect(split.animationLibraries).toBeCloseTo(0.1 / 2);
    expect(split.driver).toBeCloseTo(0.3 / 2);
    expect(split.idle).toBeCloseTo(0.2 / 2);
    expect(split.libraries).toBeCloseTo(0.2 / 2);
    expect(split.rest).toBe(0);
    expect(sumAnimationCategories(split)).toBeCloseTo(0.35);
  });

  it("lists the animation's functions by self time, a library's under it by its own name", () => {
    const functions = listAnimationFunctions(profile, 2);
    expect(functions.map((fn) => fn.name)).toEqual([
      'PoseBlend#accumulateClip',
      'AnimGraphRuntime#evaluate',
      'chunk-ABC#multiplyMatrices',
    ]);
    expect(functions[0]).toMatchObject({ category: 'sampling' });
    expect(functions[0].ms).toBeCloseTo((0.1 + 0.2) / 2);
    expect(functions[2]).toMatchObject({ category: 'animationLibraries' });
    expect(listAnimationFunctions(profile, 2, 1)).toHaveLength(1);
  });

  it('is empty without samples or frames', () => {
    expect(splitCpuProfile({ ...profile, samples: [] }, 2)).toEqual(createCostSplit());
    expect(splitCpuProfile(profile, 0)).toEqual(createCostSplit());
  });
});

const figure = (mean: number) => ({ mean, median: mean, p90: mean * 1.2 });

/** A toolkit run: its animation `animMs`, its skeleton updates `skeletonMs`, its split */
const run = (count: number, animMs: number, skeletonMs: number, profile: CostSplit | null) =>
  ({
    summary: {
      frames: 300,
      figures: {
        animMs: figure(animMs),
        matricesMs: figure(0),
        driveMs: figure(0.05),
        renderMs: figure(1),
        cpuMs: figure(3 + animMs),
        intervalMs: figure(1000 / 60),
        drawCalls: figure(count),
        notifies: figure(0),
        skeletonMs: figure(skeletonMs),
        skeletonCalls: figure(count),
        workerMs: figure(0),
        workerAnimMs: figure(0),
        latencyFrames: figure(0),
        freshPoses: figure(0),
        workerSkips: figure(0),
      },
      path: 'TOOLKIT',
      workload: 'FULL',
      model: 'UAL',
      count,
      backend: 'WebGPU',
      poseCheck: null,
      poseCheckLimits: { exact: 0.0001, workload: 0.025 },
    },
    seconds: 5,
    gc: null,
    animationBytesPerFrame: 0,
    allocationSites: [],
    engineBytesPerFrame: 0,
    engineAllocationSites: [],
    panelCpuMs: 4,
    panelGpuMs: 6,
    profile,
    profileBracketMs: animMs,
    profileFunctions: [],
  }) satisfies AnimationBenchRun;

const splitOf = (values: Partial<CostSplit>) => ({ ...createCostSplit(), ...values });

const result = (count: number, runs: AnimationBenchRun[]): AnimationBenchResult => ({
  count,
  path: 'toolkit',
  workload: 'full',
  model: 'mpfb',
  shadow: true,
  runs,
  errors: [],
});

describe('the toolkit tables', () => {
  it("gives a row per case: the animation a character, the skeletons' and the panels", () => {
    const lines = formatToolkitTable([result(100, [run(100, 2, 0.5, null)])]);
    expect(lines[0]).toContain('Skeletons µs a character');
    expect(lines[2]).toMatch(
      /^\| 100 \| mpfb, shadow \| 2\.000 \| 20\.0 \(20\.0-20\.0\) \| 0\.500 \| 5\.0 \|/
    );
  });

  it("splits each category's median over the runs, a character, against the bracket", () => {
    const r = result(10, [
      run(10, 0.1, 0, splitOf({ sampling: 0.04, graph: 0.02, libraries: 0.5 })),
      run(10, 0.1, 0, splitOf({ sampling: 0.06, graph: 0.04, libraries: 0.7 })),
      run(10, 0.1, 0, splitOf({ sampling: 0.05, graph: 0.03, libraries: 0.6 })),
    ]);
    expect(combineSplits(r)).toMatchObject({ sampling: 0.05, graph: 0.03, libraries: 0.6 });
    const lines = formatSplitTable([r]);
    // Facts 0, graph 3.0, sampling 5.0 µs a character; 8.0 profiled against the bracket's 10.0
    expect(lines[2]).toMatch(/^\| 10 \| mpfb, shadow \| 0\.0 \| 3\.0 \| 5\.0 \|/);
    expect(lines[2]).toContain('| 8.0 / 10.0 |');
  });

  it('says so when no case was profiled', () => {
    expect(formatSplitTable([result(10, [run(10, 0.1, 0, null)])])).toEqual([
      'No profiled case (`--profile`).',
    ]);
    expect(combineSplits(result(10, [run(10, 0.1, 0, null)]))).toBeNull();
  });

  it('gives the LOD cases their instances by level, off screen and evaluated (p388 Phase 4)', () => {
    const withLod = (lod: { levels: number[]; offScreen: number; evaluated: number }) => {
      const r = run(100, 1, 0.2, null);
      return { ...r, summary: { ...r.summary, lod } };
    };
    const lodCase: AnimationBenchResult = {
      ...result(100, [
        withLod({ levels: [10, 20], offScreen: 70, evaluated: 30 }),
        withLod({ levels: [12, 18, 1], offScreen: 69, evaluated: 31 }),
        withLod({ levels: [11, 19], offScreen: 70, evaluated: 32 }),
      ]),
      lod: 'preset',
    };
    const lines = formatLodTable([result(100, [run(100, 2, 0.5, null)]), lodCase]);
    expect(lines[0]).toBe(
      '| Count | Model | Level 0 | Level 1 | Level 2 | Off screen | Evaluated a frame | Anim ms | Skeletons ms | Anim + skeletons ms |'
    );
    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe(
      '| 100 | mpfb, shadow, LOD preset | 11.0 | 19.0 | 0.0 | 70.0 | 31.0 | 1.000 | 0.200 | 1.200 |'
    );
    expect(formatLodTable([result(100, [run(100, 2, 0.5, null)])])).toEqual([]);
  });

  it("sets the main thread's animation beside the worker's frame (p388 Phase 6)", () => {
    const spikeRun = (copyMs: number, workerMs: number) => {
      const r = run(100, 0.1, 0.2, null);
      const { figures } = r.summary;
      return {
        ...r,
        summary: {
          ...r.summary,
          path: 'WORKER_SPIKE',
          figures: {
            ...figures,
            driveMs: figure(0.02),
            matricesMs: figure(copyMs),
            workerMs: figure(workerMs),
            workerAnimMs: figure(workerMs - 0.5),
            latencyFrames: { mean: 1, median: 1, p90: 2 },
            freshPoses: figure(1),
            workerSkips: figure(0),
          },
        },
      };
    };
    const onMain = result(100, [run(100, 2, 0.5, null)]);
    const spike: AnimationBenchResult = {
      ...result(100, [spikeRun(0.3, 3), spikeRun(0.4, 4), spikeRun(0.5, 5)]),
      path: 'worker-spike',
    };
    expect(formatWorkerSpikeTable([onMain])).toEqual([]);
    const lines = formatWorkerSpikeTable([onMain, spike]);
    expect(lines[0]).toContain('| Main-thread animation ms |');
    // On the main thread: the driver 0.05, the evaluation 2, the skeletons 0.5
    expect(lines[2]).toMatch(
      /^\| 100 \| mpfb, shadow \| 0\.050 \| 2\.000 \| — \| 0\.500 \| 2\.550 \| — \|/
    );
    // In the worker: the driver 0.02, the idle system 0.1, the read-back's median 0.4, the
    // skeletons 0.2; the worker's frame 4 (p90 4.8), its animation 3.5, a frame late (p90 2)
    expect(lines[3]).toMatch(
      /^\| 100 \| mpfb, in a worker, shadow \| 0\.020 \| 0\.100 \| 0\.400 \| 0\.200 \| 0\.720 \| 4\.00 \/ 4\.80 \| 3\.50 \| 1\.00 \/ 2 \| 1\.00 \| 0\.00 \|/
    );
  });

  it("checks the profile's animation against the bracket within a tenth", () => {
    expect(isSplitCovering(splitOf({ sampling: 0.95 }), 1)).toBe(true);
    expect(isSplitCovering(splitOf({ sampling: 0.85 }), 1)).toBe(false);
    expect(isSplitCovering(splitOf({}), 0)).toBe(false);
    expect(COST_CATEGORIES).toContain('animationLibraries');
  });
});
