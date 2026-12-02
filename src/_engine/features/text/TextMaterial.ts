// p392 D5: the text graph. A batch draws a quad per glyph (an instance: its `textPlane` rect in
// the text's space, its `textAtlas` tile, its text's `textRow`), placed by the row's world matrix
// from the batch's table (TextTable.ts) and filled by the atlas's coverage (MtsdfNode.ts).
//
// The batch's mesh sits at the origin, untransformed (`matrixAutoUpdate` off), so the position
// node's value is the world position. Orientation, sizing, blend and the effects (p393,
// TextEffects.ts) are the variant's (TextVariants.ts): fixed per material, so the graph has no
// branch on them, and a variant without effects builds the plain fill. p394's plate is the
// text's first quad (its tile `TEXT_PLATE_TILE_U`), told apart per instance by a `select`, and its
// distance fade scales the colour varying's opacity; a screen text pool's motion (D2) moves and
// scales the quads in the text's space and scales the opacity too.
import * as THREE from 'three/webgpu';
import {
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cameraWorldMatrix,
  diffuseColor,
  float,
  int,
  max,
  positionGeometry,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
  viewport,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { getViewPixelRatioNode } from '../../kernel/render/ViewPixelRatio';
import { GLYPH_PAGE_U_STRIDE } from './FontLayoutFormat';
import {
  getMtsdfScreenPxRange,
  sampleMtsdf,
  sampleMtsdfFields,
  type MtsdfAtlas,
} from './MtsdfNode';
import { getTextEffectLayout } from './TextEffectLayout';
import {
  applyTextColorEffects,
  applyTextEdgeEffects,
  applyTextMotion,
  clampToTextTile,
  getTextDistanceFade,
  getTextPlateCoverage,
  growTextShadowQuad,
  hasTextColorEffects,
  hasTextEdgeEffects,
  hasTextLayerEffects,
  TextEffectReads,
} from './TextEffects';
import { TEXT_PLATE_TILE_U } from './TextLayout';
import type { TextTable } from './TextTable';
import {
  getVariantBlend,
  getVariantOrientation,
  getVariantSizing,
  hasVariantEffect,
} from './TextVariants';

/** The glyph instance attribute of its quad in the text's space: x, y, width, height */
export const TEXT_PLANE_ATTRIBUTE = 'textPlane';
/** The glyph instance attribute of its atlas tile: u, v (from the top), width, height */
export const TEXT_ATLAS_ATTRIBUTE = 'textAtlas';
/** The glyph instance attribute of its text's row in the batch's table */
export const TEXT_ROW_ATTRIBUTE = 'textRow';

type Vec3Node = Node<'vec3'>;
type FloatNode = Node<'float'>;

// p395 D2: a dynamic font's material samples its pages
/**
 * A text material's atlas: a font's, or a dynamic font's pages (`texture` the array
 * texture, `width` and `height` a page's side) with `atlasSize`, its atlas's size in page 0's top
 * left corner.
 * @internal
 */
export type TextAtlas = MtsdfAtlas & { atlasSize?: { width: number; height: number } };

/** A dynamic font's glyph tile in its page's UV, and its page's layer: a runtime glyph's `u` is
 * `u + 2 × (page + 1)` (FontLayoutFormat.ts' `GLYPH_PAGE_U_STRIDE`), an atlas glyph's below 1 is
 * scaled into page 0's corner (a plate's −1 too: its UV isn't read) */
const decodePagedTile = (
  tile: Node<'vec4'>,
  pageSize: number,
  atlasSize: { width: number; height: number }
) => {
  const page = tile.x.div(GLYPH_PAGE_U_STRIDE).floor();
  const scale = vec2(atlasSize.width / pageSize, atlasSize.height / pageSize);
  const decoded = page
    .greaterThan(0.5)
    .select(
      vec4(tile.x.sub(page.mul(GLYPH_PAGE_U_STRIDE)), tile.y, tile.z, tile.w),
      vec4(tile.xy.mul(scale), tile.zw.mul(scale))
    ) as unknown as Node<'vec4'>;
  return { tile: decoded, layer: max(page.sub(1), 0) as unknown as FloatNode };
};

/** A matrix column's length: the scale along that axis */
const columnLength = (column: Vec3Node) => column.length() as unknown as FloatNode;

/** The quad's axes in world space by orientation, before the sizing's scale */
const buildAxes = (
  variant: number,
  column0: Vec3Node,
  column1: Vec3Node
): { right: Vec3Node; up: Vec3Node } => {
  const orientation = getVariantOrientation(variant);
  if (orientation === 'PLANE') return { right: column0, up: column1 };
  const cameraRight = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz.normalize();
  if (orientation === 'BILLBOARD') {
    const cameraUp = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz.normalize();
    return {
      right: cameraRight.mul(columnLength(column0)) as unknown as Vec3Node,
      up: cameraUp.mul(columnLength(column1)) as unknown as Vec3Node,
    };
  }
  // BILLBOARD_Y: the camera's right on the ground plane (a camera rolled onto its side has none:
  // world X), world up
  const flat = vec3(cameraRight.x, 0, cameraRight.z);
  const right = flat
    .length()
    .greaterThan(1e-4)
    .select(flat.normalize(), vec3(1, 0, 0));
  return {
    right: right.mul(columnLength(column0)) as unknown as Vec3Node,
    up: vec3(0, 1, 0).mul(columnLength(column1)) as unknown as Vec3Node,
  };
};

/** World units a CSS pixel spans at `origin`'s distance: the clip w × 2 ÷ (the projection's y
 * scale × the viewport's height in CSS pixels); an orthographic camera's w is 1 */
const worldUnitsPerCssPixel = (origin: Vec3Node): FloatNode => {
  const clipW = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(origin, 1))).w;
  const projectionY = cameraProjectionMatrix.mul(vec4(0, 1, 0, 0)).y;
  const heightCss = viewport.w.div(getViewPixelRatioNode());
  return clipW.mul(2).div(projectionY.mul(heightCss)) as unknown as FloatNode;
};

