// An instance's skinned meshes as a ragdoll plan reads them (p406 Phase 2 section 3): its level-0
// meshes (a distant mesh level is the same body, coarser), their vertices as floats (the bounds'
// reader: a quantized position, an 8-bit weight denormalized) and their skeletons' joints and
// inverse binds, so the plan skins them as the bounds do. Read once per rig (the plan's cache
// calls it only on a miss), so it allocates.
import type * as THREE from 'three/webgpu';
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import type { AnimationData } from '../AnimationTypes';
import { readAttributeFloats } from '../SkinnedBounds';
import type { RagdollPlanMesh } from './RagdollPlan';

const MATRIX_FLOATS = 16;

/**
 * A skinned mesh's vertices and skin as a ragdoll plan reads them: its joints as indices into the
 * instance's bones, its skeleton's inverse binds. Undefined without its skin attributes, or a
 * joint that isn't one of `bones`.
 * @internal
 */
export const readRagdollMesh = (
  mesh: THREE.SkinnedMesh,
  boneIndices: ReadonlyMap<THREE.Bone, number>
): RagdollPlanMesh | undefined => {
  const { geometry, skeleton } = mesh;
  const position = geometry.getAttribute('position');
  const skinIndex = geometry.getAttribute('skinIndex');
  const skinWeight = geometry.getAttribute('skinWeight');
  if (!position || !skinIndex || !skinWeight || !skeleton) return undefined;
  const joints = new Int32Array(skeleton.bones.length);
  const inverseBindMatrices = new Float32Array(skeleton.bones.length * MATRIX_FLOATS);
  for (let j = 0; j < skeleton.bones.length; j++) {
    const bone = boneIndices.get(skeleton.bones[j]);
    if (bone === undefined) return undefined;
    joints[j] = bone;
    inverseBindMatrices.set(skeleton.boneInverses[j].elements, j * MATRIX_FLOATS);
  }
  return {
    positions: readAttributeFloats(position),
    skinIndex: readAttributeFloats(skinIndex),
    skinWeight: readAttributeFloats(skinWeight),
    joints,
    inverseBindMatrices,
  };
};

/**
 * An animated instance's skinned meshes at its mesh level 0 (every one, without levels) as a
 * ragdoll plan reads them, in `meshEntityIds`' order.
 * @internal
 */
export const readInstanceRagdollMeshes = (
  data: Pick<AnimationData, 'bones' | 'meshEntityIds' | 'meshLevels'>,
  world: ECSWorld
): RagdollPlanMesh[] => {
  const boneIndices = new Map(data.bones.map((bone, i) => [bone, i]));
  const meshes: RagdollPlanMesh[] = [];
  data.meshEntityIds.forEach((entityId, i) => {
    if ((data.meshLevels?.first[i] ?? 0) !== 0) return;
    const object = world.getComponent(entityId, ComponentType.OBJECT3D)?.value;
    if (!(object as THREE.SkinnedMesh | undefined)?.isSkinnedMesh) return;
    const mesh = readRagdollMesh(object as THREE.SkinnedMesh, boneIndices);
    if (mesh) meshes.push(mesh);
  });
  return meshes;
};
