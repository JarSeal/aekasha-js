import { z } from 'zod';
import { JsonSchemaRefSchema, SourcePathSchema } from '../../schemas/_SaveDataSchema';
import type { RigJointLimitDef, RigSocketDef } from './AnimationTypes';
import type {
  RigRagdollDef,
  RigRagdollJointDef,
  RigRagdollSegmentDef,
} from './ragdoll/RagdollOverrides';
import { RAGDOLL_SEGMENT_IDS } from './ragdoll/RagdollSegments';
import type { FeatureSchemaPart } from '../../schemas/FeatureSchemas';
import {
  BONE_ROLES,
  type AnimFactDef,
  type AnimAimYawDef,
  type AnimChainIkDef,
  type AnimFootIkDef,
  type AnimFootLockDef,
  type AnimGraphDef,
  type AnimHandIkDef,
  type AnimHandWallDef,
  type AnimLayerDef,
  type AnimLimbClampDef,
  type AnimLookAtDef,
  type AnimAimIkDef,
  type AnimOrientationWarpDef,
  type AnimPhraseDef,
  type AnimPhraseStartDef,
  type AnimPhraseStopDef,
  type AnimSpeedMatchDef,
  type AnimSpringChainDef,
  type AnimSpringColliderDef,
  type AnimJiggleDef,
  type AnimDistanceMatchDef,
  type AnimPhaseMatchDef,
  type AnimDriftDef,
  type AnimLeanDef,
  type AnimStateDef,
  type AnimStrideWarpDef,
  type AnimTargetDef,
  type AnimTransitionDef,
  type AnimTwoBoneIkDef,
  type BoneMaskEntry,
  type ClipIkCurve,
  type ClipSetDef,
} from './graph/AnimGraphTypes';

// p384 Phase 4 (G7, G18): the animation feature's data assets, `*.animGraph.json`,
// `*.clipSet.json` and `*.rig.json`, with the types code writes (`AnimGraphTypes.ts`): each
// object's shape `satisfies` its type's keys, so a field added to a type fails the compile until
// it's here. Shape only: names, conditions and slots are checked by the graph's compile, which
// the gatherer runs. Zod only (the type list `BONE_ROLES` aside).

const name = (description: string) => z.string().min(1).describe(description);
const seconds = (description: string) => z.number().nonnegative().describe(description);
const TRANSITION_KINDS = ['CROSSFADE', 'INERTIALIZE', 'FROZEN'] as const;
const kind = (description: string) => z.enum(TRANSITION_KINDS).optional().describe(description);
const YAW_MODES = ['BODY', 'HOLD', 'CLIP', 'TRAVEL'] as const;
const yawMode = (description: string) => z.enum(YAW_MODES).optional().describe(description);
// p385 L26
const TILT_MODES = ['BODY', 'UPRIGHT', 'GROUND', 'LEAN'] as const;
// p385 L35
const HEIGHT_MODES = ['BODY', 'GROUND'] as const;

/** A clip slot's pose at a time: an additive reference */
const SlotPoseSchema = z.strictObject({
  /** The clip slot. */
  slot: name('The clip slot.'),
  /** Seconds into it. */
  time: seconds('Seconds into it.'),
});
// p385 L24
const startPhase = (description: string) =>
  z.number().min(0).lt(1).optional().describe(description);

/** A Fact's type and default (`AnimFactDef`) */
const AnimFactSchema = z
  .discriminatedUnion('type', [
    z.strictObject({
      type: z.literal('NUMBER'),
      /** Its value until the game sets one (default 0). */
      default: z.number().optional().describe('Its value until the game sets one (default 0).'),
    }),
    z.strictObject({
      type: z.literal('BOOL'),
      /** Its value until the game sets one (default false). */
      default: z
        .boolean()
        .optional()
        .describe('Its value until the game sets one (default false).'),
    }),
    z.strictObject({
      type: z.literal('ENUM'),
      /** Its names, compared in a condition quoted (`stance == 'CROUCH'`). */
      names: z
        .array(z.string().min(1))
        .min(1)
        .describe("Its names, compared in a condition quoted (stance == 'CROUCH')."),
      /** Its value until the game sets one (default the first name). */
      default: z
        .string()
        .optional()
        .describe('Its value until the game sets one (default the first name).'),
    }),
    z.strictObject({ type: z.literal('TRIGGER') }),
  ])
  .describe(
    "A Fact: NUMBER, BOOL, ENUM (one of its names) or TRIGGER (true for one evaluation after it's set)."
  ) satisfies z.ZodType<AnimFactDef>;

/** A Var's type and initial value (`AnimVarDef`) */
const AnimVarSchema = z
  .discriminatedUnion('type', [
    z.strictObject({
      type: z.literal('NUMBER'),
      /** Its value at the start (default 0). */
      initial: z.number().optional().describe('Its value at the start (default 0).'),
    }),
    z.strictObject({
      type: z.literal('BOOL'),
      /** Its value at the start (default false). */
      initial: z.boolean().optional().describe('Its value at the start (default false).'),
    }),
    z.strictObject({ type: z.literal('TIMER') }),
  ])
  .describe(
    "A Var: the graph's own NUMBER or BOOL, set by an AnimState's onEnter, or a TIMER (seconds since it was last set)."
  );

const MASK_ENTRY_SHAPE = {
  /** The bone's role (the rig's roles name its bone). */
  role: z
    .enum(BONE_ROLES)
    .optional()
    .describe("The bone's role (the rig's *.rig.json names its bone). Give role or bone."),
  /** The bone's name in the rig. */
  bone: z.string().min(1).optional().describe("The bone's name in the rig. Give role or bone."),
  /** The layer's weight on it, 0-1. */
  weight: z.number().min(0).max(1).describe("The layer's weight on it, 0-1."),
  /** Whether the bones below it take the same weight (default true). */
  children: z
    .boolean()
    .optional()
    .describe('Whether the bones below it take the same weight (default true).'),
} satisfies Record<keyof BoneMaskEntry, z.ZodType>;

/** A Bone mask's entry: a bone by role or name (exactly one), its weight and its children */
const BoneMaskEntrySchema = z
  .strictObject(MASK_ENTRY_SHAPE)
  .superRefine((entry, ctx) => {
    if ((entry.role === undefined) === (entry.bone === undefined)) {
      ctx.addIssue({ code: 'custom', path: [], message: 'Give the bone by role or by bone, one.' });
    }
  })
  .describe(
    'A bone, by its role or its name, and the weight the layer has on it (and on its children); a later entry overrides an earlier one.'
  );

/** A clip slot at a point of a 1D blend space */
const Blend1DPointSchema = z.strictObject({
  /** The clip slot. */
  slot: name('The clip slot.'),
  /** Where on the parameter the clip plays alone. */
  at: z.number().describe('Where on the parameter the clip plays alone.'),
});

/** A clip slot at a point of a 2D blend space */
const Blend2DPointSchema = z.strictObject({
  /** The clip slot. */
  slot: name('The clip slot.'),
  /** Where on the two parameters (x, y) the clip plays alone. */
  at: z
    .tuple([z.number(), z.number()])
    .describe('Where on the two parameters (x, y) the clip plays alone.'),
});

/** The clips an AnimState or a Phrase's loop plays (`AnimClipMotionDef`) */
const AnimClipMotionSchema = z
  .union([
    z.strictObject({
      /** One clip slot. */
      slot: name('One clip slot.'),
    }),
    z.strictObject({
      /** Clips on one parameter, the two around its value blended. */
      blend1D: z
        .strictObject({
          /** The parameter: a numeric Fact or Var. */
          x: name('The parameter: a numeric Fact or Var.'),
          /** The clips at their points. */
          points: z.array(Blend1DPointSchema).min(1).describe('The clips at their points.'),
        })
        .describe('Clips on one parameter, the two around its value blended.'),
    }),
    z.strictObject({
      /** Clips on two parameters, blended in the triangle of points around the value. */
      blend2D: z
        .strictObject({
          /** The first parameter: a numeric Fact or Var. */
          x: name('The first parameter: a numeric Fact or Var.'),
          /** The second parameter. */
          y: name('The second parameter: a numeric Fact or Var.'),
          /** The clips at their points. */
          points: z.array(Blend2DPointSchema).min(1).describe('The clips at their points.'),
        })
        .describe('Clips on two parameters, blended in the triangle of points around the value.'),
    }),
  ])
  .describe('What it plays: one clip slot ({ slot }), a 1D blend space or a 2D one.');

/** A speed match (`AnimSpeedMatchDef`) */
const AnimSpeedMatchSchema = z.strictObject({
  /** The speed to match: a numeric Fact's or Var's name. */
  speed: name("The speed to match, m/s: a numeric Fact's or Var's name (the character's speed)."),
  /** The playback rate's range. */
  clamp: z
    .tuple([z.number().positive(), z.number().positive()])
    .optional()
    .describe("The playback rate's range, [min, max] (default [0.8, 1.25])."),
} satisfies Record<keyof AnimSpeedMatchDef, z.ZodType>);

/** A distance match (`AnimDistanceMatchDef`) */
const AnimDistanceMatchSchema = z.strictObject({
  /** What it matches. */
  distance: z
    .enum(['START', 'STOP', 'PIVOT'])
    .describe(
      'What it matches: START the path the body went since the entry, STOP the path left to its clip travel end, PIVOT a STOP to its clip turning point then a START from it.'
    ),
  /** The distance left to stop or turn in: a numeric Fact's or Var's name. */
  remaining: name(
    "The distance left to stop or turn in, metres: a numeric Fact's or Var's name (default stopDistance); STOP and PIVOT only."
  ).optional(),
  /** The time's rate's range. */
  clamp: z
    .tuple([z.number().positive(), z.number().positive()])
    .optional()
    .describe("The time's rate's range, [min, max] (default [0.5, 3])."),
} satisfies Record<keyof AnimDistanceMatchDef, z.ZodType>);

/** A Phrase start's or stop's match: a speed or a distance */
const AnimMatchSchema = z.union([AnimSpeedMatchSchema, AnimDistanceMatchSchema]);

