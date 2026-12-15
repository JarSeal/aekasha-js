import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import {
  onAnimationNotify,
  registerClipNotifies,
  unregisterClipNotifies,
} from '../AnimationNotifies';
import { onAnimationClipEvent, PLAYBACK, playClip } from '../AnimationPlayer';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationClipEvent, AnimationData } from '../AnimationTypes';
import {
  clearAnimationGraph,
  defineAnimGraph,
  getAnimState,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import type { CharacterObject } from '../../character/CharacterTypes';
import type { AnimGraphDef, AnimTransitionKind } from './AnimGraphTypes';
import {
  ARM,
  createGraphTestInstance,
  getTestBoneAngle,
  GRAPH_TEST_CLIPS,
  graphTestRuntime,
  LEG,
  SPINE,
  turn,
} from './AnimGraphTestRig';
import { isInertializing } from './Inertialization';
import { LAYER_VALUE } from './AnimGraphSeam';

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
});

/** Runs the animation system for `frames` frames of `dt` seconds */
const run = (frames: number, dt = 0.25) => {
  for (let i = 0; i < frames; i++) animationSystem(world, dt);
};

/** A bone's rotation angle in the pose, degrees */
const angle = (bone: number) => getTestBoneAngle(data.pose, bone);

const attach = async (graph: AnimGraphDef, clips: Record<string, string> = GRAPH_TEST_CLIPS) => {
  expect(await setAnimationGraphAsync(entityId, graph, { clips })).toBe(true);
};

const base = () => data.graph!.layers[0];
const weights = () => Array.from(base().activeWeights.subarray(0, base().activeCount));
const expectWeights = (expected: number[]) => {
  const actual = weights();
  expect(actual.length).toBe(expected.length);
  actual.forEach((weight, i) => expect(weight).toBeCloseTo(expected[i], 9));
};

/** idle and a walk-run blend over `speed`, a jump from any state on the `jump` trigger, back to
 * idle at its end */
const LOCOMOTION = defineAnimGraph({
  facts: { speed: { type: 'NUMBER' }, jump: { type: 'TRIGGER' } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        {
          name: 'move',
          motion: {
            blend1D: {
              x: 'speed',
              points: [
                { slot: 'walk', at: 1 },
                { slot: 'run', at: 3 },
              ],
            },
          },
        },
        { name: 'jump', loop: 'ONCE', motion: { slot: 'jump' } },
      ],
      transitions: [
        { from: 'idle', to: 'move', when: 'speed > 0.5', duration: 1 },
        { from: 'move', to: 'idle', when: 'speed < 0.2', duration: 0.25, minTimeInState: 0.5 },
        { from: '*', to: 'jump', when: 'jump', duration: 0.5 },
        { from: 'jump', to: 'idle', exitPhase: 1, duration: 0 },
      ],
    },
  ],
});

