import { readFileSync } from 'node:fs';
import v8 from 'node:v8';
import vm from 'node:vm';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { extractPrimitives } from '../../../kernel/assets/import/GLTFExtract';
import { extractGLTFAnimationAsync } from '../AnimationGLTF';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type {
  AnimationData,
  BoneSocketOffset,
  RigJointLimitDef,
  RigSocketDef,
} from '../AnimationTypes';
import { attachToBone } from '../BoneSockets';
import {
  defineAnimGraph,
  getAimAngles,
  requestAnimationAction,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import { MODIFIER_VALUE } from './AnimGraphSeam';
import type {
  AnimAimIkDef,
  AnimGraphDef,
  AnimModifierDef,
  BoneRoleMap,
  ClipSetDef,
} from './AnimGraphTypes';
import {
  createGraphTestInstance,
  graphTestRuntime,
  HUMANOID_FULL as BONE,
  HUMANOID_FULL_ROLES,
  registerGraphTestImport,
} from './AnimGraphTestRig';
import { setAnimationTarget } from './AnimTargetApi';
import type { ModifierDebugLineId, ModifierDebugWriters } from '../debug/_dbg__ModifierDebugDraw';
import { createArrayWriteTarget, LineWriter } from '../../lines/LineWriter';
import { clearClipSetMetadata } from './ClipSets';

// p403 Phase 2: `AIM_IK` on the full test humanoid (standing straight, its arms hanging from the
// chest), a pistol-like item in its right hand (the muzzle 12 cm ahead of the wrist, the barrel
// along the hand's +z, a little off unless a test says), through the animation system as a game
// runs it, no character (the rig's space the root's: the world here).

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
/** The entities a test made beside the instance, deleted after it */
const extras: number[] = [];
const DEGREES = Math.PI / 180;

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  clearClipSetMetadata();
  ({ id: entityId, instance: data } = createGraphTestInstance(world, undefined, 'humanoidFull'));
  warn.mockClear();
});

afterEach(() => {
  world.deleteEntity(entityId);
  for (const id of extras.splice(0)) if (world.isAlive(id)) world.deleteEntity(id);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** The muzzle in the hand's frame, and the barrel turned a little off the hand's +z (2° left, 1.5°
 * down: what the coarse aim leaves) */
const MUZZLE: BoneSocketOffset = {
  position: { x: 0, y: -0.05, z: 0.12 },
  rotation: { x: 1.5, y: 2, z: 0 },
};

/** A bone's matrix in the root's space (the world here) */
const matrixOf = (bone: number) => new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16);
/** A bone's yaw in the root's space, degrees, positive left */
const yawOf = (bone: number) => {
  const look = new THREE.Vector3(0, 0, 1).applyQuaternion(
    new THREE.Quaternion().setFromRotationMatrix(matrixOf(bone))
  );
  return Math.atan2(look.x, look.z) / DEGREES;
};
/** The muzzle and the barrel's direction from the right hand's pose and an offset */
const barrelOf = (offset: BoneSocketOffset = MUZZLE, bone: number = BONE.handR) => {
  const { x, y, z } = offset.rotation ?? { x: 0, y: 0, z: 0 };
  const turn = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(x * DEGREES, y * DEGREES, z * DEGREES)
  );
  const local = new THREE.Matrix4().compose(
    new THREE.Vector3(offset.position?.x, offset.position?.y, offset.position?.z),
    turn,
    new THREE.Vector3(1, 1, 1)
  );
  const matrix = matrixOf(bone).multiply(local);
  const muzzle = new THREE.Vector3().setFromMatrixPosition(matrix);
  const direction = new THREE.Vector3(0, 0, 1).transformDirection(matrix);
  return { muzzle, direction };
};
/** The angle (degrees) from the barrel to the point */
const missOf = (point: THREE.Vector3, offset?: BoneSocketOffset) => {
  const { muzzle, direction } = barrelOf(offset);
  return direction.angleTo(point.clone().sub(muzzle)) / DEGREES;
};
/** A point `distance` metres from the muzzle as the pose has it now, `degrees` left and `up`
 * degrees over the level */
