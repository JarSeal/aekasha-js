import { z } from 'zod';
import type { FeatureSchemaPart } from '../../schemas/FeatureSchemas';
import { UserDataSchema, Vector3Schema, Vector4Schema } from '../../schemas/_HelperSchemas';

// Physics' JSON fields: a scene's world bounds (p102 Phase 4), kept for the scene when the scenes
// are registered (physics' `sceneRegistered` hook), as setSceneWorldBounds keeps a code's; and
// physics objects as data (p845 D1-D4): a mesh's `physics`, a scene's `physicsBodies` and its
// `joints`. A scene that uses any of them names the `physics()` feature in its manifest.

const AXES = ['x', 'y', 'z'] as const;

/** One corner of the box: each axis optional, a missing one open. */
const WorldBoundsCornerSchema = z.strictObject({
  /** The world x, in metres. */
  x: z.number().optional().describe('The world x, in metres. Missing: open on this axis.'),
  /** The world y, in metres. */
  y: z.number().optional().describe('The world y, in metres. Missing: open on this axis.'),
  /** The world z, in metres. */
  z: z.number().optional().describe('The world z, in metres. Missing: open on this axis.'),
});

/**
 * A scene's world bounds in its JSON: the box (every side optional, a missing one open) and the
 * action, `WorldBoundsDef` without its callback. So no `'CALLBACK'`: a scene-wide `onExit` is
 * code, `setSceneWorldBounds` in the scene's code. Each axis given on both corners has its `min`
 * below its `max`.
 */
export const SceneWorldBoundsSchema = z
  .strictObject({
    /** The lower corner: a body whose translation is below it on an axis is outside. */
    min: WorldBoundsCornerSchema.optional().describe(
      'The lower corner: a dynamic body whose translation is below it on an axis is outside.'
    ),
    /** The upper corner: a body whose translation is above it on an axis is outside. */
    max: WorldBoundsCornerSchema.optional().describe(
      'The upper corner: a dynamic body whose translation is above it on an axis is outside.'
    ),
    /** What happens to an exited body's entity, unless it has its own action. Default `DELETE`. */
    action: z
      .enum(['DELETE', 'DISABLE'])
      .optional()
      .describe(
        "What happens to an exited body's entity, unless the entity has its own action: DELETE (the default) or DISABLE. A CALLBACK needs code: setSceneWorldBounds in the scene's code."
      ),
  })
  .superRefine((bounds, ctx) => {
    for (const axis of AXES) {
      const min = bounds.min?.[axis];
      const max = bounds.max?.[axis];
      if (min === undefined || max === undefined || min < max) continue;
      ctx.addIssue({
        code: 'custom',
        path: ['max', axis],
        message: `max.${axis} (${max}) must be above min.${axis} (${min}): every body would be outside.`,
      });
    }
  })
  .describe(
    "The scene's world bounds (the physics() feature): a dynamic body that leaves the box is taken out of the simulation and its entity deleted (or disabled). Every side is optional, a missing one open: { min: { y: -50 } } is a kill height. null turns off AppConfig.physics.worldBounds for this scene."
  );

/** A scene's world bounds in its JSON (`worldBounds`): the box and the action, no callback. */
export type SceneWorldBounds = z.infer<typeof SceneWorldBoundsSchema>;

// p845 D1: physics objects as data. `RigidBodyParams` and `ColliderParams` without what isn't
// data (forces and impulses are actions, the event callbacks code, a TRIMESH's arrays the mesh's
// geometry), and without the body's pose: a mesh's body starts at the mesh, a scene entry's at
// its `position`.

/**
 * An entity's own world bounds as data: `EntityWorldBounds`' action without a box of its own or a
 * callback (code: `setEntityWorldBounds`). A physics object's `worldBounds` and a character
 * asset's.
 */
export const EntityWorldBoundsDataSchema = z
  .strictObject({
    /** What happens to its entity when its body leaves the world bounds. */
    action: z
      .enum(['DELETE', 'DISABLE'])
      .describe('What happens to its entity when its body leaves the world bounds.'),
  })
  .describe(
    "The entity's own action when its body leaves the scene's world bounds. A box of its own or a callback needs code (setEntityWorldBounds)."
  );

