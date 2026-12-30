import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import vm from 'node:vm';
import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData, RigJointLimitDef } from '../AnimationTypes';
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, writeClipBuffer } from '../ClipFormat';
import {
  defineAnimGraph,
  defineClipSet,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import type { ModifierDebugLineId, ModifierDebugWriters } from '../debug/_dbg__ModifierDebugDraw';
import { createArrayWriteTarget, LineWriter } from '../../lines/LineWriter';
import { MODIFIER_VALUE } from './AnimGraphSeam';
import type { AnimLookAtDef, BoneRoleMap } from './AnimGraphTypes';
import {
  createGraphTestInstance,
  GRAPH_TEST_HUMANOID_EYES,
  graphTestRuntime,
  HUMANOID_EYES as BONE,
  HUMANOID_EYES_ROLES,
  HUMANOID_FULL_ROLES,
  registerGraphTestImport,
} from './AnimGraphTestRig';
import { setAnimationTarget } from './AnimTargetApi';
import { clearClipSetMetadata } from './ClipSets';

// p403 Phase 1: `LOOK_AT` on the eyed test humanoid (standing straight, the head 1.67 m up, its eyes
// 0.08 m in front of it), through the animation system as a game runs it, no character (the rig's
// space the root's: the world here), and on the MPFB human's rig read from its GLB (its eyes under
// the face's helper bones, three neck bones, one of them mapped).

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
const DEGREES = Math.PI / 180;

const createInstance = (importId: string) => {
  ({ id: entityId, instance: data } = createGraphTestInstance(world, undefined, importId));
};

const deleteInstance = () => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
};

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  clearClipSetMetadata();
  createInstance('humanoidEyes');
  warn.mockClear();
});

afterEach(deleteInstance);

/** A bone's matrix in the root's space (the world here) */
const matrixOf = (bone: number) => new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16);
const positionOf = (bone: number) => new THREE.Vector3().setFromMatrixPosition(matrixOf(bone));
const rotationOf = (bone: number) => new THREE.Quaternion().setFromRotationMatrix(matrixOf(bone));
/** Where a bone looks (its +z: the test rig's rest is the identity) */
const lookOf = (bone: number) => new THREE.Vector3(0, 0, 1).applyQuaternion(rotationOf(bone));
/** A bone's yaw in the root's space, degrees, positive left */
const yawOf = (bone: number) => {
  const look = lookOf(bone);
  return Math.atan2(look.x, look.z) / DEGREES;
};
/** The angle (degrees) from where a bone looks to a point */
const missOf = (bone: number, point: THREE.Vector3) =>
  lookOf(bone).angleTo(point.clone().sub(positionOf(bone))) / DEGREES;

/** The modifier's values */
const lookValues = () => {
  const values = data.graph!.modifiers.at(-1)!.values;
  return {
    weight: values[MODIFIER_VALUE.WEIGHT],
    angle: values[MODIFIER_VALUE.LOOK_ANGLE] / DEGREES,
    ease: values[MODIFIER_VALUE.LOOK_EASE],
    miss: values[MODIFIER_VALUE.LOOK_MISS] / DEGREES,
    eyeMiss: values[MODIFIER_VALUE.LOOK_EYE_MISS] / DEGREES,
  };
};

/** `walk` (the spine straight, the legs in a stride) with a `LOOK_AT` at the Fact `w`'s weight, its
 * target `look`; an `aim` layer at the Fact `aim` (on or off at once) for `keepChest` */
