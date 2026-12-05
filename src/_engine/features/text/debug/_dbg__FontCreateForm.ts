// The font's create form (p843 D4): a JSON over a font file already in the repo (a second one over
// a font another JSON names, with another charset or size): its file, name, atlas type, glyph size,
// distance range and character sets, and whether it collects what scenes write. A new font file
// comes in with `yarn importFont`, which checks it, copies it and writes its licence note: the dev
// file server writes no font file. Its dry run refuses what `importFont` refuses (the commit's font
// checks, `devTools/fonts/fontChecks.ts`). The JSON has every default filled in, as `importFont`
// writes it. Pure (types and the schema's constants): the forms' test
// (`devTools/gather/createForms.test.ts`) runs it against the font schema. `_dbg__TextTab.ts`
// registers it with the Text and Assets tabs' ids.
import type { CreateFormDef } from '../../../debug/CreateForms';
import { getJsonRelativePath } from '../../../debug/create/_dbg__CreateFiles';
import {
  FONT_CHARSET_PRESETS,
  FONT_DEFAULTS,
  FONT_SOURCE_EXTENSIONS,
  type FontCharsetPreset,
  type FontType,
} from '../FontSchema';

/** The font form's values (`fileName` repo-relative, as the file field picks it) */
type FontCreateValues = {
  fileName: string;
  name: string;
  type: FontType;
  size: number;
  pxRange: number;
  presets: FontCharsetPreset[];
  collectFromScenes: boolean;
};

const TYPE_LABELS: Record<FontType, string> = {
  MTSDF: 'MTSDF (sharp corners, soft outlines, glows and shadows)',
  MSDF: 'MSDF (sharp corners only)',
  SDF: 'SDF (one channel: rounded corners, the smallest atlas)',
};

/** The folders of the fonts the index has: a font file another JSON names is there */
const getFontFolders = (index: readonly { type: string; sourcePath: string }[]) =>
  index
    .filter((row) => row.type === 'font')
    .map((row) => row.sourcePath.slice(0, row.sourcePath.lastIndexOf('/') + 1));

/** The Create dialog's form of a `*.font.json`. */
export const fontCreateForm: CreateFormDef<FontCreateValues> = {
  type: 'font',
  label: 'Font',
  group: 'TEXT',
  icon: 'text',
  idSpace: 'font',
  suffix: '.font.json',
  schema: 'font',
  fields: [
    {
      key: 'fileName',
      jsonPath: 'fileName',
      kind: 'file',
      label: 'Font file',
      hint: 'A static TTF, OTF or WOFF in the folder, or its path from the repo root. A new font file comes in with yarn importFont <file>',
      extensions: FONT_SOURCE_EXTENSIONS,
      required: true,
      validate: (value) =>
        String(value ?? '').startsWith('/') ? 'A file in the repo, from the repo root' : null,
    },
    {
      key: 'name',
      jsonPath: 'name',
      kind: 'text',
      label: 'Name',
      hint: 'For people: the Text tab and the id pickers (IBM Plex Sans Medium)',
    },
    {
      key: 'type',
      jsonPath: 'type',
      kind: 'select',
      label: 'Atlas type',
      options: (['MTSDF', 'MSDF', 'SDF'] as const).map((value) => ({
        value,
        label: TYPE_LABELS[value],
      })),
      default: FONT_DEFAULTS.type,
    },
    {
      key: 'size',
      jsonPath: 'size',
      kind: 'number',
      label: 'Glyph size (px)',
      hint: 'The em’s size in atlas pixels',
      min: 8,
      max: 512,
      step: 1,
      default: FONT_DEFAULTS.size,
    },
    {
      key: 'pxRange',
      jsonPath: 'pxRange',
      kind: 'number',
      label: 'Distance range (px)',
      hint: 'Its full width in atlas pixels: wider takes thicker outlines and glows (16: 0.15 em of reach at 48 px)',
      min: 1,
      max: 64,
      step: 1,
      default: FONT_DEFAULTS.pxRange,
      validate: (value, values) =>
        Number(value) >= Number(values.size) ? 'Smaller than the glyph size' : null,
    },
    {
      key: 'presets',
      jsonPath: 'charset.presets',
      kind: 'multiSelect',
      label: 'Character sets',
      hint: 'In the atlas, with space and the fallback glyph; one the font lacks part of is warned at the encode',
      options: FONT_CHARSET_PRESETS.map((value) => ({ value, label: value })),
      default: [...FONT_DEFAULTS.charset.presets],
      validate: (value, values) =>
        (value as string[]).length || values.collectFromScenes
          ? null
          : 'Choose a set, or collect the characters from scenes',
    },
    {
      key: 'collectFromScenes',
      jsonPath: 'charset.collectFromScenes',
      kind: 'toggle',
      label: 'Collect from scenes',
      hint: 'Adds every character a scene’s texts write in it; a new one makes the font stale until yarn assets --only <id>',
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/fonts/',
  // A font's folder (`yarn importFont`'s), the other fonts' (their files are there)
  suggestedFolders: (ctx) => [
    ...(ctx.id ? [`src/app/fonts/${ctx.id}/`] : []),
    ...new Set(getFontFolders(ctx.index)),
  ],
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.font.json`,
      json: {
        id: ctx.id,
        ...(values.name.trim() ? { name: values.name.trim() } : {}),
        ...(values.fileName ? { fileName: getJsonRelativePath(ctx.folder, values.fileName) } : {}),
        type: values.type,
        size: values.size,
        pxRange: values.pxRange,
        charset: {
          presets: values.presets,
          chars: FONT_DEFAULTS.charset.chars,
          charsFromFiles: [],
          collectFromScenes: values.collectFromScenes,
        },
        fallbackGlyph: FONT_DEFAULTS.fallbackGlyph,
        kerning: FONT_DEFAULTS.kerning,
        atlas: { ...FONT_DEFAULTS.atlas },
      },
    },
  ],
  sceneList: 'fonts',
};
