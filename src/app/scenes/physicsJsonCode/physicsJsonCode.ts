import type * as THREE from 'three/webgpu';
import { createGeometry, createMeshEntity, existsOrThrow, getECSWorld, getMaterial } from 'aekasha';
import type { GeoProps, MeshProps } from 'aekasha';
import {
  createJoint,
  createMultibodyJoint,
  createPhysicsEntity,
  packInteractionGroups,
} from 'aekasha/physics';
import type { ColliderParams, PhysVector, RigidBodyParams } from 'aekasha/physics';

/** The rope links' checker colours, as physicsJson's matOverrides give them */
const ROPE_COLORS = { checkerColorA: '#a18862', checkerColorB: '#7b6b54' };

/** A body's RigidBodyAPI id, read back from the entity createPhysicsEntity attached it to */
const getRigidBodyId = (entityId: number, appId: string) =>
  existsOrThrow(
    getECSWorld().getRigidBody(entityId),
    `physicsJsonCode: the entity "${appId}" has no rigid body.`
  ).id;

/** A box geometry of the given size */
const createBoxGeometry = (id: string, width: number, height: number, depth: number) =>
  createGeometry({ id, type: 'BOX', params: { width, height, depth } } satisfies GeoProps);

/** The scene's geometries, made once per load */
const createGeometries = () => ({
  ground: createBoxGeometry('physicsJsonGroundGeo', 40, 0.5, 24),
  ramp: createBoxGeometry('physicsJsonRampGeo', 4, 0.2, 6),
  cube: createBoxGeometry('physicsJsonCubeGeo', 1, 1, 1),
  box: createBoxGeometry('physicsJsonBoxGeo', 0.8, 0.8, 0.8),
  slider: createBoxGeometry('physicsJsonSliderGeo', 0.6, 0.6, 0.6),
  ball: createGeometry({ id: 'physicsJsonBallGeo', type: 'SPHERE', params: { radius: 0.4 } }),
  post: createGeometry<THREE.CylinderGeometry>({
    id: 'physicsJsonPostGeo',
    type: 'CYLINDER',
    params: { radiusTop: 0.4, radiusBottom: 0.4, height: 1.2, radialSegments: 16 },
  }),
  cone: createGeometry<THREE.ConeGeometry>({
    id: 'physicsJsonConeGeo',
    type: 'CONE',
    params: { radius: 0.5, height: 1, radialSegments: 12 },
  }),
  plank: createBoxGeometry('physicsJsonPlankGeo', 3, 0.2, 3),
  doorPost: createBoxGeometry('physicsJsonDoorPostGeo', 0.2, 2.6, 0.2),
  door: createBoxGeometry('physicsJsonDoorGeo', 2, 2.2, 0.1),
  anchor: createBoxGeometry('physicsJsonAnchorGeo', 0.4, 0.4, 0.4),
  link: createBoxGeometry('physicsJsonLinkGeo', 0.6, 0.2, 0.2),
  weight: createGeometry({ id: 'physicsJsonWeightGeo', type: 'SPHERE', params: { radius: 0.35 } }),
  bar: createBoxGeometry('physicsJsonBarGeo', 1.2, 0.2, 0.2),
});

// The swing's and the flap's range, -60° to +10° from level, as ±35° about a frame turned to its
// centre, -25°. Written as physicsJson's decimals (not computed), so both scenes give Rapier the
// same f32s.
/** ±35° in radians */
const BAR_HALF_RANGE = 0.61086524;
/** A turn of -25° about z: the swing's frame on its anchor */
const SWING_FRAME1 = { x: 0, y: 0, z: -0.21643961, w: 0.97629601 };
/** The hinge's x along world z (a turn of -90° about y): the flap's frame on the bar */
const FLAP_FRAME2 = { x: 0, y: -0.70710678, z: 0, w: 0.70710678 };
/** FLAP_FRAME2 turned by -25° about its x: the flap's frame on its anchor */
const FLAP_FRAME1 = { x: -0.15304592, y: -0.69034553, z: -0.15304592, w: 0.69034553 };

/** A geometry's positions, for a TRIMESH's or a CONVEXHULL's vertices */
const readVertices = (geo: THREE.BufferGeometry) =>
  Float32Array.from(geo.getAttribute('position').array);

