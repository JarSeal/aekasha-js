Status: implemented (Phases 1-5)
Category: Debugger, Animation
Epic: p380_animation-epic.md
Related: _DONE_p383_animation-editor-view.md (the view it adds the editing to: Decisions V1-V14, its Phase 4 and 5 As built, its follow-ups), _DONE_p384_animation-graph.md (the data it edits: G9's conditions, G18's data assets), `src/_engine/features/animation/CLAUDE.md` (the graph, the data assets, Animation debugging, the animation editor), `src/_engine/debug/CLAUDE.md` (create forms, save sources, undo, the test bridge), `src/_engine/debug/editors/CLAUDE.md` (the material editor's edit, undo and save model), `src/_engine/ui/CLAUDE.md` (Writing a component: the node graph), `devTools/verify/CLAUDE.md` (the scene runner's `debugger` configuration)

# Animation Graph Editing

Creating and editing the animation data in the animation editor (p383): rigs (their roles and
sockets), clip sets (their slots, clips and variants) and graphs (Facts, Vars, Bone masks, sync
groups, Body layers, AnimStates, Transition tables, pose modifiers). The data is p384's JSON, which
has no `__saveData` (G18), so editing is p383's clip set model, not the material editor's per-scene
overrides: drafts in the editor's localStorage, an undo entry per edit, the edit live in the
sandbox, and a `GLOBAL` save source writing each file whole.

## Goal

- Create forms for `*.rig.json`, `*.clipSet.json` and `*.animGraph.json` (`registerCreateForm`), so
  the Plus menu, the Animation tab's Create button and the editor's "New…" buttons make them.
- **Tables first:** a graph's Facts, Vars, sync groups, layers, AnimStates and modifiers in property
  grids, each layer's Transition table as an editable table (rows added, removed, reordered, their
  conditions checked as typed, with completions), Bone masks as per-bone weights on the bone tree; a
  rig's roles and sockets on the bone tree; a clip set's slots, clips and variants. This edits
  everything without a new kit component.
- **Then a node graph** (a new UI kit component, `createNodeGraph`): a layer's AnimStates as nodes,
  its rows as edges, the any-state rows apart; editing through it writes the same rows. The current
  AnimState and the firing row highlighted live.
- Every edit live in the editor's sandbox (p383 Phase 5), undone per edit, saved by the Æ menu.

## Grounding (2026-12-18, `main` at f8f1960f, p383 merged)

**The data and its schemas** (`AnimationSchema.ts`)

- `RigAssetSchema`: `importedAsset`, `roles` (a partial record over `BONE_ROLES`), `sockets`. **No
  masks:** p380 D5's "named Bone masks by role" in the rig wasn't built; masks are the graph's
  (`AnimGraphDef.masks`, by role or bone). So the draft's "rig and mask editing" splits: roles and
  sockets are the rig's (Phase 2), masks the graph's (Phase 3).
- `ClipSetAssetSchema`: `importId?`, `clips` (a slot: a clip, `{ clip, markers?, notifies?, speed?,
  contacts? }`, or `{ variants }`). `AnimGraphAssetSchema`: `GRAPH_SHAPE` plus `id`, `name`,
  `description`. Every object strict; the shapes `satisfies` the types' keys.
- The files: 3 rigs (3.0-3.4 KB), 11 clip sets (0.4-57 KB), 3 graphs. The toolkit graph
  (`humanoidLocomotion.animGraph.json`, 97 KB) has 47 Facts, 10 Vars, 4 masks, 5 modifiers and 8
  layers; its base layer 35 AnimStates (2 Phrases) and 172 rows (4 any-state), conditions up to 189
  characters. The showcase's and the events example's graphs have one layer of 3 AnimStates.
- A scene lists `animGraphs` and `clipSets` by id; the gather adds a scene's `rigs`. `SCENE_ID_LISTS`
  (`_dbg__AddToScene.ts`) already has both lists (group `ASSETS`), so the graph and set forms take a
  `sceneList`; a rig has none. The dev index has the types `rig`, `clipSet`, `animGraph`.
- Where the files may be: a rig beside its import (the toolkit's model folders, a scene's folder,
  `src/app/importedAssets/`); a graph or set in a scene's folder or the toolkit's `animations/<setId>/`.
  The app has no type folder for animation data (`APP_ASSET_FOLDERS`), so a graph two scenes share has
  nowhere to go in the app.
- The gather compiles every graph (`compileAnimGraph`, every problem in one `Error`, each line
  `path: message`) and checks rigs and sets against their imports' manifests; a file failing either
  fails the gather. `getProductionAnimationTables` strips `name`, `description` and `__sourcePath`.

**The editor** (`features/animation/debug/editor/`, 19,000 lines with tests)

