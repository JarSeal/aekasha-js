import type * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { getRandomStream, resetRandomStreams } from '../../../utils/RandomStreams';
import { setLoadingSceneId } from '../../../kernel/scene/Scene';
import {
  getClipNotifyList,
  onAnimationNotify,
  registerClipNotifies,
  unregisterClipNotifies,
} from '../AnimationNotifies';
import {
  animationSystem,
  getAnimationInstances,
  runAnimationSceneExit,
  setAnimationRuntime,
} from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import {
  defineAnimGraph,
  defineClipSet,
  loadAnimGraphRuntimeAsync,
  setAnimationClipSet,
  setAnimationFact,
  setAnimationGraphAsync,
  type SetAnimationGraphOptions,
} from './AnimGraphApi';
import { LAYER_VALUE } from './AnimGraphSeam';
import type { ClipSetDef } from './AnimGraphTypes';
import {
  ARM,
  createGraphTestInstance,
  getTestBoneAngle,
  graphTestRuntime,
  LEG,
  SPINE,
} from './AnimGraphTestRig';
import {
  clearClipSetMetadata,
  createClipMetadata,
  getClipMarkers,
  getClipSpeed,
  isSameSlot,
  registerClipSetMetadata,
  resolveClipSlots,
  type NamedClipSet,
} from './ClipSets';
import { isInertializing } from './Inertialization';

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world));
  warn.mockClear();
});

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
  clearClipSetMetadata();
  unregisterClipNotifies({ importId: 'character', name: 'walk' });
  setLoadingSceneId(null);
  root.removeFromParent();
});

const run = (frames: number, dt = 0.25) => {
  for (let i = 0; i < frames; i++) animationSystem(world, dt);
};

const angle = (bone: number) => getTestBoneAngle(data.pose, bone);
const base = () => data.graph!.layers[0];

/** idle and walk, on `go` */
const GRAPH = defineAnimGraph({
  facts: { go: { type: 'BOOL' } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'walk', motion: { slot: 'walk' } },
      ],
      transitions: [
        { from: 'idle', to: 'walk', when: 'go', duration: 0 },
        { from: 'walk', to: 'idle', when: '!go', duration: 0 },
      ],
    },
  ],
});

const attach = async (opts: SetAnimationGraphOptions) => {
  expect(await setAnimationGraphAsync(entityId, GRAPH, opts)).toBe(true);
};

describe('the slots', () => {
  const set = (name: string, clips: NamedClipSet['set']['clips']): NamedClipSet => ({
    name,
    set: { clips },
  });

  test('resolved through the sets, the last first, then the clips', () => {
    const slots = resolveClipSlots(
      ['idle', 'walk'],
      { idle: 'idle', walk: 'walk' },
      [set('base', { idle: 'wave' }), set('mood', { idle: { importId: 'other', name: 'lean' } })],
      'character'
    );
    expect(slots).toEqual([
      [{ importId: 'other', name: 'lean', weight: 1 }],
      [{ importId: 'character', name: 'walk', weight: 1 }],
    ]);
  });

  test("a set's bare names in its importId, the clips' in the instance's own import", () => {
    const library: NamedClipSet = {
      name: 'library',
      set: {
        importId: 'library',
        clips: {
          idle: { variants: [{ clip: 'idle' }, { clip: { importId: 'other', name: 'wave' } }] },
        },
      },
    };
    expect(resolveClipSlots(['idle', 'walk'], { walk: 'walk' }, [library], 'character')).toEqual([
      [
        { importId: 'library', name: 'idle', weight: 1 },
        { importId: 'other', name: 'wave', weight: 1 },
      ],
      [{ importId: 'character', name: 'walk', weight: 1 }],
    ]);
  });

  test('variants with their weights; what a slot lacks', () => {
    const slots = resolveClipSlots(
      ['idle'],
      undefined,
      [
        set('base', {
          idle: { variants: [{ clip: 'idle', weight: 3 }, { clip: { clip: 'wave' } }] },
        }),
      ],
      'character'
    );
    expect(slots).toEqual([
      [
        { importId: 'character', name: 'idle', weight: 3 },
        { importId: 'character', name: 'wave', weight: 1 },
      ],
    ]);
    expect(
      resolveClipSlots(
        ['idle', 'walk', 'run'],
        undefined,
        [set('base', { idle: { variants: [] }, run: { variants: [{ clip: 'run', weight: 0 }] } })],
        'character'
      )
    ).toBe(
      'no clip for the slot(s) walk; the slot idle has no variant; a variant of the slot run is weighted 0'
    );
  });

  test('two resolutions compared by clip and weight', () => {
    const a = [{ importId: 'character', name: 'idle', weight: 1 }];
    expect(isSameSlot(a, [{ ...a[0] }])).toBe(true);
    expect(isSameSlot(a, [{ ...a[0], weight: 2 }])).toBe(false);
    expect(isSameSlot(a, [...a, ...a])).toBe(false);
  });
});

