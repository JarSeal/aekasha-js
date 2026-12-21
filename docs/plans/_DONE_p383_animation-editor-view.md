Status: implemented (Phases 1-6)
Category: Debugger, Animation
Epic: p380_animation-epic.md
Blocks: _DONE_p387_animation-graph-editing.md (the view it adds the editing to), p389_animation-showcase-and-handbook.md (its guides use the editor)
Related: `src/_engine/features/animation/CLAUDE.md` (the evaluator, the player, the graph, the data assets, the debug tools), `src/_engine/debug/editors/CLAUDE.md` (the material editor: `createViewCamera`, `createEditorDrawer`, the selector, undo), `src/_engine/kernel/render/CLAUDE.md`'s Views (`registerView`, the suspended scene), `src/_engine/ui/CLAUDE.md` (the kit; writing a component), `src/_engine/debug/CLAUDE.md` (save sources, debug keys, the test bridge, entity window sections), `devTools/devFiles/CLAUDE.md` (the writes), `hub/CLAUDE.md` (the component library page), _DONE_p384_animation-graph.md, _DONE_p385_humanoid-locomotion-set.md, _DONE_p386_upper-body-overlays.md

# The Animation Editor View

An editor view, like the material editor, where an animated model's clips are previewed the way
Mixamo shows them: play, pause, loop, ping-pong, once, reverse, speed, frame step and a scrubbable
timeline, with the skeleton, the markers, the contacts and the root motion visible. Then a clip's
metadata edited on the timeline and saved, and a whole graph run in a sandbox: its masks, blend
spaces, Facts, stances and actions. Editing the graph is p387, and this view is built so it slots in.

## Goal

- An "Animation editor" view, reached like the material editor, with its own camera, stage and
  drawer.
- A model selector (every import with a skin or node animation) and a clip list for the selected
  model: its own clips and those of every library that fits its rig.
- The transport and a **timeline**, a new UI kit component.
- The skeleton overlay, a bone tree and picker, root motion in place or travelling.
- Clip metadata edited and saved: sync markers, notifies, contacts and the feet's speed (what a
  clip set's JSON holds, V7).
- "Open in animation editor" from an animated instance's windows.
- A Bone mask preview, a blend space pad, and a facts sandbox driving a whole graph, its upper
  layers, aim and actions too.

## Grounding (2026-12-16)

**Views and the material editor**

- `registerView` (`kernel/render/Views.ts`, `ViewDef`): `id`, `title`, `icon`, `scene`, `getCamera`,
  `getCameraRig`, `onEnter`, `onExit`, `mainUpdate` (every frame), `update` (only while the view
  plays: F7), `toggleDrawer`, `debugKeys`. While an editor view is active the scene is suspended: no
  ECS stage runs in any world, no physics step, and `getElapsedTime()` stands still.
- The material editor is the only editor view. Reusable as they are: `createViewCamera` (a pose per
  subject, `setPoseKey`) and `createEditorDrawer` (tabs as debugger tab definitions). Its selector
  (`_dbg__MaterialEditorSelector.ts`, 489 lines) is written for materials (V10).
- A view without `debugKeys` has no debug keys. The engine's own lists are in
  `DefaultDebugKeyBindings.ts`, whose shared entries (the drawer, undo, save, the pause) aren't
  exported.

**Where a preview instance can live**

- `evaluateAnimation(world, instances)` takes any ECS world and reads its advance from
  `getAnimationClock(world).delta`; it's reached through `getAnimationRuntime()`, set by the first
  animated spawn. A world made with `applyGlobalPlugins: false` still runs the component hooks (so
  its instances are listed and disposed) but none of the features' systems.
- `spawnImportedAsset` works in the default world only: it hands that one to the instance spawn and
  looks its pieces, groups and app ids up there (`SpawnImported.ts`), although `createMeshEntity`,
  `createGroupEntity` and `addToGroupEntity` take a world. With
  `group: true` it makes no bodies, GPU instances or merges, and its group can stay out of the root
  scene.
- **The evaluator's outputs are the page's, not a world's:** clip events, notifies and action events
  go out on the kernel's channels, so a footstep in the editor would reach the suspended scene's own
  listeners, with an entity id of another world.
- **A clip's metadata is the page's too:** `registerClipSetMetadata` keeps the first set's markers,
  notifies, speed and contacts for a clip until the scene it was registered in exits, and warns on
  another's. An edited set attached in the editor would be ignored wherever the current scene
  registered that clip, or would leak into the scene.
- An import belongs to the scene loading it (`AssetOwners.ts`, `runInAssetOwnerScope`); there is no
  release for an owner that's neither a scene nor a streaming cell.

**The data**

- Development data (`generatedAppData.json`) has every registry, whatever the scene lists:
  `importedAssets` with `__animation` (the manifest: nodes, skins, each clip's duration, frame rate
  and root motion, read without loading the GLB), `clipSets`, `rigs`, `animGraphs`, `characters`,
  each with its `__sourcePath`.
- Today: 7 models (`aekashaMannequin`, `ualMannequin`, `mpfbHuman`, with no clips of their own;
  `horse`, `tentacle`, `roboticArm`, `treasureChest`, with theirs; the chest node-animated, no skin)
  and 4 libraries without a mesh (`ualHumanoid` 73 clips, `ualHumanoid_gapClips` 31,
  `mpfbHumanClips` 73, `mpfbHumanGapClips` 31). An import names no material; a character's `visual`
  does.
- A clip set's `ClipDef` holds `clip`, `markers`, `notifies`, `speed` and `contacts`. The loop mode,
  the playback speed and what the root's yaw does are an AnimState's (the graph's); p380 D5's "root
  motion mode" and "tags" were never built.
- A clip's metadata is the clip's, not its slot's: 11 of the 187 clips the sets name are in two or
  more sets, and 10 are in two or more slots of one set.
- 8 of the 11 clip sets are written by `devTools/animation/buildHumanoidLocomotion.ts` from its
  table, and its test fails on a JSON that differs (V9).

**What's built already, in the scene**

- p384-p386's debug tools work on live instances: the Animation tab, the skeleton overlay (with
  sockets), the Animation section (layers, weights, Facts, actions, modifiers), the Transition table
  window. The overlay draws through `lines()` into the root scene at `DEBUG_DRAW`; the section reads
  its view from an entity of a world.
- `CharacterFacts.ts` reads a controller's `state` by its fields' names, and the graph's tests
  (`RootHeight.test.ts`) already drive it from a stub character.

**The UI kit**

- No timeline, playhead, keyframe track or node graph. Nearby: `SliderTrack.ts`, `PointerDrag.ts`,
  the range slider, the curve editor (`forms/curve/`), the charts (`data/graphs/`), the tree, the 2D
  pad and the button group's toolbar mode.
- Icons: `playFill`, `pause`, `stop`, `infinity`, `bone`, `personRunning` (the Animation tab's)
  exist; step, skip, repeat once and ping-pong don't. `registerIcon` adds an icon from a debug module,
  so a new one needn't ship.
- Debug keys in use: `h i o p §`, F1, F5, F7-F10, Escape, Ctrl/Cmd + Z, S and Enter. Ctrl + 1…9 is
  the browser's tab switch in a windowed Chromium: avoid it. Space, the arrows, Home and End are free,
  but a focused kit control uses them itself.

## Decisions

- **V1. The view evaluates its own preview** with p382's evaluator from `mainUpdate`: the same
  sampling, blending and bone write as in a scene, so what shows here shows there. **In a world of its
  own** (`animationEditor`, `applyGlobalPlugins: false`), made on enter and deleted on exit, which
  disposes of every preview entity through the hooks. The preview's root is in the view's private
  scene.
- **V2. The timeline is a general UI kit component** (`createTimeline`, `ui/data/timeline/`): a ruler
  (seconds or frames), a playhead to drag, a loop range, lanes of points and spans (each lane coloured
  and labelled, draggable when editable), zoom and scroll, keyboard operable (the APG slider pattern
  for the playhead), on any time range. In `data/` because it's first a display: every lane works
  read-only. Useful later for the sequencer (p426) and particles.
- **V3. Edits are data edits** to a clip set's JSON through the dev file server, with undo and a save
  source, as the material editor's. Nothing is written into a GLB.
- **V4. A live link from the game, one way:** "Open in animation editor" in the entity windows of an
  animated instance opens the view on that instance's model, its current clips and, once the sandbox
  exists, its graph, clip sets and Facts as the sandbox's start. The scene is suspended meanwhile, so
  the view shows a copy, never the live one. The button is an entity window section of its own
  (`registerEntityWindowSection`, `appliesTo` the entity's `ANIMATION`, order 11, right after the
  Animation section's 10), so neither that section nor the windows change.
- **V5. It's the animation feature's editor:** its code is in `features/animation/debug/editor/`, and
  the feature's `ctx.onDebug` hook registers the view. Those hooks run before `restoreSavedView`, so a
  refresh returns to it, and an app without `animation()` has no such view. `debug/editors/` keeps
  only what every editor shares and still imports no feature code.
- **V6. The transport owns the clip preview's clock** (a pure module, `_dbg__Transport.ts`, tested
  without a GPU): the mode, the speed, the loop range and the frame step give a time, written with
  `setClipTime` into a playback held at speed 0. The player has no loop range, and a crossfade has to
  scrub backward too, so every position is a function of one time. The graph sandbox instead runs on
  the evaluator's own advance (the world's animation clock × the transport's speed): a graph can't be
  scrubbed.
- **V7. What's edited is what the data holds:** `markers`, `notifies` (name, time, bone or role,
  `minWeight`), `contacts` (spans per foot) and `speed`. The transport's loop mode and speed and "in
  place" are preview settings, kept per model and clip in LocalStorage, never saved into a clip set.
  No new schema fields: a loop mode or a tag nobody reads would be data without a user.
