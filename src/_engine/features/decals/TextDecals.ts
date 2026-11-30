// Text decals' code (p397 D1-D2, D4; Phase 1: flat targets; Phase 2: curved targets; Phase 3:
// the effects, a pool's material built for the set its decals use), a lazy
// chunk: the `TEXT` source kind (`decals()` loads this with the first text decal when `text()` is
// installed, and it registers the kind; `createTextDecalPool` registers it too), the text decal
// pools and `createTextDecalPool`. A source resolves to its text laid out in em by the font's
// layout (p392's `layoutText`), its colours and outline; its pool is a pool of its font's text
// decal material (`TextDecalMaterial.ts`: one per pool, its table's rows and its grid store's
// spans by place). On a flat target the surface's patch is replaced by a quad per glyph on its
// plane (`TextDecalLayout.ts`); on a curved one the surface's patch stays, its `uv` 0..1 over the
// box, and the decal's glyph grid (`TextDecalGrid.ts`) goes into its place's span, which the
// material's fragment reads.
import * as THREE from 'three/webgpu';
import { deleteMaterial, saveMaterial } from '../../kernel/assets/Material';
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { toThreeColor } from '../../kernel/render/ThreeMath';
import { lwarn } from '../../utils/Logger';
import { getFont, type FontData } from '../text/Fonts';
import { getTextEffectReach } from '../text/TextEffectLayout';
import { layoutText, TextLayoutBuffer } from '../text/TextLayout';
import { TEXT_TABLE_ROWS_PER_LINE, TextTable } from '../text/TextTable';
import { TEXT_ALIGNS } from '../text/TextTypes';
import type { TextAlign } from '../text/TextTypes';
import { getDecalFrame } from './DecalPatch';
import type { DecalFrame } from './DecalPatch';
import { createDecalPool } from './DecalPools';
import type { CreateDecalPoolOpts, DecalPool } from './DecalPools';
import { registerDecalSource } from './DecalSources';
import type { DecalSourceKind, DecalSourceLook } from './DecalSources';
import { assertDecalsInstalled } from './DecalState';
import {
  buildTextDecalGrid,
  TEXT_DECAL_CELL_GLYPHS,
  TEXT_DECAL_GRID_MAX_LINES,
  TEXT_DECAL_GRID_WIDTH,
  TextDecalGridBuffer,
  TextDecalGridStore,
} from './TextDecalGrid';
import {
  findTextDecalPlane,
  getTextDecalScale,
  getTextDecalVertexCount,
  writeTextDecalQuads,
  type TextDecalGlyphs,
  type TextDecalPlacement,
  type TextDecalPlane,
} from './TextDecalLayout';
import { createTextDecalMaterial, TEXT_DECAL_ROW_ATTRIBUTE } from './TextDecalMaterial';
import {
  describeTextDecalEffects,
  getTextDecalBevelEm,
  getTextDecalEffectBits,
  TEXT_DECAL_EFFECT_BITS,
  getTextDecalRowLayout,
  getTextDecalSourceEffects,
  writeTextDecalRow,
  type TextDecalEffectValues,
  type TextDecalRowLayout,
  type TextDecalRowValues,
} from './TextDecalRow';
import {
  TEXT_DECAL_BLENDS,
  TEXT_DECAL_EFFECTS,
  TEXT_DECAL_FITS,
  type TextDecalBlend,
  type TextDecalEffect,
  type TextDecalFit,
  type TextDecalSource,
} from './TextDecalSource';

const DEFAULTS = {
  fit: 'CONTAIN' as TextDecalFit,
  align: 'CENTER' as TextAlign,
  blend: 'BLEND' as TextDecalBlend,
  fontSize: 0.1,
  color: 0xffffff,
  outlineWidth: 0.05,
  outlineColor: 0x000000,
  roughness: 0.6,
  metalness: 0,
  wearAmount: 0.4,
  wearScale: 6,
  wearEdge: 0.6,
  stencilWidth: 0.08,
  stencilSpacing: 0.6,
  emissiveIntensity: 1,
  /** `createDecalPool`'s */
  maxDecals: 128,
};
/** The scene pools' size, as the placed decals' scene pools (places made as decals take them) */
const SCENE_POOL_MAX_DECALS = 1024;

