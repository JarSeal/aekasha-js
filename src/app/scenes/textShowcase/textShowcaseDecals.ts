// The text showcase's Decals station (p396 Phase 3): placed decals (`aekasha/decals`). Its crate,
// barrel and wall and their decals are the scene JSON's (`textShowcase.scene.json`'s `meshes` and
// `decals`: placed by the scene load after its JSON meshes, in the target's space, the `up` of
// each face its own +y); this code adds a box turned on the step clock with a decal placed by
// `createDecalEntityAsync`, whose patch the decals' system rebuilds as the box turns. Made last in
// the scene, after the Labels station's bodies: the entities before it keep their ids. Right of
// it, material decals (Phase 4: a material's `decals`, in its meshes' UV space): the scene JSON's
// stamped crate (on every face: each has the whole UV square) and panel (two atlases, a turned
// scorch over its glow, a tinted leak, a glowing stain), and a basic sign made here, its material
// through `ensureMaterialDependencies` (unlit: its decals write the colour alone).
import * as THREE from 'three/webgpu';
import {
  createMaterial,
  createMeshEntity,
  type ECSWorld,
  ensureMaterialDependencies,
  type MatProps,
} from 'aekasha';
import { createDecalEntityAsync } from 'aekasha/decals';
import { createTextShowcaseBox } from './textShowcaseStations';

/** The turning box: its place across the station on x, its size, its swing either way (radians)
 * and its period in physics steps (60 a second) */
const TURNER = { x: 2.7, z: 0.6, size: 0.8, swing: (50 * Math.PI) / 180, periodSteps: 360 };

// #region material-decals (shown in the Hub: features/decals, "Material decals")
/** The basic sign's material: a crack and a turned stain over a pale colour, unlit */
const SIGN_MATERIAL: MatProps = {
  id: 'textShowcaseDecalSign',
  type: 'BASIC',
  params: { color: '#e8e2d0' },
  decals: [
    {
      source: { kind: 'ATLAS', atlas: 'decalsStructure', cell: 'crack02' },
      uv: { center: [0.5, 0.5], size: [0.9, 0.9] },
      color: '#3a332c',
    },
    {
      source: { kind: 'ATLAS', atlas: 'decalsStructure', cell: 'stain01' },
      uv: { center: [0.25, 0.3], size: [0.3, 0.4], rotation: -0.4 },
    },
  ],
};
// #endregion material-decals
/** The sign: its place across the station on x and its size, standing on the ground */
const SIGN = { x: 7.4, z: 0.5, width: 0.8, height: 0.6 };

/**
 * Decals: the scene JSON's on a crate, a barrel and a wall, a crack placed by code on a box
 * turned on the step clock (its patch rebuilt as it turns), and material decals (the JSON's
 * stamped crate and panel, and a basic sign made here).
 * @returns the step system's work: turns the box
 */
export const createDecalsStationAsync = async (x: number, world: ECSWorld) => {
  const turnerId = createTextShowcaseBox(
    'DecalsTurner',
    { x: TURNER.size, y: TURNER.size, z: TURNER.size },
    { x: x + TURNER.x, y: TURNER.size / 2, z: TURNER.z },
    '#7f8a8f'
  );
  // #region decal-entity (shown in the Hub: features/decals, "Placed decals")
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
  // #endregion decal-entity
  // #region material-decals-create (shown in the Hub: features/decals, "Material decals")
  // A material's decals from code: their atlas slots and the layer's code loaded first
  await ensureMaterialDependencies(SIGN_MATERIAL);
  createMeshEntity(
    {
      geo: new THREE.PlaneGeometry(SIGN.width, SIGN.height),
      mat: createMaterial(SIGN_MATERIAL),
      position: { x: x + SIGN.x, y: SIGN.height / 2, z: SIGN.z },
    },
    { appId: 'textShowcaseDecalSign', debugData: { name: 'Text showcase: material decals sign' } }
  );
  // #endregion material-decals-create
  return (step: number) => {
    const angle = TURNER.swing * Math.sin((2 * Math.PI * step) / TURNER.periodSteps);
    world.setTransform(turnerId, {
      rot: { x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) },
    });
  };
};
