// The Decals station's baked crates (p398 Phase 4): a material's eight decals live on one crate
// and baked on its twin (`textShowcaseDecalCrate8` and `textShowcaseDecalCrate8Baked`, the second
// written by the material editor's Decals tab: Bake on this crate in uv1, then Export baked as a
// new material). The crate's geometry is code's: a box with a second UV set, `uv1`, its six faces
// in a 3 × 2 grid of square cells (no overlapping islands, one texel density), which the decals
// and the bake are laid out in. The measurement station's `decalBake` case
// (`textShowcaseMeasure.ts`) draws the same geometry filling the frame.
import * as THREE from 'three/webgpu';
import { createMeshEntity, getGeometry, saveBufferGeometry } from 'aekasha';

/** The crate's geometry's id */
export const DECAL_CRATE_GEOMETRY_ID = 'textShowcaseDecalCrateUv1';
/** The gap round each face's cell in `uv1`, UV units (the export pads 8 texels into it) */
const UV1_PADDING = 0.01;
/** The crates: their size, their place behind the material decals' panel (right of the serial
 * crates), the gap between them and their turn (three faces to the camera) */
const CRATES = { size: 0.6, x: 6.3, z: -1.3, gap: 0.9, turn: (-30 * Math.PI) / 180 };

/**
 * A box with `uv1`: three's box (faces +x, −x, +y, −y, +z, −z, four vertices each, each face's
 * `uv` over the whole square) and each face's `uv` again in its cell of a 3 × 2 grid of thirds.
 * @param size the cube's side, metres
 */
export const createDecalCrateGeometry = (size: number) => {
  const geometry = new THREE.BoxGeometry(size, size, size);
  const uv = geometry.getAttribute('uv');
  const uv1 = new Float32Array(uv.count * 2);
  const cell = 1 / 3;
  const inner = cell - 2 * UV1_PADDING;
  for (let i = 0; i < uv.count; i++) {
    // Four vertices a face with one segment
    const face = Math.floor(i / 4);
    uv1[i * 2] = (face % 3) * cell + UV1_PADDING + uv.getX(i) * inner;
    uv1[i * 2 + 1] = Math.floor(face / 3) * cell + UV1_PADDING + uv.getY(i) * inner;
  }
  geometry.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
  return geometry;
};

/** The crate's registered geometry (one for both crates and the measurement's) */
const getDecalCrateGeometry = () =>
  getGeometry(DECAL_CRATE_GEOMETRY_ID) ??
  saveBufferGeometry(createDecalCrateGeometry(CRATES.size), {
    id: DECAL_CRATE_GEOMETRY_ID,
    debugData: { name: 'Text showcase: decal crate (uv1)' },
  });

/**
 * Places the live crate and its baked twin, right of the serial crates.
 * @param x the Decals station's x
 */
export const createDecalCrates = (x: number) => {
  const geo = getDecalCrateGeometry();
  const crates = [
    { mat: 'textShowcaseDecalCrate8', appId: 'textShowcaseDecalCrateLive', name: 'live decals' },
    {
      mat: 'textShowcaseDecalCrate8Baked',
      appId: 'textShowcaseDecalCrateBaked',
      name: 'baked decals',
    },
  ];
  crates.forEach(({ mat, appId, name }, i) => {
    createMeshEntity(
      {
        geo,
        mat,
        position: { x: x + CRATES.x + i * CRATES.gap, y: CRATES.size / 2, z: CRATES.z },
        rotation: { y: CRATES.turn },
        castShadow: true,
        receiveShadow: true,
      },
      { appId, debugData: { name: `Text showcase: decal crate, ${name}` } }
    );
  });
};
