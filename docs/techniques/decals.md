# Decals

Unique detail on any surface: a crack on a crate, a leak down a wall, a hazard stain on a panel, footprints, bullet holes, scorch marks. Ækasha's decals are the `decals()` feature (`aekasha/decals`), in three kinds:

- **Pools** stamp decals during play: a footprint, an impact, a mark that comes and goes. A pool draws all its decals as one render object and recycles the oldest when it's full.
- **Placed decals** stay on their target: an entity kept on a mesh, from code (`createDecalEntityAsync`) or from a scene JSON's `decals`, its patch rebuilt when the target moves or turns.
- **Material decals** are part of a material: a material JSON's `decals`, placed in its meshes' UV space. Every mesh drawn with the material carries them, with no mesh, draw or CPU of their own.

The first two project a cell of a decal atlas onto the target's surface and draw it in a decal material (the toolkit's). The third samples the same atlases inside the material. Decals on terrain blocks (decal sets made in Blender, decals that follow a block's own grid, tyre ribbons and trails) are [Terrain decals](terrain-decals.md).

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

## Best for

|                      | Good fit                                                                                                                                                                               | Poor fit                                                                                                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Art style            | Any: photoreal from scanned decals (ambientCG), stylized from the generators or hand-painted atlases                                                                                   | –                                                                                                                                                                       |
| Game type and camera | **Every camera.** First and third person gain most (close-up, unique detail: the marks a player leaves, the wear on props). Top-down: scorch marks and stains read strongly from above | Thousands of overlapping `BLEND` decals in one spot (overdraw): use `CUTOUT`. A material decal on a material that covers most of the screen pays its fetches everywhere |
| World size           | Any: a pool holds a fixed number of decals and recycles the oldest; a placed decal belongs to its scene                                                                                | Detail that covers a whole surface evenly: that's a material's job (a texture, a layer), not a decal per square metre                                                   |

## Performance

- **Fetches per pixel** (the [formula](README.md#the-performance-formula)): the decal material samples both slots once, `P` = 2: **2**, only where a projected decal lies, on top of its surface's own. Wet effects add `W` as on the ground (2 for ripples where water stands while it rains; 1 with `rainOcclusion: 'MAP'`; a snow set's `P` when a material adds `snow`).
- **A material decal** samples its atlas's two slots (one on a `BASIC` material, which has no normal) on **every pixel of every mesh drawn with the material**, inside its rect or not: the rect is a mask, not a branch, so the fetches are uniform. A material with 4 decals pays 8 fetches more everywhere. The placement, its trig and the cell UV are computed once per decal for both samples. Bindings: each atlas a material's decals use binds its slots once (two decals of one atlas add two bindings, not four), against the stage's 16 ([the binding budget](README.md#the-performance-formula)). Without `decals` (or with `[]`) the material's shader is byte-identical to one built without the feature.
- **`BLEND` against `CUTOUT`:** `BLEND` draws in the transparent pass, sorted, and blends every pixel it covers, transparent corners included; `CUTOUT` draws in the opaque pass with the depth test, no sort. Overlapping decals shade a pixel once each in both modes, but only `BLEND` blends: a pile of soft decals in one place is the overdraw case.
- **Draw calls:** a pool is one `BATCHED` merge group: **one render object for every decal**, which is one multi-draw on WebGL2 and a draw per decal on WebGPU (three r187 merges only instances of one geometry, and every patch is its own). The win is the CPU's: render objects, not draws. A placed decal is a place in a pool (its material's scene pool when none is given), so placed decals of one material are one render object too. A material decal draws nothing of its own.
- **Measured** (`terrainBlockTest`'s decal walk and `devTools/bench/terrainBlockTestDecals.ts`; Windows Chrome 157, AMD RDNA 3; rerun on the engine's pools within noise): 128 footprints and 64 track segments are 2 render objects (192 drawn as their own meshes). The CPU frame at a walk's rate: 0.75 ms against 1.74 (WebGPU), 0.61 against 1.66 (WebGL2). The spawns and fades (66 footprints and 86 segments a second): 0.05 ms a frame, p90 0.10. WebGL2's GPU time is the same as separate meshes at a walk's rate (0.56 ms the whole render) and 5 % more under constant rewrites (0.59). The batch's buffers stayed the same size over 10 minutes of 60 spawns a second.
- **The spawn's cost:** a spawn allocates nothing: its patch is written into its place's own arrays. On a mesh, three's `DecalGeometry` clips every triangle of the target mesh against the decal's box: fine on props, costly on a large or dense mesh. Its code loads with the first mesh decal (an `import()`): `spawnDecalAsync` waits for it, `spawnDecal` throws until it's there. A placed decal is rebuilt the same way when its target moves, at most 8 a frame (the rest wait their turn): a hundred decals on a turning prop take a dozen frames to follow it.
- **Atlas VRAM:** UASTC is 8 bits a texel, so a 2K slot with mips is 5.6 MB and an atlas of two slots 11.2 MB. `decalsGround` (2048²) 5.59 MB a slot, `decalsStructure` (2048 × 1024) 2.79 MB a slot; on disk 0.89 + 1.00 MB and 0.32 + 0.23 MB.
- **Measured GPU time** in the terrain gallery's Decals stage ([how](README.md#how-the-figures-are-measured): RDNA 3, WebGPU, 1920 × 1080; the block's own GPU ms, the frame less the frame without it): a quad per cell of both atlases (24 decals, unmerged, 24 draws) on a block and a wall, `BLEND` 0.16 ms and `CUTOUT` 0.14 with the ground they lie on, 0.14 and 0.12 from a third person's camera; the block without decals 0.16. A decal costs its 2 fetches where it lies, so its GPU time follows its covered area, not its count; the count is CPU (pool them).

## Maps

The `DECAL` packing: two textures, the same channels for imported and generated decals, for every kind.

| Slot          | Channels                                     | Colour space | Codec (profile `hero`)     | Fill (a cell without a source) |
| ------------- | -------------------------------------------- | ------------ | -------------------------- | ------------------------------ |
| `albedoAlpha` | RGB albedo, A opacity                        | sRGB         | UASTC (`baseColor` slot)   | Transparent black              |
| `normalRough` | RG normal XY, B roughness, A **puddle mask** | Linear       | UASTC, RDO 1 (`data` slot) | `[0.5, 0.5, 1, 0]`: flat       |

- **The atlas** is an ordinary texture atlas ([Asset optimization](asset-optimization.md)): a `*.textureAtlas.json` with the two slots, cells placed by `rect` (the padding inside it) on the packer's 64 px grid, so the mip chain keeps levels 0-4. A cell's `data` is free-form, passed through to the cell table: the toolkit's cells give `physicalSize` (metres: a projected decal's default size), `tileAlong` (`U` for a strip that repeats along its length, else `NONE`), `opacitySource` (`MAP`, `HEIGHT`, `CONSTANT`, `GENERATED`) and, for a generated cell, its recipe (`generator`, `seed`, `params`).
- **Opacity:** an opacity map when the decal has one (AsphaltDamage001), else derived in the pack recipe from the height or the colour with `remap: [t0, t1]`, a soft threshold (the tyre tracks: the inverted height, so the grooves are opaque and the tread's tops show the ground through). **Check a scan's height range at the cell's size first:** a faint map (ambientCG's leaks: 97 % of the texels under 0.03 at 480², a few thin streaks brighter) remapped over its full range (`"auto"`) leaves the decal nearly transparent, and the downsample to the cell averages its thin streaks away; remap to about its 99th percentile there instead (`decalLeak01`'s `[0, 0.05]`; values past it clamp, after the resize, so a streak keeps some width).
- **The puddle mask:** where water collects first, 1 in a rut or a print's heel, 0 for most decals. The decal material treats it as a relief under the puddles of the [wet response](wet-dry-surfaces.md): a full mask fills from a puddle level of 0.1, an unmasked texel never. A material decal doesn't read it (it takes its material's wet response, if any).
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

Not on this page: a decal here is placed by code or JSON. Making a cell's maps in Blender is above ([Your own decals](#your-own-decals)); a terrain block's decal set laid out in Blender is [Terrain decals](terrain-decals.md#blender-step-by-step).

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
- **The target** is any plain mesh (not instanced, batched or skinned: those throw). A terrain block's mesh conforms to the block's own grid once `registerTerrainDecalSurface()` (`aekasha/toolkit/terrain`) is called ([Terrain decals](terrain-decals.md#runtime-decals-on-blocks)).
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

### A surface or a source of your own

- **A surface** a projected decal should follow better than a clipped mesh (water, a cloth, your own heightfield): `registerDecalSurfaceProvider({ id, matches, writePatch, isLoaded?, loadAsync? })`, asked before the mesh projection, newest first. Register it from the code that spawns the first decal on it (or a feature's install), never at a module's load. The terrain block's provider is the example (`registerTerrainDecalSurface()`).
- **A source** other than an atlas cell: `registerDecalSource({ kind, resolve })`, its type added to `DecalSourceMap` (`declare module 'aekasha/decals'`). Text decals (p397) add `TEXT` this way.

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

| Field                                                                          | What it is                                                                                     | Default                          |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | -------------------------------- |
| `target`                                                                       | The entity it's on (code: its id; JSON: its app id)                                            | –                                |
| `position`, `normal`                                                           | Its centre and its plane's normal                                                              | –                                |
| `space`                                                                        | Code only: `TARGET` (the target's space) or `WORLD` (turned into the target's at the call)     | `TARGET`                         |
| `up`, `rotation`                                                               | The cell's top along `up` on its plane, then turned by `rotation` (radians, counter-clockwise) | The target's +y, 0               |
| `source`                                                                       | `{ kind: 'ATLAS', atlas, cell }` (the JSON's `atlas` required); a list's cell drawn once       | –                                |
| `size`, `depth`                                                                | Metres (a pair or a width); the projection's reach                                             | The cell's size, its larger side |
| `material` or `pool`                                                           | The scene's pool for that material draws it, or the pool given (code)                          | – (one of them)                  |
| `color`, `opacity`                                                             | × the material's colour; 0..1                                                                  | White, 1                         |
| `id`, `entityOpts` (JSON); `appId`, `disabled`, `userData`, `debugData` (code) | Its app id and entity options                                                                  | –                                |

A material decal (a material JSON's `decals`, `MatProps.decals`):

| Field                  | What it is                                                                        | Default  |
| ---------------------- | --------------------------------------------------------------------------------- | -------- |
| `source`               | `{ "kind": "ATLAS", "atlas", "cell" }`: one cell                                  | –        |
| `uv.set`               | The mesh's UV set: 0 `uv`, 1 `uv1`, up to 3                                       | 0        |
| `uv.center`, `uv.size` | Its centre and size in UV units                                                   | –        |
| `uv.rotation`          | Radians, counter-clockwise in UV space (u right, v up)                            | 0        |
| `opacity`, `color`     | × the cell's opacity, × its albedo                                                | 1, white |
| `normalStrength`       | × the cell's normal XY (0: the surface's normal shows through)                    | 1        |
| `roughness`            | Its roughness; `null` the cell's                                                  | `null`   |
| `emissive`             | The colour it emits; `null` none, covering the material's emissive by its opacity | `null`   |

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
- **Decals on structures:** `decalsStructure` (leaks, formwork marks, cracks, stains) on walls and props: placed decals (a wall's leak, a crate's crack), material decals (the same stain on every panel), or a decal set exported from Blender ([Terrain decals](terrain-decals.md#variations)). See [Structure materials](structure-materials.md).
- **Glowing marks:** a material decal's `emissive` (a hot scorch, a lit sign's symbol) glows by its opacity; with `null` on an emissive material, the decal covers the glow where it lies.

## Pitfalls and checklist

- [ ] `decals()` after `merging()` in `features`; `surfaceConditions()` for the decal materials' wet response.
- [ ] A projected decal's material listed in the scene JSON (a JSON placed decal's is added by the gather); the pool made after the scene's load.
- [ ] A mesh decal's `normal` given; `spawnDecalAsync` (or one awaited at the load) before the first `spawnDecal` on a mesh.
- [ ] A decal tinted to its surface, checked on that surface.
- [ ] A material decal's mesh has UVs that suit it (below).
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

## Template file and example asset ids

- **The template:** none (no Blender file: see [Terrain decals](terrain-decals.md#template-file-and-example-asset-ids) for the decal set template).
- **`textShowcase`'s Decals station** (`/?isDebug=true&startScene=textShowcase&textShowcaseStation=decals`, its code `src/app/scenes/textShowcase/textShowcaseDecals.ts`): the scene JSON's placed decals on a crate, a barrel and a wall (a leak, formwork marks, cracks, a stain from a list, a leak wrapped round the barrel), a crack placed by code on a box turned on the step clock, and beside them material decals (`?textShowcaseStation=materialDecals`): the JSON's `textShowcaseDecalStamped` crate (on every face), `textShowcaseDecalPanel` (two atlases, a turned scorch over its glow, a tinted leak, a glowing stain) and the code's basic sign.
- **Pools:** `terrainBlockTest`'s decal walk (boot prints in a pool of 128, `?tbtDecals=blend|cutout|off`) and `terrainShowcase`'s player footprints, on terrain blocks ([Terrain decals](terrain-decals.md)); the bench `devTools/bench/terrainBlockTestDecals.ts`.
- **The toolkit:** the atlases `decalsGround`, `decalsStructure`; the materials `decalsGround_blend`, `decalsGround_cutout`, `decalsStructure_blend`, `decalsStructure_cutout`.
- **The API:** `decals`, `createDecalPool`, `spawnDecal`, `spawnDecalAsync`, `spawnDecalPatch`, `resolveDecalSource`, `createDecalEntityAsync`, `updateDecalEntity`, `registerDecalSurfaceProvider`, `registerDecalSource` (`aekasha/decals`); `ensureMaterialDependencies`, `MatProps.decals`, `MeshProps.renderOrder` (`aekasha`); `setupDecalMaterial`, `defineDecalGenerator`, `bakeDecalGenerator` and the nine generators (`aekasha/toolkit/terrain`); the scene JSON's `decals` and a material JSON's `decals`.
