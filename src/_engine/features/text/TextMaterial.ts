// p392 D5: the text graph. A batch draws a quad per glyph (an instance: its `textPlane` rect in
// the text's space, its `textAtlas` tile, its text's `textRow`), placed by the row's world matrix
// from the batch's table (TextTable.ts) and filled by the atlas's coverage (MtsdfNode.ts).
//
// The batch's mesh sits at the origin, untransformed (`matrixAutoUpdate` off), so the position
// node's value is the world position. Orientation, sizing, blend and the effects (p393,
// TextEffects.ts) are the variant's (TextVariants.ts): fixed per material, so the graph has no
// branch on them, and a variant without effects builds the plain fill.
import * as THREE from 'three/webgpu';
import {
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cameraWorldMatrix,
  diffuseColor,
  float,
  int,
  positionGeometry,
  screenDPR,
  varying,
  vec2,
  vec3,
  vec4,
  viewport,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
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
  hasTextColorEffects,
  hasTextEdgeEffects,
  TextEffectReads,
} from './TextEffects';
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
  const heightCss = viewport.w.div(screenDPR);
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
  private readonly uvNode: Node<'vec2'>;
  /** The row's effect values (an outline's and a softness's read in the fragment stage) */
  private readonly effects: TextEffectReads;

  /** three's node material type name. */
  static get type() {
    return 'TextNodeMaterial';
  }

  /**
   * The material of a batch.
   * @param table the batch's rows
   * @param atlas the font's atlas
   * @param variant the graph's variant bits
   * @param depthTest whether the text is hidden by what's in front of it
   */
  constructor(table: TextTable, atlas: MtsdfAtlas, variant: number, depthTest: boolean) {
    super();
    this.variant = variant;
    this.atlas = atlas;

    const plane = attribute(TEXT_PLANE_ATTRIBUTE, 'vec4');
    const tile = attribute(TEXT_ATLAS_ATTRIBUTE, 'vec4');
    const row = int(attribute(TEXT_ROW_ATTRIBUTE, 'float')) as unknown as Node<'int'>;
    const m0 = table.readTexel(row, 0);
    const m1 = table.readTexel(row, 1);
    const m2 = table.readTexel(row, 2);
    const color = table.readTexel(row, 3);
    this.effects = new TextEffectReads(table, row, getTextEffectLayout(variant));

    // The template quad's corner: 0..1 both ways, y up
    const corner = positionGeometry.xy;
    const local = plane.xy.add(corner.mul(plane.zw));
    const origin = vec3(m0.w, m1.w, m2.w) as unknown as Vec3Node;
    const column0 = vec3(m0.x, m1.x, m2.x) as unknown as Vec3Node;
    const column1 = vec3(m0.y, m1.y, m2.y) as unknown as Vec3Node;
    const { right, up } = buildAxes(variant, column0, column1);
    const offset = right.mul(local.x).add(up.mul(local.y));
    const scaled =
      getVariantSizing(variant) === 'SCREEN' ? offset.mul(worldUnitsPerCssPixel(origin)) : offset;
    const world = origin.add(scaled);
    // A hidden text (opacity 0) collapses its quads: nothing rasterized
    this.positionNode = color.w
      .greaterThan(0)
      .select(world, vec3(0)) as unknown as THREE.Node<'vec3'>;

    // The tile's UV: v from the top, the quad's bottom at the tile's bottom (v + height)
    this.uvNode = varying(
      vec2(tile.x.add(corner.x.mul(tile.z)), tile.y.add(float(1).sub(corner.y).mul(tile.w))),
      'vTextUv'
    ) as unknown as Node<'vec2'>;
    // The colour effects run here, per vertex; a gradient varies over the quad (smooth), else the
    // colour is the text's (flat)
    const vertexColor = hasTextColorEffects(variant)
      ? vec4(
          applyTextColorEffects(
            variant,
            this.effects,
            color.xyz as unknown as Vec3Node,
            local.y as unknown as FloatNode
          ),
          color.w
        )
      : color;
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

  setupDiffuseColor(builder: THREE.NodeBuilder) {
    super.setupDiffuseColor(builder);
    // Outside any branch: fwidth needs uniform control flow
    const coverage = hasTextEdgeEffects(this.variant)
      ? this.setupEdgeEffects()
      : sampleMtsdf(this.atlas, this.uvNode);
    if (this.transparent || builder.renderer.currentSamples > 0) {
      diffuseColor.a.mulAssign(coverage);
    } else {
      // Alpha to coverage without samples: a hard cut, opaque (a partial alpha in an opaque
      // pass would write through to the canvas)
      coverage.lessThan(0.5).discard();
      diffuseColor.a.assign(1);
    }
  }

  /** The fill with an outline or a softness: the colour composited, the coverage returned */
  private setupEdgeEffects(): FloatNode {
    const { distance, trueDistance } = sampleMtsdfFields(this.atlas, this.uvNode);
    const screenPxRange = getMtsdfScreenPxRange(this.atlas, this.uvNode, distance);
    const { coverage, rgb } = applyTextEdgeEffects(
      this.variant,
      this.effects,
      distance,
      trueDistance,
      screenPxRange,
      diffuseColor.rgb as unknown as Vec3Node
    );
    if (hasVariantEffect(this.variant, 'outline')) {
      diffuseColor.assign(vec4(rgb, diffuseColor.a));
    }
    return coverage;
  }
}
