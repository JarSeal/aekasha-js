// p398 D1: the material editor's Decals tab's edits, without its UI: the decal list's changes as
// new JSON values (the editor keeps the list whole, as the material JSON's `decals`), which of them
// the copy takes as uniform writes (the layer's `decal<i>_<name>` uniforms: moving, turning,
// recolouring, another cell of the same atlas), and the atlases a decal can show.
import type * as THREE from 'three/webgpu';
import { getAtlasCell } from '../../../kernel/assets/TextureAtlas';
import { toThreeColor } from '../../../kernel/render/ThreeMath';
import { getAppData } from '../../../kernel/scene/AppData';
import type { ColorJSON } from '../../../schemas/_HelperSchemas';
import type { MaterialDecal } from '../DecalTypes';
import { DECAL_ATLAS_SLOTS } from '../MaterialDecalRefs';
import { prepareMaterialTextDecalUpdate } from '../MaterialTextDecalUpdates';

/** The material layer's key the tab edits. */
export const MATERIAL_DECALS_LAYER_KEY = 'decals';

/** A material decal as the JSON holds it (the tab's copies are plain and mutable). */
export type MaterialDecalJSON = {
  source:
    | { kind: 'ATLAS'; atlas: string; cell: string }
    | ({ kind: 'TEXT' } & Record<string, unknown>)
    | {
        kind: 'BAKED';
        albedo: string;
        normalRough?: string;
        emissive?: string;
        emissiveScale?: number;
      };
  uv: { set?: number; center: [number, number]; size: [number, number]; rotation?: number };
  opacity?: number;
  color?: string | ColorJSON;
  normalStrength?: number;
  roughness?: number | null;
  emissive?: string | ColorJSON | null;
};

/** A layer value as a decal list (none: empty). */
export const toDecalList = (value: unknown): MaterialDecalJSON[] =>
  Array.isArray(value) ? (value as MaterialDecalJSON[]) : [];

/** A deep copy of a list, the tab's next value. */
export const cloneDecals = (decals: readonly MaterialDecalJSON[]) =>
  structuredClone(decals) as MaterialDecalJSON[];

/** A `DECAL` atlas a decal can show: its id and its cells' ids and sizes (layout px). */
export type DecalAtlasEntry = { id: string; cells: Record<string, { size: [number, number] }> };

type AtlasSlotData = {
  __atlas?: { id: string; slot: string; cells: Record<string, { size: [number, number] }> };
};

/**
 * The `DECAL` atlases the app's data declares (an `albedoAlpha` slot's cell table): the
 * development data's texture section, else the scenes' textures (a production-gathered build has
 * only those).
 */
export const getDecalAtlases = (): DecalAtlasEntry[] => {
  const json = getAppData().json as {
    textures?: Record<string, AtlasSlotData>;
    scenes: Record<string, { textures?: (string | AtlasSlotData)[] }>;
  };
  const entries: AtlasSlotData[] = json.textures
    ? Object.values(json.textures)
    : Object.values(json.scenes).flatMap((scene) =>
        (scene.textures ?? []).filter((t): t is AtlasSlotData => typeof t === 'object')
      );
  const atlases = new Map<string, DecalAtlasEntry>();
  for (const { __atlas } of entries) {
    if (__atlas?.slot !== DECAL_ATLAS_SLOTS.albedoAlpha || atlases.has(__atlas.id)) continue;
    atlases.set(__atlas.id, { id: __atlas.id, cells: __atlas.cells });
  }
  return [...atlases.values()].sort((a, b) => a.id.localeCompare(b.id));
};

/** A new atlas decal of a cell: centred, 0.3 of the UV square wide, its height by the cell's
 * aspect. */
export const createAtlasDecal = (atlas: DecalAtlasEntry, cell: string): MaterialDecalJSON => {
  const [w, h] = atlas.cells[cell]?.size ?? [1, 1];
  const width = 0.3;
  const height = Math.round(((width * h) / Math.max(w, 1)) * 1000) / 1000;
  return {
    source: { kind: 'ATLAS', atlas: atlas.id, cell },
    uv: { center: [0.5, 0.5], size: [width, Math.max(height, 0.01)] },
  };
};

/** Moves an item of a new copy of the list by `by` places (clamped); the same list when it can't. */
export const moveDecal = (decals: readonly MaterialDecalJSON[], index: number, by: number) => {
  const to = Math.min(decals.length - 1, Math.max(0, index + by));
  if (to === index || !decals[index]) return null;
  const next = cloneDecals(decals);
  const [item] = next.splice(index, 1);
  next.splice(to, 0, item);
  return next;
};

/** The fields the tab edits on a decal, each one undo key. */
export type MaterialDecalField =
  | 'atlas'
  | 'cell'
  | 'set'
  | 'center'
  | 'size'
  | 'rotation'
  | 'color'
  | 'opacity'
  | 'normalStrength'
  | 'roughness'
  | 'emissive';

/**
 * A new copy of the list with one decal's field set. `roughness` and `emissive` take null (none:
 * the cell's roughness, no emission); an atlas change keeps the cell when the new atlas has it,
 * else takes its first.
 */
