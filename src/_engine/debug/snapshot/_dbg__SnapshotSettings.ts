// The snapshot window's settings (p105 D3, D7, D8): their shape and defaults, the localStorage
// round trip, the size presets and the aspect lock, the samples' default, the memory estimate and
// the framing guide's frame.
// Everything here takes the canvas's size as an argument, so it's pure but for the storage.
import { MAX_SNAPSHOT_SIZE } from '../../kernel/render/Snapshot';
import { lsGetItem, lsSetItem } from '../../utils/LocalAndSessionStorage';
import { lwarn } from '../../utils/Logger';
import { DEFAULT_SNAPSHOT_FILE_NAME } from './_dbg__SnapshotFileName';

/** The settings' localStorage key: global, not per scene. */
export const SNAPSHOT_SETTINGS_LS_KEY = 'AEK_debugSnapshot';

/** A width and a height in pixels. */
export type SnapshotSize = { width: number; height: number };

/** The size presets: the canvas's (its drawing buffer, what the screen shows), fixed sizes and
 * `CUSTOM` (the settings' own width and height). */
export type SnapshotSizePreset =
  | 'CANVAS'
  | 'CANVAS_X2'
  | 'HD'
  | 'FULL_HD'
  | 'QHD'
  | 'UHD'
  | 'SQUARE'
  | 'HUB_CARD'
  | 'HUB_HERO'
  | 'CUSTOM';

/** MSAA samples of the direct path: `AUTO` is `takeSnapshotAsync`'s default, 0 past 4K. */
export type SnapshotSamples = 'AUTO' | 0 | 2 | 4;

/** The image formats. */
export type SnapshotFormat = 'PNG' | 'WEBP' | 'JPEG';

/** Where a snapshot goes: the browser's downloads, a picked folder (`_dbg__SnapshotFolder.ts`),
 * the scene's Hub image (`_dbg__HubImage.ts`), only the clipboard (a PNG, no file), or nowhere
 * (shown in the window only, which can still copy, open or download it). */
export type SnapshotDestination = 'DOWNLOADS' | 'FOLDER' | 'HUB_IMAGE' | 'CLIPBOARD' | 'SHOW_ONLY';

/** The snapshot window's settings (`AEK_debugSnapshot`). */
export type SnapshotSettings = {
  preset: SnapshotSizePreset;
  /** `CUSTOM`'s width */
  width: number;
  /** `CUSTOM`'s height */
  height: number;
  /** A width or height typed keeps the aspect */
  lockAspect: boolean;
  /** `ACTIVE` (what renders, the debug camera too) or a camera's app id (Runtime view only) */
  camera: string;
  /** Through the scene's PostFX when it can */
  postFx: boolean;
  /** No background, alpha 0 */
  transparent: boolean;
  /** Keep the debug helpers in the image */
  showHelpers: boolean;
  samples: SnapshotSamples;
  format: SnapshotFormat;
  /** WebP's and JPEG's quality, 0-1 */
  quality: number;
  /** The file name template (`_dbg__SnapshotFileName.ts`) */
  fileName: string;
  destination: SnapshotDestination;
  /** Copy every snapshot to the clipboard as well as saving it (a destination that saves) */
  copyToClipboard: boolean;
  /** Show the snapshot's frame over the canvas while the window is open */
  framingGuide: boolean;
};

/** The settings before anything is changed. */
export const DEFAULT_SNAPSHOT_SETTINGS: Readonly<SnapshotSettings> = {
  preset: 'CANVAS',
  width: 1920,
  height: 1080,
  lockAspect: true,
  camera: 'ACTIVE',
  postFx: true,
  transparent: false,
  showHelpers: false,
  samples: 'AUTO',
  format: 'PNG',
  quality: 0.92,
  fileName: DEFAULT_SNAPSHOT_FILE_NAME,
  destination: 'DOWNLOADS',
  copyToClipboard: false,
  framingGuide: true,
};

/** The Hub's image sizes: an example page's card, the homepage hero's image column */
export const HUB_IMAGE_SIZES = {
  CARD: { width: 1600, height: 1000 },
  HERO: { width: 1560, height: 960 },
} as const;

/** The presets in the select's order, each with its label and fixed size (none: the canvas's or
 * the settings'). */
