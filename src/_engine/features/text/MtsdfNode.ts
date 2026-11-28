// p392 D5: a distance field atlas's coverage at a fragment, the fill every text graph shares
// (and p397's text decals). The atlas holds the signed distance to the edge mapped to 0..1 over
// `pxRange` atlas pixels, 0.5 on the edge: the median of RGB for `MTSDF` and `MSDF` (sharp
// corners), R for `SDF`. The distance in screen pixels is that times the atlas pixels a screen
// pixel covers (`fwidth` of the atlas UV), so the edge is a pixel's ramp at any size.
import type * as THREE from 'three/webgpu';
import { clamp, float, fwidth, max, min, texture, vec2 } from 'three/tsl';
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
};

/**
 * The median of three values: an MSDF's distance.
 * @internal
 */
export const median3 = (r: Node<'float'>, g: Node<'float'>, b: Node<'float'>) =>
  max(min(r, g), min(max(r, g), b));

/**
 * The atlas's distance at `uv` (0..1, 0.5 on the edge): the median of RGB, or R for an `SDF`.
 * @internal
 */
export const sampleMtsdfDistance = (atlas: MtsdfAtlas, uv: Node<'vec2'>): Node<'float'> => {
  const sample = texture(atlas.texture, uv as unknown as Parameters<typeof texture>[1]);
  if (atlas.type === 'SDF') return sample.r as unknown as Node<'float'>;
  return median3(
    sample.r as unknown as Node<'float'>,
    sample.g as unknown as Node<'float'>,
    sample.b as unknown as Node<'float'>
  );
};

/**
 * Screen pixels the atlas's distance range spans at `uv`: at least 1, so minified text keeps a
 * pixel's ramp rather than vanishing in aliasing. Uses `fwidth`: call it outside any branch.
 * @internal
 */
export const getMtsdfScreenPxRange = (atlas: MtsdfAtlas, uv: Node<'vec2'>): Node<'float'> => {
  const unitRange = vec2(atlas.pxRange / atlas.width, atlas.pxRange / atlas.height);
  const screenTexSize = vec2(1).div(fwidth(uv));
  return max(unitRange.dot(screenTexSize).mul(0.5), float(1)) as unknown as Node<'float'>;
};

/**
 * A fragment's coverage of the glyph at `uv` (0..1): `clamp(screenPxRange × (distance − 0.5) +
 * 0.5)`. Uses `fwidth`: call it outside any branch.
 * @internal
 * @param atlas the font's atlas and its range
 * @param uv the atlas UV (`v` from the top, as the layout's)
 */
export const sampleMtsdf = (atlas: MtsdfAtlas, uv: Node<'vec2'>): Node<'float'> => {
  const distance = sampleMtsdfDistance(atlas, uv);
  const screenPxRange = getMtsdfScreenPxRange(atlas, uv);
  return clamp(screenPxRange.mul(distance.sub(0.5)).add(0.5), 0, 1) as unknown as Node<'float'>;
};
