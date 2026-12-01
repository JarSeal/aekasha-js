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
scene's) and the material decals' graph ({{sbp:app.chunk:assets/MaterialDecalLayer.js}}). Text
decals need [`text()`](api:text) listed before `decals()`; their code loads with the first one
(see [Text decals](#text-decals)).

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
- Measured on a terrain block's walk (`terrainBlockTest`; AMD RDNA 3, Windows Chrome): 128
  footprints and 64 track segments in two pools were 2 render objects against 192 separate
  meshes, and the CPU frame about 1 ms lower on WebGPU and WebGL2 (the figures: the handbook's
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

## Text decals

A `TEXT` source paints a font's text onto a surface: FRAGILE on a crate, a bay number on a wall,
a serial number stamped on every crate of a material. Its glyphs come from the font's distance
field atlas (a [font asset](hub:features/text#fonts)), so it stays sharp at any distance, and its
effects come from the field too: an outline, worn paint, a raised paint edge, stencil gaps and a
glow, with no normal map. A text decal can be placed, stamped from a pool or part of a material,
like an atlas cell.

It needs [`text()`](api:text) listed **before** `decals()`, as the template lists it (a feature
sees only the features installed before it). Its code loads with the first text decal:
{{sbp:app.chunk:assets/TextDecals.js}} for projected ones,
{{sbp:app.chunk:assets/MaterialTextDecals.js}} for a material's, and the code both share,
{{sbp:app.chunk:assets/TextDecalResolve.js}}.

### Placed text decals

In a scene JSON, the showcase's FRAGILE on its crate:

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

- **No `material`:** a text decal is drawn by its scene's pool for its font and `blend` (`BLEND`,
  the default, or `CUTOUT`), made on first use; the JSON refuses a `material` for it. The gather
  adds the font to the scene's `fonts`, and a font with `collectFromScenes` collects the decal's
  characters ([Collecting the characters](hub:features/text#collecting-the-characters-scenes-write)).
- **Its size:** the text fits the decal's box (`fit: 'CONTAIN'`, the default; `WIDTH` fits its
  width; `NONE` draws it at `fontSize`), each line placed across it by `align` and the lines
  centred up and down. Without `size` the box is the text's own at `fontSize` (metres per em,
  0.1), and a `size` number is a width with the text's aspect. `lineHeight` and `letterSpacing`
  are em, as a text's.
- **Its colours:** `color` is the paint's, `outline` (`width` em, 0.05; `color` black) an edge
  around the glyphs, at most the font's reach (0.075 em for the toolkit's fonts at `pxRange` 8,
  0.15 for `plexSansDisplay`; past it it's clamped, warned once). The decal's own `color` tints
  both, as it tints an atlas cell.
- From code, the same source in [`createDecalEntityAsync`](api:createDecalEntityAsync)'s props,
  without `material` or `pool`. The font must be loaded: list it in the scene's `fonts` (or call
  [`loadFontAsync`](api:loadFontAsync)); a missing glyph draws the font's fallback, warned.

### Flat and curved surfaces

- **On a flat surface** (one plane under the decal's whole box: the crate's face, a wall) the
  decal is a quad per glyph, cheap and exact.
- **On a curved one** (the barrel's UN 1203, a rock) the decal is the surface's patch, as an
  atlas cell's, and the shader finds the glyphs under each pixel through a **glyph grid** over the
  decal's box, written when the decal is placed: a cell lists the few glyphs overlapping it, so a
  pixel samples one or two. The grid is in the box's own 0..1, so a rebuild on a moving target
  writes the same values and uploads nothing. A cell holds at most 4 glyphs; past that the grid
  refines, then drops the extra (warned: a smaller font size or a wider box helps).

The showcase's text on a generated rock, from code:

<<< src/app/scenes/textShowcase/textShowcaseDecals.ts#text-decal-curved

### Effects

Each effect is a field of the source, `null` or left out for none. The showcase's effects panel
shows each alone, DANGER five times; the four sources with an effect:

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

- **`wear`** eats the paint with a seeded noise, from the glyphs' edges in: `amount` 0..1 (0.4;
  from about 0.6 its peaks take a bold stroke through), `scale` the noise's cells per em (6),
  `edge` how much it keeps to the edges (0.6; 0 wears the strokes evenly), `seed` an integer (0:
  two decals of one text wear alike unless seeded apart).
- **`paint`:** `roughness` (0.6) and `metalness` (0) always; `thickness` raises the paint's edge,
  the slope of a bevel 0.04 em wide (0 flat, 1 at 45°), lit by a normal computed per pixel from
  the field.
- **`stencil`** cuts unpainted bars across the text: `width` (0.08 em), `spacing` (0.6 em, more
  than the width), `offset` (the first bar's centre from the box's left edge, em). With an
  outline, each cut piece is outlined.
- **`emissive`** makes the fill glow: `intensity` (1; past 1 for bloom), `color` (the fill's). The
  outline doesn't glow.
- **Wear and stencil change the glyphs' shape,** so the outline and the bevel follow a worn or
  cut edge as they follow a glyph's.
- **An effect is part of the pool's shader.** A placed decal's scene pool is by its font, blend
  and effects (`textDecals:plexSansDisplay:BLEND:wear`), so each set of effects is a pool and a
  render object of its own, and an effect off costs nothing. `updateDecalEntity` can change a
  placed decal's effect values or drop an effect (its pool draws it at zero), but adding one
  throws: the pool is chosen when the decal is placed, so place it again.

Projected text decals aren't wet with the surface conditions, unlike the toolkit's decal
materials.

### A pool of text decals

For text stamped during play (a crate's number as it arrives, a score on a wall),
[`createTextDecalPool`](api:createTextDecalPool) makes a pool whose material draws one font, for
[`spawnDecal`](api:DecalSpawn.spawnDecal):

```ts
import { createTextDecalPool, spawnDecalAsync } from 'aekasha/decals';

// The scene lists the font in its `fonts`; the pool is made after its load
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

Its options are `createDecalPool`'s but `material`, `atlas` and `attributes`, plus `font`,
`blend` and `effects` (the effects its shader is built with). A source of another font or blend,
or using an effect the pool lacks, throws naming both.

### Text in a material

A material decal's `source` can be a text too, laid out in its UV rect: the showcase's crates
stamped with a worn lot number and a raised, stencilled line, every crate of the material alike:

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

The showcase's sign from code (in [Material decals](#material-decals) above) has STAFF ONLY over
its atlas decals.

- **The source** is a placed text decal's without `blend` (it's mixed into the material's own
  colour); `fontSize` is in UV units per em (only `fit: 'NONE'` reads it). The decal's own
  `roughness` and `emissive` are refused for a text (its `paint.roughness` and `emissive` set
  them); `color` tints it, `opacity` scales it and `normalStrength` its bevel.
- **The box is the UV rect,** the UVs taken as evenly scaled: on stretched UVs the text stretches.
- **The fonts load with the material** (a scene's material, or `ensureMaterialDependencies` from
  code), and the gather adds them to the scene's `fonts`. Without `text()`, or with a font that
  didn't load, values out of range or no glyph in its rect, that decal is left out, warned, and
  the material builds without it.
- **Moving it rebuilds nothing:** its glyphs are always found through a glyph grid in its rect's
  0..1, and its values are uniforms (`decal<i>_row<k>`).

### What text decals cost

- **A projected text decal** costs its glyphs' atlas samples where it lies: one on a flat
  surface, a few texel reads and one or two samples more on a curved one (the grid). Measured
  with 64 text decals on a wall (GPU time over the wall alone; 1600 × 900, AMD RDNA 3, Windows
  Chrome):

  | 64 text decals                | WebGPU   | WebGL2   |
  | ----------------------------- | -------- | -------- |
  | Flat wall (a quad per glyph)  | +0.14 ms | +2.58 ms |
  | Rippled wall (the glyph grid) | +0.21 ms | +2.63 ms |

  The grid is about 0.07 ms more for 64 decals on WebGPU, the same within noise on WebGL2.
  WebGL2's 2.6 ms on both paths is per decal (one adds 0.2 ms), an open issue:
  [Text decals' WebGL2 GPU cost](hub:issues/text-decals-webgl2-gpu-cost).

- **A material's text decal** costs a grid lookup and one or two atlas samples per pixel **inside
  its rect only**, unlike an atlas decal's fetches on every pixel of the material.
- **Each effect** is a few instructions of its pool's or material's shader, nothing when off.

## Baking material decals

A material's decals cost their fetches on every pixel it draws, and the cost adds up: a crate
with eight stencils pays for all eight everywhere. Baked, they are rendered once into textures
in the mesh's UV space and drawn by **one decal of the `BAKED` kind**: one fetch per texture,
whatever the number of decals baked. In a material JSON:

```jsonc
{
  "id": "crate8Baked",
  "type": "STANDARD",
  "params": { "color": "#9a7a52", "roughness": 0.8 },
  "decals": [
    {
      "source": {
        "kind": "BAKED",
        "albedo": "crate8Baked_decals_albedo",
        "normalRough": "crate8Baked_decals_normalRough",
        "emissive": "crate8Baked_decals_emissive",
        "emissiveScale": 1.5,
      },
      "uv": { "set": 1, "center": [0.5, 0.5], "size": [1, 1] },
    },
  ],
  // The decals the textures were baked from: never drawn, kept to edit and bake again
  "decalsSource": [
    {
      "source": { "kind": "ATLAS", "atlas": "decalsStructure", "cell": "stain02" },
      "uv": { "set": 1, "center": [0.5, 0.5], "size": [0.28, 0.28] },
    },
    // … the other seven
  ],
}
```

- **The textures** are ordinary texture assets (each a `*.texture.json`, encoded by
  `yarn assets`): `albedo` the colour with the decals' coverage in A; `normalRough` (left out on
  `BASIC`) the normal, roughness and metalness; `emissive` when a decal glows, × `emissiveScale`.
  Each is premultiplied by the coverage, so the decal's edges filter and mip cleanly; a missing
  `normalRough` lets the material's normal and roughness show through. The decal still takes
  `color`, `opacity` and `normalStrength`, as uniforms.
- **The bake's UV set must not overlap:** each texel holds one point of the surface, so where
  islands overlap a texel is baked for one of them and read by all (a decal placed in another UV
  set lands on the others too, and a normal is in one face's frame). Bake into a UV set laid out
  without overlaps (a second set, `uv1`, like the editor's preview shapes' and the showcase
  crate's), at a texel density the decals' detail needs.
- **What changes:** a decal without a normal of its own (a text decal without raised paint)
  bakes a flat one, so the material's normal map no longer shows through it; a text decal's edge
  is smoothed over a texel of the bake instead of a screen pixel. A baked decal can't move: edit
  `decalsSource` and bake again.

**In the debugger**, the material editor's Decals tab has a **Bake** folder: the mesh (the
preview shape, or a mesh of the scene drawn with the material), the UV set (it warns with the
share that overlaps and offers the first set that doesn't), the size (512² to 2048²), **Bake
decals**, and **Show the bake** to switch the preview between the live decals and the bake.
**Export baked** writes the textures (PNGs and their JSONs, in `textures/` beside the material)
and the material, either the material itself or a new `<id>Baked` beside it, in one write
through the [dev file server](hub:features/debug-suite#dev-file-server); run `yarn assets` to
encode the textures. On a baked material, **Edit the source decals** puts its `decalsSource`
back in the tab to change and bake again.

**From code**, [`bakeMaterialDecalsAsync`](api:bakeMaterialDecalsAsync) bakes at runtime, for a
game that composes its decals itself (a bake at load, never saved):

```ts
import { createMaterial, createMeshEntity } from 'aekasha';
import { bakeMaterialDecalsAsync } from 'aekasha/decals';

// The crate's eight decals, baked into its uv1 once, at the scene's load
const { decal } = await bakeMaterialDecalsAsync({
  id: 'crateDecals',
  decals: crateDecals,
  geometry: crateGeometry,
  uvSet: 1,
  size: 1024,
});
const material = createMaterial({ id: 'crateBaked', type: 'STANDARD', decals: [decal] });
createMeshEntity({ geo: crateGeometry, mat: material });
```

It loads what the decals need, renders them (at once during a scene load, else on the next frame)
and resolves the bake (its textures `crateDecals.albedo`, …, owned by the scene unless
`isPersistent`) and the `BAKED` decal naming them. It throws for an empty list or more than 8
decals, a `BAKED` decal among them, a material type that takes no decals, a UV set the geometry
lacks, or an id whose bake is still alive. Placed decals don't bake: they're on any surface, per entity.

**What it saves** (the showcase's crate, its front face filling a 1600 × 900 frame, Chrome; the
GPU time over the plain material, on a MacBook Air M2 and on a desktop's AMD RDNA 3 under
Windows):

| One crate face        | M2, WebGPU | M2, WebGL2 | RDNA 3, WebGPU | RDNA 3, WebGL2 |
| --------------------- | ---------: | ---------: | -------------: | -------------: |
| Eight live decals     |   +7.65 ms |   +9.46 ms |       +0.22 ms |       +0.20 ms |
| The same eight, baked |   +0.94 ms |   +1.42 ms |       +0.03 ms |       +0.05 ms |

Baked costs an eighth to a seventh of live on the M2, a seventh to a quarter on RDNA 3, at a
fraction of the M2's figures (whose WebGPU timer also overestimates on a tile-based GPU:
[GPU timer on WebGPU](hub:issues/gpu-timer-webgpu-frame-sum)). Live and baked differ by a mean of 2.5 of 255 there, at the glyph edges and the raised paint's
bevel, with the face magnified about 5×. The showcase's **Baked material decals** view shows the
live crate and its baked twin side by side.

## Surfaces and sources

- **A surface** is how a projected decal's patch is made on what it's spawned onto. The engine's
  is any plain mesh, clipped by three's `DecalGeometry`. A surface that knows itself better
  registers a provider, [`registerDecalSurfaceProvider`](api:registerDecalSurfaceProvider)
  (`{ id, matches, writePatch, isLoaded?, loadAsync? }`), asked newest first before the mesh's:
  the toolkit's [`registerTerrainDecalSurface()`](api:registerTerrainDecalSurface) makes a decal on
  a terrain block follow the block's own grid exactly. Register one from the code that spawns the
  first decal on it, or a feature's install, never at a module's load.
- **A source** is what a decal shows: `ATLAS`, a cell of a `DECAL` atlas, is built in, and
  `TEXT` ([Text decals](#text-decals)) when `text()` is installed.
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
- **Baked material decals:** one fetch per texture (one to three) on every pixel, whatever the
  number baked; see [Baking material decals](#baking-material-decals).
- **A placed decal's rebuild:** a mesh projection's cost (every triangle of the target clipped),
  at most 8 a frame; a decal on a static target costs nothing after it's placed.
- **A text decal:** its glyphs' samples where it lies, or inside its rect in a material; see
  [What text decals cost](#what-text-decals-cost).

The handbook's [Decals](repo:docs/techniques/decals.md#performance) has the measured figures.

## Scene changes

A pool belongs to the scene it was made in: the scene's exit deletes its decals and its merge
group, and the pool reports itself disposed. A placed decal is its scene's entity, and a scene's
JSON decals are placed again by every load of it. A material's decals are the material's.

## Editing decals in the debugger

In the debug env (`?isDebug=true`) both kinds you write by hand are edited live:

- **Material decals** in the [material editor](hub:features/debug-suite#editor-views)'s
  **Decals** tab: the material's decals as a list (add an atlas or a text decal, move one up or
  down the draw order, duplicate, remove) and a folder per decal: its atlas and cell, picked from
  the cells' thumbnails, or its text, font and effects; its UV set, centre, size and rotation; its
  colour, opacity and normal strength. **Pick on the shape** places the active decal where you
  click the preview (Shift + drag scales it, Alt + drag turns it), and a panel draws the shape's
  UV layout with every decal's rect, which you can drag the active decal on. The Settings tab's
  Shape gives the preview a rounded box, a plane or a cylinder in place of the ball, each with a
  second UV set (`uv1`) without overlaps. Moving, resizing or recolouring a decal and typing its
  text change the preview at once; a new decal, another atlas or font rebuilds it.
- **Placed decals** in the drawer's **Decals** tab: every placed decal of the scene (what it
  shows on what, its pool, whether it's drawn, a visibility toggle) and every live pool (used of
  its size, placed and spawned, and how many decals a second the full pool recycles). A row opens
  the decal's edit window: its target, its placement on it (position, normal and up in the
  target's space, rotation, size), **Snap to target** (back onto the target's nearest point),
  its source and look, and **Select in scene**, which frames it with the debug camera. A change of
  material, source kind or text pool places the decal again under the same id.
- **Undo, redo and saving:** each edit is one undo entry. The Æ menu's **Save scene**
  ([Saving your edits](hub:features/debug-suite#saving-your-edits)) writes a material's decals
  into the scene's entry for that material and a scene JSON decal's edits into the scene's own
  entry's `decals`, merged by id; a decal placed by code is edited live only.

A pool's decals are mesh entities in a merge group, so the Merging tab shows each pool as a
batched group too (its members, and drawn unmerged for an A/B); a text decal pool's material is
named `textDecal:<font>:<blend>:<effects>`. The showcase's Decals station is the feature's check,
with the scene runner's `decals`, `materialDecals`, `textDecals`, `curvedTextDecals`,
`textDecalEffects`, `textDecalEffectsNight`, `materialTextDecals` and `bakedMaterialDecals`
variants.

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
  [`MaterialDecalDef`](api:MaterialDecalDef)s; baked:
  [`bakeMaterialDecalsAsync`](api:bakeMaterialDecalsAsync) with
  [`BakeMaterialDecalsOpts`](api:BakeMaterialDecalsOpts) and
  [`BakedMaterialDecals`](api:BakedMaterialDecals), and the `BAKED` source
  [`MaterialBakedDecalSource`](api:MaterialBakedDecalSource); the kernel's
  [`registerMaterialLayer`](api:registerMaterialLayer) and
  [`ensureMaterialDependencies`](api:ensureMaterialDependencies).
- Text decals: [`TextDecalSource`](api:TextDecalSource) with
  [`TextDecalOutline`](api:TextDecalOutline), [`TextDecalWear`](api:TextDecalWear),
  [`TextDecalPaint`](api:TextDecalPaint), [`TextDecalStencil`](api:TextDecalStencil) and
  [`TextDecalEmissive`](api:TextDecalEmissive); [`TextDecalFit`](api:TextDecalFit),
  [`TextDecalBlend`](api:TextDecalBlend) and [`TextDecalEffect`](api:TextDecalEffect) with their
  lists [`TEXT_DECAL_FITS`](api:TEXT_DECAL_FITS), [`TEXT_DECAL_BLENDS`](api:TEXT_DECAL_BLENDS) and
  [`TEXT_DECAL_EFFECTS`](api:TEXT_DECAL_EFFECTS); [`createTextDecalPool`](api:createTextDecalPool)
  with [`CreateTextDecalPoolOpts`](api:CreateTextDecalPoolOpts); a material's
  [`MaterialTextDecalSource`](api:MaterialTextDecalSource).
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
  your own cells, text decals, every parameter, the variations and the checklist; decals on terrain blocks:
  [Terrain decals](repo:docs/techniques/terrain-decals.md).
- The example: the [text showcase](hub:examples/text), whose Decals station has every kind.
- The API reference: [`aekasha/decals`](hub:documentation/aekasha/decals).

::: claude-md
:::
