import fs from 'node:fs';
import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { createGlyphPageGpu } from './GlyphPageGpu';

// p395 Phase 2 step 4: the dynamic pages' GPU operations on stand-in backends (the calls each
// backend gets), and three's own sources for every internal they use: a three upgrade that
// renames one fails here, not on a page in a browser.

/** A three source file under `src/renderers/` (the repo's `node_modules`: three's `exports`
 * hide its folder from a resolve) */
const THREE_RENDERERS = new URL('../../../../node_modules/three/src/renderers/', import.meta.url);
const readThree = (file: string) => fs.readFileSync(new URL(file, THREE_RENDERERS), 'utf8');

describe('three’s internals the pages use', () => {
  it('are where GlyphPageGpu.ts reads them (check these on a three update)', () => {
    // A texture marked for update whose data isn't ready is allocated, not uploaded
    expect(readThree('common/Textures.js')).toContain('if ( texture.source.dataReady === true ) {');
    // WebGPU: the GPU texture on the backend's data, copyable into
    const webgpu = readThree('webgpu/utils/WebGPUTextureUtils.js');
    expect(webgpu).toContain('textureData.texture = backend.device.createTexture(');
    expect(webgpu).toContain('GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST');
    // WebGL2: the GL texture on the backend's data, the cached binding and unpack state
    const webgl = readThree('webgl-fallback/utils/WebGLTextureUtils.js');
    expect(webgl).toMatch(/backend\.set\( texture, \{\s+textureGPU,/);
    const state = readThree('webgl-fallback/utils/WebGLState.js');
    expect(state).toContain('bindTexture( webglType, webglTexture, webglSlot ) {');
    expect(state).toContain('pixelStorei( name, value ) {');
    // The renderer's copy into an array layer (WebGL2: copyTexSubImage3D a layer at a time)
    expect(webgl).toContain('gl.copyTexSubImage3D( glTextureType, dstLevel, dstX, dstY, dstZ + i');
    expect(readThree('common/Renderer.js')).toContain('\tinitTexture( texture ) {');
  });
});

/** A renderer of a stand-in backend, recording what the pages ask of it */
const createRenderer = (backend: object) => {
  const copies: { z: number; to: THREE.Texture; region: unknown }[] = [];
  const renderer = {
    backend,
    initTexture: vi.fn(),
    copyTextureToTexture: vi.fn(
      (_from: THREE.Texture, to: THREE.Texture, region: THREE.Box3 | null, at: THREE.Vector3) =>
        copies.push({ z: at.z, to, region: region && region.min.z })
    ),
  };
  return {
    renderer: renderer as unknown as THREE.WebGPURenderer,
    copies,
    init: renderer.initTexture,
  };
};

describe('createGlyphPageGpu', () => {
  it('allocates pages without an upload and copies the previous ones’ layers', () => {
    const { renderer, copies, init } = createRenderer({ isWebGPUBackend: true });
    const gpu = createGlyphPageGpu(renderer, { pageSize: 2048, channels: 4 });
    const first = gpu.createPages(1);
    expect(first.image).toMatchObject({ width: 2048, height: 2048, depth: 1, data: null });
    expect([first.format, first.type, first.generateMipmaps]).toEqual([
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
      false,
    ]);
    expect(first.source.dataReady).toBe(false);
    expect(first.version).toBeGreaterThan(0);
    expect(init).toHaveBeenCalledWith(first);
    const grown = gpu.createPages(3, gpu.createPages(2));
    expect(grown.image.depth).toBe(3);
    expect(copies.map(({ z, to, region }) => [z, to === grown, region])).toEqual([
      [0, true, 0],
      [1, true, 1],
    ]);
    // The static atlas into page 0, whole
    gpu.copyStaticAtlas(new THREE.DataTexture(), first);
    expect(copies[2]).toMatchObject({ z: 0, to: first, region: null });
    // An SDF font's pages are one channel
    expect(createGlyphPageGpu(renderer, { pageSize: 64, channels: 1 }).createPages(1).format).toBe(
      THREE.RedFormat
    );
  });

  it('writes a rect of a page with WebGPU’s queue', () => {
    const writeTexture = vi.fn();
    const texture = {};
    const { renderer } = createRenderer({
      isWebGPUBackend: true,
      device: { queue: { writeTexture } },
      get: () => ({ texture }),
    });
    const gpu = createGlyphPageGpu(renderer, { pageSize: 2048, channels: 4 });
    const data = new Uint8Array(30 * 20 * 4);
    gpu.writeRect(gpu.createPages(2), 1, 100, 40, 30, 20, data);
    expect(writeTexture).toHaveBeenCalledWith(
      { texture, origin: { x: 100, y: 40, z: 1 } },
      data,
      { offset: 0, bytesPerRow: 120, rowsPerImage: 20 },
      { width: 30, height: 20, depthOrArrayLayers: 1 }
    );
  });

  it('writes a rect of a page with WebGL2’s texSubImage3D, through three’s cached state', () => {
    const gl = {
      TEXTURE_2D_ARRAY: 1,
      RGBA: 2,
      RED: 3,
      UNSIGNED_BYTE: 4,
      UNPACK_ALIGNMENT: 10,
      UNPACK_ROW_LENGTH: 11,
      UNPACK_FLIP_Y_WEBGL: 12,
      UNPACK_PREMULTIPLY_ALPHA_WEBGL: 13,
      UNPACK_IMAGE_HEIGHT: 14,
      UNPACK_SKIP_PIXELS: 15,
      UNPACK_SKIP_ROWS: 16,
      UNPACK_SKIP_IMAGES: 17,
      texSubImage3D: vi.fn(),
      pixelStorei: vi.fn(),
    };
    const state = { bindTexture: vi.fn(), pixelStorei: vi.fn() };
    const textureGPU = {};
    const { renderer } = createRenderer({ gl, state, get: () => ({ textureGPU }) });
    const gpu = createGlyphPageGpu(renderer, { pageSize: 2048, channels: 1 });
    const data = new Uint8Array(7 * 5);
    gpu.writeRect(gpu.createPages(1), 0, 3, 9, 7, 5, data);
    expect(state.bindTexture).toHaveBeenCalledWith(gl.TEXTURE_2D_ARRAY, textureGPU);
    expect(state.pixelStorei).toHaveBeenCalledWith(gl.UNPACK_ALIGNMENT, 1);
    expect(state.pixelStorei).toHaveBeenCalledWith(gl.UNPACK_ROW_LENGTH, 0);
    expect(gl.pixelStorei).not.toHaveBeenCalled();
    expect(gl.texSubImage3D).toHaveBeenCalledWith(
      gl.TEXTURE_2D_ARRAY,
      0,
      3,
      9,
      0,
      7,
      5,
      1,
      gl.RED,
      gl.UNSIGNED_BYTE,
      data
    );
  });
});
