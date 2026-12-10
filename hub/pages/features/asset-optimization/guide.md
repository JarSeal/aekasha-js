## How it works

- The pipeline reads every `*.texture.json` and `*.importedAsset.json` under `src/` and encodes
  what they point at into `src/public/aek-assets/`: KTX2 textures, and GLBs with meshopt (or
  Draco) geometry and KTX2 textures. A `*.font.json` becomes a distance field atlas and its
  layout (see [Text](hub:features/text#fonts)). Each output is named by a hash of its content.
- `assets.lock.json` maps each asset's source, settings and tool versions to its output. Commit
  it with the outputs: a clone then gets cache hits and never encodes.
- It runs by itself: in `yarn dev` on every save (only what the save touched), and before
  `yarn build`. `yarn assets` runs it whole, and is the only command that deletes stale outputs:
  run it before you commit asset changes. It deletes only after a run that rebuilt every asset
  (without `ktx`, or with an asset JSON that fails, it keeps them and says why).
- At runtime, the engine loads each asset's output instead of its source. The KTX2 transcoder
  turns it into whatever the device reads (BC7 on desktop, ASTC or ETC2 on mobile), in its own
  workers.

The encoder is KTX-Software's `ktx`. The pipeline downloads the pinned release into `.tools/`
the first time it needs to encode (Linux, WSL2 and macOS), and `yarn setupAssetTools` does it by
hand.

## Settings

An asset's settings live in its own JSON, under `optimize`. The toolkit's Æ symbol keeps its
Draco geometry that way:

<<< src/toolkit/models/brand/aekashaSymbol/aekashaSymbol.importedAsset.json

Shared settings live in `assets.config.json` at the repo root: defaults, profiles (`prop`,
`hero`, `compact`, `data` and your own) and rules that apply settings by path. A texture's
`slot` (`baseColor`, `normal`, `orm`, `data`, …) picks its codec and how it's resized; a GLB's
textures get theirs from the material slot that uses them.

- **UASTC** (the default): 1 byte per pixel on the GPU everywhere.
- **ETC1S**: much smaller downloads, for colour maps of distant assets.
- **`none`**: kept exact, for data read as numbers (lookup tables, splat maps).

A texture JSON can also build its image from several sources (`pack`: an ORM map from three
greyscale images, AO baked into an albedo), or be a cube (`faces`, below).

## Cube textures

A sky box's cube map is six images. A texture JSON with `faces` (+x, −x, +y, −y, +z, −z) in
place of `fileName` is encoded as one KTX2 cube, its mips made by the encoder, and a
[sky box's cube base](hub:features/sky-box#a-cube-map) shows it by its `textureId`:

<<< src/app/scenes/scene01/desertDunes.texture.json

- **ETC1S by default**, whatever the profile says: only the JSON's own `optimize.textures` names
  another codec. `none` is refused: a cube is only ever a KTX2 file.
- **1024 per face by default** (the slot's `maxSize`). The faces must be square and of one size.
- **Stored as they are**, never flipped, so `texOpts.flipY` is refused: the sky box turns a cube
  over with its own `flipY`.
- **No pass-through:** with optimization off a cube has no output. The dev server then loads its
  six faces, with a warning, and `yarn build` fails on one a shipped scene uses.

Measured on the app's desert dunes sky (Chrome, a desktop GPU, WebGPU):

| The cube              | Download | Load    | Upload (main thread) | GPU memory (texture) |
| --------------------- | -------- | ------- | -------------------- | -------------------- |
| Six 2048² PNGs        | 22.6 MB  | ~185 ms | 160-190 ms           | 134 MB               |
| ETC1S, 1024 (default) | 0.64 MB  | ~40 ms  | under 3 ms           | 8.4 MB               |
| ETC1S, 2048           | 2.09 MB  | ~128 ms | 4-5 ms               | 34 MB                |
| UASTC, 2048           | 13.5 MB  | ~1.1 s  | 4-5 ms               | 34 MB                |

UASTC isn't worth it for a sky: 6.5 times ETC1S's download and nine times its load (zstd and
the UASTC transcode). The face size matters past the texture too: the environment map the sky
lights the scene with is baked at it, 67 MB of GPU memory at 1024 and 268 MB at 2048.

## Merging a model's pieces

A level or a kit exported as many small pieces costs a draw per piece. `merge` in an imported
asset's JSON joins its static pieces into one mesh at build time:

```jsonc
{
  "id": "ruinKitLevel",
  "fileName": "./ruinKitLevel.glb",
  "merge": { "mode": "ALL", "exclude": ["door_*"] },
}
```

- **`mode`**: `BY_MATERIAL` (the default, also `"merge": true`) makes one node per glTF material,
  `__merged_<material>`, even when the file has only one; `ALL` makes one node, `__merged`. The
  engine gives an imported asset one material, so `ALL` is one draw. A scene's mesh names it like
  any node (`ruinKitLevel/__merged`), and at the origin it draws the file's layout.
- **The names** follow three's loader: `stone wall` becomes `__merged_stone_wall`, `wood.001`
  `__merged_wood001`, an unnamed material `material<index>`. Pieces with other attributes than
  the rest (one has vertex colours) can't join them: they make `__merged_2`, `__merged_3`, … and
  the run warns, naming each node's attributes.
- **Kept as they are, with their children:** the nodes `exclude` names (globs), physics nodes (a
  `colliderType` or `isPhysObj` custom property), joints and animated nodes. Skinned and
  GPU-instanced nodes and ones with a morph target or lines are kept too, with a warning. An
  excluded node keeps its name, so code still finds the doors and levers.
- Each piece's transform is baked in, a mirrored one included (it isn't drawn inside out). A
  `lodChain` is built from the merged mesh.
- The run says what it did (`merged 20 pieces into __merged (kept 3 excluded, 2 physics)`), and
  the lock entry records each merged node's pieces, vertices and triangles.
- **A file with `merge` is always written**, even with optimization off for it or for the run:
  the scenes name its merged nodes. Optimization off then means "merged, not compressed".

The trade-off: the pieces are gone as nodes, so they can't be entities, moved or picked one by
one. Keep a piece that must stay addressable out with `exclude`, or merge the pieces at runtime
instead: a [merge group](hub:features/mesh-merging) draws them as one mesh while each stays an
entity (a `merge` custom property on the nodes, or `spawnImportedAsset`'s `merge`).

::: note What it doesn't cover

- A runtime that loads the source file instead of the output has no `__merged` node: the dev
  server's fallback when the pipeline has no output (a failed encode, `ktx` missing for
  `importTextures`) and the Assets tab's "Load source files". A scene's mesh naming the
  merged node is then not created, and the load logs the geometry it couldn't find.
- `meshIndex` counts the merged file's nodes, not the source's.
- A mesh several nodes share (six pillars of one mesh) is copied into the merge once per use, so
  the merged vertices can outgrow the source's (the kit's pillars: 16.8 → 21.0 KB of GPU memory).

:::

## Animated and skinned models

A GLB's clips are cleaned up with its geometry: `optimize.animation` keeps the clips a keep-list
names (`"keep": ["Idle_Loop", "Walk_*"]`), drops the tracks that hold their node's rest pose,
removes the keys their neighbours interpolate to and bakes cubic tracks into linear ones, each on
by default (`"animation": false` keeps the clips as they are). On a 120-clip humanoid library
sampled at 30 fps with every channel keyed, that took the animation data from 15.6 MB to 2.1 MB
before any clip was dropped.

- **Skin weights** are quantized to 8 bits (`"mesh": { "weightBits": 16 }` for 16), rounded so
  each vertex's weights sum to exactly one, and the run warns for a mesh whose influences move
  more than 1 %.
- **The animation manifest**: each encoded GLB with skins or clips is described in its lock
  entry and the development data (`__animation`): its joints and animated nodes with their rest
  poses, its skins, and each clip's duration, frame rate and root motion (distance, speed, turn).

The detail: [Skins and animations](hub:techniques/asset-optimization#skins-and-animations).

At runtime, a skinned model needs the [animation feature](hub:features/animation): with it, a
spawn of the model is an animated instance with its skeleton, playing the clips of its file or of
a clip library on the same skeleton. Without it, the model spawns as plain meshes in its bind
pose, with a warning, and an animated prop stands still. The quantized positions are put back by
the skin's inverse bind matrices, not by the import, so a skinned mesh's geometry is in the
quantized space: the engine gives it bounds of its own.

## Alpha-cut textures

A mip level averages alpha, so a leaf card or an impostor's edge cut by `alphaTest` breaks up
with distance. Set `optimize.alphaCoverage` to the material's `alphaTest`, and each mip level
keeps the same share of texels past the cut as the full-size image. An exported impostor's
albedo gets it by itself.

## Texture atlases

A `*.textureAtlas.json` packs images of any size into one layout, a cell per image, and writes a
texture per slot (a map type: colour, normal, mask), all on that layout. It's for what doesn't
tile: decals, scatter cards, sprites, impostors.

```json
{
  "id": "decals",
  "size": [1024, 1024],
  "padding": 16,
  "slots": {
    "albedo": { "texOpts": { "colorSpace": "srgb" }, "optimize": { "slot": "baseColor" } },
    "normal": { "fill": [0.5, 0.5, 1], "optimize": { "slot": "normal" } }
  },
  "cells": [
    {
      "id": "tyreTracks",
      "rect": [0, 0, 512, 256],
      "sources": { "albedo": "./source/tyre.png", "normal": "./source/tyreNormal.png" }
    },
    { "id": "crack", "sources": { "albedo": "crackAlbedo" } }
  ]
}
```

- **Cells** with a `rect` stay there; the rest are packed, each at its `size` (by default its
  first source's). A source is a texture asset's id or an image. A texture asset that's only a
  cell's source (a decal's pack recipe) sets `"sourceOnly": true`: the run doesn't encode it on
  its own, and no scene can load it. A cell that doesn't fit fails the run, naming it. `data` is anything you want in the cell table (a decal's physical size).
- **`padding`** extends each cell's edges outwards, and the mip chain stops at the last level it
  keeps the cells apart (16 px keeps levels 0-4), so a cell never shows its neighbour. A slot a
  cell has no source for gets the slot's `fill` (by default transparent black).
- A slot can also be a ready-made image of the whole layout (`image`, every cell with its
  `rect`), and `mipChain: "FULL"` builds every mip level down to 1 × 1. Exported impostors use
  both (see [LOD and impostors](hub:features/lod#exporting-an-impostor)).
- **At runtime** each slot is a texture `<atlas>.<slot>` (`decals.albedo`), carrying the cell
  table. A scene lists the atlas's id in its `textures` for every slot, or a slot's id for that
  one. In code, [`getAtlasCell`](api:getAtlasCell) gives a cell's UV rect, size and `data`;
  [`sampleAtlasCell`](api:sampleAtlasCell) samples a cell with the mesh's 0..1 UVs, kept half a
  texel inside it; and [`remapUVsToAtlasCell`](api:remapUVsToAtlasCell) rewrites a geometry's UVs
  into a cell instead, so a plain material's `map` shows it. A mesh UV'd into the atlas in Blender
  needs neither.
- **A material JSON** samples a cell without code: an input
  `{ "atlas": "decals", "slot": "albedo", "cell": "crack" }` (see
  [the inputs](hub:features/toolkit#the-inputs)).

## Texture arrays

A `*.textureArray.json` builds several images into one KTX2 array texture, a layer each, all
resized to one `size`: one texture binding where a shader would otherwise need one per image.

```json
{
  "id": "groundLayers",
  "layers": ["grass", "dirt", "./source/rock.png"],
  "size": [1024, 1024],
  "texOpts": { "colorSpace": "srgb", "wrapS": 1000, "wrapT": 1000 },
  "optimize": { "slot": "baseColor" }
}
```

- **`layers`** are texture assets' ids (their source or pack, not their output) or source images,
  in layer order. `optimize` applies to every layer, and `texOpts` is the array's one sampler.
- **At runtime** a scene lists it in its `textures` like any texture, and
  [`loadTextureAsync`](api:loadTextureAsync) loads it as an array. A node material samples a
  layer by name or index with [`sampleArrayLayer`](api:sampleArrayLayer), and
  [`getArrayLayerIndex`](api:getArrayLayerIndex) gives a layer name's index.
- **A material JSON** samples a layer without code: an input
  `{ "textureArray": "groundLayers", "layer": "dirt" }`, or the layer's index (see
  [the inputs](hub:features/toolkit#the-inputs)).
- Textures that already share a size and codec can be put together at runtime instead, without
  a build step ([`buildTextureArray`](api:buildTextureArray)): KTX2 can't be resized or encoded
  in the browser.

::: tip Arrays or atlases?

An array's layers each wrap and mip on their own, so a tiling texture stays one: for ground
layers and material sets, every layer at one size. An atlas's cells can be any size but can't
tile (a UV past the cell reads its padding, then its neighbour): for decals, cards and sprites.
Both are one texture binding where a shader would otherwise need one per image.

:::

### A palette's arrays

A [merge material palette](hub:features/mesh-merging#palettes-several-materials-in-one-draw)
(`*.mergeMaterial.json`) generates its arrays: the pipeline builds one per slot a member uses
(`map`, `normalMap`, `orm`, `emissiveMap`), layer `i` from member `i`'s map at the slot's `size`,
with the palette's `optimize` and the slot's codec (`baseColor`, `normal`, `orm`, `emissive`).

- **A member without the map** gets a neutral layer made of constants: white for colour and ORM
  (so the member's own roughness and metalness stand), a flat normal for the normal map.
- **`orm` packs** a member's separate `aoMap`, `roughnessMap` and `metalnessMap` into the red,
  green and blue of its layer (a missing one white); a member whose three are one texture uses it
  as it is.
- **One sampler per slot:** the members' textures in a slot must agree on wrapping, filtering and
  anisotropy, or the palette fails, naming them.
- Each array has its lock entry and output like any asset, and is rebuilt when a member's
  material or texture JSON changes. A scene listing the palette (`mergeMaterials`) loads its
  arrays with its textures, and `yarn build` checks their outputs as it checks a texture's.

The layers take the slot's size whatever the member's texture is, so keep a palette's textures at
one size: a 256² map in a 1024² slot takes 16 times its memory.

## Budgets

`budget: { vramMB, downloadMB }` on any settings level limits an asset, and every encoded texture
has a ceiling from its slot's `maxSize` and codec. `yarn build` fails when an asset a shipped
scene uses is over its budget or has no output, naming the asset and the fix. A bigger asset gets
its own `budget` in its JSON: an explicit line a reviewer sees.

## Opting out

Optimization is never required. Switch it off for the whole project (`assets.optimization` in
`src/CONFIG.ts`), for one asset (`"optimize": false`), or for one page load: the Assets debug
tab's "Load source files" compares the outputs with their sources after a reload.

## The example

::: scene exampleToolkit
The Æ symbol from the toolkit: a Draco GLB through the pipeline, imported by the scene JSON's
`importedAssets`. The [toolkit example](hub:examples/toolkit) walks through it.
:::

## Key APIs

- [`loadTextureAsync`](api:loadTextureAsync) and [`importAssetAsync`](api:importAssetAsync)
  load an asset's output by themselves.
- [`resolveAssetUrl`](api:resolveAssetUrl): an asset's URL, output or source.
- Arrays: [`sampleArrayLayer`](api:sampleArrayLayer),
  [`getArrayLayerIndex`](api:getArrayLayerIndex), [`buildTextureArray`](api:buildTextureArray)
  and [`getTextureArrayInfo`](api:getTextureArrayInfo).
- Atlases: [`sampleAtlasCell`](api:sampleAtlasCell), [`getAtlasCell`](api:getAtlasCell),
  [`remapUVsToAtlasCell`](api:remapUVsToAtlasCell) and
  [`getTextureAtlasInfo`](api:getTextureAtlasInfo).

## Read more

The technique page, [Asset optimization](hub:techniques/asset-optimization), has every setting:

- [How it works](hub:techniques/asset-optimization#how-it-works) and
  [Add a texture](hub:techniques/asset-optimization#add-a-texture) /
  [a model](hub:techniques/asset-optimization#add-a-model), and
  [merging its pieces](hub:techniques/asset-optimization#merging-pieces).
- [Profiles and settings](hub:techniques/asset-optimization#profiles-and-settings) and
  the [codec cheat sheet](hub:techniques/asset-optimization#codec-cheat-sheet).
- [Cube textures](hub:techniques/asset-optimization#cube-textures): the faces, the
  codec and the measured figures.
- [Texture arrays and atlases](hub:techniques/asset-optimization#texture-arrays-and-atlases):
  which to use, sizes, padding, codecs and budgets.
- [Alpha-cut textures](hub:techniques/asset-optimization#alpha-cut-textures) and
  [Impostor atlases](hub:techniques/asset-optimization#impostor-atlases).
- [Fonts](hub:techniques/asset-optimization#fonts): the atlas's encode; the fonts'
  own technique page is [Fonts for 3D text](hub:techniques/text-fonts).
- [Budgets](hub:techniques/asset-optimization#budgets),
  [Builds and CI](hub:techniques/asset-optimization#builds-and-ci) and
  [Troubleshooting](hub:techniques/asset-optimization#troubleshooting).

::: claude-md
:::
