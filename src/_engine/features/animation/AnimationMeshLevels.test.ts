import * as THREE from 'three/webgpu';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

// The main loop's frame and the main camera, set by each step; the warnings checked
const loop = vi.hoisted(() => ({ frame: 1, camera: undefined as unknown }));
vi.mock(import('../../kernel/loop/MainLoop'), async (importOriginal) => ({
  ...(await importOriginal()),
  getMainLoopFrame: () => loop.frame,
}));
vi.mock(import('../../kernel/camera/Camera'), async (importOriginal) => ({
  ...(await importOriginal()),
  getMainCamera: () => loop.camera as THREE.Camera | undefined,
}));
const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));
// The import's skins, as the extraction pairs a level (AnimationGLTF.test.ts tests the pairing)
const state = vi.hoisted(() => ({ animation: null as TransferableAnimation | null }));
vi.mock(import('../../kernel/assets/import/ImportRegistry'), async (importOriginal) => ({
  ...(await importOriginal()),
  getImportedAnimation: (id: string) => (id === 'levelTest' ? state.animation : null),
}));

import { getConfig } from '../../kernel/config/Config';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { installCoreSystems } from '../../kernel/ecs/ECSCoreSystems';
import { saveBufferGeometry } from '../../kernel/assets/Geometry';
import { createMaterial } from '../../kernel/assets/Material';
import { parseCustomProps } from '../../kernel/assets/import/CustomProps';
import type {
  ImportedAssetManifest,
  ImportedGeometryInfo,
  SpawnImportedParams,
} from '../../kernel/assets/import/ImportTypes';
import { spawnImportedAsset } from '../../kernel/assets/import/SpawnImported';
import { createFeatureHost } from '../../kernel/init/Features';
import { installMeshes, removeMeshLod, setMeshLod } from '../../kernel/mesh/Mesh';
import { createRootScene } from '../../kernel/scene/Scene';
import { measureLodEntity, type LodMeasure } from '../lod/LodMeasure';
import { installLodSystem, lodApplySystem, lodSelectionSystem } from '../lod/LodSystem';
import type { LodDef } from '../lod/LodTypes';
import type { TransferableAnimation } from './AnimationGLTF';
import { animation } from './AnimationFeature';
import { getSkinnedBoundingSphere } from './SkinnedBounds';

// p388 Phase 5 section 4: an import's skinned `<mesh>__lod<n>` spawned beside its base, hidden,
// on its own skin's skeleton over the instance's bones, and shown in the base's place by a LOD on
// the instance's root (the mesh levels' LOD target).

const DT = 1 / 60;

// Two bones: hips at (0, 1, 0), its arm 1 m along +x
const HIPS_WORLD = new THREE.Matrix4().makeTranslation(0, 1, 0);
const ARM_WORLD = new THREE.Matrix4().makeTranslation(1, 1, 0);
/** The base's body (on the arm) and its eyes (on the hips): two primitives of one mesh */
const BODY = [1, 1, 0, 2, 1, 0, 1, 2, 0];
const EYES = [0, 1.5, 0, 0.1, 1.5, 0, 0, 1.6, 0];
/** The level's triangle: larger and taller than the base's, stored at half its size (as a
 * quantized mesh: its dequantization in its own skin's inverse binds) */
const LEVEL = [1, 1, 0, 2.5, 1, 0, 1, 2.4, 0];
const LEVEL_STORED = LEVEL.map((value) => value / 2);

const inverseBinds = (dequantization = new THREE.Matrix4()) => {
  const matrices = new Float32Array(32);
  HIPS_WORLD.clone().invert().multiply(dequantization).toArray(matrices, 0);
  ARM_WORLD.clone().invert().multiply(dequantization).toArray(matrices, 16);
  return matrices;
};

/** Body and eyes on the first skin, the level on a second one on the same joints, a refused
 * level on a third */
