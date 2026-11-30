// The material decal layer's first-download part (p396 D2): what `decals()`' install registers.
// Its graph and its `dependencies` (the atlas slots a material's decals sample) are a lazy chunk,
// `MaterialDecalLayer.ts`, which `loadAsync` loads before the material is created (a scene load
// for its JSON materials, `ensureMaterialDependencies` for code's, which asks `dependencies` after
// it).
import type { MaterialLayer } from '../../kernel/assets/MaterialLayers';
import { lwarn } from '../../utils/Logger';
import type { MaterialDecal } from './DecalTypes';

type MaterialDecalLayerModule = typeof import('./MaterialDecalLayer');

let layerModule: MaterialDecalLayerModule | undefined;
let layerLoading: Promise<void> | undefined;

/**
 * The `decals` material layer: a material's `decals` built into its sockets.
 * @internal
 */
export const materialDecalLayer: MaterialLayer<readonly MaterialDecal[]> = {
  key: 'decals',
  dependencies: (decals, props) =>
    layerModule?.getMaterialDecalDependencies(decals, props.type) ?? [],
  // Loaded once (a failed load is tried again by the next material's)
  loadAsync: (decals) =>
    decals.length
      ? (layerLoading ??= import('./MaterialDecalLayer').then(
          (module) => void (layerModule = module),
          (error: unknown) => {
            layerLoading = undefined;
            throw error;
          }
        ))
      : Promise.resolve(),
  apply: (material, decals, ctx) => {
    if (layerModule) layerModule.applyMaterialDecals(material, decals, ctx);
    else if (decals.length) {
      lwarn(
        `Material "${ctx.materialId}": its decals' code isn't loaded (ensureMaterialDependencies).`
      );
    }
  },
};
