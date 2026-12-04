import { z } from 'zod';
import type { ActionType } from '../kernel/input/ActionTypes';
import type { GamepadButtonName } from '../kernel/input/GamepadInput';
import { JsonSchemaRefSchema } from './_SaveDataSchema';

// The input map asset (p771 D1): an action map's definition as data (`*.inputMap.json`), what
// `createActionMap` takes, plus the names a help view lists. The gather writes each map a scene's
// `inputMaps` names into its data, and the maps no scene names as the app-wide ones. A zod-only
// module: the gamepad's names are copies (`kernel/input/Actions.test.ts` checks them against the
// input module's).

/** The action types ({@link ActionType}) */
export const INPUT_MAP_ACTION_TYPES = [
  'BUTTON',
  'AXIS_1D',
  'AXIS_2D',
  'DELTA_2D',
] as const satisfies readonly ActionType[];

/** The gamepad's buttons, in the standard mapping's index order (`GAMEPAD_BUTTON_NAMES`' copy) */
export const INPUT_MAP_GAMEPAD_BUTTONS = [
  'SOUTH',
  'EAST',
  'WEST',
  'NORTH',
  'LEFT_SHOULDER',
  'RIGHT_SHOULDER',
  'LEFT_TRIGGER',
  'RIGHT_TRIGGER',
  'SELECT',
  'START',
  'LEFT_STICK',
  'RIGHT_STICK',
  'DPAD_UP',
  'DPAD_DOWN',
  'DPAD_LEFT',
  'DPAD_RIGHT',
  'HOME',
] as const satisfies readonly GamepadButtonName[];

const KeyChordSchema = z.strictObject({
  /** `KeyboardEvent.key` value (case-insensitive). */
  key: z.string().min(1).describe("A KeyboardEvent.key value, eg. 'h', 'F1', ' ' (space)."),
  /** Control held */
  ctrl: z.boolean().optional(),
  /** Shift held */
  shift: z.boolean().optional(),
  /** Alt (Option on macOS) held */
  alt: z.boolean().optional(),
  /** Meta (Command on macOS) held */
  meta: z.boolean().optional(),
});

/** Keys: `KeyboardEvent.key` values or chords; any of them triggers it. */
const ActionKeysSchema = z
  .array(z.union([z.string().min(1), KeyChordSchema]))
  .min(1)
  .describe('KeyboardEvent.key values or chords ({ key, ctrl?, shift?, alt?, meta? }).');

const keyboardFields = {
  /** The binding's device. */
  device: z.literal('KEYBOARD'),
  /** Match the keys whatever modifiers are held (default: the map's `ignoreModifiers`). */
  ignoreModifiers: z
    .boolean()
    .optional()
    .describe("Match the keys whatever modifiers are held (default: the map's ignoreModifiers)."),
};

const DEADZONE = z.number().min(0).max(1).optional();

/** One binding as JSON (`ActionBinding`): its fields say its kind, which its action's type
 * takes ({@link getActionBindingType}). */
export const ActionBindingSchema = z.union([
  z.strictObject({ ...keyboardFields, keys: ActionKeysSchema }),
  z.strictObject({ ...keyboardFields, negative: ActionKeysSchema, positive: ActionKeysSchema }),
  z.strictObject({
    ...keyboardFields,
    up: ActionKeysSchema,
    down: ActionKeysSchema,
    left: ActionKeysSchema,
    right: ActionKeysSchema,
  }),
  z.strictObject({ device: z.literal('MOUSE'), button: z.enum(['LEFT', 'MIDDLE', 'RIGHT']) }),
  z.strictObject({
    device: z.literal('MOUSE'),
    delta: z.enum(['MOVE', 'WHEEL']),
    scale: z.number().optional(),
  }),
  z.strictObject({ device: z.literal('TOUCH'), gesture: z.literal('TAP') }),
  z.strictObject({
    device: z.literal('TOUCH'),
    gesture: z.literal('DRAG'),
    scale: z.number().optional(),
  }),
  z.strictObject({ device: z.literal('GAMEPAD'), button: z.enum(INPUT_MAP_GAMEPAD_BUTTONS) }),
  z.strictObject({
    device: z.literal('GAMEPAD'),
    axis: z.enum(['LEFT_X', 'LEFT_Y', 'RIGHT_X', 'RIGHT_Y']),
    deadzone: DEADZONE,
    invert: z.boolean().optional(),
  }),
  z.strictObject({
    device: z.literal('GAMEPAD'),
    stick: z.enum(['LEFT', 'RIGHT', 'DPAD']),
    deadzone: DEADZONE,
  }),
]);

/**
 * The action type a binding is for: a `BUTTON` on keys, a mouse button, a tap or a pad button;
 * an `AXIS_1D` on two key sets or a pad axis; an `AXIS_2D` on four key sets or a stick; a
 * `DELTA_2D` on the mouse's move or wheel, or a drag.
 */
export const getActionBindingType = (binding: z.infer<typeof ActionBindingSchema>): ActionType => {
  if (
    'keys' in binding ||
    'button' in binding ||
    ('gesture' in binding && binding.gesture === 'TAP')
  )
    return 'BUTTON';
  if ('negative' in binding || 'axis' in binding) return 'AXIS_1D';
  if ('up' in binding || 'stick' in binding) return 'AXIS_2D';
  return 'DELTA_2D';
};