const createAnimation = (): TransferableAnimation => ({
  rig: {
    names: ['hips', 'arm'],
    nodeIndices: Int32Array.of(1, 2),
    parents: Int16Array.of(-1, 0),
    restTRS: Float32Array.of(0, 1, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 1, 1, 1, 1),
    morphOffsets: new Uint16Array(3),
    restWeights: new Float32Array(0),
  },
  skins: [
    {
      name: 'body',
      joints: Int16Array.of(0, 1),
      inverseBindMatrices: inverseBinds(),
      primitives: [0, 1],
    },
    {
      name: 'level',
      joints: Int16Array.of(0, 1),
      inverseBindMatrices: inverseBinds(new THREE.Matrix4().makeScale(2, 2, 2)),
      primitives: [2],
    },
    {
      name: 'refused',
      joints: Int16Array.of(0, 1),
      inverseBindMatrices: inverseBinds(),
      primitives: [3],
    },
  ],
  clips: [],
  primitiveNodes: Int16Array.of(-1, -1, -1, -1),
  primitiveAnchors: Int16Array.of(-1, -1, -1, -1),
  primitiveLevels: Int8Array.of(0, 0, 1, -1),
  primitiveLevelGroups: Int16Array.of(0, 0, 0, -1),
  warnings: [],
});

const createSkinnedGeometry = (positions: number[], joint: number) => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array(12).fill(joint), 4));
  geometry.setAttribute(
    'skinWeight',
    new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4)
  );
  return geometry;
};

const createInfo = (nodeName: string, geometryId: string): ImportedGeometryInfo => ({
  geometryId,
  importId: 'levelTest',
  nodeName,
  parentPath: [],
  transform: {
    position: { x: 0, y: 0, z: 0 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    scale: { x: 1, y: 1, z: 1 },
  },
  customProps: parseCustomProps({}),
  isDracoCompressed: false,
});

const MANIFEST: ImportedAssetManifest = {
  id: 'levelTest',
  fileName: 'levelTest.glb',
  textureIds: [],
  geometries: [
    createInfo('body', 'levelTest/body_1'),
    createInfo('body', 'levelTest/body_2'),
    createInfo('body__lod1', 'levelTest/body__lod1'),
    createInfo('body__lod2', 'levelTest/body__lod2'),
  ],
};

let world: ECSWorld;
beforeAll(() => {
  world = new ECSWorld();
  createRootScene();
  const { ctx } = createFeatureHost(getConfig());
  installCoreSystems(ctx);
  installMeshes(ctx);
  installLodSystem(ctx);
  animation().install(ctx);
  saveBufferGeometry(createSkinnedGeometry(BODY, 1), {
    id: 'levelTest/body_1',
    isPersistent: true,
  });
  saveBufferGeometry(createSkinnedGeometry(EYES, 0), {
    id: 'levelTest/body_2',
    isPersistent: true,
  });
  saveBufferGeometry(createSkinnedGeometry(LEVEL_STORED, 1), {
    id: 'levelTest/body__lod1',
    isPersistent: true,
  });
  saveBufferGeometry(createSkinnedGeometry(BODY, 1), {
    id: 'levelTest/body__lod2',
    isPersistent: true,
  });
  createMaterial({ id: 'levelTestMat', type: 'BASIC', params: {}, isPersistent: true });
  createMaterial({ id: 'levelTestAtlas', type: 'BASIC', params: {}, isPersistent: true });
});

afterEach(() => {
  world.clearWorld();
  warn.mockClear();
  loop.camera = undefined;
});

const ROOT_X = 3;

const spawnAsync = async (params: SpawnImportedParams = {}) => {
  state.animation = createAnimation();
  const result = await spawnImportedAsset(MANIFEST, {
    material: 'levelTestMat',
    meshProps: { 'levelTest/body__lod1': { mat: 'levelTestAtlas' } },
    castShadow: true,
    transform: { position: { x: ROOT_X, y: 0, z: 0 } },
    ...params,
  });
  const rootId = result.animationEntityId!;
  const data = world.getComponent(rootId, ComponentType.ANIMATION)!;
  const meshes = result.meshEntityIds.map(
    (id) => world.getComponent(id, ComponentType.OBJECT3D)!.value as THREE.SkinnedMesh
  );
  return { result, rootId, data, meshes, root: data.root };
};

/** A camera with k = 1 (fov 90°) `distance` in front of the instance */
const placeCamera = (distance: number) => {
  const camera = new THREE.PerspectiveCamera(90);
  camera.position.set(ROOT_X, 1.5, distance);
  loop.camera = camera;
};

/** One frame of the LOD's selection and apply */
const selectFrame = () => {
  loop.frame++;
  lodSelectionSystem(world, DT);
  lodApplySystem(world);
};

/** The mesh's vertices as three skins them on the CPU, in world space */
const skinWithThree = (mesh: THREE.SkinnedMesh) => {
  mesh.updateWorldMatrix(true, false);
  const out: number[] = [];
  const vertex = new THREE.Vector3();
  for (let i = 0; i < 3; i++)
    out.push(...mesh.localToWorld(mesh.getVertexPosition(i, vertex)).toArray());
  return out;
};

const expectClose = (actual: ArrayLike<number>, expected: ArrayLike<number>) => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(actual[i]).toBeCloseTo(expected[i], 5);
};