/** An AnimState's match: a speed, a distance, or a phase (`AnimPhaseMatchDef`) */
const AnimStateMatchSchema = z.union([
  AnimSpeedMatchSchema,
  AnimDistanceMatchSchema,
  z.strictObject({
    /** Its clip's phase, 0-1: a numeric Fact's or Var's name, or an expression. */
    phase: z
      .string()
      .min(1)
      .describe(
        "Its one clip's phase, 0-1 (clamped): a numeric Fact's or Var's name, or an expression ('1 - crouchBlend')."
      ),
  } satisfies Record<keyof AnimPhaseMatchDef, z.ZodType>),
]);

const PHRASE_START_SHAPE = {
  /** The clip slot, played once. */
  slot: name('The clip slot, played once.'),
  /** Its clip's match (default: the Phrase's AnimState's). */
  match: AnimMatchSchema.optional().describe(
    "Its clip's match (default: the Phrase's AnimState's): a distance (START), where the loop's is a speed."
  ),
  /** When it's chosen (a condition); without one, always. */
  when: z
    .string()
    .optional()
    .describe("When it's chosen as the Phrase is entered (a condition); without one, always."),
  /** Seconds of the switch into it (default: the row's that entered the Phrase). */
  duration: seconds(
    "Seconds of the switch into it (default: the row's that entered the Phrase)."
  ).optional(),
  /** The switch's kind (default: the row's). */
  kind: kind("The switch's kind (default: the row's that entered the Phrase)."),
  /** The phase it goes on into the loop at, 0-1 (default 1). */
  exitPhase: z
    .number()
    .min(0)
    .optional()
    .describe('The phase it goes on into the loop at, 0-1 (default 1: its end).'),
  /** The phase its clip starts at (default 0). */
  startPhase: startPhase(
    'The phase its clip starts at, 0 to under 1 (default 0): a seek, its notifies before it not told.'
  ),
  /** How the visual's yaw follows the body's in it. */
  yaw: yawMode(
    "How the visual's yaw follows the body's in it (default: the Phrase's AnimState's)."
  ),
} satisfies Record<keyof AnimPhraseStartDef, z.ZodType>;

const PHRASE_STOP_SHAPE = {
  /** Its clip's match (default: the Phrase's AnimState's). */
  match: AnimMatchSchema.optional().describe(
    "Its clip's match (default: the Phrase's AnimState's): a distance (STOP), where the loop's is a speed."
  ),
  /** The clip slot, played once. */
  slot: name('The clip slot, played once.'),
  /** The marker of the Phrase's sync group it follows (the foot planted last). */
  after: z
    .string()
    .min(1)
    .optional()
    .describe(
      "The marker of the Phrase's sync group it follows (the foot planted last: 'footL'); without one, any."
    ),
  /** A further condition for choosing it. */
  when: z.string().optional().describe('A further condition for choosing it.'),
  /** Seconds of the switch into it (default: the Phrase's). */
  duration: seconds("Seconds of the switch into it (default: the Phrase's).").optional(),
  /** The switch's kind (default: the Phrase's). */
  kind: kind("The switch's kind (default: the Phrase's)."),
  /** The phase it goes on into `then` at, 0-1 (default 1). */
  exitPhase: z
    .number()
    .min(0)
    .optional()
    .describe('The phase it goes on into then at, 0-1 (default 1: its end).'),
  /** The phase its clip starts at (default 0). */
  startPhase: startPhase(
    'The phase its clip starts at, 0 to under 1 (default 0): a seek, its notifies before it not told.'
  ),
  /** How the visual's yaw follows the body's in it. */
  yaw: yawMode(
    "How the visual's yaw follows the body's in it (default: the Phrase's AnimState's)."
  ),
} satisfies Record<keyof AnimPhraseStopDef, z.ZodType>;

const PHRASE_SHAPE = {
  /** Its starts, in the order they're tried. */
  start: z
    .array(z.strictObject(PHRASE_START_SHAPE))
    .optional()
    .describe("Its starts, in the order they're tried."),
  /** Its loop. */
  loop: AnimClipMotionSchema,
  /** Its stops, in the order they're tried. */
  stop: z
    .array(z.strictObject(PHRASE_STOP_SHAPE))
    .optional()
    .describe("Its stops, in the order they're tried."),
  /** When it stops (a condition). */
  stopWhen: z.string().min(1).describe('When it stops (a condition).'),
  /** The AnimState it goes to after its stop. */
  then: name('The AnimState of its layer it goes to after its stop (or at once without stops).'),
  /** Seconds of its own switches (default 0.2). */
  duration: seconds(
    'Seconds of its own switches: start to loop, into a stop, a stop to then (default 0.2).'
  ).optional(),
  /** Its own switches' kind (default `INERTIALIZE`). */
  kind: kind("Its own switches' kind (default INERTIALIZE)."),
} satisfies Record<keyof AnimPhraseDef, z.ZodType>;

/** What an AnimState plays (`AnimMotionDef`): clips, or a Phrase */
const AnimMotionSchema = z
  .union([
    AnimClipMotionSchema,
    z.strictObject({
      /** A start, a loop and a stop, as one AnimState. */
      phrase: z
        .strictObject(PHRASE_SHAPE)
        .describe(
          'A start, a loop and a stop as one AnimState: the first start whose when holds, the loop, the stop after the planted foot when stopWhen holds, then then.'
        ),
    }),
  ])
  .describe('What it plays: a clip slot, a 1D or 2D blend space, or a Phrase ({ phrase }).');

const STATE_SHAPE = {
  /** Its name, unique in its layer. */
  name: name('Its name, unique in its layer (no ":").'),
  /** What it plays. */
  motion: AnimMotionSchema,
  /** Its clips' speed: a number, a numeric Fact's or Var's name, or an expression (default 1). */
  speed: z
    .union([z.number(), z.string().min(1)])
    .optional()
    .describe(
      "Its clips' speed: a number, a numeric Fact's or Var's name, or an expression over Facts and Vars ('max(speed / 4, 0.5)') (default 1)."
    ),
  /** The phase its clip starts at (default 0). */
  startPhase: startPhase(
    "The phase its clip starts at, 0 to under 1, at every entry but one fading back in (default 0): a seek, its notifies before it not told. A Phrase's loop starts there."
  ),
  /** How its clips go on at their end (default `LOOP`). */
  loop: z
    .enum(['LOOP', 'PING_PONG', 'ONCE'])
    .optional()
    .describe('How its clips go on at their end (default LOOP).'),
  /** The Vars it sets when it's entered. */
  onEnter: z
    .record(z.string(), z.union([z.number(), z.boolean()]))
    .optional()
    .describe("The Vars it sets when it's entered (a TIMER restarts from the value)."),
  /** Its sync group. */
  sync: z
    .string()
    .min(1)
    .optional()
    .describe("Its sync group (the graph's syncGroups): its clips go by their markers."),
  /** Its clips' playback matched to a speed, or its clip's time to a distance or a value. */
  match: AnimStateMatchSchema.optional().describe(
    "Its clips played at the rate that moves them at speed (their root motion's speed, or their clip set's, by their blend weights), clamped, the rest a STRIDE_WARP's; or its one clip's time where its root path has gone as far as the body (distance: START, STOP, PIVOT); or its one clip's phase a value (phase: a crouch's enter at crouchBlend)."
  ),
  /** How the visual's yaw follows the body's while it's the base layer's current AnimState. */
  yaw: yawMode(
    "How the visual's yaw follows the body's while it's the base layer's current AnimState (default BODY): BODY eases the drift back, HOLD keeps the visual's yaw in the world (a turn in place), CLIP turns it to the body by its clip's root turn, TRAVEL turns its clip's travel along the body's velocity (a slide)."
  ),
  /** How the visual tilts against the body while it's the base layer's current AnimState. */
  tilt: z
    .enum(TILT_MODES)
    .optional()
    .describe(
      "How the visual tilts against the body while it's the base layer's current AnimState (default BODY): BODY with the body, UPRIGHT upright on the ground under it (a get-up from lying), GROUND along the ground's normal (a slide), LEAN rolled into its turn about the feet by its path's turn rate × its speed (the drift's lean)."
    ),
  /** Where the visual stands while it's the base layer's current AnimState. */
  height: z
    .enum(HEIGHT_MODES)
    .optional()
    .describe(
      "Where the visual stands while it's the base layer's current AnimState (default BODY): BODY on the body, GROUND on the floor the character's floor ray sees under it (steps, hops down a slope) within the drift's groundReach."
    ),
  /** The action it plays: a `TRIGGER` Fact's name. */
  action: z
    .string()
    .min(1)
    .optional()
    .describe(
      "The action it plays: a TRIGGER Fact's name, which requestAnimationAction sets and its rows read; animation.action tells its START, END (left at or past its end) and CUT (left before, or entered again). Not a Phrase."
    ),
  /** The pose an additive layer's AnimState is taken from. */
  reference: z
    .union([z.enum(['REST', 'START', 'END']), SlotPoseSchema])
    .optional()
    .describe(
      "The pose its difference is taken from, on an ADDITIVE layer only (default: the layer's reference): REST, its own clip's first or last frame (START, END: a hit's clip that ends where the idle stands; one clip, not a blend space) or { slot, time }."
    ),
  /** An additive `MESH` layer's AnimState's difference turned about the root's up. */
  turn: z
    .union([z.number(), z.string().min(1)])
    .optional()
    .describe(
      "Its difference turned about the root's up, radians, positive left, on an ADDITIVE MESH layer only (default 0): a number, a numeric Fact's or Var's name, or an expression; read when the AnimState is entered and held while it plays (a hit's clip played from the hit's direction)."
    ),
} satisfies Record<keyof AnimStateDef, z.ZodType>;

const TRANSITION_SHAPE = {
  /** The AnimState it leaves, or `'*'`: any. */
  from: name("The AnimState it leaves, or '*': any."),
  /** The AnimState it enters. */
  to: name('The AnimState it enters.'),
  /** The condition; without one, it holds. */
  when: z
    .string()
    .optional()
    .describe(
      "The condition over Facts, Vars, timeInState, phase and syncMarker ('speed > 0.2 && !isCrouching'); without one, it holds."
    ),
  /** Seconds the switch takes. */
  duration: seconds('Seconds the switch takes.'),
  /** How it switches (default `CROSSFADE`). */
  kind: kind(
    'How it switches: CROSSFADE (default, the two blended), INERTIALIZE (the new one at once, the difference decayed) or FROZEN (the old pose held and faded out).'
  ),
  /** Rows with a higher priority are tried first (default 0). */
  priority: z
    .number()
    .optional()
    .describe('Rows with a higher priority are tried first (default 0), then in order.'),
  /** Seconds the layer must have been in `from` (default 0). */
  minTimeInState: seconds(
    'Seconds the layer must have been in from before it can fire (default 0).'
  ).optional(),
  /** The phase `from` must have reached, 0-1. */
  exitPhase: z
    .number()
    .min(0)
    .optional()
    .describe("The phase from's clips must have reached before it can fire, 0-1."),
} satisfies Record<keyof AnimTransitionDef, z.ZodType>;

