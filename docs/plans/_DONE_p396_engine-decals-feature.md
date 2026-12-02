Status: implemented (Phases 1-6)
Category: Decals, Rendering
Epic: _DONE_p390_text-rendering-and-text-decals.md
Blocks: _DONE_p397_text-decals.md, _DONE_p398_decal-editing-and-bake.md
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

### Phase 3: Placed decal entities — done

`DECAL` component, `createDecalEntityAsync`, the scene JSON's `decals` (gathered), the patch
rebuilt on a target's or placement's change (in `APP_RENDER_SYNC`, at most N per frame, the rest
queued), `__saveData`; tests. The `textShowcase` gets a decals station (atlas decals on a crate, a
barrel and a wall).

1. The pool's held places, the `DECAL` component, `createDecalEntityAsync`, `updateDecalEntity`
   and the decals' system; tests.
2. The scene JSON's `decals`: the schema part, the gather, `__saveData`, the lazy spawn and the
   scene hooks; tests; `yarn sbp`.
3. `textShowcase`'s Decals station; `scenes.config.ts`' `decals` variant; the scene runner.

As built (2026-11-30, with the user; D1 changed where marked):

- **A placed decal is its pool place's own mesh entity, held** (D1's "an entity with a `DECAL`
  component", made concrete): the kernel's `ComponentType.DECAL` (`'CORE_DECAL'`, its data
  `DecalData`, `DecalTypes.ts`, `import type` in the kernel, read-only on `aekasha/decals` with
  `DecalVector`). `DecalPools.ts`: a held place is out of the FIFO line, has no lifetime or FIFO
  fade, and no spawn takes it (`held`, `heldCount`, `hasPlaceFor`); `getDecalCount` counts the held
  ones; a spawn into a pool whose places are all held returns `null` and warns once per pool; a
  place whose entity was deleted gets a new entity and a fresh geometry (the old one went with
  it). `DecalSpawn.ts`' patch write is shared (`writeDecalPatch`).
- **The API** (`DecalEntities.ts`, on `aekasha/decals`): `createDecalEntityAsync(props, opts?)`,
  props `target`, `position`, `normal`, `up?`, `rotation?`, `space?` (`'TARGET'`, the default, or
  `'WORLD'`, turned into the target's space at the call), `source`, `size?`, `depth?`, `material?`
  or `pool?`, `color?`, `opacity?`; opts `appId`, `disabled`, `userData`, `debugData`, `world`.
  **D1 changed: `up`**, the target's +y by default (along the normal: the plane's own frame), then
  `rotation`: with `spawnDecal`'s rotation alone a decal on a face toward −z or +x came out upside
  down. It returns `null` on a miss (no place taken); a list's cell is drawn once and kept in the
  component; the size is metres (the target's scale doesn't stretch it). `updateDecalEntity(entityId,
  changes, world?)`: colour and opacity at once; target, placement, source, size, depth and
  rotation by a rebuild (a source resolved at the call; a `WORLD` change's parts left out read from
  the decal's world placement on its old target). Without `pool`, the scene's pool for the material
  (`decals:<material>`, per world, `maxDecals` 1024, its places made lazily, `fifoFade` 0). The
  internal synchronous `createDecalEntity` is the scene spawn's (`objectsCreated` is synchronous).
- **The rebuild** (`decalSyncSystem`, `APP_RENDER_SYNC` at the kernel's new
  `APP_RENDER_SYNC_ORDER.DECAL_SYNC`, −0.55; added to a world with its first placed decal): at most
  8 a frame, round robin. A target's change is its `OBJECT3D._lastVersion` (the batch sync's
  signal), its Object3D or geometry replaced (a LOD level), and for a `BODY_DYNAMIC_VISUAL` mesh its
  world matrix (it moves without a version); a target moved by writing its Object3D directly isn't
  seen (`updateDecalEntity` then). A rebuild that misses hides the decal (`DISABLED`, `isDrawn`
  false) and keeps its place; one that hits again shows it, but a decal the app disabled stays so;
  one that throws is warned once and keeps its patch. No component hooks: the system lets a place
  go when its decal entity was deleted, makes the place a spawn's again when `DECAL` was removed
  (its app id `decalPool/<id>/<place>`, its user data reset), deletes the decal when its target is
  gone, and drops the records of a pool that's gone.
