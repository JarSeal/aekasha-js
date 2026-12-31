import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { viewBoneMatrices } from './AnimationEvaluate';
import type { TransferableAnimation } from './AnimationGLTF';
import { animationRuntime } from './AnimationRuntime';
import { getEventChannel, onEvent } from '../../kernel/events/EventChannel';
import { getAppData, setAppData } from '../../kernel/scene/AppData';
import { setLoadingSceneId } from '../../kernel/scene/Scene';
import {
  getAnimationNotifyId,
  onAnimationNotify,
  registerClipNotifies,
  unregisterClipNotifies,
} from './AnimationNotifies';
import {
  createAnimationPlayer,
  crossFadeTo,
  getBoneIndex,
  getBoneWorldMatrix,
  getClipTime,
  isAnimationPaused,
  onAnimationClipEvent,
  pauseAnimation,
  playClip,
  resumeAnimation,
  setClipTime,
  setClipWeight,
  stopClip,
} from './AnimationPlayer';
import {
  animationSystem,
  getAnimationInstances,
  setAnimationRuntime,
  trackAnimationInstance,
} from './AnimationSystem';
import type { AnimationClipEvent, AnimationData } from './AnimationTypes';
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, writeClipBuffer } from './ClipFormat';

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const turn = (degrees: number, axis: [number, number, number] = [0, 0, 1]) =>
  new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(...axis), (degrees * Math.PI) / 180)
    .toArray();

const keys = Float32Array.of(0, 1);
const linear = CLIP_INTERPOLATION.LINEAR;

/** The character: `root` (a top bone, 1 m up), its `arm`, and `body`, its skinned mesh's node
 * with two morph targets (0.2 and 0 at rest). `walk` moves the root 2 m along x and turns the arm
 * 90° about z in its 1 s; `wave` holds the arm at 45° about x; `pulse` weighs the body's targets
 * up from 0 to 1 and 0.5. */
const CHARACTER: TransferableAnimation = {
  rig: {
    names: ['root', 'arm', 'body'],
    nodeIndices: Int32Array.of(1, 2, 3),
    parents: Int16Array.of(-1, 0, -1),
    restTRS: Float32Array.of(
      ...[0, 1, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0.5, 0, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, 0, 0, 0, 0, 0, 1, 1, 1, 1]
    ),
    morphOffsets: Uint16Array.of(0, 0, 0, 2),
    restWeights: Float32Array.of(0.2, 0),
  },
  skins: [],
  primitiveNodes: Int16Array.of(2),
  primitiveAnchors: Int16Array.of(2),
  clips: [
    {
      name: 'walk',
      buffer: writeClipBuffer([
        {
          target: 0,
          path: CLIP_TRACK_PATH.TRANSLATION,
          interpolation: linear,
          times: keys,
          values: Float32Array.of(0, 1, 0, 2, 1.2, 0),
        },
        {
          target: 1,
          path: CLIP_TRACK_PATH.ROTATION,
          interpolation: linear,
          times: keys,
          values: Float32Array.of(...turn(0), ...turn(90)),
        },
      ]),
    },
    {
      name: 'wave',
      buffer: writeClipBuffer([
        {
          target: 1,
          path: CLIP_TRACK_PATH.ROTATION,
          interpolation: linear,
          times: keys,
          values: Float32Array.of(...turn(45, [1, 0, 0]), ...turn(45, [1, 0, 0])),
        },
      ]),
    },
    {
      name: 'pulse',
      buffer: writeClipBuffer([
        {
          target: 2,
          path: CLIP_TRACK_PATH.WEIGHTS,
          interpolation: linear,
          times: keys,
          values: Float32Array.of(0, 0, 1, 0.5),
        },
      ]),
    },
  ],
  warnings: [],
};

/** A clip library: its own rig, the bones in another order and one the character lacks */
const LIBRARY: TransferableAnimation = {
  rig: {
    names: ['tail', 'arm', 'root'],
    nodeIndices: Int32Array.of(3, 2, 1),
    parents: Int16Array.of(-1, 2, -1),
    restTRS: new Float32Array(30),
    morphOffsets: new Uint16Array(4),
    restWeights: new Float32Array(0),
  },
  skins: [],
  primitiveNodes: new Int16Array(0),
  primitiveAnchors: new Int16Array(0),
  clips: [
    {
      name: 'reach',
      buffer: writeClipBuffer([
        {
          target: 1,
          path: CLIP_TRACK_PATH.ROTATION,
          interpolation: linear,
          times: keys,
          values: Float32Array.of(...turn(30), ...turn(30)),
        },
        {
          target: 0,
          path: CLIP_TRACK_PATH.SCALE,
          interpolation: linear,
          times: keys,
          values: Float32Array.of(1, 1, 1, 2, 2, 2),
        },
      ]),
    },
  ],
  warnings: [],
};

