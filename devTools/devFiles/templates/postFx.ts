import { uniform, vec4 } from 'three/tsl';
import type { PostFxPassFn } from 'aekasha/postfx';

/**
 * The PostFX pass TemplateId (made from the dev file server's `postFx` template): the incoming
 * colour scaled by its `intensity` param. Build the pass's effect on `ctx.colorNode` (the chain's
 * colour so far); `ctx` also has the scene's colour, depth and normals.
 */
export const fxNode: PostFxPassFn = (params, ctx) => {
  // A live param is a uniform: `setParam` writes it without rebuilding the chain
  const intensity = uniform(typeof params.intensity === 'number' ? params.intensity : 1);

  const setParam = (key: string, value: unknown) => {
    if (key === 'intensity' && typeof value === 'number') intensity.value = value;
  };

  return {
    node: vec4(ctx.colorNode.rgb.mul(intensity), ctx.colorNode.a),
    setParam,
  };
};
