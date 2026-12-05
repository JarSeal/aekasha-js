// The fog's create form (p842 D10): its mode and that mode's block, its colour's source and colour,
// and whether the scene starts with it. The JSON has no `id`, as the app's fogs: the gather fills
// it from the file name. Pure (types and the defaults only): the forms' test
// (`devTools/gather/createForms.test.ts`) runs it against the fog schema. `_dbg__Fog.ts` registers
// it with the Fog tab's id.
import type { CreateFormDef } from '../../../debug/CreateForms';
import { FOG_DEFAULTS } from '../FogDefaults';
import type { FogAsset } from '../FogSchema';

/** The fog form's values: each mode's on keys of its own */
type FogCreateValues = {
  mode: FogAsset['mode'];
  linearNear: number;
  linearFar: number;
  exp2Density: number;
  heightDensity: number;
  heightBaseHeight: number;
  heightFalloff: number;
  heightStartDistance: number;
  heightMaxOpacity: number;
  colorSource: 'SKY' | 'MANUAL';
  color: string;
  isDefault: boolean;
};

const { linear, exp2, height } = FOG_DEFAULTS;

/** The mode's block, as the JSON has it */
const toModeBlock = (values: FogCreateValues) => {
  switch (values.mode) {
    case 'LINEAR':
      return { linear: { near: values.linearNear, far: values.linearFar } };
    case 'EXP2':
      return { exp2: { density: values.exp2Density } };
    case 'HEIGHT':
      return {
        height: {
          density: values.heightDensity,
          baseHeight: values.heightBaseHeight,
          falloff: values.heightFalloff,
          startDistance: values.heightStartDistance,
          maxOpacity: values.heightMaxOpacity,
        },
      };
  }
};

/** The Create dialog's form of a `*.fog.json`. */
export const fogCreateForm: CreateFormDef<FogCreateValues> = {
  type: 'fog',
  label: 'Fog',
  group: 'RENDERING',
  icon: 'fog',
  idSpace: 'fog',
  suffix: '.fog.json',
  schema: 'fog',
  fields: [
    {
      key: 'mode',
      jsonPath: 'mode',
      kind: 'variant',
      label: 'Mode',
      options: [
        { value: 'LINEAR', label: 'Linear' },
        { value: 'EXP2', label: 'Exp²' },
        { value: 'HEIGHT', label: 'Height' },
      ],
      variants: {
        LINEAR: [
          {
            key: 'linearNear',
            jsonPath: 'linear.near',
            kind: 'number',
            label: 'Near',
            hint: 'Metres from the camera where the fog starts',
            default: linear.near,
            min: 0,
            step: 1,
          },
          {
            key: 'linearFar',
            jsonPath: 'linear.far',
            kind: 'number',
            label: 'Far',
            hint: 'Metres from the camera where the fog is full',
            default: linear.far,
            min: 0,
            step: 1,
            validate: (value, values) =>
              Number(value) > Number(values.linearNear) ? null : 'Far must be more than near',
          },
        ],
        EXP2: [
          {
            key: 'exp2Density',
            jsonPath: 'exp2.density',
            kind: 'number',
            label: 'Density',
            default: exp2.density,
            min: 0,
            step: 0.001,
          },
        ],
        HEIGHT: [
          {
            key: 'heightDensity',
            jsonPath: 'height.density',
            kind: 'number',
            label: 'Density',
            hint: 'Per metre at the base height',
            default: height.density,
            min: 0,
            step: 0.001,
          },
          {
            key: 'heightBaseHeight',
            jsonPath: 'height.baseHeight',
            kind: 'number',
            label: 'Base height',
            default: height.baseHeight,
            step: 0.5,
          },
          {
            key: 'heightFalloff',
            jsonPath: 'height.falloff',
            kind: 'number',
            label: 'Falloff',
            hint: 'How fast the density falls with height, per metre',
            default: height.falloff,
            min: 0,
            step: 0.01,
          },
          {
            key: 'heightStartDistance',
            jsonPath: 'height.startDistance',
            kind: 'number',
            label: 'Start distance',
            default: height.startDistance,
            min: 0,
            step: 1,
          },
          {
            key: 'heightMaxOpacity',
            jsonPath: 'height.maxOpacity',
            kind: 'number',
            label: 'Max opacity',
            default: height.maxOpacity,
            min: 0,
            max: 1,
            step: 0.05,
          },
        ],
      },
    },
    {
      key: 'colorSource',
      jsonPath: 'colorSource',
      kind: 'select',
      label: 'Colour source',
      options: [
        { value: 'SKY', label: 'The sky’s horizon' },
        { value: 'MANUAL', label: 'The colour below' },
      ],
      default: FOG_DEFAULTS.colorSource,
    },
    {
      key: 'color',
      jsonPath: 'color',
      kind: 'color',
      label: 'Colour',
      hint: 'Also the sky source’s while no sky box gives one',
      default: FOG_DEFAULTS.color,
    },
    {
      key: 'isDefault',
      jsonPath: 'isDefault',
      kind: 'toggle',
      label: 'The scene’s default',
      hint: 'The scene starts with it (without one, with its first fog)',
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/fogs/',
  suggestedFolders: () => ['src/app/fogs/'],
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.fog.json`,
      json: {
        ...(values.isDefault ? { isDefault: true } : {}),
        mode: values.mode,
        colorSource: values.colorSource,
        color: values.color,
        ...toModeBlock(values),
      },
    },
  ],
  sceneList: 'fogs',
};