const LAYER_SHAPE = {
  /** Its name, unique in the graph. */
  name: name('Its name, unique in the graph.'),
  /** Its Bone mask's name (default: every bone at 1). */
  mask: z
    .string()
    .min(1)
    .optional()
    .describe("Its Bone mask's name in the graph's masks (default: every bone at 1)."),
  /** `OVERRIDE` (default) or `ADDITIVE`. */
  blend: z
    .enum(['OVERRIDE', 'ADDITIVE'])
    .optional()
    .describe(
      "OVERRIDE (default) replaces the pose under it by the mask's weight; ADDITIVE adds its difference from its reference."
    ),
  /** `LOCAL` (default) or `MESH`. */
  space: z
    .enum(['LOCAL', 'MESH'])
    .optional()
    .describe(
      "Where its rotations blend: LOCAL (default) each bone's to its parent, MESH in the root's space."
    ),
  /** Its weight: a number, a numeric Fact's or Var's name, or an expression (default 1). */
  weight: z
    .union([z.number().min(0).max(1), z.string().min(1)])
    .optional()
    .describe(
      "Its weight over the layers under it, 0-1: a number, a Fact's or Var's name, or an expression ('clamp(landSpeed / 9, 0, 1)')."
    ),
  /** The seconds its weight takes from 0 to 1 or back (default 0: at once). */
  weightBlendTime: seconds(
    'The seconds its weight takes to go from 0 to 1 or back when its value changes, eased linearly (default 0: at once).'
  ).optional(),
  /** An additive layer's reference pose. */
  reference: z
    .union([z.literal('REST'), SlotPoseSchema])
    .optional()
    .describe("An additive layer's reference pose: REST (default) or { slot, time }."),
  /** The AnimState it starts in. */
  entry: name('The AnimState it starts in.'),
  /** Its AnimStates. */
  states: z.array(z.strictObject(STATE_SHAPE)).min(1).describe('Its AnimStates.'),
  /** Its Transition table. */
  transitions: z
    .array(z.strictObject(TRANSITION_SHAPE))
    .optional()
    .describe('Its Transition table: the rows tried by priority, then in order.'),
} satisfies Record<keyof AnimLayerDef, z.ZodType>;

/** A pose modifier's weight: a number, a Fact's or Var's name, or an expression */
const modifierWeight = z
  .union([z.number().min(0).max(1), z.string().min(1)])
  .optional()
  .describe(
    "How much of it applies, 0-1: a number, a numeric or boolean Fact's or Var's name, or an expression (default 1; 0 skips it)."
  );

/** A pose modifier's weight's ease, seconds */
const modifierWeightBlendTime = seconds(
  "The seconds its applied weight takes to go from 0 to 1 or back when its value changes, eased linearly (default 0: at once); skipped while it's 0."
).optional();

const STRIDE_WARP_SHAPE = {
  type: z.literal('STRIDE_WARP'),
  /** How much of the stride it takes. */
  weight: modifierWeight,
  /** The seconds its applied weight takes to follow its value. */
  weightBlendTime: modifierWeightBlendTime,
  /** The layer whose speed matches it reads. */
  layer: name(
    "The layer whose AnimStates' speed matches it reads (default the base). One a layer."
  ).optional(),
  /** The stride ratio's range. */
  clamp: z
    .tuple([z.number().positive(), z.number().positive()])
    .optional()
    .describe(
      "The stride ratio's range, [min, max], 0 < min ≤ 1 ≤ max (default [0.5, 1.5]); past it the rate leaves its match clamp."
    ),
} satisfies Record<keyof AnimStrideWarpDef, z.ZodType>;

const ORIENTATION_WARP_SHAPE = {
  type: z.literal('ORIENTATION_WARP'),
  /** How much of the angle it turns. */
  weight: modifierWeight,
  /** The seconds its applied weight takes to follow its value. */
  weightBlendTime: modifierWeightBlendTime,
  /** The layer whose clips' direction it turns from. */
  layer: name("The layer whose clips' direction it turns from (default the base).").optional(),
  /** The move in the facing's frame. */
  direction: z
    .strictObject({
      /** The move's leftward part: a numeric Fact's or Var's name. */
      left: name("The move's leftward part: a numeric Fact's or Var's name (velocityLeft)."),
      /** The move's forward part: a numeric Fact's or Var's name. */
      forward: name("The move's forward part: a numeric Fact's or Var's name (velocityForward)."),
    })
    .describe("The move in the facing's frame, from two numeric Facts or Vars."),
  /** The largest turn, degrees. */
  maxAngle: z
    .number()
    .positive()
    .max(180)
    .optional()
    .describe('The largest turn, degrees, 0-180 (default 45).'),
} satisfies Record<keyof AnimOrientationWarpDef, z.ZodType>;

const FOOT_LOCK_SHAPE = {
  type: z.literal('FOOT_LOCK'),
  /** How much of the lock applies. */
  weight: modifierWeight,
  /** The seconds its applied weight takes to follow its value. */
  weightBlendTime: modifierWeightBlendTime,
  /** The layer whose clips' contacts it reads. */
  layer: name("The layer whose clips' contacts it reads (default the base).").optional(),
  /** How far the pose's foot may get from its lock, metres. */
  maxDistance: z
    .number()
    .positive()
    .optional()
    .describe(
      "How far (metres, in the world) the pose's foot may get from its lock before it lets go (default 0.15)."
    ),
  /** The seconds a released foot blends back to the pose over. */
  blendTime: z
    .number()
    .nonnegative()
    .optional()
    .describe('The seconds a released foot takes to blend back to the pose (default 0.15).'),
} satisfies Record<keyof AnimFootLockDef, z.ZodType>;

const FOOT_IK_SHAPE = {
  type: z.literal('FOOT_IK'),
  /** How much of it applies. */
  weight: modifierWeight,
  /** The seconds its applied weight takes to follow its value. */
  weightBlendTime: modifierWeightBlendTime,
  /** The layer whose clips' contacts tilt the feet. */
  layer: name("The layer whose clips' contacts tilt the feet (default the base).").optional(),
  /** The most the pelvis lowers, metres. */
  maxDrop: z
    .number()
    .nonnegative()
    .optional()
    .describe('The most the pelvis lowers, metres in the world (default 0.25).'),
  /** The seconds the pelvis' drop takes to go half the way. */
  dropHalfLife: z
    .number()
    .positive()
    .optional()
    .describe(
      "The seconds the pelvis' drop takes to go half the way to where the legs need it (default 0.08)."
    ),
  /** The floor under the feet: the floor ray's plane, or each foot's casts. */
  floor: z
    .enum(['RAY', 'CASTS'])
    .optional()
    .describe(
      "The floor under the feet: 'RAY' the plane the character's floor ray sees (the default), 'CASTS' each foot's own rays (heel, ball, toe tip), the highest hit its support."
    ),
  /** How far over each point a foot's ray starts. */
  castUp: z
    .number()
    .positive()
    .optional()
    .describe(
      "With floor 'CASTS': how far over each point (metres in the world) its ray starts, the highest step a foot finds (default 0.5)."
    ),
  /** How far under each point a foot's ray reaches. */
  castDown: z
    .number()
    .positive()
    .optional()
    .describe(
      "With floor 'CASTS': how far under each point (metres in the world) its ray reaches (default the leg's length)."
    ),
  /** The seconds a foot's floor takes to go half the way to a new one. */
  floorHalfLife: z
    .number()
    .positive()
    .optional()
    .describe(
      "With floor 'CASTS': the seconds a foot's floor takes to go half the way to a new one, a step's edge or a frame's miss (default 0.05)."
    ),
} satisfies Record<keyof AnimFootIkDef, z.ZodType>;

const AIM_YAW_SHAPE = {
  type: z.literal('AIM_YAW'),
  /** How much of the angle it turns. */
  weight: modifierWeight,
  /** The seconds its applied weight takes to follow its value. */
  weightBlendTime: modifierWeightBlendTime,
  /** The layer whose applied weight it turns by. */
  layer: name(
    "The layer whose applied weight it turns by (default the base): an aim layer's, so the turn eases with it."
  ).optional(),
  /** The aim against the body's facing. */
  yaw: z
    .string()
    .min(1)
    .describe(
      "The aim against the body's facing, radians, positive left: a numeric Fact's or Var's name (aimYaw) or an expression."
    ),
  /** The largest turn, degrees. */
  maxAngle: z
    .number()
    .positive()
    .max(180)
    .optional()
    .describe("The largest turn from the visual's facing, degrees, 0-180 (default 90)."),
} satisfies Record<keyof AnimAimYawDef, z.ZodType>;

// p401 D2
/** An IK modifier's bone: a role or a bone name */
const ikBone = (description: string) =>
  name(`${description}: a role (LEFT_UPPER_LEG, …) or else a bone's name in the import.`);

/** An IK modifier's target */
const ikTarget = name("The target it reaches: one of the graph's targets.");

/** An IK modifier's layer */
const ikLayer = name(
  "The layer whose applied weight it's scaled by (default the base): a hands layer's, so it eases with it."
).optional();

/** A point or a direction, [x, y, z] */
const vector3 = (description: string) =>
  z.tuple([z.number(), z.number(), z.number()]).describe(description);

/** A two-bone limb's pole (`AnimTwoBonePoleDef`) */
const twoBonePole = (description: string) =>
  z
    .union([
      z.strictObject({
        /** A direction in the visual's frame. */
        direction: vector3("A direction in the visual's frame (+z forward, +y up, +x left)."),
      }),
      z.strictObject({
        /** A target's name: its position. */
        target: name("A target's name (one of the graph's targets): its position."),
      }),
    ])
    .optional()
    .describe(description);

