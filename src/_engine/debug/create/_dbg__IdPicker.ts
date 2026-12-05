// The debugger's id picker (p842 D4): the UI kit's combobox over the dev index's rows of a type,
// each an option labelled by its name (else its id), described `id · path`, found by its id and
// its path's folders too, with the texture rows' image as a preview.
import { getGeneratedAppData } from '../../kernel/scene/Scene';
import {
  createComboboxField,
  type ComboboxField,
  type ComboboxFieldProps,
  type ComboboxOption,
} from '../../ui/forms/combobox/ComboboxField';
import { DEV_INDEX_KEY, type DevIndexRow } from '../DevFilesProtocol';

/** The development data's dev index (empty without one: production data, data gathered before
 * it) */
export const getDevIndex = (): readonly DevIndexRow[] => {
  const index = (getGeneratedAppData() as unknown as Record<string, unknown>)[DEV_INDEX_KEY];
  return Array.isArray(index) ? (index as DevIndexRow[]) : [];
};

const toList = (value: string | readonly string[]) =>
  typeof value === 'string' ? [value] : [...value];

/** A row's preview: its image, drawn in the option's slot (decorative: the label names it) */
const createPreview = (url: string) => () => {
  const img = document.createElement('img');
  img.src = url;
  img.alt = '';
  img.loading = 'lazy';
  img.decoding = 'async';
  return Promise.resolve(img);
};

/** A path's folders, for a query (`src/app/scenes/forest/x.texture.json` → `scenes`, `forest`) */
const getFolderWords = (path: string) =>
  path
    .split('/')
    .slice(0, -1)
    .filter((part) => part !== 'src');

/**
 * The options of the index's rows of the types: a source-only texture left out (no scene or
 * material may name it) unless `includeSourceOnly` (a texture array's layers), grouped by type
 * when there are several.
 */
export const getIdOptions = (
  index: readonly DevIndexRow[],
  types: string | readonly string[],
  includeSourceOnly = false
): ComboboxOption[] => {
  const typeList = toList(types);
  const isGrouped = typeList.length > 1;
  const options: ComboboxOption[] = [];
  for (const row of index) {
    if (!typeList.includes(row.type) || (row.sourceOnly && !includeSourceOnly)) continue;
    options.push({
      value: row.id,
      label: row.name || row.id,
      description: `${row.id} · ${row.sourcePath}`,
      keywords: [row.id, ...getFolderWords(row.sourcePath)],
      ...(isGrouped ? { group: row.type } : {}),
      ...(row.previewUrl ? { preview: createPreview(row.previewUrl) } : {}),
    });
  }
  return options;
};

/**
 * What {@link createIdPicker} makes an id picker from: a combobox field's props, its options the
 * dev index's rows of `type`.
 * @template M whether it picks several ids
 */
export type IdPickerProps<M extends boolean = false> = Omit<ComboboxFieldProps<M>, 'options'> & {
  /** The dev index type(s) it offers (`texture`, or `['texture', 'textureArray']`) */
  type: string | readonly string[];
  /** Offers the source-only textures too (a texture array's layers) */
  includeSourceOnly?: boolean;
  /** The rows (default: the development data's index) */
  getIndex?: () => readonly DevIndexRow[];
};

/**
 * Creates an id picker: a combobox field of the dev index's ids of a type, read on every open (the
 * options built again only when the index changes). `allowCustom` keeps an id the index doesn't
 * know yet, marked "not in the index".
 * @template M whether it picks several ids
 */
export const createIdPicker = <M extends boolean = false>({
  type,
  includeSourceOnly = false,
  getIndex = getDevIndex,
  ...props
}: IdPickerProps<M>): ComboboxField<M> => {
  let lastIndex: readonly DevIndexRow[] | null = null;
  let options: ComboboxOption[] = [];
  return createComboboxField<M>({
    notFoundText: 'not in the index',
    ...(props as Omit<ComboboxFieldProps<M>, 'options'>),
    options: () => {
      const index = getIndex();
      if (index !== lastIndex) {
        lastIndex = index;
        options = getIdOptions(index, type, includeSourceOnly);
      }
      return options;
    },
  } as ComboboxFieldProps<M>);
};