describe('the graph machine', () => {
  test('settles at its first evaluation: the current Facts shown at once, no fade', async () => {
    await attach(LOCOMOTION);
    setAnimationFact(entityId, 'speed', 1);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('move');
    expect(weights()).toEqual([1]);
    // On walk alone at phase 0
    expect(angle(LEG)).toBeCloseTo(0, 4);
    run(1);
    expect(angle(LEG)).toBeCloseTo(22.5, 3);
  });

  test("a row fires by priority, then the table's order", async () => {
    await attach(
      defineAnimGraph({
        facts: { go: { type: 'BOOL' } },
        layers: [
          {
            name: 'base',
            entry: 'idle',
            states: [
              { name: 'idle', motion: { slot: 'idle' } },
              { name: 'walk', motion: { slot: 'walk' } },
              { name: 'run', motion: { slot: 'run' } },
            ],
            transitions: [
              { from: 'idle', to: 'walk', when: 'go', duration: 0 },
              { from: 'idle', to: 'run', when: 'go', duration: 0, priority: 1 },
              { from: 'walk', to: 'idle', when: '!go', duration: 0 },
              { from: 'run', to: 'idle', when: '!go', duration: 0 },
            ],
          },
        ],
      })
    );
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('idle');
    setAnimationFact(entityId, 'go', true);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('run');
    expect(base().lastRow).toBe(1);
  });

  test('a crossfade over its duration; a second one mid-fade stacks', async () => {
    await attach(LOCOMOTION);
    run(1);
    setAnimationFact(entityId, 'speed', 1);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('move');
    expectWeights([1, 0]);
    run(1);
    expectWeights([0.75, 0.25]);
    setAnimationFact(entityId, 'jump', true);
    run(1);
    // move's fade goes on, then the jump goes on top at 0 (its fade starts next frame)
    expectWeights([0.5, 0.5, 0]);
    run(1);
    // idle and move fall by the same share
    expectWeights([0.25, 0.25, 0.5]);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('jump');
    expect(weights()).toEqual([1]);
  });

  test('an any-state row never re-enters its own AnimState', async () => {
    await attach(LOCOMOTION);
    run(1);
    setAnimationFact(entityId, 'jump', true);
    run(3);
    const phase = base().activePhases[0];
    expect(phase).toBeCloseTo(0.5);
    setAnimationFact(entityId, 'jump', true);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('jump');
    expect(base().activePhases[0]).toBeCloseTo(0.75);
  });

  test('minTimeInState and exitPhase hold a row', async () => {
    await attach(LOCOMOTION);
    setAnimationFact(entityId, 'speed', 1);
    run(1);
    setAnimationFact(entityId, 'speed', 0);
    run(1);
    // 0.25 s in move: held
    expect(getAnimState(entityId, 'base')).toBe('move');
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('idle');

    setAnimationFact(entityId, 'jump', true);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('jump');
    // The jump's phase reaches 1 at 1 s: back to idle then, at once
    run(3);
    expect(getAnimState(entityId, 'base')).toBe('jump');
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('idle');
    expect(weights()).toEqual([1]);
  });

  test('a trigger is read for one evaluation, then cleared', async () => {
    await attach(LOCOMOTION);
    run(1);
    expect(data.graph!.values[1]).toBe(0);
    setAnimationFact(entityId, 'jump', true);
    expect(data.graph!.values[1]).toBe(1);
    run(1);
    expect(data.graph!.values[1]).toBe(0);
    expect(getAnimState(entityId, 'base')).toBe('jump');
  });

  test("a 1D blend space's weights from its Fact; its clips share the phase", async () => {
    await attach(LOCOMOTION);
    setAnimationFact(entityId, 'speed', 2);
    run(1);
    const [walk, runClip] = base().playbacks[1];
    expect([...base().pointWeights[1]]).toEqual([0.5, 0.5]);
    run(1);
    // The phase at 0.5 / 1 s + 0.5 / 0.5 s = 1.5 a second
    expect(base().activePhases[0]).toBeCloseTo(0.375);
    expect(walk.values[PLAYBACK.TIME]).toBeCloseTo(0.375);
    expect(runClip.values[PLAYBACK.TIME]).toBeCloseTo(0.1875);
    // Both at 33.75°: the blend's legs together
    expect(angle(LEG)).toBeCloseTo(33.75, 3);
    setAnimationFact(entityId, 'speed', 3);
    run(1);
    expect([...base().pointWeights[1]]).toEqual([0, 1]);
  });

  test("Vars: an AnimState's onEnter sets them, a TIMER counts", async () => {
    await attach(
      defineAnimGraph({
        facts: { jump: { type: 'TRIGGER' } },
        vars: { inAir: { type: 'TIMER' }, hasJumped: { type: 'BOOL' } },
        layers: [
          {
            name: 'base',
            entry: 'idle',
            states: [
              { name: 'idle', motion: { slot: 'idle' } },
              {
                name: 'jump',
                motion: { slot: 'jump' },
                onEnter: { inAir: 0, hasJumped: true },
              },
            ],
            transitions: [
              { from: 'idle', to: 'jump', when: 'jump', duration: 0 },
              { from: 'jump', to: 'idle', when: 'inAir > 0.6 && hasJumped', duration: 0 },
            ],
          },
        ],
      })
    );
    run(4);
    setAnimationFact(entityId, 'jump', true);
    run(1);
    const { values, graph } = data.graph!;
    expect(values[graph.valueSlots.get('inAir')!]).toBe(0);
    expect(values[graph.valueSlots.get('hasJumped')!]).toBe(1);
    run(2);
    expect(getAnimState(entityId, 'base')).toBe('jump');
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('idle');
  });
});

