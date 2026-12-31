// The generated character the graph's runtime tests share (`AnimGraphRuntime.test.ts`,
// `ClipSets.test.ts`; p384 Phases 2-3): its rig and clips, an instance of it in a world, and the
// clip lookup the tests set as the animation runtime's; and a small humanoid with legs and a spine
// for the pose modifiers' (`PoseModifiers.test.ts`, p385 L12; with toes for a `FOOT_IK`'s casts,
// p402; with a head and arms for a `LIMB_CLAMP`, p402 Phase 3; with eyes for a `LOOK_AT`, p403), and
// a chain of five bones for the IK modifiers' (p401). Imported by tests only.
import * as THREE from 'three/webgpu';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { viewBoneMatrices } from '../AnimationEvaluate';
import type { TransferableAnimation } from '../AnimationGLTF';
import { createAnimationPlayer } from '../AnimationPlayer';
import { animationRuntime } from '../AnimationRuntime';
import { trackAnimationInstance, type AnimationRuntime } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import type { BoneRoleMap } from './AnimGraphTypes';
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, writeClipBuffer } from '../ClipFormat';

/**
 * A rotation of `degrees` about an axis (z by default), as a quaternion's x, y, z, w.
 * @internal
 */
export const turn = (degrees: number, axis: [number, number, number] = [0, 0, 1]) =>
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

/**
 * The test character's spine bone.
 * @internal
 */
export const SPINE = 1;
/**
 * The test character's arm bone, under the spine.
 * @internal
 */
export const ARM = 2;
/**
 * The test character's leg bone, off the root.
 * @internal
 */
export const LEG = 3;

/** A clip moving the root on the ground plane (0.5 s to +x 1 m, then 0.5 s to +z 1 m: 2 m in 1 s,
 * at its rest height) and turning it a quarter left about y, with the leg turning 0-90° */
const striding = (name: string) => ({
  name,
  buffer: writeClipBuffer([
    {
      target: 0,
      path: CLIP_TRACK_PATH.TRANSLATION,
      interpolation: CLIP_INTERPOLATION.LINEAR,
      times: Float32Array.of(0, 0.5, 1),
      values: Float32Array.of(0, 1, 0, 1, 1, 0, 1, 1, 1),
    },
    {
      target: 0,
      path: CLIP_TRACK_PATH.ROTATION,
      interpolation: CLIP_INTERPOLATION.LINEAR,
      times: Float32Array.of(0, 1),
      values: Float32Array.of(...turn(0, [0, 1, 0]), ...turn(90, [0, 1, 0])),
    },
    {
      target: LEG,
      path: CLIP_TRACK_PATH.ROTATION,
      interpolation: CLIP_INTERPOLATION.LINEAR,
      times: Float32Array.of(0, 1),
      values: Float32Array.of(...turn(0), ...turn(90)),
    },
  ]),
});

/** A clip moving the root along +x on the ground plane at its rest height: `xs` its x at
 * `times`' keys (seconds), the leg turning 0-90° over its duration */
const travelling = (name: string, times: readonly number[], xs: readonly number[]) => ({
  name,
  buffer: writeClipBuffer([
    {
      target: 0,
      path: CLIP_TRACK_PATH.TRANSLATION,
      interpolation: CLIP_INTERPOLATION.LINEAR,
      times: Float32Array.from(times),
      values: Float32Array.from(xs.flatMap((x) => [x, 1, 0])),
    },
    {
      target: LEG,
      path: CLIP_TRACK_PATH.ROTATION,
      interpolation: CLIP_INTERPOLATION.LINEAR,
      times: Float32Array.of(times[0], times[times.length - 1]),
      values: Float32Array.of(...turn(0), ...turn(90)),
    },
  ]),
});

/**
 * root → spine → arm, and a leg off the root. Each clip turns one bone, so the pose tells which
 * clip played and where: `walk` the leg 0-90° in 1 s, `run` in 0.5 s, `idle` the leg -10° held,
 * `jump` the spine 0-60° once in 1 s, `wave` the arm 45° held, `lean` the spine 20° held. `stride`
 * has root motion: the walk's leg, and the root 2 m along the ground in 1 s turning 90° left;
 * `halt` (a stop) the root 1 m along +x in 0.5 s, then still to 1 s; `pivot` 1 m along +x in 0.5 s
 * and back to its start at 1 s (its turning point at 0.5 s, 1 m of path).
 * @internal
 */
