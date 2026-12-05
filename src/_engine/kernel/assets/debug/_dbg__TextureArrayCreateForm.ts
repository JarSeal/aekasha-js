// The texture array's create form (p843 D1): its layers as texture ids (a source-only texture
// among them: an array layer is what one is for), a layer size when they differ, the encoder slot
// and the colour space. An array is stored flipped and always a KTX2 file, so no `flipY` or codec
// choice. Pure (types and the texture form's options): the forms' test
// (`devTools/gather/createForms.test.ts`) runs it against the texture array schema.
// `_dbg__Assets.ts` registers it with the Assets tab's id.
import type { CreateFormDef } from '../../../debug/CreateForms';
import type { TextureSlot } from '../../../schemas/AssetsConfigSchema';
import {
  TEXTURE_COLOR_SPACE_OPTIONS,
  TEXTURE_SLOT_OPTIONS,
  validateTextureColorSpace,
} from './_dbg__TextureCreateForm';

/** The texture array form's values */
type TextureArrayCreateValues = {
  layers: string[];
  size: number;
  slot: TextureSlot;
  colorSpace: '' | 'srgb';
  repeat: boolean;
};

/** The Create dialog's form of a `*.textureArray.json`. */
export const textureArrayCreateForm: CreateFormDef<TextureArrayCreateValues> = {
  type: 'textureArray',
  label: 'Texture array',
  group: 'TEXTURES_AND_MATERIALS',
  icon: 'texture',
  idSpace: ['texture', 'textureArray', 'textureAtlas'],
  suffix: '.textureArray.json',
  schema: 'textureArray',
  fields: [
    {
      key: 'layers',
      jsonPath: 'layers',
      kind: 'refList',
      ref: 'texture',
      includeSourceOnly: true,
      label: 'Layers',
      hint: 'Texture ids in layer order (their sources are encoded into one KTX2 array)',
      required: true,
    },
    {
      key: 'size',
      jsonPath: 'size',
      kind: 'number',
      label: 'Layer size (px)',
      hint: 'Every layer resized to it; 0 keeps the layers’ own, which must then agree',
      min: 0,
      max: 8192,
      step: 1,
    },
    {
      key: 'slot',
      jsonPath: 'optimize.slot',
      kind: 'select',
      label: 'Slot',
      hint: 'The encoder’s settings for what the layers hold',
      options: TEXTURE_SLOT_OPTIONS,
    },
    {
      key: 'colorSpace',
      jsonPath: 'texOpts.colorSpace',
      kind: 'select',
      label: 'Colour space',
      options: TEXTURE_COLOR_SPACE_OPTIONS,
      validate: (value, values) => validateTextureColorSpace(value, values.slot),
    },
    {
      key: 'repeat',
      jsonPath: 'texOpts.wrapS',
      kind: 'toggle',
      label: 'Tiles',
      hint: 'REPEAT wrapping both ways',
      default: true,
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/textures/',
  suggestedFolders: () => ['src/app/textures/'],
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.textureArray.json`,
      json: {
        id: ctx.id,
        // The schema wants one layer: an empty list is the dialog's required error first
        layers: values.layers,
        ...(values.size > 0 ? { size: [values.size, values.size] } : {}),
        texOpts: {
          ...(values.repeat ? { wrapS: 'REPEAT', wrapT: 'REPEAT' } : {}),
          colorSpace: values.colorSpace,
        },
        ...(values.slot !== 'default' ? { optimize: { slot: values.slot } } : {}),
      },
    },
  ],
};