const pointFromMuzzle = (degrees: number, up = 0, distance = 5) => {
  const { muzzle } = barrelOf();
  const flat = Math.cos(up * DEGREES);
  return new THREE.Vector3(
    muzzle.x + distance * Math.sin(degrees * DEGREES) * flat,
    muzzle.y + distance * Math.sin(up * DEGREES),
    muzzle.z + distance * Math.cos(degrees * DEGREES) * flat
  );
};

/** The `AIM_IK`'s values (the modifier's at `m`, by default the last), the angles in degrees */
const aimValues = (m = -1) => {
  const values = data.graph!.modifiers.at(m)!.values;
  return {
    weight: values[MODIFIER_VALUE.WEIGHT],
    error: values[MODIFIER_VALUE.AIM_ERROR] / DEGREES,
    yaw: values[MODIFIER_VALUE.AIM_ERROR_YAW] / DEGREES,
    pitch: values[MODIFIER_VALUE.AIM_ERROR_PITCH] / DEGREES,
    correction: values[MODIFIER_VALUE.AIM_CORRECTION] / DEGREES,
    miss: values[MODIFIER_VALUE.AIM_MISS] / DEGREES,
  };
};

/** `walk` (the spine straight, the arms hanging) with an `AIM_IK` at the Fact `w`'s weight (its
 * targets `aim` and `barrel`), after the modifiers `before`, and an `aim` layer at the Fact `aim` */
const attachAim = (aim: Partial<AnimAimIkDef> = {}, before: readonly AnimModifierDef[] = []) =>
  setAnimationGraphAsync(
    entityId,
    defineAnimGraph({
      facts: {
        w: { type: 'NUMBER', default: 1 },
        aim: { type: 'NUMBER', default: 1 },
        aimYaw: { type: 'NUMBER' },
      },
      targets: { aim: { type: 'POINT' }, barrel: { type: 'TRANSFORM' } },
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
      modifiers: [
        ...before,
        { type: 'AIM_IK', target: 'aim', barrel: 'barrel', weight: 'w', ...aim },
      ],
    }),
    { clips: { walk: 'walk' }, roles: HUMANOID_FULL_ROLES }
  );

const frame = () => animationSystem(world, 1 / 60);

/** An entity with an Object3D, attached to the instance's bone by role with an offset */
const createItem = (role: 'RIGHT_HAND' | 'HIPS', offset: BoneSocketOffset = MUZZLE) => {
  const id = world.createEntity();
  extras.push(id);
  world.addComponent(id, ComponentType.OBJECT3D, { value: new THREE.Group(), _lastVersion: 0 });
  expect(attachToBone(id, { instance: entityId, role, offset })).toBe(true);
  return id;
};

/** The pistol in the right hand as the barrel, settled a frame, then the aim point set */
const aimAt = (point: THREE.Vector3) => {
  const item = createItem('RIGHT_HAND');
  expect(setAnimationTarget(entityId, 'barrel', { entity: item })).toBe(true);
  expect(setAnimationTarget(entityId, 'aim', { position: point })).toBe(true);
  frame();
  return item;
};