describe('an instance’s clip sets', () => {
  test('the later set over the earlier, over the clips; taken off, the one under shows', async () => {
    await attach({
      clips: { idle: 'idle', walk: 'walk' },
      clipSets: {
        base: defineClipSet({ clips: { idle: 'wave' } }),
        mood: defineClipSet({ clips: { idle: 'lean' } }),
      },
    });
    run(1);
    expect(angle(SPINE)).toBeCloseTo(20, 3);
    expect(setAnimationClipSet(entityId, 'mood', null)).toBe(true);
    run(1);
    expect(angle(SPINE)).toBeCloseTo(0, 3);
    expect(angle(ARM)).toBeCloseTo(45, 3);
    expect(setAnimationClipSet(entityId, 'base', null)).toBe(true);
    run(1);
    expect(angle(LEG)).toBeCloseTo(-10, 3);
  });

  test('a swap keeps the phase; swapped back, the same playbacks', async () => {
    const walking = defineClipSet({ clips: { walk: 'walk' } });
    await attach({ clips: { idle: 'idle' }, clipSets: { gait: walking } });
    setAnimationFact(entityId, 'go', true);
    run(2);
    const playback = base().playbacks[1][0];
    expect(base().activePhases[0]).toBeCloseTo(0.25);
    expect(setAnimationClipSet(entityId, 'gait', defineClipSet({ clips: { walk: 'run' } }))).toBe(
      true
    );
    expect(base().activePhases[0]).toBeCloseTo(0.25);
    expect(base().playbacks[1][0].clip.name).toBe('run');
    run(1);
    // The phase on at run's rate (2 a second): 0.75 of run's turn
    expect(angle(LEG)).toBeCloseTo(67.5, 3);
    setAnimationClipSet(entityId, 'gait', walking);
    expect(base().playbacks[1][0]).toBe(playback);
  });

  test('a blend inertializes the layers whose shown AnimStates changed', async () => {
    await attach({ clips: { idle: 'idle', walk: 'walk' } });
    run(1);
    // walk isn't shown: no blend
    setAnimationClipSet(entityId, 'gait', defineClipSet({ clips: { walk: 'run' } }), {
      blend: 0.5,
    });
    expect(base().values[LAYER_VALUE.INERTIALIZE]).toBe(0);
    setAnimationClipSet(entityId, 'mood', defineClipSet({ clips: { idle: 'wave' } }), {
      blend: 0.5,
    });
    expect(base().values[LAYER_VALUE.INERTIALIZE]).toBe(1);
    run(1);
    expect(isInertializing(base().inertia)).toBe(true);
    // Half way from idle's pose to wave's: the leg from -10° to rest, the arm from rest to 45°
    expect(angle(LEG)).toBeCloseTo(-5, 3);
    expect(angle(ARM)).toBeCloseTo(22.5, 3);
  });

  test('refused, nothing changed: an empty slot, a clip not found, no set by the name', async () => {
    await attach({ clips: { idle: 'idle' }, clipSets: { base: { clips: { walk: 'walk' } } } });
    expect(setAnimationClipSet(entityId, 'base', null)).toBe(false);
    expect(warn).toHaveBeenLastCalledWith(
      `setAnimationClipSet: entity ${entityId}: no clip for the slot(s) walk.`
    );
    expect(setAnimationClipSet(entityId, 'base', { clips: { walk: 'sprint' } })).toBe(false);
    expect(warn.mock.calls.at(-1)![0]).toContain('no clip "sprint" of "character"');
    expect(setAnimationClipSet(entityId, 'mood', null)).toBe(false);
    expect(warn.mock.calls.at(-1)![0]).toContain('no clip set "mood"');
    expect(data.graph!.clipSets.map(({ name }) => name)).toEqual(['base']);
    expect(base().playbacks[1][0].clip.name).toBe('walk');
  });
});