const RIGID_TYPES = ['FIXED', 'DYNAMIC', 'POS_BASED', 'VELO_BASED'] as const;
const COMBINE_RULES = ['MAX', 'MULTIPLY', 'MIN', 'AVERAGE'] as const;
const TIERS = ['FULL', 'STATIC', 'DISABLED'] as const;

const AxisLocksSchema = z.strictObject({
  /** Locks the x axis. */
  x: z.boolean().describe('Locks the x axis.'),
  /** Locks the y axis. */
  y: z.boolean().describe('Locks the y axis.'),
  /** Locks the z axis. */
  z: z.boolean().describe('Locks the z axis.'),
});

/**
 * A body in a physics object's data: `RigidBodyParams`' state, without its pose (the mesh's, or
 * the scene entry's `position`) and its forces and impulses (actions, for code).
 */
export const PhysicsBodyDataSchema = z
  .strictObject({
    /** The body's type: `POS_BASED` and `VELO_BASED` are the kinematic ones. */
    rigidType: z
      .enum(RIGID_TYPES)
      .describe(
        'FIXED never moves; DYNAMIC is simulated; POS_BASED and VELO_BASED are kinematic, moved by code at the position or velocity level.'
      ),
    /** Starts enabled. Default true. */
    enabled: z.boolean().optional().describe('Starts enabled. Default true.'),
    /** The starting linear velocity, m/s. */
    linvel: Vector3Schema.optional().describe('The starting linear velocity, in m/s.'),
    /** The starting angular velocity, rad/s. */
    angvel: Vector3Schema.optional().describe('The starting angular velocity, in rad/s.'),
    /** Scales the world's gravity for this body. Default 1. */
    gravityScale: z
      .number()
      .optional()
      .describe("Scales the world's gravity for this body. Default 1."),
    /** Mass added to what its colliders' volume × density give. */
    additionalMass: z
      .number()
      .nonnegative()
      .optional()
      .describe("Mass added to what its colliders' volume × density give."),
    /** The translation axes locked. */
    lockTranslations: AxisLocksSchema.optional().describe('The translation axes locked.'),
    /** The rotation axes locked. */
    lockRotations: AxisLocksSchema.optional().describe('The rotation axes locked.'),
    /** Slows its movement down (air friction). Default 0. */
    linearDamping: z
      .number()
      .nonnegative()
      .optional()
      .describe('Slows its movement down (air friction). Default 0.'),
    /** Slows its rotation down. Default 0. */
    angularDamping: z
      .number()
      .nonnegative()
      .optional()
      .describe('Slows its rotation down. Default 0.'),
    /** Its dominance group, -127 to 127: a higher one pushes a lower one without being pushed
     * back. Default 0. */
    dominance: z
      .number()
      .int()
      .min(-127)
      .max(127)
      .optional()
      .describe(
        'Its dominance group, -127 to 127: a higher one pushes a lower one without being pushed back. Default 0.'
      ),
    /** Continuous collision detection, for fast bodies. Default false. */
    ccdEnabled: z
      .boolean()
      .optional()
      .describe('Continuous collision detection, for fast bodies. Default false.'),
    /** Soft CCD's prediction distance. */
    softCcdDistance: z
      .number()
      .nonnegative()
      .optional()
      .describe("Soft CCD's prediction distance, in metres."),
    /** Starts awake. Default true. */
    wakeUp: z.boolean().optional().describe('Starts awake. Default true.'),
    /** Free-form data on the body. */
    userData: UserDataSchema.optional(),
  })
  .describe(
    "The rigid body: its type and state. Its pose is the mesh's (a mesh's physics) or the entry's position (a scene's physicsBodies)."
  );

/** A body in a physics object's data (`PhysicsBodyDataSchema`). */
export type PhysicsBodyData = z.infer<typeof PhysicsBodyDataSchema>;

/** A collision or solver group's number */
const GroupNumberSchema = z.number().int().min(0).max(15);

/**
 * Collision or solver groups in the data: the group numbers, packed at the spawn
 * (`packInteractionGroups`), or Rapier's 32 bits as they are.
 */