// #region body-on-mesh (shown in the Hub: features/physics, Physics in JSON)
/**
 * A mesh with a body: the body starts at the mesh (its `target`), and a collider's sizes not given
 * come from the mesh's geometry. No `body` is a fixed one.
 * @returns the body's id, for the joints
 */
const createBodyMeshAsync = async (
  mesh: MeshProps & { appId: string },
  collider: ColliderParams,
  body: RigidBodyParams = { rigidType: 'FIXED' }
) => {
  const entityId = createMeshEntity({ castShadow: true, receiveShadow: true, ...mesh });
  await createPhysicsEntity({ colliders: [collider], body, target: entityId });
  return getRigidBodyId(entityId, mesh.appId);
};
// #endregion body-on-mesh

// #region headless-body (shown in the Hub: features/physics, Physics in JSON)
/** A body without a mesh at a place: a fixed one, its app id and debug name given */
const createHeadlessBodyAsync = async (
  appId: string,
  name: string,
  translation: PhysVector,
  collider: ColliderParams
) => {
  const entityId = await createPhysicsEntity(
    { colliders: [collider], body: { rigidType: 'FIXED', translation } },
    { appId, debugData: { name } }
  );
  return getRigidBodyId(entityId, appId);
};
// #endregion headless-body

/**
 * physicsJson's physics objects in code: the same meshes, bodies and joints at the same places,
 * with the same app ids, made in the order physicsJson's load makes them (its meshes in the JSON's
 * order, then its `physicsBodies`, then its `joints`), so the determinism probe gives both scenes
 * the same hash (`yarn verify:scenes` checks it: this scene's `sameHashAs`). A change to either
 * scene goes into the other.
 */
