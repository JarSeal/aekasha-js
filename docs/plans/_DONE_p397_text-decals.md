Status: implemented (Phases 1-6)
Category: Decals, Text
Epic: _DONE_p390_text-rendering-and-text-decals.md
Blocks: _DONE_p398_decal-editing-and-bake.md
Related: _DONE_p392_text-feature-msdf-renderer.md (the MTSDF node, `MtsdfNode.ts`, and the layout it reuses), _DONE_p393_text-effects.md (the outline and field reads it reuses), `src/toolkit/terrain/CLAUDE.md` (the decal material's `BLEND` / `CUTOUT`, polygon offset and wetness, which the text decal material copies)

# Text Decals — Plan

Text painted onto meshes: a `TEXT` decal source for p396's projected decals and its material decal
layer, drawn with p392's MTSDF node, with effects that come from the distance field (the epic's
D8): colour, outline, wear, paint thickness, stencil breaks and emissive. No normal map is
authored; the paint's normal is computed per pixel from the field.

## Design

### D1. The source

```ts
await createDecalEntityAsync({
  target: crateId, position, normal, up, size: [0.8, 0.3],
  source: {
    kind: 'TEXT', text: 'FRAGILE', font: 'plexSans', align: 'CENTER', fit: 'CONTAIN', // 'CONTAIN' | 'WIDTH' | 'NONE'
    color: '#c02020',
    outline: { width: 0.1, color: '#000000' },
    wear: { amount: 0.4, scale: 6, edge: 0.6, seed: 3 },
    paint: { thickness: 0.4, roughness: 0.6, metalness: 0 },
    stencil: { bridges: 0 },
    emissive: null,
  },
});
```

The same object is a material decal's `source` (p396 D2) and a scene JSON decal's.

### D2. Drawing glyphs on a projected patch

- **On a flat target** (the patch's normals within a tolerance of the decal's normal): one quad per
  glyph, laid out by p392's layout inside the decal's box (`fit`), lifted by p309's `lift`, in the
  pool like any decal. Cheap and exact.
- **On a curved target:** the decal's patch (the surface provider's, as for atlas decals) with its
  projected 0..1 coordinates; the fragment finds the glyph under it through a per-decal **glyph
  grid**: the box divided into cells, each listing the glyphs overlapping it (a small data texture
  per pool: the glyph rects and the cell lists, written at the spawn). A pixel samples at most the
  glyphs of its cell (usually one or two). This keeps one patch per decal on a barrel or a rock,
  instead of a patch per glyph.
- The pool's material is the text decal material (D4); the source's `writeUVs` writes the box
  coordinates and the decal's row in the glyph data.

### D3. In the material decal layer

The same glyph grid, per material decal, in a uniform-indexed data texture; the layer's loop
samples it in UV space. A material's text decal costs a grid lookup and one or two atlas samples
per pixel inside its rect, nothing outside it.

### D4. The text decal material (`TextDecalMaterial.ts`, in `features/text/decals/`)

The `text()` feature registers the `TEXT` source with `decals()` from its install when both are
installed (`ctx.isInstalled('decals')`), and its code is `import()`ed with the first text decal.
The graph:

- **Coverage:** `sampleMtsdf` (p392), the median for the fill and the outline.
- **Wear:** a seeded value noise (`aekasha/toolkit/terrain`'s noise can't be imported by the
  engine; a small hash-based noise in the feature, integer-hashed like the toolkit's so it's stable
  on SwiftShader) raises the threshold: `coverage(median − wear × noise × (1 − edgeBias))`, eating
  the letters from the edges in; the seed per decal.
- **Paint thickness:** height `h = smoothstep(0.5, 0.5 + thickness × range, alpha SDF)`; the
  normal from `dFdx` / `dFdy` of `h` in the surface's tangent frame (the patch's derivatives, as
  p309's decal normal), blended over the surface's normal by coverage; the paint's roughness and
  metalness over the surface's.
- **Stencil bridges:** gaps cut across the glyphs at intervals along x (a stencil font look),
  from the box coordinate.
- **Emissive:** the fill's colour × intensity into the emissive (signs that glow at night).
- `BLEND` and `CUTOUT` like p309's decal material, the same polygon offset, the surface
  conditions' wetness (`SIMPLE`) when `surfaceConditions()` is installed.

### D5. The scene's fonts

A text decal's font and characters reach p391's collection (`collectFromScenes`) and the scene's
`fonts` list through the gather, like a text entity's.

## Phases

### Phase 1: Flat text decals — done

D1's source, D2's flat path, D4's coverage, colour and outline; tests on the fit and the flat
detection; the showcase's decals station: "FRAGILE" on a crate, a number plate on a wall.

Decisions (2026-11-30, with the user):

- **`decals()` registers `TEXT`**, from its install when `ctx.isInstalled('text')` (D4 changed:
  `isInstalled` sees only the features installed before, and the template lists `text()` before
  `merging()` and `decals()`). The kind's registration is a few lines in the first download; its
  code (`features/text/decals/`) is `import()`ed with the first text decal.
- **Per-decal values in a per-pool table** (D2's "the decal's row"): a row per pool place in a
  `TextTable` (the fill, the outline; Phase 2's grid and Phase 3's values join it), the row the
  place's index in an extra vertex attribute. The decal's own `color` stays the batch colour, a
  tint over the whole decal as an `ATLAS` decal's.
- **A `TEXT` source gives its own pool:** the material samples its font's atlas, so a scene pool
  per font and blend (`textDecals:<font>:<blend>`) when a decal names neither `pool` nor
  `material`; `createTextDecalPool` for `spawnDecal`.
- **D1's additions:** `fontSize` (metres per em, default 0.1: the decal's default size is the
  text's box at it, and a `size` number is a width with the text's aspect) and `blend` (`BLEND`,
  `CUTOUT`).
- **A curved target misses** in Phase 1 (the decal hidden, warned once in debug): Phase 2's grid
  replaces it.
- **Scene JSON text decals and D5 are in Phase 1** (step 3).

Steps: 1. the decals feature's seams (a source kind's lazy code, its pool and its `shapePatch`; a
pool's extra attributes; the patch target's place index); 2. the text decal core (the source, the
flat path, the pools and table, the material); 3. the scene JSON's `TEXT` source and D5's gather;
4. the showcase, `yarn sbp` and the scene runner.

As built:

