import * as THREE from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import {
  areMatricesAffine,
  composeTRSMatrix,
  computeRigWorldMatrices,
  computeSkinMatrices,
  decomposeRigidMatrix,
  multiplyAffineMatrices,
  multiplyMatrices,
  skinPositions,
} from './RigMatrices';

const expectClose = (actual: ArrayLike<number>, expected: ArrayLike<number>, digits = 5) => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(actual[i]).toBeCloseTo(expected[i], digits);
};

const trs = (t: number[], euler: [number, number, number], s: number[]) => [
  ...t,
  ...new THREE.Quaternion().setFromEuler(new THREE.Euler(...euler)).toArray(),
  ...s,
];

const toMatrix = (values: number[]) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(...values.slice(0, 3)),
    new THREE.Quaternion(...values.slice(3, 7)),
    new THREE.Vector3(...values.slice(7, 10))
  );

/** Three nodes: a top one, its child and a grandchild, scaled non-uniformly */
const PARENTS = [-1, 0, 1];
const LOCAL = [
  trs([1, 2, 3], [0.3, -0.2, 1.1], [2, 2, 2]),
  trs([0, 1, 0], [0, 0.7, 0], [1, 0.5, 1]),
  trs([0.2, 0, -0.4], [1.2, 0, 0.3], [1, 1, 3]),
];

describe('the rig matrices', () => {
  test("compose a TRS and multiply as three's Matrix4 does, offsets included", () => {
    const out = new Float32Array(20);
    composeTRSMatrix([9, ...LOCAL[0]], 1, out, 4);
    expectClose(out.subarray(4), toMatrix(LOCAL[0]).elements);

    const a = toMatrix(LOCAL[0]).elements;
    const b = toMatrix(LOCAL[2]).elements;
    const product = new Float32Array(16);
    multiplyMatrices(a, 0, b, 0, product, 0);
    expectClose(product, toMatrix(LOCAL[0]).multiply(toMatrix(LOCAL[2])).elements, 4);
  });

  test("give each node three's world matrix of the same hierarchy", () => {
    const objects = LOCAL.map((values) => {
      const object = new THREE.Object3D();
      toMatrix(values).decompose(object.position, object.quaternion, object.scale);
      return object;
    });
    objects[0].add(objects[1]);
    objects[1].add(objects[2]);
    objects[0].updateMatrixWorld(true);

    const world = new Float32Array(48);
    computeRigWorldMatrices(PARENTS, LOCAL.flat(), world);
    objects.forEach((object, i) => {
      expectClose(world.subarray(i * 16, i * 16 + 16), object.matrixWorld.elements, 4);
    });
  });

  test('skin vertices by their joints: the bind pose back where it was, a blend between two', () => {
    const world = new Float32Array(48);
    computeRigWorldMatrices(PARENTS, LOCAL.flat(), world);
    // The inverse bind matrices of the pose itself: every vertex skins to where it is
    const inverseBind = new Float32Array(32);
    for (const [j, node] of [1, 2].entries()) {
      new THREE.Matrix4()
        .fromArray(world, node * 16)
        .invert()
        .toArray(inverseBind, j * 16);
    }
    const skinMatrices = new Float32Array(32);
    computeSkinMatrices(world, [1, 2], inverseBind, skinMatrices);
    const positions = [1, 2, 3, -4, 0.5, 2];
    const skinIndex = [0, 1, 0, 0, 1, 0, 0, 0];
    const skinWeight = [0.25, 0.75, 0, 0, 1, 0, 0, 0];
    const out = new Float32Array(6);
    skinPositions(positions, skinIndex, skinWeight, skinMatrices, out);
    expectClose(out, positions, 4);

    // Joint 1 moved 1 along x after its bind: the first vertex goes three quarters of it, the
    // second, wholly its, all of it
    world[2 * 16 + 12] += 1;
    computeSkinMatrices(world, [1, 2], inverseBind, skinMatrices);
    skinPositions(positions, skinIndex, skinWeight, skinMatrices, out);
    expectClose(out, [1.75, 2, 3, -3, 0.5, 2], 4);
  });
});

// p388 Phase 3
describe('the affine product (multiplyAffineMatrices)', () => {
  /** Affine matrices of a seeded stream: rotations, non-uniform and mirrored scales, offsets */
  const createAffineMatrices = (count: number) => {
    let seed = 7;
    const next = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 4 - 2;
    const out = new Float32Array(count * 16);
    for (let i = 0; i < count; i++) {
      composeTRSMatrix(
        trs([next(), next(), next()], [next(), next(), next()], [next(), next(), next()]),
        0,
        out,
        i * 16
      );
    }
    return out;
  };

  test("gives the general product's floats, in place too", () => {
    const matrices = createAffineMatrices(40);
    for (let i = 0; i + 1 < 40; i += 2) {
      const general = new Float32Array(16);
      const affine = new Float32Array(16);
      multiplyMatrices(matrices, i * 16, matrices, (i + 1) * 16, general, 0);
      multiplyAffineMatrices(matrices, i * 16, matrices, (i + 1) * 16, affine, 0);
      // The same floats (a 0 may have the other sign: a term left out is a product with 0)
      expect(Array.from(affine, (v) => v + 0)).toEqual(Array.from(general, (v) => v + 0));
      // b as out at the same offset
      const inPlace = matrices.slice(0, 32);
      inPlace.set(matrices.subarray(i * 16, (i + 2) * 16));
      multiplyAffineMatrices(inPlace, 0, inPlace, 16, inPlace, 16);
      expect(Array.from(inPlace.subarray(16), (v) => v + 0)).toEqual(
        Array.from(general, (v) => v + 0)
      );
    }
  });

  test('writes the bottom row whatever the output held', () => {
    const matrices = createAffineMatrices(2);
    const out = new Float32Array(16).fill(NaN);
    multiplyAffineMatrices(matrices, 0, matrices, 16, out, 0);
    expect([out[3], out[7], out[11], out[15]]).toEqual([0, 0, 0, 1]);
  });

  test('areMatricesAffine reads every bottom row', () => {
    const matrices = createAffineMatrices(3);
    expect(areMatricesAffine(matrices)).toBe(true);
    expect(areMatricesAffine(new Float32Array(0))).toBe(true);
    for (const at of [16 + 3, 16 + 7, 32 + 11, 32 + 15]) {
      const broken = matrices.slice();
      broken[at] += 0.5;
      expect(areMatricesAffine(broken)).toBe(false);
    }
  });
});

describe("a body's pose from a matrix (decomposeRigidMatrix)", () => {
  test("three's decomposition, its scale taken out, on each branch of the quaternion's maths", () => {
    const out = new Float64Array(7);
    // Small turns (the trace branch) and half turns about each axis (the three others)
    const turns: [number, number, number][] = [
      [0.3, -0.2, 0.1],
      [Math.PI, 0.1, 0],
      [0, Math.PI, 0.1],
      [0.1, 0, Math.PI],
    ];
    for (const euler of turns) {
      const position = new THREE.Vector3(1, -2, 3);
      const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(...euler));
      const matrix = new THREE.Matrix4().compose(
        position,
        quaternion,
        new THREE.Vector3(2, 0.5, 3)
      );
      decomposeRigidMatrix(matrix.elements, 0, out);
      expectClose(out.subarray(0, 3), position.toArray());
      // Either sign is the same rotation
      const sign = Math.sign(out[6] * quaternion.w + out[3] * quaternion.x) || 1;
      expectClose(
        Array.from(out.subarray(3), (v) => v * sign),
        quaternion.toArray()
      );
    }
  });
});
