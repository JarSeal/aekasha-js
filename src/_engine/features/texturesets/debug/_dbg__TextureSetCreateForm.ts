// The texture set's create form (p843 D1): its category, tile size and height scale, then its
// textures (one packing, a texture id per slot) or a procedural generator (picked from the dev
// index's generator modules, `<id>.generator.ts` anywhere under `src/`), its seed, bake size and
// packing. The surface defaults and a second packing are edited in the JSON. Pure (types and the
// schema's constants): the forms' test (`devTools/gather/createForms.test.ts`) runs it against the
// texture set schema. `_dbg__TextureSets.ts` registers it with the Assets tab's id.
import type { CreateField, CreateFormDef } from '../../../debug/CreateForms';
import {
  TEXTURE_SET_CATEGORIES,
  TEXTURE_SET_PACKINGS,
  type TextureSetCategory,
  type TextureSetPacking,
} from '../../../schemas/TextureSetSchema';

/** The texture set form's values (a slot's texture id under the slot's name) */
type TextureSetCreateValues = {
  category: TextureSetCategory;
  tileWidth: number;
  tileHeight: number;
  heightScale: number;
  source: 'PACKINGS' | 'PROCEDURAL';
  packing: TextureSetPacking;
  generator: string;
  seed: number;
  size: number;
} & Partial<Record<string, unknown>>;

const PACKING_OPTIONS = [
  { value: 'LITE', label: 'Lite (2)' },
  { value: 'FULL', label: 'Full (3)' },
  { value: 'MINIMAL', label: 'Minimal (1)' },
];

/** What a slot's texture holds, for its hint */
const SLOT_HINTS: Record<string, string> = {
  albedoHeight: 'RGB albedo (sRGB), A height',
  normal: 'RGB the tangent-space normal (OpenGL, +Y)',
  orm: 'R occlusion, G roughness, B metalness',
  albedoRough: 'RGB albedo × AO (sRGB), A roughness',
  normalHeight: 'RG the normal’s X and Y, B height',
};

/** A packing's slots as texture pickers (a slot two packings have shares its key and value) */
const getSlotFields = (packing: TextureSetPacking): CreateField[] =>
  TEXTURE_SET_PACKINGS[packing].map((slot) => ({
    key: slot,
    jsonPath: `packings.${packing}.${slot}`,
    kind: 'ref',
    ref: 'texture',
    label: slot,
    hint: SLOT_HINTS[slot],
    required: true,
  }));

const toLabel = (category: string) => category.charAt(0) + category.slice(1).toLowerCase();

/** The JSON's textures or generator */
const toSource = (values: TextureSetCreateValues) => {
  const { packing } = values;
  if (values.source === 'PROCEDURAL') {
    return {
      procedural: {
        generator: values.generator,
        ...(values.seed ? { seed: values.seed } : {}),
        size: values.size,
        packing,
      },
    };
  }
  const slots = TEXTURE_SET_PACKINGS[packing].map((slot) => [slot, values[slot] ?? '']);
  return { packings: { [packing]: Object.fromEntries(slots) } };
};

/** The Create dialog's form of a `*.textureSet.json`. */
export const textureSetCreateForm: CreateFormDef<TextureSetCreateValues> = {
  type: 'textureSet',
  label: 'Texture set',
  group: 'TEXTURES_AND_MATERIALS',
  icon: 'assets',
  idSpace: 'textureSet',
  suffix: '.textureSet.json',
  schema: 'textureSet',
  fields: [
    {
      key: 'category',
      jsonPath: 'category',
      kind: 'select',
      label: 'Category',
      hint: 'The terrain tools’ defaults and its wet response',
      options: TEXTURE_SET_CATEGORIES.map((value) => ({ value, label: toLabel(value) })),
      default: 'OTHER',
    },
    {
      key: 'tileWidth',
      jsonPath: 'physicalSize.0',
      kind: 'number',
      label: 'Tile width (m)',
      min: 0.01,
      step: 0.1,
      default: 2,
    },
    {
      key: 'tileHeight',
      jsonPath: 'physicalSize.1',
      kind: 'number',
      label: 'Tile height (m)',
      hint: 'The metres one tile covers',
      min: 0.01,
      step: 0.1,
      default: 2,
    },
    {
      key: 'heightScale',
      jsonPath: 'heightScale',
      kind: 'number',
      label: 'Height scale (m)',
      hint: 'The metres of relief a height of 1 stands for',
      min: 0,
      step: 0.01,
      default: 0.03,
    },
    {
      key: 'source',
      jsonPath: 'packings',
      kind: 'variant',
      label: 'Made from',
      options: [
        { value: 'PACKINGS', label: 'Textures' },
        { value: 'PROCEDURAL', label: 'Generator' },
      ],
      variants: {
        PACKINGS: [
          {
            key: 'packing',
            jsonPath: 'packings',
            kind: 'variant',
            label: 'Packing',
            hint: 'The textures per surface; another packing is added in the JSON',
            options: PACKING_OPTIONS,
            variants: {
              LITE: getSlotFields('LITE'),
              FULL: getSlotFields('FULL'),
              MINIMAL: getSlotFields('MINIMAL'),
            },
          },
        ],
        PROCEDURAL: [
          {
            key: 'generator',
            jsonPath: 'procedural.generator',
            kind: 'ref',
            ref: 'textureSetGenerator',
            label: 'Generator',
            hint: 'A <id>.generator.ts module; its params take their defaults (edited in the JSON)',
            required: true,
          },
          { key: 'seed', jsonPath: 'procedural.seed', kind: 'number', label: 'Seed', step: 1 },
          {
            key: 'size',
            jsonPath: 'procedural.size',
            kind: 'number',
            label: 'Bake size (px)',
            min: 1,
            max: 8192,
            step: 1,
            default: 1024,
          },
          {
            key: 'packing',
            jsonPath: 'procedural.packing',
            kind: 'select',
            label: 'Packing',
            hint: 'The one packing it bakes on load',
            options: PACKING_OPTIONS,
          },
        ],
      },
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/textures/',
  // The toolkit has a folder per texture set
  suggestedFolders: (ctx) => [
    'src/app/textures/',
    ...(ctx.id ? [`src/toolkit/textures/${ctx.id}/`] : []),
  ],
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.textureSet.json`,
      json: {
        id: ctx.id,
        category: values.category,
        physicalSize: [values.tileWidth, values.tileHeight],
        heightScale: values.heightScale,
        ...toSource(values),
      },
    },
  ],
};