/** An input group (`InputGroupDef`, as `aekasha` types it): what a map's actions are listed under. */
export const InputGroupSchema = z.strictObject({
  /** Unique among the groups listed together: the first definition of an id wins. */
  id: z.string().min(1),
  /** The group's heading. */
  title: z.string().min(1),
  /** A line under the heading. */
  description: z.string().optional(),
  /** The group's place (lower first; default 0, then by title). */
  orderNr: z.number().optional(),
  /** A registered icon's name (`registerIcon`), shown in the heading. */
  icon: z.string().optional(),
  /** The group starts collapsed in a list (default false). */
  collapsed: z.boolean().optional(),
  /** Its actions work but aren't listed (default false). */
  hidden: z.boolean().optional(),
});

/** One action of an input map: its type and what a help view lists. */
export const InputMapActionSchema = z.strictObject({
  /** What it reports: `BUTTON`, `AXIS_1D`, `AXIS_2D` or `DELTA_2D`. */
  type: z
    .enum(INPUT_MAP_ACTION_TYPES)
    .describe('What it reports: BUTTON, AXIS_1D, AXIS_2D or DELTA_2D.'),
  /** Its readable name ("Jump"). */
  name: z.string().min(1).describe('Its readable name ("Jump").'),
  /** A line about what it does. */
  description: z.string().optional(),
  /** The id of the group it's listed under: one of the map's `groups`, or another map's. */
  groupId: z
    .string()
    .optional()
    .describe("The group it's listed under: one of the map's groups, or another map's."),
  /** A registered icon's name (`registerIcon`, `aekasha/ui`). */
  icon: z.string().optional().describe("A registered icon's name (registerIcon, aekasha/ui)."),
  /** False: it works but a help view doesn't list it (default true). */
  listed: z
    .boolean()
    .optional()
    .describe("False: it works but a help view doesn't list it (default true)."),
});

/** An input map action's definition ({@link InputMapActionSchema}). */
export type InputMapAction = z.infer<typeof InputMapActionSchema>;

/**
 * The input map asset (`*.inputMap.json`): an action map as data. Its fields are
 * `createActionMap`'s (no `sceneId`: a scene's `inputMaps` names the maps it uses, and a map no
 * scene names is the app's everywhere), its actions' names for a help view, and `listed`. Each
 * binding is checked against its action's type, and the bindings name only its actions.
 */
export const InputMapAssetSchema = z
  .object({
    /** The JSON Schema an editor validates the file with. */
    $schema: JsonSchemaRefSchema.optional(),
    /** The map's id (`getActionMap`): default the file name without `.inputMap.json`. */
    id: z
      .string()
      .min(1)
      .optional()
      .describe('The map id (getActionMap): default the file name without .inputMap.json.'),
    /** The map's name, a help view's heading. */
    name: z.string().optional().describe("The map's name, a help view's heading."),
    /** A line under the heading. */
    description: z.string().optional(),
    /** The context that enables or suspends it (default `GAMEPLAY`). */
    context: z
      .string()
      .min(1)
      .optional()
      .describe("The context that enables or suspends it (default 'GAMEPLAY')."),
    /** Whether it runs while the debug camera is on (default `NOT_ENABLED_IN_DEBUG`). */
    enabledInDebugCam: z
      .enum(['ENABLED_IN_DEBUG', 'ENABLED_ONLY_IN_DEBUG', 'NOT_ENABLED_IN_DEBUG'])
      .optional(),
    /** The keyboard bindings' default for matching whatever modifiers are held (default true). */
    ignoreModifiers: z.boolean().optional(),
    /** Prevents a bound key press's default while active (default true). */
    preventDefault: z.boolean().optional(),
    /** Read only this gamepad (`Gamepad.index`); default any. */
    gamepadIndex: z.number().int().min(0).optional(),
    /** The groups its actions are listed under. */
    groups: z.array(InputGroupSchema).optional(),
    /** Its actions by id. */
    actions: z
      .record(z.string().min(1), InputMapActionSchema)
      .refine((actions) => Object.keys(actions).length > 0, 'An input map needs an action.'),
    /** Each action's bindings by action id (none: it reads idle until `setBindings`). */
    bindings: z.record(z.string().min(1), z.array(ActionBindingSchema)).optional(),
    /** False: the map works but a help view doesn't list it, nor any of its actions (default
     * true). */
    listed: z
      .boolean()
      .optional()
      .describe("False: the map works but a help view doesn't list it (default true)."),
    /** Set by the gatherer: the file it came from. */
    __sourcePath: z.string().optional(),
  })
  .superRefine((map, ctx) => {
    for (const [actionId, bindings] of Object.entries(map.bindings ?? {})) {
      const action = map.actions[actionId];
      if (!action) {
        ctx.addIssue({
          code: 'custom',
          path: ['bindings', actionId],
          message: `"${actionId}" isn't one of the map's actions.`,
        });
        continue;
      }
      bindings.forEach((binding, i) => {
        const type = getActionBindingType(binding);
        if (type === action.type) return;
        ctx.addIssue({
          code: 'custom',
          path: ['bindings', actionId, i],
          message: `A ${type} binding on the ${action.type} action "${actionId}".`,
        });
      });
    }
    const groupIds = new Set<string>();
    (map.groups ?? []).forEach((group, i) => {
      if (groupIds.has(group.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['groups', i, 'id'],
          message: `The group "${group.id}" is defined twice.`,
        });
      }
      groupIds.add(group.id);
    });
  });

/** An input map JSON ({@link InputMapAssetSchema}). */
export type InputMapAsset = z.infer<typeof InputMapAssetSchema>;

/** An input map as the gathered data holds it: its id resolved, without `$schema` (and
 * `__sourcePath` only in development data). */
export type InputMapDef = Omit<InputMapAsset, '$schema' | 'id'> & { id: string };