- **V8. The editor never touches the suspended scene's animation state.** Two small `@internal` seams
  in shipping code, behind `__AEK_DEBUG__`, so they fold out of a production build (`yarn sbp`
  measures them; Phase 1 section 1 built the first so, not as the null check first planned):
  1. *An event sink:* while set, the evaluation gives clip events, notifies and action events to it
     instead of the channels. The editor sets it around its own evaluation (Phase 1 the seam, with
     its test). The timeline's flashes don't come from it for a clip: one the transport holds is
     moved by seeks, which tell no notify (Phase 3's section 1 found it), so they come from the
     transport's clock; the graph sandbox's (Phase 5) do.
  2. *A clip metadata scope:* the registry of markers, notifies, speed and contacts becomes an object,
     the page's by default, and an attach may bring its own. The sandbox's is the editor's draft
     (Phase 5).
- **V9. The toolkit's clip set JSONs become their own source** (Phase 4, its first section).
  `buildHumanoidLocomotion.ts` and its table go; its tests stay as checks on the JSONs (the same slots
  in both libraries, each plant inside a contact of its foot, every slot of the graph filled). Why: 8 of
  the 11 sets are generated, they hold nearly all the metadata, and their times are what this editor is
  for; p387 edits their slots next. Read-only sets would leave the editor with the showcase's three.
  The table's hand-correction notes move into each JSON's `description` where they still matter.
- **V10. One selector for the editors:** the material selector's shell (the cards toolbar, the filter,
  the collapse, the height handle, a "New" card) is lifted into
  `debug/editors/_dbg__EditorSelector.ts`, and the material editor keeps its entries and swatches on
  top. Its tests move with it; nothing changes for the material editor.
- **V11. One model at a time.** Comparing two rigs on one clip is done by switching the model, which
  keeps the clip and the time when the other rig has a clip of that name. Side by side is a follow-up.
- **V12. A library with no mesh isn't a model.** Its clips are listed under every model whose rig they
  fit: the share of the library's animated bones found by name in the model, from the manifests, at
  least 0.8. A library no model fits gets a card of its own and shows as a skeleton only. No new field
  in the rig JSON.
- **V13. A model's material:** the first character asset's whose `visual` names the import, else a
  neutral one with vertex colours when the geometry has them; a select in the Stage tab changes it.
  The material is the registered one, never a copy to edit (that's the material editor's).
- **V14. The preview's imports have an owner of their own** (`view:animationEditor`), released on exit;
  one the current scene holds too stays. Libraries load when a clip of theirs is picked, not with the
  model.

## Phases

Each section ends with a stop for review. Run `yarn test` and lint at each, `yarn verify:scenes --only
animationShowcase` after a change to shipping animation code.

### Phase 1: The view, the stage, the selector — done

Done when a model is picked, a clip plays in a loop on the stage, and leaving the view leaves the
scene as it was. No timeline yet: play and pause by the view's own (F7).

