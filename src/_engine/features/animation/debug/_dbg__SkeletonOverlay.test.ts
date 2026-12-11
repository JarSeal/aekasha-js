import * as THREE from 'three/webgpu';
import { expect, test } from 'vitest';
import { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { createArrayWriteTarget, LineWriter } from '../../lines/LineWriter';
import { createAnimationPlayer } from '../AnimationPlayer';
import type { AnimationData, AnimationRig } from '../AnimationTypes';
import { computeRigWorldMatrices } from '../RigMatrices';
import { getSkinFrame, writeSkeletonSegments, type SkeletonWriters } from './_dbg__SkeletonOverlay';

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
  return {
    importId: 'test',
    root: new THREE.Group(),
    rig,
    bones,
    skeletons: [new THREE.Skeleton([bones[0]])],
    meshEntityIds: [],
    pose: rig.restTRS.slice(),
    worldMatrices,
    morphWeights: new Float32Array(0),
    morphMeshes: [],
    pieces: [],
    hasWorldPieces: false,
    rootMatrix: new Float32Array(16),
    isSimulated: false,
    stepHistory: null,
    rootStepPose: new Float64Array(7),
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

test('a skeleton is drawn in the world from its root: joints, other nodes and the axis ticks', () => {
  const data = createInstance();
  // The root 10 m along x, turned 90° about y (its x is the world's -z, its z the world's x),
  // scaled 2
  const root = new THREE.Matrix4().compose(
    new THREE.Vector3(10, 0, 0),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2),
    new THREE.Vector3(2, 2, 2)
  );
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

test('a skeleton is drawn where its skin is: the first skinned mesh, else the root (p384 Phase 5)', () => {
  const world = new ECSWorld({ id: 'skeletonOverlaySkinFrame', maxEntities: 8 });
  const data = createInstance();
  // A prop without skins: its root
  expect(getSkinFrame(world, data)).toBe(data.root);
  // A plain mesh entity first, then the skinned one (moved in the root by an app)
  const plain = world.createEntity();
  world.addComponent(plain, ComponentType.OBJECT3D, { value: new THREE.Mesh(), _lastVersion: 0 });
  const skin = new THREE.SkinnedMesh();
  skin.position.set(0, -0.9, 0);
  const skinned = world.createEntity();
  world.addComponent(skinned, ComponentType.OBJECT3D, { value: skin, _lastVersion: 0 });
  expect(getSkinFrame(world, { ...data, meshEntityIds: [plain, skinned] })).toBe(skin);
});