const InteractionGroupsDataSchema = z.union([
  z.strictObject({
    /** The groups (0-15) the collider is in. */
    memberships: z.array(GroupNumberSchema).describe('The groups (0-15) the collider is in.'),
    /** The groups (0-15) it interacts with. */
    filter: z
      .array(GroupNumberSchema)
      .describe(
        "The groups (0-15) it interacts with: two colliders interact only when each is in a group the other's filter has."
      ),
  }),
  z.number().int().min(0).max(0xffff_ffff),
]);

/** Every collider's fields but its shape */
const COLLIDER_FIELDS = {
  /** Starts enabled. Default true. */
  enabled: z.boolean().optional().describe('Starts enabled. Default true.'),
  /** Its mass per volume. Default 1. */
  density: z.number().nonnegative().optional().describe('Its mass per volume. Default 1.'),
  /** Its offset from the body, in the body's space. */
  translation: Vector3Schema.optional().describe("Its offset from the body, in the body's space."),
  /** Its rotation in the body's space, a quaternion. */
  rotation: Vector4Schema.optional().describe("Its rotation in the body's space, a quaternion."),
  /** Usually 0 to 1. Default 0.5. */
  friction: z.number().nonnegative().optional().describe('Usually 0 to 1. Default 0.5.'),
  /** How two colliders' friction combine. Default `AVERAGE`. */
  frictionCombineRule: z
    .enum(COMBINE_RULES)
    .optional()
    .describe(
      "How two colliders' friction combine (MAX > MULTIPLY > MIN > AVERAGE wins). Default AVERAGE."
    ),
  /** The bounce, usually 0 to 1. Default 0. */
  restitution: z
    .number()
    .nonnegative()
    .optional()
    .describe('The bounce, usually 0 to 1. Default 0.'),
  /** How two colliders' restitution combine. Default `AVERAGE`. */
  restitutionCombineRule: z
    .enum(COMBINE_RULES)
    .optional()
    .describe(
      "How two colliders' restitution combine (MAX > MULTIPLY > MIN > AVERAGE wins). Default AVERAGE."
    ),
  /** Detects overlaps without colliding (a trigger). */
  isSensor: z
    .boolean()
    .optional()
    .describe('Detects overlaps without colliding (a trigger). Default false.'),
  /** Which colliders it has contacts and sensor intersections with. Default every group. */
  collisionGroups: InteractionGroupsDataSchema.optional().describe(
    'Which colliders it has contacts and sensor intersections with: { memberships, filter } as group numbers 0-15, or the 32 bits packed (memberships high, filter low). Default every group.'
  ),
  /** Which of its contacts push it apart (the others are still detected). Default every group. */
  solverGroups: InteractionGroupsDataSchema.optional().describe(
    'Which of its contacts push it apart, as collisionGroups: a contact they filter out is still detected and sends its events, but the two pass through each other. Default every group.'
  ),
  /** Sends its collision events (for a callback code sets). */
  enableCollisionActiveEvents: z
    .boolean()
    .optional()
    .describe('Sends its collision events, for a callback code sets.'),
  /** Sends its contact force events (for a callback code sets). */
  enableContactForceActiveEvents: z
    .boolean()
    .optional()
    .describe('Sends its contact force events, for a callback code sets.'),
  /** Free-form data on the collider. */
  userData: UserDataSchema.optional(),
};

const sizeSchema = (text: string) => z.number().positive().optional().describe(text);
const MISSING_SIZE = ' Missing: from the mesh, or the box around its geometry.';