describe('AIM_IK', () => {
  test('puts the barrel on the point, the spine turned in even shares, the hips kept', async () => {
    expect(await attachAim()).toBe(true);
    frame();
    // The error the item's own turn leaves, then a point 3° left and 2° up of where it points
    const point = pointFromMuzzle(5, 0.5);
    aimAt(point);
    expect(missOf(point)).toBeLessThan(0.01);
    const values = aimValues();
    expect(values.weight).toBe(1);
    expect(values.error).toBeGreaterThan(3);
    expect(values.yaw).toBeGreaterThan(2);
    expect(values.pitch).toBeGreaterThan(1);
    expect(values.miss).toBeLessThan(0.01);
    // About the error: the muzzle moves as the spine turns, so not exactly it
    expect(Math.abs(values.correction - values.error)).toBeLessThan(0.2);
    // The yaw shared about evenly by the three spine bones; the hips and legs not turned
    const chest = yawOf(BONE.chest);
    expect(chest).toBeGreaterThan(2);
    expect(yawOf(BONE.spine1)).toBeCloseTo(chest / 3, 1);
    expect(yawOf(BONE.spine2)).toBeCloseTo((chest * 2) / 3, 1);
    expect(yawOf(BONE.hips)).toBeCloseTo(0, 6);
    expect(yawOf(BONE.footL)).toBeCloseTo(0, 6);
  });

  test('after AIM_YAW: the coarse turn first, the rest closed within 0.1°', async () => {
    const aimYaw: AnimModifierDef = { type: 'AIM_YAW', yaw: 'aimYaw', layer: 'aim' };
    expect(await attachAim({ layer: 'aim' }, [aimYaw])).toBe(true);
    // AIM_YAW turns the chest 40° left; the point is 46° left of the muzzle at rest and 4° up
    setAnimationFact(entityId, 'aimYaw', 40 * DEGREES);
    frame();
    const point = pointFromMuzzle(46, 4, 8);
    aimAt(point);
    expect(missOf(point)).toBeLessThan(0.1);
    expect(aimValues().error).toBeLessThan(10);
    expect(yawOf(BONE.chest)).toBeGreaterThan(40);
    // Without it, the coarse turn alone misses by degrees
    expect(await attachAim({ layer: 'aim', weight: 0 }, [aimYaw])).toBe(true);
    setAnimationFact(entityId, 'aimYaw', 40 * DEGREES);
    frame();
    expect(missOf(point)).toBeGreaterThan(2);
  });

  test('a barrel aimed steeply down or up: the shortest turn, no swing about the spine', async () => {
    // The item's barrel pitched 80° down, then up, in the hand: a split into a yaw and a pitch
    // would turn the spine by the large yaw such an aim's small error has, and overshoot
    for (const [pitch, up] of [
      [80, -85],
      [-80, 84],
    ]) {
      const steep: BoneSocketOffset = { ...MUZZLE, rotation: { x: pitch, y: 2, z: 0 } };
      expect(await attachAim()).toBe(true);
      frame();
      const item = createItem('RIGHT_HAND', steep);
      expect(setAnimationTarget(entityId, 'barrel', { entity: item })).toBe(true);
      const { muzzle } = barrelOf(steep);
      // 3 m out, 4° to the side of straight ahead's azimuth
      const point = muzzle
        .clone()
        .add(new THREE.Vector3().setFromSphericalCoords(3, (90 - up) * DEGREES, 4 * DEGREES));
      expect(setAnimationTarget(entityId, 'aim', { position: point })).toBe(true);
      frame();
      expect(aimValues().error).toBeLessThan(10);
      expect(missOf(point, steep)).toBeLessThan(0.01);
    }
  });

  test('turns at most maxCorrection', async () => {
    expect(await attachAim()).toBe(true);
    frame();
    const point = pointFromMuzzle(25);
    aimAt(point);
    expect(aimValues().correction).toBeCloseTo(10, 1);
    expect(aimValues().miss).toBeGreaterThan(10);
    expect(missOf(point)).toBeCloseTo(aimValues().miss, 1);
    expect(await attachAim({ maxCorrection: 40 })).toBe(true);
    frame();
    aimAt(point);
    expect(missOf(point)).toBeLessThan(0.01);
  });

  test('follows the item between sockets: in the hand corrected, on the hips none', async () => {
    expect(await attachAim()).toBe(true);
    frame();
    const point = pointFromMuzzle(4, 1);
    const item = aimAt(point);
    expect(missOf(point)).toBeLessThan(0.01);
    // Holstered: the spine doesn't turn the hips
    expect(attachToBone(item, { instance: entityId, role: 'HIPS', offset: MUZZLE })).toBe(true);
    frame();
    expect(aimValues()).toMatchObject({ weight: 0 });
    expect(aimValues().error).toBeNaN();
    expect(yawOf(BONE.chest)).toBeCloseTo(0, 6);
    // Drawn again
    expect(attachToBone(item, { instance: entityId, role: 'RIGHT_HAND', offset: MUZZLE })).toBe(
      true
    );
    frame();
    expect(missOf(point)).toBeLessThan(0.01);
  });

  test('a socket target on the hand corrects; a world barrel or a free entity none', async () => {
    expect(await attachAim()).toBe(true);
    frame();
    const point = pointFromMuzzle(-3, 2);
    expect(setAnimationTarget(entityId, 'aim', { position: point })).toBe(true);
    expect(setAnimationTarget(entityId, 'barrel', { role: 'RIGHT_HAND', offset: MUZZLE })).toBe(
      true
    );
    frame();
    expect(missOf(point)).toBeLessThan(0.01);
    // A world place: nothing the spine moves
    const { muzzle } = barrelOf();
    expect(
      setAnimationTarget(entityId, 'barrel', {
        position: muzzle,
        rotation: new THREE.Quaternion(),
      })
    ).toBe(true);
    frame();
    expect(aimValues().weight).toBe(0);
    // An entity not attached to a bone
    const free = world.createEntity();
    extras.push(free);
    world.addComponent(free, ComponentType.OBJECT3D, { value: new THREE.Group(), _lastVersion: 0 });
    expect(setAnimationTarget(entityId, 'barrel', { entity: free })).toBe(true);
    frame();
    expect(aimValues().weight).toBe(0);
  });

  test('its weight and its layer’s: a share of the correction; unset aim: none', async () => {
    expect(await attachAim({ layer: 'aim' })).toBe(true);
    frame();
    const point = pointFromMuzzle(4, 1);
    aimAt(point);
    const whole = yawOf(BONE.chest);
    setAnimationFact(entityId, 'w', 0.5);
    frame();
    expect(aimValues().weight).toBe(0.5);
    expect(yawOf(BONE.chest)).toBeCloseTo(whole / 2, 1);
    setAnimationFact(entityId, 'w', 1);
    setAnimationFact(entityId, 'aim', 0.25);
    frame();
    expect(aimValues().weight).toBe(0.25);
    expect(yawOf(BONE.chest)).toBeCloseTo(whole / 4, 1);
    setAnimationFact(entityId, 'aim', 1);
    expect(setAnimationTarget(entityId, 'aim', null)).toBe(true);
    frame();
    expect(aimValues().weight).toBe(0);
    expect(yawOf(BONE.chest)).toBeCloseTo(0, 6);
  });

  test('the draw: the spine, the barrel now and before, the aim point and the miss', async () => {
    expect(await attachAim({ maxCorrection: 3 })).toBe(true);
    frame();
    // Past the largest correction, so there's a miss to draw
    const point = pointFromMuzzle(8, 1);
    const item = aimAt(point);
    // A debug module: loaded as the debugger loads it
    const { drawModifierDebug, MODIFIER_DEBUG_COLORS } = await import(
      '../debug/_dbg__ModifierDebugDraw'
    );
    const ids = Object.keys(MODIFIER_DEBUG_COLORS) as ModifierDebugLineId[];
    const targets = Object.fromEntries(ids.map((id) => [id, createArrayWriteTarget(64)]));
    const writers = Object.fromEntries(
      ids.map((id) => [id, new LineWriter(targets[id])])
    ) as ModifierDebugWriters;
    const draw = () => {
      for (const id of ids) writers[id].reset();
      // The root at the world's origin: the rig's space is the world's
      const identity = new THREE.Matrix4().elements;
      drawModifierDebug(data, 0, { rigToWorld: identity, worldToSpace: identity }, writers);
    };
    const segments = (id: ModifierDebugLineId) =>
      Array.from({ length: writers[id].segmentCount }, (_, i) => [
        new THREE.Vector3().fromArray(targets[id].positions, i * 6),
        new THREE.Vector3().fromArray(targets[id].positions, i * 6 + 3),
      ]);
    draw();
    // The spine: SPINE_1 to the chest, two segments
    expect(segments('chain')).toHaveLength(2);
    const { muzzle, direction } = barrelOf();
    const distance = muzzle.distanceTo(point);
    // The barrel now: from the muzzle along it, as far as the point
    const [barrel] = segments('turn');
    expect(barrel[0].distanceTo(muzzle)).toBeLessThan(1e-5);
    expect(barrel[1].clone().sub(barrel[0]).length()).toBeCloseTo(distance, 5);
    expect(barrel[1].clone().sub(barrel[0]).angleTo(direction) / DEGREES).toBeLessThan(0.01);
    // Before the turn: the correction's angle from it
    const [before] = segments('pole');
    const turned = before[1].clone().sub(before[0]).angleTo(direction) / DEGREES;
    expect(turned).toBeCloseTo(aimValues().correction, 2);
    // The aim point's cross, and the miss from the barrel's end to it
    expect(segments('target')).toHaveLength(3);
    const [miss] = segments('miss');
    expect(miss[0].distanceTo(barrel[1])).toBeLessThan(1e-5);
    expect(miss[1].distanceTo(point)).toBeLessThan(1e-5);
    // Holstered: the spine alone
    expect(attachToBone(item, { instance: entityId, role: 'HIPS', offset: MUZZLE })).toBe(true);
    frame();
    draw();
    expect(segments('chain')).toHaveLength(2);
    expect(segments('turn')).toHaveLength(0);
    expect(segments('target')).toHaveLength(0);
  });

  test('nothing allocated a frame', async () => {
    const FRAMES = 10_000;
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    /** The heap's growth over `FRAMES` frames after as many to warm up */
    const measure = () => {
      for (let i = 0; i < FRAMES; i++) animationSystem(world, 1 / 60);
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let i = 0; i < FRAMES; i++) animationSystem(world, 1 / 60);
      return process.memoryUsage().heapUsed - before;
    };
    expect(await attachAim({ weight: 0.8 })).toBe(true);
    frame();
    const unset = measure();
    aimAt(pointFromMuzzle(6, 2));
    const aiming = measure();
    expect(aimValues().correction).toBeGreaterThan(0);
    // A boxed double a frame would be 10 000 × 16 B: 160 KB
    expect(aiming - unset).toBeLessThan(64 * 1024);
  });
});

