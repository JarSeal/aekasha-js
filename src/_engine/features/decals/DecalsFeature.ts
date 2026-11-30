import type { EngineFeature } from '../../kernel/init/Features';
import { decalSceneHooks } from './DecalSceneLoad';
import { decalState } from './DecalState';
import { materialDecalLayer } from './MaterialDecalLayerEntry';

// p396 D1
/**
 * The decals feature: decals on any mesh, drawn by pools (`createDecalPool`, `spawnDecal`), each
 * pool a `BATCHED` merge group of one material, so it needs `merging()` listed before it. A decal
 * is projected onto its target's surface: the engine projects onto any plain mesh (its code loaded
 * with the first such decal), and a surface provider (`registerDecalSurfaceProvider`) can conform
 * one to a surface it knows better, as the toolkit's terrain blocks do. A placed decal
 * (`createDecalEntityAsync`, a scene JSON's `decals`) is an entity kept on its target, its patch
 * rebuilt when the target moves. A material's `decals` (a `*.material.json`'s, `MatProps.decals`)
 * are placed in the UV space of every mesh drawn with it, composed into its colour, normal,
 * roughness, metalness and emissive. Without the feature, `createDecalPool` and
 * `createDecalEntityAsync` throw and a material's `decals` do nothing.
 * @example
 * ```ts
 * import { InitEngine } from 'aekasha';
 * import { decals } from 'aekasha/decals';
 * import { merging } from 'aekasha/merging';
 * import { appData } from './generated';
 *
 * InitEngine({ data: appData, features: [merging(), decals()], start: async () => {} });
 * ```
 */
export const decals = (): EngineFeature => ({
  id: 'decals',
  requires: ['merging'],
  install: (ctx) => {
    decalState.isInstalled = true;
    // The pools belong to their scene: its exit ends them (their entities and groups go with it);
    // a scene's JSON decals are placed after its JSON lights and meshes
    ctx.addSceneHooks(decalSceneHooks);
    // A material's `decals`, its graph loaded with the first material that has them
    ctx.registerMaterialLayer(materialDecalLayer);
  },
});