/** A collider in a physics object's data: a shape and `ColliderParams`' data fields. */
export const PhysicsColliderDataSchema = z
  .discriminatedUnion('type', [
    z.strictObject({
      /** A box (the two names are the same shape). */
      type: z.enum(['BOX', 'CUBOID']),
      /** Half the size on x. */
      hx: sizeSchema(`Half the size on x.${MISSING_SIZE}`),
      /** Half the size on y. */
      hy: sizeSchema(`Half the size on y.${MISSING_SIZE}`),
      /** Half the size on z. */
      hz: sizeSchema(`Half the size on z.${MISSING_SIZE}`),
      /** Rounds the edges by this radius. */
      borderRadius: sizeSchema('Rounds the edges by this radius.'),
      ...COLLIDER_FIELDS,
    }),
    z.strictObject({
      /** A sphere (the two names are the same shape). */
      type: z.enum(['BALL', 'SPHERE']),
      /** The sphere's radius, in metres. */
      radius: sizeSchema(`The radius.${MISSING_SIZE}`),
      ...COLLIDER_FIELDS,
    }),
    z.strictObject({
      /** Standing on y. */
      type: z.enum(['CAPSULE', 'CONE', 'CYLINDER']),
      /** Half the height (a capsule's without its caps). */
      halfHeight: sizeSchema(`Half the height (a capsule's without its caps).${MISSING_SIZE}`),
      /** The radius around y, in metres. */
      radius: sizeSchema(`The radius.${MISSING_SIZE}`),
      /** Rounds a cone's or a cylinder's edges by this radius. */
      borderRadius: sizeSchema("Rounds a cone's or a cylinder's edges by this radius."),
      ...COLLIDER_FIELDS,
    }),
    z.strictObject({
      /** The mesh's triangles, or the convex hull around its vertices. */
      type: z.enum(['TRIMESH', 'CONVEXHULL']),
      /** Built from the mesh's geometry: a mesh's `physics` only. */
      fromGeometry: z
        .literal(true)
        .describe(
          "Built from the mesh's geometry (its positions and index): a mesh's physics only."
        ),
      ...COLLIDER_FIELDS,
    }),
  ])
  .describe(
    "A collider: its shape (a size missing from a mesh's collider comes from the mesh), material and sensor flag."
  );

/** A collider in a physics object's data (`PhysicsColliderDataSchema`). */
export type PhysicsColliderData = z.infer<typeof PhysicsColliderDataSchema>;

/** A physics object's fields, shared by a mesh's `physics` and a scene's `physicsBodies` entry */
const PHYSICS_OBJECT_FIELDS = {
  /** The rigid body. Missing: a `FIXED` one. */
  body: PhysicsBodyDataSchema.optional(),
  /** The colliders, at least one. */
  colliders: z
    .array(PhysicsColliderDataSchema)
    .min(1, 'A physics object needs at least one collider.')
    .describe('The colliders, attached to the body, at least one.'),
  /** A `DYNAMIC` body's simulation tier (the `physicsTiers()` feature). */
  tier: z
    .strictObject({
      /** The tier it starts in. Default `FULL`, or a streaming cell's. */
      initial: z
        .enum(TIERS)
        .optional()
        .describe("The tier it starts in. Default FULL, or a streaming cell's."),
      /** Follows its world's distance policy (`setPhysicsTierPolicy`). */
      policy: z
        .boolean()
        .optional()
        .describe("Follows its world's distance policy (setPhysicsTierPolicy in code)."),
    })
    .optional()
    .describe("A DYNAMIC body's simulation tier (needs the physicsTiers() feature)."),
  /** A `DYNAMIC` body's own world bounds action, over the scene's. */
  worldBounds: EntityWorldBoundsDataSchema.optional().describe(
    "A DYNAMIC body's own action when it leaves the scene's world bounds. A box of its own or a callback needs code (setEntityWorldBounds)."
  ),
};

/** Fails a tier or world bounds on a body that isn't `DYNAMIC` (the runtime would ignore them) */
const checkPhysicsObject = (
  object: { body?: PhysicsBodyData; tier?: unknown; worldBounds?: unknown },
  ctx: z.RefinementCtx
) => {
  if (object.body?.rigidType === 'DYNAMIC') return;
  for (const field of ['tier', 'worldBounds'] as const) {
    if (object[field] === undefined) continue;
    ctx.addIssue({
      code: 'custom',
      path: [field],
      message: `'${field}' is for a DYNAMIC body only (this one is ${object.body?.rigidType ?? 'FIXED'}).`,
    });
  }
};

