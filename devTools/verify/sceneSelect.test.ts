import { describe, expect, it } from 'vitest';
import type { RunResult } from './sceneBaseline';
import {
  appliesTo,
  buildSceneUrl,
  checkCrossTargetHashes,
  checkSameHashes,
  getRunSameHashAs,
  getSceneConfigs,
  getSceneTargets,
  getSnapshotSetting,
  getTargetSceneId,
  parseSceneRunArgs,
  selectTargets,
} from './sceneSelect';
import {
  SCENE_VERIFY_CONFIG,
  VERIFY_CONFIGS,
  type SnapshotSetting,
  type VerifyConfigName,
} from './scenes.config';

// p619 V1: the scene runner's pure parts, apart from its CLI

const parse = (...argv: string[]) => parseSceneRunArgs(argv);
const args = (...argv: string[]) => {
  const result = parse(...argv);
  if ('error' in result) throw new Error(result.error);
  return result.args;
};

describe('parseSceneRunArgs', () => {
  it('defaults to every configuration on Chromium', () => {
    expect(args()).toEqual({
      only: [],
      configs: ['workerSab', 'workerMsg', 'mainThread', 'prodTest', 'debugger'],
      update: false,
      url: null,
      webgl: false,
      headed: false,
      browser: 'chromium',
    });
  });

  it('reads the options, a set and configurations together, without duplicates', () => {
    expect(
      args('--only', 'a,b*', '--only', 'c', '--config', 'quick,workerSab,prodTest', '--update')
    ).toMatchObject({
      only: ['a', 'b*', 'c'],
      configs: ['workerSab', 'prodTest'],
      update: true,
    });
    expect(args('--url', 'http://x', '--webgl', '--headed')).toMatchObject({
      url: 'http://x',
      webgl: true,
      headed: true,
    });
  });

  it('refuses an unknown argument, configuration or browser, and a missing value', () => {
    expect(parse('--nope')).toEqual({ error: 'Unknown argument: --nope' });
    expect(parse('--config', 'fast')).toMatchObject({
      error: expect.stringMatching(/^Unknown configuration or set "fast" \(all, quick, /),
    });
    expect(parse('--browser', 'safari')).toEqual({
      error: 'Unknown browser "safari" (chromium, firefox)',
    });
    expect(parse('--only')).toEqual({ error: '--only needs a value' });
  });

  it('runs Firefox on the debug configurations only, never recording', () => {
    expect(args('--browser', 'firefox').configs).toEqual(['workerSab', 'workerMsg', 'mainThread']);
    expect(parse('--browser', 'firefox', '--config', 'prodTest,debugger')).toEqual({
      error:
        "--browser firefox runs the debug configurations' hashes only (not prodTest, debugger)",
    });
    expect(parse('--browser', 'firefox', '--update')).toMatchObject({
      error: expect.stringContaining('no --update'),
    });
  });
});

describe('selectTargets', () => {
  const ids = ['scene01', 'space', 'scene02', 'lodShowcase'];
  const plain = ids.map((id) => getSceneTargets(id, undefined)[0]);
  const runIds = (r: ReturnType<typeof selectTargets>) =>
    'targets' in r ? r.targets.map((t) => t.id) : r;

  it('keeps the data order, matching ids and globs once each', () => {
    expect(runIds(selectTargets(plain, []))).toEqual(ids);
    expect(runIds(selectTargets(plain, ['scene*', 'scene01']))).toEqual(['scene01', 'scene02']);
    expect(runIds(selectTargets(plain, ['lod*', 'space']))).toEqual(['space', 'lodShowcase']);
  });

  it('takes a glob character literally but for *', () => {
    const dotted = ['a.b', 'axb'].map((id) => getSceneTargets(id, undefined)[0]);
    expect(runIds(selectTargets(dotted, ['a.b']))).toEqual(['a.b']);
  });

  it('refuses a pattern that matches nothing, naming the scenes', () => {
    expect(selectTargets(plain, ['scene01', 'nope'])).toEqual({
      error: '--only "nope" matches no scene (scene01, space, scene02, lodShowcase)',
    });
  });

  it("matches a scene's every variant by its id, or one by its run name", () => {
    const targets = [
      ...plain,
      ...getSceneTargets('stress', {
        variants: [
          { id: 'a', params: {}, reason: 'a' },
          { id: 'b', params: {}, reason: 'b' },
        ],
      }),
    ];
    expect(runIds(selectTargets(targets, ['stress']))).toEqual(['stress@a', 'stress@b']);
    expect(runIds(selectTargets(targets, ['stress@b']))).toEqual(['stress@b']);
    expect(runIds(selectTargets(targets, ['*@a', 'space']))).toEqual(['space', 'stress@a']);
  });
});

describe('getSnapshotSetting', () => {
  it("is the scene's setting in every configuration, or only in its configs", () => {
    const everywhere = { tolerance: { maxChangedRatio: 0.006 }, reason: 'a' };
    const workers = {
      tolerance: { maxChangedRatio: 0.015 },
      configs: ['workerSab', 'workerMsg'] as VerifyConfigName[],
      reason: 'b',
    };
    const settings: Record<string, SnapshotSetting> = { everywhere, workers };
    const get = (id: string) => settings[getTargetSceneId(id)];
    expect(getSnapshotSetting('everywhere', 'mainThread', get)).toBe(everywhere);
    expect(getSnapshotSetting('workers@moving', 'workerMsg', get)).toBe(workers);
    expect(getSnapshotSetting('workers@moving', 'mainThread', get)).toBeUndefined();
    expect(getSnapshotSetting('workers', 'debugger', get)).toBeUndefined();
    expect(getSnapshotSetting('none', 'workerSab', get)).toBeUndefined();
  });

  it("gives animationShowcase's tolerance on the worker targets only", () => {
    expect(getSnapshotSetting('animationShowcase@tentacle', 'workerSab')).toBeDefined();
    expect(getSnapshotSetting('animationShowcase@tentacle', 'mainThread')).toBeUndefined();
  });
});

describe('getSceneTargets', () => {
  it('is one run of the scene, with its params, without variants', () => {
    expect(getSceneTargets('space', undefined)).toEqual([
      { id: 'space', sceneId: 'space', params: {} },
    ]);
    expect(getSceneTargets('space', { params: { x: '1' } })).toEqual([
      { id: 'space', sceneId: 'space', params: { x: '1' } },
    ]);
  });

  it("is a run per variant, its params over the scene's", () => {
    expect(
      getSceneTargets('stress', {
        params: { count: '20', path: 'cpu' },
        variants: [
          { id: 'pools', params: {}, reason: 'pools' },
          { id: 'set', params: { path: 'gpu' }, reason: 'set' },
        ],
      })
    ).toEqual([
      { id: 'stress@pools', sceneId: 'stress', params: { count: '20', path: 'cpu' } },
      { id: 'stress@set', sceneId: 'stress', params: { count: '20', path: 'gpu' } },
    ]);
    expect(getTargetSceneId('stress@set')).toBe('stress');
    expect(getTargetSceneId('space')).toBe('space');
  });

  it("gives a run its variant's page shot, else the scene's", () => {
    const scene = { reason: 'the scene' };
    const own = { reason: 'its own', hide: ['.stats'] };
    expect(getSceneTargets('hud', { pageShot: scene })).toEqual([
      { id: 'hud', sceneId: 'hud', params: {}, pageShot: scene },
    ]);
    const targets = getSceneTargets('show', {
      variants: [
        { id: 'a', params: {}, reason: 'a' },
        { id: 'b', params: {}, reason: 'b', pageShot: own },
      ],
    });
    expect(targets.map((t) => t.pageShot)).toEqual([undefined, own]);
    const withScene = getSceneTargets('show', {
      pageShot: scene,
      variants: [
        { id: 'a', params: {}, reason: 'a' },
        { id: 'b', params: {}, reason: 'b', pageShot: own },
      ],
    });
    expect(withScene.map((t) => t.pageShot)).toEqual([scene, own]);
  });

  // p402 Phase 4
  it("gives a run its variant's input script, else the scene's, and a variant's debugger: false", () => {
    expect(getSceneTargets('gym', { inputScript: 'gym' })).toEqual([
      { id: 'gym', sceneId: 'gym', params: {}, inputScript: 'gym' },
    ]);
    const targets = getSceneTargets('gym', {
      inputScript: 'gym',
      variants: [
        { id: 'course', params: {}, reason: 'course' },
        { id: 'stairs', params: {}, reason: 'stairs', inputScript: 'gymStairs', debugger: false },
      ],
    });
    expect(targets.map((t) => [t.inputScript, t.skipDebugger])).toEqual([
      ['gym', undefined],
      ['gymStairs', true],
    ]);
  });

  it("gives a run its variant's probe steps and event channels, else the scene's", () => {
    const scene = { channels: ['animation.notify'], reason: 'the scene' };
    const own = { channels: ['animation.notify', 'animation.action'], reason: 'its own' };
    expect(getSceneTargets('walk', { probeSteps: 300, events: scene })).toEqual([
      { id: 'walk', sceneId: 'walk', params: {}, probeSteps: 300, events: scene },
    ]);
    const targets = getSceneTargets('show', {
      events: scene,
      variants: [
        { id: 'a', params: {}, reason: 'a' },
        { id: 'b', params: {}, reason: 'b', probeSteps: 600, events: own },
      ],
    });
    expect(targets.map((t) => [t.probeSteps, t.events])).toEqual([
      [undefined, scene],
      [600, own],
    ]);
    // The scene's steps for a variant without its own
    const later = getSceneTargets('show', {
      probeSteps: 240,
      variants: [
        { id: 'a', params: {}, reason: 'a' },
        { id: 'b', params: {}, reason: 'b', probeSteps: 600 },
      ],
    });
    expect(later.map((t) => t.probeSteps)).toEqual([240, 600]);
    expect(later[0]).not.toHaveProperty('events');
  });

  it("refuses a variant's probe steps that aren't a whole number over 0", () => {
    for (const probeSteps of [0, -60, 1.5, Number.NaN]) {
      expect(() =>
        getSceneTargets('s', { variants: [{ id: 'a', params: {}, reason: 'a', probeSteps }] })
      ).toThrow('probes at');
    }
  });

  it("refuses a bad or repeated variant id, and the runner's own parameters", () => {
    const variant = (id: string) => ({ id, params: {}, reason: id });
    expect(() => getSceneTargets('s', { variants: [variant('a@b')] })).toThrow('variant id');
    expect(() => getSceneTargets('s', { variants: [variant('a'), variant('a')] })).toThrow(
      'repeats'
    );
    expect(() => getSceneTargets('s', { params: { startScene: 'x' } })).toThrow('startScene');
  });

  it("gives every configured scene's runs without an error", () => {
    for (const [id, config] of Object.entries(SCENE_VERIFY_CONFIG)) {
      expect(getSceneTargets(id, config).length).toBeGreaterThan(0);
    }
  });
});

describe('appliesTo', () => {
  it('matches every run without filters, and a run its filters name', () => {
    expect(appliesTo({}, 'workerSab', 'chromium')).toBe(true);
    expect(appliesTo({ configs: ['mainThread'] }, 'mainThread', 'chromium')).toBe(true);
    expect(appliesTo({ configs: ['mainThread'] }, 'workerSab', 'chromium')).toBe(false);
    expect(appliesTo({ browsers: ['firefox'] }, 'workerSab', 'chromium')).toBe(false);
    expect(
      appliesTo({ configs: ['workerSab'], browsers: ['firefox'] }, 'workerSab', 'firefox')
    ).toBe(true);
  });

  it('matches a configuration filter never without a configuration', () => {
    expect(appliesTo({ configs: ['workerSab'] }, null, 'chromium')).toBe(false);
    expect(appliesTo({ browsers: ['chromium'] }, null, 'chromium')).toBe(true);
  });
});

describe('getSceneConfigs', () => {
  it('runs the debugger configuration only on a scene with debugger settings', () => {
    const all = args().configs;
    expect(getSceneConfigs(all, undefined)).toEqual([
      'workerSab',
      'workerMsg',
      'mainThread',
      'prodTest',
    ]);
    expect(getSceneConfigs(all, { debugger: { tabs: 'ALL' } })).toEqual(all);
    // p402 Phase 4: a variant leaving it to the scene's other run
    expect(getSceneConfigs(all, { debugger: { tabs: 'ALL' } }, { skipDebugger: true })).toEqual([
      'workerSab',
      'workerMsg',
      'mainThread',
      'prodTest',
    ]);
  });
});

describe('buildSceneUrl', () => {
  it('arms the probe in the debug env, and not in prod test', () => {
    const space = { sceneId: 'space', params: {} };
    expect(buildSceneUrl('http://localhost:8092/', space, VERIFY_CONFIGS.workerSab, 600)).toBe(
      'http://localhost:8092/?isDebug=true&aekTest=true&startScene=space&physicsProbe=600'
    );
    expect(buildSceneUrl('http://localhost:8092', space, VERIFY_CONFIGS.prodTest, 600)).toBe(
      'http://localhost:8092/?isProdTest=true&aekTest=true&startScene=space'
    );
  });

  it("adds a run's params after the start scene", () => {
    const stress = { sceneId: 'stress', params: { stressPath: 'gpu' } };
    expect(buildSceneUrl('http://localhost:8092', stress, VERIFY_CONFIGS.prodTest, 600)).toBe(
      'http://localhost:8092/?isProdTest=true&aekTest=true&startScene=stress&stressPath=gpu'
    );
  });
});

describe('checkCrossTargetHashes', () => {
  const result = (config: RunResult['config'], hash?: string): RunResult => ({
    sceneId: 's',
    config,
    status: 'PASS',
    failures: [],
    warnings: [],
    notes: [],
    errors: [],
    durationMs: 0,
    ...(hash ? { hash } : {}),
  });

  it('is null when every hashed configuration agrees', () => {
    expect(
      checkCrossTargetHashes([
        result('workerSab', 'a'),
        result('mainThread', 'a'),
        result('prodTest'),
      ])
    ).toBeNull();
  });

  it('lists the hashes per configuration when they differ', () => {
    expect(checkCrossTargetHashes([result('workerSab', 'a'), result('mainThread', 'b')])).toBe(
      'workerSab a, mainThread b'
    );
  });
});

describe('checkSameHashes', () => {
  const result = (
    sceneId: string,
    config: RunResult['config'],
    hash?: string,
    steps = 240
  ): RunResult => ({
    sceneId,
    config,
    status: 'NEW',
    failures: [],
    warnings: [],
    notes: [],
    errors: [],
    durationMs: 0,
    ...(hash ? { hash, steps } : {}),
  });
  const SETTING = { run: 'json', reason: 'the same bodies' };
  const sameHashAs = (runName: string) => (runName === 'code' ? SETTING : undefined);
  const noBaseline = () => undefined;

  it("passes a hash equal to the other run's in the same configuration, this run's first", () => {
    const results = [
      result('json', 'workerSab', 'a'),
      result('json', 'mainThread', 'a'),
      result('code', 'workerSab', 'a'),
      result('code', 'mainThread', 'a'),
    ];
    // This run's result wins over a stale baseline
    expect(checkSameHashes(results, () => ({ hash: 'old', steps: 240 }), sameHashAs)).toEqual([]);
  });

  it("fails a different hash, naming the other's and where it came from", () => {
    const code = result('code', 'workerSab', 'b');
    expect(
      checkSameHashes([result('json', 'workerSab', 'a'), code], noBaseline, sameHashAs)
    ).toEqual([{ result: code, failure: "the hash isn't json's (a, this run): the same bodies" }]);
  });

  it("compares with the baseline when the other scene isn't in this run", () => {
    const code = result('code', 'mainThread', 'b');
    const findings = checkSameHashes(
      [code],
      (runName, config) =>
        runName === 'json' && config === 'mainThread' ? { hash: 'a', steps: 240 } : undefined,
      sameHashAs
    );
    expect(findings).toEqual([
      { result: code, failure: "the hash isn't json's (a, its baseline): the same bodies" },
    ]);
  });

  it('fails other probe steps, and warns with nothing to compare with', () => {
    const stepped = result('code', 'workerSab', 'a', 120);
    const alone = result('code', 'mainThread', 'a');
    expect(
      checkSameHashes([result('json', 'workerSab', 'a'), stepped, alone], noBaseline, sameHashAs)
    ).toEqual([
      { result: stepped, failure: 'sameHashAs json: probed at 120 steps, this run at 240' },
      { result: alone, warning: 'no json hash to compare with (sameHashAs)' },
    ]);
  });

  it('skips runs without a hash or a setting', () => {
    const results = [result('code', 'prodTest'), result('other', 'workerSab', 'x')];
    expect(checkSameHashes(results, noBaseline, sameHashAs)).toEqual([]);
  });

  it('compares only in its configs, and fails other character paths where both have them', () => {
    const setting = { ...SETTING, configs: ['mainThread' as const] };
    const onlyMain = (runName: string) => (runName === 'code' ? setting : undefined);
    const worker = result('code', 'workerSab', 'b');
    const main = { ...result('code', 'mainThread', 'a'), pathHash: 'p2' };
    const other = [
      result('json', 'workerSab', 'a'),
      { ...result('json', 'mainThread', 'a'), pathHash: 'p1' },
    ];
    expect(checkSameHashes([...other, worker, main], noBaseline, onlyMain)).toEqual([
      {
        result: main,
        failure: "the character paths aren't json's (p1, this run): the same bodies",
      },
    ]);
    // A run without paths (the worker targets) compares the hash alone
    const unpathed = result('code', 'mainThread', 'a');
    expect(checkSameHashes([...other, unpathed], noBaseline, onlyMain)).toEqual([]);
  });

  it("takes a variant's own setting over its scene's", () => {
    const spike = SCENE_VERIFY_CONFIG.thirdPersonGymScene.variants?.find(
      (v) => v.id === 'spikeVisualCorner'
    );
    expect(getRunSameHashAs('thirdPersonGymScene@spikeVisualCorner')).toBe(spike?.sameHashAs);
    expect(getRunSameHashAs('thirdPersonGymScene@course')).toBeUndefined();
    expect(getRunSameHashAs('physicsJsonCode')).toBe(
      SCENE_VERIFY_CONFIG.physicsJsonCode.sameHashAs
    );
  });

  it('is set for physicsJsonCode against physicsJson', () => {
    expect(SCENE_VERIFY_CONFIG.physicsJsonCode.sameHashAs?.run).toBe('physicsJson');
    expect(SCENE_VERIFY_CONFIG.physicsJsonCode.probeSteps).toBe(
      SCENE_VERIFY_CONFIG.physicsJson.probeSteps
    );
  });
});