/**
 * A text decal's look: its text laid out in em, how it fits, its row's values and its pool's
 * table.
 * @internal
 */
export type TextDecalLook = DecalSourceLook & {
  readonly glyphs: TextDecalGlyphs;
  readonly fit: TextDecalFit;
  readonly align: TextAlign;
  readonly fontSize: number;
  /** The fill's and the outline's linear colours. */
  readonly fill: THREE.Color;
  readonly outline: THREE.Color;
  /** The outline's width in the atlas's distance units (0: none). */
  readonly outlineWidth: number;
  /** The effects it uses (`TEXT_DECAL_EFFECT_BITS`) and their values. */
  readonly effects: number;
  readonly effectValues: TextDecalEffectValues;
  readonly table: TextTable;
  /** Its pool's row layout (its pool's effects, which hold the decal's). */
  readonly layout: TextDecalRowLayout;
  /** Its pool's grids, which a curved decal's glyph grid goes into. */
  readonly grid: TextDecalGridStore;
  /** Whether glyphs left out of its grid were warned of (once per decal). */
  isGridWarned: boolean;
};

/** The `TEXT` kind's parts */
type TextDecalKind = DecalSourceKind<TextDecalSource, TextDecalLook>;
type ShapePatch = NonNullable<TextDecalKind['shapePatch']>;

/** What a text decal pool draws: its font, blend, effects (its row's layout), table and grids */
type TextPool = {
  font: FontData;
  blend: TextDecalBlend;
  layout: TextDecalRowLayout;
  table: TextTable;
  grid: TextDecalGridStore;
};

const textPools = new WeakMap<DecalPool, TextPool>();
/** The scene pools per world, by font and blend */
const scenePools = new WeakMap<ECSWorld, Map<string, DecalPool>>();
/** Each pool's material gets an id of its own: a scene's pool by the same id is made again in the
 * next scene, before the previous scene's material is released */
let materialCount = 0;

/** The layout every resolve lays out into */
const layout = new TextLayoutBuffer();
/** Debug: the characters a font lacks and the fonts whose outline was clamped, each warned once */
const warnedGlyphs = new Set<string>();
const warnedReach = new Set<string>();

/** The loaded font, or a throw naming how to load it */
const requireFont = (id: string, where: string) => {
  const font = getFont(id);
  if (!font) {
    throw new Error(
      `${where}: the font "${id}" isn't loaded (list it in the scene JSON's fonts, or loadFontAsync it first).`
    );
  }
  return font;
};

const checkChoice = <T extends string>(
  name: string,
  value: T | undefined,
  values: readonly T[],
  where: string
) => {
  if (value !== undefined && !values.includes(value)) {
    throw new Error(`${where}: a text decal's ${name} is "${value}": use ${values.join(', ')}.`);
  }
};

/** A finite number in `min`..`max` (`above` excludes `min`), else a throw */
const checkNumber = (
  name: string,
  value: number | undefined,
  fallback: number,
  where: string,
  min: number,
  max = Infinity,
  above = false
) => {
  if (value === undefined) return fallback;
  const isValid = Number.isFinite(value) && (above ? value > min : value >= min) && value <= max;
  if (!isValid) {
    const range =
      min === -Infinity
        ? 'a finite number'
        : max === Infinity
          ? `${above ? 'more than' : 'at least'} ${min}`
          : `${min} to ${max}`;
    throw new Error(`${where}: a text decal's ${name} is ${value}: use ${range}.`);
  }
  return value;
};