/**
 * A physics object as data: a body (a fixed one when missing), its colliders, a dynamic body's
 * simulation tier and world bounds action. A mesh's `physics`, and the base of a scene's
 * `physicsBodies` entry.
 */
export const PhysicsObjectDataSchema = z
  .strictObject(PHYSICS_OBJECT_FIELDS)
  .superRefine(checkPhysicsObject)
  .describe(
    "A physics body and its colliders (physics()): the body starts at the mesh's transform, a collider's missing sizes come from the mesh's geometry."
  );

/** A physics object as data (`PhysicsObjectDataSchema`): a mesh's `physics`. */
export type PhysicsObjectData = z.infer<typeof PhysicsObjectDataSchema>;

/** The shape fields a collider without a mesh must give */
const REQUIRED_SIZES: Record<PhysicsColliderData['type'], readonly string[]> = {
  BOX: ['hx', 'hy', 'hz'],
  CUBOID: ['hx', 'hy', 'hz'],
  BALL: ['radius'],
  SPHERE: ['radius'],
  CAPSULE: ['halfHeight', 'radius'],
  CONE: ['halfHeight', 'radius'],
  CYLINDER: ['halfHeight', 'radius'],
  TRIMESH: [],
  CONVEXHULL: [],
};

/**
 * A body without a mesh in a scene's `physicsBodies`: a physics object at a place, its entity's
 * app id its `id` (a joint names it by it). With no mesh to measure, each collider gives its sizes.
 */
export const ScenePhysicsBodySchema = z
  .strictObject({
    /** Its entity's app id (`getPhysicsEntityByAppId`, a joint's `body1` / `body2`); unique in the
     * scene's `physicsBodies`. */
    id: z
      .string({ error: "A scene's physics body needs an 'id': its entity's app id." })
      .min(1)
      .describe(
        "Its entity's app id (a joint's body1 or body2 names it); unique in the scene's physicsBodies."
      ),
    /** A name for debugging. Defaults to the id. */
    name: z.string().optional().describe('A name for debugging. Defaults to the id.'),
    /** Where the body is. Default: the origin. */
    position: Vector3Schema.optional().describe('Where the body is. Default: the origin.'),
    /** Euler angles in radians (XYZ); `quaternion` wins over it. */
    rotation: Vector3Schema.optional().describe(
      'Euler angles in radians (XYZ order); quaternion wins over it.'
    ),
    /** A rotation quaternion. */
    quaternion: Vector4Schema.optional().describe('A rotation quaternion.'),
    ...PHYSICS_OBJECT_FIELDS,
  })
  .superRefine((entry, ctx) => {
    checkPhysicsObject(entry, ctx);
    entry.colliders.forEach((collider, index) => {
      if ('fromGeometry' in collider) {
        ctx.addIssue({
          code: 'custom',
          path: ['colliders', index, 'type'],
          message: `A ${collider.type} collider is built from a mesh's geometry: put it in the mesh's physics.`,
        });
        return;
      }
      const missing = REQUIRED_SIZES[collider.type].filter(
        (key) => (collider as Record<string, unknown>)[key] === undefined
      );
      if (!missing.length) return;
      ctx.addIssue({
        code: 'custom',
        path: ['colliders', index],
        message: `A ${collider.type} collider without a mesh needs its ${missing.join(', ')}.`,
      });
    });
  })
  .describe(
    'A physics body without a mesh (an invisible wall, a sensor, a trigger), made in the scene load after its JSON meshes.'
  );

/** A body without a mesh in a scene's `physicsBodies` (`ScenePhysicsBodySchema`). */
export type ScenePhysicsBodyDef = z.infer<typeof ScenePhysicsBodySchema>;

/** A scene's physics bodies, each id once */
const ScenePhysicsBodiesSchema = z
  .array(ScenePhysicsBodySchema)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach(({ id }, index) => {
      if (seen.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'id'],
          message: `The physics body '${id}' is listed more than once.`,
        });
      }
      seen.add(id);
    });
  })
  .describe(
    'Physics bodies without a mesh (invisible walls, sensors, triggers), each id once, made in the scene load after its JSON meshes.'
  );

// p845 D4: a scene's joints, between bodies named by app id (a mesh's or a physicsBodies entry's)

