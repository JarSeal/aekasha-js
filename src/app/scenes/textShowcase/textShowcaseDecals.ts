// The text showcase's Decals station (p396 Phase 3): placed decals (`aekasha/decals`). Its crate,
// barrel and wall and their decals are the scene JSON's (`textShowcase.scene.json`'s `meshes` and
// `decals`: placed by the scene load after its JSON meshes, in the target's space, the `up` of
// each face its own +y); this code adds a box turned on the step clock with a decal placed by
// `createDecalEntityAsync`, whose patch the decals' system rebuilds as the box turns. Made last in
// the scene, after the Labels station's bodies: the entities before it keep their ids.
import type { ECSWorld } from 'aekasha';
import { createDecalEntityAsync } from 'aekasha/decals';
import { createTextShowcaseBox } from './textShowcaseStations';

/** The turning box: its place across the station on x, its size, its swing either way (radians)
 * and its period in physics steps (60 a second) */
const TURNER = { x: 2.7, z: 0.6, size: 0.8, swing: (50 * Math.PI) / 180, periodSteps: 360 };

/**
 * Decals: the scene JSON's on a crate, a barrel and a wall, and a crack placed by code on a box
 * turned on the step clock (its patch rebuilt as it turns).
 * @returns the step system's work: turns the box
 */
export const createDecalsStationAsync = async (x: number, world: ECSWorld) => {
  const turnerId = createTextShowcaseBox(
    'DecalsTurner',
    { x: TURNER.size, y: TURNER.size, z: TURNER.size },
    { x: x + TURNER.x, y: TURNER.size / 2, z: TURNER.z },
    '#7f8a8f'
  );
  // A crack on the box's front face, in its own space: its patch follows the box as it turns
  await createDecalEntityAsync(
    {
      target: turnerId,
      position: { x: 0, y: 0.05, z: TURNER.size / 2 },
      normal: { x: 0, y: 0, z: 1 },
      source: { kind: 'ATLAS', atlas: 'decalsStructure', cell: 'crack02' },
      size: 0.6,
      material: 'decalsStructure_blend',
      // The cell's albedo replaces the box's: darkened, the crack reads on its pale blue
      color: '#46403a',
    },
    { appId: 'textShowcaseDecalsTurnerCrack', world }
  );
  return (step: number) => {
    const angle = TURNER.swing * Math.sin((2 * Math.PI * step) / TURNER.periodSteps);
    world.setTransform(turnerId, {
      rot: { x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) },
    });
  };
};
