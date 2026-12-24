import * as THREE from 'three';
import { expect, test } from 'vitest';
import scene from './animationShowcase.scene.json';
import {
  CROWD_CAMERA,
  CROWD_COPIES,
  CROWD_COUNT,
  CROWD_NEAR_AHEAD,
  CROWD_RADIUS,
  getCrowdPlaces,
} from './animationShowcaseCrowdLayout';
import {
  getRowPose,
  OVERVIEW_POSE,
  SHOWCASE_ROWS,
  type ShowcasePose,
} from './animationShowcaseRows';

const row = SHOWCASE_ROWS.find(({ id }) => id === 'crowd')!;

const cameraOf = (pose: ShowcasePose, aspect: number) => {
  const camera = new THREE.PerspectiveCamera(50, aspect, 0.1, 300);
  camera.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
  camera.lookAt(pose.look.x, pose.look.y, pose.look.z);
  camera.updateMatrixWorld();
  return camera;
};
const isSeen = (camera: THREE.Camera, x: number, y: number, z: number) => {
  const ndc = new THREE.Vector3(x, y, z).project(camera);
  return Math.abs(ndc.x) < 1 && Math.abs(ndc.y) < 1 && Math.abs(ndc.z) < 1;
};

test('the crowd: its copies, every model with every gait, the locomotion set of its rig', () => {
  expect(row.copies).toHaveLength(CROWD_COUNT);
  row.copies.forEach(({ importId }, i) => expect(importId).toBe(CROWD_COPIES[i].importId));
  for (const importId of ['aekashaMannequin', 'ualMannequin', 'mpfbHuman']) {
    const gaits = new Set(CROWD_COPIES.filter((c) => c.importId === importId).map((c) => c.gait));
    expect(gaits.size, importId).toBe(4);
  }
  for (const { importId, clipSet } of CROWD_COPIES) {
    expect(clipSet).toBe(
      importId === 'mpfbHuman' ? 'humanoidLocomotionMpfb' : 'humanoidLocomotion'
    );
  }
});

test('the places: the same every visit, the near ten in the camera’s view, all over the ground', () => {
  const places = getCrowdPlaces();
  expect(getCrowdPlaces()).toEqual(places);
  const ground = scene.meshes.find(({ props }) => props.appId === 'animationShowcaseCrowdGround')!;
  const geo = scene.geometries.find(({ id }) => id === ground.props.geo)!;
  const { width, depth } = geo.params as { width: number; depth: number };
  const camera = cameraOf(getRowPose(row, 50, 16 / 9), 16 / 9);
  places.forEach(({ x, z }, i) => {
    const distance = Math.hypot(x, z - CROWD_CAMERA.z);
    expect(distance, `copy ${i}`).toBeLessThanOrEqual(CROWD_RADIUS);
    expect(Math.abs(x - ground.props.position!.x) + 1, `copy ${i} x`).toBeLessThan(width / 2);
    expect(Math.abs(z - ground.props.position!.z) + 1, `copy ${i} z`).toBeLessThan(depth / 2);
    if (i < 10) {
      const ahead = CROWD_CAMERA.z - z;
      expect(ahead).toBeGreaterThanOrEqual(CROWD_NEAR_AHEAD.min);
      expect(ahead).toBeLessThanOrEqual(CROWD_NEAR_AHEAD.max);
      for (const y of [0, row.height]) expect(isSeen(camera, x, y, z), `near ${i}`).toBe(true);
    }
  });
});

test('no copy of the crowd in the overview’s or a row behind it’s view', () => {
  const others = [
    OVERVIEW_POSE,
    ...SHOWCASE_ROWS.filter((other) => other.z < row.z).map((other) =>
      getRowPose(other, 50, 16 / 9)
    ),
  ];
  for (const aspect of [16 / 9, 4 / 3]) {
    for (const pose of others) {
      const camera = cameraOf(pose, aspect);
      getCrowdPlaces().forEach(({ x, z }, i) => {
        for (const y of [0, row.height]) {
          expect(isSeen(camera, x, y, z), `copy ${i} from ${pose.pos.z}`).toBe(false);
        }
      });
    }
  }
});
