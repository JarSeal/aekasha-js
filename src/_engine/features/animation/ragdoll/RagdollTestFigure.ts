// A hand-made T-pose figure for the ragdoll plan's tests (p406 Phase 2; tests only): every bone
// unrotated, each one a ring of vertices round its line to its child (weight 1), so each capsule's
// radius and span are known. The plan's tests and the animation editor's ragdoll tests make their
// plans from it; the ragdoll's tests (p406 Phase 3) make an instance of its rig from
// `makeRagdollTestImport`, with its get-up clips (p406 Phase 4).
import type { TransferableAnimation, TransferableClip } from '../AnimationGLTF';
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, writeClipBuffer } from '../ClipFormat';
import type { BoneRoleMap } from '../graph/AnimGraphTypes';
import type { Vec3 } from './RagdollMath';
import type { RagdollPlanInput } from './RagdollPlan';

/** A bone of the figure: its parent, its offset from it, the ring round its line and the line's
 * end (its child's offset without one). */
export type RagdollTestBone = {
  name: string;
  parent: string | null;
  at: Vec3;
  radius?: number;
  to?: Vec3;
};

/** A side's bones, mirrored for the right: [name, parent, offset, ring radius] */
const side = (s: 'l' | 'r'): RagdollTestBone[] => {
  const x = s === 'l' ? 1 : -1;
  return [
    { name: `clav_${s}`, parent: 'spine3', at: [0.05 * x, 0.1, 0] },
    { name: `upperarm_${s}`, parent: `clav_${s}`, at: [0.1 * x, 0, 0], radius: 0.05 },
    { name: `lowerarm_${s}`, parent: `upperarm_${s}`, at: [0.28 * x, 0, 0], radius: 0.04 },
    { name: `hand_${s}`, parent: `lowerarm_${s}`, at: [0.25 * x, 0, 0], radius: 0.03 },
    {
      name: `finger_${s}`,
      parent: `hand_${s}`,
      at: [0.1 * x, 0, 0],
      radius: 0.015,
      to: [0.05 * x, 0, 0],
    },
    { name: `thigh_${s}`, parent: 'hips', at: [0.1 * x, -0.05, 0], radius: 0.08 },
    { name: `calf_${s}`, parent: `thigh_${s}`, at: [0, -0.42, 0], radius: 0.055 },
    { name: `foot_${s}`, parent: `calf_${s}`, at: [0, -0.42, 0], radius: 0.04 },
    {
      name: `toes_${s}`,
      parent: `foot_${s}`,
      at: [0, -0.06, 0.12],
      radius: 0.03,
      to: [0, 0, 0.05],
    },
  ];
};

/** The figure's bones, parents first. */
export const RAGDOLL_TEST_BONES: readonly RagdollTestBone[] = [
  { name: 'root', parent: null, at: [0, 0, 0] },
  { name: 'hips', parent: 'root', at: [0, 1, 0], radius: 0.12 },
  { name: 'spine1', parent: 'hips', at: [0, 0.1, 0], radius: 0.12 },
  { name: 'spine2', parent: 'spine1', at: [0, 0.15, 0], radius: 0.12 },
  { name: 'spine3', parent: 'spine2', at: [0, 0.15, 0], radius: 0.13 },
  { name: 'neck', parent: 'spine3', at: [0, 0.15, 0], radius: 0.05 },
  { name: 'head', parent: 'neck', at: [0, 0.1, 0], radius: 0.1, to: [0, 0.2, 0] },
  ...side('l'),
  ...side('r'),
];

/** The figure's roles: every one a humanoid ragdoll reads. */
export const RAGDOLL_TEST_ROLES: BoneRoleMap = {
  ROOT: 'root',
  HIPS: 'hips',
  SPINE_1: 'spine1',
  SPINE_2: 'spine2',
  SPINE_3: 'spine3',
  NECK: 'neck',
  HEAD: 'head',
  LEFT_SHOULDER: 'clav_l',
  LEFT_UPPER_ARM: 'upperarm_l',
  LEFT_LOWER_ARM: 'lowerarm_l',
  LEFT_HAND: 'hand_l',
  LEFT_INDEX_1: 'finger_l',
  LEFT_UPPER_LEG: 'thigh_l',
  LEFT_LOWER_LEG: 'calf_l',
  LEFT_FOOT: 'foot_l',
  LEFT_TOES: 'toes_l',
  RIGHT_SHOULDER: 'clav_r',
  RIGHT_UPPER_ARM: 'upperarm_r',
  RIGHT_LOWER_ARM: 'lowerarm_r',
  RIGHT_HAND: 'hand_r',
  RIGHT_INDEX_1: 'finger_r',
  RIGHT_UPPER_LEG: 'thigh_r',
  RIGHT_LOWER_LEG: 'calf_r',
  RIGHT_FOOT: 'foot_r',
  RIGHT_TOES: 'toes_r',
};