/** A two-bone limb's soft reach */
const softReach = z
  .number()
  .min(0)
  .lt(1)
  .optional()
  .describe(
    "The share of the limb's length over which the reach eases toward full extension, 0 to under 1 (default 0: exact)."
  );

const TWO_BONE_IK_SHAPE = {
  type: z.literal('TWO_BONE_IK'),
  /** How much of it applies. */
  weight: modifierWeight,
  /** The seconds its applied weight takes to follow its value. */
  weightBlendTime: modifierWeightBlendTime,
  /** The layer whose applied weight it's scaled by. */
  layer: ikLayer,
  /** The limb's top bone. */
  root: ikBone("The limb's top bone (an upper leg, an upper arm)"),
  /** Its middle bone. */
  mid: ikBone('Its middle bone (a lower leg, a forearm), below root'),
  /** Its end. */
  end: ikBone('Its end (a foot, a hand), below mid'),
  /** The target the end reaches. */
  target: ikTarget,
  /** The side the middle joint points to. */
  pole: twoBonePole(
    'The side the middle joint (a knee, an elbow) points to: { direction } or { target } (default: where it points now).'
  ),
  /** Whether the end takes the target's rotation. */
  matchRotation: z
    .boolean()
    .optional()
    .describe(
      "Whether the end takes the target's rotation (a TRANSFORM target's; default false: it keeps its own)."
    ),
  /** The share of the limb's length its reach eases over. */
  softReach,
} satisfies Record<keyof AnimTwoBoneIkDef, z.ZodType>;

const CHAIN_IK_SHAPE = {
  type: z.literal('CHAIN_IK'),
  /** How much of it applies. */
  weight: modifierWeight,
  /** The seconds its applied weight takes to follow its value. */
  weightBlendTime: modifierWeightBlendTime,
  /** The layer whose applied weight it's scaled by. */
  layer: ikLayer,
  /** The chain's top bone. */
  from: ikBone("The chain's top bone (it turns; its parent doesn't)"),
  /** The chain's end. */
  to: ikBone("The chain's end, from or below it"),
  /** FABRIK or CCD. */
  solver: z
    .enum(['FABRIK', 'CCD'])
    .describe('FABRIK for free chains (a tentacle, a tail), CCD for hinged ones (a robot arm).'),
  /** The target the tip reaches. */
  target: ikTarget,
  /** The tip: a point in the end's frame, or a socket's name. */
  tip: z
    .union([
      vector3("A point in the end bone's own frame."),
      name("A socket of the rig (its *.rig.json's sockets) on the end bone."),
    ])
    .optional()
    .describe(
      "The tip that reaches the target: a point in the end bone's frame, [x, y, z], or the name of a rig socket on it (default the end's origin)."
    ),
  /** The most iterations a frame. */
  iterations: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('The most iterations a frame, 1-100 (default 10).'),
  /** Done this near the target. */
  tolerance: z
    .number()
    .nonnegative()
    .optional()
    .describe('Done when the tip is this near the target, metres (default 0.001).'),
  /** The largest turn a joint takes in one step, degrees. */
  maxStep: z
    .number()
    .min(0)
    .max(180)
    .optional()
    .describe(
      "The largest turn a joint takes in one step, degrees (default 0: any): CCD's damping."
    ),
} satisfies Record<keyof AnimChainIkDef, z.ZodType>;

// p402 Phase 3
/** A `LIMB_CLAMP`'s margin, metres */
const limbMargin = (description: string) =>
  z.number().nonnegative().optional().describe(description);

const LIMB_CLAMP_SHAPE = {
  type: z.literal('LIMB_CLAMP'),
  /** How much of it applies. */
  weight: modifierWeight,
  /** The seconds its applied weight takes to follow its value. */
  weightBlendTime: modifierWeightBlendTime,
  /** The layer whose AnimStates `states` names. */
  layer: name(
    "The layer whose AnimStates states names and whose applied weight it's scaled by (default the base)."
  ).optional(),
  /** The AnimStates it applies in. */
  states: z
    .array(name("An AnimState of the modifier's layer."))
    .optional()
    .describe(
      "The AnimStates of its layer it applies in: its weight × their share of the layer's blend, so it fades with them (default every AnimState)."
    ),
  /** The ends it keeps over the floor. */
  bones: z
    .array(z.enum(['HEAD', 'LEFT_HAND', 'RIGHT_HAND', 'LEFT_FOOT', 'RIGHT_FOOT']))
    .optional()
    .describe('The ends it keeps over the floor, by role (default all five).'),
  /** The height kept between the floor and an end. */
  margin: z
    .union([
      z.number().nonnegative(),
      z.strictObject({
        /** From the head bone's origin, the skull's base. */
        head: limbMargin("The head's, from its bone's origin, the skull's base (default 0.1)."),
        /** From the wrist. */
        hands: limbMargin("The hands', from the wrist (default 0.04)."),
        /** Over the feet's rest heights. */
        feet: limbMargin("The feet's, over their rest heights (default 0)."),
      }),
    ])
    .optional()
    .describe(
      'The height kept between the floor and an end, metres in the world: one for all, or { head, hands, feet } (default 0.1, 0.04, 0).'
    ),
  /** The floor under the ends: the floor ray's plane, or each end's own ray. */
  floor: z
    .enum(['RAY', 'CASTS'])
    .optional()
    .describe(
      "The floor under the ends: 'RAY' the plane the character's floor ray sees (the default), 'CASTS' each end's own ray straight down."
    ),
  /** How far over each end its ray starts. */
  castUp: z
    .number()
    .positive()
    .optional()
    .describe(
      "With floor 'CASTS': how far over each end (metres in the world) its ray starts, the deepest an end may be through the floor and still find it (default 0.5)."
    ),
  /** How far under each end its ray reaches. */
  castDown: z
    .number()
    .positive()
    .optional()
    .describe(
      "With floor 'CASTS': how far under each end (metres in the world) its ray reaches; an end higher over any floor isn't clamped (default 1)."
    ),
} satisfies Record<keyof AnimLimbClampDef, z.ZodType>;

// p403 Phase 1
/** A `LOOK_AT`'s share of the turn */
const lookShare = (description: string) =>
  z.number().min(0).max(1).optional().describe(description);

const LOOK_AT_SHAPE = {
  type: z.literal('LOOK_AT'),
  /** How much of it applies. */
  weight: modifierWeight,
  /** The seconds its applied weight takes to follow its value. */
  weightBlendTime: modifierWeightBlendTime,
  /** The layer whose applied weight it's scaled by. */
  layer: ikLayer,
  /** The target it looks at. */
  target: name("The target it looks at: one of the graph's targets (its position)."),
  /** Each spine bone's and the neck's share of the turn. */
  shares: z
    .strictObject({
      /** Each spine bone's share. */
      spine: lookShare("Each spine bone's share of the turn, 0-1 (default 0.1)."),
      /** The neck's share. */
      neck: lookShare("The neck's share of the turn, 0-1 (default 0.25)."),
    })
    .optional()
    .describe(
      "Each bone's share of the turn: { spine, neck } (default 0.1 each spine bone, 0.25 the neck); the head takes the rest."
    ),
  /** A layer whose applied weight keeps the chest. */
  keepChest: name(
    "A layer (an aim's) whose applied weight keeps the chest where it is: the spine's shares × (1 − its weight), the neck and head taking the rest (default none)."
  ).optional(),
  /** The widest the look turns from the visual's forward, degrees. */
  maxAngle: z
    .number()
    .positive()
    .max(180)
    .optional()
    .describe("The widest the look turns from the visual's forward, degrees (default 100)."),
  /** A target past maxAngle: held at the edge or let go. */
  behind: z
    .enum(['HOLD', 'RELEASE'])
    .optional()
    .describe(
      "A target past maxAngle: 'HOLD' looks at the edge toward it, 'RELEASE' eases the look out (the default)."
    ),
  /** The seconds its weight eases over. */
  blendTime: z
    .number()
    .nonnegative()
    .optional()
    .describe(
      'The seconds its weight takes to ease from 0 to 1 or back, as its target is set or cleared (default 0.3).'
    ),
  /** The fastest the look's direction turns. */
  turnRate: z
    .number()
    .positive()
    .optional()
    .describe("The fastest the look's direction turns, degrees a second (default 360)."),
  /** Whether the eyes take the rest of the turn. */
  eyes: z
    .boolean()
    .optional()
    .describe(
      'Whether the eyes (LEFT_EYE, RIGHT_EYE) take the rest of the turn when the rig maps them (default true).'
    ),
} satisfies Record<keyof AnimLookAtDef, z.ZodType>;

// p403 Phase 2
const AIM_IK_SHAPE = {
  type: z.literal('AIM_IK'),
  /** How much of the correction applies. */
  weight: modifierWeight,
  /** The seconds its applied weight takes to follow its value. */
  weightBlendTime: modifierWeightBlendTime,
  /** The layer whose applied weight it's scaled by. */
  layer: name(
    "The layer whose applied weight it's scaled by (default the base): the aim layer's, so it eases with the aim."
  ).optional(),
  /** The aim point. */
  target: name("The aim point: one of the graph's targets (its position)."),
  /** The barrel: a TRANSFORM target set to the held item. */
  barrel: name(
    "The barrel: one of the graph's TRANSFORM targets, set to the held item (its position the muzzle, its +z the barrel)."
  ),
  /** The largest correction, degrees. */
  maxCorrection: z
    .number()
    .positive()
    .max(180)
    .optional()
    .describe('The largest correction, degrees, 0-180 (default 10).'),
} satisfies Record<keyof AnimAimIkDef, z.ZodType>;