export const GRAPH_TEST_CHARACTER: TransferableAnimation = {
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
    striding('stride'),
    travelling('halt', [0, 0.5, 1], [0, 1, 1]),
    travelling('pivot', [0, 0.5, 1], [0, 1, 0]),
  ],
  warnings: [],
};

/**
 * Each test clip by a slot of its own name.
 * @internal
 */
export const GRAPH_TEST_CLIPS = {
  idle: 'idle',
  walk: 'walk',
  run: 'run',
  jump: 'jump',
  wave: 'wave',
  lean: 'lean',
  stride: 'stride',
  halt: 'halt',
  pivot: 'pivot',
};

/**
 * The test humanoid's bones by role (its names are its roles' in lower case).
 * @internal
 */
export const HUMANOID_ROLES: BoneRoleMap = {
  ROOT: 'root',
  HIPS: 'hips',
  SPINE_1: 'spine1',
  SPINE_2: 'spine2',
  SPINE_3: 'chest',
  LEFT_UPPER_LEG: 'upperL',
  LEFT_LOWER_LEG: 'lowerL',
  LEFT_FOOT: 'footL',
  RIGHT_UPPER_LEG: 'upperR',
  RIGHT_LOWER_LEG: 'lowerR',
  RIGHT_FOOT: 'footR',
};

/**
 * The test humanoid's bones' indices, by name.
 * @internal
 */
export const HUMANOID = {
  root: 0,
  hips: 1,
  spine1: 2,
  spine2: 3,
  chest: 4,
  upperL: 5,
  lowerL: 6,
  footL: 7,
  upperR: 8,
  lowerR: 9,
  footR: 10,
} as const;

/** A rotation's track holding `degrees` about x on a bone for 1 s */
const holding = (bone: number, degrees: number) => ({
  target: bone,
  path: CLIP_TRACK_PATH.ROTATION,
  interpolation: CLIP_INTERPOLATION.LINEAR,
  times: Float32Array.of(0, 1),
  values: Float32Array.of(...turn(degrees, [1, 0, 0]), ...turn(degrees, [1, 0, 0])),
});

/**
 * A humanoid (import `humanoid`), facing +z, y up, 1.1 m: root → hips (1 m up) → spine1 → spine2
 * → chest (0.15 m apart), and each leg off the hips (0.1 m to its side, +x the left, 0.05 m down)
 * → lower leg → foot, 0.45 m each. Its clip `walk` holds a stride for 1 s (the left foot forward,
 * the right back, both knees bent) while its root goes 1 m forward (+z): 1 m/s; `sidestep` the same
 * stride while its root goes 1 m left (+x) turning 90° left (a start at an angle's travel); `sink`
 * the same stride with its root 0.2 m down, both feet under its ground (an air pose's hanging foot
 * at a landing).
 * @internal
 */
