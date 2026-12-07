// The character asset's create form (p846 D4): its name, its controller (the dynamic one's body
// plan and main config keys; another kind's params as a JSON object), its brain (a player brain's
// input and modes; another kind's params as a JSON object), its visual (a registered factory with
// its params, or a mesh or imported asset) and its world bounds. The rest of the config is the
// controller's defaults, edited in the JSON or in the state window and saved ("Character config").
// "Add to scene" appends a `characters` entry naming it, at the debug camera's target. Pure
// (types and the dialog's helpers): the forms' test (`devTools/gather/createForms.test.ts`) runs
// it against the character schema with lists of kinds. `_dbg__Character.ts` registers it with the
// registries' ids.
import type { ZodType } from 'zod';
import type { CreateContext, CreateField, CreateFileFormDef } from '../../../debug/CreateForms';
import {
  parseJsonObjectText,
  validateJsonObjectText,
} from '../../../debug/create/_dbg__CreateFiles';

/** The dynamic controller's config keys the form shows */
type CharacterCreateConfigKey =
  | 'height'
  | 'radius'
  | 'crouchHeight'
  | 'maxVelocity'
  | 'jumpAmount'
  | 'airControl'
  | 'maxWalkableAngle';

type CharacterCreateValues = Record<CharacterCreateConfigKey, number> & {
  name: string;
  controllerKind: string;
  bodyPlan: string;
  /** Another controller kind's params, a JSON object's text (`''` for none) */
  controllerParams: string;
  /** `NONE`, or a brain kind */
  brainKind: string;
  input: 'DEFAULT' | 'INPUT_MAP';
  inputMap: string;
  runMode: 'TOGGLE' | 'HOLD';
  crouchMode: 'TOGGLE' | 'HOLD';
  turnToMoveDirection: 'DEFAULT' | 'ON' | 'OFF';
  cameraEntityId: string;
  /** Another brain kind's params, a JSON object's text (`''` for none) */
  brainParams: string;
  visual: 'FACTORY' | 'MESH';
  visualFactory: string;
  /** The factory's params, a JSON object's text (`''` for none) */
  visualParams: string;
  visualMesh: string;
  visualMaterial: string;
  worldBounds: 'SCENE' | 'DELETE' | 'DISABLE';
};

/** What the form lists and checks, from the registries (read when the dialog opens and on every
 * open of a list) */
export type CharacterCreateFormSources = {
  getControllerKinds: () => readonly string[];
  getBrainKinds: () => readonly string[];
  getBodyPlanIds: () => readonly string[];
  getVisualFactoryIds: () => readonly string[];
  /** A brain kind's registered params schema: another kind's JSON params are checked with it */
  getBrainParamsSchema?: (kind: string) => ZodType | undefined;
  /** A controller kind's registered params schema, as the brain's */
  getControllerParamsSchema?: (kind: string) => ZodType | undefined;
  /** The dynamic controller's defaults of the keys the form shows (`maxWalkableAngle` in
   * radians): a key other than the size is written only when it differs */
  configDefaults: Readonly<Record<CharacterCreateConfigKey, number>>;
};

const DYNAMIC = 'DYNAMIC_CHARACTER';
const NO_BRAIN = 'NONE';
const PLAYER_BRAINS = ['TANK', 'WORLD_FIXED', 'CAMERA_RELATIVE'];
const RAD_TO_DEG = 180 / Math.PI;

const isDynamic = (values: CharacterCreateValues) => values.controllerKind === DYNAMIC;
const isPlayerBrain = (values: CharacterCreateValues) => PLAYER_BRAINS.includes(values.brainKind);
const isOtherBrain = (values: CharacterCreateValues) =>
  values.brainKind !== NO_BRAIN && !isPlayerBrain(values);

const toOptions = (ids: readonly string[]) => ids.map((id) => ({ value: id, label: id }));

/** A JSON params text's check: a JSON object, and the kind's registered schema's first issue */
const validateParamsText = (
  value: unknown,
  kind: string,
  getSchema: ((kind: string) => ZodType | undefined) | undefined
) => {
  const error = validateJsonObjectText(value);
  if (error) return error;
  const result = getSchema?.(kind)?.safeParse(parseJsonObjectText(String(value ?? '')) ?? {});
  if (!result || result.success) return null;
  const [issue] = result.error.issues;
  return `${issue.path.join('.') || 'params'}: ${issue.message}`;
};

