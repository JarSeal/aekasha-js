import { uv } from 'three/tsl';
// The real generic `Node<T>` typings (the `three/tsl` `Node` is a loose local shim)
import type { MeshStandardNodeMaterial, Node } from 'three/webgpu';
import type { TextureSetInput } from 'aekasha/texturesets';
import { sampleTextureSet, transformTangentNormalToView } from 'aekasha/toolkit/terrain';

/**
 * The TSL material TemplateId (made from the dev file server's `tslSurfaceMaterial` template): its
 * `surface` input, a texture set (`{ "textureSet": id }`, the `textureSets()` feature), tiled over
 * the mesh's UV a tile per `physicalSize` metres (a mesh whose UVs are in metres), its albedo
 * tinted by the `color` input. Each value of the JSON's `inputs` arrives here as a node: a
 * `#rrggbb` colour or a number is a uniform the material editor's Params tab edits. Set the
 * material's sockets (`colorNode`, `roughnessNode`, `normalNode`, …) from them; the toolkit's
 * `textureSetSurface` material does the rest of the set's fields (`tint`, `normalStrength`, …).
 */
export const setup = (
  inputs: { color: Node<'color'>; surface: TextureSetInput },
  material: MeshStandardNodeMaterial
) => {
  const set = inputs.surface;
  const tileUv = (uv() as unknown as Node<'vec2'>).div(
    set.physicalSize as unknown as Node<'vec2'>
  ) as Node<'vec2'>;
  const surface = sampleTextureSet(set, tileUv);

  material.colorNode = surface.albedo.mul(inputs.color);
  if (surface.roughness) material.roughnessNode = surface.roughness;
  if (surface.ao) material.aoNode = surface.ao;
  // The normal map's frame is the tiling UV's, not the mesh UV's that three's `normalMap()` uses
  if (surface.normalTS) {
    material.normalNode = transformTangentNormalToView(surface.normalTS, tileUv);
  }
};
