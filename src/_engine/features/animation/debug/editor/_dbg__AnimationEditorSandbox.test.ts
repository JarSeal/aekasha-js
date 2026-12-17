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
import { createGraphTestInstance, graphTestRuntime } from '../../graph/AnimGraphTestRig';
import { getClipSpeed } from '../../graph/ClipSets';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import { createEditorSandbox, type EditorSandboxDeps } from './_dbg__AnimationEditorSandbox';
import { createBodyControls } from './_dbg__BodyControls';
import type { BodyInput, BodyPlace } from './_dbg__BodyMotion';
import type { ClipDrafts } from './_dbg__ClipDraft';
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
      __animation: { nodes: [], skins: [], clips: [{ name: 'walk' }, { name: 'idle' }] },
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
  },
  animGraphs: {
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
};

const createSandbox = () =>
  createEditorSandbox({
    getPreview: () => preview,
    getData: () => DATA,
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
  state = { isOn: true, speed: 1, models: {}, body: createBodyControls(), facts: {} };
  input = {};
  place = null;
  drafts = {};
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
    expect(sandbox.getAddableClipSets()).toEqual(['other']);
    sandbox.setSetup({ clipSets: ['base', 'other'] });
    expect(state.models).toEqual({ character: { graph: 'walker', clipSets: ['base', 'other'] } });
    expect(sandbox.getAddableClipSets()).toEqual([]);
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
