// p392 D7: a font's atlas window (a window kind keyed by the font's id): its figures and its atlas
// at 1:1 in a scrolling box, through a channel picker. The atlas is read back once per window from
// the GPU (`renderTexturePreviewAsync`: a KTX2 atlas can't be drawn into a canvas as it is; the
// target has the atlas's colour space, none, so the bytes are its own; its rows turned over, since
// the preview takes a texture's v as up and a font's atlas has v from the top: p395 Phase 3 found
// every atlas shown upside down) and each channel view is
// made from that copy on the CPU: the RGB median (what the fill's MSDF reads), one channel as grey
// (A is the true SDF of an MTSDF), or the RGB as stored. A dynamic font's window (p395 Phase 3)
// adds its state, read every half second (its pages, its runtime glyphs in use, idle and just
// added, its requests, the kerning file, what didn't come and what was evicted), a view of each
// page (read back again by a button: glyphs land on them) and "Evict idle glyphs".
import type * as THREE from 'three/webgpu';
import { CMP } from '../../../ui/core/CMP';
import type { CMPHandle } from '../../../ui/core/CMPTypes';
import { lerror } from '../../../utils/Logger';
import {
  createDebugWindowGrid,
  getInfoRowItem,
  getNoteItem,
  getReasonedButtonItem,
} from '../../../debug/_dbg__DebugWindowGrid';
import type { PropertyGridItem } from '../../../ui/forms/PropertyGridItems';
import {
  getDraggableWindowsOfKind,
  getKindWindowId,
  toggleDraggableWindow,
} from '../../../ui/overlays/windows/DraggableWindow';
import { renderTexturePreviewAsync } from '../../../kernel/assets/debug/_dbg__TexturePreview';
import { evictIdleDynamicGlyphs } from '../DynamicFonts';
import { getFont, type FontData } from '../Fonts';
import { getDynamicFontDebugInfo, type DynamicFontDebugInfo } from './_dbg__DynamicFontInfo';
import styles from './TextDebug.module.scss';

/** The font atlas windows' kind. */
export const TEXT_ATLAS_WINDOW_KIND = 'textFontAtlas';

/** What the atlas view shows of each texel. */
export const ATLAS_CHANNELS = ['MEDIAN', 'R', 'G', 'B', 'A', 'RGB'] as const;
/** One of {@link ATLAS_CHANNELS}. */
export type AtlasChannel = (typeof ATLAS_CHANNELS)[number];

const CHANNEL_LABELS: Record<AtlasChannel, string> = {
  MEDIAN: 'RGB median',
  R: 'R',
  G: 'G',
  B: 'B',
  A: 'A (true SDF)',
  RGB: 'RGB',
};

/** The channel each open window shows, by font id (kept while the page lives) */
const channels = new Map<string, AtlasChannel>();
/** The view each open window shows, by font id: -1 the atlas, else a dynamic font's page */
const views = new Map<string, number>();

/** A dynamic font's window's figures and lists are read this often (ms) */
const DYNAMIC_REFRESH_MS = 500;
/** The characters a list names at most */
const LISTED_CHARACTERS = 32;

/** Code points as their characters, the first `LISTED_CHARACTERS` and the rest counted */
export const formatCharacters = (codePoints: readonly number[]) => {
  if (!codePoints.length) return 'None';
  const listed = codePoints
    .slice(0, LISTED_CHARACTERS)
    .map((codePoint) => String.fromCodePoint(codePoint))
    .join(' ');
  const more = codePoints.length - LISTED_CHARACTERS;
  return more > 0 ? `${listed} and ${more} more` : listed;
};

const KERNING_LABELS: Record<DynamicFontDebugInfo['kerning'], string> = {
  NO_FILE: 'None: its runtime glyphs aren’t kerned',
  NOT_LOADED: 'Not loaded: it loads with the first request',
  LOADING: 'Loading (the first tiles wait for it)',
  LOADED: 'Loaded',
  FAILED: 'Didn’t load: its runtime glyphs aren’t kerned',
};

/** A dynamic font's figures, by row label: what its window shows */
export const getDynamicFontFigures = (font: FontData, info: DynamicFontDebugInfo) => ({
  Glyphs: `${font.staticGlyphCount} in the atlas, ${info.runtimeGlyphs} made at runtime`,
  Pages: info.pages
    ? `${info.pageCount} of ${info.maxPages}, ${info.pageSize} × ${info.pageSize}`
    : `None yet: its first text makes them (${info.maxPages} at most)`,
  'On the pages': `${info.onPages}: ${info.inUse} in use, ${info.idle} idle, ${info.fresh} just added`,
  Requests: info.isBroken
    ? 'None: its subset didn’t load'
    : `${info.queued.length} queued, ${info.inFlight} in flight, ${info.arrived} waiting to land`,
  'Kerning file': KERNING_LABELS[info.kerning],
  Evicted: String(info.evictedCount),
});

const median = (r: number, g: number, b: number) =>
  Math.max(Math.min(r, g), Math.min(Math.max(r, g), b));

