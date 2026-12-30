Unique detail on the ground: tyre tracks, cracks, stains, footprints, scorch marks, wet patches. Decals break up tiling more cheaply than any shader technique, because they cost only where they lie. On terrain they come three ways: **decal sets** made in Blender and spawned with their terrain block, **decals on a block's own grid** stamped during play (footprints, impacts), and **ribbons and trails** (tyre tracks behind a vehicle).

The decals themselves are [Decals](hub:techniques/decals): the `decals()` feature's pools and placed decals, the decal atlases and their maps, your own cells, the decal material and its parameters, and decals on any mesh or in a material. This page is what terrain adds.

Checked with **Blender 5.3** (its glTF exporter, the Array modifier's UV offset).

## What it is

```text
 DECAL atlas (decalsGround: tracks, cracks, stains, scorch, footprints, …; Decals: Maps)
        │
        ▼
 decal material (decalsGround_blend / _cutout): atlas-space uv, uv1 edge fade, wet with the ground
        │
        ▼
 the meshes on a block, three ways
   decal set (*.decalSet.json)  Blender planes conformed to a block, one GLB, spawned
                                with the block (its "decals") or by spawnDecalSet
   a pool's decal on a block    spawnDecal (aekasha/decals) on the block's mesh, once
                                registerTerrainDecalSurface() is called: a patch of the
                                block's own grid
   ribbons and trails           spawnRibbonDecal / createDecalTrail (aekasha/toolkit/terrain):
                                strips along a path, sampled on the block, into a pool
```

A decal is a small mesh lying on the surface, UV'd into a cell of a decal atlas and drawn in a decal material over the ground, after it (`renderOrder` 10). Why meshes and not screen-space decals, and the `BLEND` and `CUTOUT` modes: [Decals](hub:techniques/decals#what-it-is).

## Best for

|                      | Good fit                                                                                                                                                                                                                                 | Poor fit                                                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Art style            | Any: photoreal from scanned decals (ambientCG), stylized from the generators or hand-painted atlases                                                                                                                                     | –                                                                                                                                         |
| Game type and camera | **Every camera.** First and third person gain most (close-up, unique detail: prints, cracks, the tracks a player leaves). Top-down and RTS: roads, scorch marks and tracks, very visible from above. Racing: skid marks and tyre ribbons | Thousands of overlapping `BLEND` decals in one spot (overdraw): use `CUTOUT`, or paint them into a colour map ([Variations](#variations)) |
| World size           | Any: a decal set belongs to its block and goes with it; a pool holds a fixed number of decals and recycles the oldest                                                                                                                    | Detail that covers the whole ground evenly: that's the terrain material's job (a layer, the macro), not a decal per square metre          |

## Performance

- **Fetches per pixel:** the decal material's 2, where a decal lies, plus its wet effects ([Decals](hub:techniques/decals#performance)), on top of the ground's own fetches.
- **Draw calls:** a decal set draws a mesh per decal (a node of its GLB) unless the nodes are merged: `CUTOUT` decals into a `BAKED` merge group (one draw per material per group), `BLEND` ones into a `BATCHED` group (one render object). A pool, its ribbons and trails included, is one `BATCHED` group: **one render object for every decal**.
- **Measured** on a block (`terrainBlockTest`'s decal walk and `devTools/bench/terrainBlockTestDecals.ts`): 128 footprints and 64 track segments are 2 render objects against 192, the CPU frame about 1 ms lower on both backends; the figures are [Decals](hub:techniques/decals#performance)'s.
- **The spawn's cost on a block:** `spawnDecal` on a block reads the block's grid once (its first decal on that block), then writes a patch of the cells under the decal: O(the decal's cells), never the block's, and no allocation. A ribbon samples the block at each of its rows.
- **Measured GPU time** in the gallery's Decals stage: a quad per cell of both atlases on a block and a wall, `BLEND` 0.16 ms and `CUTOUT` 0.14 with the ground they lie on ([Decals](hub:techniques/decals#performance)). A decal costs its 2 fetches where it lies, so a decal set's GPU time follows its covered area, not its count; the count is draws (merge them, above).

## Maps

The `DECAL` packing, the toolkit's atlases (`decalsGround` for the ground, `decalsStructure` for walls) and your own decals from scans, the decal generators or Blender bakes: [Decals](hub:techniques/decals#maps). What matters most on the ground:

- **The puddle mask** (`normalRough`'s A): where water collects first, 1 in a rut or a print's heel. The decal material treats it as a relief under the puddles of the [wet response](hub:techniques/wet-dry-surfaces), so in a shower the ruts and prints fill long before the ground has puddles of its own. Imported decals take it from the inverted height; generated ones give it themselves.
- **Strips:** a cell with `tileAlong: 'U'` (`tireTracks`, a 1024 × 256 strip, 1.8 × 0.45 m a tile) repeats along a strip's length: the add-on's strip decals and the ribbons tile it.

## Blender, step by step

The template `terrain_decals.blend` has all of this built: a block of low hills, its decal set, two tyre tracks along a curve and a quad of nine cells. Start from it, or with the add-on (sidebar → **Ækasha** → _Decal Sets_):

1. **The block:** shaped as any block ([Terrain blocks from Blender](hub:techniques/terrain-blocks-blender)), then select it: _Add Decal Set_. A decal set is a collection (`<blockId>_decals`): every decal in it goes into one GLB in the block's space. Its _Atlas_ (`decalsGround`) gives the cells, its _Material_ the decal material the export's stub names (`decalsGround_blend`, or `decalsGround_cutout` for hard-edged decals).
2. **A quad decal:** put the 3D cursor where it goes, _Add Decal_, pick a cell (a search). It comes at the cell's `physicalSize` with two UV maps: `UVMap`, the cell in the atlas (the exporter's `TEXCOORD_0`), and `DecalUV`, 0..1 over the whole decal (`TEXCOORD_1`, the engine's `uv1`: the material's edge fade reads it, and **without it the decal draws nothing**). Turn and move it freely (rotation Z, location X/Y); scale it in X/Y only (the cell stretches).
3. **A strip decal** (a cell with `tileAlong: 'U'`, `tireTracks`): _Add Decal_ makes it a strip along its own path (`<name>_path`, a Bézier curve): edit the path in Edit mode and the strip follows. A second wheel: duplicate the strip (_Shift D_), give its Array and Curve the first's path, and move its mesh aside in Edit mode (_G Y_).
4. **The modifiers,** in this order (made for you): _Array_ (a strip: its tile repeated, _Fit Curve_ to the path's length), the group **AEK Decal** (Geometry Nodes: subdivides by its _Level_, then writes `DecalUV` from the bounds; after the Array, whose UV offset would move every UV map), _Curve_ (a strip, along the path's X), _Shrinkwrap_ (Target the block, _Project_ along Z both ways, _Above Surface_, Offset **0.015 m**). Nothing to apply: the export takes each decal as its modifiers make it.
5. **Conforming:** between its vertices a decal face is flat, while the block folds along its own triangles. _Add Decal_ sets the Level to a face of at most half the block's grid spacing, which kept tracks on 0.25 m bumps 0.7-32 mm over the ground; at the grid spacing they cut 6 mm in. Floating or cutting in on steep or bumpy ground: raise the Level. Keep the offset at 1-2 cm: the engine's polygon offset does the rest.
6. **The UV check:** with the material preview (**AEK Decal Preview**, a dark stain faded by `DecalUV`, a stand-in: Blender can't read the atlas's KTX2 outputs) every decal shows a soft edge; one with a hard edge has lost its `DecalUV`. The real look is the engine's: the gallery's Decals row shows every cell.
7. **Merging** (optional): a decal's custom prop `merge` (_Object Properties → Custom Properties_) puts it in a merge group: `CUTOUT` decals in a `BAKED` group, `BLEND` ones in a `BATCHED` group.

## Export

**Export Decal Set** (the add-on) writes into the block's _Folder_ (or the set's own):

- `<setId>.glb`: each decal baked as its modifiers make it (its UV maps checked in order), placed from the block's centre, with its custom props; then read back (a node per decal, `TEXCOORD_0` in its cell, `TEXCOORD_1` 0..1).
- Only where no such file is: `<setId>.importedAsset.json` (the default mesh encode: meshopt, quantized; positions within 2 mm on a 35 m strip, well inside the 1.5 cm offset; UVs within a quarter texel at 2K) and `<setId>.decalSet.json` (the set's material, render order 10).

**For a manual export** (_File → Export → glTF 2.0_, the decals selected, the block at the world origin): the [block's locked settings](hub:techniques/terrain-blocks-blender#export) with **Apply Modifiers ✓**, **UVs ✓** (both maps, `UVMap` first: the exporter writes them in order and flips V), Normals ✓, Vertex Color **None**, Attributes ✗, no materials, no compression.

## Import into Ækasha

### A decal set

1. **The files** beside the block's (its folder): the GLB, its `*.importedAsset.json` and the set:

   ```json
   {
     "$schema": "../../../../../.schemas/decalSet.schema.json",
     "importedAsset": "valley_decals",
     "material": "decalsGround_blend"
   }
   ```

2. `yarn assets --only valley_decals`.
3. **With its block:** `"decals": ["valley_decals"]` in the block's `*.terrainBlock.json`. The gather adds the set, its import and its material to every scene listing the block; `spawnTerrainBlock` spawns the set last, at the block's place (`block.decalIds`), and the block's `dispose()` deletes it.
4. **On its own** (a set of the scene's: a yard's stains, a structure's leaks): list it in the scene's `"decalSets"` and spawn it in the scene's code:

   ```ts
   import { spawnDecalSet } from 'aekasha/terrain';

   export const scene = async () => {
     const stains = await spawnDecalSet('yardStains', {
       transform: { position: { x: 12, y: 0, z: -4 } },
     });
     if (!stains) return; // the scene was left while it spawned
   };
   ```

A node with physics custom props or GPU instances isn't a decal: the spawn skips it with a warning; one without `uv1` is warned of. `terrain()` is in `features` (the template lists it).

### Runtime decals on blocks

The pools are the `decals()` feature's ([Decals](hub:techniques/decals#a-pool)): made in the scene's code after its load, the scene's for its lifetime, their material listed in the scene JSON; `merging()`, `decals()` and `terrain()` are in `features`. On a block, a decal follows the block's own grid once the block's surface is registered: call `registerTerrainDecalSurface()` in the scene's code before the first decal on a block (not from the app's install: its code would join the first download).

```ts
import { createDecalPool, spawnDecal } from 'aekasha/decals';
import { spawnTerrainBlock } from 'aekasha/terrain';
import { createDecalTrail, registerTerrainDecalSurface } from 'aekasha/toolkit/terrain';

export const scene = async () => {
  const block = await spawnTerrainBlock('meadow');
  if (!block) return;
  registerTerrainDecalSurface();
  const prints = createDecalPool({
    id: 'prints',
    material: 'decalsGround_blend',
    atlas: 'decalsGround',
  });
  const tracks = createDecalPool({
    id: 'tracks',
    material: 'decalsGround_blend',
    atlas: 'decalsGround',
    maxDecals: 64,
  });

  // A step's print, left or right of the walker, gone after 20 s (the block gives the height)
  spawnDecal(prints, {
    target: block.meshEntityId,
    position: { x: foot.x, y: 0, z: foot.z },
    rotation: heading,
    source: { kind: 'ATLAS', cell: 'footprintBoot' },
    lifetimeSec: 20,
    fadeSec: 4,
  });

  // A wheel's track, darkened for this ground: a segment stamped every 2 m of path
  const wheel = createDecalTrail(tracks, {
    target: block,
    cell: 'tireTracks',
    color: '#666666',
    lifetimeSec: 30,
    fadeSec: 5,
  });
  // …then each frame (an APP_LOGIC system): wheel.addPoint(wheelPos.x, wheelPos.z);
};
```

- **`spawnDecal` on a block** (its `target` the block's `meshEntityId`): a patch of the block's own grid under the decal (its triangles the block's, so it follows the ground exactly at any spacing), lifted 5 mm, its UVs projected along `normal` (default the block's at the centre), its `position.y` the block's. Returns the decal's entity, or `null` when its centre is off the block. A decal is cut at the block's edge: stamp one on each block for a decal across two. A cell list and a missing `rotation` are drawn from the pool's random stream, so a replayed scene stamps the same decals.
- **`spawnRibbonDecal`** (`target` the block, `points`, `width`, `cell`): a strip along a path, the cell repeating every `tileLength` (default its `physicalSize`), its ends faded over `endFadeMeters` (0.5 m). **`createDecalTrail`** stamps one every `segmentLength` (2 m) of a moving point's path, each joined to the last: the track lags the point by up to a segment; `end()` stamps the rest. A point off the block ends the track.
- **Wet footprints:** a footprint cell's puddle mask fills in the rain (the print's heel and ball first, the lugs last), with `surfaceConditions()` installed: in a shower from dry the boot print's water climbed from 2 % of it at a puddle level of 0.06 to 41 % at 0.81, while the mud around it had no puddles below 0.48. `footprintSnowBoot` has no mask: a print in snow. Tyre ruts fill the same way.
- **The old names:** `createDecalPool`, `spawnDecal` (with `cell` and a block handle as `target`) and `spawnMeshDecalAsync` on `aekasha/toolkit/terrain` still work, deprecated wrappers over `aekasha/decals` until toolkit 4.0.0 (they register the block surface themselves).

Decals on a block's props, walls and other meshes, placed decals that stay on a moving object, and material decals: [Decals](hub:techniques/decals#import-into-kasha). The draw order bands (terrain 0, decals 10, other transparents 20 and up): [Decals](hub:techniques/decals#a-mesh-json-s-renderorder).

## Set-up and parameters

`*.decalSet.json` (the `terrain()` feature's asset, `.schemas/decalSet.schema.json`):

| Field           | What it is                                   | Default       |
| --------------- | -------------------------------------------- | ------------- |
| `id`            | The set's id                                 | The file name |
| `importedAsset` | The import whose meshes are the decals       | –             |
| `material`      | The decal material                           | –             |
| `renderOrder`   | The meshes' draw order within a pass         | 10            |
| `receiveShadow` | The meshes receive shadows (they never cast) | true          |

`spawnRibbonDecal` and `createDecalTrail` (`aekasha/toolkit/terrain`):

| Option                                       | What it is                                                                               | Default                                      |
| -------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------- |
| `target`                                     | The block it lies on (`spawnTerrainBlock`'s result)                                      | –                                            |
| `cell`                                       | A cell of the pool's atlas, or a list to draw one from                                   | –                                            |
| `points` (a ribbon)                          | The path in world space (x, z), on the block: it's cut at its first point off it         | –                                            |
| `width`, `tileLength`                        | Metres across; metres of path one tile covers                                            | The cell's `physicalSize`                    |
| `along` (a ribbon)                           | Metres into a tile where it starts: a ribbon going on from another                       | 0                                            |
| `fadeStart`, `fadeEnd` (a ribbon)            | Whether each end fades over `endFadeMeters`                                              | true, true                                   |
| `endFadeMeters`, `lift`                      | Metres a faded end fades over; metres it's lifted along the block's normal               | 0.5, 0.015                                   |
| `segmentLength`, `minSpacing` (a trail)      | Metres of path a segment holds before it's stamped; metres a point must be from the last | 2, 0.1                                       |
| `color`, `opacity`, `lifetimeSec`, `fadeSec` | The look and life, as a spawn's                                                          | White, 1, none (until its place is taken), 1 |

The pool's options, a spawn's and the decal material's settings: [Decals](hub:techniques/decals#set-up-and-parameters).

## Variations

- **Painting static decals into a colour map:** a decal that never changes can be painted into the block's colour map ([Colour map + detail](hub:techniques/terrain-colormap-detail)) instead: zero runtime cost, no draw, no overdraw, but no lighting response of its own (no normal, roughness or puddle mask) and the colour map's resolution (2K over 64 m is 3 cm a texel). No tool does it: stamp the decal's image into the colour map in Blender's Texture Paint (a stencil brush) or an image editor. For distant, flat detail: road paint seen from an RTS camera, a scorch on a far hillside.
- **A tint for the ground:** a decal's albedo replaces the ground's, so tint it to the ground it lies on ([Decals](hub:techniques/decals#variations)): a spawn's `color` for runtime decals, a material JSON of your own with `"tint"` for a decal set. `terrainShowcase`'s coast tints the tyre tracks toward its sand this way (`showcaseCoastTracks`): untinted they read blue-grey on `sand01`.
- **Decals on structures** from Blender: `decalsStructure` (leaks, formwork marks, cracks, stains) on walls as a set of the scene's own (`spawnDecalSet`, exported by hand: the add-on's _Add Decal_ needs a block and projects along Z). By hand: a plane with the two UV maps _Add Decal_ makes (`UVMap` the cell's rect from the atlas JSON, V flipped for Blender; `DecalUV` the plane's own 0..1, second), stood on the wall about 1 cm off it, exported with the decal sets' settings in the structure's space and spawned with the structure's transform (`terrainShowcase`'s bunker leaks: `showcaseBunker_leaks`). Without Blender: placed decals or material decals ([Decals](hub:techniques/decals#variations)); see [Structure materials](hub:techniques/structure-materials).
- **A strip's ends:** the toolkit materials fade a tenth of `uv1` at each edge, so a 35 m Blender strip fades over 3.5 m at each end. A strip material of your own with `"edgeFade": [0.01, 0.1]` fades it over 35 cm. Runtime ribbons fade in metres (`endFadeMeters`) whatever the material.

## Pitfalls and checklist

- [ ] Every Blender decal mesh has `uv1`, 0..1 over the decal (Blender's `DecalUV`, second): without it the decal draws nothing.
- [ ] `terrain()` for decal sets, `merging()` and `decals()` for pools, `surfaceConditions()` for the wet response (without it the material builds dry, warned once).
- [ ] `registerTerrainDecalSurface()` called before the first runtime decal on a block (without it a block is a plain mesh: the decal is clipped from its triangles and needs a `normal`).
- [ ] A decal tinted to its ground, checked on that ground.
- **Floating or cutting in on slopes (Blender):** raise the AEK Decal modifier's Level. Runtime patches on a block follow it exactly; a `normal` far off the block's can leave a corner of the decal uncovered.
- **Z-fighting:** Blender decals keep their 1-2 cm offset, runtime patches 5 mm (ribbons 15 mm: their faces aren't the block's); the polygon offset does the rest ([Decals](hub:techniques/decals#pitfalls-and-checklist)).
- **A pale strip instead of a track:** the decal's own albedo on a darker ground. The tyre tracks read pressed into the gallery's `mud02` but as pale lines on `mud01`, lit 2.6 times as bright; a tint of `#666666` fixes it there (`#4d4d4d` read as black lines from afar). A decal mode that keeps the ground's colour doesn't exist yet.
- **A thin `CUTOUT` strip thinning out in the distance:** under two pixels tall, alpha to coverage drops it (a 0.45 m track at 200 m through a 50° lens). Use `BLEND` for strips seen far off.
- **A decal under the snow-covered ground:** the toolkit materials have no `snow` (it would pull `snow01` into every scene); add it in your own material JSON.
- **A left foot on both sides:** `footprintBare` is a left foot and a spawn has no mirror yet. The boot prints are symmetric and don't show it.
- **A hitch on a pool's first spawns:** its first decal on a block reads the block's grid, and its first `maxDecals` spawns each make an entity; stamp a few at the scene's load if it shows.
- **WebGL2's GPU time read high for a batch:** the stats panel's timer and per-object queries mismeasure it. Measure with timer queries around the whole render on an otherwise idle GPU (the bench's `gpu` cases).

## Template file and example asset ids

- **The template** `src/toolkit/terrain/blender/terrain_decals.blend` (made by `devTools/blender/buildTerrainTemplates.py`; its README text block in the Layout workspace): `decalsBlock` (64 m / 129, low hills, mud01), its decal set `decalsBlock_decals`, `tireTracksLeft` and `tireTracksRight` along `tireTracksPath` 1.7 m apart, and quads of `asphaltDamage`, `crack`, `stain01`, `mudSplatter`, `wetPatch`, `scorch` and three footprints.
- **The gallery** (`/?isDebug=true&startScene=terrainGallery`, its tab's Decals sections): the Decals row (both atlases' slots, every cell named), the Decals stage (every cell on a flat mud block and a concrete wall, `BLEND` left and `CUTOUT` right, with the weathers, the polygon offset and edge fade switches, cameras at 1, 50 and 200 m), the footprint pad and the bake bench (the generators).
- **`terrainBlockTest`** (`/?isDebug=true&startScene=terrainBlockTest`): the decal block `terrainBlockTestDecals` (a ridge with bumps, `devTools/blender/buildDecalTest.py`) with its Blender decal set (two tyre tracks over the ridge), and a seeded walk stamping boot prints into a pool of 128 and two cart tracks (`?tbtDecals=blend|cutout|off`, `?tbtDecalRate`); the bench `devTools/bench/terrainBlockTestDecals.ts`.
- **The toolkit:** the atlases `decalsGround`, `decalsStructure`; the materials `decalsGround_blend`, `decalsGround_cutout`, `decalsStructure_blend`, `decalsStructure_cutout`.
- **The API:** `spawnDecalSet`, `getDecalSet`, `getTerrainBlockOfEntity` (`aekasha/terrain`); `createDecalPool`, `spawnDecal` (`aekasha/decals`); `registerTerrainDecalSurface`, `spawnRibbonDecal`, `createDecalTrail`, `setupDecalMaterial`, `defineDecalGenerator`, `bakeDecalGenerator` and the nine generators (`aekasha/toolkit/terrain`); the schemas `decalSet.schema.json`, the terrain block's `decals`, the scene's `decalSets`.
- **`terrainShowcase`** (`?isDebug=true&startScene=terrainShowcase`): tyre tracks on the coast's sand and ruts through the wetlands' ford (decal sets in tinted materials, `showcaseCoastTracks`, `showcaseWetlandsRuts`), ice cracks on the alpine pond, the bunker's leaks (a set of the scene's own, made by hand), and the player's footprints (a runtime pool, `showcasePlayer.ts`: one at each of the mannequin's footstep notifies, `footL` and `footR`, where its foot bone is, on the block under it).