/** The effects' values: defaults filled in, each checked (a throw naming it) */
const resolveEffectValues = (
  font: FontData,
  source: TextDecalSource,
  fill: THREE.Color,
  where: string
): TextDecalEffectValues => {
  const { wear, paint, stencil, emissive } = source;
  const seed = wear?.seed ?? 0;
  if (!Number.isInteger(seed)) {
    throw new Error(`${where}: a text decal's wear.seed is ${seed}: use an integer.`);
  }
  const stencilWidth = checkNumber(
    'stencil.width',
    stencil?.width,
    DEFAULTS.stencilWidth,
    where,
    0
  );
  const stencilSpacing = checkNumber(
    'stencil.spacing',
    stencil?.spacing,
    DEFAULTS.stencilSpacing,
    where,
    0,
    Infinity,
    true
  );
  if (stencil && stencilWidth >= stencilSpacing) {
    throw new Error(
      `${where}: a text decal's stencil gap of ${stencilWidth} em isn't narrower than its spacing, ${stencilSpacing} em: nothing would be painted.`
    );
  }
  const thickness = checkNumber('paint.thickness', paint?.thickness, 0, where, 0);
  return {
    roughness: checkNumber('paint.roughness', paint?.roughness, DEFAULTS.roughness, where, 0, 1),
    metalness: checkNumber('paint.metalness', paint?.metalness, DEFAULTS.metalness, where, 0, 1),
    paintHeight: thickness * getTextDecalBevelEm(getTextEffectReach(font)),
    wearAmount: checkNumber('wear.amount', wear?.amount, DEFAULTS.wearAmount, where, 0, 1),
    wearScale: checkNumber('wear.scale', wear?.scale, DEFAULTS.wearScale, where, 0, Infinity, true),
    wearEdge: checkNumber('wear.edge', wear?.edge, DEFAULTS.wearEdge, where, 0, 1),
    wearSeed: seed,
    stencilWidth,
    stencilSpacing,
    stencilOffset: checkNumber('stencil.offset', stencil?.offset, 0, where, -Infinity),
    emissive: emissive?.color !== undefined ? new THREE.Color(toThreeColor(emissive.color)) : fill,
    emissiveIntensity: checkNumber(
      'emissive.intensity',
      emissive?.intensity,
      DEFAULTS.emissiveIntensity,
      where,
      0
    ),
  };
};

/** A pool's effects lacking one of a source's, as a throw naming them */
const checkPoolEffects = (pool: DecalPool, poolEffects: number, effects: number, where: string) => {
  const missing = effects & ~poolEffects;
  if (!missing) return;
  const has = describeTextDecalEffects(poolEffects);
  throw new Error(
    `${where}: the pool "${pool.id}" isn't built for the text decal effect${missing & (missing - 1) ? 's' : ''} ${describeTextDecalEffects(missing)} (it draws ${has || 'none'}): give the decal a pool made with them (createTextDecalPool's effects). A placed decal's pool is chosen when it's placed: place it again to change its effects.`
  );
};

const warnMissingGlyph = (font: FontData, codePoint: number) => {
  if (!IS_DEBUG_ENV) return;
  const key = `${font.id}/${codePoint}`;
  if (warnedGlyphs.has(key)) return;
  warnedGlyphs.add(key);
  lwarn(
    `A text decal's font "${font.id}" has no glyph for "${String.fromCodePoint(codePoint)}" (U+${codePoint.toString(16).toUpperCase()}): its fallback is drawn (add it to the font's charset and run "yarn assets --only ${font.id}").`
  );
};

/** The outline's width in distance units: em clamped to the font's reach (warned once a font) */
const getOutlineWidth = (font: FontData, source: TextDecalSource, where: string) => {
  const { outline } = source;
  if (!outline) return 0;
  const width = outline.width ?? DEFAULTS.outlineWidth;
  if (!(width >= 0)) {
    throw new Error(`${where}: a text decal's outline width is ${width}: use 0 or more (em).`);
  }
  const reach = getTextEffectReach(font);
  if (width > reach && IS_DEBUG_ENV && !warnedReach.has(font.id)) {
    warnedReach.add(font.id);
    lwarn(
      `${where}: a text decal's outline of ${width} em is past the font "${font.id}"'s reach, ${reach.toFixed(3)} em: drawn at it (a font with a larger pxRange reaches further).`
    );
  }
  return (Math.min(width, reach) * font.size) / font.pxRange;
};

/**
 * The `TEXT` kind's look: the text laid out in em (a copy of the glyphs: the look outlives the
 * next layout), its default size the text's box at `fontSize`.
 */
