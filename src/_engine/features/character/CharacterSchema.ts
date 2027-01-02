import { z } from 'zod';
import type { ActionType } from '../../kernel/input/ActionTypes';
import type { DynamicCharacterConfig } from './controllers/dynamic/DynamicCharacterData';
import { ActionBindingSchema, getActionBindingType } from '../../schemas/InputMapSchema';
import {
  createSaveDataSchema,
  JsonSchemaRefSchema,
  MetaSchema,
  SourcePathSchema,
} from '../../schemas/_SaveDataSchema';
import { EntityWorldBoundsDataSchema } from '../physics/PhysicsSchema';
import type {
  AnimationLodDef,
  AnimationLodDropEntry,
  AnimationLodLevel,
} from '../animation/AnimationTypes';
import { Vector3Schema, type CoreEntityOpts } from '../../schemas/_HelperSchemas';
import type { FeatureSchemaPart } from '../../schemas/FeatureSchemas';
import type { MeshProps } from '../../kernel/mesh/Mesh';

// p846 D1: the character asset (`*.character.json`): a character's controller with its config,
// its brain with its params, its visual and its world bounds (and, p384 G19, its animation graph
// and clip sets by id; p406 Phase 4, its ragdoll). The engine's kinds' params are
// checked here (the gather checks them); an app's kind's params pass as a record, checked at the
// spawn by the schema its debug module registers (registerCharacterBrainParamsSchema). A zod-only
// module: the kinds' params mirror their types (`DynamicCharacterParams`, the player brains'),
// the config's keys checked against `DynamicCharacterConfig` by the compiler, their ranges the
// Character state window's (`_dbg__CharacterConfigHints.ts`).

const nonNegative = (description: string) =>
  z.number().nonnegative().optional().describe(description);
const positive = (description: string) => z.number().positive().optional().describe(description);
const unit = (description: string) => z.number().min(0).max(1).optional().describe(description);
const anyNumber = (description: string) => z.number().optional().describe(description);
const flag = (description: string) => z.boolean().optional().describe(description);

