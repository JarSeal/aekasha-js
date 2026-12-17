import { beforeAll, describe, expect, test, vi } from 'vitest';
import { stubKitDomAsync } from '../../ui/testing/KitDom';
import type { ViewCameraPose, ViewCameraStore } from './_dbg__ViewCamera';

vi.mock('../../kernel/render/Renderer', () => ({
  getCanvasElem: () => document.getElementById('viewCameraCanvas'),
  getRenderer: () => null,
}));
vi.mock('../../kernel/loop/MainLoop', () => ({
  isMasterPlayOn: () => true,
  onMasterPlayChange: () => () => {},
}));

beforeAll(async () => {
  await stubKitDomAsync();
  const canvas = document.createElement('canvas');
  canvas.id = 'viewCameraCanvas';
  document.body.appendChild(canvas);
});

const POSE: ViewCameraPose = {
  position: { x: 0, y: 2, z: 5 },
  target: { x: 0, y: 1, z: 0 },
  fov: 40,
};

/** OrbitControls' update goes through spherical coordinates */
const round = (v: { toArray: () => number[] }) =>
  v.toArray().map((n) => Math.round(n * 1e6) / 1e6 + 0);
const roundPose = ({ position, target, fov }: ViewCameraPose) => ({
  position: { x: +position.x.toFixed(6), y: +position.y.toFixed(6), z: +position.z.toFixed(6) },
  target: { x: +target.x.toFixed(6), y: +target.y.toFixed(6), z: +target.z.toFixed(6) },
  fov,
});

const createStore = () => {
  const poses = new Map<string | null, ViewCameraPose>();
  const store: ViewCameraStore = {
    load: (key) => poses.get(key),
    save: (key, pose) => poses.set(key, pose),
    clear: (key) => (key === undefined ? poses.clear() : poses.delete(key)),
  };
  return { store, poses };
};

describe('createViewCamera', () => {
  test('a follow offset moves the camera and its target, and poses are without it', async () => {
    const { createViewCamera } = await import('./_dbg__ViewCamera');
    const { store, poses } = createStore();
    const viewCam = createViewCamera({ viewId: 'offsetTest', defaultPose: POSE, store });
    viewCam.setOffset(3, 0, -2);
    expect(round(viewCam.camera.position)).toEqual([3, 2, 3]);
    expect(round(viewCam.controls.target)).toEqual([3, 1, -2]);
    expect(roundPose(viewCam.getPose())).toEqual(POSE);
    // The controls' drag ends: saved as the subject's
    viewCam.controls.dispatchEvent({ type: 'end' });
    expect(roundPose(poses.get(null)!)).toEqual(POSE);
    viewCam.setOffset(4, 0, -2);
    expect(round(viewCam.camera.position)).toEqual([4, 2, 3]);
    // Another key's pose goes where the subject is
    poses.set('other', { ...POSE, position: { x: 1, y: 2, z: 5 } });
    viewCam.setPoseKey('other');
    expect(round(viewCam.camera.position)).toEqual([5, 2, 3]);
    viewCam.resetPose();
    expect(round(viewCam.controls.target)).toEqual([4, 1, -2]);
    viewCam.setOffset(0, 0, 0);
    expect(roundPose(viewCam.getPose())).toEqual(POSE);
    expect(round(viewCam.camera.position)).toEqual([0, 2, 5]);
    viewCam.dispose();
  });
});