// p404 Phase 4
const HAND_WALL_SHAPE = {
  /** The farthest the hand's place may be from the shoulder, a share of the arm's length. */
  reach: z
    .number()
    .gt(0)
    .max(1)
    .optional()
    .describe(
      "The farthest the hand's place may be from the shoulder, a share of the arm's length, over 0 up to 1 (default 0.9; its rays reach it)."
    ),
  /** The nearest, a share of the arm's length under reach. */
  minReach: z
    .number()
    .min(0)
    .lt(1)
    .optional()
    .describe(
      "The nearest, a share of the arm's length under reach: nearer, the body is against the wall and the hand stays off (default 0.35)."
    ),
  /** How far under the shoulder's height the hand goes, metres. */
  drop: z
    .number()
    .optional()
    .describe("How far under the shoulder's height the hand goes, metres (default 0.1)."),
  /** How far along the wall from the shoulder's foot on it, metres. */
  along: z
    .number()
    .optional()
    .describe(
      "How far along the wall from the shoulder's foot on it, toward the visual's forward and the hand's side, metres (default 0.1)."
    ),
  /** The fingers' turn from the wall's up toward along's way, degrees. */
  fingers: z
    .number()
    .min(-90)
    .max(90)
    .optional()
    .describe("The fingers' turn from the wall's up toward along's way, degrees (default 30)."),
  /** The most the wall's normal may be from the ray back to the shoulder, degrees. */
  maxAngle: z
    .number()
    .gt(0)
    .max(90)
    .optional()
    .describe(
      "The most the wall's normal may be from the ray back to the shoulder, degrees, over 0 up to 90 (default 60): a wall grazed isn't leaned on."
    ),
  /** The wall's plane's ease, its half-life in seconds. */
  halfLife: seconds(
    "The wall's plane's ease, its half-life in seconds (default 0.08; 0: at once)."
  ).optional(),
  /** How far behind the shoulder the rays start, metres. */
  castBack: z
    .number()
    .min(0)
    .optional()
    .describe('How far behind the shoulder the rays start, metres (default 0.1).'),
} satisfies Record<keyof AnimHandWallDef, z.ZodType>;

// p404 Phase 1
const HAND_IK_SHAPE = {
  type: z.literal('HAND_IK'),
  /** How much of it applies. */
  weight: modifierWeight,
  /** The seconds its applied weight (its weight × its states' and curve's share) takes to follow
   * its value. */
  weightBlendTime: seconds(
    "The seconds its applied weight takes to go from 0 to 1 or back when its value changes, eased linearly (default 0: at once); the value is its weight × its states' and curve's share, so a switch in or out of its AnimStates eases too."
  ).optional(),
  /** The layer whose applied weight it's scaled by and whose AnimStates and clips it reads. */
  layer: name(
    "The layer whose applied weight it's scaled by and whose AnimStates (states) and clips' curves (curve) it reads (default the base)."
  ).optional(),
  /** The arm. */
  side: z
    .enum(['LEFT', 'RIGHT'])
    .describe("The arm: the side's UPPER_ARM, LOWER_ARM and HAND roles."),
  /** Where the hand (or its tip) goes. */
  target: name(
    "Where the hand (or its tip) goes: one of the graph's targets, a TRANSFORM one unless matchRotation is false. Exactly one of it and wall."
  ).optional(),
  /** A wall its casts find, in the target's place. */
  wall: z
    .strictObject(HAND_WALL_SHAPE)
    .optional()
    .describe(
      "A wall its casts find, in the target's place: three level rays from the shoulder (forward, 45° out, out to the hand's side), the hand (its tip, a palm socket: +z out of the palm, +y the fingers) flat on the nearest wall in reach, eased on and off by weightBlendTime. Exactly one of it and target."
    ),
  /** A socket of the rig on the hand that lands on the target. */
  tip: name(
    "A socket of the rig (its *.rig.json's sockets) on the hand: the hand placed so it lands on the target (default the hand bone's origin and frame)."
  ).optional(),
  /** The side the elbow points to. */
  pole: twoBonePole(
    'The side the elbow points to: { direction } or { target } (default: the side the pose bends it to).'
  ),
  /** Whether the hand takes the target's rotation. */
  matchRotation: z
    .boolean()
    .optional()
    .describe(
      "Whether the hand takes the target's rotation (default true; false: it keeps its own, and the target may be a POINT)."
    ),
  /** The share of the arm's length its reach eases over. */
  softReach,
  /** The AnimStates it applies in. */
  states: z
    .array(name("An AnimState of the modifier's layer."))
    .optional()
    .describe(
      "The AnimStates of its layer it applies in: its weight × their share of the layer's blend, so it fades with them (default every AnimState)."
    ),
  /** A name of its layer's clips' ik curves. */
  curve: name(
    "A name of its layer's clips' ik curves (their clip sets'): its weight × their value at the clips' times, so it follows the clip (a clip without one counts 0; default none)."
  ).optional(),
} satisfies Record<keyof AnimHandIkDef, z.ZodType>;

// p405 Phase 1
/** A spring chain's value: a number, a numeric Fact's or Var's name, or an expression */
const springValue = (description: string) =>
  z
    .union([z.number(), z.string().min(1)])
    .optional()
    .describe(description);

const SPRING_COLLIDER_SHAPE = {
  /** The bone it's on. */
  bone: ikBone(
    "The bone it's on (a sphere's centre, a capsule's first end, at its origin + offset)"
  ),
  /** A capsule's second end. */
  end: ikBone("A capsule's second end, its bone's origin (default none: a sphere)").optional(),
  /** Its radius, metres. */
  radius: z.number().positive().describe('Its radius, metres in the world.'),
  /** Its centre from the bone's origin. */
  offset: vector3(
    "Its centre (a capsule's first end) from the bone's origin, in its own frame, in the rig's units (default [0, 0, 0])."
  ).optional(),
} satisfies Record<keyof AnimSpringColliderDef, z.ZodType>;

const SPRING_CHAIN_SHAPE = {
  type: z.literal('SPRING_CHAIN'),
  /** How much of it applies. */
  weight: modifierWeight,
  /** The seconds its applied weight takes to follow its value. */
  weightBlendTime: modifierWeightBlendTime,
  /** The layer whose applied weight it's scaled by. */
  layer: ikLayer,
  /** The chain's top bone. */
  from: ikBone("The chain's top bone (its origin stays on the pose; it and the bones below swing)"),
  /** The chain's end. */
  to: ikBone("The chain's end, from or below it"),
  /** The chain's last point: a point in the end's frame, or a socket's name. */
  tip: z
    .union([
      vector3("A point in the end bone's own frame."),
      name("A socket of the rig (its *.rig.json's sockets) on the end bone."),
    ])
    .optional()
    .describe(
      "The chain's last point: a point in the end bone's frame, [x, y, z], or the name of a rig socket on it (default the end's first child's origin, else its own segment continued)."
    ),
  /** How much the chain keeps the clip's shape. */
  stiffness: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe(
      "How much the chain keeps the clip's shape, 0-1: each point pulled toward where the clip has it from the point before it by this share a 1/60 s step, a spring that also damps its motion against the point before it (default 0.1: about 2.2 Hz on a 1.25 m chain; 0 hangs, 1 at 60 steps a second is the clip). The swing is the same at any rate."
    ),
  /** The share of the velocity lost a 1/60 s step. */
  damping: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe("The share of the points' velocity lost a 1/60 s step, 0-1 (default 0.1)."),
  /** The gravity, × the app's. */
  gravity: z
    .number()
    .optional()
    .describe("The gravity on its points, × the app's (AppConfig.physics.gravity; default 1)."),
  /** The wind's push, m/s². */
  wind: z
    .strictObject({
      /** Along the world's x. */
      x: springValue('Along x: a number, a numeric Fact or Var, or an expression (default 0).'),
      /** Along the world's y. */
      y: springValue('Along y: a number, a numeric Fact or Var, or an expression (default 0).'),
      /** Along the world's z. */
      z: springValue('Along z: a number, a numeric Fact or Var, or an expression (default 0).'),
    } satisfies Record<keyof NonNullable<AnimSpringChainDef['wind']>, z.ZodType>)
    .optional()
    .describe("The wind's push on its points, m/s² in the world, read each frame (default none)."),
  /** The chain's thickness against its colliders. */
  radius: z
    .number()
    .nonnegative()
    .optional()
    .describe("The chain's thickness against its colliders, metres in the world (default 0)."),
  /** The spheres and capsules it's kept out of. */
  colliders: z
    .array(
      z
        .strictObject(SPRING_COLLIDER_SHAPE)
        .describe('A sphere on a bone, or with end a capsule between two bones.')
    )
    .optional()
    .describe('The spheres and capsules on the rig its points are kept out of (default none).'),
  /** The steps a second. */
  rate: z
    .number()
    .min(10)
    .max(240)
    .optional()
    .describe(
      'The steps a second, 10-240 (default 60): the same steps at any frame rate, and about the same swing at any rate (fewer cost less).'
    ),
} satisfies Record<keyof AnimSpringChainDef, z.ZodType>;

// p405 Phase 2
const JIGGLE_SHAPE = {
  type: z.literal('JIGGLE'),
  /** How much of it applies. */
  weight: modifierWeight,
  /** The seconds its applied weight takes to follow its value. */
  weightBlendTime: modifierWeightBlendTime,
  /** The layer whose applied weight it's scaled by. */
  layer: ikLayer,
  /** The bone that jiggles. */
  bone: ikBone('The bone that jiggles (everything under it follows)'),
  /** The point whose lag turns it: a point in the bone's frame, or a socket's name. */
  tip: z
    .union([
      vector3("A point in the bone's own frame."),
      name("A socket of the rig (its *.rig.json's sockets) on the bone."),
    ])
    .optional()
    .describe(
      "The point whose lag turns it: a point in the bone's frame, [x, y, z], or the name of a rig socket on it (default its first child's origin, else its own segment continued)."
    ),
  /** How stiff its spring is. */
  stiffness: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe(
      "How stiff its spring is, 0-1: its points' acceleration toward their places in the pose, as a share of their distance a 1/60 s step² (default 0.1: a swing of about 3 Hz; about 9.5 × √stiffness Hz)."
    ),
  /** The share of the velocity lost a 1/60 s step. */
  damping: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe(
      "The share of its points' velocity lost a 1/60 s step, 0-1 (default 0.1: a swing gone in under a second)."
    ),
  /** How far its origin may move from the pose's, metres. */
  maxOffset: z
    .number()
    .nonnegative()
    .optional()
    .describe(
      "How far its origin may move from the pose's, metres in the world (default 0: it only turns)."
    ),
  /** How far it may turn from the pose's direction, degrees. */
  maxAngle: z
    .number()
    .positive()
    .max(180)
    .optional()
    .describe(
      "How far it may turn from the pose's direction, degrees, over 0 to 180 (default 45)."
    ),
  /** The steps a second. */
  rate: z
    .number()
    .min(10)
    .max(240)
    .optional()
    .describe('The steps a second, 10-240 (default 60): the same steps at any frame rate.'),
} satisfies Record<keyof AnimJiggleDef, z.ZodType>;