- **The scene JSON** (`DecalSchema.ts`: `DecalEntitySchema`, `AtlasDecalSourceSchema` (its
  `atlas` required: no pool gives one), `decalsSchemaPart`, feature `decals`, last in
  `ENGINE_SCHEMA_PARTS`; on `aekasha/schemas` with `DecalEntityDef`; `SceneData.decals`): each `id`
  once (the entity's app id), a `target` app id, the placement in the target's space, a required
  `material`, `entityOpts` `disabled`, `userData`, `debugData`. The gather
  (`devTools/gather/sceneDecals.ts`, before the materials) appends each decal's material, fails on
  a source atlas or cell pass 1 hasn't, drops `debugData` in production; a scene save entry's
  `decals` merge by id (an entry's decal repeats the schema's required fields, as a text's `font`:
  p398's save source writes them). The runtime: `DecalSceneLoad.ts`, the install's scene hooks (its
  first-download part): `assetsLoaded` loads `DecalSceneSpawn.ts` (a lazy chunk) and the mesh
  surface's code, `objectsCreated` places the decals at once, `entered` awaits those on a surface
  whose code loads later. A decal whose target isn't there, whose app id is taken, that misses or
  that throws is logged naming the scene and skipped. A decal on a streamed cell's mesh isn't
  placed (the decals stay in the base data and are placed at the load).
- **Tests:** `DecalEntities.test.ts` (placement and its space, `up` on every face, held places and
  a full pool, the scene pool, the refusals, the rebuilds' triggers and cap, the lifetimes,
  `updateDecalEntity`), `DecalSceneSpawn.test.ts` (the schema, the spawn and its skips, a surface
  loading later, the hooks), `devTools/gather/sceneDecals.test.ts`; `engineSchemas.test.ts`' field
  list; `DecalPools.test.ts` unchanged.
- **`yarn sbp`:** every budget within; the first download 424.2 kB (budget 425: **0.8 kB left for
  Phase 4**); `decals` 0.6 kB initial (the scene hooks +0.3), 8.6 kB lazy (`DecalSceneSpawn.js`
  3.3 kB). The new chunks are `verify:baselines --update`'s at the PR.
- **`textShowcase`'s Decals station** (x 117, `textShowcaseDecals.ts`; its crate, barrel and
  concrete wall and eight decals the scene JSON's): a leak, formwork marks, a crack and a tinted
  stain on the wall (`depth` 0.2: the default reached the wall's back face), cracks on the crate's
  front and side (upright through `up`), a stain from a list on its top, a leak wrapped round the
  barrel, and a crack placed by code on a box turned ±50° on the step clock (made last, after the
  Screen text station: the probe hash `50e01f81` unchanged). Found there: **a `CUTOUT` decal of a
  hairline cell (the cracks, the leaks) all but vanishes** (its alpha under the 0.5 cut, without
  MSAA and in the far mips), so the cracks and leaks are `BLEND` and the crate's solid stain is the
  `CUTOUT` one; and a crack's light-concrete albedo reads pale on other surfaces (a decal's albedo
  replaces its surface's), so the cracks are darkened by their `color`. `scenes.config.ts`'
  `decals` variant; the scene's 80 runs recorded on WebGPU (Windows Chrome; it had no local
  baselines), no errors.
- **Left for Phase 5:** the Hub snippet (the station's `createDecalEntityAsync` call: its
  `#region` marker comes with the Decals page), `features/decals/CLAUDE.md`'s placed decals
  section (the rules above), the root `CLAUDE.md`'s `decals` mention (the scene JSON field, the
  `DECAL` component) and the readme. A placed decal
  following its target rigidly (its patch in the target's space, the batch's instance matrix: no
  rebuild for a moving target) and persistent placed decals are follow-ups.

### Phase 4: The material decal layer — done

D2's node and schema on Phase 1's hook (`decals()` registers its `decals` layer from its
install): `MaterialDecalLayer.ts`, the `material` part of `FeatureSchemaPart` and its composition
into `MaterialAssetSchema`, `MatProps`' `decals?` (`import type`), the gather's texture closure
reading a material's `decals` (each `ATLAS` source's slot textures) and the manifest naming
`decals` for a scene with such a material; tests (the shader unchanged without decals, as Phase 1's
`buildShader` checks; a decal's uniforms; the UV rect maths; the sockets each type gets, basic's
emissive and normal; the view-space normal); a material with a hazard-stripe decal in the
showcase.

Steps (2026-11-30, with the user): 1. the schema, the types and the gather; 2. the hook's
additions and the node; 3. the showcase.

As built (decisions A-H, with the user; D2 changed where marked):

