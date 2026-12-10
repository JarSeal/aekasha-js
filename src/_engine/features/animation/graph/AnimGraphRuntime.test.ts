import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { viewBoneMatrices } from '../AnimationEvaluate';
import type { TransferableAnimation } from '../AnimationGLTF';
import {
  onAnimationNotify,
  registerClipNotifies,
  unregisterClipNotifies,
} from '../AnimationNotifies';
import {
  createAnimationPlayer,
  onAnimationClipEvent,
  PLAYBACK,
  playClip,
} from '../AnimationPlayer';
import { animationRuntime } from '../AnimationRuntime';
import {
  animationSystem,
  getAnimationInstances,
  setAnimationRuntime,
  trackAnimationInstance,
} from '../AnimationSystem';
import type { AnimationClipEvent, AnimationData } from '../AnimationTypes';
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, writeClipBuffer } from '../ClipFormat';
import {
  clearAnimationGraph,
  defineAnimGraph,
  getAnimState,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import type { CharacterObject } from '../../character/CharacterTypes';
import type { AnimGraphDef } from './AnimGraphTypes';

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const turn = (degrees: number, axis: [number, number, number] = [0, 0, 1]) =>
  new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(...axis), (degrees * Math.PI) / 180)
    .toArray();

/** A clip turning one bone about z from `from` to `to` degrees over `duration` seconds */
const turning = (name: string, bone: number, from: number, to: number, duration = 1) => ({
  name,
  buffer: writeClipBuffer([
    {
      target: bone,
      path: CLIP_TRACK_PATH.ROTATION,
      interpolation: CLIP_INTERPOLATION.LINEAR,
      times: Float32Array.of(0, duration),
      values: Float32Array.of(...turn(from), ...turn(to)),
    },
  ]),
});

const [SPINE, ARM, LEG] = [1, 2, 3];

/** root → spine → arm, and a leg off the root. Each clip turns one bone, so the pose tells which
 * clip played and where: `walk` the leg 0-90° in 1 s, `run` in 0.5 s, `idle` the leg -10° held,
 * `jump` the spine 0-60° once in 1 s, `wave` the arm 45° held, `lean` the spine 20° held */
const CHARACTER: TransferableAnimation = {
  rig: {
    names: ['root', 'spine', 'arm', 'leg'],
    nodeIndices: Int32Array.of(1, 2, 3, 4),
    parents: Int16Array.of(-1, 0, 1, 0),
    restTRS: Float32Array.of(
      ...[0, 1, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, 0.3, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0.2, 0.2, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0.1, -0.5, 0, 0, 0, 0, 1, 1, 1, 1]
    ),
    morphOffsets: new Uint16Array(5),
    restWeights: new Float32Array(0),
  },
  skins: [],
  primitiveNodes: new Int16Array(0),
  primitiveAnchors: new Int16Array(0),
  clips: [
    turning('idle', LEG, -10, -10),
    turning('walk', LEG, 0, 90),
    turning('run', LEG, 0, 90, 0.5),
    turning('jump', SPINE, 0, 60),
    turning('wave', ARM, 45, 45),
    turning('lean', SPINE, 20, 20),
  ],
  warnings: [],
};

const CLIPS = { idle: 'idle', walk: 'walk', run: 'run', jump: 'jump', wave: 'wave', lean: 'lean' };

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

const createInstance = () => {
  const id = world.createEntity();
  root = new THREE.Group();
  const { rig } = CHARACTER;
  const bones = rig.names.map(() => new THREE.Bone());
  const instance: AnimationData = {
    importId: 'character',
    root,
    rig,
    bones,
    skeletons: [new THREE.Skeleton(bones)],
    meshEntityIds: [],
    pose: rig.restTRS.slice(),
    worldMatrices: new Float32Array(64),
    morphWeights: new Float32Array(0),
    morphMeshes: [],
    pieces: [],
    hasWorldPieces: false,
    rootMatrix: new Float32Array(16),
    isSimulated: false,
    stepHistory: null,
    rootStepPose: new Float64Array(7),
    player: createAnimationPlayer(),
  };
  viewBoneMatrices(bones, instance.worldMatrices);
  world.addComponent(id, ComponentType.OBJECT3D, { value: root, _lastVersion: 0 });
  world.addComponent(id, ComponentType.ANIMATION, instance);
  trackAnimationInstance(id, world);
  return { id, instance };
};

beforeEach(() => {
  setAnimationRuntime({
    ...animationRuntime,
    findClip: (importId, name) => {
      const clip = CHARACTER.clips.find((candidate) => candidate.name === name);
      return importId === 'character' && clip ? { animation: CHARACTER, clip } : null;
    },
  });
  ({ id: entityId, instance: data } = createInstance());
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

/** A bone's rotation angle in its pose, degrees, signed by its axis' z (the clips turn about z) */
const angle = (bone: number) => {
  const q = new THREE.Quaternion().fromArray(data.pose, bone * 10 + 3);
  const degrees = (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180) / Math.PI;
  return q.z * q.w < 0 ? -degrees : degrees;
};

const attach = async (graph: AnimGraphDef, clips: Record<string, string> = CLIPS) => {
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
    const first = setAnimationGraphAsync(entityId, LOCOMOTION, { clips: CLIPS });
    const second = setAnimationGraphAsync(entityId, LOCOMOTION, { clips: CLIPS });
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    const third = setAnimationGraphAsync(entityId, LOCOMOTION, { clips: CLIPS });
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
      await setAnimationGraphAsync(entityId, LOCOMOTION, { clips: { ...CLIPS, run: 'sprint' } })
    ).toBe(false);
    expect(warn.mock.calls.at(-1)![0]).toContain('no clip "sprint"');
    const broken: AnimGraphDef = {
      ...LOCOMOTION,
      layers: [{ ...LOCOMOTION.layers[0], entry: 'x' }],
    };
    expect(await setAnimationGraphAsync(entityId, broken, { clips: CLIPS })).toBe(false);
    expect(warn.mock.calls.at(-1)![0]).toContain("layers[0].entry: no AnimState 'x'");
    expect(data.graph ?? null).toBeNull();
    data.isSimulated = true;
    expect(await setAnimationGraphAsync(entityId, LOCOMOTION, { clips: CLIPS })).toBe(false);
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
    expect(await setAnimationGraphAsync(entityId, LOCOMOTION, { clips: CLIPS, character })).toBe(
      true
    );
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