export const setDecalField = (
  decals: readonly MaterialDecalJSON[],
  index: number,
  field: MaterialDecalField,
  value: unknown,
  atlases: readonly DecalAtlasEntry[] = []
): MaterialDecalJSON[] => {
  const next = cloneDecals(decals);
  const decal = next[index];
  if (!decal) return next;
  const { source, uv } = decal;
  switch (field) {
    case 'atlas': {
      if (source.kind !== 'ATLAS') break;
      const atlas = atlases.find((a) => a.id === value);
      source.atlas = String(value);
      if (atlas && !(source.cell in atlas.cells)) source.cell = Object.keys(atlas.cells)[0] ?? '';
      break;
    }
    case 'cell':
      if (source.kind === 'ATLAS') source.cell = String(value);
      break;
    case 'set':
      if (Number(value)) uv.set = Number(value);
      else delete uv.set;
      break;
    case 'center':
    case 'size': {
      const [a, b] = value as [number, number];
      uv[field] = [a, b];
      break;
    }
    case 'rotation':
      if (value) uv.rotation = Number(value);
      else delete uv.rotation;
      break;
    case 'roughness':
    case 'emissive':
      if (value === null || value === undefined) delete decal[field];
      else (decal as Record<string, unknown>)[field] = value;
      break;
    default:
      (decal as Record<string, unknown>)[field] = value;
  }
  return next;
};

const isSameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether a decal's change is uniforms only (a text decal's source aside: its grid and row are
 * written again, `prepareMaterialTextDecalUpdate`): the same source kind and atlas (a cell of it
 * may differ), a baked decal's same textures, the same UV set, and its roughness and emissive
 * kept on or off (their uniforms exist only when set). */
const isUniformChange = (a: MaterialDecalJSON, b: MaterialDecalJSON) => {
  if (a.source.kind !== b.source.kind) return false;
  if (a.source.kind === 'BAKED' && !isSameJson(a.source, b.source)) return false;
  if (a.source.kind === 'ATLAS' && b.source.kind === 'ATLAS') {
    if (a.source.atlas !== b.source.atlas) return false;
  }
  if ((a.uv.set ?? 0) !== (b.uv.set ?? 0)) return false;
  return (
    (a.roughness == null) === (b.roughness == null) && (a.emissive == null) === (b.emissive == null)
  );
};

type Uniforms = Record<string, { value: unknown } | undefined>;

/**
 * Writes a decal list's change into a copy made with the previous list: true when each changed
 * decal's change is uniforms only (its placement, colour, opacity, normal strength, a roughness or
 * emissive value, another cell of its atlas; a text decal's text, layout, colours, effect values
 * and size, its grid and row written again) and its uniforms are there; false (nothing written)
 * when the copy must be made again (a decal added, removed or moved, another source kind, atlas,
 * font, baked texture or UV set, a roughness, an emissive or a text effect turned on or off, values that don't
 * check, or a decal the build left out).
 */
export const updateMaterialDecalUniforms = (
  copy: THREE.Material,
  prev: unknown,
  next: unknown
): boolean => {
  const before = toDecalList(prev);
  const after = toDecalList(next);
  if (before.length !== after.length) return false;
  const uniforms = (copy.userData.uniforms ?? {}) as Uniforms;
  const writes: (() => void)[] = [];
  for (let i = 0; i < after.length; i++) {
    const a = before[i];
    const b = after[i];
    if (isSameJson(a, b)) continue;
    if (!isUniformChange(a, b)) return false;
    const get = <T>(name: string) => uniforms[`decal${i}_${name}`] as { value: T } | undefined;
    const center = get<THREE.Vector2>('center');
    const size = get<THREE.Vector2>('size');
    const rotation = get<number>('rotation');
    const color = get<THREE.Color>('color');
    const opacity = get<number>('opacity');
    const normalStrength = get<number>('normalStrength');
    // A decal the build left out has none
    if (!center || !size || !rotation || !color || !opacity || !normalStrength) return false;
    // A text decal's grid and row: its text is laid out in its rect, so a new size needs them too
    if (
      b.source.kind === 'TEXT' &&
      (!isSameJson(a.source, b.source) || !isSameJson(a.uv.size, b.uv.size))
    ) {
      const update = prepareMaterialTextDecalUpdate(copy, i, b as unknown as MaterialDecal);
      if (!update) return false;
      writes.push(update);
    }
    if (a.source.kind === 'ATLAS' && b.source.kind === 'ATLAS' && a.source.cell !== b.source.cell) {
      const rect = get<THREE.Vector4>('rect');
      const cell = getAtlasCell(b.source.atlas, b.source.cell);
      if (!rect || !cell) return false;
      writes.push(() => rect.value.set(cell.uv[0], cell.uv[1], cell.uv[2], cell.uv[3]));
    }
    const roughness = get<number>('roughness');
    const emissive = get<THREE.Color>('emissive');
    writes.push(() => {
      center.value.set(b.uv.center[0], b.uv.center[1]);
      size.value.set(b.uv.size[0], b.uv.size[1]);
      rotation.value = b.uv.rotation ?? 0;
      color.value.set(toThreeColor(b.color ?? '#ffffff'));
      opacity.value = b.opacity ?? 1;
      normalStrength.value = b.normalStrength ?? 1;
      // Absent where the material type reads none (a basic material's roughness)
      if (roughness && typeof b.roughness === 'number') roughness.value = b.roughness;
      if (emissive && b.emissive != null) emissive.value.set(toThreeColor(b.emissive));
    });
  }
  for (const write of writes) write();
  return true;
};
