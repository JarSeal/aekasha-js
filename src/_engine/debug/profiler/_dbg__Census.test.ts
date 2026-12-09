import * as THREE from 'three/webgpu';
import { expect, test, vi } from 'vitest';

// The census walks the root scene against the active camera, in the Runtime view, no worlds
const target = vi.hoisted(() => ({
  scene: null as THREE.Scene | null,
  camera: undefined as THREE.Camera | undefined,
}));
vi.mock(import('../../kernel/scene/Scene'), () => ({ getRootScene: () => target.scene }));
vi.mock(import('../../kernel/camera/Camera'), () => ({
  getActiveCamera: () => target.camera,
  isDebugCameraActive: () => false,
}));
vi.mock(import('../../kernel/render/Views'), () => ({
  isRuntimeViewActive: () => true,
  getActiveView: () => null,
  getActiveViewCamera: () => null,
}));
vi.mock(import('../../kernel/ecs/ECS'), () => ({ getAllECSWorlds: () => [] }));

import { runSceneCensus } from './_dbg__Census';

/** A skinned mesh at `z` bound to `skeleton`, its sphere set (never skinned on the CPU) */
const createSkinnedMesh = (skeleton: THREE.Skeleton, z: number) => {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicNodeMaterial());
  mesh.bind(skeleton);
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  mesh.position.z = z;
  return mesh;
};

test('the census counts a skeleton once however many meshes share it, in view when one is', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.z = 10;
  const body = new THREE.Skeleton([new THREE.Bone(), new THREE.Bone(), new THREE.Bone()]);
  const tail = new THREE.Skeleton([new THREE.Bone(), new THREE.Bone()]);
  // The body and its clothes share a skeleton: one in front of the camera, one behind it
  scene.add(createSkinnedMesh(body, 0), createSkinnedMesh(body, 20), createSkinnedMesh(tail, 20));
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  target.scene = scene;
  target.camera = camera;

  const census = runSceneCensus(true);
  expect(census?.kinds.SKINNED_MESH.objects).toEqual({ inView: 1, total: 3 });
  expect(census?.skinning).toEqual({
    skeletons: { inView: 1, total: 2 },
    bones: { inView: 3, total: 5 },
    maxBones: 3,
  });

  // A walk starts again from zero
  scene.remove(scene.children[2]);
  expect(runSceneCensus(true)?.skinning).toEqual({
    skeletons: { inView: 1, total: 1 },
    bones: { inView: 3, total: 3 },
    maxBones: 3,
  });
});