const IMPORTS: Record<string, TransferableAnimation> = { character: CHARACTER, library: LIBRARY };

// The default world: the player's functions are called without one
const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;
/** The body's skinned mesh, as far as the morph weights go */
let body: THREE.Mesh;

/** A skinned instance as the spawn makes one, without meshes */
const createInstance = () => {
  const id = world.createEntity();
  root = new THREE.Group();
  root.position.set(10, 0, 0);
  root.rotation.y = Math.PI / 2;
  const { rig } = CHARACTER;
  const bones = rig.names.map(() => new THREE.Bone());
  body = new THREE.Mesh();
  body.morphTargetInfluences = [0.2, 0];
  const instance: AnimationData = {
    importId: 'character',
    root,
    rig,
    bones,
    // A character: its clips play in place by default
    skeletons: [new THREE.Skeleton(bones)],
    meshEntityIds: [],
    skinFrame: root,
    pose: rig.restTRS.slice(),
    worldMatrices: new Float32Array(48),
    matricesVersion: 0,
    frameAdvance: new Float64Array(1),
    morphWeights: rig.restWeights.slice(),
    morphMeshes: [{ node: 2, mesh: body }],
    pieces: [],
    hasWorldPieces: false,
    rootMatrix: new Float32Array(16),
    isSimulated: false,
    stepHistory: null,
    rootStepPose: new Float64Array(7),
    restHeight: 0,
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
      const animation = IMPORTS[importId];
      const clip = animation?.clips.find((candidate) => candidate.name === name);
      return animation && clip ? { animation, clip } : null;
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

const translation = (bone: number) => Array.from(data.pose.subarray(bone * 10, bone * 10 + 3));
const rotation = (bone: number) => Array.from(data.pose.subarray(bone * 10 + 3, bone * 10 + 7));
const scale = (bone: number) => Array.from(data.pose.subarray(bone * 10 + 7, bone * 10 + 10));

const expectClose = (actual: number[], expected: number[], digits = 5) => {
  expect(actual.length).toBe(expected.length);
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], digits));
};

/** Records the clip events */
const listen = () => {
  const events: AnimationClipEvent[] = [];
  const off = onAnimationClipEvent((event) => events.push({ ...event }));
  return { events, off };
};

