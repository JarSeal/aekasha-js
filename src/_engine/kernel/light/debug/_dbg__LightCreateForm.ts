// The light's create form (p842 D10): one of the five light types, each with its colour,
// intensity and shape fields (a spot light's cookie a texture id), its id written as
// `entityOpts.appId` as the app's lights have it. Pure and types only: the forms' test
// (`devTools/gather/createForms.test.ts`) runs it against the light schema. `_dbg__LightGUI.ts`
// registers it with the Lights tab's id.
import type { CreateField, CreateFormDef } from '../../../debug/CreateForms';

type Vec3 = { x: number; y: number; z: number };

type LightType = 'AMBIENT' | 'HEMISPHERE' | 'POINT' | 'DIRECTIONAL' | 'SPOT';

/** The light form's values: every type's, each type's own fields on the shared keys */
type LightCreateValues = {
  type: LightType;
  color: string;
  groundColor: string;
  intensity: number;
  distance: number;
  decay: number;
  /** Degrees in the form, radians in the JSON */
  angle: number;
  penumbra: number;
  position: Vec3;
  targetPos: Vec3;
  castShadow: boolean;
  map: string;
};

/** A field by its key, a fresh object per type (the dialog builds a kit field per descriptor) */
const FIELDS = {
  color: (label = 'Colour'): CreateField => ({
    key: 'color',
    jsonPath: 'lightProps.color',
    kind: 'color',
    label,
    default: '#ffffff',
  }),
  groundColor: (): CreateField => ({
    key: 'groundColor',
    jsonPath: 'lightProps.groundColor',
    kind: 'color',
    label: 'Ground colour',
    default: '#444444',
  }),
  intensity: (hint: string): CreateField => ({
    key: 'intensity',
    jsonPath: 'lightProps.intensity',
    kind: 'number',
    label: 'Intensity',
    hint,
    default: 1,
    min: 0,
    step: 0.1,
  }),
  distance: (): CreateField => ({
    key: 'distance',
    jsonPath: 'lightProps.distance',
    kind: 'number',
    label: 'Distance',
    hint: 'Past it the light adds nothing (0: no limit)',
    default: 0,
    min: 0,
    step: 1,
  }),
  decay: (): CreateField => ({
    key: 'decay',
    jsonPath: 'lightProps.decay',
    kind: 'number',
    label: 'Decay',
    hint: 'How fast it dims with distance (2: physically correct)',
    default: 2,
    min: 0,
    step: 0.1,
  }),
  angle: (): CreateField => ({
    key: 'angle',
    jsonPath: 'lightProps.angle',
    kind: 'number',
    label: 'Angle (°)',
    hint: 'The cone’s half-angle',
    default: 60,
    min: 0,
    max: 90,
    step: 1,
  }),
  penumbra: (): CreateField => ({
    key: 'penumbra',
    jsonPath: 'lightProps.penumbra',
    kind: 'number',
    label: 'Penumbra',
    hint: 'The share of the cone that fades at its edge',
    default: 0,
    min: 0,
    max: 1,
    step: 0.05,
  }),
  position: (): CreateField => ({
    key: 'position',
    jsonPath: 'lightProps.position',
    kind: 'vector3',
    label: 'Position',
    default: { x: 3, y: 6, z: 3 },
  }),
  targetPos: (): CreateField => ({
    key: 'targetPos',
    jsonPath: 'lightProps.targetPos',
    kind: 'vector3',
    label: 'Target',
    hint: 'Where it points',
    default: { x: 0, y: 0, z: 0 },
  }),
  castShadow: (): CreateField => ({
    key: 'castShadow',
    jsonPath: 'lightProps.castShadow',
    kind: 'toggle',
    label: 'Cast shadows',
  }),
  map: (): CreateField => ({
    key: 'map',
    jsonPath: 'lightProps.map',
    kind: 'ref',
    ref: 'texture',
    label: 'Cookie',
    hint: 'A texture projected by the cone (optional)',
  }),
};

const LUX = 'In lux';
const CANDELA = 'In candela';

/** The JSON's `lightProps` of the chosen type, in the schema's key order */
const toLightProps = (values: LightCreateValues) => {
  const { type, color, intensity } = values;
  switch (type) {
    case 'AMBIENT':
      return { type, color, intensity };
    case 'HEMISPHERE':
      return { type, color, groundColor: values.groundColor, intensity };
    case 'POINT':
      return {
        type,
        color,
        intensity,
        distance: values.distance,
        decay: values.decay,
        position: values.position,
        castShadow: values.castShadow,
      };
    case 'DIRECTIONAL':
      return {
        type,
        color,
        intensity,
        position: values.position,
        targetPos: values.targetPos,
        castShadow: values.castShadow,
      };
    case 'SPOT':
      return {
        type,
        color,
        intensity,
        distance: values.distance,
        angle: (values.angle * Math.PI) / 180,
        penumbra: values.penumbra,
        decay: values.decay,
        position: values.position,
        targetPos: values.targetPos,
        castShadow: values.castShadow,
        ...(values.map ? { map: values.map } : {}),
      };
  }
};

/** The Create dialog's form of a `*.light.json`. */
export const lightCreateForm: CreateFormDef<LightCreateValues> = {
  type: 'light',
  label: 'Light',
  group: 'SCENE',
  icon: 'lightBulb',
  idSpace: 'light',
  suffix: '.light.json',
  schema: 'light',
  fields: [
    {
      key: 'type',
      jsonPath: 'lightProps.type',
      kind: 'variant',
      label: 'Type',
      options: [
        { value: 'AMBIENT', label: 'Ambient' },
        { value: 'HEMISPHERE', label: 'Hemisphere' },
        { value: 'POINT', label: 'Point' },
        { value: 'DIRECTIONAL', label: 'Directional' },
        { value: 'SPOT', label: 'Spot' },
      ],
      variants: {
        AMBIENT: [FIELDS.color(), FIELDS.intensity(LUX)],
        HEMISPHERE: [FIELDS.color('Sky colour'), FIELDS.groundColor(), FIELDS.intensity(LUX)],
        POINT: [
          FIELDS.color(),
          FIELDS.intensity(CANDELA),
          FIELDS.distance(),
          FIELDS.decay(),
          FIELDS.position(),
          FIELDS.castShadow(),
        ],
        DIRECTIONAL: [
          FIELDS.color(),
          FIELDS.intensity(LUX),
          FIELDS.position(),
          FIELDS.targetPos(),
          FIELDS.castShadow(),
        ],
        SPOT: [
          FIELDS.color(),
          FIELDS.intensity(CANDELA),
          FIELDS.distance(),
          FIELDS.angle(),
          FIELDS.penumbra(),
          FIELDS.decay(),
          FIELDS.position(),
          FIELDS.targetPos(),
          FIELDS.castShadow(),
          FIELDS.map(),
        ],
      },
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/lights/',
  suggestedFolders: () => ['src/app/lights/'],
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.light.json`,
      json: { lightProps: toLightProps(values), entityOpts: { appId: ctx.id } },
    },
  ],
  sceneList: 'lights',
};
