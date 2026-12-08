import * as THREE from 'three/webgpu';
import {
  createRenderer,
  InitEngine,
  createSceneLoader,
  getDeviceCapabilityReport,
  loadScene,
  IS_DEBUG_ENV,
} from 'aekasha';
import { animation } from 'aekasha/animation';
import { character } from 'aekasha/character';
import { decals } from 'aekasha/decals';
import { fog } from 'aekasha/fog';
import { instancing } from 'aekasha/instancing';
import { lines } from 'aekasha/lines';
import { lod } from 'aekasha/lod';
import { merging } from 'aekasha/merging';
import { physics, physicsTiers } from 'aekasha/physics';
import { postFx } from 'aekasha/postfx';
import { skyBox } from 'aekasha/skybox';
import { spatial } from 'aekasha/spatial';
import { streaming } from 'aekasha/streaming';
import { rainOcclusion, surfaceConditions } from 'aekasha/surface';
import { terrain } from 'aekasha/terrain';
import { text } from 'aekasha/text';
import { textureSets } from 'aekasha/texturesets';
import { viewports } from 'aekasha/viewports';
import { createLoadingOverlay, type LoadingOverlay } from 'aekasha/ui';
import config from './CONFIG';
import { appData } from './generated';
import { appECSPlugins } from './AppECSPlugins';

InitEngine({
  config,
  data: appData,
  // Installed in this order, after the engine's kernel (the app's last)
  features: [
    physics(),
    physicsTiers(),
    character(),
    animation(),
    skyBox(),
    surfaceConditions(),
    rainOcclusion(),
    fog(),
    lod(),
    spatial(),
    instancing(),
    lines(),
    text(),
    postFx(),
    viewports(),
    streaming(),
    merging(),
    decals(),
    textureSets(),
    terrain(),
    appECSPlugins,
  ],
  start: async () => {
    // The renderer first: everything drawn needs it
    // #region create-renderer (shown in the Hub: hub/pages/features/rendering/)
    // The device capability check's suggestions (CONFIG.ts' runAtInit ran it before start): the
    // pixel ratio at which this device holds the target frame rate. `recommended.antialias` is the
    // other renderer setting; the example keeps antialias on, so the scene runner's snapshots
    // compare across machines
    const recommended = getDeviceCapabilityReport()?.verdict.recommendations;
    await createRenderer({
      devicePixelRatio: recommended?.pixelRatio,
      antialias: true,
      forceWebGL: false,
      toneMapping: THREE.ACESFilmicToneMapping,
      toneMappingExposure: 0.7,
      outputColorSpace: THREE.SRGBColorSpace,
      alpha: true,
      enableShadows: true,
      // Soft, blurred shadow edges. three's others: PCFShadowMap (its default) and
      // BasicShadowMap, the cheapest
      shadowMapType: THREE.VSMShadowMap,
    });
    // #endregion create-renderer

    // #region app-scene-loader (shown in the Hub: hub/pages/examples/ui-kit/)
    // The scene loader: the UI kit's loading overlay over the HUD, faded in before a scene loads
    // and out once the next scene is in, with the progress scene code reports
    let loaderOverlay: LoadingOverlay | null = null;
    createSceneLoader({
      id: 'main-scene-loader',
      // A new overlay per load: the load removes its container at its end
      loaderContainerFn: () => {
        // 500 ms fades, as the app's loader had: the frames a load renders while it fades are
        // the sky's clock (the scene runner's sky snapshots), so its pacing stays the same
        loaderOverlay = createLoadingOverlay({
          text: 'Loading the scene',
          fadeInMs: 500,
          fadeOutMs: 500,
        });
        return loaderOverlay.cmp;
      },
      loadStartFn: () => loaderOverlay?.showAsync() ?? Promise.resolve(true),
      loadEndFn: () => loaderOverlay?.hideAsync() ?? Promise.resolve(true),
      // Scene code reports its progress through getLoaderStatusUpdater(): the spinner becomes a bar
      updateLoaderStatusFn: (_loader, params) => {
        const loaded = Number(params?.loadedCount);
        const total = Number(params?.totalCount);
        if (!loaderOverlay || !(total > 0)) return;
        loaderOverlay.setProgress((loaded / total) * 100);
        loaderOverlay.setText(`Loading the scene, ${loaded} / ${total}`);
      },
      // The texture bakes the load runs (bakeTexture): their compiles are its slow part
      updateBakeStatusFn: (_loader, { bakedCount, totalCount }) => {
        if (!loaderOverlay) return;
        loaderOverlay.setProgress((bakedCount / totalCount) * 100);
        loaderOverlay.setText(`Baking textures, ${bakedCount} / ${totalCount}`);
      },
    });
    // #endregion app-scene-loader

    // The scenes whose Hub image isn't a card (the snapshot window's Hub image, debug env)
    if (IS_DEBUG_ENV) {
      const { registerHubImageDefaults } = await import('./app/shared/_dbg__hubImageDefaults');
      registerHubImageDefaults();
    }

    // The first scene (with ?isDebug=true or ?isProdTest=true, ?startScene=<sceneId> picks another)
    await loadScene({ sceneId: 'sceneTestECS' });
  },
});