/**
 * The atlas's RGBA texels (`src`) as `channel` shows them, opaque, into `out` (as long): the
 * median or one channel as grey, or the RGB as it is. A one-channel (`SDF`) atlas's red is its
 * distance whatever the channel.
 */
export const toAtlasView = (
  src: Uint8ClampedArray,
  channel: AtlasChannel,
  isSingleChannel: boolean,
  out: Uint8ClampedArray
) => {
  for (let i = 0; i < src.length; i += 4) {
    const r = src[i];
    const g = src[i + 1];
    const b = src[i + 2];
    let grey: number;
    if (isSingleChannel) grey = r;
    else if (channel === 'MEDIAN') grey = median(r, g, b);
    else if (channel === 'R') grey = r;
    else if (channel === 'G') grey = g;
    else if (channel === 'B') grey = b;
    else if (channel === 'A') grey = src[i + 3];
    else grey = -1;
    out[i] = grey < 0 ? r : grey;
    out[i + 1] = grey < 0 ? g : grey;
    out[i + 2] = grey < 0 ? b : grey;
    out[i + 3] = 255;
  }
  return out;
};

/** What the view reads back: the atlas, or a dynamic font's page (a layer of its pages) */
type AtlasSource = { texture: THREE.Texture; layer?: number; width: number; height: number };

/** The view's source: the atlas, a dynamic font's page, or null for a page not made yet */
const getViewSource = (font: FontData, view: number): AtlasSource | null => {
  if (view < 0) return { texture: font.atlas, width: font.atlasWidth, height: font.atlasHeight };
  const info = getDynamicFontDebugInfo(font);
  if (!info?.pages || view >= info.pageCount) return null;
  return { texture: info.pages, layer: view, width: info.pageSize, height: info.pageSize };
};

/**
 * Turns an image's rows over in place: the preview's read-back of a texture whose v is from the
 * top (a font's atlas and pages) comes out upside down.
 */
export const flipImageRows = (data: Uint8ClampedArray, width: number, height: number) => {
  const rowBytes = width * 4;
  const row = new Uint8ClampedArray(rowBytes);
  for (let top = 0, bottom = height - 1; top < bottom; top++, bottom--) {
    const a = top * rowBytes;
    const b = bottom * rowBytes;
    row.set(data.subarray(a, a + rowBytes));
    data.copyWithin(a, b, b + rowBytes);
    data.set(row, b);
  }
  return data;
};

/** The canvas at 1:1 in its scrolling box, drawn once the read-back lands; `read` reads the
 * view's source back again (another view, a page glyphs landed on) */
const buildAtlasView = (
  container: CMPHandle,
  font: FontData,
  getChannel: () => AtlasChannel,
  getView: () => number
) => {
  const box = container.add({ class: styles.atlasBox, attr: { tabindex: '0' } });
  const canvas = box.add({ tag: 'canvas', class: styles.atlasCanvas, attr: { role: 'img' } });
  const elem = canvas.elem as HTMLCanvasElement;
  let source: ImageData | null = null;
  let shown: AtlasChannel | null = null;
  let isRemoved = false;
  /** The latest read: an earlier one landing after it is dropped */
  let readCount = 0;
  const draw = () => {
    const channel = getChannel();
    if (!source || channel === shown || isRemoved) return;
    shown = channel;
    const view = new ImageData(source.width, source.height);
    toAtlasView(source.data, channel, font.type === 'SDF', view.data);
    elem.getContext('2d')?.putImageData(view, 0, 0);
  };
  const read = () => {
    const view = getView();
    const from = getViewSource(font, view);
    const read = ++readCount;
    source = null;
    shown = null;
    const width = from?.width ?? 0;
    const height = from?.height ?? 0;
    canvas.updateAttr({
      width: String(width),
      height: String(height),
      'aria-label':
        view < 0
          ? `The ${font.id} atlas, ${width} × ${height}`
          : `The ${font.id} dynamic page ${view}, ${width} × ${height}`,
    });
    if (!from) return;
    renderTexturePreviewAsync(from.texture, {
      maxSize: Math.max(width, height),
      ...(from.layer === undefined ? {} : { layers: [from.layer] }),
    }).then(
      (preview) => {
        if (read !== readCount || isRemoved) return;
        source = preview.tiles[0]?.image ?? null;
        if (source) flipImageRows(source.data, source.width, source.height);
        draw();
      },
      (error: unknown) =>
        lerror(`[Text] The ${font.id} atlas couldn't be read back: ${String(error)}`)
    );
  };
  read();
  return {
    draw,
    read,
    remove: () => {
      isRemoved = true;
    },
  };
};

/** A dynamic font's rows: its figures and lists (read on the window's refresh), the view's page
 * picker, a read-back button and "Evict idle glyphs" */