// p403 Phase 2's measurement: the toolkit's `humanoidLocomotion` graph on its three rigs (each GLB
// and its clip libraries read in Node and extracted as the import does), the pistol drawn on the
// `weaponR` socket, aimed over the pistol's pitch range at a point 6 m out from the chest (the
// Facts `aimYaw` and `aimPitch` from `getAimAngles` from the right hand, as the Armed character
// example takes them), an `AIM_IK` after its `AIM_YAW` on the aim layer: its values are the
// barrel's error before it (what `AIM_YAW` and the pitch poses leave) and its miss after. Reading
// the GLBs takes some seconds, so it runs on `AEK_AIM_IK_RIGS=1` (its tables shown with
// `--silent=false`), at the default `maxCorrection`: `AEK_AIM_IK_RIGS=1 npx vitest run
// src/_engine/features/animation/graph/AimIk.test.ts -t toolkit --silent=false`.
const TOOLKIT = new URL('../../../../toolkit/', import.meta.url);
const readJson = <T>(file: string) => JSON.parse(readFileSync(new URL(file, TOOLKIT), 'utf8')) as T;
/** The GLB of each import the sweep reads, from the toolkit's folder */
const GLB_FILES: Record<string, string> = {
  ualMannequin: 'models/characters/ualMannequin/ualMannequin.glb',
  aekashaMannequin: 'models/characters/aekashaMannequin/aekashaMannequin.glb',
  mpfbHuman: 'models/characters/mpfbHuman/mpfbHuman.glb',
  ualHumanoid: 'animations/ualHumanoid/ualHumanoid.glb',
  // eslint-disable-next-line camelcase -- the import's id
  ualHumanoid_gapClips: 'animations/ualHumanoid/ualHumanoid_gapClips.glb',
  mpfbHumanClips: 'models/characters/mpfbHuman/mpfbHumanClips.glb',
  mpfbHumanGapClips: 'models/characters/mpfbHuman/mpfbHumanGapClips.glb',
};
const SETS = 'animations/humanoidLocomotion/';
/** Each rig: its clip sets (the locomotion's, the pistol's) */
const RIGS = [
  { id: 'aekashaMannequin', sets: ['humanoidLocomotion', 'humanoidPistol'] },
  { id: 'ualMannequin', sets: ['humanoidLocomotion', 'humanoidPistol'] },
  { id: 'mpfbHuman', sets: ['humanoidLocomotionMpfb', 'humanoidPistolMpfb'] },
] as const;
/** The muzzle on the `weaponR` socket (the Armed character example's flash), the barrel its +z */
const SOCKET_MUZZLE = { x: 0, y: 0.064, z: 0.22 };
/** The aim points' pitches from the chest, degrees: the pistol's poses span −81° to 83° */
const PITCHES = [-80, -60, -40, -20, 0, 20, 40, 60, 80];
const isSwept = Boolean(process.env.AEK_AIM_IK_RIGS);