/** An IK target a graph declares (`AnimTargetDef`) */
const AnimTargetSchema = z
  .strictObject({
    /** A point, or a point and a rotation. */
    type: z
      .enum(['POINT', 'TRANSFORM'])
      .describe(
        'POINT: a position; TRANSFORM: a position and a rotation (matchRotation reads it).'
      ),
  } satisfies Record<keyof AnimTargetDef, z.ZodType>)
  .describe('An IK target: the game sets it on an instance (setAnimationTarget).');

/** A pose modifier (`AnimModifierDef`) */
const AnimModifierSchema = z
  .discriminatedUnion('type', [
    z
      .strictObject(STRIDE_WARP_SHAPE)
      .describe(
        "STRIDE_WARP: the legs' stride scaled by what the speed match's clamp left over, the pelvis lowered to keep the feet down (roles HIPS and each side's UPPER_LEG, LOWER_LEG, FOOT)."
      ),
    z
      .strictObject(ORIENTATION_WARP_SHAPE)
      .describe(
        'ORIENTATION_WARP: the hips and legs turned toward the move from the direction the clips travel, the spine turned back so the chest keeps the facing (roles HIPS, SPINE_1, and SPINE_2 and SPINE_3 when mapped).'
      ),
    z
      .strictObject(FOOT_LOCK_SHAPE)
      .describe(
        "FOOT_LOCK: a foot its clips have down (their clip sets' contacts) held where it went down in the world, the leg bent to reach it, released when the clips lift it or the pose's foot gets past maxDistance (roles HIPS and each side's UPPER_LEG, LOWER_LEG, FOOT)."
      ),
    z
      .strictObject(FOOT_IK_SHAPE)
      .describe(
        "FOOT_IK: the feet on the floor the character's floor ray sees (or with floor 'CASTS' each foot's own rays), at their height over the visual's ground in the pose and never under their rest height, the pelvis lowered as a leg needs, each planted foot turned to the floor's normal (roles HIPS, each side's UPPER_LEG, LOWER_LEG, FOOT, and TOES when mapped)."
      ),
    z
      .strictObject(AIM_YAW_SHAPE)
      .describe(
        "AIM_YAW: the chest turned about the vertical toward the aim (its yaw less the drift, up to maxAngle, × its layer's applied weight), the spine taking it in even shares, the hips and legs not at all (roles SPINE_1, and SPINE_2 and SPINE_3 when mapped)."
      ),
    z
      .strictObject(TWO_BONE_IK_SHAPE)
      .describe(
        "TWO_BONE_IK: a limb of three bones (root, mid, end: roles or bone names) bent analytically so its end reaches a target, its middle joint toward the pole, its end matching the target's rotation or keeping its own."
      ),
    z
      .strictObject(CHAIN_IK_SHAPE)
      .describe(
        "CHAIN_IK: a line of bones (from down to to: roles or bone names) turned by FABRIK or CCD so its tip reaches a target, each joint within the rig's limits."
      ),
    z
      .strictObject(LIMB_CLAMP_SHAPE)
      .describe(
        "LIMB_CLAMP: the head, the hands and the feet kept a margin over the floor (the character's floor ray's, or with floor CASTS a ray of its own per end), a hand or foot lifted by a two-bone solve on its limb, the head by turning the neck, in the AnimStates it names (roles NECK, HEAD, each side's UPPER_ARM, LOWER_ARM, HAND, UPPER_LEG, LOWER_LEG, FOOT and TOES, each limb when mapped)."
      ),
    z
      .strictObject(LOOK_AT_SHAPE)
      .describe(
        'LOOK_AT: the spine, the neck and the head turned toward a target, each by its share and within its joint limit, the head upright, the eyes taking the rest; eased in and out as the target is set and cleared, held or let go past maxAngle (roles HEAD, and SPINE_1-SPINE_3, NECK, LEFT_EYE, RIGHT_EYE when mapped).'
      ),
    z
      .strictObject(AIM_IK_SHAPE)
      .describe(
        "AIM_IK: a held item's barrel (a TRANSFORM target set to the item) put on the aim point after AIM_YAW and the aim poses, the spine turned by what's left in even shares, the yaw and the pitch, at most maxCorrection (roles SPINE_1, and SPINE_2 and SPINE_3 when mapped)."
      ),
    z
      .strictObject(HAND_IK_SHAPE)
      .refine((hand) => (hand.target === undefined) !== (hand.wall === undefined), {
        message: 'A hand reaches for a target or a wall: exactly one of the two.',
      })
      .describe(
        "HAND_IK: an arm's hand (or a socket on it, tip) put on a TRANSFORM target by a two-bone solve, taking its rotation, the elbow toward the pole or as the pose bends it, or flat on a wall its casts find (wall); weighted by its states' share of its layer's blend and its clips' ik curves named curve (roles the side's UPPER_ARM, LOWER_ARM, HAND)."
      ),
    z
      .strictObject(SPRING_CHAIN_SHAPE)
      .describe(
        "SPRING_CHAIN: a line of bones (from down to to: roles or bone names) simulated as a verlet chain in the world at a fixed rate, swinging under gravity, the wind and the body's motion, damped, kept out of its colliders and pulled back toward the clip's shape by stiffness; each bone turned toward its next point within the rig's limits."
      ),
    z
      .strictObject(JIGGLE_SHAPE)
      .describe(
        "JIGGLE: one bone (a role or a bone name) on a damped spring from its pose, its origin and tip lagging the pose's motion in the world at a fixed rate and pulled back by stiffness, within maxOffset and maxAngle of the pose; the bone moved and turned onto them, its twist kept."
      ),
  ])
  .describe("A pose modifier, run on the layers' pose before the bones are written.");

const GRAPH_SHAPE = {
  /** The Facts by name. */
  facts: z.record(z.string(), AnimFactSchema).describe('The Facts by name: what the game gives.'),
  /** The Vars by name. */
  vars: z
    .record(z.string(), AnimVarSchema)
    .optional()
    .describe("The Vars by name: the graph's own values."),
  /** The Bone masks by name. */
  masks: z
    .record(z.string(), z.array(BoneMaskEntrySchema))
    .optional()
    .describe('The Bone masks by name: a weight per bone, by role or bone name.'),
  /** The sync groups by name. */
  syncGroups: z
    .record(
      z.string(),
      z.strictObject({
        /** The markers' names in their order in a cycle. */
        markers: z
          .array(z.string().min(1))
          .min(1)
          .describe("The markers' names in their order in a cycle; the first starts a cycle."),
      })
    )
    .optional()
    .describe("The sync groups by name: the markers their clips share (['footL', 'footR'])."),
  /** The Body layers, the base first. */
  layers: z
    .array(z.strictObject(LAYER_SHAPE))
    .min(1)
    .describe('The Body layers, the base first (every bone, OVERRIDE).'),
  /** The pose modifiers, in the order they run. */
  modifiers: z
    .array(AnimModifierSchema)
    .optional()
    .describe(
      "The pose modifiers, in the order they run on the layers' pose (bones by role; the IK modifiers' by role or bone name)."
    ),
  /** The IK targets by name. */
  targets: z
    .record(z.string().min(1), AnimTargetSchema)
    .optional()
    .describe('The IK targets by name, which the game sets and the IK modifiers reach for.'),
  /** The drift's settings. */
  drift: z
    .strictObject({
      /** Degrees a second a BODY AnimState's drift eases back at. */
      yawRate: z
        .number()
        .positive()
        .optional()
        .describe("Degrees a second a BODY AnimState's drift eases back at (default 180)."),
      /** The most a HOLD AnimState lets the visual lag the body, degrees. */
      maxYaw: z
        .number()
        .min(0)
        .max(180)
        .optional()
        .describe(
          'The most a HOLD AnimState lets the visual lag the body, degrees (default 120; 180 lets it lag any angle, the drift wrapping at ±180°).'
        ),
      /** The seconds the visual's height takes to go half the way to its target. */
      heightHalfLife: z
        .number()
        .positive()
        .optional()
        .describe(
          "The seconds the visual's height takes to go half the way to its target (a step's edge, a switch between BODY and GROUND; default 0.05)."
        ),
      /** How far the floor may be under the capsule for a GROUND AnimState to stand on it, m. */
      groundReach: z
        .number()
        .nonnegative()
        .optional()
        .describe(
          "How far the floor may be under the capsule's bottom, metres, for a GROUND AnimState to stand the visual on it (default 0.8: a hop, not a fall)."
        ),
      /** The floor a GROUND AnimState stands the visual on. */
      ground: z
        .enum(['RAY', 'FEET'])
        .optional()
        .describe(
          "The floor a GROUND AnimState stands the visual on: RAY the plane the character's floor ray sees under it (the default), FEET the lower of its feet's floors from a FOOT_IK with floor CASTS (on stairs, the lower step), the ray's while neither foot has one."
        ),
      /** How a LEAN AnimState leans the visual into its turn. */
      lean: z
        .strictObject({
          /** Degrees of lean at `acceleration`. */
          angle: z
            .number()
            .positive()
            .max(45)
            .optional()
            .describe('Degrees of lean at acceleration (default 7).'),
          /** The sideways acceleration that leans the visual `angle`, m/s². */
          acceleration: z
            .number()
            .positive()
            .optional()
            .describe(
              'The sideways acceleration that leans the visual angle, m/s²: the ground velocity’s turn rate (rad/s) × the ground speed (m/s) (default 7: a jog at 5.4 m/s round a 4 m circle).'
            ),
          /** The most it leans, degrees. */
          maxAngle: z
            .number()
            .positive()
            .max(45)
            .optional()
            .describe(
              'The most it leans, degrees (default 12): a faster body leans more for the same turn, up to it.'
            ),
          /** The seconds the lean takes to go half the way to its target. */
          halfLife: z
            .number()
            .nonnegative()
            .optional()
            .describe(
              'The seconds the lean takes to go half the way to its target (default 0.15; 0 at once).'
            ),
        } satisfies Record<keyof AnimLeanDef, z.ZodType>)
        .optional()
        .describe(
          'How a LEAN AnimState leans the visual into its turn: angle at a sideways acceleration (its path’s turn rate × its speed) of acceleration, in proportion, at most maxAngle, eased with halfLife.'
        ),
    } satisfies Record<keyof AnimDriftDef, z.ZodType>)
    .optional()
    .describe(
      "The drift's settings: how the visual's yaw eases back to the body's, how far it may lag, the visual's height and its lean."
    ),
} satisfies Record<keyof AnimGraphDef, z.ZodType>;

