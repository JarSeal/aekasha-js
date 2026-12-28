import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../../kernel/ecs/ECS';
import { onAnimationNotify } from '../../AnimationNotifies';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../../AnimationSystem';
import { type AnimationData, PRESENTATION } from '../../AnimationTypes';
import {
  getAnimState,
  loadAnimGraphRuntimeAsync,
  setAnimationFact,
} from '../../graph/AnimGraphApi';
import {
  ARM,
  createGraphTestInstance,
  graphTestRuntime,
  LEG,
  SPINE,
} from '../../graph/AnimGraphTestRig';
import { getAnimGraphRuntime } from '../../graph/AnimGraphSeam';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import { getClipSpeed } from '../../graph/ClipSets';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import { createEditorSandbox, type EditorSandboxDeps } from './_dbg__AnimationEditorSandbox';
import { createBodyControls } from './_dbg__BodyControls';
import type { BodyInput, BodyPlace } from './_dbg__BodyMotion';
import type { ClipDrafts } from './_dbg__ClipDraft';
import { getMomentFacts, readInstanceGraph } from './_dbg__InstanceMoment';
import type { SandboxState } from './_dbg__SandboxData';

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

/** The test character, its clips the model's own: idle to walk on `go`, the walk synced */
const DATA = {
  importedAssets: {
    character: {
      id: 'character',
      __vramBytes: { in: 1, out: 1 },
      __animation: {
        nodes: [],
        skins: [],
        clips: ['walk', 'idle', 'wave', 'jump'].map((name) => ({ name, duration: 1 })),
      },
    },
  },
  clipSets: {
    base: {
      clips: {
        idle: 'idle',
        walk: {
          clip: 'walk',
          speed: 1,
          markers: [{ name: 'footL', time: 0 }],
          notifies: [{ name: 'step', time: 0.6 }],
        },
      },
    },
    other: { clips: { walk: { clip: 'walk', speed: 4 } } },
    moves: { clips: { idle: 'idle', wave: 'wave', jump: 'jump' } },
  },
  animGraphs: {
    // Entered in its blend space; one layer added over the rest pose, one over a clip's middle
    mixer: {
      id: 'mixer',
      facts: { x: { type: 'NUMBER', default: 0.25 }, side: { type: 'NUMBER' } },
      layers: [
        {
          name: 'base',
          entry: 'move',
          states: [
            {
              name: 'move',
              motion: {
                blend1D: {
                  x: 'x',
                  points: [
                    { slot: 'idle', at: 0 },
                    { slot: 'wave', at: 1 },
                  ],
                },
              },
            },
          ],
        },
        {
          name: 'add',
          blend: 'ADDITIVE',
          space: 'MESH',
          weight: 0,
          entry: 'wave',
          states: [
            { name: 'wave', motion: { slot: 'wave' } },
            {
              name: 'bend',
              motion: { slot: 'jump' },
              reference: { slot: 'jump', time: 0.5 },
              turn: 'side',
            },
          ],
        },
      ],
    },
    walker: {
      id: 'walker',
      facts: {
        go: { type: 'BOOL' },
        speed: { type: 'NUMBER' },
        isGrounded: { type: 'BOOL' },
        takeOff: { type: 'TRIGGER' },
      },
      syncGroups: { feet: { markers: ['footL'] } },
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' } },
            { name: 'walk', motion: { slot: 'walk' }, sync: 'feet' },
          ],
          transitions: [{ from: 'idle', to: 'walk', when: 'go', duration: 0 }],
        },
      ],
    },
  },
  characters: {
    hero: { visual: { mesh: 'character' }, animation: { graph: 'walker', clipSets: ['base'] } },
  },
} as unknown as AnimationEditorData;

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
let entityId: number;
let data: AnimationData;
let state: SandboxState;
let drafts: ClipDrafts;
/** The project's data as the editor has it: a set's document draft over it */
let project: AnimationEditorData;
const onStatusChange = vi.fn();
/** What moves the body, and where it was put */
let input: Partial<BodyInput>;
let place: BodyPlace | null;