/**
 * The figure: the rig, and one mesh of rings (8 vertices at 5 places along each bone's line, the
 * rig's space = the bind space, so each inverse bind matrix is the bone's place negated).
 */
export const makeRagdollTestFigure = (
  bones: readonly RagdollTestBone[] = RAGDOLL_TEST_BONES
): RagdollPlanInput => {
  const names = bones.map((b) => b.name);
  const parents = Int16Array.from(bones, (b) => (b.parent ? names.indexOf(b.parent) : -1));
  const restTRS = new Float32Array(bones.length * 10);
  const world: Vec3[] = [];
  bones.forEach((bone, i) => {
    restTRS.set([...bone.at, 0, 0, 0, 1, 1, 1, 1], i * 10);
    const parent = parents[i];
    world.push(
      parent < 0
        ? bone.at
        : [
            world[parent][0] + bone.at[0],
            world[parent][1] + bone.at[1],
            world[parent][2] + bone.at[2],
          ]
    );
  });
  const positions: number[] = [];
  const skinIndex: number[] = [];
  const skinWeight: number[] = [];
  bones.forEach((bone, i) => {
    if (bone.radius === undefined) return;
    const child = bones.findIndex((b) => b.parent === bone.name);
    const to: Vec3 = bone.to ?? bones[child].at;
    const length = Math.hypot(...to);
    const axis: Vec3 = [to[0] / length, to[1] / length, to[2] / length];
    // Two directions square to the line
    const other: Vec3 = Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const a = normalize(crossV(axis, other));
    const b = crossV(axis, a);
    for (let step = 0; step <= 4; step++) {
      const t = (step / 4) * length;
      for (let k = 0; k < 8; k++) {
        const angle = (k / 8) * Math.PI * 2;
        const c = Math.cos(angle) * bone.radius;
        const s = Math.sin(angle) * bone.radius;
        for (let d = 0; d < 3; d++) {
          positions.push(world[i][d] + axis[d] * t + a[d] * c + b[d] * s);
        }
        skinIndex.push(i, 0, 0, 0);
        skinWeight.push(1, 0, 0, 0);
      }
    }
  });
  const inverseBindMatrices = new Float32Array(bones.length * 16);
  world.forEach((p, i) => {
    inverseBindMatrices.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], i * 16);
  });
  return {
    rig: { names, parents, restTRS },
    roles: RAGDOLL_TEST_ROLES,
    meshes: [
      {
        positions,
        skinIndex,
        skinWeight,
        joints: Int16Array.from(bones, (_, i) => i),
        inverseBindMatrices,
      },
    ],
  };
};

/** A turn about x, degrees, as a quaternion's x, y, z, w */
const aboutX = (degrees: number) => {
  const half = (degrees * Math.PI) / 360;
  return [Math.sin(half), 0, 0, Math.cos(half)];
};

/** The figure's root (the top bone, whose ground path is the clips' root motion) and hips */
const ROOT = 0;
const HIPS = 1;

/**
 * A get-up: from lying (the hips at `height`, turned `degrees` about x: -90 on the back, the
 * figure's front up, the head toward -z; 90 on the front, the head toward +z) to standing over 1 s,
 * the root travelling `travel` (x, z) on the ground.
 */