- **Step 1** (`features/decals/`): `DecalSourceKind<T, L>` gains `isLoaded` / `loadAsync` (awaited
  by `spawnDecalAsync`, `createDecalEntityAsync` and the scene load's preload,
  `preloadSceneDecalsAsync`, which replaced `preloadSceneDecalSurfacesAsync`; `spawnDecal`,
  `resolveDecalSource` and the scene spawn's synchronous path throw before it, the scene spawn
  taking its async path instead), `getPool(source, world)` (a placed decal naming neither `pool`
  nor `material`) and `shapePatch(look, spec, patch, out)` (after the surface's patch, in
  `writeDecalPatch`, so every rebuild runs it; **its miss comes after the surface took the place**:
  a full pool's oldest decal is gone). The look keeps its kind (`DecalLook.kind`,
  `setLookSource`). `createDecalPool`'s `attributes` (name → floats per vertex, 1-4, not the
  patch's own), `DecalPatchArrays.attributes`, `createDecalPatchArrays(maxVertices, attributes?)`;
  `DecalPatchTarget.index` (the place, -1 before `getArrays`). `setDecalSize`'s message for a
  source without a size no longer says "cell". Tests: `DecalPools.test.ts` (a lazy kind, a shaped
  patch with an extra attribute and its miss, the attribute refusals), `DecalEntities.test.ts` (a
  kind's own pool, its load, a rebuild shaped again), `DecalSceneSpawn.test.ts` (the preload, a
  lazy kind's scene decal); the toolkit's two patch target stand-ins gained `index`.
- **Step 2 — D4 changed: the text decals live in `features/decals/`, not `features/text/decals/`,
  and their API is on `aekasha/decals`.** The layout check fails a feature cycle (runtime and
  `import()` edges), and with `decals()` registering the kind, decals imports text; so the text
  decal code imports text's modules (`MtsdfNode`, `TextLayout`, `TextTable`, `Fonts`,
  `getTextEffectReach`) one way and text knows nothing of decals. Files:
  - `TextDecalSource.ts` (first download): `TextDecalSource` (D1's fields and `fontSize`,
    `lineHeight`, `letterSpacing`, `blend`; colours also a `ColorJSON`), `TextDecalOutline`,
    `TEXT_DECAL_FITS`, `TEXT_DECAL_BLENDS` (the kind's first registration from the install was
    moved out by step 3 and made lazy by step 4: see there). `DecalSourceMap.TEXT` names it.
  - `TextDecals.ts` (a lazy chunk; since step 4 the kind itself, `registerTextDecalSource()`,
    called by its loader and by `createTextDecalPool`): the look (the text laid out in em by `layoutText` at size 1,
    a copy of its rects; its default size the box at `fontSize`; the fill, the outline's colour
    and its width in field units, clamped to `getTextEffectReach`, warned once a font; a missing
    glyph warned once per font and character), `getPool` (the scene pool
    `textDecals:<font>:<blend>`, 1024 places, per world, as the placed decals' scene pools),
    `shapePatch` and `createTextDecalPool(opts)` (a decal pool's options but `material`, `atlas`,
    `attributes`, plus `font` and `blend`; its material saved as `textDecal:<poolId>:<n>`, a new id
    per pool, since a scene's pool of the same id is made again before the previous scene's
    material is released; given back when the pool can't be made). A source on a pool that isn't a
    text pool, of another font or of another blend throws, naming both.
  - `TextDecalLayout.ts` (pure): `getTextDecalScale` (the fit), `findTextDecalPlane` (the faces
    turned toward the decal's normal, a thin mesh's back left out: within 2° of their mean normal,
    their vertices within 2 mm of one plane, their area in `uv1` at least 0.995 of the box; the
    plane laid at the highest vertex), `writeTextDecalQuads` (the text's box centred up and down,
    across by `align`; each quad clipped to the box with its atlas UVs, a glyph outside it left
    out; `uv1` over the box; the row attribute). The box's axes are the decal's frame turned onto
    the surface's plane.
  - `TextDecalMaterial.ts`: `createTextDecalMaterial(font, table, blend)`, a lit
    `MeshStandardNodeMaterial` (roughness 0.6 and metalness 0 until Phase 3's `paint`): the
    median's coverage for the fill, the true distance's out to the outline's width under it (none
    at width 0: its edge would fringe the fill), composited premultiplied and back to straight;
    the row a flat varying of `textDecalRow`, its two texels (`TEXT_DECAL_ROW_TEXELS`: fill RGB +
    outline width, outline RGB) from the pool's `TextTable`, which the material's `dispose` takes
    with it. `BLEND` transparent without depth writes, `CUTOUT` `alphaTest` 0.5, polygon offset −1,
    −4 on both. No wetness yet (the toolkit's `applySurfaceWetness` is out of the engine's reach).
  - On `aekasha/decals`: `createTextDecalPool`, `CreateTextDecalPoolOpts`, `TextDecalSource`,
    `TextDecalOutline`, `TextDecalFit`, `TextDecalBlend`, `TEXT_DECAL_FITS`, `TEXT_DECAL_BLENDS`.
  - Tests: `TextDecalLayout.test.ts` (the fits, the plane and its refusals: a step, a fold, a box
    the surface doesn't cover, a back face left out; the quads, alignment and clipping),
    `TextDecals.test.ts` (a text on a flat wall: its scene pool, quads, box and row; the sizes; a
    ball's miss warned once; the outline's clamp and a missing glyph; the refusals;
    `createTextDecalPool` with `spawnDecalAsync`, its material given back), `TextDecalMaterial.test.ts`
    (both modes' render state and WGSL, the row's write, the table's disposal).
- **Step 3** (the scene JSON and D5): `TextDecalSource.ts` is import-free now (the types and the
  choices, which the schema reads; the kind moved out, into `TextDecals.ts` by step 4). `DecalSchema.ts`: `TextDecalSourceSchema` (strict: D1's fields and step 2's,
  colours `ColorJSON`, `outline` nullable), the entity's `source` a discriminated union of it and
  `AtlasDecalSourceSchema`, `material` optional (the list's refinement requires it for `ATLAS` and
  refuses it for `TEXT`: the font's material draws a text). The gather (`sceneDecals.ts`) appends a
  `TEXT` decal's font to the scene's `fonts` (before the fonts' step, so it resolves as a listed
  one and the manifest names `text` beside `decals`), its material only for `ATLAS`;
  `listSceneFontTexts` (`fonts.ts`) lists the `TEXT` decals' texts after the scene's `texts`, so
  `collectFromScenes` collects them. `.schemas/scene.schema.json` regenerated; the nested
  `devTools/gather/CLAUDE.md`'s two lines (its `TODO p397` gone). Tests: `fonts.test.ts` (the fonts
  appended and the manifest, an unknown font and a material refused, the collection's list),
  `DecalSceneSpawn.test.ts` (the schema's `TEXT` source; one existing line typed for the union),
  `TextDecals.test.ts` (JSON colours).
- **Step 4** (the showcase and the checks):
  - **The `TEXT` kind loads, kind and all, with its first decal** (`yarn sbp` found the install's
    registration over two budgets: it pulled `DecalSources.ts` and the atlas lookup into the first
    download, the decals group 0.8 → 1.6 kB, the initial 427.0 kB of 427 and `assets/index.js`
    422.3 of 422). `decalState.sourceLoaders` (kind → loader): `decals()`' install sets `TEXT`'s
    (an `import()` of `TextDecals.ts`, whose `registerTextDecalSource()` registers the whole kind)
    when `ctx.isInstalled('text')`; `getDecalSourceKind` throws "loads its code on first use" for
    a kind with a loader that isn't registered yet, `isDecalSourceLoaded` reads it as not loaded,
    `loadDecalSourceAsync` runs the loader first. The kind's own `isLoaded` / `loadAsync` (step 1)
    stay for an app's kinds. `TextDecalKind.ts` and the delegating state removed. Test:
    `DecalPools.test.ts`' loader case. Then: the initial 425.9 kB (p396's 425.7), the decals group
    0.9 kB initial and 15.2 kB lazy, every budget within; `TextDecals.js` 3.7 kB gzip, and three
    small lazy chunks split out of the text renderer's (`MtsdfNode.js` 3.9 kB, `TextVariants.js`
    0.4, `TextTypes.js` 0.1: shared with the text decals now). The new chunks are
    `verify:baselines --update`'s at the PR.
  - **`textShowcase`** (the scene JSON's `decals`, after the barrel's leak): "FRAGILE" on the
    Decals station's crate front (`plexSansDisplay`, `{ r: 192, g: 32, b: 32 }`, a 0.06 em outline
    in the scene's dark, `CUTOUT`, 0.84 × 0.18 m at y 0.36, above the crack) and "BAY 07" on the
    wall (`plexMono`, the scene's light title colour, a 0.07 em dark outline, `BLEND`, 0.9 × 0.26 m
    at the wall's upper middle, `depth` 0.2 as its neighbours). The station's line became
    `scene · text · createDecalEntityAsync · turning · material decals` (adding "text decals" ran
    past its 7.5 m board). The close view `textDecals` (`TEXT_SHOWCASE_VIEWS`, the scene tab, and
    `scenes.config.ts`' `textDecals` variant). The scene JSON's description and the scene files'
    comments name them. The file is in `JSON.stringify(…, 2)` style (the debugger's saves), not
    Prettier's: edit it so.
  - **The scene runner** (WebGPU, Windows Chrome; the baselines from `43a30b4d`, before p396
    Phase 4): no errors, the probe hash `50e01f81` everywhere. Expected differences only: every
    run's system order (the two text pools' `APP_LOGIC` systems), the `decals` view's snapshot (the
    two texts and the line), the scene tab's drawer shot (Phase 4's and this phase's view buttons),
    `materialDecals` and `textDecals` NEW. Recorded with `--update` once reviewed (the epic's
    Before the PR for the rest).
  - **Left for Phase 5:** `features/decals/CLAUDE.md`'s Text decals section and
    `features/text/CLAUDE.md`'s pointer (its `MtsdfNode` line says "p397's text decals import it
    by path": they do, from `features/decals/`), the Hub's Decals page and `docs/techniques/decals.md`;
    D4's `features/text/decals/` there reads `features/decals/`.

### Phase 2: Curved targets and the glyph grid — done

D2's grid, its data texture and the fragment lookup; a barrel and a rock with text; the grid's
cost measured on 64 text decals (GPU ms against the flat path on a flat wall).

Decisions (2026-11-30, with the user):

- **The grid is in the box's 0..1** (the surface's `uv` for a text decal, whose rect is
  `[0, 0, 1, 1]`), so it doesn't depend on the target's pose: a rebuild on a moving target writes
  the same floats and uploads nothing.
- **A cell lists at most 4 glyphs** (one texel), unrolled in the fragment, each read only when the
  one before was listed; past that the columns double, then the extra entries are dropped (warned).
- **The union is the distances' max**, taken before the coverage, so the screen range's
  derivatives run once, after the branch, in uniform control flow.
- **No switch forcing the grid** (the entries carry no `@internal` export): the measurement's
  rippled wall (3 mm, past the flat test's 2 mm) takes it over the same area.
- **The WebGL2 cost per text decal** the measurement found, on both paths, is an issue
  (`docs/issues/i145_text-decals-webgl2-gpu-cost.md`), not this phase's.

Steps: 1. the grid's data (the build and the store); 2. the material's grid path; 3. the source's
curved path; 4. the showcase and the scene runner; 5. the measurement, `yarn sbp`; 6. the plan.

As built:

- **Step 1** (`features/decals/TextDecalGrid.ts`): `buildTextDecalGrid(glyphs, box, out)`, pure,
  into a `TextDecalGridBuffer` (growable floats; `glyphCount`, `cols`, `rows`, `texels`,
  `dropped`, `atlasScaleU` / `atlasScaleV`: the atlas UV per box unit, from the widest glyph, the
  same for every glyph of a font). A span: 2 texels a glyph (its rect in the box's 0..1, y up; its
  atlas tile, v from the top), then a texel a cell (4 glyph indices, -1 past the last), row by row
  from the bottom left. A glyph with nothing inside the box is left out (as the flat path's).
  Cells about half the glyphs' mean size each way, at most 4096 (`TEXT_DECAL_GRID_MAX_CELLS`); a
  cell over 4 (`TEXT_DECAL_CELL_GLYPHS`) doubles the columns up to 3 times. `TextDecalGridStore`:
  a pool's spans in an RGBA32F texture 512 texels wide (`TEXT_DECAL_GRID_WIDTH`), its lines
  doubling up to 2048 (WebGL2's smallest limit); a place keeps its span while its grid fits, a
  larger one frees it (first fit, merged with its free neighbours, the end lowered past a free
  run) and takes a new one; `write` marks only a difference; a grown texture re-points the graph's
  `readTexel` nodes (as `TextTable`). `TextDecalLayout.ts`' `getTextDecalOffset` (the text's place
  in the box) is shared by both paths. Tests: `TextDecalGrid.test.ts`.
- **Step 2** (`TextDecalMaterial.ts`): the row is 4 texels (`TEXT_DECAL_ROW_TEXELS`): the fill and
  the outline's width; the outline's colour; the grid's glyph start (-1: flat), cell start,
  columns and rows; the atlas scale. The flat sample first; for a grid decal an `If` (in a `Fn`:
  `If` needs the builder's stack, as `MergeMaterial.ts`) reads the cell and its glyphs, each
  sampled at level 0 (`sampleMtsdfFields`' new `level`, `features/text/MtsdfNode.ts`) where the
  pixel is inside its rect, the largest median and true distance kept; the screen range after it
  from `select(isGrid, uv × atlasScale, uv)`. `createTextDecalMaterial(font, table, grid, blend)`,
  its `dispose` freeing both textures; `writeTextDecalRow(table, row, values)` takes a
  `TextDecalRowValues`. The flat path pays two more texel reads and a branch not taken. Tests:
  `TextDecalMaterial.test.ts` (its atlas linear filtered, as a font's: a nearest one is read with
  `textureLoad`; the WGSL's flat sample before the branch, four level-0 samples, the derivatives
  after them at `main`'s top level; a grid row).
- **Step 3** (`TextDecals.ts`): `shapePatch` takes the flat path (`shapeFlatPatch`, Phase 1's) when
  `findTextDecalPlane` finds a plane, else `shapeGridPatch`: the surface's patch kept (its `uv`
  already the box's: the mesh surface projects by the same `getDecalFrame`), the grid built with
  the flat path's fit, scale and align, its place's span allocated and written, the row attribute
  filled, the row written with the grid. A miss for a grid without a glyph or full grids (warned
  once per decal), dropped cell entries warned once per decal (`isGridWarned`, which replaced
  `isCurvedWarned`). The look carries its pool's `grid`. Tests: `TextDecals.test.ts` (the ball's
  miss replaced: the surface's patch, its rows and `uv`, the grid at span 0, the flat wall in the
  same pool; a rebuild writing nothing and a longer text's new span; the dropped entries' warning).
- **Step 4** (the showcase): "UN 1203" round the barrel in the scene JSON
  (`textShowcaseDecalBarrelText`: `plexSansDisplay`, `#ece6da`, `CUTOUT` under its `BLEND` leak,
  0.62 × 0.16 m at y 0.34, `depth` 0.6; appended last, the other decals' places kept) and a
  generated rock (`generateRock`, radius 0.45, detail 5, seed 2: its front the most even of a dozen
  measured, 0.12 m deep across the box; the concrete material; made after the sign) with "KM 116"
  (`createDecalEntityAsync` where a ray from +z hits it, projected along +z, yellow, `BLEND`,
  `depth` 0.6: at 0.3 the box clipped its end). The close view `curvedTextDecals` and its scene
  runner variant. The rock's generator stays in its own lazy chunks (`Rock.js`, `Asteroid.js`).
  The scene runner (WebGPU, Windows Chrome; WebGL2 on SwiftShader for `curvedTextDecals`): no
  errors, the probe hash `50e01f81`; against the `43a30b4d` baselines only the expected
  differences: the system order (three text pools now, the rock's `plexSansDisplay:BLEND`), the
  drawer shots (the view buttons), the `decals` snapshot, `textDecals`, `curvedTextDecals` and
  `materialDecals` NEW. Not recorded (`--update` with the epic's Before the PR).
- **Step 5** (the measurement): the station's `decals` case (`textShowcaseMeasureDecals.ts`,
  loaded only for it: `textMeasureCount` text decals of the grid's strings on a wall of 0.25 m
  cells, `textMeasureDecalSurface=flat|ripple`), the bench's `decals` suite (`--decal-count`, 64;
  each case against its wall alone). `npx tsx devTools/bench/textMeasure.ts --suites decals` (3
  pages a case, 300 frames, 1600 × 900, a device scale of 1, AMD RDNA 3, Windows Chrome 157), the
  GPU time over the wall alone:

  | 64 text decals | WebGPU | WebGL2 |
  | --- | ---: | ---: |
  | flat wall (a quad per glyph) | +0.14 ms | +2.58 ms |
  | rippled wall (the glyph grid) | +0.21 ms | +2.63 ms |

  The grid costs about 0.07 ms more for 64 decals on WebGPU, the same within noise on WebGL2,
  though it shades the whole box; the main thread +0.14 to +0.23 ms in each. WebGL2's 2.6 ms on
  both paths (one decal +0.2 ms: per decal) is `i145`. `yarn sbp`: every budget within, the
  initial 426.0 kB (Phase 1's 425.9), `TextDecals.js` 3.7 → 6.2 kB gzip (`TextDecalGrid.ts` 1.9
  kB of it), lazy.
- **Left for Phase 5** (with Phase 1's list): `features/decals/CLAUDE.md`'s Text decals section
  covers the grid (the span layout, the store, the cell limit and its warning, the cost),
  `features/text/CLAUDE.md`'s `MtsdfNode` line `sampleMtsdfFields`' `level`, and the Hub's Decals
  page and `docs/techniques/decals.md` the curved path and the figures above.

### Phase 3: Wear, thickness, stencil, emissive — done

D4's effects as variant bits (each off costs nothing, as text effects); the showcase's row of the
same word worn, thick, stencilled, glowing, in light and at night (the sky clock).

Decisions (2026-11-30, with the user):

- **A variant per pool:** each effect a bit (`wear`, `thickness`, `stencil`, `emissive`), a pool's
  material built with the bits its decals use. A placed decal's scene pool is
  `textDecals:<font>:<blend>`, then `:<effect>+<effect>` when it uses any (none: the id as
  before); `createTextDecalPool` takes `effects`. A pool's effect a decal doesn't use is drawn at
  zero values; a decal using one its pool lacks is refused, naming both sets. **A placed decal
  can't move pools** (its entity is its place's), so `updateDecalEntity` adding an effect throws
  (place it again).
- **The row's layout per variant**, as the text effects': the 4 base texels (the paint's roughness
  and metalness in their two free slots, always read: no bit), then a texel per effect.
- **D1's fields:** `wear: { amount, scale, edge, seed }` (cells per em, an integer seed, default 0:
  two decals of one text wear alike unless seeded apart); `paint: { thickness, roughness,
  metalness }` (`thickness` the bevel's slope, its bit only when given); `stencil: { width,
  spacing, offset }` in em, bars across the box at intervals (D4's text; D1's `bridges` dropped;
  one bridge per glyph at its centre, a stencil font's look, would need a second vertex attribute
  on the flat path and the winning glyph's centre in the grid's union: not done); `emissive: {
  intensity, color }` (default the fill's). Each `null` or left out: none.
- **Wetness** stays out (Phase 1's: the toolkit's `applySurfaceWetness` is out of the engine's
  reach).
- **The showcase's row** on a panel of its own, right of the material decals; the night view sets
  the sky's hour (the sky clock stands still).

Steps: 1. the source, the schema and the variant (the bits, the row layout, the pools, the
refusals); 2. the graph's wear, stencil and emissive; 3. the paint's thickness; 4. the showcase,
the scene runner and `yarn sbp`; 5. the plan.

As built:

- **Step 1:** `TextDecalSource.ts`: `TEXT_DECAL_EFFECTS`, `TextDecalEffect`, `TextDecalWear`,
  `TextDecalPaint`, `TextDecalStencil`, `TextDecalEmissive` (all on `aekasha/decals`). New
  `TextDecalRow.ts` (pure): `TEXT_DECAL_EFFECT_BITS` (1, 2, 4, 8), `getTextDecalRowLayout(bits)`
  (cached per set: the base texels, then `box` (wear, thickness or stencil: the box in em across
  and up, the bevel's height in metres), `wear`, `stencil`, `emissive`; -1 where the variant has
  none; at most 8 texels), `getTextDecalSourceEffects` (a `paint.thickness` of 0 keeps its bit,
  as a text effect's 0), `describeTextDecalEffects`, and the row's write moved here from the
  material (`writeTextDecalRow(table, layout, row, values)`, `TextDecalRowValues` with the
  effects' values and the box: `boxWidth`, `boxHeight` in em, `metresPerEm`). `TextDecals.ts`:
  the look's `effects` and `effectValues` (each checked: a range, a finite number, an integer
  seed, a stencil gap narrower than its spacing; a throw naming the field), the pool's `layout`
  (its table `layout.texels` wide), `checkPoolEffects`. The material takes the variant (its name
  `textDecal:<font>:<blend>:<effects>`) and reads roughness and metalness from the row (Phase 1's
  0.6 and 0 were constants). `DecalSchema.ts`: the four fields (strict, nullable);
  `.schemas/scene.schema.json` regenerated. Tests: `TextDecalRow.test.ts` (the bits, layouts and
  writes), `TextDecals.test.ts` (the effect pools and rows, the refusals, `updateDecalEntity`'s),
  `TextDecalMaterial.test.ts` (the row's surface, the name), `DecalSceneSpawn.test.ts` (the
  schema).
- **Step 2** (`TextDecalEffects.ts`, `TextDecalNoise.ts`): **wear and stencil change the glyphs'
  distances before the coverage**, so the fill, the outline, the ramp and the bevel all follow a
  worn or cut edge as a glyph's. The box coordinate is both paths' `uv1` (`vTextDecalBoxUv`), × the
  box texel's em. The wear: `amount × smoothstep(0.5, 0.8, noise) × TEXT_DECAL_WEAR_DEPTH_EM ×
  (1 − edge × inside)` subtracted from both distances, `inside` a smoothstep over
  `TEXT_DECAL_WEAR_INSIDE_EM` read from the median before the wear; the noise
  (`aekTextDecalNoise`, one shader function) two octaves of value noise over the toolkit's pcg2d
  hash, copied (integer maths: the same on SwiftShader), the seed mixed into the hash. The stencil:
  the distance from the nearest gap's centre in em, less half its width, into field units
  (`size ÷ pxRange`) and intersected (min) with the glyphs'; **with an outline each cut piece is
  outlined too** (a gap narrower than twice the outline fills with its colour). The emissive:
  its colour × intensity × the fill's coverage after wear and stencil (`emissiveNode`; the
  outline doesn't glow). Test: `TextDecalMaterial.test.ts` (each part only with its bit, its
  texel reads; no noise test of its own: its values need a GPU).
- **Step 3** (`getTextDecalPaintNormal`, the material's `normalNode`): the height the bevel's
  height (metres, the row's) × `smoothstep(0.5, 0.5 + bevel, distance)`, the normal Mikkelsen's
  surface gradient over **unnormalised** `dFdx` / `dFdy` of `positionView` (three's bump node
  normalises them, a look the same at any scale; here `thickness` is the bevel's actual slope),
  `normalView` the geometry's (the decal is `FrontSide`). Off the glyphs and on their flat tops
  the height is constant, so no blend by coverage is needed. Every derivative of the fragment's
  `main` (seven with every effect) is at its top level after the grid's samples (the test checks
  each).
- **Step 4** (the showcase; the tuning moved two things into em):
  - **The wear and the bevel in em, not field units** (their first build in field units ate twice
    as deep in `plexSansDisplay`, `pxRange` 16, as in `plexSans`, and its bevel covered a bold
    stroke whole): `TEXT_DECAL_WEAR_DEPTH_EM` 0.16 (an amount of about 0.6 takes a bold stroke
    through at the noise's peaks), `TEXT_DECAL_WEAR_INSIDE_EM` 0.05, `TEXT_DECAL_PAINT_BEVEL_EM`
    0.04 (`getTextDecalBevelEm`: at most the font's reach), shared by the CPU (the bevel's height
    in the row) and the graph. The wear's noise was linear, then squared (too timid), then
    `smoothstep(0.2, 0.9)` (thinned every stroke evenly, like a lighter weight), then
    `smoothstep(0.5, 0.8)`: about half the paint whole, the rest chipped in patches.
  - `textShowcase.scene.json`: a dark panel (`textShowcaseDecalEffectsPanel`, its material of the
    same id, 5.6 × 1.4 m at x 128.2, right of the material decals) with DANGER five times in
    `plexSansDisplay` (`#e2b93b`, `BLEND`, 0.96 × 0.3 m): plain, worn (0.55, seed 3), thick (0.8,
    roughness 0.3, metalness 0.1), stencilled (offset 0.3 em) and glowing (2.5), each alone (so
    four new scene pools, `…:BLEND:wear` and so on), each with a JSON text caption parented to the
    panel; the description names them. Appended last (meshes, decals, texts): the probe hash
    `50e01f81` unchanged.
  - The views `textDecalEffects` and `textDecalEffectsNight` (`TEXT_SHOWCASE_VIEWS`; a view's
    optional `timeOfDay`, `TEXT_SHOWCASE_DAY_HOUR` 11). **Trap: the scene's default sky box is
    activated after the scene code** (the load's `created` step), so `?textShowcaseStation=`'s
    night sets the hour from an `onSkyBoxChange('activate')` listener (removed at the exit); the
    tab's `fly` sets the hour on every flight (a view's, else 11). Their scene runner variants.
  - `yarn sbp`: the `app` group 29.3 KiB over its 29 KiB budget (every scene's JSON is in the
    first download): raised to 30 KiB in `sbp.config.ts` with the reason. The initial 426.3 kB
    (Phase 2's 426.0); `TextDecals.js` 6.2 → 8.4 kB gzip, lazy.
  - **The scene runner** (WebGPU, **on the MacBook Air M2 from here on**: the Apple GPU, the
    local Chromium; Phases 1-2's runs were the PC's Windows Chrome): no errors, the probe hash
    `50e01f81` on every run. The Mac's local baselines predate p396, so all 75 runs with a
    baseline failed on differences they explain: the system order (no decal pools,
    `decalSync`, `mergeBatchSync` in the baselines), the drawer shots (the view buttons, the
    captions in the Text tab) and `screenText`'s snapshot (0.65 %: p396's Decals wall at the
    frame's edge); 43 snapshots within tolerance; the 30 runs of the decal variants NEW, the day
    and night ones checked by eye. Not recorded: record on `main` first (the epic's Before the
    PR).
- **Left for Phase 4:** the material decal layer's `TEXT` source gets the same effect parts;
  `TextDecalEffects.ts` reads its values from a `TextTable` row (`TextDecalEffectContext`), so the
  layer, whose values are uniforms, needs the context to take nodes (a row texel or a uniform).
- **Left for Phase 5** (with Phases 1-2's lists): `features/decals/CLAUDE.md`'s Text decals
  section covers the effects (the variant per pool and its refusal, the row layout, the em
  constants, the distance effects, the paint's normal, the stencil's outline, the sky box trap is
  the showcase's), the Hub's Decals page and `docs/techniques/decals.md` the effects (the
  showcase's panel as an example; a `#region` in the scene's code needs a code-made one, the
  panel is JSON).

### Phase 4: Material text decals — done

D3: the layer's `TEXT` source; a crate material with a stamped serial number on every crate.

Decisions (2026-11-30, with the user):

- **The source** is a placed text decal's without `blend` (it's mixed into the material's own
  colour), its `fontSize` in UV units per em (only `fit: 'NONE'` reads it); the decal's own
  `roughness` and `emissive` are refused for `TEXT` (its `paint.roughness` and `emissive` set
  them); `color` tints its colours, `opacity` scales it, `normalStrength` scales its bevel.
- **The box's aspect is the UV rect's** (`uv.size`), the UVs taken as evenly scaled: on stretched
  UVs the text stretches, as an atlas decal does.
- **Always the glyph grid** (D3), no quads: one grid store per material (a `TextDecalGridStore`,
  every text decal's span by its index), the lookup inside the decal's rect only. The grid is in
  the box's 0..1, so moving or turning the decal rebuilds nothing.
- **The effects are the pools' variant bits, per decal** (build time, from its source); its
  values vec4 uniforms in a pool row's layout. Phase 3's "Left for Phase 4": the effect context
  reads `texel(index)` (a pool's table row, a material decal's uniform).
- **The bevel in the decal's own frame:** a pool's needs metres per em, which a material's
  meshes don't share, so the paint's slope is solved in em and its normal goes through the mesh's
  UV frame as an atlas decal's normal map does.
- **The fonts load with the material:** a scene's `fonts` are awaited only in `assetsLoaded`,
  after its materials are made, so the layer's `loadAsync` loads the text code and awaits
  `loadFontAsync` (sharing the scene's load). Without `text()` the decal is left out, warned.
- **The gather:** the schema's material decal `source` a choice of `ATLAS` and `TEXT`; the
  texture closure skips `TEXT`; the scene's materials' text decals' fonts appended to its `fonts`
  (so the manifest names `text`); `collectFromScenes` collects their characters. A streaming
  cell's inline material stays as it was (warned).
- **The showcase:** a crate material (`textShowcaseDecalSerial`) with a worn stamp and a raised,
  stencilled line on three crates, and a text on the code's basic sign.

Steps: 1. the effect context's texel reads and the row's pack; 2. the source, schema and
gather; 3. the load and the base graph; 4. the effects and the bevel; 5. the showcase, the scene
runner and `yarn sbp`; 6. the plan.

As built:

- **Step 1:** `TextDecalRow.ts`' `packTextDecalRow(layout, values, out)` (pure, into any float
  array; `writeTextDecalRow` keeps its signature over it) and `TEXT_DECAL_ROW_MAX_FLOATS` (32).
  `TextDecalEffectContext` takes `texel(index)` in place of `table` and `row`. The pool material
  reads each texel once (`texels[index] ??=`): a pool with thickness and wear or stencil read the
  box texel twice, now once (17 → 16 loads); every other variant's shader unchanged. Tests:
  `TextDecalRow.test.ts` (the pack against the table's write), `TextDecalMaterial.test.ts` (the
  box texel read once).
- **Step 2:** `DecalTypes.ts`' `MaterialTextDecalSource` (`Omit<TextDecalSource, 'blend' |
  'fontSize'>` with `fontSize` in UV units; on `aekasha/decals`), `MaterialDecalSource` the union.
  `DecalSchema.ts`' `MaterialTextDecalSourceSchema` (`TextDecalSourceSchema.omit({ blend })`,
  strict, not on the schemas entry, as `TextDecalSourceSchema`), the material decal's `source` a
  discriminated union, a refinement refusing `roughness` and `emissive` with `TEXT`;
  `.schemas/` regenerated. The gather: `textureClosure.ts` skips `TEXT`; `sceneDecals.ts`'
  `listSceneMaterialTextDecals(scene, registries?)` (the scene's `materials`, listed ones through
  pass 1's registry, and its meshes' inline `mat` and `matOverrides`, a listed mesh's through the
  registry) and `resolveMaterialDecalFonts` (the scene pass, after the fogs, before the texts and
  fonts); `fonts.ts`' `listSceneFontTexts(scene, registries?)` adds them (`collectFontChars`
  passes `reg`). `devTools/gather/CLAUDE.md` updated. Tests: `MaterialDecalRefs.test.ts`,
  `devTools/gather/fonts.test.ts` (a material's text decals: the fonts, the manifest, an unknown
  font, the refusals, the collection's list).
- **Step 3:**
  - `TextDecalResolve.ts` (new, shared): the source's defaults (`TEXT_DECAL_DEFAULTS`), checks
    (`checkTextDecalChoice`, `checkTextDecalSource(source, where, unit)`), layout
    (`layoutTextDecalGlyphs`) and paint (`resolveTextDecalPaint`: colours, outline width, effects
    and values), moved out of `TextDecals.ts` (no change in behaviour or messages).
  - `TextDecalMaterial.ts` exports `buildTextDecalGridDistances` (its cell var's name a
    parameter since step 5: two lookups in a shader named it twice, three warned and renamed one)
    and `composeTextDecalPaint` (the fill, the outline, the premultiplied composite); every pool
    variant's WGSL hashed the same before and after.
  - `MaterialTextDecals.ts` (a lazy chunk): `loadMaterialTextDecalFontsAsync(decals, scope)` (each
    font once, `runInAssetOwnerScope` in the scope the material's load started in; a failed font
    logged, its decal left out at the build) and `createMaterialTextDecals(material, uniforms,
    where)`: per material a grid store made with its first text decal (disposed with the
    material), the fonts' atlas nodes at `userData.uniforms['decals_font:<id>']` (what a scene's
    release sees), per decal its row as `decal<i>_row<k>` vec4 uniforms (`metresPerEm` 1: the
    bevel's height in em), the grid lookup in an `If` on the rect, the screen range and paint
    after it at the top level. A decal whose font isn't loaded, whose values don't check (a
    warning, not a throw: one bad decal doesn't fail a scene's material) or whose text has no glyph
    in its rect is left out, warned.
  - `MaterialDecalLayer.ts`: each source gives a paint (`MaterialDecalLayerPaint`: albedo, alpha,
    normal, roughness, metalness, emissive, glow), one composite over the sockets; the atlas path
    `paintAtlasDecal` (18 atlas decal materials' WGSL hashed the same before and after); the
    common placement `MaterialDecalPlace`; `MaterialDecalUniforms.rect` an `ATLAS` decal's only.
  - The load (as built in step 5): `MaterialDecalLayerEntry.ts`' `loadAsync` takes the owner
    scope, loads the layer's chunk, then its `loadMaterialTextDecalsAsync(decals, scope)`, which
    for `TEXT` decals with `text()` installed (`decalState.sourceLoaders` has `TEXT`) `import()`s
    the text chunk and loads the fonts. Step 3's entry `import()`ed the text chunk itself: the
    check and the call moved into the layer's chunk (−0.1 kB of the first download).
  - Tests: `MaterialTextDecals.test.ts` (without `text()`, the load and its scope, a failed font,
    the uniforms, atlas node and grid, the shader's derivatives at `main`'s top level after the
    grid's samples, a shared store and atlas, the store's disposal, the decals left out);
    `MaterialDecalLayer.test.ts` (`rect` optional).
- **Step 4:** `TextDecalEffects.ts`' `getTextDecalPaintSlope(ctx, distance)`: the height's
  gradient in the box's em from the screen derivatives of the height and of the em coordinate, a
  2 × 2 solve regularised as `det ÷ (det² + 1e-20)` (**trap: three built a `select` of it as an
  `if` and moved the height's derivatives into the branch**). The material text decal: wear and
  stencil on the distances (`applyTextDecalDistanceEffects`), the glow
  (`getTextDecalEmissive` × opacity × rect) added over the emissive after its cover (the paint's
  `glow`), the bevel `(−slope × normalStrength, 1)` turned by the decal's rotation through
  `getMaterialDecalUvFrame` (exported from the layer; none on basic). A text decal's `emissive`
  turns on the emissive socket (a basic material's too). Tests: `MaterialTextDecals.test.ts` (each
  effect only with its source, on standard and basic; every effect on UV set 1, turned, with
  `normalStrength`).
- **Step 5** (the showcase):
  - `textShowcase.scene.json`: `textShowcaseDecalSerial` (`#7d5c3a`, roughness 0.85; LOT 4471-B
    in `plexMono`, `#2a2420`, worn 0.45 / scale 8 / seed 5, at `[0.5, 0.66]` × `[0.8, 0.18]`; THIS
    SIDE UP in `plexSansDisplay`, `#b8231c`, stencil 0.07 / 0.55 / 0.3, thickness 0.6, roughness
    0.45, at `[0.5, 0.3]` × `[0.84, 0.17]`) on three 0.6 m crates (`textShowcaseDecalSerialCrate1-3`,
    two at x 119.65 and 120.35, one on top at 120, z −1.3, behind the turning box), appended last
    (the probe hash `50e01f81` unchanged); the description names them and the view.
    `textShowcaseDecals.ts`: STAFF ONLY over the basic sign's decals (in the Hub's
    `material-decals` region). The close view `materialTextDecals` (`TEXT_SHOWCASE_VIEWS`, from
    the front right past the turning box's sweep and the stamped crate) and its scene runner
    variant.
  - Seen in the dev server (WebGPU, and WebGL2 on SwiftShader): every face of every crate, the
    worn stamp, the raised stencil, the sign's text; no console errors.
  - `yarn sbp`: the initial 426.9 kB (Phase 3's 426.3: the scene's JSON +0.2, the layer entry's
    owner scope, and the chunks the projected and material text decals now share split out, each
    named in the first download's preload table, `__vite__mapDeps`), `assets/index.js` 422.2 kB,
    0.2 over: `sbp.config.ts` 427 → 428 and 422 → 424 KiB with the reason. Lazy:
    `MaterialTextDecals.js` 1.7 kB, `MaterialDecalLayer.js` 2.6 kB, `TextDecalResolve.js` 6.8 kB
    gzip (the shared text code: its new chunks are `verify:baselines --update`'s at the PR).
  - **The scene runner** (`--only textShowcase`, WebGPU, the MacBook Air M2): no errors, the probe
    hash `50e01f81` on every run; 72 passed, 5 new (`materialTextDecals`), 33 failed on expected
    differences only: the scene tab's drawer shot in every debugger run (the new view's button),
    and the `decals`, `textDecals`, `curvedTextDecals` and `materialDecals` snapshots (their
    diffs the serial crates and STAFF ONLY). Not recorded (the epic's Before the PR).
- **Follow-ups (p398's, which this plan blocks):** a material decal's resize or text change from
  an editor needs its grid and row rewritten (the uniforms are kept, the grid is built once at the
  material's build); the gather's character collection reads a material JSON as written, not with
  its save entries (`__saveData`), so an editor's saved text change needs them applied there.
- **Left for Phase 5:** `features/decals/CLAUDE.md`'s material decal layer section (the `TEXT`
  source and its refusals, the load through the layer's chunk and the fonts' owner scope, the
  grid store per material, the row uniforms `decal<i>_row<k>`, the font atlas node, the bevel in
  the decal's frame and the slope's trap, the paint composite and `glow`, the tests, the check:
  the serial crates and `materialTextDecals`), the Hub's Decals page (material text decals: the
  `material-decals` region now shows STAFF ONLY; the serial crate material is JSON) and
  `docs/techniques/decals.md`.

### Phase 5: The Hub and the docs — done

The Decals page's Text decals section with the showcase's regions; `features/text/CLAUDE.md` and
`features/decals/CLAUDE.md` (their Text decals sections, `aek:covers`); `docs/techniques/decals.md`.

Steps: 1. the nested and root `CLAUDE.md` files; 2. the Hub (the Decals and Text pages, a region
in the showcase); 3. the handbook, `text-fonts.md`, the techniques index and `readme.md`; 4. the
plan.

As built (2026-11-30; Phases 1-4's "Left for Phase 5" lists all done):

- **Step 1:** `features/decals/CLAUDE.md`: a `## Text decals` section (the source and its
  defaults, what loads when, the pools and their refusals, the row texel by texel, the flat path,
  the glyph grid and its store, the material, the effects and the em constants, text decals in a
  material and their load, the gather and p398's follow-ups, Phase 2's figures and `i145`, the
  tests and the check); Decal surfaces and sources gained a kind's optional parts (`isLoaded`,
  `loadAsync`, `getPool`, `shapePatch` and its miss's trap), a pool's `attributes`,
  `DecalPatchTarget.index` and the lazy kinds (`sourceLoaders`); The material decal layer the
  `TEXT` source's union, the owner scope, `rect` an `ATLAS` decal's only, the paints' composite
  and `glow`, the texture closure skipping `TEXT`. `features/text/CLAUDE.md`: a pointer in its
  header, the `MtsdfNode` line (imported by `features/decals/`, its chunk split,
  `sampleMtsdfFields`' `level`), the showcase's Decals station with the text decals, their views
  and the sky box trap. The root `.claude/CLAUDE.md`: the map's decals line, Bootstrap flow's
  `decals()`. D4's `features/text/decals/` reads `features/decals/` in every one.
- **Step 2 (a test scene file changed, comments only):** `textShowcaseDecals.ts`' new region
  `text-decal-curved` round the rock's `createDecalEntityAsync` (KM 116), the curved path's code
  on the Hub; the JSON's decals and the serial crate material are hand-written blocks (a `.json`
  has no regions), STAFF ONLY the existing `material-decals` region. The Decals page: `aek:covers`
  `Text decals`, the tags and description, the intro and the scene caption (the views), a
  `## Text decals` section after Material decals (placed, flat and curved, effects, a pool, in a
  material, the cost: Phase 2's table, `hub:issues/text-decals-webgl2-gpu-cost`, the three
  chunks' sizes through `{{sbp:app.chunk:…}}`), and Installing it, Surfaces and sources, What
  decals cost, Debugging (the five variants), Key APIs and Read more. The Text page: its
  collection paragraph names the decals, its stale note replaced by the real limit (a material's
  save entries aren't applied to the collection), a `## Text on meshes` pointer, Read more, two
  tags. `yarn hub:build`: no warnings.
- **Step 3:** `docs/techniques/decals.md`: text decals in the intro, What it is (a paragraph and
  a diagram), Performance (Phase 2's table, `i145`), Maps, a `### Text decals` how-to under
  Import into Ækasha, the `TEXT` source's and the effects' parameter tables and
  `createTextDecalPool`'s options, Variations (a text decal against a text, a material one against
  a placed one, signs), Pitfalls (a checklist item and eight pitfalls) and the example ids.
  `text-fonts.md`'s collection line and note, the techniques index's row and list line,
  `readme.md`'s Decals line. The four DANGER sources are a JSON array (four bare objects aren't
  JSON, which Prettier skips). Prettier run on the handbook and the Decals page (both clean at
  `HEAD`); the Text page's `guide.md` wasn't clean at `HEAD` and is left as it was.
- **Not run:** the scene runner (the scene's change is a comment) and `yarn sbp` (no code
  changed).

### Phase 6: Versions and done — done

On the `p396-decals` branch's bump. `CHANGELOG.md`; mark the plan done.

As built (2026-11-30): no bump (the epic's `p396-decals` notes: the engine, toolkit and app minors
come once, at p398's end, before the PR). `CHANGELOG.md`'s branch entry took p397: its heading
(`p396 Phases 1-6, p397 Phases 1-6`), a paragraph in its intro, the text decals and a source
kind's optional parts under Engine, the showcase's text decals under App, the gather, the bench's
`decals` suite, the scene runner's views, `i145`, the docs and the budgets under Project. The
plan moved to `_DONE_p397_text-decals.md`; p398's `Blocked by` dropped, and Phase 4's two
follow-ups written into p398's Phase 2 (the material text decal's grid rewrite, the collection
without save entries). The epic's `p396-decals` notes say p397 is done and what its "Before the
PR" takes from it (the new chunks and exports, the scene runner's new views).

## Verification

`yarn test`; `yarn verify:scenes --only textShowcase` (the decals station in the baseline, both
backends); Phase 2's figures.

## Non-goals

Per-glyph patches on curved targets (the grid replaces them), text along a curve, decals on skinned
meshes (p396's non-goal).