- **The JSON** (`DecalSchema.ts`' `MaterialDecalSchema`, strict; `MaterialDecalDef`): D2's shape,
  the source an `ATLAS` cell with its `atlas` required and a single `cell` (no list: nothing to draw
  it from), `uv.set` 0-3, at most `MAX_MATERIAL_DECALS` (8). `decalsSchemaPart.material.decals`.
  The runtime types (`MaterialDecal`, `MaterialDecalSource`, `MaterialAtlasDecalSource`,
  `MaterialDecalPlacement`, `DecalTypes.ts`, on `aekasha/decals`; colours also a `ColorJSON`):
  `MatProps.decals?` names them with `import type`.
- **The composition:** `FeatureSchemaPart.material` (and `FeatureSchemaKey`);
  `createMaterialAssetSchema(parts)` (on `aekasha/schemas`) adds a part's fields to both branches
  and the material's save entries, **one schema per parts list** (a `WeakMap`: a scene's inline
  materials and its meshes' were two definitions in `scene.schema.json`); `MaterialAssetSchema` is
  the kernel's alone; the scene and mesh factories build their inline materials from their parts.
  The gather reads `*.material.json` with `EngineMaterialAssetSchema` (zod stripped `decals`
  before); the asset pipeline's own read keeps the kernel's (`type` and `params` only).
- **The gather:** `features/decals/MaterialDecalRefs.ts` (import-free, on
  `devTools/engineImports.test.ts`' list): the types that take decals (a regex: the eight mesh types
  and their node types), the slots a type samples (`albedoAlpha`, and `normalRough` unless basic),
  `getMaterialDecalDependencies`. The texture closure adds them, each atlas, slot and cell checked as
  an atlas cell input is, and fails on decals on a type that takes none; the streaming cut moves a
  cell-only material's slots with it; the manifest reads the parts' `material` fields on the scene's
  materials and its meshes' inline `mat`.
- **The hook (A, B; changed):** `MaterialLayer.loadAsync(value)`, awaited by
  `ensureMaterialDependencies` and by `loadSceneAssetsAsync` (its materials, and with `meshes` its
  inline mesh materials, beside the TSL files); `dependencies(value, props)` (`MaterialLayerProps`,
  public). **`ensureMaterialDependencies` asks `dependencies` after `loadAsync`**, so the decal
  layer's dependencies are its lazy chunk's (the refs out of the first download); before the load
  `getMaterialTextureIds` names none of them. A streaming cell's *inline* mesh material isn't seen
  (its listed ones are): built without its decals, warned, unless something loaded the chunk.
- **The node** (`MaterialDecalLayer.ts`, a lazy chunk, 2.0 kB gzip; `MaterialDecalLayerEntry.ts` the
  install's layer, 0.3 kB): a block per decal; its uniforms `userData.uniforms.decal<i>_<name>`
  (`center`, `size`, `rotation`, `rect` (C: the cell's rect a uniform too), `color`, `opacity`,
  `normalStrength`, `roughness` when set, `emissive` when set; `MaterialDecalUniforms`), each atlas
  slot's texture node there too (`decals_<atlas>.<slot>`: a release looks there for the textures a
  material holds), one per slot and `.sample()`d (H: measured, two decals of one atlas add its two
  bindings). The placement's CPU twin `getMaterialDecalLocalUv` (`@internal`, for p398's picking).
  The cell UV clamped half a texel inside its rect. The sockets: colour always; normal unless basic
  (set 0 through three's `TBNViewMatrix`, the normal map's, built once; another set the same
  derivative frame of its UV); roughness (the cell's or `roughness`, E) and **metalness toward 0 (F,
  added to D2's list)** on standard and physical; emissive when the material has one or a decal
  sets one (D: `null` covers the material's by the decal's opacity). Refused, warned: a terrain
  material (`userData.terrainDefine`), past 8, a cell or slot not loaded (none built: the sockets
  untouched). Measured in the WGSL: the shader byte-identical without decals or with `[]`; the
  placement, trig and cell UV once for both samples.
- **Tests:** `MaterialDecalRefs.test.ts`, `MaterialDecalLayer.test.ts` (13: the placement maths,
  before and after the chunk loads, the shaders, the uniforms, the sockets per type, the bindings,
  the normal frames, a TSL graph, a variant, the refusals), `MaterialLayers.test.ts` (the helper
  moved to `kernel/render/testing/BuildShader.ts`, with an optional geometry; `loadAsync` through
  `ensureMaterialDependencies`, the scene's asset load and a failed load), `FeatureSchemas.test.ts`,
  `sceneDecals.test.ts`, `streamingManifest.test.ts`, `engineSchemas.test.ts` (its field list now
  holds the parts' material fields), `RuntimeTypes.test.ts`.
- **`yarn sbp`:** `HEAD` after step 1 was already at 425.0 kB (the main chunk 0.3 over its 420), so
  Phase 3's 0.8 kB was gone before this phase; with steps 2-3 the initial is 425.7 and
  `assets/index.js` 421.0 kB: the budgets raised 425 → 427 and 420 → 422 KiB (`sbp.config.ts`, at
  least 1 KiB over each). New lazy chunks `MaterialDecalLayer.js` (1.9 kB) and
  `MaterialDependencies.js` (0.8 kB): `verify:baselines --update`'s at the PR.
- **The showcase (G changed: no `hazardStripe` cell exists):** right of the Decals station
  (x 121-124.5, beyond the turning box: a front row hid the station's pieces), the JSON's
  `textShowcaseDecalStamped` crate (a stain and a turned crack, on every face) and
  `textShowcaseDecalPanel` (a thin box: `decalsGround`'s scorch turned over its glow, a tinted leak
  with `normalStrength` 1.5, a glowing stain), and the code's basic sign (`textShowcaseDecals.ts`,
  a `PlaneGeometry`, its material through `ensureMaterialDependencies`); the close view
  `materialDecals` (`TEXT_SHOWCASE_VIEWS`, the scene tab and `?textShowcaseStation=`) and the
  runner's `materialDecals` variant; the station's line `scene decals · createDecalEntityAsync ·
  turning · material decals`. `yarn verify:scenes --only textShowcase` (WebGPU, Windows Chrome): no
  errors, the probe hash `50e01f81` unchanged; the Decals station's snapshot (the line, the new
  pieces at its edge) and the scene tab's drawer shot (the new view's button) differ, the new view
  NEW: recorded with `--update` once reviewed.
- **Left for Phase 5:** the Hub's Decals page with a `material-decals` snippet (the sign's code;
  its `#region` comes with the page), `features/decals/CLAUDE.md`'s material decal layer section
  (the rules above), the handbook, the root `CLAUDE.md` and the readme. **Follow-ups:** a hazard
  stripe decal generator (D2's example cell), p398's editor over the decals' uniforms (moving a
  decal rebuilds nothing), a palette member's decals.

### Phase 5: The Hub and the docs — done

`features/decals/CLAUDE.md` (its `##` sections: projected decals, surfaces and sources, placed
decals, the material decal layer), its map line; the Hub's Decals feature page (`aek:covers`);
`docs/techniques/decals.md`; `src/toolkit/terrain/CLAUDE.md` and the terrain Hub page pointing at
it; the root `CLAUDE.md` (the feature list, nineteen with `text()`), `readme.md`.

Steps (2026-11-30, with the user): 1. the `CLAUDE.md` files; 2. the handbook; 3. the Hub's Decals
page; 4. the other Hub pages and the readme.

As built:

- **`src/_engine/features/decals/CLAUDE.md`**: `## Projected decals`, `## Decal surfaces and
  sources`, `## Placed decals`, `## The material decal layer` (Phases 2-4's rules, each with its
  tests and check). The root `CLAUDE.md`: its map line, "nineteen" (the features folder, the
  Bootstrap list with `decals()`), the data pipeline's scene and material `decals`, the toolkit
  catalogue's `decals/` and the Terrain section. `features/terrain/CLAUDE.md`' pointer;
  `src/toolkit/terrain/CLAUDE.md`'s entry is "Runtime decals on blocks" (the block surface,
  ribbons, the deprecated names, the measured figures; the pool mechanics only in the engine's
  file).
