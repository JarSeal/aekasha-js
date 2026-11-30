// The text decal material (p397 D4, Phase 1: the coverage, the colour and the outline; Phase 2:
// the glyph grid): a lit `MeshStandardNodeMaterial` over a pool's patches. A flat decal's patch is
// a quad per glyph (`TextDecalLayout.ts`), its `uv` in the font's atlas; a curved one's is its
// surface's, its `uv` 0..1 over the box, and the fragment finds the glyphs under it in the pool's
// grid store (`TextDecalGrid.ts`): its cell's list, each listed glyph's rect and tile, a sample
// each (at level 0: in a branch), their distances' max (the glyphs' union). The row says which:
// its grid start, -1 for a flat decal. The fill is p392's MTSDF coverage (`MtsdfNode.ts`), the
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
import type { TextTable } from '../text/TextTable';
import {
  TEXT_DECAL_CELL_GLYPHS,
  type TextDecalGridBuffer,
  type TextDecalGridStore,
} from './TextDecalGrid';
import type { TextDecalBlend } from './TextDecalSource';

/**
 * The glyph quads' vertex attribute holding their decal's row in the pool's table.
 * @internal
 */
export const TEXT_DECAL_ROW_ATTRIBUTE = 'textDecalRow';

/**
 * Texels a decal's row has: the fill's linear colour and the outline's width (field units); the
 * outline's linear colour; the grid's glyph start (-1: a flat decal), cell start, columns and
 * rows; the atlas UV per box unit across and up.
 * @internal
 */
export const TEXT_DECAL_ROW_TEXELS = 4;

/** The polygon offset both modes take (the toolkit's decal material's) and `CUTOUT`'s test */
const OFFSET_FACTOR = -1;
const OFFSET_UNITS = -4;
const ALPHA_TEST = 0.5;
/** The paint's surface until Phase 3's `paint` sets it */
const ROUGHNESS = 0.6;

type FloatNode = Node<'float'>;
type Vec3Node = Node<'vec3'>;

/**
 * A pool's text decal material: the font's glyphs, each decal's colours, outline and grid from
 * its row of `table`, a curved decal's glyphs from `grid`. Its `dispose` disposes both.
 * @internal
 */
export const createTextDecalMaterial = (
  font: Pick<FontData, 'atlas' | 'atlasWidth' | 'atlasHeight' | 'pxRange' | 'type' | 'id'>,
  table: TextTable,
  grid: TextDecalGridStore,
  blend: TextDecalBlend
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
  const fillTexel = table.readTexel(row, 0);
  const outlineTexel = table.readTexel(row, 1);
  const gridTexel = table.readTexel(row, 2);
  const scaleTexel = table.readTexel(row, 3);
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
      buildGridDistances(atlas, grid, uv, gridTexel, distance, trueDistance);
    });
    return vec2(distance, trueDistance);
  })() as unknown as Node<'vec2'>;
  const distance = distances.x as unknown as FloatNode;
  const trueDistance = distances.y as unknown as FloatNode;
  // After the branch: the screen range's derivatives need uniform control flow. A grid decal's
  // UV scaled to the atlas's has its glyphs' derivatives
  const rangeUv = select(isGrid, uv.mul(scaleTexel.xy), uv) as unknown as Node<'vec2'>;
  const screenPxRange = getMtsdfScreenPxRange(atlas, rangeUv, distance);
  const ramp = float(1).div(screenPxRange) as unknown as FloatNode;
  const fill = clamp(distance.sub(0.5).div(ramp).add(0.5), 0, 1) as unknown as FloatNode;
  // The outline: the true distance's coverage out to its width, none at 0 (its edge would fringe
  // the fill's)
  const width = fillTexel.w as unknown as FloatNode;
  const threshold = max(float(0.5).sub(width), ramp.mul(0.5));
  const outline = select(
    width.greaterThan(0),
    clamp(trueDistance.sub(threshold).div(ramp).add(0.5), 0, 1),
    float(0)
  ) as unknown as FloatNode;
  // The fill over the outline, premultiplied, then back to a straight colour
  const alpha = fill.add(outline.mul(float(1).sub(fill))) as unknown as FloatNode;
  const premultiplied = fillTexel.xyz
    .mul(fill)
    .add(outlineTexel.xyz.mul(outline.mul(float(1).sub(fill))));
  const rgb = premultiplied.div(max(alpha, 1e-4)) as unknown as Vec3Node;

  material.colorNode = vec4(rgb, 1) as unknown as THREE.Node<'vec4'>;
  material.opacityNode = alpha as unknown as THREE.Node<'float'>;
  material.roughnessNode = float(ROUGHNESS) as unknown as THREE.Node<'float'>;
  material.metalnessNode = float(0) as unknown as THREE.Node<'float'>;
  material.polygonOffset = true;
  material.polygonOffsetFactor = OFFSET_FACTOR;
  material.polygonOffsetUnits = OFFSET_UNITS;
  if (blend === 'BLEND') {
    material.transparent = true;
    material.depthWrite = false;
  } else {
    material.alphaTest = ALPHA_TEST;
  }
  material.name = `textDecal:${font.id}:${blend}`;
  // Its table's and grid's textures are its own: they go with it
  material.addEventListener('dispose', () => {
    table.dispose();
    grid.dispose();
  });
  return material;
};