export const GRAPH_TEST_HUMANOID: TransferableAnimation = {
  rig: {
    names: Object.keys(HUMANOID),
    nodeIndices: Int32Array.from(Object.values(HUMANOID), (bone) => bone + 1),
    parents: Int16Array.of(-1, 0, 1, 2, 3, 1, 5, 6, 1, 8, 9),
    restTRS: Float32Array.of(
      ...[0, 0, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, 1, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, 0.15, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, 0.15, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, 0.15, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0.1, -0.05, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, -0.45, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, -0.45, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[-0.1, -0.05, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, -0.45, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, -0.45, 0, 0, 0, 0, 1, 1, 1, 1]
    ),
    morphOffsets: new Uint16Array(12),
    restWeights: new Float32Array(0),
  },
  skins: [],
  primitiveNodes: new Int16Array(0),
  primitiveAnchors: new Int16Array(0),
  clips: [
    {
      name: 'walk',
      buffer: writeClipBuffer([
        {
          target: HUMANOID.root,
          path: CLIP_TRACK_PATH.TRANSLATION,
          interpolation: CLIP_INTERPOLATION.LINEAR,
          times: Float32Array.of(0, 1),
          values: Float32Array.of(0, 0, 0, 0, 0, 1),
        },
        holding(HUMANOID.upperL, -25),
        holding(HUMANOID.lowerL, 15),
        holding(HUMANOID.upperR, 20),
        holding(HUMANOID.lowerR, 20),
      ]),
    },
    {
      name: 'sidestep',
      buffer: writeClipBuffer([
        {
          target: HUMANOID.root,
          path: CLIP_TRACK_PATH.TRANSLATION,
          interpolation: CLIP_INTERPOLATION.LINEAR,
          times: Float32Array.of(0, 1),
          values: Float32Array.of(0, 0, 0, 1, 0, 0),
        },
        {
          target: HUMANOID.root,
          path: CLIP_TRACK_PATH.ROTATION,
          interpolation: CLIP_INTERPOLATION.LINEAR,
          times: Float32Array.of(0, 1),
          values: Float32Array.of(...turn(0, [0, 1, 0]), ...turn(90, [0, 1, 0])),
        },
        holding(HUMANOID.upperL, -25),
        holding(HUMANOID.lowerL, 15),
        holding(HUMANOID.upperR, 20),
        holding(HUMANOID.lowerR, 20),
      ]),
    },
    {
      name: 'sink',
      buffer: writeClipBuffer([
        {
          target: HUMANOID.root,
          path: CLIP_TRACK_PATH.TRANSLATION,
          interpolation: CLIP_INTERPOLATION.LINEAR,
          times: Float32Array.of(0, 1),
          values: Float32Array.of(0, -0.2, 0, 0, -0.2, 0),
        },
        holding(HUMANOID.upperL, -25),
        holding(HUMANOID.lowerL, 15),
        holding(HUMANOID.upperR, 20),
        holding(HUMANOID.lowerR, 20),
      ]),
    },
  ],
  warnings: [],
};

// p402 Phase 2
/**
 * The test humanoid with toes' bones' indices, by name: the humanoid's, then each foot's toes.
 * @internal
 */
export const HUMANOID_TOES = { ...HUMANOID, toesL: 11, toesR: 12 } as const;

/**
 * The test humanoid with toes' bones by role: the humanoid's, and each side's `TOES`.
 * @internal
 */
export const HUMANOID_TOES_ROLES: BoneRoleMap = {
  ...HUMANOID_ROLES,
  LEFT_TOES: 'toesL',
  RIGHT_TOES: 'toesR',
};

/**
 * The test humanoid (import `humanoidToes`) with a toes bone on each foot, 0.12 m ahead of it and
 * 0.05 m down (on its ground at rest), its clips the humanoid's: a `FOOT_IK`'s casts at the heel,
 * the ball and the toe tip. The humanoid itself stays without toes, so its own tests' feet don't
 * change.
 * @internal
 */
export const GRAPH_TEST_HUMANOID_TOES: TransferableAnimation = {
  ...GRAPH_TEST_HUMANOID,
  rig: {
    ...GRAPH_TEST_HUMANOID.rig,
    names: Object.keys(HUMANOID_TOES),
    nodeIndices: Int32Array.from(Object.values(HUMANOID_TOES), (bone) => bone + 1),
    parents: Int16Array.of(...GRAPH_TEST_HUMANOID.rig.parents, HUMANOID.footL, HUMANOID.footR),
    restTRS: Float32Array.of(
      ...GRAPH_TEST_HUMANOID.rig.restTRS,
      ...[0, -0.05, 0.12, 0, 0, 0, 1, 1, 1, 1],
      ...[0, -0.05, 0.12, 0, 0, 0, 1, 1, 1, 1]
    ),
    morphOffsets: new Uint16Array(14),
  },
};

// p402 Phase 3
/**
 * The full test humanoid's bones' indices, by name: the humanoid with toes', then the neck, the
 * head and each arm.
 * @internal
 */
export const HUMANOID_FULL = {
  ...HUMANOID_TOES,
  neck: 13,
  head: 14,
  upperArmL: 15,
  lowerArmL: 16,
  handL: 17,
  upperArmR: 18,
  lowerArmR: 19,
  handR: 20,
} as const;

/**
 * The full test humanoid's bones by role: the humanoid with toes', the neck and head, and each
 * side's upper arm, lower arm and hand.
 * @internal
 */
export const HUMANOID_FULL_ROLES: BoneRoleMap = {
  ...HUMANOID_TOES_ROLES,
  NECK: 'neck',
  HEAD: 'head',
  LEFT_UPPER_ARM: 'upperArmL',
  LEFT_LOWER_ARM: 'lowerArmL',
  LEFT_HAND: 'handL',
  RIGHT_UPPER_ARM: 'upperArmR',
  RIGHT_LOWER_ARM: 'lowerArmR',
  RIGHT_HAND: 'handR',
};

/**
 * The test humanoid with toes (import `humanoidFull`) and a neck (0.12 m over the chest), a head
 * (0.1 m over the neck) and arms hanging from the chest (each shoulder 0.2 m to its side, the
 * upper arm 0.28 m, the lower 0.25 m to the wrist), for a `LIMB_CLAMP`. Its clips are the
 * humanoid's, and `bow`: the root 0.6 m down, the hips pitched 90° forward (the spine level, the
 * arms along it back toward the hips) and the neck 30° further down.
 * @internal
 */
export const GRAPH_TEST_HUMANOID_FULL: TransferableAnimation = {
  ...GRAPH_TEST_HUMANOID_TOES,
  rig: {
    ...GRAPH_TEST_HUMANOID_TOES.rig,
    names: Object.keys(HUMANOID_FULL),
    nodeIndices: Int32Array.from(Object.values(HUMANOID_FULL), (bone) => bone + 1),
    parents: Int16Array.of(
      ...GRAPH_TEST_HUMANOID_TOES.rig.parents,
      ...[HUMANOID.chest, HUMANOID_FULL.neck],
      ...[HUMANOID.chest, HUMANOID_FULL.upperArmL, HUMANOID_FULL.lowerArmL],
      ...[HUMANOID.chest, HUMANOID_FULL.upperArmR, HUMANOID_FULL.lowerArmR]
    ),
    restTRS: Float32Array.of(
      ...GRAPH_TEST_HUMANOID_TOES.rig.restTRS,
      ...[0, 0.12, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, 0.1, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0.2, 0, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, -0.28, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, -0.25, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[-0.2, 0, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, -0.28, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, -0.25, 0, 0, 0, 0, 1, 1, 1, 1]
    ),
    morphOffsets: new Uint16Array(22),
  },
  clips: [
    ...GRAPH_TEST_HUMANOID_TOES.clips,
    {
      name: 'bow',
      buffer: writeClipBuffer([
        {
          target: HUMANOID.root,
          path: CLIP_TRACK_PATH.TRANSLATION,
          interpolation: CLIP_INTERPOLATION.LINEAR,
          times: Float32Array.of(0, 1),
          values: Float32Array.of(0, -0.6, 0, 0, -0.6, 0),
        },
        holding(HUMANOID.hips, 90),
        holding(HUMANOID_FULL.neck, 30),
      ]),
    },
  ],
};

// p403 Phase 1
/**
 * The eyed test humanoid's bones' indices, by name: the full humanoid's, then each eye.
 * @internal
 */
export const HUMANOID_EYES = { ...HUMANOID_FULL, eyeL: 21, eyeR: 22 } as const;

/**
 * The eyed test humanoid's bones by role: the full humanoid's and the eyes.
 * @internal
 */
export const HUMANOID_EYES_ROLES: BoneRoleMap = {
  ...HUMANOID_FULL_ROLES,
  LEFT_EYE: 'eyeL',
  RIGHT_EYE: 'eyeR',
};

/**
 * The full test humanoid (import `humanoidEyes`) with eyes for a `LOOK_AT`: each 0.03 m to its side
 * of the head (+x the left), 0.05 m up and 0.08 m forward, at rest looking along +z.
 * @internal
 */
export const GRAPH_TEST_HUMANOID_EYES: TransferableAnimation = {
  ...GRAPH_TEST_HUMANOID_FULL,
  rig: {
    ...GRAPH_TEST_HUMANOID_FULL.rig,
    names: Object.keys(HUMANOID_EYES),
    nodeIndices: Int32Array.from(Object.values(HUMANOID_EYES), (bone) => bone + 1),
    parents: Int16Array.of(
      ...GRAPH_TEST_HUMANOID_FULL.rig.parents,
      HUMANOID_FULL.head,
      HUMANOID_FULL.head
    ),
    restTRS: Float32Array.of(
      ...GRAPH_TEST_HUMANOID_FULL.rig.restTRS,
      ...[0.03, 0.05, 0.08, 0, 0, 0, 1, 1, 1, 1],
      ...[-0.03, 0.05, 0.08, 0, 0, 0, 1, 1, 1, 1]
    ),
    morphOffsets: new Uint16Array(24),
  },
};

// p401 Phase 3
/**
 * The test chain's bones' indices, by name.
 * @internal
 */
export const CHAIN = { base: 0, link1: 1, link2: 2, link3: 3, link4: 4 } as const;

/**
 * A chain (import `chain`, no roles): base at the root's origin, then link1 to link4, each 0.25 m
 * up (+y) from the one before, straight at rest (link4's origin 1 m up). Its clip `still` holds
 * the rest pose.
 * @internal
 */
export const GRAPH_TEST_CHAIN: TransferableAnimation = {
  rig: {
    names: Object.keys(CHAIN),
    nodeIndices: Int32Array.from(Object.values(CHAIN), (bone) => bone + 1),
    parents: Int16Array.of(-1, 0, 1, 2, 3),
    restTRS: Float32Array.of(
      ...[0, 0, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, 0.25, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, 0.25, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, 0.25, 0, 0, 0, 0, 1, 1, 1, 1],
      ...[0, 0.25, 0, 0, 0, 0, 1, 1, 1, 1]
    ),
    morphOffsets: new Uint16Array(6),
    restWeights: new Float32Array(0),
  },
  skins: [],
  primitiveNodes: new Int16Array(0),
  primitiveAnchors: new Int16Array(0),
  clips: [{ name: 'still', buffer: writeClipBuffer([holding(CHAIN.base, 0)]) }],
  warnings: [],
};

/** The test animations by import */
const TEST_IMPORTS: Record<string, TransferableAnimation> = {
  character: GRAPH_TEST_CHARACTER,
  humanoid: GRAPH_TEST_HUMANOID,
  humanoidToes: GRAPH_TEST_HUMANOID_TOES,
  humanoidFull: GRAPH_TEST_HUMANOID_FULL,
  humanoidEyes: GRAPH_TEST_HUMANOID_EYES,
  chain: GRAPH_TEST_CHAIN,
};

// p403 Phase 1
/**
 * Adds an import to the test runtime's (a rig a test read from a toolkit GLB), so
 * `createGraphTestInstance` makes an instance of it.
 * @internal
 */
export const registerGraphTestImport = (importId: string, animation: TransferableAnimation) => {
  TEST_IMPORTS[importId] = animation;
};

/**
 * The animation runtime with the test character's clips as the import `character`'s, the test
 * humanoid's as `humanoid`'s (with toes as `humanoidToes`'s, with a head and arms too as
 * `humanoidFull`'s, with eyes as `humanoidEyes`') and the test chain's as `chain`'s.
 * @internal
 */
export const graphTestRuntime: AnimationRuntime = {
  ...animationRuntime,
  findClip: (importId, name) => {
    const animation = TEST_IMPORTS[importId];
    const clip = animation?.clips.find((candidate) => candidate.name === name);
    return clip ? { animation, clip } : null;
  },
};

/**
 * An instance of the test character (import `character`, or `importId`'s: `humanoid`,
 * `humanoidToes`, `humanoidFull`, `humanoidEyes`, `chain`, or one `registerGraphTestImport` added) in
 * `world`,
 * tracked by its animation system: on a new entity, or on `entityId`, its object the root (an
 * import's group).
 * @internal
 */
export const createGraphTestInstance = (
  world: ECSWorld,
  entityId?: number,
  importId: string = 'character'
) => {
  const id = entityId ?? world.createEntity();
  const existing =
    entityId === undefined ? undefined : world.getComponent(id, ComponentType.OBJECT3D);
  const root = (existing?.value as THREE.Group | undefined) ?? new THREE.Group();
  const { rig } = TEST_IMPORTS[importId];
  const bones = rig.names.map(() => new THREE.Bone());
  const instance: AnimationData = {
    importId,
    root,
    rig,
    bones,
    skeletons: [new THREE.Skeleton(bones)],
    meshEntityIds: [],
    skinFrame: root,
    pose: rig.restTRS.slice(),
    worldMatrices: new Float32Array(rig.parents.length * 16),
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
  if (!existing) world.addComponent(id, ComponentType.OBJECT3D, { value: root, _lastVersion: 0 });
  world.addComponent(id, ComponentType.ANIMATION, instance);
  trackAnimationInstance(id, world);
  return { id, instance, root };
};

/**
 * A bone's rotation angle in a pose, degrees, signed by its axis' z (the test clips turn about z).
 * @internal
 */
export const getTestBoneAngle = (pose: Float32Array, bone: number) => {
  const q = new THREE.Quaternion().fromArray(pose, bone * 10 + 3);
  const degrees = (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180) / Math.PI;
  return q.z * q.w < 0 ? -degrees : degrees;
};
