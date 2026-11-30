// p392 D7: a font's atlas window (a window kind keyed by the font's id): its figures and its atlas
// at 1:1 in a scrolling box, through a channel picker. The atlas is read back once per window from
// the GPU (`renderTexturePreviewAsync`: a KTX2 atlas can't be drawn into a canvas as it is; the
// target has the atlas's colour space, none, so the bytes are its own) and each channel view is
// made from that copy on the CPU: the RGB median (what the fill's MSDF reads), one channel as grey
// (A is the true SDF of an MTSDF), or the RGB as stored.
import { CMP } from '../../../ui/core/CMP';
import type { CMPHandle } from '../../../ui/core/CMPTypes';
import { lerror } from '../../../utils/Logger';
import { createDebugWindowGrid, getInfoRowItem } from '../../../debug/_dbg__DebugWindowGrid';
import {
  getDraggableWindowsOfKind,
  getKindWindowId,
  toggleDraggableWindow,
} from '../../../ui/overlays/windows/DraggableWindow';
import { renderTexturePreviewAsync } from '../../../kernel/assets/debug/_dbg__TexturePreview';
import { getFont, type FontData } from '../Fonts';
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

/** The canvas at 1:1 in its scrolling box, drawn once the read-back lands */
const buildAtlasView = (container: CMPHandle, font: FontData, getChannel: () => AtlasChannel) => {
  const box = container.add({ class: styles.atlasBox, attr: { tabindex: '0' } });
  const canvas = box.add({
    tag: 'canvas',
    class: styles.atlasCanvas,
    attr: {
      width: String(font.atlasWidth),
      height: String(font.atlasHeight),
      role: 'img',
      'aria-label': `The ${font.id} atlas, ${font.atlasWidth} × ${font.atlasHeight}`,
    },
  });
  let source: ImageData | null = null;
  let shown: AtlasChannel | null = null;
  let isRemoved = false;
  const draw = () => {
    const channel = getChannel();
    if (!source || channel === shown || isRemoved) return;
    shown = channel;
    const view = new ImageData(source.width, source.height);
    toAtlasView(source.data, channel, font.type === 'SDF', view.data);
    (canvas.elem as HTMLCanvasElement).getContext('2d')?.putImageData(view, 0, 0);
  };
  renderTexturePreviewAsync(font.atlas, {
    maxSize: Math.max(font.atlasWidth, font.atlasHeight),
  }).then(
    (preview) => {
      source = preview.tiles[0]?.image ?? null;
      draw();
    },
    (error: unknown) =>
      lerror(`[Text] The ${font.id} atlas couldn't be read back: ${String(error)}`)
  );
  return {
    draw,
    remove: () => {
      isRemoved = true;
    },
  };
};

/** A font's atlas window's content (the kind's), or a line saying the font isn't loaded. */
export const createTextAtlasContent = (data?: { [key: string]: unknown }) => {
  const fontId = String(data?.id);
  const font = getFont(fontId);
  if (!font) return CMP({ text: `The font "${fontId}" isn't loaded.` });
  let view: ReturnType<typeof buildAtlasView> | null = null;
  const getChannel = () => channels.get(fontId) ?? 'MEDIAN';
  const { cmp } = createDebugWindowGrid({
    items: [
      getInfoRowItem('Type', font.type),
      getInfoRowItem('Atlas', `${font.atlasWidth} × ${font.atlasHeight}`),
      getInfoRowItem('Glyph size', `${font.size} px, range ${font.pxRange} px`),
      getInfoRowItem('Glyphs', String(font.glyphCount)),
      getInfoRowItem('Kerning pairs', String(font.kerning.size)),
      getInfoRowItem('Line height', `${font.metrics.lineHeight} em`),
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
          view = buildAtlasView(container, font, getChannel);
        },
      },
    ],
    onRemove: () => view?.remove(),
  });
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