/**
 * A text batch's material: an unlit node material drawing its glyph instances. Its table, atlas
 * and variant are fixed at construction.
 * @internal
 */
export class TextNodeMaterial extends THREE.MeshBasicNodeMaterial {
  /** Marks a text batch's material, for checks without `instanceof`. */
  readonly isTextNodeMaterial = true;
  /** The variant bits (TextVariants.ts). */
  readonly variant: number;

  private readonly atlas: MtsdfAtlas;
  /** A dynamic font's pages' texture node, every sample's base: a growth re-points it */
  private readonly pagesNode: THREE.TextureNode | null = null;
  private readonly uvNode: Node<'vec2'>;
  /** A shadow's: its UV (the fill's less its offset) and the glyph's tile, the samples' clamp */
  private readonly shadow: { uv: Node<'vec2'>; tile: Node<'vec4'> } | null = null;
  /** The row's effect values (an outline's and a softness's read in the fragment stage) */
  private readonly effects: TextEffectReads;
  /** A plated variant's: the fragment's place from the plate's centre, and the plate's half size,
   * radius and whether the quad is the plate (1) or a glyph (0), flat */
  private readonly plate: { position: Node<'vec2'>; shape: Node<'vec4'> } | null = null;

  /** three's node material type name. */
  static get type() {
    return 'TextNodeMaterial';
  }

