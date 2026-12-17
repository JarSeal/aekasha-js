Status: draft | not-implemented (to refine: p383 and p384 are in)
Category: Debugger, Animation
Epic: p380_animation-epic.md
Related: _DONE_p383_animation-editor-view.md (the view; its Phase 5 and 6 As built lists), _DONE_p384_animation-graph.md (the data it edits), `src/_engine/debug/CLAUDE.md` (create forms, save sources, undo), `src/_engine/ui/CLAUDE.md` (writing a component: the node graph), `src/_engine/debug/editors/CLAUDE.md` (the material editor's edit and undo model)

# Animation Graph Editing

Creating, deleting and editing the animation data in the animation editor (p383): rigs and their
masks, clip sets, and graphs: Facts, Vars, Body layers, AnimStates, Transition tables. The data is
JSON from p384, so editing is the material editor's model: edits through the dev file server, undo,
a save source.

## Goal

- Create forms for `*.rig.json`, `*.clipSet.json` and `*.animGraph.json` (`registerCreateForm`), so
  the Create dialog and the editor's "New" cards make them.
- **Tables first:** a graph's Facts, Vars and layers in property grids, each machine's Transition
  table as an editable table (rows added, removed, reordered by priority, their conditions checked
  as typed), AnimStates in a list, masks as per-bone weights on the bone tree. This edits everything
  without a new component.
- **Then a node graph** (a new UI kit component, `createNodeGraph`): AnimStates as nodes, transitions
  as edges, the any-state rows apart; editing through it writes the same table rows. The live
  highlight of the current state and the firing row.
- Edits apply live in the editor's sandbox (p383 Phase 5); undo per edit; the save source writes the
  JSON.

## Phases (an outline)

Before Phase 1, p383's two follow-ups that pay off here: the editor's notes moved into
`features/animation/debug/editor/CLAUDE.md` (a nested file of its own), and the editor in the scene
runner's `debugger` configuration (`openAnimationEditor`, each drawer tab shot), so this plan's
changes to it are checked.

1. The create forms and their `createForms.test.ts` examples; `SCENE_ID_LISTS` only if a scene lists
   one of the types.
2. Rig and mask editing on the bone tree; clip set editing (slots, clips, variants).
3. Graph editing in tables and grids; the conditions' validation and autocompletion of Fact names.
4. The node graph component (demos, keyboard operation, `verify:ui`) and the machine view on it.
5. Hub (the editor section, the component library) and versions.

## Open questions

1. Whether the node graph lays itself out (a layered layout from the table) or keeps hand-placed
   positions in the JSON's `__saveData`.
2. Whether conditions are edited as text with validation or as structured pickers (p384's open
   question 1).
