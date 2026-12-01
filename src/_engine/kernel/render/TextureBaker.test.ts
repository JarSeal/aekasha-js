import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { vec4 } from 'three/tsl';
import { buildShader } from './testing/BuildShader';
import { createBakeMaterial, getUvSetAttributeName } from './TextureBaker';

// p398 D3: a mesh bake laid out in a UV set (the decal bake's uv1), its vertex stage built by
// three's WGSLNodeBuilder in Node. The renders need a GPU: the scenes in the render CLAUDE.md
// check them.

/** A box with every UV set, each its own copy */
const createBox = () => {
  const geometry = new THREE.BoxGeometry();
  for (const name of ['uv1', 'uv2', 'uv3']) {
    geometry.setAttribute(name, geometry.getAttribute('uv').clone());
  }
  return geometry;
};

/** The vertex stage's `main` of a bake material */
const getVertexMain = (meshUvSet: number | null) => {
  const wgsl = buildShader(createBakeMaterial('t', vec4(1, 0, 0, 1), meshUvSet), createBox());
  const vertex = wgsl.slice(0, wgsl.indexOf('// Three.js', 10));
  return vertex.slice(vertex.indexOf('fn main('));
};

describe('createBakeMaterial', () => {
  test('places a mesh vertex at its UV in the set: u across, v down', () => {
    expect(getVertexMain(0)).toMatch(/\( uv\.x \* 2\.0 \) - 1\.0/);
    expect(getVertexMain(0)).toMatch(/1\.0 - \( uv\.y \* 2\.0 \)/);
    const set2 = getVertexMain(2);
    expect(set2).toMatch(/\( uv2\.x \* 2\.0 \) - 1\.0/);
    expect(set2).not.toMatch(/\buv\.x/);
  });

  test('draws both faces of a mesh, the full-screen triangle without a mesh', () => {
    expect(createBakeMaterial('t', vec4(1), 1).side).toBe(THREE.DoubleSide);
    const quad = createBakeMaterial('t', vec4(1), null);
    expect(quad.side).toBe(THREE.FrontSide);
    expect(getVertexMain(null)).not.toMatch(/\buv\b/);
  });

  test('names a UV set’s attribute as three does', () => {
    expect([0, 1, 2, 3].map(getUvSetAttributeName)).toEqual(['uv', 'uv1', 'uv2', 'uv3']);
  });
});
