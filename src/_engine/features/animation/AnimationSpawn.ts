// An animated import's instance (p382 Phase 2, E3, E7; Phase 4, E6): its bones, a skeleton per
// skin and the binding of its skinned meshes, the plain meshes that follow its nodes (a prop's
// pieces), and the `ANIMATION` component. Its own chunk, loaded by `spawnImportedAsset` before
// the first animated spawn creates anything, with the evaluator and the clip lookup
// (`AnimationEvaluate.ts`), which it sets as the animation runtime.
import * as THREE from 'three/webgpu';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { ImportAnimationSpawn } from '../../kernel/assets/import/ImportExtensions';
import {
  animationRuntime,
  writeBoneMatrices,
  writeMorphWeights,
  writePieces,
} from './AnimationEvaluate';
import { createAnimationPlayer } from './AnimationPlayer';
import { setAnimationRuntime } from './AnimationSystem';
import type { AnimationData, AnimationPiece, AnimationRig } from './AnimationTypes';
import { computeRigWorldMatrices } from './RigMatrices';
import { getSkinnedBoundingSphere } from './SkinnedBounds';

const MATRIX_FLOATS = 16;

/** The skinned meshes bind with identity: their vertices go into the rig's space (the instance
 * root's), and the root's own transform places them. */
const IDENTITY = new THREE.Matrix4();

/** A bone per rig node, parented as the rig is (the top ones parentless: the bones aren't in the
 * scene graph, so three's matrix traversal never visits them) */
const createBones = ({ names, parents }: AnimationRig) => {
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

/** Each piece's offset from its anchor, by geometry index, per rig (an import's instances share
 * its rig) */
const pieceOffsets = new WeakMap<AnimationRig, Map<number, Float32Array>>();

const _anchor = new THREE.Matrix4();
const _piece = new THREE.Matrix4();

/** A piece's matrix in its anchor's space: the anchor's rest matrix in the rig's space, inverted,
 * × the manifest's transform of the piece under the import root (with a pivot's dequantization
 * taken out, which the rig's rest of a node quantized in its own TRS keeps) */
const getPieceOffset = (
  rig: AnimationRig,
  restWorld: Float32Array,
  anchor: number,
  geometryIndex: number,
  {
    position: p,
    quaternion: q,
    scale: s,
  }: ImportAnimationSpawn['manifest']['geometries'][number]['transform']
) => {
  let byGeometry = pieceOffsets.get(rig);
  if (!byGeometry) pieceOffsets.set(rig, (byGeometry = new Map()));
  let offset = byGeometry.get(geometryIndex);
  if (offset) return offset;
  _piece.compose(
    new THREE.Vector3(p.x, p.y, p.z),
    new THREE.Quaternion(q.x, q.y, q.z, q.w),
    new THREE.Vector3(s.x, s.y, s.z)
  );
  _anchor.fromArray(restWorld, anchor * MATRIX_FLOATS).invert();
  offset = new Float32Array(MATRIX_FLOATS);
  _piece.premultiply(_anchor).toArray(offset);
  byGeometry.set(geometryIndex, offset);
  return offset;
};

/**
 * Makes an animated import's spawned instance (the import extension's instance spawn): one set of
 * bones for the instance, a skeleton per skin over them, each skinned mesh bound to its skin's
 * skeleton (identity bind matrix, `detached`: its bone matrices are in the instance root's space,
 * so moving the root moves the skin without a bone write) with its bounding sphere (its bind
 * pose's, grown by a margin); each plain piece following its anchor; the rest pose's bone
 * matrices, pieces and morph target weights written once, and the `ANIMATION` component on the
 * root entity.
 * @internal
 */
export const spawnAnimatedInstance = ({
  importId,
  animation,
  rootEntityId,
  meshes,
  pieces: spawnedPieces,
  manifest,
  world,
}: ImportAnimationSpawn) => {
  // Before the instance exists: the system evaluates it and the player finds clips from now on
  setAnimationRuntime(animationRuntime);
  const { rig, skins } = animation;
  const root = world.getComponent(rootEntityId, ComponentType.OBJECT3D)!.value;
  // A prop's nodes are no bones: its pieces follow them
  const bones = skins.length ? createBones(rig) : [];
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
  /** Its node's morph target weights become a mesh's influences (three sized them for its
   * geometry) */
  const addMorphMesh = (mesh: THREE.Mesh, geometryIndex: number) => {
    const node = animation.primitiveNodes[geometryIndex] ?? -1;
    if (node >= 0 && rig.morphOffsets[node + 1] > rig.morphOffsets[node]) {
      if (mesh.morphTargetInfluences?.length) morphMeshes.push({ node, mesh });
    }
  };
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
    addMorphMesh(mesh, geometryIndex);
  }

  const worldMatrices = new Float32Array(rig.names.length * MATRIX_FLOATS);
  const pieces: AnimationPiece[] = [];
  if (spawnedPieces.length) {
    computeRigWorldMatrices(rig.parents, rig.restTRS, worldMatrices);
    for (const { entityId, object, geometryIndex } of spawnedPieces) {
      const anchor = animation.primitiveAnchors[geometryIndex];
      const { transform } = manifest.geometries[geometryIndex];
      pieces.push({
        entityId,
        object,
        anchor,
        offset: getPieceOffset(rig, worldMatrices, anchor, geometryIndex, transform),
        isInRoot: object.parent === root,
      });
      if ((object as THREE.Mesh).isMesh) addMorphMesh(object as THREE.Mesh, geometryIndex);
    }
  }

  const data: AnimationData = {
    importId,
    root,
    rig,
    bones,
    skeletons,
    meshEntityIds: meshes.map(({ entityId }) => entityId),
    pose: rig.restTRS.slice(),
    worldMatrices,
    morphWeights: rig.restWeights.slice(),
    morphMeshes,
    pieces,
    hasWorldPieces: pieces.some(({ isInRoot }) => !isInRoot),
    rootMatrix: new Float32Array(MATRIX_FLOATS),
    player: createAnimationPlayer(),
  };
  writeBoneMatrices(data);
  if (pieces.length) writePieces(data, world);
  writeMorphWeights(data);
  world.addComponent(rootEntityId, ComponentType.ANIMATION, data);
};
