Status: implemented (Phases 1-6)
Category: Decals, Debugger
Epic: _DONE_p390_text-rendering-and-text-decals.md
Blocks: _DONE_p399_text-showcase-scene-and-hub.md
Related: `src/_engine/debug/editors/CLAUDE.md` (the material editor: its tabs on `createEditorDrawer`, `registerMaterialEditorPreparer`, the per-material records, undo, the save source `_dbg__MaterialSave.ts`), `src/_engine/kernel/render/CLAUDE.md`'s Texture bakes (`bakeTexture`'s `mesh` UV-space bake, `exportBakedTexture`), `devTools/devFiles/CLAUDE.md` (what a dev save can write), p990_follow-ups-from-done-plans.md (the material editor's next steps; "Start editor view", p090, is still a prompt in `docs/templates/todo-plan-prompts.txt`)

# Decal Editing and the Decal Bake — Plan

Editing decals in the debugger and baking them into a material (the epic's D9):

- **Material decals** (p396 D2, p397 D3) in the existing material editor (p084, p085): a Decals
  tab to attach, remove and edit them on the preview stage.
- **Placed decals** (p396 D1's `DECAL` entities) in an edit window per entity, with undo and the
  scene save.
- **The bake:** a material's decal layer rendered into a texture in its mesh's UV space, so the
  decals cost one texture fetch instead of their layer, exported in dev through the dev file
  server.

The user asked that decal editing wait for "the material editor plan". The editor is already built
(p084, p085 done), so this plan builds on it. Placing decals in the scene with move / rotate gizmos
waits softly on the "Start editor view" plan (p090, not written yet; see Non-goals).

## Design

### D1. The Decals tab (material editor)

A tab beside Params and Settings (`_dbg__MaterialEditorDecals.ts`), shown for a material the
decal layer supports (p396 D2: not terrain, not the merge material; the tab says why when
hidden):

- **The list:** the material's decals (up to `MAX_MATERIAL_DECALS`), add (source kind: atlas
  cell or text), remove, reorder (draw order), duplicate.
- **Per decal:**
  - Source: an atlas and a cell picker (the cells' previews from the atlas texture) or, for
    text, the text field, the font picker (the scene's fonts and the toolkit's), align, fit.
  - Placement: UV set, centre, size, rotation, as fields; and **pick on the ball**: a click on the
    preview stage raycasts the shown mesh and writes the hit's UV as the centre (Shift + drag
    scales, Alt + drag rotates), so placement doesn't need the UV numbers.
  - Look: colour, opacity, blend (over / multiply), and for text p397's outline, wear (amount,
    scale, edge, seed), paint (thickness, roughness, metalness), stencil, emissive.
  - **Paint thickness is the "normal map":** a thickness value makes the text read as thick paint
    from its computed normal (p397 D4). An atlas decal's normal is its atlas' `normalRough`; a
    `normalStrength` scales either.
- **The preview shape:** the stage's ball has poor UVs for decals at the poles; the tab adds the
  stage's shape choice (ball, rounded box, plane, cylinder; the "other preview shapes" in p990's
  material editor follow-up) with each shape's UV layout shown as an overlay toggle.
- **Edits** are the editor's overrides (`overrides.decals` in the per-material record, through
  `patchMaterialRecord`), live on the copy (uniform writes; an add, remove or source kind change
  rebuilds the copy), recorded for undo (`materialEditor.setValue` with section `decals`), and
  saved by the existing save source into the scene's `__saveData` (or, when the material isn't
  in the scene, "Not saveable", as today). The gather's material merge learns the `decals` list
  (merged by index, whole entries compared).

### D2. A placed decal's edit window

