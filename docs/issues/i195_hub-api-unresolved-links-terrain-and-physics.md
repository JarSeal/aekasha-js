**Title:** 14 `{@link}`s in the terrain toolkit and the physics types link nowhere on the Hub's API pages, and one public type names an internal constant

Status: open
Category: Docs (the Hub's API Documentation)
Found: 2026-12-01, p399 Phase 5 (`yarn build` and `yarn hub:build` on `p399-text-showcase`, which changes no engine or toolkit file: the files named below are as on `main`)
Our workaround: none needed; the Hub shows each link as code and the build passes.

## What happens

`yarn hub:build` warns 15 times about the API Documentation (besides the `fogShowcase` Hub image
and the search index size):

| File | Line | `{@link}` | Why |
|---|---|---|---|
| `src/_engine/features/physics/types/PhysicsColliderTypes.ts` | 71, 342 | `toHeightfieldColliderParams` | TypeDoc found no such symbol |
| `src/toolkit/geometry/generate/terrain/Terrain.ts` | 43 | `evaluateTerrainRulesCPU` | TypeDoc found no such symbol |
| `src/toolkit/geometry/generate/terrain/Terrain.ts` | 88 | `loadTerrainHeightmapAsync` | TypeDoc found no such symbol |
| `src/toolkit/geometry/generate/terrain/TerrainHeightmap.ts` | 14 | `TerrainOptions` | TypeDoc found no such symbol |
| `src/toolkit/geometry/generate/terrain/TerrainHeightmap.ts` | 163 | `generateTerrain`, `generateTerrainAsync` | TypeDoc found no such symbol |
| `src/toolkit/terrain/material/TerrainMaterial.ts` | 336 | `TerrainMaterialDefine` | TypeDoc found no such symbol |
| `src/toolkit/terrain/material/TerrainMaterialConfig.ts` | 496, 1374, 1458, 2175, 2293 | `createTerrainMaterial` | TypeDoc found no such symbol |
| `src/toolkit/terrain/material/TerrainMaterialConfig.ts` | 696 | `TERRAIN_BLEND_LAYER_COUNTS` | internal: on no entry, so on no page |

and one public API check: `TerrainQualityLevel` (on `aekasha/toolkit/terrain`,
`TerrainMaterial.ts:671`) is `(typeof TERRAIN_QUALITY_LEVELS)[number]`, and
`TERRAIN_QUALITY_LEVELS` (`TerrainMaterialConfig.ts:94`) is on no entry.

Six more since (2026-12-16, p386 Phase 6), of another kind: `src/_engine/kernel/input/BrowserBehavior.ts`
has six functions on `aekasha` tagged `@internal` (`getBrowserPlatform`, `getBrowserFamily`,
`getPreventedBrowserBehaviors`, `setPreventedBrowserBehaviors`, `isBrowserKeyboardLockOn`,
`loadBrowserBehaviorNotesAsync`). Each loses its tag, or leaves the entry (a breaking change).

The Hub renders each of these links as code, so a reader can't follow it; the API pages and the
docs ratchet are otherwise complete (100 % documented).

## Where to look

Every "no such symbol" names an export of another module that the comment's file doesn't import
(`PhysicsColliderTypes.ts` imports only `PhysicsCommonTypes` and `PhysicsEventTypes`, not
`HeightfieldColliderParams.ts`), and TypeDoc resolves a plain `{@link X}` through the file's own
scope. The engine's working cross-module links are qualified by module
(`{@link _engine/kernel/init/InitEngine!InitEngine}` in `kernel/scene/AppData.ts`); the same form
here, or an `import type` where the type is one, should resolve them. `TERRAIN_BLEND_LAYER_COUNTS`
is internal: name it in backticks (the coding standards' JSDoc rule), or put it on the entry.
`TERRAIN_QUALITY_LEVELS` goes on `aekasha/toolkit/terrain` (a toolkit minor) or
`TerrainQualityLevel` is written as its own union. A toolkit (and an engine) patch for the links.
