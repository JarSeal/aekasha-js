// The text showcase measurement station's decals case (p397 Phase 2): `textMeasureCount` text
// decals (`createDecalEntityAsync`, the scene pool for `plexSans`), the grid's strings in its
// cells, on a wall of 0.25 m cells facing the camera, for `devTools/bench/textMeasure.ts`' `decals`
// suite. `textMeasureDecalSurface=flat` keeps the wall flat (a quad per glyph, the flat path);
// `ripple` waves it 3 mm along x over 1 m (past the flat test's 2 mm), so every decal takes the
// glyph grid over the same area: its patch the wall's triangles under the box, the fragment
// finding its glyphs in the grid. Its own module, imported only for this case, so the decals'
// code isn't in the scene's chunk for the others.
import * as THREE from 'three/webgpu';
import { createMaterial, createMeshEntity, type ECSWorld } from 'aekasha';
import { createDecalEntityAsync } from 'aekasha/decals';
import {
  getTextMeasureGrid,
  getTextMeasureString,
  TEXT_MEASURE_WALL,
  type TextMeasureParams,
  type TextMeasureState,
} from './textShowcaseMeasure';

/** The wall's cells, metres, and its ripple: amplitude and wavelength along x */
const WALL_CELL = 0.25;
const RIPPLE = { amplitude: 0.003, wavelength: 1 };
/** A decal's box around its text: the grid's text width in em (`textShowcaseMeasure.ts`') and
 * a line's height */
const BOX_EM = { width: 6.6, height: 1.3 };

/** The wall: a plane of 0.25 m cells over the grid, rippled for `ripple` */
const createWallGeometry = (isRipple: boolean) => {
  const width = TEXT_MEASURE_WALL.width + 1;
  const height = TEXT_MEASURE_WALL.height + 1;
  const geometry = new THREE.PlaneGeometry(
    width,
    height,
    Math.round(width / WALL_CELL),
    Math.round(height / WALL_CELL)
  );
  if (isRipple) {
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      position.setZ(i, RIPPLE.amplitude * Math.sin((2 * Math.PI * x) / RIPPLE.wavelength));
    }
    geometry.computeVertexNormals();
  }
  return geometry;
};

/**
 * Builds the decals case: the wall and a text decal per grid cell on it.
 * @returns the state the probe reads, and what the scene's exit calls (nothing: the decals go
 *   with the scene)
 */
export const createDecalMeasureStationAsync = async (
  params: TextMeasureParams,
  world: ECSWorld
) => {
  const state: TextMeasureState = { params, texts: 0, setTextMs: 0 };
  const wallId = createMeshEntity(
    {
      geo: createWallGeometry(params.decalSurface === 'ripple'),
      mat: createMaterial({
        id: 'textShowcase_measureDecalWall',
        type: 'BASIC',
        params: { color: '#1d2228' },
      }),
      position: { x: 0, y: TEXT_MEASURE_WALL.y, z: TEXT_MEASURE_WALL.z },
    },
    {
      appId: 'textShowcaseMeasureDecalWall',
      debugData: { name: 'Text showcase: measurement decal wall' },
    }
  );
  const grid = getTextMeasureGrid(params.count);
  const size: [number, number] = [grid.size * BOX_EM.width, grid.size * BOX_EM.height];
  for (let i = 0; i < params.count; i++) {
    // In the wall's space: its centre at its position
    const id = await createDecalEntityAsync(
      {
        target: wallId,
        position: { x: grid.x(i), y: grid.y(i) - TEXT_MEASURE_WALL.y, z: 0 },
        normal: { x: 0, y: 0, z: 1 },
        source: {
          kind: 'TEXT',
          text: getTextMeasureString(i),
          font: params.font,
          color: '#f4efe6',
        },
        size,
        depth: 0.1,
      },
      { world }
    );
    if (id !== null) state.texts++;
  }
  return { state, remove: () => {} };
};