/**
 * The animation graph asset (`*.animGraph.json`): an `AnimGraphDef` (its Facts and Vars, Bone
 * masks, sync groups and Body layers) as data. A character's `animation` or a scene's
 * `animGraphs` names it by id.
 */
export const AnimGraphAssetSchema = z
  .strictObject({
    /** The JSON Schema an editor validates the file with. */
    $schema: JsonSchemaRefSchema.optional(),
    /** The graph's id: default the file name without `.animGraph.json`. */
    id: z
      .string()
      .min(1)
      .optional()
      .describe("The graph's id: default the file name without .animGraph.json."),
    /** A display name. */
    name: z.string().optional().describe('A display name (the debug tools show it).'),
    /** What it's for. */
    description: z.string().optional().describe("What it's for."),
    ...GRAPH_SHAPE,
    /** Where the animation editor's machine view draws each layer's AnimStates (editor-only: a
     * production build leaves it out). */
    __layout: z
      .record(
        z.string(),
        z
          .record(z.string(), z.tuple([z.number(), z.number()]))
          .describe("An AnimState's place by its name ('*' the any-state node): [x, y], px.")
      )
      .optional()
      .describe(
        "The animation editor's machine view: each layer's AnimStates' places by layer name (editor-only, left out of a production build)."
      ),
    /** Set by the gatherer: the file it came from. */
    __sourcePath: SourcePathSchema.optional(),
  })
  .describe(
    'An animation graph: its Facts and Vars, Bone masks, sync groups and Body layers, each a machine of AnimStates and its Transition table.'
  );

/** An animation graph asset JSON ({@link AnimGraphAssetSchema}). */
export type AnimGraphAsset = z.infer<typeof AnimGraphAssetSchema>;

// The clip unions are flat (no union in a union): the gather shows the issues of the one branch
// whose keys an object has, which a nested union would hide behind its own "Invalid input"

/** A clip by its name in the set's import (else the instance's) */
const ClipNameSchema = z
  .string()
  .min(1)
  .describe("A clip's name in the set's importId (else the instance's own import).");

/** A clip of a named import */
const ClipOfImportSchema = z
  .strictObject({
    /** The import the clip is in. */
    importId: name('The import the clip is in.'),
    /** The clip's name. */
    name: name("The clip's name."),
  })
  .describe('A clip of a named import: { importId, name }.');

/** A clip and its metadata: `{ clip, markers?, notifies?, speed? }` */
const ClipWithMetadataSchema = z
  .strictObject({
    /** Which clip it is. */
    clip: z
      .union([ClipNameSchema, ClipOfImportSchema])
      .describe("The clip: its name in the set's importId, or { importId, name }."),
    /** Its sync markers. */
    markers: z
      .array(
        z.strictObject({
          /** Its name, one of a sync group's markers. */
          name: name("Its name, one of a sync group's markers."),
          /** Seconds from the clip's start. */
          time: seconds("Seconds from the clip's start."),
        })
      )
      .optional()
      .describe("Its sync markers (a foot down): the clip's, whichever set names them."),
    /** Its notifies. */
    notifies: z
      .array(
        z.strictObject({
          /** The listener's `notify`. */
          name: name("What it's called: onAnimationNotify's notify."),
          /** Seconds from the clip's start. */
          time: seconds("Seconds from the clip's start."),
          /** The clip's weight it needs to be told (default 0). */
          minWeight: z
            .number()
            .min(0)
            .max(1)
            .optional()
            .describe("The clip's weight it needs to be told (default 0: any weight over 0)."),
          /** The bone it happens at: a bone name, or a role on a graph with a role map. */
          bone: z
            .string()
            .min(1)
            .optional()
            .describe(
              "The bone it happens at (a foot): a bone name, or a role (LEFT_FOOT) on a graph's instance with a role map; the event's boneIndex."
            ),
        })
      )
      .optional()
      .describe("Its notifies: the clip's, whichever set names them."),
    /** Its speed for a speed match, over its root motion's. */
    speed: z
      .number()
      .positive()
      .optional()
      .describe(
        "Its speed in m/s for an AnimState's match, over its root motion's (the feet's speed where the root's isn't): the clip's, whichever set names it."
      ),
    /** Its feet's contacts with the ground. */
    contacts: z
      .array(
        z.strictObject({
          /** The foot: a bone name, or a role. */
          foot: name(
            "The foot: a bone name, or a role (LEFT_FOOT) on a graph's instance with a role map."
          ),
          /** Seconds from the clip's start it's down at. */
          start: seconds("Seconds from the clip's start it's down at."),
          /** Seconds from the clip's start it lifts at. */
          end: seconds(
            "Seconds from the clip's start it lifts at; a looping clip's may be before start (across the loop's end)."
          ),
        })
      )
      .optional()
      .describe(
        "Its feet's contacts with the ground, which a FOOT_LOCK holds the feet over: the clip's, whichever set names them."
      ),
    /** Its hand IK curves. */
    ik: z
      .array(
        z
          .strictObject({
            /** Its name, a `HAND_IK`'s `curve`. */
            name: name("Its name, a HAND_IK's curve."),
            /** Seconds from the clip's start it starts rising at. */
            from: seconds("Seconds from the clip's start it starts rising at."),
            /** Seconds from the clip's start it's 1 at. */
            peak: seconds("Seconds from the clip's start it's 1 at, from or after it."),
            /** Seconds from the clip's start it's back at 0 at. */
            to: seconds("Seconds from the clip's start it's back at 0 at, peak or after it."),
          } satisfies Record<keyof ClipIkCurve, z.ZodType>)
          .refine(({ from, peak, to }) => from <= peak && peak <= to, {
            message: 'a curve rises from from to peak and falls to to: from ≤ peak ≤ to',
          })
      )
      .optional()
      .describe(
        "Its hand IK curves, which a HAND_IK naming one in curve takes its weight from: 0 before from, up to 1 at peak, back to 0 at to (a clip's curves of one name add, up to 1). The clip's, whichever set names them."
      ),
  })
  .describe('A clip with its sync markers, notifies, speed, contacts and hand IK curves.');

/** A clip as a variant takes it (`ClipDef`) */
const ClipDefSchema = z
  .union([ClipNameSchema, ClipOfImportSchema, ClipWithMetadataSchema])
  .describe('A clip: its name, { importId, name }, or { clip, markers, notifies, speed }.');

/** A slot: a clip, or variants (`ClipSlotDef`) */
const ClipSlotSchema = z
  .union([
    ClipNameSchema,
    ClipOfImportSchema,
    ClipWithMetadataSchema,
    z.strictObject({
      /** The clips, one drawn each time an AnimState playing the slot starts. */
      variants: z
        .array(
          z.strictObject({
            /** The variant's clip, with its metadata. */
            clip: ClipDefSchema,
            /** Its weight among the variants (default 1). */
            weight: z
              .number()
              .positive()
              .optional()
              .describe('Its weight among the variants (default 1).'),
          })
        )
        .min(1)
        .describe(
          'The clips, one drawn each time an AnimState playing the slot starts (from the seeded stream anim:<id>).'
        ),
    }),
  ])
  .describe(
    'A clip (its name, { importId, name }, or { clip, markers, notifies }), or { variants }.'
  );

const CLIP_SET_SHAPE = {
  /** The import its bare clip names are in. */
  importId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "The import its clips named by a bare name are in (a clip library); without it, the instance's own."
    ),
  /** The clips by slot name. */
  clips: z.record(z.string(), ClipSlotSchema).describe('The clips by slot name.'),
} satisfies Record<keyof ClipSetDef, z.ZodType>;

/**
 * The clip set asset (`*.clipSet.json`): a `ClipSetDef` (clips by slot, with their sync markers,
 * notifies and variants) as data. A character's `animation` or a scene's `clipSets` names it by
 * id.
 */
export const ClipSetAssetSchema = z
  .strictObject({
    /** The JSON Schema an editor validates the file with. */
    $schema: JsonSchemaRefSchema.optional(),
    /** The set's id: default the file name without `.clipSet.json`. */
    id: z
      .string()
      .min(1)
      .optional()
      .describe("The set's id: default the file name without .clipSet.json."),
    /** A display name. */
    name: z.string().optional().describe('A display name (the debug tools show it).'),
    /** What it's for. */
    description: z.string().optional().describe("What it's for."),
    ...CLIP_SET_SHAPE,
    /** Set by the gatherer: the file it came from. */
    __sourcePath: SourcePathSchema.optional(),
  })
  .describe(
    "A clip set: clips by slot name, filling an animation graph's slots, with their sync markers, notifies and variants."
  );

/** A clip set asset JSON ({@link ClipSetAssetSchema}). */
export type ClipSetAsset = z.infer<typeof ClipSetAssetSchema>;

/** An `{ x, y, z }` of a socket's offset */
const socketVector = (description: string) =>
  z
    .strictObject({
      /** The x component. */
      x: z.number().describe('The x component.'),
      /** The y component. */
      y: z.number().describe('The y component.'),
      /** The z component. */
      z: z.number().describe('The z component.'),
    })
    .describe(description);

// p386 U11
/** A rig's named socket: its bone by role or name, and where on it. */
const RigSocketSchema = z
  .strictObject({
    /** The bone by humanoid role (the rig's `roles`). */
    role: z.enum(BONE_ROLES).optional().describe("The bone by humanoid role (the rig's roles)."),
    /** The bone by its name in the file, over `role`. */
    bone: z.string().min(1).optional().describe('The bone by its name in the file, over role.'),
    /** The move in the bone's space, metres. */
    position: socketVector("The move in the bone's space, metres.").optional(),
    /** The turn after the move, Euler angles in degrees (XYZ). */
    rotation: socketVector('The turn after the move, Euler angles in degrees (XYZ).').optional(),
    /** A uniform scale. Default 1. */
    scale: z.number().positive().optional().describe('A uniform scale. Default 1.'),
  } satisfies Record<keyof RigSocketDef, z.ZodType>)
  .refine((socket) => socket.role !== undefined || socket.bone !== undefined, {
    message: 'A socket names its bone: give role or bone.',
  })
  .describe(
    "A named socket: its bone by role or name, and where on it (an item's place on the rig)."
  );

