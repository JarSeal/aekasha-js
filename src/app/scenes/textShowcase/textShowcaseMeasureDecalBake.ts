// The text showcase measurement station's decalBake case (p398 Phase 4): the baked crates' geometry
// (`textShowcaseDecalCrates.ts`, its `uv1`) as a 24 m cube whose front face fills the view, drawn
// with `textMeasureDecalBake`'s material: `live` the crate's eight material decals
// (`textShowcaseDecalCrate8`: four atlas cells, four texts), `baked` the same baked into one
// `BAKED` decal (`textShowcaseDecalCrate8Baked`), `none` a plain material of the same params (the
// reference): each decal layer's GPU cost per pixel of the frame, for `devTools/bench/textMeasure.ts`'
// `decalBake` suite. Its own module, imported only for this case.
import {
  createMaterial,
  createMeshEntity,
  getGeometry,
  saveBufferGeometry,
  type ECSWorld,
} from 'aekasha';
import { createDecalCrateGeometry } from './textShowcaseDecalCrates';
import {
  TEXT_MEASURE_POSE,
  TEXT_MEASURE_WALL,
  type TextMeasureParams,
  type TextMeasureState,
} from './textShowcaseMeasure';

/** The cube's side and its front face's distance from the camera: 12 m at fov 50° sees 11.2 m
 * by 19.9 m, inside the face */
const CUBE = { size: 24, faceDistance: 12 };
const GEOMETRY_ID = 'textShowcaseMeasureDecalCrate';

/** Each variant's material: the scene JSON's two, and a plain one of their params */
const MATERIALS = {
  live: 'textShowcaseDecalCrate8',
  baked: 'textShowcaseDecalCrate8Baked',
} as const;

/**
 * Builds the decalBake case: the cube in the variant's material.
 * @returns the state the probe reads, and what the scene's exit calls (nothing: the mesh goes
 *   with the scene)
 */
export const createDecalBakeMeasureStation = (params: TextMeasureParams, world: ECSWorld) => {
  const state: TextMeasureState = { params, texts: 0, setTextMs: 0 };
  const geo =
    getGeometry(GEOMETRY_ID) ??
    saveBufferGeometry(createDecalCrateGeometry(CUBE.size), {
      id: GEOMETRY_ID,
      debugData: { name: 'Text showcase: measurement decal crate (uv1)' },
    });
  const mat =
    params.decalBake === 'none'
      ? createMaterial({
          id: 'textShowcase_measureCratePlain',
          type: 'STANDARD',
          params: { color: '#9a7a52', roughness: 0.8, metalness: 0 },
        })
      : MATERIALS[params.decalBake];
  const camera = TEXT_MEASURE_POSE.front.pos;
  createMeshEntity(
    {
      geo,
      mat,
      position: { x: 0, y: TEXT_MEASURE_WALL.y, z: camera.z - CUBE.faceDistance - CUBE.size / 2 },
    },
    {
      appId: 'textShowcaseMeasureDecalCrate',
      world,
      debugData: { name: 'Text showcase: measurement decal crate' },
    }
  );
  return { state, remove: () => {} };
};
