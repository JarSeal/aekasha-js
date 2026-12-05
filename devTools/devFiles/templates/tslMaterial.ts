// The real generic `Node<T>` typings (the `three/tsl` `Node` is a loose local shim)
import type { MeshStandardNodeMaterial, Node } from 'three/webgpu';

/**
 * The TSL material TemplateId (made from the dev file server's `tslMaterial` template): its
 * `color` input as the surface's colour. Each value of its JSON's `inputs` arrives here as a node:
 * a `#rrggbb` colour or a number is a uniform the material editor's Params tab edits, a texture id
 * a texture node (sample it with `.sample(uv())`). Set the material's sockets (`colorNode`,
 * `roughnessNode`, `normalNode`, …) from them; the JSON's `nodes` give a socket its own function.
 */
export const setup = (inputs: { color: Node<'color'> }, material: MeshStandardNodeMaterial) => {
  material.colorNode = inputs.color;
};