The `DECAL` entity's window (a window kind registered by `features/decals/debug/`): its target (an
entity picker), placement (position on the target, normal, up, size, as fields; a "Snap to
target" re-projecting onto the target's nearest point), the source and look as D1's, its pool and
material. Edits rebuild its patch (p396's queued rebuild), record undo per field, and save the
entity's `__saveData`. A "Select in scene" button frames the camera on it. The Decals debug tab
lists pools (capacity, used, FIFO pressure) and placed decals.

### D3. The bake

- **What:** for a mesh and its material's decal layer, `bakeTexture({ id, size, mesh: {
  geometry }, outputs: { albedo, normalRough, emissive? } })` renders the layer alone (the decals
  over a transparent base) into the mesh's UV space. The material then reads the baked textures as
  one more layer (`{ kind: 'BAKED', textures }`, the layer's own source kind) instead of the
  decals: one fetch per output per pixel, whatever the number of decals.
- **Needs:** a UV set with no overlapping islands (the bake writes each texel once; overlaps
  merge); the tab checks the chosen UV set for overlaps (a CPU pass over the triangles' UV
  areas, warned with the overlapping share) and offers `uv1` when the mesh has one.
- **Live:** "Bake" in the tab shows the baked result on the stage immediately (a toggle switches
  live layer ↔ baked, for comparing).
- **Export in dev:** "Export baked" writes the PNGs through `exportBakedTexture` (dev files; the
  `textures/` folder next to the material, or a chosen one), then writes `*.texture.json`s for them
  and a material change replacing the `decals` list with a `BAKED` entry (through the dev file
  server's commit, with its confirm dialog and backup). `yarn assets` encodes the PNGs like any
  texture. The original decal list is kept in the material JSON as `decalsSource` so a later edit
  can rebake.
- **Production:** no saving (the dev file server is the debug env's; a backend is needed). The
  API stays usable at runtime for a game that bakes decals itself (a bake at load, not saved).
- **Placed decals** can't bake (they're per entity on any surface); a later option could bake a
  target's placed decals into its own material variant. Recorded as a follow-up.

## Phases

### Phase 1: The Decals tab, atlas decals — done

D1's list, atlas source, placement fields and picking, overrides, undo and save; the preview
shapes; tests on the override merge and the gather's `decals` merge.

As built:

- **The tab is the decals feature's**, `features/decals/debug/` (`_dbg__MaterialEditorDecals.ts`,
  the edits without UI `_dbg__MaterialDecalEdits.ts`, `_dbg__MaterialDecalGestures.ts`,
  `_dbg__MaterialDecalUvPanel.ts`, `_dbg__MaterialDecalCells.ts`), registered by `decals()`'
  `onDebug` (`_dbg__Decals.ts`) through the editor's new layer tabs
  (`debug/editors/material/_dbg__MaterialEditorLayerTabs.ts`: `registerMaterialEditorLayerTab({ id,
  orderNr?, createTab(host), layer: { key, updateCopy(copy, prev, next) } })`, shown between Params
  and Settings), so the editor still imports no feature code. The host (`MaterialEditorTabHost`):
  the selected material, its copy and status, the layer's value and base value,
  `setLayerValue(key, value, { label, coalesceKey, last })`, `refresh`, the preview mesh, the view
  camera and the canvas.
- **Overrides are whole values, not merged by index** (D1's "merged by index, whole entries
  compared" dropped: a list merged by index can't remove or reorder an item). The record keeps a
  layer's value as the JSON's own key (`overrides.decals`, the whole list, deviation-only against
  the material's own: none, null and `[]` alike), `setMaterialOverride`'s section `layers`; the
  save source writes it whole into the scene's entry (only a registered layer tab's key: one
  nothing edits stays in the record); the gather already replaced it (the entry's spread in
  `mergeMaterialProps`), now tested for a listed material and a mesh entry's `mat`
  (`sceneDecals.test.ts`). Undo: `materialEditor.setValue` with section `layers`, path the key,
  `prev` / `next` the whole value (`null` for none), coalesced per `<key>.<index>.<field>`.
- **Live or a new copy:** the tab's `updateCopy` (`updateMaterialDecalUniforms`) writes placement,
  colour, opacity, normal strength, a roughness or emissive value and another cell of the same
  atlas (`rect`) into the `decal<i>_<name>` uniforms; anything else (add, remove, reorder, another
  atlas or source kind, the UV set, roughness or emissive turned on or off, a decal the build left
  out) returns false, and the editor saves the value and makes the copy again (its load builds from
  the record).
- **The editor's load now loads a decal material's needs:** `loadMissingTextures(props)` runs the
  layers' `loadAsync` (the decal layer's chunk) before reading the texture ids, then
  `ensureMaterialDependencies` with the copy's props (its decals and type; its TSL file left to the
  editor). Before, a decal material's copy was built without the layer's code or its atlas slots.
- **The preview shapes are a Settings tab setting** (`previewShape`, per material, Preview folder;
  `_dbg__MaterialEditorShapes.ts`): ball, rounded box, plane, cylinder, each with three's own `uv`
  (overlapping on the box's faces and the cylinder's caps) and a `uv1` without overlapping or
  mirrored islands at one texel density (the box's faces in a 3 × 2 grid, the cylinder's side under
  its caps), which Phase 4's bake can use.
- **The UV layout overlay is a 2D panel in the tab**, not a texture on the mesh: the shape's layout
  in the active decal's set (the covered area faint, the islands' borders drawn), each decal of
  that set as its turned rect (the active one filled, a tick on its top edge). A press on it places
  the active decal and a drag moves it.
- **Picking** acts on an "Active decal" select (a new decal becomes it): with "Pick on the shape" on,
  a click on the stage (released within 4 px) places its centre from the raycast's `uv` or `uv1`
  (sets 2 and 3: none), a plain drag still orbits; Shift + drag scales (×e per 100 px) and Alt +
  drag turns, on the stage and on the panel, taken before the orbit controls. The tab's UI state is
  `AEK_debugMatEditorDecalsUI` (`active`, `pick`, `showUvLayout`).
- **Cell thumbnails** (a folder per atlas decal, closed by default): cut from one readback of the
  atlas's `albedoAlpha` slot (`renderTexturePreviewAsync`, 1024 px), on light grey (a checker hid
  the thin cracks), only for a loaded atlas (a decal's own always is: an atlas change makes the copy
  again, which loads it).
- A field's reset value is the material's own decal at its index (of the same kind), else its value
  when the tab was built.
- `textShowcase`'s stamped crate and decal panel moved from the scene JSON into
  `textShowcaseDecalStamped.material.json` and `textShowcaseDecalPanel.material.json` (the editor
  lists material files only; the resolved scene data unchanged); the serial crate (text decals)
  stays inline until Phase 2.
- Checked in Chrome on WebGPU (M2): the crate's decals in the tab, a field edit live, an add making
  the copy again, undo and redo, the pick, Shift + drag, the panel, the thumbnails, each shape, and
  Save scene writing the whole list into the crate's `__saveData.textShowcase` entry, the record
  emptied and the copy built from the entry after the reload (the file put back after).
- Tests: `_dbg__MaterialSave.test.ts` (layer overrides), `_dbg__MaterialEditorLayerTabs.test.ts`,
  `_dbg__MaterialEditorShapes.test.ts`, `_dbg__MaterialDecalEdits.test.ts` (on copies built in
  Node), `_dbg__MaterialDecalGestures.test.ts`, `devTools/gather/sceneDecals.test.ts`.

### Phase 2: Text decals in the tab — done

D1's text source and look, the font picker; the editor's preparer loads a font the material names
(`registerMaterialEditorPreparer` from the text feature's debug module, the editor importing no
feature code).

From Phase 1:

- A `TEXT` decal's folder already shows its placement and look; its source fields, "Add text
  decal" and a text decal's thumbnail aren't there. `setDecalField` and
  `updateMaterialDecalUniforms` treat any change of a `TEXT` source as a new copy (the grid and row
  are build-time, below); its placement, colour, opacity and normal strength are uniforms already.
- The editor's load runs the layers' `loadAsync` now, which for `TEXT` decals loads the text decals'
  chunk and their fonts (`loadMaterialTextDecalsAsync`, in the owner scope current then): a font
  preparer may not be needed; check that the editor's exit hands those fonts to the current scene
  as it does its textures (`retagLoadedTextures`).

From p397 (`_DONE_p397_text-decals.md`; the text decals' code is in `features/decals/`, not
`features/text/`, so the preparer is likely the decals feature's debug module's,
`src/_engine/features/decals/CLAUDE.md`'s Text decals):

- A material text decal's resize or text change needs its glyph grid and row rewritten: the
  placement and the row are uniforms (`decal<i>_row<k>`), but the grid (one `TextDecalGridStore`
  per material, every text decal's span by its index) is built once, at the material's build
  (`MaterialTextDecals.ts`' `createMaterialTextDecals`). Moving or turning one rebuilds nothing.
- The gather's character collection (`collectFromScenes`, `listSceneFontTexts`) reads a material
  JSON as written, not with its save entries (`__saveData`), so a text changed in the editor and
  saved needs them applied there, or its new characters aren't collected.

As built:

- **No font preparer for the load** (Phase 1's note held): the layer's `loadAsync` loads a copy's
  fonts. **A preparer for the exit** (`_dbg__MaterialDecalFonts.ts`, `decals:fonts`, registered by
  `_registerDecalsDebug`): it records the fonts a copy's text decals name that aren't loaded, and
  the exit gives their atlases (`font:<id>`) the current scene as an owner, as
  `retagLoadedTextures` does the editor's textures. The editor's `loadMissingTextures` now starts
  the preparers before the layers' load (each one's synchronous part sees what isn't loaded yet;
  the texture sets' preparer doesn't read the layers).
- **A text decal changes in place** (D1's "live on the copy" for text): `MaterialTextDecals.ts`
  keeps each built decal's font, effect bits and row uniforms, and registers per material
  (`MaterialTextDecalUpdates.ts`, a `WeakMap`, import-free beside types so the tab doesn't load
  the text decals' chunk) `prepareMaterialTextDecalUpdate(material, index, decal)`: the decal laid
  out again into its own grid buffer, and the write of its grid span and row, or null for a new
  copy (another font, an effect bit on or off, values that don't check, no glyph, a decal left
  out). `updateMaterialDecalUniforms` uses it for a `TEXT` decal whose source **or size** changed:
  Phase 1 wrote only the size uniform, which stretched the text (its grid and the row's box in em
  are laid out in the rect). Live: the text, align, fit, sizes, colours, the outline (no effect
  bit: its width is a row value) and every effect's values; a new copy: the font, an effect
  turned on or off.
- **The tab** (`_dbg__MaterialTextDecalItems.ts`, the fields; `_dbg__MaterialTextDecalEdits.ts`,
  the edits without UI): "Add text decal" (the last text decal's font, else the scene's first
  font with an output); a text decal's source in its folder where an atlas decal's atlas and cell
  are (the text, two lines, written per keystroke; the font, searchable, the scene's fonts first,
  marked "not in this scene" and "no output: yarn assets"; align and fit, segmented; the font size
  with fit `NONE` only; line height, letter spacing, text colour), a note under the text naming
  the characters a loaded font's atlas lacks (its fallback is drawn) and the fix, and a "Text
  effects" folder (outline, wear, stencil and glow each a switch and its values; "Raised paint"
  (thickness) and the paint's roughness and metalness). A default is left out of the JSON, an
  effect's object made with its first value and removed when turned off (a thickness of 0 keeps
  the bit). No own roughness or emissive on a text decal (the schema refuses both with `TEXT`).
  A text cleared while typing writes nothing until a glyph or the blur (a text without a glyph
  makes the copy again, which rebuilt the tab under the cursor). Undo: one entry per field
  (`<index>.text.<field>`). No text thumbnail (D1 asks none; the stage shows it).
- `TEXT_DECAL_DEFAULTS` moved from `TextDecalResolve.ts` to the import-free `TextDecalSource.ts`
  (the tab reads them; `TextDecalResolve.ts` would have pulled the text layout into the debug
  chunk).
- A number field's `min` off its step's grid shifted typed values (the kit snaps to `min + k ×
  step`: Phase 1's size, min 0.001 and step 0.01, saved a typed 0.4 as 0.401): the size's min is
  0.01, the font size's 0.005, the wear scale steps by 0.5.
- **The gather's collection applies the save entries** (p397's follow-up):
  `listSceneMaterialTextDecals(scene, registries, sceneId?)` applies a listed material's and a
  listed mesh's latest entry for the scene first, through `saveEntries.ts`' `mergeMaterialProps`
  and `mergeGeoOrMat` (moved from `sceneAssets.ts`, which `sceneDecals.ts` can't import: a
  cycle); `listSceneFontTexts` and `collectFontChars` pass the scene id.
- `textShowcaseDecalSerial` moved from the scene JSON into
  `scenes/textShowcase/textShowcaseDecalSerial.material.json` (the resolved data gains only its
  `debugData`; Prettier's compact arrays, as the dev file server writes them).
- Checked in Chrome on WebGPU (M2, `textShowcase` through the test bridge): the serial crate's
  fields; typing (with an "Ö" plexMono lacks: the note named it, the fallback drew), a resize
  across (the text re-fitted, not stretched), the wear amount, undo and redo, the outline, all
  live (the tab kept); the font change a new copy; "Add text decal"; Save scene writing the whole
  list into the material's `__saveData.textShowcase` (the file put back after). From
  `exampleEcs` (no fonts): the editor loaded both fonts in its scope and drew them; the exit ran
  clean. Not checked end to end: the gather's stale-font warning (no font in the repo collects its
  scenes' characters; `fonts.test.ts` covers it).
- Tests: `MaterialTextDecals.test.ts` (the change in place), `_dbg__MaterialDecalEdits.test.ts`
  (a text decal's live and new-copy changes), `_dbg__MaterialTextDecalEdits.test.ts`,
  `_dbg__MaterialDecalFonts.test.ts` (through the editor's `loadMissingTextures`, so its order
  too), `devTools/gather/fonts.test.ts` (the listing and the collection with save entries).

### Phase 3: Placed decals' edit window and the Decals tab — done

D2; the window's undo and save; the showcase's placed decals edited and saved in a test run.

As built:

- **Engine (shipping code):** `DecalPools.ts` keeps the live pools in a set (`getLiveDecalPoolStates`,
  `@internal`; added at the pool's creation, removed when it ends) and counts the FIFO's evictions
  (`PoolState.evictions`: a spawn that took the oldest drawn decal's place), the tab's pressure
  figure; `isDecalPlaceAppId` (a pool place's own fixed app id, `decalPool/<pool>/<place>`, isn't
  a decal's: a code decal's key is `#<entityId>`); `getDecalEntityPlace` gives the decal's size as
  drawn. All in the pools' lazy chunk.