const resolve: TextDecalKind['resolve'] = (source, ctx) => {
  const { where, pool } = ctx;
  const textPool = textPools.get(pool);
  if (!textPool) {
    throw new Error(
      `${where}: the pool "${pool.id}" doesn't draw text decals: place the decal without a pool or material (its scene's pool for its font) or in a createTextDecalPool pool.`
    );
  }
  if (source.font !== textPool.font.id) {
    throw new Error(
      `${where}: the pool "${pool.id}" draws the font "${textPool.font.id}", not "${source.font}".`
    );
  }
  if (source.blend !== undefined && source.blend !== textPool.blend) {
    throw new Error(
      `${where}: the pool "${pool.id}" draws ${textPool.blend} text decals, not ${source.blend}.`
    );
  }
  if (typeof source.text !== 'string') {
    throw new Error(`${where}: a text decal's text is ${String(source.text)}: give a string.`);
  }
  checkChoice('fit', source.fit, TEXT_DECAL_FITS, where);
  checkChoice('align', source.align, TEXT_ALIGNS, where);
  const fontSize = source.fontSize ?? DEFAULTS.fontSize;
  if (!(fontSize > 0) || !Number.isFinite(fontSize)) {
    throw new Error(`${where}: a text decal's fontSize is ${fontSize}: use metres over 0.`);
  }
  const font = textPool.font;
  const align = source.align ?? DEFAULTS.align;
  layoutText(
    font,
    source.text,
    {
      size: 1,
      maxWidth: Infinity,
      lineHeight: source.lineHeight ?? font.metrics.lineHeight,
      letterSpacing: source.letterSpacing ?? 0,
      align,
      anchor: 'MIDDLE_CENTER',
    },
    layout,
    warnMissingGlyph
  );
  const count = layout.glyphCount;
  const glyphs: TextDecalGlyphs = {
    count,
    planeRects: layout.planeRects.slice(0, count * 4),
    atlasRects: layout.atlasRects.slice(0, count * 4),
    minX: layout.minX,
    minY: layout.minY,
    maxX: layout.maxX,
    maxY: layout.maxY,
  };
  const width = glyphs.maxX - glyphs.minX;
  const height = glyphs.maxY - glyphs.minY;
  const effects = getTextDecalSourceEffects(source);
  checkPoolEffects(pool, textPool.layout.effects, effects, where);
  const fill = new THREE.Color(toThreeColor(source.color ?? DEFAULTS.color));
  return {
    id: `text "${source.text}"`,
    rect: [0, 0, 1, 1],
    size: [(width > 0 ? width : 1) * fontSize, (height > 0 ? height : 1) * fontSize],
    glyphs,
    fit: source.fit ?? DEFAULTS.fit,
    align,
    fontSize,
    fill,
    outline: new THREE.Color(toThreeColor(source.outline?.color ?? DEFAULTS.outlineColor)),
    outlineWidth: getOutlineWidth(font, source, where),
    effects,
    effectValues: resolveEffectValues(font, source, fill, where),
    table: textPool.table,
    layout: textPool.layout,
    grid: textPool.grid,
    isGridWarned: false,
  };
};

/**
 * The `TEXT` kind's pool for a placed decal: its scene's pool for its font, blend and effects
 * (`textDecals:<font>:<blend>`, then `:<effect>+<effect>` when it uses any)
 */
const getPool: TextDecalKind['getPool'] = (source, world) => {
  const where = 'createDecalEntityAsync';
  checkChoice('blend', source.blend, TEXT_DECAL_BLENDS, where);
  const blend = source.blend ?? DEFAULTS.blend;
  const effects = getTextDecalSourceEffects(source);
  let pools = scenePools.get(world);
  if (!pools) scenePools.set(world, (pools = new Map()));
  const effectNames = describeTextDecalEffects(effects);
  const key = `${source.font}:${blend}${effectNames ? `:${effectNames}` : ''}`;
  let pool = pools.get(key);
  if (!pool || pool.isDisposed()) {
    pool = createTextDecalPoolIn(
      {
        id: `textDecals:${key}`,
        font: source.font,
        blend,
        effects: TEXT_DECAL_EFFECTS.filter((name) => effects & TEXT_DECAL_EFFECT_BITS[name]),
        maxDecals: SCENE_POOL_MAX_DECALS,
        fifoFade: 0,
        world,
      },
      where
    );
    pools.set(key, pool);
  }
  return pool;
};