describe('the clip player', () => {
  test('plays a clip on the animation clock, in place by default: the root keeps x and z', () => {
    expect(playClip(entityId, 'walk')).toBe(true);
    run(1);
    expect(getClipTime(entityId, 'walk')).toBe(0.25);
    expectClose(translation(0), [0, 1.05, 0]);
    expectClose(rotation(1), turn(22.5));
    playClip(entityId, 'walk', { inPlace: false });
    run(1);
    expectClose(translation(0), [1, 1.1, 0]);
    // The bones' matrices follow the pose
    expect(data.bones[1].matrixWorld.elements[12]).toBeCloseTo(1.5, 5);
  });

  test('loops, telling each wrap', () => {
    const { events, off } = listen();
    playClip(entityId, 'walk');
    run(5);
    expect(getClipTime(entityId, 'walk')).toBeCloseTo(0.25, 9);
    expect(events).toEqual([{ type: 'LOOP', entityId, importId: 'character', clip: 'walk' }]);
    off();
  });

  test('ping-pongs, telling each turn, and plays in reverse', () => {
    const { events, off } = listen();
    playClip(entityId, 'walk', { loop: 'PING_PONG' });
    const times: number[] = [];
    for (let i = 0; i < 8; i++) {
      run(1);
      times.push(getClipTime(entityId, 'walk')!);
    }
    expectClose(times, [0.25, 0.5, 0.75, 1, 0.75, 0.5, 0.25, 0], 9);
    expect(events.map(({ type }) => type)).toEqual(['LOOP', 'LOOP']);
    playClip(entityId, 'walk', { loop: 'LOOP', speed: -1, from: 0.5 });
    run(1);
    expect(getClipTime(entityId, 'walk')).toBeCloseTo(0.25, 9);
    off();
  });

  test('plays once, holding its last pose, and in reverse from its end to its start', () => {
    const { events, off } = listen();
    playClip(entityId, 'walk', { loop: 'ONCE' });
    run(6);
    expect(getClipTime(entityId, 'walk')).toBe(1);
    expectClose(rotation(1), turn(90));
    expect(events.map(({ type }) => type)).toEqual(['END']);
    stopClip(entityId, 'walk');
    playClip(entityId, 'walk', { loop: 'ONCE', speed: -2 });
    expect(getClipTime(entityId, 'walk')).toBe(1);
    run(3);
    expect(getClipTime(entityId, 'walk')).toBe(0);
    expect(events.map(({ type }) => type)).toEqual(['END', 'END']);
    off();
  });

  test('crossfades: the clip fades in, the others out and are removed', () => {
    playClip(entityId, 'wave');
    crossFadeTo(entityId, 'walk', { duration: 1, from: 0 });
    run(2);
    // Half-way: the arm half the walk's (45° about z at 0.5 s) and half the wave's
    const expected = new THREE.Quaternion(...turn(45, [1, 0, 0]))
      .slerp(new THREE.Quaternion(...turn(45)), 0.5)
      .toArray();
    expectClose(rotation(1), expected, 4);
    run(2);
    expect(data.player.playbacks.map(({ clip }) => clip.name)).toEqual(['walk']);
    expect(getClipTime(entityId, 'wave')).toBeUndefined();
  });

  test('stops a clip at once (its bones back at rest) or after a fade', () => {
    playClip(entityId, 'wave');
    run(1);
    expectClose(rotation(1), turn(45, [1, 0, 0]));
    expect(stopClip(entityId, 'wave')).toBe(true);
    run(1);
    expectClose(rotation(1), [0, 0, 0, 1]);
    expect(stopClip(entityId, 'wave')).toBe(false);

    playClip(entityId, 'wave');
    stopClip(entityId, 'wave', { fadeOut: 0.5 });
    run(1);
    expect(data.player.playbacks[0].values[2]).toBeCloseTo(0.5, 9);
    run(1);
    expect(data.player.playbacks).toEqual([]);
  });

  test('weights: the pose is the weighted average, a weight set at once', () => {
    playClip(entityId, 'wave');
    playClip(entityId, 'walk', { weight: 3, from: 0.5 });
    setClipWeight(entityId, 'wave', 1);
    pauseAnimation(entityId);
    run(1);
    const expected = new THREE.Quaternion(...turn(45, [1, 0, 0]))
      .slerp(new THREE.Quaternion(...turn(45)), 0.75)
      .toArray();
    expectClose(rotation(1), expected, 2);
  });

  test('pauses: times stand still, a seek still shows; resumes', () => {
    playClip(entityId, 'walk');
    run(1);
    pauseAnimation(entityId);
    expect(isAnimationPaused(entityId)).toBe(true);
    run(2);
    expect(getClipTime(entityId, 'walk')).toBe(0.25);
    setClipTime(entityId, 'walk', 0.5);
    run(1);
    expectClose(rotation(1), turn(45));
    resumeAnimation(entityId);
    run(1);
    expect(getClipTime(entityId, 'walk')).toBe(0.75);
    // A LOOP clip's seek wraps
    setClipTime(entityId, 'walk', 2.25);
    expect(getClipTime(entityId, 'walk')).toBeCloseTo(0.25, 9);
  });

  test("plays another import's clip by bone name, warning once of the bones the rig lacks", () => {
    expect(playClip(entityId, { importId: 'library', name: 'reach' })).toBe(true);
    run(2);
    expectClose(rotation(1), turn(30));
    expectClose(scale(0), [1, 1, 1]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('tail');
  });

  test('refuses an entity without ANIMATION and a clip not found, with a warning', () => {
    expect(playClip(world.createEntity(), 'walk')).toBe(false);
    expect(playClip(entityId, 'run')).toBe(false);
    expect(playClip(entityId, { importId: 'library', name: 'walk' })).toBe(false);
    expect(warn).toHaveBeenCalledTimes(3);
    expect(setClipTime(entityId, 'walk', 0)).toBe(false);
  });

  test("gives a bone's world matrix: the root's × the bone's in the root's space", () => {
    playClip(entityId, 'walk', { inPlace: false, from: 0.5 });
    run(1, 0);
    expect(getBoneIndex(entityId, 'arm')).toBe(1);
    expect(getBoneIndex(entityId, 'leg')).toBe(-1);
    const out = new THREE.Matrix4();
    expect(getBoneWorldMatrix(entityId, 'arm', out)).toBe(out);
    root.updateMatrixWorld();
    const expected = root.matrixWorld.clone().multiply(data.bones[1].matrixWorld);
    expectClose(out.elements, expected.elements);
    // The arm 0.5 m along the root's x (turned to world -z), the root 1 m along its own x
    const position = new THREE.Vector3().setFromMatrixPosition(out);
    expectClose(position.toArray(), [10, 1.1, -1.5]);
    expect(getBoneWorldMatrix(entityId, 'leg', out)).toBeNull();
  });

  test('gives a bone where its skin draws it: a skinned mesh moved in the root moves it too', () => {
    playClip(entityId, 'walk', { inPlace: false, from: 0.5 });
    run(1, 0);
    // A character visual's offset: the skin down 0.9 m and a quarter turn in the root
    const skin = new THREE.SkinnedMesh();
    skin.position.set(0, -0.9, 0);
    skin.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    root.add(skin);
    const frame = data as { skinFrame: THREE.Object3D };
    frame.skinFrame = skin;
    try {
      const out = new THREE.Matrix4();
      expect(getBoneWorldMatrix(entityId, 'arm', out)).toBe(out);
      root.updateMatrixWorld();
      const expected = skin.matrixWorld.clone().multiply(data.bones[1].matrixWorld);
      expectClose(out.elements, expected.elements);
      // The arm 1.5 m along the root's x unmoved (world -z); the skin's quarter turn puts it on
      // the root's -z (world -x), 0.9 m lower
      const position = new THREE.Vector3().setFromMatrixPosition(out);
      expectClose(position.toArray(), [8.5, 0.2, 0]);
    } finally {
      frame.skinFrame = root;
      skin.removeFromParent();
    }
  });

  test("weighs a mesh's morph targets: its node's weights, blended, at rest when no clip does", () => {
    playClip(entityId, 'pulse');
    run(1);
    expectClose(body.morphTargetInfluences!, [0.25, 0.125]);
    playClip(entityId, 'walk');
    run(1);
    // Half the pulse's at 0.5 s, half the rest's
    expectClose(body.morphTargetInfluences!, [(0.5 + 0.2) / 2, 0.25 / 2]);
    stopClip(entityId, 'pulse');
    stopClip(entityId, 'walk');
    run(1);
    expectClose(body.morphTargetInfluences!, [0.2, 0]);
  });

  test('skips an instance with nothing to do: no clip playing, or paused unchanged', () => {
    data.pose[1] = 99;
    run(2);
    expect(data.pose[1]).toBe(99);
    playClip(entityId, 'walk');
    pauseAnimation(entityId);
    run(1);
    data.pose[1] = 99;
    run(1);
    expect(data.pose[1]).toBe(99);
  });
});

describe('the clip notifies', () => {
  const WALK = { importId: 'character', name: 'walk' };

  /** Records the notifies told: `name@time` */
  const listenNotifies = () => {
    const told: string[] = [];
    const off = onAnimationNotify(({ notify, time, entityId: id, clip }) => {
      expect(id).toBe(entityId);
      expect(clip).toBe('walk');
      told.push(`${notify}@${time}`);
    });
    return { told, off };
  };

  afterEach(() => unregisterClipNotifies(WALK));

  test('are told as the time passes them, across a loop, registered while it plays', () => {
    const { told, off } = listenNotifies();
    playClip(entityId, 'walk');
    registerClipNotifies(WALK, [
      { name: 'b', time: 0.6 },
      { name: 'a', time: 0.1 },
    ]);
    run(5);
    expect(told).toEqual(['a@0.1', 'b@0.6', 'a@0.1']);
    // A frame across the wrap
    told.length = 0;
    setClipTime(entityId, 'walk', 0.75);
    run(1, 0.5);
    expect(told).toEqual(['a@0.1']);
    off();
  });

  test('in reverse, on a ping-pong both ways, and a once clip once', () => {
    registerClipNotifies(WALK, [
      { name: 'a', time: 0.1 },
      { name: 'b', time: 0.6 },
    ]);
    const { told, off } = listenNotifies();
    playClip(entityId, 'walk', { speed: -1, from: 0.75 });
    run(3);
    expect(told).toEqual(['b@0.6', 'a@0.1']);

    told.length = 0;
    playClip(entityId, 'walk', { loop: 'PING_PONG', from: 0 });
    run(8);
    expect(told).toEqual(['a@0.1', 'b@0.6', 'b@0.6', 'a@0.1']);

    told.length = 0;
    playClip(entityId, 'walk', { loop: 'ONCE', from: 0 });
    run(8);
    expect(told).toEqual(['a@0.1', 'b@0.6']);
    off();
  });

  test("need the clip's weight over their minWeight; a seek passes none", () => {
    registerClipNotifies(WALK, [{ name: 'step', time: 0.1, minWeight: 0.5 }]);
    const { told, off } = listenNotifies();
    playClip(entityId, 'walk', { weight: 0.4 });
    run(1);
    expect(told).toEqual([]);
    setClipWeight(entityId, 'walk', 0.6);
    setClipTime(entityId, 'walk', 0.05);
    run(1);
    expect(told).toEqual(['step@0.1']);
    setClipTime(entityId, 'walk', 0.05);
    setClipTime(entityId, 'walk', 0.5);
    pauseAnimation(entityId);
    run(1);
    expect(told).toEqual(['step@0.1']);
    off();
  });

  test("carry the clip's weight, the name's id and the bone, to an entity's own listener", () => {
    registerClipNotifies(WALK, [
      { name: 'step', time: 0.1, bone: 'arm' },
      { name: 'tap', time: 0.6 },
      { name: 'swish', time: 0.7, bone: 'tail' },
    ]);
    const told: string[] = [];
    const channel = getEventChannel('animation.notify');
    const off = onEvent(
      channel,
      ({ notify, notifyId, weight, boneIndex }) => {
        expect(notifyId).toBe(getAnimationNotifyId(notify));
        told.push(`${notify} ${weight} ${boneIndex}`);
      },
      { entityId }
    );
    const offOther = onEvent(channel, () => told.push('other'), { entityId: entityId + 1 });
    playClip(entityId, 'walk', { weight: 0.8 });
    run(4);
    // The missing bone warned once, the notify told without it
    expect(told).toEqual(['step 0.8 1', 'tap 0.8 -1', 'swish 0.8 -1']);
    expect(warn.mock.calls.filter(([message]) => String(message).includes('"tail"'))).toHaveLength(
      1
    );
    expect(getAnimationNotifyId('step')).not.toBe(getAnimationNotifyId('tap'));
    // Registered again, the bones are resolved again
    registerClipNotifies(WALK, [{ name: 'step', time: 0.1, bone: 'root' }]);
    told.length = 0;
    run(4);
    expect(told).toEqual(['step 0.8 0']);
    off();
    offOther();
  });

  test("take a role from the import's rig in the scene's data on an instance without a graph", () => {
    registerClipNotifies(WALK, [{ name: 'step', time: 0.1, bone: 'LEFT_FOOT' }]);
    const told: string[] = [];
    const off = onEvent(getEventChannel('animation.notify'), ({ boneIndex }) =>
      told.push(`step ${boneIndex}`)
    );
    const previous = getAppData();
    setAppData({
      ...previous,
      json: {
        scenes: { a: { id: 'a', rigs: ['characterRig'] } },
        rigs: {
          characterRig: {
            id: 'characterRig',
            importedAsset: 'character',
            roles: { LEFT_FOOT: 'arm' },
          },
        },
      },
    });
    setLoadingSceneId('a');
    try {
      playClip(entityId, 'walk');
      run(4);
      expect(told).toEqual(['step 1']);
      expect(warn).not.toHaveBeenCalled();
      // Without the rig in the scene's data: told without its bone, warned
      registerClipNotifies(WALK, [{ name: 'step', time: 0.1, bone: 'RIGHT_FOOT' }]);
      told.length = 0;
      run(4);
      expect(told).toEqual(['step -1']);
      expect(String(warn.mock.calls.at(-1)![0])).toContain(
        `has no bone "RIGHT_FOOT" (nor a role of its graph or its import's rig naming one)`
      );
    } finally {
      setLoadingSceneId(null);
      setAppData(previous);
      off();
    }
  });

  test('stop with their unregistration and the listener removed', () => {
    registerClipNotifies(WALK, [{ name: 'a', time: 0.1 }]);
    const { told, off } = listenNotifies();
    playClip(entityId, 'walk');
    run(1);
    unregisterClipNotifies(WALK);
    run(4);
    expect(told).toEqual(['a@0.1']);
    registerClipNotifies(WALK, [{ name: 'a', time: 0.1 }]);
    off();
    run(4);
    expect(told).toEqual(['a@0.1']);
  });
});