/** A GLB extracted as the import does, its textures and meshopt left out (Node has no images) */
const readImportAsync = async (importId: string) => {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(new URL(GLB_FILES[importId], TOOLKIT).pathname);
  for (const texture of doc.getRoot().listTextures()) texture.dispose();
  for (const used of doc.getRoot().listExtensionsUsed()) {
    if (used.extensionName === 'EXT_meshopt_compression') used.dispose();
  }
  const glb = await io.writeBinary(doc);
  const gltf = await new GLTFLoader().parseAsync(glb.slice().buffer, '');
  const extracted = extractPrimitives(gltf, { importId });
  if (extracted.error !== undefined) throw new Error(extracted.error);
  const animation = await extractGLTFAnimationAsync(gltf, extracted);
  if (!animation) throw new Error(`${importId} has no animation`);
  registerGraphTestImport(importId, animation);
};

/** A socket's offset × the muzzle's, as one offset */
const composeMuzzle = (socket: RigSocketDef): BoneSocketOffset => {
  const at = socket.position ?? { x: 0, y: 0, z: 0 };
  const angles = socket.rotation ?? { x: 0, y: 0, z: 0 };
  const matrix = new THREE.Matrix4()
    .compose(
      new THREE.Vector3(at.x, at.y, at.z),
      new THREE.Quaternion().setFromEuler(
        new THREE.Euler(angles.x * DEGREES, angles.y * DEGREES, angles.z * DEGREES)
      ),
      new THREE.Vector3().setScalar(socket.scale ?? 1)
    )
    .multiply(
      new THREE.Matrix4().makeTranslation(SOCKET_MUZZLE.x, SOCKET_MUZZLE.y, SOCKET_MUZZLE.z)
    );
  const position = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  matrix.decompose(position, turn, scale);
  const euler = new THREE.Euler().setFromQuaternion(turn);
  return {
    position: { x: position.x, y: position.y, z: position.z },
    rotation: { x: euler.x / DEGREES, y: euler.y / DEGREES, z: euler.z / DEGREES },
    scale: scale.x,
  };
};

