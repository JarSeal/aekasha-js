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

/** A geometry's spheres by skin (the inverse bind matrices are the skin's, the rest pose its
 * rig's: one import's) */
const spheres = new WeakMap<THREE.BufferGeometry, WeakMap<TransferableSkin, THREE.Sphere>>();

/** An attribute's values as floats, a normalized one denormalized (a quantized position, an
 * 8-bit weight) */
const readFloats = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
  const { count, itemSize } = attribute;
  const out = new Float32Array(count * itemSize);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < itemSize; c++) out[i * itemSize + c] = attribute.getComponent(i, c);
  }
  return out;
};

/** The smallest box's centre and the farthest point from it */
const getSphere = (points: Float32Array, margin: number) => {
  const box = new THREE.Box3().setFromArray(points);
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

/**
 * A skinned geometry's bounding sphere in its rig's space (the instance root's): its vertices
 * skinned by the rig's rest pose, the sphere around them grown by `margin`. Cached per geometry
 * and skin: the copies of an import share one. A geometry without its skin attributes gets its
 * own sphere (computed if missing), grown alike.
 * @internal
 * @returns the cached sphere: copy it, never change it
 */
export const getSkinnedBoundingSphere = (
  geometry: THREE.BufferGeometry,
  rig: TransferableRig,
  skin: TransferableSkin,
  margin = SKINNED_BOUNDS_MARGIN
) => {
  let bySkin = spheres.get(geometry);
  const cached = bySkin?.get(skin);
  if (cached) return cached;

  const position = geometry.getAttribute('position');
  const skinIndex = geometry.getAttribute('skinIndex');
  const skinWeight = geometry.getAttribute('skinWeight');
  let sphere;
  if (position && skinIndex && skinWeight) {
    const worldMatrices = new Float32Array((rig.restTRS.length / TRS_FLOATS) * MATRIX_FLOATS);
    computeRigWorldMatrices(rig.parents, rig.restTRS, worldMatrices);
    const skinMatrices = new Float32Array(skin.joints.length * MATRIX_FLOATS);
    computeSkinMatrices(worldMatrices, skin.joints, skin.inverseBindMatrices, skinMatrices);
    const skinned = new Float32Array(position.count * 3);
    skinPositions(
      readFloats(position),
      readFloats(skinIndex),
      readFloats(skinWeight),
      skinMatrices,
      skinned
    );
    sphere = getSphere(skinned, margin);
  } else {
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    sphere = geometry.boundingSphere!.clone();
    sphere.radius *= margin;
  }
  if (!bySkin) spheres.set(geometry, (bySkin = new WeakMap()));
  bySkin.set(skin, sphere);
  return sphere;
};