/** A dynamic controller's config key in the form */
const configField = (
  key: CharacterCreateConfigKey,
  label: string,
  defaults: CharacterCreateFormSources['configDefaults'],
  extra: Partial<CreateField> = {}
): CreateField => ({
  key,
  jsonPath: `controller.params.config.${key}`,
  kind: 'number',
  label,
  default: defaults[key],
  min: 0,
  step: 0.05,
  shownWhen: (values) => isDynamic(values as CharacterCreateValues),
  ...extra,
});

/** The controller's fields: the kind, then the dynamic one's or another kind's params */
const getControllerFields = (sources: CharacterCreateFormSources): CreateField[] => {
  const defaults = sources.configDefaults;
  return [
    {
      key: 'controllerKind',
      jsonPath: 'controller.kind',
      kind: 'select',
      label: 'Controller',
      hint: 'Registered with registerControllerKind; one code registers later can be typed',
      options: () => toOptions(sources.getControllerKinds()),
      allowCustom: true,
      required: true,
      default: DYNAMIC,
    },
    {
      key: 'bodyPlan',
      jsonPath: 'controller.params.bodyPlan',
      kind: 'select',
      label: 'Body plan',
      hint: 'Registered with registerCharacterBodyPlan; one code registers later can be typed',
      options: () => toOptions(sources.getBodyPlanIds()),
      allowCustom: true,
      required: true,
      default: 'HUMANOID_CAPSULE',
      shownWhen: (values) => isDynamic(values as CharacterCreateValues),
    },
    configField('height', 'Height (m)', defaults, {
      validate: (value, values) =>
        Number(value) > 2 * Number(values.radius) ? null : 'Taller than its width (2 × radius)',
    }),
    configField('radius', 'Radius (m)', defaults),
    configField('crouchHeight', 'Crouch height (m)', defaults, {
      validate: (value, values) =>
        Number(value) <= Number(values.height) ? null : 'At most the height',
    }),
    configField('maxVelocity', 'Walk speed (m/s)', defaults),
    configField('jumpAmount', 'Jump impulse', defaults),
    configField('airControl', 'Air control (0-1)', defaults, { max: 1 }),
    configField('maxWalkableAngle', 'Steepest walkable slope (°)', defaults, {
      default: Math.round(defaults.maxWalkableAngle * RAD_TO_DEG),
      max: 90,
      step: 1,
    }),
    {
      key: 'controllerParams',
      jsonPath: 'controller.params',
      kind: 'text',
      multiline: true,
      label: 'Params (JSON)',
      hint: 'The kind’s params as a JSON object, checked by its registered params schema if it has one',
      default: '',
      shownWhen: (values) => !isDynamic(values as CharacterCreateValues),
      validate: (value, values) =>
        validateParamsText(value, String(values.controllerKind), sources.getControllerParamsSchema),
    },
  ];
};

