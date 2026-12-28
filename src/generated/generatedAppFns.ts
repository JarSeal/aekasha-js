// THIS IS AN AUTO-GENERATED FILE, DO NOT MODIFY!
// ALSO, DO NOT MODIFY THE 'generatedAppData.json' FILE)!
import type { SceneData, ScenePrimitiveAssets } from 'aekasha';

export const sceneFileObjects: {
  [sceneId: string]: (sceneData: {
    sceneData: SceneData;
    assets: ScenePrimitiveAssets;
  }) => Promise<void>;
} = {
  exampleArmedCharacter: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/armedCharacter/exampleArmedCharacter.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleBlenderProp: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/blenderProp/exampleBlenderProp.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleCharacter: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/character/exampleCharacter.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleDebugTab: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/debugTab/exampleDebugTab.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleEcs: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/ecs/exampleEcs.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleEvents: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/events/exampleEvents.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleGameHud: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/gameHud/exampleGameHud.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleHubHero: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/hubHero/exampleHubHero.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleIkReach: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/ikReach/exampleIkReach.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleInputHelp: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/inputHelp/exampleInputHelp.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleLod: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/lod/exampleLod.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleMerging: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/merging/exampleMerging.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  examplePhysics: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/physics/examplePhysics.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleQuickStart: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/quickStart/exampleQuickStart.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleSkyBox: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/skyBox/exampleSkyBox.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleTerrain: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/terrain/exampleTerrain.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleToolkit: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/toolkit/exampleToolkit.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  exampleUiKit: async ({ sceneData, assets }) => {
    const module = await import('../app/./examples/uiKit/exampleUiKit.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  banner: async ({ sceneData, assets }) => {
    const module = await import('../app/./profiles/banner/banner.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  uiKitEmbed: async ({ sceneData, assets }) => {
    const module = await import('../app/./profiles/uiKit/uiKitEmbed.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  animationBench: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/animationBench/animationBench.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  animationShowcase: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/animationShowcase/animationShowcase.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  assetCompare: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/assetCompare/assetCompare.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  batchedMeshSpike: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/batchedMeshSpike/batchedMeshSpike.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  browserDefaults: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/browserDefaults/browserDefaults.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  characterCourse: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/characterCourse/characterCourse.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  fogShowcase: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/fogShowcase/fogShowcase.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  instanceStress: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/instanceStress/instanceStress.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  largeWorld: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/largeWorld/largeWorld.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  lodShowcase: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/lodShowcase/lodShowcase.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  mergeMaterials: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/mergeMaterials/mergeMaterials.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  noiseLibrary: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/noiseLibrary/noiseLibrary.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  physicsJson: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/physicsJson/physicsJson.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  physicsJsonCode: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/physicsJsonCode/physicsJsonCode.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  physicsTest: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/physicsTest/physicsTest.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  physicsTiers: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/physicsTiers/physicsTiers.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  proceduralSurfaces: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/proceduralSurfaces/proceduralSurfaces.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  propAnimation: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/propAnimation/propAnimation.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  scatterTest: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/scatterTest/scatterTest.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  scene01: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/scene01/scene01.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  sceneTestECS: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/sceneTestECS/sceneTestECS.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  skinnedBounds: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/skinnedBounds/skinnedBounds.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  skyShowcase: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/skyShowcase/skyShowcase.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  space: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/space/space.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  streamingGrid: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/streamingGrid/streamingGrid.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  streamingPhysics: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/streamingPhysics/streamingPhysics.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  terrainBlockTest: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/terrainBlockTest/terrainBlockTest.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  terrainGallery: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/terrainGallery/terrainGallery.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  terrainShowcase: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/terrainShowcase/terrainShowcase.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  testDebugScene: async ({ sceneData, assets }) => {
    const module = await import('../app/scenes/testDebugScene/testDebugScene.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  textShowcase: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/textShowcase/textShowcase.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  textureArrays: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/textureArrays/textureArrays.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  textureAtlases: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/textureAtlases/textureAtlases.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  textureSets: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/textureSets/textureSets.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  thirdPersonGymScene: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/thirdPersonGymScene/thirdPersonGymScene.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
  topDownTestScene: async ({ sceneData, assets }) => {
    const module = await import('../app/./scenes/topDownTestScene/topDownTestScene.ts');
    await (
      module as {
        scene: (sceneData: { sceneData: SceneData; assets: ScenePrimitiveAssets }) => Promise<void>;
      }
    ).scene({ sceneData, assets });
  },
};

export const tslMaterialFileObjects = {
  exampleTerrainGround: () => import('../app/examples/terrain/exampleTerrainGround.tsl.ts'),
  exampleTerrainRock: () => import('../app/examples/terrain/exampleTerrainRock.tsl.ts'),
  bannerAether: () => import('../app/profiles/banner/bannerAether.tsl.ts'),
  fogShowcaseGround: () => import('../app/scenes/fogShowcase/fogShowcaseGround.tsl.ts'),
  scatterTestRulesTerrain: () => import('../app/scenes/scatterTest/scatterTestTerrain.tsl.ts'),
  testTslMat: () => import('../app/scenes/sceneTestECS/testTslMat.tsl.ts'),
  terrainGalleryPatch: () => import('../app/scenes/terrainGallery/terrainGalleryPatch.tsl.ts'),
  p302ChannelMat: () => import('../app/scenes/testDebugScene/p302ChannelMat.tsl.ts'),
  p299ArrayLayerMat: () => import('../app/scenes/textureArrays/p299ArrayLayerMat.tsl.ts'),
  p299AtlasCellMat: () => import('../app/scenes/textureAtlases/p299AtlasCellMat.tsl.ts'),
  p303ArrayKtxMat: () => import('../app/scenes/textureSets/p303SetArrayMat.tsl.ts'),
  p303ArrayPngMat: () => import('../app/scenes/textureSets/p303SetArrayMat.tsl.ts'),
  p303SetFullMat: () => import('../app/scenes/textureSets/p303TextureSetMat.tsl.ts'),
  p303SetLiteMat: () => import('../app/scenes/textureSets/p303TextureSetMat.tsl.ts'),
  p303SetMinimalMat: () => import('../app/scenes/textureSets/p303TextureSetMat.tsl.ts'),
  terrainBlockTestBlenderSplat: () => import('../app/terrainBlocks/terrainBlockTestBlender/terrainBlockTestBlender.tsl.ts'),
  terrainBlockTestBlenderVertex: () => import('../app/terrainBlocks/terrainBlockTestBlender/terrainBlockTestBlender.tsl.ts'),
  asteroid: () => import('../toolkit/materials/asteroid/asteroid.tsl.ts'),
  decalsGround_blend: () => import('../toolkit/materials/decal/decal.tsl.ts'),
  decalsGround_cutout: () => import('../toolkit/materials/decal/decal.tsl.ts'),
  decalsStructure_blend: () => import('../toolkit/materials/decal/decal.tsl.ts'),
  decalsStructure_cutout: () => import('../toolkit/materials/decal/decal.tsl.ts'),
  leafLitter: () => import('../toolkit/materials/leafLitter/leafLitter.tsl.ts'),
  rockScatter: () => import('../toolkit/materials/rockScatter/rockScatter.tsl.ts'),
  terrain: () => import('../toolkit/materials/terrain/terrain.tsl.ts'),
  textureSetSurface: () => import('../toolkit/materials/textureSetSurface/textureSetSurface.tsl.ts'),
  triplanarCheckerboard: () => import('../toolkit/materials/triplanarCheckerboard/triplanarCheckerboard.tsl.ts'),
  triplanarGrid: () => import('../toolkit/materials/triplanarGrid/triplanarGrid.tsl.ts'),
  terrainGalleryPad: () => import('../app/scenes/terrainGallery/pad/terrainGalleryPad.tsl.ts'),
  rockScatterNamaqualandBoulder02: () => import('../toolkit/materials/rockScatter/rockScatter.tsl.ts'),
  rockScatterNamaqualandStones01: () => import('../toolkit/materials/rockScatter/rockScatter.tsl.ts'),
  terrainAlpine: () => import('../app/scenes/terrainShowcase/blocks/showcaseAlpine/terrainAlpine.tsl.ts'),
  showcaseCoastTracks: () => import('../app/scenes/terrainShowcase/blocks/showcaseCoast/showcaseCoastTracks.tsl.ts'),
  terrainCoast: () => import('../app/scenes/terrainShowcase/blocks/showcaseCoast/terrainCoast.tsl.ts'),
  showcaseProceduralRocks: () => import('../app/scenes/terrainShowcase/blocks/showcaseProcedural/showcaseProceduralRocks.tsl.ts'),
  terrainProcedural: () => import('../app/scenes/terrainShowcase/blocks/showcaseProcedural/terrainProcedural.tsl.ts'),
  showcaseWetlandsRuts: () => import('../app/scenes/terrainShowcase/blocks/showcaseWetlands/showcaseWetlandsRuts.tsl.ts'),
  structureBunker: () => import('../app/scenes/terrainShowcase/blocks/showcaseWetlands/structureBunker.tsl.ts'),
  terrainWetlands: () => import('../app/scenes/terrainShowcase/blocks/showcaseWetlands/terrainWetlands.tsl.ts'),
};

export const postFxFileObjects = {
  ambientOcclusion: () => import('../app/postFx/ambientOcclusion.tsl.ts'),
  heroBloom: () => import('../app/examples/hubHero/heroBloom.tsl.ts'),
};

export const textureSetGeneratorObjects = {
  mudCracked: () => import('../toolkit/terrain/procedural/mudCracked/mudCracked.generator.ts'),
  sandRipples: () => import('../toolkit/terrain/procedural/sandRipples/sandRipples.generator.ts'),
};
