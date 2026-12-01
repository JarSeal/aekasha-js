// The text showcase's Decals station (p396 Phase 3): placed decals (`aekasha/decals`). Its crate,
// barrel and wall and their decals are the scene JSON's (`textShowcase.scene.json`'s `meshes` and
// `decals`: placed by the scene load after its JSON meshes, in the target's space, the `up` of
// each face its own +y; p397's text decals, FRAGILE on the crate and a number plate on the wall
// (flat: a quad per glyph) and UN 1203 round the barrel (curved: the barrel's patch and the glyph
// grid), among them); this code adds a box turned on the step clock with a decal placed by
// `createDecalEntityAsync`, whose patch the decals' system rebuilds as the box turns, and a
// generated rock with a text painted on its lumpy front (p397 Phase 2, the grid). Made last in
// the scene, after the Labels station's bodies: the entities before it keep their ids. Right of
// it, material decals (Phase 4: a material's `decals`, in its meshes' UV space): the scene JSON's
// stamped crate (on every face: each has the whole UV square) and panel (two atlases, a turned
// scorch over its glow, a tinted leak, a glowing stain), and a basic sign made here, its material
// through `ensureMaterialDependencies` (unlit: its decals write the colour alone; p397 Phase 4 a
// text over them, its font loaded with its decals' code). Behind and left of them the JSON's
// serial crates (p397 Phase 4): a material's text decals, a worn stamp and a raised stencil.
import * as THREE from 'three/webgpu';
import { createDecalCrates } from './textShowcaseDecalCrates';
import {
  createMaterial,
  createMeshEntity,
  type ECSWorld,
  ensureMaterialDependencies,
  type MatProps,
} from 'aekasha';
import { createDecalEntityAsync } from 'aekasha/decals';
import { generateRock } from 'aekasha/toolkit/geometry';
import { createTextShowcaseBox } from './textShowcaseStations';

/** The turning box: its place across the station on x, its size, its swing either way (radians)
 * and its period in physics steps (60 a second) */
const TURNER = { x: 2.7, z: 0.6, size: 0.8, swing: (50 * Math.PI) / 180, periodSteps: 360 };

// #region material-decals (shown in the Hub: features/decals, "Material decals")
/** The basic sign's material: a crack and a turned stain over a pale colour, and a text over
 * them (a font's, laid out in its UV rect), unlit */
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
    {
      source: { kind: 'TEXT', text: 'STAFF ONLY', font: 'plexSansDisplay', color: '#1d3b52' },
      uv: { center: [0.5, 0.8], size: [0.84, 0.22] },
    },
  ],
};
// #endregion material-decals
/** The sign: its place across the station on x and its size, standing on the ground */
const SIGN = { x: 7.4, z: 0.5, width: 0.8, height: 0.6 };
/** The rock: its place across the station on x, its generator's radius, detail and seed (its front
 * the most even of a dozen under the text: 0.12 m deep across the box, curved without a fold),
 * and its text's height on its front (a share of the rock's) and size */
const ROCK = {
  x: 0.6,
  z: 1,
  radius: 0.45,
  detail: 5,
  seed: 2,
  textHeight: 0.55,
  textSize: [0.5, 0.16] as [number, number],
};

/** Where a ray from the rock's front (+z) toward its axis hits it at `y`, in its own space */
const findRockFront = (geometry: THREE.BufferGeometry, y: number) => {
  const mesh = new THREE.Mesh(geometry);
  const ray = new THREE.Raycaster(new THREE.Vector3(0, y, 10), new THREE.Vector3(0, 0, -1));
  const [hit] = ray.intersectObject(mesh);
  return hit ? { x: hit.point.x, y: hit.point.y, z: hit.point.z } : { x: 0, y, z: ROCK.radius };
};

/**
 * Decals: the scene JSON's on a crate, a barrel and a wall, a crack placed by code on a box
 * turned on the step clock (its patch rebuilt as it turns), material decals (the JSON's stamped
 * crate and panel, and a basic sign made here) and a text painted on a generated rock.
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
  // A text painted on a generated rock: on its lumpy front no plane is under the box, so its
  // patch is the rock's own and the material finds the glyphs through the decal's grid
  const rock = generateRock({
    radius: ROCK.radius,
    detail: ROCK.detail,
    seed: ROCK.seed,
  });
  const rockId = createMeshEntity(
    {
      geo: rock.geometry,
      mat: 'textShowcaseDecalConcrete',
      position: { x: x + ROCK.x, y: 0, z: ROCK.z },
      castShadow: true,
      receiveShadow: true,
    },
    { appId: 'textShowcaseDecalRock', debugData: { name: 'Text showcase: text decal rock' } }
  );
  // #region text-decal-curved (shown in the Hub: features/decals, "Text decals")
  // A text decal from code: no plane under its box on the rock, so its glyphs are found per pixel
  await createDecalEntityAsync(
    {
      target: rockId,
      position: findRockFront(rock.geometry, rock.height * ROCK.textHeight),
      // Projected straight from the front, the text reads level whatever the lumps' normals
      normal: { x: 0, y: 0, z: 1 },
      source: { kind: 'TEXT', text: 'KM 116', font: 'plexSansDisplay', color: '#e2b93b' },
      size: ROCK.textSize,
      // Deep enough for the lumps curving back across the box, short of the rock's back
      depth: 0.6,
    },
    { appId: 'textShowcaseDecalRockText', world }
  );
  // #endregion text-decal-curved
  // The baked crates (p398 Phase 4): eight material decals live and baked
  createDecalCrates(x);
  return (step: number) => {
    const angle = TURNER.swing * Math.sin((2 * Math.PI * step) / TURNER.periodSteps);
    world.setTransform(turnerId, {
      rot: { x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) },
    });
  };
};
