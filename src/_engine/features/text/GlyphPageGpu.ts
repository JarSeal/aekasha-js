import * as THREE from 'three/webgpu';

// A dynamic font's pages on the GPU (p395 D2, Phase 2 step 4): a 2D array texture (a page a
// layer), allocated without an upload, grown by a copy of its layers on the GPU, page 0 the static
// atlas copied in, and a batch's runs written as sub-rects. Never `needsUpdate` after the
// allocation: three r187 ignores a texture's `updateRanges` and uploads it whole (16 MB a page:
// 1-2 frames dropped on a phone for one glyph, Phase 1). r187 has no public sub-rect upload, so
// the writes go through the backends' internals (`GlyphPageGpu.test.ts` fails on a three that
// renames them): WebGPU's `backend.get(texture).texture` and `device.queue.writeTexture`, WebGL2's
// `textureGPU`, `state.bindTexture` and `state.pixelStorei` (three caches the unpack state: a
// bare `gl.pixelStorei` would leave its cache wrong) and `texSubImage3D`.

/**
 * A dynamic font's pages' texture operations. The pages are a `DataArrayTexture` of `pageSize`²
 * layers, RGBA (an `MTSDF` or `MSDF` font) or R (`SDF`), 8 bits a channel, linear, without mips.
 * @internal
 */
export type GlyphPageGpu = {
  /**
   * A texture of `layers` pages, allocated on the GPU without an upload (zeros); `previous`'s
   * pages copied into its first layers on the GPU.
   */
  createPages(layers: number, previous?: THREE.DataArrayTexture): THREE.DataArrayTexture;
  /** Copies a static atlas (a 2D texture of the pages' format, at most a page) into page 0's
   * top left corner, on the GPU. */
  copyStaticAtlas(atlas: THREE.Texture, pages: THREE.DataArrayTexture): void;
  /** Writes a rect of a page: `data` holds its rows top first, `width × channels` bytes each. */
  writeRect(
    pages: THREE.DataArrayTexture,
    page: number,
    x: number,
    y: number,
    width: number,
    height: number,
    data: Uint8Array
  ): void;
};

/** The WebGPU backend's members used here (three's types leave them out, and the project has no
 * WebGPU type declarations: the queue's one call, typed as used) */
type WebGPUBackendInternals = {
  isWebGPUBackend: true;
  device: {
    queue: {
      writeTexture(
        destination: { texture: object; origin: { x: number; y: number; z: number } },
        data: Uint8Array,
        layout: { offset: number; bytesPerRow: number; rowsPerImage: number },
        size: { width: number; height: number; depthOrArrayLayers: number }
      ): void;
    };
  };
  get(texture: THREE.Texture): { texture?: object };
};

/** The WebGL2 backend's members used here */
type WebGLBackendInternals = {
  isWebGPUBackend?: false;
  gl: WebGL2RenderingContext;
  state: {
    bindTexture(target: number, texture: WebGLTexture | null): void;
    pixelStorei(name: number, value: number | boolean): void;
  };
  get(texture: THREE.Texture): { textureGPU?: WebGLTexture };
};

/**
 * The pages' texture operations on a renderer (initialised: its backend chosen).
 * @internal
 * @param opts.pageSize a page's side in pixels
 * @param opts.channels 4 (RGBA) or 1 (R)
 */
export const createGlyphPageGpu = (
  renderer: THREE.WebGPURenderer,
  opts: { pageSize: number; channels: 1 | 4 }
): GlyphPageGpu => {
  const { pageSize, channels } = opts;
  const backend = renderer.backend as unknown as WebGPUBackendInternals | WebGLBackendInternals;
  const region = new THREE.Box3();
  const position = new THREE.Vector3();

  const createPages = (layers: number, previous?: THREE.DataArrayTexture) => {
    const pages = new THREE.DataArrayTexture(null, pageSize, pageSize, layers);
    pages.name = 'glyphPages';
    pages.format = channels === 4 ? THREE.RGBAFormat : THREE.RedFormat;
    pages.type = THREE.UnsignedByteType;
    pages.colorSpace = THREE.NoColorSpace;
    pages.minFilter = THREE.LinearFilter;
    pages.magFilter = THREE.LinearFilter;
    pages.wrapS = THREE.ClampToEdgeWrapping;
    pages.wrapT = THREE.ClampToEdgeWrapping;
    pages.generateMipmaps = false;
    pages.flipY = false;
    pages.unpackAlignment = 1;
    // Allocated, not uploaded: three creates the GPU texture and skips data that isn't ready
    pages.needsUpdate = true;
    pages.source.dataReady = false;
    renderer.initTexture(pages);
    if (previous) {
      for (let layer = 0; layer < previous.image.depth; layer++) {
        region.min.set(0, 0, layer);
        region.max.set(pageSize, pageSize, layer + 1);
        position.set(0, 0, layer);
        renderer.copyTextureToTexture(previous, pages, region, position);
      }
    }
    return pages;
  };

  const copyStaticAtlas = (atlas: THREE.Texture, pages: THREE.DataArrayTexture) => {
    renderer.initTexture(atlas);
    position.set(0, 0, 0);
    renderer.copyTextureToTexture(atlas, pages, null, position);
  };

  const writeRect = (
    pages: THREE.DataArrayTexture,
    page: number,
    x: number,
    y: number,
    width: number,
    height: number,
    data: Uint8Array
  ) => {
    if (backend.isWebGPUBackend) {
      const texture = backend.get(pages).texture;
      if (!texture) throw new Error('the glyph pages have no GPU texture');
      backend.device.queue.writeTexture(
        { texture, origin: { x, y, z: page } },
        data,
        { offset: 0, bytesPerRow: width * channels, rowsPerImage: height },
        { width, height, depthOrArrayLayers: 1 }
      );
      return;
    }
    const { gl, state } = backend;
    const texture = backend.get(pages).textureGPU;
    if (!texture) throw new Error('the glyph pages have no GPU texture');
    state.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    state.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    state.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    state.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0);
    state.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    state.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    state.pixelStorei(gl.UNPACK_SKIP_IMAGES, 0);
    gl.texSubImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      x,
      y,
      page,
      width,
      height,
      1,
      channels === 4 ? gl.RGBA : gl.RED,
      gl.UNSIGNED_BYTE,
      data
    );
  };

  return { createPages, copyStaticAtlas, writeRect };
};
