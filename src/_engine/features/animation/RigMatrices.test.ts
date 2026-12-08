import * as THREE from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import {
  composeTRSMatrix,
  computeRigWorldMatrices,
  computeSkinMatrices,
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