- **The handbook:** `docs/techniques/decals.md` (the three kinds, the `DECAL` maps and your own
  cells, the decal material's parameters, pools, placed and material decals, surfaces and sources,
  the `renderOrder` bands, the pitfalls Phases 3-4 found) takes the general part of
  `terrain-decals.md`, which keeps decal sets, decals on a block's grid, ribbons and trails (a new
  options table) and links it. A material decal's cost: its samples on every pixel of the
  material's meshes (the rect is a step mask, not a branch). `README.md` (four general pages, the
  index rows), `structure-materials.md` (placed and material decals; a structure material is a
  terrain material, so it takes no material decals). Its code is inline: a GitHub page can't
  include `#region`s.
- **The Hub's Decals page** (`hub/pages/features/decals/`, World, order 56, `aek:image`
  `scene:textShowcase` (the user takes better pictures later), icon `layers`: the Hub has no stamp
  icon): `aek:covers` the four sections; the guide's sizes from `{{sbp:…}}`; three `#region`s in
  `textShowcaseDecals.ts` (`decal-entity`, `material-decals`, `material-decals-create`; comments
  only). **`yarn hub:build` failed on the branch before this phase** (6 ambiguous `api:` links: the
  engine's and the deprecated wrappers' `createDecalPool` and `spawnDecal`): the pages link
  `api:DecalPools.createDecalPool`, `api:DecalSpawn.spawnDecal` (and the types
  `DecalPools.CreateDecalPoolOpts`, `DecalPools.DecalPool`, `DecalSpawn.SpawnDecalOpts`). The
  engine JSDoc's five `{@link createDecalPool}` / `{@link spawnDecal}` linked nowhere (TypeDoc
  resolves a link through the file's scope): `DecalPools.ts` and `DecalSpawn.ts` `import type` the
  other's function, each with an `eslint-disable … -- reason` (a type import: no runtime cycle).