const moved = (positions: number[]) =>
  positions.map((value, i) => (i % 3 === 0 ? value + ROOT_X : value));

describe('the spawn: a distant level is a skinned mesh of its own, hidden', () => {
  test('beside the base, on its own skin’s skeleton over the same bones; a refused level spawns nothing', async () => {
    const { result, data, meshes } = await spawnAsync();
    // body, eyes, the level; not the refused one
    expect(result.meshEntityIds).toHaveLength(3);
    const [body, eyes, level] = meshes;
    expect(level.isSkinnedMesh).toBe(true);
    expect(level.skeleton).not.toBe(body.skeleton);
    expect(eyes.skeleton).toBe(body.skeleton);
    level.skeleton.bones.forEach((bone, j) => expect(bone).toBe(body.skeleton.bones[j]));
    expect(data.skeletons).toContain(level.skeleton);
    // Its material is its meshProps entry's (the atlas's)
    expect((level.material as THREE.Material).userData.id).toBe('levelTestAtlas');
    expect((body.material as THREE.Material).userData.id).toBe('levelTestMat');
  });

  test('hidden at level 0 (TAG_LOD_CULLED) before any frame, the base shown', async () => {
    const { result, data, meshes } = await spawnAsync();
    const [body, eyes, level] = meshes;
    expect(body.visible && eyes.visible).toBe(true);
    expect(level.visible).toBe(false);
    expect(world.hasComponent(result.meshEntityIds[2], ComponentType.TAG_LOD_CULLED)).toBe(true);
    expect(data.meshLevels?.level).toBe(0);
    expect(Array.from(data.meshLevels!.first)).toEqual([0, 0, 1]);
    expect(Array.from(data.meshLevels!.last)).toEqual([0, 0, 255]);
  });

  test('its bounds are its own (skinned by its skin); the rest height, the sphere and the skin frame are the base’s', async () => {
    const { data, meshes } = await spawnAsync();
    const [body, eyes, level] = meshes;
    const { rig, skins } = state.animation!;
    expect(
      level.boundingSphere!.equals(getSkinnedBoundingSphere(level.geometry, rig, skins[1]))
    ).toBe(true);
    expect(level.boundingSphere!.radius).toBeGreaterThan(body.boundingSphere!.radius);
    // The level is 2.4 m tall, the base 2
    expect(data.restHeight).toBeCloseTo(2, 5);
    const union = body.boundingSphere!.clone().union(eyes.boundingSphere!);
    expect(Array.from(data.meshLevels!.sphere)).toEqual([...union.center.toArray(), union.radius]);
    expect(data.skinFrame).toBe(body);
    // Its stored positions at half size skin to its real ones by its own inverse binds
    expectClose(skinWithThree(level), moved(LEVEL));
    expectClose(skinWithThree(body), moved(BODY));
  });
});

const TWO_LEVELS: LodDef = { levels: [{ screenSize: 0.5 }, { screenSize: 0 }] };

