// p398 D2: the placed decal window's "Snap to target": the point of the target's surface nearest
// the decal's position and its triangle's normal, in the target's space (where a placed decal's
// placement is). Every triangle of every plain mesh in the target's Object3D (itself or its
// children: an imported model), so it's for the debugger only: a large mesh takes a while. An
// instanced, batched or skinned mesh is skipped (its triangles aren't where its geometry says).
import * as THREE from 'three/webgpu';
import type { DecalVector } from '../DecalTypes';

/** A surface point and its triangle's unit normal, in the target's space. */
export type DecalSnap = { position: DecalVector; normal: DecalVector; distance: number };

const toTarget = new THREE.Matrix4();
const triangle = new THREE.Triangle();
const closest = new THREE.Vector3();
const normal = new THREE.Vector3();

/** Whether the mesh's triangles are its geometry's, placed by its world matrix alone */
const isPlainMesh = (object: THREE.Object3D): object is THREE.Mesh =>
  (object as THREE.Mesh).isMesh === true &&
  !(object as THREE.InstancedMesh).isInstancedMesh &&
  !(object as THREE.BatchedMesh).isBatchedMesh &&
  !(object as THREE.SkinnedMesh).isSkinnedMesh;

/** A vertex of the geometry, in the target's space */
const readVertex = (position: THREE.BufferAttribute, index: number, out: THREE.Vector3) =>
  out.fromBufferAttribute(position, index).applyMatrix4(toTarget);

/**
 * The point of the target's surface nearest `point` (in the target's space) and its triangle's
 * normal (its winding's front side), or null for a target without a plain mesh's triangle.
 * @param target the target's Object3D: its world matrix is the target's space
 */
export const findNearestDecalSurfacePoint = (
  target: THREE.Object3D,
  point: DecalVector
): DecalSnap | null => {
  target.updateWorldMatrix(true, true);
  const inverse = target.matrixWorld.clone().invert();
  const query = new THREE.Vector3(point.x, point.y, point.z);
  let best: DecalSnap | null = null;
  target.traverse((object) => {
    if (!isPlainMesh(object)) return;
    const position = object.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!position) return;
    toTarget.multiplyMatrices(inverse, object.matrixWorld);
    const index = object.geometry.index;
    const count = index ? index.count : position.count;
    for (let i = 0; i + 2 < count; i += 3) {
      const a = index ? index.getX(i) : i;
      const b = index ? index.getX(i + 1) : i + 1;
      const c = index ? index.getX(i + 2) : i + 2;
      readVertex(position, a, triangle.a);
      readVertex(position, b, triangle.b);
      readVertex(position, c, triangle.c);
      if (triangle.getArea() < 1e-12) continue;
      triangle.closestPointToPoint(query, closest);
      const distance = closest.distanceTo(query);
      if (best && distance >= best.distance) continue;
      triangle.getNormal(normal);
      best = {
        position: { x: closest.x, y: closest.y, z: closest.z },
        normal: { x: normal.x, y: normal.y, z: normal.z },
        distance,
      };
    }
  });
  return best;
};