1. **The seams and the shared parts.** `spawnImportedAsset` takes a `world` in its params
   (every world lookup in it, the groups' and app ids' too; tests on a second world). The event
   sink (V8.1). A release for an owner key (V14), from `SceneAssetRelease.ts`' existing parts. The
   selector's shell lifted (V10). An `@internal` builder of an editor view's shared debug keys in
   `DefaultDebugKeyBindings.ts`, which the material editor's list then uses.
   *Built:* `createEditorSelector` (`debug/editors/_dbg__EditorSelector.ts`), `createEditorViewDebugKeys`
   (make a view's list once: another list makes its key map again), `getViewOwnerKey` and
   `releaseOwnerKeyAssets`, `runWithAnimationEventSink` (`AnimationEventSink.ts`, debug builds only).
   For section 2: a spawn still awaiting when its world is deleted makes its entities in the deleted
   world, so the load token must delete them; call `importAssetAsync` and `spawnImportedAsset` inside
   `runInAssetOwnerScope(getViewOwnerKey(…), …)`; physics moves the default world's entities only.
2. **The view and the stage.** `_dbg__AnimationEditor.ts` (the view, its registration, V5),
   `_dbg__AnimationEditorStage.ts` (the private scene, a ground grid in metres, a light rig with a
   shadow, the environment, a turntable, `createViewCamera` with a pose per model, framed from the
   model's rest box), `_dbg__AnimationEditorPreview.ts` (the world, the spawn, the evaluation from
   `mainUpdate`, the dispose; a load token, so the last picked model wins). The icon: a new one, by
   `registerIcon` (`personRunning` is the Animation tab's).
   *Built:* as planned, with two pure data helpers of section 3 already in `_dbg__AnimationEditorAssets.ts`
   (the models, a model's material) and, until the selector, the first model with clips shown.
   `createViewCamera`'s `defaultPose` may be a function of the key, and the studio environment is
   shared with the material editor (`_dbg__StudioEnvironment.ts`). Grounding missed two things: a scene
   load deletes every world but the default one, so the view makes the preview again when a scene loads
   while it's open; and deleting a geometry's last mesh entity frees it even when the scene still
   owns it undrawn, so the preview holds a ref for the visit (`dropGeometryRef`, `dropMaterialRef`).
   The libraries' manifests have a skin too: a model is told by its vertex bytes (`__vramBytes`).
3. **The models and the clips.** `_dbg__AnimationEditorAssets.ts` (pure: the models, the libraries'
   fit, a model's clips grouped by import, its material, from the development data), the selector's
   cards (initials or the type's icon, then a thumbnail from `takeSnapshotAsync` once the model has
   loaded, kept for the visit), the drawer with its Clips tab (the kit's list with its filter: name,
   duration, root speed, badges for the sets that hold its metadata) and Stage tab. The selection, the
   drawer and the preview settings saved in `AEK_debugAnimEditor`.
   *Built:* as planned, with `_dbg__AnimationEditorStore.ts` (the saved state) and
   `_dbg__AnimationEditorTabs.ts` (the two tabs: one search over a list per import). The fit (V12)
   compares the skin joints' names: the manifest doesn't say which bones a clip animates. A library no
   model fits can't be shown as a skeleton yet (a spawn without meshes makes no animated instance, and
   the skeleton's drawing is Phase 3's section 2): its card is listed, unavailable with that reason; the
   project has none. The Material select (V13) leaves out what a mesh can't take (lines, points, sprites)
   and the terrain materials (their texture set array is built by a scene with the terrain); a picked
   material that fails falls back to the default one. Thumbnails are kept for the page's life. The
   selector's `setPreview` and the saved selector and drawer state (`_dbg__EditorUIState.ts`) are shared
   with the material editor. A kit bug fixed on the way: a filtered `createList` without virtual rows
   hid nothing (`List.scss`).
4. **The checks.** The test bridge's `openAnimationEditor({ model?, clip? })` as
   `openMaterialEditor`; a pass over all 7 models and a clip from each of the 4 libraries on WebGPU and
   WebGL2; entering and leaving ten times leaves the entity, geometry and texture counts where they
   were; a listener on `animation.notify` in `animationShowcase` hears nothing from the editor.
   *Built:* as planned, with `closeAnimationEditor()`. Checked on WebGPU and WebGL2 (2026-12-17): every
   model on the stage with its clip playing, the 4 libraries each on every model that fits it; none of
   `animation.notify`, `animation.clipEvent` and `animation.action` heard from the editor in
   `animationShowcase` while clips with notifies played; worlds, entities, geometries and textures the
   same after ten visits as after the first.

As built (Phase 1, 2026-12-17; the sections' *Built* notes have the detail), what the later phases
build on:

- **The first visit leaves the stage**, once per page: the studio environment, the axes gizmo and the
  environment ball (the material editor leaves the same) and the key light's 2048² shadow map, 67 MB by
  three's count. Everything a model or a clip loaded is released at the exit.
- **A scene load while the view is open** deletes the preview's world; the view makes it again
  (`isAlive()`). What Phases 3-5 put in that world has to come back the same way.
- **The event sink is there and empty** (`eventSink` in `_dbg__AnimationEditor.ts`): its first reader
  is Phase 5's sandbox (a clip the transport holds tells nothing, see V8).
- **The skeleton of a library no model fits** needs an instance without meshes, which a spawn doesn't
  make (Phase 3's section 2 makes it in the preview).
- **The state** (`_dbg__AnimationEditorStore.ts`) validates each field on the read; Phase 4's draft
  gets a key of its own in it.
- **The clips' figures** (duration, root speed) come from the import's animation manifest, so the list
  loads nothing.
- **Left for Phase 6:** the Hub, the versions and the changelog, with the kit's list fix (`List.scss`)
  among them.

### Phase 2: The timeline component — done

`ui/data/timeline/` (V2), on the kit's parts (`PointerDrag.ts`, `SeparatorInput.ts`' keys as a
model), no engine import.

1. The ruler (nice steps in seconds or frames), the playhead (`role="slider"`, its value text the time
   and frame; arrows a frame, Shift 10, Home and End), the loop range, zoom about the pointer and
   scroll. `setTime` writes in place: it runs every frame, so no rebuild and no allocation.
   *Built:* `createTimeline` (`Timeline.ts`; the zoom and scroll in `TimelineView.ts`, the ticks in
   `TimelineRuler.ts`, the loop bar in `TimelineLoop.ts`). The keys are `listenStepKeys`' (the kit's
   sliders'), not `SeparatorInput.ts`': a separator isn't a slider. The loop range is never absent on a
   timeline that has a loop bar: it's the whole range until narrowed (a double click on the band, or
   `setLoop(true)`, makes it whole again), so it can be made from the keyboard too. `setRange` is how
   the same timeline shows another clip. Code's `setTime` writes the text each frame it changes but
   the playhead's ARIA at most once a second (a screen reader says each write of a focused slider), and
   turns the page under a zoomed-in playhead unless the user scrolled away from it. What's drawn on
   the same axis beside it (Phase 3's curves) follows `onViewChange`. Its box on the component library
   pages came with this section, to try it; its checks and texts are section 4's.
2. The lanes: points and spans, labels, a colour per lane with a shape beside it (never colour alone),
   selection, a flash; a span across a loop's end drawn as its two parts.
   *Built:* `TimelineLanes.ts`; a lane is `{ id, label, items, color?, shape? }`, an item `{ id, time,
   end?, label? }`, a span whose `end` is before its `time` across the range's end (as a clip set's
   contacts). `setLanes` keeps rows and items by id, so an edited item keeps its focus and its place in
   the selection: the notifies, which have no ids, need stable ones given at the load, not their index.
   Each lane is a listbox with one tab stop, one item selected across all of them; Left and Right are
   taken by moving between items, so section 3's moves need a modifier. The component doesn't find what
   the playhead passed: Phase 3 calls `flash(lane, item)`, from its own clock. The loop range shows
   behind the lanes while narrowed.
3. Editable lanes: add (a double click or Enter), drag with snapping to frames, rename, delete, a
   span's ends; `onChange` with `last`, as the kit's fields, so an undo is one gesture.
   *Built:* `TimelineLaneEdit.ts`. Per lane `editable`, and how: `adds` (`'point'`, `'span'`), `named`
   (its items have a name: a new one starts with its field, F2 or a double click opens it again) and
   `wraps` (a moved span goes over the range's end; only for a looping clip's contacts). `onChange(items,
   { lane, item, action, prev, last })` gives the lane's whole items in time order, as Phase 4's draft
   keeps them, `prev` with `last: true` those before the gesture (the undo step); an item keeps the
   fields the app gave it beside the timeline's (`minWeight`, a bone). The timeline shows the edit
   itself; `setLanes` with other items takes it back (an undo, a refused edit). An added item's id is
   new in its lane only (`item-3`). Keys: Alt + Left / Right move, Alt + Up / Down move a span's end
   (its start: a move and an end), Enter adds at the playhead, Delete, F2. Times aren't rounded (17 / 30
   s): Phase 4 rounds at the save.
4. Demos on the component library page (a clip, a loop range, three lanes, read-only and editable),
   `COMPONENT_USES`, tests, `yarn verify:ui` in both themes and densities.
   *Built:* two boxes, `timeline` (a clip with four lanes and a loop range, a minute in frames with
   scrolled lanes) and `timelineEdit`, each with its states and keyboard scripts, and, as Writing a
   component asks, the Hub's data page (Timelines, Editing a lane), the kit's notes, the readme and the
   baselines. The scrolled demo found two flaws, fixed: the lane labels scrolled over the time's
   readout, and a span's label left the view with its start (it sticks now).

As built (Phase 2, 2026-12-17; the sections' *Built* notes have the detail), what the later phases
build on:

- **The editor calls, the timeline shows:** one timeline for the view, `setRange({ start, end,
  frameRate })` then `setLanes` when the clip changes, `setTime` every frame. `onTimeChange`'s first
  `last: false` is where the transport holds its clock, `last: true` where it lets go.
- **The keys (Phase 3's section 1):** the timeline uses the arrows, Home, End, PageUp / PageDown, `+`,
  `-` and `0` on the playhead and stops them; Space is free on the playhead and the loop range's ends but
  selects on a lane's item, so the view's Space must leave a focused item alone.
- **The loop range** is never null: the transport plays `getLoop()` as it is. `setRange` keeps a narrowed
  one where it fits the new clip.
- **Curves on the same axis (Phase 3's sections 3 and 4)** aren't lanes: what draws them follows
  `onViewChange`. The time's column starts after the label column and 24 px of inset
  (`--aek-timeline-label-width`), which a chart beside it has to leave free too.
- **Ids:** a clip set's markers, notifies and contacts have none. Give each one at the load and keep
  it through the edits; the file's JSON never sees them.
- **Left out** until something needs them: several items selected, a drag from lane to lane, a key
  for a span's start, the Escape that cancels a drag (undo does).
- **Left for Phase 6:** the versions and the changelog (a kit component: engine minor).

### Phase 3: The transport and the views of the pose — done

1. **The transport** (V6): a toolbar over the timeline at the view's bottom, above the selector: play
   and pause, loop, ping-pong, once, reverse, speed (0.1-2×), a frame back and forward, to the start
   and the end. Keys: Space, Left and Right, Home, End, `l` for the loop mode; none while a field or a
   kit control has the focus. The frame is the clip's `frameRate`, 30 when it has none. Space isn't
   F7: F7 pauses the view (the turntable too).
   *Built:* `_dbg__Transport.ts` (the clock) and `_dbg__TransportBar.ts` (the toolbar and the
   timeline, one for the view), put over the selector's cards by its new `top` option, so they share
   the bottom drawer and its height handle. The preview holds the clip as `ONCE` at speed 0
   (`showClipAsync`, `setTime`): a `LOOP` playback would show its first frame at its end. The keys
   are the view's own `keydown` listener and hints in its key list, not debug key bindings: those
   prevent their key's default wherever the focus is, so a focused button would lose Space and a
   radio its arrows; they can't be rebound in CONFIG.ts. They work on the timeline's playhead and
   loop ends too, and a press on a transport button leaves the focus where it was. A step, Home and
   End pause; Home and End are the clip's, not the loop range's. From outside the loop range, playing
   goes into it. Picking a clip plays it; another model keeps the time and whether it plays (V11).
   The mode, speed, direction and loop range are kept per model and clip (`clips` in
   `AEK_debugAnimEditor`, what differs from the defaults). The default camera pose frames the model
   higher and smaller: the drawer covers a third of the view now.
2. **The skeleton:** the overlay's line writing taken apart from its scene, so the view draws its own
   into the private scene (bones, ticks, sockets); joint labels on hover; the bone tree (the kit's
   tree, each bone's roles beside its name); picking a bone in the stage or the tree highlights it and
   shows its local and model transform.
   *Built:* `debug/_dbg__SkeletonLines.ts` (the six lines and what's written into them, the overlay's
   too), `_dbg__AnimationEditorSkeleton.ts` (the stage's skeleton, its pointer and the joints' names),
   `_dbg__AnimationEditorBones.ts` (pure: the bones, their transforms as text, the pick) and the
   Skeleton tab, `_dbg__AnimationEditorBonesTab.ts`. The lines are in the stage's new `overlay` group,
   a child of the turntable, and are written in its space: the view turns the turntable after
   `mainUpdate`, so lines in the world's space would trail it by a frame. What section 3 draws over the
   model goes there too. They're at 0.95 opacity, so they come after the ground, which is
   transparent, and one with nothing in it is hidden (WebGPU warned about its empty draw; the overlay's
   too). The sockets and roles are the project's rig's (`rigs` of the development data,
   `getModelRig`), not the scene's: `resolveRigSockets` takes a rig now. The skeleton is shown by
   default, over the model; a joint within 14 px of the pointer is named in a DOM label (no debug
   text: that draws into the root scene); a click on it selects it, a click beside every joint
   selects none, a drag is the camera's. The selected bone's name is kept, over the models that have
   one of it. A library no model fits is shown (V12): the preview makes its spawn an instance through
   the import extension's own seam, its box its bones', its skeleton drawn whatever the settings say;
   its card has a "skeleton" badge. The project has none: checked with `mpfbHuman` taken out of the
   data.
3. **Root motion:** in place, or travelling by the clip's root curves (`getClipRootMotion`), the loops
   adding up and the camera following, with a reset; the root's path drawn on the ground; the speed
   and turn curves in a chart on the timeline's time axis.
   *Built:* `_dbg__RootTravel.ts` (pure: the travel's maths, the chart's curves),
   `_dbg__AnimationEditorRootMotion.ts` (the stage's side) and `_dbg__RootMotionChart.ts` (the
   chart; section 4 made it the clip's curves, `_dbg__ClipCurvesChart.ts`). The preview still plays its clip in place; the stage's new `mover` group (in the
   turntable, the preview's root in it) is placed by the curves' ground offset, so the root bone's
   yaw keeps playing in the pose. A loop of the range moves the place by L = G(end) G(start)⁻¹, G the
   root bone's ground frame (its rest place on the model's rig plus the offset, and the yaw), so a
   loop of a part of the clip and a turn clip go on where the last ended, about the bone; backwards
   by L⁻¹. The transport counts the loops (`takeLoops`: a `LOOP`'s wraps, backwards less; a seek, a
   ping-pong's turn or a play into the range from outside it none). Travelling is a preview setting
   per model and clip (`isTravelling` in `clips`, V7), the button by the loop modes, its key `t`, and
   a reset beside it; a prop doesn't travel (its nodes play where its clip puts them), nor a clip
   whose root neither moves nor turns. The path (a `THIN` line in the stage's new `guides` group,
   left out of the thumbnails) shows the loops travelled, 16 at most either way of the current one,
   a tick at each loop's start, or in place where the clip would go. The camera follows through the
   view camera's new follow offset (`setOffset`: a pose is saved without it, so it stays the
   model's); the key light follows the model, the ground's fade where the camera looks (its centre
   moved, its fade now from its own centre; the grid's lines stay in the world). The chart is a strip
   under the timeline in its columns (the label column, then the time 24 px in), following its
   `onViewChange`: the root's ground speed from the bottom and its turn either way of the middle,
   their values at the playhead in the label column, "No root motion in this clip." without any.
   The Stage tab's Root motion folder: the camera follows, the path, the chart (`rootMotion`, saved).
   Leaving the view puts the model back at the start.
4. **The clip's metadata, read-only:** lanes for the markers, the notifies and each foot's contacts
   from the chosen clip set, flashing as the playhead passes them; the planted foot's sole height and
   ground speed as a curve, so a wrong contact shows.
   *Built:* `_dbg__ClipMetadata.ts` (pure: what a set holds for a clip, the feet, the lanes, what the
   playhead passed), `_dbg__FootCurves.ts` (pure: the feet sampled; section 5 made it `_dbg__SampledCurves.ts`), `_dbg__AnimationEditorMetadata.ts`
   (the view's side, on the transport bar). The clip set is a select in the transport bar ("Clip
   set", hidden when no set holds the clip's metadata), its default the set holding the most kinds of
   it (markers, notifies, contacts, a speed; the first of those in the data's order), so a walk opens
   on a set with its contacts, not an example's markers; another pick is a preview setting per model
   and clip (`clipSet` in `clips`). The lanes: Markers (diamonds), Notifies (circles, `name @bone`)
   and a Contacts lane per foot (spans, a loop's across the clip's end), each kind only when the set
   holds it, the items' ids their index in the set's list (Phase 4 gives them ids of their own). The
   feet are those the contacts name (a bone, else a role), else the rig JSON's `LEFT_FOOT` and
   `RIGHT_FOOT`. They flash from the transport's own clock, and only while it plays (`isTimePassed`
   over the frame's move and its loops; a seek, a scrub or a step flashes none). The curves: section
   3's chart became `_dbg__ClipCurvesChart.ts`, a row per thing followed in the timeline's columns,
   one playhead over them: the root's speed and turn (only for a clip whose root moves 1 mm or turns
   0.1°: a prop's root keys differ by float noise, which read as motion before), and per foot its
   sole's height over its rest and its ground speed with its contacts shaded behind. The sole is the
   lower of the foot and its toes (the `LEFT_TOES` / `RIGHT_TOES` roles) over their rest heights:
   the ankle alone rose 4 cm through a walk's contact as the heel peeled off, which read as a wrong
   contact; with the toes the planted sole stays within 0.5 cm of the floor (`ualMannequin`'s
   `Walk_Fwd_Loop`), the MPFB rig (no toes roles) shows its ankle. Its ground speed is that part's
   with the root's travel counted, so a sliding plant shows. The Stage tab's toggle is "Curves under
   the timeline" (`rootMotion.hasCurves`, was `hasChart`). The camera's framed pose doesn't measure
   the bar, which the lanes and curves make taller (about 300 px for a walk), so they cover the
   model's lower half at the default pose.
5. **Two clips:** a crossfade preview (the second clip, the duration, where it starts), weights by
   `setClipWeight`, scrubbed as one timeline.
   *Built:* `_dbg__Crossfade.ts` (pure: the timing, each clip's time and weight at a time, the
   lanes). "Where it starts" is where the fade starts in the first clip; two more settings: where the
   second clip starts in its own time (`crossFadeTo`'s `from`: a walk entered at its other foot) and
   whether the first loops on past its end through the fade (else it holds its last frame). The
   timeline runs from the first clip's start to the second's end (start + the second's length less
   `from`); the second's weight rises linearly over the fade (the player's crossfade), and the
   preview writes both clips' times and weights every frame (`showSecondClipAsync`: the second
   beside the first, held at speed 0; `setBlend`: `setClipTime` and `setClipWeight` on each), so it
   scrubs backwards too. A clip can't fade into itself (a clip plays once on an instance), so the
   second clip's list leaves the shown one out. The settings are the Clips tab's Crossfade folder
   (on or off, "Second clip" (a searchable select of the model's clips), Fade, Starts at, Second
   from, First loops), saved with the first clip per model (`crossfade` in `clips`, its own loop
   range in it while it plays, the clip's own kept). A crossfade plays in place (the travel button
   off, "A crossfade plays in place"): a body following a blend moves at its clips' mean velocity,
   which no root bone of one clip shows. The lanes: a Crossfade span (named by the second clip),
   then each kind's lane merged, the first clip's items up to the fade's end (again for each loop
   it plays on), the second's moved to where it starts (ids `a:` and `b:` before the clip's; a span
   across a clip's end split in two), its metadata from the picked set when that holds it, else its
   own default. The curves are the blend's: `_dbg__SampledCurves.ts` (section 4's foot sampler,
   renamed) samples a clip or a blend of clips, each clip's time and weight per sample from
   `readCrossfade`, and the root's travel the clips' changes blended by weight (the mean velocity;
   one clip's travel is its offset as before), so the root's row is sampled too and
   `getRootMotionCurves` (keys only) went. On `ualMannequin`, `Walk_Fwd_Loop` into `Walk_Stop_L`
   at the defaults (the fade 0.2 s at the walk's end) leaves the left foot 2.9 cm up and sliding at
   0.71 m/s mid-fade where the stop plants it: a fade there would slide the feet, and it shows. The
   bar names both clips (`Walk_Fwd_Loop → Walk_Stop_L`); the travel button's tooltip says why it's
   off (`TransportRootMotion.reason`).
6. **The link (V4):** the section, with the model and the clips.
   *Built:* `_dbg__AnimationEditorLink.ts`, `animationEditorLinkSection` (id `animationEditorLink`,
   title "Animation editor", order 11, registered by the debug hook beside the Animation section):
   an "Opens" row (`ualMannequin · Idle_Loop (ualHumanoid) at 1.55 s`, the clip's import named when
   it isn't the model's) and "Open in animation editor", off with its reason when the import isn't a
   model of the project's data (an import made in code: `findEditorModel`). "Its current clips" is
   the clip it shows most of, held at its time (`getInstanceClip`): a graph's base layer's clip with
   the largest share (AnimState weight × blend weight), else the player's heaviest that isn't fading
   out, the later of equals (a crossfade half way: the one coming in); nothing playing opens the
   model alone. Read at the window's update, so a frozen window opens its moment. The view's side
   is `_openInstanceInAnimationEditorAsync({ model, clip, time })`: outside the view the model, the
   clip and its time are put in the editor's state before `setActiveView`, so the enter's load
   (`startPreview`, kept as `entering`) is that model and plays that clip there, no other model
   loaded first; inside it, `showEditorModel` then `playEditorClip`. Then the transport is paused:
   the view opens on the instance's pose. A clip the model's groups don't hold (a library that
   doesn't fit it) opens the model without it, a warning toast saying so. Checked on WebGPU in
   `animationShowcase` (2026-12-17): the clip player's `ualMannequin`, the JSON character (from its
   Character state window: `Walk_Start_Fwd` of the gap clips mid-start), a graph row copy of
   `mpfbHuman` and the treasure chest each open on their clip within a frame of the instance's time,
   paused, and the view's close returns to the running scene; no console errors.

As built (Phase 3, 2026-12-17; the sections' *Built* notes have the detail), what the later phases
build on:

- **The clock is the transport's** (`_dbg__Transport.ts`, pure): the preview holds every clip as
  `ONCE` at speed 0 and the view writes the transport's time each frame (`setTime`, or `setBlend` in
  a crossfade). Nothing in the preview advances by itself; the world's animation clock `delta` is set
  by hand (0 while the view is paused) for what runs on the evaluator's own advance (Phase 5's
  graph). The preview's world runs no systems: whatever Phase 5 needs per frame, the view calls.
- **The saved state** (`_dbg__AnimationEditorStore.ts`, `AEK_debugAnimEditor`): per model and clip
  key (`getClipKey`: `importId/name`) in `clips`, deviation-only: the transport's mode, speed,
  direction and range, `isTravelling`, `clipSet` and `crossfade` (with its own range while it plays,
  `keepTransportSettings`). Phase 4's draft is another record beside it, per clip set and clip, not
  in `clips`.
- **The metadata's view side:** the transport bar's Clip set select (`showMetadata(sets, setId,
  lanes)`, `getPickedSetId`), the default set `getDefaultClipSet`, the lanes `getMetadataLanes`
  (`ClipMetadata.ts`: Markers, Notifies, a Contacts lane per foot by `getContactsLaneId`), the items'
  ids their index in the set's list. Phase 4 swaps those ids for its own and makes the lanes editable;
  a crossfade's lanes (`getCrossfadeLanes`: two clips' items merged, ids `a:` / `a1:` / `b:` and split
  spans `:0` / `:1`) aren't one clip's, so they stay read-only while a crossfade plays.
- **The curves** (`sampleClipCurves`, `_dbg__SampledCurves.ts`) are sampled once per clip, set and
  crossfade (`_dbg__AnimationEditorMetadata.ts`, from the view's `showClipMetadata`), the contacts
  shaded from the lanes' items: an edited contact needs only its rows' bands again, not a new sample.
- **`_dbg__AnimationEditor.ts` is 792 lines:** Phase 4's code goes into modules of its own (the draft,
  the Clip tab, the save source), the view wiring them in a few lines.
- **The link** (V4): `getInstanceClip` (a graph's base layer's largest share, else the player's
  heaviest) and `_openInstanceInAnimationEditorAsync({ model, clip, time })`, which sets the
  editor's state before the view's enter. Phase 5's step 6 adds the graph, clip sets and Facts to
  both, the button unchanged.
- **The crossfade** plays in place, no travel: a blend's root moves at its clips' mean velocity,
  which no root bone shows (`TransportRootMotion.reason` says so on the button).
- **Left as it is:** the framed camera pose doesn't measure the transport bar, so the lanes and curves
  (about 300 px for a walk) cover the model's lower half at the default pose; the camera can be moved
  and its pose is saved. The test bridge's `openAnimationEditor` is unchanged (`TEST_BRIDGE_VERSION`
  kept). Section 6 was checked on WebGPU only; sections 1-5 on WebGPU and WebGL2.
- **Left for Phase 6:** the Hub (the Animation page's editor section, the debug suite page), the
  versions and the changelog.

### Phase 4: Clip metadata, saving, undo — done

1. **The JSON as the source (V9):** the script and its table removed, its tests turned into checks of
   the files, and the mentions updated (`.claude/CLAUDE.md`, the animation notes, `CREDITS.md`, the
   Animation guide, the sets' descriptions).
   *Built:* `buildHumanoidLocomotion.ts` and its test removed; `devTools/animation/humanoidLocomotionClipSets.test.ts`
   checks the eight files: each parses with `ClipSetAssetSchema` and is its library's (its import or
   its gap clips); each library's set and its MPFB copy fill the same slots with the same clips and
   metadata (markers' and notifies' names, bones and `minWeight`, contacts' feet, `speed`), their
   times within two frames at 30 fps, so the copies can now differ where the rigs' feet do; each
   foot's notify (`footL`, `footR`) has a marker of its name at its time, its foot's role and
   `minWeight` 0.5; each plant is inside a contact of its foot but the four starts' sync plant at
   their end; both base sets fill every slot of the graph and every stance slot with `Idle_Loop`; the
   stance sets fill only the stances' slots, a carry's way in or out the same in both its layers'
   slots; the actions', hits', breath's and pistol's slots name their clips and their notifies'
   names and bones (not their times: those are the editor's to change). The table's notes are in the
   descriptions: the base set's has every correction by hand (the starts' added plant, the steps
   that aren't, the clips by hand, the clips without contacts, the actions' notify frames), the MPFB
   copy's where the heuristic finds its plants a frame or two off the library's kept times, the
   stances' where their notifies are. `humanoidLocomotionGraph.test.ts` keeps the folder's path
   itself. The mentions: `.claude/CLAUDE.md` (the command's entry gone; `findSyncMarkers.ts`' says
   the sets hold its times, their own source, and the test), the readme's command row gone, the
   animation notes, `CREDITS.md`, the Animation guide's Humanoid locomotion.
2. **The draft:** per clip set and clip (`importId` and name, not the slot: Grounding), the whole
   `markers`, `notifies`, `contacts` or `speed` that differ from the file, in `AEK_debugAnimEditor`'s
   record; undo per gesture in the view's bucket, as `materialEditor.setValue`.
   *Built:* `_dbg__ClipDraft.ts` (pure: `ClipDrafts` by set id and clip key, each kind whole while
   it differs from the file, `speed: null` the file's taken away; `isSameMetadataValue` compares the
   items in any order and a field left out as undefined, so a moved item put back is no change;
   `setClipDraftValue`, `applyClipDraft`, `pruneClipDrafts`, `parseClipDrafts`: a kind with an item
   that doesn't read is left out whole), `drafts` in the store, and `_dbg__AnimationEditorDraft.ts`:
   `editClipMetadata({ setId, clip, kind, value, label, prev?, coalesceKey? })` writes the draft and
   records `animationEditor.setMetadata` (`{ setId, clip, kind, prev, next }`, the whole values),
   one entry per call, `prev` the gesture's start when given (the timeline's `last` step), a field's
   ticks merged by `coalesceKey`; `getEditedMetadata`, `hasClipDraft`. Its handler is registered by
   the view's registration with the view's hooks (`registerClipDraftEdits`: the drafts, `persist`,
   the clip sets, `onChange`), which also drops what the files now hold (a save, a hand edit);
   undoing for a set that no longer names the clip throws, so the history's pointer stays. A bare
   name in a set without `importId` resolves on the clip's own import, so the draft needs no model.
   `getClipMetadata` takes the drafts and now gives empty metadata for a set naming the clip without
   any (null only when it doesn't name it: section 3 edits such a clip's first item); `getFileMetadata`
   is the file's alone. The metadata view's `refresh()` reads the shown clip again in its set (the
   lanes, the contacts' bands), sampling the curves again only when the feet change. The view's
   `onDraftChange`: the clip shown in that set refreshes; an undo of another clip of the model plays it
   and picks that set; another model's is left (the undo's toast names it). The view is 810 lines now:
   section 3 moves a part out with the Clip tab. Not checked in a browser: nothing edits yet (section
   3's check covers it).
3. **The editing:** the lanes made editable; a Clip tab with the selected item's fields (the time, the
   name, the bone or role by a picker, `minWeight`) and the clip's `speed` beside its root's; "Find the
   plants" filling the markers, notifies and contacts by `findSyncMarkers.ts`' heuristic, its pure part
   moved where both the script and the editor import it.
   *Built:* the heuristic is `debug/editor/_dbg__FootPlants.ts` (pure: `createFootTrack`,
   `getFootPlantFrames`, `findClipPlants`, `isLoopClipName`, `FOOT_PLANTS_FPS` 60; its tests moved
   there); `findSyncMarkers.ts` keeps the GLB's sampling and the printing, importing it by path
   (`devTools/engineImports.test.ts`' list), and prints the same for both libraries' GLBs (every flag,
   compared before and after). Section 2's `editClipMetadata` now takes `values`, any kinds in one
   entry (`{ setId, clip, values, label, coalesceKey? }`, the payload's `prev` / `next` the kinds
   changed), and no `prev`: a lane writes only at its gesture's end. **The lanes** are editable while
   one clip shows in a set (a crossfade's stay read-only): Markers and Notifies (`named`; a notify's
   label `name @bone`), a Contacts lane per foot (the contacts' feet, else the rig JSON's
   `LEFT_FOOT` / `RIGHT_FOOT`; `adds: 'span'`, `wraps` on a `_Loop` clip, the script's rule), each
   shown empty too. A gesture is written when it ends (`_dbg__AnimationEditorMetadataEdits.ts`,
   `onLanesChange` on the `last` step: the timeline draws the drag), so each Alt + arrow press is one
   entry (its keyup ends it); a marker or notify left without a name is taken back with a toast. Items
   have no ids in the data: `createItemIds` (`_dbg__ClipMetadataEdit.ts`) keeps an item's id while its
   value is the same and gives an edited one the timeline's, so the selection and the focus stay on
   it. The bar's select lists every set naming the clip (`EditorClip.namingSets`, with or without
   metadata), "(edited)" after one with a draft. **The Clip tab** (`_dbg__AnimationEditorClipTab.ts`,
   `animEditorClip`, after Clips): the status (the clip, its set, edited or as its file has it, or why
   nothing edits), Speed ("Own speed", the speed, the root's), Selected item (Name, Time, Frame, End,
   "Bone or role": the roles the model has first, then its bones; "Min weight", Foot, Delete; each
   field's drag one coalesced entry), Find the plants (a note, why it's off, the button). A field's
   reset value is the one at its creation, so the tab is built again when the clip, its set or the
   selected item changes (`onRefresh` compares a key, then `drawer.rebuild()`): a reset puts back the
   item as it was when picked. **Find the plants** samples the `LEFT_FOOT` / `RIGHT_FOOT` bones (the
   ankles, as the script) at 60 fps on the model's rig, in place plus the root's ground path
   (`sampleBonePositions` in `_dbg__SampledCurves.ts`), and replaces the `footL` / `footR` markers,
   their notifies (at the roles, `minWeight` 0.5) and those feet's contacts, the rest kept
   (`mergeFoundPlants`), its times to the millisecond (`roundMetadataTime`: the sets' precision, so
   an unchanged clip makes no draft), one undo entry. Checked in the browser (`.cache/look/p383p4s3.mts`,
   WebGPU): a marker moved by keys, its draft and "(edited)", undone and redone; the Clip tab's rows;
   Find the plants on the UAL mannequin's `Walk_Fwd_Loop`, `Jog_Fwd_Loop`, `Walk_Stop_L`,
   `Crouch_Fwd_Loop` and the MPFB human's walk and jog gives what the files hold (no draft), and on
   `Jog_Left_Loop` and `Walk_Start_Fwd` exactly the descriptions' corrections by hand undone (the
   right foot's settle at 0.6 s back, the start's added `footL` gone); no console error. The view is
   837 lines: not split as section 2's note said, its header says why (every handler is the wiring of
   the view's one state; each part's code is in its module). Tests: `_dbg__FootPlants.test.ts`,
   `_dbg__ClipMetadataEdit.test.ts`, `_dbg__AnimationEditorMetadataEdits.test.ts` (over stubs of the
   draft and the sampling), `_dbg__AnimationEditorClipTab.test.ts`, and the metadata view's for the
   editable lanes.
4. **The save source:** a `GLOBAL` change per clip set with the file's whole new JSON, the draft laid
   over every slot of the set that names the clip, checked against `ClipSetAssetSchema` and the gather's
   rules first (a contact inside the clip, a sync group's markers in order). A clip in other sets with
   metadata that differs is listed, with "Copy to them" (the showcase's base set has to agree with the
   toolkit's; the MPFB copies may differ by a frame or two). A clip in no set yet: "Add to a clip set",
   a slot's name asked for.
   *Built:* `_dbg__ClipSetSave.ts` (pure): `applyClipSetDrafts(set, drafts)` lays each clip's
   drafted kinds over every slot and variant naming it (a bare name in a set without `importId`
   matched by name), each item in the schema's key order (`name`, `time`, `minWeight`, `bone`;
   `foot`, `start`, `end`) and its times and the speed through `roundMetadataTime`, an empty list or
   a `null` speed removing the key, a clip left with none its plain reference again;
   `getClipSetSaveErrors` (`ClipSetAssetSchema`, then for the drafted clips the clip in its import's
   manifest and every time within its duration + 1 ms, the gather's rule); `getSlotNameError`,
   `addClipSetSlot`; `getSyncWarnings`; `listMetadataDifferences`. `_dbg__AnimationEditorSave.ts`:
   the save source `animationEditor.clipSets` ("Clip sets", registered by the view's registration
   with its drafts, `persist` and data): a `GLOBAL` change per set with drafts, its id the set's,
   its `path` the file (`__sourcePath`), its summary `Clip: kinds`, unsaveable without a file ("no
   *.clipSet.json has the id", "its file isn't known"), when the set names none of the drafted
   clips, or with the first three errors ("…; and n more"); `build` lays the drafts (copied at the
   collect) over the file as read right before the commit, throws on errors there, and is null when
   nothing changes; `onSaved` takes the set's drafts out. It's the first `GLOBAL` source, so the Æ
   menu's "Save scene" saves it from any scene. **Deviation: the sync check is a warning, not a save
   error.** "A sync group's markers in order" isn't a gather rule, and the runtime's own check
   (`createSyncMap` over the graphs' sync groups) already fails on 30 of the 351 marked clip / group
   pairs in today's files (`Jump_Land`, `Slide_Exit`, `LayToIdle`, `Crouch_Exit`, `Crouch_Turn90_L` in
   both libraries' sets): those clips play unsynced, which is fine. So the Clip tab's "Sync groups"
   row warns only when the edit makes a group fail that the file's markers passed (or had none of).
   **The Clip tab** (`_dbg__AnimationEditorClipSets.ts`, the actions over the view's state): "Not
   saveable" (the change's reason) and "Sync groups" (the warnings) rows, each hidden while empty;
   **Other clip sets** (hidden unless another set names the clip): the differences by kind, a
   checkbox per kind and "Copy to them" (`copyClipMetadata`: one undo entry,
   `animationEditor.copyMetadata`, the sets already holding the values left out, its undo checking
   every set before it writes). **Deviation: the copy takes only the kinds ticked**, by default
   those the shown set's draft holds (the tab is built again when they change, so a reset puts them
   back): copying everything laid the toolkit set's role notifies and contacts over the events
   example's set, whose notifies name bones on purpose. The MPFB copies aren't listed: their clips
   are another import's (`mpfbHumanClips`), so another clip key; `humanoidLocomotionClipSets.test.ts`
   keeps them within two frames. **Add to a clip set** (hidden unless the clip is in no set): the
   sets with a file, those of the clip's import first; the slot (the clip's name in camel case,
   `walkFwdLoop`); written at once, not a draft (a new slot isn't metadata): the file read, the slot
   checked, `writeDevFiles` with its hash, then the gather's reload; the set is first kept as the
   clip's pick, so the reload shows the clip in it. Checked in the browser (`.cache/look/p383p4s4.mts`,
   WebGPU): `Walk_Fwd_Loop`'s `footR` moved in `animationShowcaseBase`, its change collected
   saveable, no reset button and no sync warning; "Copy to them" with Markers ticked drafts
   `humanoidLocomotion` and `exampleEventsWalker`, the example's notifies keeping their bones, one
   undo and redo; the save writes the three files, the drafts gone, nothing left to save, the
   gather's reload; "Add to a clip set" on `Idle_FoldArms_Loop` appends `"idleFoldArmsLoop":
   "Idle_FoldArms_Loop"` and the reload shows it in the set; every file restored after; no console
   error. Found there: the dev file server writes `JSON.stringify(json, null, 2)` through Prettier,
   so a file with small objects inlined by hand (`exampleEventsWalker`'s markers) comes back
   expanded (every save source does so; a follow-up below). Tests: `_dbg__ClipSetSave.test.ts`,
   `_dbg__AnimationEditorSave.test.ts` (over stubs of the dev files and the save registry),
   `_dbg__AnimationEditorClipSets.test.ts`, and the draft's copy in `_dbg__AnimationEditorDraft.test.ts`.

**As built** (what Phases 5-6 build on):

- A clip's metadata is drafted per clip set and clip key (`importId/name`), the whole kind,
  `AEK_debugAnimEditor`'s `drafts`; `getEditedMetadata(setId, clip)` is the file's with the draft over
  it, which Phase 5's "drafts of Phase 4 applied live" reads (a graph's clip sets resolved through it).
- `editClipMetadata({ setId, clip, values, label, coalesceKey? })` takes any kinds in one entry (not
  the planned `kind, value, prev`): a lane writes only at its gesture's end.
- Saving is the `GLOBAL` save source `animationEditor.clipSets` through the Æ menu; the view writes no
  file itself but for "Add to a clip set".
- The sync check is a warning; the copy to the other sets takes the kinds ticked; the MPFB copies are
  other clip keys and aren't listed (above).
- The view (`_dbg__AnimationEditor.ts`) is about 850 lines, its header saying why it isn't split; the
  Clip tab is `animEditorClip`, after Clips.

### Phase 5: The graph's parts — done

1. **The scope (V8.2)** and the sandbox's instance: a graph from the data on the model (a character
   asset's `animation` preselected), its clip sets in order, the drafts of Phase 4 applied live.
   *Built:* **The scope:** `ClipSets.ts`' registry is an object, `ClipMetadataRegistry` (the clips'
   metadata, the sets registered, notify lists of its own, what it tells a conflict), the page's
   `pageClipMetadata` by default; an attach's `metadata` (`createClipMetadata`) is kept on the
   instance, so a set put on later registers in it too, and a scene's exit forgets the page's alone.
   Only the attach's read of the option is behind `__AEK_DEBUG__`. `loadAnimGraphRuntimeAsync` is
   `@internal` now: the editor attaches with the runtime itself, whose refusal is a text it can show.
   **The sandbox:** `_dbg__SandboxData.ts` (pure), `_dbg__AnimationEditorSandbox.ts` and the Graph
   tab (`_dbg__AnimationEditorGraphTab.ts`; section 3 adds the state to it): a switch, the graph,
   the clip sets to reorder, take off and add (those whose clips are all in an import that fits the
   model), the warnings (two sets giving a clip other metadata, a sync group without a map) as a row,
   not in the console. The default is the first character asset whose visual the model is, else the
   first whose clip sets fit its rig: no character has `ualMannequin`, which would start without one.
   The switch is the view's, the graph and sets per model (`sandbox` in `AEK_debugAnimEditor`,
   deviation-only). Picking a clip, or the link (until section 6), turns it off. The preview's
   `showGraphAsync` loads the sets' imports, then attaches; a model at rest with the reason when it
   can't. The bar keeps play, a frame on and the speed (`showGraph`, `onGraphStep`). **The drafts:**
   laid over the sets at the attach (`applyClipSetDrafts`, as the save writes them), and a change
   while it runs written into its playbacks in place, no AnimState restarted. While a graph runs the
   timeline's lanes aren't shown, so what changes then is an undo or a redo; an edit of a lane is
   seen by switching the graph on again. Checked in the browser (`.cache/look/p383p5s1.mts`, WebGPU
   and WebGL2): the three humanoids run `humanoidLocomotion` standing, its Facts written by hand walk
   it, an edit and its undo reach the running clip, the page's registry in `animationShowcase` is the
   same before, during and after, the horse plays its clip; no console error. The seam
   costs a production build 105 B gzip, all in the graph runtime's lazy chunk (`yarn sbp`).
2. **The treadmill:** a stub character whose `state` the editor writes (no physics, no controller
   code), so `CharacterFacts.ts` fills every Fact as in a game: a speed, a direction, a turn rate, a
   run, a crouch, a jump and a landing, from the keyboard or from fields; a flat floor for the feet.
   First check what the step clock reads in the editor's world (`readPresentationStep`): the step
   events are read against it.
   *Built:* **The clock:** `readPresentationStep` returns false in the editor's world (physics' shown
   clock is kept per world by its interpolation system, which runs in the scene's alone), suspended
   or not. So an event is told in the evaluation after its push and the time in a state counts on the
   evaluator's advance: no stamps to fake. **The body:** `_dbg__BodyMotion.ts` (pure) writes the
   dynamic controller's state by its rules, its config the model's character's
   (`_dbg__BodyControls.ts`' `getSandboxBody`; a borrowed character's speeds on a body as tall as the
   model), with its visual's `mount`. It moves the model in the stage with the camera following, not in
   place: the drift, the distance matches and the foot locks read the root's world matrix. The
   turntable is held meanwhile. Added to what's listed above: a drop from a height (a jump alone never
   lands at 6.5 m/s, so no hard landing), whether the body turns to its move (the angled starts and the
   pivots need it), and "Start again". The direction is a stick (the kit's 2D pad), its length the
   share of the speed. Not simulated, since they need a world: slopes, the slide and the tumble; section
   3's Force shows those AnimStates. Keys: W A S D, Q E, Shift, C, J (Space stays the transport's play).
   Checked in the browser (`.cache/look/p383p5s2.mts`, WebGPU): the three humanoids walk, run, stop,
   jump, crouch, turn in place, drop 3 m into the hard landing and strafe, by the keys and the stick; a
   4 m/s jog reversed pivots; switched off, the model is back at the start; no console error. No
   shipping code changed.
3. **The state shown** by the Animation section itself, mounted in a Graph tab on the editor's world,
   with Force, Hold, the actions and the Transition table; it takes a world where it assumes the
   default one. Every Fact no character fills gets a field (`stance`, `aimYaw`, `aimPitch`, `exertion`,
   the hit's), the aim a 2D pad.
   *Built:* **The state:** `buildAnimationSection` takes options (`AnimationSectionOptions`): its
   playback controls left out (the transport and the Skeleton tab are the editor's), a recorder of its
   own per channel, what opens the table. The tab mounts it in a panel of its own
   (`_dbg__AnimationEditorGraphState.ts`), read every 100 ms and built again when the running graph is
   another; the base layer's and the actions' folders start open, the others shut. Its last notifies
   and actions are the sink's (`_dbg__SandboxEvents.ts`), so the page's channels still hear nothing.
   **The Transition table:** its content takes a `getGraph` and follows it (another graph's layers,
   the layer shown kept by its name); the editor has one window of its own (`keepInViews`, closed with
   the view), since a window per entity id would meet the scene's entities. **The Facts:** a Game's
   Facts folder after Body (`_dbg__SandboxFacts.ts` pure, `_dbg__AnimationEditorFactItems.ts`): a field
   per Fact whose name and type aren't `CHARACTER_FACTS`', so it works for an app's graph too; a
   `…Yaw` and a `…Pitch` of one name as a pad, angles in degrees; a `TRIGGER` a button, but an action's,
   which the state's Actions request; saved by graph (`sandbox.facts`, deviation-only), set before the
   graph's first evaluation. The tab's order is now the graph, its sets, Body, Game's Facts, State.
   **Found:** the section and the table threw on a graph attached and not evaluated yet (an instance
   hidden from its start, in the scene's windows too): both show no AnimState then. Checked in the
   browser (`.cache/look/p383p5s3.mts`, WebGPU): `aekashaMannequin` and `mpfbHuman` draw the pistol by
   `stance`, aim by the pad, fire, take a hit, hold a forced tumble and go on after the release; the
   table follows a walk and another graph; no console error. No shipping code changed.
4. **The masks and the blend spaces:** the skeleton coloured by a mask's weights; a blend space's
   points on the 2D pad with its triangles and the weights, dragged (1D: a slider); an additive
   AnimState shown alone over its reference.
   *Built:* **Alone is a small graph of its own** (`_dbg__SandboxSolo.ts`, pure; its state and the
   running instance `_dbg__AnimationEditorSolo.ts`), not a drag in the running graph: the character
   source writes `velocityLeft` and the like at every evaluation, so a pad there would be overwritten.
   It keeps the graph's Facts, Vars, masks and sync groups and one AnimState (a Phrase's loop) with its
   parameters as Facts of its own (`soloX`, `soloY`, `soloWeight`), looping, without transitions,
   matches, drift, modifiers or a body; an additive one's base layer is its reference pose held. An
   additive `turn` is read at an entry, so a changed Fact enters it again. Not saved. **The One
   AnimState folder** (`_dbg__AnimationEditorSoloItems.ts`): the graph's blend spaces and additive
   AnimStates, Play it alone, the pad with the triangles and the points as large as their weights under
   it (`_dbg__BlendSpaceFigure.ts`) or the slider, the weights with their clips' names, and an additive
   one's reference and weight; while the whole graph runs the pad follows its values, off. The pad's
   axes are the data's: `velocityLeft` grows to the right. **The Bone masks folder**
   (`_dbg__AnimationEditorMaskItems.ts`): a mask of the graph's on the skeleton (`_dbg__MaskLines.ts`),
   each bone in its weight's colour in the place of the skeleton's own lines, a legend with the bones
   counted, the weight beside a named joint; without a running graph too. The panel keeps the focus
   over its own rebuild. The turntable turns and the body's keys are free while no body moves. Checked
   in the browser (`.cache/look/p383p5s4.mts`, WebGPU): `aekashaMannequin` and `mpfbHuman` coloured by
   two masks, the locomotion ring live and dragged, the pistol's aim, a hit turned by `hitYaw`, its
   weight at 0, the landing's dip, and the graph again; no console error, nothing told to the page. No
   shipping code changed.
5. **A socket's item:** a test box or an import at a rig's socket (`attachToBone` in the editor's
   world).
   *Built:* the Skeleton tab's **Item at a socket** folder (`_dbg__AnimationEditorSocketItem.ts`), there
   and not in the Graph tab, since a grip is checked against a clip as much as against a graph: the
   item (a test box with its size, or any import of the project that draws something and isn't a
   model), and the socket, kept by name over the models that have it (else the model's first); saved
   (`socketItem`). The preview holds it (`AnimationPreview.showItemAsync`, in the same load queue, the
   view the owner of what it loads), in a group of the mover's that no thumbnail shows, and calls
   `boneSocketSystem` after the evaluation, since its world runs no systems. **`attachToBone`'s own
   `socket` couldn't be used:** it finds a socket in the current scene's data, which lists only that
   scene's rigs, so the editor gives it the socket's bone and offset from the project's rig JSON, as
   the skeleton's drawing does. An item is drawn with its default material (a neutral one, with the
   vertex colours). Off for a model whose rig JSON names no sockets (every model but the three
   humanoids today). The Animation section's Attached row lists it. Checked in the browser
   (`.cache/look/p383p5s5.mts`, WebGPU): the pistol at `weaponR` and the box at `carryFront` on
   `aekashaMannequin` and `mpfbHuman`, within 0.001 mm of the socket over a clip, a walk with the
   pistol stance and a travelling clip; the socket kept on `ualMannequin` and on the next visit; no
   console error. No shipping code changed.
6. The link (V4) brings the instance's graph, clip sets, Facts and AnimStates over.
   *Built:* **What comes over** (`_dbg__InstanceMoment.ts`): the project's graph and clip sets the
   instance runs, found by the definitions themselves (a copy made in code keeps the id but isn't the
   project's), the Facts no character fills, each layer's AnimStates with their weights, phases and
   variants, the visual's turn against its body, the locked feet, and how the body moves. The link
   reads it at the window's update, so a frozen window opens its moment. **Held, then played:** the
   sandbox settles the graph on its own body, writes the moment over it and holds it (no rows run, no
   character fills the Facts; the Graph tab says so), so the view opens on the instance's pose; Space or
   a frame on lets it go on from there, the Body folder's stick, speed, run and crouch set to what the
   game asked of the body. **Not brought over:** a switch's inertialization (its history is poses of the
   other instance; a blend opened mid-switch shows its target), a body's tilt, the floor under the feet
   (the sandbox's is flat), and the instance's own body: the sandbox keeps the model's default
   character's size and speeds. An instance on a graph made in code (the showcase's graph row) opens on
   its clip as before, and an "Its graph" row says why; a clip set made in code is left out with a
   warning. **Found:** the drift's yaw is written into the visual only as it changes, and the locks are
   points in the world, so both are put against the sandbox's own body at the hold; before that a turn
   in place opened facing its body, and a planted foot up to 24 cm off. Checked in the browser
   (`.cache/look/p383p5s6.mts`, WebGPU): `aekashaMannequin` and `mpfbHuman` opened from
   `animationShowcase` in a jog, two strafes (one with the pistol), a turn, the air and a crouch, and the
   graph row's character: every layer where it was, every joint within 0.23 cm (the crouch 1.2 cm: the
   game's foot IK), each plays on; the button itself from the Character state window and from the window
   of a graph made in code; no console error. The only shipping file touched is `FootModifiers.ts`, its
   lock's layout exported (`@internal`).

**As built** (what Phase 6 and p387 build on):

- **The sandbox** (`_dbg__AnimationEditorSandbox.ts`) owns the running graph: `getGraphDef()` (the
  definition, running or not), `setSetup`, `setFacts`, `startAsync`, `getMotion()`, `solo`,
  `setStartMoment`. It attaches whatever definition the project's data holds under the graph's id: an
  edited graph (p387) is a new object to attach, since the compile is cached per definition, and
  `holdInstanceMoment` keeps its place only over the same compiled graph.
- **The state is the Animation section itself** and the Transition table's window one content with a
  `getGraph` (`createAnimGraphTableContent`), so p387's editing goes into those two and shows in the
  entity windows only if it's asked to.
- **The body is a stub by the controller's rules**, its config defaults copies a test compares: a change
  to the dynamic controller's speeds, stop or jump is made in `_dbg__BodyMotion.ts` too.
- **Saved** in `AEK_debugAnimEditor`: `sandbox` (`isOn`, `speed`, `models`, `facts`, `body`) and
  `socketItem`, deviation-only; one AnimState alone, the mask shown and a held moment are per visit.
- **Nothing here told the page's channels or the page's clip metadata** (checked in the browser,
  sections 1 and 4; one early run of section 4's check heard events on the channels that weren't
  traced, perhaps the scene's from before the view opened, and no later run did); the seams in shipping
  code are the registry's (105 B gzip, the graph's lazy chunk) and two exports.
- Checked on WebGPU in every section, on WebGL2 in section 1 only.
- **Left for Phase 6:** the Hub (the Animation page's editor section with the sandbox and the link, the
  debug suite page), the bench's figures before and after (Risks 2), the versions and the changelog.

### Phase 6: Hub and versions — done

The Animation feature page's editor section and the debug suite page; the nested `CLAUDE.md`s (the
animation notes' debugging section, `debug/editors/`; the timeline's Hub pages and kit notes came with
Phase 2); engine minor, toolkit patch (V9); mark done. No example scene: the editor opens on
any scene.

1. **The Hub pages.**
   *Built:* the Animation page's "The animation editor" section (after Debugging: opening it, the
   models and clips, the timeline and its keys, the skeleton and the item at a socket, the crossfade,
   editing a clip set, running a graph, from a running scene), with links to it from the sync groups,
   the humanoid clip sets and the debugging; the debug suite page's Editor views, Keys and Saving
   your edits (the clip sets are the first global changes); one line each on the Viewports, UI kit
   and Input pages, which named the material editor as the only editor view.
2. **The notes and the readme.**
   *Built:* the editor's own notes held (they came with each section; `socketItem` was missing from
   the saved state's list). What changed is the text that knew one editor view: the debug notes'
   key lists, `debug/editors/`' header, the Views section, the root file's map, the readme's Features.
3. **The bench before and after** (Risks 2).
   *Measured* (2026-12-17, `animationBench.ts --counts 100 --paths engine,graph`, the `full` workload,
   WebGPU in Chrome 159 on an AMD RDNA 3 GPU, the debug build; `main` at ca999321 in a worktree of its
   own and this branch, in the order main, branch, branch, main, then with `--notifies` main, branch;
   each figure the median of 6 runs, of 3 with `--notifies`, its range after it):

   | Path, 100 characters |                   | `main`              | this branch         |
   | -------------------- | ----------------- | ------------------- | ------------------- |
   | `engine`             | allocated a frame | 17 B (12-21)        | 16 B (10-24)        |
   |                      | a character       | 10.2 µs (9.7-10.8)  | 10.2 µs (9.8-10.7)  |
   | `graph`              | allocated a frame | 56 B (50-68)        | 57 B (45-71)        |
   |                      | a character       | 14.4 µs (13.2-16.1) | 13.5 µs (13.4-14.0) |
   | `engine --notifies`  | allocated a frame | 57 B (50-71)        | 70 B (62-76)        |
   |                      | a character       | 10.3 µs (10.1-10.9) | 10.3 µs (9.7-10.6)  |
   | `graph --notifies`   | allocated a frame | 48 B (46-56)        | 49 B (44-74)        |
   |                      | a character       | 14.0 µs (13.4-14.1) | 13.7 µs (13.5-15.2) |

   The seams cost nothing measurable: the ranges overlap in every row, and no function of theirs is
   among the sites the sampler names. `engine --notifies` is the one row whose median grew, by 13 B a
   frame over three runs. Its largest site on both sides, `findSceneRig` (12-17 KB over the 300
   frames), isn't a cost a frame: a playback's first notify looks its import's rig up, then keeps the
   bones, and playbacks still tell their first one inside the measured window.
4. **The versions.**
   *Built:* engine 6.50.0, toolkit 3.12.1 (V9), the app unchanged (none of its files changed); the
   changelog entry; `spawnImportedAsset`'s `world` on the Hub's Physics page. The production build
   against `main`'s: the first download 7 B gzip larger, no debug code in it.

As built (Phase 6, 2026-12-17), what p387 builds on:

- The view (`_dbg__AnimationEditor.ts`) is 1,159 lines now, not Phase 4's 850: its header says why it
  isn't split.
- No scene runner shot covers the editor: `openAnimationEditor` (the test bridge's, Phase 1) has no
  caller in `devTools/` yet. Its checks are the unit tests and each section's browser script.

## Risks

1. **The second world.** Code that reaches for the default world inside the spawn or the debug tools
   shows as entities left in the scene. Phase 1's counts check it, and Phase 5's section is the largest
   such piece.
2. **The seams in shipping code** (V8): small, but on the evaluator's path. The bench's allocation
   figures before and after (`animationBench.ts --paths engine,graph`).
3. **The timeline's size.** Two lanes of editing features nobody asked for would double it: build what
   Phases 3 and 4 use.
4. **Phase 5 is as large as 1-3 together.** If it grows, split it into a plan of its own before p387,
   and open the PR after Phase 4.

## Open questions

1. ~~Where the timeline lives.~~ `ui/data/timeline/` (V2).
2. ~~Several models at once.~~ One (V11).
3. ~~How a library with no mesh previews.~~ On the models it fits, else as a skeleton (V12).
4. ~~The generated clip sets.~~ The JSON becomes the source (V9); confirmed with Phase 4's start.

## Follow-ups (not here)

- Two models side by side on one clip (V11).
- An onion skin (ghost poses before and after the playhead).
- The dev file server's JSON writes (`devTools/devFiles/format.ts`: `JSON.stringify(value, null, 2)`
  through Prettier) expand the small objects a file had inlined by hand (`exampleEventsWalker.clipSet.json`'s
  markers): every save source's write does. Formatting from the file's own text would keep them.
- The scene runner's `debugger` configuration opening the animation editor, as it opens the material
  editor (its selector, each drawer tab; the transport paused): with p387, whose tabs it would cover.
- The editor's notes (26 of the animation `CLAUDE.md`'s 160 KB) in a `CLAUDE.md` of their own in
  `features/animation/debug/editor/`, before p387 adds to them.