/** The dynamic controller's config keys as data, each optional (missing: its default) */
const DYNAMIC_CHARACTER_CONFIG_SHAPE = {
  height: positive('Standing height (m), from the bottom of the body to its top. Default 1.6.'),
  radius: positive('Body radius (m). Default 0.5.'),
  crouchHeight: positive(
    'Crouching height (m), from the bottom of the body to its top. Default 1.2.'
  ),
  crouchBalance: unit(
    "How far the body moves back as it crouches, 0..1: the share of the lean's forward reach of its middle. Default 0.5."
  ),
  crouchTransitionTime: nonNegative(
    'How long (ms) crouching down or standing up takes. Default 250.'
  ),
  skinThickness: nonNegative(
    'How much wider than the body the wall sensor is, as a fraction of radius. Default 0.05.'
  ),
  groundDetectorOffset: anyNumber(
    "Height (m) of the floor sensor's center above the bottom of the body. Default 0.3."
  ),
  groundDetectorRadius: nonNegative('Floor sensor radius, as a fraction of radius. Default 0.8.'),
  tumblingGroundSpeedThreshold: nonNegative(
    'Relative speed (m/s) above which landing starts tumbling. Default 9.'
  ),
  tumblingWallSpeedThreshold: nonNegative(
    'Relative horizontal speed (m/s) above which touching a wall starts tumbling. Default 6.'
  ),
  tumblingMinTime: nonNegative('Minimum tumbling time (ms) before getting up. Default 2200.'),
  tumblingEndMinVelo: nonNegative(
    'Tumbling can end only below this relative speed (m/s). Default 1.4.'
  ),
  tumblingEndMinAngVelo: nonNegative(
    'Tumbling can end only below this angular speed (rad/s). Default 0.5.'
  ),
  tumblingMaxAngVelo: nonNegative('Max angular speed (rad/s) while tumbling. Default 4.6.'),
  tumblingAngularDamping: nonNegative("The body's angular damping while tumbling. Default 2.5."),
  gettingUpDuration: z
    .number()
    .min(1)
    .optional()
    .describe('How long (ms) getting up takes. Default 1000.'),
  gettingUpAngularDamping: nonNegative("The body's angular damping while getting up. Default 25."),
  gettingUpMaxAngVelo: nonNegative('Max angular speed (rad/s) while getting up. Default 2.'),
  gettingUpTorque: nonNegative(
    'Strength of the uprighting torque impulse (per radian off upright), once fully eased in. Default 0.2.'
  ),
  rotateSpeed: nonNegative(
    'Turn speed (rad/s), for turn input and for turning toward a yaw or the move direction. Default 5.'
  ),
  turnToMoveDirection: flag(
    "Turn toward the move direction while moving. Default: the brain's (on for WORLD_FIXED and CAMERA_RELATIVE)."
  ),
  turnToLastMoveDirection: flag(
    "With turnToMoveDirection: a move that stops early is turned all the way. Default: the brain's (on for WORLD_FIXED and CAMERA_RELATIVE)."
  ),
  maxVelocity: nonNegative('Max walking speed (m/s). Default 3.7.'),
  maxWalkableAngle: z
    .number()
    .min(0)
    .max(Math.PI / 2)
    .optional()
    .describe('Steepest walkable slope, in radians (0 to π/2). Default π/4 (45°).'),
  minSlidingVelocity: nonNegative(
    'Speed (m/s) above which a grounded character without move input is sliding. Default 2.'
  ),
  moveYOffset: anyNumber(
    'Upward velocity (m/s) added to grounded moves (eg. 0.15 climbs steeper slopes). Default 0.'
  ),
  jumpAmount: nonNegative(
    "Jump impulse: the take-off speed is it over the body's mass, times a trampoline floor's jumpMultiplier. Default 5."
  ),
  jumpCooldown: nonNegative('Minimum time (ms) between jumps. Default 100.'),
  jumpGraceTime: nonNegative(
    'How long (ms) after leaving walkable ground without a jump the character can still jump, once (coyote time). Default 0.'
  ),
  airControl: unit(
    'How much of the ground acceleration the character has in the air, 0..1. Default 0.6.'
  ),
  accumulateVeloPerInterval: nonNegative(
    'How fast (m/s²) a move changes the horizontal velocity, turning and slowing included. Default 30.'
  ),
  isFallingThreshold: nonNegative(
    'How long (ms) the character can be off the ground before it is falling. Default 1200.'
  ),
  runningMultiplier: nonNegative('Max speed multiplier while running. Default 1.5.'),
  crouchingMultiplier: nonNegative(
    'Max speed multiplier while crouching (the acceleration gets 1 + this). Default 0.9.'
  ),
  keepMovingAfterJumpThreshold: anyNumber(
    "A landing with move input zeroes the vertical speed (m/s) when it's above this. Default -10."
  ),
  wallMicroPush: nonNegative(
    'Speed (m/s) away from a wall added to a move the wall slide redirects. Default 0.05.'
  ),
  wallNormalMaxY: unit(
    "A wall cast hit is a wall only when its normal's |y| is at most this, or cos(maxWalkableAngle). Default 0.7."
  ),
  wallCastDistance: nonNegative('How far (m) the wall cast looks along the move. Default 0.2.'),
  slopeSlideSpeed: nonNegative(
    'Downhill acceleration (m/s²) on unwalkable slopes, up to maxVelocity. Default 15.'
  ),
  fallStateDelay: nonNegative(
    'How long (ms) the character must be off the ground, without a jump, before its locomotion state is FALL. Default 100.'
  ),
} satisfies Record<keyof DynamicCharacterConfig, z.ZodType>;

/**
 * The dynamic character's configuration as data: `DynamicCharacterConfig`'s keys, each optional
 * (missing: its default), with their ranges.
 */
export const DynamicCharacterConfigSchema = z
  .strictObject(DYNAMIC_CHARACTER_CONFIG_SHAPE)
  .describe("The dynamic controller's configuration over its defaults: every key optional.");

/** The `DYNAMIC_CHARACTER` controller's params as data: `DynamicCharacterParams` without `body`. */
const DynamicCharacterParamsSchema = z
  .strictObject({
    /** The body plan's registered id. Default `HUMANOID_CAPSULE`. */
    bodyPlan: z
      .string()
      .min(1)
      .optional()
      .describe(
        "The body plan's registered id (registerCharacterBodyPlan). Default HUMANOID_CAPSULE."
      ),
    /** The configuration over the defaults. */
    config: DynamicCharacterConfigSchema.optional(),
  })
  .describe("The DYNAMIC_CHARACTER controller's params.");

/** An action's bindings in a brain's `bindings`: checked against the action's type */
const createBrainBindingsSchema = (actions: Record<string, ActionType>) =>
  z
    .strictObject(
      Object.fromEntries(
        Object.keys(actions).map((actionId) => [actionId, z.array(ActionBindingSchema).optional()])
      )
    )
    .superRefine((bindings, ctx) => {
      for (const [actionId, list] of Object.entries(bindings)) {
        list?.forEach((binding, index) => {
          const type = getActionBindingType(binding);
          if (type === actions[actionId]) return;
          ctx.addIssue({
            code: 'custom',
            path: [actionId, index],
            message: `A ${type} binding on the ${actions[actionId]} action "${actionId}".`,
          });
        });
      }
    });