const attachLook = (
  look: Partial<AnimLookAtDef> = {},
  opts: {
    roles?: BoneRoleMap;
    limits?: Record<string, RigJointLimitDef>;
    clip?: string;
  } = {}
) =>
  setAnimationGraphAsync(
    entityId,
    defineAnimGraph({
      facts: { w: { type: 'NUMBER', default: 1 }, aim: { type: 'BOOL' } },
      targets: { look: { type: 'POINT' } },
      layers: [
        { name: 'base', entry: 'walk', states: [{ name: 'walk', motion: { slot: 'walk' } }] },
        {
          name: 'aim',
          weight: 'aim',
          weightBlendTime: 0,
          entry: 'walk',
          states: [{ name: 'walk', motion: { slot: 'walk' } }],
        },
      ],
      modifiers: [{ type: 'LOOK_AT', target: 'look', weight: 'w', blendTime: 0, ...look }],
    }),
    {
      clipSets: { base: defineClipSet({ clips: { walk: opts.clip ?? 'walk' } }) },
      roles: opts.roles ?? HUMANOID_EYES_ROLES,
      ...(opts.limits && { limits: opts.limits }),
    }
  );

/** A frame of `dt` seconds */
const frame = (dt = 0.05) => animationSystem(world, dt);

/** A point `degrees` left of the head's forward and `up` degrees over its level, 2 m from it as the
 * pose has it now */
const pointFromHead = (degrees: number, up = 0) => {
  const head = positionOf(BONE.head);
  const flat = Math.cos(up * DEGREES);
  return new THREE.Vector3(
    head.x + 2 * Math.sin(degrees * DEGREES) * flat,
    head.y + 2 * Math.sin(up * DEGREES),
    head.z + 2 * Math.cos(degrees * DEGREES) * flat
  );
};

/** The target set to a point in the world */
const setTarget = (point: THREE.Vector3 | null) =>
  setAnimationTarget(entityId, 'look', point && { position: point });

/** Settled on its first frame without a target, then the target set and a frame run */
const lookAt = (degrees: number, up = 0) => {
  frame();
  const point = pointFromHead(degrees, up);
  setTarget(point);
  frame();
  return point;
};