  /**
   * The material of a batch.
   * @param table the batch's rows
   * @param atlas the font's atlas, or a dynamic font's pages
   * @param variant the graph's variant bits
   * @param depthTest whether the text is hidden by what's in front of it
   */
  constructor(table: TextTable, atlas: TextAtlas, variant: number, depthTest: boolean) {
    super();
    this.variant = variant;

    const plane = attribute(TEXT_PLANE_ATTRIBUTE, 'vec4');
    // The instance's tile (a plate's `u` tells it apart), and its tile in what's sampled
    const tile = attribute(TEXT_ATLAS_ATTRIBUTE, 'vec4');
    let atlasTile = tile as unknown as Node<'vec4'>;
    if (atlas.atlasSize) {
      const paged = decodePagedTile(atlasTile, atlas.width, atlas.atlasSize);
      atlasTile = paged.tile;
      const pagesNode = texture(atlas.texture) as unknown as THREE.TextureNode;
      this.pagesNode = pagesNode;
      this.atlas = {
        ...atlas,
        node: pagesNode,
        layer: varying(paged.layer, 'vTextLayer').setInterpolation(
          THREE.InterpolationSamplingType.FLAT
        ) as unknown as FloatNode,
      };
    } else {
      this.atlas = atlas;
    }
    const row = int(attribute(TEXT_ROW_ATTRIBUTE, 'float')) as unknown as Node<'int'>;
    const m0 = table.readTexel(row, 0);
    const m1 = table.readTexel(row, 1);
    const m2 = table.readTexel(row, 2);
    const color = table.readTexel(row, 3);
    this.effects = new TextEffectReads(table, row, getTextEffectLayout(variant));

    // The template quad's corner: 0..1 both ways, y up
    const corner = positionGeometry.xy as unknown as Node<'vec2'>;
    // A shadow grows the quad towards its offset: its UV carries on past the tile
    const shadowQuad = hasVariantEffect(variant, 'shadow')
      ? growTextShadowQuad(this.effects, plane, atlasTile, corner)
      : null;
    const local = shadowQuad ? shadowQuad.local : plane.xy.add(corner.mul(plane.zw));
    // A pool spawn's motion moves the quad (the gradient and the plate keep the unmoved place)
    const motion = hasVariantEffect(variant, 'motion')
      ? applyTextMotion(this.effects, local as unknown as Node<'vec2'>)
      : null;
    const placed = motion ? motion.local : local;
    const origin = vec3(m0.w, m1.w, m2.w) as unknown as Vec3Node;
    const column0 = vec3(m0.x, m1.x, m2.x) as unknown as Vec3Node;
    const column1 = vec3(m0.y, m1.y, m2.y) as unknown as Vec3Node;
    const { right, up } = buildAxes(variant, column0, column1);
    const offset = right.mul(placed.x).add(up.mul(placed.y));
    const scaled =
      getVariantSizing(variant) === 'SCREEN' ? offset.mul(worldUnitsPerCssPixel(origin)) : offset;
    const world = origin.add(scaled);

    // The tile's UV: v from the top, the quad's bottom at the tile's bottom (v + height)
    this.uvNode = varying(
      shadowQuad
        ? shadowQuad.uv
        : vec2(
            atlasTile.x.add(corner.x.mul(atlasTile.z)),
            atlasTile.y.add(float(1).sub(corner.y).mul(atlasTile.w))
          ),
      'vTextUv'
    ) as unknown as Node<'vec2'>;
    if (shadowQuad) {
      this.shadow = {
        uv: varying(shadowQuad.shadowUv, 'vTextShadowUv') as unknown as Node<'vec2'>,
        tile: varying(atlasTile, 'vTextTile').setInterpolation(
          THREE.InterpolationSamplingType.FLAT
        ) as unknown as Node<'vec4'>,
      };
    }
    // The colour effects run here, per vertex; a gradient varies over the quad (smooth), else the
    // colour is the text's (flat)
    let vertexColor: Node<'vec4'> = hasTextColorEffects(variant)
      ? (vec4(
          applyTextColorEffects(
            variant,
            this.effects,
            color.xyz as unknown as Vec3Node,
            local.y as unknown as FloatNode
          ),
          color.w
        ) as unknown as Node<'vec4'>)
      : color;
    if (hasVariantEffect(variant, 'distanceFade')) {
      vertexColor = vec4(
        vertexColor.xyz,
        vertexColor.w.mul(getTextDistanceFade(this.effects, origin))
      ) as unknown as Node<'vec4'>;
    }
    if (motion) {
      vertexColor = vec4(
        vertexColor.xyz,
        vertexColor.w.mul(motion.opacity)
      ) as unknown as Node<'vec4'>;
    }
    if (hasVariantEffect(variant, 'plate')) {
      const isPlate = tile.x.lessThan(TEXT_PLATE_TILE_U + 0.5);
      // The plate's own colour, its opacity × the text's
      vertexColor = isPlate.select(
        vec4(
          this.effects.vertexColor('plateColor'),
          vertexColor.w.mul(this.effects.vertex('plateOpacity'))
        ),
        vertexColor
      ) as unknown as Node<'vec4'>;
      const centre = plane.xy.add(plane.zw.mul(0.5));
      this.plate = {
        position: varying(local.sub(centre), 'vTextPlatePos') as unknown as Node<'vec2'>,
        shape: varying(
          vec4(
            plane.zw.mul(0.5),
            this.effects.vertex('plateRadius'),
            isPlate.select(float(1), float(0))
          ),
          'vTextPlate'
        ).setInterpolation(THREE.InterpolationSamplingType.FLAT) as unknown as Node<'vec4'>,
      };
    }
    // A hidden text (opacity 0, a faded one's too, a pool's spawn not alive) collapses its quads:
    // nothing rasterized
    this.positionNode = vertexColor.w
      .greaterThan(0)
      .select(world, vec3(0)) as unknown as THREE.Node<'vec3'>;
    const rowColor = (hasVariantEffect(variant, 'gradient')
      ? varying(vertexColor, 'vTextColor')
      : varying(vertexColor, 'vTextColor').setInterpolation(
          THREE.InterpolationSamplingType.FLAT
        )) as unknown as Node<'vec4'>;
    this.colorNode = vec4(rowColor.xyz, 1) as unknown as THREE.Node<'vec4'>;
    this.opacityNode = rowColor.w as unknown as THREE.Node<'float'>;

    const isBlend = getVariantBlend(variant) === 'BLEND';
    this.transparent = isBlend;
    this.premultipliedAlpha = isBlend;
    this.depthWrite = !isBlend;
    this.alphaToCoverage = !isBlend;
    this.depthTest = depthTest;
    // A plane's back shows nothing (as a sign's); a billboard faces the camera whatever its
    // matrix' handedness
    this.side = getVariantOrientation(variant) === 'PLANE' ? THREE.FrontSide : THREE.DoubleSide;
    this.name = 'text';
  }

