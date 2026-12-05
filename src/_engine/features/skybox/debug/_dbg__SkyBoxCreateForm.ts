// The sky box's create form (p842 D10): a preset to start from, or a base (a colour, an
// equirectangular or a cube texture by its id), and whether the scene starts with it. Its layers
// are edited in the Sky box tab after the create, and saved by its save source. Pure (types and
// the preset names only): the forms' test (`devTools/gather/createForms.test.ts`) runs it against
// the sky box schema. `_dbg__SkyBox.ts` registers it with the Sky box tab's id.
import type { CreateFormDef } from '../../../debug/CreateForms';
import { SKYBOX_PRESET_NAMES, type SkyBoxPresetName } from '../Presets';

/** What the sky box starts from: a preset, or one of the base types */
type SkyBoxStart = 'PRESET' | 'COLOR' | 'EQUIRECTANGULAR' | 'CUBE_TEXTURE';

/** The sky box form's values */
type SkyBoxCreateValues = {
  start: SkyBoxStart;
  preset: SkyBoxPresetName;
  color: string;
  textureId: string;
  isDefault: boolean;
};

const PRESET_LABELS: Record<SkyBoxPresetName, string> = {
  DAY_SKY: 'Day sky',
  NIGHT_SKY: 'Night sky',
  DAY_NIGHT: 'Day and night',
  SPACE: 'Space',
};

/** The definition's start: its `preset`, or its `base` */
const toStart = (values: SkyBoxCreateValues) => {
  switch (values.start) {
    case 'PRESET':
      return { preset: values.preset };
    case 'COLOR':
      return { base: { type: 'COLOR', color: values.color } };
    default:
      return { base: { type: values.start, textureId: values.textureId } };
  }
};

/** The Create dialog's form of a `*.skybox.json`. */
export const skyBoxCreateForm: CreateFormDef<SkyBoxCreateValues> = {
  type: 'skybox',
  label: 'Sky box',
  group: 'RENDERING',
  icon: 'cloudSun',
  idSpace: 'skybox',
  suffix: '.skybox.json',
  schema: 'skyBox',
  fields: [
    {
      key: 'start',
      jsonPath: 'base.type',
      kind: 'variant',
      label: 'Start from',
      options: [
        { value: 'PRESET', label: 'Preset' },
        { value: 'COLOR', label: 'Colour' },
        { value: 'EQUIRECTANGULAR', label: 'Equirect' },
        { value: 'CUBE_TEXTURE', label: 'Cube' },
      ],
      variants: {
        PRESET: [
          {
            key: 'preset',
            jsonPath: 'preset',
            kind: 'select',
            label: 'Preset',
            hint: 'Its layers are edited in the Sky box tab after',
            options: SKYBOX_PRESET_NAMES.map((value) => ({ value, label: PRESET_LABELS[value] })),
          },
        ],
        COLOR: [
          {
            key: 'color',
            jsonPath: 'base.color',
            kind: 'color',
            label: 'Colour',
            default: '#87a8c8',
          },
        ],
        EQUIRECTANGULAR: [
          {
            key: 'textureId',
            jsonPath: 'base.textureId',
            kind: 'ref',
            ref: 'texture',
            label: 'Texture',
            hint: 'One image of the whole sphere (2:1)',
            required: true,
          },
        ],
        CUBE_TEXTURE: [
          {
            key: 'textureId',
            jsonPath: 'base.textureId',
            kind: 'ref',
            ref: 'texture',
            label: 'Cube texture',
            hint: 'A cube texture asset (a texture with faces)',
            required: true,
          },
        ],
      },
    },
    {
      key: 'isDefault',
      jsonPath: 'isDefault',
      kind: 'toggle',
      label: 'The scene’s default',
      hint: 'The scene starts with it (without one, with its first sky box)',
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/skyboxes/',
  // The toolkit has a folder per sky box
  suggestedFolders: (ctx) => [
    'src/app/skyboxes/',
    ...(ctx.id ? [`src/toolkit/skyboxes/${ctx.id}/`] : []),
  ],
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.skybox.json`,
      json: { id: ctx.id, ...(values.isDefault ? { isDefault: true } : {}), ...toStart(values) },
    },
  ],
  sceneList: 'skyboxes',
};