/**
 * A `GENERIC` joint's axis names, in `JointAxesMask`'s bit order. The schema's and the joint's
 * create form's.
 * @internal
 */
export const JOINT_AXES = ['LinX', 'LinY', 'LinZ', 'AngX', 'AngY', 'AngZ'] as const;
/**
 * The joint types a `MULTIBODY` joint can be. The schema's and the joint's create form's.
 * @internal
 */
export const MULTIBODY_TYPES: readonly string[] = ['FIXED', 'REVOLUTE', 'PRISMATIC', 'SPHERICAL'];

/** Every joint's fields but its type's */
const JOINT_FIELDS = {
  /** An id for debugging. */
  id: z.string().min(1).optional().describe('An id for debugging.'),
  /** `IMPULSE` (any type) or `MULTIBODY` (a reduced-coordinate chain: no drift, no limits or motors). */
  kind: z
    .enum(['IMPULSE', 'MULTIBODY'])
    .describe(
      'IMPULSE: any type, limits and motors. MULTIBODY: FIXED, REVOLUTE, PRISMATIC or SPHERICAL in a chain solved without drift, body1 the parent and body2 the child, no limits or motors.'
    ),
  /** The first body (a multibody's parent): a mesh's or a `physicsBodies` entry's app id. */
  body1: z
    .string()
    .min(1)
    .describe("The first body (a multibody's parent): a mesh's or a physicsBodies entry's app id."),
  /** The second body (a multibody's child): a mesh's or a `physicsBodies` entry's app id. */
  body2: z
    .string()
    .min(1)
    .describe("The second body (a multibody's child): a mesh's or a physicsBodies entry's app id."),
  /** Where it holds the first body, in its space. Default: its origin. */
  anchor1: Vector3Schema.optional().describe(
    "Where it holds the first body, in the body's space. Default: its origin."
  ),
  /** Where it holds the second body, in its space. Default: its origin. */
  anchor2: Vector3Schema.optional().describe(
    "Where it holds the second body, in the body's space. Default: its origin."
  ),
  /** Whether the two bodies collide with each other. Default true. */
  contactsEnabled: z
    .boolean()
    .optional()
    .describe('Whether the two bodies collide with each other. Default true.'),
  /** Wakes the bodies. Default true. */
  wakeUp: z.boolean().optional().describe('Wakes the bodies. Default true.'),
  /** Free-form data on the joint. */
  userData: UserDataSchema.optional(),
};

const AxisSchema = Vector3Schema.describe("The joint's axis, in the first body's space.");

/** A joint axis's range */
const JointLimitsSchema = z
  .strictObject({
    /** The lower end. */
    min: z.number().describe('The lower end.'),
    /** The upper end. */
    max: z.number().describe('The upper end.'),
  })
  .refine(({ min, max }) => min <= max, { message: 'limits.min must not be above limits.max.' });

/** A joint motor: every value 0 unless given, so `{ targetVel: 0, damping }` is joint friction */
const JointMotorSchema = z.strictObject({
  /** How stiffness and damping are read. Default `ACCELERATION_BASED`. */
  model: z
    .enum(['ACCELERATION_BASED', 'FORCE_BASED'])
    .optional()
    .describe(
      "How stiffness and damping are read: ACCELERATION_BASED (the default, whatever the bodies' mass) or FORCE_BASED."
    ),
  /** The target angle (radians) or distance. Default 0. */
  targetPos: z.number().optional().describe('The target angle (radians) or distance. Default 0.'),
  /** The target velocity. Default 0. */
  targetVel: z.number().optional().describe('The target velocity. Default 0.'),
  /** How hard it pulls toward `targetPos`. Default 0. */
  stiffness: z
    .number()
    .nonnegative()
    .optional()
    .describe('How hard it pulls toward targetPos. Default 0.'),
  /** How hard it pulls toward `targetVel`. Default 0. */
  damping: z
    .number()
    .nonnegative()
    .optional()
    .describe(
      'How hard it pulls toward targetVel (with a targetVel of 0: joint friction). Default 0.'
    ),
});

