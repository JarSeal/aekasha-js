// The bounds that follow an instance's pose (p406 Phase 3, K11), written in the evaluator's bone
// write for an instance with a bounds state (`AnimationBoundsApi.ts`): a showing ragdoll's sphere
// (its stage's, `ragdoll/RagdollStage.ts`) or `setAnimationBounds`' bones', on every skinned mesh's
// `boundingSphere` (three's culling and the kernel's read it in the meshes' space, which is the
// rig's: the bones' matrices are in it), on the mesh levels' sphere (the LOD's measure) and on the
// animation LOD's. With neither the spawn's spheres go back and the state is dropped, so an
// instance without bounds pays the evaluator's one check. In the evaluator's chunk; every posed
// frame of such an instance runs it, so it allocates nothing and takes its doubles in typed arrays.
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { LOD_NUMBER, resetAnimationLodSphere } from './AnimationLod';
import { BOUNDS_NUMBER, type AnimationBoundsState, type AnimationData } from './AnimationTypes';

const MATRIX_FLOATS = 16;

/** Points to fit a sphere round: x, y, z and a radius each (grown, never shrunk) */
let points = new Float64Array(4 * 32);

/**
 * Room for `count` points in the fit's scratch (a ragdoll's capsule ends, the bounds' bones),
 * grown only when a larger one comes: the array to write them into.
 * @internal
 */
export const getBoundsPoints = (count: number) => {
  if (points.length < count * 4) points = new Float64Array(count * 8);
  return points;
};

/**
 * Fits a sphere round the first `count` points of `getBoundsPoints`' array (each a ball: its
 * centre and radius) into `out` at `o` (x, y, z, radius): centred on their box, its radius the
 * farthest ball's reach from there, × `grow`. Not the smallest sphere; within about √3 of it.
 * @internal
 */
export const fitBoundsSphere = (count: number, out: Float64Array, o: number, grow: number) => {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  // Comparisons, not Math.min / Math.max: a builtin call's double arguments are boxed where V8
  // doesn't inline it
  for (let i = 0; i < count * 4; i += 4) {
    const r = points[i + 3];
    const x = points[i];
    const y = points[i + 1];
    const z = points[i + 2];
    if (x - r < minX) minX = x - r;
    if (y - r < minY) minY = y - r;
    if (z - r < minZ) minZ = z - r;
    if (x + r > maxX) maxX = x + r;
    if (y + r > maxY) maxY = y + r;
    if (z + r > maxZ) maxZ = z + r;
  }
  const x = (minX + maxX) / 2;
  const y = (minY + maxY) / 2;
  const z = (minZ + maxZ) / 2;
  let radius = 0;
  for (let i = 0; i < count * 4; i += 4) {
    const dx = points[i] - x;
    const dy = points[i + 1] - y;
    const dz = points[i + 2] - z;
    const reach = Math.sqrt(dx * dx + dy * dy + dz * dz) + points[i + 3];
    if (reach > radius) radius = reach;
  }
  out[o] = x;
  out[o + 1] = y;
  out[o + 2] = z;
  out[o + 3] = radius * grow;
};

/** The bones' sphere into the numbers: each bone's place, the margin (metres) in the rig's units */
const writeBonesSphere = (data: AnimationData, bones: Int16Array, numbers: Float64Array) => {
  const frame = data.skinFrame;
  frame.updateWorldMatrix(true, false);
  const e = frame.matrixWorld.elements;
  const scale = Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]) || 1;
  const margin = numbers[BOUNDS_NUMBER.MARGIN] / scale;
  const at = getBoundsPoints(bones.length);
  const matrices = data.worldMatrices;
  for (let i = 0; i < bones.length; i++) {
    const m = bones[i] * MATRIX_FLOATS;
    at[i * 4] = matrices[m + 12];
    at[i * 4 + 1] = matrices[m + 13];
    at[i * 4 + 2] = matrices[m + 14];
    at[i * 4 + 3] = margin;
  }
  fitBoundsSphere(bones.length, numbers, BOUNDS_NUMBER.X, 1);
};

/** The numbers' sphere on the meshes, the levels' sphere and the LOD's */
const applySphere = (data: AnimationData, bounds: AnimationBoundsState) => {
  const { numbers } = bounds;
  const x = numbers[BOUNDS_NUMBER.X];
  const y = numbers[BOUNDS_NUMBER.X + 1];
  const z = numbers[BOUNDS_NUMBER.X + 2];
  const radius = numbers[BOUNDS_NUMBER.RADIUS];
  const { meshes } = bounds;
  for (let i = 0; i < meshes.length; i++) {
    const sphere = meshes[i].boundingSphere!;
    sphere.center.x = x;
    sphere.center.y = y;
    sphere.center.z = z;
    sphere.radius = radius;
  }
  const levelSphere = data.meshLevels?.sphere;
  if (levelSphere) {
    for (let k = 0; k < 4; k++) levelSphere[k] = numbers[BOUNDS_NUMBER.X + k];
  }
  const lodNumbers = data.lod?.numbers;
  if (lodNumbers) {
    for (let k = 0; k < 4; k++) lodNumbers[LOD_NUMBER.CENTER_X + k] = numbers[BOUNDS_NUMBER.X + k];
  }
  numbers[BOUNDS_NUMBER.IS_APPLIED] = 1;
};

/** The spawn's spheres back on the meshes, the levels and the LOD */
const restoreSpheres = (data: AnimationData, bounds: AnimationBoundsState, world: ECSWorld) => {
  const { spawn } = bounds;
  bounds.meshes.forEach(({ boundingSphere }, i) => {
    boundingSphere!.center.set(spawn[i * 4], spawn[i * 4 + 1], spawn[i * 4 + 2]);
    boundingSphere!.radius = spawn[i * 4 + 3];
  });
  data.meshLevels?.sphere.set(bounds.levelSpawn);
  resetAnimationLodSphere(data, world);
  bounds.numbers[BOUNDS_NUMBER.IS_APPLIED] = 0;
};

/**
 * An instance's bounds after its bone write: the ragdoll's sphere while one shows, else the
 * bones'; with neither the spawn's back and the state dropped.
 * @internal
 */
export const updateAnimationBounds = (data: AnimationData, world: ECSWorld) => {
  const bounds = data.bounds!;
  const { numbers } = bounds;
  if (numbers[BOUNDS_NUMBER.HAS_RAGDOLL] === 1) {
    for (let k = 0; k < 4; k++) numbers[BOUNDS_NUMBER.X + k] = numbers[BOUNDS_NUMBER.RAGDOLL_X + k];
  } else if (bounds.bones) {
    writeBonesSphere(data, bounds.bones, numbers);
  } else {
    if (numbers[BOUNDS_NUMBER.IS_APPLIED] === 1) restoreSpheres(data, bounds, world);
    data.bounds = null;
    return;
  }
  applySphere(data, bounds);
};