describe('INERTIALIZE and FROZEN switches', () => {
  /** idle (the leg at -10°) and walk (the leg 0-90° in 1 s), switched on `go` */
  const switching = (kind: AnimTransitionKind, duration: number) =>
    defineAnimGraph({
      facts: { go: { type: 'BOOL' }, fast: { type: 'BOOL' } },
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' } },
            { name: 'walk', motion: { slot: 'walk' } },
            { name: 'run', motion: { slot: 'run' } },
          ],
          transitions: [
            { from: 'idle', to: 'walk', when: 'go', duration, kind },
            { from: 'walk', to: 'run', when: 'fast', duration: 0.5 },
          ],
        },
      ],
    });

  test('INERTIALIZE: the target alone at once, the old pose decayed off it over the duration', async () => {
    await attach(switching('INERTIALIZE', 0.5));
    run(1);
    expect(angle(LEG)).toBeCloseTo(-10, 3);
    setAnimationFact(entityId, 'go', true);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('walk');
    expect(weights()).toEqual([1]);
    // walk at phase 0 (0°) under half the -10° offset (the quintic half way at half the time)
    expect(angle(LEG)).toBeCloseTo(-5, 3);
    run(1);
    // The offset gone: walk alone, 0.25 s in
    expect(angle(LEG)).toBeCloseTo(22.5, 3);
  });

  test('FROZEN: the last pose held still and faded out over the target', async () => {
    await attach(switching('FROZEN', 1));
    run(1);
    setAnimationFact(entityId, 'go', true);
    run(1);
    expect(weights()).toEqual([1]);
    // 0.75 of the held -10° over walk's 0°
    expect(angle(LEG)).toBeCloseTo(-7.5, 1);
    run(1);
    // Half of it over walk's 22.5°
    expect(angle(LEG)).toBeCloseTo(6.25, 1);
    run(2);
    expect(angle(LEG)).toBeCloseTo(67.5, 3);
  });

  test('a crossfade mid-inertialization: the offset decays on over the blend', async () => {
    await attach(switching('INERTIALIZE', 1));
    run(1);
    setAnimationFact(entityId, 'go', true);
    run(1);
    setAnimationFact(entityId, 'fast', true);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('run');
    expect(weights()).toEqual([1, 0]);
    // walk alone (run at 0) at 0.25 s, the offset at 0.5 s of its 1 s
    expect(angle(LEG)).toBeCloseTo(22.5 - 5, 2);
    run(3);
    expect(isInertializing(data.graph!.layers[0].inertia)).toBe(false);
  });

  test("a layer's switch leaves the bones out of its mask alone", async () => {
    await attach(
      defineAnimGraph({
        facts: { waving: { type: 'BOOL' } },
        masks: { upperBody: [{ bone: 'spine', weight: 1 }] },
        layers: [
          { name: 'base', entry: 'walk', states: [{ name: 'walk', motion: { slot: 'walk' } }] },
          {
            name: 'upper',
            mask: 'upperBody',
            entry: 'wave',
            states: [
              { name: 'wave', motion: { slot: 'wave' } },
              { name: 'rest', motion: { slot: 'lean' } },
            ],
            transitions: [
              { from: 'wave', to: 'rest', when: '!waving', duration: 0.5, kind: 'INERTIALIZE' },
            ],
          },
        ],
      })
    );
    setAnimationFact(entityId, 'waving', true);
    run(1);
    setAnimationFact(entityId, 'waving', false);
    run(1);
    // The arm half way from its 45° to the rest pose; the leg walks on, untouched
    expect(angle(ARM)).toBeCloseTo(22.5, 3);
    expect(angle(LEG)).toBeCloseTo(22.5, 3);
  });
});

