import * as THREE from 'three/webgpu';
import { createMeshEntity, existsOrThrow, getECSWorld, getRenderer } from 'aekasha';
import type { ActionMapById } from 'aekasha';

// The IK reach example's ring: the point on the floor the arm reaches for, moved by the pointer
// (where it meets the floor) and by the move action (North screen-up, at a walking pace), held
// within the arm's reach.

/** The ring's speed under the keys or a stick, metres a second */
const RING_SPEED = 0.8;

/** The ring's camera, its action map, its band and where it starts */
type RingOptions = {
  camera: THREE.Camera;
  actions: ActionMapById<'exampleIkReach'>;
  /** The reach's band round the arm's base, metres */
  minRadius: number;
  maxRadius: number;
  /** Where it starts */
  start: { x: number; z: number };
};

/** Puts (x, z) within the band, along its line from the arm's base */
const clampToBand = (p: { x: number; z: number }, min: number, max: number) => {
  const r = Math.sqrt(p.x * p.x + p.z * p.z);
  if (r < 1e-6) {
    p.x = 0;
    p.z = min;
  } else if (r < min || r > max) {
    const s = (r < min ? min : max) / r;
    p.x *= s;
    p.z *= s;
  }
};

// #region ik-reach-ring (shown in the Hub: hub/pages/examples/ik-reach/)
/**
 * The ring: its `position` (y 0) and `update(delta)`, which moves it by the keys and places its
 * mesh. The pointer's moves land on the floor plane through the camera. Remove its listeners
 * with `dispose()`.
 */
export const createReachRing = ({ camera, actions, minRadius, maxRadius, start }: RingOptions) => {
  const world = getECSWorld();
  const mesh = createMeshEntity(
    { geo: 'exampleIkReachRingGeo', mat: 'exampleIkReachRing' },
    { appId: 'exampleIkReachRing' }
  );
  const position = { x: start.x, y: 0, z: start.z };
  const canvas = existsOrThrow(getRenderer()?.domElement, 'No canvas');
  const raycaster = new THREE.Raycaster();
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const pointer = new THREE.Vector2();
  const hit = new THREE.Vector3();
  const onPointer = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    pointer.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(pointer, camera);
    if (!raycaster.ray.intersectPlane(floor, hit)) return;
    position.x = hit.x;
    position.z = hit.z;
    clampToBand(position, minRadius, maxRadius);
  };
  // A press too: a tap moves the ring before its grab
  canvas.addEventListener('pointermove', onPointer);
  canvas.addEventListener('pointerdown', onPointer);
  const transform = { pos: { x: 0, y: 0.005, z: 0 } };
  const update = (delta: number) => {
    const move = actions.read('move');
    if (move.value > 0) {
      // Up is North, -Z
      position.x += move.x * RING_SPEED * delta;
      position.z -= move.y * RING_SPEED * delta;
      clampToBand(position, minRadius, maxRadius);
    }
    transform.pos.x = position.x;
    transform.pos.z = position.z;
    world.setTransform(mesh, transform);
  };
  const dispose = () => {
    canvas.removeEventListener('pointermove', onPointer);
    canvas.removeEventListener('pointerdown', onPointer);
  };
  return { position, update, dispose };
};
// #endregion ik-reach-ring
