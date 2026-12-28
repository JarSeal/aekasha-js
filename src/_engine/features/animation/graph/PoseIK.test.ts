import * as THREE from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import {
  CCD_LINK,
  CCD_LINK_FLOATS,
  IK_SOLVE,
  IK_SOLVE_FLOATS,
  JOINT_KIND,
  solveCcd,
} from './PoseIK';
import { MESH, MESH_FLOATS, writeChainMesh } from './PoseMath';

// p401 Phase 0: a first CCD on a chain of four bones straight up, 0.5 m apart (a base, two links
// and an end), the base at the root. Phase 1 adds the other solvers' and the limits' cases.

const parents = Int16Array.of(-1, 0, 1, 2);
const chain = Int16Array.of(0, 1, 2, 3);
const BONE = [0, 0.5, 0, 0, 0, 0, 1, 1, 1, 1];
const createPose = () =>
  Float32Array.of(...BONE.map((v, i) => (i === 1 ? 0 : v)), ...BONE, ...BONE, ...BONE);
const rest = createPose();
const positionOf = (mesh: Float64Array, bone: number) =>
  new THREE.Vector3().fromArray(mesh, bone * MESH_FLOATS + MESH.X);

/** A link a bone: free, or hinges about x within a range */
const createLinks = (kind: number, range = Math.PI) => {
  const links = new Float64Array(4 * CCD_LINK_FLOATS);
  for (let i = 0; i < 4; i++) {
    const l = i * CCD_LINK_FLOATS;
    links[l + CCD_LINK.KIND] = kind;
    links[l + CCD_LINK.AXIS_X] = 1;
    links[l + CCD_LINK.MIN] = -range;
    links[l + CCD_LINK.MAX] = range;
  }
  return links;
};

const solveTo = (links: Float64Array, point: [number, number, number], iterations = 50) => {
  const pose = createPose();
  const mesh = new Float64Array(4 * MESH_FLOATS);
  writeChainMesh(pose, parents, chain, mesh);
  const solve = new Float64Array(IK_SOLVE_FLOATS);
  solve[IK_SOLVE.ITERATIONS] = iterations;
  solve[IK_SOLVE.TOLERANCE] = 1e-4;
  solveCcd(pose, parents, rest, mesh, chain, links, Float64Array.from(point), 0, solve);
  const check = new Float64Array(4 * MESH_FLOATS);
  writeChainMesh(pose, parents, chain, check);
  return { pose, mesh, check, solve };
};

describe('solveCcd', () => {
  test('free links reach a point within reach, the mesh kept current for the path', () => {
    const { mesh, check, solve } = solveTo(createLinks(JOINT_KIND.FREE), [0.6, 0.4, 0.5]);
    expect(solve[IK_SOLVE.MISS]).toBeLessThan(1e-4);
    expect(positionOf(check, 3).distanceTo(new THREE.Vector3(0.6, 0.4, 0.5))).toBeLessThan(1e-4);
    for (let b = 0; b < 4; b++)
      expect(positionOf(mesh, b).distanceTo(positionOf(check, b))).toBeLessThan(1e-5);
  });

  test('hinges stay on their axis: a point off their plane is reached as near as it can be', () => {
    const { pose, check, solve } = solveTo(createLinks(JOINT_KIND.HINGE), [0.3, 0.6, 0.6]);
    // The chain bends in the y-z plane only: its end at x 0, as near the target as that plane lets
    expect(positionOf(check, 3).x).toBeCloseTo(0, 5);
    expect(solve[IK_SOLVE.MISS]).toBeCloseTo(0.3, 3);
    for (let b = 0; b < 3; b++) {
      const p = b * 10 + 3;
      expect(Math.abs(pose[p + 1]) + Math.abs(pose[p + 2])).toBeLessThan(1e-6);
    }
  });

  test('a hinge’s range holds', () => {
    const range = (30 * Math.PI) / 180;
    const { pose } = solveTo(createLinks(JOINT_KIND.HINGE, range), [0, 0.2, 1.2]);
    for (let b = 0; b < 3; b++) {
      const angle = 2 * Math.atan2(pose[b * 10 + 3], pose[b * 10 + 6]);
      expect(Math.abs(angle)).toBeLessThanOrEqual(range + 1e-6);
    }
  });

  test('a point past its reach: the chain straight toward it', () => {
    const { check } = solveTo(createLinks(JOINT_KIND.FREE), [2, 0, 1], 100);
    const reach = positionOf(check, 3).sub(positionOf(check, 0));
    expect(reach.length()).toBeCloseTo(1.5, 3);
    expect(reach.normalize().distanceTo(new THREE.Vector3(2, 0, 1).normalize())).toBeLessThan(1e-3);
  });

  test('the tip: a point in the end’s frame reaches the target', () => {
    const pose = createPose();
    const mesh = new Float64Array(4 * MESH_FLOATS);
    writeChainMesh(pose, parents, chain, mesh);
    const solve = new Float64Array(IK_SOLVE_FLOATS);
    solve[IK_SOLVE.ITERATIONS] = 50;
    solve[IK_SOLVE.TOLERANCE] = 1e-4;
    solve[IK_SOLVE.TIP_Y] = 0.25;
    const links = createLinks(JOINT_KIND.FREE);
    solveCcd(pose, parents, rest, mesh, chain, links, Float64Array.of(0.5, 0.8, 0), 0, solve);
    expect(solve[IK_SOLVE.MISS]).toBeLessThan(1e-4);
  });
});