const COMMON_ACTION_TYPES = { jump: 'BUTTON', run: 'BUTTON', crouch: 'BUTTON' } as const;
const TANK_ACTION_TYPES = { turn: 'AXIS_1D', forward: 'AXIS_1D', ...COMMON_ACTION_TYPES } as const;
const DIRECTIONAL_ACTION_TYPES = { move: 'AXIS_2D', ...COMMON_ACTION_TYPES } as const;

const HOLD_MODES = ['TOGGLE', 'HOLD'] as const;

/** Every player brain's params as data: its input (`bindings` or `inputMap`) and modes. No
 * `sceneId`: a JSON character's brain map is its scene's. */
const createPlayerBrainFields = (actions: Record<string, ActionType>) => ({
  /** Each action's bindings, or `'default'`. */
  bindings: z
    .union([z.literal('default'), createBrainBindingsSchema(actions)])
    .optional()
    .describe(
      "Each action's bindings, in the brain's own action map, or 'default' (the engine's keyboard and gamepad set). Give bindings or inputMap."
    ),
  /** An input map JSON's id in place of `bindings`. */
  inputMap: z
    .string()
    .min(1)
    .optional()
    .describe(
      "An input map JSON's id (*.inputMap.json) the brain reads, in place of bindings: the scene must name it (or none, for an app-wide one)."
    ),
  /** How the run binding works. Default `TOGGLE`. */
  runMode: z
    .enum(HOLD_MODES)
    .optional()
    .describe('How the run binding works: TOGGLE (the default) or HOLD.'),
  /** How the crouch binding works. Default `TOGGLE`. */
  crouchMode: z
    .enum(HOLD_MODES)
    .optional()
    .describe('How the crouch binding works: TOGGLE (the default) or HOLD.'),
  /** Turn toward the move direction while moving. */
  turnToMoveDirection: flag(
    "Turn toward the move direction while moving, unless the controller's config gives it. Default: off for TANK, on for the others."
  ),
});

/** The directional brains' turn params as data */
const DIRECTIONAL_TURN_FIELDS = {
  /** Turn on to the last move direction when the move stops. Default true. */
  turnToLastMoveDirection: flag(
    "When the move stops, keep turning until the character faces the last direction it moved in, unless the controller's config gives it. Default true."
  ),
  /** A diagonal held this long (ms) before the move stops is the last direction. Default 80. */
  releaseGraceMs: nonNegative(
    'A diagonal held this long (ms) before the move stops is the last direction. Default 80, 0 turns it off.'
  ),
};

/** Fails a player brain's params that give both `bindings` and `inputMap`, or neither */
const checkPlayerBrainInput = (
  params: { bindings?: unknown; inputMap?: unknown },
  ctx: z.RefinementCtx
) => {
  const hasBindings = params.bindings !== undefined;
  if (hasBindings === (params.inputMap !== undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: hasBindings ? ['inputMap'] : [],
      message: hasBindings
        ? 'A player brain reads bindings or an inputMap, not both.'
        : "A player brain needs its bindings ('default' for the engine's set) or an inputMap.",
    });
  }
};

/** The `TANK` brain's params as data */
const TankBrainParamsSchema = z
  .strictObject(createPlayerBrainFields(TANK_ACTION_TYPES))
  .superRefine(checkPlayerBrainInput)
  .describe("The TANK brain's params: turn and forward move along the facing.");

/** The `WORLD_FIXED` brain's params as data */
const WorldFixedBrainParamsSchema = z
  .strictObject({
    ...createPlayerBrainFields(DIRECTIONAL_ACTION_TYPES),
    ...DIRECTIONAL_TURN_FIELDS,
  })
  .superRefine(checkPlayerBrainInput)
  .describe("The WORLD_FIXED brain's params: move goes North (-Z), South, West (-X) and East.");

/** The `CAMERA_RELATIVE` brain's params as data: the camera by its app id */
const CameraRelativeBrainParamsSchema = z
  .strictObject({
    ...createPlayerBrainFields(DIRECTIONAL_ACTION_TYPES),
    ...DIRECTIONAL_TURN_FIELDS,
    /** The camera's app id (default: the main camera). */
    cameraEntityId: z
      .string()
      .min(1)
      .optional()
      .describe(
        "The camera's app id, looked up when the character spawns. Default: the main camera."
      ),
  })
  .superRefine(checkPlayerBrainInput)
  .describe("The CAMERA_RELATIVE brain's params: move along the camera's view on the ground.");

/**
 * A kind and its params: the engine's kinds' own branches, then an app's kind with any params. An
 * app branch never takes an engine kind (its JSON Schema's `not`, and a fatal issue the gather's
 * messages drop: `expandUnionIssues`), so an engine kind's error is its own branch's.
 */
