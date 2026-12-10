Status: draft | not-implemented
Category: Debugger, Animation
Epic: p380_animation-epic.md
Blocked by: p384_animation-graph.md (its Phase 4: the clip set JSON it saves into; its Phases 5-6: masks, blend spaces, the graph)
Blocks: p387_animation-graph-editing.md (the view it adds the editing to)
Related: `src/_engine/debug/editors/CLAUDE.md` (the material editor: `createViewCamera`, `createEditorDrawer`, the selector, undo), `src/_engine/kernel/render/CLAUDE.md`'s Views (`registerView`, the suspended scene), `src/_engine/ui/CLAUDE.md` (the kit; writing a component), `src/_engine/debug/CLAUDE.md` (save sources, debug keys, the test bridge), `hub/CLAUDE.md` (the component library page)

# The Animation Editor View

An editor view, like the material editor, where an animated model's clips are previewed the way
Mixamo shows them: play, pause, loop, ping-pong, once, reverse, speed, frame step and a scrubbable
timeline, with the skeleton, the markers and the root motion visible. Later phases show the graph's
parts (masks, blend spaces, a facts sandbox); editing the graph is p387, and this view is built so
it slots in.

## Goal

- An "Animation editor" view, reached like the material editor, with its own camera, stage and
  drawer.
- A model selector (every import with a skin or clips, every character asset with animation) and a
  clip list for the selected model's rig.
