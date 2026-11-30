## Installing it

List [`decals()`](api:decals), from `aekasha/decals`, in `InitEngine`'s `features` after
[`merging()`](api:merging) (a pool is a merge group; see
[How the app starts](hub:examples/quick-start#how-the-app-starts)). Without it,
[`createDecalPool`](api:DecalPools.createDecalPool) and
[`createDecalEntityAsync`](api:createDecalEntityAsync) throw, naming the feature, a material's
`decals` do nothing, and a scene with placed decals or a material with decals fails the boot (see
[the feature manifest](hub:features/scenes-and-assets#the-feature-manifest)). The projected decals
draw in the toolkit's decal materials, which want [`surfaceConditions()`](api:surfaceConditions)
for their wet response.

The feature's part of the first download is {{sbp:app.group:_engine/features/decals}}: its flag,
its scene hooks and the material layer's registration. The rest loads when it's used: the spawns
({{sbp:app.chunk:assets/DecalSpawn.js}}), the mesh projection (three's `DecalGeometry`,
{{sbp:app.chunk:assets/DecalGeometry.js}}), placed decals
({{sbp:app.chunk:assets/DecalEntities.js}}, and {{sbp:app.chunk:assets/DecalSceneSpawn.js}} for a
scene's) and the material decals' graph ({{sbp:app.chunk:assets/MaterialDecalLayer.js}}).

## Three kinds

| Kind                                            | For                                                                 | Costs                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| A pool's decal (`spawnDecal`)                   | Many short-lived decals: prints, impacts, hit marks                 | One render object a pool; 2 fetches where a decal lies                     |
| A placed decal (`createDecalEntityAsync`, JSON) | One object's own mark, kept on it as it moves                       | A place in its pool; its patch rebuilt when its target moves               |
| A material decal (a material's `decals`)        | Every mesh of one material: a stamp on every crate, wear on a panel | 2 fetches a decal on every pixel of the material's meshes; no draw, no CPU |

The first two are **projected**: a mesh of their own, the target's surface clipped to the decal's
box, drawn after it in a decal material. The third is a part of its material's shader.

## Stamping decals: pools

A pool ([`createDecalPool`](api:DecalPools.createDecalPool)) is a
[`BATCHED` merge group](hub:features/mesh-merging#pools-decals-and-other-short-lived-members) of
one material, up to `maxDecals` decals (128) drawn as **one render object**:

```ts
import { createDecalPool, spawnDecalAsync } from 'aekasha/decals';

// In a scene's code, after its load: the scene JSON lists the material
const hits = createDecalPool({
  id: 'hits',
  material: 'decalsStructure_cutout',
  atlas: 'decalsStructure',
  maxDecals: 64,
});

// Where a shot hit a mesh: the entity, the point and the face's normal in world space
await spawnDecalAsync(hits, {
  target: hitEntityId,
  position: hitPoint,
  normal: hitNormal,
  source: { kind: 'ATLAS', cell: ['crack01', 'crack02', 'stain01'] },
  size: 0.3,
  lifetimeSec: 20,
  fadeSec: 3,
});
```

- [`spawnDecal`](api:DecalSpawn.spawnDecal) is synchronous and **allocates nothing**: the patch is
  written into its place's own arrays and the batch's slot rewritten in place, so a pool stamping
  60 decals a second for ten minutes keeps the same buffers. It returns the decal's entity, or
  `null` when the decal misses its target. On a mesh, the projection is three's `DecalGeometry`,
  loaded with the first mesh decal: `spawnDecal` throws until it's there, and
  [`spawnDecalAsync`](api:spawnDecalAsync) loads it first.
- **The target** is any plain mesh (an instanced, batched or skinned one throws), with the
  surface's `normal` at the point; `depth` is how far the projection reaches along it, half each
  side (default the decal's larger side): keep it under a thin wall's thickness, or its back face
  gets the decal too.
- **The source** is a cell of the pool's `atlas`, or `{ kind: 'ATLAS', atlas, cell }` of another
  the material samples. A list of cells, and a missing `rotation`, are drawn from the pool's named
  random stream (`decals`), so a replayed scene stamps the same decals.
- **Lifetimes and the FIFO:** a decal with `lifetimeSec` fades over its last `fadeSec` (1 s) and
  frees its place. A full pool takes its oldest decal's place, its oldest `fifoFade` (an eighth)
  fading out by their place in line, so the decal it recycles is already gone. The fades are each
  member's colour in the batch, written only when they change.
- **It belongs to its scene:** the scene's exit deletes its decals and its group;
  [`dispose()`](api:DecalPools.DecalPool) does it sooner.
- Measured on a terrain block's walk (`terrainBlockTest`): 128 footprints and 64 track segments in
  two pools were 2 render objects against 192 separate meshes, and the CPU frame about 1 ms lower
  on WebGPU and WebGL2 (the figures: the handbook's
  [Decals](repo:docs/techniques/decals.md#performance)).

## Placed decals

A placed decal stays on its target: an entity whose placement is kept in the target's space, its
patch rebuilt when the target moves, turns or changes its LOD level. The showcase's crack on a
turning box:

<<< src/app/scenes/textShowcase/textShowcaseDecals.ts#decal-entity

- [`createDecalEntityAsync`](api:createDecalEntityAsync) places it in the target's own space
  (`space: 'TARGET'`); `space: 'WORLD'` takes a raycast's point and normal and turns them into the
  target's at the call. `up` (the target's +y by default) puts the cell's top along it on its
  plane, then `rotation` turns it, so a decal on any face of a box comes out upright. `size` is
  metres, whatever the target's scale. It resolves `null` when the decal misses.
- **Its pool:** `pool`, or without one the scene's pool for its `material` (made on first use,
  1024 places). A placed decal holds its place: no lifetime, never recycled by a spawn.
- [`updateDecalEntity`](api:updateDecalEntity) changes its colour and opacity at once, and its
  target, placement, source, size or depth by a rebuild. Deleting the decal entity gives its place
  back; deleting its target deletes the decal.
- **The rebuild** runs in `APP_RENDER_SYNC`, before culling, for the decals whose target moved
  (its ECS transform, a dynamic body's pose, a new Object3D or geometry): at most 8 a frame, the
  rest waiting their turn. A rebuild that misses hides the decal until one hits again. A target
  moved by writing its Object3D directly isn't seen: call `updateDecalEntity` with its placement.

### In a scene JSON

A scene's `decals` are placed by its load right after its JSON lights and meshes, so the target is
a JSON mesh (by its app id) or an entity the scene's code made before:

```json
"decals": [
  {
    "id": "wallLeak",
    "target": "yardWall",
    "position": { "x": -1.3, "y": 0.25, "z": 0.125 },
    "normal": { "x": 0, "y": 0, "z": 1 },
    "source": { "kind": "ATLAS", "atlas": "decalsStructure", "cell": "leak01" },
    "size": 1.5,
    "depth": 0.2,
    "material": "decalsStructure_blend"
  }
]
```

The placement is in the target's space and the `material` is required: the gather adds it to the
scene, and fails on an atlas or cell it doesn't know. `id` is the decal entity's app id, and a
scene save entry's `decals` merge by it. A decal whose target isn't there, whose id is taken or
that misses is logged naming the scene and skipped. Its type is
[`DecalEntityDef`](api:DecalEntityDef).

## Material decals

A material's `decals`, at most 8, are placed in its meshes' UV space and composed into its
sockets, each over the ones before. In a material JSON:

```json
{
  "id": "stampedCrate",
  "type": "STANDARD",
  "params": { "color": "#8a6a45", "roughness": 0.85 },
  "decals": [
    {
      "source": { "kind": "ATLAS", "atlas": "decalsStructure", "cell": "stain02" },
      "uv": { "center": [0.5, 0.45], "size": [0.8, 0.8] },
      "color": "#6b5238"
    },
    {
      "source": { "kind": "ATLAS", "atlas": "decalsStructure", "cell": "crack01" },
      "uv": { "center": [0.28, 0.74], "size": [0.42, 0.42], "rotation": 0.7 },
      "color": "#3a332c"
    }
  ]
}
```

The gather adds each decal's atlas slots to the scenes listing the material. From code, the same
props ([`MatProps`](api:MatProps)' `decals`, each a [`MaterialDecal`](api:MaterialDecal)), loaded
with [`ensureMaterialDependencies`](api:ensureMaterialDependencies) before the material is
created: it loads the decals' code and their atlas slots. The showcase's unlit sign:

<<< src/app/scenes/textShowcase/textShowcaseDecals.ts#material-decals

<<< src/app/scenes/textShowcase/textShowcaseDecals.ts#material-decals-create

- **Which materials:** the plain mesh types (`BASIC`, `LAMBERT`, `PHONG`, `STANDARD`, `PHYSICAL`,
  `TOON`, `MATCAP`, `NORMAL`), built as their node class (the shader three's renderer would make
  of them anyway), and node materials: a TSL file's `setup` graph, whose sockets the decals go
  over. Not terrain materials (refused, warned: a pool or a decal set is their route) or the
  merge material's palette members. The gather fails on decals on any other type.
- **What a decal changes:** the colour always (its albedo × `color`, by its opacity × `opacity`);
  the normal unless the material is `BASIC` (× `normalStrength`, in the mesh's tangent frame); the
  roughness on `STANDARD` and `PHYSICAL` (the cell's, or the decal's `roughness`) with the
  metalness toward 0; the emissive only when the material has one or the decal sets `emissive`
  (`null`, the default, covers the material's glow by its opacity).
- **Moving a decal rebuilds nothing:** each decal's placement and values are uniforms, at
  `material.userData.uniforms.decal<i>_center`, `_size`, `_rotation`, `_color`, `_opacity` and
  the rest. Adding or removing a decal or changing its cell is another material. A variant keeps
  its base's decals.
- **It lies in the UV space:** a mirrored or overlapping UV island shows it twice, and a box's
  every face, each the whole UV square, shows it on each face (the showcase's stamped crate). Use
  another UV set (`uv.set`) laid out for it, or a placed decal.
- **What changes it:** three multiplies vertex and instance colours in after the material's
  colour, the decal's included; code that sets a socket (`colorNode`, …) after the material's
  creation replaces the decals' (set it in the TSL `setup` instead).
- **Without decals nothing changes:** a material without `decals` (or with `[]`) builds the same
  shader, byte for byte, as without the feature. The decals' graph is a chunk that loads with the
  first material that has decals.

The layer is the kernel's [`registerMaterialLayer`](api:registerMaterialLayer), which a feature
calls from its install for a material JSON key of its own.

## Surfaces and sources

- **A surface** is how a projected decal's patch is made on what it's spawned onto. The engine's
  is any plain mesh, clipped by three's `DecalGeometry`. A surface that knows itself better
  registers a provider, [`registerDecalSurfaceProvider`](api:registerDecalSurfaceProvider)
  (`{ id, matches, writePatch, isLoaded?, loadAsync? }`), asked newest first before the mesh's:
  the toolkit's [`registerTerrainDecalSurface()`](api:registerTerrainDecalSurface) makes a decal on
  a terrain block follow the block's own grid exactly. Register one from the code that spawns the
  first decal on it, or a feature's install, never at a module's load.
- **A source** is what a decal shows: `ATLAS`, a cell of a `DECAL` atlas, is built in.
  [`registerDecalSource`](api:registerDecalSource) adds a kind, whose type goes into
  [`DecalSourceMap`](api:DecalSourceMap) (`declare module 'aekasha/decals'`), so a spawn's
  `source` takes it. A kind resolves a source to its UV rect and default size
  ([`DecalSourceLook`](api:DecalSourceLook)), which every surface maps the decal into.
- **A patch of your own:** [`spawnDecalPatch`](api:spawnDecalPatch) draws one your code writes
  into the place's arrays (the toolkit's tyre ribbons), and
  [`resolveDecalSource`](api:resolveDecalSource) gives a source's look.

## The atlases and the decal material

A decal atlas is a [texture atlas](hub:features/asset-optimization) in the `DECAL` packing:
`albedoAlpha` (the albedo and the opacity) and `normalRough` (the normal's XY, the roughness and a
puddle mask). The toolkit ships two, `decalsGround` (tracks, cracks, stains, scorch marks,
footprints) and `decalsStructure` (leaks, formwork marks, cracks, stains), from ambientCG scans
and cells baked by its nine decal generators
([Terrain](hub:features/terrain#decal-atlases-and-the-material)).

Projected decals draw in a decal material: the toolkit's `decalsGround_blend`,
`decalsGround_cutout`, `decalsStructure_blend` and `decalsStructure_cutout`
([`setupDecalMaterial`](api:setupDecalMaterial)), which sample the patch's atlas-space UVs, fade
its edges by its second UV set and get wet with the ground. `BLEND` is soft and sorted, `CUTOUT`
opaque and cheaper; **a hairline cell all but vanishes as `CUTOUT`** (a crack's thin lines fall
under its cut), so draw cracks and leaks as `BLEND`. **A decal's albedo replaces its surface's**,
so tint it to the surface with its `color`: the showcase darkens its cracks to read on the crates.

## What decals cost

- **A projected decal:** its 2 fetches where it lies, on top of its surface's, and its share of
  its pool's one render object (one multi-draw on WebGL2, a draw per decal on WebGPU, where three
  merges only instances of one geometry). `BLEND` decals piled in one spot are overdraw; `CUTOUT`
  ones aren't blended.
- **A material decal:** 2 fetches (1 on `BASIC`) on **every pixel** of every mesh drawn with its
  material, inside its rect or not: the rect is a mask, not a branch. A material with 4 decals
  pays 8 fetches more everywhere. Each atlas the decals use binds its slots once.
- **A placed decal's rebuild:** a mesh projection's cost (every triangle of the target clipped),
  at most 8 a frame; a decal on a static target costs nothing after it's placed.

The handbook's [Decals](repo:docs/techniques/decals.md#performance) has the measured figures.

## Scene changes

A pool belongs to the scene it was made in: the scene's exit deletes its decals and its merge
group, and the pool reports itself disposed. A placed decal is its scene's entity, and a scene's
JSON decals are placed again by every load of it. A material's decals are the material's.

## Debugging

The feature has no debug tab of its own. Its decals are mesh entities in a merge group, so the
debugger's Merging tab shows each pool as a batched group (its members, and drawn unmerged for an
A/B). The showcase's Decals station is the feature's check, with the scene runner's `decals` and
`materialDecals` variants.

## Key APIs

- [`decals`](api:decals): the feature.
- Pools: [`createDecalPool`](api:DecalPools.createDecalPool) with
  [`CreateDecalPoolOpts`](api:DecalPools.CreateDecalPoolOpts) and
  [`DecalPool`](api:DecalPools.DecalPool); [`spawnDecal`](api:DecalSpawn.spawnDecal) and
  [`spawnDecalAsync`](api:spawnDecalAsync) with [`SpawnDecalOpts`](api:DecalSpawn.SpawnDecalOpts)
  and [`DecalSpawnLife`](api:DecalSpawnLife).
- Placed decals: [`createDecalEntityAsync`](api:createDecalEntityAsync) with
  [`CreateDecalEntityProps`](api:CreateDecalEntityProps),
  [`CreateDecalEntityOpts`](api:CreateDecalEntityOpts) and [`DecalSpace`](api:DecalSpace);
  [`updateDecalEntity`](api:updateDecalEntity) with
  [`UpdateDecalEntityProps`](api:UpdateDecalEntityProps); the `DECAL` component's
  [`DecalData`](api:DecalData); a scene's decals are [`DecalEntityDef`](api:DecalEntityDef)s.
- Material decals: [`MaterialDecal`](api:MaterialDecal),
  [`MaterialDecalSource`](api:MaterialDecalSource) and
  [`MaterialDecalPlacement`](api:MaterialDecalPlacement); a JSON's are
  [`MaterialDecalDef`](api:MaterialDecalDef)s; the kernel's
  [`registerMaterialLayer`](api:registerMaterialLayer) and
  [`ensureMaterialDependencies`](api:ensureMaterialDependencies).
- Sources: [`DecalSource`](api:DecalSource), [`AtlasDecalSource`](api:AtlasDecalSource),
  [`registerDecalSource`](api:registerDecalSource) with [`DecalSourceKind`](api:DecalSourceKind),
  [`DecalSourceMap`](api:DecalSourceMap) and [`DecalSourceLook`](api:DecalSourceLook);
  [`resolveDecalSource`](api:resolveDecalSource).
- Surfaces: [`registerDecalSurfaceProvider`](api:registerDecalSurfaceProvider) and
  [`unregisterDecalSurfaceProvider`](api:unregisterDecalSurfaceProvider) with
  [`DecalSurfaceProvider`](api:DecalSurfaceProvider),
  [`DecalSurfaceSpec`](api:DecalSurfaceSpec) and [`DecalPatchTarget`](api:DecalPatchTarget);
  [`spawnDecalPatch`](api:spawnDecalPatch) with
  [`SpawnDecalPatchOpts`](api:SpawnDecalPatchOpts); the patch helpers
  [`getDecalFrame`](api:getDecalFrame), [`createDecalPatchArrays`](api:createDecalPatchArrays) and
  [`getDecalPatchMaxIndices`](api:getDecalPatchMaxIndices).
- On terrain blocks: [`registerTerrainDecalSurface`](api:registerTerrainDecalSurface),
  [`spawnRibbonDecal`](api:spawnRibbonDecal) and [`createDecalTrail`](api:createDecalTrail)
  (`aekasha/toolkit/terrain`), [`getTerrainBlockOfEntity`](api:getTerrainBlockOfEntity)
  (`aekasha/terrain`).

## Read more

- The handbook: [Decals](repo:docs/techniques/decals.md): which kind to use, the atlases' maps and
  your own cells, every parameter, the variations and the checklist; decals on terrain blocks:
  [Terrain decals](repo:docs/techniques/terrain-decals.md).
- The API reference: [`aekasha/decals`](hub:documentation/aekasha/decals).

::: claude-md
:::