const createKindSpecSchema = (
  engineKinds: Record<string, z.ZodType>,
  what: 'brain' | 'controller',
  register: string
) => {
  const kinds = Object.keys(engineKinds);
  const appSpec = z
    .strictObject({
      /** The kind's registered name. */
      kind: z
        .string()
        .min(1)
        .meta({ not: { enum: kinds } })
        .describe(`An app's ${what} kind, registered with ${register}.`),
      /** Its params, checked at the spawn when the kind has a registered schema. */
      params: z
        .record(z.string(), z.unknown())
        .optional()
        .describe(`Its params, checked when the character spawns if the kind has a schema.`),
    })
    .superRefine((spec, ctx) => {
      if (!kinds.includes(spec.kind)) return;
      ctx.addIssue({
        code: 'invalid_value',
        values: [],
        input: spec.kind,
        path: [],
        message: `${spec.kind} is an engine ${what} kind: its params are checked by its own schema.`,
        continue: false,
      });
    });
  // By `kind`, so an engine kind's error is its own branch's alone
  const [first, ...rest] = Object.entries(engineKinds).map(([kind, params]) =>
    z.strictObject({ kind: z.literal(kind), params: params.optional() })
  );
  return z.union([z.discriminatedUnion('kind', [first, ...rest]), appSpec]);
};

/** A character's controller: a registered kind and its params. */
export const CharacterControllerSpecSchema = createKindSpecSchema(
  { DYNAMIC_CHARACTER: DynamicCharacterParamsSchema },
  'controller',
  'registerControllerKind'
).describe(
  "The character's controller: a registered kind (DYNAMIC_CHARACTER, or an app's) and its params."
);

/** The engine's player brains' params, by kind */
const PLAYER_BRAIN_PARAMS = {
  TANK: TankBrainParamsSchema,
  WORLD_FIXED: WorldFixedBrainParamsSchema,
  CAMERA_RELATIVE: CameraRelativeBrainParamsSchema,
};
const PLAYER_BRAIN_KINDS = Object.keys(PLAYER_BRAIN_PARAMS);

/** A character's brain: a registered kind and its params. */
export const CharacterBrainSpecSchema = createKindSpecSchema(
  PLAYER_BRAIN_PARAMS,
  'brain',
  'registerBrainKind'
).describe(
  "The character's brain: a registered kind (TANK, WORLD_FIXED, CAMERA_RELATIVE, or an app's) and its params. None: code drives the character through its intent."
);

/** A character's visual: a registered factory with its params, or a mesh. */
export const CharacterVisualSchema = z
  .union([
    z.strictObject({
      /** The visual factory's registered id. */
      factory: z
        .string()
        .min(1)
        .describe("The visual factory's registered id (registerCharacterVisualFactory)."),
      /** The factory's params. */
      params: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("The factory's params, which it checks."),
    }),
    z.strictObject({
      /** A mesh's or imported asset's id, created as the visual. */
      mesh: z
        .string()
        .min(1)
        .describe(
          "A mesh's or an imported asset's id, created as the character's visual (an import's pieces in one group)."
        ),
      /** An imported asset's pieces' material id (a mesh has its own). */
      material: z
        .string()
        .min(1)
        .optional()
        .describe(
          "An imported asset's pieces' material id (default: a plain standard one). A mesh has its own."
        ),
    }),
  ])
  .describe(
    "The character's visual: a registered factory and its params ({ factory, params }), or a mesh or imported asset ({ mesh })."
  );

// p388 D12: the animation feature's `AnimationLodDef` in JSON, each shape `satisfies` its type's
// keys. Here, not in the animation folder: animation's code imports character's, so character's
// schema may take only its types
const lodRate = (description: string) => z.number().int().min(1).describe(description);

const LOD_DROP_SHAPE = {
  /** The bone's role. */
  role: z
    .string()
    .min(1)
    .optional()
    .describe(
      "The bone's role (the rig's *.rig.json names its bone; a role it doesn't map drops nothing). Give role or bone."
    ),
  /** The bone's name in the rig. */
  bone: z.string().min(1).optional().describe("The bone's name in the rig. Give role or bone."),
  /** Whether the bones below it go with it. */
  children: z
    .boolean()
    .optional()
    .describe('Whether the bones below it go with it (default true).'),
  /** Over 0 drops it, 0 keeps it. */
  weight: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe('Over 0 (default 1) drops it; 0 keeps what an earlier entry dropped.'),
} satisfies Record<keyof AnimationLodDropEntry, z.ZodType>;

/** A bone a level drops, in a Bone mask's syntax (the role checked at the resolve: character's
 * schema can't take animation's role list) */
const LodDropEntrySchema = z
  .strictObject(LOD_DROP_SHAPE)
  .superRefine((entry, ctx) => {
    if ((entry.role === undefined) === (entry.bone === undefined)) {
      ctx.addIssue({ code: 'custom', path: [], message: 'Give the bone by role or by bone, one.' });
    }
  })
  .describe(
    'A bone the level stops posing (it holds its last pose), by its role or its name, with its children by default; a later entry overrides an earlier one.'
  );