const plane: TextDecalPlane = { nx: 0, ny: 1, nz: 0, d: 0 };
const frame: DecalFrame = { ux: 1, uy: 0, uz: 0, vx: 0, vy: 0, vz: -1 };
const placement: TextDecalPlacement = {
  origin: { x: 0, y: 0, z: 0 },
  u: { x: 1, y: 0, z: 0 },
  v: { x: 0, y: 0, z: -1 },
  n: { x: 0, y: 1, z: 0 },
  width: 1,
  height: 1,
  scale: 1,
  align: 'CENTER',
};
const row = { name: TEXT_DECAL_ROW_ATTRIBUTE, value: 0 };
const rowValues: TextDecalRowValues = {
  fill: new THREE.Color(),
  outline: new THREE.Color(),
  outlineWidth: 0,
  grid: null,
  gridStart: -1,
  // Each write's look's
  effects: {
    roughness: DEFAULTS.roughness,
    metalness: DEFAULTS.metalness,
    paintHeight: 0,
    wearAmount: 0,
    wearScale: 1,
    wearEdge: 0,
    wearSeed: 0,
    stencilWidth: 0,
    stencilSpacing: 1,
    stencilOffset: 0,
    emissive: new THREE.Color(),
    emissiveIntensity: 0,
  },
  boxWidth: 1,
  boxHeight: 1,
  metresPerEm: 1,
};

/** Writes a decal's row: its look's values, its grid and its box (`width` × `height` m, the text
 * at `scale` m an em) */
const writeRow = (
  look: TextDecalLook,
  place: number,
  grid: TextDecalGridBuffer | null,
  gridStart: number,
  width: number,
  height: number,
  scale: number
) => {
  rowValues.fill = look.fill;
  rowValues.outline = look.outline;
  rowValues.outlineWidth = look.outlineWidth;
  rowValues.grid = grid;
  rowValues.gridStart = gridStart;
  rowValues.effects = look.effectValues;
  rowValues.boxWidth = width / scale;
  rowValues.boxHeight = height / scale;
  rowValues.metresPerEm = scale;
  writeTextDecalRow(look.table, look.layout, place, rowValues);
};

/**
 * The `TEXT` kind's patch: on a flat surface (`findTextDecalPlane`) a quad per glyph on its plane
 * in place of the surface's patch (`shapeFlatPatch`), else the surface's patch with the decal's
 * glyph grid (`shapeGridPatch`); a miss for a text with no glyph in the box.
 */
const shapePatch: TextDecalKind['shapePatch'] = (look, spec, patch, out) => {
  if (!look.glyphs.count) return false;
  return findTextDecalPlane(patch.getArrays(), out, spec.normal, plane)
    ? shapeFlatPatch(look, spec, patch, out)
    : shapeGridPatch(look, spec, patch, out);
};

