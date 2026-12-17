import * as THREE from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import type { AnimationRig } from '../../AnimationTypes';
import { computeRigWorldMatrices } from '../../RigMatrices';
import {
  type BoneView,
  getBoneLabel,
  getBoneTransform,
  getEditorBones,
  pickBone,
  projectBone,
} from './_dbg__AnimationEditorBones';

// `hip` 1 m up, turned 90° about z; `tip` 0.5 m along its x (so 1.5 m up), scaled 2; `tip` again,
// another node of the name, at the same place
const turn = Math.SQRT1_2;
const rig = {
  names: ['hip', 'tip', 'tip'],
  parents: Int16Array.of(-1, 0, 1),
  restTRS: Float32Array.of(
    ...[0, 1, 0, 0, 0, turn, turn, 1, 1, 1],
    ...[0.5, 0, 0, 0, 0, 0, 1, 2, 2, 2],
    ...[0, 0, 0, 0, 0, 0, 1, 1, 1, 1]
  ),
} as unknown as AnimationRig;
const worldMatrices = new Float32Array(48);
computeRigWorldMatrices(rig.parents, rig.restTRS, worldMatrices);

test("a rig's bones are a tree, with the roles and the sockets on them", () => {
  const offset = new Float32Array(16);
  const bones = getEditorBones(rig, { HIPS: 'hip', LEFT_HAND: 'tip', LEFT_INDEX_1: 'tip' }, [
    { name: 'grip', bone: 1, offset },
  ]);
  expect(bones[0].children).toEqual([bones[1]]);
  expect(bones[1].children).toEqual([bones[2]]);
  expect(bones.map(({ id, sockets }) => [id, sockets])).toEqual([
    ['0', []],
    ['1', ['grip']],
    ['2', []],
  ]);
  // A role is the first bone's of its name
  expect(bones.map(getBoneLabel)).toEqual(['hip · HIPS', 'tip · LEFT_HAND · LEFT_INDEX_1', 'tip']);
});

test("a bone's transform, to its parent and in the model", () => {
  const instance = { pose: rig.restTRS, worldMatrices };
  expect(getBoneTransform(instance, 1, 'LOCAL')).toEqual({
    position: '0.500, 0.000, 0.000 m',
    rotation: '0.0, 0.0, 0.0 °',
    scale: '2.000, 2.000, 2.000',
  });
  expect(getBoneTransform(instance, 1, 'MODEL')).toEqual({
    position: '0.000, 1.500, 0.000 m',
    rotation: '0.0, 0.0, 90.0 °',
    scale: '2.000, 2.000, 2.000',
  });
});

describe('picking', () => {
  /** 10 m in front of the model, 4 m high at it: 100 px a metre, y = 1 in the middle */
  const getView = (z = 10): BoneView => {
    const fov = THREE.MathUtils.radToDeg(2 * Math.atan(2 / 10));
    const camera = new THREE.PerspectiveCamera(fov, 2, 0.1, 100);
    camera.position.set(0, 1, z);
    camera.updateMatrixWorld();
    const toClip = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
    return { toClip, width: 800, height: 400 };
  };

  test('a joint is where it shows on the canvas', () => {
    const out = new THREE.Vector2();
    expect(projectBone(worldMatrices, 1, getView(), out)).toBe(true);
    expect([out.x, out.y]).toEqual([expect.closeTo(400), expect.closeTo(150)]);
    expect(projectBone(worldMatrices, 1, getView(-5), out)).toBe(false);
  });

  test('the nearest joint within reach, the parent of two at one place', () => {
    const view = getView();
    expect(pickBone(worldMatrices, view, { x: 405, y: 203 })).toBe(0);
    expect(pickBone(worldMatrices, view, { x: 400, y: 150 })).toBe(1);
    expect(pickBone(worldMatrices, view, { x: 400, y: 175 })).toBe(-1);
    expect(pickBone(worldMatrices, getView(-5), { x: 400, y: 200 })).toBe(-1);
  });
});
