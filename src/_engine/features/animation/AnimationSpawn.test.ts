import * as THREE from 'three/webgpu';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

// The warnings are checked
const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));
import type { AppConfig } from '../../kernel/config/Config';
import { deleteECSWorld, ECSWorld } from '../../kernel/ecs/ECS';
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
import type { AnimationData } from './AnimationTypes';
import { animation } from './AnimationFeature';
import { writeBoneMatrices, writePieces } from './AnimationEvaluate';
import { pauseAnimation, playClip } from './AnimationPlayer';
import { animationSystem, getAnimationInstances } from './AnimationSystem';
import { CLIP_INTERPOLATION, CLIP_TRACK_PATH, writeClipBuffer } from './ClipFormat';
import { SKINNED_BOUNDS_MARGIN } from './SkinnedBounds';

// The import's skins and clips, as the import would have kept them (the extraction is
// AnimationGLTF.test.ts')
const state = vi.hoisted(() => ({
  animation: null as TransferableAnimation | null,
  prop: null as TransferableAnimation | null,
}));
vi.mock(import('../../kernel/assets/import/ImportRegistry'), async (importOriginal) => ({
  ...(await importOriginal()),
  getImportedAnimation: (id: string) =>
    id === 'skinTest' ? state.animation : id === 'propTest' ? state.prop : null,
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
    primitiveAnchors: Int16Array.of(-1, -1),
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

const createInfo = (
  nodeName: string,
  geometryId: string,
  // The skinned node's own offset (the extraction gives it): ignored, as glTF says
  position = { x: 5, y: 5, z: 5 },
  importId = 'skinTest'
): ImportedGeometryInfo => ({
  geometryId,
  importId,
  nodeName,
  parentPath: [],
  transform: {
    position,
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
  // The prop's lid has a morph target
  const lid = new THREE.BoxGeometry();
  lid.morphAttributes.position = [lid.getAttribute('position').clone()];
  saveBufferGeometry(lid, { id: 'propTest/lid', isPersistent: true });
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

  // p383 V1: an editor view's preview world, evaluated by the view
  test("in another world it's an instance of that world, disposed with it", async () => {
    const dispose = vi.spyOn(THREE.Skeleton.prototype, 'dispose');
    const preview = new ECSWorld({ id: 'skinTestPreview', applyGlobalPlugins: false });
    state.animation = createAnimation();
    const { animationEntityId, meshEntityIds } = await spawnImportedAsset(MANIFEST, {
      material: 'skinTestMat',
      group: true,
      world: preview,
    });
    const data = preview.getComponent(animationEntityId!, ComponentType.ANIMATION)!;
    const body = preview.getComponent(meshEntityIds[0], ComponentType.OBJECT3D)!.value;
    expect(body.parent).toBe(data.root);
    expect(getAnimationInstances(preview).data).toEqual([data]);
    expect(getAnimationInstances(world).data).toEqual([]);
    expect(world.getEntityCount()).toBe(0);
    deleteECSWorld(preview.id);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(getAnimationInstances(preview).data).toEqual([]);
  });

  test("the root's delete disposes its skeletons", async () => {
    const dispose = vi.spyOn(THREE.Skeleton.prototype, 'dispose');
    const { result } = await spawnAsync();
    world.deleteEntity(result.animationEntityId!);
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});

// p388 Phase 3
describe("the skeletons' update writes the skin's matrices from the instance's (animation())", () => {
  /** A pose of both bones turned, the hips moved and scaled */
  const writePose = (data: AnimationData, angle: number) => {
    const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(angle, 0.3, -angle));
    data.pose.set([0.2, 1.1, -0.4, ...turn.toArray(), 1, 1.2, 0.9], 0);
    data.pose.set(turn.invert().toArray(), 13);
    writeBoneMatrices(data);
  };
  /** Three's own update of the same bones and inverses */
  const updateWithThree = (skeleton: THREE.Skeleton) => {
    const copy = new THREE.Skeleton(skeleton.bones, skeleton.boneInverses);
    THREE.Skeleton.prototype.update.call(copy);
    return Array.from(copy.boneMatrices!, (v) => v + 0);
  };

  test("its own update, writing three's floats", async () => {
    const { data, body } = await spawnAsync();
    const [skeleton] = data.skeletons;
    expect(skeleton.update).not.toBe(THREE.Skeleton.prototype.update);
    for (const angle of [0, 0.4, -1.3]) {
      writePose(data, angle);
      skeleton.update();
      expect(Array.from(body.skeleton.boneMatrices!, (v) => v + 0)).toEqual(
        updateWithThree(skeleton)
      );
    }
  });

  test("only once a pose was written since its last: a held pose isn't written again", async () => {
    const { data } = await spawnAsync();
    const [skeleton] = data.skeletons;
    writePose(data, 0.4);
    skeleton.update();
    skeleton.boneMatrices!.fill(7);
    skeleton.update();
    expect(skeleton.boneMatrices!.every((v) => v === 7)).toBe(true);
    writePose(data, 0.4);
    skeleton.update();
    expect(Array.from(skeleton.boneMatrices!, (v) => v + 0)).toEqual(updateWithThree(skeleton));
  });

  test("three's copy for motion vectors keeps the last frame's matrices", async () => {
    const { data } = await spawnAsync();
    const [skeleton] = data.skeletons;
    // As three's skinning does each frame a skeleton is drawn: the copy, then the update
    skeleton.previousBoneMatrices = new Float32Array(skeleton.boneMatrices!);
    const drawFrame = () => {
      skeleton.previousBoneMatrices!.set(skeleton.boneMatrices!);
      skeleton.update();
    };
    writePose(data, 0.4);
    drawFrame();
    const first = updateWithThree(skeleton);
    writePose(data, -0.9);
    drawFrame();
    expect(Array.from(skeleton.previousBoneMatrices, (v) => v + 0)).toEqual(first);
    expect(Array.from(skeleton.boneMatrices!, (v) => v + 0)).toEqual(updateWithThree(skeleton));
    // Held: both the same
    drawFrame();
    expect(Array.from(skeleton.previousBoneMatrices)).toEqual(Array.from(skeleton.boneMatrices!));
  });

  test("a bone texture (three's path for a skeleton too large for a uniform buffer) is flagged when written", async () => {
    const { data } = await spawnAsync();
    const [skeleton] = data.skeletons;
    skeleton.computeBoneTexture();
    const { boneTexture } = skeleton;
    writePose(data, 0.4);
    const version = boneTexture!.version;
    skeleton.update();
    expect(boneTexture!.version).toBe(version + 1);
    expect(Array.from(skeleton.boneMatrices!.subarray(0, 32), (v) => v + 0)).toEqual(
      updateWithThree(skeleton)
    );
    skeleton.update();
    expect(boneTexture!.version).toBe(version + 1);
  });

  test("a skin whose inverse binds aren't affine keeps three's update, warned", async () => {
    warn.mockClear();
    const animation = createAnimation();
    animation.skins[0].inverseBindMatrices[15] = 2;
    state.animation = animation;
    const { animationEntityId } = await spawnImportedAsset(MANIFEST, { material: 'skinTestMat' });
    const data = world.getComponent(animationEntityId!, ComponentType.ANIMATION)!;
    expect(data.skeletons[0].update).toBe(THREE.Skeleton.prototype.update);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain("aren't affine");
  });
});

// p382 Phase 4: a prop (no skin) whose nodes a clip moves. Its rig: `base` (a top node at the
// import root's origin) and its child `lid` 1 m up; `open` moves the base 1 m along +x and turns
// the lid -90° about x in its 1 s, and weighs the lid's one morph target (0.25 at rest) to 1.
// Its pieces: the base's mesh, the lid's own (its node, with the morph target) and a handle that
// no clip moves under the lid, 0.5 m along +z; and a floor outside the rig.
const turnX = (degrees: number) =>
  new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(1, 0, 0), (degrees * Math.PI) / 180)
    .toArray();

const createProp = (): TransferableAnimation => {
  const keys = Float32Array.of(0, 1);
  const linear = CLIP_INTERPOLATION.LINEAR;
  return {
    rig: {
      names: ['base', 'lid'],
      nodeIndices: Int32Array.of(0, 1),
      parents: Int16Array.of(-1, 0),
      restTRS: Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 1, 0, 0, 0, 0, 1, 1, 1, 1),
      morphOffsets: Uint16Array.of(0, 0, 1),
      restWeights: Float32Array.of(0.25),
    },
    skins: [],
    clips: [
      {
        name: 'open',
        buffer: writeClipBuffer([
          {
            target: 0,
            path: CLIP_TRACK_PATH.TRANSLATION,
            interpolation: linear,
            times: keys,
            values: Float32Array.of(0, 0, 0, 1, 0, 0),
          },
          {
            target: 1,
            path: CLIP_TRACK_PATH.ROTATION,
            interpolation: linear,
            times: keys,
            values: Float32Array.of(...turnX(0), ...turnX(-90)),
          },
          {
            target: 1,
            path: CLIP_TRACK_PATH.WEIGHTS,
            interpolation: linear,
            times: keys,
            values: Float32Array.of(0, 1),
          },
        ]),
      },
    ],
    primitiveNodes: Int16Array.of(0, 1, -1, -1),
    primitiveAnchors: Int16Array.of(0, 1, 1, -1),
    warnings: [],
  };
};

const PROP_MANIFEST: ImportedAssetManifest = {
  id: 'propTest',
  fileName: 'propTest.glb',
  textureIds: [],
  geometries: [
    createInfo('base', 'skinTest/prop', { x: 0, y: 0, z: 0 }, 'propTest'),
    createInfo('lid', 'propTest/lid', { x: 0, y: 1, z: 0 }, 'propTest'),
    createInfo('handle', 'skinTest/prop', { x: 0, y: 1, z: 0.5 }, 'propTest'),
    createInfo('floor', 'skinTest/prop', { x: 0, y: -1, z: 0 }, 'propTest'),
  ],
};

const spawnPropAsync = async (params: Parameters<typeof spawnImportedAsset>[1] = {}) => {
  state.prop = createProp();
  const result = await spawnImportedAsset(PROP_MANIFEST, {
    material: 'skinTestMat',
    transform: { position: { x: 3, y: 0, z: 0 } },
    ...params,
  });
  const object = (i: number) =>
    world.getComponent(result.meshEntityIds[i], ComponentType.OBJECT3D)!.value as THREE.Mesh;
  const data = world.getComponent(result.animationEntityId!, ComponentType.ANIMATION)!;
  return { result, data, base: object(0), lid: object(1), handle: object(2), floor: object(3) };
};

describe("a prop's pieces follow its nodes (animation())", () => {
  test('an instance without bones: its pieces, their anchors and offsets, the floor left out', async () => {
    const { result, data, base, lid, handle, floor } = await spawnPropAsync();
    const root = world.getComponent(result.animationEntityId!, ComponentType.OBJECT3D)!.value;
    expect(root.position.toArray()).toEqual([3, 0, 0]);
    expect(data.bones).toEqual([]);
    expect(data.skeletons).toEqual([]);
    expect(data.pieces.map(({ entityId }) => entityId)).toEqual(result.meshEntityIds.slice(0, 3));
    expect(data.pieces.map(({ anchor }) => anchor)).toEqual([0, 1, 1]);
    expect(Array.from(data.pieces[2].offset)).toEqual(
      new THREE.Matrix4().makeTranslation(0, 0, 0.5).toArray()
    );
    // Top-level entities, at the rest pose: where a plain spawn puts them
    for (const piece of [base, lid, handle, floor]) expect(piece.parent).not.toBe(root);
    expectClose(base.position.toArray(), [3, 0, 0]);
    expectClose(lid.position.toArray(), [3, 1, 0]);
    expectClose(handle.position.toArray(), [3, 1, 0.5]);
    expectClose(floor.position.toArray(), [3, -1, 0]);
    // The lid's node's morph target weight at rest
    expect(data.morphMeshes.map(({ mesh }) => mesh)).toEqual([lid]);
    expect(lid.morphTargetInfluences).toEqual([0.25]);
  });

  test('a clip moves the pieces (not in place: the base moves along x) and weighs the lid', async () => {
    const { result, base, lid, handle, floor } = await spawnPropAsync();
    expect(playClip(result.animationEntityId!, 'open', { loop: 'ONCE' })).toBe(true);
    animationSystem(world, 0.25);
    animationSystem(world, 0.25);
    expectClose(base.position.toArray(), [3.5, 0, 0]);
    expectClose(lid.position.toArray(), [3.5, 1, 0]);
    expectClose(lid.quaternion.toArray(), turnX(-45));
    // 0.5 m along the lid's z, turned -45° about x with it
    const half = 0.5 * Math.SQRT1_2;
    expectClose(handle.position.toArray(), [3.5, 1 + half, half]);
    expectClose(handle.quaternion.toArray(), turnX(-45));
    expectClose(floor.position.toArray(), [3, -1, 0]);
    expect(lid.morphTargetInfluences![0]).toBeCloseTo(0.5, 5);
    // Gameplay code's pose: the TRANSFORM
    const transform = world.getComponent(result.meshEntityIds[2], ComponentType.TRANSFORM)!;
    expectClose(transform.position.toArray(), handle.position.toArray());
    expectClose(transform.quaternion.toArray(), handle.quaternion.toArray());
  });

  test('moving the root moves the pieces, the clip paused or not', async () => {
    const { result, base, handle } = await spawnPropAsync();
    playClip(result.animationEntityId!, 'open', { loop: 'ONCE', from: 0.5 });
    pauseAnimation(result.animationEntityId!);
    animationSystem(world, 0.25);
    expectClose(base.position.toArray(), [3.5, 0, 0]);
    const root = world.getComponent(result.animationEntityId!, ComponentType.OBJECT3D)!.value;
    root.position.set(0, 2, 0);
    animationSystem(world, 0.25);
    expectClose(base.position.toArray(), [0.5, 2, 0]);
    const half = 0.5 * Math.SQRT1_2;
    expectClose(handle.position.toArray(), [0.5, 3 + half, half]);
  });

  test("with group, the pieces are the group's children, posed in its space", async () => {
    const { result, data, base, handle } = await spawnPropAsync({ group: true });
    expect(result.animationEntityId).toBe(result.groupEntityId);
    const group = world.getComponent(result.groupEntityId!, ComponentType.OBJECT3D)!.value;
    expect(base.parent).toBe(group);
    expect(data.pieces.every(({ isInRoot }) => isInRoot)).toBe(true);
    playClip(result.animationEntityId!, 'open', { loop: 'ONCE', from: 1 });
    animationSystem(world, 0.25);
    expectClose(base.position.toArray(), [1, 0, 0]);
    // The lid at -90°: its +z is now +y
    expectClose(handle.position.toArray(), [1, 1.5, 0]);
  });

  test("a rigid mesh under a skinned rig's joint follows the joint", async () => {
    state.animation = createAnimation();
    // The plain prop is under the arm (its transform under the import root: (5, 5, 5))
    state.animation.primitiveAnchors = Int16Array.of(-1, 1);
    const result = await spawnImportedAsset(MANIFEST, {
      material: 'skinTestMat',
      transform: { position: { x: 3, y: 0, z: 0 } },
    });
    const data = world.getComponent(result.animationEntityId!, ComponentType.ANIMATION)!;
    const prop = world.getComponent(result.meshEntityIds[1], ComponentType.OBJECT3D)!.value;
    expect(data.pieces.map(({ anchor }) => anchor)).toEqual([1]);
    expectClose(prop.position.toArray(), [8, 5, 5]);
    // The arm turned 90° about z, about its rest place (1, 1, 0): (4, 4, 5) from it goes to
    // (-4, 4, 5)
    data.pose.set([0, 0, Math.SQRT1_2, Math.SQRT1_2], 13);
    writeBoneMatrices(data);
    writePieces(data, world);
    expectClose(prop.position.toArray(), [3 + 1 - 4, 1 + 4, 5]);
  });
});
