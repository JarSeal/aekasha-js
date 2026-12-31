import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { viewBoneMatrices } from './AnimationEvaluate';
import type { TransferableAnimation } from './AnimationGLTF';
import { createAnimationPlayer, playClip } from './AnimationPlayer';
import { animationRuntime } from './AnimationRuntime';
import {
  acquireAnimationStats,
  ANIMATION_COUNT,
  animationFrameCounts,
  readAnimationStats,
  releaseAnimationStats,
} from './AnimationStats';
import { animationSystem, setAnimationRuntime, trackAnimationInstance } from './AnimationSystem';
import type { AnimationData } from './AnimationTypes';
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, writeClipBuffer } from './ClipFormat';

// The clock the systems time by: 1 ms a read, so a frame's evaluation reads 1 ms
const clock = vi.hoisted(() => ({ now: 0 }));
vi.mock(import('../../utils/StatsClock'), () => ({ readStatsClock: () => (clock.now += 1) }));

/** One bone, `spin`: its 1 s turns it about y */
const RIG_ANIMATION: TransferableAnimation = {
  rig: {
    names: ['bone'],
    nodeIndices: Int32Array.of(0),
    parents: Int16Array.of(-1),
    restTRS: Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1, 1),
    morphOffsets: Uint16Array.of(0, 0),
    restWeights: new Float32Array(0),
  },
  skins: [],
  primitiveNodes: new Int16Array(0),
  primitiveAnchors: new Int16Array(0),
  clips: [
    {
      name: 'spin',
      buffer: writeClipBuffer([
        {
          target: 0,
          path: CLIP_TRACK_PATH.ROTATION,
          interpolation: CLIP_INTERPOLATION.LINEAR,
          times: Float32Array.of(0, 1),
          values: Float32Array.of(0, 0, 0, 1, 0, 1, 0, 0),
        },
      ]),
    },
  ],
  warnings: [],
};

const world = new ECSWorld({ id: 'animationStats', maxEntities: 8 });

const createInstance = () => {
  const id = world.createEntity();
  const { rig } = RIG_ANIMATION;
  const bones = [new THREE.Bone()];
  const frameRoot = new THREE.Group();
  const instance: AnimationData = {
    importId: 'rig',
    root: frameRoot,
    rig,
    bones,
    skeletons: [new THREE.Skeleton(bones)],
    meshEntityIds: [],
    skinFrame: frameRoot,
    pose: rig.restTRS.slice(),
    worldMatrices: new Float32Array(16),
    matricesVersion: 0,
    frameAdvance: new Float64Array(1),
    morphWeights: new Float32Array(0),
    morphMeshes: [],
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
  world.addComponent(id, ComponentType.ANIMATION, instance);
  trackAnimationInstance(id, world);
  return id;
};

beforeEach(() => {
  setAnimationRuntime({
    ...animationRuntime,
    findClip: (importId, name) => {
      const clip = RIG_ANIMATION.clips.find((candidate) => candidate.name === name);
      return importId === 'rig' && clip ? { animation: RIG_ANIMATION, clip } : null;
    },
  });
});

afterEach(releaseAnimationStats);

test('the figures count the posed and idle instances and the evaluation’s time while held', () => {
  const playing = createInstance();
  createInstance();
  playClip(playing, 'spin', { world });

  // Unheld: nothing measured, the frame's counts still zeroed
  animationSystem(world, 1 / 60);
  expect(readAnimationStats()).toBeNull();
  expect([...animationFrameCounts]).toEqual([0, 0, 0, 0, 0]);

  acquireAnimationStats();
  for (let frame = 0; frame < 3; frame++) {
    // A simulated instance's sub-step, counted before the frame's system folds it
    if (frame === 0) animationFrameCounts[ANIMATION_COUNT.STEPS] += 2;
    animationSystem(world, 1 / 60);
  }
  expect(readAnimationStats()).toEqual({
    frames: 3,
    instances: 2,
    posed: 1,
    idle: 1,
    steps: 2 / 3,
    held: 0,
    advanced: 0,
    frameMs: 1,
    stepMs: 0,
  });
  // The read starts the sums again
  expect(readAnimationStats()).toBeNull();
  animationSystem(world, 1 / 60);
  expect(readAnimationStats()).toMatchObject({ frames: 1, posed: 1, idle: 1, steps: 0 });

  // The last release stops the measuring; a new hold starts from zero
  releaseAnimationStats();
  animationSystem(world, 1 / 60);
  expect(readAnimationStats()).toBeNull();
});
