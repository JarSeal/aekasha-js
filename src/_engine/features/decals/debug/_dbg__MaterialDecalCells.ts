// p398 D1: the Decals tab's cell picker: an atlas's cells as thumbnails, cut from one GPU readback
// of its `albedoAlpha` slot (the texture preview's, over a flat light grey), made
// once per slot texture and kept while it is. Only a loaded atlas has them: the copy's decals'
// atlases are (choosing an atlas makes the copy again, which loads it).
import type * as THREE from 'three/webgpu';
import { getTexture } from '../../../kernel/assets/Texture';
import { getTextureAtlasInfo } from '../../../kernel/assets/TextureAtlas';
import { getAtlasSlotTextureId } from '../../../kernel/assets/MaterialInputRefs';
import { renderTexturePreviewAsync } from '../../../kernel/assets/debug/_dbg__TexturePreview';
import { lwarn } from '../../../utils/Logger';
import { DECAL_ATLAS_SLOTS } from '../MaterialDecalRefs';
import styles from './MaterialEditorDecals.module.scss';

/** A thumbnail's side, CSS px (drawn at twice that) */
const THUMB_PX = 48;
/** The readback's largest side: a cell of a 2K atlas keeps about a quarter of its texels */
const PREVIEW_MAX_SIZE = 1024;

const thumbnails = new WeakMap<THREE.Texture, Promise<Map<string, string>>>();

const makeThumbnailsAsync = async (texture: THREE.Texture) => {
  const info = getTextureAtlasInfo(texture);
  const preview = await renderTexturePreviewAsync(texture, { maxSize: PREVIEW_MAX_SIZE });
  const { image } = preview.tiles[0];
  const source = document.createElement('canvas');
  source.width = image.width;
  source.height = image.height;
  source.getContext('2d')?.putImageData(image, 0, 0);
  const side = THUMB_PX * 2;
  const result = new Map<string, string>();
  for (const [cellId, cell] of Object.entries(info?.cells ?? {})) {
    const [u0, v0, u1, v1] = cell.uv;
    // The image's top row first: v = 1 at y = 0
    const sx = u0 * image.width;
    const sy = (1 - v1) * image.height;
    const sw = (u1 - u0) * image.width;
    const sh = (v1 - v0) * image.height;
    const thumb = document.createElement('canvas');
    thumb.width = thumb.height = side;
    const ctx = thumb.getContext('2d');
    if (!ctx || sw <= 0 || sh <= 0) continue;
    // A flat light grey: a checker hid the thin cracks and leaks at this size
    ctx.fillStyle = '#d4d4d4';
    ctx.fillRect(0, 0, side, side);
    const scale = side / Math.max(sw, sh);
    const dw = sw * scale;
    const dh = sh * scale;
    ctx.drawImage(source, sx, sy, sw, sh, (side - dw) / 2, (side - dh) / 2, dw, dh);
    result.set(cellId, thumb.toDataURL('image/png'));
  }
  return result;
};

/** An atlas's cell thumbnails (data URLs by cell), null when its slot isn't loaded. */
const getCellThumbnailsAsync = (atlas: string) => {
  const texture = getTexture(getAtlasSlotTextureId(atlas, DECAL_ATLAS_SLOTS.albedoAlpha));
  if (!texture) return null;
  let made = thumbnails.get(texture);
  if (!made) {
    made = makeThumbnailsAsync(texture);
    thumbnails.set(texture, made);
    // A failed one is made again on the next ask
    made.catch(() => thumbnails.delete(texture));
  }
  return made;
};

/** A decal's cell picker. */
export type DecalCellPickerOpts = {
  atlas: string;
  /** The decal's cell, read on every refresh (the pressed thumbnail). */
  getCell: () => string;
  onPick: (cell: string) => void;
};

/**
 * A grid of the atlas's cells as toggle buttons (the decal's cell pressed), made once its
 * thumbnails are.
 * @returns its element and its refresh (the pressed one)
 */
export const createDecalCellPicker = ({ atlas, getCell, onPick }: DecalCellPickerOpts) => {
  const elem = document.createElement('div');
  elem.className = styles.cells;
  elem.setAttribute('role', 'group');
  elem.setAttribute('aria-label', `Cells of ${atlas}`);
  const buttons = new Map<string, HTMLButtonElement>();
  const refresh = () => {
    const cell = getCell();
    for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(id === cell));
  };
  const status = document.createElement('p');
  status.className = styles.note;
  const made = getCellThumbnailsAsync(atlas);
  status.textContent = made
    ? 'Making the thumbnails…'
    : `"${atlas}" isn't loaded: its decal's copy loads it.`;
  elem.append(status);
  void made
    ?.then((thumbs) => {
      status.remove();
      for (const [id, url] of thumbs) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = styles.cell;
        button.title = id;
        button.setAttribute('aria-label', id);
        const img = document.createElement('img');
        img.src = url;
        img.alt = '';
        img.width = img.height = THUMB_PX;
        button.append(img);
        button.addEventListener('click', () => onPick(id));
        buttons.set(id, button);
        elem.append(button);
      }
      refresh();
    })
    .catch((err: unknown) => {
      status.textContent = `The thumbnails failed: ${err instanceof Error ? err.message : String(err)}`;
      lwarn(`Decals tab: the cell thumbnails of "${atlas}" failed.`, err);
    });
  return { elem, refresh };
};
