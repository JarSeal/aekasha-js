// p398 D1: the Decals tab's UV panel: the stage shape's layout in the active decal's UV set (its
// covered area filled faintly, its islands' borders drawn: where a decal can be placed), each decal of that set as its turned rect over them (the active one
// filled, a tick on its top edge), and the placing gestures on it (a press places the active
// decal's centre and a drag moves it, Shift + drag scales, Alt + drag turns).
import type * as THREE from 'three/webgpu';
import { addDecalPlaceGestures, type DecalGestureField } from './_dbg__MaterialDecalGestures';
import type { MaterialDecalJSON } from './_dbg__MaterialDecalEdits';
import styles from './MaterialEditorDecals.module.scss';

/** What the panel draws and edits. */
export type DecalUvPanelOpts = {
  /** The stage's shown mesh (its geometry's UV sets). */
  getMesh: () => THREE.Mesh | null;
  getDecals: () => readonly MaterialDecalJSON[];
  /** The active decal's index (-1: none). */
  getActiveIndex: () => number;
  /** Writes a field of the active decal. */
  edit: (field: DecalGestureField, value: unknown, last: boolean) => void;
};

/** A UV set's attribute name (`uv`, `uv1`, …) */
export const getUvAttributeName = (set: number) => (set ? `uv${set}` : 'uv');

/** The shape's layout drawn once per geometry, set, size and colour */
const layoutCache = new WeakMap<THREE.BufferGeometry, Map<string, HTMLCanvasElement>>();

const drawLayout = (geometry: THREE.BufferGeometry, set: number, px: number, color: string) => {
  const key = `${set}:${px}:${color}`;
  let byKey = layoutCache.get(geometry);
  const cached = byKey?.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  const uv = geometry.getAttribute(getUvAttributeName(set));
  if (ctx && uv) {
    const index = geometry.getIndex();
    const count = index ? index.count : uv.count;
    const at = (k: number) => (index ? index.getX(k) : k);
    // The covered area, faint: a dense mesh's every edge would fill the panel
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.18;
    ctx.beginPath();
    for (let k = 0; k + 2 < count; k += 3) {
      for (let e = 0; e < 3; e++) {
        const i = at(k + e);
        const x = uv.getX(i) * px;
        const y = (1 - uv.getY(i)) * px;
        if (e === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
    ctx.fill();
    // The islands' borders: the edges only one triangle has (by their UVs, so a seam is a border)
    const edges = new Map<string, { a: number; b: number; count: number }>();
    const key = (i: number) => `${Math.round(uv.getX(i) * 1e5)},${Math.round(uv.getY(i) * 1e5)}`;
    for (let k = 0; k + 2 < count; k += 3) {
      for (let e = 0; e < 3; e++) {
        const a = at(k + e);
        const b = at(k + ((e + 1) % 3));
        const [ka, kb] = [key(a), key(b)];
        if (ka === kb) continue;
        const edgeKey = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        const edge = edges.get(edgeKey);
        if (edge) edge.count++;
        else edges.set(edgeKey, { a, b, count: 1 });
      }
    }
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = Math.max(1, px / 320);
    ctx.beginPath();
    for (const { a, b, count: uses } of edges.values()) {
      if (uses !== 1) continue;
      ctx.moveTo(uv.getX(a) * px, (1 - uv.getY(a)) * px);
      ctx.lineTo(uv.getX(b) * px, (1 - uv.getY(b)) * px);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (!byKey) layoutCache.set(geometry, (byKey = new Map()));
  byKey.set(key, canvas);
  return canvas;
};

/** A decal's rect corners in the panel's px (v up, turned counter-clockwise by its rotation) */
const getCorners = (decal: MaterialDecalJSON, px: number) => {
  const { center, size, rotation = 0 } = decal.uv;
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  return [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
    // The top edge's middle, for the tick
    [0, 0.5],
    [0, 0.62],
  ].map(([x, y]) => {
    const u = center[0] + x * size[0] * c - y * size[1] * s;
    const v = center[1] + x * size[0] * s + y * size[1] * c;
    return [u * px, (1 - v) * px] as const;
  });
};

/**
 * The UV panel: a square canvas the width of the tab (at most 320 CSS px).
 * @returns its element, its redraw (each tab refresh) and its remover
 */
export const createDecalUvPanel = ({
  getMesh,
  getDecals,
  getActiveIndex,
  edit,
}: DecalUvPanelOpts) => {
  const elem = document.createElement('div');
  elem.className = styles.uvPanel;
  const canvas = document.createElement('canvas');
  canvas.className = styles.uvCanvas;
  canvas.setAttribute('role', 'img');
  const caption = document.createElement('p');
  caption.className = styles.note;
  elem.append(canvas, caption);

  const getActive = () => getDecals()[getActiveIndex()] ?? null;
  const draw = () => {
    const decals = getDecals();
    const active = getActive();
    const set = active?.uv.set ?? 0;
    const name = getUvAttributeName(set);
    const geometry = getMesh()?.geometry;
    const hasSet = Boolean(geometry?.getAttribute(name));
    caption.textContent = !geometry
      ? 'No shape on the stage.'
      : !hasSet
        ? `The shape has no ${name}: the decal shows nowhere on it.`
        : `The shape’s ${name}. A press places ${active ? `decal ${getActiveIndex() + 1}` : 'the active decal'}, a drag moves it; Shift + drag scales, Alt + drag turns.`;
    canvas.setAttribute('aria-label', `The decals in the shape’s ${name} layout`);
    const cssSize = canvas.clientWidth;
    if (!cssSize) return;
    const px = Math.round(cssSize * (window.devicePixelRatio || 1));
    if (canvas.width !== px) canvas.width = canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const css = getComputedStyle(canvas);
    const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    const text = token('--aek-text', '#ddd');
    const muted = token('--aek-text-muted', '#999');
    const accent = token('--aek-accent', '#3cf');
    ctx.clearRect(0, 0, px, px);
    if (geometry && hasSet) ctx.drawImage(drawLayout(geometry, set, px, muted), 0, 0);
    ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(1, px / 160);
    decals.forEach((decal) => {
      if ((decal.uv.set ?? 0) !== set) return;
      const isActive = decal === active;
      const [a, b, c, d, top, tick] = getCorners(decal, px);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(c[0], c[1]);
      ctx.lineTo(d[0], d[1]);
      ctx.closePath();
      if (isActive) {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.2;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = isActive ? accent : text;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(top[0], top[1]);
      ctx.lineTo(tick[0], tick[1]);
      ctx.stroke();
    });
  };

  const removeGestures = addDecalPlaceGestures({
    elem: canvas,
    getUvAt: (e) => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width) return null;
      return [(e.clientX - rect.left) / rect.width, 1 - (e.clientY - rect.top) / rect.height];
    },
    getDecal: getActive,
    edit,
    placeOnPress: true,
  });
  return { elem, draw, dispose: removeGestures };
};
