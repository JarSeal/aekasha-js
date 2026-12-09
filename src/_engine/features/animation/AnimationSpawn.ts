// A skinned import's instance (p382 Phase 2, E3, E7): its bones, a skeleton per skin and the
// binding of its skinned meshes, and the `ANIMATION` component. Its own chunk, loaded by
// `spawnImportedAsset` before the first skinned spawn creates anything, with the evaluator and the
// clip lookup (`AnimationEvaluate.ts`), which it sets as the animation runtime.
import * as THREE from 'three/webgpu';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { ImportSkinsSpawn } from '../../kernel/assets/import/ImportExtensions';
import { animationRuntime, writeBoneMatrices, writeMorphWeights } from './AnimationEvaluate';
import { createAnimationPlayer } from './AnimationPlayer';
import { setAnimationRuntime } from './AnimationSystem';
import type { AnimationData } from './AnimationTypes';
import { getSkinnedBoundingSphere } from './SkinnedBounds';

const MATRIX_FLOATS = 16;

/** The skinned meshes bind with identity: their vertices go into the rig's space (the instance
 * root's), and the root's own transform places them. */
const IDENTITY = new THREE.Matrix4();

/** A bone per rig node, parented as the rig is (the top ones parentless: the bones aren't in the
 * scene graph, so three's matrix traversal never visits them) */
const createBones = ({ names, parents }: ImportSkinsSpawn['animation']['rig']) => {
  const bones: THREE.Bone[] = [];
  for (let i = 0; i < names.length; i++) {
    const bone = new THREE.Bone();
    bone.name = names[i];
    // Their matrices are written from the pose, never composed from position / quaternion / scale
    bone.matrixAutoUpdate = false;
    bone.matrixWorldAutoUpdate = false;
    if (parents[i] >= 0) bones[parents[i]].add(bone);
    bones.push(bone);
  }
  return bones;
};

/**
 * Binds a skinned import's spawned instance (the import extension's skin spawn): one set of bones
 * for the instance, a skeleton per skin over them, each skinned mesh bound to its skin's skeleton
 * (identity bind matrix, `detached`: its bone matrices are in the instance root's space, so moving
 * the root moves the skin without a bone write) with its bounding sphere (its bind pose's, grown
 * by a margin), the rest pose's bone matrices and morph target weights written once, and the `ANIMATION`
 * component on the root entity.
 * @internal
 */
export const spawnSkinnedInstance = ({
  importId,
  animation,
  rootEntityId,
  meshes,
  world,
}: ImportSkinsSpawn) => {
  // Before the instance exists: the system evaluates it and the player finds clips from now on
  setAnimationRuntime(animationRuntime);
  const { rig, skins } = animation;
  const bones = createBones(rig);
  const skeletons = skins.map(({ joints, inverseBindMatrices }) => {
    const boneInverses: THREE.Matrix4[] = [];
    for (let j = 0; j < joints.length; j++) {
      boneInverses.push(new THREE.Matrix4().fromArray(inverseBindMatrices, j * MATRIX_FLOATS));
    }
    return new THREE.Skeleton(
      Array.from(joints, (joint) => bones[joint]),
      boneInverses
    );
  });

  const morphMeshes: AnimationData['morphMeshes'][number][] = [];
  const skinByGeometry = new Map<number, number>();
  skins.forEach(({ primitives }, s) => {
    for (const geometryIndex of primitives) skinByGeometry.set(geometryIndex, s);
  });
  for (const { mesh, geometryIndex } of meshes) {
    const skin = skinByGeometry.get(geometryIndex)!;
    mesh.bindMode = THREE.DetachedBindMode;
    mesh.bind(skeletons[skin], IDENTITY);
    // Set, so three's culling (the camera's and the shadows') never skins it on the CPU itself,
    // and the engine's culling measures it
    mesh.boundingSphere = getSkinnedBoundingSphere(mesh.geometry, rig, skins[skin]).clone();
    // Its node's morph target weights become its influences (three sized them for its geometry)
    const node = animation.primitiveNodes[geometryIndex] ?? -1;
    if (node >= 0 && rig.morphOffsets[node + 1] > rig.morphOffsets[node]) {
      if (mesh.morphTargetInfluences?.length) morphMeshes.push({ node, mesh });
    }
  }

  const data: AnimationData = {
    importId,
    rig,
    bones,
    skeletons,
    meshEntityIds: meshes.map(({ entityId }) => entityId),
    pose: rig.restTRS.slice(),
    worldMatrices: new Float32Array(rig.names.length * MATRIX_FLOATS),
    morphWeights: rig.restWeights.slice(),
    morphMeshes,
    player: createAnimationPlayer(),
  };
  writeBoneMatrices(data);
  writeMorphWeights(data);
  world.addComponent(rootEntityId, ComponentType.ANIMATION, data);
};