/** The brain's fields: the kind, then a player brain's or another kind's params */
const getBrainFields = (sources: CharacterCreateFormSources): CreateField[] => {
  const whenPlayer = (values: unknown) => isPlayerBrain(values as CharacterCreateValues);
  const holdModeOptions = [
    { value: 'TOGGLE', label: 'Toggle (press to switch)' },
    { value: 'HOLD', label: 'Hold' },
  ];
  return [
    {
      key: 'brainKind',
      jsonPath: 'brain.kind',
      kind: 'select',
      label: 'Brain',
      hint: 'What drives it: a player brain reads an action map. Registered with registerBrainKind',
      options: () => [
        { value: NO_BRAIN, label: 'None (code sets one)' },
        ...toOptions(sources.getBrainKinds()),
      ],
      allowCustom: true,
      required: true,
      default: 'WORLD_FIXED',
    },
    {
      key: 'input',
      jsonPath: 'brain.params',
      kind: 'select',
      label: 'Input',
      options: [
        { value: 'DEFAULT', label: 'The engine’s default bindings (keyboard and gamepad)' },
        { value: 'INPUT_MAP', label: 'An input map' },
      ],
      default: 'DEFAULT',
      shownWhen: whenPlayer,
    },
    {
      key: 'inputMap',
      jsonPath: 'brain.params.inputMap',
      kind: 'ref',
      ref: 'inputMap',
      label: 'Input map',
      hint: 'The scene must name it in its inputMaps (or none, for an app-wide one)',
      required: true,
      shownWhen: (values) => whenPlayer(values) && values.input === 'INPUT_MAP',
    },
    {
      key: 'runMode',
      jsonPath: 'brain.params.runMode',
      kind: 'select',
      label: 'Run',
      options: holdModeOptions,
      default: 'TOGGLE',
      shownWhen: whenPlayer,
    },
    {
      key: 'crouchMode',
      jsonPath: 'brain.params.crouchMode',
      kind: 'select',
      label: 'Crouch',
      options: holdModeOptions,
      default: 'TOGGLE',
      shownWhen: whenPlayer,
    },
    {
      key: 'turnToMoveDirection',
      jsonPath: 'brain.params.turnToMoveDirection',
      kind: 'select',
      label: 'Turn toward the move',
      options: [
        { value: 'DEFAULT', label: 'The brain’s default (off for TANK, on for the others)' },
        { value: 'ON', label: 'On' },
        { value: 'OFF', label: 'Off' },
      ],
      default: 'DEFAULT',
      shownWhen: whenPlayer,
    },
    {
      key: 'cameraEntityId',
      jsonPath: 'brain.params.cameraEntityId',
      kind: 'ref',
      ref: 'camera',
      label: 'Camera',
      hint: 'The camera’s app id, looked up when the character spawns; empty: the main camera',
      shownWhen: (values) => values.brainKind === 'CAMERA_RELATIVE',
    },
    {
      key: 'brainParams',
      jsonPath: 'brain.params',
      kind: 'text',
      multiline: true,
      label: 'Params (JSON)',
      hint: 'The kind’s params as a JSON object, checked by its registered params schema if it has one',
      default: '',
      shownWhen: (values) => isOtherBrain(values as CharacterCreateValues),
      validate: (value, values) =>
        validateParamsText(value, String(values.brainKind), sources.getBrainParamsSchema),
    },
  ];
};

/** The visual's fields: a factory with its params, or a mesh or imported asset */
const getVisualFields = (sources: CharacterCreateFormSources): CreateField[] => [
  {
    key: 'visual',
    jsonPath: 'visual',
    kind: 'variant',
    label: 'Visual',
    options: [
      { value: 'FACTORY', label: 'Visual factory' },
      { value: 'MESH', label: 'Mesh or import' },
    ],
    default: 'FACTORY',
    variants: {
      FACTORY: [
        {
          key: 'visualFactory',
          jsonPath: 'visual.factory',
          kind: 'select',
          label: 'Factory',
          hint: 'Registered with registerCharacterVisualFactory; one code registers later can be typed',
          options: () => toOptions(sources.getVisualFactoryIds()),
          allowCustom: true,
          required: true,
        },
        {
          key: 'visualParams',
          jsonPath: 'visual.params',
          kind: 'text',
          multiline: true,
          label: 'Factory params (JSON)',
          hint: 'The factory’s params as a JSON object (beakedCapsule: { "beakColor": "#333" })',
          default: '',
          validate: validateJsonObjectText,
        },
      ],
      MESH: [
        {
          key: 'visualMesh',
          jsonPath: 'visual.mesh',
          kind: 'ref',
          ref: ['mesh', 'importedAsset'],
          label: 'Mesh or import',
          hint: 'A mesh JSON without physics, or an imported asset spawned as one group',
          required: true,
        },
        {
          key: 'visualMaterial',
          jsonPath: 'visual.material',
          kind: 'ref',
          ref: 'material',
          label: 'Material',
          hint: 'An imported asset’s pieces’ (a mesh JSON has its own); empty: the import’s',
        },
      ],
    },
  },
];

const toController = (values: CharacterCreateValues, sources: CharacterCreateFormSources) => {
  const kind = values.controllerKind.trim();
  if (kind !== DYNAMIC) {
    const params = parseJsonObjectText(values.controllerParams);
    return { kind, ...(params ? { params } : {}) };
  }
  const defaults = sources.configDefaults;
  const angle = values.maxWalkableAngle / RAD_TO_DEG;
  // The size always (the visual's too), the rest when it isn't the default
  const config: Record<string, number> = { height: values.height, radius: values.radius };
  for (const key of ['crouchHeight', 'maxVelocity', 'jumpAmount', 'airControl'] as const) {
    if (values[key] !== defaults[key]) config[key] = values[key];
  }
  if (Math.round(values.maxWalkableAngle) !== Math.round(defaults.maxWalkableAngle * RAD_TO_DEG)) {
    config.maxWalkableAngle = angle;
  }
  return { kind, params: { bodyPlan: values.bodyPlan.trim(), config } };
};

