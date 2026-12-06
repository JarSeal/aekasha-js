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

// p846 D1: the character asset (`*.character.json`): a character's controller with its config,
// its brain with its params, its visual and its world bounds. The engine's kinds' params are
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

/** A character's brain: a registered kind and its params. */
export const CharacterBrainSpecSchema = createKindSpecSchema(
  {
    TANK: TankBrainParamsSchema,
    WORLD_FIXED: WorldFixedBrainParamsSchema,
    CAMERA_RELATIVE: CameraRelativeBrainParamsSchema,
  },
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
        .describe("A mesh's or an imported asset's id, created as the character's visual."),
    }),
  ])
  .describe(
    "The character's visual: a registered factory and its params ({ factory, params }), or a mesh or imported asset ({ mesh })."
  );

/** The fields a character's save entry may give: its name, controller, brain, visual and world
 * bounds, each replacing the asset's (a controller's or brain's `params` merged key by key). */
const CHARACTER_OVERRIDE_FIELDS = {
  /** A display name (the debug tools show it). */
  name: z.string().optional().describe('A display name (the debug tools show it).'),
  controller: CharacterControllerSpecSchema,
  brain: CharacterBrainSpecSchema.optional(),
  visual: CharacterVisualSchema,
  /** The character's own world bounds action. */
  worldBounds: EntityWorldBoundsDataSchema.optional(),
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
    'A character as data: its controller, brain, visual and world bounds action. A scene places it in its characters.'
  );

/** A character asset JSON ({@link CharacterAssetSchema}). */
export type CharacterAsset = z.infer<typeof CharacterAssetSchema>;

/** A character asset as the gather registers it: its id resolved, without `$schema`. */
export type CharacterDef = Omit<CharacterAsset, '$schema' | 'id'> & { id: string };