/** A flat decal's patch: its glyph quads on `plane`, its row without a grid */
const shapeFlatPatch: ShapePatch = (look, spec, patch, out) => {
  const { glyphs } = look;
  const { nx, ny, nz, d } = plane;
  // The box's axes: the decal's frame turned onto the surface's plane
  const hint = spec.normal;
  const hintLength = hint ? Math.hypot(hint.x, hint.y, hint.z) : 0;
  if (hint && hintLength > 0) {
    getDecalFrame(
      hint.x / hintLength,
      hint.y / hintLength,
      hint.z / hintLength,
      spec.rotation,
      frame
    );
  } else {
    getDecalFrame(nx, ny, nz, spec.rotation, frame);
  }
  const along = frame.ux * nx + frame.uy * ny + frame.uz * nz;
  let ux = frame.ux - nx * along;
  let uy = frame.uy - ny * along;
  let uz = frame.uz - nz * along;
  const uLength = Math.hypot(ux, uy, uz);
  ux /= uLength;
  uy /= uLength;
  uz /= uLength;
  const { u, v, n, origin } = placement;
  u.x = ux;
  u.y = uy;
  u.z = uz;
  v.x = ny * uz - nz * uy;
  v.y = nz * ux - nx * uz;
  v.z = nx * uy - ny * ux;
  n.x = nx;
  n.y = ny;
  n.z = nz;
  // The decal's centre on the plane
  const { position } = spec;
  const toPlane = d - (position.x * nx + position.y * ny + position.z * nz);
  origin.x = position.x + nx * toPlane;
  origin.y = position.y + ny * toPlane;
  origin.z = position.z + nz * toPlane;
  placement.width = spec.width;
  placement.height = spec.height;
  placement.scale = getTextDecalScale(glyphs, look.fit, spec.width, spec.height, look.fontSize);
  placement.align = look.align;
  row.value = patch.index;
  const arrays = patch.getArrays(getTextDecalVertexCount(glyphs));
  writeTextDecalQuads(glyphs, placement, arrays, row, out);
  if (!out.indexCount) return false;
  writeRow(look, patch.index, null, -1, spec.width, spec.height, placement.scale);
  return true;
};

const gridBox: Pick<TextDecalPlacement, 'width' | 'height' | 'scale' | 'align'> = {
  width: 1,
  height: 1,
  scale: 1,
  align: 'CENTER',
};
const gridBuffer = new TextDecalGridBuffer();

/**
 * A curved decal's patch: the surface's (its `uv` 0..1 over the box), its row attribute written,
 * its glyph grid into its place's span of the pool's grids; a miss for a grid without a glyph or
 * when the grids are full (warned once per decal). Glyphs left out of a crowded cell are warned
 * of once per decal.
 */
const shapeGridPatch: ShapePatch = (look, spec, patch, out) => {
  if (!out.indexCount) return false;
  gridBox.width = spec.width;
  gridBox.height = spec.height;
  gridBox.scale = getTextDecalScale(look.glyphs, look.fit, spec.width, spec.height, look.fontSize);
  gridBox.align = look.align;
  const grid = buildTextDecalGrid(look.glyphs, gridBox, gridBuffer);
  if (!grid.glyphCount) return false;
  const start = look.grid.allocate(patch.index, grid.texels);
  if (start < 0) {
    warnGrid(
      look,
      patch,
      `its pool's glyph grids are full (${TEXT_DECAL_GRID_MAX_LINES} lines of ${TEXT_DECAL_GRID_WIDTH} texels): it isn't drawn (fewer or shorter texts in the pool)`
    );
    return false;
  }
  if (grid.dropped) {
    warnGrid(
      look,
      patch,
      `${grid.dropped} of its glyphs' cell entries are left out (glyphs overlapping more than ${TEXT_DECAL_CELL_GLYPHS} deep: less negative letterSpacing or lineHeight)`
    );
  }
  if (look.grid.write(start, grid.floats, grid.texels)) look.grid.flush();
  patch.getArrays().attributes?.[TEXT_DECAL_ROW_ATTRIBUTE]?.fill(patch.index, 0, out.vertexCount);
  writeRow(look, patch.index, grid, start, spec.width, spec.height, gridBox.scale);
  return true;
};

/** Debug: a decal's grid warning, once per decal */
const warnGrid = (look: TextDecalLook, patch: { where: string; poolId: string }, text: string) => {
  if (!IS_DEBUG_ENV || look.isGridWarned) return;
  look.isGridWarned = true;
  lwarn(`${patch.where}: the ${look.id} decal (pool "${patch.poolId}"): ${text}.`);
};

/** The `TEXT` kind: a text decal's look, scene pool and glyph quads */
const textDecalSource: TextDecalKind = { kind: 'TEXT', resolve, getPool, shapePatch };

/**
 * Registers the `TEXT` decal source (once): its load's last step, and `createTextDecalPool`'s
 * first (an app's static import of it brings the code).
 * @internal
 */
export const registerTextDecalSource = () =>
  registerDecalSource<TextDecalSource, TextDecalLook>(textDecalSource);