export const SNAPSHOT_SIZE_PRESETS: readonly {
  id: SnapshotSizePreset;
  label: string;
  size?: SnapshotSize;
}[] = [
  { id: 'CANVAS', label: 'Canvas' },
  { id: 'CANVAS_X2', label: 'Canvas × 2' },
  { id: 'HD', label: 'HD', size: { width: 1280, height: 720 } },
  { id: 'FULL_HD', label: 'Full HD', size: { width: 1920, height: 1080 } },
  { id: 'QHD', label: 'QHD', size: { width: 2560, height: 1440 } },
  { id: 'UHD', label: '4K UHD', size: { width: 3840, height: 2160 } },
  { id: 'SQUARE', label: 'Square', size: { width: 1024, height: 1024 } },
  { id: 'HUB_CARD', label: 'Hub card', size: HUB_IMAGE_SIZES.CARD },
  { id: 'HUB_HERO', label: 'Hub hero', size: HUB_IMAGE_SIZES.HERO },
  { id: 'CUSTOM', label: 'Custom' },
];

/** The formats' types and extensions. */
export const SNAPSHOT_FORMATS: Readonly<
  Record<SnapshotFormat, { label: string; type: string; extension: string }>
> = {
  PNG: { label: 'PNG (byte exact)', type: 'image/png', extension: 'png' },
  WEBP: { label: 'WebP', type: 'image/webp', extension: 'webp' },
  JPEG: { label: 'JPEG', type: 'image/jpeg', extension: 'jpg' },
};

const SAMPLES: readonly SnapshotSamples[] = ['AUTO', 0, 2, 4];
const DESTINATIONS: readonly SnapshotDestination[] = [
  'DOWNLOADS',
  'FOLDER',
  'HUB_IMAGE',
  'CLIPBOARD',
  'SHOW_ONLY',
];

/** A whole size from 1 to `MAX_SNAPSHOT_SIZE`. */
export const clampSnapshotSide = (value: number) =>
  Math.min(MAX_SNAPSHOT_SIZE, Math.max(1, Math.round(Number.isFinite(value) ? value : 1)));

const isSide = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_SNAPSHOT_SIZE;

/**
 * Settings from what localStorage held: each valid field kept, every other one the default's (an
 * older or hand-edited entry never breaks the window).
 */
export const toSnapshotSettings = (raw: unknown): SnapshotSettings => {
  const settings = { ...DEFAULT_SNAPSHOT_SETTINGS };
  if (!raw || typeof raw !== 'object') return settings;
  const r = raw as { [K in keyof SnapshotSettings]?: unknown };
  if (SNAPSHOT_SIZE_PRESETS.some((preset) => preset.id === r.preset)) {
    settings.preset = r.preset as SnapshotSizePreset;
  }
  if (isSide(r.width)) settings.width = r.width;
  if (isSide(r.height)) settings.height = r.height;
  if (typeof r.camera === 'string' && r.camera) settings.camera = r.camera;
  if (SAMPLES.includes(r.samples as SnapshotSamples))
    settings.samples = r.samples as SnapshotSamples;
  if (typeof r.format === 'string' && r.format in SNAPSHOT_FORMATS) {
    settings.format = r.format as SnapshotFormat;
  }
  if (typeof r.quality === 'number' && r.quality >= 0 && r.quality <= 1) {
    settings.quality = r.quality;
  }
  if (typeof r.fileName === 'string') settings.fileName = r.fileName;
  if (DESTINATIONS.includes(r.destination as SnapshotDestination)) {
    settings.destination = r.destination as SnapshotDestination;
  }
  for (const key of [
    'lockAspect',
    'postFx',
    'transparent',
    'showHelpers',
    'copyToClipboard',
    'framingGuide',
  ] as const) {
    const value = r[key];
    if (typeof value === 'boolean') settings[key] = value;
  }
  return settings;
};

/** The saved settings, else the defaults (storage that throws or holds nonsense too). */
export const readSnapshotSettings = (): SnapshotSettings => {
  try {
    return toSnapshotSettings(lsGetItem(SNAPSHOT_SETTINGS_LS_KEY, {}));
  } catch (err) {
    lwarn('The snapshot settings could not be read: the defaults apply.', err);
    return { ...DEFAULT_SNAPSHOT_SETTINGS };
  }
};

/** Saves the settings (a storage that throws only warns: the window keeps them). */
export const writeSnapshotSettings = (settings: SnapshotSettings) => {
  try {
    lsSetItem(SNAPSHOT_SETTINGS_LS_KEY, settings);
  } catch (err) {
    lwarn('The snapshot settings could not be saved.', err);
  }
};

/** Scales a size down to fit `MAX_SNAPSHOT_SIZE`, keeping its aspect. */
const fitMaxSize = ({ width, height }: SnapshotSize): SnapshotSize => {
  const scale = Math.min(1, MAX_SNAPSHOT_SIZE / Math.max(width, height));
  return { width: clampSnapshotSide(width * scale), height: clampSnapshotSide(height * scale) };
};