describe('LOOK_AT', () => {
  test('turns each spine bone by 0.1, the neck by 0.25, the head the rest, onto the target', async () => {
    expect(await attachLook({ eyes: false })).toBe(true);
    const point = lookAt(60);
    expect(yawOf(BONE.spine1)).toBeCloseTo(6, 3);
    expect(yawOf(BONE.spine2)).toBeCloseTo(12, 3);
    expect(yawOf(BONE.chest)).toBeCloseTo(18, 3);
    expect(yawOf(BONE.neck)).toBeCloseTo(33, 3);
    expect(yawOf(BONE.head)).toBeCloseTo(60, 3);
    expect(missOf(BONE.head, point)).toBeLessThan(0.01);
    expect(lookValues()).toMatchObject({ weight: 1, ease: 1 });
    expect(lookValues().angle).toBeCloseTo(60, 3);
    expect(lookValues().miss).toBeLessThan(0.01);
    // The hips and legs aren't touched
    expect(yawOf(BONE.hips)).toBeCloseTo(0, 6);
    // Its own shares
    expect(await attachLook({ eyes: false, shares: { spine: 0, neck: 0.5 } })).toBe(true);
    lookAt(60);
    expect(yawOf(BONE.chest)).toBeCloseTo(0, 3);
    expect(yawOf(BONE.neck)).toBeCloseTo(30, 3);
    expect(yawOf(BONE.head)).toBeCloseTo(60, 3);
  });

  test('looks up and to the side with the head upright', async () => {
    expect(await attachLook({ eyes: false })).toBe(true);
    const point = lookAt(40, 30);
    expect(missOf(BONE.head, point)).toBeLessThan(0.01);
    // Its x (the ear to ear line) stays level
    const across = new THREE.Vector3(1, 0, 0).applyQuaternion(rotationOf(BONE.head));
    expect(across.y).toBeCloseTo(0, 6);
    // Straight down ahead too
    expect(await attachLook({ eyes: false })).toBe(true);
    expect(missOf(BONE.head, lookAt(0, -50))).toBeLessThan(0.01);
  });

  test('holds each bone within its limit: what the neck can’t take, the head takes; the head’s limit is its miss', async () => {
    const neck = { NECK: { twist: [-5, 5] } } satisfies Record<string, RigJointLimitDef>;
    expect(await attachLook({ eyes: false }, { limits: neck })).toBe(true);
    const point = lookAt(60);
    expect(yawOf(BONE.neck) - yawOf(BONE.chest)).toBeCloseTo(5, 2);
    expect(missOf(BONE.head, point)).toBeLessThan(0.01);
    const head = { ...neck, HEAD: { twist: [-10, 10] } } satisfies Record<string, RigJointLimitDef>;
    expect(await attachLook({ eyes: false }, { limits: head })).toBe(true);
    lookAt(60);
    // 18 + 5 + 10: 27° short
    expect(yawOf(BONE.head)).toBeCloseTo(33, 2);
    expect(lookValues().miss).toBeCloseTo(27, 1);
  });

  test('past maxAngle: let go with RELEASE, held at the edge with HOLD', async () => {
    expect(await attachLook({ eyes: false })).toBe(true);
    lookAt(150);
    expect(lookValues()).toMatchObject({ weight: 0, ease: 0 });
    expect(lookValues().angle).toBeCloseTo(150, 3);
    expect(yawOf(BONE.head)).toBeCloseTo(0, 6);
    expect(await attachLook({ eyes: false, behind: 'HOLD' })).toBe(true);
    lookAt(150);
    expect(yawOf(BONE.head)).toBeCloseTo(100, 2);
    expect(await attachLook({ eyes: false, behind: 'HOLD', maxAngle: 45 })).toBe(true);
    lookAt(-90, 20);
    // The edge toward it: 45° from the forward, still up as well as aside. Within a degree: the
    // edge's point is aimed at from where the head ends up, and the spine's pitch moves the head
    const look = lookOf(BONE.head);
    expect(Math.abs(look.angleTo(new THREE.Vector3(0, 0, 1)) / DEGREES - 45)).toBeLessThan(1);
    expect(look.x).toBeLessThan(0);
    expect(look.y).toBeGreaterThan(0);
  });

  test('eases its weight in and out over blendTime, the look held while it eases out', async () => {
    expect(await attachLook({ eyes: false, blendTime: 0.3 })).toBe(true);
    lookAt(60);
    expect(lookValues().ease).toBeCloseTo(1 / 6, 6);
    expect(yawOf(BONE.head)).toBeCloseTo(10, 2);
    for (let i = 0; i < 5; i++) frame();
    expect(lookValues().ease).toBeCloseTo(1, 6);
    expect(yawOf(BONE.head)).toBeCloseTo(60, 2);
    setTarget(null);
    for (let i = 0; i < 3; i++) frame();
    expect(lookValues().ease).toBeCloseTo(0.5, 6);
    expect(lookValues().angle).toBeNaN();
    expect(yawOf(BONE.head)).toBeCloseTo(30, 2);
    for (let i = 0; i < 3; i++) frame();
    expect(lookValues()).toMatchObject({ weight: 0, ease: 0 });
    expect(yawOf(BONE.head)).toBeCloseTo(0, 6);
  });

  test("turns its direction at most turnRate; scales by its weight and its layer's", async () => {
    expect(await attachLook({ eyes: false, turnRate: 90 })).toBe(true);
    lookAt(0);
    setTarget(pointFromHead(90));
    frame(0.1);
    expect(yawOf(BONE.head)).toBeCloseTo(9, 2);
    frame(0.1);
    expect(yawOf(BONE.head)).toBeCloseTo(18, 2);
    // At half its weight it looks half way
    expect(await attachLook({ eyes: false })).toBe(true);
    setAnimationFact(entityId, 'w', 0.5);
    lookAt(60);
    expect(lookValues().weight).toBeCloseTo(0.5, 6);
    expect(yawOf(BONE.head)).toBeCloseTo(30, 2);
    // On a layer, by its weight
    expect(await attachLook({ eyes: false, layer: 'aim' })).toBe(true);
    lookAt(60);
    expect(lookValues().weight).toBe(0);
    setAnimationFact(entityId, 'aim', true);
    frame();
    expect(yawOf(BONE.head)).toBeCloseTo(60, 2);
  });

  test('keepChest: the spine’s shares × (1 − that layer’s weight), the neck and head taking it', async () => {
    expect(await attachLook({ eyes: false, keepChest: 'aim' })).toBe(true);
    lookAt(60);
    expect(yawOf(BONE.chest)).toBeCloseTo(18, 2);
    setAnimationFact(entityId, 'aim', true);
    frame();
    expect(yawOf(BONE.chest)).toBeCloseTo(0, 3);
    expect(yawOf(BONE.neck)).toBeCloseTo(15, 2);
    expect(yawOf(BONE.head)).toBeCloseTo(60, 2);
  });

  test('the eyes take the rest up to their own limit; eyes: false leaves them', async () => {
    const head = { HEAD: { twist: [-10, 10] } } satisfies Record<string, RigJointLimitDef>;
    expect(await attachLook({}, { limits: head })).toBe(true);
    const point = lookAt(60);
    expect(yawOf(BONE.head)).toBeCloseTo(43, 2);
    expect(missOf(BONE.eyeL, point)).toBeLessThan(0.05);
    expect(missOf(BONE.eyeR, point)).toBeLessThan(0.05);
    expect(lookValues().eyeMiss).toBeLessThan(0.05);
    // Past their 35° aside: as far as they go
    const stiff = { HEAD: { twist: [-5, 5] }, NECK: { twist: [-5, 5] } } satisfies Record<
      string,
      RigJointLimitDef
    >;
    expect(await attachLook({}, { limits: stiff })).toBe(true);
    lookAt(90);
    expect(yawOf(BONE.eyeL) - yawOf(BONE.head)).toBeCloseTo(35, 0);
    expect(lookValues().eyeMiss).toBeGreaterThan(15);
    // Off, or a rig without eyes: the head alone
    expect(await attachLook({ eyes: false }, { limits: head })).toBe(true);
    lookAt(60);
    // (float32 matrices)
    expect(rotationOf(BONE.eyeL).angleTo(rotationOf(BONE.head))).toBeLessThan(1e-3);
    expect(lookValues().eyeMiss).toBeNaN();
    expect(await attachLook({}, { limits: head, roles: HUMANOID_FULL_ROLES })).toBe(true);
    lookAt(60);
    expect(lookValues().eyeMiss).toBeNaN();
  });

  test('the draw: the chain, the cone, the looks, the eased direction, the target and the miss', async () => {
    const head = { HEAD: { twist: [-10, 10] } } satisfies Record<string, RigJointLimitDef>;
    expect(await attachLook({ maxAngle: 60 }, { limits: head })).toBe(true);
    // Inside the cone (at its edge it may round outside, and RELEASE lets go)
    const point = lookAt(50);
    // A debug module: loaded as the debugger loads it
    const { drawModifierDebug, MODIFIER_DEBUG_COLORS } = await import(
      '../debug/_dbg__ModifierDebugDraw'
    );
    const ids = Object.keys(MODIFIER_DEBUG_COLORS) as ModifierDebugLineId[];
    const targets = Object.fromEntries(ids.map((id) => [id, createArrayWriteTarget(256)]));
    const writers = Object.fromEntries(
      ids.map((id) => [id, new LineWriter(targets[id])])
    ) as ModifierDebugWriters;
    // The root at the world's origin: the rig's space is the world's
    const identity = new THREE.Matrix4().elements;
    drawModifierDebug(
      data,
      data.graph!.modifiers.length - 1,
      { rigToWorld: identity, worldToSpace: identity },
      writers
    );
    const segments = (id: ModifierDebugLineId) =>
      Array.from({ length: writers[id].segmentCount }, (_, i) => [
        new THREE.Vector3().fromArray(targets[id].positions, i * 6),
        new THREE.Vector3().fromArray(targets[id].positions, i * 6 + 3),
      ]);
    const headAt = positionOf(BONE.head);
    // The chain: the spine's first bone up to the head
    const chain = segments('chain');
    expect(chain[0][0].distanceTo(positionOf(BONE.spine1))).toBeLessThan(1e-5);
    expect(chain.at(-1)![1].distanceTo(headAt)).toBeLessThan(1e-5);
    // The cone: a ring of 48 and four lines from the head, 60° from the forward
    const cone = segments('limit');
    expect(cone).toHaveLength(52);
    const forward = new THREE.Vector3(0, 0, 1);
    for (const [a, b] of cone) {
      const to = (a.distanceTo(headAt) < 1e-5 ? b : a).clone().sub(headAt);
      expect(to.angleTo(forward) / DEGREES).toBeCloseTo(60, 3);
    }
    // The looks: the head's along its look, each eye's onto the target
    const [headLook, ...eyes] = segments('turn');
    expect(headLook[0].distanceTo(headAt)).toBeLessThan(1e-5);
    const look = headLook[1].clone().sub(headLook[0]);
    expect(look.length()).toBeCloseTo(0.6, 5);
    expect(look.angleTo(lookOf(BONE.head)) / DEGREES).toBeLessThan(0.01);
    expect(eyes).toHaveLength(2);
    expect(eyes[0][0].distanceTo(positionOf(BONE.eyeL))).toBeLessThan(1e-5);
    for (const [, end] of eyes) expect(end.distanceTo(point)).toBeLessThan(0.01);
    // The eased direction: from the head toward the target (no turnRate's lag at once)
    const [eased] = segments('pole');
    expect(
      eased[1].clone().sub(eased[0]).angleTo(point.clone().sub(headAt)) / DEGREES
    ).toBeLessThan(0.01);
    // The target's cross, and the miss: the head's look at its distance, to it (its limit's)
    expect(segments('target')).toHaveLength(3);
    const [miss] = segments('miss');
    expect(miss[1].distanceTo(point)).toBeLessThan(1e-5);
    expect(miss[0].distanceTo(headAt)).toBeCloseTo(point.distanceTo(headAt), 5);
    expect(miss[0].clone().sub(headAt).angleTo(point.clone().sub(headAt)) / DEGREES).toBeCloseTo(
      lookValues().miss,
      1
    );
  });

  test('without a target, nothing', async () => {
    expect(await attachLook()).toBe(true);
    frame();
    frame();
    expect(lookValues()).toMatchObject({ weight: 0, ease: 0 });
    expect(lookValues().angle).toBeNaN();
    expect(yawOf(BONE.head)).toBeCloseTo(0, 6);
  });

  test('nothing allocated a frame', async () => {
    const FRAMES = 10_000;
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    /** The heap's growth over `FRAMES` frames after as many to warm up */
    const measure = (each: (i: number) => void) => {
      for (let i = 0; i < FRAMES; i++) {
        each(i);
        animationSystem(world, 1 / 60);
      }
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let i = 0; i < FRAMES; i++) {
        each(i);
        animationSystem(world, 1 / 60);
      }
      return process.memoryUsage().heapUsed - before;
    };
    const head = { HEAD: { twist: [-10, 10] } } satisfies Record<string, RigJointLimitDef>;
    expect(await attachLook({ blendTime: 0.2, turnRate: 180 }, { limits: head })).toBe(true);
    frame();
    // Kept targets, so the calls allocate nothing; switched every half second
    const left = { position: pointFromHead(70, 10) };
    const right = { position: pointFromHead(-50, -10) };
    const unset = measure(() => {});
    const looking = measure((i) =>
      setAnimationTarget(entityId, 'look', Math.floor(i / 30) % 2 ? left : right)
    );
    expect(lookValues().weight).toBeGreaterThan(0);
    // A boxed double a frame would be 10 000 × 16 B: 160 KB
    expect(looking - unset).toBeLessThan(64 * 1024);
  });
});

