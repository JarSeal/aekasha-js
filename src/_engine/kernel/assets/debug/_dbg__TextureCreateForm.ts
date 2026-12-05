// The texture's create form (p843 D1): an image of the folder (or its `source/` folder) as the
// `fileName`, its encoder slot, colour space, codec, `flipY` and wrapping. A packed texture is a
// texture set's job and a cube a sky box's, so `pack` and `faces` aren't in it. Pure (types, the
// options below and the dialog's path helper): the forms' test
// (`devTools/gather/createForms.test.ts`) runs it against the texture schema. `_dbg__Assets.ts`
// registers it with the Assets tab's id.
import type { CreateFieldOption, CreateFormDef } from '../../../debug/CreateForms';
import { getJsonRelativePath } from '../../../debug/create/_dbg__CreateFiles';
import type { TextureCodec, TextureSlot } from '../../../schemas/AssetsConfigSchema';

/** The texture form's values (`fileName` repo-relative, as the file field picks it) */
type TextureCreateValues = {
  fileName: string;
  slot: TextureSlot;
  colorSpace: '' | 'srgb';
  codec: 'DEFAULT' | TextureCodec;
  flipY: boolean;
  repeat: boolean;
};

/** The image types the asset pipeline encodes and a browser previews */
export const TEXTURE_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'] as const;

/** The encoder's slots, the asset's own first; the texture array's form shares them */
export const TEXTURE_SLOT_OPTIONS: readonly CreateFieldOption[] = [
  { value: 'default', label: 'Default' },
  { value: 'baseColor', label: 'Base colour (albedo)' },
  { value: 'normal', label: 'Normal map' },
  { value: 'orm', label: 'ORM (occlusion, roughness, metalness)' },
  { value: 'metallicRoughness', label: 'Metallic-roughness' },
  { value: 'occlusion', label: 'Occlusion' },
  { value: 'emissive', label: 'Emissive' },
  { value: 'data', label: 'Data (masks, height, splat maps)' },
];

/** The colour spaces: sRGB for a colour map, none for data; the texture array's form shares them */
export const TEXTURE_COLOR_SPACE_OPTIONS: readonly CreateFieldOption[] = [
  { value: 'srgb', label: 'sRGB (a colour map)' },
  { value: '', label: 'None (data: normals, roughness, masks)' },
];

/** The slots that hold data, never sRGB colour */
const DATA_SLOTS: readonly string[] = ['normal', 'orm', 'metallicRoughness', 'occlusion', 'data'];

/** Why a data slot can't be sRGB, or null; the texture array's form shares it */
export const validateTextureColorSpace = (colorSpace: unknown, slot: unknown) =>
  colorSpace === 'srgb' && DATA_SLOTS.includes(String(slot))
    ? 'This slot holds data: choose None'
    : null;

/** A file field's value as a JSON's `fileName`: a `src/public` URL path as it is, else relative */
export const toJsonFileName = (folder: string, fileName: string) =>
  fileName.startsWith('/') ? fileName : getJsonRelativePath(folder, fileName);

/** The JSON's `optimize`: the slot unless the default, and the codec under it; none when empty */
const toOptimize = ({ slot, codec }: TextureCreateValues) => {
  const optimize = {
    ...(slot !== 'default' ? { slot } : {}),
    ...(codec !== 'DEFAULT' ? { textures: { [slot]: { codec } } } : {}),
  };
  return Object.keys(optimize).length ? { optimize } : {};
};

/** The Create dialog's form of a `*.texture.json`. */
export const textureCreateForm: CreateFormDef<TextureCreateValues> = {
  type: 'texture',
  label: 'Texture',
  group: 'TEXTURES_AND_MATERIALS',
  icon: 'texture',
  idSpace: ['texture', 'textureArray', 'textureAtlas'],
  suffix: '.texture.json',
  schema: 'texture',
  fields: [
    {
      key: 'fileName',
      jsonPath: 'fileName',
      kind: 'file',
      label: 'Image',
      hint: 'A PNG, JPG or WebP in the folder or its source/ folder (choose the folder first)',
      extensions: TEXTURE_IMAGE_EXTENSIONS,
      required: true,
    },
    {
      key: 'slot',
      jsonPath: 'optimize.slot',
      kind: 'select',
      label: 'Slot',
      hint: 'The encoder’s settings for what it holds',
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
      key: 'codec',
      jsonPath: 'optimize.textures',
      kind: 'select',
      label: 'Codec',
      hint: 'Encoded by the dev server when created (needs yarn setupAssetTools)',
      options: [
        { value: 'DEFAULT', label: 'The pipeline’s default (UASTC)' },
        { value: 'uastc', label: 'UASTC (1 B/px on every device)' },
        { value: 'etc1s', label: 'ETC1S (smallest download, colour only)' },
        { value: 'none', label: 'Not encoded (exact data)' },
      ],
      validate: (value, values) =>
        value === 'etc1s' && DATA_SLOTS.includes(String(values.slot))
          ? 'ETC1S is for colour slots only'
          : null,
    },
    {
      key: 'repeat',
      jsonPath: 'texOpts.wrapS',
      kind: 'toggle',
      label: 'Tiles',
      hint: 'REPEAT wrapping both ways (a texture set’s and a tiling material’s need it)',
      default: true,
    },
    {
      key: 'flipY',
      jsonPath: 'texOpts.flipY',
      kind: 'toggle',
      label: 'Flip Y',
      hint: 'three’s default; off for an image already flipped (a glTF’s)',
      default: true,
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/textures/',
  // The toolkit has a folder per texture
  suggestedFolders: (ctx) => [
    'src/app/textures/',
    ...(ctx.id ? [`src/toolkit/textures/${ctx.id}/`] : []),
  ],
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.texture.json`,
      json: {
        id: ctx.id,
        ...(values.fileName ? { fileName: toJsonFileName(ctx.folder, values.fileName) } : {}),
        texOpts: {
          ...(values.repeat ? { wrapS: 'REPEAT', wrapT: 'REPEAT' } : {}),
          colorSpace: values.colorSpace,
          ...(values.flipY ? {} : { flipY: false }),
        },
        ...toOptimize(values),
      },
    },
  ],
};