const gettingUp = (
  name: string,
  height: number,
  degrees: number,
  travel: readonly [number, number]
): TransferableClip => {
  const times = Float32Array.of(0, 1);
  return {
    name,
    buffer: writeClipBuffer([
      {
        target: ROOT,
        path: CLIP_TRACK_PATH.TRANSLATION,
        interpolation: CLIP_INTERPOLATION.LINEAR,
        times,
        values: Float32Array.of(0, 0, 0, travel[0], 0, travel[1]),
      },
      {
        target: HIPS,
        path: CLIP_TRACK_PATH.TRANSLATION,
        interpolation: CLIP_INTERPOLATION.LINEAR,
        times,
        values: Float32Array.of(0, height, 0, 0, 1, 0),
      },
      {
        target: HIPS,
        path: CLIP_TRACK_PATH.ROTATION,
        interpolation: CLIP_INTERPOLATION.LINEAR,
        times,
        values: Float32Array.of(...aboutX(degrees), 0, 0, 0, 1),
      },
    ]),
  };
};

// p406 Phase 5: `death`
/**
 * The figure's clips (with `makeRagdollTestImport`'s `withClips`): `stand` (its rest pose held for
 * 1 s), `getUpBack` (lying on its back, the head toward -z, up in 1 s, the root 0.6 m along +z),
 * `getUpFront` (on its front, the head toward +z, the root 0.3 m along +x and 0.5 m along +z) and
 * `death` (from standing onto its back in 1 s, `getUpBack`'s first frame at its end, no root
 * travel; the hips going down at 0.85 m/s and turning back at 90°/s throughout).
 */
export const RAGDOLL_TEST_CLIPS = {
  stand: 'stand',
  getUpBack: 'getUpBack',
  getUpFront: 'getUpFront',
  death: 'death',
} as const;

/** The get-up clips' root travel on the ground (x, z), as `RAGDOLL_TEST_CLIPS` says. */
export const RAGDOLL_TEST_GET_UP_TRAVEL = {
  getUpBack: [0, 0.6],
  getUpFront: [0.3, 0.5],
} as const;

const makeClips = (): TransferableClip[] => [
  {
    name: RAGDOLL_TEST_CLIPS.stand,
    buffer: writeClipBuffer([
      {
        target: HIPS,
        path: CLIP_TRACK_PATH.TRANSLATION,
        interpolation: CLIP_INTERPOLATION.LINEAR,
        times: Float32Array.of(0, 1),
        values: Float32Array.of(0, 1, 0, 0, 1, 0),
      },
    ]),
  },
  gettingUp(RAGDOLL_TEST_CLIPS.getUpBack, 0.15, -90, RAGDOLL_TEST_GET_UP_TRAVEL.getUpBack),
  gettingUp(RAGDOLL_TEST_CLIPS.getUpFront, 0.2, 90, RAGDOLL_TEST_GET_UP_TRAVEL.getUpFront),
  {
    name: RAGDOLL_TEST_CLIPS.death,
    buffer: writeClipBuffer([
      {
        target: HIPS,
        path: CLIP_TRACK_PATH.TRANSLATION,
        interpolation: CLIP_INTERPOLATION.LINEAR,
        times: Float32Array.of(0, 1),
        values: Float32Array.of(0, 1, 0, 0, 0.15, 0),
      },
      {
        target: HIPS,
        path: CLIP_TRACK_PATH.ROTATION,
        interpolation: CLIP_INTERPOLATION.LINEAR,
        times: Float32Array.of(0, 1),
        values: Float32Array.of(0, 0, 0, 1, ...aboutX(-90)),
      },
    ]),
  },
];

/**
 * The figure's rig as an import without skins or clips (`registerGraphTestImport`'s), so a test
 * makes an instance of it (`createGraphTestInstance`) and gives its ragdoll the figure's plan; with
 * `withClips`, `RAGDOLL_TEST_CLIPS` (the get-ups only its default bones fit).
 */
export const makeRagdollTestImport = (
  bones: readonly RagdollTestBone[] = RAGDOLL_TEST_BONES,
  withClips = false
): TransferableAnimation => {
  const { rig } = makeRagdollTestFigure(bones);
  return {
    rig: {
      names: [...rig.names],
      nodeIndices: Int32Array.from(rig.names, (_, i) => i),
      parents: Int16Array.from(rig.parents),
      restTRS: Float32Array.from(rig.restTRS),
      morphOffsets: new Uint16Array(rig.names.length + 1),
      restWeights: new Float32Array(0),
    },
    skins: [],
    clips: withClips ? makeClips() : [],
    primitiveNodes: new Int16Array(0),
    primitiveAnchors: new Int16Array(0),
    warnings: [],
  };
};

const crossV = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