const getDynamicItems = (
  font: FontData,
  maxPages: number,
  getView: () => number,
  onView: () => void,
  onEvict: () => void
): PropertyGridItem[] => {
  const info = () => getDynamicFontDebugInfo(font);
  const figure = (label: keyof ReturnType<typeof getDynamicFontFigures>): PropertyGridItem => ({
    label,
    get: () => {
      const current = info();
      return current ? getDynamicFontFigures(font, current)[label] : 'Disposed';
    },
    readonly: true,
    interval: 'refresh',
  });
  const list = (
    label: string,
    pick: (current: DynamicFontDebugInfo) => readonly number[]
  ): PropertyGridItem => ({
    label,
    get: () => {
      const current = info();
      return current ? formatCharacters(pick(current)) : 'None';
    },
    readonly: true,
    interval: 'refresh',
  });
  return [
    { type: 'separator' },
    getNoteItem(
      'Dynamic: the glyphs its atlas lacks are made at runtime onto its pages; full pages evict the longest idle ones (no text or pool draws them).'
    ),
    figure('Glyphs'),
    figure('Pages'),
    figure('On the pages'),
    figure('Requests'),
    figure('Kerning file'),
    figure('Evicted'),
    list('Queued', (current) => current.queued),
    list('Evicted lately', (current) => current.recentEvicted),
    list('No room', (current) => current.noRoom),
    list('Not in its subset', (current) => current.failed),
    getReasonedButtonItem({
      title: 'Evict idle glyphs',
      getDisabledReason: () => {
        const current = info();
        if (!current?.pages) return 'It has no pages yet.';
        return current.idle ? null : 'No glyph is idle.';
      },
      onClick: () => {
        evictIdleDynamicGlyphs(font);
        onEvict();
      },
    }),
    { type: 'separator' },
    {
      label: 'Show',
      get: getView,
      set: (view) => views.set(font.id, Number(view)),
      onChange: onView,
      options: [
        { text: 'Atlas', value: -1 },
        ...Array.from({ length: maxPages }, (_, page) => ({
          text: page ? `Page ${page}` : 'Page 0 (the atlas in its corner)',
          value: page,
        })),
      ],
      hint: 'A page is read back when shown, and again by Read back.',
    },
    getNoteItem(() => {
      const view = getView();
      return view >= 0 && !getViewSource(font, view) ? 'This page isn’t made yet.' : '';
    }),
    getReasonedButtonItem({
      title: 'Read back',
      getDisabledReason: () => null,
      onClick: onView,
    }),
  ];
};

/** A font's atlas window's content (the kind's), or a line saying the font isn't loaded. */
export const createTextAtlasContent = (data?: { [key: string]: unknown }) => {
  const fontId = String(data?.id);
  const font = getFont(fontId);
  if (!font) return CMP({ text: `The font "${fontId}" isn't loaded.` });
  let view: ReturnType<typeof buildAtlasView> | null = null;
  const getChannel = () => channels.get(fontId) ?? 'MEDIAN';
  const dynamic = getDynamicFontDebugInfo(font);
  const getView = () => (dynamic ? views.get(fontId) ?? -1 : -1);
  let timer: ReturnType<typeof setInterval> | undefined;
  const { cmp, grid } = createDebugWindowGrid({
    items: [
      getInfoRowItem('Type', font.type),
      getInfoRowItem('Atlas', `${font.atlasWidth} × ${font.atlasHeight}`),
      getInfoRowItem('Glyph size', `${font.size} px, range ${font.pxRange} px`),
      ...(dynamic ? [] : [getInfoRowItem('Glyphs', String(font.glyphCount))]),
      getInfoRowItem('Kerning pairs', String(font.kerning.size)),
      getInfoRowItem('Line height', `${font.metrics.lineHeight} em`),
      ...(dynamic
        ? getDynamicItems(
            font,
            dynamic.maxPages,
            getView,
            () => {
              view?.read();
              grid.refresh();
            },
            () => grid.refresh()
          )
        : []),
      {
        label: 'Channel',
        get: getChannel,
        set: (channel) => channels.set(fontId, channel as AtlasChannel),
        onChange: () => view?.draw(),
        options: ATLAS_CHANNELS.map((value) => ({ text: CHANNEL_LABELS[value], value })),
        disabled: font.type === 'SDF',
        hint: 'At 1:1. The median is what the fill reads; A is an MTSDF’s true distance.',
      },
      {
        type: 'custom',
        build: (container) => {
          view = buildAtlasView(container, font, getChannel, getView);
        },
      },
    ],
    onRemove: () => {
      clearInterval(timer);
      view?.remove();
    },
  });
  if (dynamic) timer = setInterval(() => grid.refresh(), DYNAMIC_REFRESH_MS);
  return cmp;
};

/** The open atlas windows' font ids (the Text tab's selected font rows). */
export const getOpenAtlasWindowIds = () =>
  getDraggableWindowsOfKind(TEXT_ATLAS_WINDOW_KIND).map((win) => String(win.data?.id));

/** Opens a font's atlas window, brings it to the front, or closes it when it's on top. */
export const toggleTextAtlasWindow = (fontId: string) =>
  toggleDraggableWindow({
    id: getKindWindowId(TEXT_ATLAS_WINDOW_KIND, fontId),
    kind: TEXT_ATLAS_WINDOW_KIND,
    title: `Font atlas: ${fontId}`,
    icon: 'text',
    isDebugWindow: true,
    data: { id: fontId },
    closeOnSceneChange: true,
    saveToLS: true,
  });
