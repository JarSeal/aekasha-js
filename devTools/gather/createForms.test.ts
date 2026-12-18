import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import type {
  CreateField,
  CreateFileFormDef,
  CreateFormDef,
  CreateSceneEntryFormDef,
  CreateValues,
} from 'aekasha/debug';
import type { DevIndexRow } from '../../src/_engine/debug/DevFilesProtocol';
import {
  addSceneEntry,
  addToSceneLists,
  buildCreateWrites,
  findIssueField,
  getCreateInitialValues,
  getCreateOpenPath,
  getCreatePath,
  getAllFields,
  getSceneAdditions,
  getSceneEntryIssuePath,
  getShownFields,
  isSceneEntryForm,
  validateCreateFolder,
  validateCreateId,
  validateSceneEntryId,
} from '../../src/_engine/debug/create/_dbg__CreateFiles';
import { cameraCreateForm } from '../../src/_engine/kernel/camera/debug/_dbg__CameraCreateForm';
import { lightCreateForm } from '../../src/_engine/kernel/light/debug/_dbg__LightCreateForm';
import { fogCreateForm } from '../../src/_engine/features/fog/debug/_dbg__FogCreateForm';
import { skyBoxCreateForm } from '../../src/_engine/features/skybox/debug/_dbg__SkyBoxCreateForm';
import { postFxCreateForm } from '../../src/_engine/features/postfx/debug/_dbg__PostFxCreateForm';
import { textureCreateForm } from '../../src/_engine/kernel/assets/debug/_dbg__TextureCreateForm';
import { textureArrayCreateForm } from '../../src/_engine/kernel/assets/debug/_dbg__TextureArrayCreateForm';
import { materialCreateForm } from '../../src/_engine/kernel/assets/debug/_dbg__MaterialCreateForm';
import { geometryCreateForm } from '../../src/_engine/kernel/assets/debug/_dbg__GeometryCreateForm';
import { importedAssetCreateForm } from '../../src/_engine/kernel/assets/debug/_dbg__ImportedAssetCreateForm';
import { meshCreateForm } from '../../src/_engine/kernel/mesh/debug/_dbg__MeshCreateForm';
import { physicsMeshCreateForm } from '../../src/_engine/features/physics/debug/_dbg__PhysicsMeshCreateForm';
import { physicsBodyCreateForm } from '../../src/_engine/features/physics/debug/_dbg__PhysicsBodyCreateForm';
import { createPhysicsJointCreateForm } from '../../src/_engine/features/physics/debug/_dbg__PhysicsJointCreateForm';
import { mergeMaterialCreateForm } from '../../src/_engine/features/merging/debug/_dbg__MergeMaterialCreateForm';
import { textureSetCreateForm } from '../../src/_engine/features/texturesets/debug/_dbg__TextureSetCreateForm';
import { fontCreateForm } from '../../src/_engine/features/text/debug/_dbg__FontCreateForm';
import { decalSetCreateForm } from '../../src/_engine/features/terrain/debug/_dbg__DecalSetCreateForm';
import { createScatterCreateForm } from '../../src/_engine/features/instancing/debug/_dbg__ScatterCreateForm';
import { createTerrainBlockCreateForm } from '../../src/_engine/features/terrain/debug/_dbg__TerrainBlockCreateForm';
import { createCharacterCreateForm } from '../../src/_engine/features/character/debug/_dbg__CharacterCreateForm';
import { sceneCreateForm } from '../../src/_engine/kernel/scene/debug/_dbg__SceneCreateForm';
import type { AnimationCreateFormSources } from '../../src/_engine/features/animation/debug/_dbg__AnimationCreateSources';
import { createRigCreateForm } from '../../src/_engine/features/animation/debug/_dbg__RigCreateForm';
import { createClipSetCreateForm } from '../../src/_engine/features/animation/debug/_dbg__ClipSetCreateForm';
import { createAnimGraphCreateForm } from '../../src/_engine/features/animation/debug/_dbg__AnimGraphCreateForm';
import { compileAnimGraph } from '../../src/_engine/features/animation/graph/AnimGraphCompile';
import type { AnimGraphDef } from '../../src/_engine/features/animation/graph/AnimGraphTypes';
import { SCENE_ID_LISTS } from '../../src/_engine/debug/create/_dbg__AddToScene';
import { checkTemplateWrite } from '../devFiles/templates';
import { getCreatedFileLayoutError } from '../layout/layoutRules';
import { ROOT } from '../paths';
import { EngineSceneAssetSchema } from './engineSchemas';
import { GATHERED_SUFFIXES, validateGatheredJson } from './gatheredJson';

// p842 D3: the create forms are written by hand, so nothing at runtime keeps them in step with
// their schemas. This test runs every form's writes as the Create dialog builds them (its
// defaults, and each filled example) through the gather's validation, the layout rules and the
// dev server's template check, and an "Add to scene" through the scene schema.

/** A form's filled values: its dialog's id, folder and values over the defaults */
type CreateExample = { name: string; id?: string; folder?: string; values: CreateValues };

/** A descriptor module and its examples */
type CreateFormCase = { file: string; def: CreateFormDef; examples: CreateExample[] };

// p387 N9
/** A toolkit JSON as the development data has it: its id and source path beside its keys */
const readAnimationJson = (sourcePath: string) => ({
  ...(JSON.parse(fs.readFileSync(path.join(ROOT, sourcePath), 'utf8')) as Record<string, unknown>),
  __sourcePath: sourcePath,
});

/** The animation forms' sources: a model without a rig, one with one, a clip library, and the
 * toolkit's locomotion graph and clip set to copy */
const ANIMATION_SOURCES: AnimationCreateFormSources = {
  getImports: () => [
    {
      id: 'indexHero',
      name: 'Index hero',
      folder: 'src/toolkit/models/characters/indexHero/',
      bones: [
        { name: 'root', depth: 0 },
        { name: 'pelvis', depth: 1 },
        { name: 'spine_01', depth: 2 },
        { name: 'thigh_l', depth: 2 },
      ],
      clips: ['Idle_Loop', 'Walk_Loop', 'Walk-Loop', '1H_Idle'],
      rigId: null,
    },
    {
      id: 'indexRigged',
      name: 'indexRigged',
      folder: 'src/app/importedAssets/',
      bones: [{ name: 'root', depth: 0 }],
      clips: [],
      rigId: 'indexRigged',
    },
    {
      id: 'indexLibrary',
      name: 'indexLibrary',
      folder: 'src/toolkit/animations/indexLibrary/',
      bones: [{ name: 'pelvis', depth: 0 }],
      clips: ['Idle_Loop', 'Jog_Fwd_Loop'],
      rigId: null,
    },
  ],
  getClipSets: () => ({
    humanoidPistol: readAnimationJson(
      'src/toolkit/animations/humanoidLocomotion/humanoidPistol.clipSet.json'
    ),
  }),
  getGraphs: () => ({
    humanoidLocomotion: readAnimationJson(
      'src/toolkit/animations/humanoidLocomotion/humanoidLocomotion.animGraph.json'
    ),
  }),
};

/**
 * Every create form's descriptor module (`_dbg__<Type>CreateForm.ts`, anywhere under `src/`),
 * with at least one filled example. A new form goes here, and on `engineImports.test.ts`' list:
 * the last test fails until it is.
 */