const LOD_LEVEL_SHAPE = {
  /** The screen size it starts at. */
  screenSize: z
    .number()
    .min(0)
    .finite()
    .describe(
      "The screen size it starts at: the bounding sphere's diameter over the viewport's height. The last level's isn't read."
    ),
  /** Evaluated once every this many frames. */
  rate: lodRate('Evaluated once every this many frames (1: every frame), the pose held between.'),
  /** The bones a graph's instance stops posing at this level. */
  drop: z
    .array(LodDropEntrySchema)
    .optional()
    .describe(
      "The bones a graph's instance stops posing at this level (bone LOD): each holds its last pose. Never a bone a pose modifier reads."
    ),
} satisfies Record<keyof AnimationLodLevel, z.ZodType>;

const LOD_SHAPE = {
  /** The levels, level 0 first, their screen sizes strictly descending. */
  levels: z
    .array(z.strictObject(LOD_LEVEL_SHAPE))
    .min(1)
    .superRefine((levels, ctx) => {
      for (let i = 1; i < levels.length; i++) {
        if (levels[i].screenSize < levels[i - 1].screenSize) continue;
        ctx.addIssue({
          code: 'custom',
          path: [i, 'screenSize'],
          message: `Level ${i}'s screenSize isn't below level ${i - 1}'s.`,
        });
      }
    })
    .describe('The levels, level 0 first, their screenSize strictly descending.'),
  /** Off screen: the graph's advance alone, once every `rate` frames. */
  offScreen: z
    .strictObject({
      rate: lodRate('Its graph advances without a pose once every this many frames. Default 1.'),
    })
    .optional()
    .describe("Off screen: the graph's advance alone (Facts, rows, actions, notifies, events)."),
  /** A move to a coarser level waits for the screen size × (1 − this). */
  hysteresis: z
    .number()
    .min(0)
    .lt(1)
    .optional()
    .describe(
      "A move to a coarser level waits until the screen size is below the level's × (1 − this). Default 0.1."
    ),
} satisfies Record<keyof AnimationLodDef, z.ZodType>;

/** An animation LOD def, or `'NONE'` for every frame */
const AnimationLodSchema = z
  .union([z.strictObject(LOD_SHAPE), z.literal('NONE')])
  .describe(
    "How often the visual is evaluated by its screen size and off screen (setAnimationLod); 'NONE' every frame. Default: the app's (AppConfig.animation.lod)."
  );

// p384 G19
/** A character's animation graph and clip sets, by id (the animation feature attaches them) */
const CharacterAnimationSchema = z
  .strictObject({
    /** The animation graph's id. */
    graph: z
      .string()
      .min(1)
      .describe("The animation graph's id (*.animGraph.json) that drives the visual."),
    /** Clip set ids in priority order (the last over the others), each its set's name. */
    clipSets: z
      .array(z.string().min(1))
      .superRefine((ids, ctx) => {
        ids.forEach((id, index) => {
          if (ids.indexOf(id) === index) return;
          ctx.addIssue({
            code: 'custom',
            path: [index],
            message: `The clip set '${id}' is listed more than once.`,
          });
        });
      })
      .optional()
      .describe(
        "Clip set ids (*.clipSet.json) filling the graph's slots, in priority order (the last over the others); each set's name is its id (setAnimationClipSet)."
      ),
    /** Where the visual's skinned meshes sit on the body, over the body's own mount. */
    mount: z
      .strictObject({
        /** Where the rig's origin (its feet) sits in the visual's group, metres. */
        offset: z
          .strictObject({ x: z.number(), y: z.number(), z: z.number() })
          .optional()
          .describe(
            "Where the rig's origin (its feet) sits in the visual's group, metres (default: down half the body's height)."
          ),
        /** Its turn about y, radians, positive left. */
        yaw: z
          .number()
          .optional()
          .describe(
            "Its turn about y, radians, positive left (default π/2: the rig's +z to the body's +x)."
          ),
        /** Its uniform scale. */
        scale: z
          .number()
          .positive()
          .optional()
          .describe(
            "Its uniform scale (default: the rig's rest height to the body's height; 1 keeps the rig's own size)."
          ),
      })
      .optional()
      .describe(
        "Where the visual's skinned meshes sit on the body (setAnimationMount), each field over the body's: down half its height, a quarter turn, scaled to its height."
      ),
    // p388 D12
    /** Its animation LOD (`setAnimationLod`): a def, or `'NONE'` for every frame. */
    lod: AnimationLodSchema.optional(),
  })
  .describe(
    "The character's animation graph and clip sets: its visual (an imported asset) is posed by the graph, its Facts filled by the character's state."
  );

