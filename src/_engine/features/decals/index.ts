export { createDecalPatchArrays, getDecalFrame, getDecalPatchMaxIndices } from './DecalPatch';
export type { DecalFrame, DecalPatchArrays, DecalPatchCounts } from './DecalPatch';
export { createDecalPool } from './DecalPools';
export type { CreateDecalPoolOpts, DecalPool, DecalSpawnLife } from './DecalPools';
export { registerDecalSource } from './DecalSources';
export type {
  AtlasDecalSource,
  DecalSource,
  DecalSourceContext,
  DecalSourceKind,
  DecalSourceLook,
  DecalSourceMap,
} from './DecalSources';
export { resolveDecalSource, spawnDecal, spawnDecalAsync, spawnDecalPatch } from './DecalSpawn';
export type { SpawnDecalOpts, SpawnDecalPatchOpts } from './DecalSpawn';
export { registerDecalSurfaceProvider, unregisterDecalSurfaceProvider } from './DecalSurfaces';
export type { DecalPatchTarget, DecalSurfaceProvider, DecalSurfaceSpec } from './DecalSurfaces';
export { decals } from './DecalsFeature';