/** A revolute or prismatic impulse joint's limits and motor */
const UNIT_JOINT_FIELDS = {
  /** The angle (`REVOLUTE`, radians) or distance (`PRISMATIC`) range. `IMPULSE` only. */
  limits: JointLimitsSchema.optional().describe(
    'The angle (REVOLUTE, radians) or distance (PRISMATIC, metres) range. IMPULSE only.'
  ),
  /** Drives the joint toward a position and a velocity. `IMPULSE` only. */
  motor: JointMotorSchema.optional().describe(
    'Drives the joint toward a position and a velocity. IMPULSE only.'
  ),
};

// p406 Phase 1: a revolute's or spherical's frames, a spherical's or generic's per-axis settings
/** A revolute or spherical impulse joint's frames */
const AXIS_FRAME_FIELDS = {
  /** The joint's frame on the first body (x the hinge or twist axis). `IMPULSE` only. */
  frame1: Vector4Schema.optional().describe(
    "The joint's frame on the first body, a quaternion: x the hinge (REVOLUTE, in place of axis) or twist (SPHERICAL) axis. Turn it to a range's centre to hold an uneven range. IMPULSE only."
  ),
  /** The joint's frame on the second body. `IMPULSE` only. */
  frame2: Vector4Schema.optional().describe(
    "The joint's frame on the second body, a quaternion (x as frame1's). IMPULSE only."
  ),
};

/** A value per angular axis of a joint's frame, each optional */
const perAngularAxis = <T extends z.ZodType>(value: T, what: string) =>
  z.strictObject({
    /** About the frame's x: a ball joint's twist. */
    AngX: value.optional().describe(`The ${what} about the frame's x axis (a ball joint's twist).`),
    /** About the frame's y: a part of the swing. */
    AngY: value.optional().describe(`The ${what} about the frame's y axis (a part of the swing).`),
    /** About the frame's z: a part of the swing. */
    AngZ: value.optional().describe(`The ${what} about the frame's z axis (a part of the swing).`),
  });

/** A spherical or generic impulse joint's per-axis limits and motors */
const AXIS_JOINT_FIELDS = {
  /** Per angular axis of the joint's frame (`AngX` the twist), radians. `IMPULSE` only. */
  limits: perAngularAxis(JointLimitsSchema, 'range, in radians,')
    .optional()
    .describe(
      "The range per angular axis of the joint's frame, radians: AngX the twist, AngY and AngZ the swing's parts. An axis not listed is free. IMPULSE only."
    ),
  /** A motor per angular axis. `IMPULSE` only. */
  motors: perAngularAxis(JointMotorSchema, 'motor')
    .optional()
    .describe(
      'A motor per angular axis (AngX, AngY, AngZ): { targetVel: 0, damping } is joint friction. IMPULSE only.'
    ),
};