  /** Points every sample at a dynamic font's grown pages (no rebuild: the same graph). */
  setPagesTexture(pages: THREE.DataArrayTexture) {
    if (this.pagesNode) this.pagesNode.value = pages;
  }

  setupDiffuseColor(builder: THREE.NodeBuilder) {
    super.setupDiffuseColor(builder);
    // Outside any branch: fwidth needs uniform control flow
    const edge = hasTextEdgeEffects(this.variant)
      ? this.setupEdgeEffects()
      : { coverage: sampleMtsdf(this.atlas, this.uvNode), rgb: null };
    let { coverage, rgb } = edge;
    const { plate } = this;
    if (plate) {
      // The plate's quad: its rectangle's coverage, its colour the vertex stage's
      const isPlate = plate.shape.w.greaterThan(0.5);
      coverage = isPlate.select(
        getTextPlateCoverage(plate.position, plate.shape),
        coverage
      ) as unknown as FloatNode;
      if (rgb) rgb = isPlate.select(diffuseColor.rgb, rgb) as unknown as Vec3Node;
    }
    if (rgb) diffuseColor.assign(vec4(rgb, diffuseColor.a));
    if (this.transparent || builder.renderer.currentSamples > 0) {
      diffuseColor.a.mulAssign(coverage);
    } else {
      // Alpha to coverage without samples: a hard cut, opaque (a partial alpha in an opaque
      // pass would write through to the canvas)
      coverage.lessThan(0.5).discard();
      diffuseColor.a.assign(1);
    }
  }

  /** The fill with its edge effects: the coverage, and the layers' composite colour (null when
   * the variant draws no layer) */
  private setupEdgeEffects(): { coverage: FloatNode; rgb: Vec3Node | null } {
    const { atlas, shadow } = this;
    // A shadowed quad reaches past its tile: both samples clamped into it (its border is far
    // outside), the screen range from the unclamped UV (flat in the margin otherwise)
    const halfTexel = vec2(0.5 / atlas.width, 0.5 / atlas.height) as unknown as Node<'vec2'>;
    const uv = shadow ? clampToTextTile(this.uvNode, shadow.tile, halfTexel) : this.uvNode;
    const { distance, trueDistance } = sampleMtsdfFields(atlas, uv);
    const screenPxRange = getMtsdfScreenPxRange(atlas, this.uvNode, distance);
    const shadowDistance = shadow
      ? sampleMtsdfFields(atlas, clampToTextTile(shadow.uv, shadow.tile, halfTexel)).trueDistance
      : undefined;
    const { coverage, rgb } = applyTextEdgeEffects(
      this.variant,
      this.effects,
      { distance, trueDistance, shadowDistance },
      screenPxRange,
      diffuseColor.rgb as unknown as Vec3Node
    );
    return { coverage, rgb: hasTextLayerEffects(this.variant) ? rgb : null };
  }
}
