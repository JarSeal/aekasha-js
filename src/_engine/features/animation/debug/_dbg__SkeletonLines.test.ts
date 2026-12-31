import * as THREE from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { createArrayWriteTarget, LineWriter } from '../../lines/LineWriter';
import { createAnimationPlayer } from '../AnimationPlayer';
import type { AnimationData, AnimationRig } from '../AnimationTypes';
import { resolveRigSockets } from '../BoneSockets';
import { computeRigWorldMatrices } from '../RigMatrices';
import {
  writeSkeletonSegments,
  writeSocketSegments,
  type SkeletonWriters,
} from './_dbg__SkeletonLines';

vi.mock(import('../graph/AnimGraphSceneData'), async (importOriginal) => ({
  ...(await importOriginal()),
  findSceneRigSockets: () => ({
    grip: { bone: 'tip', position: { x: 0.5, y: 0, z: 0 } },
    // A role the instance has no roles for: left out
    back: { role: 'SPINE_3' },
  }),
}));

/** `hip` (a skin joint, 1 m up, turned 90° about z) and `tip`, a node off the skin 0.5 m along
 * the hip's x */
const createInstance = (): AnimationData => {
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
  const rig: AnimationRig = {
    names: ['hip', 'tip'],
    parents: Int16Array.of(-1, 0),
    restTRS: Float32Array.of(
      ...[0, 1, 0, turn.x, turn.y, turn.z, turn.w, 1, 1, 1],
      ...[0.5, 0, 0, 0, 0, 0, 1, 1, 1, 1]
    ),
    morphOffsets: Uint16Array.of(0, 0, 0),
    restWeights: new Float32Array(0),
  };
  const bones = [new THREE.Bone(), new THREE.Bone()];
  const worldMatrices = new Float32Array(32);
  computeRigWorldMatrices(rig.parents, rig.restTRS, worldMatrices);
  const frameRoot = new THREE.Group();
  return {
    importId: 'test',
    root: frameRoot,
    rig,
    bones,
    skeletons: [new THREE.Skeleton([bones[0]])],
    meshEntityIds: [],
    skinFrame: frameRoot,
    pose: rig.restTRS.slice(),
    worldMatrices,
    matricesVersion: 0,
    frameAdvance: new Float64Array(1),
    morphWeights: new Float32Array(0),
    morphMeshes: [],
    pieces: [],
    hasWorldPieces: false,
    rootMatrix: new Float32Array(16),
    isSimulated: false,
    stepHistory: null,
    rootStepPose: new Float64Array(7),
    restHeight: 0,
    player: createAnimationPlayer(),
  };
};

const createWriters = () => {
  const targets = {
    joints: createArrayWriteTarget(8),
    nodes: createArrayWriteTarget(8),
    axisX: createArrayWriteTarget(8),
    axisY: createArrayWriteTarget(8),
    axisZ: createArrayWriteTarget(8),
    sockets: createArrayWriteTarget(8),
  };
  const writers = Object.fromEntries(
    Object.entries(targets).map(([id, target]) => [id, new LineWriter(target)])
  ) as SkeletonWriters;
  /** A line's segments, rounded to 0.1 mm */
  const segments = (id: keyof SkeletonWriters) =>
    [...targets[id].positions.subarray(0, writers[id].segmentCount * 6)].map(
      (value) => Math.round(value * 1e4) / 1e4 + 0
    );
  return { writers, segments };
};

// The root 10 m along x, turned 90° about y (its x is the world's -z, its z the world's x),
// scaled 2
const root = new THREE.Matrix4().compose(
  new THREE.Vector3(10, 0, 0),
  new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2),
  new THREE.Vector3(2, 2, 2)
);

test('a skeleton is drawn in the world from its root: joints, other nodes and the axis ticks', () => {
  const data = createInstance();
  const { writers, segments } = createWriters();
  writeSkeletonSegments(data, root.elements, 0.05, writers);

  // The hip from the root's origin, 2 m up (scaled); the tip 0.5 m along the hip's x (the
  // root's y after the hip's turn), 1 m (scaled) above it
  expect(segments('joints')).toEqual([10, 0, 0, 10, 2, 0]);
  expect(segments('nodes')).toEqual([10, 2, 0, 10, 3, 0]);
  // The ticks: 0.05 in the root's space (0.1 in the world's), along each node's axes
  expect(segments('axisX')).toEqual([10, 2, 0, 10, 2.1, 0, 10, 3, 0, 10, 3.1, 0]);
  expect(segments('axisY')).toEqual([10, 2, 0, 10, 2, 0.1, 10, 3, 0, 10, 3, 0.1]);
  expect(segments('axisZ')).toEqual([10, 2, 0, 10.1, 2, 0, 10, 3, 0, 10.1, 3, 0]);
});

test("a rig's sockets: a segment from the bone and their axis ticks, three times a node's", () => {
  const data = createInstance();
  const { writers, segments } = createWriters();
  writeSkeletonSegments(data, root.elements, 0.05, writers);
  writeSocketSegments(data, resolveRigSockets(data), root.elements, 0.05, writers);
  // The grip 0.5 along the tip's x (the world's up), scaled 2: 1 m above the tip
  expect(segments('sockets')).toEqual([10, 3, 0, 10, 4, 0]);
  // After the nodes' ticks: 0.15 in the root's space, 0.3 in the world's
  expect(segments('axisX').slice(12)).toEqual([10, 4, 0, 10, 4.3, 0]);
  expect(segments('axisY').slice(12)).toEqual([10, 4, 0, 10, 4, 0.3]);
  expect(segments('axisZ').slice(12)).toEqual([10, 4, 0, 10.3, 4, 0]);
});
