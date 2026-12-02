// p392 D5: a distance field atlas's coverage at a fragment, the fill every text graph shares
// (and p397's text decals). The atlas holds the signed distance to the edge mapped to 0..1 over
// `pxRange` atlas pixels, 0.5 on the edge: the median of RGB for `MTSDF` and `MSDF` (sharp
// corners), R for `SDF`. The distance in screen pixels is that times the atlas pixels a screen
// pixel covers (`fwidth` of the atlas UV, and the distance's own gradient where a grazing angle
// squeezes the glyph along one axis), so the edge is a pixel's ramp at any size and angle.
import type * as THREE from 'three/webgpu';
import { clamp, dFdx, dFdy, float, fwidth, max, min, texture, vec2 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { FontType } from './FontSchema';

/**
 * A distance field atlas, as `sampleMtsdf` reads it.
 * @internal
 */
export type MtsdfAtlas = {
  /** The atlas texture (linear filtered, no mips). */
  texture: THREE.Texture;
  /** Its width in pixels. */
  width: number;
  /** Its height in pixels. */
  height: number;
  /** The distance range in atlas pixels, its full width. */
  pxRange: number;
  /** How the distance is stored. */
  type: FontType;
  /** A node of `texture` to sample from (its samples follow its `value`: a texture changed
   * there, as a dynamic font's grown pages, reaches every sample); none: a node per sample. */
  node?: THREE.TextureNode;
  /** An array texture's layer to sample (a dynamic font's page). */
  layer?: Node<'float'>;
};

/**
 * The median of three values: an MSDF's distance.
 * @internal
 */
export const median3 = (r: Node<'float'>, g: Node<'float'>, b: Node<'float'>) =>
  max(min(r, g), min(max(r, g), b));

/**
 * The atlas's two distances at `uv` from one sample (0..1, 0.5 on the edge): `distance`, the
 * median of RGB (R for an `SDF`: sharp corners, the fill's), and `trueDistance`, the true SDF in
 * an `MTSDF`'s alpha (round corners, clean away from the edge: the effects reaching outwards; the
 * median on an `MSDF`, whose alpha is 1).
 * @internal
 * @param level a mip level to sample (the atlas has none but 0): a sample in a branch, which
 * can't use the implicit derivatives (none: the default sample)
 */
export const sampleMtsdfFields = (
  atlas: MtsdfAtlas,
  uv: Node<'vec2'>,
  level?: number
): { distance: Node<'float'>; trueDistance: Node<'float'> } => {
  let sampled = atlas.node
    ? atlas.node.sample(uv)
    : texture(atlas.texture, uv as unknown as Parameters<typeof texture>[1]);
  if (atlas.layer) sampled = sampled.depth(atlas.layer);
  const sample = level === undefined ? sampled : sampled.level(float(level));
  if (atlas.type === 'SDF') {
    const r = sample.r as unknown as Node<'float'>;
    return { distance: r, trueDistance: r };
  }
  const distance = median3(
    sample.r as unknown as Node<'float'>,
    sample.g as unknown as Node<'float'>,
    sample.b as unknown as Node<'float'>
  );
  const trueDistance = atlas.type === 'MTSDF' ? (sample.a as unknown as Node<'float'>) : distance;
  return { distance, trueDistance };
};

/**
 * The atlas's distance at `uv` (0..1, 0.5 on the edge): the median of RGB, or R for an `SDF`.
 * @internal
 */
export const sampleMtsdfDistance = (atlas: MtsdfAtlas, uv: Node<'vec2'>): Node<'float'> =>
  sampleMtsdfFields(atlas, uv).distance;

/**
 * Screen pixels the atlas's distance range spans at `uv`: the smaller of the isotropic estimate
 * (the atlas pixels a screen pixel covers, its two axes averaged) and the distance's own screen
 * gradient, which follows its direction: a glyph squeezed along one screen axis (a text lying on
 * the ground, seen at a grazing angle) gets the wider ramp it needs there instead of aliasing.
 * At least 1, so minified text keeps a pixel's ramp rather than vanishing. Uses derivatives:
 * call it outside any branch.
 * @internal
 * @param atlas the font's atlas and its range
 * @param uv the atlas UV
 * @param distance the atlas's distance at `uv` (`sampleMtsdfDistance`)
 */
export const getMtsdfScreenPxRange = (
  atlas: MtsdfAtlas,
  uv: Node<'vec2'>,
  distance: Node<'float'>
): Node<'float'> => {
  const unitRange = vec2(atlas.pxRange / atlas.width, atlas.pxRange / atlas.height);
  const screenTexSize = vec2(1).div(fwidth(uv));
  const isotropic = unitRange.dot(screenTexSize).mul(0.5);
  // 1 ÷ the distance's change per screen pixel (its gradient's length); huge where it's flat
  // (inside a stem, past the range), where the isotropic estimate holds
  const gradient = vec2(dFdx(distance), dFdy(distance)).length();
  const directional = float(1).div(max(gradient, float(1e-6)));
  return max(min(isotropic, directional), float(1)) as unknown as Node<'float'>;
};

/**
 * A fragment's coverage of the glyph at `uv` (0..1): `clamp(screenPxRange × (distance − 0.5) +
 * 0.5)`. Uses derivatives: call it outside any branch.
 * @internal
 * @param atlas the font's atlas and its range
 * @param uv the atlas UV (`v` from the top, as the layout's)
 */
export const sampleMtsdf = (atlas: MtsdfAtlas, uv: Node<'vec2'>): Node<'float'> => {
  const distance = sampleMtsdfDistance(atlas, uv);
  const screenPxRange = getMtsdfScreenPxRange(atlas, uv, distance);
  return clamp(screenPxRange.mul(distance.sub(0.5)).add(0.5), 0, 1) as unknown as Node<'float'>;
};