const CREATE_FORMS: CreateFormCase[] = [
  {
    file: 'src/_engine/kernel/scene/debug/_dbg__SceneCreateForm.ts',
    def: sceneCreateForm as CreateFormDef,
    examples: [
      {
        name: 'basic, named, its folder named by its id',
        id: 'harbour',
        values: { starter: 'BASIC', name: 'Harbour', description: 'Boats at dusk' },
      },
      {
        name: 'a copy of another scene’s lists',
        values: { starter: 'COPY_OF', copyOf: 'indexScene' },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/camera/debug/_dbg__CameraCreateForm.ts',
    def: cameraCreateForm,
    examples: [
      {
        name: 'orthographic, in the cameras folder',
        id: 'overviewCamera',
        folder: 'src/app/cameras/',
        values: {
          type: 'ORTHOGRAPHIC',
          frustumSize: 40,
          near: 1,
          far: 500,
          position: { x: 0, y: 100, z: 0 },
          lookAt: { x: 0, y: 0, z: -1 },
        },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/light/debug/_dbg__LightCreateForm.ts',
    def: lightCreateForm as CreateFormDef,
    examples: [
      {
        name: 'hemisphere',
        values: { type: 'HEMISPHERE', color: '#bcd4ff', groundColor: '#3a2f22', intensity: 0.8 },
      },
      { name: 'point', values: { type: 'POINT', intensity: 40, distance: 20, castShadow: true } },
      {
        name: 'directional, in the lights folder',
        folder: 'src/app/lights/',
        values: { type: 'DIRECTIONAL', intensity: 3, castShadow: true },
      },
      {
        name: 'spot with a cookie',
        values: { type: 'SPOT', intensity: 100, angle: 30, penumbra: 0.3, map: 'someCookie' },
      },
    ],
  },
  {
    file: 'src/_engine/features/fog/debug/_dbg__FogCreateForm.ts',
    def: fogCreateForm as CreateFormDef,
    examples: [
      {
        name: 'linear, manual colour, the default',
        values: {
          mode: 'LINEAR',
          linearNear: 20,
          linearFar: 300,
          colorSource: 'MANUAL',
          color: '#aabbcc',
          isDefault: true,
        },
      },
      { name: 'exp2', values: { mode: 'EXP2', exp2Density: 0.01 } },
      {
        name: 'height, in the fogs folder',
        folder: 'src/app/fogs/',
        values: {
          mode: 'HEIGHT',
          heightDensity: 0.05,
          heightBaseHeight: -2,
          heightMaxOpacity: 0.8,
        },
      },
    ],
  },
  {
    file: 'src/_engine/features/skybox/debug/_dbg__SkyBoxCreateForm.ts',
    def: skyBoxCreateForm as CreateFormDef,
    examples: [
      {
        name: 'a colour, the default',
        values: { start: 'COLOR', color: '#203040', isDefault: true },
      },
      { name: 'the SPACE preset', values: { start: 'PRESET', preset: 'SPACE' } },
      {
        name: 'an equirect, in the toolkit',
        id: 'eveningSky',
        folder: 'src/toolkit/skyboxes/eveningSky/',
        values: { start: 'EQUIRECTANGULAR', textureId: 'eveningSkyHdr' },
      },
      { name: 'a cube texture', values: { start: 'CUBE_TEXTURE', textureId: 'desertDunes' } },
    ],
  },
  {
    file: 'src/_engine/features/postfx/debug/_dbg__PostFxCreateForm.ts',
    def: postFxCreateForm as CreateFormDef,
    examples: [
      {
        name: 'off, in the postFx folder',
        id: 'myVignette',
        folder: 'src/app/postFx/',
        values: { enabled: false },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/assets/debug/_dbg__TextureCreateForm.ts',
    def: textureCreateForm as CreateFormDef,
    examples: [
      {
        name: 'an albedo in the scene’s source folder',
        values: {
          fileName: 'src/app/scenes/createFormsTest/source/rock_albedo.png',
          slot: 'baseColor',
        },
      },
      {
        name: 'a normal map, UASTC, not flipped, in the toolkit',
        id: 'rockNormal',
        folder: 'src/toolkit/textures/rockNormal/',
        values: {
          fileName: 'src/toolkit/textures/rockNormal/source/rockNormal.png',
          slot: 'normal',
          colorSpace: '',
          codec: 'uastc',
          flipY: false,
          repeat: false,
        },
      },
      {
        name: 'data, not encoded, from src/public',
        folder: 'src/app/textures/',
        values: { fileName: '/textures/mask.png', slot: 'data', colorSpace: '', codec: 'none' },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/assets/debug/_dbg__TextureArrayCreateForm.ts',
    def: textureArrayCreateForm as CreateFormDef,
    examples: [
      {
        name: 'three albedo layers resized',
        values: { layers: ['grassA', 'grassB', 'grassC'], size: 512, slot: 'baseColor' },
      },
      {
        name: 'data layers at their own size',
        folder: 'src/app/textures/',
        values: { layers: ['maskA'], slot: 'data', colorSpace: '', repeat: false },
      },
    ],
  },
  {
    file: 'src/_engine/features/texturesets/debug/_dbg__TextureSetCreateForm.ts',
    def: textureSetCreateForm as CreateFormDef,
    examples: [
      {
        name: 'LITE textures',
        values: {
          category: 'SAND',
          source: 'PACKINGS',
          packing: 'LITE',
          albedoRough: 'sand02_albedoRough',
          normalHeight: 'sand02_normalHeight',
        },
      },
      {
        name: 'FULL textures in the toolkit',
        id: 'cliffs03',
        folder: 'src/toolkit/textures/cliffs03/',
        values: {
          category: 'CLIFF',
          tileWidth: 4,
          tileHeight: 4,
          heightScale: 0.2,
          packing: 'FULL',
          albedoHeight: 'cliffs03_albedoHeight',
          normal: 'cliffs03_normal',
          orm: 'cliffs03_orm',
        },
      },
      { name: 'MINIMAL', values: { packing: 'MINIMAL', albedoHeight: 'flat01_albedoHeight' } },
      {
        name: 'a generator, FULL',
        values: {
          source: 'PROCEDURAL',
          generator: 'sandRipples',
          seed: 7,
          size: 512,
          packing: 'FULL',
        },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/assets/debug/_dbg__MaterialCreateForm.ts',
    def: materialCreateForm as CreateFormDef,
    examples: [
      {
        name: 'standard with its maps, double-sided',
        values: {
          plainType: 'STANDARD',
          color: '#8a6a45',
          map: 'rockAlbedo',
          normalMap: 'rockNormal',
          roughness: 0.85,
          metalness: 0.1,
          roughnessMap: 'rockRough',
          side: '2',
        },
      },
      {
        name: 'basic, transparent (the lit maps left out)',
        folder: 'src/app/materials/',
        values: { plainType: 'BASIC', normalMap: 'ignored', roughness: 0.2, transparent: true },
      },
      {
        name: 'TSL, a new file',
        id: 'glowPanel',
        values: { family: 'TSL', nodeType: 'BASICNODEMATERIAL', color: '#ffaa00' },
      },
      {
        name: 'TSL, a new file over a texture set, in the toolkit',
        id: 'sandSurface',
        folder: 'src/toolkit/materials/sandSurface/',
        values: { family: 'TSL', surface: 'sand01' },
      },
      {
        name: 'TSL, an existing file with a surface',
        values: {
          family: 'TSL',
          tslSource: 'FILE',
          tslFile: 'src/app/scenes/createFormsTest/shared.tsl.ts',
          surface: 'sand01',
          side: '1',
        },
      },
    ],
  },
  {
    file: 'src/_engine/features/merging/debug/_dbg__MergeMaterialCreateForm.ts',
    def: mergeMaterialCreateForm as CreateFormDef,
    examples: [
      {
        name: 'four members, albedo and ORM at 512',
        values: {
          materials: ['ruinStone', 'ruinBrick', 'ruinMoss', 'ruinPlaster'],
          size: 512,
          normalMap: false,
        },
      },
      {
        name: 'two members with emissive, in the materials folder',
        folder: 'src/app/materials/',
        values: { materials: ['lampOn', 'lampOff'], emissiveMap: true },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/assets/debug/_dbg__GeometryCreateForm.ts',
    def: geometryCreateForm as CreateFormDef,
    examples: [
      {
        name: 'a sphere, in the geometries folder',
        folder: 'src/app/geometries/',
        values: { type: 'SPHERE', sphereRadius: 0.5, sphereWidthSegments: 48 },
      },
      {
        name: 'an open cylinder',
        values: { type: 'CYLINDER', cylinderRadiusTop: 0, cylinderOpenEnded: true },
      },
      { name: 'a capsule', values: { type: 'CAPSULE', capsuleRadius: 0.4, capsuleHeight: 1.2 } },
      { name: 'a cone', values: { type: 'CONE', coneRadialSegments: 6 } },
      {
        name: 'merged parts: placed, turned, mirrored, by slot (p843 D3)',
        folder: 'src/app/geometries/',
        values: {
          type: 'MERGED',
          groups: 'BY_SLOT',
          parts: [
            { geo: 'indexRock', position: { x: -1, y: 0, z: 0 } },
            {
              geo: 'indexKit/Pebble',
              rotation: { x: 0, y: 90, z: 0 },
              scale: { x: -1, y: 1, z: 1 },
              materialSlot: 1,
            },
          ],
        },
      },
      {
        name: 'merged, one part as it is',
        values: { type: 'MERGED', parts: [{ geo: 'indexRock' }] },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/mesh/debug/_dbg__MeshCreateForm.ts',
    def: meshCreateForm as CreateFormDef,
    examples: [
      {
        name: 'a geometry and a material the index has, placed',
        values: { geo: 'indexRock', mat: 'indexStone', position: { x: 2, y: 0, z: -1 } },
      },
      {
        name: 'an imported piece, no shadows, AUTO LOD, in the meshes folder',
        folder: 'src/app/meshes/',
        values: {
          geo: 'indexKit/Crate',
          mat: 'notIndexed',
          castShadow: false,
          receiveShadow: false,
          lod: 'AUTO',
        },
      },
      { name: 'merged AUTO', values: { geo: 'indexRock', mat: 'indexStone', merge: 'AUTO' } },
      {
        name: 'a batched group with LOD',
        values: {
          geo: 'indexRock',
          mat: 'indexStone',
          lod: 'AUTO',
          merge: 'GROUP',
          mergeGroup: 'rocks',
          mergeMode: 'BATCHED',
        },
      },
    ],
  },
  {
    file: 'src/_engine/features/physics/debug/_dbg__PhysicsMeshCreateForm.ts',
    def: physicsMeshCreateForm as CreateFormDef,
    examples: [
      {
        name: 'a dynamic body shaped as its sphere geometry, bouncy, placed (p845 D6)',
        values: {
          geo: 'indexBall',
          mat: 'indexStone',
          position: { x: 0, y: 4, z: 0 },
          restitution: 0.6,
          density: 2,
        },
      },
      {
        name: 'a fixed trimesh of an imported piece, frictionless, in the meshes folder',
        folder: 'src/app/meshes/',
        values: {
          geo: 'indexKit/Rock',
          mat: 'indexStone',
          rigidType: 'FIXED',
          shape: 'TRIMESH',
          friction: 0,
        },
      },
      {
        name: 'a kinematic sensor box over a merged geometry',
        values: {
          geo: 'indexRock',
          mat: 'indexStone',
          rigidType: 'POS_BASED',
          shape: 'BOX',
          isSensor: true,
        },
      },
    ],
  },
  {
    file: 'src/_engine/features/physics/debug/_dbg__PhysicsBodyCreateForm.ts',
    def: physicsBodyCreateForm as CreateFormDef,
    examples: [
      {
        name: 'a named trigger: a turned sensor box with collision events (p845 D6)',
        id: 'gateTrigger',
        values: {
          name: 'Gate trigger',
          position: { x: 2, y: 1, z: -3 },
          rotation: { x: 0, y: 45, z: 0 },
          hx: 2,
          hy: 1,
          hz: 0.25,
          isSensor: true,
          collisionEvents: true,
        },
      },
      {
        name: 'a dynamic capsule, bouncy and light',
        values: {
          rigidType: 'DYNAMIC',
          shape: 'CAPSULE',
          halfHeight: 0.6,
          radius: 0.3,
          restitution: 0.4,
          density: 0.5,
        },
      },
      {
        name: 'a kinematic ball, frictionless',
        values: { rigidType: 'POS_BASED', shape: 'BALL', radius: 0.75, friction: 0 },
      },
    ],
  },
  {
    file: 'src/_engine/features/physics/debug/_dbg__PhysicsJointCreateForm.ts',
    def: createPhysicsJointCreateForm(() => ['doorPost', 'door']) as unknown as CreateFormDef,
    examples: [
      {
        name: 'an impulse hinge with limits and a velocity motor, no contacts (p845 D6)',
        id: 'doorHinge',
        values: {
          body1: 'doorPost',
          body2: 'door',
          anchor1: { x: 0.1, y: 0, z: 0 },
          anchor2: { x: -1, y: 0, z: 0 },
          contactsEnabled: false,
          limitsOn: true,
          angleMin: -80,
          angleMax: 80,
          motorOn: true,
          targetAngleVel: 90,
          motorDamping: 4,
        },
      },
      {
        name: 'a force-based slider motor to a position',
        values: {
          body1: 'doorPost',
          body2: 'door',
          jointType: 'PRISMATIC',
          axis: { x: 1, y: 0, z: 0 },
          motorOn: true,
          motorModel: 'FORCE_BASED',
          targetDistance: 0.5,
          motorStiffness: 20,
        },
      },
      {
        name: 'a multibody ball joint (its limits ignored)',
        values: {
          jointKind: 'MULTIBODY',
          jointType: 'SPHERICAL',
          body1: 'doorPost',
          body2: 'door',
          limitsOn: true,
        },
      },
      {
        name: 'a rope',
        values: { body1: 'doorPost', body2: 'door', jointType: 'ROPE', length: 2 },
      },
      {
        name: 'a spring',
        values: {
          body1: 'doorPost',
          body2: 'door',
          jointType: 'SPRING',
          restLength: 0.5,
          springStiffness: 40,
          springDamping: 2,
        },
      },
      {
        name: 'a generic joint locking the linear axes',
        values: {
          body1: 'doorPost',
          body2: 'door',
          jointType: 'GENERIC',
          axesMask: ['LinX', 'LinY', 'LinZ'],
        },
      },
    ],
  },
  {
    file: 'src/_engine/kernel/assets/debug/_dbg__ImportedAssetCreateForm.ts',
    def: importedAssetCreateForm as CreateFormDef,
    examples: [
      {
        name: 'a GLB in the scene’s source folder, its textures, a LOD chain',
        values: {
          fileName: 'src/app/scenes/createFormsTest/source/crate.glb',
          importTextures: true,
          lodChain: true,
        },
      },
      {
        name: 'one node by its path, Draco, in the importedAssets folder',
        folder: 'src/app/importedAssets/',
        values: {
          fileName: 'src/app/importedAssets/kit.glb',
          meshIndex: '2, 0',
          codec: 'draco',
        },
      },
      {
        name: 'a root child, from src/public',
        values: { fileName: '/debugger/assets/testModels/box01.glb', meshIndex: '1' },
      },
    ],
  },
  {
    file: 'src/_engine/features/text/debug/_dbg__FontCreateForm.ts',
    def: fontCreateForm as CreateFormDef,
    examples: [
      {
        name: 'a second JSON over a toolkit font, SDF, bigger, collecting',
        values: {
          fileName: 'src/toolkit/fonts/indexSans/IndexSans-Bold.woff',
          name: 'Index Sans Bold, large',
          type: 'SDF',
          size: 96,
          pxRange: 16,
          presets: ['ASCII', 'LATIN_1', 'PUNCTUATION'],
          collectFromScenes: true,
        },
      },
      {
        name: 'collecting only, in its own app folder',
        id: 'signFont',
        folder: 'src/app/fonts/signFont/',
        values: {
          fileName: 'src/app/fonts/signFont/Sign-Regular.ttf',
          presets: [],
          collectFromScenes: true,
        },
      },
    ],
  },
  {
    file: 'src/_engine/features/terrain/debug/_dbg__DecalSetCreateForm.ts',
    def: decalSetCreateForm as CreateFormDef,
    examples: [
      {
        name: 'an import’s decals in the toolkit’s ground material',
        values: { importedAsset: 'indexKit', material: 'decalsGround_blend' },
      },
      {
        name: 'drawn later, no shadows, beside its block',
        folder: 'src/app/terrainBlocks/indexBlock/',
        values: {
          importedAsset: 'indexBlock_decals',
          material: 'decalsStructure_cutout',
          renderOrder: 12,
          receiveShadow: false,
        },
      },
    ],
  },
  {
    file: 'src/_engine/features/instancing/debug/_dbg__ScatterCreateForm.ts',
    def: createScatterCreateForm(() => ['terrainScatter', 'uniformScatter']) as CreateFormDef,
    examples: [
      {
        name: 'a generator with params, two items, in the scatters folder',
        folder: 'src/app/scatters/',
        values: {
          generator: 'uniformScatter',
          params: '{ "count": 200, "mask": { "slope": { "max": 30 } } }',
          seed: 3,
          items: [
            { geometry: 'indexRock', material: 'indexStone', weight: 2, castShadow: true },
            { geometry: 'indexKit/Pebble', material: 'indexStone', collider: 'BALL' },
          ],
          cellSize: 32,
        },
      },
      {
        name: 'an import’s instances by node, beside its block',
        folder: 'src/app/terrainBlocks/indexBlock/',
        values: {
          source: 'IMPORTED',
          importedAsset: 'indexKit',
          nodes: 'Rocks*, Pebbles',
          items: [{ geometry: 'indexKit/Rock', material: 'indexStone' }],
        },
      },
      {
        name: 'placements, a generator the registry doesn’t have yet',
        values: {
          source: 'PLACEMENTS',
          generator: 'sceneCodeScatter',
          items: [{ geometry: 'indexRock', material: 'indexStone' }],
        },
      },
    ],
  },
  {
    file: 'src/_engine/features/character/debug/_dbg__CharacterCreateForm.ts',
    def: createCharacterCreateForm({
      getControllerKinds: () => ['DYNAMIC_CHARACTER'],
      getBrainKinds: () => ['TANK', 'WORLD_FIXED', 'CAMERA_RELATIVE', 'GYM_DUMMY'],
      getBodyPlanIds: () => ['HUMANOID_CAPSULE'],
      getVisualFactoryIds: () => ['beakedCapsule'],
      configDefaults: {
        height: 1.6,
        radius: 0.5,
        crouchHeight: 1.2,
        maxVelocity: 3.7,
        jumpAmount: 5,
        airControl: 0.6,
        maxWalkableAngle: Math.PI / 4,
      },
    }) as CreateFormDef,
    examples: [
      {
        name: 'a player on the default bindings with a factory visual, in the scene’s folder',
        id: 'runner',
        values: {
          name: 'Runner',
          visualFactory: 'beakedCapsule',
          visualParams: '{ "beakColor": "#333" }',
          worldBounds: 'DELETE',
        },
      },
      {
        name: 'a tank player on an input map, tuned, holding run and crouch',
        id: 'tankRunner',
        folder: 'src/app/characters/',
        values: {
          height: 1.8,
          radius: 0.4,
          maxVelocity: 5,
          maxWalkableAngle: 50,
          brainKind: 'TANK',
          input: 'INPUT_MAP',
          inputMap: 'indexPlayer',
          runMode: 'HOLD',
          crouchMode: 'HOLD',
          turnToMoveDirection: 'ON',
          visualFactory: 'beakedCapsule',
        },
      },
      {
        name: 'a camera-relative player with an imported visual and its material',
        id: 'kitRunner',
        values: {
          brainKind: 'CAMERA_RELATIVE',
          cameraEntityId: 'takenCamera',
          visual: 'MESH',
          visualMesh: 'indexKit',
          visualMaterial: 'indexStone',
          worldBounds: 'DISABLE',
        },
      },
      {
        name: 'an app brain with its params',
        id: 'dummy',
        values: {
          brainKind: 'GYM_DUMMY',
          brainParams: '{ "loop": true }',
          visualFactory: 'beakedCapsule',
        },
      },
      {
        name: 'no brain (code sets one)',
        id: 'scripted',
        values: { brainKind: 'NONE', visualFactory: 'beakedCapsule' },
      },
    ],
  },
  {
    file: 'src/_engine/features/terrain/debug/_dbg__TerrainBlockCreateForm.ts',
    def: createTerrainBlockCreateForm(() => ['noiseTerrain', 'rulesTerrain']) as CreateFormDef,
    examples: [
      {
        name: 'a generated block with params, its scatter and decals, in its own folder',
        id: 'hillBlock',
        folder: 'src/app/terrainBlocks/hillBlock/',
        values: {
          generator: 'rulesTerrain',
          params: '{ "maxHeight": 4, "octaves": [[0.03, 1], [0.09, 0.3]] }',
          seed: 5,
          material: 'indexStone',
          gridX: -1,
          gridZ: 2,
          size: 32,
          resolution: 33,
          scatter: ['indexPebbles'],
          decals: ['indexTracks'],
        },
      },
      {
        name: 'an imported node, a trimesh, casting no shadow',
        values: {
          geometry: 'IMPORTED',
          importedAsset: 'indexKit',
          node: 'Block_c1r2',
          material: 'indexStone',
          size: 128,
          resolution: 129,
          collider: 'TRIMESH',
          castShadow: false,
        },
      },
      {
        name: 'a background block: no collider, no shadows, a generator code registers later',
        values: {
          generator: 'sceneCodeTerrain',
          material: 'indexStone',
          collider: 'NONE',
          castShadow: false,
          receiveShadow: false,
        },
      },
    ],
  },
  // p387 N9
  {
    file: 'src/_engine/features/animation/debug/_dbg__RigCreateForm.ts',
    def: createRigCreateForm(ANIMATION_SOURCES) as CreateFormDef,
    examples: [
      { name: 'a model’s roles by its bones’ names, beside it', id: 'indexHero', values: {} },
      {
        name: 'a library’s, no roles found, in the app’s imports folder',
        id: 'indexLibraryRig',
        folder: 'src/app/importedAssets/',
        values: { importedAsset: 'indexLibrary', findRoles: false },
      },
    ],
  },
  {
    file: 'src/_engine/features/animation/debug/_dbg__ClipSetCreateForm.ts',
    def: createClipSetCreateForm(ANIMATION_SOURCES) as CreateFormDef,
    examples: [
      {
        name: 'every clip of a model, named, in the app’s animations folder',
        id: 'heroClips',
        folder: 'src/app/animations/',
        values: { name: 'Hero', importId: 'indexHero', starter: 'EVERY_CLIP' },
      },
      {
        name: 'empty, of a library, in the toolkit',
        id: 'libraryClips',
        folder: 'src/toolkit/animations/libraryClips/',
        values: { importId: 'indexLibrary' },
      },
      { name: 'a copy of a set', values: { starter: 'COPY', copyOf: 'humanoidPistol' } },
    ],
  },
  {
    file: 'src/_engine/features/animation/debug/_dbg__AnimGraphCreateForm.ts',
    def: createAnimGraphCreateForm(ANIMATION_SOURCES) as CreateFormDef,
    examples: [
      {
        name: 'idle and move, named and described',
        id: 'heroGraph',
        folder: 'src/app/animations/',
        values: { name: 'Hero', description: 'Stands and walks.', starter: 'IDLE_AND_MOVE' },
      },
      {
        name: 'a copy of the toolkit’s locomotion graph',
        values: { starter: 'COPY', copyOf: 'humanoidLocomotion' },
      },
    ],
  },
];

/** The scene the forms are created in, as its JSON is before "Add to scene" */
const SCENE_ID = 'createFormsTest';
const SCENE_FOLDER = `src/app/scenes/${SCENE_ID}/`;
const SCENE_JSON = { id: SCENE_ID, sceneFile: `scenes/${SCENE_ID}/${SCENE_ID}.ts` };

/** The index the ids are checked against: none of the examples' ids may be in it */
const INDEX: DevIndexRow[] = [
  // A scene's lists of ids, which a new scene copies (p844 D1)
  {
    type: 'scene',
    id: 'indexScene',
    sourcePath: 'src/app/scenes/indexScene/indexScene.scene.json',
    sceneLists: { cameras: ['takenCamera'], materials: ['indexStone'], meshes: ['indexMesh'] },
  },
  { type: 'camera', id: 'takenCamera', sourcePath: 'src/app/cameras/takenCamera.camera.json' },
  // A mesh's scene refs come from the index (p843 D3)
  {
    type: 'geometry',
    id: 'indexRock',
    sourcePath: 'src/app/geometries/indexRock.geometry.json',
    geometryType: 'MERGED',
  },
  // A physics mesh's collider shape from its geometry's type (p845 D6)
  {
    type: 'geometry',
    id: 'indexBall',
    sourcePath: 'src/app/geometries/indexBall.geometry.json',
    geometryType: 'SPHERE',
  },
  { type: 'material', id: 'indexStone', sourcePath: 'src/app/materials/indexStone.material.json' },
  {
    type: 'importedAsset',
    id: 'indexKit',
    sourcePath: 'src/app/importedAssets/indexKit.importedAsset.json',
  },
  // A character's input map (p846 D4)
  {
    type: 'inputMap',
    id: 'indexPlayer',
    sourcePath: 'src/app/inputMaps/indexPlayer.inputMap.json',
  },
  // A font's folder is a suggested one (p843 D4)
  { type: 'font', id: 'indexSans', sourcePath: 'src/toolkit/fonts/indexSans/indexSans.font.json' },
  // So is a terrain block's, for its decal sets
  {
    type: 'terrainBlock',
    id: 'indexBlock',
    sourcePath: 'src/app/terrainBlocks/indexBlock/indexBlock.terrainBlock.json',
  },
];

const SCENE_LISTS = new Set(Object.keys(EngineSceneAssetSchema.shape));

/** The gathered type of a JSON path, by its suffix */
const getGatheredType = (filePath: string) =>
  Object.entries(GATHERED_SUFFIXES).find(([, suffix]) => filePath.endsWith(suffix))?.[0];

const toList = (value: string | readonly string[]) =>
  typeof value === 'string' ? [value] : [...value];

type Issue = { path: string; message: string };

const describeIssues = (filePath: string, issues: Issue[]) =>
  issues.map((issue) => `${filePath}: ${issue.path || '(root)'}: ${issue.message}`);

const isEmptyValue = (value: unknown) =>
  value === '' || value === undefined || (Array.isArray(value) && !value.length);

/**
 * The issues the dialog would never send: a shown `required` field left empty is its own error
 * first (p843: a texture array's `layers`, a texture set's slots have no default the schema takes)
 */
const dropEmptyRequiredIssues = (
  fields: readonly CreateField[],
  values: CreateValues,
  issues: Issue[]
): Issue[] => {
  const shown = getShownFields(fields, values);
  const empty = new Set(shown.filter((field) => field.required && isEmptyValue(values[field.key])));
  return issues.filter((issue) => {
    const field = findIssueField(shown, issue.path);
    if (field?.kind === 'records') return !isEmptyRequiredInItem(field, values, issue);
    return !field || !empty.has(field);
  });
};

/** Whether an issue inside a `records` item (`items.0.geometry`) is an item's required field left
 * empty (p843 D5: a new item's refs) */
const isEmptyRequiredInItem = (field: CreateField, values: CreateValues, issue: Issue) => {
  const [index, ...rest] = issue.path.slice((field.jsonPath ?? field.key).length + 1).split('.');
  const item = (values[field.key] as CreateValues[] | undefined)?.[Number(index)];
  if (!item || !rest.length) return false;
  const inItem = { path: rest.join('.'), message: issue.message };
  return !dropEmptyRequiredIssues(field.itemFields ?? [], item, [inItem]).length;
};

/**
 * What's wrong with a file form's writes for an example (its defaults without one), as the dialog
 * would send them: each a line naming the file and the check.
 */
const checkFileForm = (def: CreateFileFormDef, example?: CreateExample): string[] => {
  const problems: string[] = [];
  const base = { sceneId: SCENE_ID, sceneFolder: SCENE_FOLDER, index: INDEX, folder: '' };
  const id = example?.id ?? `${def.type.replace(/\W/g, '')}CreateFormsTest`;
  const folder = example?.folder ?? def.defaultFolder({ ...base, id });
  const ctx = { ...base, folder, id };

  const idError = validateCreateId(def, INDEX, id);
  if (idError) problems.push(`the id: ${idError}`);
  // The form's own folders; an example's is checked by its writes
  const suggested = [def.defaultFolder(ctx), ...(def.suggestedFolders?.(ctx) ?? [])];
  for (const one of suggested) {
    // A file there passes the layout rules, as the dry run checks a created one
    const folderError =
      validateCreateFolder(one) ?? getCreatedFileLayoutError(`${one}${id}${def.suffix}`);
    if (folderError) problems.push(`the folder ${one}: ${folderError}`);
  }
  if (def.schema && !fs.existsSync(path.join(ROOT, '.schemas', `${def.schema}.schema.json`))) {
    problems.push(`no .schemas/${def.schema}.schema.json`);
  }
  const type = getGatheredType(def.suffix);
  if (!type) problems.push(`the suffix ${def.suffix} isn't a gathered type's`);
  else if (!toList(def.idSpace).includes(type)) {
    problems.push(`the id space doesn't hold its own type, ${type}`);
  }

  const values = getCreateInitialValues(def, example?.values);
  let writes: ReturnType<typeof buildCreateWrites>;
  try {
    writes = buildCreateWrites(def, values, ctx);
  } catch (err) {
    return [...problems, `toFiles threw: ${(err as Error).message}`];
  }
  const jsonPath = getCreatePath(def, ctx);
  if (writes[0]?.path !== jsonPath || !('json' in writes[0])) {
    problems.push(`the first write isn't the JSON at ${jsonPath}`);
  }
  for (const write of writes) {
    const layoutError = getCreatedFileLayoutError(write.path);
    if (layoutError) problems.push(`${write.path}: ${layoutError}`);
    if ('json' in write) {
      const issues = validateGatheredJson(write.path, write.json) ?? [];
      problems.push(
        ...describeIssues(write.path, dropEmptyRequiredIssues(def.fields, values, issues))
      );
    } else if ('template' in write) {
      try {
        checkTemplateWrite(write.path, write.template, write.vars);
      } catch (err) {
        problems.push((err as Error).message);
      }
    } else {
      problems.push(`${write.path}: a create write is a JSON or a template`);
    }
  }

  if (def.sceneList || def.sceneEntry) {
    const scenePath = `${SCENE_FOLDER}${SCENE_ID}.scene.json`;
    // The new id and the form's scene refs (p843 D3), or its entry (p846 D4)
    const additions = getSceneAdditions(def, values, ctx);
    const entry = def.sceneEntry?.(values, { ...ctx, viewTarget: { x: 1, y: 0.5, z: -2 } });
    const lists = [...additions.map(({ list }) => list), ...(entry ? [entry.list] : [])];
    const unknown = lists.filter((list) => !SCENE_LISTS.has(list));
    for (const list of unknown) problems.push(`the scene list ${list} isn't a scene JSON key`);
    if (!unknown.length) {
      const listed = addToSceneLists(SCENE_JSON, additions);
      const scene = entry ? addSceneEntry(listed, SCENE_ID, entry.list, entry.entry).json : listed;
      problems.push(...describeIssues(scenePath, validateGatheredJson(scenePath, scene) ?? []));
    }
  }
  return problems;
};

// p845 D6
/**
 * What's wrong with a scene entry form's entry for an example (its defaults without one): the id,
 * the list a scene JSON key, and the scene JSON with the entry appended through the scene schema
 * (an issue in the entry by its path there).
 */
const checkSceneEntryForm = (def: CreateSceneEntryFormDef, example?: CreateExample): string[] => {
  const problems: string[] = [];
  const id = example?.id ?? `${def.type.replace(/\W/g, '')}CreateFormsTest`;
  const ctx = { sceneId: SCENE_ID, sceneFolder: SCENE_FOLDER, index: INDEX, folder: '', id };
  const idError = validateSceneEntryId(def, SCENE_JSON, id);
  if (idError) problems.push(`the id: ${idError}`);
  if (!SCENE_LISTS.has(def.entryList)) {
    return [...problems, `the scene list ${def.entryList} isn't a scene JSON key`];
  }
  const values = getCreateInitialValues(def, example?.values);
  let entry: Record<string, unknown>;
  try {
    entry = def.toEntry(values, ctx);
  } catch (err) {
    return [...problems, `toEntry threw: ${(err as Error).message}`];
  }
  const scenePath = `${SCENE_FOLDER}${SCENE_ID}.scene.json`;
  const { json, index } = addSceneEntry(SCENE_JSON, SCENE_ID, def.entryList, entry);
  const issues = (validateGatheredJson(scenePath, json) ?? []).map((issue) => ({
    ...issue,
    entryPath: getSceneEntryIssuePath(def.entryList, index, issue.path),
  }));
  const inEntry = issues.flatMap(({ entryPath, message }) =>
    entryPath === null ? [] : [{ path: entryPath, message }]
  );
  const elsewhere = issues.filter(({ entryPath }) => entryPath === null);
  problems.push(
    ...describeIssues(
      `${scenePath} ${def.entryList}[${index}]`,
      dropEmptyRequiredIssues(def.fields, values, inEntry)
    ),
    ...describeIssues(scenePath, elsewhere)
  );
  return problems;
};

/** What's wrong with a form's writes for an example: a file form's or a scene entry form's */
const checkCreateForm = (def: CreateFormDef, example?: CreateExample): string[] =>
  isSceneEntryForm(def) ? checkSceneEntryForm(def, example) : checkFileForm(def, example);

/** A camera form as a descriptor module would have it: the harness's own check */
const SAMPLE: CreateFileFormDef = {
  type: 'sampleCamera',
  label: 'Sample camera',
  group: 'SCENE',
  idSpace: 'camera',
  suffix: '.camera.json',
  schema: 'camera',
  fields: [
    {
      key: 'type',
      jsonPath: 'camProps.type',
      kind: 'variant',
      label: 'Type',
      variants: {
        PERSPECTIVE: [{ key: 'fov', jsonPath: 'camProps.fov', kind: 'number', label: 'FOV' }],
        ORTHOGRAPHIC: [
          { key: 'frustumSize', jsonPath: 'camProps.frustumSize', kind: 'number', label: 'Size' },
        ],
      },
    },
    { key: 'position', jsonPath: 'camProps.position', kind: 'vector3', label: 'Position' },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/cameras/',
  suggestedFolders: () => ['src/app/cameras/'],
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.camera.json`,
      json: {
        camProps: {
          type: values.type,
          ...(values.type === 'PERSPECTIVE'
            ? { fov: values.fov }
            : { frustumSize: values.frustumSize }),
          position: values.position,
          appId: ctx.id,
        },
      },
    },
  ],
  sceneList: 'cameras',
};

/** A scene entry form as a descriptor module would have it (p845 D6): the harness's own check */
const SAMPLE_ENTRY: CreateSceneEntryFormDef = {
  kind: 'SCENE_ENTRY',
  type: 'sampleTrigger',
  label: 'Sample trigger',
  group: 'PHYSICS',
  fields: [
    { key: 'size', jsonPath: 'colliders.0.hx', kind: 'number', label: 'Half size', default: 1 },
  ],
  entryList: 'physicsBodies',
  toEntry: (values, ctx) => ({
    id: ctx.id,
    colliders: [{ type: 'BOX', hx: values.size, hy: values.size, hz: values.size }],
  }),
};

describe('the create forms against their schemas (p842 D3)', () => {
  it.each(
    CREATE_FORMS.flatMap(({ def, examples }) => [
      { name: `${def.type}: defaults`, def, example: undefined },
      ...examples.map((example) => ({ name: `${def.type}: ${example.name}`, def, example })),
    ])
  )('$name', ({ def, example }) => {
    expect(checkCreateForm(def, example)).toEqual([]);
  });

  it('lists every descriptor module, each with a filled example', () => {
    const found = (fs.readdirSync(path.join(ROOT, 'src'), { recursive: true }) as string[])
      .map((file) => file.split(path.sep).join('/'))
      .filter((file) => /(^|\/)_dbg__\w+CreateForm\.ts$/.test(file))
      .map((file) => `src/${file}`)
      .sort();
    expect(CREATE_FORMS.map((form) => form.file).sort()).toEqual(found);
    expect(CREATE_FORMS.filter((form) => !form.examples.length).map((form) => form.file)).toEqual(
      []
    );
  });
});

describe('the forms’ check itself', () => {
  it('passes a form whose writes are valid, its defaults and an example', () => {
    expect(checkCreateForm(SAMPLE)).toEqual([]);
    expect(
      checkCreateForm(SAMPLE, {
        name: 'orthographic, in the cameras folder',
        id: 'overview',
        folder: 'src/app/cameras/',
        values: { type: 'ORTHOGRAPHIC', frustumSize: 20, position: { x: 0, y: 50, z: 0 } },
      })
    ).toEqual([]);
  });

  it('finds a JSON the schema refuses, a layout and a folder it can’t take', () => {
    const broken: CreateFileFormDef = {
      ...SAMPLE,
      toFiles: (_values, ctx) => [
        { path: `${ctx.folder}${ctx.id}.camera.json`, json: { camProps: { type: 'FISHEYE' } } },
      ],
    };
    expect(checkCreateForm(broken)[0]).toMatch(
      /^src\/app\/scenes\/createFormsTest\/sampleCameraCreateFormsTest\.camera\.json: camProps\.type: /
    );
    expect(
      checkCreateForm(SAMPLE, { name: 'no rule', folder: 'src/app/junk/', values: {} })
    ).toEqual([
      expect.stringMatching(
        /^src\/app\/junk\/sampleCameraCreateFormsTest\.camera\.json: no layout rule/
      ),
    ]);
    expect(checkCreateForm({ ...SAMPLE, suggestedFolders: () => ['src/public/x/'] })).toEqual([
      expect.stringMatching(/^the folder src\/public\/x\/: The folder must be under/),
    ]);
    expect(checkCreateForm({ ...SAMPLE, suggestedFolders: () => ['src/app/junk/'] })).toEqual([
      expect.stringMatching(/^the folder src\/app\/junk\/: no layout rule/),
    ]);
  });

  it('leaves out the issues of a required field left empty, which the dialog refuses first', () => {
    const withRequired: CreateFileFormDef = {
      ...SAMPLE,
      fields: [
        { key: 'kind', jsonPath: 'camProps.type', kind: 'text', label: 'Kind', required: true },
      ],
      toFiles: (values, ctx) => [
        { path: `${ctx.folder}${ctx.id}.camera.json`, json: { camProps: { type: values.kind } } },
      ],
    };
    expect(checkCreateForm(withRequired)).toEqual([]);
    expect(
      checkCreateForm(withRequired, { name: 'filled wrong', values: { kind: 'FISHEYE' } })[0]
    ).toMatch(/camProps\.type: /);
  });

  it('finds an id the index has, a type outside its id space, a missing schema', () => {
    expect(checkCreateForm(SAMPLE, { name: 'taken', id: 'takenCamera', values: {} })).toEqual([
      'the id: “takenCamera” is taken by src/app/cameras/takenCamera.camera.json',
    ]);
    expect(checkCreateForm({ ...SAMPLE, idSpace: 'light', schema: 'kamera' })).toEqual([
      'no .schemas/kamera.schema.json',
      "the id space doesn't hold its own type, camera",
    ]);
  });

  it('finds a template write the dev server refuses, and toFiles that throws', () => {
    const withTemplate: CreateFileFormDef = {
      ...SAMPLE,
      toFiles: (values, ctx) => [
        ...SAMPLE.toFiles(values, ctx),
        { path: `${ctx.folder}${ctx.id}.tsl.ts`, template: 'postFx', vars: { Other: 'x' } },
      ],
    };
    expect(checkCreateForm(withTemplate)).toEqual([expect.stringMatching(/Other/)]);
    const throwing: CreateFileFormDef = {
      ...SAMPLE,
      toFiles: () => {
        throw new Error('no type');
      },
    };
    expect(checkCreateForm(throwing)).toEqual(['toFiles threw: no type']);
  });

  it('finds a scene list the scene JSON doesn’t have', () => {
    expect(checkCreateForm({ ...SAMPLE, sceneList: 'camerass' })).toEqual([
      "the scene list camerass isn't a scene JSON key",
    ]);
  });

  // p845 D6
  it('runs a scene entry form’s entry through the scene schema, by its path in the entry', () => {
    expect(checkCreateForm(SAMPLE_ENTRY)).toEqual([]);
    expect(checkCreateForm(SAMPLE_ENTRY, { name: 'a size', values: { size: 2 } })).toEqual([]);
    const refused = checkCreateForm(SAMPLE_ENTRY, { name: 'no size', values: { size: -1 } });
    expect(refused).toHaveLength(3);
    expect(refused[0]).toMatch(
      /^src\/app\/scenes\/createFormsTest\/createFormsTest\.scene\.json physicsBodies\[0\]: colliders\.0\.hx: /
    );
    expect(checkCreateForm({ ...SAMPLE_ENTRY, entryList: 'triggers' })).toEqual([
      "the scene list triggers isn't a scene JSON key",
    ]);
    expect(checkCreateForm(SAMPLE_ENTRY, { name: 'a bad id', id: '1st', values: {} })).toEqual([
      'the id: An id starts with a letter, then letters, digits, `_` and `-`',
    ]);
  });
});

// p844 D1, D2
describe('the scene form’s writes', () => {
  const ctx = (id: string) => ({
    sceneId: SCENE_ID,
    sceneFolder: SCENE_FOLDER,
    index: INDEX,
    folder: sceneCreateForm.defaultFolder({
      sceneId: SCENE_ID,
      sceneFolder: SCENE_FOLDER,
      index: INDEX,
      folder: '',
      id,
    }),
    id,
  });
  const writesOf = (id: string, values: CreateValues) =>
    buildCreateWrites(
      sceneCreateForm as unknown as CreateFileFormDef,
      getCreateInitialValues(sceneCreateForm as CreateFormDef, values),
      ctx(id)
    );

  it('writes the JSON in the scene’s own folder, then its scene file from the template', () => {
    const [json, code] = writesOf('harbour', {});
    expect(json).toEqual({
      path: 'src/app/scenes/harbour/harbour.scene.json',
      json: {
        $schema: '../../../../.schemas/scene.schema.json',
        id: 'harbour',
        sceneFile: './scenes/harbour/harbour.ts',
      },
      expectedHash: null,
    });
    expect(code).toEqual({
      path: 'src/app/scenes/harbour/harbour.ts',
      template: 'sceneFile',
      vars: { TemplateId: 'harbour' },
      expectedHash: null,
    });
  });

  it('copies the other scene’s lists of ids, and nothing for an id the index hasn’t', () => {
    const [copy] = writesOf('harbour', { starter: 'COPY_OF', copyOf: 'indexScene' });
    expect(copy).toMatchObject({
      json: { cameras: ['takenCamera'], materials: ['indexStone'], meshes: ['indexMesh'] },
    });
    const [none] = writesOf('harbour', { starter: 'COPY_OF', copyOf: 'goneScene' });
    expect(Object.keys((none as { json: object }).json)).toEqual(['$schema', 'id', 'sceneFile']);
  });

  it('refuses an id with a dash, which can’t name its code', () => {
    expect(() => writesOf('old-harbour', {})).toThrow(/no `-`/);
  });

  it('starts the new scene after the reload unless the toggle is off, and opens its code', () => {
    const values = getCreateInitialValues(sceneCreateForm as CreateFormDef);
    expect(sceneCreateForm.reloadSceneId?.(values as never, ctx('harbour'))).toBe('harbour');
    expect(
      sceneCreateForm.reloadSceneId?.(
        { ...values, openAfterReload: false } as never,
        ctx('harbour')
      )
    ).toBeNull();
    expect(
      getCreateOpenPath(sceneCreateForm as unknown as CreateFileFormDef, writesOf('harbour', {}))
    ).toBe('src/app/scenes/harbour/harbour.ts');
  });
});

describe('the physics mesh form’s writes (p845 D6)', () => {
  const def = physicsMeshCreateForm as unknown as CreateFileFormDef;
  const physicsOf = (values: CreateValues) => {
    const id = 'physicsBox';
    const ctx = {
      sceneId: SCENE_ID,
      sceneFolder: SCENE_FOLDER,
      index: INDEX,
      folder: SCENE_FOLDER,
      id,
    };
    const [mesh] = buildCreateWrites(def, getCreateInitialValues(def, values), ctx);
    return (mesh as { json: { props: { physics: unknown } } }).json.props.physics;
  };

  it('shapes the collider as its geometry, the material values that aren’t the defaults', () => {
    expect(physicsOf({ geo: 'indexBall', mat: 'indexStone', friction: 0.2 })).toEqual({
      body: { rigidType: 'DYNAMIC' },
      colliders: [{ type: 'BALL', friction: 0.2 }],
    });
  });

  it('writes no body for a fixed one, a trimesh from the geometry', () => {
    expect(
      physicsOf({ geo: 'indexKit/Rock', mat: 'indexStone', rigidType: 'FIXED', shape: 'TRIMESH' })
    ).toEqual({ colliders: [{ type: 'TRIMESH', fromGeometry: true }] });
  });

  it('asks for a shape when the geometry has none of its own', () => {
    expect(() => physicsOf({ geo: 'indexRock', mat: 'indexStone' })).toThrow(
      '“indexRock” is a MERGED geometry, which no collider shape follows: choose a shape'
    );
    expect(() => physicsOf({ geo: 'indexKit/Rock', mat: 'indexStone' })).toThrow(
      '“indexKit/Rock” isn’t a geometry JSON (an imported piece or an inline geometry): choose a shape'
    );
  });
});

describe('the physics body and joint forms’ entries (p845 D6)', () => {
  const ctx = { sceneId: SCENE_ID, sceneFolder: SCENE_FOLDER, index: INDEX, folder: '', id: 'one' };
  const entryOf = (def: CreateSceneEntryFormDef, values: CreateValues) =>
    def.toEntry(getCreateInitialValues(def as CreateFormDef, values), ctx);
  const joint = createPhysicsJointCreateForm(() => [
    'b',
    'a',
  ]) as unknown as CreateSceneEntryFormDef;

  it('writes a body’s pose in radians, its shape’s sizes and only what isn’t a default', () => {
    expect(entryOf(physicsBodyCreateForm as unknown as CreateSceneEntryFormDef, {})).toEqual({
      id: 'one',
      colliders: [{ type: 'BOX', hx: 0.5, hy: 0.5, hz: 0.5 }],
    });
    expect(
      entryOf(physicsBodyCreateForm as unknown as CreateSceneEntryFormDef, {
        name: ' Wall ',
        rotation: { x: 0, y: 90, z: 0 },
        rigidType: 'DYNAMIC',
        shape: 'CYLINDER',
        halfHeight: 1,
        radius: 0.2,
        friction: 0.9,
      })
    ).toEqual({
      id: 'one',
      name: 'Wall',
      rotation: { x: 0, y: Math.PI / 2, z: 0 },
      body: { rigidType: 'DYNAMIC' },
      colliders: [{ type: 'CYLINDER', halfHeight: 1, radius: 0.2, friction: 0.9 }],
    });
  });

  it('takes the scene’s other entities’ app ids, so the spawn doesn’t skip the body', () => {
    const scene = {
      meshes: [{ props: { appId: 'crate' } }, { props: {}, entityOpts: { appId: 'barrel' } }],
      lights: [{ lightProps: { appId: 'sun' } }],
      texts: [{ id: 'sign' }],
    };
    expect(physicsBodyCreateForm.takenIds?.(scene)).toEqual(['sun', 'crate', 'barrel', 'sign']);
  });

  it('writes a hinge’s limits and motor in radians, an impulse joint’s only', () => {
    const hinge = {
      body1: 'a',
      body2: 'b',
      limitsOn: true,
      angleMin: -90,
      angleMax: 90,
      motorOn: true,
      targetAngleVel: 180,
    };
    expect(entryOf(joint, hinge)).toEqual({
      id: 'one',
      kind: 'IMPULSE',
      type: 'REVOLUTE',
      body1: 'a',
      body2: 'b',
      axis: { x: 0, y: 1, z: 0 },
      limits: { min: -Math.PI / 2, max: Math.PI / 2 },
      motor: { targetVel: Math.PI },
    });
    expect(entryOf(joint, { ...hinge, jointKind: 'MULTIBODY' })).toEqual({
      id: 'one',
      kind: 'MULTIBODY',
      type: 'REVOLUTE',
      body1: 'a',
      body2: 'b',
      axis: { x: 0, y: 1, z: 0 },
    });
  });

  it('checks the type against the kind and the second body against the first', () => {
    const fields = getAllFields(joint.fields);
    const type = fields.find((field) => field.key === 'jointType')!;
    const body2 = fields.find((field) => field.key === 'body2')!;
    expect(type.validate?.('ROPE', { jointKind: 'MULTIBODY' })).toMatch(/^A multibody joint is /);
    expect(type.validate?.('ROPE', { jointKind: 'IMPULSE' })).toBeNull();
    expect(body2.validate?.('a', { body1: 'a' })).toBe('A joint joins two bodies: choose another');
    expect(body2.validate?.('b', { body1: 'a' })).toBeNull();
  });

  it('offers the live bodies’ ids, read on every open', () => {
    const body1 = getAllFields(joint.fields).find((field) => field.key === 'body1')!;
    expect(typeof body1.options === 'function' && body1.options()).toEqual([
      { value: 'b', label: 'b' },
      { value: 'a', label: 'a' },
    ]);
  });
});

// p844 D3
describe('“Add to scene”’s lists', () => {
  /** Whether a scene schema key is a list that takes ids: an array whose items may be a string */
  const takesIds = (schema: z.ZodType): boolean => {
    let inner = schema as z.ZodType & { unwrap?: () => z.ZodType };
    while (inner.def.type === 'optional') inner = inner.unwrap!() as typeof inner;
    if (inner.def.type !== 'array') return false;
    const item = (inner as unknown as z.ZodArray<z.ZodType>).element;
    const options =
      item.def.type === 'union' ? (item as unknown as z.ZodUnion<z.ZodType[]>).options : [item];
    return options.some((option) => option.def.type === 'string');
  };

  it('are every scene schema list that takes ids, each of gathered types', () => {
    const idLists = Object.entries(EngineSceneAssetSchema.shape)
      .filter(([, schema]) => takesIds(schema as z.ZodType))
      .map(([key]) => key);
    expect(SCENE_ID_LISTS.map(({ list }) => list).sort()).toEqual(idLists.sort());
    const types = Object.keys(GATHERED_SUFFIXES);
    for (const { list, ref } of SCENE_ID_LISTS) {
      expect(
        ref.filter((type) => !types.includes(type)),
        list
      ).toEqual([]);
    }
  });
});

// p387 N9
describe('the animation forms’ writes', () => {
  const ctx = (id: string, folder = 'src/app/animations/') => ({
    sceneId: SCENE_ID,
    sceneFolder: SCENE_FOLDER,
    index: INDEX,
    folder,
    id,
  });
  const rigForm = createRigCreateForm(ANIMATION_SOURCES);
  const setForm = createClipSetCreateForm(ANIMATION_SOURCES);
  const graphForm = createAnimGraphCreateForm(ANIMATION_SOURCES);
  /** The JSON the dialog writes, without the `$schema` it adds */
  const writeJson = (def: CreateFileFormDef, values: CreateValues, id = 'made') => {
    const [write] = buildCreateWrites(def, getCreateInitialValues(def, values), ctx(id));
    const { $schema: _schema, ...json } = (write as { json: Record<string, unknown> }).json;
    return json;
  };

  it('compiles every graph starter, a copy of the toolkit graph too', () => {
    for (const values of [
      { starter: 'MINIMAL' },
      { starter: 'IDLE_AND_MOVE' },
      { starter: 'COPY', copyOf: 'humanoidLocomotion' },
    ]) {
      const json = writeJson(graphForm as CreateFileFormDef, values);
      expect(() => compileAnimGraph(json as unknown as AnimGraphDef)).not.toThrow();
    }
  });

  it('copies a graph or a set without its id, name, description and source path', () => {
    const graph = writeJson(graphForm as CreateFileFormDef, {
      starter: 'COPY',
      copyOf: 'humanoidLocomotion',
      name: 'Mine',
    });
    expect(graph).toMatchObject({ id: 'made', name: 'Mine' });
    expect(graph).not.toHaveProperty('description');
    expect(graph).not.toHaveProperty('__sourcePath');
    expect((graph.layers as unknown[]).length).toBe(8);
    const set = writeJson(setForm as CreateFileFormDef, {
      starter: 'COPY',
      copyOf: 'humanoidPistol',
    });
    expect(Object.keys(set)).toEqual(['id', 'importId', 'clips']);
  });

  it('names a slot per clip in camel case, a letter first, a number after a name given twice', () => {
    const set = writeJson(setForm as CreateFileFormDef, {
      importId: 'indexHero',
      starter: 'EVERY_CLIP',
    });
    expect(set).toEqual({
      id: 'made',
      importId: 'indexHero',
      clips: {
        idleLoop: 'Idle_Loop',
        walkLoop: 'Walk_Loop',
        walkLoop2: 'Walk-Loop',
        clip1HIdle: '1H_Idle',
      },
    });
    const starter = setForm.fields.find((field) => field.key === 'starter')!;
    expect(starter.validate?.('EVERY_CLIP', { importId: '' })).toMatch(/pick the import/);
  });

  it('offers a rig for the imports with a skin and no rig, beside the first, its roles found', () => {
    const imports = rigForm.fields[0];
    const options = typeof imports.options === 'function' ? imports.options() : imports.options;
    expect(options?.map(({ value }) => value)).toEqual(['indexHero', 'indexLibrary']);
    expect(rigForm.defaultFolder(ctx(''))).toBe('src/toolkit/models/characters/indexHero/');
    expect(imports.validate?.('indexRigged', {})).toBe('“indexRigged” has a rig: indexRigged');
    expect(writeJson(rigForm as CreateFileFormDef, {}, 'indexHero')).toEqual({
      id: 'indexHero',
      importedAsset: 'indexHero',
      roles: { ROOT: 'root', HIPS: 'pelvis', SPINE_1: 'spine_01', LEFT_UPPER_LEG: 'thigh_l' },
    });
  });
});