/** What the sweep's runs share on a rig: its clip sets and rig JSON, read once */
type SweepRig = {
  id: string;
  clipSets: ClipSetDef[];
  rig: {
    roles: BoneRoleMap;
    limits?: Record<string, RigJointLimitDef>;
    sockets: Record<string, RigSocketDef>;
  };
};

/** A rig's imports read and its sets and rig JSON */
const readSweepRigAsync = async (id: string, sets: readonly string[]): Promise<SweepRig> => {
  const sources = new Set<string>([id]);
  const clipSets = sets.map((set) => readJson<ClipSetDef>(`${SETS}${set}.clipSet.json`));
  for (const set of clipSets) {
    for (const [importId] of JSON.stringify(set).matchAll(/"importId":"([^"]+)"/g)) {
      sources.add(importId.slice(12, -1));
    }
  }
  for (const importId of sources) await readImportAsync(importId);
  const rig = readJson<SweepRig['rig']>(`models/characters/${id}/${id}.rig.json`);
  return { id, clipSets, rig };
};

/** A fresh instance of `id` on `graph` with the pistol drawn, aimed at `target` from the right
 * hand each frame (its Facts and the `aim` target); its `run(seconds)` at 30 fps */
const aimPistolAsync = async (
  { id, clipSets, rig }: SweepRig,
  graph: AnimGraphDef,
  target: { x: number; y: number; z: number }
) => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
  ({ id: entityId, instance: data } = createGraphTestInstance(world, undefined, id));
  expect(
    await setAnimationGraphAsync(entityId, graph, {
      clipSets: { locomotion: clipSets[0], pistol: clipSets[1] },
      roles: rig.roles,
      ...(rig.limits && { limits: rig.limits }),
      sockets: rig.sockets,
    })
  ).toBe(true);
  const socket = rig.sockets.weaponR;
  const hand = socket.bone ?? rig.roles[socket.role!]!;
  const muzzle = composeMuzzle(socket);
  expect(setAnimationTarget(entityId, 'barrel', { bone: hand, offset: muzzle })).toBe(true);
  setAnimationFact(entityId, 'stance', 'PISTOL');
  const angles = { yaw: 0, pitch: 0 };
  const run = (seconds: number, each?: () => void) => {
    for (let t = 0; t < seconds; t += 1 / 30) {
      setAnimationTarget(entityId, 'aim', { position: target });
      if (getAimAngles(entityId, target, angles, { role: 'RIGHT_HAND' })) {
        setAnimationFact(entityId, 'aimYaw', angles.yaw);
        setAnimationFact(entityId, 'aimPitch', angles.pitch);
      }
      animationSystem(world, 1 / 30);
      each?.();
    }
  };
  const boneAt = (role: keyof BoneRoleMap) => data.rig.names.indexOf(rig.roles[role]!);
  const offset = new THREE.Matrix4().compose(
    new THREE.Vector3(muzzle.position!.x, muzzle.position!.y, muzzle.position!.z),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        muzzle.rotation!.x * DEGREES,
        muzzle.rotation!.y * DEGREES,
        muzzle.rotation!.z * DEGREES
      )
    ),
    new THREE.Vector3().setScalar(muzzle.scale ?? 1)
  );
  const handBone = data.rig.names.indexOf(hand);
  /** The barrel's direction in the root's space (the world here) */
  const barrel = () =>
    new THREE.Vector3(0, 0, 1)
      .transformDirection(
        new THREE.Matrix4().fromArray(data.worldMatrices, handBone * 16).multiply(offset)
      )
      .normalize();
  const chest = () =>
    new THREE.Vector3().fromArray(data.worldMatrices, boneAt('SPINE_3') * 16 + 12);
  return { run, barrel, chest };
};

