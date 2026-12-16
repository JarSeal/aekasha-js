import * as THREE from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import type { TransferableRig, TransferableSkin } from './AnimationGLTF';
import {
  getSkinnedBoundingSphere,
  getSkinnedRestBox,
  SKINNED_BOUNDS_MARGIN,
} from './SkinnedBounds';

// One bone at (0, 1, 0). A quantized mesh keeps its positions as int16 normalized (in -1..1) and
// its dequantization in the inverse bind matrices, as the asset pipeline's quantize() writes it
const RIG: TransferableRig = {
  names: ['hips'],
  nodeIndices: Int32Array.of(0),
  parents: Int16Array.of(-1),
  restTRS: Float32Array.of(0, 1, 0, 0, 0, 0, 1, 1, 1, 1),
  morphOffsets: new Uint16Array(2),
  restWeights: new Float32Array(0),
};
const BONE_WORLD = new THREE.Matrix4().makeTranslation(0, 1, 0);
/** Quantized space → the bind pose: × 4, then 10 m along +x */
const DEQUANTIZE = new THREE.Matrix4().makeTranslation(10, 0, 0).scale(new THREE.Vector3(4, 4, 4));

const createSkin = (dequantize: THREE.Matrix4): TransferableSkin => ({
  name: 'body',
  joints: Int16Array.of(0),
  // The bind pose's vertex is bone world × inverse bind × position: inverse bind = bone world⁻¹ ×
  // dequantization
  inverseBindMatrices: new Float32Array(BONE_WORLD.clone().invert().multiply(dequantize).toArray()),
  primitives: [0],
});

/** A segment from -1 to 1 along x, int16 normalized, weighed to the bone */
const createQuantizedGeometry = () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(Int16Array.of(-32767, 0, 0, 32767, 0, 0), 3, true)
  );
  geometry.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(Array(8).fill(0), 4));
  geometry.setAttribute(
    'skinWeight',
    new THREE.BufferAttribute(Uint8Array.of(255, 0, 0, 0, 255, 0, 0, 0), 4, true)
  );
  return geometry;
};

describe('a skinned mesh bounding sphere (E4)', () => {
  test("its bind pose's, from the quantized positions, grown by the margin", () => {
    const geometry = createQuantizedGeometry();
    const sphere = getSkinnedBoundingSphere(geometry, RIG, createSkin(DEQUANTIZE));
    // The segment from (6, 0, 0) to (14, 0, 0): its geometry's own sphere is the quantized one's
    expect(sphere.center.x).toBeCloseTo(10, 4);
    expect(sphere.center.y).toBeCloseTo(0, 4);
    expect(sphere.radius).toBeCloseTo(4 * SKINNED_BOUNDS_MARGIN, 4);
    expect(geometry.boundingSphere).toBeNull();
  });

  test('cached per geometry and skin', () => {
    const geometry = createQuantizedGeometry();
    const skin = createSkin(DEQUANTIZE);
    const sphere = getSkinnedBoundingSphere(geometry, RIG, skin);
    expect(getSkinnedBoundingSphere(geometry, RIG, skin)).toBe(sphere);
    const other = getSkinnedBoundingSphere(geometry, RIG, createSkin(new THREE.Matrix4()));
    expect(other).not.toBe(sphere);
    expect(other.center.x).toBeCloseTo(0, 4);
  });

  test("without skin attributes, its geometry's sphere grown alike", () => {
    const geometry = new THREE.BoxGeometry(2, 2, 2);
    const sphere = getSkinnedBoundingSphere(geometry, RIG, createSkin(DEQUANTIZE));
    expect(sphere.radius).toBeCloseTo(Math.sqrt(3) * SKINNED_BOUNDS_MARGIN, 5);
    expect(sphere).not.toBe(geometry.boundingSphere);
  });

  test("the rest pose's box: the skinned vertices', cached with the sphere", () => {
    const geometry = createQuantizedGeometry();
    const skin = createSkin(DEQUANTIZE);
    const box = getSkinnedRestBox(geometry, RIG, skin);
    expect(box.min.x).toBeCloseTo(6, 4);
    expect(box.max.x).toBeCloseTo(14, 4);
    expect(getSkinnedRestBox(geometry, RIG, skin)).toBe(box);
  });
});