let onEnd: (() => void) | undefined;
/** A preview of the one instance: it attaches as the editor's does */
const preview: NonNullable<ReturnType<EditorSandboxDeps['getPreview']>> = {
  world,
  getShownModel: () => ({ importId: 'character', entityId, restBox: new THREE.Box3() }),
  getInstance: () => data,
  update: (delta) => animationSystem(world, delta),
  loadImportsAsync: async () => true,
  showGraphAsync: async (graph) => {
    const runtime = await loadAnimGraphRuntimeAsync();
    onEnd?.();
    onEnd = undefined;
    data.graph = null;
    if (!graph) return false;
    const { graph: def, opts } = graph.getAttach();
    const problem = runtime.attach(data, def, { ...opts, entityId });
    if (problem) throw new Error(problem);
    ({ onEnd } = graph);
    return true;
  },
  replaceGraph: ({ graph: def, opts }) =>
    getAnimGraphRuntime()!.attach(data, def, { ...opts, entityId }),
};

const createSandbox = () =>
  createEditorSandbox({
    getPreview: () => preview,
    getData: () => project,
    getModelId: () => 'character',
    getState: () => state,
    getDrafts: () => drafts,
    onStatusChange,
    writeInput: (target) => Object.assign(target, input),
    placeBody: (next) => (place = next && { ...next }),
  });

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data } = createGraphTestInstance(world));
  state = {
    isOn: true,
    speed: 1,
    models: {},
    body: createBodyControls(),
    facts: {},
    targets: {},
  };
  input = {};
  place = null;
  drafts = {};
  project = DATA;
  vi.clearAllMocks();
});
afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

const getWalk = () => data.graph!.layers[0].playbacks[1][0];

describe('the setup', () => {
  test("is the model's default until picked; the default picked again isn't kept", () => {
    const sandbox = createSandbox();
    expect(sandbox.getSetup()).toEqual({ graph: 'walker', clipSets: ['base'] });
    expect(sandbox.isActive()).toBe(true);
    expect(sandbox.getAddableClipSets()).toEqual(['other', 'moves']);
    sandbox.setSetup({ clipSets: ['base', 'other'] });
    expect(state.models).toEqual({ character: { graph: 'walker', clipSets: ['base', 'other'] } });
    expect(sandbox.getAddableClipSets()).toEqual(['moves']);
    sandbox.setSetup({ clipSets: ['base'] });
    expect(state.models).toEqual({});
  });
});

