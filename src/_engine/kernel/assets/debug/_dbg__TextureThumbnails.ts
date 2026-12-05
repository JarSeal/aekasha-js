// p843 D7: the id pickers' texture thumbnails, for a texture the browser can't draw in an `<img>`
// (a KTX2 output): drawn on the GPU (`renderTexturePreviewAsync`) and kept as a PNG data URL per
// id for the page's life. A registered texture is drawn as it is; one that isn't is loaded
// without registering it, drawn and disposed, unless the scene registered it while it waited. At
// most two run at a time, so a picker's list opening doesn't stall the frame.
import type * as THREE from 'three/webgpu';
import { findTextureDeclaration } from '../MaterialDependencies';
import { applyTexOpts, getTexture, loadTextureFileAsync, resolveTextureUrl } from '../Texture';
import {
  getTextureLevelCount,
  getTextureLevelSize,
  renderTexturePreviewAsync,
} from './_dbg__TexturePreview';

/** A thumbnail's largest side in px: the pickers' 32 px slot at twice that */
export const THUMBNAIL_SIZE = 64;
/** The jobs running at once (a load, a draw and a readback each) */
export const THUMBNAIL_JOBS_AT_ONCE = 2;

/** Jobs run in their order, at most `maxRunning` at a time. */
export const createJobQueue = (maxRunning: number) => {
  const waiting: (() => void)[] = [];
  let running = 0;
  const next = () => {
    if (running >= maxRunning) return;
    const start = waiting.shift();
    if (start) start();
  };
  return {
    /** Runs the job once a place is free; resolves or rejects as it does. */
    run: <T>(job: () => Promise<T>) =>
      new Promise<T>((resolve, reject) => {
        waiting.push(() => {
          running++;
          job()
            .then(resolve, reject)
            .finally(() => {
              running--;
              next();
            });
        });
        next();
      }),
    getRunning: () => running,
    getWaiting: () => waiting.length,
  };
};

/** What the thumbnails read and do (the engine's own, or a test's) */
export type TextureThumbnailDeps = {
  /** The registered texture with the id */
  getRegistered: (id: string) => THREE.Texture | undefined;
  /** Loads the id's texture without registering it; null when it has no file to load */
  loadAsync: (id: string) => Promise<THREE.Texture | null>;
  /** Draws a texture as a data URL */
  drawAsync: (texture: THREE.Texture) => Promise<string>;
  /** Frees a loaded texture */
  dispose: (texture: THREE.Texture) => void;
};

/**
 * The thumbnails: `getAsync(id)` resolves the id's data URL, or null when it has none (no file
 * to load, or the load or draw failed: kept too, so it isn't tried again).
 */
export const createTextureThumbnails = (
  deps: TextureThumbnailDeps,
  maxRunning = THUMBNAIL_JOBS_AT_ONCE
) => {
  const queue = createJobQueue(maxRunning);
  const made = new Map<string, Promise<string | null>>();
  const makeAsync = async (id: string) => {
    // Read when its turn comes: the scene may have loaded it meanwhile
    const registered = deps.getRegistered(id);
    if (registered) return deps.drawAsync(registered);
    const loaded = await deps.loadAsync(id);
    if (!loaded) return null;
    try {
      return await deps.drawAsync(loaded);
    } finally {
      deps.dispose(loaded);
    }
  };
  return {
    getAsync: (id: string) => {
      let thumbnail = made.get(id);
      if (!thumbnail) {
        thumbnail = queue.run(() => makeAsync(id)).catch(() => null);
        made.set(id, thumbnail);
      }
      return thumbnail;
    },
    queue,
  };
};

/** The level whose larger side is the smallest at least the thumbnail's: drawn without skipping
 * texels (a larger level sampled down aliases) */
const getThumbnailLevel = (texture: THREE.Texture) => {
  const size = getTextureLevelSize(texture, 0);
  const levelCount = getTextureLevelCount(texture);
  if (!size) return 0;
  const level = Math.floor(Math.log2(Math.max(size.width, size.height) / THUMBNAIL_SIZE));
  return Math.min(levelCount - 1, Math.max(0, level));
};

const drawThumbnailAsync = async (texture: THREE.Texture) => {
  const preview = await renderTexturePreviewAsync(texture, {
    level: getThumbnailLevel(texture),
    layers: [0],
    maxSize: THUMBNAIL_SIZE,
  });
  const { image } = preview.tiles[0];
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')?.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
};

/** A declared texture's KTX2 file, loaded with its options; null for anything else (an image is
 * the dev index's `previewUrl`, a pack or a baked texture has no file) */
const loadThumbnailTextureAsync = async (id: string) => {
  const declaration = findTextureDeclaration(id);
  if (!declaration?.__url) return null;
  const url = resolveTextureUrl({
    ...declaration,
    fileName: typeof declaration.fileName === 'string' ? declaration.fileName : undefined,
  });
  if (!/\.ktx2(?:$|[?#])/i.test(url)) return null;
  const { texOpts } = declaration;
  const { texture } = await loadTextureFileAsync(url, { texOpts });
  applyTexOpts(texture, texOpts);
  return texture;
};

let thumbnails: ReturnType<typeof createTextureThumbnails> | null = null;

/** A texture id's thumbnail as a data URL, or null (see {@link createTextureThumbnails}). */
export const getTextureThumbnailAsync = (id: string) => {
  thumbnails ??= createTextureThumbnails({
    getRegistered: getTexture,
    loadAsync: loadThumbnailTextureAsync,
    drawAsync: drawThumbnailAsync,
    dispose: (texture) => texture.dispose(),
  });
  return thumbnails.getAsync(id);
};