/** The vec4 swizzles of a cell's glyph indices, in order */
const CELL_SLOTS = ['x', 'y', 'z', 'w'] as const;

/**
 * A grid decal's distances: its cell's glyphs (`TEXT_DECAL_CELL_GLYPHS`, unrolled, each only when
 * the one before was listed), each sampled where the pixel is inside its rect, the largest of
 * each distance kept (0 outside every glyph: nothing drawn).
 */
const buildGridDistances = (
  atlas: MtsdfAtlas,
  grid: TextDecalGridStore,
  uv: Node<'vec2'>,
  gridTexel: Node<'vec4'>,
  distance: FloatNode,
  trueDistance: FloatNode
) => {
  distance.assign(0);
  trueDistance.assign(0);
  const glyphStart = gridTexel.x as unknown as FloatNode;
  const size = vec2(gridTexel.z, gridTexel.w);
  const cell = min(max(floor(uv.mul(size)), vec2(0)), size.sub(1));
  const cellIndex = gridTexel.y.add(cell.y.mul(size.x)).add(cell.x);
  const list = grid.readTexel(int(cellIndex) as unknown as Node<'int'>).toVar('textDecalCell');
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

/**
 * A decal's row values: its colours, its outline's width in the atlas's distance units (0: none),
 * and its grid (`null`: a flat decal) at its store span's `gridStart`.
 * @internal
 */
export type TextDecalRowValues = {
  fill: THREE.Color;
  outline: THREE.Color;
  outlineWidth: number;
  grid: TextDecalGridBuffer | null;
  gridStart: number;
};

/** A row's values, reused */
const rowValues = new Float32Array(TEXT_DECAL_ROW_TEXELS * 4);

/**
 * Writes a decal's row and uploads the table when it changed.
 * @internal
 */
export const writeTextDecalRow = (table: TextTable, row: number, values: TextDecalRowValues) => {
  const { fill, outline, grid } = values;
  rowValues[0] = fill.r;
  rowValues[1] = fill.g;
  rowValues[2] = fill.b;
  rowValues[3] = values.outlineWidth;
  rowValues[4] = outline.r;
  rowValues[5] = outline.g;
  rowValues[6] = outline.b;
  rowValues[7] = 0;
  rowValues[8] = grid ? values.gridStart : -1;
  rowValues[9] = grid ? values.gridStart + grid.glyphCount * 2 : 0;
  rowValues[10] = grid ? grid.cols : 0;
  rowValues[11] = grid ? grid.rows : 0;
  rowValues[12] = grid ? grid.atlasScaleU : 0;
  rowValues[13] = grid ? grid.atlasScaleV : 0;
  rowValues[14] = 0;
  rowValues[15] = 0;
  if (table.writeFloats(row, 0, rowValues, rowValues.length)) table.flush();
};
