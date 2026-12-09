import * as THREE from 'three/webgpu';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import type { AppConfig } from '../../kernel/config/Config';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { saveBufferGeometry } from '../../kernel/assets/Geometry';
import { createMaterial } from '../../kernel/assets/Material';
import { parseCustomProps } from '../../kernel/assets/import/CustomProps';
import type {
  ImportedAssetManifest,
  ImportedGeometryInfo,
} from '../../kernel/assets/import/ImportTypes';
import { spawnImportedAsset } from '../../kernel/assets/import/SpawnImported';
import { createFeatureHost } from '../../kernel/init/Features';
import { createRootScene } from '../../kernel/scene/Scene';
import type { TransferableAnimation } from './AnimationGLTF';
import { animation } from './AnimationFeature';
import { writeBoneMatrices } from './AnimationEvaluate';
import { SKINNED_BOUNDS_MARGIN } from './SkinnedBounds';

// The import's skins and clips, as the import would have kept them (the extraction is
// AnimationGLTF.test.ts')
const state = vi.hoisted(() => ({ animation: null as TransferableAnimation | null }));
vi.mock(import('../../kernel/assets/import/ImportRegistry'), async (importOriginal) => ({
  ...(await importOriginal()),
  getImportedAnimation: (id: string) => (id === 'skinTest' ? state.animation : null),
}));

// A rig of two bones: hips at (0, 1, 0), its arm 1 m along +x. Its skin's inverse bind matrices
// are their rest world matrices inverted, so a vertex in the rig's space skins to itself at rest.
const HIPS_WORLD = new THREE.Matrix4().makeTranslation(0, 1, 0);
const ARM_WORLD = new THREE.Matrix4().makeTranslation(1, 1, 0);
/** A triangle on the arm, weighed to it alone */
const ARM_TRIANGLE = [1, 1, 0, 2, 1, 0, 1, 2, 0];

const createAnimation = (): TransferableAnimation => {
  const inverseBindMatrices = new Float32Array(32);
  HIPS_WORLD.clone().invert().toArray(inverseBindMatrices, 0);
  ARM_WORLD.clone().invert().toArray(inverseBindMatrices, 16);
  return {
    rig: {
      names: ['hips', 'arm'],
      nodeIndices: Int32Array.of(1, 2),
      parents: Int16Array.of(-1, 0),
      restTRS: Float32Array.of(0, 1, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 1, 1, 1, 1),
      morphOffsets: new Uint16Array(3),
      restWeights: new Float32Array(0),
    },
    skins: [{ name: 'body', joints: Int16Array.of(0, 1), inverseBindMatrices, primitives: [0] }],
    clips: [],
    primitiveNodes: Int16Array.of(-1),
    warnings: [],
  };
};

const createSkinnedGeometry = () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(ARM_TRIANGLE, 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array(12).fill(1), 4));
  geometry.setAttribute(
    'skinWeight',
    new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4)
  );
  return geometry;
};

const createInfo = (nodeName: string, geometryId: string): ImportedGeometryInfo => ({
  geometryId,
  importId: 'skinTest',
  nodeName,
  parentPath: [],
  // The skinned node's own offset (the extraction gives it): ignored, as glTF says
  transform: {
    position: { x: 5, y: 5, z: 5 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    scale: { x: 1, y: 1, z: 1 },
  },
  customProps: parseCustomProps({}),
  isDracoCompressed: false,
});

/** The skinned body and a plain prop beside it */
const MANIFEST: ImportedAssetManifest = {
  id: 'skinTest',
  fileName: 'skinTest.glb',
  textureIds: [],
  geometries: [createInfo('body', 'skinTest/body'), createInfo('prop', 'skinTest/prop')],
};

let world: ECSWorld;
beforeAll(() => {
  world = new ECSWorld();
  createRootScene();
  animation().install(createFeatureHost({} as AppConfig).ctx);
  saveBufferGeometry(createSkinnedGeometry(), { id: 'skinTest/body', isPersistent: true });
  saveBufferGeometry(new THREE.BoxGeometry(), { id: 'skinTest/prop', isPersistent: true });
  createMaterial({ id: 'skinTestMat', type: 'BASIC', params: {}, isPersistent: true });
});

afterEach(() => {
  world.clearWorld();
  vi.restoreAllMocks();
});

/** The body's vertices as three skins them on the CPU, in world space */
const skinWithThree = (mesh: THREE.SkinnedMesh) => {
  mesh.updateWorldMatrix(true, false);
  const out: number[] = [];
  const vertex = new THREE.Vector3();
  for (let i = 0; i < 3; i++) {
    mesh.getVertexPosition(i, vertex);
    out.push(...mesh.localToWorld(vertex).toArray());
  }
  return out;
};

const expectClose = (actual: ArrayLike<number>, expected: ArrayLike<number>) => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(actual[i]).toBeCloseTo(expected[i], 5);
};