const toBrain = (values: CharacterCreateValues) => {
  const kind = values.brainKind.trim();
  if (kind === NO_BRAIN) return undefined;
  if (!isPlayerBrain(values)) {
    const params = parseJsonObjectText(values.brainParams);
    return { kind, ...(params ? { params } : {}) };
  }
  const camera = values.cameraEntityId.trim();
  const params = {
    ...(values.input === 'INPUT_MAP' ? { inputMap: values.inputMap } : { bindings: 'default' }),
    ...(values.runMode === 'HOLD' ? { runMode: 'HOLD' } : {}),
    ...(values.crouchMode === 'HOLD' ? { crouchMode: 'HOLD' } : {}),
    ...(values.turnToMoveDirection === 'DEFAULT'
      ? {}
      : { turnToMoveDirection: values.turnToMoveDirection === 'ON' }),
    ...(kind === 'CAMERA_RELATIVE' && camera ? { cameraEntityId: camera } : {}),
  };
  return { kind, params };
};

/** The visual as the JSON has it; throws for a material given with a mesh JSON */
const toVisual = (values: CharacterCreateValues, ctx: CreateContext) => {
  if (values.visual === 'FACTORY') {
    const params = parseJsonObjectText(values.visualParams);
    return { factory: values.visualFactory.trim(), ...(params ? { params } : {}) };
  }
  const material = values.visualMaterial.trim();
  const isMeshJson = ctx.index.some((row) => row.type === 'mesh' && row.id === values.visualMesh);
  if (material && isMeshJson) {
    throw new Error(`“${values.visualMesh}” is a mesh JSON, which has its own material`);
  }
  return { mesh: values.visualMesh, ...(material ? { material } : {}) };
};

/** A position to a centimetre */
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * The Create dialog's form of a `*.character.json`.
 * @param sources the registries the form lists and checks
 */
export const createCharacterCreateForm = (
  sources: CharacterCreateFormSources
): CreateFileFormDef<CharacterCreateValues> => ({
  type: 'character',
  label: 'Character',
  group: 'PHYSICS',
  icon: 'personArmsUp',
  idSpace: 'character',
  suffix: '.character.json',
  schema: 'character',
  fields: [
    { key: 'name', kind: 'text', label: 'Name', hint: 'Shown in the debugger', default: '' },
    ...getControllerFields(sources),
    ...getBrainFields(sources),
    ...getVisualFields(sources),
    {
      key: 'worldBounds',
      jsonPath: 'worldBounds',
      kind: 'select',
      label: 'Out of the world bounds',
      options: [
        { value: 'SCENE', label: 'The scene’s action (deleted by default)' },
        { value: 'DELETE', label: 'Deleted' },
        { value: 'DISABLE', label: 'Disabled' },
      ],
      default: 'SCENE',
    },
  ],
  // Its scene's folder, as an asset only one scene uses; `characters/` when several will
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/characters/',
  suggestedFolders: () => ['src/app/characters/'],
  toFiles: (values, ctx) => {
    const name = values.name.trim();
    const brain = toBrain(values);
    return [
      {
        path: `${ctx.folder}${ctx.id}.character.json`,
        json: {
          id: ctx.id,
          ...(name ? { name } : {}),
          controller: toController(values, sources),
          ...(brain ? { brain } : {}),
          visual: toVisual(values, ctx),
          ...(values.worldBounds === 'SCENE'
            ? {}
            : { worldBounds: { action: values.worldBounds } }),
        },
      },
    ];
  },
  // A scene entry naming the asset by its id, standing at the debug camera's target
  sceneEntry: (values, ctx) => {
    const target = ctx.viewTarget ?? { x: 0, y: 0, z: 0 };
    const halfHeight = isDynamic(values) ? values.height / 2 : 0.8;
    return {
      list: 'characters',
      entry: {
        id: ctx.id,
        character: ctx.id,
        position: { x: round(target.x), y: round(target.y + halfHeight + 0.2), z: round(target.z) },
      },
    };
  },
});