export const scene = async () => {
  const geo = createGeometries();
  const grid = existsOrThrow(getMaterial('triplanarGrid'), 'physicsJsonCode: no triplanarGrid.');
  const checkerboard = existsOrThrow(
    getMaterial('triplanarCheckerboard'),
    'physicsJsonCode: no triplanarCheckerboard.'
  );
  const dynamic: RigidBodyParams = { rigidType: 'DYNAMIC' };

  // The ground and the ramp, with a box sliding down the ramp
  await createBodyMeshAsync(
    {
      appId: 'physicsJsonGround',
      geo: geo.ground,
      mat: grid,
      castShadow: false,
      position: { x: 0, y: -0.25, z: 0 },
    },
    { type: 'BOX', friction: 2 }
  );
  await createBodyMeshAsync(
    {
      appId: 'physicsJsonRamp',
      geo: geo.ramp,
      mat: grid,
      position: { x: -13, y: 1.4, z: 0 },
      rotation: { x: -0.46, y: 0, z: 0 },
    },
    { type: 'BOX', friction: 0.1 }
  );
  await createBodyMeshAsync(
    {
      appId: 'physicsJsonSlider',
      geo: geo.slider,
      mat: checkerboard,
      position: { x: -13, y: 4, z: 2 },
    },
    { type: 'BOX', friction: 0.1 },
    dynamic
  );

  // A frictionless, bouncy box dropped spinning (physicsJson's mesh JSON)
  await createBodyMeshAsync(
    {
      appId: 'physicsJsonSpinningBox',
      geo: geo.cube,
      mat: checkerboard,
      position: { x: -9, y: 3, z: 4 },
    },
    { type: 'BOX', restitution: 0.5, friction: 0 },
    { rigidType: 'DYNAMIC', angvel: { x: 1, y: -2, z: 20 } }
  );

  // A stack of three boxes, and a spinning ball dropped onto it
  for (let i = 0; i < 3; i++) {
    await createBodyMeshAsync(
      {
        appId: `physicsJsonStack${i}`,
        geo: geo.box,
        mat: checkerboard,
        position: { x: -5, y: 0.4 + 0.8 * i, z: -2 },
      },
      { type: 'BOX' },
      dynamic
    );
  }
  await createBodyMeshAsync(
    {
      appId: 'physicsJsonBall',
      geo: geo.ball,
      mat: checkerboard,
      position: { x: -4.7, y: 6, z: -2 },
    },
    { type: 'BALL', restitution: 0.3 },
    { rigidType: 'DYNAMIC', angvel: { x: 0, y: 0, z: -3 } }
  );

  // #region from-geometry (shown in the Hub: features/physics, Physics in JSON)
  // A post with its triangles as its collider, and a cone (its convex hull) tipped onto it
  await createBodyMeshAsync(
    { appId: 'physicsJsonPost', geo: geo.post, mat: grid, position: { x: 0, y: 0.6, z: 3 } },
    {
      type: 'TRIMESH',
      vertices: readVertices(geo.post),
      indices: Uint32Array.from(existsOrThrow(geo.post.getIndex(), 'No post index.').array),
    }
  );
  await createBodyMeshAsync(
    {
      appId: 'physicsJsonCone',
      geo: geo.cone,
      mat: checkerboard,
      position: { x: 0.2, y: 3, z: 3 },
      rotation: { x: 0, y: 0, z: 0.6 },
    },
    { type: 'CONVEXHULL', vertices: readVertices(geo.cone), density: 2 },
    dynamic
  );
  // #endregion from-geometry

  // #region collision-groups (shown in the Hub: features/physics, Physics in JSON)
  // A plank in collision group 1, a box that lands on it, and a ghost box in group 3 that
  // collides with group 0 only, so it falls through the plank onto the ground
  await createBodyMeshAsync(
    { appId: 'physicsJsonPlank', geo: geo.plank, mat: grid, position: { x: 4, y: 1.5, z: -3 } },
    {
      type: 'BOX',
      collisionGroups: packInteractionGroups(
        [1],
        Array.from({ length: 16 }, (_, group) => group)
      ),
    }
  );
  await createBodyMeshAsync(
    {
      appId: 'physicsJsonPlankBox',
      geo: geo.box,
      mat: checkerboard,
      position: { x: 3.4, y: 4, z: -3 },
    },
    { type: 'BOX' },
    dynamic
  );
  await createBodyMeshAsync(
    {
      appId: 'physicsJsonGhostBox',
      geo: geo.box,
      mat: checkerboard,
      matOverrides: {
        nodes: { colorNode: { checkerColorA: '#5b7fb3', checkerColorB: '#4a6896' } },
      },
      position: { x: 4.6, y: 4, z: -3 },
    },
    { type: 'BOX', collisionGroups: packInteractionGroups([3], [0]) },
    dynamic
  );
  // #endregion collision-groups

  // The door's post (drawn only: its body is the headless one below) and the door
  createMeshEntity(
    {
      geo: geo.doorPost,
      mat: grid,
      castShadow: true,
      receiveShadow: true,
      position: { x: 8, y: 1.3, z: 2 },
    },
    { appId: 'physicsJsonDoorPostMesh' }
  );
  const doorId = await createBodyMeshAsync(
    {
      appId: 'physicsJsonDoor',
      geo: geo.door,
      mat: checkerboard,
      matOverrides: {
        nodes: { colorNode: { checkerColorA: '#8a6440', checkerColorB: '#765536' } },
      },
      position: { x: 9.1, y: 1.3, z: 2 },
    },
    { type: 'BOX', density: 0.5 },
    dynamic
  );

  // The rope: a fixed anchor, four links and a weight, started level to the anchor's right
  const ropeIds = [
    await createBodyMeshAsync(
      {
        appId: 'physicsJsonRopeAnchor',
        geo: geo.anchor,
        mat: grid,
        position: { x: 12, y: 7, z: -2 },
      },
      { type: 'BOX' }
    ),
  ];
  for (let i = 0; i < 4; i++) {
    ropeIds.push(
      await createBodyMeshAsync(
        {
          appId: `physicsJsonRopeLink${i}`,
          geo: geo.link,
          mat: checkerboard,
          matOverrides: { nodes: { colorNode: ROPE_COLORS } },
          position: { x: 12.5 + 0.6 * i, y: 7, z: -2 },
        },
        { type: 'BOX' },
        dynamic
      )
    );
  }
  ropeIds.push(
    await createBodyMeshAsync(
      {
        appId: 'physicsJsonRopeWeight',
        geo: geo.weight,
        mat: checkerboard,
        position: { x: 14.95, y: 7, z: -2 },
      },
      { type: 'BALL', density: 3 },
      dynamic
    )
  );

  // Two bars level to their anchors' right: one on a ball joint (pushed sideways), one on a hinge
  const barPair = async (name: 'Swing' | 'Flap', z: number, colors: Record<string, string>) => [
    await createBodyMeshAsync(
      {
        appId: `physicsJson${name}Anchor`,
        geo: geo.anchor,
        mat: grid,
        position: { x: 15, y: 5, z },
      },
      { type: 'BOX' }
    ),
    await createBodyMeshAsync(
      {
        appId: `physicsJson${name}Bar`,
        geo: geo.bar,
        mat: checkerboard,
        matOverrides: { nodes: { colorNode: colors } },
        position: { x: 15.8, y: 5, z },
      },
      { type: 'BOX' },
      name === 'Swing' ? { rigidType: 'DYNAMIC', linvel: { x: 0, y: 0, z: 2 } } : dynamic
    ),
  ];
  const swingIds = await barPair('Swing', 5, {
    checkerColorA: '#6f8f5a',
    checkerColorB: '#5a7549',
  });
  const flapIds = await barPair('Flap', 8, { checkerColorA: '#8f5a6f', checkerColorB: '#754959' });

  // The bodies without meshes: the sensor under the stack and the door's post
  await createHeadlessBodyAsync(
    'physicsJsonSensor',
    'Sensor under the stack',
    { x: -5, y: 0.25, z: -2 },
    { type: 'BOX', hx: 2, hy: 0.25, hz: 2, isSensor: true, enableCollisionActiveEvents: true }
  );
  const doorPostId = await createHeadlessBodyAsync(
    'physicsJsonDoorPost',
    'Door post',
    { x: 8, y: 1.3, z: 2 },
    { type: 'BOX', hx: 0.1, hy: 1.3, hz: 0.1 }
  );

  // #region door-hinge (shown in the Hub: features/physics, Physics in JSON)
  // The door's hinge: a motor turns it at 1.5 rad/s until its limit
  await createJoint({
    type: 'REVOLUTE',
    body1Id: doorPostId,
    body2Id: doorId,
    anchor1: { x: 0.1, y: 0, z: 0 },
    anchor2: { x: -1, y: 0, z: 0 },
    axis: { x: 0, y: 1, z: 0 },
    limits: { min: -1.4, max: 1.4 },
    motor: { targetVel: 1.5, damping: 4 },
    contactsEnabled: false,
  });
  // #endregion door-hinge

  // The rope's joints, from the anchor to the weight (each parent to its child)
  for (let i = 1; i < ropeIds.length; i++) {
    const isWeight = i === ropeIds.length - 1;
    await createMultibodyJoint({
      type: 'SPHERICAL',
      body1Id: ropeIds[i - 1],
      body2Id: ropeIds[i],
      anchor1: { x: i === 1 ? 0.2 : 0.3, y: 0, z: 0 },
      anchor2: { x: isWeight ? -0.35 : -0.3, y: 0, z: 0 },
      contactsEnabled: false,
    });
  }

  // #region ball-joint-limits (shown in the Hub: features/physics, Joints)
  // The swing: a ball joint whose frame on the anchor is turned to its range's centre, limited per
  // axis of that frame (AngX the twist along the bar), with friction on each axis
  const friction = { targetVel: 0, damping: 0.3 };
  await createJoint({
    type: 'SPHERICAL',
    body1Id: swingIds[0],
    body2Id: swingIds[1],
    anchor1: { x: 0.2, y: 0, z: 0 },
    anchor2: { x: -0.6, y: 0, z: 0 },
    frame1: SWING_FRAME1,
    frame2: { x: 0, y: 0, z: 0, w: 1 },
    limits: {
      AngX: { min: -0.2, max: 0.2 },
      AngY: { min: -0.3, max: 0.3 },
      AngZ: { min: -BAR_HALF_RANGE, max: BAR_HALF_RANGE },
    },
    motors: { AngX: friction, AngY: friction, AngZ: friction },
    contactsEnabled: false,
  });
  // #endregion ball-joint-limits

  // The flap: the same range on a hinge, its frames' x the hinge axis
  await createJoint({
    type: 'REVOLUTE',
    body1Id: flapIds[0],
    body2Id: flapIds[1],
    anchor1: { x: 0.2, y: 0, z: 0 },
    anchor2: { x: -0.6, y: 0, z: 0 },
    axis: { x: 0, y: 0, z: 1 },
    frame1: FLAP_FRAME1,
    frame2: FLAP_FRAME2,
    limits: { min: -BAR_HALF_RANGE, max: BAR_HALF_RANGE },
    motor: friction,
    contactsEnabled: false,
  });
};