- **The schema:** `up`, `size`, `depth` and `material` take `null`, the default, as the texts'
  `maxWidth` and `lineHeight` (a save entry's decal merges over the file's field by field, so it
  can't drop a field: a size back to the source's, or a text decal over a file's atlas one with a
  `material`); `ATLAS` needs a non-null material, `TEXT` refuses one; the spawn drops the nulls.
- **Kept edits:** `debug/DecalDebugStorage.ts` (not `_dbg__`: the scene spawn applies it behind
  `IS_DEBUG_ENV`, as the texts' `TextDebugStorage.ts`): `AEK_debugDecals`, per scene and decal id,
  the edit keys `target`, `position`, `normal`, `up`, `rotation`, `size`, `depth`, `source`,
  `material`, `color`, `opacity`, `disabled` (its `entityOpts`'), in their scene JSON form.
- **The edits** (`_dbg__DecalEntityEdits.ts`): a decal's key is its fixed app id, else
  `#<entityId>`; `applyDecalEditsAsync` changes it in place through `updateDecalEntity`, or places
  it again (D2's open question, decided: another material or source kind, a text source another
  pool draws, a field back to its default): a new entity with the old one's app id, user and debug
  data and state, the old one deleted once the new one is placed; a failed edit is warned and
  changes nothing; one decal's edits run in order. Kept per field (an edit back to the scene's value
  dropped), undo `decal.edit` with `prev` / `next` edits (one entry per gesture), a code decal live
  only. `setPlacedDecalSourceField` (atlas and cell, a text's blend, and Phase 2's text fields
  through `setTextSourceField`, split out of `setTextDecalField`).
- **The save source** (`_dbg__DecalSave.ts`, `decals`): an item in the scene entry's `decals`
  repeats the required fields and holds the changed ones, compared with the defaults filled in (an
  `opacity` of 1 over a file without one is no change); `disabled` goes into `entityOpts` with the
  file's other options; a text decal over the file's atlas one gets `material: null`.
- **"Snap to target"** (`_dbg__DecalSnap.ts`): the nearest point on the target's plain meshes
  (itself or its children) and that triangle's normal, in the target's space.
- **"Select in scene"** (D2's open question, decided): switches to the debug camera as F1 does,
  then places it along the decal's normal at 3× its larger side (at least 0.6 m), a little above;
  the move is the kernel debug camera's new `moveDebugCameraTo(position, target)`, saved as an
  orbit's end. No click placement (a raycast writing position and normal): left to p090's tools.
- **The window** (`_dbg__DecalEntityWindow.ts`, `_dbg__DecalEntityItems.ts`; kind
  `decalEditWindow`, 400 × 560 px): target (a searchable select of the entities with a fixed app id
  and a mesh, not a decal), placement (position, normal and up in the target's space, rotation, size
  as the source's / a width / w × h in metres, "Own depth"), "Snap to target", the source (a kind
  switch, which places the decal again: to text in the scene's text decals' font, else its first
  font with an output; to an atlas cell in its atlas decals' material; atlas, cell, the cell
  thumbnails, material; or Phase 2's text fields and effects with `fontSize` in m/em, and blend),
  colour, opacity, visible, "Select in scene", the pool's rows, "Drawn" with a note when it misses,
  the entity's rows, where its values come from, "Clear local storage". `getTextDecalItems` takes
  options (the effects folder's id, the font size's unit, the not-loaded note); a pane folder's
  `content` is converted to a grid folder's `items`.
- **The Decals tab** (`_dbg__DecalsTab.ts`, `decalsControls`, after `textControls` in
  `DEFAULT_DEBUG_DRAWER_TAB_ORDER`; kept across scene changes): the pools, placed and spawned
  decals; a search; a row per placed decal (`AT` / `TX`, what it shows on what, its pool; the
  warning icon when it misses; its visibility toggle an edit; a click opens its window); a row per
  live pool (used of its size, placed and spawned, its material; full, or the warning icon and the
  FIFO's evictions a second). The icon is `texture` (no decal icon among the built-ins).
- **Registered** by `_registerDecalsDebug`: the window kind, the undo handler, the save source, the
  profiler's "Edit decal" entity window opener and the tab.
- **Checked in Chrome on WebGPU** (M2, `textShowcase` through the test bridge): the tab's rows
  (18 placed decals, 9 pools); the leak's window from its row; Opacity and Width typed in the
  window, live and kept; Select in scene; Snap to target (the stain moved 0.3 m off the wall and
  back); a material change and a font change placed again under the same app id; typing a text in
  place; the kind switch from the window and its undo and redo (a first run found the undo without a
  material to go back to, and the font chosen `digitsDisplay`: both fixed); a code decal live only;
  Save writing the three changed decals' items into `textShowcase.scene.json`'s
  `__saveData.textShowcase`, the reload placing them from the entry with `AEK_debugDecals` emptied
  and nothing left to save (the file put back after).
- Tests: `DecalPools.test.ts` (the live set, evictions), `DecalSceneSpawn.test.ts` (kept edits in
  the debug env only, `null` in the schema and the spawn), `_dbg__DecalEntityEdits.test.ts` (the
  JSON form, in place and placed again, the order, failures, kept edits, undo, the source fields,
  the snap, the tab's rows), `_dbg__DecalSave.test.ts`.

### Phase 4: The bake — done

D3's bake, the `BAKED` source, the overlap check, live comparison, export and the material JSON
rewrite in dev; tests on the overlap check and the JSON rewrite; a baked crate material in the
showcase next to its live twin (GPU ms of each with 8 decals).

As built:

- **The `BAKED` source** is one item of the `decals` list: `{ source: { kind: 'BAKED', albedo,
  normalRough?, emissive?, emissiveScale? }, uv: { set, center: [0.5, 0.5], size: [1, 1] } }`,
  each source field a texture's id (`MaterialBakedDecalSource`, on `aekasha/decals`), so it
  reuses the placement and the `opacity`, `color` and `normalStrength` uniforms; the schema
  refuses its own `roughness` and `emissive` (as `TEXT`'s). `decalsSource` (the material part's
  second field, `MatProps.decalsSource`): the decals a bake was made from, never built, dropped
  by a production gather (`sceneAssets.ts`). `getMaterialDecalDependencies` names a `BAKED`
  decal's textures its type samples (`getBakedDecalTextureIds`: no `normalRough` on basic), so
  the texture closure loads them and an unknown id fails the gather. A texture that isn't
  registered leaves the decal out, warned (the context's white texel would cover the mesh).
- **The bake is stored premultiplied by its coverage** (D3 had it "over a transparent base"):
  `albedo` sRGB, the coverage in A (an `rgba8unorm-srgb` texture decodes the linear premultiplied
  colour before filtering); `normalRough` RG the normal's XY in the bake's UV set's tangent space
  (× the coverage, × 0.5 + 0.5), B roughness, A metalness (the atlas's A, the puddle mask, isn't
  the layer's); `emissive` `HALF_FLOAT`, premultiplied, the text glows added. The `BAKED` paint
  divides each sample by the sampled coverage. Stored straight, a filtered or mipmapped sample at
  a decal's edge blended in the empty texels' zeros (found in the browser check, step 4). The
  composite: `mix(sum, value, alpha)` per decal over zeros, so one `BAKED` decal over the sockets
  gives what the decals gave. **A decal without a normal of its own** (a text decal without raised
  paint) bakes a flat one: live the material's normal map shows through it, baked it doesn't
  (keeping it would need a normal coverage channel: metalness out, or a fourth texture).
- **One paint builder, two composites** (`MaterialDecalLayer.ts`' `buildDecalPaints`): a paint's
  normal is now in its UV set's tangent space (`decodeDecalNormal`, the text bevel's
  `getBevelNormal`), the live composite takes it through `getMaterialDecalUvFrame(set)`, the
  bake's (`buildMaterialDecalBakeNodes`) keeps it in the bake's set, through both frames
  (`transpose` of the bake set's) for a decal in another set. Eight live shaders (atlas, baked and
  text decals; standard, lambert, basic; sets 0 and 1) were byte-identical before and after
  (a temporary snapshot test).
- **The API:** `bakeMaterialDecalsAsync({ id, decals, geometry, type?, uvSet?, size?,
  matrixWorld?, isPersistent? })` on `aekasha/decals` (`BakeMaterialDecals.ts`, its graph a lazy
  chunk, `MaterialDecalBake.ts`): checks (`getBakeMaterialDecalsError`: 1 to 8 decals, no
  `BAKED` one, a decal type, the UV sets the geometry has), `ensureMaterialDependencies`, then the
  kernel's mesh bake; resolves `{ bake, decal }`, `decal` the `BAKED` decal naming `<id>.albedo`,
  … A stand-in material (never drawn) holds the layer's uniforms and a text decal's grid store,
  disposed with the bake's albedo texture.
- **Kernel:** `BakeMesh.uvSet` (0 to 3; `getUvSetAttributeName`), `createBakeMaterial` exported
  `@internal`, `TextureBaker.test.ts`. **The bake queue runs in editor views:** queued bakes
  waited while an editor view showed (no world's systems run there), so the editor's bake never
  rendered; a view frame listener runs the queue there, the throttle's clock the elapsed time plus
  the editor views' frames. `readBakedTexturePixelsAsync` (`_dbg__TextureBaker.ts`, `@internal`):
  an output's pixels, a `HALF_FLOAT` one's floats unclamped.
- **The overlap check and padding** (`debug/_dbg__DecalUvCoverage.ts`): `rasterizeUvCoverage`
  counts the triangles covering each texel centre (a shared edge's centres for one of its two
  triangles: a tie-break per edge direction), `getUvOverlapShare`, `padUvIslands` (rings of the
  covered neighbours' mean). On the editor's shapes `uv` overlaps on the box and the cylinder,
  `uv1` nowhere. 1024²: 17-27 ms to rasterize, 20-72 ms to pad 4 rings.
- **The editor:** a layer preview (`getLayerPreview` / `setLayerPreview` on the host: the copy made
  again with another value, outside the record, the undo and the save; an edit of the layer, another
  material and the exit end it), a preview geometry (`setPreviewGeometry`: the stage shows a scene
  mesh's geometry in place of the shape, fitted to the ball's size) and `clearLayerOverride` (the
  record's override ended and the copy made again: the export's). `_dbg__MaterialEditorEdits.test.ts`.
- **The tab's Bake folder** (`debug/_dbg__MaterialDecalBake.ts`): the status line; Mesh (the
  stage's shape or a scene mesh drawn with the material, by app id); UV set (the decals' when it
  has no overlaps, else the first that hasn't) with the overlap note and "Use the set without
  overlaps"; Size (512², 1024², 2048²); "Bake decals" (a new bake id each time: the queue throttles
  a rebake of an id); "Show the bake" (the layer preview); the export's items; and on a baked
  material "Edit the source decals" (its `decalsSource` as the override). One bake at a time,
  disposed by another material, a new bake and the exit (the `decals:bake` preparer).
- **The export** (`debug/_dbg__MaterialDecalExport.ts`): into the material (`REPLACE`) or a new
  `<id>Baked` beside it (`NEW`, from the material as the scene shows it; refused for a TSL
  material); the textures `<material>_decals_<output>` (PNG and `*.texture.json`: clamped, the
  colour ones sRGB, `normalRough` `data` UASTC without RDO, the emissive slot `emissive`) in
  `textures/` beside the material or a folder given; the PNGs padded 8 texels; the emissive over its
  brightest value (`emissiveScale`) and sRGB-encoded. One `writeDevFiles` commit: the material over
  the file read, a new file with `expectedHash: null` unless Overwrite (a `CONFLICT` is the "an
  earlier export's files are there" note: no read probes them, whose 404s the console logged). The
  current scene's latest save entry's `decals` dropped; another scene's latest entry setting them
  refuses. An export that changes no byte writes nothing and says so. `exportBakedTexture` still
  probes with `readDevFile` (a 404 logged per new file): not changed here.
- **Checked in Chrome on WebGPU** (M2, `textShowcase` through the test bridge), live against baked
  (snapshots, pixels over 24 of 255): the stamped crate on the ball (13 pixels) and on the rounded
  box (`uv1` chosen: 33); the serial crate's text decals 0.26 % (glyph edges: live antialiased per
  screen pixel, baked per texel and filtered; the same at 2048²); a scene mesh (the serial crate,
  `uv` 100 % overlapping, warned). The export: as a new material and into the material (an unsaved
  edit in it, the override ended), each reloaded and drawn as the live decals (18-20 pixels); the
  refusal without Overwrite; "Edit the source decals", a rebake and an overwrite. The files those
  runs wrote were removed.
- **The showcase** (`textShowcaseDecalCrates.ts`): a code-made crate geometry with `uv1` (its faces
  in a 3 × 2 grid of thirds) and two crates behind the material decals' panel,
  `textShowcaseDecalCrate8` (eight decals in `uv1`: four atlas cells, four texts, one glowing) and
  `textShowcaseDecalCrate8Baked` (the tab's bake on the live crate in `uv1`, exported as a new
  material: its three textures in `scenes/textShowcase/textures/`, `emissiveScale` 1.5; its names
  corrected by hand from the export's "live"); the close view and scene runner variant
  `bakedMaterialDecals`.
- **Measured** (the measurement station's `decalBake` case, `textShowcaseMeasureDecalBake.ts`: a
  24 m cube of the crate's geometry whose front face fills a 1600 × 900 frame;
  `devTools/bench/textMeasure.ts --suites decalBake`, 3 pages each, M2, Chrome; the frame's GPU
  time, which overestimates on a tile-based GPU, `docs/issues/i120_gpu-timer-webgpu-frame-sum.md`,
  so the differences are the figures): the plain material 2.14 ms on WebGPU, 9.33 on WebGL2; the
  eight live decals +7.65 and +9.46 ms; the bake +0.94 and +1.42 ms. The same cube live against
  baked: mean 2.5 of 255, 2.5 % of pixels over 24 (the face magnified about 5×: 320 texels across
  1600 px; the glyph edges and the bevel, the stain the same).
- **The scene runner** (`yarn verify:scenes --only textShowcase`, against local baselines from
  2026-11-30, before p397 Phase 4): the new crates show in the `materialDecals`, `decals` and
  `textDecalEffects` views; the serial crates and STAFF ONLY (p397 Phase 4) in those and
  `textDecals` and `curvedTextDecals`; the debugger's tab orders add `decalsControls` (Phase 3)
  and `matEditorDecals` (Phase 1), the scene tab's shot the new view; nothing older changed (the
  layer's refactor drew the stations' decals as before). `bakedMaterialDecals` is new. Not
  recorded (`--update`): the baselines are local.

### Phase 5: The Hub and the docs — done

`debug/editors/CLAUDE.md` (the Decals tab: Phase 1's and Phase 2's text fields, the layer tabs,
the preview shapes; Phase 2 already wrote its preparer order and `decals:fonts` there, and the
change in place into `features/decals/CLAUDE.md`'s Text decals), `features/decals/CLAUDE.md` (the
window and the tab, from Phase 3's As built: a bullet in Placed decals has the essentials, the
bake),
the Debug suite and Decals pages; `docs/techniques/decals.md`'s editing and baking sections.

From Phase 4 (its As built has the detail):

- `features/decals/CLAUDE.md`: the material decal layer's `BAKED` source (premultiplied, the
  paint's division, the flat normal of a decal without one), `decalsSource`, the paints' tangent
  normals and the two composites, `bakeMaterialDecalsAsync`, the Bake folder and the export, the
  overlap check. `kernel/render/CLAUDE.md` already has `BakeMesh.uvSet` and the queue in editor
  views (Phase 4); `debug/editors/CLAUDE.md` gets the host's layer preview, preview geometry and
  `clearLayerOverride`.
- The Hub's Decals page: `bakeMaterialDecalsAsync` (its `@example`), the `BAKED` source in the
  material JSON; the handbook's baking section with the measured figures.
- The root `CLAUDE.md`'s `textMeasure.ts` line: its `--suites` list lacks `decals` and now
  `decalBake`.
- `exportBakedTexture`'s `readDevFile` probes log a 404 per new file: an issue file (its fix is
  the decal export's `expectedHash: null`).

As built:

- **`debug/editors/CLAUDE.md`** (under its `## Views`, so no Hub `aek:covers` changed): the
  record's layer overrides, the Settings tab's preview shapes and "Reset params", a Layer tabs
  bullet (`registerMaterialEditorLayerTab`, the whole `MaterialEditorTabHost` with Phase 4's layer
  preview, preview geometry and `clearLayerOverride`, whole-value overrides, the save, the load
  order, the tests), undo's `layers` section.
- **`features/decals/CLAUDE.md`:** the material decal layer's `BAKED` source, `decalsSource`, the
  `BAKED` dependencies, `buildDecalPaints` and the two composites with tangent-space normals; two
  new `##` sections, **The decal bake** (the API, the composite, the overlap check, the Bake folder,
  the export, production, the figures, tests) and **Decal debugging** (the material editor's
  Decals tab and its edits, the edit window and its edits, the save source, the Decals tab, tests);
  Placed decals' Debugging bullet now points there. Both sections are in the Decals page's
  `aek:covers`, and the root `CLAUDE.md`'s map lines for both nested files name them.
- **The Hub:** the Decals page's **Baking material decals** (a trimmed `jsonc` example written by
  hand rather than an include: the showcase's material JSON is 156 lines, and no `#region` was
  added to `textShowcaseDecalCrates.ts`; `bakeMaterialDecalsAsync` from code; the M2 table) and
  **Editing decals in the debugger** (replacing "no debug tab of its own"), a cost bullet, Key
  APIs, tags, the intro's view and caption; the Debug suite page's Editor views (the shapes, layer
  tabs, the Decals tab) and Saving your edits (decals, texts and fogs, which were missing).
  `yarn hub:build`: 146 pages, no warnings.
- **The handbook** (`docs/techniques/decals.md`): the intro's two lines; Performance's baked
  decals table (M2); the sections **Baking material decals** (when, the five-step workflow, the
  JSON, the textures, rebaking, baked against live, the API) and **Editing decals in the
  debugger**; the `decalsSource` line, the `BAKED` source and `bakeMaterialDecalsAsync` tables; a
  variation, a checklist item and six pitfalls; the example ids and the API list. Its README's
  line and table row (kept within the table's column widths).
- **The root `CLAUDE.md`:** `textMeasure.ts`' `--suites` (`decals`, `decalBake`) and
  `--decal-count`, both suites' one-line descriptions and their measuring phases; the `decals()`
  entry in Bootstrap flow names p398. **`readme.md`:** the Decals feature line (the bake, the
  editing), the material editor's layer tabs and shapes, and the saved decals.
- **The issue file:** `docs/issues/i185_export-baked-texture-404-probes.md` (the fix: write with
  `expectedHash: null` first, read only on `CONFLICT`).

### Phase 6: Versions and done — done

On the `p396-decals` branch's bump; this plan's end is the `p396-decals` PR into `main` (the
epic's Branches and PRs). `CHANGELOG.md`; mark the plan done.

As built (2026-12-01, the epic's "Before the PR" list for `p396-decals`):

- **Versions:** engine 6.33.0, toolkit 3.10.0, app 1.40.0, each a minor once for the branch
  (`main` hadn't moved from 6.32.0, 3.9.0, 1.39.0), no codename change. `yarn checkVersions
  --against main` passes.
- **`CHANGELOG.md`:** the branch's entry dated 2026-12-01 with the three plans in its heading, its
  part headings numbered (`Engine 6.33.0 (Sunset)`, `Toolkit 3.10.0 (Gibbous)`, `App 1.40.0
  (Preschooler)`), and p398's intro paragraph and lines (the Engine's bake, `BAKED` source and
  debugger editing; the App's crates; the Project's gather, bench, issue and docs). p398 changed
  no toolkit code: the toolkit's minor is p396's.
- **`yarn verify:baselines --update`:** the bundle, API and docs baselines for the whole branch
  (`aekasha/decals` now 60 exports; p398 adds `bakeMaterialDecalsAsync`, `BakeMaterialDecalsOpts`,
  `BakedMaterialDecals` and `MaterialBakedDecalSource`); no debug code in the production build or
  the embeds; docs 100 %. `bakeMaterialDecalsAsync` isn't in the production build (the app doesn't
  call it). `yarn sbp`: 427.4 kB gzip before the first frame, all 52 budgets within.
- **The scene runner (PC, WSL2, local baselines):** `terrainShowcase`, `terrainGallery` and
  `terrainBlockTest` passed unchanged in the four runtime configurations on WebGPU (Windows Chrome
  157, RDNA 3), against baselines recorded at `88adc9c7` (p396 Phase 1, before any decal moved out
  of the toolkit), not on `main` itself. `textShowcase` recorded on both backends (`--update`, and
  `--webgl` on SwiftShader): 23 views × 5 configurations each, no errors. The `debugger`
  configuration recorded for its 14 runs after looking at each difference: the drawer's
  `decalsControls` and the material editor's `matEditorDecals` tabs, the Settings tab's Shape row,
  the selector's new material files, and changes `main` already had (these baselines were from
  2026-11-24 to 26: the fog and text tabs and systems, the save keys, the spatial grid's debug
  text option).

## Verification

`yarn test`; the test bridge driving the tab (add a text decal, pick on the ball, bake, compare);
`yarn verify:devFiles` still passing; the export's PNG round-tripping through `yarn assets` and
drawing the same as the live layer (a scene runner comparison within tolerance).

## Non-goals

- In-scene placement with move / rotate gizmos and decal painting with the mouse on scene meshes:
  wait for the "Start editor view" plan (p090, its selection and transform tools). The edit
  window's fields and "Snap to target" cover placement until then.
- Production saving (a backend), baking placed decals, texture painting.
