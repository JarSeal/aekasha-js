// p845 D2: a mesh's `physics` (its JSON's props, a scene's inline mesh, createMeshEntity's props):
// a body on the mesh's entity, started inside createMeshEntity through the kernel's
// setMeshPhysicsHandler. So a scene load's mesh body is in the pending creates before physics'
// `entered` settles them, and a streaming cell's is made in the cell's creation scope (its tier).

import type * as THREE from 'three/webgpu';
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { MeshPhysicsHandler } from '../../kernel/mesh/Mesh';
import { lerror, lwarn } from '../../utils/Logger';
import {
  getColliderBounds,
  getColliderBoundsCentre,
  readScaledPositions,
} from './import/ColliderBounds';
import { createPhysicsEntity } from './PhysicsEntity';
import { toPhysicsEntityProps } from './PhysicsObjectData';
import type { PhysicsObjectData } from './PhysicsSchema';
import type { ColliderParams } from './types/PhysicsColliderTypes';
import type { PhysVector } from './types/PhysicsCommonTypes';

/**
 * Completes a mesh's collider from its geometry × the mesh's scale: a `TRIMESH`'s vertices and
 * indices, a `CONVEXHULL`'s vertices, a primitive's missing sizes from the geometry's bounds (a
 * box's half extents, a sphere's bounding sphere, a capsule's, cone's or cylinder's around y),
 * and, without a `translation`, a primitive's offset to the bounds' centre. A size given is kept
 * as it is (metres, not scaled). A geometry without positions completes nothing.
 * @internal
 */
export const completeMeshCollider = (
  params: ColliderParams,
  geometry: THREE.BufferGeometry,
  scale: PhysVector
): ColliderParams => {
  // Without positions: nothing to read, and the backend refuses the shape (logged, never thrown
  // out of createMeshEntity)
  if (!geometry.getAttribute('position')) return params;
  if (params.type === 'TRIMESH') {
    if (params.vertices && params.indices) return params;
    const vertices = readScaledPositions(geometry, scale);
    const indices = geometry.index
      ? Uint32Array.from(geometry.index.array)
      : Uint32Array.from({ length: vertices.length / 3 }, (_, i) => i);
    return { ...params, vertices, indices };
  }
  if (params.type === 'CONVEXHULL') {
    return params.vertices ? params : { ...params, vertices: readScaledPositions(geometry, scale) };
  }
  const bounds = getColliderBounds(params.type, geometry, scale);
  if (!bounds) return params;
  const completed: Record<string, unknown> = { ...params };
  for (const [key, value] of Object.entries(bounds)) {
    if (completed[key] === undefined) completed[key] = value;
  }
  if (!params.translation) {
    const centre = getColliderBoundsCentre(params.type, geometry, scale);
    if (centre) completed.translation = centre;
  }
  return completed as ColliderParams;
};

/**
 * Starts a mesh's `physics` body on its entity (`createPhysicsEntity` with the entity as its
 * target, so the body starts at the mesh's transform), its colliders completed from the mesh's
 * geometry. A failed create is logged, naming the mesh. A persistent mesh gets no body: physics
 * entities are deleted with their scene (a warning).
 * @internal
 */
export const spawnMeshPhysics: MeshPhysicsHandler = (
  entityId: number,
  data: PhysicsObjectData,
  world: ECSWorld
) => {
  const mesh = world.getComponent(entityId, ComponentType.OBJECT3D)?.value as THREE.Mesh;
  const label = (mesh.userData.id as string | undefined) ?? `entity ${entityId}`;
  if (world.hasComponent(entityId, ComponentType.PERSISTENT)) {
    lwarn(
      `[Physics] Mesh "${label}" is persistent: its physics isn't made (a body is deleted with its scene, the mesh with it).`
    );
    return;
  }
  const { props, opts } = toPhysicsEntityProps(data, entityId);
  props.colliders = props.colliders.map((collider) =>
    completeMeshCollider(collider, mesh.geometry, mesh.scale)
  );
  createPhysicsEntity(props, { ...opts, world }).catch((err: unknown) => {
    lerror(`[Physics] Mesh "${label}": its physics body could not be made.`, err);
  });
};