- The transport and a **timeline**, a new UI kit component.
- The skeleton overlay, a bone tree and picker, root motion in place or travelling.
- Clip metadata edited and saved: loop, speed, root motion mode, sync markers, notifies, tags
  (the clip set's fields, p380 D5).
- After p384: a Bone mask preview, a blend space pad, a facts sandbox driving a whole graph.

## Grounding (2026-12-07)

- **Views** (`kernel/render/Views.ts`, `registerView`, `ViewDef` l.71-110): `id`, `title`, `icon`,
  `scene`, `getCamera`, optional `getCameraRig`, `onEnter` (async; a failure falls back to the
  Runtime view), `onExit`, `mainUpdate(delta)` (every frame), `update(delta)` (only while the view
  plays: F7 and the pause button toggle it), `toggleDrawer`, `debugKeys`. While an editor view is
  active the scene is suspended: no ECS stages, no scene loopers, no physics, `getElapsedTime()`
  stands still. So the view evaluates its preview itself (p382's evaluator; p380 D1).
- **The material editor is the only editor view** (`debug/editors/material/_dbg__MaterialEditor.ts`,
  its registration l.473-509): a thin `debug/MaterialEditor.ts` with the view id and a register
  function, called in `Boot.ts`' `bootDebugToolsAsync` before `restoreSavedView`; `createViewCamera`
  (`_dbg__ViewCamera.ts`, poses per subject with `setPoseKey`); `createEditorDrawer`
  (`_dbg__EditorDrawer.ts`, tabs as `DebuggerTabDef`s); a card selector at the bottom with a "New"
  card (`_dbg__MaterialEditorSelector.ts`); undo through `recordOrCoalesceUndoRedoAction`, its
  entries in the view's own bucket (`__view:<id>`); a save source registered with the view, so its
  records save without the view being opened (`_dbg__MaterialSave.ts`).
- **The UI kit has no timeline, playhead or keyframe track** and no node graph. Nearby: the slider
  and range slider (`forms/Slider.ts`, `forms/RangeSlider.ts`, ticks, `SliderTrack.ts`), the 2D pad,
  the curve editor (`forms/curve/`), the chart and time series (`data/graphs/`), the tree and the
  button group's toolbar mode (the transport). A new component follows `ui/CLAUDE.md`'s Writing a
  component: on `aekasha/ui`, demos on the component library page, `COMPONENT_USES`, tests,
  `yarn verify:ui`.
- **Icons:** `playFill`, `pause`, `stop`, `infinity`, `arrowClockwise`, `arrowCounterClockwise`,
  `cameraReels` exist (`ui/core/icons/SvgIcon.ts`' `BUILT_IN_ICONS`); skip and step, repeat once
  and ping-pong don't.
- **Debug keys:** a view's own list through `ViewDef.debugKeys`. Ctrl + 1…9 is the browser's tab
  switch in a windowed Chromium (the "Start editor view" prompt's note in
  `docs/templates/todo-plan-prompts.txt`): avoid those chords.

## Decisions

- **V1. The view evaluates its own preview** with p382's evaluator from `mainUpdate` (its clock the
  view's, paused with the view's play flag): the same code as in a scene, so what plays here plays
  there.
- **V2. The timeline is a general UI kit component** (`createTimeline`): a ruler (seconds or frames),
  a playhead to drag, a loop range, marker lanes (points and spans, each lane coloured and labelled,
  draggable when editable), keyboard operable (the APG slider pattern for the playhead), on any time
  range. Useful later for the sequencer (p426) and particles.
- **V3. Edits are data edits** to a clip set's or rig's JSON through the dev file server, with undo
  and a save source, as the material editor's. Nothing is written into a GLB.
- **V4. A live link from the game, one way:** "Open in animation editor" in the entity windows of
  an animated instance (the Character state window, the animated instance window: p384's Animation
  section) opens the view on that instance's model, its current clips and its Facts as the
  sandbox's start. The scene is suspended meanwhile, so the view shows a copy, never the live one.
  The button comes through p384's entity window section registry (`registerEntityWindowSection` on
  `aekasha/debug`, `src/_engine/debug/CLAUDE.md`'s Entity window sections): a section of its own
  registered by the editor's debug module, `appliesTo` the entity's `ANIMATION`, its order right
  after the Animation section's (10), so neither the Animation section nor the windows change. A
  registry section is a folder of its own; if the button belongs inside the Animation section's
  Playback folder instead, that section grows an extension point then.

## Phases

### Phase 1: The view, the stage, the selector

The thin `debug/AnimationEditor.ts` and its `_dbg__` module (`debug/editors/animation/`), registered
in `Boot.ts` beside the material editor; the stage (a ground grid, a light rig, the environment, a
turntable), `createViewCamera` with a pose per model; the model selector (cards with a thumbnail
from `takeSnapshotAsync`); the clip list. The view's icon (a running figure: `personArmsUp` or a new
one) and its debug keys.

### Phase 2: The timeline component

`ui/data/Timeline.ts` (or `ui/components/`, decided with the kit's folders): V2; its demos (a clip,
a loop range, three marker lanes, read-only and editable), tests, `verify:ui` both themes and
densities.

### Phase 3: The transport and the views of the pose

1. The transport (a toolbar button group): play and pause, loop, ping-pong, once, reverse, speed
   (0.1-2×), step a frame back and forward, to start and end; the timeline's playhead scrubs; keys
   for each (Space, the arrows, Home, End; no Ctrl + digit).
2. The skeleton overlay, joint labels on hover, the bone tree (the kit's tree), picking a bone in
   the stage or the tree (it highlights and shows its local and model transform).
3. Root motion: in place or travelling (the camera follows), the root curve drawn on the ground, the
   speed and turn curves in a chart under the timeline.
4. Two clips at once: a crossfade preview with its duration, so a transition can be judged.

### Phase 4: Clip metadata, saving, undo (after p384's Phase 4)

The clip's fields (p380 D5): loop, speed, root motion mode, tags; sync markers and notifies on the
timeline's lanes (add, drag, rename, delete); an "auto markers" action placing foot-down markers
from the feet's height (by role, p381's R3). Undo per edit, a save source writing the clip set's
JSON, the test bridge's `openAnimationEditor`.

### Phase 5: The graph's parts (after p384)

1. Bone mask preview: the bones coloured by a mask's weight.
2. A blend space pad (the kit's 2D pad) moving through a 1D or 2D blend space, the samples' weights
   shown.
3. The **facts sandbox**: a graph on the model, its Facts set by hand or by a "treadmill" (an intent
   from the keyboard driving a simulated speed, direction and turn rate, no physics), the layers'
   AnimStates, transitions and weights shown as in the Character state window (p384's section).

### Phase 6: Hub and versions

The Animation feature page's editor section and the debug suite page; the timeline on the component
library page; engine minor; mark done.

## Open questions

1. Whether the timeline lives in `data/` (a display with editing) or `forms/` (a value editor).
2. Whether the view shows several models at once (comparing the mannequin and the MPFB2 human on
   one clip), or one at a time.
3. How a clip library with no mesh previews: on the rig's default character (the rig JSON names
   one), or as a skeleton only.
