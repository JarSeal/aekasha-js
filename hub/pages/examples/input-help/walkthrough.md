## The maps

The walker's moves are an input map JSON next to the scene, its id the file's name:

<<< src/app/examples/inputHelp/exampleInputHelpWalk.inputMap.json

- `name` and `description` head its actions on the help page. Each action has a `name`, and
  may have a `description` and an `icon`: a registered icon's name, which the scene registers
  from the kit's built-ins (a production build registers only the icons the app registers).
- Two `groups`, Movement and Tricks, become two sections of the page, in `orderNr` order. Their
  ids carry the scene's (`exampleInputHelp:`), since the groups of every map in the data are
  merged by id.
- `recenter` (R) is `listed: false`: the map has it and it works, but no help view lists it.
- The bindings are checked against each action's type by the gather: a `keys` binding on `move`
  (an `AXIS_2D`) fails it, with the file and the field.

The menu's map has one action, in a context of its own (`MENU`), so the scene can turn the
walker's keys off and keep the menu's:

<<< src/app/examples/inputHelp/exampleInputHelpMenu.inputMap.json

The scene JSON names both, `"inputMaps": ["exampleInputHelpWalk", "exampleInputHelpMenu"]`: the
scene's load creates them before the scene file runs, active in this scene only, and its exit
deletes them. The scene file gets each with
[`getActionMap`](api:getActionMap)`('exampleInputHelpWalk')`{ts}, typed by its actions from the
gathered data (`read('mvoe')` doesn't compile on it), and hands it on as an
[`ActionMap`](api:ActionMap).

## The walker

<<< src/app/examples/inputHelp/exampleInputHelp.ts#input-help-walk

- There's no physics body: a scene looper ([`createSceneMainLooper`](api:createSceneMainLooper))
  reads the latest sample of `move` and `run` every frame and moves the walker's entity by the
  frame's delta. A simulation would read them in an
  `APP_PHYSICS_STEP` system instead ([reading actions](hub:features/input#reading-actions)).
- The hop and the spin start at the press (`onPressed`): animations, not simulation input. A
  second press during one is ignored.
- The scene id on the looper removes it when the scene exits, as the maps go with it.

## The help page

<<< src/app/examples/inputHelp/exampleInputHelp.ts#input-help-page

- [`getInputHelp`](api:getInputHelp)`('exampleInputHelp')`{ts} reads the scene's two maps from
  the data: their listed actions with their names, icons and default bindings, and the groups they
  use. [`createInputHelpPage`](api:createInputHelpPage) draws them as a
  [controls page](hub:features/ui-kit/game#controls-pages): Movement and Tricks, the walker's
  groups, then a Menu section for the menu map's action, which is in no group.
- `getMap` hands the page the live maps, so each row shows the bindings the map has now, and a
  capture rebinds it through the map's `setBindings`. Without `getMap` the page would show the
  JSONs' bindings, read-only.
- A key another action has asks to swap it. By default the page looks among the actions of the
  same context; here the menu's map is on during play too, so `conflictGroup: () => 'all'` makes
  C a key the walker can't also take.
- `onRebind` saves the rebound action's map (below) and has the prompts read their bindings
  again.
- A gamepad's press during a capture reaches the action maps too, so `onCaptureChange` turns the
  menu's context off while a slot waits: a START bound to a slot doesn't also close the page.
- The page is in a dialog. The walker's keys (`GAMEPLAY`) are off while it's open, the menu's C
  stays on to close it, and Escape or its close button close it too. `removeOnSceneChange` takes
  it away on a scene load without calling `onClose`, so the scene's exit hook turns both contexts
  back on.

## Saving the rebinds

<<< src/app/examples/inputHelp/exampleInputHelp.ts#input-help-overrides

- [`getBindingOverrides`](api:getBindingOverrides) gives a map's actions whose bindings differ
  from the ones it was created with, each with its whole list: after Jump is rebound to F, the
  walker's entry is `{ "jump": [{ "device": "KEYBOARD", "keys": ["f"] }, …] }` and nothing else.
  Reset to defaults leaves it `{}`.
- The scene saves every map's under one key, by the map's id.
- The load makes the maps anew on every visit, with the JSONs' bindings, so the scene applies the
  saved ones first thing ([`applyBindingOverrides`](api:applyBindingOverrides)). It checks what
  it reads: an action an update removed is skipped, with a warning in the debug env.
- An action the player didn't rebind isn't in the saved data, so a new default in the JSON reaches
  them on their next visit.
- The browser's storage can throw (a private window, blocked site data), so every read and write
  is in a `try`: a rebind then still applies for this visit.

## The prompts

The panel at the top shows a [prompt](hub:features/ui-kit/game#input-prompts) per action, made
from `map.getBindings(actionId)` at the scene's start. The help page's `onRebind` calls the
prompts' update, which hands each prompt its action's bindings again (`setBindings`), so Jump's
prompt reads F right after the rebind. The panel is dark whatever the system's theme, so it sets
the kit's dark theme (`data-aek-theme="dark"`) on its row.

The scene's `scene` function registers the three icons, finds the two maps and applies the saved
rebinds, then makes the yard, the walker, the prompts and the menu key, and adds the exit hook.

Back to the [examples](hub:examples).
