Unique detail on any surface: a crack on a crate, a leak down a wall, a hazard stain on a panel, footprints, bullet holes, scorch marks. Ækasha's decals are the `decals()` feature (`aekasha/decals`), in three kinds:

- **Pools** stamp decals during play: a footprint, an impact, a mark that comes and goes. A pool draws all its decals as one render object and recycles the oldest when it's full.
- **Placed decals** stay on their target: an entity kept on a mesh, from code (`createDecalEntityAsync`) or from a scene JSON's `decals`, its patch rebuilt when the target moves or turns.
- **Material decals** are part of a material: a material JSON's `decals`, placed in its meshes' UV space. Every mesh drawn with the material carries them, with no mesh, draw or CPU of their own. Many of them on one material bake into textures drawn as one decal ([Baking material decals](#baking-material-decals)).

The debugger edits material decals on the material editor's preview and placed decals in an edit window, and saves both into the scene ([Editing decals in the debugger](#editing-decals-in-the-debugger)).

The first two project a cell of a decal atlas onto the target's surface and draw it in a decal material (the toolkit's). The third samples the same atlases inside the material. Any of the three can draw a font's text instead of a cell: **text decals** (FRAGILE on a crate, a bay number on a wall, a serial number on every crate of a material), from the font's distance field, with an outline, worn paint, a raised paint edge, stencil gaps and a glow, and no normal map ([Text decals](#text-decals)). Decals on terrain blocks (decal sets made in Blender, decals that follow a block's own grid, tyre ribbons and trails) are [Terrain decals](hub:techniques/terrain-decals).

## What it is

```text
 DECAL atlas (*.textureAtlas.json: two KTX2 slots, cells of 512 with 16 px of padding)
   albedoAlpha   RGB albedo (sRGB), A opacity
   normalRough   RG normal XY, B roughness, A puddle mask
        │
        ├─────────────────────────────────────────────┐
        ▼                                             ▼
 projected decals (a patch mesh each)           material decals (no mesh)
   createDecalPool: a BATCHED merge group,        a material JSON's "decals" (MatProps.decals):
   one render object, one material                up to 8, placed in the meshes' UV space,
   spawnDecal / spawnDecalAsync: stamped,          composed into the material's colour, normal,
     recycled, faded                               roughness, metalness and emissive
   createDecalEntityAsync, a scene's "decals":
     placed, kept on its target
        │
        ▼
   the patch: the target's surface clipped to the decal's box (three's DecalGeometry on a mesh;
   a surface provider's own patch, eg. a terrain block's grid), UV'd into the cell
        │
        ▼
   decal material (the toolkit's decalsGround_blend / _cutout, decalsStructure_blend / _cutout):
   samples the patch's uv (atlas space), fades by its uv1, wet by the surface conditions
```

**Why mesh decals, not screen-space ones.** Ækasha renders forward (`WebGPURenderer`): there's no G-buffer to project a decal into, and the depth prepass a screen-space decal reads lives only inside the PostFX chain, out of a material's reach. A projected decal is an ordinary mesh drawn after its surface: lit, shadowed and wet like any surface, culled by its bounds, batched like any mesh. Its normal and roughness replace the surface's inside its opacity, which is exactly right for a forward decal. A material decal goes further: it's composed into the surface's own shading, so there's nothing to sort and nothing to fight in depth.

**Which kind:**

| Kind                | For                                                                    | Changes at runtime                                                          | Costs                                                                          |
| ------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Pool (`spawnDecal`) | Many short-lived decals: prints, impacts, hit marks                    | Spawned, faded, recycled; a fixed number at once                            | One render object a pool; the decal material's 2 fetches where a decal lies    |
| Placed decal        | A decal kept on one object: a crack on a crate, a sign on a moving box | Moved with its target (its patch rebuilt), changed with `updateDecalEntity` | A place in its pool; a rebuild when its target moves (at most 8 a frame)       |
| Material decal      | Every mesh of one material: a stamp on every crate, a stain on a panel | Its uniforms (placement, colour, opacity): no rebuild                       | 2 fetches a decal on **every** pixel of the material's meshes; no draw, no CPU |

**Two modes** for projected decals, set by the decal material:

| Mode     | Render state                                                                         | Use                                          | Cost                                                        |
| -------- | ------------------------------------------------------------------------------------ | -------------------------------------------- | ----------------------------------------------------------- |
| `BLEND`  | Transparent, no depth writes, polygon offset (factor −1, units −4), `renderOrder` 10 | Soft decals: stains, leaks, cracks, tracks   | Sorted with the transparents; overdraw where decals overlap |
| `CUTOUT` | Opaque, `alphaTest` 0.5, alpha to coverage under MSAA, the same polygon offset       | Footprints, solid stains, leaves: hard edges | Cheaper: the opaque pass, no sorting                        |

A material decal has no mode: it's mixed into the material by its opacity.

**Text decals** are a decal source, `{ kind: 'TEXT', text, font, … }`, not a fourth kind: a placed decal, a pool's decal or a material decal can draw one. The text is laid out by the font's layout in the decal's box and drawn from the font's MTSDF atlas (a `*.font.json`, [Fonts for 3D text](hub:techniques/text-fonts)), not a decal atlas:

```text
 font atlas (*.font.json: MTSDF, the median in RGB, the true distance in A)
        │
        ├──────────────────────────────────────────────┐
        ▼                                              ▼
 projected text decals                          material text decals
   flat target (one plane under the box):        always the glyph grid, in the UV rect:
     a quad per glyph                              a grid lookup and 1-2 atlas samples
   curved target (a barrel, a rock):               inside the rect only
     the surface's patch + a glyph grid
     (the glyphs under each pixel)
   drawn by a pool per font, blend and effects
   (its own lit material: not the decal material)
        │                                              │
        └──────────────► effects from the field ◄──────┘
          outline · wear (seeded noise) · paint thickness (a bevel's normal)
          stencil gaps · emissive
```

## Best for

|                      | Good fit                                                                                                                                                                               | Poor fit                                                                                                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Art style            | Any: photoreal from scanned decals (ambientCG), stylized from the generators or hand-painted atlases                                                                                   | –                                                                                                                                                                       |
| Game type and camera | **Every camera.** First and third person gain most (close-up, unique detail: the marks a player leaves, the wear on props). Top-down: scorch marks and stains read strongly from above | Thousands of overlapping `BLEND` decals in one spot (overdraw): use `CUTOUT`. A material decal on a material that covers most of the screen pays its fetches everywhere |
| World size           | Any: a pool holds a fixed number of decals and recycles the oldest; a placed decal belongs to its scene                                                                                | Detail that covers a whole surface evenly: that's a material's job (a texture, a layer), not a decal per square metre                                                   |

## Performance

- **Fetches per pixel** (the [formula](hub:techniques#the-performance-formula)): the decal material samples both slots once, `P` = 2: **2**, only where a projected decal lies, on top of its surface's own. Wet effects add `W` as on the ground (2 for ripples where water stands while it rains; 1 with `rainOcclusion: 'MAP'`; a snow set's `P` when a material adds `snow`).
- **A material decal** samples its atlas's two slots (one on a `BASIC` material, which has no normal) on **every pixel of every mesh drawn with the material**, inside its rect or not: the rect is a mask, not a branch, so the fetches are uniform. A material with 4 decals pays 8 fetches more everywhere. The placement, its trig and the cell UV are computed once per decal for both samples. Bindings: each atlas a material's decals use binds its slots once (two decals of one atlas add two bindings, not four), against the stage's 16 ([the binding budget](hub:techniques#the-performance-formula)). Without `decals` (or with `[]`) the material's shader is byte-identical to one built without the feature.
- **`BLEND` against `CUTOUT`:** `BLEND` draws in the transparent pass, sorted, and blends every pixel it covers, transparent corners included; `CUTOUT` draws in the opaque pass with the depth test, no sort. Overlapping decals shade a pixel once each in both modes, but only `BLEND` blends: a pile of soft decals in one place is the overdraw case.
- **Draw calls:** a pool is one `BATCHED` merge group: **one render object for every decal**, which is one multi-draw on WebGL2 and a draw per decal on WebGPU (three r187 merges only instances of one geometry, and every patch is its own). The win is the CPU's: render objects, not draws. A placed decal is a place in a pool (its material's scene pool when none is given), so placed decals of one material are one render object too. A material decal draws nothing of its own.
- **Measured** (`terrainBlockTest`'s decal walk and `devTools/bench/terrainBlockTestDecals.ts`; Windows Chrome 157, AMD RDNA 3; rerun on the engine's pools within noise): 128 footprints and 64 track segments are 2 render objects (192 drawn as their own meshes). The CPU frame at a walk's rate: 0.75 ms against 1.74 (WebGPU), 0.61 against 1.66 (WebGL2). The spawns and fades (66 footprints and 86 segments a second): 0.05 ms a frame, p90 0.10. WebGL2's GPU time is the same as separate meshes at a walk's rate (0.56 ms the whole render) and 5 % more under constant rewrites (0.59). The batch's buffers stayed the same size over 10 minutes of 60 spawns a second.
- **The spawn's cost:** a spawn allocates nothing: its patch is written into its place's own arrays. On a mesh, three's `DecalGeometry` clips every triangle of the target mesh against the decal's box: fine on props, costly on a large or dense mesh. Its code loads with the first mesh decal (an `import()`): `spawnDecalAsync` waits for it, `spawnDecal` throws until it's there. A placed decal is rebuilt the same way when its target moves, at most 8 a frame (the rest wait their turn): a hundred decals on a turning prop take a dozen frames to follow it.
- **Text decals** (the `textShowcase` station's `decals` case, `?textMeasure=decals`, `textMeasureDecalSurface=flat|ripple`, and the bench `npx tsx devTools/bench/textMeasure.ts --suites decals --decal-count 64`; 64 text decals on a wall of 0.25 m cells, the GPU time over the wall alone, 3 pages a case, 1600 × 900, a device scale of 1, AMD RDNA 3, Windows Chrome 157):

  | 64 text decals                |   WebGPU |   WebGL2 |
  | ----------------------------- | -------: | -------: |
  | Flat wall (a quad per glyph)  | +0.14 ms | +2.58 ms |
  | Rippled wall (the glyph grid) | +0.21 ms | +2.63 ms |

  The grid costs about 0.07 ms more for 64 decals on WebGPU, the same within noise on WebGL2, though it shades the whole box; the main thread +0.14 to +0.23 ms in each. WebGL2's 2.6 ms on both paths is per decal (one adds 0.2 ms): an open issue, [`i145`](hub:issues/text-decals-webgl2-gpu-cost). A flat decal's pixel samples the atlas once; a curved one's reads its cell (a texel) and samples the one or two glyphs it lists. A material's text decal does its lookup and samples **inside its rect only**, unlike an atlas decal's fetches on every pixel of the material. Each effect is a few instructions in its pool's or material's shader; an effect a shader isn't built with costs nothing.

- **Baked material decals** (the `textShowcase` station's `decalBake` case, `?textMeasure=decalBake`, and the bench `npx tsx devTools/bench/textMeasure.ts --suites decalBake`: a 24 m cube of the baked crates' geometry whose front face fills a 1600 × 900 frame, 3 pages a case, MacBook Air M2, Chrome; the frame's GPU time, which overestimates on a tile-based GPU ([`i120`](hub:issues/gpu-timer-webgpu-frame-sum)), so read the differences):

  | One crate face                           |  WebGPU |  WebGL2 |
  | ---------------------------------------- | ------: | ------: |
  | The plain material                       | 2.14 ms | 9.33 ms |
  | Eight live decals (4 atlas, 4 text)      |   +7.65 |   +9.46 |
  | The same eight baked (3 textures, 1024²) |   +0.94 |   +1.42 |

  On AMD RDNA 3 (Windows Chrome 157, the same bench; the [At a glance](hub:techniques/text-fonts#at-a-glance) table of Fonts for 3D text) the eight live decals are +0.22 ms (WebGPU) and +0.20 (WebGL2), baked +0.03 and +0.05: baked costs a seventh to a quarter of live, as on the M2 (an eighth to a seventh), at a fraction of its figures.

  A baked decal fetches one texel per texture (`albedo`, `normalRough` unless `BASIC`, `emissive` when one glows) on every pixel of the material, whatever the number baked: 2 or 3 fetches in place of 2 per atlas decal and a text decal's lookup. Its VRAM is its textures', encoded by `yarn assets` by their slots as any texture (at 8 bits a texel, UASTC's, a 1024² texture with mips is 1.4 MB). Live against baked on that face: a mean difference of 2.5 of 255, 2.5 % of the pixels over 24 (the face magnified about 5×: the glyph edges and the raised paint's bevel).

- **Atlas VRAM:** UASTC is 8 bits a texel, so a 2K slot with mips is 5.6 MB and an atlas of two slots 11.2 MB. `decalsGround` (2048²) 5.59 MB a slot, `decalsStructure` (2048 × 1024) 2.79 MB a slot; on disk 0.89 + 1.00 MB and 0.32 + 0.23 MB.
- **Measured GPU time** in the terrain gallery's Decals stage ([how](hub:techniques#how-the-figures-are-measured): RDNA 3, WebGPU, 1920 × 1080; the block's own GPU ms, the frame less the frame without it): a quad per cell of both atlases (24 decals, unmerged, 24 draws) on a block and a wall, `BLEND` 0.16 ms and `CUTOUT` 0.14 with the ground they lie on, 0.14 and 0.12 from a third person's camera; the block without decals 0.16. A decal costs its 2 fetches where it lies, so its GPU time follows its covered area, not its count; the count is CPU (pool them).

## Maps

The `DECAL` packing: two textures, the same channels for imported and generated decals, for every kind. A text decal has no atlas cell: it draws its font's atlas ([Fonts for 3D text](hub:techniques/text-fonts)), and its normal and roughness come from its source's `paint`.

| Slot          | Channels                                     | Colour space | Codec (profile `hero`)     | Fill (a cell without a source) |
| ------------- | -------------------------------------------- | ------------ | -------------------------- | ------------------------------ |
| `albedoAlpha` | RGB albedo, A opacity                        | sRGB         | UASTC (`baseColor` slot)   | Transparent black              |
| `normalRough` | RG normal XY, B roughness, A **puddle mask** | Linear       | UASTC, RDO 1 (`data` slot) | `[0.5, 0.5, 1, 0]`: flat       |

- **The atlas** is an ordinary texture atlas ([Asset optimization](hub:techniques/asset-optimization)): a `*.textureAtlas.json` with the two slots, cells placed by `rect` (the padding inside it) on the packer's 64 px grid, so the mip chain keeps levels 0-4. A cell's `data` is free-form, passed through to the cell table: the toolkit's cells give `physicalSize` (metres: a projected decal's default size), `tileAlong` (`U` for a strip that repeats along its length, else `NONE`), `opacitySource` (`MAP`, `HEIGHT`, `CONSTANT`, `GENERATED`) and, for a generated cell, its recipe (`generator`, `seed`, `params`).
- **Opacity:** an opacity map when the decal has one (AsphaltDamage001), else derived in the pack recipe from the height or the colour with `remap: [t0, t1]`, a soft threshold (the tyre tracks: the inverted height, so the grooves are opaque and the tread's tops show the ground through). **Check a scan's height range at the cell's size first:** a faint map (ambientCG's leaks: 97 % of the texels under 0.03 at 480², a few thin streaks brighter) remapped over its full range (`"auto"`) leaves the decal nearly transparent, and the downsample to the cell averages its thin streaks away; remap to about its 99th percentile there instead (`decalLeak01`'s `[0, 0.05]`; values past it clamp, after the resize, so a streak keeps some width).
- **The puddle mask:** where water collects first, 1 in a rut or a print's heel, 0 for most decals. The decal material treats it as a relief under the puddles of the [wet response](hub:techniques/wet-dry-surfaces): a full mask fills from a puddle level of 0.1, an unmasked texel never. A material decal doesn't read it (it takes its material's wet response, if any).
- **The albedo over the whole cell:** the atlas stores straight alpha, and its padding, mips and bilinear taps mix the RGB of transparent texels into the decal's edge. Give the decal's colour everywhere, never black where the opacity is 0, or every decal gets a dark fringe.
- **The roughness is the dry surface's:** the wet response brings the gloss. A dry print at 0.5 glinted white under a low sun from a few metres off; dry mud is 0.75 or more.

The toolkit's atlases (`src/toolkit/textures/`):

| Atlas                           | Cells                                                                                                                                                                                                                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `decalsGround` (2048²)          | `tireTracks` (ambientCG TireTracks001: a 1024 × 256 strip, 1.8 × 0.45 m a tile, `tileAlong: 'U'`), `asphaltDamage` (AsphaltDamage001, 1.2 m), and generated: `crack`, `mudSplatter`, `wetPatch`, `stain01`, `stain02`, `scorch`, `footprintBoot`, `footprintBare`, `footprintPaw`, `footprintSnowBoot`, `leafPatch`, `iceCrack` |
| `decalsStructure` (2048 × 1024) | `leak01`-`leak03` (ambientCG Leaking012A, 017B, 019A: a stain colour, the opacity from the displacement), and generated: `formworkMarks`, `crack01`, `crack02`, `stain01`, `stain02`                                                                                                                                            |

### Your own decals

- **From a scan** (ambientCG, Poly Haven, your photos): a source folder beside the atlas (`decalsGround/decalAsphaltDamage01/`) with a `source.json` naming the maps (`yarn fetchTextureSources --only <folder>` downloads them into its gitignored `source/raw/`) and two pack recipes, `*.texture.json` with `"sourceOnly": true` (an atlas cell's source, never encoded on its own):

  ```json
  {
    "id": "decalAsphaltDamage01_normalRough",
    "sourceOnly": true,
    "pack": {
      "channels": {
        "rg": { "src": "./source/raw/normal.jpg", "channel": "rg", "normal": true },
        "b": { "src": "./source/raw/roughness.jpg" },
        "a": {
          "src": "./source/raw/height.jpg",
          "channel": "r",
          "remap": [0.2, 0.6],
          "invert": true
        }
      }
    }
  }
  ```

  The `albedoAlpha` recipe packs `rgb` from the colour and `a` from the opacity map (`"channel": "r"`: a greyscale JPG's A would read its own alpha). Without an opacity map, paint a mask in Krita or GIMP (white the decal, black around it, soft at the edge) and pack it as `a`; or derive it from the height. Then name the recipes in the cell's `sources` and run `yarn assets`.

- **From the generators** (`aekasha/toolkit/terrain`): nine decal generators (`decalCracks`, `decalStain`, `decalScorch`, `decalMudSplatter`, `decalFootprint` with its `shape` `BOOT`, `BARE`, `PAW`, `SNOW_BOOT`, `decalWetPatch`, `decalIceCrack`, `decalLeafPatch`, `decalFormwork`), TSL graphs over the noise library baked on the GPU. The terrain gallery's Decals tab is the tool (`/?isDebug=true&startScene=terrainGallery`): pick a generated cell, bake it onto the bench (as `BLEND` and `CUTOUT` decals on wet mud, beside the atlas's own copy), edit its seed and params, _Copy cell data_ (the cell's `data` as JSON for the atlas) and _Export cell_ (`source/<cellId>_albedoAlpha.png` and `_normalRough.png`, 480², already in the `DECAL` packing); then `yarn assets`. A cell's `data` is its recipe, so _Export all_ bakes every generated cell again from the committed data. In code: `bakeDecalGenerator({ id, generator, size: 480, seed, params })` and `exportBakedTexture`. Your own generator: `defineDecalGenerator({ id, params, physicalSize, heightScale, build })`, whose `build` returns `{ albedo, opacity, height, roughness, puddle?, normal? }` (without a `normal`, it's made from the height).
- **From Blender:** sculpt the crack or the stain in a plane (or model it), then bake it onto a flat plane of the cell's aspect (_Cycles → Bake_, _Selected to Active_): the colour, the normal (tangent space, OpenGL's green up) and the height. The height becomes the opacity (`remap` its depth) and the puddle mask (inverted), as for a scan.

## Blender, step by step

Not on this page: a decal here is placed by code or JSON. Making a cell's maps in Blender is above ([Your own decals](#your-own-decals)); a terrain block's decal set laid out in Blender is [Terrain decals](hub:techniques/terrain-decals#blender-step-by-step).

## Export

Not on this page: a decal's only files are its atlas's cells ([Maps](#maps)).

## Import into Ækasha

`decals()` is in `features`, after `merging()` (a pool is a merge group), as the template lists it:

```ts
import { decals } from 'aekasha/decals';
import { merging } from 'aekasha/merging';

InitEngine({
  data: appData,
  features: [/* … */ merging(), decals() /* , textureSets(), terrain() */],
});
```

The toolkit's decal materials also want `surfaceConditions()` for their wet response (without it they build dry, warned once).

### A pool

A pool is made in the scene's code after its load (an `ATLAS` decal's cell is read from the atlas's loaded slots) and belongs to that scene: its exit deletes the decals and the pool. The scene JSON lists the pool's material.

```ts
import { createDecalPool, spawnDecalAsync } from 'aekasha/decals';

type Vec3 = { x: number; y: number; z: number };

export const scene = async () => {
  const hits = createDecalPool({
    id: 'hits',
    material: 'decalsStructure_cutout',
    atlas: 'decalsStructure',
    maxDecals: 64,
  });

  // …where a shot hit a mesh (a raycast's entity, point and face normal, in world space)
  const onHit = (entityId: number, point: Vec3, normal: Vec3) =>
    spawnDecalAsync(hits, {
      target: entityId,
      position: point,
      normal,
      source: { kind: 'ATLAS', cell: ['crack01', 'crack02', 'stain01'] },
      size: 0.3,
      lifetimeSec: 20,
      fadeSec: 3,
    });
};
```

- **`spawnDecal`** is synchronous and allocates nothing: it returns the decal's entity, or `null` when the decal misses its target (no place taken). A decal on a mesh needs its `normal` (the surface's at the point, in world space); `depth` is how far the projection reaches along it (default the decal's larger side): keep it under the target's thickness, or a thin wall's back face gets the decal too. **It throws until the mesh projection's code has loaded**: `spawnDecalAsync` loads it first (and is the call for a hit from code that can wait a frame), or await `spawnDecalAsync` once at the scene's load.
- **The target** is any plain mesh (not instanced, batched or skinned: those throw). A terrain block's mesh conforms to the block's own grid once `registerTerrainDecalSurface()` (`aekasha/toolkit/terrain`) is called ([Terrain decals](hub:techniques/terrain-decals#runtime-decals-on-blocks)).
- **`source`** is a cell of the pool's `atlas`, or `{ kind: 'ATLAS', atlas, cell }` of another (the material must sample that atlas). A list of cells: the pool's random stream (`decals`) draws one, and a missing `rotation`, so a replayed scene stamps the same decals.
- **Lifetimes and the FIFO:** a decal with `lifetimeSec` fades over its last `fadeSec` and frees its place; a full pool takes its oldest decal's place, the oldest `fifoFade` (default an eighth) fading out by their place in line, so a recycled decal is already gone.
- **`spawnDecalPatch`** draws a patch your code writes into the place's arrays (the toolkit's ribbons are built on it); **`resolveDecalSource`** gives a source's UV rect and size.

### Placed decals

A placed decal stays on its target: an entity (its pool place's own mesh entity, held out of the pool's line) whose placement is kept in the target's space, its patch rebuilt when the target moves, turns or swaps its LOD level. From code:

```ts
import { createDecalEntityAsync } from 'aekasha/decals';

// A crack on the front face of a 0.8 m box, in its own space: its patch follows the box as it turns
await createDecalEntityAsync(
  {
    target: boxId,
    position: { x: 0, y: 0.05, z: 0.4 },
    normal: { x: 0, y: 0, z: 1 },
    source: { kind: 'ATLAS', atlas: 'decalsStructure', cell: 'crack02' },
    size: 0.6,
    material: 'decalsStructure_blend',
    color: '#46403a', // the cell's albedo replaces the box's: darkened, the crack reads on it
  },
  { appId: 'boxCrack' }
);
```

- **The placement** is in the target's own space (`space: 'TARGET'`, the default), so it doesn't change as the target moves; `space: 'WORLD'` takes a world-space point and normal (a raycast's hit) and turns them into the target's at the call.
- **`up`** orients the decal on its plane (the cell's top along it; default the target's +y), then `rotation` turns it: a decal on any face of a box comes out upright.
- **`size`** is metres on the target, whatever the target's scale. Without `pool`, the decal goes into its scene's pool for its `material` (made on first use, 1024 places, no FIFO fade).
- **`updateDecalEntity(id, changes)`:** the colour and opacity at once; the target, placement, source, size and depth by a rebuild. Deleting the decal's entity gives its place back; deleting its target deletes it.
- **A rebuild that misses** (the target turned the decal's surface away) hides the decal and keeps its place; it shows again when a rebuild hits.

In a scene JSON, its `decals` (each one's `id` its entity's app id, `target` an entity's app id, the placement in the target's space, `material` required; the gather adds the material to the scene):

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

The scene load places them after its JSON lights and meshes, so the target can be a JSON mesh or an entity the scene's code made before; a decal whose target isn't there, whose id is taken or that misses is logged and skipped. A scene save entry's `decals` merge by id.

### Material decals

A material's `decals`, in its meshes' UV space (`center` and `size` in UV units; 0..1 covers the whole UV square), at most 8, each over the ones before:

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

The gather adds each decal's atlas slots to the scenes listing the material and fails on an atlas or cell it doesn't know. From code, load the layer's code and the atlas slots first with `ensureMaterialDependencies`, then create the material:

```ts
import * as THREE from 'three/webgpu';
import {
  createMaterial,
  createMeshEntity,
  ensureMaterialDependencies,
  type MatProps,
} from 'aekasha';

const signMaterial: MatProps = {
  id: 'crackedSign',
  type: 'BASIC',
  params: { color: '#e8e2d0' },
  decals: [
    {
      source: { kind: 'ATLAS', atlas: 'decalsStructure', cell: 'crack02' },
      uv: { center: [0.5, 0.5], size: [0.9, 0.9] },
      color: '#3a332c',
    },
  ],
};
// The decal layer's code and the atlas's slots, loaded before the material is created
await ensureMaterialDependencies(signMaterial);
createMeshEntity({ geo: new THREE.PlaneGeometry(0.8, 0.6), mat: createMaterial(signMaterial) });
```

- **Which materials:** the plain mesh types (`BASIC`, `LAMBERT`, `PHONG`, `STANDARD`, `PHYSICAL`, `TOON`, `MATCAP`, `NORMAL`: built as their node class, the same shader three's renderer would make) and node materials (a TSL file's `setup` graph: the decals go over its sockets). Not terrain materials (refused, warned: a decal set or a pool is their route) and not the merge material's palette members. The gather fails on decals on any other type (`LINEBASIC`, `POINTS`, …); from code such a material is built without them, warned.
- **What a decal changes:** the colour always (its albedo × `color` over the material's, by its opacity × `opacity`); the normal unless the material is `BASIC` (× `normalStrength`); the roughness on `STANDARD` and `PHYSICAL` (the cell's, or the decal's `roughness`) and the metalness toward 0 (a decal is paint or grime); the emissive only when the material has one or the decal sets `emissive` (`null`, the default, covers the material's glow by its opacity).
- **Moving one rebuilds nothing:** each decal's placement and values are uniforms (`material.userData.uniforms.decal<i>_center`, `_size`, `_rotation`, `_color`, `_opacity`, …); adding or removing a decal, or changing its cell, is a new material. A variant (`getMaterialVariant`) keeps its base's decals.

### Text decals

A text decal is a `TEXT` source in any of the three. It needs `text()` listed **before** `decals()` in `features` (the template does: a feature sees only the features installed before it), and its font loaded: a scene's `fonts` (the gather adds a scene JSON decal's font, and a scene material's text decals' fonts, itself), or `loadFontAsync` from code. Its code loads with the first text decal (`spawnDecalAsync`, `createDecalEntityAsync`, the scene load, or a material's load), so an app without one downloads none of it.

**Placed**, in a scene JSON: no `material` (the JSON refuses one): the decal goes into its scene's pool for its font, blend and effects, made on first use.

```json
"decals": [
  {
    "id": "textShowcaseDecalCrateFragile",
    "target": "textShowcaseDecalCrate",
    "position": { "x": 0, "y": 0.36, "z": 0.5 },
    "normal": { "x": 0, "y": 0, "z": 1 },
    "source": {
      "kind": "TEXT",
      "text": "FRAGILE",
      "font": "plexSansDisplay",
      "color": { "r": 192, "g": 32, "b": 32 },
      "outline": { "width": 0.06, "color": "#1d2228" },
      "blend": "CUTOUT"
    },
    "size": [0.84, 0.18]
  }
]
```

From code, the same props in `createDecalEntityAsync`, without `material` or `pool` (the showcase's text on a generated rock, where no plane is under the box, so the glyph grid draws it):

```ts
await createDecalEntityAsync(
  {
    target: rockId,
    position: findRockFront(rock.geometry, rock.height * 0.55), // where a ray from +z hits it
    // Projected straight from the front, the text reads level whatever the lumps' normals
    normal: { x: 0, y: 0, z: 1 },
    source: { kind: 'TEXT', text: 'KM 116', font: 'plexSansDisplay', color: '#e2b93b' },
    size: [0.5, 0.16],
    // Deep enough for the lumps curving back across the box, short of the rock's back
    depth: 0.6,
  },
  { appId: 'textShowcaseDecalRockText', world }
);
```

- **Flat or curved, chosen per decal:** when the target's faces under the decal's whole box lie in one plane (within 2° and 2 mm), the decal is a quad per glyph; otherwise it's the surface's patch, as an atlas cell's, and the shader finds the glyphs under each pixel through a **glyph grid** over the box (a cell lists the up to 4 glyphs overlapping it). Both paths are one pool and one render object. A rebuild on a moving target writes the same grid (it's in the box's 0..1), so it uploads nothing.
- **The size:** the text fits the box (`fit: 'CONTAIN'`; `WIDTH`; `NONE` at `fontSize`), each line placed across by `align`, the lines centred up and down. Without `size` the box is the text's own at `fontSize` (metres per em, 0.1); a `size` number is a width with the text's aspect.
- **The colours:** `color` the paint's, `outline` an edge around it (em, clamped to the font's reach), the decal's own `color` a tint over both.

**Effects**, each a source field (`null` or left out: none). The showcase's effects panel, DANGER five times (the four sources with an effect):

```json
[
  {
    "kind": "TEXT",
    "text": "DANGER",
    "font": "plexSansDisplay",
    "color": "#e2b93b",
    "wear": { "amount": 0.55, "scale": 6, "edge": 0.6, "seed": 3 }
  },
  {
    "kind": "TEXT",
    "text": "DANGER",
    "font": "plexSansDisplay",
    "color": "#e2b93b",
    "paint": { "thickness": 0.8, "roughness": 0.3, "metalness": 0.1 }
  },
  {
    "kind": "TEXT",
    "text": "DANGER",
    "font": "plexSansDisplay",
    "color": "#e2b93b",
    "stencil": { "width": 0.08, "spacing": 0.6, "offset": 0.3 }
  },
  {
    "kind": "TEXT",
    "text": "DANGER",
    "font": "plexSansDisplay",
    "color": "#e2b93b",
    "emissive": { "intensity": 2.5 }
  }
]
```

- **Wear and stencil change the glyphs' distances** before the coverage, so the fill, the outline and the bevel follow a worn or cut edge as a glyph's: a worn letter's outline goes round its chips, and a stencil bar cuts the outline too (each piece outlined).
- **Thickness** raises the paint's edge: a bevel 0.04 em wide whose slope is `thickness` (1 is 45°), its normal computed per pixel from the field, lit like the surface. Its height is in metres (a projected decal's metres per em), so `thickness` is the bevel's real slope whatever the decal's size.
- **Emissive** adds the fill's colour (or its own) × `intensity` to the emissive, after wear and stencil: a sign that glows at night (the showcase's night view). Past 1 it blooms with a bloom pass.
- **A pool per set of effects:** an effect is part of its pool's shader, so a placed decal's scene pool is by its font, blend and effects (`textDecals:plexSansDisplay:BLEND:wear`), each set a render object of its own. A pool draws an effect a decal doesn't use at zero; a decal using an effect its pool lacks is refused. `updateDecalEntity` can change an effect's values or drop it; adding one throws (place the decal again).

**A pool** for text stamped during play: `createTextDecalPool({ id, font, blend?, effects?, …createDecalPool's options but material, atlas, attributes })`, made after the scene's load, for `spawnDecal`:

```ts
import { createTextDecalPool, spawnDecalAsync } from 'aekasha/decals';

const stamps = createTextDecalPool({ id: 'crateStamps', font: 'plexSans', blend: 'CUTOUT' });
await spawnDecalAsync(stamps, {
  target: crateId,
  position: { x: 0, y: 0.5, z: 0.5 },
  normal: { x: 0, y: 0, z: 1 },
  rotation: 0,
  source: { kind: 'TEXT', text: 'No. 042', font: 'plexSans', color: '#202020' },
  size: 0.4,
});
```

A source of another font or blend, or using an effect the pool isn't built with (`effects`), throws naming both.

**In a material**, a text laid out in the decal's UV rect, on every mesh drawn with it (the showcase's serial crates):

```json
{
  "id": "textShowcaseDecalSerial",
  "type": "STANDARD",
  "params": { "color": "#7d5c3a", "roughness": 0.85, "metalness": 0 },
  "decals": [
    {
      "source": {
        "kind": "TEXT",
        "text": "LOT 4471-B",
        "font": "plexMono",
        "color": "#2a2420",
        "wear": { "amount": 0.45, "scale": 8, "seed": 5 }
      },
      "uv": { "center": [0.5, 0.66], "size": [0.8, 0.18] }
    },
    {
      "source": {
        "kind": "TEXT",
        "text": "THIS SIDE UP",
        "font": "plexSansDisplay",
        "color": "#b8231c",
        "stencil": { "width": 0.07, "spacing": 0.55, "offset": 0.3 },
        "paint": { "thickness": 0.6, "roughness": 0.45 }
      },
      "uv": { "center": [0.5, 0.3], "size": [0.84, 0.17] }
    }
  ]
}
```

- **The source** is a placed one's without `blend` (it's mixed into the material's colour by its coverage); `fontSize` is in UV units per em (only `fit: 'NONE'` reads it). The decal's own `roughness` and `emissive` are refused for a text: its `paint.roughness` and `emissive` set them. `color` tints it, `opacity` scales it, `normalStrength` scales its bevel (solved in the decal's own frame, its slope in em: a material's meshes share no scale).
- **The box is the UV rect,** the UVs taken as evenly scaled: on stretched UVs the text stretches, as an atlas cell does.
- **Always the glyph grid,** one per material for all its text decals: its lookup and samples only inside the decal's rect. Moving, turning or tinting it rebuilds nothing (uniforms: `decal<i>_center`, …, and its values `decal<i>_row<k>`); changing its text is a new material.
- **The fonts load with the material** (a scene's materials, or `ensureMaterialDependencies` from code: the showcase's sign has STAFF ONLY over its atlas decals). Without `text()`, with a font that didn't load, values out of range or no glyph in its rect, that decal is left out, warned; the material builds without it.

### Baking material decals

A material's decals cost their fetches on every pixel it draws, so a material with many of them (a crate with eight stencils) pays for all of them everywhere. Baked, they're rendered once into textures in the mesh's UV space and drawn by **one decal of the `BAKED` kind**: one fetch per texture, whatever the number baked ([Performance](#performance)). When to bake:

- **Bake** a material with three or more decals, or text decals, that won't change during play: the cost is a fixed 2-3 fetches, and the atlases, the fonts and the text decals' code aren't loaded for it.
- **Keep them live** while you're still placing them, when a decal moves or changes during play (a uniform write live; a rebake baked), when the mesh has no UV set without overlaps, or when the material's normal map must show through a text decal without raised paint (it bakes flat).

The workflow, in the debug env (`/?isDebug=true&startScene=<a scene listing the material>`):

1. **Give the mesh a UV set without overlapping islands.** The bake writes each texel once, so islands that overlap share their texels. A box's faces each on the whole UV square (three's `BoxGeometry`, and most props' `uv`) overlap: lay out a second set (`uv1`) in Blender or in code, the faces side by side at one texel density (the showcase's crate: its six faces in a 3 × 2 grid of thirds, `textShowcaseDecalCrates.ts`), and place the decals in it (`uv.set: 1`).
2. **Place the decals** in the material editor's Decals tab ([Editing decals in the debugger](#editing-decals-in-the-debugger)), on the scene's mesh or a preview shape: the Settings tab's Shape (rounded box, plane, cylinder) each has a `uv1` without overlaps.
3. **Bake** in the tab's Bake folder: Mesh (the preview shape, or a scene mesh drawn with the material, by its app id), UV set (the decals' when it has no overlaps; otherwise it warns with the share that overlaps and offers the first set that hasn't), Size (512², 1024², 2048²: the decals' finest detail, a glyph's stroke, should be a few texels wide), **Bake decals**, then **Show the bake** to switch the preview between the live layer and the bake.
4. **Export baked**: into the material itself, or as a new material `<id>Baked` beside it (not for a TSL material), the textures `<material>_decals_albedo`, `_normalRough` and `_emissive` (when a decal glows) as PNGs with their `*.texture.json`s in `textures/` beside the material (or a folder you give under `src/app/` or `src/toolkit/`), all in one write through the dev file server ("Confirm writes" and its backups). The material's `decals` become the `BAKED` decal and the decals baked are kept as its `decalsSource`. A file already there refuses the export until you tick Overwrite. The page reloads with the baked material.
5. **Run `yarn assets`** to encode the PNGs (until then dev draws the PNGs themselves, and `yarn build`'s production gather fails on textures without an output), and commit what it wrote with the textures and the material.

The material it writes (the showcase's, trimmed):

```jsonc
{
  "id": "textShowcaseDecalCrate8Baked",
  "type": "STANDARD",
  "params": { "color": "#9a7a52", "roughness": 0.8, "metalness": 0 },
  "decals": [
    {
      "source": {
        "kind": "BAKED",
        "albedo": "textShowcaseDecalCrate8Baked_decals_albedo",
        "normalRough": "textShowcaseDecalCrate8Baked_decals_normalRough",
        "emissive": "textShowcaseDecalCrate8Baked_decals_emissive",
        "emissiveScale": 1.5,
      },
      "uv": { "set": 1, "center": [0.5, 0.5], "size": [1, 1] },
    },
  ],
  // Never drawn (a production gather drops it): the editor's "Edit the source decals"
  "decalsSource": [
    {
      "source": { "kind": "ATLAS", "atlas": "decalsStructure", "cell": "stain02" },
      "uv": { "set": 1, "center": [0.5, 0.5], "size": [0.28, 0.28] },
      "opacity": 0.8,
      "color": "#5a4632",
    },
    // … the other seven
  ],
}
```

- **The textures** are premultiplied by the decals' coverage: `albedo` the colour (sRGB) with the coverage in A; `normalRough` the normal's XY in the bake's UV set's tangent space, the roughness and the metalness (none on `BASIC`); `emissive` the glows (an 8-bit texture over its brightest value, which `emissiveScale` restores). The decal divides a filtered sample by its coverage, so its edges filter and mip like a texture's. Without `normalRough` the material's normal, roughness and metalness show through.
- **The decal** is placed over the whole UV square in the bake's set and keeps the `color`, `opacity` and `normalStrength` uniforms: a baked crate can still be tinted or faded live.
- **To change a baked material's decals:** on a baked material the Bake folder's **Edit the source decals** puts its `decalsSource` in the tab as an edit; change them, bake and export again (Overwrite), then `yarn assets`.
- **Baked against live:** a decal without a normal of its own (a text decal without raised paint) bakes a flat one, so the material's normal map no longer shows through it; a text decal's edge is antialiased per texel of the bake (filtered) instead of per screen pixel, so a face seen much closer than its texel density shows its texels at the glyph edges. The showcase's stamped crate baked into the rounded box's `uv1`: 33 pixels of a snapshot over 24 of 255 from the live one.

From code, `bakeMaterialDecalsAsync` (`aekasha/decals`) bakes at runtime: decals an app composes itself (a crate's serial number per save game), baked at the load and never saved:

```ts
import { createMaterial, createMeshEntity } from 'aekasha';
import { bakeMaterialDecalsAsync } from 'aekasha/decals';

// The crate's decals, baked into its uv1 once, during the scene's load
const { decal } = await bakeMaterialDecalsAsync({
  id: 'crateDecals',
  decals: crateDecals, // MaterialDecal[], as a material's decals
  geometry: crateGeometry, // with a uv1 without overlaps
  uvSet: 1,
  size: 1024,
});
const material = createMaterial({ id: 'crateBaked', type: 'STANDARD', decals: [decal] });
createMeshEntity({ geo: crateGeometry, mat: material });
```

It loads what the decals need (their code, atlas slots and fonts), renders them (during a scene load at once, else on a frame) and resolves `{ bake, decal }`: the bake (its textures registered as `<id>.albedo`, `<id>.normalRough`, `<id>.emissive`; `rebake()`, `dispose()`; owned by the loading or current scene unless `isPersistent`) and the `BAKED` decal naming them. Give `type` the material's type (default `STANDARD`): a `BASIC` material reads no `normalRough`, so none is baked. Placed decals don't bake: they're per entity, on any surface.

### Editing decals in the debugger

In the debug env (`?isDebug=true`; the dev file server for saving):

- **Material decals:** the material editor (the Material editor view, top left) shows every `*.material.json` material on a preview; its **Decals** tab, between Params and Settings, edits the material's decals. The list adds an atlas or a text decal (up to 8), moves one up or down the draw order, duplicates and removes; each decal's folder has its source (an atlas and a cell, picked from the cells' thumbnails; or a text, its font, layout, colours and effects, with a note naming the characters the font lacks), its placement (UV set, centre, size, rotation), and its look (colour, opacity, normal strength, roughness, emissive). With **Pick on the shape** a click on the preview places the active decal's centre (a drag still orbits), Shift + drag scales it and Alt + drag turns it; the **UV layout** panel draws the shape's UV islands and each decal's rect in the active decal's set, and a drag on it moves the decal. The Settings tab's Shape gives the preview a rounded box, a plane or a cylinder; their `uv` overlap as three's do, their `uv1` don't. A move, resize, recolour, a typed text or an effect's value is live; an added or removed decal, another atlas, font or UV set, or an effect turned on or off makes the preview's material again.
- **Placed decals:** the drawer's **Decals** tab lists the scene's placed decals (`AT` atlas, `TX` text; what it shows on what, its pool, a warning icon when it misses, a visibility toggle) and its live pools (used of their size, and a full pool's evictions a second: a pool too small for its spawn rate). A row opens the decal's edit window: its target (any entity with a fixed app id and a mesh), its position, normal and up in the target's space, rotation, size (the source's, a width, or width × height in metres) and depth; **Snap to target** puts it back on the target's nearest point and normal; its source and look as the material tab's; **Select in scene** frames it with the debug camera. Another material, source kind or text pool places the decal again under the same id. A decal placed by code is edited live only.
- **Undo, redo and saving:** each change is one undo entry. The Æ menu's **Save scene** (Ctrl+S, ⌘S) writes a material's edited decals into the scene JSON's entry for that material (a material the scene JSON lists; another one keeps its edits, named in a warning), and a scene JSON decal's edits into the scene's own entry's `decals`, merged by id (`null` takes back a file's `up`, `size` or `depth`). Until you save, the edits are kept in localStorage over reloads.

### A surface or a source of your own

- **A surface** a projected decal should follow better than a clipped mesh (water, a cloth, your own heightfield): `registerDecalSurfaceProvider({ id, matches, writePatch, isLoaded?, loadAsync? })`, asked before the mesh projection, newest first. Register it from the code that spawns the first decal on it (or a feature's install), never at a module's load. The terrain block's provider is the example (`registerTerrainDecalSurface()`).
- **A source** other than an atlas cell: `registerDecalSource({ kind, resolve })`, its type added to `DecalSourceMap` (`declare module 'aekasha/decals'`). The engine's `TEXT` source ([Text decals](#text-decals)) is one, registered with its first decal; a kind can load its code on first use, give its own scene pools and shape its patch (`isLoaded`, `loadAsync`, `getPool`, `shapePatch`).

### A mesh JSON's `renderOrder`

Any mesh draws in its pass by `renderOrder` (a mesh JSON's `props.renderOrder`, `createMeshEntity`'s `renderOrder`; default 0), kept by its LOD's swaps and fades. The bands: **terrain 0, decals 10, other transparents 20 and up**, so a decal draws over the ground and under water or particles. A pool's decals are at 10 (its `renderOrder`).

## Set-up and parameters

`createDecalPool` (`aekasha/decals`):

| Option                         | What it is                                                                                                                                                           | Default         |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `id`                           | The pool's id, also its merge group's                                                                                                                                | –               |
| `material`, `atlas`            | A decal material the scene lists; the atlas of the `ATLAS` sources that name none                                                                                    | –, none         |
| `maxDecals`                    | The most decals at once; past it the oldest's place is taken                                                                                                         | 128             |
| `maxPatchVertices`             | Every slot's reserve in the batch: 169 is a 13 × 13 grid window. A grid surface's larger window skips grid lines (warned); a mesh decal past it grows the batch once | 169             |
| `lift`                         | A patch's lift along the surface's normals (m)                                                                                                                       | 0.005           |
| `fifoFade`                     | How many of the oldest decals fade by their place in line                                                                                                            | `maxDecals / 8` |
| `renderOrder`, `receiveShadow` | The decals' draw order; shadows received (they never cast)                                                                                                           | 10, true        |
| `transparentOrder`             | A `BLEND` pool's order: `JOIN` (the newest on top) or `DEPTH` (back to front)                                                                                        | `JOIN`          |
| `randomStream`                 | The named stream a cell list and a missing rotation draw from                                                                                                        | `decals`        |

A spawn (`spawnDecal`, `spawnDecalAsync`): `target`, `position` and `normal` (world space), `source`, `size` (a pair, or a width with the cell's aspect; default its `physicalSize`), `rotation`, `depth`, `color` (× the material's colour), `opacity`, `lifetimeSec`, `fadeSec` (1 s).

A placed decal (`createDecalEntityAsync`, a scene JSON's `decals`):

| Field                                                                          | What it is                                                                                       | Default                          |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | -------------------------------- |
| `target`                                                                       | The entity it's on (code: its id; JSON: its app id)                                              | –                                |
| `position`, `normal`                                                           | Its centre and its plane's normal                                                                | –                                |
| `space`                                                                        | Code only: `TARGET` (the target's space) or `WORLD` (turned into the target's at the call)       | `TARGET`                         |
| `up`, `rotation`                                                               | The cell's top along `up` on its plane, then turned by `rotation` (radians, counter-clockwise)   | The target's +y, 0               |
| `source`                                                                       | `{ kind: 'ATLAS', atlas, cell }` (the JSON's `atlas` required); a list's cell drawn once; a text | –                                |
| `size`, `depth`                                                                | Metres (a pair or a width); the projection's reach                                               | The cell's size, its larger side |
| `material` or `pool`                                                           | The scene's pool for that material draws it, or the pool given (code); a text needs neither      | – (one of them)                  |
| `color`, `opacity`                                                             | × the material's colour; 0..1                                                                    | White, 1                         |
| `id`, `entityOpts` (JSON); `appId`, `disabled`, `userData`, `debugData` (code) | Its app id and entity options                                                                    | –                                |

A material decal (a material JSON's `decals`, `MatProps.decals`):

| Field                  | What it is                                                                        | Default  |
| ---------------------- | --------------------------------------------------------------------------------- | -------- |
| `source`               | `{ "kind": "ATLAS", "atlas", "cell" }`: one cell; a text (below); or baked decals | –        |
| `uv.set`               | The mesh's UV set: 0 `uv`, 1 `uv1`, up to 3                                       | 0        |
| `uv.center`, `uv.size` | Its centre and size in UV units                                                   | –        |
| `uv.rotation`          | Radians, counter-clockwise in UV space (u right, v up)                            | 0        |
| `opacity`, `color`     | × the cell's opacity, × its albedo                                                | 1, white |
| `normalStrength`       | × the cell's normal XY (0: the surface's normal shows through)                    | 1        |
| `roughness`            | Its roughness; `null` the cell's                                                  | `null`   |
| `emissive`             | The colour it emits; `null` none, covering the material's emissive by its opacity | `null`   |

A material JSON's `decalsSource` (`MatProps.decalsSource`): the decals a `BAKED` decal was baked from, as `decals`; never built, dropped by a production gather.

A baked source (`{ kind: 'BAKED', … }`, a material decal's; the decal's `uv` is `{ set, center: [0.5, 0.5], size: [1, 1] }`, its own `roughness` and `emissive` refused):

| Field           | What it is                                                                                                     | Default                     |
| --------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `albedo`        | A texture's id: the colour (sRGB) premultiplied by the coverage, the coverage in A                             | –                           |
| `normalRough`   | A texture's id: RG the normal's XY in the UV set's tangent space, B roughness, A metalness, each premultiplied | None: the material's show   |
| `emissive`      | A texture's id: the light the decals emit, premultiplied                                                       | None: covers the material's |
| `emissiveScale` | × the emissive texture (an 8-bit texture stored over its brightest value)                                      | 1                           |

`bakeMaterialDecalsAsync` (`aekasha/decals`):

| Option         | What it is                                                                         | Default    |
| -------------- | ---------------------------------------------------------------------------------- | ---------- |
| `id`           | The bake's id: its textures are `<id>.albedo`, `<id>.normalRough`, `<id>.emissive` | –          |
| `decals`       | 1 to 8 material decals (no `BAKED` one)                                            | –          |
| `geometry`     | The mesh's geometry, with every UV set the bake and its decals name                | –          |
| `type`         | The material's type: the outputs its sockets read (`BASIC`: no `normalRough`)      | `STANDARD` |
| `uvSet`        | The UV set the textures are laid out in, 0-3, without overlapping islands          | 0          |
| `size`         | Texels, a number (square) or `[width, height]`                                     | 1024       |
| `matrixWorld`  | Where the mesh stands: only a decal reading the world position cares               | Identity   |
| `isPersistent` | Never released with its scene                                                      | false      |

A text decal's source (`{ kind: 'TEXT', … }`; a placed decal's, a pool's and a material decal's):

| Field                         | What it is                                                                                                                            | Default                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `text`, `font`                | The text (`\n` breaks a line); a loaded `*.font.json`'s id                                                                            | –                          |
| `fit`                         | `CONTAIN` (the whole text in the box), `WIDTH` (the box's width), `NONE` (at `fontSize`)                                              | `CONTAIN`                  |
| `align`                       | Each line across the box: `LEFT`, `CENTER`, `RIGHT` (the lines are centred up and down)                                               | `CENTER`                   |
| `fontSize`                    | Metres per em (a material decal's: UV units per em): the size with `fit: 'NONE'`, and the decal's default size (the text's box at it) | 0.1                        |
| `lineHeight`, `letterSpacing` | Em                                                                                                                                    | The font's, 0              |
| `color`                       | The paint's colour (a CSS colour or `{ r, g, b }` 0-255); the decal's own `color` tints it and the outline                            | White                      |
| `outline`                     | `{ width, color }`: an edge around the glyphs, `width` em, at most the font's reach (0.45 × `pxRange` ÷ `size`)                       | None (`width` 0.05, black) |
| `wear`                        | `{ amount, scale, edge, seed }`: a seeded noise eats the paint from the edges in                                                      | None                       |
| `paint`                       | `{ thickness, roughness, metalness }`: the paint's surface; `thickness` the slope of a bevel 0.04 em wide                             | Flat, 0.6, 0               |
| `stencil`                     | `{ width, spacing, offset }`: unpainted bars across the text, em                                                                      | None                       |
| `emissive`                    | `{ intensity, color }`: the fill glows                                                                                                | None                       |
| `blend`                       | Projected only: `BLEND` (soft, sorted) or `CUTOUT` (`alphaTest` 0.5, the opaque pass); part of the pool's choice                      | `BLEND`                    |

The effects' fields:

| Field                | What it is                                                                                                               | Default    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------- |
| `wear.amount`        | How much is worn, 0..1: up to 0.16 em deep where the noise peaks, so from about 0.6 its peaks take a bold stroke through | 0.4        |
| `wear.scale`         | The noise's cells per em: larger is finer chipping                                                                       | 6          |
| `wear.edge`          | How much it keeps to the edges, 0..1: 0 wears the strokes evenly, 1 only from their edges                                | 0.6        |
| `wear.seed`          | An integer: two decals of one text wear alike unless seeded apart                                                        | 0          |
| `paint.thickness`    | The bevel's slope (0 flat, 1 at 45°), lit by a normal from the field; given (even 0), the shader has the bevel           | None: flat |
| `paint.roughness`    | The paint's roughness, 0..1 (the material's own under it shows where there's no paint)                                   | 0.6        |
| `paint.metalness`    | 0..1                                                                                                                     | 0          |
| `stencil.width`      | A gap's width, em                                                                                                        | 0.08       |
| `stencil.spacing`    | From a gap to the next, em (more than `width`)                                                                           | 0.6        |
| `stencil.offset`     | The first gap's centre from the box's left edge, em                                                                      | 0          |
| `emissive.intensity` | 0 or more; past 1 brighter than its colour (bloom)                                                                       | 1          |
| `emissive.color`     | The glow's colour                                                                                                        | The fill's |

`createTextDecalPool` (`aekasha/decals`): `createDecalPool`'s options but `material`, `atlas` and `attributes`, plus `font` (loaded), `blend` (`BLEND`) and `effects` (the effects its shader is built with: `wear`, `thickness`, `stencil`, `emissive`; none by default). `maxDecals` 128, as a pool's; a placed text decal's scene pool has 1024 places.

The decal material (`setupDecalMaterial`, `aekasha/toolkit/terrain`; a material JSON's `staticDefines` and `inputs`, over the toolkit's TSL file `materials/decal/decal.tsl.ts`), what projected decals draw with:

| Setting                                    | What it is                                                                                                                   | Default (toolkit JSONs)         |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `mode`                                     | `BLEND` or `CUTOUT` (the render state above; `params` give `alphaTest` and the polygon offset's numbers)                     | `BLEND`                         |
| `edgeFade`                                 | `UV1`: the opacity fades by the second UV set at each edge; `NONE`                                                           | `UV1`                           |
| `wet`, `frost`, `rainOcclusion`            | Wet by the surface conditions (`FULL`: puddles in the puddle mask, ripples; `SIMPLE`; `NONE`), frost, `NORMAL_Y` or `MAP`    | `FULL`, on, `NORMAL_Y`          |
| `albedoAlpha`, `normalRough`               | The atlas's slots (`{ "texture": "decalsGround.albedoAlpha" }`)                                                              | –                               |
| `ripples`, `snow`                          | The ripple atlas (`rippleAtlas`); a snow set (`{ "textureSet": "snow01" }`) to cover the decal as the snow covers the ground | `rippleAtlas` (ground); no snow |
| `tint`, `opacity`                          | × the albedo (`"#666666"`), × the opacity                                                                                    | White, 1                        |
| `normalStrength`, `roughnessScale`         | × the normal's XY (0 flat), × the roughness                                                                                  | 1, 1                            |
| `edgeFade` (input)                         | The fade's width at each side, a share of `uv1` (`[u, v]`; 0: none on that axis)                                             | `[0.1, 0.1]`                    |
| `puddleDepth`, `puddleResponse`            | How far below flat a full mask lowers the relief; how readily water stands                                                   | 0.5, 0.5                        |
| `porosity`, `wetDarkening`, `wetRoughness` | The decal's own wet response                                                                                                 | 0.5, 0.5, 0.2                   |

## Variations

- **`CUTOUT` instead of `BLEND`:** opaque, no sorting, no blending: cheaper wherever decals pile up, and the only mode for a `BAKED` merge group. Its edge is the alpha test's (softened by alpha to coverage under MSAA), so soft stains and wet patches look cut out; prints and solid stains don't. **A hairline cell all but vanishes as `CUTOUT`** (a crack's or a leak's thin lines are under the 0.5 cut, without MSAA and in the far mips): draw cracks and leaks as `BLEND`. A pool's FIFO and lifetime fades erode a `CUTOUT` decal's shape rather than fading it.
- **A material decal instead of a placed one:** for a mark every copy of a prop shares (a stamp on every crate, wear on every panel), a material decal costs no place, no draw and no rebuild, and can't come loose from a moving mesh; it pays its fetches on all the material's pixels and needs the mesh's UVs to suit it. A placed decal for one object's own mark, in metres, whatever its UVs.
- **Variety without repetition:** several cells from one generator with other seeds (the toolkit's `stain01` / `stain02`, `crack01` / `crack02`), given to a spawn as a list; each spawn's own rotation does the rest. 128 copies of one boot print showed no repetition.
- **A tint, not another atlas:** a decal's albedo replaces its surface's, so a decal reads only on surfaces it suits ([Pitfalls](#pitfalls-and-checklist)). Tint it to its surface: a spawn's or placed decal's `color`, a material decal's `color`, or a decal material JSON of your own with `"tint"` (a copy of the toolkit's JSON with its own id and the input `"tint": "#d2ad7c"`, and beside it the two-line TSL file an app material JSON needs: `export const setup = setupDecalMaterial;` from `aekasha/toolkit/terrain`; its `tslFile` resolves from `src/app/`). Another atlas cell only when the shape differs too.
- **Decals on structures:** `decalsStructure` (leaks, formwork marks, cracks, stains) on walls and props: placed decals (a wall's leak, a crate's crack), material decals (the same stain on every panel), or a decal set exported from Blender ([Terrain decals](hub:techniques/terrain-decals#variations)). See [Structure materials](hub:techniques/structure-materials).
- **Glowing marks:** a material decal's `emissive` (a hot scorch, a lit sign's symbol) glows by its opacity; with `null` on an emissive material, the decal covers the glow where it lies.
- **A text decal instead of a text:** a text (`createText`, `PLANE`) floats in front of a surface, unlit, and doesn't follow its shape; a text decal is painted on: lit and shadowed with the surface, wrapped round a barrel or a rock, worn, raised or stencilled, and moved with its target. A text is the choice for a label or a sign that should read in any light, or text that changes every frame (a text decal's change is a rebuild).
- **Baked material decals instead of live ones:** a material whose decals are settled (many of them, or text) costs 2-3 fetches baked whatever their number, against 2 per atlas decal everywhere and a text decal's lookup in its rect live; it needs a UV set without overlaps and textures of its own (VRAM, download), can't move a decal without a rebake, and bakes a text decal without raised paint flat. Keep them live while placing them or when they change during play ([Baking material decals](#baking-material-decals)).
- **A material text decal instead of a placed one:** a stamp every copy of a prop carries (a lot number on every crate) costs no place, no draw and no rebuild, and its lookup runs only inside its rect; a placed text decal for one object's own text, in metres, whatever its UVs.
- **Signs:** a worn stencil (`wear` and `stencil` together: the noise eats the cut pieces too), a raised number plate (`paint.thickness` with a dark `outline`), a glowing sign at night (`emissive` past 1 under a bloom pass, the showcase's night view). A `CUTOUT` text over a busy surface reads crisper than `BLEND` and sorts with nothing.

## Pitfalls and checklist

- [ ] `decals()` after `merging()` in `features`; `surfaceConditions()` for the decal materials' wet response.
- [ ] A projected decal's material listed in the scene JSON (a JSON placed decal's is added by the gather); the pool made after the scene's load.
- [ ] A mesh decal's `normal` given; `spawnDecalAsync` (or one awaited at the load) before the first `spawnDecal` on a mesh.
- [ ] A decal tinted to its surface, checked on that surface.
- [ ] A material decal's mesh has UVs that suit it (below).
- [ ] Text decals: `text()` before `decals()` in `features`; the font loaded (the scene's `fonts`) and holding the text's characters.
- [ ] Baked decals: a UV set without overlaps, the decals placed in it; `yarn assets` run after the export.
- **A decal drawn on a thin wall's back face too:** the projection reaches `depth` (half each side of the centre; default the decal's larger side) along the normal. Set `depth` under the wall's thickness (`textShowcase`'s 0.25 m wall: 0.2).
- **A pale or wrong-coloured decal:** its albedo replaces the surface's. A crack's light-concrete albedo reads pale on a darker or coloured surface: darken it by its `color` (`textShowcase`'s cracks: `#3a332c`, `#46403a`).
- **A material decal tinted or darkened by the mesh:** three multiplies the vertex colours and an instance's colour in after the material's colour, the decal's included.
- **A material decal shown twice, stretched or missing:** it lies in the mesh's UV space, so a mirrored or overlapping UV island shows it twice, a squeezed island stretches it, and a face with no UV area under its rect doesn't show it. A box's every face has the whole UV square, so a decal shows on each face. Use another UV set (`uv.set`) laid out for it, or a placed decal.
- **A material decal gone after code set a socket:** setting `colorNode`, `normalNode`, `roughnessNode` or `emissiveNode` after the material's creation replaces the layer's. Set them in a TSL file's `setup` instead: the decals go over it.
- **A material decal not drawn from code:** call `ensureMaterialDependencies(props)` before `createMaterial(props)` (its layer's code and the atlas slots load there; without it the material is built without its decals, warned). A streaming cell's inline mesh material isn't seen by the load: list the material.
- **A placed decal left behind:** a target moved by writing its Object3D directly (not through its ECS transform or its body) isn't seen: call `updateDecalEntity` with its placement.
- **A placed decal lagging a fast-turning target:** a rebuild is its patch made again, at most 8 a frame. Many placed decals on one moving target lag it; a material decal doesn't.
- **Z-fighting** (a decal breaking up or vanishing at a distance): the polygon offset is on in both modes (factor −1, units −4); a JSON's `params` that set them to 0 turn it off. A logarithmic depth buffer writes the fragment's depth, which the polygon offset doesn't move.
- **Dark or bright fringes, mip bleeding:** the cell's padding (16 px at 2K) protects levels 0-4, and a texel's RGB under opacity 0 still bleeds in: give the albedo over the whole cell.
- **Sorting with other transparents:** keep the bands (terrain 0, decals 10, other transparents 20 and up). A pool draws all its members at one place in the order, so its decals share its `renderOrder`.
- **A thin `CUTOUT` strip thinning out in the distance:** under two pixels tall, alpha to coverage drops it. Use `BLEND` for decals seen far off.
- **A hitch on a pool's first spawns:** its first `maxDecals` spawns each make an entity, and the first mesh decal loads its code; spawn a few (or await `spawnDecalAsync` once) at the scene's load if it shows.
- **A full pool of placed decals:** a placed decal holds its place, so a pool whose places are all held refuses spawns (`null`, warned once). Give placed decals their own pool, or let them use the scene's pool for their material.
- **A text decal not drawn, "loads its code on first use":** `spawnDecal` and `resolveDecalSource` throw for a `TEXT` source before its code is in: use `spawnDecalAsync` (once is enough) or `createDecalEntityAsync`. Without `text()` before `decals()` in `features` there is no `TEXT` source at all.
- **A text decal's font not loaded:** list it in the scene's `fonts` (a scene JSON decal's and a scene material's are added by the gather) or `await loadFontAsync(id)` before a decal from code. A character the atlas lacks draws its fallback (`?`), warned: with `collectFromScenes` the gather collects a JSON decal's characters (run `yarn assets --only <id>` when it says the font is stale); text from code needs its characters in the font's `chars`.
- **A thin outline or a shallow bevel:** an outline's width is clamped to the font's reach (0.45 × `pxRange` ÷ `size` em: 0.075 for the toolkit's fonts at `pxRange` 8), warned once a font; a font with a larger `pxRange` (`plexSansDisplay`, 16) reaches 0.15 em.
- **"isn't built for the text decal effect":** a pool's shader has the effects it was made with; a placed decal's pool is chosen by its effects when it's placed. Place the decal again to add an effect, or give `createTextDecalPool` the `effects` its decals use.
- **A curved text decal warned about its grid:** a cell holds at most 4 glyphs; a small font size in a large box puts more in one (the extra are dropped, warned). Give the text a box nearer its size, or a larger `fontSize`.
- **A curved text decal clipped or doubled:** as an atlas decal's, its `depth` must reach the surface curving back across the box (the showcase's barrel and rock: 0.6) and stop short of the far side.
- **A material text decal stretched:** it takes the UVs as evenly scaled; on a squeezed UV island the text squeezes. Give it a UV set laid out for it.
- **Text decals slow on WebGL2:** about 0.04 ms of GPU time per decal there (2.6 ms for 64), on both paths: [`i145`](hub:issues/text-decals-webgl2-gpu-cost). Keep their count down, or prefer a material's text decal for a stamp many props share.
- **A baked decal on the wrong face, or its normal wrong on some faces:** the bake's UV set has overlapping islands (a texel is baked for one of them and read by all). The Bake folder warns with the share that overlaps; bake into a set without overlaps (`uv1`).
- **A baked text decal flat where it was live:** a decal without a normal of its own (a text decal without `paint.thickness`) bakes a flat one, so the material's normal map no longer shows through it. Give it a little raised paint, or keep it live.
- **A baked decal's edges blocky up close:** it's antialiased per texel of the bake. Bake larger (2048²), or give the UV set more texels where the decals are.
- **A baked decal's edit not showing:** the baked material draws its `BAKED` decal, not `decalsSource`. "Edit the source decals", bake and export again (Overwrite), then `yarn assets`.
- **"An earlier export's files are there":** the export never overwrites a file without Overwrite ticked.
- **`yarn build` failing on a baked texture:** its PNG has no encoded output yet; run `yarn assets` (it encodes it and records it in `assets.lock.json`).

## Template file and example asset ids

- **The template:** none (no Blender file: see [Terrain decals](hub:techniques/terrain-decals#template-file-and-example-asset-ids) for the decal set template).
- **`textShowcase`'s Decals station** (`/?isDebug=true&startScene=textShowcase&textShowcaseStation=decals`, its code `src/app/scenes/textShowcase/textShowcaseDecals.ts`): the scene JSON's placed decals on a crate, a barrel and a wall (a leak, formwork marks, cracks, a stain from a list, a leak wrapped round the barrel), a crack placed by code on a box turned on the step clock, and beside them material decals (`?textShowcaseStation=materialDecals`): the JSON's `textShowcaseDecalStamped` crate (on every face), `textShowcaseDecalPanel` (two atlases, a turned scorch over its glow, a tinted leak, a glowing stain) and the code's basic sign. Its text decals: `textShowcaseDecalCrateFragile` and `textShowcaseDecalWallPlate` (flat, `?textShowcaseStation=textDecals`), `textShowcaseDecalBarrelText` and the code's rock with KM 116 (curved, `curvedTextDecals`), the effects panel `textShowcaseDecalEffectsPanel` with DANGER plain, worn, thick, stencilled and glowing (`textDecalEffects`, and `textDecalEffectsNight` at 22:00), the material `textShowcaseDecalSerial` on three crates (`materialTextDecals`) and STAFF ONLY on the code's sign. Its baked decals (`bakedMaterialDecals`, behind the material decals' panel; `textShowcaseDecalCrates.ts`): a code-made crate geometry with a `uv1` of its faces in a 3 × 2 grid, `textShowcaseDecalCrate8` (eight decals in `uv1`: four atlas cells, four texts, one glowing) and its baked twin `textShowcaseDecalCrate8Baked` (its textures in `scenes/textShowcase/textures/`); the measurement case `?textMeasure=decalBake`. The scene runner's variants of the same names.
- **Pools:** `terrainBlockTest`'s decal walk (boot prints in a pool of 128, `?tbtDecals=blend|cutout|off`) and `terrainShowcase`'s player footprints, on terrain blocks ([Terrain decals](hub:techniques/terrain-decals)); the bench `devTools/bench/terrainBlockTestDecals.ts`.
- **The toolkit:** the atlases `decalsGround`, `decalsStructure`; the materials `decalsGround_blend`, `decalsGround_cutout`, `decalsStructure_blend`, `decalsStructure_cutout`.
- **The API:** `decals`, `createDecalPool`, `spawnDecal`, `spawnDecalAsync`, `spawnDecalPatch`, `resolveDecalSource`, `createDecalEntityAsync`, `updateDecalEntity`, `registerDecalSurfaceProvider`, `registerDecalSource`, `createTextDecalPool` and the `TextDecal*` types, `bakeMaterialDecalsAsync` and `MaterialBakedDecalSource` (`aekasha/decals`); `loadFontAsync` (`aekasha/text`); `ensureMaterialDependencies`, `MatProps.decals` and `MatProps.decalsSource`, `MeshProps.renderOrder` (`aekasha`); `setupDecalMaterial`, `defineDecalGenerator`, `bakeDecalGenerator` and the nine generators (`aekasha/toolkit/terrain`); the scene JSON's `decals` and a material JSON's `decals`.
