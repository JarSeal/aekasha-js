Status: in progress | Phases 1-2 implemented
Category: Decals, Rendering
Epic: p390_text-rendering-and-text-decals.md
Blocks: p397_text-decals.md, p398_decal-editing-and-bake.md
Related: `src/toolkit/terrain/CLAUDE.md` (the decal material, the runtime decals and their measured figures, p309 D2, D4), `src/_engine/features/terrain/CLAUDE.md` (decal sets, p309 D3), `src/_engine/features/merging/CLAUDE.md` (`BATCHED` groups, `updateMergeMember`, `setMergeMemberColor`), `src/_engine/kernel/assets/MaterialInputResolvers.ts` (the registration pattern the material decal layer's hook follows), `src/_engine/kernel/assets/MaterialLayers.ts` and its test (the hook, Phase 1; the test's `buildShader` builds a material's WGSL in Node), `docs/techniques/terrain-decals.md` (the handbook page that moves with the core), `devTools/migrate/CLAUDE.md` (the codemod pattern, if the move gets one)

# The Engine Decals Feature — Plan

The epic's D6: decals on any mesh and any material, as an engine feature `decals()`
(`features/decals/`, `aekasha/decals`). Two kinds:

- **Projected decals:** a placement in the world (position, orientation, size) whose patch is the
  target surface clipped to the decal's box, drawn by a pool. p309's runtime decal core, moved out
  of the toolkit's terrain category and made surface-agnostic.
- **Material decals (new):** a material's `decals` list, placed in its meshes' UV space and
  composed into the material's colour, normal, roughness and emissive by one TSL node. Every mesh
  drawn with that material carries them.

Decal sources say what a decal draws: `ATLAS` (a cell of a `DECAL` atlas, p309's) here, `TEXT`
in p397. Terrain keeps its atlases, decal materials, generators, decal sets, ribbons and block
surface; the toolkit's runtime decal names stay as deprecated wrappers until toolkit 4.0.

## What exists (p309, measured; keep it)

- A **pool** (`toolkit/terrain/decals/RuntimeDecals.ts`) is an explicit `BATCHED` merge group of
  one material: a place per decal, its patch written into the place's own typed arrays (a spawn
  allocates nothing), the slot rewritten with `updateMergeMember`, FIFO reuse, `fifoFade` and
  lifetime fades through `setMergeMemberColor`, `geometryReserve` (`maxPatchVertices` 169), the
  positions past the patch set to its first vertex (the bounds trap), randomness from the stream
  `decals`. Measured: 192 decals → 2 render objects, 1.0-2.6 ms less CPU than separate meshes.
- **Patches:** on a terrain block the block's own grid (`blocks/BlockSurface.ts`'
  `readBlockSurface`), on any mesh three's `DecalGeometry` (`MeshDecals.ts`'
  `writeMeshDecalPatch`, `import()`ed with the first), ribbons sampled on a block
  (`DecalRibbons.ts`, `DecalRibbonPatch.ts`).
- **The decal material** (`DecalMaterial.ts`' `setupDecalMaterial`): atlas-space UVs, `uv1` edge
  fade, `BLEND` / `CUTOUT`, polygon offset (−1, −4), wetness. It stays in the toolkit.

## Design

### D1. The feature and its parts

- `decals()` (`requires: ['merging']`), listed after `merging()` and before `terrain()` in the
  template.
- `DecalPools.ts`: p309's pool, moved as it is, its material any material id (the pool doesn't
  care what draws the patch).
- `DecalSurfaces.ts`: a **surface provider** registry (`registerDecalSurfaceProvider({ id,
  matches(entityId), writePatch(…) })`). The engine's default is the mesh provider (three's
  `DecalGeometry`, lazy). `terrain()` registers the block provider (`readBlockSurface`'s exact
  grid) from its install when `decals()` is installed, so a decal on a block conforms as today.
- `DecalSources.ts`: a **source** registry (`registerDecalSource({ kind, writeUVs, material })`):
  how a source maps the patch's projected 0..1 coordinates into what its material samples.
  `ATLAS` here (the cell rect, as today); p397 registers `TEXT`.
- The public API:

```ts
const pool = createDecalPool({ id: 'bulletHoles', material: 'decalsStructure_cutout', maxDecals: 128 });
spawnDecal(pool, { position, normal, size: [0.2, 0.2], rotation, source: { kind: 'ATLAS', cell: 'bulletHole01' }, lifetime: 30 });
const id = await createDecalEntityAsync({ target: wallId, position, normal, up, size: [1, 0.5], source, material, pool? });
```

  `createDecalEntityAsync` is a placed, editable decal (an entity with a `DECAL` component:
  target, local placement on the target, source, material; its patch rebuilt when the target or
  the placement changes), drawn in a pool (the scene's default pool per material when none is
  given). The scene JSON's `decals` entries are these.