describe('LOOK_AT on the MPFB human', () => {
  const DIR = '../../../../toolkit/models/characters/mpfbHuman/';
  const GLB = fileURLToPath(new URL(`${DIR}mpfbHuman.glb`, import.meta.url));
  const RIG = JSON.parse(
    readFileSync(new URL(`${DIR}mpfbHuman.rig.json`, import.meta.url), 'utf8')
  );
  const roles = RIG.roles as BoneRoleMap;
  let names: string[] = [];
  const boneOf = (role: keyof BoneRoleMap) => names.indexOf(roles[role]!);

  beforeEach(async () => {
    if (!names.length) {
      // Its skin's joints as a rig, its one clip holding the first bone at rest
      const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(GLB);
      const joints = doc.getRoot().listSkins()[0].listJoints();
      names = joints.map((joint) => joint.getName());
      const restTRS = Float32Array.from(
        joints.flatMap((joint) => [
          ...joint.getTranslation(),
          ...joint.getRotation(),
          ...joint.getScale(),
        ])
      );
      registerGraphTestImport('mpfbHuman', {
        ...GRAPH_TEST_HUMANOID_EYES,
        rig: {
          names,
          nodeIndices: Int32Array.from(names, (_, i) => i + 1),
          parents: Int16Array.from(joints, (joint) => {
            const parent = joint.getParentNode();
            return parent ? joints.indexOf(parent) : -1;
          }),
          restTRS,
          morphOffsets: new Uint16Array(names.length + 1),
          restWeights: new Float32Array(0),
        },
        clips: [
          {
            name: 'rest',
            buffer: writeClipBuffer([
              {
                target: 0,
                path: CLIP_TRACK_PATH.ROTATION,
                interpolation: CLIP_INTERPOLATION.LINEAR,
                times: Float32Array.of(0, 1),
                values: Float32Array.of(...restTRS.slice(3, 7), ...restTRS.slice(3, 7)),
              },
            ]),
          },
        ],
      });
    }
    deleteInstance();
    createInstance('mpfbHuman');
  });

  test('attaches with its eyes, and the head and the eyes land on a point', async () => {
    expect(await attachLook({}, { roles, clip: 'rest', limits: RIG.limits })).toBe(true);
    const { bones } = data.graph!.modifiers[0];
    expect(Array.from(bones)).toEqual(
      (['HEAD', 'SPINE_1', 'SPINE_2', 'SPINE_3', 'NECK', 'LEFT_EYE', 'RIGHT_EYE'] as const).map(
        boneOf
      )
    );
    frame();
    // Its eyes look along the rig's forward at rest (8° down, 3° out): the look's axis
    const head = positionOf(boneOf('HEAD'));
    const point = new THREE.Vector3(head.x + 1, head.y + 0.3, head.z + 1.5);
    setTarget(point);
    frame();
    expect(lookValues().miss).toBeLessThan(0.05);
    expect(lookValues().eyeMiss).toBeLessThan(0.05);
    // The eyes' own look: their rest forward turned with them
    for (const eye of ['LEFT_EYE', 'RIGHT_EYE'] as const) {
      const bone = boneOf(eye);
      const rest = new THREE.Quaternion();
      for (let b = bone; b >= 0; b = data.rig.parents[b]) {
        rest.premultiply(new THREE.Quaternion().fromArray(data.rig.restTRS, b * 10 + 3));
      }
      const axis = new THREE.Vector3(0, 0, 1).applyQuaternion(rest.invert());
      const look = axis.applyQuaternion(rotationOf(bone));
      const to = point.clone().sub(positionOf(bone)).normalize();
      expect(look.angleTo(to) / DEGREES).toBeLessThan(0.1);
    }
  });
});