describe('the layers', () => {
  const UPPER = defineAnimGraph({
    facts: { waving: { type: 'BOOL' }, leaning: { type: 'NUMBER' } },
    masks: { upperBody: [{ bone: 'spine', weight: 1 }] },
    layers: [
      {
        name: 'base',
        entry: 'walk',
        states: [{ name: 'walk', motion: { slot: 'walk' } }],
      },
      {
        name: 'upper',
        mask: 'upperBody',
        weight: 'waving',
        entry: 'wave',
        states: [{ name: 'wave', motion: { slot: 'wave' } }],
      },
      {
        name: 'lean',
        blend: 'ADDITIVE',
        weight: 'leaning',
        entry: 'lean',
        states: [{ name: 'lean', motion: { slot: 'lean' } }],
      },
    ],
  });

  test('an upper-body layer through its mask, by its weight', async () => {
    await attach(UPPER);
    run(2);
    expect(angle(ARM)).toBeCloseTo(0, 4);
    expect(angle(LEG)).toBeCloseTo(22.5, 3);
    setAnimationFact(entityId, 'waving', true);
    run(1);
    const arm = new THREE.Quaternion().fromArray(data.pose, ARM * 10 + 3);
    expect(arm.angleTo(new THREE.Quaternion(...turn(45)))).toBeLessThan(1e-3);
    // The legs walk on under it
    expect(angle(LEG)).toBeCloseTo(45, 3);
  });

  test("an eased weight: sampled on the way down until it's 0, put at its value by a settle", async () => {
    const [baseLayer, upper, lean] = UPPER.layers;
    await attach({ ...UPPER, layers: [baseLayer, { ...upper, weightBlendTime: 1 }, lean] });
    const layerWeight = () => data.graph!.layers[1].values[LAYER_VALUE.WEIGHT];
    run(1);
    expect(layerWeight()).toBe(0);
    setAnimationFact(entityId, 'waving', true);
    run(1);
    expect(layerWeight()).toBeCloseTo(0.25, 12);
    expect(angle(ARM)).toBeGreaterThan(5);
    expect(angle(ARM)).toBeLessThan(20);
    run(3);
    expect(layerWeight()).toBe(1);
    expect(angle(ARM)).toBeCloseTo(45, 3);
    setAnimationFact(entityId, 'waving', false);
    run(3);
    expect(layerWeight()).toBeCloseTo(0.25, 12);
    expect(angle(ARM)).toBeGreaterThan(5);
    run(1);
    expect(layerWeight()).toBe(0);
    expect(angle(ARM)).toBeCloseTo(0, 4);
    // Paused, it waits
    setAnimationFact(entityId, 'waving', true);
    run(2, 0);
    expect(layerWeight()).toBe(0);
    // Hidden and shown again, it settles at its value at once
    root.visible = false;
    run(1);
    root.visible = true;
    run(1);
    expect(layerWeight()).toBe(1);
    expect(angle(ARM)).toBeCloseTo(45, 3);
  });

  test('an additive layer adds its difference from the rest pose', async () => {
    await attach(UPPER);
    setAnimationFact(entityId, 'leaning', 0.5);
    run(1);
    const spine = new THREE.Quaternion().fromArray(data.pose, SPINE * 10 + 3);
    expect(spine.angleTo(new THREE.Quaternion(...turn(10)))).toBeLessThan(1e-3);
  });
});