describe('a LOD on the root shows the level in the base’s place (the mesh levels’ target)', () => {
  test('near level 0, far level 1, back again: at once, no fade', async () => {
    const { rootId, data, meshes } = await spawnAsync({
      lod: { ...TWO_LEVELS, fadeSeconds: 0.25 },
    });
    const [body, eyes, level] = meshes;
    expect(world.getComponent(rootId, ComponentType.LOD)).toBeDefined();
    placeCamera(1);
    selectFrame();
    expect([body.visible, eyes.visible, level.visible]).toEqual([true, true, false]);
    placeCamera(100);
    selectFrame();
    expect(data.meshLevels!.level).toBe(1);
    expect([body.visible, eyes.visible, level.visible]).toEqual([false, false, true]);
    expect(world.hasComponent(rootId, ComponentType.TAG_LOD_TRANSITIONING)).toBe(false);
    // Each mesh keeps its skeleton and geometry: nothing is swapped
    expect(level.geometry.userData.id).toBe('levelTest/body__lod1');
    placeCamera(1);
    selectFrame();
    expect([body.visible, eyes.visible, level.visible]).toEqual([true, true, false]);
  });

  test('measured by the level-0 meshes’ sphere, placed by the skin frame', async () => {
    const { rootId, data, root } = await spawnAsync();
    void setMeshLod(rootId, TWO_LEVELS, world);
    root.position.y = 2;
    const sphere = data.meshLevels!.sphere;
    const measure: LodMeasure = {
      center: new THREE.Vector3(),
      worldRadius: 0,
      distance: 0,
      screenSize: 0,
      k: 0,
      isOrtho: false,
    };
    placeCamera(10);
    expect(measureLodEntity(rootId, world, measure)).toBe(true);
    expect(measure.worldRadius).toBe(sphere[3]);
    expectClose(measure.center.toArray(), [sphere[0] + ROOT_X, sphere[1] + 2, sphere[2]]);
    expect(world.getComponent(rootId, ComponentType.LOD)!.radius).toBe(sphere[3]);
  });

  test("a level's castShadow goes on the meshes it shows; a level without one, as they cast when the LOD was set", async () => {
    const { rootId, meshes } = await spawnAsync({
      lod: {
        levels: [{ screenSize: 0.5 }, { screenSize: 0.05, castShadow: false }, { screenSize: 0 }],
        hysteresis: 0,
      },
    });
    const [body, , level] = meshes;
    placeCamera(10);
    selectFrame();
    expect(world.getComponent(rootId, ComponentType.LOD)!.applied).toBe(1);
    expect(level.castShadow).toBe(false);
    // Level 2 inherits level 1's
    placeCamera(1000);
    selectFrame();
    expect(level.visible).toBe(true);
    expect(level.castShadow).toBe(false);
    placeCamera(1);
    selectFrame();
    expect(body.castShadow).toBe(true);
  });

  test('below cullScreenSize the root is hidden (and so not evaluated); removing the LOD shows level 0', async () => {
    const { rootId, root, meshes } = await spawnAsync({
      lod: { ...TWO_LEVELS, cullScreenSize: 0.01 },
    });
    placeCamera(1000);
    selectFrame();
    expect(root.visible).toBe(false);
    placeCamera(100);
    selectFrame();
    expect(root.visible).toBe(true);
    expect(meshes[2].visible).toBe(true);
    removeMeshLod(rootId, world);
    expect([meshes[0].visible, meshes[2].visible]).toEqual([true, false]);
  });

  test("a level's geo and mat are warned and ignored", async () => {
    const { meshes } = await spawnAsync({
      lod: { levels: [{ screenSize: 0.5 }, { screenSize: 0, mat: 'levelTestMat' }] },
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("a level's geo and mat are ignored"));
    placeCamera(100);
    selectFrame();
    expect((meshes[2].material as THREE.Material).userData.id).toBe('levelTestAtlas');
  });

  test('an import without levels: every level shows its meshes (the LOD only culls)', async () => {
    const { rootId, meshes } = await spawnAsync({
      filter: (info) => !info.nodeName.includes('__lod'),
    });
    void setMeshLod(rootId, TWO_LEVELS, world);
    placeCamera(100);
    selectFrame();
    expect(world.getComponent(rootId, ComponentType.LOD)!.applied).toBe(1);
    expect(meshes.every((mesh) => mesh.visible)).toBe(true);
  });
});