describe('variants', () => {
  /** idle again at each end of its clip (1 s), a variant drawn each time */
  const RESTARTING = defineAnimGraph({
    facts: {},
    layers: [
      {
        name: 'base',
        entry: 'idle',
        states: [{ name: 'idle', motion: { slot: 'idle' } }],
        transitions: [{ from: 'idle', to: 'idle', exitPhase: 1, duration: 0 }],
      },
    ],
  });
  const VARIANTS = defineClipSet({
    clips: { idle: { variants: [{ clip: 'idle' }, { clip: 'wave', weight: 3 }] } },
  });

  test('one drawn as its AnimState starts, from the stream anim:<id>', async () => {
    resetRandomStreams();
    expect(
      await setAnimationGraphAsync(entityId, RESTARTING, {
        clipSets: { base: VARIANTS },
        id: 'hero',
      })
    ).toBe(true);
    const drawn: string[] = [];
    // The settle draws, then each restart (every 4 frames of 0.25 s)
    for (let i = 0; i < 6; i++) {
      run(i ? 4 : 1);
      drawn.push(base().playbacks[0][0].clip.name);
    }
    resetRandomStreams();
    const stream = getRandomStream('anim:hero');
    const expected = drawn.map(() => (stream() * 4 < 1 ? 'idle' : 'wave'));
    expect(drawn).toEqual(expected);
    expect(new Set(drawn).size).toBe(2);
  });
});

