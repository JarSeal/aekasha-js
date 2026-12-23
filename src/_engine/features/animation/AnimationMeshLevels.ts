// An animated instance's mesh levels (p388 Phase 5 section 4): an import's skinned
// `<mesh>__lod<n>`, which the extraction pairs with its base (`AnimationGLTF.ts`), is spawned as a
// skinned mesh of its own beside the base's, on its own skin's skeleton over the instance's bones
// (the asset pipeline's quantization gives each mesh its own inverse binds), and hidden by
// `TAG_LOD_CULLED` until its level shows. A `LOD` on the instance's root (`setMeshLod`, the spawn's
// `lod`) picks the level through this module's LOD target: level `n` shows each base's finest
// level at or below `n` in its place, at once (a skinned mesh doesn't cross-fade). The root's
// LOD cull hides the root, which also skips its evaluation (the animation's hidden rule).
// Not a geometry swap on the base: a base of several primitives (the MPFB human's seven) is as
// many meshes, and its level one. In the spawn's chunk: nothing here loads before the first
// animated spawn, which registers the target.
import type * as THREE from 'three/webgpu';
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { reconcileObject3DVisibility } from '../../kernel/ecs/ECSCoreSystems';
import { registerLodTarget } from '../../kernel/ecs/LodTargets';
import { lwarn } from '../../utils/Logger';
import type { LodData, LodResolvedLevel, LodTarget } from '../lod/LodTypes';
import type { TransferableAnimation } from './AnimationGLTF';
import type { AnimationData, AnimationMeshLevels } from './AnimationTypes';

/** A level showing a mesh from its first level on, whatever the def's levels below it */
const EVERY_LEVEL = 255;

/**
 * Each skinned mesh's levels (`AnimationMeshLevels`' `first` and `last`), from the extraction's
 * pairing: a base mesh and a mesh without levels from 0, a base's level `n` from `n` up to its
 * next level. Its `sphere` is the level-0 meshes' bounding spheres merged (set on them first).
 * @internal
 * @param meshes the skinned meshes in `meshEntityIds`' order, with their geometry's index in the
 *   manifest
 */
export const createMeshLevels = (
  animation: TransferableAnimation,
  meshes: readonly { mesh: THREE.SkinnedMesh; geometryIndex: number }[]
): AnimationMeshLevels => {
  const { primitiveLevels, primitiveLevelGroups } = animation;
  const levelOf = (index: number) => Math.max(primitiveLevels?.[index] ?? 0, 0);
  const groupOf = (index: number) => primitiveLevelGroups?.[index] ?? -1;
  // Each group's levels, ascending
  const groupLevels = new Map<number, number[]>();
  for (const { geometryIndex } of meshes) {
    const group = groupOf(geometryIndex);
    if (group < 0) continue;
    const levels = groupLevels.get(group) ?? [];
    if (!levels.includes(levelOf(geometryIndex))) levels.push(levelOf(geometryIndex));
    groupLevels.set(
      group,
      levels.sort((a, b) => a - b)
    );
  }
  const first = new Uint8Array(meshes.length);
  const last = new Uint8Array(meshes.length).fill(EVERY_LEVEL);
  const sphere = new Float64Array(4);
  let union: THREE.Sphere | null = null;
  meshes.forEach(({ mesh, geometryIndex }, i) => {
    const level = levelOf(geometryIndex);
    const levels = groupLevels.get(groupOf(geometryIndex));
    const next = levels?.[levels.indexOf(level) + 1];
    first[i] = level;
    if (next !== undefined) last[i] = next - 1;
    if (level > 0 || !mesh.boundingSphere) return;
    if (union) union.union(mesh.boundingSphere);
    else union = mesh.boundingSphere.clone();
  });
  if (union) {
    const { center, radius } = union as THREE.Sphere;
    sphere.set([center.x, center.y, center.z, radius]);
  }
  return {
    first,
    last,
    castShadow: new Uint8Array(meshes.length),
    sphere,
    level: 0,
    levelShadows: [],
  };
};

/** Hides or shows a mesh entity by `TAG_LOD_CULLED`, its visibility reconciled here too: without
 * `lod()` its hooks aren't installed */
const setMeshShown = (entityId: number, isShown: boolean, world: ECSWorld) => {
  const isCulled = world.hasComponent(entityId, ComponentType.TAG_LOD_CULLED);
  if (isShown === !isCulled) return;
  if (isShown) world.removeComponent(entityId, ComponentType.TAG_LOD_CULLED);
  else world.addComponent(entityId, ComponentType.TAG_LOD_CULLED, true);
  reconcileObject3DVisibility(entityId, world);
};

/** Whether level `level` shows mesh `i` */
const isShownAt = (levels: AnimationMeshLevels, i: number, level: number) =>
  levels.first[i] <= level && level <= levels.last[i];

