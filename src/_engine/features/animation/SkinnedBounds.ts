// A skinned mesh's bounds (p382 E4): its bind pose skinned once on the CPU, cached per geometry
// and skin, times a margin for the poses away from it. Three's `SkinnedMesh.computeBoundingSphere`
// (which skins every vertex in the current pose, and which the quantized geometry's own bounds
// can't replace: they're in the quantized space) is never called.
import * as THREE from 'three/webgpu';
import type { TransferableRig, TransferableSkin } from './AnimationGLTF';
import { computeRigWorldMatrices, computeSkinMatrices, skinPositions } from './RigMatrices';

/**
 * How much a skinned mesh's sphere grows past its bind pose's: the reach of the poses away from
 * it (a limb swung out of a T-pose).
 * @internal
 */
export const SKINNED_BOUNDS_MARGIN = 1.4;

const TRS_FLOATS = 10;
const MATRIX_FLOATS = 16;

/** A geometry's rest bounds by skin (the inverse bind matrices are the skin's, the rest pose its
 * rig's: one import's): its box, and its sphere at the default margin */
const restBounds = new WeakMap<
  THREE.BufferGeometry,
  WeakMap<TransferableSkin, { readonly box: THREE.Box3; readonly sphere: THREE.Sphere }>
>();

/**
 * An attribute's values as floats, a normalized one denormalized (a quantized position, an 8-bit
 * weight): what the CPU skinning reads (the bounds, a ragdoll's plan).
 * @internal
 */
export const readAttributeFloats = (
  attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute
) => {
  const { count, itemSize } = attribute;
  const out = new Float32Array(count * itemSize);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < itemSize; c++) out[i * itemSize + c] = attribute.getComponent(i, c);
  }
  return out;
};

/** The smallest box's centre and the farthest point from it */
const getSphere = (points: Float32Array, box: THREE.Box3, margin: number) => {
  const center = box.getCenter(new THREE.Vector3());
  let maxSq = 0;
  for (let i = 0; i < points.length; i += 3) {
    const dx = points[i] - center.x;
    const dy = points[i + 1] - center.y;
    const dz = points[i + 2] - center.z;
    maxSq = Math.max(maxSq, dx * dx + dy * dy + dz * dz);
  }
  return new THREE.Sphere(center, Math.sqrt(maxSq) * margin);
};

/** A skinned geometry's rest bounds (its vertices skinned by the rig's rest pose), cached per
 * geometry and skin */
const getRestBounds = (
  geometry: THREE.BufferGeometry,
  rig: TransferableRig,
  skin: TransferableSkin
) => {
  let bySkin = restBounds.get(geometry);
  const cached = bySkin?.get(skin);
  if (cached) return cached;

  const position = geometry.getAttribute('position');
  const skinIndex = geometry.getAttribute('skinIndex');
  const skinWeight = geometry.getAttribute('skinWeight');
  let bounds;
  if (position && skinIndex && skinWeight) {
    const worldMatrices = new Float32Array((rig.restTRS.length / TRS_FLOATS) * MATRIX_FLOATS);
    computeRigWorldMatrices(rig.parents, rig.restTRS, worldMatrices);
    const skinMatrices = new Float32Array(skin.joints.length * MATRIX_FLOATS);
    computeSkinMatrices(worldMatrices, skin.joints, skin.inverseBindMatrices, skinMatrices);
    const skinned = new Float32Array(position.count * 3);
    skinPositions(
      readAttributeFloats(position),
      readAttributeFloats(skinIndex),
      readAttributeFloats(skinWeight),
      skinMatrices,
      skinned
    );
    const box = new THREE.Box3().setFromArray(skinned);
    bounds = { box, sphere: getSphere(skinned, box, SKINNED_BOUNDS_MARGIN) };
  } else {
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const sphere = geometry.boundingSphere!.clone();
    sphere.radius *= SKINNED_BOUNDS_MARGIN;
    bounds = { box: geometry.boundingBox!.clone(), sphere };
  }
  if (!bySkin) restBounds.set(geometry, (bySkin = new WeakMap()));
  bySkin.set(skin, bounds);
  return bounds;
};

/**
 * A skinned geometry's bounding sphere in its rig's space (the instance root's): its vertices
 * skinned by the rig's rest pose, the sphere around them grown by {@link SKINNED_BOUNDS_MARGIN}.
 * Cached per geometry and skin: the copies of an import share one. A geometry without its skin
 * attributes gets its own sphere (computed if missing), grown alike.
 * @internal
 * @returns the cached sphere: copy it, never change it
 */
export const getSkinnedBoundingSphere = (
  geometry: THREE.BufferGeometry,
  rig: TransferableRig,
  skin: TransferableSkin
) => getRestBounds(geometry, rig, skin).sphere;

/**
 * A skinned geometry's box in its rig's space at the rig's rest pose (the instance root's: a
 * character's feet at about 0, its top its height). Cached as the sphere.
 * @internal
 * @returns the cached box: copy it, never change it
 */
export const getSkinnedRestBox = (
  geometry: THREE.BufferGeometry,
  rig: TransferableRig,
  skin: TransferableSkin
) => getRestBounds(geometry, rig, skin).box;