/** How {@link createTextDecalPool} makes a pool: a decal pool's options, its material the font's. */
export type CreateTextDecalPoolOpts = Omit<
  CreateDecalPoolOpts,
  'material' | 'atlas' | 'attributes'
> & {
  /** The font its decals' text is drawn in (loaded: a scene's `fonts`, or `loadFontAsync`). */
  font: string;
  /** How its decals are drawn (default `BLEND`). */
  blend?: TextDecalBlend;
  /** The effects its material is built with (default none): a decal using another one is refused. Each costs its part of the shader whether a decal uses it or not. */
  effects?: readonly TextDecalEffect[];
};

/**
 * Makes a pool of text decals: a decal pool (`createDecalPool`'s, its options but the material)
 * whose material draws a font's text, so `spawnDecal` stamps `{ kind: 'TEXT', … }` sources of that
 * font into it. A placed decal (`createDecalEntityAsync`) needs none: it goes into its scene's pool
 * for its font and blend.
 * @param opts the pool's id, font and blend, and a decal pool's settings
 * @returns the pool; its material is its own, released with its scene
 * @throws without the `decals()` feature, for a font that isn't loaded, a blend or an effect it
 * doesn't know, and as `createDecalPool`; a decal using an effect the pool isn't built with
 * @remarks On a flat surface (one plane under the decal's whole box) a decal is a quad per glyph;
 * on a curved one (a barrel, a rock) it's its surface's patch, and the fragment finds the glyphs
 * under each pixel in a grid over the box, a few texels' reads and one or two atlas samples more.
 * @example
 * ```ts
 * import { createTextDecalPool, spawnDecalAsync } from 'aekasha/decals';
 *
 * // Crate numbers stamped as the crates arrive
 * const stamps = createTextDecalPool({ id: 'crateStamps', font: 'plexSans', blend: 'CUTOUT' });
 * await spawnDecalAsync(stamps, {
 *   target: crateId,
 *   position: { x: 0, y: 0.5, z: 0.5 },
 *   normal: { x: 0, y: 0, z: 1 },
 *   rotation: 0,
 *   source: { kind: 'TEXT', text: 'No. 042', font: 'plexSans', color: '#202020' },
 *   size: 0.4,
 * });
 * ```
 */
export const createTextDecalPool = (opts: CreateTextDecalPoolOpts): DecalPool =>
  createTextDecalPoolIn(opts, 'createTextDecalPool');

const createTextDecalPoolIn = (opts: CreateTextDecalPoolOpts, where: string): DecalPool => {
  assertDecalsInstalled(where);
  registerTextDecalSource();
  const font = requireFont(opts.font, where);
  checkChoice('blend', opts.blend, TEXT_DECAL_BLENDS, where);
  const blend = opts.blend ?? DEFAULTS.blend;
  for (const name of opts.effects ?? []) checkChoice('effect', name, TEXT_DECAL_EFFECTS, where);
  const layout = getTextDecalRowLayout(getTextDecalEffectBits(opts.effects ?? []));
  const maxDecals = opts.maxDecals ?? DEFAULTS.maxDecals;
  const lines = Number.isInteger(maxDecals)
    ? Math.max(1, Math.ceil(maxDecals / TEXT_TABLE_ROWS_PER_LINE))
    : 1;
  const table = new TextTable(layout.texels, lines);
  const grid = new TextDecalGridStore();
  const materialId = `textDecal:${opts.id}:${++materialCount}`;
  saveMaterial(createTextDecalMaterial(font, table, grid, blend, layout.effects), materialId);
  const { font: _font, blend: _blend, effects: _effects, ...poolOpts } = opts;
  let pool: DecalPool;
  try {
    pool = createDecalPool({
      ...poolOpts,
      material: materialId,
      attributes: { [TEXT_DECAL_ROW_ATTRIBUTE]: 1 },
    });
  } catch (error) {
    // Its material (its table and grids) go with it
    deleteMaterial(materialId);
    throw error;
  }
  textPools.set(pool, { font, blend, layout, table, grid });
  return pool;
};
