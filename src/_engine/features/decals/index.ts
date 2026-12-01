export { createDecalPatchArrays, getDecalFrame, getDecalPatchMaxIndices } from './DecalPatch';
export type { DecalFrame, DecalPatchArrays, DecalPatchCounts } from './DecalPatch';
export { createDecalEntityAsync, updateDecalEntity } from './DecalEntities';
export type {
  CreateDecalEntityOpts,
  CreateDecalEntityProps,
  DecalSpace,
  UpdateDecalEntityProps,
} from './DecalEntities';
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
export type {
  DecalData,
  DecalVector,
  MaterialAtlasDecalSource,
  MaterialBakedDecalSource,
  MaterialDecal,
  MaterialDecalPlacement,
  MaterialDecalSource,
  MaterialTextDecalSource,
} from './DecalTypes';
export { bakeMaterialDecalsAsync } from './BakeMaterialDecals';
export type { BakedMaterialDecals, BakeMaterialDecalsOpts } from './BakeMaterialDecals';
export { decals } from './DecalsFeature';
export { createTextDecalPool } from './TextDecals';
export type { CreateTextDecalPoolOpts } from './TextDecals';
export { TEXT_DECAL_BLENDS, TEXT_DECAL_EFFECTS, TEXT_DECAL_FITS } from './TextDecalSource';
export type {
  TextDecalBlend,
  TextDecalEffect,
  TextDecalEmissive,
  TextDecalFit,
  TextDecalOutline,
  TextDecalPaint,
  TextDecalSource,
  TextDecalStencil,
  TextDecalWear,
} from './TextDecalSource';
