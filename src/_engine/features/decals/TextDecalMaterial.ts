// The text decal material (p397 D4, Phase 1: the coverage, the colour and the outline; Phase 2:
// the glyph grid): a lit `MeshStandardNodeMaterial` over a pool's patches. A flat decal's patch is
// a quad per glyph (`TextDecalLayout.ts`), its `uv` in the font's atlas; a curved one's is its
// surface's, its `uv` 0..1 over the box, and the fragment finds the glyphs under it in the pool's
// grid store (`TextDecalGrid.ts`): its cell's list, each listed glyph's rect and tile, a sample
// each (at level 0: in a branch), their distances' max (the glyphs' union). The row says which:
// its grid start, -1 for a flat decal. Phase 3: the variant's effects (`TextDecalEffects.ts`),
// wear and stencil changing the distances, the paint's normal from its height, the emissive from
// the fill. The fill is p392's MTSDF
// coverage (`MtsdfNode.ts`), the
// outline a coverage of the true distance under it (p393's, composited the same way), both from
// the distances after the branch, so the screen range's derivatives stay in uniform control flow
// (a grid decal's from its box UV × the atlas UV per box unit, the glyph UV's own scale). Each
// decal's values are its row of the pool's table (a `TextTable`), the row its vertices'
// `textDecalRow`. The decal's own colour and opacity are its batch colour, which three multiplies
// in after the colour node (a tint over both). `BLEND` and `CUTOUT` as the toolkit's decal
// material, the same polygon offset.
import * as THREE from 'three/webgpu';
import {
  and,
  attribute,
  clamp,
  float,
  floor,
  Fn,
  If,
  int,
  max,
  min,
  select,
  varying,
  vec2,
  vec4,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { FontData } from '../text/Fonts';
import { getMtsdfScreenPxRange, sampleMtsdfFields, type MtsdfAtlas } from '../text/MtsdfNode';
import { getTextEffectReach } from '../text/TextEffectLayout';
import type { TextTable } from '../text/TextTable';
import { TEXT_DECAL_CELL_GLYPHS, type TextDecalGridStore } from './TextDecalGrid';
import {
  applyTextDecalDistanceEffects,
  getTextDecalBoxUv,
  getTextDecalEmissive,
  getTextDecalFieldPerEm,
  getTextDecalPaintNormal,
  type TextDecalEffectContext,
} from './TextDecalEffects';
import {
  describeTextDecalEffects,
  getTextDecalBevelEm,
  getTextDecalRowLayout,
} from './TextDecalRow';
import type { TextDecalBlend } from './TextDecalSource';

/**
 * The glyph quads' vertex attribute holding their decal's row in the pool's table.
 * @internal
 */
export const TEXT_DECAL_ROW_ATTRIBUTE = 'textDecalRow';

/** The polygon offset both modes take (the toolkit's decal material's) and `CUTOUT`'s test */
const OFFSET_FACTOR = -1;
const OFFSET_UNITS = -4;
const ALPHA_TEST = 0.5;

type FloatNode = Node<'float'>;
type Vec3Node = Node<'vec3'>;

/**
 * A pool's text decal material: the font's glyphs, each decal's colours, outline, grid and effect
 * values from its row of `table` (in `effects`' layout, `TextDecalRow.ts`), a curved decal's
 * glyphs from `grid`. Its `dispose` disposes both.
 * @internal
 * @param effects the variant: the effects its graph is built with (`TEXT_DECAL_EFFECT_BITS`)
 */
export const createTextDecalMaterial = (
  font: Pick<FontData, 'atlas' | 'atlasWidth' | 'atlasHeight' | 'pxRange' | 'size' | 'type' | 'id'>,
  table: TextTable,
  grid: TextDecalGridStore,
  blend: TextDecalBlend,
  effects = 0
) => {
  const material = new THREE.MeshStandardNodeMaterial();
  const atlas: MtsdfAtlas = {
    texture: font.atlas,
    width: font.atlasWidth,
    height: font.atlasHeight,
    pxRange: font.pxRange,
    type: font.type,
  };
  const uv = varying(attribute('uv', 'vec2'), 'vTextDecalUv') as unknown as Node<'vec2'>;
  const row = varying(attribute(TEXT_DECAL_ROW_ATTRIBUTE, 'float'), 'vTextDecalRow')
    .setInterpolation(THREE.InterpolationSamplingType.FLAT)
    .toInt() as unknown as Node<'int'>;
  // One read per texel of the row, however many parts read it
  const texels: Node<'vec4'>[] = [];
  const texel = (index: number) => (texels[index] ??= table.readTexel(row, index));
  const fillTexel = texel(0);
  const outlineTexel = texel(1);
  const gridTexel = texel(2);
  const scaleTexel = texel(3);
  const glyphStart = gridTexel.x as unknown as FloatNode;
  const isGrid = glyphStart.greaterThanEqual(0);

  // The median and the true distance; a function node: `If` needs the builder's stack
  const distances = Fn(() => {
    // A flat decal's glyph at its quad's atlas UV, sampled before the branch (a grid decal's
    // `uv` samples somewhere in the atlas, unused)
    const flat = sampleMtsdfFields(atlas, uv);
    const distance = flat.distance.toVar('textDecalDistance');
    const trueDistance = flat.trueDistance.toVar('textDecalTrueDistance');
    If(isGrid, () => {
      buildTextDecalGridDistances(atlas, grid, uv, gridTexel, distance, trueDistance);
    });
    return vec2(distance, trueDistance);
  })() as unknown as Node<'vec2'>;
  const effectContext: TextDecalEffectContext = {
    texel,
    layout: getTextDecalRowLayout(effects),
    boxUv: getTextDecalBoxUv(),
    fieldPerEm: getTextDecalFieldPerEm(font),
    bevelEm: getTextDecalBevelEm(getTextEffectReach(font)),
  };
  // Wear and stencil: the distances worn and cut, before the coverage and its ramp
  const { distance, trueDistance } = applyTextDecalDistanceEffects(
    effectContext,
    distances.x as unknown as FloatNode,
    distances.y as unknown as FloatNode
  );
  // After the branch: the screen range's derivatives need uniform control flow. A grid decal's
  // UV scaled to the atlas's has its glyphs' derivatives
  const rangeUv = select(isGrid, uv.mul(scaleTexel.xy), uv) as unknown as Node<'vec2'>;
  const { fill, alpha, rgb } = composeTextDecalPaint(
    getMtsdfScreenPxRange(atlas, rangeUv, distance),
    distance,
    trueDistance,
    fillTexel,
    outlineTexel
  );

  material.colorNode = vec4(rgb, 1) as unknown as THREE.Node<'vec4'>;
  const emissive = getTextDecalEmissive(effectContext, fill);
  if (emissive) material.emissiveNode = emissive as unknown as THREE.Node<'vec3'>;
  const normal = getTextDecalPaintNormal(effectContext, distance);
  if (normal) material.normalNode = normal as unknown as THREE.Node<'vec3'>;
  material.opacityNode = alpha as unknown as THREE.Node<'float'>;
  // The paint's surface: the outline texel's w and the scale texel's z
  material.roughnessNode = outlineTexel.w as unknown as THREE.Node<'float'>;
  material.metalnessNode = scaleTexel.z as unknown as THREE.Node<'float'>;
  material.polygonOffset = true;
  material.polygonOffsetFactor = OFFSET_FACTOR;
  material.polygonOffsetUnits = OFFSET_UNITS;
  if (blend === 'BLEND') {
    material.transparent = true;
    material.depthWrite = false;
  } else {
    material.alphaTest = ALPHA_TEST;
  }
  const effectNames = describeTextDecalEffects(effects);
  material.name = `textDecal:${font.id}:${blend}${effectNames ? `:${effectNames}` : ''}`;
  // Its table's and grid's textures are its own: they go with it
  material.addEventListener('dispose', () => {
    table.dispose();
    grid.dispose();
  });
  return material;
};

/**
 * A text decal's paint from its glyphs' distances: the fill's coverage (MTSDF, a ramp of a screen
 * pixel), the outline's (the true distance's out to its width under the fill; none at width 0,
 * whose edge would fringe the fill's), and the two composited premultiplied, then back to a
 * straight colour. Uses no derivative itself (`screenPxRange` does: compute it outside any
 * branch).
 * @internal
 * @param fillTexel the row's fill RGB and outline width
 * @param outlineTexel the row's outline RGB
 */
export const composeTextDecalPaint = (
  screenPxRange: FloatNode,
  distance: FloatNode,
  trueDistance: FloatNode,
  fillTexel: Node<'vec4'>,
  outlineTexel: Node<'vec4'>
): { fill: FloatNode; alpha: FloatNode; rgb: Vec3Node } => {
  const ramp = float(1).div(screenPxRange) as unknown as FloatNode;
  const fill = clamp(distance.sub(0.5).div(ramp).add(0.5), 0, 1) as unknown as FloatNode;
  const width = fillTexel.w as unknown as FloatNode;
  const threshold = max(float(0.5).sub(width), ramp.mul(0.5));
  const outline = select(
    width.greaterThan(0),
    clamp(trueDistance.sub(threshold).div(ramp).add(0.5), 0, 1),
    float(0)
  ) as unknown as FloatNode;
  const alpha = fill.add(outline.mul(float(1).sub(fill))) as unknown as FloatNode;
  const premultiplied = fillTexel.xyz
    .mul(fill)
    .add(outlineTexel.xyz.mul(outline.mul(float(1).sub(fill))));
  const rgb = premultiplied.div(max(alpha, 1e-4)) as unknown as Vec3Node;
  return { fill, alpha, rgb };
};

/** The vec4 swizzles of a cell's glyph indices, in order */
const CELL_SLOTS = ['x', 'y', 'z', 'w'] as const;

/**
 * A grid decal's distances into `distance` and `trueDistance` (vars): its cell's glyphs
 * (`TEXT_DECAL_CELL_GLYPHS`, unrolled, each only when the one before was listed), each sampled at
 * level 0 where the pixel is inside its rect, the largest of each distance kept (0 outside every
 * glyph: nothing drawn). Builds `If`s: call it inside a `Fn`.
 * @internal
 * @param uv the pixel in the decal's box, 0..1
 * @param gridTexel the row's glyph start, cell start, columns and rows
 * @param cellName the cell's var (one per lookup in a shader: a material's decals each name theirs)
 */
export const buildTextDecalGridDistances = (
  atlas: MtsdfAtlas,
  grid: TextDecalGridStore,
  uv: Node<'vec2'>,
  gridTexel: Node<'vec4'>,
  distance: FloatNode,
  trueDistance: FloatNode,
  cellName = 'textDecalCell'
) => {
  distance.assign(0);
  trueDistance.assign(0);
  const glyphStart = gridTexel.x as unknown as FloatNode;
  const size = vec2(gridTexel.z, gridTexel.w);
  const cell = min(max(floor(uv.mul(size)), vec2(0)), size.sub(1));
  const cellIndex = gridTexel.y.add(cell.y.mul(size.x)).add(cell.x);
  const list = grid.readTexel(int(cellIndex) as unknown as Node<'int'>).toVar(cellName);
  const sampleGlyph = (slot: number) => {
    const glyph = list[CELL_SLOTS[slot]] as unknown as FloatNode;
    If(glyph.greaterThanEqual(0), () => {
      const texel = int(glyphStart.add(glyph.mul(2))) as unknown as Node<'int'>;
      const rect = grid.readTexel(texel);
      const tile = grid.readTexel(texel.add(1) as unknown as Node<'int'>);
      const local = uv.sub(rect.xy).div(rect.zw);
      const isInside = and(
        and(local.x.greaterThanEqual(0), local.x.lessThanEqual(1)),
        and(local.y.greaterThanEqual(0), local.y.lessThanEqual(1))
      );
      If(isInside, () => {
        // The tile's v is from the top, as the flat quads'
        const atlasUv = tile.xy.add(vec2(local.x, float(1).sub(local.y)).mul(tile.zw));
        const fields = sampleMtsdfFields(atlas, atlasUv as unknown as Node<'vec2'>, 0);
        distance.assign(max(distance, fields.distance));
        trueDistance.assign(max(trueDistance, fields.trueDistance));
      });
      if (slot + 1 < TEXT_DECAL_CELL_GLYPHS) sampleGlyph(slot + 1);
    });
  };
  sampleGlyph(0);
};