/** A joint in a scene's `joints`: its kind, its bodies by app id, and its type's data. */
export const SceneJointSchema = z
  .discriminatedUnion('type', [
    z.strictObject({
      /** No relative motion. */
      type: z.literal('FIXED'),
      /** The joint's rotation on the first body. Default none. */
      frame1: Vector4Schema.optional().describe("The joint's rotation on the first body."),
      /** The joint's rotation on the second body. Default none. */
      frame2: Vector4Schema.optional().describe("The joint's rotation on the second body."),
      ...JOINT_FIELDS,
    }),
    z.strictObject({
      /** A hinge turning around `axis`. */
      type: z.literal('REVOLUTE'),
      axis: AxisSchema,
      ...AXIS_FRAME_FIELDS,
      ...UNIT_JOINT_FIELDS,
      ...JOINT_FIELDS,
    }),
    z.strictObject({
      /** A slider along `axis`. */
      type: z.literal('PRISMATIC'),
      axis: AxisSchema,
      ...UNIT_JOINT_FIELDS,
      ...JOINT_FIELDS,
    }),
    z.strictObject({
      /** A ball joint: free rotation around the anchors. */
      type: z.literal('SPHERICAL'),
      ...AXIS_FRAME_FIELDS,
      ...AXIS_JOINT_FIELDS,
      ...JOINT_FIELDS,
    }),
    z.strictObject({
      /** The anchors at most `length` apart. */
      type: z.literal('ROPE'),
      /** The most the anchors are apart. */
      length: z.number().positive().describe('The most the anchors are apart, in metres.'),
      ...JOINT_FIELDS,
    }),
    z.strictObject({
      /** The anchors pulled toward `restLength` apart. */
      type: z.literal('SPRING'),
      /** The distance the spring pulls the anchors toward. */
      restLength: z
        .number()
        .nonnegative()
        .describe('The distance the spring pulls the anchors toward, in metres.'),
      /** How hard it pulls. */
      stiffness: z.number().nonnegative().describe('How hard it pulls.'),
      /** How much it damps the motion. */
      damping: z.number().nonnegative().describe('How much it damps the motion.'),
      ...JOINT_FIELDS,
    }),
    z.strictObject({
      /** The axes in `axesMask` locked, in a frame whose x axis is `axis`. */
      type: z.literal('GENERIC'),
      axis: AxisSchema,
      /** The axes locked: their names, or `JointAxesMask`'s bits. */
      axesMask: z
        .union([z.array(z.enum(JOINT_AXES)).min(1), z.number().int().min(1).max(63)])
        .describe(
          "The axes locked, in the joint's frame (x along axis): names (LinX … AngZ) or JointAxesMask's bits."
        ),
      ...AXIS_JOINT_FIELDS,
      ...JOINT_FIELDS,
    }),
  ])
  .superRefine((joint, ctx) => {
    if (joint.body1 === joint.body2) {
      ctx.addIssue({
        code: 'custom',
        path: ['body2'],
        message: `A joint joins two bodies: body1 and body2 are both '${joint.body1}'.`,
      });
    }
    if (joint.kind !== 'MULTIBODY') return;
    if (!MULTIBODY_TYPES.includes(joint.type)) {
      ctx.addIssue({
        code: 'custom',
        path: ['type'],
        message: `A MULTIBODY joint is FIXED, REVOLUTE, PRISMATIC or SPHERICAL, not ${joint.type}.`,
      });
    }
    // A FIXED joint's frames are its own; the others' are the impulse joints'
    const impulseOnly = [
      'limits',
      'motor',
      'motors',
      ...(joint.type === 'FIXED' ? [] : ['frame1', 'frame2']),
    ];
    for (const field of impulseOnly) {
      if (field in joint && joint[field as keyof typeof joint] !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: `A MULTIBODY joint has no ${field}: make it IMPULSE.`,
        });
      }
    }
  })
  .describe(
    "A joint between two bodies named by app id (a mesh's or a physicsBodies entry's), made when the scene's bodies exist, before its first step."
  );

/** A joint in a scene's `joints` (`SceneJointSchema`). */
export type SceneJointDef = z.infer<typeof SceneJointSchema>;

// p102 Phase 4, p845 D2-D4
/** Physics' JSON fields: a mesh's `physics`, a scene's `worldBounds`, `physicsBodies` and
 * `joints`. A scene that uses one names `physics()` (a `null` `worldBounds` doesn't: without
 * physics there are no bounds to turn off). */
export const physicsSchemaPart = {
  feature: 'physics',
  scene: {
    /** The scene's world bounds (`physics()`): `{ min?: { x?, y?, z? }, max?: { x?, y?, z? }, action? }`, or null for none (over `AppConfig.physics.worldBounds`). Its code's `setSceneWorldBounds` replaces them. */
    worldBounds: SceneWorldBoundsSchema.nullable().optional(),
    /** Physics bodies without a mesh, each id once. */
    physicsBodies: ScenePhysicsBodiesSchema.optional(),
    /** Joints between the scene's bodies, named by app id. */
    joints: z
      .array(SceneJointSchema)
      .optional()
      .describe(
        "Joints between the scene's bodies, named by app id (a mesh's or a physicsBodies entry's), made before the scene's first step."
      ),
  },
  mesh: {
    /** The mesh's physics body and colliders. */
    physics: PhysicsObjectDataSchema.optional(),
  },
} satisfies FeatureSchemaPart;