- The view `_dbg__AnimationEditor.ts` is 1,159 lines (its header says why it isn't split). Tabs:
  Clips, Clip, Graph, Skeleton, Stage (`_dbg__AnimationEditorTabs.ts`).
- The state `AEK_debugAnimEditor` (`_dbg__AnimationEditorStore.ts`): `drafts` (clip metadata per set
  and clip key, `_dbg__ClipDraft.ts`), `sandbox` (`isOn`, `speed`, `models`, `facts`, `body`),
  `socketItem` and the preview settings.
- The save source `animationEditor.clipSets` (`_dbg__AnimationEditorSave.ts`): a `GLOBAL` change per
  set with drafts, the file's JSON read before the commit with `applyClipSetDrafts` laid over it,
  `getClipSetSaveErrors` refusing; "Add to a clip set" (`addClipToSetAsync`) writes a slot at once,
  not a draft.
- The sandbox (`_dbg__AnimationEditorSandbox.ts`) reads its graph from the development data by id
  (`getGraphDef`: `getData().animGraphs[setup.graph]`; `resolveSetup` in `_dbg__SandboxData.ts`), its
  sets through `getDraftedClipSet`. The compile is cached per definition object, so an edited graph
  must be a new object; `holdInstanceMoment` keeps its place only over the same compiled graph
  (p383 Phase 5 As built). A changed clip set reaches a running graph in place
  (`refreshGraphMetadata`); the runtime's `setAnimationClipSet` swaps a set keeping the AnimStates'
  phases.
- The Skeleton tab (`_dbg__AnimationEditorBonesTab.ts`) shows the bone tree with roles, the selected
  bone's roles, sockets and transforms, from the project's rig JSON (`getModelRig`); the Item at a
  socket folder places an item by the rig JSON's socket. The Graph tab's Bone masks folder colours the
  skeleton by a mask (`_dbg__AnimationEditorMaskItems.ts`, `EditorSkeleton.setMaskWeights`).
- The Transition table window (`createAnimGraphTableContent(getGraph)`, the editor's own window
  `animationEditorGraphTable`): the kit's table over the **compiled** instance's rows (the
  definition's rows by index, then the Phrases' generated ones), read-only, live (Holds, the last row
  fired). p383 As built: "p387's editing goes into those two" (it and the Animation section).
- The selector's cards are models; a "New" card there would make an import, which isn't this plan's.

**The engine and the kit**

- `CreateFormGroup`: `SCENE`, `RENDERING`, `TEXTURES_AND_MATERIALS`, `GEOMETRY_AND_MESHES`, `TEXT`,
  `WORLD`, `PHYSICS`, `APP`; no animation group. Feature forms register from the feature's debug hook
  (`_dbg__AnimationDebug.ts` for animation) with a `sources` object for what the form lists (the
  character form's model).
- The dev file server writes and reads; it has **no delete route**, and no create form deletes.
- `parseAnimCondition` (kept for this plan, G9) gives a tree whose nodes carry `at` (1-based column);
  `AnimConditionError`'s column is only in its message.
- The kit: the table (`data/Table.ts`) has sort, selection and `onRowActivate`, no cell editing and
  no reorder; the list has reorder (`createListReorder`: Alt + arrows, a drag); the combobox and the
  overlay layer (`showAnchored`, the overlay stack) exist. No node graph.
- The test bridge's tab hosts are `DRAWER`, `PROFILER`, `MATERIAL_EDITOR`; `openAnimationEditor`
  exists (p383) with no caller in `devTools/`. The scene runner's `debugger` configuration opens the
  material editor in `testDebugScene` (`materialEditor: { material }`, `runMaterialEditorAsync`).

## Decisions

- **N1. One draft model for the three types: a document draft.** Per type and id, `{ base, json }`:
  the file's JSON when the first edit was made, and the edited JSON (`AEK_debugAnimEditor`'s
  `assetDrafts`: `animGraphs`, `rigs`, `clipSets`; pure in `_dbg__AssetDraft.ts`). An edit replaces
  one value at a JSON path (`editAsset({ type, id, path, value, label, coalesceKey? })`), one undo
  entry `animationEditor.editAsset` (`{ type, id, path, prev, next }`, the smallest subtree that
  changed: a row, an AnimState's field, a socket), `perScene` (the view's bucket), a field's drag
  coalesced by `coalesceKey`. A draft equal to its base is dropped. Why whole documents and not
  p383's kinds: a graph's edits (a renamed Fact through every condition, a row moved) don't split into
  independent kinds, and 97 KB a graph is little for localStorage. p383's clip metadata drafts stay as
  they are, laid over a set's document draft (N3).
- **N2. A file changed since its draft began isn't overwritten.** The save compares the file as read
  right before the commit with the draft's `base`: equal, the draft is written; else the change is
  unsaveable ("`<path>` changed since the edit began: discard the draft or copy what you need"), and
  the tab offers "Discard the draft". No three-way merge: the draft's paths are indices, which a hand
  edit moves.
- **N3. The save sources:** `animationEditor.clipSets` (p383's) writes a set's document draft and its
  metadata drafts over it (`applyClipSetDrafts` after the document); two new `GLOBAL` sources,
  `animationEditor.animGraphs` and `animationEditor.rigs`. Each refuses what the gather would: the
  schema, a graph's compile problems (the first three, the rest counted), a rig's import and bones in
  its manifest and its sockets' roles, a set's p383 checks. "Add to a clip set" becomes a document
  draft edit (live and undoable), not an immediate write.
- **N4. Live, and kept where it was.** The sandbox runs a graph's draft (`getGraphDef` and
  `resolveSetup` read drafts first). A draft that compiles is attached again with each layer's
  AnimStates carried over **by name** (a moment read before the attach and written after it, by
  layer, AnimState and part names: `carryMomentByNames`, beside `holdInstanceMoment`), so tuning a
  duration doesn't send the graph back to its entry; a name that's gone starts its layer at its
  entry. A draft that doesn't compile leaves the last one running, its problems listed. A set's
  draft swaps in place through `setAnimationClipSet` (the phases kept); a rig's draft attaches the
  graph again (roles move the masks and modifiers' bones), and the skeleton's labels and the socket
  item read it.
- **N5. Renames go through the graph.** Renaming a Fact, Var, AnimState, layer, mask or sync group
  rewrites every reference in the graph in the same undo entry: conditions and value expressions
  through `parseAnimCondition`'s tokens (their columns), `entry`, `from`, `to`, `then`, `mask`,
  `sync`, `action`, `onEnter` keys, blend axes, modifiers' fields. A renamed slot rewrites the graph's
  `slot`s only; the sets lacking it show as the sandbox's problem, as a missing slot does now. A name
  given twice is refused at the field.
- **N6. Conditions are text** (the draft's open question 2; p384 G9 chose strings so this editor could
  write them back). A condition field (`_dbg__ConditionField.ts`, the editor's, on the kit's text
  field): checked as typed against the graph (`compileAnimCondition` with the graph's names), the
  error under it with its column marked; completions at the caret in a listbox anchored to it (the
  combobox pattern, `aria-autocomplete="list"`, on the overlay layer): Facts, Vars, built-ins and
  functions by prefix, an enum Fact's quoted names after `==` / `!=`, a sync group's markers after
  `syncMarker ==`. The same field takes value expressions (a weight, a speed, a `turn`, a blend axis,
  `AIM_YAW`'s `yaw`). Structured pickers were weighed against the toolkit's 189-character conditions
  and lost. `AnimConditionError` gets a `column` (number, `@internal`), so the field needn't read the
  message.
- **N7. Problems by path.** `getAnimGraphProblems(def): AnimGraphProblem[]` (`{ path: (string |
  number)[], message, column? }`, `@internal`, `AnimGraphCompile.ts`); `compileAnimGraph` throws
  from it as now. The editor marks each problem's field, row and node, and lists them all in the
  Graph data tab. In the runtime's lazy chunk; `yarn sbp` measures it.
- **N8. Where the editing shows:** a **Graph data** tab (`animEditorGraphData`, after Graph) for the
  graph's grids; the editor's **Transition table** window made editable (its content gets an edit
  mode only the editor passes; the entity windows' stay read-only), the selected row's fields in a
  pane of the window, and in Phase 4 a Machine view (the node graph) beside the table in the same
  window; a **Clip set** tab (`animEditorClipSet`, after Clip) for a set's slots; the **Skeleton** tab
  for the rig's roles and sockets and for a mask's weights on the bone tree. The view's file doesn't
  grow: each part is its own module, the view only wiring them (as p383 Phase 4's).
- **N9. The create forms** (`_dbg__RigCreateForm.ts`, `_dbg__ClipSetCreateForm.ts`,
  `_dbg__AnimGraphCreateForm.ts` in `features/animation/debug/`, pure, registered by
  `_dbg__AnimationDebug.ts` with sources from the development data), in a new **`ANIMATION`**
  create group (after `PHYSICS`; a member added to a public union: an engine minor), with the
  Animation tab's id (its Create button: the three forms, then "Add existing to scene…"). Rig: the
  import (an animated one without a rig), its roles found by its bones' names (on by default;
  `guessBoneRoles`, pure, tested against the three committed rigs), no `sceneList`, its folder the
  import's. Clip set: `importId` (optional), a starter (Empty; Every clip of the import, the slots in
  camel case as p383's; Copy of a set), `sceneList: 'clipSets'`. Graph: a starter (Minimal: a
  `speed` Fact and a base layer of one `idle` AnimState on the slot `idle`; Idle and move: `idle` and
  a 1D blend `move` over `speed` on `walk` and `run`, two rows; Copy of a graph), `sceneList:
  'animGraphs'`. The editor's "New…" buttons open them with a preset and pick the new one after the
  reload (`_openCreateDialogWith`'s `onCreated`, as the material editor's "New material"): Graph tab
  "New graph…" and "New clip set…" (the model's import or its fitting library), Clip set tab "New
  clip set…", Skeleton tab "New rig…" (for a model without one).
- **N10. A type folder for the app's shared animation data:** `src/app/animations/` in
  `APP_ASSET_FOLDERS` (graphs, sets a second scene uses; the forms suggest it), as p842 added `fogs`.
- **N11. No file deletion.** The dev file server has no delete route and no other asset type's form
  deletes; a file is deleted in the IDE, and the gather names what still references it. Deleting
  inside the data (a slot, a socket, an AnimState, a layer, a row, a Fact) is the editing's. A delete
  route for every asset type is a follow-up.
- **N12. The node graph is a general kit component** (`ui/data/nodeGraph/`, `createNodeGraph`; p380
  Risk 8): nodes (an id, a label, a position, a state: current, active with a weight, problem,
  disabled), edges (from, to, a label, a count, a state: firing, muted), an any-source node, pan and
  zoom, fit, selection, node moves, edge creation and deletion, through `on*` props; it knows nothing
  of animation. ARIA: `role="application"` with `aria-roledescription="node graph"` and
  `aria-activedescendant`, a node a labelled group naming its exits and entries, a polite live region
  for moves and connections. Keys: the arrows move the focus to the nearest node that way, Alt +
  arrows move it a grid step, Enter activates it, `[` / `]` walk its edges, `c` starts an edge (the
  arrows pick its end, Enter makes it, Escape cancels), Delete removes the selection, `+` / `-` / `0`
  zoom and fit. The same data is always the table beside it (the accessible way to edit). Nodes are
  HTML, edges an SVG under them; one transform for pan and zoom.
- **N13. The machine view's layout** (open question 1, decided 2026-12-18): laid out by default
  (layered from the layer's entry by its rows, crossings reduced), and a node moved by hand saved in
  the graph's JSON under an editor-only key, `__layout: { [layer]: { [AnimState]: [x, y] } }`
  (optional in `AnimGraphAssetSchema`), which `getProductionAnimationTables` strips with `name` and
  `description`, so a toolkit graph ships its readable layout to every app. A move is an
  `editAsset` like any other (undone, saved by the graphs' source). *As built (Phase 4 section
  2):* a move writes **every** node's place of the layer, not the moved one's alone (the kit lays
  out every node without a place, ignoring the placed ones, so a row added would move the others
  onto it); "Lay out again" takes the layer's out.
- **N14. No example scene** (open question 4, decided 2026-12-18): the editor opens on any scene
  and works on the project's data; p389's showcase and handbook have the walkthrough.

## Phases

Each section ends with a stop for review. `yarn test` and lint at each; `yarn verify:scenes --only
testDebugScene --config debugger` after a change the editor's tabs show (from Before Phase 1 on);
`yarn verify:scenes --only animationShowcase` after a change to shipping animation code; each
section's browser check a script in `.cache/look/` (WebGPU), as p383's.

### Before Phase 1 — done

1. **The editor's notes in a file of their own** (p383's follow-up): the animation `CLAUDE.md`'s
   editor bullets (its Animation debugging section's "The animation editor" and its sub-bullets, 26 of
   its 160 KB) moved into `src/_engine/features/animation/debug/editor/CLAUDE.md`: a first line
   naming what it covers, one `## The animation editor` section (its current sub-bullets as
   bullets), a line in the root's Architecture map, the animation notes keeping one line pointing
   there; the Animation page's `aek:covers` gets "The animation editor" (`yarn hub:build` checks it).
   No text changed but the pointers.
   *Done:* `features/animation/debug/editor/CLAUDE.md` (its `## The animation editor`: p383's head
   bullet as its first paragraph, its 18 sub-bullets as bullets, moved by script, unchanged but the
   head's "this folder" and the debug hook's file); the animation notes' bullet one line pointing
   there; the pointers moved: the root's map (a line of its own after `debug/editors/`, the
   animation line's editor list taken out), `debug/CLAUDE.md`'s save sources, `debug/editors/` and
   `kernel/render/`'s Views; the Animation page's `aek:covers`. `yarn test` and `yarn hub:build`
   pass.
2. **The editor in the scene runner's `debugger` configuration** (p383's follow-up): the test
   bridge gets the tab host `ANIMATION_EDITOR` (`getDebuggerTabOrder`'s list, `openDebuggerTab`'s
   host, marked `[data-aek-test-root="animationEditor"]`), `openAnimationEditor` takes `{ model?,
   clip?, time?, isPaused? }` (the transport held at a time: the Clip tab's figures and the
   timeline still); `SceneDebuggerConfig.animationEditor?: { model, clip, time }`, run after the
   material editor (`runAnimationEditorAsync`: `animationEditor.selector`, then each drawer tab,
   then the Runtime view); `testDebugScene`'s config gets `{ model: 'aekashaMannequin', clip:
   'Idle_Loop', time: 0.5 }`, the sandbox off. The selector's card thumbnails are GPU renders: if
   they differ run to run, the shot masks them (as the stats panels' figures). Baselines recorded
   with `--update` (the tab order's new host too). Check: two runs in a row pass; axe has no new
   violation.
   *Done:* `TestBridgeTabHost` has `ANIMATION_EDITOR`; `getDebuggerTabOrder` gives it only when
   the view is registered (`getViews()`: an app without `animation()` has none);
   `openAnimationEditorTab` marks the editor drawer `animationEditor`; `openAnimationEditor`'s
   `time` holds the clip there (`_openInAnimationEditorAsync`: `playEditorClip(clip, time)`, then
   the transport paused and seeked again, a frame having maybe played between); the view's
   `_getAnimationEditorTestInfo` gives `isActive`, `drawerElement`, `mountedId`, `tabIds` and
   `_openAnimationEditorTab` opens a tab. `runAnimationEditorAsync` after the material editor's; a
   config naming the editor without the host fails ("no such view"). The thumbnail needed no mask:
   recorded, then a run against the baselines passed (WebGPU, the Windows Chrome); axe found no
   violation in the six new shots (`animationEditor.selector`, `.animEditorClips`, `.animEditorClip`,
   `.animEditorGraph`, `.animEditorSkeleton`, `.animEditorStage`). The notes: `devTools/verify/`,
   `debug/`'s Test bridge, the editor's own. `yarn test` passes.

### Phase 1: The create forms — done

1. **The group and the folder:** `ANIMATION` in `CreateFormGroup` (the Plus menu's order, its label
   "Animation"); `animations` in `APP_ASSET_FOLDERS` with its note (N10; `layoutRules.test.ts`).
   *Done:* `CreateFormGroup`'s `'ANIMATION'` (documented member, after `PHYSICS`) and
   `_dbg__CreateMenu.ts`' `CREATE_FORM_GROUPS` entry; `_dbg__CreateMenu.test.ts`' order case has
   Physics and Animation forms. `animations` first in `APP_ASSET_FOLDERS` (alphabetical), so the
   layout refusal's folder list starts "animations/, cameras/, …" (its test, and a graph under
   `src/app/animations/` taken). The API baseline lists the type alias only, unchanged. Notes:
   `debug/CLAUDE.md`'s group list, the root's app type folders. `yarn test` passes.
2. **The forms** (N9) with their sources (`AnimationCreateFormSources`: the animated imports with
   their folders, bone names and whether they have a rig; the clip sets; the graphs; read from the
   development data when the dialog opens), `guessBoneRoles(boneNames)` (pure: the UAL library's
   names, MPFB's, and the common `mixamorig:` / Blender `.L` / `_l` forms; its test: the three
   committed rigs' roles found from their imports' bones, every role or the list of those it misses
   written in the test), each form's examples in `devTools/gather/createForms.test.ts`' table
   (defaults and every starter through the schema and, for a graph, through `compileAnimGraph`).
   Registered from `_dbg__AnimationDebug.ts` with `tabIds: ['animationControls']`.
   *Done, and where it differs:* `guessBoneRoles(bones)` takes each bone's **name and depth**
   (`GuessBone`; `getManifestBones(manifest)` gives the skins' joints with their depths), not names
   alone: MPFB numbers its spine from the top (`spine05` the lowest, its rig `spine04`, `spine02`,
   `spine01`), so only the depth orders a spine (more than three: the top two and the middle of
   those under them) and picks the neck (the shallowest). Its test finds all three committed rigs'
   roles **exactly** from the committed development data's manifests (none missing), plus Mixamo's
   and Blender's names. The sources are `_dbg__AnimationCreateSources.ts` (getters over the
   development data, `createAnimationCreateSources(getData)`; each import's id, name, folder, bones,
   clips and `rigId`; the sets and graphs as the data has them; `copyAnimationJson` drops `$schema`,
   `id`, `name`, `description`, `__sourcePath`), with its test. **The rig's folder doesn't follow
   the import picked:** `defaultFolder` is read once at the dialog's open without the values, and
   the dialog (805 lines) wasn't grown for it; the default is the first rigless import's folder
   (that import the field's default too), each rigless import's folder suggested, and section 3's
   "New rig…" presets both. The rig form offers imports with a skin and no rig (a library with a
   skin too). The clip set's "Every clip" needs "Clips of" (`importId`), refused on the starter
   field without it; slots by `toSlotName` (moved from the Clip tab into the set form, now `clip`
   before a name that wouldn't start with a letter: `1H_Idle` → `clip1HIdle`; a number after a
   name given twice). Graph starters: Idle and move's points `walk` at 1.4 and `run` at 4 m/s, rows
   `speed > 0.1` (0.2 s) and `speed <= 0.1` (0.25 s). Icons `bone`, `cameraReels`,
   `personRunning`. The forms' test: the cases (stub imports, the toolkit's `humanoidPistol` set and
   `humanoidLocomotion` graph to copy) and a describe of what the schema can't see (every graph
   starter and the copy compile, the copy's keys, the slot names, the rig's options, folder,
   refusal and roles). `engineImports.test.ts` lists the three forms and the sources (type only).
   Notes: `debug/CLAUDE.md`'s feature forms, the animation notes' Animation debugging.
3. **The editor's "New…" buttons** (N9): each opens its form with a preset; `onCreated` puts the new
   id in the editor's state (the sandbox's setup, the Clip set tab's set, the model's rig is the new
   file) before the reload is let go, so the reload shows it.
   *Done, and where it differs:* `editor/_dbg__AnimationEditorCreate.ts` (pure, with its test over
   the committed development data; its openers `createEditorNewDialogs`, tested with the dialog
   opener mocked), wired in the view by one `newDialogs` and three ctx fields. The **Skeleton tab**
   starts with a Rig row (the model's rig id, or "None: no roles, no sockets") and "New rig…",
   disabled with an Off row saying why (no model, "It has a rig: <id>", no skin); its preset is
   `{ id: <model>, importedAsset: <model>, folder: <its JSON's folder> }`, which also settles
   section 2's folder gap for the editor's path. The **Graph tab** has "New graph…" after "Back to
   the default" and "New clip set…" after "Add a clip set" (preset `importId`: the model's first
   clip group, its own import or else the first fitting library: `ualHumanoid` for
   `aekashaMannequin`). Their `onCreated` writes into the sandbox's saved setup of the model shown
   **at the click** (a later model change doesn't redirect it), from its saved setup or else its
   default: a graph replaces the graph and switches the sandbox on, a set goes last (on top). **The
   Clip set tab's set** isn't done: the tab is Phase 2 section 3's, which adds its own "New clip
   set…" with the new set as its pick (below). Tests: the two tabs' (the buttons, the Rig row's off
   reason), the module's. Notes: `editor/CLAUDE.md`'s The "New…" buttons.
4. Check in the browser: each form from the Plus menu, the Animation tab and the editor; a rig for
   `ualMannequin`'s import copy made in a scratch folder matches the committed roles; a new graph and
   set run in the sandbox on `aekashaMannequin`; the files removed after. Debugger shots updated (the
   Animation tab's Create button).
   *Done* (2026-12-18, WebGPU in the Windows Chrome, a script over the test bridge on its own dev
   server): the Plus menu's Animation group (Animation graph…, Clip set…, Rig…, by label) and the
   Animation tab's Create menu (the three and "Add existing to scene…") open each dialog. The copy
   (`src/app/importedAssets/p387Check/ualMannequinCopy`, its manifest from `yarn assets --only`):
   "New rig…" on, its dialog preset with the id and the import JSON's folder, the rig written with
   the committed `ualMannequin.rig.json`'s 53 roles exactly; after the gather's reload the tab
   shows the rig and "New rig…" off with "It has a rig". On `aekashaMannequin`: "New graph…"
   (Minimal, into `src/app/animations/`) became the model's setup with its default's
   `humanoidLocomotion` set and ran (the set has `idle`; Idle and move needs `walk` and `run`, which
   no committed set has); "New clip set…" (Every clip, "Clips of" preset to `ualHumanoid`, 73
   slots) went last and the graph ran with it. No error but a 404 of the dev files' `GET list` for
   `src/app/animations/` (not there before the first create): the dialog takes it as a new folder,
   only Chrome's network line shows, as for any new folder typed in a Create dialog (p842's, not
   this plan's). Removed after: the copy, its outputs and lock entry, the three files. Found: the
   Skeleton tab's Item at a socket said "this model has no rig JSON naming any" for a rig without
   sockets, now "its rig JSON names none" (no rig: "this model has no rig JSON"). Debugger shots
   recorded (`yarn verify:scenes --only testDebugScene --config debugger --update`).

### Phase 2: The draft, rigs and clip sets — done

1. **The document draft** (N1, N2, N3): `_dbg__AssetDraft.ts` (pure: `setDraftValue` at a path,
   `readDraft`, `pruneAssetDrafts` against the files, `parseAssetDrafts` checking what's read back),
   `_dbg__AnimationEditorAssetEdits.ts` (`editAsset`, the undo handler: it checks the value at the
   path is still `next` before writing `prev`, else throws so the pointer stays; an edit of a saved
   file starts a draft again), the store's `assetDrafts`, the three save sources (the rigs' and
   graphs' new, the sets' extended: document then metadata), each with its unsaveable reasons and its
   test over stubs of the dev files (p383's `_dbg__AnimationEditorSave.test.ts` pattern). Every tab
   that edits shows "(edited)", "Not saveable" with the reason, and "Discard the draft" (one undo
   entry, the whole draft back).
   *Done, and where it differs:* the **base is the development data's entry** (its path dropped), not
   the file read: an edit stays synchronous. That's the file without its `$schema` and with its `id`
   always written (the gather's), so the save compares by `isFileUnchanged` (the `$schema` aside, a
   missing `id` as the asset's) and writes by `toWrittenJson` (the file's key order, its `$schema`
   first, an `id` the file hadn't left out: zod's parse orders keys by the schema). **Arrays:** a path
   replaces an existing item only; an item added, removed or moved is an edit of the whole array
   (an index path's undo couldn't find a moved item): Phase 3's row and AnimState edits follow it.
   The undo payload's values are `[]` / `[value]` (the history keeps JSON, which has no undefined).
   **The editor reads the drafts through its `getData()`** (`createDraftOverlay`: the development
   data with each drafted entry its document, memoized per document object, so a graph's compile
   cache holds; `getFileData()` the files'): the sandbox, the rig's roles and sockets and the clip
   sets read what's edited with no change of their own, and the p383 metadata drafts are pruned and
   laid over the drafted sets (`registerAssetEdits` before `registerClipDraftEdits`). What reaches a
   *running* graph is still only metadata (`refreshDrafts`): a set's slot change in place is section
   3's (done there), a graph's re-attach Phase 3 section 5's (N4). **The gather's checks moved into the engine**,
   `features/animation/AnimationAssetChecks.ts` (`getRigErrors`, `getClipSetErrors`,
   `getAnimGraphErrors`; `engineImports.test.ts` lists it; the gather and its test import it), so the
   saves refuse exactly what the gather would (`getDocumentErrors`: the schema first; a rig's import
   one rig's only). A clip set with a document draft is checked whole by them; metadata drafts alone
   keep p383's check of the edited clips. The save module's API: `registerAnimationSaveSources(hooks)`
   (the three sources: `animationEditor.rigs`, `.clipSets`, `.animGraphs`) and
   `getAssetSaveProblem(type, id)`, which replaced `getClipSetSaveProblem(data, setId, drafts)`; a
   draft without a file is "no file has the id". The registration also drops the drafts whose file is
   gone (warned) with those the files hold. The tab rows are `_dbg__AssetDraftItems.ts`'
   `getAssetDraftItems(getAsset)` (Edits, Not saveable, Discard the draft), which sections 2 and 3's
   tabs mount: no tab edits a document yet (the Clip tab keeps its own status rows for the metadata),
   so no debugger shot changed. "Add to a clip set" still writes at once until section 3 (on a set
   with a document draft it makes the draft stale: refused, discardable). Tests:
   `_dbg__AssetDraft.test.ts`, `_dbg__AnimationEditorAssetEdits.test.ts`, the save's (the documents'
   sources: the write in the file's order, a file changed since refused at the build, what the gather
   refuses, a set's document with its metadata). Notes: the editor's (The document drafts, Saving),
   the animation notes' files, `debug/CLAUDE.md`'s save sources, the gather's. `yarn test`, `tsc`,
   lint and the docs ratchet pass.
2. **The rig on the Skeleton tab:** the selected bone's role (a select of `BONE_ROLES` with the bone
   holding each; picking one another bone has moves it, said in the field's hint), "Find roles by
   name" (`guessBoneRoles` over the bones, only the roles without a bone, one entry); Sockets (a
   list: add at the selected bone, rename, remove; the selected one's bone or role, position, rotation
   in degrees, scale; the Item at a socket folder following the drafted socket live).
   *Done, and where it differs:* pure in `_dbg__RigEdit.ts`, the tab's items in
   `_dbg__AnimationEditorRigItems.ts` (`getRigDraftItems` after the Rig row: the draft rows and "Find
   roles by name"; `getBoneRoleItems` in the bone's pane; `getSocketsFolder`, hidden without a rig).
   **Role:** a searchable select (None, then each role with the bone holding it, `HIPS · pelvis`);
   the bone keeps one role (its others taken off, `setBoneRole`); a "Roles" row shows only for a bone
   the file gives two (no committed rig has one). Every role edit writes the whole `roles` object (one
   path, so the map's order is kept and an undo finds it). "Find roles by name" adds a role only when
   neither it nor its bone has one (`findMissingRoles`), toasting what it found or that there's none.
   **Sockets:** the list's selection is the item at a socket's socket (`state.socketItem.socket`), so
   the item shows at the socket edited; a new socket is by role when its bone has one, named after it
   (`rightHand`, `rightHand2`, else `socket`); Name renames through the whole `sockets` object (its
   order kept), refused with a toast when taken or malformed; "On" a select of the rig's roles, then
   its bones by name (`role:` / `bone:`, the other key taken off, the offset kept); Position (m) and
   Rotation (°) vectors and Scale (1 takes the key out), each drag one entry (coalesced per field);
   the last socket removed takes `sockets` out. **A roles edit attaches the running sandbox graph
   again from its entry** (`onRigChange`: the masks and modifiers are resolved at the attach), until
   Phase 3 section 5's re-attach carries the moment; a socket edit draws the skeleton's sockets again
   and attaches the item at its socket again (the same item, not spawned anew). The fields aren't
   live-validated against the rig's bones: the save's `getRigErrors` refuses a socket on a role the
   rig lacks or a bone its import lacks, shown in Not saveable. Tests: `_dbg__RigEdit.test.ts`,
   `_dbg__AnimationEditorRigItems.test.ts` (the items over a real draft, their undo entries), the
   Skeleton test's fixtures. `yarn test`, `tsc`, lint and the docs ratchet pass. The `debugger`
   run's `animationEditor.animEditorSkeleton` shot changed as expected (the new rows and folder); the
   vectors carry no unit after each axis (the drawer's control column fits three numbers only: the
   units are in the labels, as the camera window's position has none), and a 400 px drawer still
   cuts a three-decimal position's last digit. Its `stats.panels` shot differed by 0.57 % (the TFPS
   graph's live line), unrelated.
3. **The clip set tab** (`animEditorClipSet`, N8): the set (the bar's pick, else the sandbox's first),
   its `importId`, its slots (a kit list with its filter: the slot, its clip or "n variants", badges for
   the metadata it holds), the selected slot's fields (name; its clip from the model's clips and its
   fitting libraries; variants added, removed, weighted; remove the slot), "Add the shown clip" (p383's
   "Add to a clip set" as a draft edit: N3). A slot's clip keeps its metadata when its clip stays the
   same (the metadata is the clip's, p384 G16). The Clip tab's "Add to a clip set" points here.
   "New clip set…" here too (Phase 1 section 3's opener, `createEditorNewDialogs`), its `onCreated`
   also making the new set this tab's pick (the state the tab saves its set in).
   *Done, and where it differs:* the tab `_dbg__AnimationEditorClipSetTab.ts` (after Clip), pure in
   `_dbg__ClipSetEdit.ts`; its state `AEK_debugAnimEditor`'s `clipSetTab` (`setId`, `slot`, the
   list's `filter`). **The set:** a select of every set with a first choice "Follow: <id>" (no pick:
   the clip shown's set, `metadata.getSetId()`, else the sandbox setup's first; `getClipSetTabSetId`).
   **"Clips of"** (`importId`) keeps every slot's clip: each reference written again for the new
   import (`setClipSetImport`, the whole document at the path `[]`, one entry; a set without one
   has its bare names taken as the model's). **The slots' list:** the slot, its clip (`importId/name`
   outside the set's import) or "n variants: …", a badge per kind its clips hold with the Clip tab's
   metadata drafts laid over (`getDraftedClipSet`). **The selected slot's fields** don't rebuild the
   tab: a Variants list (a slot with variants; its selection the variant the Clip and Weight fields
   edit), Clip (`getClipOptions`: the model's clips and its fitting libraries', then the slot's
   others; a clip in the set's import named alone, another with its import's title: section 4
   found the first group named alone whatever it was, a library for a model without clips), Weight (1 left out, a drag one entry), "Its metadata", "Add a variant" (the clip shown
   when the slot hasn't it, else the selected one's again), "Remove the variant" (one left is a plain
   clip again), "Remove the slot". A changed clip loses the old clip's metadata (`setDefClip`); an
   add, rename or removal writes the whole `clips` object. **The Clip tab's "Add to a clip set"**
   now picks a set (`listClipSetTargets`) and "Open it in the Clip set tab", whose "Add the shown
   clip" adds the slot as a draft edit; p383's immediate write (`addClipToSetAsync`,
   `addClipSetSlot`, the `keepClipSet` dep) is gone with its tests. **"New clip set…"**: one opener
   for both tabs, whose `onCreated` adds the set to the sandbox's setup (Phase 1) and makes it this
   tab's pick. **Live** (the part of N4 for sets, which section 1 left here): `sandbox.refreshDrafts`
   puts the drafted set (document, then its metadata drafts) on the running graph through the
   runtime's `setClipSet` under its name (a changed slot's clips swapped, each AnimState at its
   phase), then `refreshGraphMetadata`; a library its new clips are in is loaded first
   (`AnimationPreview.loadImportsAsync`, a newer edit winning); an edit the graph refuses (a slot it
   needs gone) leaves it running as it was, "`<set>`'s edit doesn't reach the running graph: …" first
   in the Graph tab's warnings. Without a graph, a set's edit reads the clip shown's metadata again
   (`refreshClipMetadata`: `EditorMetadata.refresh` takes the clip, the sets and the crossfade as
   now, the curves kept; it had kept the source's old sets object). The view grew 27 lines of wiring
   (1,274). Tests: `_dbg__ClipSetEdit.test.ts`, `_dbg__AnimationEditorClipSetTab.test.ts` (the items
   over a real draft on the kit's test DOM, their undo entries), the sandbox's (a slot's clip swapped
   in place with its phase and the unchanged slot's playback kept; a refused edit), the store's, the
   openers'. Checked in the browser (`.cache/look/p387p2s3.mts`, WebGPU, the Windows Chrome): on
   `aekashaMannequin` running `humanoidLocomotion`, the tab follows its set (105 slots); `idle`'s
   clip changed to `Idle_Tired_Loop` swaps in the running graph, the phase going on (0.660 → 0.762);
   a variant added reaches it; undone, the file's two variants run again and no draft is left; a
   clip in no set (`Hit_Knockback`) opened from the Clip tab into `animationShowcaseBase` and added
   as `hitKnockback`, the Clip tab then editing its metadata there; no console error. Seen: the Slot
   and Clip fields show the kit's reset button, whose value is the one at the tab's build (as the
   socket fields'). Notes: the editor's (The Clip set tab, Add to a clip set), the animation notes'
   create forms line, the Hub's Animation page's one sentence on "Add to a clip set" (the editing's
   section is Phase 5's).
4. Check in the browser: a rig's role and socket edited, undone and redone, saved, the files back;
   a set's slot added, its clip changed and a variant added while `humanoidLocomotion` runs (the
   phases kept), saved; a file changed by hand under a draft refused with the reason; no console error.
   *Done* (2026-12-18, `.cache/look/p387p2s4.mts`, WebGPU in the Windows Chrome, its own dev server;
   it restores every rig and set file it writes with git and refuses to start while one is
   modified). **The rig** (`aekashaMannequin`): `Head`'s role taken off through the Role select, a
   socket added at `hand_l` (`leftHand` on `LEFT_HAND`) and moved 5 cm by the Position field; three
   undos the file's rig again and no draft, three redos the edits; one saveable change (`roles.HEAD`,
   `sockets.leftHand`), saved: the file in its key order (`$schema`, `id`, `importedAsset`, `roles`,
   `sockets`), the draft gone after the gather's reload. **The set** (the toolkit's
   `humanoidLocomotion`): `Hit_Knockback` added with a clip shown ("Add the shown clip" needs one, and
   a running graph shows none, so the slot was added before the graph started: the plan's "while it
   runs" holds for the clip change and the variant), then with the graph playing `idle`'s first
   variant set to `Idle_Tired_Loop` (`idle` going on, its phase 0.627 → 0.749) and, walking (W held,
   `move`), `walkFwd`'s clip set to `Walk_Carry_Loop` with the transport paused around the pick: the
   phase exactly the same (1.2994), still `move` and on (1.667) once played; a variant added reaches
   the running graph; saved (`clips.idle.variants.0`, `clips.walkFwd.*`, `clips.hitKnockback`), the
   draft gone after the reload. **A hand edit** of the rig file under a draft (a role added, a socket
   removed): after the reload the save refuses it, "`…aekashaMannequin.rig.json` changed since the
   edit began: discard the draft or copy what you need", the Skeleton tab's Not saveable row the
   same; "Discard the draft" drops it. No console error but the runtime's three expected warnings
   for the edit (`Walk_Carry_Loop` has none of the `feet` group's markers; the Graph tab's Warnings
   list it too). **localStorage** (Risk 6): `AEK_debugAnimEditor` 57.3 KiB with the 57 KB set's draft
   (its base and its document, compact JSON). Found and fixed: the clip options' labels (section 3's
   As built).

### Phase 3: The graph in tables and grids — done

1. **Problems by path and the condition field** (N6, N7): `getAnimGraphProblems`,
   `AnimConditionError.column` (shipping, the graph's lazy chunk; tests); `_dbg__ConditionField.ts`
   with its completions (pure part `_dbg__ConditionCompletions.ts`: the token at the caret, the
   candidates; tests), keyboard (Down opens, Enter or Tab takes, Escape closes) and ARIA checked with
   the kit's test DOM.
   *Done, and where it differs:* **`AnimConditionError`** has `column` and also **`reason`** (the
   message without the source and the column: the field shows "At 16: no Fact, Var or built-in
   'sped'", not the 189-character source again); its message is unchanged. **The compile's paths
   are segment arrays** (`AnimGraphPath`, `['layers', 0, 'transitions', 3, 'when']`) throughout
   `AnimGraphCompile.ts`, `Phrases.ts`' `motionPath` and `PoseModifierCompile.ts`, not parsed from
   the strings (a Fact, mask or sync group named with `.` or `[` would split wrong);
   `formatAnimGraphPath` writes them as before, so `compileAnimGraph`'s error text is the same (the
   727 animation tests unchanged). One result per definition object is cached (the graph, or null
   and its problems): `getAnimGraphProblems(def)` reads it, `compileAnimGraph` throws from it.
   `ANIM_LAYER_BUILTINS` is exported for the field. The lazy `AnimGraphRuntime.js` grew 719 B
   minified, 276 B gzip (36,080 → 36,356); the first download and every budget unchanged (`yarn
   sbp`). **The field's check is the compile's own** parse and compile over the graph's names
   (`createConditionContext(def, { mode, allowBool })`: Facts, Vars, then the built-ins, a value's
   without the layer's), plus a value's bare-name rule (`NUMBER` / `TIMER`, `BOOL` with
   `allowBool`, as `numericSlot`); its test runs every condition and value of the toolkit graph
   through it (none refused). **The column is marked** in a line under the message (32 characters
   either side, the column's character in a `<mark>`, `aria-hidden`: the message says it). **Single
   line** (the kit's text field without `multiline`: Enter writes there); a 189-character condition
   scrolls in it, and section 3's pane is wider than the drawer. **The list opens** as a word is
   typed where an operand goes, but not once the word is a whole name (`speed` then Enter writes,
   rather than taking `speed` again), after `==` / `!=` of an enum Fact or `syncMarker` (quoted
   names, also by an unquoted word typed there) and in its quote; Down opens it wherever a
   completion goes; Left, Right, Home, End, a click and a blur close it. On the kit's combobox list
   (`ComboboxList.ts`, internal), the keys taken in the box's capture phase. A broken text is
   written all the same (N4's draft holds it). Not placed in any tab yet: sections 2 and 3 do.
   Tests: `AnimCondition.test.ts` (column and reason), `AnimGraphCompile.test.ts` (the problems by
   path with a column, a Fact named `a.b`, cached, the throw's lines), `_dbg__ConditionCompletions.test.ts`,
   `_dbg__ConditionField.test.ts` (13 cases: ARIA after each key, Escape through the overlay stack
   then the text field's revert, a click, removal while open). Notes: the animation notes'
   Conditions and The compile, the editor's (The condition field). `yarn test`, `tsc`, lint and
   the docs ratchet pass.
2. **The Graph data tab** (N8): the graph's name and description; Facts (name, type, default, an
   enum's names), Vars, sync groups (their markers in order), masks (their names; the weights are
   section 4's), the drift, the modifiers (a type's own fields; added, removed, reordered), the layers
   (added, removed, reordered but the base; name, mask, blend, space, weight, weight blend time,
   reference, entry) and the selected layer's AnimStates (a list: added, duplicated, removed,
   reordered; the selected one's fields: motion (a slot, a 1D or 2D blend space's axes and points, a
   Phrase's starts, loop, stops, `stopWhen`, `then`, its switches), speed, start phase, loop,
   `onEnter`, sync, match, yaw, tilt, height, action, reference, turn), each field shown only where
   the schema allows it (an additive layer's `turn`, a base layer's `yaw`); renames by N5; the
   problems listed, each a link to its field. The tab's own modules by part (Facts and Vars, layers,
   AnimStates, modifiers), each under 800 lines.
   *Done, and where it differs:* **Seven modules, not four:** the tab (`_dbg__AnimationEditorGraphDataTab.ts`,
   342 lines: the graph, the draft's rows, the problems, the host) and its parts on one field
   layer, `_dbg__GraphDataFields.ts` (a `FieldSpec` per key: a field reading its object at a path
   and writing through `editAsset`, its default or an empty value leaving the key out; the lists),
   `…ValueItems.ts` (Facts, Vars, sync groups, masks, the drift), `…LayerItems.ts`,
   `…StateItems.ts`, `…MotionItems.ts` (a motion's, a Phrase's and a match's fields: the AnimStates'
   part would have passed 800 lines) and `…ModifierItems.ts`, the largest 669 lines; the renames
   and conversions pure in `_dbg__GraphEdit.ts` (473). The view gained only its context (N8).
   **Renames through the graph** (N5) are text renames of the conditions' and values' tokens (a
   name, not a function's), not a parse and print: a condition keeps its spacing. **Renaming
   `stopDistance`** (the distance match's implicit `remaining`) writes `remaining: <new name>` into
   the matches that read it by default, else they'd read a Fact that's gone (Risk 3's test found it;
   `ANIM_DEFAULT_REMAINING` is exported from the compile for it, `@internal`). **A selection** is
   saved per list (`graphDataTab.selected`), a list's row a name or an index; picking one builds the
   tab again, since the fields shown depend on it (an AnimState's motion kind), and the tab's
   refresh builds it again when an undo changes that shape. **A problem's link** selects what holds
   its path (layer, AnimState, Phrase part, point, modifier, record) and goes to the field whose
   path is the longest prefix of the problem's (a row's problem goes to the layer's "Transition
   table" count until section 3). **The weights** of a mask (its entries) stay section 4's, the rows
   section 3's; a layer shows how many it has. Fields only where the schema allows them, each
   type's keys listed as `*_LABELS` (`satisfies Record<keyof …>`), and Risk 2's test finds every
   label in the tab built over a graph using every part. Not live: an edit doesn't re-attach the
   sandbox's graph (section 5); the Problems folder is the compile's and the sandbox's status says
   its first. Tests: `_dbg__GraphEdit.test.ts` (15, Risk 3: every Fact and Var rename of the
   toolkit graph and its AnimStates', layers', masks', sync groups' and enum names' compile to the
   same programs), `_dbg__AnimationEditorGraphDataTab.test.ts` (10), the store's.
3. **The editable Transition table** (N8): the editor's window over the draft's rows (the
   definition's, in order; a Phrase's generated rows shown read-only after them), its live columns
   (Holds, the last fired) mapped by the compiled rows' definition index while the graph runs that
   draft; a toolbar (Add, Duplicate, Delete, Move up, Move down) and Alt + ArrowUp / ArrowDown on a
   row; the selected row's fields in the window's pane (from, to, `when` in the condition field,
   duration, kind, priority, min time, exit phase); a row's problem marked on its `#` cell.
   *Done, and where it differs:* **A module of its own, not an edit mode of the entity windows'
   content:** `editor/_dbg__AnimationEditorTableWindow.ts` (the window moved out of
   `_dbg__AnimationEditorGraphState.ts`, which only opens it; pure in `_dbg__TransitionRows.ts`), on
   the entity windows' **row type and columns**, which `../_dbg__AnimGraphTableWindow.ts` now shares
   (`TransitionTableRow` with plain figures in place of the compiled row,
   `getTransitionTableColumns({ getState, getProblemCount? })`; the entity windows unchanged). **The
   graph shown is the Graph data tab's** (its pick, else the sandbox's), not the running one, and
   **its layer is the Graph data tab's selected layer** (the window's switch writes it, the tab
   follows), so the window, the tab and a problem's link agree. **Live** by the definition's
   identity: the sandbox attaches the draft overlay's entry, so `graph.graph.def ===
   getData().animGraphs[id]` is "runs this draft" and its compiled indices are the definition's;
   otherwise a line says why not (any edit, until section 5). The generated rows are the draft's
   compiled layer's while it compiles (none while it doesn't). **Add** puts the new row after the
   selected one, from its AnimState (else the entry) to another, 0.2 s, **`when: 'false'`** so it
   doesn't fire before it's given its condition. **Exit phase 0 is none** (its field's default: the
   compile reads 0 and absent alike). A row's problems: `danger` on its `#` cell with "n problems"
   in visually hidden text after the index, and listed under its fields. **The selection** is the
   Graph data tab's `selected.transitions` (`base:3`: a layer's name and an index), which
   `getPathSelections` sets for a row's path; **the link** opens the window at the row with the
   problem's field focused (`showEditorGraphTableRow`), and a layer's fields got "Edit its rows…"
   beside the row count. The window's host is the tab's, wrapped to read the table again right
   after each edit (else a field's edit showed in the table at the next 100 ms read). Its default
   size is 920 × 360 (the table and a pane of 24 base units). **Fixed, from Phase 2:**
   `writeJsonPath` refused `undefined` anywhere under an array item, not only for the item itself,
   so every key taken out inside a layer, AnimState, modifier or row (a field set back to its
   default, the last row deleted) was refused with "0 isn't an item to replace" since section 2
   (its test only took a Fact's default out); and the Graph data tab's link focused a field's first
   `input, …, button` in document order, the hidden reset button before the control, so the focus
   fell to the page (`focusPathField`, on the kit's `getFirstFocusable`, for both). Tests:
   `_dbg__TransitionRows.test.ts`, `_dbg__AnimationEditorTableWindow.test.ts` (13: the rows and the
   generated ones, the switch, each tool and its undo entry, Alt + arrows with the focus, every
   field and a default left out, a problem's cell and pane, live on the test character and not
   after an edit, an undo at the next read, no timer or listener left, the Graph data tab's link
   and the window opened at the row), `_dbg__AssetDraft.test.ts`' key under an item. Checked in the
   browser (`.cache/look/p387p3s3.mts`, WebGPU in the Windows Chrome, 32 checks): on
   `aekashaMannequin` running `humanoidLocomotion`, the window from the Graph tab shows the base
   layer's 172 rows and the Phrases' 32 (204), live (Holds on the 19 rows `idle` tries); idle's
   first row picked, its duration typed (0.2 → 0.3, its cell at once, "Not live"); Add, Alt +
   ArrowDown (the focus with it) and Delete, each undone; `&& sped > 1` typed into its When: its
   `#` cell `danger`, the pane's problem, the Graph data tab's Problems link back to the row with
   When focused; the switch to `upper` (the tab's layer too); all undone, no draft, no console
   error. The `debugger` run's `animationEditor.animEditorGraphData` shot changed as expected (the
   row count's hint, "Edit its rows…"), recorded with `--update`; its `stats.panels` (the live
   line) and `drawer.deviceCapabilitiesControls` (the CPU benchmark's measured level) differed by
   0.56 % and 0.11 %, this machine's noise. Notes: the editor's (The Transition table window, The Graph data tab's link and its
   layers' button), the animation notes' Transition table window (the shared rows and columns).
4. **Bone masks on the bone tree:** the Skeleton tab's Bone mask folder (the sandbox's graph, one of
   its masks): the selected bone's weight in it (its own entry, or "0.6 from `spine_02`"), "Its
   children too", by role or by name (its role when it has one), "Remove its entry"; the entries in
   order (a later one overrides an earlier's subtree: reorder); the skeleton in the mask's colours
   while the folder is open (p383's `setMaskWeights`), a joint picked on the stage selecting its row.
   *Done, and where it differs:* **The graph is the Graph data tab's** (its pick, else the
   sandbox's), not the sandbox's alone, and **the mask its selected one**
   (`graphDataTab.selected.masks`, its Bone masks list's selection; else the graph's first): as
   section 3's window, so the Skeleton tab, the Graph data tab and a problem's link agree. Three
   modules: the folder `_dbg__AnimationEditorBoneMaskItems.ts` (336 lines), pure
   `_dbg__MaskEdit.ts` (`resolveMask`: the runtime's weights with each bone's entry and each
   entry's bone, warning of nothing, its test comparing it with `getBoneMaskWeights`; the edits)
   and `_dbg__EditorMasks.ts` (which mask colours the skeleton, its weights kept while the mask,
   rig and roles are the same objects), moved out of the view, which grew 12 lines. **A weight set
   on a bone without its own entry** (the last naming it) adds one for it, by role when it has
   one, right after the entry it took its weight from (or first): only it and the bones below it
   sharing that weight change, an entry already on one of them still winning; a drag one undo
   entry. The rows: Graph, Mask, Bone, From ("1 from spine_03", "0.9: its own entry", "0: no entry
   reaches it"), Weight, "Its children too", By (role or name), "Remove its entry", the entries (a
   kit list, Alt + the arrows or a drag; its selection the selected bone's own entry, so a stage
   pick selects its row; a row picks its bone, one the rig lacks is told), the legend
   (`getMaskLegendItem`, now shared with the Graph tab's folder). **"While the folder is open"**
   needed the folder's state: the debugger's `DebuggerPaneFolder` got `onExpandedChange`
   (optional, on `aekasha/debug`: told at the build, the saved state else `expanded`, then at each
   toggle; the pane builder's test), and the tab's `onOpen` and its cleanup say whether it's
   mounted; shown, its mask colours the skeleton in the Graph tab's pick's place and **the bone
   tree's rows show each bone's weight** after its roles ("SPINE_2, mask 0.6"); closed, the pick
   again. The skeleton's colours are `resolveMask`'s now, not `getBoneMaskWeights`' (which warns
   once per mask object of a missing bone: every edit is a new object). Found in the browser and
   fixed: opening the folder didn't refresh the drawer, so the tree and the legend waited for the
   next refresh. Tests: `_dbg__MaskEdit.test.ts` (8), `_dbg__AnimationEditorBoneMaskItems.test.ts`
   (5, over a real draft on the kit's test DOM: the masks' options, the weight from above then on
   a new entry and its own, a drag one entry and its undo, alone, by name, removed, the list's
   selection, a row's pick, Alt + ArrowDown, a missing bone told, the legend),
   `_dbg__EditorMasks.test.ts`, the Skeleton tab's (the tree's weights, shown only open and
   mounted), the pane builder's. Checked in the browser (`.cache/look/p387p3s4.mts`, WebGPU in the
   Windows Chrome, 16 checks): on `aekashaMannequin` running `humanoidLocomotion`, the folder
   closed shows no weight; opened, `upperBody`'s weights in the tree's rows, the legend (1 · 51
   bones, 0.6, 0.3, 0 · 12) and the skeleton in its colours; `neck_01` "1 from spine_03", two
   ArrowDowns on Weight a `NECK` entry at 0.9 after `SPINE_3`, its row, From and the list's
   selection following; alone (the head back at 1); a row picking `spine_01`; Alt + ArrowDown
   moving `SPINE_1` below `SPINE_2`; closed again, no weight in the tree; all undone, no draft; no
   console error. The `debugger` run's `animationEditor.animEditorSkeleton` shot changed as
   expected (the closed Bone mask folder above the tree, nothing else), recorded with `--update`.
   Notes: the editor's (the Skeleton tab's Bone mask folder, Bone masks, the Graph data tab's
   masks), `debug/CLAUDE.md`'s pane folders. `yarn test`, `tsc`, lint and the docs ratchet pass.
5. **Live** (N4): `carryMomentByNames` and its test; the sandbox attaching a compiling draft at the
   carried moment, the Graph tab saying when the running graph is an older one and why.
   *Done, and where it differs:* **The moment read before the attach is the old instance
   itself**, not a copy: the runtime's `attach` makes every array of the new one and the old one is
   never evaluated again. The new one is **settled first** (one evaluation of 0 s: its playbacks,
   drift and modifiers' scratch its own, as `startAtMoment` does for the link), then written over.
   **Its own module, `_dbg__CarryMoment.ts`** (`carryMomentByNames(from, to)` → the layers it
   started at their entries, `formatCarriedMoment`), not in `_dbg__InstanceMoment.ts`, which gained
   only `holdGraph` (the end of `holdInstanceMoment`, so a re-attach while the link's moment is held
   holds the new graph). What it carries: the Facts and Vars by name and kind (an enum's by name),
   each layer by name with its active AnimStates' weights and phases, the variants drawn (where a
   clip position plays the same slot), the turns and distance matches, the layer's values whole (the
   time in its AnimState, the fade, the applied weight, the hold, a switch in progress with its
   curves and poses: the same rig), the action playing and the requests' waits by name, the last row
   fired by its from, to and condition (the nearest index of those alike: a row added before it);
   the drift, the odometer and the modifiers' states by index where the type is the same. **N4's "a
   name that's gone starts its layer at its entry" holds for the current AnimState only:** an older
   one gone (fading out) is dropped and the others' weights scaled to 1, and a layer renamed starts
   afresh unsaid. **A Phrase's start or stop is matched by its slot** (`go · start:jump`, as
   `getAnimStatePart` names it), not its number: a start added before the playing one would have
   moved it onto another clip. **The preview got `replaceGraph`** (the runtime's `attach` on the
   instance, nothing else): `showGraphAsync` clears the graph first, which ends the body (`onEnd`)
   and zeroes the presentation, so a re-attach through it sent the model back to the start; the
   sandbox keeps the body (`createAttach`: the setup's attach, shared with `startAsync`, the body
   made only when there's none) and the presentation over the settle. **The sandbox's
   `refreshGraph`** (the view's asset edits' `onChange` for a graph, `onRigChange` for roles, which
   started the graph from its entry until now): compares what runs (`running`: the definition object
   and the roles' JSON) with the draft; a draft with problems (`getAnimGraphProblems`: the first with
   its path, the count of the rest), one the attach refuses or a setup the data lacks leaves the last
   graph running with the reason (`getStaleReason`); a library a set's draft names is loaded first,
   the newest edit winning; nothing while a start loads (it reads the drafts once the clips are in);
   one AnimState alone is attached again the same way (its derived graph keeps the names). **The
   Graph tab's status:** "Runs `<graph>` as it was before the last edits. Its draft doesn't run: …",
   and after a carry that restarted a layer "The last edit started base at its entry (walk is
   gone)." **The Transition table window's "Not live" line** is the view's `describeNotLive`
   (another graph; one AnimState of it alone; "runs it as it was before the last edits: <why>"), an
   edit that compiles live again at once. Tests: `_dbg__CarryMoment.test.ts` (6, on the test
   character: a duration tuned mid-fade with both layers, the Facts, a Var and the action kept and the
   fade going on at its rate; an AnimState and a row added before, an enum reordered; the current
   AnimState gone, an older one gone, a layer renamed and a Fact retyped; a Phrase's start with
   another added before it), the sandbox's `refreshGraph` (4: the walk going on at its new speed on
   the same body, nothing attached when nothing changed; a broken condition kept out and its reason,
   undone; an AnimState renamed, the note, a start clearing it; the link's moment held through it),
   the Graph tab's status and the table window's line. `yarn test`, `tsc`, lint and the docs ratchet
   pass. No browser check here: section 6's covers it (the user's battery); no debugger shot
   changes (the shots run with the sandbox off). Notes: the editor's (The graph sandbox, the
   Skeleton tab's roles edit, The Transition table window's Live).
6. Check in the browser: on `humanoidLocomotion` (a copy in a scratch folder, so the toolkit's isn't
   at risk): a Fact renamed through every condition, a row added with a completed condition, a
   duration tuned while walking (the walk goes on), a mask's weight painted, an AnimState added and
   reached; undo and redo of each; the save writes a graph the gather takes; a broken condition keeps
   the last graph running with its problem marked; no console error.
   *Done* (2026-12-19, `.cache/look/p387p3s6.mjs` with its page helpers `p387p3s6.page.js`, WebGPU
   in the Mac's system Chrome, headless, its own dev server on 8096; 70 checks): a copy of the
   toolkit graph as `src/app/animations/p387CheckLocomotion.animGraph.json` (removed after, the
   gather run again), the sandbox on `aekashaMannequin` with the toolkit set, seeded through
   `AEK_debugAnimEditor`; the edits through `editAsset` as the fields make them (a rename through
   `renameValue` and `getEditRoot`, as the tab's `editDoc`), the row through the Transition table
   window's own controls. **Walking** (W held, `move · loop`): `move → crouchMove`'s duration 0.25 →
   0.4 attached a new instance at the same phase (0.0740) with the model where it was, and the walk
   went on (0.89 m in the next 0.6 s); undone and redone, each running at once. **`stance` renamed
   `posture`** in its key and every condition (32 outside the description's prose, which a rename
   leaves), the running graph's slots `posture` and not `stance`, still walking; undone and redone.
   **A row**: row 0 picked by a click, Add, When cleared and `exer` typed: the combobox open with
   `exertion`, Tab taking it, ` > 2` and Enter: the draft's and the running graph's row 1
   `exertion > 2`, 173 rows, still walking; its two entries undone (172 rows) and redone. **The
   mask**: `upperBody`'s `SPINE_2` 0.6 → 0.8 in the running `upper` layer's weights; undone and
   redone. **An AnimState**: let go to `idle`, `checkHold` (on `idle`'s slot) and a row from `idle`
   on `exertion > 0.9` added, `exertion` set to 1: `checkHold` reached; its row undone (still in
   `checkHold`, carried), the AnimState undone (base at its entry, the status "The last edit started
   base at its entry (checkHold is gone)."), both redone and reached again. **A broken condition**
   (row 0's `when` `speed >`): the same instance ran on (its phase moving), the status "Runs
   p387CheckLocomotion as it was before the last edits. Its draft doesn't run:
   layers[0].transitions[0].when: 'speed >' at 8: unexpected the end.", row 0's `#` cell `danger`
   ("0, 1 problem"), the window's "Not live: … as it was before the last edits: …"; undone, live
   again. **Saved** (`_saveChangesAsync` with the graphs' source, the confirm skipped): `SAVED`, the
   gather's reload, the file in its key order (`$schema`, `name`, `description`; no `id` written,
   the file had none) with every edit (the duration on its row one on, `posture`, row 1, the mask,
   `checkHold`), the generated data with them, no draft left. No console error, no warning, nothing
   in the dev server's log. Found, not changed: the condition parser's "unexpected the end" (p384's
   wording, in shipping code and its tests: "unexpected end" reads better); and
   `showEditorGraphTableRow` opens the window without selecting the row (its caller, the Problems
   link, sets the selection: the script first pressed Add with none picked, which adds at the end
   from the entry, as designed).

### Phase 4: The node graph and the machine view — done

1. **The component** (N12) by the kit's rules (`src/_engine/ui/CLAUDE.md`'s Writing a component):
   `ui/data/nodeGraph/` (its modules under 800 lines each), on `aekasha/ui`, its tests on the kit's
   test DOM (each key, the ARIA after each action, no listener left after `cmp.remove()` mid-drag),
   its box in both component library pages with demos (read-only, editable, live states), its
   checks (`hub/_assets/ts/_componentChecks.ts`), `COMPONENT_USES`, its section on the UI kit's data
   page, `yarn verify:ui --only nodeGraph`.
   *Done, and where it differs:* **Seven modules** in `ui/data/nodeGraph/` (2,531 lines with its
   stylesheet, without the tests; the largest `NodeGraphItems.ts` at 620): `NodeGraph.ts` (the wiring: the selection,
   the active item, the move gesture, the edge being drawn), `NodeGraphTypes.ts`,
   `NodeGraphView.ts` (pan and zoom), `NodeGraphItems.ts` (the elements kept by id, names,
   positions, sizes, live states), `NodeGraphLayout.ts`, `NodeGraphKeys.ts`, `NodeGraphPointer.ts`,
   `NodeGraphMath.ts`, and `NodeGraph.scss`. **The layout is the kit's** (N13 put it in the machine
   view): a node without `x` and `y` is laid out (breadth-first columns from `roots`, four
   barycentre sweeps each way, an `'any'` node in a column of its own first, above the others' tops, its edges left out),
   so section 2 passes the `__layout` positions it has and leaves the others out. **The layout
   runs again on every `setGraph`**, so a new row can move the nodes nobody moved; the data page
   tells an app to keep every position once one is moved (`getNodePosition`). Section 2 decided
   for the whole layer's positions in `__layout` at each move (stable, a larger diff; its Done
   note). **Edits are reported, not applied,** but
   a move: `onNodeMove(id, at, { last, from })` shows at once and keeps the node there until
   `setGraph` gives it another position than before; `onConnect` and `onDelete` draw and remove
   nothing (the owner's `setGraph` does), and each edit is on only when its handler is given.
   **An edge's label is an HTML chip** under the nodes (not SVG; a long edge's middle fell on a
   node and hid its name, so only the selected label and the keys' place come over them): the keys' and the screen reader's
   element for the edge, hidden while it has no text unless it's selected or the keys' place; the
   line has a 14 px transparent hit path for the pointer. Arrowheads are paths per edge, not SVG
   `marker`s, so their colour follows the edge's state. Two edges between the same nodes bow apart,
   a `from` = `to` edge is a loop over the node. **Nodes and edges have a `problem`** (a `!` mark,
   said in the name and the description) beside N12's states; a node has a `detail` line (section
   2: a motion's kind, a Phrase's part). **The arrows select as they go** (the timeline's lanes'
   rule), a focus alone doesn't; Space selects; Escape from an edge isn't a key (the arrows go back
   to a node). **Alt + the arrows go to the next grid line** that way (an off-grid node first
   snaps to it); a drag snaps to the grid, Alt held free. **`c` pushes an overlay stack entry**, so
   Escape cancels the edge before a window around the graph closes; a blur cancels too; no edge
   from the `'any'` node. **Three tool buttons** in the canvas's corner (zoom out, zoom in, show
   all) for a pointer without a wheel: plain `<button>`s, not the kit's button (no icon for them).
   **The view fits** at the start and keeps fitting on resizes and the nodes' first measurement
   until the user pans or zooms. Live writes allocate only on a change (a weight bar's transform;
   the description's weight in tens of percent). Tests: `NodeGraph.test.ts` (23: the ARIA after
   each action, each key, the pointer's gestures, the data kept by id, the measurement and the
   fit, no listener, timer, observer or overlay entry left mid-drag and mid-edge),
   `NodeGraphMath.test.ts` (13), `NodeGraphLayout.test.ts` (5). The library's `nodeGraph` (a
   movement machine laid out, live states held for the screenshots, **Select an edge**, **Show a
   problem**, a Run switch off at the start) and `nodeGraphEdit` (moves, edges, deletes, Undo)
   boxes on both pages with their texts (`hub/_assets/ts/_library/nodeGraph.ts`,
   `nodeGraphChecks.ts`: a node selected, a keyboard script each), `COMPONENT_USES`, the data
   page's Node graphs section (with Editing a graph, its reference table, the piece table and Key
   APIs), the kit's notes. `yarn verify:baselines --update` recorded the 13 names on `aekasha/ui`
   (and Phase 3's `AnimGraphRuntime.js` growth, 36,080 → 36,353 gzip, which no earlier run had
   recorded); no node graph code in any build's bundle yet.
2. **The machine view:** the Transition table window's Table / Machine switch; a node per AnimState
   (a Phrase one node, its part named in it), an "Any" node for the any-state rows, an edge per
   (from, to) pair with its rows' count (selecting it selects its rows in the table); the current
   AnimState and the active ones' weights, the row firing flashed on its edge, from the running
   graph; a new edge a new row (duration 0.2, `CROSSFADE`), Delete its rows; positions laid out,
   a moved node's in `__layout` (N13: the schema key, the production strip and its test).
   *Done, and where it differs:* **A module each:** the view `_dbg__AnimationEditorMachineView.ts`
   (the node graph, its live states, its selection and gestures), its data pure in
   `_dbg__MachineGraph.ts`, and the window's edits moved out of it into
   `_dbg__AnimationEditorTableEdits.ts` (the window had grown to 895 lines; now 691, the edits
   242); the window only wires them (the switch, the boxes, the pane). **The switch** is the
   head's Table / Machine segmented control (saved as `graphDataTab.isMachineView`), the machine in
   the table's place with the pane beside it (N8's "beside the table" read as section 2's switch:
   at 920 px there's no room for three panes); the node graph is made again for another graph or
   layer, so it fits. **The nodes:** an AnimState each (its detail `entry · clip idle`, `1D blend ·
   speed`, `2D blend`, `Phrase`, the running part after it: `Phrase · loop`), the Any node only
   while the layer has any-state rows. **The edges:** the table's rows by from and to, and, while
   the draft compiles, the generated rows that leave a Phrase (its stop into Then); the ones
   inside it (start to loop) have no edge. No label (a 189-character condition on 162 edges is
   unreadable): the count past one, the condition in the pane. **"Selecting it selects its rows
   in the table" isn't so:** the table's selection is single (and the row tools act on one), so an
   edge selects one of its rows (the one selected when it's on it, else its first) and the pane
   gets a **Row** select over the edge's rows before the fields. A node selected is the window's
   `selectedNode` (no row then; the pane a note and "Pick it in the Graph data tab"). **Live:**
   `current` and `active` with their weights (a Phrase's parts summed), the edges the current
   AnimState doesn't try `muted`, the last fired row's edge `firing`, flashed when another fires;
   a fired row inside a Phrase lights nothing. **Edits beyond the plan's:** Delete on a node
   removes the AnimState with its rows (the Graph data tab's Remove; a layer keeps one), Enter on
   an edge focuses its row's When, on a node picks it in the Graph data tab. A new edge's row goes
   after the last row from its AnimState (`getEdgeRowIndex`), `CROSSFADE` left out as the default.
   **The layout (section 1's open choice): the whole layer's places** at each move's end (N13's
   As built); renaming an AnimState or a layer renames its key (`renameState`, `renameLayer`); a
   removed AnimState's or layer's place stays until the layer's next move (harmless: the view
   ignores a name the layer lacks). **Found and fixed:** the section's table body sets a `display`
   that beat `[hidden]`, so the table stayed and squeezed the machine to 2 px (the browser check
   found it; linkedom can't). The schema's JSON (`.schemas/animGraph.schema.json`) has the key.
   Tests: `_dbg__MachineGraph.test.ts` (6), the table window's Machine view (6: the switch, the
   selections, the edits each undone, the move's places and Lay out again, live on the test
   character, the removal), `AnimationSchema.test.ts` (the key), `devTools/gather/animation.test.ts`
   (kept in development, stripped in production), `_dbg__GraphEdit.test.ts` (the renames), the
   store's. `yarn test`, `tsc` (both), lint and the docs ratchet pass. Checked in the browser
   (`.cache/look/p387p4s2.mjs`, WebGPU in the Mac's system Chrome, headless, its own dev server
   on 8096; 15 checks, nothing saved): on `aekashaMannequin` running `humanoidLocomotion`, the
   machine fills the window (573 × 245 px), 36 nodes, none over another, idle current, 143 of 162
   edges muted; walking, `move · Phrase · loop` current; back in idle, the stop's way out lit;
   the arrows select a node, `]` its edge, the pane its row's fields; Alt + ArrowDown writes the
   layer's 36 places, undone; `c`, an arrow and Enter a new row (172 → 173), undone, no draft
   left; no console error. **For section 3:** at Fit, 36 nodes in the default 920 × 360 window
   are too small to read (the layout's columns are tall); the window's size, or a larger one when
   the Machine view is switched on, is section 3's to settle with its readability check.
3. Check in the browser on the toolkit graph's base layer (35 AnimStates, 172 rows): readable,
   operable by keyboard alone, live while walking; `yarn verify:ui`.
   *Done, and where it differs:* the check found it **unreadable** (section 2's note: the layout's
   column 1 held the 17 AnimStates one step from `idle`, so the world was about 1,100 × 1,300 px
   and Fit in the 573 × 245 px canvas clamped at the least zoom, 0.2: the debugger's 11 px names
   drawn at 2 px), the follow missing (at a readable zoom `move` was out of view while walking),
   and a **section 2 bug**: every Phrase part's change rebuilds the graph, whose
   `setSelected` brought the selection back into view, so the view jumped back to the selected
   node at each `start` → `loop`. Fixed in the kit, the machine view opting in: **the layout
   wraps** a column of more than `getNodeGraphWrapRows(n)` nodes (6, or ⌈√n⌉ when more) into
   columns side by side in its order (the base layer: 8 columns at most 6 deep, Fit 0.39);
   **`minStartZoom`** (a `NodeGraphProps` key): a graph whose fit is under it starts at it on its
   roots (`getStartView`: the left edge in, the roots in view, centred as far as the graph reaches),
   refitting the same way on resizes and the first measurement until the user pans or zooms; `0`,
   Fit and `fit()` still show all; **`reveal(item)`** on the handle: the least pan, no selection,
   nothing mid-move or mid-edge. The machine view starts at 0.9 (`START_ZOOM`: names at 9.9 px),
   reveals the current AnimState when it changes, and writes the graph's selection only when it
   differs (`writeSelected`). **The window's size (section 2's open point):** 920 × 480 by default
   (was 360 high), so the canvas (573 × 365) shows a wrapped column whole at 0.9; no resize when
   the view switches (the kit has no API to resize an open window, and a user's size is kept).
   Its cost: the default window covers more of the stage's model (at 360 it covered its upper
   body already); it's draggable. Tests: `NodeGraphLayout.test.ts` (the wrap), `NodeGraphMath.test.ts`
   (`getStartView`), `NodeGraph.test.ts` (26: `reveal`, the start at `minStartZoom` and its
   refit, `0`), `_dbg__AnimationEditorTableWindow.test.ts` (the follow after a pan; a Phrase
   part's change leaving the view, both failing on the old code). The Hub's Node graphs section,
   the kit's and the editor's notes. `yarn verify:baselines --update` recorded the two `@internal`
   names (`getNodeGraphWrapRows`, `getStartView`; no bundle changed). Checked in the browser
   (`.cache/look/p387p4s3.mjs`, its helpers added to `p387p4s2.page.js`; WebGPU in the Mac's
   system Chrome, headless, its own dev server on 8096; 31 checks, nothing saved): by the keys
   alone the Graph tab's "Transition table…" opens the window (Enter), ArrowRight on its switch
   the Machine view, 3 Tabs reach the graph; it starts at 0.9 with every name 9.9 px or more, none
   cut, none over another, `idle` and 10 others in view; the arrows reach all 36 nodes from `idle`
   (by the kit's own choice over the drawn centres), 9 of them to the farthest, brought into
   view; `0` shows all 36 at 0.39, `+` four times back to 0.96; walking, `move · loop` current and
   followed into view, 153 of 162 edges muted, back in `idle` the stop's edge lit and `idle`
   followed back; Enter on an edge focuses its row's When, 6 Shift + Tabs back to the graph; `c`,
   an arrow and Enter a new row, Alt + ArrowDown the layer's 36 places, each undone by Ctrl + Z;
   no draft left, no console error. `yarn test`, `tsc` (both) and lint pass. **`yarn verify:ui`**:
   `nodeGraph` and `nodeGraphEdit` pass every state and script; 4 failures elsewhere, none this
   section's: the combobox's "the list open" screenshot and two of its keyboard scripts (a typed
   `zz` before the old text, `zzGrass`; the next option not active) fail on the committed tree too,
   and the timeline's "Zoom to the loop range" screenshot (0.4 % of the pixels, the sticky label
   column's text) failed in 2 of 3 runs of the committed tree: flaky on this Mac. Their local
   screenshots weren't updated.

### Phase 5: Hub and versions — done

The Animation page's editor section (creating, editing a rig, a clip set and a graph, the condition
field, the machine view, saving), the debug suite page's Creating assets (the Animation group), the
UI kit's node graph (Phase 4 brings its section), the nested `CLAUDE.md`s (the editor's file, the
animation notes' data assets line, `debug/CLAUDE.md`'s create forms, `ui/CLAUDE.md`'s data display),
the readme's Features (editing the animation data), the root's Commands only if a command changes.
Versions: engine minor (the `ANIMATION` group, the node graph, the seams); toolkit patch if the
toolkit graph's file changed (its `__layout`, N13); the project's devTools changes in the
Project section. Mark done.

1. **The Hub pages:** the Animation page's editor section (creating, the drafts and the save, a
   rig on the Skeleton tab with its Bone mask folder, the Clip set tab, the Graph data tab, the
   condition field, the Transition table window, the machine view; "In your project"'s "isn't
   here yet" out), the JSON section's `__layout`, the Debugging section's Transition table, the
   intro and the tags; the debug suite page's Creating assets (the Animation group, an Animation
   data subsection, Add to scene's lists), Editor views and Saving your edits; the UI kit's Node
   graphs section checked (Phase 4 wrote it). `yarn hub:build`.
   *Done, and where it differs:* the editor section's new subsections, after From a running
   scene: Making animation data (the three forms, where the files go, the "New…" buttons), Edits,
   drafts and saving (the draft rows, the editor running the drafts and the re-attach where it
   is, the save's refusals and N2's, the toolkit's files edited too), Editing a rig (Role, Find
   roles by name, Sockets; the Bone mask folder), The Clip set tab, Editing a graph (the Graph
   data tab, renames), Typing a condition (not "Conditions": the graph's section has that id),
   The Transition table and The machine view; In your project lost "What isn't here yet". **"Editing
   a clip set" is now "Markers, notifies and contacts"** (the Clip set tab edits a set too), its two
   links on the page moved. Also: Running a graph's "New…" buttons and live edits, the JSON
   section's `__layout` stripped from production, the Debugging section's Transition table
   pointing at the editable one, Humanoid locomotion's Making it yours (the graph form's copy), the
   intro and 16 tags. The debug suite page: the Animation group, `animation()` in the features
   line, the Animation tab's Create button, Add to scene's lists (animation graphs and clip sets:
   there since p384, never listed), an **Animation data** subsection (short, pointing at the
   Animation page's Making animation data), Editor views' bullet, Saving your edits (rigs, clip
   sets and graphs; N2's refusal). The UI kit's Node graphs section needed nothing. `yarn
   hub:build` passes with no warning. **Found:** `hub:build` doesn't check a same-page `#anchor`
   link (`](#…)`), only `hub:` ones: "A clip set's slots" slugs to `a-clip-set-s-slots`, so its
   link was dead and nothing said so; renamed The Clip set tab, every same-page anchor of the
   Animation page checked against the built HTML by script. Not changed here (the generator's, a
   follow-up).
2. **The notes and the readme:** the editor's `CLAUDE.md` checked against what's built, the
   animation notes' data assets line, `debug/CLAUDE.md`'s create forms, `ui/CLAUDE.md`'s data
   display, the root's map line for the editor, the readme's Features.
   *Done:* most notes were current, each section having kept its own: the editor's file (every
   part through Phase 4 section 3), `debug/CLAUDE.md`'s create forms and group (Phase 1), its save
   sources (Phase 2), `ui/CLAUDE.md`'s node graph (Phase 4), the animation notes' create forms and
   `__layout`. Changed: the editor's head paragraph names its how-to pages (the Animation page's
   The animation editor, the debug suite's Creating assets); the animation notes' data assets
   line says why there's no `__saveData` (whole documents, pointing at the editor's notes);
   `debug/CLAUDE.md`'s save sources aside ("the animation editor's clip sets are the first global
   source" → its rigs, clip sets and graphs); the root's map line for the editor gets p387's
   parts. The readme: the UI kit's node graph, the Create dialog's rigs, clip sets and graphs, the
   animation editor's editing (Editor views) and its saves (never over a file changed by hand).
   No `##` heading changed, so no `aek:covers`.
3. **Versions, the changelog and the plan done:** the bumps, `CHANGELOG.md`'s entry,
   `yarn checkVersions --against main`, the plan marked done (`docs/plans/CLAUDE.md`), the
   references to its file name, the PR's note (the epic's Branches and PRs).
   *Done:* engine 6.50.0 → 6.51.0 (the project's with it; Sunset kept); the toolkit and the app
   unchanged (no file of theirs changed on the branch: the toolkit graph has no `__layout`, so no
   toolkit patch). **Found and fixed: `TEST_BRIDGE_VERSION` 12 → 13**: Before Phase 1 changed
   `openAnimationEditor`'s arguments (`time`) and `openDebuggerTab`'s host (`ANIMATION_EDITOR`)
   without the bump its rule asks for (nothing compares the version today). `CHANGELOG.md`'s entry
   (Engine: the forms, the editing tab by tab, `createNodeGraph` and its 12 types, `__layout`,
   `onExpandedChange`, the bridge; Changed: "Add to a clip set", the checks moved, the compile's
   paths and the chunk's 273 B; Fixed: the socket item's line. Project: the scene runner's editor,
   `src/app/animations/`, the forms' cases, the gather's checks). `yarn checkVersions --against
   main` passes. The plan marked done and renamed; the `Blocks` lines of p380, p383 and p384 name
   the new file; p389's `Related` names it (its guides walk through the editing). The epic's
   branch row already said "done". **Time for the PR:** `p387_animation-graph-editing` into
   `main` (p380's Branches and PRs; p388 and p389 each get their own branch after it).

## Risks

1. **High: the node graph's size** (Phase 4). A general component with keyboard operation, demos and
   checks is about the timeline's size (p383 Phase 2). If it grows past a phase, it becomes a plan of
   its own and this plan's PR opens after Phase 3, which edits everything already (N8: tables first).
2. **Medium-high: the Graph data tab's breadth.** Every field of `AnimStateDef` and the modifiers,
   with what the schema allows where. The schema's `satisfies` shapes are the list; a test checks
   every key of each shape has a field (so a field the schema gains fails until the tab has it).
3. **Medium: renames** (N5) through conditions and expressions: the tokens' columns make it exact;
   its test runs every rename on the toolkit graph and compiles the result with the same programs.
4. **Medium: the moment by names** (N4) across a changed graph: a layer's stack with an AnimState
   gone, a Phrase's part gone. Falls back to the layer's entry; tested.
5. **Medium: the scene runner's shots of the editor** (Before Phase 1): GPU thumbnails, the live
   Graph tab. Held still (the transport paused, the sandbox off) and masked where needed.
6. **Low: localStorage.** A graph draft is ~100 KB with its base, twice that; the undo entries hold
   subtrees. Measured in Phase 2's check: the 57 KB `humanoidLocomotion` set's draft made the state
   57.3 KiB (compact JSON), so the 97 KB graph's will be about 100 KiB.

## Open questions

1. ~~The machine view's node positions.~~ Laid out, hand moves in the JSON's `__layout` (N13).
2. ~~Conditions as text or as pickers.~~ Text with validation and completions (N6).
3. ~~Whether `SCENE_ID_LISTS` needs the types.~~ It has `animGraphs` and `clipSets` already; a rig has
   no scene list (Grounding).
4. ~~An example scene.~~ None (N14).

## Follow-ups (not here)

- A dev files delete route, for every asset type's file (N11).
- A transform gizmo for a socket on the stage (Phase 2 edits it by fields).
- The Clip set tab's "Add the shown clip" while a graph runs (none is shown then): a clip picked
  in the tab instead (Phase 2 section 4).
- p383's: two models side by side, an onion skin, the dev files' JSON formatting.
- The Hub's link check for same-page `#anchor` links (`](#…)` in a page's Markdown): today only
  `hub:` links are checked, so a heading's renamed or apostrophe'd slug leaves a dead link
  unreported (Phase 5 section 1).