describe('startAsync', () => {
  test('runs the graph with the drafts over its sets, in a registry of its own', async () => {
    drafts = { base: { 'character/walk': { speed: 3 } } };
    const sandbox = createSandbox();
    const started = sandbox.startAsync();
    expect(sandbox.isLoading()).toBe(true);
    expect(await started).toBe(true);
    expect([sandbox.isLoading(), sandbox.isRunning(), sandbox.getProblem()]).toEqual([
      false,
      true,
      null,
    ]);
    expect(getWalk().rootSpeed).toBe(3);
    // The page's registry knows none of it
    expect(getClipSpeed('character', 'walk')).toBeNull();
    expect(data.graph!.streamName).toBe('anim:animationEditor');
    expect(onStatusChange).toHaveBeenCalled();
  });

  test('says why a graph does not run; a later start wins', async () => {
    const sandbox = createSandbox();
    sandbox.setSetup({ clipSets: ['other'] });
    expect(await sandbox.startAsync()).toBe(false);
    expect(sandbox.getProblem()).toContain('no clip for the slot(s) idle');
    expect(sandbox.isRunning()).toBe(false);
    const first = sandbox.startAsync();
    sandbox.setSetup(null);
    const second = sandbox.startAsync();
    expect([await first, await second]).toEqual([false, true]);
    expect(sandbox.getProblem()).toBeNull();
  });

  test("tells what its sets disagree on, not the console's", async () => {
    const sandbox = createSandbox();
    sandbox.setSetup({ clipSets: ['base', 'other'] });
    expect(await sandbox.startAsync()).toBe(true);
    expect(sandbox.getWarnings()).toHaveLength(1);
    expect(sandbox.getWarnings()[0]).toContain('"walk"');
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('the Facts no character fills', () => {
  const read = (name: string) => data.graph!.values[data.graph!.graph.valueSlots.get(name)!];

  test('are set as the graph starts and at each change, the character keeping its own', async () => {
    // isGrounded is the character's: a saved value of it isn't written
    state.facts = { walker: { go: true, isGrounded: false } };
    const sandbox = createSandbox();
    expect(sandbox.getGraphDef()).toBe(DATA.animGraphs!.walker);
    await sandbox.startAsync();
    expect(read('go')).toBe(1);
    sandbox.update(0.1);
    expect([getAnimState(entityId, 'base'), read('isGrounded')]).toEqual(['walk', 1]);
    sandbox.setFacts({ go: false });
    expect([read('go'), state.facts]).toEqual([0, {}]);
    sandbox.setFacts({ go: true });
    expect([read('go'), sandbox.getFacts()]).toEqual([1, { go: true }]);
    sandbox.setFacts(null);
    expect([read('go'), sandbox.getFacts()]).toEqual([0, undefined]);
    expect(warn).not.toHaveBeenCalled();
  });

  test('are kept without a running graph; a trigger then does nothing', () => {
    const sandbox = createSandbox();
    sandbox.setFacts({ go: true });
    sandbox.setTrigger('takeOff');
    expect(state.facts).toEqual({ walker: { go: true } });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('refreshDrafts', () => {
  test("gives the playing clips the edit where they play, no AnimState's start", async () => {
    const sandbox = createSandbox();
    await sandbox.startAsync();
    setAnimationFact(entityId, 'go', true);
    sandbox.update(0.25);
    sandbox.update(0.25);
    expect(getAnimState(entityId, 'base')).toBe('walk');
    const walk = getWalk();
    const phase = data.graph!.layers[0].activePhases[0];
    const told: string[] = [];
    const off = onAnimationNotify(({ notify }) => told.push(notify));
    drafts = {
      base: { 'character/walk': { speed: 2, notifies: [{ name: 'scuff', time: 0.4 }] } },
    };
    sandbox.refreshDrafts('base');
    expect(getWalk()).toBe(walk);
    expect(walk.rootSpeed).toBe(2);
    expect(walk.syncMap).not.toBeNull();
    expect(data.graph!.layers[0].activePhases[0]).toBe(phase);
    for (let i = 0; i < 4; i++) sandbox.update(0.25);
    expect(told).toEqual(['scuff']);
    off();
    // The draft undone: the file's again, its sync markers taken away warned
    drafts = { base: { 'character/walk': { markers: [] } } };
    sandbox.refreshDrafts('base');
    expect(walk.rootSpeed).toBe(1);
    expect(walk.syncMap).toBeNull();
    expect(sandbox.getWarnings()[0]).toContain('"feet"');
    // Another set's draft is nothing to it
    onStatusChange.mockClear();
    sandbox.refreshDrafts('other');
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  test("a set's slots edited: the clips changed swap in place, a refused edit leaves it", async () => {
    const sandbox = createSandbox();
    await sandbox.startAsync();
    setAnimationFact(entityId, 'go', true);
    sandbox.update(0.25);
    sandbox.update(0.25);
    const phase = data.graph!.layers[0].activePhases[0];
    const idle = data.graph!.layers[0].playbacks[0][0];
    const withClips = (clips: object) =>
      ({
        ...DATA,
        clipSets: { ...DATA.clipSets, base: { clips } },
      }) as unknown as AnimationEditorData;
    // The walk's slot on another clip, its metadata gone with the clip
    project = withClips({ idle: 'idle', walk: 'jump' });
    sandbox.refreshDrafts('base');
    expect(getAnimState(entityId, 'base')).toBe('walk');
    expect(getWalk().clip.name).toBe('jump');
    expect(data.graph!.layers[0].activePhases[0]).toBe(phase);
    // The slot not changed keeps its playback
    expect(data.graph!.layers[0].playbacks[0][0]).toBe(idle);
    // Its markers were Walk's: the jump plays unsynced, warned
    expect(sandbox.getWarnings()).toContainEqual(
      expect.stringMatching(/^the clip "jump" .* "feet": it has no markers/)
    );
    // A slot the graph needs taken out: refused, the graph as it was, said in the warnings
    project = withClips({ idle: 'idle' });
    sandbox.refreshDrafts('base');
    expect(getWalk().clip.name).toBe('jump');
    expect(sandbox.getWarnings()[0]).toMatch(/^base's edit doesn't reach the running graph: /);
    expect(sandbox.getWarnings()[0]).toContain('walk');
  });
});

// p387 Phase 3 (section 5)
describe('refreshGraph', () => {
  const walker = DATA.animGraphs!.walker;
  const [base] = walker.layers;
  /** The project with the walker graph's draft */
  const withWalker = (def: object) => {
    project = { ...DATA, animGraphs: { ...DATA.animGraphs, walker: def } } as AnimationEditorData;
    return def as AnimGraphDef;
  };
  /** Walking on the body, 0.5 s in */
  const walkAsync = async (sandbox: ReturnType<typeof createSandbox>) => {
    await sandbox.startAsync();
    setAnimationFact(entityId, 'go', true);
    input = { speed: 2, z: 1, isLocal: true };
    for (let i = 0; i < 5; i++) sandbox.update(0.1);
    expect(getAnimState(entityId, 'base')).toBe('walk');
  };

  test('attaches the draft where the graph was: the walk goes on, on the same body', async () => {
    const sandbox = createSandbox();
    await walkAsync(sandbox);
    const phase = data.graph!.layers[0].activePhases[0];
    const motion = sandbox.getMotion();
    const z = place!.z;
    // Nothing edited: nothing attached
    const running = data.graph;
    sandbox.refreshGraph();
    expect(data.graph).toBe(running);
    const tuned = withWalker({
      ...walker,
      layers: [{ ...base, states: [base.states[0], { ...base.states[1], speed: 2 }] }],
    });
    onStatusChange.mockClear();
    sandbox.refreshGraph();
    expect(data.graph!.graph.def).toBe(tuned);
    expect(onStatusChange).toHaveBeenCalled();
    expect(getAnimState(entityId, 'base')).toBe('walk');
    expect(data.graph!.layers[0].activePhases[0]).toBe(phase);
    expect(sandbox.getMotion()).toBe(motion);
    expect(place!.z).toBeCloseTo(z);
    expect([sandbox.getStaleReason(), sandbox.getCarryNote()]).toEqual([null, '']);
    // On at its new speed, the body going on
    sandbox.update(0.1);
    expect(data.graph!.layers[0].activePhases[0]).toBeCloseTo(phase + 0.2);
    expect(place!.z).toBeGreaterThan(z);
  });

  test("a draft that doesn't compile leaves the last one running, and says why", async () => {
    const sandbox = createSandbox();
    await walkAsync(sandbox);
    const running = data.graph;
    withWalker({
      ...walker,
      layers: [{ ...base, transitions: [{ ...base.transitions![0], when: 'go &&' }] }],
    });
    sandbox.refreshGraph();
    expect(data.graph).toBe(running);
    expect(sandbox.getStaleReason()).toMatch(/^layers\[0\]\.transitions\[0\]\.when: /);
    sandbox.update(0.1);
    expect(getAnimState(entityId, 'base')).toBe('walk');
    // Undone: the file's again, the running one is it
    project = DATA;
    sandbox.refreshGraph();
    expect(data.graph).toBe(running);
    expect(sandbox.getStaleReason()).toBeNull();
  });

  test('an AnimState gone: its layer at its entry, said; a start reads it afresh', async () => {
    const sandbox = createSandbox();
    await walkAsync(sandbox);
    withWalker({
      ...walker,
      layers: [
        {
          ...base,
          states: [base.states[0], { ...base.states[1], name: 'stroll' }],
          transitions: [],
        },
      ],
    });
    sandbox.refreshGraph();
    expect(getAnimState(entityId, 'base')).toBe('idle');
    expect(sandbox.getCarryNote()).toBe('base at its entry (walk is gone)');
    await sandbox.startAsync();
    expect(sandbox.getCarryNote()).toBe('');
  });

  test("the link's moment held on through it", async () => {
    const live = data;
    await loadAnimGraphRuntimeAsync().then((runtime) =>
      runtime.attach(live, walker, { clipSets: { own: DATA.clipSets!.base } })
    );
    setAnimationFact(entityId, 'go', true);
    animationSystem(world, 0);
    animationSystem(world, 0.35);
    const { moment } = readInstanceGraph(DATA, live)!;
    live.graph = null;
    const sandbox = createSandbox();
    sandbox.setStartMoment(moment);
    await sandbox.startAsync();
    sandbox.setStartMoment(null);
    const phase = data.graph!.layers[0].activePhases[0];
    withWalker({ ...walker, description: 'edited' });
    sandbox.refreshGraph();
    expect(sandbox.isHeld()).toBe(true);
    sandbox.update(0);
    expect(data.graph!.layers[0].activePhases[0]).toBe(phase);
    sandbox.update(0.1);
    expect(sandbox.isHeld()).toBe(false);
    expect(data.graph!.layers[0].activePhases[0]).toBeCloseTo(phase + 0.1);
  });
});

test('stepped frames run one by one at the next update', async () => {
  const sandbox = createSandbox();
  await sandbox.startAsync();
  setAnimationFact(entityId, 'go', true);
  sandbox.update(0);
  const phase = () => data.graph!.layers[0].activePhases[0];
  const before = phase();
  sandbox.step(3);
  sandbox.update(0);
  expect(phase() - before).toBeCloseTo(0.1);
  sandbox.update(0);
  expect(phase() - before).toBeCloseTo(0.1);
});

describe('the body', () => {
  const getFact = (name: string) => data.graph!.values[data.graph!.graph.valueSlots.get(name)!];

  test("fills the character's Facts and carries the model; a restart puts it back", async () => {
    const sandbox = createSandbox();
    expect(sandbox.getBody()?.characterId).toBe('hero');
    expect(sandbox.getMotion()).toBeNull();
    await sandbox.startAsync();
    const { height } = sandbox.getBody()!.config;
    // Its feet on the ground, its visual mounted down from its middle
    expect(data.presentation!.values[PRESENTATION.Y]).toBeCloseTo(-height / 2);
    input = { speed: 2, z: 1, isLocal: true };
    for (let i = 0; i < 60; i++) sandbox.update(1 / 60);
    expect(getFact('speed')).toBeCloseTo(2);
    expect(getFact('isGrounded')).toBe(1);
    expect(place!.y).toBeCloseTo(height / 2);
    expect(place!.z).toBeGreaterThan(1.8);
    // Paused: it stands where it is
    const { z } = place!;
    sandbox.update(0);
    expect(place!.z).toBe(z);
    await sandbox.startAsync();
    sandbox.update(0);
    expect(place!.z).toBe(0);
  });

  test('goes with its graph, and with one that does not run', async () => {
    const sandbox = createSandbox();
    await sandbox.startAsync();
    sandbox.update(1 / 60);
    expect(place).not.toBeNull();
    await preview.showGraphAsync(null);
    expect([place, sandbox.getMotion()]).toEqual([null, null]);
    sandbox.setSetup({ clipSets: ['other'] });
    await sandbox.startAsync();
    expect([place, sandbox.getMotion()]).toEqual([null, null]);
  });
});

describe('one AnimState alone', () => {
  /** How far a bone is turned about z from its parent, degrees */
  const getTurn = (bone: number) =>
    THREE.MathUtils.radToDeg(2 * Math.atan2(data.pose[bone * 10 + 5], data.pose[bone * 10 + 6]));
  const startAlone = async (key: string) => {
    const sandbox = createSandbox();
    state.models = { character: { graph: 'mixer', clipSets: ['moves'] } };
    sandbox.solo.pick(key);
    sandbox.solo.setAlone(true);
    expect(await sandbox.startAsync()).toBe(true);
    return sandbox;
  };

  test("takes a blend space from the graph's values, without a body, and moves it", async () => {
    const sandbox = createSandbox();
    state.models = { character: { graph: 'mixer', clipSets: ['moves'] } };
    const { solo } = sandbox;
    await sandbox.startAsync();
    sandbox.update(0.1);
    expect(solo.getPicked()?.key).toBe('base/move');
    expect(solo.readPoint()).toEqual({ x: 0.25, y: 0 });
    // The whole graph's isn't the pad's to move
    solo.setPoint({ x: 1, y: 0 });
    expect(solo.readPoint().x).toBe(0.25);
    solo.setAlone(true);
    expect(solo.readPoint().x).toBe(0.25);
    await sandbox.startAsync();
    expect([sandbox.getMotion(), place]).toEqual([null, null]);
    sandbox.update(0.1);
    expect(sandbox.getClipName('wave')).toBe('wave');
    expect(getTurn(LEG)).toBeCloseTo(-7.5, 1);
    solo.setPoint({ x: 1, y: 0 });
    sandbox.update(0.1);
    expect([getTurn(LEG), getTurn(ARM)].map(Math.round)).toEqual([0, 45]);
    // The graph again, on its body
    solo.setAlone(false);
    await sandbox.startAsync();
    expect(sandbox.getMotion()).not.toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  test('shows an additive one over the rest pose, at a weight', async () => {
    const sandbox = await startAlone('add/wave');
    sandbox.update(0);
    sandbox.update(0.1);
    expect([getTurn(ARM), getTurn(LEG)].map(Math.round)).toEqual([45, 0]);
    sandbox.solo.setWeight(0);
    sandbox.update(0.1);
    expect(getTurn(ARM)).toBeCloseTo(0);
  });

  test("enters it again as a Fact changes its turn, over a clip's pose", async () => {
    const sandbox = await startAlone('add/bend');
    sandbox.update(0);
    // Its start, 30 degrees before its reference
    expect(getTurn(SPINE)).toBeCloseTo(0, 1);
    sandbox.update(0.5);
    expect(getTurn(SPINE)).toBeCloseTo(30, 1);
    sandbox.setFacts({ side: Math.PI });
    sandbox.update(0);
    sandbox.update(0);
    // At its start again, the difference the other way round
    expect(getTurn(SPINE)).toBeCloseTo(60, 1);
  });

  test("ends with the model's graph", async () => {
    const sandbox = await startAlone('add/bend');
    state.models = {};
    expect(sandbox.solo.isAlone()).toBe(false);
    expect([sandbox.solo.getStates(), sandbox.solo.getPicked()]).toEqual([[], null]);
  });
});

describe("an instance's moment", () => {
  const get = (name: string) => data.graph!.values[data.graph!.graph.valueSlots.get(name)!];
  const getLayer = () => {
    const { activeStates, activeWeights, activePhases, activeCount } = data.graph!.layers[0];
    return [activeStates, activeWeights, activePhases].map((list) => [
      ...list.slice(0, activeCount),
    ]);
  };

  test('is where the graph starts, held until it plays on, the body on its way', async () => {
    // The scene's: walking at 2 m/s, its third of a clip in
    const live = data;
    const { animGraphs, clipSets } = DATA;
    await loadAnimGraphRuntimeAsync().then((runtime) =>
      runtime.attach(live, animGraphs!.walker, { clipSets: { own: clipSets!.base } })
    );
    setAnimationFact(entityId, 'go', true);
    setAnimationFact(entityId, 'speed', 2);
    animationSystem(world, 0);
    animationSystem(world, 0.35);
    const { setup, missingSets, moment } = readInstanceGraph(DATA, live)!;
    expect([setup, missingSets]).toEqual([{ graph: 'walker', clipSets: ['base'] }, []]);
    expect(getMomentFacts(moment)).toEqual({ go: true });
    const expected = getLayer();
    const pose = [...live.pose];
    live.graph = null;

    const sandbox = createSandbox();
    sandbox.setFacts(getMomentFacts(moment));
    sandbox.setStartMoment(moment);
    await sandbox.startAsync();
    sandbox.setStartMoment(null);
    expect(sandbox.isHeld()).toBe(true);
    for (let i = 0; i < 3; i++) sandbox.update(0);
    expect(getLayer()).toEqual(expected);
    expect([...data.pose].map((v) => v.toFixed(5))).toEqual(pose.map((v) => v.toFixed(5)));
    expect(get('speed')).toBe(2);
    // Played on: from there, the character filling the Facts
    input = { speed: 2, z: 1, isLocal: true };
    sandbox.update(0.1);
    expect(sandbox.isHeld()).toBe(false);
    expect(getLayer()[2][0]).toBeCloseTo(expected[2][0] + 0.1);
    expect(get('speed')).toBeCloseTo(2);
    expect(place!.z).toBeGreaterThan(0.15);
    // The next start is from its entry
    await sandbox.startAsync();
    expect(sandbox.isHeld()).toBe(false);
  });
});