- Ribbons and trails stay terrain's (they sample a block), on the moved pool.

### D2. The material decal layer

```jsonc
// a *.material.json
"decals": [
  { "source": { "kind": "ATLAS", "atlas": "decalsStructure", "cell": "hazardStripe" },
    "uv": { "set": 0, "center": [0.5, 0.7], "size": [0.3, 0.1], "rotation": 0 },
    "opacity": 1, "color": "#ffffff", "normalStrength": 1, "roughness": null, "emissive": null }
]
```

- **The hook** (built in Phase 1, `kernel/assets/MaterialLayers.ts`, public on `aekasha` like
  `registerMaterialInputResolver`): `registerMaterialLayer({ key: 'decals', apply(material, value,
  ctx), dependencies?(value) })`, through the `FeatureContext` (`ctx.registerMaterialLayer`), so
  the kernel imports no decals code. `apply` is **synchronous**: `createMaterial` is, and its
  callers (the scene data loader, `createMeshEntity`, variants, impostors, the material editor)
  don't await it. What a decal needs loaded (its atlas slot's texture) is named by `dependencies`,
  which `ensureMaterialDependencies` loads (`getMaterialTextureIds` adds them). With no `decals`
  key nothing runs: no graph change, no cost (the shader is byte-identical, Phase 1). The JSON
  key's shape is validated by the gather with the feature's schema: `FeatureSchemaPart` gains a
  `material` shape the gather composes into both branches of `MaterialAssetSchema` (the kernel's
  schema names the feature's type with `import type` only). **The gather's texture closure**
  (`devTools/gather/textureClosure.ts`) reads the built-in input forms, not the runtime registry,
  so it needs its own read of a material's `decals` (each `ATLAS` source's `<atlas>.<slot>`
  textures): Phase 4.
