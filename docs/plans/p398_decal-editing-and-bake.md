Status: in progress | Phase 1 implemented
Category: Decals, Debugger
Epic: p390_text-rendering-and-text-decals.md
Blocks: p399_text-showcase-scene-and-hub.md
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

### Phase 2: Text decals in the tab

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

### Phase 3: Placed decals' edit window and the Decals tab

D2; the window's undo and save; the showcase's placed decals edited and saved in a test run.

### Phase 4: The bake

D3's bake, the `BAKED` source, the overlap check, live comparison, export and the material JSON
rewrite in dev; tests on the overlap check and the JSON rewrite; a baked crate material in the
showcase next to its live twin (GPU ms of each with 8 decals).

### Phase 5: The Hub and the docs

`debug/editors/CLAUDE.md` (the Decals tab), `features/decals/CLAUDE.md` (the window, the bake),
the Debug suite and Decals pages; `docs/techniques/decals.md`'s editing and baking sections.

### Phase 6: Versions and done

On the `p396-decals` branch's bump; this plan's end is the `p396-decals` PR into `main` (the
epic's Branches and PRs). `CHANGELOG.md`; mark the plan done.

## Verification

`yarn test`; the test bridge driving the tab (add a text decal, pick on the ball, bake, compare);
`yarn verify:devFiles` still passing; the export's PNG round-tripping through `yarn assets` and
drawing the same as the live layer (a scene runner comparison within tolerance).

## Non-goals

- In-scene placement with move / rotate gizmos and decal painting with the mouse on scene meshes:
  wait for the "Start editor view" plan (p090, its selection and transform tools). The edit
  window's fields and "Snap to target" cover placement until then.
- Production saving (a backend), baking placed decals, texture painting.
