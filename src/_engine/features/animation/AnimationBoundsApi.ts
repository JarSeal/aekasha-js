// An animated instance's bounds that follow its pose (p406 Phase 3, K11): `setAnimationBounds` on
// the entry, and the bounds state a ragdoll's stage uses too. Three-free (three's types only), so
// the calling scene's chunk takes no three code; the evaluator's chunk writes the spheres
// (`AnimationBounds.ts`).
import type * as THREE from 'three/webgpu';
import { getECSWorld, type ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { lwarn } from '../../utils/Logger';
import { BOUNDS_NUMBER, type AnimationBoundsState, type AnimationData } from './AnimationTypes';
import type { BoneRole } from './graph/AnimGraphTypes';
import { findSceneRigRoles } from './graph/AnimGraphSceneData';

/**
 * Bounds that follow an instance's pose: a sphere round the named bones each posed frame, in
 * place of the bind pose's sphere its skinned meshes get at the spawn.
 */
export type AnimationBoundsDef = {
  /** The bones the sphere holds, by bone name or humanoid role (the instance's graph's roles,
   * else its import's rig's): the ones that reach farthest, a chain's ends. */
  bones: readonly (string | BoneRole)[];
  /** How far past each bone the sphere reaches, metres (a bone is a joint, its mesh round it);
   * default 0.3. */
  margin?: number;
};

const DEFAULT_MARGIN = 0.3;

/**
 * The instance's bounds state, made with its meshes' spawn spheres when it has none.
 * @internal
 */
export const getAnimationBoundsState = (
  data: AnimationData,
  world: ECSWorld
): AnimationBoundsState => {
  if (data.bounds) return data.bounds;
  const meshes: THREE.SkinnedMesh[] = [];
  for (const entityId of data.meshEntityIds) {
    const object = world.getComponent(entityId, ComponentType.OBJECT3D)?.value as
      | THREE.SkinnedMesh
      | undefined;
    if (object?.isSkinnedMesh && object.boundingSphere) meshes.push(object);
  }
  const spawn = new Float64Array(meshes.length * 4);
  meshes.forEach(({ boundingSphere: { center, radius } }, i) => {
    spawn.set([center.x, center.y, center.z, radius], i * 4);
  });
  const numbers = new Float64Array(BOUNDS_NUMBER.IS_APPLIED + 1);
  numbers[BOUNDS_NUMBER.MARGIN] = DEFAULT_MARGIN;
  return (data.bounds = {
    meshes,
    spawn,
    levelSpawn: Float64Array.from(data.meshLevels?.sphere ?? [0, 0, 0, 0]),
    bones: null,
    numbers,
  });
};

/** The def's bones as rig indices, or the problem */
const resolveBones = (data: AnimationData, bones: AnimationBoundsDef['bones']) => {
  if (!bones.length) return 'no bones';
  const { names } = data.rig;
  const roles = data.graph?.roles ?? findSceneRigRoles(data.importId);
  const indices = new Int16Array(bones.length);
  for (let i = 0; i < bones.length; i++) {
    const bone = bones[i];
    let index = names.indexOf(bone);
    if (index < 0) {
      const name = roles?.[bone as BoneRole];
      if (name) index = names.indexOf(name);
    }
    if (index < 0) return `the bone "${bone}" is neither a bone of its rig nor a role it maps`;
    indices[i] = index;
  }
  return indices;
};

/**
 * Makes an animated instance's bounds follow its pose, for a rig reaching far from its bind pose
 * (a robot arm, a tentacle, a creature rearing): each frame it's posed, a sphere round `bones`
 * grown by `margin` is its skinned meshes' bounding sphere (the camera's and the shadows' culling)
 * and its animation LOD's. `null` puts the spawn's spheres back.
 * @param entityId the instance's entity (its `ANIMATION` root).
 * @param def the bones and margin; `null` for none.
 * @param world its ECS world; default the current one.
 * @returns false (warned) for an entity that isn't an animated instance with skinned meshes, a
 * simulated prop, a bone not found or a negative margin.
 * @remarks A ragdoll showing (`startRagdollAsync`) takes the bounds over with its capsules' sphere
 * until its blend back ends; these follow again after it. An instance an animation LOD holds keeps
 * its last sphere.
 * @example
 * ```ts
 * setAnimationBounds(armId, { bones: ['claw', 'base'], margin: 0.25 });
 * ```
 */
export const setAnimationBounds = (
  entityId: number,
  def: AnimationBoundsDef | null,
  world?: ECSWorld
) => {
  const ecs = world ?? getECSWorld();
  const data = ecs.getComponent(entityId, ComponentType.ANIMATION);
  const refuse = (problem: string) => {
    lwarn(`setAnimationBounds (entity ${entityId}): not set: ${problem}.`);
    return false;
  };
  if (!data) return refuse('not an animated instance');
  if (data.isSimulated) return refuse('a simulated prop (posed at the physics steps)');
  if (!def) {
    if (data.bounds) {
      data.bounds.bones = null;
      data.player.dirty = true;
    }
    return true;
  }
  const margin = def.margin ?? DEFAULT_MARGIN;
  if (!(margin >= 0)) return refuse(`its margin ${margin} isn't 0 or more`);
  const bones = resolveBones(data, def.bones);
  if (typeof bones === 'string') return refuse(bones);
  const bounds = getAnimationBoundsState(data, ecs);
  if (!bounds.meshes.length) return refuse('it has no skinned meshes');
  bounds.bones = bones;
  bounds.numbers[BOUNDS_NUMBER.MARGIN] = margin;
  data.player.dirty = true;
  return true;
};