- **Where it runs:** in `createMaterial`, after `applyTslGraph` (the TSL `setup`, then the `nodes`
  sockets' functions, whose sockets a layer wraps) and before `saveMaterial`; a node material's
  sockets are read at its first compile (`NodeMaterial.build`), so that's before it. A variant
  (`getMaterialVariant`) is built from its base's props, so it gets the base's decals.
- **Plain types:** a plain mesh type with a layer key (`BASIC`, `LAMBERT`, `PHONG`, `STANDARD`,
  `PHYSICAL`, `TOON`, `MATCAP`, `NORMAL`) is built as its node class from the same params, the
  class three's renderer converts it to anyway (`NodeLibrary.fromMaterial`): the same shader
  (Phase 1), its `isMeshStandardMaterial`-style flags kept (`setDefaultValues` copies them),
  `userData.type` still the props' type. Any other plain type with the key (`LINEBASIC`, …) is
  warned and built without the layer. A JSON node material still needs its `tslFile`, so the plain
  types are how a JSON crate material gets decals.
- **The node** (`MaterialDecalLayer.ts`): for each decal, its UV rect test, the source's sample,
  then over the material's existing sockets, each read as three's build reads it when it's empty:
  `colorNode ?? materialColor` through `vec4()` (a TSL graph's colour may be a `vec3`: alpha 1),
  `normalNode ?? materialNormal` (the normal map, bump map or flat normal, **in view space**: the
  decal's tangent-space normal is rotated by its UV rotation, then taken through the mesh's
  tangent frame into view space), `roughnessNode ?? materialRoughness`, `emissiveNode ??
  materialEmissive`. A node shared by the sockets (the rect test, the sample) is built once and
  reused, so the shader computes it once (Phase 1). **A block per decal, not one loop**: a TSL loop
  can't index textures, and two decals of different atlases (or a `TEXT` font, p397) sample
  different textures; adding or removing a decal or changing its source rebuilds anyway, so the
  decal count and sources are build-time and each decal's placement and values are its own
  uniforms (moving a decal in the editor rebuilds nothing). Up to `MAX_MATERIAL_DECALS` (8).
- **The sockets a decal touches:** colour always; roughness where the type has it (standard,
  physical); normal only where the type reads it (not basic, whose `setupNormal` is the geometry's
  normal); **emissive only when the material has an `emissive` or the decal sets one** (a basic
  material has none, and setting `emissiveNode` adds an emissive term to its shader, Phase 1).
  Three multiplies the vertex and instance colours in after `colorNode`, so a decal on a
  vertex-coloured mesh is tinted by them; code that sets a socket after creation replaces the
  layer's (the handbook and the JSDoc say both).
- Works on every node material the kernel builds (`MeshStandardNodeMaterial`, physical, lambert,
  phong, basic, the plain types above; a TSL `setup` material whose nodes it wraps). Not on terrain
  materials (their own graph; a decal set is their route) or the merge material (a palette
  member's decals are a follow-up, like the editor's palette limit in p990).
- **Needs:** the mesh's UV set; on a mirrored or overlapping UV island the decal shows twice. The
  handbook says so.

### D3. The move

- Engine: `features/decals/` takes `RuntimeDecals.ts` (as `DecalPools.ts`), `DecalPatch.ts`'s
  generic part and `MeshDecals.ts`; terrain's block patch becomes its surface provider
  (`features/terrain/` or the toolkit's `blocks/`, wherever `readBlockSurface` must stay: it's the
  toolkit's today, so the provider is registered from the toolkit by `registerTerrainDecalSurface()`,
  called by the app's install like `registerTerrainScatter()`).
- Toolkit: `createDecalPool`, `spawnDecal`, `spawnMeshDecalAsync` on `aekasha/toolkit/terrain`
  become `@deprecated` wrappers over `aekasha/decals` ("use `aekasha/decals`' …; removed in toolkit
  4.0"); `spawnRibbonDecal` and `createDecalTrail` stay (on the engine's pools).
- The app: `terrainShowcase`, `terrainBlockTest` and `terrainGallery` move to the new names; the
  bench `devTools/bench/terrainBlockTestDecals.ts` reruns with the same figures (the refactor's
  check).
- `docs/techniques/terrain-decals.md` splits: the general how-to into `docs/techniques/decals.md`,
  the terrain-specific parts stay.

## Phases

### Phase 1: The hook's shape (a short spike) — done

Prototype `registerMaterialLayer` on a standard and a TSL `setup` material: where in
`kernel/assets/Material.ts` the layer runs (after the params and nodes, before the first compile),
how it reads an existing node (`colorNode` set or not), and that a material without the key builds
the identical graph (compare `NodeBuilder` output). Write the decision here.

**Decision** (2026-11-30, with the user): D2's hook as written there, kept as built (not a
throwaway): synchronous `apply` plus `dependencies` (not `applyAsync`), run after
`applyTslGraph`, a plain mesh type with a layer key built as its node class (not refused). The
measurements, three r187, each shader built by three's `WGSLNodeBuilder` in Node (a box lit by a
directional light):

- A material without a layer's key: the same shader as with no layers registered (the five mesh
  types).
- A plain `STANDARD`, `PHYSICAL`, `PHONG`, `LAMBERT` or `BASIC` with a layer setting each socket to
  three's default (`materialColor`, `materialNormal`, `materialRoughness`, `materialEmissive`): its
  classic material's shader, byte for byte, with a normal map, an emissive and a roughness. The
  one exception, and the rule it gave: a basic material's emissive (D2's sockets).
- A band layer over a TSL `setup` material's `vec3` colour and a normal map: the colour mixed over
  the graph's, the normal over the normal-mapped `normalView`, the rect test computed once.

As built:

- `kernel/assets/MaterialLayers.ts`: `registerMaterialLayer` (public on `aekasha`, with
  `MaterialLayer` and `MaterialLayerContext`; throws for a material's own key, `params`, `inputs`,
  …; a key registered again keeps its first functions, the debug env warns for other ones), and
  the internal `hasMaterialLayers`, `applyMaterialLayers`, `getMaterialLayerDependencies`. The
  context's `getTexture` is `MaterialTsl.ts`' `getInputTexture` (now exported, `@internal`): a
  missing texture samples one white texel, warned.
- `Material.ts`: `LAYERED_PLAIN_CLASSES` (D2's plain types); the layers after `applyTslGraph`.
  `MaterialDependencies.ts`: `getMaterialTextureIds` adds the layers' texture dependencies.
  `Features.ts`: `FeatureContext.registerMaterialLayer`. The kernel's `init/CLAUDE.md` and the
  Hub's ECS guide name the seam.
- `MatProps` doesn't type a layer's key: Phase 4 adds `decals?` with the feature's type
  (`import type`), as the kernel names other features' data.
- `MaterialLayers.test.ts`: the registry's tests, and the shader tests above through
  `createMaterial`. Its `buildShader` stands in for two of three's internals (the renderer's
  shared bind groups, `_bindings`, made by `init()`, and the backend's `hasFeature`): a three
  upgrade may break it there, and it fails at the helper. Phase 4's node tests reuse it (moved to
  a shared test helper then, `kernel/render/testing/` or next to it).