describe("the clips' markers and notifies", () => {
  test("a set's are its clips', registered at its first use; another set's differing warned", async () => {
    const notifies: string[] = [];
    const off = onAnimationNotify((event) => notifies.push(`${event.clip}:${event.notify}`));
    const stepping = defineClipSet({
      clips: {
        walk: {
          clip: 'walk',
          markers: [
            { name: 'footR', time: 0.5 },
            { name: 'footL', time: 0 },
          ],
          notifies: [{ name: 'step', time: 0.6 }],
        },
      },
    });
    await attach({ clips: { idle: 'idle' }, clipSets: { base: stepping } });
    expect(getClipMarkers('character', 'walk')).toEqual([
      { name: 'footL', time: 0 },
      { name: 'footR', time: 0.5 },
    ]);
    setAnimationFact(entityId, 'go', true);
    run(4);
    expect(notifies).toEqual(['walk:step']);
    expect(
      setAnimationClipSet(entityId, 'other', {
        clips: { walk: { clip: 'walk', notifies: [{ name: 'scuff', time: 0.1 }] } },
      })
    ).toBe(true);
    expect(warn.mock.calls.at(-1)![0]).toContain(
      'clip set "other": the clip "walk" of "character" has other markers, notifies, speed, contacts or hand IK curves in another set'
    );
    run(4);
    expect(notifies).toEqual(['walk:step', 'walk:step']);
    off();
  });

  test("a notify's bone is a bone name or a role of the instance's role map", async () => {
    const told: string[] = [];
    const off = onAnimationNotify(({ notify, weight, boneIndex }) =>
      told.push(`${notify} ${weight} ${boneIndex}`)
    );
    const stepping = defineClipSet({
      clips: {
        walk: {
          clip: 'walk',
          notifies: [
            { name: 'swing', time: 0.2, bone: 'arm' },
            { name: 'step', time: 0.6, bone: 'LEFT_FOOT' },
          ],
        },
      },
    });
    await attach({
      clips: { idle: 'idle' },
      clipSets: { base: stepping },
      roles: { LEFT_FOOT: 'leg' },
    });
    setAnimationFact(entityId, 'go', true);
    run(4);
    expect(told).toEqual([`swing 1 ${ARM}`, `step 1 ${LEG}`]);
    off();
  });

  test("a notify's weight is its clip's share: told mid-crossfade at the AnimState's weight", async () => {
    const fading = defineAnimGraph({
      ...GRAPH,
      layers: [
        {
          ...GRAPH.layers[0],
          transitions: [{ from: 'idle', to: 'walk', when: 'go', duration: 1 }],
        },
      ],
    });
    const weights: number[] = [];
    const walkWeights: number[] = [];
    const off = onAnimationNotify(({ weight }) => {
      weights.push(weight);
      // The walk on top of the stack: its weight this frame
      const { activeStates, activeWeights } = base();
      const walk = [...activeStates].indexOf(1);
      walkWeights.push(activeWeights[walk]);
    });
    expect(
      await setAnimationGraphAsync(entityId, fading, {
        clips: { idle: 'idle' },
        clipSets: {
          base: defineClipSet({
            clips: { walk: { clip: 'walk', notifies: [{ name: 'step', time: 0.6 }] } },
          }),
        },
      })
    ).toBe(true);
    run(1);
    setAnimationFact(entityId, 'go', true);
    run(4);
    expect(weights).toHaveLength(1);
    expect(weights[0]).toBeGreaterThan(0);
    expect(weights[0]).toBeLessThan(1);
    expect(weights[0]).toBeCloseTo(walkWeights[0], 10);
    off();
  });

  test("a scene's sets' metadata is forgotten at its exit, the notifies they gave unregistered", () => {
    const register = (name: string, set: NamedClipSet['set']) =>
      registerClipSetMetadata([{ name, set }], 'character');
    setLoadingSceneId('a');
    register('a', {
      clips: {
        walk: {
          clip: 'walk',
          markers: [{ name: 'footL', time: 0 }],
          notifies: [{ name: 'step', time: 0.6 }],
        },
        idle: { clip: 'idle', markers: [{ name: 'footL', time: 0.1 }] },
      },
    });
    // Code's notifies on a clip the set gave none are the code's
    registerClipNotifies({ importId: 'character', name: 'idle' }, [{ name: 'blink', time: 0.2 }]);
    expect(getClipNotifyList('character', 'walk').names).toEqual(['step']);
    // Another scene's exit (a failed load's) forgets nothing of this one's
    runAnimationSceneExit('b');
    expect(getClipMarkers('character', 'walk')).toEqual([{ name: 'footL', time: 0 }]);
    runAnimationSceneExit('a');
    expect(getClipMarkers('character', 'walk')).toBeNull();
    expect(getClipMarkers('character', 'idle')).toBeNull();
    expect(getClipNotifyList('character', 'walk').names).toEqual([]);
    expect(getClipNotifyList('character', 'idle').names).toEqual(['blink']);
    // The next scene's set gives the clip others: registered, not warned
    setLoadingSceneId('b');
    register('b', {
      clips: { walk: { clip: 'walk', notifies: [{ name: 'scuff', time: 0.1, bone: 'leg' }] } },
    });
    expect(warn).not.toHaveBeenCalled();
    expect(getClipNotifyList('character', 'walk').names).toEqual(['scuff']);
    expect(getClipMarkers('character', 'walk')).toBeNull();
    unregisterClipNotifies({ importId: 'character', name: 'idle' });
  });

  test('a set registered again in the next scene registers its metadata again', () => {
    const set = defineClipSet({
      clips: { walk: { clip: 'walk', notifies: [{ name: 'step', time: 0.6 }] } },
    });
    setLoadingSceneId('a');
    registerClipSetMetadata([{ name: 'base', set }], 'character');
    runAnimationSceneExit('a');
    expect(getClipNotifyList('character', 'walk').names).toEqual([]);
    setLoadingSceneId('b');
    registerClipSetMetadata([{ name: 'base', set }], 'character');
    expect(getClipNotifyList('character', 'walk').names).toEqual(['step']);
  });

  test('without a loading scene, the current one (null before any) is the scope', () => {
    registerClipSetMetadata(
      [
        {
          name: 'base',
          set: { clips: { walk: { clip: 'walk', notifies: [{ name: 'step', time: 0.6 }] } } },
        },
      ],
      'character'
    );
    runAnimationSceneExit(undefined);
    expect(getClipNotifyList('character', 'walk').names).toEqual([]);
  });

  test("a set's importId names its clips' metadata", () => {
    registerClipSetMetadata(
      [
        {
          name: 'library',
          set: {
            importId: 'library',
            clips: { walk: { clip: 'walk', markers: [{ name: 'footL', time: 0.2 }] } },
          },
        },
      ],
      'character'
    );
    expect(getClipMarkers('library', 'walk')).toEqual([{ name: 'footL', time: 0.2 }]);
    expect(getClipMarkers('character', 'walk')).toBeNull();
  });

  // p383 V8
  test("an attach's own registry: neither the page's metadata nor its notifies, no scene's exit", async () => {
    const pageSet: ClipSetDef = {
      clips: { walk: { clip: 'walk', notifies: [{ name: 'scene', time: 0.6 }] } },
    };
    registerClipSetMetadata([{ name: 'scene', set: pageSet }], 'character');
    const conflicts: string[] = [];
    const metadata = createClipMetadata((message) => conflicts.push(message));
    const runtime = await loadAnimGraphRuntimeAsync();
    const own: ClipSetDef = {
      clips: {
        idle: 'idle',
        walk: { clip: 'walk', speed: 3, notifies: [{ name: 'own', time: 0.6 }] },
      },
    };
    expect(runtime.attach(data, GRAPH, { clipSets: { own }, metadata })).toBeNull();
    expect(getClipSpeed('character', 'walk')).toBeNull();
    expect(getClipSpeed('character', 'walk', metadata)).toBe(3);
    expect(base().playbacks[1][0].rootSpeed).toBe(3);
    // The scene's exit forgets the page's alone
    runAnimationSceneExit(undefined);
    expect(getClipNotifyList('character', 'walk').names).toEqual([]);
    const notifies: string[] = [];
    const off = onAnimationNotify(({ notify }) => notifies.push(notify));
    setAnimationFact(entityId, 'go', true);
    run(4);
    expect(notifies).toEqual(['own']);
    off();
    // A set put on later registers in it too, its conflicts told there
    const other: ClipSetDef = { clips: { walk: { clip: 'walk', speed: 1 } } };
    expect(setAnimationClipSet(entityId, 'other', other)).toBe(true);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toContain('clip set "other"');
    expect(warn).not.toHaveBeenCalled();
    expect(getClipSpeed('character', 'walk')).toBeNull();
  });

  test("a clip's speed is its root motion's, or its set's over it, the clip's like its markers", async () => {
    const matching = defineAnimGraph({
      facts: { speed: { type: 'NUMBER' } },
      layers: [
        {
          name: 'base',
          entry: 'go',
          states: [{ name: 'go', motion: { slot: 'stride' }, match: { speed: 'speed' } }],
        },
      ],
    });
    expect(await setAnimationGraphAsync(entityId, matching, { clips: { stride: 'stride' } })).toBe(
      true
    );
    // Its root's 2 m in 1 s
    expect(base().playbacks[0][0].rootSpeed).toBeCloseTo(2);
    expect(base().playbacks[0][0].rootMotion!.turn).toBeCloseTo(Math.PI / 2);
    clearClipSetMetadata();
    const slow = defineClipSet({ clips: { stride: { clip: 'stride', speed: 1 } } });
    expect(await setAnimationGraphAsync(entityId, matching, { clipSets: { base: slow } })).toBe(
      true
    );
    expect(getClipSpeed('character', 'stride')).toBe(1);
    expect(base().playbacks[0][0].rootSpeed).toBe(1);
    setAnimationFact(entityId, 'speed', 1);
    run(2);
    expect(base().activePhases[0]).toBeCloseTo(0.25);
  });
});