/** A swing's half-angle, degrees */
const swingAngle = z.number().min(0).max(180);

/** A twist's or a hinge's end, degrees */
const turnAngle = z.number().min(-180).max(180);

// p401 Phase 2, p400 D4
/** A joint's limit: a swing-twist joint, a hinge or (empty) a free one; degrees in the bone's rest
 * frame. */
const RigJointLimitSchema = z
  .strictObject({
    /** The largest swing: one half-angle, or about the bone's x and about its z. */
    swing: z
      .union([swingAngle, z.tuple([swingAngle, swingAngle])])
      .optional()
      .describe(
        "The largest swing of the bone's length from its rest direction, degrees 0-180: one half-angle (a cone), or [about the bone's x, about its z] (an ellipse). Default any; not with hinge."
      ),
    /** The twist's or the hinge's range, [min, max]. */
    twist: z
      .tuple([turnAngle, turnAngle])
      .refine(([min, max]) => min <= max, { message: 'The range is [min, max]: min ≤ max.' })
      .optional()
      .describe(
        "The twist's range about the bone's length, or with hinge the hinge's: [min, max], degrees -180 to 180. Default any."
      ),
    /** A hinge's axis in the bone's own frame. */
    hinge: z
      .enum(['X', 'Y', 'Z'])
      .optional()
      .describe(
        "A hinge: the axis of the bone's own frame it turns about (a right-hand turn), within twist, and no other."
      ),
  } satisfies Record<keyof RigJointLimitDef, z.ZodType>)
  .refine((limit) => limit.hinge === undefined || limit.swing === undefined, {
    message: 'A hinge turns about its axis alone: give swing or hinge, not both.',
  })
  .describe(
    "A joint's limit from the bone's rest local rotation, degrees in its own frame: swing and twist, or a hinge within twist; empty, a free joint (over a default)."
  );

/** A ragdoll joint's range, [min, max] in degrees */
const ragdollRange = (description: string) =>
  z
    .tuple([turnAngle, turnAngle])
    .refine(([min, max]) => min <= max, { message: 'The range is [min, max]: min ≤ max.' })
    .optional()
    .describe(description);

// p406 Phase 2 section 3
/** A ragdoll joint's ranges over its segment's defaults: a ball joint's per axis, a hinge's. */
const RigRagdollJointSchema = z
  .strictObject({
    /** A ball joint's twist, [min, max]. */
    AngX: ragdollRange("A ball joint's twist about the bone, [min, max] degrees."),
    /** A ball joint's swing about the figure's left, [min, max]. */
    AngY: ragdollRange(
      "A ball joint's swing about the figure's left, [min, max] degrees: a limb back, the spine forward, the foot down for positive."
    ),
    /** A ball joint's swing toward the figure's left, [min, max]. */
    AngZ: ragdollRange("A ball joint's swing toward the figure's left, [min, max] degrees."),
    /** A hinge's range, [min, max]. */
    hinge: ragdollRange(
      "A hinge's range (the elbows', the knees'), [min, max] degrees, flexion positive."
    ),
  } satisfies Record<keyof RigRagdollJointDef, z.ZodType>)
  .describe(
    "A ragdoll joint's ranges over its segment's defaults, degrees about the ragdoll's standing posture (arms down), each side its own: a ball joint's AngX, AngY, AngZ, or a hinge's hinge. An axis left out keeps its default."
  );

/** A ragdoll segment's overrides in a rig: each key over its default. */
const RigRagdollSegmentSchema = z
  .strictObject({
    /** Whether the ragdoll has it. */
    enabled: z
      .boolean()
      .optional()
      .describe(
        "Whether the ragdoll has it: the hands' default off (in the forearms); a foot or the abdomen may be off; a required segment can't be."
      ),
    /** Its capsule along its axis or across the body. */
    capsule: z
      .enum(['ALONG', 'ACROSS'])
      .optional()
      .describe("Its capsule along its axis, or across the body (the figure's left to right)."),
    /** Its capsule's radius, metres, over the fitted one. */
    radius: z
      .number()
      .positive()
      .optional()
      .describe("Its capsule's radius, metres, over the one fitted to its vertices."),
    /** Its capsule's half height, metres, over the fitted one. */
    halfHeight: z
      .number()
      .min(0)
      .optional()
      .describe("Its capsule's half height (its cylinder's), metres, over the fitted one."),
    /** The capsule's move in its body's frame, metres. */
    offset: socketVector(
      "The capsule's move in its body's frame (its length along y), metres."
    ).optional(),
    /** Its share of the total mass, %. */
    massPercent: z
      .number()
      .positive()
      .optional()
      .describe('Its share of the total mass, % (the shares are made to sum to the whole).'),
    /** Its joint's ranges to its parent. */
    joint: RigRagdollJointSchema.optional(),
  } satisfies Record<keyof RigRagdollSegmentDef, z.ZodType>)
  .describe("A ragdoll segment's overrides: each key over its default, the fitted capsule's too.");

/** A rig's ragdoll: its mass and its segments' overrides. */
const RigRagdollSchema = z
  .strictObject({
    /** The whole ragdoll's mass, kg. */
    totalMass: z
      .number()
      .positive()
      .optional()
      .describe("The whole ragdoll's mass, kg. Default 70."),
    /** Its segments' overrides, by segment. */
    segments: z
      .partialRecord(z.enum(RAGDOLL_SEGMENT_IDS), RigRagdollSegmentSchema)
      .optional()
      .describe(
        "Its segments' overrides over the humanoid defaults, by segment (PELVIS, ABDOMEN, CHEST, HEAD, LEFT_UPPER_ARM, …)."
      ),
  } satisfies Record<keyof RigRagdollDef, z.ZodType>)
  .describe(
    'Its ragdoll: the body plan made from its roles and meshes (a capsule a segment, its joints, its masses), with these over the humanoid defaults.'
  );

/**
 * The rig asset (`*.rig.json`): an imported asset's bone name per humanoid role, so a graph's
 * Bone masks by role work on its skeleton, its named sockets, where items attach
 * (`attachToBone`'s `socket`), its joints' limits, which the IK solvers read, and its ragdoll's
 * overrides. One per import; an instance of it takes its roles, sockets, limits and ragdoll.
 */
export const RigAssetSchema = z
  .strictObject({
    /** The JSON Schema an editor validates the file with. */
    $schema: JsonSchemaRefSchema.optional(),
    /** The rig's id: default the file name without `.rig.json`. */
    id: z
      .string()
      .min(1)
      .optional()
      .describe("The rig's id: default the file name without .rig.json."),
    /** The imported asset whose skeleton it describes. */
    importedAsset: name('The imported asset whose skeleton it describes (one rig per import).'),
    /** Its bone's name per role; a role the rig lacks is left out. */
    roles: z
      .partialRecord(z.enum(BONE_ROLES), z.string().min(1))
      .describe("Its bone's name per humanoid role (HIPS, SPINE_1, …); a role it lacks left out."),
    /** Its named sockets: where items attach (`attachToBone`'s `socket`), by name. */
    sockets: z
      .record(z.string().min(1), RigSocketSchema)
      .optional()
      .describe("Its named sockets, where items attach (attachToBone's socket): weaponR, …"),
    /** Its joints' limits by role (a `BONE_ROLES` name) or bone name, over the humanoid defaults. */
    limits: z
      .record(z.string().min(1), RigJointLimitSchema)
      .optional()
      .describe(
        "Its joints' limits, which the IK solvers read: by role (LEFT_LOWER_LEG, …) or bone name, a role first. A role's default limit applies unless it's named here."
      ),
    /** Its ragdoll's mass and segments' overrides over the humanoid defaults. */
    ragdoll: RigRagdollSchema.optional(),
    /** Set by the gatherer: the file it came from. */
    __sourcePath: SourcePathSchema.optional(),
  })
  .describe(
    "A rig: an imported asset's bone name per humanoid role, for Bone masks by role, its named sockets, its joints' limits and its ragdoll."
  );

/** A rig asset JSON ({@link RigAssetSchema}). */
export type RigAsset = z.infer<typeof RigAssetSchema>;

/** A graph as the gathered data holds it (its `animGraphs` table, by id; a scene's data lists the
 * ids it uses): the asset with its id. */
export type SceneAnimGraphDef = Omit<AnimGraphAsset, '$schema' | 'id'> & { id: string };

/** A clip set as the gathered data holds it (its `clipSets` table, by id; a scene's data lists the
 * ids it uses): the asset with its id. */
export type SceneClipSetDef = Omit<ClipSetAsset, '$schema' | 'id'> & { id: string };

/** A rig as the gathered data holds it (its `rigs` table, by id; a scene's data lists the ids of
 * its imports' rigs). */
export type SceneRigDef = Omit<RigAsset, '$schema' | 'id'> & { id: string };

/** A list of ids, each once */
const createIdListSchema = (what: string, description: string) =>
  z
    .array(z.string().min(1))
    .superRefine((ids, ctx) => {
      ids.forEach((id, index) => {
        if (ids.indexOf(id) === index) return;
        ctx.addIssue({
          code: 'custom',
          path: [index],
          message: `The ${what} '${id}' is listed more than once.`,
        });
      });
    })
    .optional()
    .describe(description);

// p384 G18
/** The animation feature's scene fields: the graphs and clip sets its code and props name by id
 * (its characters' are added by the gatherer). The assets' schemas are
 * {@link AnimGraphAssetSchema}, {@link ClipSetAssetSchema} and {@link RigAssetSchema}. */
export const animationSchemaPart = {
  feature: 'animation',
  scene: {
    /** Animation graph ids its code names (`setAnimationGraphAsync`), each once. */
    animGraphs: createIdListSchema(
      'animation graph',
      "Animation graph ids (*.animGraph.json) the scene's code names (setAnimationGraphAsync), each once; its characters' are added."
    ),
    /** Clip set ids its code names, each once. */
    clipSets: createIdListSchema(
      'clip set',
      "Clip set ids (*.clipSet.json) the scene's code names (setAnimationGraphAsync, setAnimationClipSet), each once; its characters' are added."
    ),
  },
} satisfies FeatureSchemaPart;
