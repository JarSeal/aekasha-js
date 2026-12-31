// An animated import's instance (p382 Phase 2, E3, E7; Phase 4, E6): its bones, a skeleton per
// skin and the binding of its skinned meshes, the plain meshes that follow its nodes (a prop's
// pieces), and the `ANIMATION` component. Its own chunk, loaded by `spawnImportedAsset` before
// the first animated spawn creates anything, with the evaluator and the clip lookup
// (`AnimationEvaluate.ts`), which it sets as the animation runtime.
import * as THREE from 'three/webgpu';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { ECSWorld } from '../../kernel/ecs/ECS';
import type { ImportAnimationSpawn } from '../../kernel/assets/import/ImportExtensions';
import { getImportedAnimation } from '../../kernel/assets/import/ImportRegistry';
import { lwarn } from '../../utils/Logger';
import { RigidBodyTypeAPI } from '../physics/types/PhysicsBodyTypes';
import {
  viewBoneMatrices,
  writeBoneMatrices,
  writeMorphWeights,
  writePieces,
} from './AnimationEvaluate';
import { createAnimationPlayer } from './AnimationPlayer';
import { animationRuntime } from './AnimationRuntime';
import { createStepHistory, initBodyPiece, readRootStepPose } from './AnimationStep';
import { setAnimationRuntime } from './AnimationSystem';
import type { AnimationData, AnimationPiece, AnimationRig } from './AnimationTypes';
import { CLIP_TRACK_PATH, readClipBuffer } from './ClipFormat';
import type { TransferableSkin } from './AnimationGLTF';
import { areMatricesAffine, computeRigWorldMatrices, computeSkinMatrices } from './RigMatrices';
import { getSkinnedBoundingSphere, getSkinnedRestBox } from './SkinnedBounds';
import {
  createMeshLevels,
  registerAnimationMeshLodTarget,
  showMeshLevel,
} from './AnimationMeshLevels';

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

/** Whether a skin's inverse bind matrices are affine, per skin (an import's instances share it) */
const affineSkins = new WeakMap<TransferableSkin, boolean>();

// p388 Phase 3: three's update made the same matrices from the bones' `matrixWorld`s with its
// `Matrix4` maths, every frame a skeleton was drawn (6.4 µs a UAL skeleton, 19 µs an MPFB one on
// the M2, 22 % and 49 % of the animation's time). This one is the affine product on the
// instance's arrays, and only after a pose was written: a held pose costs nothing.
/**
 * Replaces a skeleton's `update` (three's skinning calls it once a frame per skeleton drawn, in
 * any pass, right after copying the matrices into `previousBoneMatrices` for motion vectors) with
 * its skin's matrices written straight from the instance's `worldMatrices` into `boneMatrices`
 * (`computeSkinMatrices`), when `writeBoneMatrices` has written them since its last write. A
 * skin whose inverse binds aren't affine (glTF forbids it) keeps three's update, warned.
 */