describe('the graph and its instance', () => {
  test('hidden, it skips; shown again, it settles to the current Facts', async () => {
    await attach(LOCOMOTION);
    run(1);
    root.visible = false;
    setAnimationFact(entityId, 'speed', 2);
    const pose = data.pose.slice();
    run(2);
    expect(getAnimState(entityId, 'base')).toBe('idle');
    expect(data.pose).toEqual(pose);
    root.visible = true;
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('move');
    expect(weights()).toEqual([1]);
  });

  test("the clip player's calls are refused while a graph drives it, and work again after", async () => {
    playClip(entityId, 'walk');
    await attach(LOCOMOTION);
    expect(data.player.playbacks).toEqual([]);
    expect(playClip(entityId, 'walk')).toBe(false);
    expect(warn).toHaveBeenLastCalledWith(
      `playClip: entity ${entityId} plays an animation graph (clearAnimationGraph hands it back to the clip player).`
    );
    expect(clearAnimationGraph(entityId)).toBe(true);
    expect(playClip(entityId, 'walk')).toBe(true);
    expect(clearAnimationGraph(entityId)).toBe(false);
  });

  test('a later call wins; a deleted entity resolves false', async () => {
    const first = setAnimationGraphAsync(entityId, LOCOMOTION, { clips: GRAPH_TEST_CLIPS });
    const second = setAnimationGraphAsync(entityId, LOCOMOTION, { clips: GRAPH_TEST_CLIPS });
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    const third = setAnimationGraphAsync(entityId, LOCOMOTION, { clips: GRAPH_TEST_CLIPS });
    clearAnimationGraph(entityId);
    expect(await third).toBe(false);
    expect(data.graph).toBeNull();
  });

  test('refused: a missing slot or clip, a graph with problems, a simulated prop', async () => {
    expect(await setAnimationGraphAsync(entityId, LOCOMOTION, { clips: { idle: 'idle' } })).toBe(
      false
    );
    expect(warn.mock.calls.at(-1)![0]).toBe(
      `setAnimationGraphAsync: entity ${entityId}: no clip for the slot(s) walk, run, jump`
    );
    expect(
      await setAnimationGraphAsync(entityId, LOCOMOTION, {
        clips: { ...GRAPH_TEST_CLIPS, run: 'sprint' },
      })
    ).toBe(false);
    expect(warn.mock.calls.at(-1)![0]).toContain('no clip "sprint"');
    const broken: AnimGraphDef = {
      ...LOCOMOTION,
      layers: [{ ...LOCOMOTION.layers[0], entry: 'x' }],
    };
    expect(await setAnimationGraphAsync(entityId, broken, { clips: GRAPH_TEST_CLIPS })).toBe(false);
    expect(warn.mock.calls.at(-1)![0]).toContain("layers[0].entry: no AnimState 'x'");
    expect(data.graph ?? null).toBeNull();
    data.isSimulated = true;
    expect(await setAnimationGraphAsync(entityId, LOCOMOTION, { clips: GRAPH_TEST_CLIPS })).toBe(
      false
    );
  });

  test('setAnimationFact checks the name and the type, warning once', async () => {
    expect(setAnimationFact(entityId, 'speed', 1)).toBe(false);
    await attach(LOCOMOTION);
    warn.mockClear();
    expect(setAnimationFact(entityId, 'sped', 1)).toBe(false);
    expect(setAnimationFact(entityId, 'sped', 1)).toBe(false);
    expect(setAnimationFact(entityId, 'speed', true)).toBe(false);
    expect(setAnimationFact(entityId, 'jump', 1)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(3);
  });

  test("a character's state fills the Facts its source names", async () => {
    const state = { relVelocity: { x: 0, y: 0, z: 0 }, charRotation: 0 };
    const character = {
      id: 'hero',
      controller: { kind: 'DYNAMIC_CHARACTER', tick: () => {}, state },
    } as unknown as CharacterObject;
    expect(
      await setAnimationGraphAsync(entityId, LOCOMOTION, { clips: GRAPH_TEST_CLIPS, character })
    ).toBe(true);
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('idle');
    state.relVelocity.x = 2;
    run(1);
    expect(getAnimState(entityId, 'base')).toBe('move');
    expect([...base().pointWeights[1]]).toEqual([0.5, 0.5]);
  });

  test("the graph's clips tell their notifies and loops, as the player's", async () => {
    const notifies: string[] = [];
    const events: AnimationClipEvent[] = [];
    registerClipNotifies({ importId: 'character', name: 'walk' }, [{ name: 'step', time: 0.6 }]);
    const offNotify = onAnimationNotify((event) => notifies.push(`${event.clip}:${event.notify}`));
    const offEvent = onAnimationClipEvent((event) => events.push({ ...event }));
    await attach(LOCOMOTION);
    setAnimationFact(entityId, 'speed', 1);
    run(1);
    run(2);
    expect(notifies).toEqual([]);
    run(1);
    expect(notifies).toEqual(['walk:step']);
    expect(events).toEqual([]);
    run(1);
    // `run` at weight 0 in the blend: no event
    expect(events.map(({ type, clip }) => `${type} ${clip}`)).toEqual(['LOOP walk']);
    offNotify();
    offEvent();
    unregisterClipNotifies({ importId: 'character', name: 'walk' });
  });
});

describe('the speed match and the notifies of a blend', () => {
  /** One AnimState playing `slot`, its playback matched to the Fact `speed` */
  const matched = (slot: string, clamp?: [number, number]) =>
    defineAnimGraph({
      facts: { speed: { type: 'NUMBER' } },
      layers: [
        {
          name: 'base',
          entry: 'go',
          states: [{ name: 'go', motion: { slot }, match: { speed: 'speed', clamp } }],
        },
      ],
    });

  /** The base layer's phase after a settle and one frame of 0.25 s at `speed` */
  const phaseAt = (speed: number) => {
    setAnimationFact(entityId, 'speed', speed);
    data.graph!.needsSettle = true;
    run(2);
    return base().activePhases[0];
  };

  test('plays its clips at the rate that moves them at the speed, clamped; the rest is stride', async () => {
    // `stride` moves its root 2 m in 1 s
    await attach(matched('stride'));
    expect(phaseAt(2)).toBeCloseTo(0.25);
    expect(base().strideRatios[0]).toBeCloseTo(1);
    expect(phaseAt(2.2)).toBeCloseTo(0.25 * 1.1);
    // 1.5 wanted: the clamp's 1.25, the rest a longer stride
    expect(phaseAt(3)).toBeCloseTo(0.25 * 1.25);
    expect(base().stateRates[0]).toBeCloseTo(1.25);
    expect(base().strideRatios[0]).toBeCloseTo(1.2);
    // 0.5 wanted: the clamp's 0.8
    expect(phaseAt(1)).toBeCloseTo(0.25 * 0.8);
    expect(base().strideRatios[0]).toBeCloseTo(0.625);
    // A visual shown at half size: its clips move at half the speed
    data.graph!.visualScale = 0.5;
    expect(phaseAt(1)).toBeCloseTo(0.25);
  });

  test("a clamp of its own, and clips that don't move play at their rate", async () => {
    await attach(matched('stride', [0.5, 3]));
    expect(phaseAt(6)).toBeCloseTo(0.25 * 3);
    await attach(matched('walk'));
    expect(phaseAt(6)).toBeCloseTo(0.25);
    expect(base().strideRatios[0]).toBe(1);
  });

  test("a blend tells its heaviest clip's notifies at the AnimState's share", async () => {
    const told: string[] = [];
    // At their clips' phase 0.6 (walk 1 s, run 0.5 s), each over any weight
    registerClipNotifies({ importId: 'character', name: 'walk' }, [
      { name: 'walkStep', time: 0.6 },
    ]);
    registerClipNotifies({ importId: 'character', name: 'run' }, [{ name: 'runStep', time: 0.3 }]);
    const off = onAnimationNotify(({ notify, weight }) => told.push(`${notify} ${weight}`));
    await attach(LOCOMOTION);
    // 0.7 walk, 0.3 run
    setAnimationFact(entityId, 'speed', 1.6);
    run(4);
    expect(told).toEqual(['walkStep 1']);
    // 0.2 walk, 0.8 run: 2.2 cycles in 1 s, two of its steps
    setAnimationFact(entityId, 'speed', 2.6);
    run(4);
    expect(told).toEqual(['walkStep 1', 'runStep 1', 'runStep 1']);
    off();
    unregisterClipNotifies({ importId: 'character', name: 'walk' });
    unregisterClipNotifies({ importId: 'character', name: 'run' });
  });
});

// p385 L23, L24
describe('a start phase and a speed expression', () => {
  /** `takeOff` plays `jump` (the spine 0-60° over 1 s) from its middle, at a speed from `rate`;
   * the trigger `go` enters it from idle, and again from itself */
  const TAKE_OFF = defineAnimGraph({
    facts: { go: { type: 'TRIGGER' }, rate: { type: 'NUMBER', default: 1 } },
    layers: [
      {
        name: 'base',
        entry: 'idle',
        states: [
          { name: 'idle', motion: { slot: 'idle' } },
          {
            name: 'takeOff',
            motion: { slot: 'jump' },
            loop: 'ONCE',
            startPhase: 0.5,
            speed: 'clamp(rate * 2, 0, 1)',
          },
        ],
        transitions: [
          { from: 'idle', to: 'takeOff', when: 'go', duration: 0 },
          { from: 'takeOff', to: 'takeOff', when: 'go', duration: 0 },
        ],
      },
    ],
  });

  test('enters at its start phase, a seek: the notifies before it untold, those after it told', async () => {
    const told: string[] = [];
    registerClipNotifies({ importId: 'character', name: 'jump' }, [
      { name: 'crouch', time: 0.25 },
      { name: 'leave', time: 0.7 },
    ]);
    const off = onAnimationNotify((event) => told.push(event.notify));
    await attach(TAKE_OFF);
    run(1);
    setAnimationFact(entityId, 'go', true);
    run(1, 0.1);
    // Entered after the advance: shown at its start phase
    expect(getAnimState(entityId, 'base')).toBe('takeOff');
    expect(base().activePhases[0]).toBe(0.5);
    expect(angle(SPINE)).toBeCloseTo(30, 4);
    run(1, 0.25);
    expect(base().activePhases[0]).toBeCloseTo(0.75, 9);
    expect(told).toEqual(['leave']);
    // Entered again from itself: from its start phase, not 0
    setAnimationFact(entityId, 'go', true);
    run(1, 0.1);
    expect(base().activePhases[0]).toBe(0.5);
    expect(angle(SPINE)).toBeCloseTo(30, 4);
    expect(told).toEqual(['leave']);
    off();
    unregisterClipNotifies({ importId: 'character', name: 'jump' });
  });

  test("an expression's value is worked out each frame from the Facts", async () => {
    await attach(TAKE_OFF);
    run(1);
    setAnimationFact(entityId, 'go', true);
    run(1, 0.1);
    // rate 1: clamped to 1
    run(1, 0.2);
    expect(base().activePhases[0]).toBeCloseTo(0.7, 9);
    // rate 0.25: half speed from this frame on
    setAnimationFact(entityId, 'rate', 0.25);
    run(1, 0.2);
    expect(base().activePhases[0]).toBeCloseTo(0.8, 9);
    const graph = data.graph!.graph;
    const slot = graph.expressions[0].slot;
    expect(data.graph!.values[slot]).toBe(0.5);
  });
});

// p385 L30
describe('a phase match', () => {
  /** `enter` plays `jump` (the spine 0-60° over 1 s) at the phase `blend` gives, entered from idle
   * once it's over 0; its `speed` plays no part */
  const ENTER = defineAnimGraph({
    facts: { blend: { type: 'NUMBER', default: 0 } },
    layers: [
      {
        name: 'base',
        entry: 'idle',
        states: [
          { name: 'idle', motion: { slot: 'idle' } },
          {
            name: 'enter',
            motion: { slot: 'jump' },
            loop: 'ONCE',
            speed: 3,
            match: { phase: 'blend' },
          },
        ],
        transitions: [{ from: 'idle', to: 'enter', when: 'blend > 0', duration: 0 }],
      },
    ],
  });

  test('its phase is the value, forward and back; only a forward move tells its notifies', async () => {
    const told: string[] = [];
    registerClipNotifies({ importId: 'character', name: 'jump' }, [
      { name: 'crouch', time: 0.25 },
      { name: 'mid', time: 0.5 },
    ]);
    const off = onAnimationNotify((event) => told.push(event.notify));
    await attach(ENTER);
    run(1);
    // Entered at the value: a seek, the notify before it untold
    setAnimationFact(entityId, 'blend', 0.3);
    run(1, 0.1);
    expect(getAnimState(entityId, 'base')).toBe('enter');
    expect(base().activePhases[0]).toBeCloseTo(0.3, 9);
    expect(angle(SPINE)).toBeCloseTo(18, 4);
    // The value held: the time doesn't move it, whatever the speed
    run(2, 0.25);
    expect(base().activePhases[0]).toBeCloseTo(0.3, 9);
    expect(told).toEqual([]);
    setAnimationFact(entityId, 'blend', 0.6);
    run(1, 0.1);
    expect(angle(SPINE)).toBeCloseTo(36, 4);
    expect(told).toEqual(['mid']);
    // Back: nothing told
    setAnimationFact(entityId, 'blend', 0.2);
    run(1, 0.1);
    expect(base().activePhases[0]).toBeCloseTo(0.2, 9);
    expect(angle(SPINE)).toBeCloseTo(12, 4);
    expect(told).toEqual(['mid']);
    // Forward again past both, and clamped at the end
    setAnimationFact(entityId, 'blend', 1.5);
    run(1, 0.1);
    expect(base().activePhases[0]).toBe(1);
    expect(angle(SPINE)).toBeCloseTo(60, 4);
    expect(told).toEqual(['mid', 'crouch', 'mid']);
    off();
    unregisterClipNotifies({ importId: 'character', name: 'jump' });
  });
});
