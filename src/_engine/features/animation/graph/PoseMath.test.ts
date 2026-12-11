import * as THREE from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import { MESH, MESH_FLOATS, solveTwoBone, writeChainMesh } from './PoseMath';

// p385 L12: the pose modifiers' maths on a leg: a hip 1 m up, a knee and a foot 0.5 m below each.

const parents = Int16Array.of(-1, 0, 1);
const chain = Int16Array.of(0, 1, 2);
/** A straight leg down, the foot turned 30° about y */
const legPose = () => {
  const footTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.5);
  return Float32Array.of(
    ...[0, 1, 0, 0, 0, 0, 1, 1, 1, 1],
    ...[0, -0.5, 0, 0, 0, 0, 1, 1, 1, 1],
    ...[0, -0.5, 0, ...footTurn.toArray(), 1, 1, 1]
  );
};
const positionOf = (mesh: Float64Array, bone: number) =>
  new THREE.Vector3().fromArray(mesh, bone * MESH_FLOATS + MESH.X);
const rotationOf = (mesh: Float64Array, bone: number) =>
  new THREE.Quaternion().fromArray(mesh, bone * MESH_FLOATS);

describe('the pose maths', () => {
  test('a chain in the root’s space: rotations, positions and a uniform scale', () => {
    const pose = legPose();
    // The hip turned 90° about x (the leg forward) and scaled 2
    pose.set(
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2).toArray(),
      3
    );
    pose.set([2, 2, 2], 7);
    const mesh = new Float64Array(3 * MESH_FLOATS);
    writeChainMesh(pose, parents, chain, mesh);
    expect(positionOf(mesh, 2).distanceTo(new THREE.Vector3(0, 1, 2))).toBeCloseTo(0, 6);
    expect(mesh[2 * MESH_FLOATS + MESH.SCALE]).toBe(2);
  });

  test('a two-bone solve reaches the target, bends the knee forward and keeps the foot’s rotation', () => {
    const pose = legPose();
    const mesh = new Float64Array(3 * MESH_FLOATS);
    writeChainMesh(pose, parents, chain, mesh);
    const footRotation = rotationOf(mesh, 2);
    const target = Float64Array.of(9, 0.3, 0.2, 0.3);
    solveTwoBone(pose, parents, mesh, 0, 1, 2, target, 1);
    writeChainMesh(pose, parents, chain, mesh);
    expect(positionOf(mesh, 2).distanceTo(new THREE.Vector3(0.3, 0.2, 0.3))).toBeCloseTo(0, 5);
    // A straight leg bends toward +z: the knee in front of the hip-foot line
    const hip = positionOf(mesh, 0);
    const knee = positionOf(mesh, 1);
    const line = positionOf(mesh, 2).sub(hip).normalize();
    const toKnee = knee.clone().sub(hip);
    const off = toKnee.sub(line.multiplyScalar(toKnee.dot(line)));
    expect(off.z).toBeGreaterThan(0.1);
    expect(rotationOf(mesh, 2).angleTo(footRotation)).toBeCloseTo(0, 3);
  });

  test('a target past its reach: the leg straight toward it', () => {
    const pose = legPose();
    const mesh = new Float64Array(3 * MESH_FLOATS);
    writeChainMesh(pose, parents, chain, mesh);
    solveTwoBone(pose, parents, mesh, 0, 1, 2, Float64Array.of(0, -1, 2), 0);
    writeChainMesh(pose, parents, chain, mesh);
    const reach = positionOf(mesh, 2).sub(positionOf(mesh, 0));
    expect(reach.length()).toBeCloseTo(1, 3);
    expect(reach.normalize().distanceTo(new THREE.Vector3(0, -2, 2).normalize())).toBeCloseTo(0, 3);
  });
});
