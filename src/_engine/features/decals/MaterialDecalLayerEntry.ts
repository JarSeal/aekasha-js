// The material decal layer's first-download part (p396 D2): what `decals()`' install registers.
// Its graph and its `dependencies` (the atlas slots a material's decals sample) are a lazy chunk,
// `MaterialDecalLayer.ts`, which `loadAsync` loads before the material is created (a scene load
// for its JSON materials, `ensureMaterialDependencies` for code's, which asks `dependencies` after
// it). A material with a `TEXT` decal (p397 Phase 4) also loads the text decals' chunk,
// `MaterialTextDecals.ts` (through the layer's chunk), and the fonts its decals name, when
// `text()` is installed (the `TEXT` source's loader is set then): a scene's `fonts` load only
// after its materials are made.
import { getAssetOwnerScope } from '../../kernel/assets/AssetOwners';
import type { MaterialLayer } from '../../kernel/assets/MaterialLayers';
import { lwarn } from '../../utils/Logger';
import type { MaterialDecal } from './DecalTypes';

type MaterialDecalLayerModule = typeof import('./MaterialDecalLayer');

let layerModule: MaterialDecalLayerModule | undefined;
let layerLoading: Promise<MaterialDecalLayerModule> | undefined;

/** The layer's chunk, loaded once (a failed load is tried again by the next material's) */
const loadLayerAsync = () =>
  (layerLoading ??= import('./MaterialDecalLayer').then(
    (module) => (layerModule = module),
    (error: unknown) => {
      layerLoading = undefined;
      throw error;
    }
  ));

/**
 * The `decals` material layer: a material's `decals` built into its sockets.
 * @internal
 */
export const materialDecalLayer: MaterialLayer<readonly MaterialDecal[]> = {
  key: 'decals',
  dependencies: (decals, props) =>
    layerModule?.getMaterialDecalDependencies(decals, props.type) ?? [],
  loadAsync: (decals) => {
    if (!decals.length) return Promise.resolve();
    // The caller's owner scope, taken before the `import()`'s await: a text decal's font loads in
    // it (the layer chunk's part, which `import()`s the text decals' chunk itself: its preload
    // list stays out of the first download)
    const scope = getAssetOwnerScope();
    return loadLayerAsync().then((module) => module.loadMaterialTextDecalsAsync(decals, scope));
  },
  apply: (material, decals, ctx) => {
    if (layerModule) layerModule.applyMaterialDecals(material, decals, ctx);
    else if (decals.length) {
      lwarn(
        `Material "${ctx.materialId}": its decals' code isn't loaded (ensureMaterialDependencies).`
      );
    }
  },
};