/** A preset's size: the canvas's (× 2), a fixed one, or `CUSTOM`'s from the settings. */
export const getPresetSize = (
  preset: SnapshotSizePreset,
  settings: Pick<SnapshotSettings, 'width' | 'height'>,
  canvas: SnapshotSize
): SnapshotSize => {
  if (preset === 'CANVAS') return fitMaxSize(canvas);
  if (preset === 'CANVAS_X2')
    return fitMaxSize({ width: canvas.width * 2, height: canvas.height * 2 });
  const fixed = SNAPSHOT_SIZE_PRESETS.find((item) => item.id === preset)?.size;
  return fixed ? { ...fixed } : { width: settings.width, height: settings.height };
};

/** The size a snapshot with these settings has now. */
export const getSnapshotSize = (settings: SnapshotSettings, canvas: SnapshotSize) =>
  getPresetSize(settings.preset, settings, canvas);

/**
 * The settings after a width or height is typed: `CUSTOM` from the size shown, the side set
 * (kept from 1 to `MAX_SNAPSHOT_SIZE`) and, with the aspect lock, the other side following the
 * shown size's aspect (kept in the range too).
 */
export const setSnapshotSide = (
  settings: SnapshotSettings,
  side: 'width' | 'height',
  value: number,
  canvas: SnapshotSize
): SnapshotSettings => {
  const shown = getSnapshotSize(settings, canvas);
  const size = { ...shown, [side]: clampSnapshotSide(value) };
  if (settings.lockAspect) {
    const aspect = shown.width / shown.height;
    if (side === 'width') size.height = clampSnapshotSide(size.width / aspect);
    else size.width = clampSnapshotSide(size.height * aspect);
  }
  return { ...settings, preset: 'CUSTOM', ...size };
};

/** More pixels than this (4K UHD) take no samples by default. */
const AUTO_SAMPLES_MAX_PIXELS = 3840 * 2160;

/** The samples a snapshot takes: `AUTO` is 4 when the renderer antialiases, 0 past 4K or when
 * it doesn't. */
export const resolveSnapshotSamples = (
  samples: SnapshotSamples,
  { width, height }: SnapshotSize,
  isAntialiased: boolean
) => {
  if (samples !== 'AUTO') return samples;
  return isAntialiased && width * height <= AUTO_SAMPLES_MAX_PIXELS ? 4 : 0;
};

/** Past this the window warns about the GPU memory. */
export const SNAPSHOT_MEMORY_WARNING_BYTES = 1024 ** 3;

/**
 * The GPU memory a direct snapshot takes, about: a HalfFloat target (8 bytes a pixel) and the
 * RGBA8 output (4), times the samples. An estimate, not a measurement.
 */
export const estimateSnapshotMemoryBytes = ({ width, height }: SnapshotSize, samples: number) =>
  width * height * (8 + 4) * Math.max(1, samples);

/** Bytes as MB, or GB from 1 GB. */
export const formatSnapshotBytes = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;

/** Aspects closer than this are the same (what a rounded side changes) */
const ASPECT_TOLERANCE = 0.005;

/** The aspect row's text: the image's aspect against the canvas's, and what it shows more or
 * less of (a perspective camera keeps its vertical field of view). */
export const describeSnapshotAspect = (size: SnapshotSize, canvas: SnapshotSize) => {
  const aspect = size.width / size.height;
  const canvasAspect = canvas.width / canvas.height;
  const text = `${aspect.toFixed(2)}, the canvas ${canvasAspect.toFixed(2)}`;
  if (Math.abs(aspect - canvasAspect) < ASPECT_TOLERANCE)
    return `${aspect.toFixed(2)}, as the canvas`;
  return aspect > canvasAspect
    ? `${text}: wider, more at the sides`
    : `${text}: narrower, less at the sides`;
};

/** The snapshot's frame on the canvas (the framing guide's): the same as the canvas's, `NARROWER`
 * with the share of the canvas's width it covers (centred), or `WIDER` with the share of the
 * canvas's width it shows more at each side. */
export type SnapshotFraming =
  | { kind: 'SAME' }
  | { kind: 'NARROWER'; widthShare: number }
  | { kind: 'WIDER'; sideShare: number };

/**
 * Where the snapshot's frame is on the canvas. The camera keeps its vertical extent (a
 * perspective camera's field of view, an orthographic camera's height), so the frame is the
 * canvas's height and only its width changes.
 */
export const getSnapshotFraming = (size: SnapshotSize, canvas: SnapshotSize): SnapshotFraming => {
  const aspect = size.width / size.height;
  const canvasAspect = canvas.width / canvas.height;
  if (Math.abs(aspect - canvasAspect) < ASPECT_TOLERANCE) return { kind: 'SAME' };
  const ratio = aspect / canvasAspect;
  return ratio < 1
    ? { kind: 'NARROWER', widthShare: ratio }
    : { kind: 'WIDER', sideShare: (ratio - 1) / 2 };
};
