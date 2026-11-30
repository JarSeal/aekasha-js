Status: in progress | Phases 1-2 implemented
Category: Decals, Text
Epic: p390_text-rendering-and-text-decals.md
Blocks: p398_decal-editing-and-bake.md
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

### Phase 3: Wear, thickness, stencil, emissive

D4's effects as variant bits (each off costs nothing, as text effects); the showcase's row of the
same word worn, thick, stencilled, glowing, in light and at night (the sky clock).

### Phase 4: Material text decals

D3: the layer's `TEXT` source; a crate material with a stamped serial number on every crate.

### Phase 5: The Hub and the docs

The Decals page's Text decals section with the showcase's regions; `features/text/CLAUDE.md` and
`features/decals/CLAUDE.md` (their Text decals sections, `aek:covers`); `docs/techniques/decals.md`.

### Phase 6: Versions and done

On the `p396-decals` branch's bump. `CHANGELOG.md`; mark the plan done.

## Verification

`yarn test`; `yarn verify:scenes --only textShowcase` (the decals station in the baseline, both
backends); Phase 2's figures.

## Non-goals

Per-glyph patches on curved targets (the grid replaces them), text along a curve, decals on skinned
meshes (p396's non-goal).