// p406 Phase 4 (H9)
/** A character's ragdoll: the animation feature pools it in the scene's load */
// p406 Phase 5 (T8): the death's defaults and the tumble's binding
/** When a dead ragdoll lies still enough to freeze (`RagdollAtRestOptions`). */
const CharacterRagdollAtRestSchema = z
  .strictObject({
    /** Seconds after the start before it may rest. */
    minTime: z
      .number()
      .nonnegative()
      .optional()
      .describe('Seconds after the start before it may rest (default 1.5).'),
    /** Metres no body may move over half a second for it to lie still. */
    still: z
      .number()
      .positive()
      .optional()
      .describe(
        "Metres: it lies still once no body's position has moved more than this over the last half second (default 0.02)."
      ),
  })
  .describe('When the dead ragdoll lies still enough to rest (its atRest).');

/** The defaults of a character's deaths (`StartRagdollDeathOptions`' slot, notify, rest and
 * atRest). */
const CharacterRagdollDeathSchema = z
  .strictObject({
    /** The graph's clip slot its death AnimState plays. */
    slot: z
      .string()
      .min(1)
      .optional()
      .describe("The character's graph's clip slot its death AnimState plays (default death)."),
    /** The clip's notify the ragdoll starts at. */
    notify: z
      .string()
      .min(1)
      .optional()
      .describe(
        "The death clip's notify the ragdoll starts at (default ragdoll): where the knees give. Its clip sets must name it."
      ),
    /** How the dead ragdoll rests once it lies still. */
    rest: z
      .enum(['FREEZE', 'SLEEP'])
      .optional()
      .describe(
        'How the dead ragdoll rests once it lies still: FREEZE (its bodies disabled where they lie, the pose held, no bones a frame; the default for VISUAL) or SLEEP (the bodies stay in the world for Rapier to sleep, a hit wakes them; the default for SIMULATED).'
      ),
    /** When it lies still enough to freeze. */
    atRest: CharacterRagdollAtRestSchema.optional(),
  })
  .describe(
    "The defaults of the character's startRagdollDeathAsync calls (a call's own options win): the death clip's slot and notify, and how it rests."
  );

const CharacterRagdollSchema = z
  .strictObject({
    /** How the ragdoll lives in the world: `VISUAL` (presentation only) or `SIMULATED`. */
    mode: z
      .enum(['VISUAL', 'SIMULATED'])
      .describe(
        "How the ragdoll lives in the world: VISUAL (presentation only: it meets no dynamic body nor character, and changes no step of the rest), SIMULATED (a world object pushing and pushed, started at a physics step; the scene's load code sets 4 internal PGS iterations for its joints). A start of the other mode makes it again."
      ),
    /** The body plan's total mass, kg, over the rig JSON's. */
    totalMass: z
      .number()
      .positive()
      .optional()
      .describe(
        "The body plan's total mass, kg, over the rig JSON's ragdoll.totalMass (default 70)."
      ),
    /** Whether the hands get bodies of their own. */
    hands: z
      .boolean()
      .optional()
      .describe(
        'Whether the hands get bodies of their own (16 bodies; default: the forearms carry them, 14).'
      ),
    /** When the character gets up by default: at the app's stop, or once the ragdoll lies still. */
    getUp: z
      .enum(['MANUAL', 'AT_REST'])
      .optional()
      .describe(
        "The default of the character's ragdoll starts (startRagdollAsync's getUp): MANUAL (the default) gets up at the app's stopRagdoll, AT_REST by itself once the ragdoll lies still."
      ),
    /** Its tumbles shown as its ragdoll (`setRagdollOnTumble`): `VISUAL` only. */
    onTumble: z
      .literal('VISUAL')
      .optional()
      .describe(
        "The character's tumbles shown as its VISUAL ragdoll (setRagdollOnTumble, bound in the load): the capsule tumbles as before, the ragdoll lies where it falls and gets up where the capsule is. Needs mode VISUAL."
      ),
    /** The defaults of the character's `startRagdollDeathAsync` calls. */
    onDeath: CharacterRagdollDeathSchema.optional(),
  })
  .superRefine((ragdoll, ctx) => {
    // p406 T1: a tumble shows a VISUAL ragdoll, and an instance has one mode
    if (ragdoll.onTumble && ragdoll.mode !== 'VISUAL') {
      ctx.addIssue({
        code: 'custom',
        path: ['onTumble'],
        message:
          "a tumble is shown as a VISUAL ragdoll (the capsule tumbles on), and the character's ragdoll is SIMULATED",
      });
    }
  })
  .describe(
    "The character's ragdoll (needs its animation): its bodies pooled in the scene's load, before the first physics step, for startRagdollAsync on its visual's instance. The visual's import needs a *.rig.json with the humanoid roles."
  );

/** The fields a character's save entry may give: its name, controller, brain, visual, world
 * bounds, animation and ragdoll, each replacing the asset's (a controller's or brain's `params`
 * merged key by key). */