- No scene changed: the first scene work is Phase 3's decals station in `textShowcase`.

### Phase 2: The feature and the moved pools — done

1. `decals()`, `DecalPools.ts`, `DecalSurfaces.ts` (the mesh provider), `DecalSources.ts`
   (`ATLAS`); the toolkit's wrappers; the block provider; the moved tests passing unchanged in
   meaning.
2. The app's scenes on the new names; `yarn verify:scenes --only terrainShowcase,terrainGallery,
   terrainBlockTest` unchanged against `main`'s baselines; the bench's figures within noise.

As built (2026-11-30, with the user; D1 and D3 changed where marked):

- **The feature** (`features/decals/`, `aekasha/decals`): `decals()` (`requires: ['merging']`, the
  second feature → feature runtime import after character → physics); its install imports only
  `DecalState.ts` (the flag and the exit hook ending the live pools), so the first download carries
  0.3 kB of it. `DecalPools.ts` (the pool, its places, fades and system: p309's, the block code
  out), `DecalSpawn.ts` (the spawns), `DecalSurfaces.ts`, `DecalSources.ts`, `DecalPatch.ts` (the
  arrays, `getDecalFrame`, the mesh patch). Without the feature `createDecalPool` throws naming it.
- **The spawn:** `spawnDecal(pool, { target: entityId, position: { x, y, z }, normal?, source,
  size?, rotation?, depth?, color?, opacity?, lifetimeSec?, fadeSec? })`, synchronous (a spawn
  allocates nothing); it throws for a target whose surface's code isn't loaded yet (a mesh's
  `DecalGeometry`), which `spawnDecalAsync` loads first. `lifetimeSec` kept (D1's `lifetime`). The
  pool's `atlas` is optional, the `ATLAS` sources' default; the pool exposes `material`, `atlas`,
  `maxPatchVertices`, `randomStream` and `world`. The look (a list's choice, a missing rotation:
  the random draws) is resolved before the surface says it missed: p309's block path checked
  "off the block" first, but no app spawn draws randomly.
- **Sources (D1 changed):** a kind resolves a source to a look, its UV rect and default size
  (`DecalSourceLook`), which every surface maps the decal's 0..1 into; no `writeUVs` pass.
  `registerDecalSource({ kind, resolve })`, `ATLAS` built in; a kind adds its source type to the
  `DecalSourceMap` interface (`declare module 'aekasha/decals'`), which `DecalSource` unions: p397's
  `TEXT` goes there. `resolveDecalSource(pool, source)` (in place of a `pickDecalAtlasCell`).
- **Surfaces:** `registerDecalSurfaceProvider({ id, matches(entityId, world), isLoaded?, loadAsync?,
  writePatch(entityId, spec, patch, out) })`, asked newest first, the engine's mesh provider last;
  `patch.getArrays(minVertices?)` takes the pool's place on its first call, so a miss takes none
  (and leaves a full pool's oldest decal drawn); `unregisterDecalSurfaceProvider`.
  `spawnDecalPatch(pool, { write, … })` draws a patch the caller writes (the toolkit's ribbons).
- **Terrain:** `getTerrainBlockOfEntity(entityId)` on `aekasha/terrain` (a map the spawn fills, its
  `dispose` and the scene exit clear), which the block provider matches by.
- **Toolkit:** `decals/BlockDecalSurface.ts` (`writeBlockDecalPatch`, the block-grid patch moved from
  `DecalPatch.ts` unchanged; `readDecalBlockTarget`; the provider; `registerTerrainDecalSurface()`),
  `DeprecatedDecals.ts` (`createDecalPool`, `spawnDecal`, `spawnMeshDecalAsync` and their types,
  "Removed in toolkit 4.0.0"; `spawnDecal` registers the block surface itself), the ribbons on
  `spawnDecalPatch` and `resolveDecalSource` with their own option type (they stay past 4.0);
  `RuntimeDecals.ts`, `MeshDecals.ts` and the toolkit's `DecalPatch.ts` removed. A deprecated
  `spawnDecal` with a block handle from a scene left returns `null` (the stale entity matches no
  surface) instead of throwing; `createDecalPool` now needs `decals()` (both for the CHANGELOG).
- **D3 changed: `registerTerrainDecalSurface()` is called by the scene code that stamps on blocks**
  (`showcasePlayer.ts`, the decal walk, the gallery pad), not the app's install: its static import
  from `appECSPlugins` pulled `aekasha/terrain`'s `TerrainBlocks.ts` and with it the import spawner
  (`ImportRegistry`, `SpawnImported`, the decal sets) into the first download, 438.6 kB against
  the 425 kB budget. `registerTerrainScatter` avoids it by an `import()`; a lazy block provider
  would make the first `spawnDecal` on a block throw.
- **Tests:** the engine's `DecalPools.test.ts` (the pool tests on a coarse plane under the mesh
  provider, since an engine test can't import the toolkit's terrain generator; a stub provider for
  the seam, a load and the pool going during it) and `DecalPatch.test.ts` (the frame and mesh patch
  tests as they were); the toolkit's `BlockDecalSurface.test.ts` (the block-patch tests, and the
  block-specific spawn tests as provider tests), `DeprecatedDecals.test.ts`, and `DecalRibbons.test.ts`
  on a stand-in for `aekasha/decals`' pool (its assertions unchanged).
- **Verified:** `yarn test`; the three terrain scenes' 14 configurations pass against baselines
  recorded on `88adc9c7` (Phase 1, no shader changed for them) before the change. The bench
  (`terrainBlockTestDecals.ts`, both backends, 3 runs; `.cache/bench/p396-before.json`,
  `p396-after.json`), CPU frame of the merged cases before → after: WebGPU walk 0.78 → 0.82, churn
  blend 0.90 → 0.88 (a 5-run recheck: the first run's 1.45 had one run of three at 0.88), churn
  cutout 0.87 → 0.82; WebGL2 walk 0.77 → 0.72, churn blend 0.91 → 0.74, churn cutout 0.88 → 0.81;
  2 pool objects throughout. `yarn sbp`: every budget within, the first download 424.0 kB
  (budget 425: 1.0 kB left, which Phase 4's install registration counts against), `decals` 0.3 kB
  initial and 5.0 kB lazy (`DecalGeometry` a chunk of its own). `yarn verify:baselines`: the new
  entry (29 exports), the `DecalGeometry` chunk and the API's moves, no debug code; `--update` at
  the PR (the epic's Before the PR).
- **Left for Phase 5:** the Hub's terrain and toolkit guides, `docs/techniques/terrain-decals.md`
  and `structure-materials.md` still show the deprecated names (they work); the toolkit
  `CLAUDE.md`'s runtime decals entry past its first lines, `features/terrain/CLAUDE.md`'s pointer to
  "the toolkit's runtime decals", the root `CLAUDE.md`'s feature list (nineteen) and `readme.md`.

### Phase 3: Placed decal entities

`DECAL` component, `createDecalEntityAsync`, the scene JSON's `decals` (gathered), the patch
rebuilt on a target's or placement's change (in `APP_RENDER_SYNC`, at most N per frame, the rest
queued), `__saveData`; tests. The `textShowcase` gets a decals station (atlas decals on a crate, a
barrel and a wall).

### Phase 4: The material decal layer

D2's node and schema on Phase 1's hook (`decals()` registers its `decals` layer from its
install): `MaterialDecalLayer.ts`, the `material` part of `FeatureSchemaPart` and its composition
into `MaterialAssetSchema`, `MatProps`' `decals?` (`import type`), the gather's texture closure
reading a material's `decals` (each `ATLAS` source's slot textures) and the manifest naming
`decals` for a scene with such a material; tests (the shader unchanged without decals, as Phase 1's
`buildShader` checks; a decal's uniforms; the UV rect maths; the sockets each type gets, basic's
emissive and normal; the view-space normal); a material with a hazard-stripe decal in the
showcase.

### Phase 5: The Hub and the docs

`features/decals/CLAUDE.md` (its `##` sections: projected decals, surfaces and sources, placed
decals, the material decal layer), its map line; the Hub's Decals feature page (`aek:covers`);
`docs/techniques/decals.md`; `src/toolkit/terrain/CLAUDE.md` and the terrain Hub page pointing at
it; the root `CLAUDE.md` (the feature list, nineteen with `text()`), `readme.md`.

### Phase 6: Versions and done

On the `p396-decals` branch (the epic's Branches and PRs): engine minor, toolkit minor (the
deprecations), app minor. `CHANGELOG.md`; mark the plan done.

## Verification

`yarn test`; the terrain scenes' baselines unchanged; the decals bench within noise; `yarn sbp`
(the feature's group; a build without decals carries none of it); `yarn verify:baselines` (the API
baseline: the new entry, the deprecated names still there).

## Non-goals

Deferred / screen-space decals (a G-buffer the renderer doesn't have), decals on skinned meshes
(their patch would need skinning), decals on terrain materials through the layer, palette members.