- **The other Hub pages:** the terrain guide (install, the decals section's intro, "Runtime decals
  on blocks" on `aekasha/decals` with `registerTerrainDecalSurface()`, Key APIs, Read more), the
  toolkit guide, mesh merging's pools paragraph, rendering's bands, scenes and assets (the scene's
  and a material's `decals`: the lists, the texture closure, the manifest, the asset table), the
  Documentation landing page (the `aekasha/decals` row, the factories) and architecture page,
  "nineteen" on the quick start and smallest build pages. `readme.md`: a Decals engine feature,
  the toolkit's terrain decals, the project tree, the guides line.
- **Verified:** `yarn hub:build --no-embed` (with the API) passes, no decal warning (its 17 are
  older: terrain and physics `{@link}`s, `fogShowcase`'s image, the search index at 782 KiB
  gzipped against 450); `tsc`, the changed files' lint, `yarn test` (547 files).

### Phase 6: Versions and done — done

On the `p396-decals` branch (the epic's Branches and PRs): engine minor, toolkit minor (the
deprecations), app minor. `CHANGELOG.md`; mark the plan done.

Steps (2026-11-30, with the user): 1. the Verification's checks; 2. the `CHANGELOG.md` entry;
3. the plan marked done.

As built:

- **No version bumped yet** (as p391 on `p390-text`): `p396-decals` merges once, after p398, so
  `package.json` stays at engine 6.32.0, toolkit 3.9.0, app 1.39.0 and the three minors are the
  epic's Before the PR for this branch. The `CHANGELOG.md` entry is the branch's
  (`## 2026-11-30 — p396-decals (p396 Phases 1-6)`), its part headings unnumbered
  (`### Engine (a minor, numbered at the p396-decals merge)`): p397 and p398 add to it and their
  plans to its heading. `yarn checkVersions` (the base check) passes; `--against main` fails until
  the bumps.
- **Verified:** `yarn test` (547 files, 5,418 tests); `yarn sbp --profile all`, every budget within
  in the three profiles, the first download 425.7 kB (budget 427), `decals` 0.8 kB initial and
  10.6 kB lazy, the `banner` and `uiKit` embeds without any of it; `yarn verify:baselines --no-build`,
  139 changes, all this plan's (the six new chunks, `assets/index.js` +2.1 kB, `textShowcase.js`
  +0.6 kB, `terrainShowcase.js` −2.9 kB; the new entry's 41 exports, the moves out of
  `toolkit/terrain/decals/`, the deprecated names still on `aekasha/toolkit/terrain`), every export
  documented, no debug code in the build or either embed: recorded with `--update` at the PR.
- **Follow-ups** (to `p990_follow-ups-from-done-plans.md` when the epic's plans are removed): a
  hazard stripe decal generator (D2's example cell); a palette member's material decals; a placed
  decal following its target rigidly (its patch in the target's space, no rebuild for a moving
  target); persistent placed decals. The editor over the decals' uniforms is p398's.

## Verification

`yarn test`; the terrain scenes' baselines unchanged; the decals bench within noise; `yarn sbp`
(the feature's group; a build without decals carries none of it); `yarn verify:baselines` (the API
baseline: the new entry, the deprecated names still there).

## Non-goals

Deferred / screen-space decals (a G-buffer the renderer doesn't have), decals on skinned meshes
(their patch would need skinning), decals on terrain materials through the layer, palette members.