describe.runIf(isSwept)("AIM_IK on the toolkit's rigs: the pistol's pitch range", () => {
  test.each(RIGS)(
    '$id',
    async ({ id, sets }) => {
      const sweepRig = await readSweepRigAsync(id, sets);
      // p403 Phase 3: the graph's own AIM_IK (Phase 2 added one after its AIM_YAW)
      const graph = readJson<AnimGraphDef>(`${SETS}humanoidLocomotion.animGraph.json`);
      const aimIk = graph.modifiers!.findIndex(({ type }) => type === 'AIM_IK');
      expect(aimIk).toBeGreaterThan(0);
      const target = { x: 0, y: 1.3, z: 6 };
      const { run, chest } = await aimPistolAsync(sweepRig, graph, target);
      // Drawn: the equip played out, the aim layer in
      run(3);
      const origin = chest();
      const rows: Record<string, string | number>[] = [];
      const weights: number[] = [];
      const misses: number[] = [];
      for (const pitch of PITCHES) {
        target.x = origin.x;
        target.y = origin.y + 6 * Math.sin(pitch * DEGREES);
        target.z = origin.z + 6 * Math.cos(pitch * DEGREES);
        run(0.5);
        const values = aimValues(aimIk);
        rows.push({
          pitch,
          before: values.error.toFixed(2),
          yaw: values.yaw.toFixed(2),
          'pitch error': values.pitch.toFixed(2),
          turned: values.correction.toFixed(2),
          after: values.miss.toFixed(3),
        });
        weights.push(values.weight);
        misses.push(values.miss);
      }
      // eslint-disable-next-line no-console -- the measurement's table, run only by hand
      console.log(`\nAIM_IK on ${id} (degrees)`);
      // eslint-disable-next-line no-console -- the measurement's table, run only by hand
      console.table(rows);
      for (const weight of weights) expect(weight).toBeGreaterThan(0.99);
      for (const miss of misses) expect(miss).toBeLessThan(0.1);
    },
    120_000
  );

  // p403 Phase 3: the graph's AIM_IK eases out in a shot (`aimHold`), so the clip's kick stays.
  // Each run aims level at a point 6 m ahead of the chest, fires once and records the barrel's
  // angle from its direction before the shot, frame by frame: the graph as it is, its AIM_IK
  // always on (weight 1, no ease), and without it
  test.each(RIGS)(
    "$id: a shot's kick",
    async ({ id, sets }) => {
      const sweepRig = await readSweepRigAsync(id, sets);
      const def = readJson<AnimGraphDef>(`${SETS}humanoidLocomotion.animGraph.json`);
      const variants: Record<string, AnimGraphDef> = {
        graph: def,
        'always on': {
          ...def,
          modifiers: def.modifiers!.map((modifier) =>
            modifier.type === 'AIM_IK'
              ? { ...modifier, weight: 1, weightBlendTime: undefined }
              : modifier
          ),
        },
        none: { ...def, modifiers: def.modifiers!.filter(({ type }) => type !== 'AIM_IK') },
      };
      const kicks: Record<string, number[]> = {};
      for (const [name, graph] of Object.entries(variants)) {
        const target = { x: 0, y: 1.3, z: 6 };
        const { run, barrel, chest } = await aimPistolAsync(sweepRig, graph, target);
        run(3);
        const origin = chest();
        target.x = origin.x;
        target.y = origin.y;
        target.z = origin.z + 6;
        run(1);
        const before = barrel();
        const angles: number[] = [];
        expect(requestAnimationAction(entityId, 'fire')).toBe(true);
        run(1, () => angles.push(barrel().angleTo(before) / DEGREES));
        kicks[name] = angles;
      }
      const peak = (name: string) => Math.max(...kicks[name]);
      const rows = kicks.graph
        .map((_, frame) => ({
          ms: Math.round((frame * 1000) / 30),
          graph: kicks.graph[frame].toFixed(2),
          'always on': kicks['always on'][frame].toFixed(2),
          none: kicks.none[frame].toFixed(2),
        }))
        .filter((_, frame) => frame % 2 === 0);
      // eslint-disable-next-line no-console -- the measurement's table, run only by hand
      console.log(
        `\nA shot on ${id}: the barrel from its aim (degrees), peak graph ${peak('graph').toFixed(2)}, always on ${peak('always on').toFixed(2)}, none ${peak('none').toFixed(2)}`
      );
      // eslint-disable-next-line no-console -- the measurement's table, run only by hand
      console.table(rows);
      // The graph keeps the clip's kick, which an AIM_IK always on takes most of back
      expect(peak('graph')).toBeGreaterThan(peak('none') - 1);
      expect(peak('always on')).toBeLessThan(peak('none') - 5);
    },
    120_000
  );
});
