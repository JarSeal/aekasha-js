// p843 D7: the id pickers' previews by the row's type, each made when its option first shows (the
// combobox asks then) and its costly part (a GPU thumbnail, a font's load) only once it's on
// screen; the thumbnails and fonts are kept per id for the page's life.
// - texture: its image (the dev index's `previewUrl`), else a thumbnail drawn on the GPU;
// - texture array: its first layer's thumbnail;
// - texture set: its default packing's colour slot as a texture's, else its average colour;
// - font: "Aa Ææ" in its file (`previewUrl`);
// - material: its swatch (its colour, else its texture set's average);
// - anything else, or a preview that fails: its type's icon (its Create form's).
import { getGeneratedAppData } from '../../kernel/scene/Scene';
import { getTextureThumbnailAsync } from '../../kernel/assets/debug/_dbg__TextureThumbnails';
import {
  getMaterialSwatch,
  getTextureSetAverageColor,
  type MaterialSwatchAsset,
} from '../../kernel/assets/debug/_dbg__MaterialSwatch';
import { getSvgIcon, type SvgIconKey } from '../../ui/core/icons/SvgIcon';
import { _getCreateForm } from '../CreateForms';
import type { DevIndexRow } from '../DevFilesProtocol';
import styles from './IdPicker.module.scss';

/** A combobox option's preview */
export type IdPreview = () => Promise<HTMLElement | null>;

/** The icons of the types no Create form gives one */
const TYPE_ICONS: Record<string, SvgIconKey> = {
  textureAtlas: 'texture',
  textureSetGenerator: 'fileCode',
};
const FALLBACK_ICON: SvgIconKey = 'assets';

/** The sample a font's preview writes, a line each */
const FONT_SAMPLE = ['Aa', 'Ææ'];

type GeneratedSets = {
  textureSets?: Record<
    string,
    { defaultPacking?: string; packings?: Record<string, Record<string, string>> }
  >;
  materials?: Record<string, MaterialSwatchAsset>;
};

const getData = () => getGeneratedAppData() as unknown as GeneratedSets;

const createIcon = (type: string) => {
  const elem = document.createElement('span');
  elem.className = styles.icon;
  elem.innerHTML = getSvgIcon(_getCreateForm(type)?.icon ?? TYPE_ICONS[type] ?? FALLBACK_ICON);
  return elem;
};

const createImage = (url: string) => {
  const img = document.createElement('img');
  img.src = url;
  img.alt = '';
  img.loading = 'lazy';
  img.decoding = 'async';
  return img;
};

const createSwatch = (color: string) => {
  const elem = document.createElement('span');
  elem.className = styles.swatch;
  elem.style.background = color;
  return elem;
};

// --- On screen ---

let observer: IntersectionObserver | null = null;
const onShown = new WeakMap<Element, () => void>();

/** Runs once the element is on screen (at once without an IntersectionObserver) */
const whenShown = (elem: Element, run: () => void) => {
  if (typeof IntersectionObserver === 'undefined') {
    run();
    return;
  }
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer?.unobserve(entry.target);
      const shown = onShown.get(entry.target);
      onShown.delete(entry.target);
      shown?.();
    }
  });
  onShown.set(elem, run);
  observer.observe(elem);
};

/** A holder shown at once, filled by `makeAsync` once it's on screen (the type's icon on null) */
const createLazy =
  (type: string, makeAsync: () => Promise<HTMLElement | null>): IdPreview =>
  () => {
    const holder = document.createElement('span');
    holder.className = styles.preview;
    whenShown(holder, () => {
      void makeAsync().then(
        (elem) => holder.replaceChildren(elem ?? createIcon(type)),
        () => holder.replaceChildren(createIcon(type))
      );
    });
    return Promise.resolve(holder);
  };

const now =
  (make: () => HTMLElement): IdPreview =>
  () =>
    Promise.resolve(make());

// --- Textures ---

const makeThumbnailAsync = async (id: string) => {
  const url = await getTextureThumbnailAsync(id);
  return url ? createImage(url) : null;
};

/** A texture set's colour slot's texture id: its default packing's (else its first's) first
 * `albedo*` slot */
const getSetAlbedoId = (setId: string) => {
  const set = getData().textureSets?.[setId];
  const packings = set?.packings ?? {};
  const slots = packings[set?.defaultPacking ?? ''] ?? Object.values(packings)[0] ?? {};
  const slot = Object.keys(slots).find((key) => key.startsWith('albedo'));
  return slot ? slots[slot] : undefined;
};

const getTextureSetPreview =
  (row: DevIndexRow, index: readonly DevIndexRow[]): IdPreview =>
  () => {
    const albedoId = getSetAlbedoId(row.id);
    const albedoRow = albedoId
      ? index.find((other) => other.type === 'texture' && other.id === albedoId)
      : undefined;
    if (albedoRow?.previewUrl) return Promise.resolve(createImage(albedoRow.previewUrl));
    const average = getTextureSetAverageColor(row.id);
    if (!albedoId) return Promise.resolve(average ? createSwatch(average) : createIcon(row.type));
    return createLazy(row.type, async () => {
      const image = await makeThumbnailAsync(albedoId);
      return image ?? (average ? createSwatch(average) : null);
    })();
  };

const makeMaterialSwatch = (row: DevIndexRow) => {
  const asset = getData().materials?.[row.id];
  const swatch = asset ? getMaterialSwatch(asset) : null;
  return swatch ? createSwatch(swatch) : createIcon(row.type);
};

// --- Fonts ---

const fontFamilies = new Map<string, Promise<string | null>>();

/** The font file's face, added to the document under a family of its own; null when it fails */
const loadFontFamilyAsync = (id: string, url: string) => {
  let family = fontFamilies.get(id);
  if (!family) {
    const name = `aekPreviewFont${fontFamilies.size}`;
    family = new FontFace(name, `url(${JSON.stringify(url)})`).load().then(
      (face) => {
        document.fonts.add(face);
        return name;
      },
      () => null
    );
    fontFamilies.set(id, family);
  }
  return family;
};

const makeFontSampleAsync = async (row: DevIndexRow) => {
  const family = row.previewUrl ? await loadFontFamilyAsync(row.id, row.previewUrl) : null;
  if (!family) return null;
  const elem = document.createElement('span');
  elem.className = styles.fontSample;
  elem.style.fontFamily = `"${family}"`;
  for (const line of FONT_SAMPLE) {
    const lineElem = document.createElement('span');
    lineElem.textContent = line;
    elem.append(lineElem);
  }
  return elem;
};

// ---

/**
 * A dev index row's preview in an id picker (see the module's header): every row gets one, its
 * type's icon at least.
 * @param index the rows it's among (a texture set's colour slot's texture is one of them)
 */
export const getIdPreview = (row: DevIndexRow, index: readonly DevIndexRow[]): IdPreview => {
  switch (row.type) {
    case 'texture':
    case 'textureArray':
      return row.previewUrl
        ? now(() => createImage(row.previewUrl as string))
        : createLazy(row.type, () => makeThumbnailAsync(row.id));
    case 'textureSet':
      return getTextureSetPreview(row, index);
    case 'font':
      return createLazy(row.type, () => makeFontSampleAsync(row));
    case 'material':
      return now(() => makeMaterialSwatch(row));
    default:
      return now(() => createIcon(row.type));
  }
};