const spawnAsync = async (params: Parameters<typeof spawnImportedAsset>[1] = {}) => {
  state.animation = createAnimation();
  const result = await spawnImportedAsset(MANIFEST, {
    material: 'skinTestMat',
    transform: { position: { x: 3, y: 0, z: 0 } },
    ...params,
  });
  const data = world.getComponent(result.animationEntityId!, ComponentType.ANIMATION)!;
  const body = world.getComponent(result.meshEntityIds[0], ComponentType.OBJECT3D)!.value;
  const prop = world.getComponent(result.meshEntityIds[1], ComponentType.OBJECT3D)!.value;
  return { result, data, body: body as THREE.SkinnedMesh, prop };
};

describe('a skinned import spawns as a skinned instance (animation())', () => {
  test('its skinned meshes in a root group at the root transform, the ANIMATION on the root', async () => {
    const { result, data, body, prop } = await spawnAsync();
    expect(body).toBeInstanceOf(THREE.SkinnedMesh);
    expect(prop).not.toBeInstanceOf(THREE.SkinnedMesh);
    // The root is a group of its own at the root transform; the body at identity in it, its node
    // offset ignored; the plain prop as before, at root ∘ node
    const root = world.getComponent(result.animationEntityId!, ComponentType.OBJECT3D)!.value;
    expect(root).toBeInstanceOf(THREE.Group);
    expect(root.position.toArray()).toEqual([3, 0, 0]);
    expect(body.parent).toBe(root);
    expect(body.position.toArray()).toEqual([0, 0, 0]);
    expect(prop.parent).not.toBe(root);
    expect(prop.position.toArray()).toEqual([8, 5, 5]);
    expect(result.groupEntityId).toBeUndefined();

    expect(data.importId).toBe('skinTest');
    expect(data.meshEntityIds).toEqual([result.meshEntityIds[0]]);
    expect(data.bones.map(({ name }) => name)).toEqual(['hips', 'arm']);
    expect(data.skeletons).toHaveLength(1);
    expect(body.skeleton).toBe(data.skeletons[0]);
    expect(body.bindMode).toBe(THREE.DetachedBindMode);
    expect(body.bindMatrix.equals(new THREE.Matrix4())).toBe(true);
    // Its bounds: the bind pose's, set, so three never skins it to measure it
    expect(body.frustumCulled).toBe(true);
    expect(body.boundingSphere!.center.toArray()).toEqual([1.5, 1.5, 0]);
    expect(body.boundingSphere!.radius).toBeCloseTo(Math.SQRT1_2 * SKINNED_BOUNDS_MARGIN, 5);
  });

  test("the bones are out of the scene graph, out of three's matrix updates, at the rest pose", async () => {
    const { data } = await spawnAsync();
    const [hips, arm] = data.bones;
    expect(hips.parent).toBeNull();
    expect(arm.parent).toBe(hips);
    for (const bone of data.bones) {
      expect(bone.matrixAutoUpdate).toBe(false);
      expect(bone.matrixWorldAutoUpdate).toBe(false);
    }
    // In the instance root's space (the rig's)
    expect(hips.matrixWorld.equals(HIPS_WORLD)).toBe(true);
    expect(arm.matrixWorld.equals(ARM_WORLD)).toBe(true);
    expect(Array.from(data.pose)).toEqual(Array.from(createAnimation().rig.restTRS));
  });

  test('three skins the rest pose to the bind pose, moved by the root (no bone write)', async () => {
    const { result, body } = await spawnAsync();
    const offset = (x: number) => ARM_TRIANGLE.map((v, i) => (i % 3 === 0 ? v + x : v));
    expectClose(skinWithThree(body), offset(3));
    const root = world.getComponent(result.animationEntityId!, ComponentType.OBJECT3D)!.value;
    root.position.x = -2;
    expectClose(skinWithThree(body), offset(-2));
  });

  test("a pose written into the bones skins as three's SkinnedMesh does", async () => {
    const { data, body } = await spawnAsync({ transform: undefined });
    // The arm turned 90° about z: its 1 m along +x now points up
    data.pose.set([0, 0, Math.SQRT1_2, Math.SQRT1_2], 13);
    writeBoneMatrices(data);
    expectClose(skinWithThree(body), [1, 1, 0, 1, 2, 0, 0, 1, 0]);
  });

  test('with group, the root is the spawn group', async () => {
    const { result, body } = await spawnAsync({ group: true });
    expect(result.animationEntityId).toBe(result.groupEntityId);
    const group = world.getComponent(result.groupEntityId!, ComponentType.OBJECT3D)!.value;
    expect(body.parent).toBe(group);
  });

  test("the root's delete disposes its skeletons", async () => {
    const dispose = vi.spyOn(THREE.Skeleton.prototype, 'dispose');
    const { result } = await spawnAsync();
    world.deleteEntity(result.animationEntityId!);
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
