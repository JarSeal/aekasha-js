// A material's text decals (p397 Phase 4, D3): a `TEXT` source in a material's `decals`, its text
// laid out in the decal's UV rect and found per pixel through its glyph grid (`TextDecalGrid.ts`,
// the curved projected decals' grid: the grid is in the decal's 0..1, so moving or turning the
// decal rebuilds nothing). A lazy chunk of its own, loaded by the material layer's entry
// (`MaterialDecalLayerEntry.ts`) with the first material that has a text decal, when `text()` is
// installed, beside the fonts its decals name: a scene's `fonts` are awaited only after its
// materials are made, so the layer's load awaits them itself (`loadFontAsync` shares a running
// load).
//
// Per material: one grid store (an RGBA32F texture: every text decal's span, its own place by
// its index; disposed with the material), the font atlases' texture nodes (in
// `userData.uniforms.decals_font:<id>`, so a scene's release sees the material still samples
// them), and per decal its row's texels as vec4 uniforms (`decal<i>_row<k>`, the projected text
// decals' row layout, `TextDecalRow.ts`). The fill and outline are the text decal material's
// (`composeTextDecalPaint`), after a grid lookup inside the decal's rect only; its effects are
// the text decals' parts (`TextDecalEffects.ts`, the context's texels its uniforms): wear and
// stencil on the distances, the glow added over the emissive, and the paint's bevel as a slope in
// em (`getTextDecalPaintSlope`), its normal built in the decal's frame and taken through the
// mesh's UV frame as an atlas decal's normal (a material has no metres per em: its meshes'
// scales differ), so `normalStrength` scales it.
import { float, Fn, If, texture, uniform, vec2, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { runInAssetOwnerScope } from '../../kernel/assets/AssetOwners';
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { lerror, lwarn } from '../../utils/Logger';
import { getFont, loadFontAsync, type FontData } from '../text/Fonts';
import { getMtsdfScreenPxRange, type MtsdfAtlas } from '../text/MtsdfNode';
import { getTextEffectReach } from '../text/TextEffectLayout';
import type { MaterialDecal, MaterialTextDecalSource } from './DecalTypes';
import {
  getMaterialDecalUvFrame,
  type MaterialDecalLayerPaint,
  type MaterialDecalPlace,
} from './MaterialDecalLayer';
import {
  buildTextDecalGrid,
  TEXT_DECAL_CELL_GLYPHS,
  TextDecalGridBuffer,
  TextDecalGridStore,
} from './TextDecalGrid';
import {
  applyTextDecalDistanceEffects,
  getTextDecalEmissive,
  getTextDecalFieldPerEm,
  getTextDecalPaintSlope,
  type TextDecalEffectContext,
} from './TextDecalEffects';
import { getTextDecalScale } from './TextDecalLayout';
import { setMaterialTextDecalUpdate } from './MaterialTextDecalUpdates';
import { buildTextDecalGridDistances, composeTextDecalPaint } from './TextDecalMaterial';
import {
  checkTextDecalSource,
  layoutTextDecalGlyphs,
  resolveTextDecalPaint,
} from './TextDecalResolve';
import {
  getTextDecalBevelEm,
  getTextDecalRowLayout,
  packTextDecalRow,
  TEXT_DECAL_ROW_MAX_FLOATS,
  type TextDecalRowValues,
} from './TextDecalRow';

type N<T extends string> = THREE.Node<T>;

/** A material decal with a `TEXT` source. */
type MaterialTextDecal = MaterialDecal & { readonly source: MaterialTextDecalSource };

/**
 * Whether a material decal draws a font's text.
 * @internal
 */
export const isMaterialTextDecal = (decal: MaterialDecal): decal is MaterialTextDecal =>
  decal.source.kind === 'TEXT';

/**
 * Loads the fonts a material's text decals name, each once, in the owner scope the material's
 * load was in (taken before the layer's `import()`: a scope ends at an `await`). A font that
 * doesn't load is logged; its decals are left out when the material is built.
 * @internal
 * @param scope `getAssetOwnerScope()` at the layer's load
 */
export const loadMaterialTextDecalFontsAsync = async (
  decals: readonly MaterialDecal[],
  scope: string | null | undefined
) => {
  const ids = new Set<string>();
  for (const decal of decals) if (isMaterialTextDecal(decal)) ids.add(decal.source.font);
  await Promise.all(
    [...ids].map((id) =>
      runInAssetOwnerScope(scope, () => loadFontAsync(id)).catch((error: unknown) => {
        lerror(`A material's text decal: ${(error as Error).message}`);
      })
    )
  );
};

/** A decal's row, packed before it's split into its uniforms */
const rowFloats = new Float32Array(TEXT_DECAL_ROW_MAX_FLOATS);
const rowValues: TextDecalRowValues = {
  fill: new THREE.Color(),
  outline: new THREE.Color(),
  outlineWidth: 0,
  grid: null,
  gridStart: -1,
  effects: {
    roughness: 0,
    metalness: 0,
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
  // The bevel's height in em: a material decal's normal is built in its own frame
  metresPerEm: 1,
};
const gridBuffer = new TextDecalGridBuffer();

/** A font's atlas as the MTSDF nodes read it */
const toMtsdfAtlas = (font: FontData): MtsdfAtlas => ({
  texture: font.atlas,
  width: font.atlasWidth,
  height: font.atlasHeight,
  pxRange: font.pxRange,
  type: font.type,
});

/** The bevel's normal in view space: `(−slope × normalStrength, 1)` in the decal's frame, turned
 * by its rotation into the UV's axes, through the mesh's UV frame (an atlas decal's normal's way) */
const getBevelNormal = (slope: N<'vec2'>, place: MaterialDecalPlace) => {
  const { cos: c, sin: s } = place;
  const scaled = slope.mul(place.normalStrength).negate() as unknown as N<'vec2'>;
  const turned = vec3(
    scaled.x.mul(c).sub(scaled.y.mul(s)),
    scaled.x.mul(s).add(scaled.y.mul(c)),
    1
  );
  return getMaterialDecalUvFrame(place.set).mul(turned).normalize() as unknown as N<'vec3'>;
};

/** What `createMaterialTextDecals` gives the layer: a decal's paint, or `null` (left out). */
export type MaterialTextDecals = {
  build(
    decal: MaterialTextDecal,
    index: number,
    place: MaterialDecalPlace
  ): MaterialDecalLayerPaint | null;
};

/** A decal's text laid out in its rect: its paint's values, its grid and its row's layout */
type LaidOutTextDecal = {
  values: ReturnType<typeof resolveTextDecalPaint>;
  grid: TextDecalGridBuffer;
  layout: ReturnType<typeof getTextDecalRowLayout>;
  /** The box in em (its rect over the text's scale): the row's */
  boxWidth: number;
  boxHeight: number;
};

/**
 * Lays a decal's text out in its rect (in UV units, the text at its fit's UV units an em) and
 * builds its grid into `grid`.
 * @returns the layout, or why the decal is left out (a check's message, or no glyph in its rect)
 */
const layOutTextDecal = (
  font: FontData,
  decal: MaterialTextDecal,
  at: string,
  grid: TextDecalGridBuffer
): LaidOutTextDecal | string => {
  const { source } = decal;
  let values;
  let glyphs;
  let box;
  try {
    box = checkTextDecalSource(source, at, 'UV units');
    values = resolveTextDecalPaint(font, source, at);
    glyphs = layoutTextDecalGlyphs(font, source, box.align);
  } catch (error) {
    return (error as Error).message;
  }
  const [width, height] = decal.uv.size;
  const scale = getTextDecalScale(glyphs, box.fit, width, height, box.fontSize);
  buildTextDecalGrid(glyphs, { width, height, scale, align: box.align }, grid);
  if (!grid.glyphCount) return `${at}: its text "${source.text}" has no glyph in its rect.`;
  return {
    values,
    grid,
    layout: getTextDecalRowLayout(values.effects),
    boxWidth: width / scale,
    boxHeight: height / scale,
  };
};

/**
 * Writes a laid out decal's grid into its span of the store (its own while it fits) and packs its
 * row into `rowFloats`.
 * @returns false when its grid doesn't fit the store (its old span kept)
 */
const writeTextDecal = (
  store: TextDecalGridStore,
  index: number,
  laid: LaidOutTextDecal,
  at: string
) => {
  const { grid } = laid;
  const start = store.allocate(index, grid.texels);
  if (start < 0) return false;
  if (grid.dropped && IS_DEBUG_ENV) {
    lwarn(
      `${at}: ${grid.dropped} of its glyphs' cell entries are left out (glyphs overlapping more than ${TEXT_DECAL_CELL_GLYPHS} deep: less negative letterSpacing or lineHeight).`
    );
  }
  if (store.write(start, grid.floats, grid.texels)) store.flush();
  rowValues.fill = laid.values.fill;
  rowValues.outline = laid.values.outline;
  rowValues.outlineWidth = laid.values.outlineWidth;
  rowValues.grid = grid;
  rowValues.gridStart = start;
  rowValues.effects = laid.values.effectValues;
  rowValues.boxWidth = laid.boxWidth;
  rowValues.boxHeight = laid.boxHeight;
  packTextDecalRow(laid.layout, rowValues, rowFloats);
  return true;
};

/** A built decal: what an update must keep (its font and effects: the graph's) and its row */
type BuiltTextDecal = {
  font: string;
  effects: number;
  row: THREE.UniformNode<'vec4', THREE.Vector4>[];
};

/**
 * A material's text decals' builder: its grid store (made with its first text decal, disposed
 * with the material) and its fonts' atlas nodes, kept in `uniforms`. A decal whose font isn't
 * loaded, whose values don't check, or whose text has no glyph in its rect is left out, warned.
 * Registers the material's in-place update (`MaterialTextDecalUpdates.ts`, the material editor's).
 * @internal
 * @param where the material, for the warnings
 */
export const createMaterialTextDecals = (
  material: THREE.Material,
  uniforms: Record<string, unknown>,
  where: string
): MaterialTextDecals => {
  let grid: TextDecalGridStore | undefined;
  const getGrid = () => {
    if (grid) return grid;
    const store = new TextDecalGridStore();
    material.addEventListener('dispose', () => store.dispose());
    return (grid = store);
  };
  const built = new Map<number, BuiltTextDecal>();

  // The same font and effects (the graph is built for them): a new layout, grid and row
  setMaterialTextDecalUpdate(material, (index, decal) => {
    const before = built.get(index);
    const font = getFont(before?.font ?? '');
    if (!before || !font || !grid || !isMaterialTextDecal(decal)) return null;
    if (decal.source.font !== before.font) return null;
    const at = `${where}'s decal ${index}`;
    // Its own buffer: a list's changes are all prepared before any is written
    const laid = layOutTextDecal(font, decal, at, new TextDecalGridBuffer());
    if (typeof laid === 'string' || laid.values.effects !== before.effects) return null;
    const store = grid;
    return () => {
      if (!writeTextDecal(store, index, laid, at)) {
        lwarn(`${at}: its new glyph grid doesn't fit the material's store: it keeps its text.`);
        return;
      }
      before.row.forEach((node, k) => node.value.fromArray(rowFloats, k * 4));
    };
  });

  const build: MaterialTextDecals['build'] = (decal, index, place) => {
    const { source } = decal;
    const at = `${where}'s decal ${index}`;
    const font = getFont(source.font);
    if (!font) {
      lwarn(`${at}: its font "${source.font}" isn't loaded: the decal is left out.`);
      return null;
    }
    const laid = layOutTextDecal(font, decal, at, gridBuffer);
    if (typeof laid === 'string') {
      lwarn(`${laid} The decal is left out.`);
      return null;
    }
    const store = getGrid();
    if (!writeTextDecal(store, index, laid, at)) {
      lwarn(`${at}: its glyph grid doesn't fit the material's store: the decal is left out.`);
      return null;
    }
    const { layout } = laid;

    // The row's texels as uniforms, in its effects' layout
    const row: THREE.UniformNode<'vec4', THREE.Vector4>[] = [];
    for (let k = 0; k < layout.texels; k++) {
      const node = uniform(new THREE.Vector4().fromArray(rowFloats, k * 4));
      uniforms[`decal${index}_row${k}`] = node;
      row.push(node);
    }
    built.set(index, { font: font.id, effects: laid.values.effects, row });
    const texel = (k: number) => row[k] as unknown as N<'vec4'>;

    // One atlas node per font: where a release looks for the textures a material holds
    const fontKey = `decals_font:${font.id}`;
    uniforms[fontKey] ??= texture(font.atlas);
    const atlas = toMtsdfAtlas(font);
    const { local, inside } = place;
    // Its glyphs' distances, looked up only inside its rect (`If` needs a function node)
    const distances = Fn(() => {
      const distance = float(0).toVar(`decal${index}Distance`);
      const trueDistance = float(0).toVar(`decal${index}TrueDistance`);
      If(inside.greaterThan(0), () => {
        buildTextDecalGridDistances(
          atlas,
          store,
          local,
          texel(2),
          distance,
          trueDistance,
          `decal${index}Cell`
        );
      });
      return vec2(distance, trueDistance);
    })() as unknown as N<'vec2'>;
    const effects: TextDecalEffectContext = {
      texel,
      layout,
      boxUv: local,
      fieldPerEm: getTextDecalFieldPerEm(font),
      bevelEm: getTextDecalBevelEm(getTextEffectReach(font)),
    };
    // Wear and stencil: the distances worn and cut, before the paint and its bevel
    const { distance, trueDistance } = applyTextDecalDistanceEffects(
      effects,
      distances.x as unknown as N<'float'>,
      distances.y as unknown as N<'float'>
    );
    // After the branch: the screen range's derivatives need uniform control flow. The box UV
    // scaled to the atlas's has its glyphs' derivatives
    const rangeUv = local.mul(texel(3).xy) as unknown as N<'vec2'>;
    const { fill, alpha, rgb } = composeTextDecalPaint(
      getMtsdfScreenPxRange(atlas, rangeUv, distance),
      distance,
      trueDistance,
      texel(0),
      texel(1)
    );
    const coverage = place.opacity.mul(inside) as unknown as N<'float'>;
    const paint: MaterialDecalLayerPaint = {
      albedo: rgb.mul(place.color) as unknown as N<'vec3'>,
      alpha: alpha.mul(coverage) as unknown as N<'float'>,
      // The paint's surface: the outline texel's w and the scale texel's z
      roughness: texel(1).w as unknown as N<'float'>,
      metalness: texel(3).z as unknown as N<'float'>,
    };
    const glow = place.hasEmissive ? getTextDecalEmissive(effects, fill) : null;
    if (glow) paint.glow = glow.mul(coverage) as unknown as N<'vec3'>;
    const slope = place.hasNormal ? getTextDecalPaintSlope(effects, distance) : null;
    if (slope) paint.normal = getBevelNormal(slope, place);
    return paint;
  };
  return { build };
};