const CHARACTER_OVERRIDE_FIELDS = {
  /** A display name (the debug tools show it). */
  name: z.string().optional().describe('A display name (the debug tools show it).'),
  controller: CharacterControllerSpecSchema,
  brain: CharacterBrainSpecSchema.optional(),
  visual: CharacterVisualSchema,
  /** The character's own world bounds action. */
  worldBounds: EntityWorldBoundsDataSchema.optional(),
  /** Its animation graph and clip sets (needs an imported asset visual). */
  animation: CharacterAnimationSchema.optional(),
  /** Its ragdoll, pooled in the scene's load (needs its `animation`). */
  ragdoll: CharacterRagdollSchema.optional(),
};

/** A character's save entry: the fields it replaces, and when it was saved. */
const CharacterOverridesSchema = z.strictObject({
  ...CHARACTER_OVERRIDE_FIELDS,
  controller: CHARACTER_OVERRIDE_FIELDS.controller.optional(),
  visual: CHARACTER_OVERRIDE_FIELDS.visual.optional(),
  /** When it was saved, by whom, and the versions then. */
  __meta: MetaSchema.optional(),
});

/**
 * The character asset (`*.character.json`): its controller kind with its params, its brain, its
 * visual and its world bounds action. A scene's `characters` place it.
 */
export const CharacterAssetSchema = z
  .strictObject({
    /** The JSON Schema an editor validates the file with. */
    $schema: JsonSchemaRefSchema.optional(),
    /** The character asset's id: default the file name without `.character.json`. */
    id: z
      .string()
      .min(1)
      .optional()
      .describe("The character asset's id: default the file name without .character.json."),
    ...CHARACTER_OVERRIDE_FIELDS,
    /** Set by the gatherer: the file it came from. */
    __sourcePath: SourcePathSchema.optional(),
    /** Per scene id, its save entries, newest first. */
    __saveData: createSaveDataSchema(CharacterOverridesSchema),
  })
  .describe(
    'A character as data: its controller, brain, visual, world bounds action, animation and ragdoll. A scene places it in its characters.'
  );

/** A character asset JSON ({@link CharacterAssetSchema}). */
export type CharacterAsset = z.infer<typeof CharacterAssetSchema>;

/** A character asset as the gather registers it: its id resolved, without `$schema`. */
export type CharacterDef = Omit<CharacterAsset, '$schema' | 'id'> & { id: string };

/** A character's fields a save entry replaces or merges into ({@link applyCharacterSaveEntry}). */
export type CharacterFields = Pick<
  CharacterAsset,
  'name' | 'controller' | 'brain' | 'visual' | 'worldBounds' | 'animation' | 'ragdoll'
>;

/** A character's save entry (`__saveData`'s): the fields it changes. */
export type CharacterOverrides = z.infer<typeof CharacterOverridesSchema>;