/**
 * Shows an instance's meshes of `level` and hides the others (`TAG_LOD_CULLED`); the shown ones
 * cast shadows by the level's `levelShadows`, else as they did when the `LOD` was set. The spawn
 * shows level 0 (before the first frame), the LOD target the level the selection picks.
 * @internal
 */
export const showMeshLevel = (data: AnimationData, level: number, world: ECSWorld) => {
  const levels = data.meshLevels;
  if (!levels) return;
  const at = Math.min(Math.max(level, 0), EVERY_LEVEL - 1);
  levels.level = at;
  const shadow = levels.levelShadows[level];
  data.meshEntityIds.forEach((entityId, i) => {
    const isShown = isShownAt(levels, i, at);
    setMeshShown(entityId, isShown, world);
    if (!isShown || !levels.levelShadows.length) return;
    const mesh = world.getComponent(entityId, ComponentType.OBJECT3D)?.value;
    if (mesh) mesh.castShadow = shadow ?? levels.castShadow[i] === 1;
  });
};

/** Resolves a `LOD` def on an instance's root: one level each, its meshes' castShadow kept as
 * they are now (what a level without one goes back to), its radius the level-0 meshes' */
const resolveLevels = (
  entityId: number,
  world: ECSWorld,
  lod: LodData
): LodResolvedLevel[] | undefined => {
  const data = world.getComponent(entityId, ComponentType.ANIMATION);
  const levels = data?.meshLevels;
  if (!data || !levels || !data.meshEntityIds.length) return undefined;
  const meshes = data.meshEntityIds.map(
    (id) => world.getComponent(id, ComponentType.OBJECT3D)?.value as THREE.Mesh | undefined
  );
  meshes.forEach((mesh, i) => (levels.castShadow[i] = mesh?.castShadow ? 1 : 0));
  if (lod.def.levels.some(({ geo, mat }) => geo !== undefined || mat !== undefined)) {
    lwarn(
      `[LOD] The animated instance of "${data.importId}" (entity ${entityId}): a level's geo and mat are ignored. Its levels are its import's skinned meshes and their __lod<n> levels, with the spawn's materials (meshProps by geometry id).`
    );
  }
  levels.levelShadows = [];
  let shadow: boolean | undefined;
  const resolved = lod.def.levels.map(({ castShadow }, level) => {
    shadow = castShadow ?? shadow;
    levels.levelShadows.push(shadow);
    const at = Math.min(level, EVERY_LEVEL - 1);
    const index = meshes.findIndex((mesh, i) => mesh && isShownAt(levels, i, at));
    const mesh = meshes[Math.max(index, 0)]!;
    return {
      geometry: mesh.geometry,
      material: mesh.material,
      castShadow: shadow ?? mesh.castShadow,
    };
  });
  lod.radius = levels.sphere[3];
  return resolved;
};

/** The world centre (into `out`) and radius of an instance's level-0 meshes, placed by its skin
 * frame (the meshes sit at its presentation in the root): -1 without skinned meshes */
const measure = (entityId: number, world: ECSWorld, out: THREE.Vector3) => {
  const data = world.getComponent(entityId, ComponentType.ANIMATION);
  const sphere = data?.meshLevels?.sphere;
  if (!data || !sphere) return -1;
  const frame = data.skinFrame;
  frame.updateWorldMatrix(true, false);
  const e = frame.matrixWorld.elements;
  const x = sphere[0];
  const y = sphere[1];
  const z = sphere[2];
  out.set(
    e[0] * x + e[4] * y + e[8] * z + e[12],
    e[1] * x + e[5] * y + e[9] * z + e[13],
    e[2] * x + e[6] * y + e[10] * z + e[14]
  );
  const scaleX = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
  const scaleY = e[4] * e[4] + e[5] * e[5] + e[6] * e[6];
  const scaleZ = e[8] * e[8] + e[9] * e[9] + e[10] * e[10];
  return sphere[3] * Math.sqrt(Math.max(scaleX, scaleY, scaleZ));
};

/**
 * The LOD target of an animated instance's root (`registerLodTarget` on `ANIMATION`): its levels
 * are its mesh levels, shown at once (no `setFade`); its LOD cull hides the root itself (the `LOD`
 * hooks' `TAG_LOD_CULLED` on it), so `setCulled` has nothing to do.
 * @internal
 */
export const animationMeshLodTarget: LodTarget = {
  resolveLevels,
  applyLevel: (entityId, world, level) => {
    const data = world.getComponent(entityId, ComponentType.ANIMATION);
    if (data) showMeshLevel(data, level, world);
  },
  setCulled: () => {},
  measure,
};

let isTargetRegistered = false;

/**
 * Registers `animationMeshLodTarget`, once: the first animated spawn's, before its instance
 * exists (a `LOD` on its root then finds it). A kernel registry, read only by `lod()`.
 * @internal
 */
export const registerAnimationMeshLodTarget = () => {
  if (isTargetRegistered) return;
  isTargetRegistered = true;
  registerLodTarget(ComponentType.ANIMATION, animationMeshLodTarget);
};