const useSkinMatrixUpdate = (
  skeleton: THREE.Skeleton,
  data: AnimationData,
  skin: TransferableSkin,
  importId: string
) => {
  let isAffine = affineSkins.get(skin);
  if (isAffine === undefined) {
    isAffine = areMatricesAffine(skin.inverseBindMatrices);
    affineSkins.set(skin, isAffine);
    if (!isAffine) {
      lwarn(
        `spawnImportedAsset: import "${importId}": a skin's inverse bind matrices aren't affine (a bottom row isn't 0, 0, 0, 1, which glTF requires): its skeletons use three's slower update.`
      );
    }
  }
  if (!isAffine) return;
  const { joints, inverseBindMatrices } = skin;
  let writtenVersion = -1;
  skeleton.update = function updateSkinMatrices(this: THREE.Skeleton) {
    if (writtenVersion === data.matricesVersion) return;
    writtenVersion = data.matricesVersion;
    computeSkinMatrices(data.worldMatrices, joints, inverseBindMatrices, this.boneMatrices!);
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  };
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
 * pose's, grown by a margin), each skeleton's update writing its skin's matrices from the
 * instance's (`useSkinMatrixUpdate`); its distant levels' skinned meshes (`<mesh>__lod<n>`)
 * hidden until a `LOD` on its root shows them (`AnimationMeshLevels.ts`); each plain piece following its anchor; the rest pose's bone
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
  // Before the instance exists: the system evaluates it and the player finds clips from now on,
  // and a LOD on its root shows its mesh levels
  setAnimationRuntime(animationRuntime);
  registerAnimationMeshLodTarget();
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
  let restHeight = 0;
  for (const { mesh, geometryIndex } of meshes) {
    const skin = skinByGeometry.get(geometryIndex)!;
    mesh.bindMode = THREE.DetachedBindMode;
    mesh.bind(skeletons[skin], IDENTITY);
    // Set, so three's culling (the camera's and the shadows') never skins it on the CPU itself,
    // and the engine's culling measures it; a distant level's is its own
    mesh.boundingSphere = getSkinnedBoundingSphere(mesh.geometry, rig, skins[skin]).clone();
    // The base's height: a distant level's leaves the mount's fit alone
    if (!(animation.primitiveLevels?.[geometryIndex] ?? 0)) {
      restHeight = Math.max(restHeight, getSkinnedRestBox(mesh.geometry, rig, skins[skin]).max.y);
    }
    addMorphMesh(mesh, geometryIndex);
  }
  const meshLevels = meshes.length ? createMeshLevels(animation, meshes) : undefined;

  const worldMatrices = new Float32Array(rig.names.length * MATRIX_FLOATS);
  viewBoneMatrices(bones, worldMatrices);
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
        body: null,
        target: new Float64Array(7),
        platform: null,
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
    skinFrame: meshes.find((_, i) => meshLevels?.first[i] === 0)?.mesh ?? root,
    pose: rig.restTRS.slice(),
    worldMatrices,
    matricesVersion: 0,
    frameAdvance: new Float64Array(1),
    morphWeights: rig.restWeights.slice(),
    morphMeshes,
    pieces,
    hasWorldPieces: pieces.some(({ isInRoot }) => !isInRoot),
    rootMatrix: new Float32Array(MATRIX_FLOATS),
    isSimulated: false,
    stepHistory: null,
    rootStepPose: new Float64Array(7),
    player: createAnimationPlayer(),
    restHeight,
    meshLevels,
  };
  // Level 0 shown, the distant levels hidden, before any frame draws them
  showMeshLevel(data, 0, world);
  skeletons.forEach((skeleton, s) => useSkinMatrixUpdate(skeleton, data, skins[s], importId));
  writeBoneMatrices(data);
  if (pieces.length) writePieces(data, world);
  writeMorphWeights(data);
  world.addComponent(rootEntityId, ComponentType.ANIMATION, data);
};

const BODY_TYPE_NAMES: Record<number, string> = {
  [RigidBodyTypeAPI.Dynamic]: 'DYNAMIC',
  [RigidBodyTypeAPI.Fixed]: 'FIXED',
  [RigidBodyTypeAPI.KinematicVelocityBased]: 'VELO_BASED',
};

/** The rig nodes the import's own clips move (a translation, rotation or scale track), with
 * every node under one */
const getClipMovedNodes = (importId: string, parents: Int16Array) => {
  const moved = new Uint8Array(parents.length);
  for (const { buffer } of getImportedAnimation(importId)?.clips ?? []) {
    for (const { target, path } of readClipBuffer(buffer).tracks) {
      if (path !== CLIP_TRACK_PATH.WEIGHTS) moved[target] = 1;
    }
  }
  // Parents come first
  for (let i = 0; i < parents.length; i++) if (parents[i] >= 0 && moved[parents[i]]) moved[i] = 1;
  return moved;
};

// p382 Phase 4 (E6)
/**
 * Takes the bodies the physics spawn gave an instance's pieces (the import extension's, after
 * `spawnPhysics`): a piece with a `POS_BASED` body is moved at the steps by kinematic targets,
 * which makes the instance simulated (`AnimationStep.ts`); a piece with another body is left to
 * physics (out of the pieces), warned when the import's clips move its node.
 * @internal
 */
export const attachAnimationBodies = (rootEntityId: number, world: ECSWorld) => {
  const data = world.getComponent(rootEntityId, ComponentType.ANIMATION);
  if (!data?.pieces.length) return;
  let moved: Uint8Array | null = null;
  const leftOut: string[] = [];
  const kept = data.pieces.filter((piece) => {
    const body = world.getRigidBody(piece.entityId);
    if (!body) return true;
    const type = body.bodyTypeSync();
    if (type === RigidBodyTypeAPI.KinematicPositionBased) {
      piece.body = body;
      initBodyPiece(piece, world);
      return true;
    }
    moved ??= getClipMovedNodes(data.importId, data.rig.parents);
    if (moved[piece.anchor]) {
      leftOut.push(
        `${piece.object.name || data.rig.names[piece.anchor]} (${BODY_TYPE_NAMES[type] ?? type})`
      );
    }
    return false;
  });
  if (leftOut.length) {
    lwarn(
      `spawnImportedAsset: import "${data.importId}": a clip moves the node(s) of ${leftOut.join(', ')}, whose body isn't POS_BASED: left to physics (neither its mesh nor its collider follows the clip). Give it rigidType POS_BASED to follow.`
    );
  }
  data.pieces = kept;
  data.hasWorldPieces = kept.some(({ isInRoot }) => !isInRoot);
  if (!kept.some(({ body }) => body)) return;
  data.isSimulated = true;
  data.stepHistory = createStepHistory(data);
  readRootStepPose(world, rootEntityId, data);
};