/** A spec as the merge reads it: any kind, its params untyped */
type AnySpec = { kind: string; params?: Record<string, unknown> };

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** A controller's spec over another: of the same kind its params merge key by key, an object
 * param (`DYNAMIC_CHARACTER`'s `config`) key by key too; of another kind it replaces it */
const mergeControllerSpec = (base: AnySpec, over: AnySpec | undefined): AnySpec => {
  if (!over) return base;
  if (over.kind !== base.kind) return over;
  const params: Record<string, unknown> = { ...base.params };
  for (const [key, value] of Object.entries(over.params ?? {})) {
    const current = params[key];
    params[key] = isPlainObject(value) && isPlainObject(current) ? { ...current, ...value } : value;
  }
  return { kind: base.kind, params };
};

/** A brain's spec over another: of the same kind its params merge key by key (a player brain's
 * input, `bindings` or `inputMap`, replacing both), of another kind it replaces it */
const mergeBrainSpec = (base: AnySpec | undefined, over: AnySpec | undefined) => {
  if (!over) return base;
  if (!base || over.kind !== base.kind) return over;
  const params: Record<string, unknown> = { ...base.params };
  const overParams = over.params ?? {};
  if (
    PLAYER_BRAIN_KINDS.includes(base.kind) &&
    ('bindings' in overParams || 'inputMap' in overParams)
  ) {
    delete params.bindings;
    delete params.inputMap;
  }
  return { kind: base.kind, params: { ...params, ...overParams } };
};

/**
 * A character with a scene's save entry over it: the entry's `name`, `visual`, `worldBounds`,
 * `animation` and `ragdoll` replace the character's; its `controller` and `brain`, of the character's kind, merge their
 * `params` key by key (the controller's `config` key by key too; a player brain's `bindings` or
 * `inputMap` replacing both), of another kind replace them.
 * @template C the character's type
 * @param character the character asset's fields
 * @param entry the scene's latest save entry (none: the character as it is)
 * @returns a new object; `character` is unchanged
 */
export const applyCharacterSaveEntry = <C extends CharacterFields>(
  character: C,
  entry?: CharacterOverrides
): C => {
  if (!entry) return character;
  const { __meta, controller, brain, ...fields } = entry;
  const result = { ...character, ...fields };
  result.controller = mergeControllerSpec(
    character.controller as AnySpec,
    controller as AnySpec | undefined
  ) as C['controller'];
  const mergedBrain = mergeBrainSpec(character.brain as AnySpec | undefined, brain as AnySpec);
  if (mergedBrain) result.brain = mergedBrain as C['brain'];
  return result;
};

/** A character written inline in a scene's `characters` entry: no `$schema`, save entries or
 * source path (the scene JSON is its file). */
const InlineCharacterSchema = CharacterAssetSchema.omit({
  $schema: true,
  __sourcePath: true,
  __saveData: true,
}).describe(
  'A character written inline: its controller, brain, visual and world bounds action, as a *.character.json gives them.'
);

/** A character a scene places: a character asset (or one inline), its id, its pose and its brain. */
export const SceneCharacterSchema = z
  .strictObject({
    /** The character's id, unique in the scene. */
    id: z
      .string()
      .min(1)
      .describe(
        "The character's id, unique in the scene: a mesh visual's app id (a factory visual names its own after it)."
      ),
    /** A display name over the asset's. */
    name: z.string().optional().describe("A display name over the asset's."),
    /** The character asset's id, or the character inline. */
    character: z
      .union([z.string().min(1), InlineCharacterSchema])
      .describe("A character asset's id (*.character.json), or the character inline."),
    /** Where the character starts. Default: the origin. */
    position: Vector3Schema.optional().describe('Where the character starts. Default: the origin.'),
    /** Its starting rotation, Euler XYZ in radians (its yaw, `y`, usually alone). */
    rotation: Vector3Schema.optional().describe(
      'Its starting rotation, Euler angles in radians (XYZ order): usually its yaw (y) alone.'
    ),
    /** A brain in place of the asset's (null: none). */
    brain: CharacterBrainSpecSchema.nullable()
      .optional()
      .describe(
        "A brain in place of the asset's, whole (null: none, code drives the character through its intent)."
      ),
  })
  .describe(
    'A character the scene load makes after its JSON lights and meshes, before its first physics step.'
  );

/** A scene's characters, each id once */
const SceneCharactersSchema = z
  .array(SceneCharacterSchema)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < entries.length; i++) {
      const id = entries[i].id;
      if (seen.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'id'],
          message: `The character '${id}' is listed more than once.`,
        });
      }
      seen.add(id);
    }
  })
  .describe(
    'Characters the scene load makes after its JSON lights and meshes, each id once, before its first physics step.'
  );

/** A character in a scene JSON's `characters`, as written ({@link SceneCharacterSchema}). */
export type SceneCharacterEntry = z.infer<typeof SceneCharacterSchema>;

/** A mesh visual as the gather writes it: the mesh asset with the scene's save entry, made as the
 * character's visual with the character's id as its app id. */
export type SceneCharacterMeshVisual = {
  /** The mesh asset's id. */
  mesh: string;
  /** The mesh asset as the scene's meshes are written. */
  __mesh: { props: MeshProps; entityOpts?: CoreEntityOpts };
};

/** An imported asset visual as the gather writes it: spawned in one group (`spawnImportedAsset`'s
 * `group`), the character's id as the group's app id and its pieces' prefix. */
export type SceneCharacterImportVisual = {
  /** The imported asset's id. */
  mesh: string;
  /** Its pieces' material id. */
  material?: string;
  /** Marks an imported asset. */
  __imported: true;
};

/**
 * A scene's character as the gather writes it into the scene's data, where the `character()`
 * feature makes it: the asset with the scene's save entry and the entry's brain over it.
 */
export type SceneCharacterDef = Omit<CharacterFields, 'visual'> & {
  /** The character's id (a mesh visual's app id, an imported one's group's). */
  id: string;
  /** The character asset's id; none for one written inline. */
  character?: string;
  /** Its visual: a registered factory and its params, a mesh asset or an imported asset. */
  visual:
    | Exclude<CharacterFields['visual'], { mesh: string }>
    | SceneCharacterMeshVisual
    | SceneCharacterImportVisual;
  /** Where it starts. */
  position?: { x: number; y: number; z: number };
  /** Its starting rotation, Euler XYZ in radians. */
  rotation?: { x: number; y: number; z: number };
};

// p846 D3
/** The character feature's scene field: `characters`, the characters its load makes. The
 * character asset's schema is {@link CharacterAssetSchema}. */
export const characterSchemaPart = {
  feature: 'character',
  scene: {
    /** Characters the scene load makes, each id once. */
    characters: SceneCharactersSchema.optional(),
  },
} satisfies FeatureSchemaPart;
