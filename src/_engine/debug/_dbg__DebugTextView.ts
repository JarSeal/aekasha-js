// p394 D4: what the debug text overlays (Entity names, the bodies' names, the spatial cells'
// counts) share: the active camera's view, read once a frame, and a point's test against it (in
// its frustum and within a radius of it), so an overlay draws only what can be read.
import * as THREE from 'three/webgpu';
import { getActiveCamera } from '../kernel/camera/Camera';

const frustum = new THREE.Frustum();
const viewProjection = new THREE.Matrix4();
const cameraPosition = new THREE.Vector3();

/**
 * Reads the active camera's view for this frame's overlay draws.
 * @returns false without an active camera (draw nothing)
 */
export const updateDebugTextView = () => {
  const camera = getActiveCamera();
  if (!camera) return false;
  camera.updateMatrixWorld();
  frustum.setFromProjectionMatrix(
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  );
  cameraPosition.setFromMatrixPosition(camera.matrixWorld);
  return true;
};

/** Whether a point is in the view `updateDebugTextView` read and within `radius` metres of its
 * camera. */
export const isInDebugTextView = (point: THREE.Vector3, radius: number) =>
  point.distanceToSquared(cameraPosition) <= radius * radius && frustum.containsPoint(point);

/** How far a colour goes towards white for the plate (`toDebugTextColor`) */
const LIGHTEN = 0.4;

/**
 * A colour (`0xrrggbb`) lightened for debug text's dark plate: 40 % of the way to white, so a dark
 * one (a wireframe's dark red, a domain's blue) still reads, its hue kept to match what it names.
 */
export const toDebugTextColor = (color: number) => {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  return (
    (Math.round(r + (255 - r) * LIGHTEN) << 16) |
    (Math.round(g + (255 - g) * LIGHTEN) << 8) |
    Math.round(b + (255 - b) * LIGHTEN)
  );
};
