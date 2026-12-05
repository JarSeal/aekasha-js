// p845 D1: a physics object's data (a mesh's `physics`, a scene's `physicsBodies` entry) as
// createPhysicsEntity's props and options, the one conversion the mesh's and the scene's spawns
// share. Plain data in, fresh objects out: the scene's data is reused on every visit, so nothing
// of it is handed on by reference.

import { packInteractionGroups } from './InteractionGroups';
import type { PhysicsEntityOpts, PhysicsEntityProps } from './PhysicsEntity';
import type {
  PhysicsBodyData,
  PhysicsColliderData,
  PhysicsObjectData,
  ScenePhysicsBodyDef,
} from './PhysicsSchema';
import type { RigidBodyParams } from './types/PhysicsBodyTypes';
import type { ColliderParams, InteractionGroupsAPI } from './types/PhysicsColliderTypes';
import type { PhysRotation, PhysVector } from './types/PhysicsCommonTypes';

/**
 * `createPhysicsEntity`'s two arguments, from a physics object's data.
 * @internal
 */
export type PhysicsEntityArgs = {
  /** The body, its colliders and the target. */
  props: PhysicsEntityProps & { colliders: ColliderParams[] };
  /** The tier, the world bounds and, for a scene entry, its app id and name. */
  opts: PhysicsEntityOpts;
};

const copyVector = ({ x, y, z }: PhysVector): PhysVector => ({ x, y, z });
const copyRotation = ({ x, y, z, w }: PhysRotation): PhysRotation => ({ x, y, z, w });

/** Euler angles (radians, three's default XYZ order, as a mesh's `rotation`) as a quaternion */
const eulerToQuaternion = ({ x, y, z }: PhysVector): PhysRotation => {
  const c1 = Math.cos(x / 2);
  const c2 = Math.cos(y / 2);
  const c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2);
  const s2 = Math.sin(y / 2);
  const s3 = Math.sin(z / 2);
  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 + s1 * s2 * c3,
    w: c1 * c2 * c3 - s1 * s2 * s3,
  };
};

const toRigidBodyParams = (body: PhysicsBodyData | undefined): RigidBodyParams => {
  if (!body) return { rigidType: 'FIXED' };
  const { linvel, angvel, lockTranslations, lockRotations, userData, ...rest } = body;
  return {
    ...rest,
    ...(linvel && { linvel: copyVector(linvel) }),
    ...(angvel && { angvel: copyVector(angvel) }),
    ...(lockTranslations && { lockTranslations: { ...lockTranslations } }),
    ...(lockRotations && { lockRotations: { ...lockRotations } }),
    ...(userData && { userData: { ...userData } }),
  };
};

/** Collision or solver groups as ColliderParams takes them: the data's group numbers packed */
const toInteractionGroups = (
  groups: NonNullable<PhysicsColliderData['collisionGroups']>
): InteractionGroupsAPI =>
  typeof groups === 'number' ? groups : packInteractionGroups(groups.memberships, groups.filter);

/** A collider's params; a `fromGeometry` shape without its arrays, which the mesh's spawn adds */
const toColliderParams = (collider: PhysicsColliderData): ColliderParams => {
  const { translation, rotation, userData, collisionGroups, solverGroups, ...shape } = collider;
  const params = { ...shape } as ColliderParams & { fromGeometry?: true };
  delete params.fromGeometry;
  if (translation) params.translation = copyVector(translation);
  if (rotation) params.rotation = copyRotation(rotation);
  if (userData) params.userData = { ...userData };
  // `!== undefined`: 0 is groups (in none)
  if (collisionGroups !== undefined) params.collisionGroups = toInteractionGroups(collisionGroups);
  if (solverGroups !== undefined) params.solverGroups = toInteractionGroups(solverGroups);
  return params;
};

/**
 * A physics object's data as `createPhysicsEntity`'s props and options: the body (a `FIXED` one
 * when the data has none), the colliders (their groups packed), the tier and the world bounds
 * action. A scene entry's
 * pose becomes the body's translation and rotation, and its `id` and `name` the entity's app id
 * and debug name. A `TRIMESH` or `CONVEXHULL` collider (`fromGeometry`) comes without its arrays:
 * the mesh's spawn fills them from its geometry.
 * @internal
 * @param target a mesh entity's id: its body starts at the entity's transform. `null` for a scene
 * entry, whose body starts at its `position`.
 */
export const toPhysicsEntityProps = (
  data: PhysicsObjectData | ScenePhysicsBodyDef,
  target: number | null
): PhysicsEntityArgs => {
  const body = toRigidBodyParams(data.body);
  const opts: PhysicsEntityOpts = {};
  if ('id' in data) {
    const { position, rotation, quaternion } = data;
    body.translation = position ? copyVector(position) : { x: 0, y: 0, z: 0 };
    if (quaternion) body.rotation = copyRotation(quaternion);
    else if (rotation) body.rotation = eulerToQuaternion(rotation);
    opts.appId = data.id;
    opts.debugData = { name: data.name ?? data.id };
  }
  if (data.tier?.initial) opts.initialTier = data.tier.initial;
  if (data.tier?.policy) opts.tierPolicy = true;
  if (data.worldBounds) opts.worldBounds = { action: data.worldBounds.action };
  return {
    props: {
      colliders: data.colliders.map(toColliderParams),
      body,
      ...(target !== null && { target }),
    },
    opts,
  };
};
