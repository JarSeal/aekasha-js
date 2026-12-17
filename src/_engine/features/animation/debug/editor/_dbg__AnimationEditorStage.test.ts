import * as THREE from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import { getFramedPose } from './_dbg__AnimationEditorStage';

const box = (min: [number, number, number], max: [number, number, number]) =>
  new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max));

/** The box's corners in the pose's view, as normalized device coordinates (square view) */
const projectCorners = ({ min, max }: THREE.Box3, ...framing: [margin?: number, drop?: number]) => {
  const { position, target, fov } = getFramedPose(new THREE.Box3(min, max), ...framing);
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.01, 200);
  camera.position.set(position.x, position.y, position.z);
  camera.lookAt(target.x, target.y, target.z);
  camera.updateMatrixWorld();
  return [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
    new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).project(
      camera
    )
  );
};

describe('getFramedPose', () => {
  test.each([
    ['a person', box([-0.98, 0, -0.16], [0.98, 1.82, 0.2])],
    ['a horse', box([-0.35, 0, -1.11], [0.35, 2.41, 1.73])],
    ['a small chest', box([-0.4, 0, -0.26], [0.4, 0.59, 0.29])],
  ])('has the whole of %s in view, filling a good part of it', (_name, model) => {
    const corners = projectCorners(model);
    const reach = Math.max(...corners.flatMap(({ x, y }) => [Math.abs(x), Math.abs(y)]));
    expect(reach).toBeLessThan(1);
    expect(reach).toBeGreaterThan(0.45);
    // Above the bottom drawer (the transport, the selector), a third of an 860 px high page
    expect(Math.min(...corners.map(({ y }) => y))).toBeGreaterThan(-1 + 2 * 0.33);
    // A thumbnail's: the whole model, larger
    const thumbnail = projectCorners(model, 1, 0).flatMap(({ x, y }) => [Math.abs(x), Math.abs(y)]);
    expect(Math.max(...thumbnail)).toBeLessThan(1.02);
    expect(Math.max(...thumbnail)).toBeGreaterThan(reach);
  });

  test('looks at it from its front, above', () => {
    const { position, target } = getFramedPose(box([-1, 0, -1], [1, 2, 1]), 1, 0);
    expect(target).toEqual({ x: 0, y: 1, z: 0 });
    expect(position.z).toBeGreaterThan(0);
    expect(position.y).toBeGreaterThan(target.y);
  });

  test('an empty box frames a standing person, a tiny one keeps a distance', () => {
    expect(getFramedPose(new THREE.Box3(), 1, 0).target.y).toBeCloseTo(0.9);
    const { position } = getFramedPose(box([0, 0, 0], [0, 0, 0]));
    expect(Math.hypot(position.x, position.y, position.z)).toBeGreaterThan(0.2);
  });
});
