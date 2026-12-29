## Two debug modes

Both work in development and test builds only (`yarn dev`, `yarn build:test`), never in a
production build:

- `?isDebug=true`: every tool.
- `?isProdTest=true`: the app as it runs in production, plus a few tools: play and stop (`F5`),
  the loop switches (`Shift+F7`, `F7`), and the profiler (`F8`) when you enable it there. The
  camera and light values you saved from their edit windows in the debug env apply here too.

Next to either, `?startScene=<scene id>` picks the first scene.

## The drawer

`h` opens the drawer. Its tabs cover the engine: stats, the main loop, the sky box, the debug
tools, physics, the renderer, assets, PostFX, ray casting, lights, cameras, characters, the ECS,
[events](hub:features/events#debugging), the spatial index, levels of detail, [world streaming](hub:features/streaming) and
[mesh merging](hub:features/mesh-merging#debugging). A feature's tab is there when the app lists
the feature. The drawer remembers its tab, its width and each tab's
settings in localStorage.

The debugger is built from the [UI kit](hub:features/ui-kit) in its compact density, and is dark
by default. `AppConfig.debugDrawer.theme` in `src/CONFIG.ts` sets `'light'`, or `'app'` to follow
your app's theme (its kit root's, else the system's); the Debug tools tab's "Debugger theme"
changes it for your browser. Its keys are its own: a key pressed on a debugger control never
reaches your app's action maps or key bindings.

From the drawer, an entity opens in an edit window: lights, cameras, ECS worlds, PostFX passes,
physics entities, assets, characters, merge groups and their members. Several can be open at
once, and they're kept over reloads and scene changes (but for a streaming cell's and a merge
group's or member's, which close with their scene).

A camera's or light's edits are saved in localStorage per scene and applied when it's created
again, over its scene JSON's or code's values. Its window says where its values come from: its
origin (the scene's JSON or code), whether its edits are saved at all (only with an app ID: give
one to an entity you create in code) and which saved values override it now. "Clear local
storage" goes back to the JSON's or code's values on the next load.

## Write your own tab

Your scenes and features add tabs to the drawer, and figures, undo and file writes to the rest of
the suite, all through `aekasha/debug`. The [debug tab example](hub:examples/debug-tab) does each
of them in one scene.

### Load it only in debug builds

Put your debug code in a module whose name starts with `_dbg__`, and load it only in the debug
env. A production build then never loads the module, so none of your tab's code ships:

```ts
import { IS_DEBUG_ENV } from 'aekasha';

if (IS_DEBUG_ENV) {
  const { createMyTab } = await import('./_dbg__myTab');
  createMyTab();
}
```

The `import()` has to sit inside the `if`: one outside it ships the module's chunk.
[`loadDebugModuleAsync`](api:loadDebugModuleAsync) does the same, and can also load the module in
prod test mode (`?isProdTest=true`), for a tool that should show there too. It logs a failed
load.

### A tab

[`createDebuggerTab`](api:createDebuggerTab) takes the whole tab as one object: its menu button
(`id`, `title`, `icon`), its place (`orderNr`) and a `content` function that returns its
sections. A section is a pane of controls (`{ pane: true, content: [...] }`), a list, or any CMP
from the [UI kit](hub:features/ui-kit).

A pane is a [property grid](hub:features/ui-kit/forms#property-grids) described as data. Its
items are the UI kit's [property grid items](hub:features/ui-kit/forms/binding#panels-as-data):
bindings (a field bound to a property), folders, buttons, separators and a `custom` item for
anything else.

```ts
createDebuggerTab({
  id: 'enemies',
  title: 'Enemies',
  icon: 'personArmsUp',
  state: enemySettings,
  content: () => [
    {
      pane: true,
      content: [
        { key: 'speed', label: 'Speed', min: 0, max: 10, step: 0.1 },
        { key: 'tint', label: 'Tint', kind: 'color' },
        {
          type: 'folder',
          title: 'Spawning',
          content: [
            { key: 'spawnOn', label: 'Spawn' },
            { type: 'button', title: 'Spawn one now', onClick: spawnEnemy },
          ],
        },
      ],
    },
  ],
});
```

- A binding takes the kit field's props: `min`, `max`, `step`, `options`, `readonly`, `format`,
  `interval`, `kind`, … ([`DebuggerPaneBindingProps`](api:DebuggerPaneBindingProps)). One the kit
  doesn't take is a type error, and at run time the tab's error line names it.
- Without `kind`, the field is inferred from the value: a number with `min` and `max` is a
  slider, a boolean a checkbox, a `THREE.Euler` a rotation field in degrees. A 24-bit colour
  number says `kind: 'color'`.
- `readonly: true` makes a monitor, read every `interval` ms (default 200) while the tab shows.
  In a pane `interval: 0` reads it only when the tab refreshes (the kit's `'refresh'`).
- A binding without a `label` is named by its key.
- `hidden` and `disabled` can be functions, read again on every refresh.
- `onCreate(field)` gets the field's handle, and a `custom` item's `build(container)` a CMP across
  both columns; the function `build` returns runs on every refresh.

Creating a tab with an id that's already taken replaces the tab. You can create a tab at any
time: one created before the drawer has loaded (in a feature's `install`) is added when it loads.

### State and persistence

A tab's bindings bind to its `state` object by default: your module's own settings, so a control
changes what your code reads. A binding's `key` can be a path one level into it
(`'helpers.showGrid'`). One with a `target` binds to another object instead (a read-only figure,
say), which is never saved.

- `persistKeys` are saved under `lsKey` in localStorage after each finished change, and loaded
  back into `state` when the tab is created, so your code can read them right after. No other key
  is ever saved.
- `lsKey` also gives the heading a button that clears the saved values; `onClearLS` then puts
  your state back to its defaults.
- Folder open states and the label column's width are saved under `uiLsKey` (by default
  `lsKey` + `UI`).
- A binding's `onChange` runs on user input only, never when a saved value is loaded or the tab
  refreshes. It runs on each step of a drag with `e.last` false, then once with `e.last` true
  and `e.prev` the value before the drag.
- A value you change from code (an undo, a reset) isn't saved by itself:
  [`persistDebuggerTabValue`](api:persistDebuggerTabValue) saves one key.

### Refresh

- `refreshIntervalMs` refreshes the tab while it's visible. A closed drawer, another tab or an
  editor view stops it.
- `onRefresh` runs before every build and refresh: copy live values into the objects your
  bindings show.
- [`updateDebuggerTab`](api:updateDebuggerTab) refreshes a tab from code, and
  `{ rebuild: true }` builds its content again (when its structure changed). It does nothing
  while the tab isn't visible ([`isDebuggerTabOpen`](api:isDebuggerTabOpen)): a hidden tab is
  built fresh from `content` the next time it shows.
- `onOpen` runs each time the tab's content is built into the drawer, and the function it
  returns when that content goes (another tab, a rebuild): start and stop what only the built tab
  needs there. Closing the drawer only pauses the refreshes.

The open tab is built again on every scene change, so a tab that lists the scene's objects
always shows the current scene's. With `keepOnSceneChange: true` it stays as it is (its scroll,
open folders and focus) and refreshes instead, after `onSceneChange`: for a tab that reads the
scene through functions. A `content` or `onRefresh` that throws is logged and shows an error line
in the tab; the drawer and the scene load go on.

### Kit components in a tab

A section can be any CMP, so a tab can hold the UI kit's own pieces: a folder of fields, a
[segmented control](hub:features/ui-kit/forms#radio-groups-and-segmented-controls), a
[table](hub:features/ui-kit/data#tables). `content` gets the tab's refresh scheduler,
`ctx.scheduler`: give it to your fields (and lists and tables), and they refresh with the tab's
panes, on `refreshIntervalMs` and `updateDebuggerTab`, and stop while the tab isn't visible.

```ts
content: (ctx) => [
  { pane: true, content: [{ key: 'speed', label: 'Speed', min: 0, max: 10 }] },
  createFolder({
    title: 'Wave',
    scheduler: ctx.scheduler,
    children: [
      createSlider({ target: wave, key: 'size', label: 'Size', min: 1, max: 50, step: 1 }),
      createMonitor({ get: getAliveCount, label: 'Alive', interval: 'refresh' }),
    ],
  }).cmp,
],
```

A kit field isn't one of the tab's bindings, so `persistKeys` doesn't save it: save its key with
[`persistDebuggerTabValue`](api:persistDebuggerTabValue) when `e.last` is true. The
[debug tab example](hub:examples/debug-tab#kit-components-in-the-tab) does it.

### Lists

[`debuggerListCMP`](api:debuggerListCMP) is the list of the engine's own tabs, as a section: rows
with an icon, a badge, a suffix and a description, a selected row, icon toggles on the right and
a click handler (usually to open an edit window). Give `data` a function and the list reads it
again on every refresh, rendering only when the rows changed.

```ts
debuggerListCMP({
  heading: 'Enemies',
  emptyText: 'No enemies',
  data: () => enemies.map((e) => ({ itemId: e.id, title: e.name, suffix: `${e.hp} hp` })),
  perItemConfig: { onClick: (itemId) => openEnemyWindow(itemId) },
});
```

### Scene tabs

A tab with a `sceneId` belongs to that scene: it's removed when the scene exits, so the scene
creates it again in its code on every visit. The drawer stays on a scene tab across a reload,
once the scene has created it.

[`openDebuggerTab`](api:openDebuggerTab) opens the drawer on a tab, and
[`removeDebuggerTab`](api:removeDebuggerTab) removes one.

### Toasts

[`addDebugToast`](api:addDebugToast) shows a short message in the debug toaster, bottom left:
"Level saved", "Spawned 100 enemies". It does nothing before the toaster exists (until the
app's `start` has run) and outside the debug env.

## Icons

A drawer tab, an editor view and a draggable window take an `icon` by name, from a registry
(`aekasha/ui`). The debug env and prod test mode register every built-in icon; a production build
registers none, so its bundle has no SVG it doesn't show.

```ts
import { gearIcon, registerIcon } from 'aekasha/ui';
import shieldSvg from './icons/shield.svg?raw';

registerIcon('shield', shieldSvg); // Your own, in every build
registerIcon('gear', gearIcon); // A built-in your production UI shows
```

- An unregistered name renders `??` and warns once. Register your own icons, and the built-ins
  your app shows in production (each is exported as `<name>Icon`), before the UI that shows them.
- Registering a name again replaces its SVG, so you can restyle a built-in.
- [`getSvgIcon`](api:getSvgIcon) renders a registered icon as HTML, for your own HUD.

## Keys

Each view has its own list of debug keys, and only the active view's keys run. The Runtime
view's:

| Key               | Does                                                                        |
| ----------------- | --------------------------------------------------------------------------- |
| `h`               | Opens and closes the drawer.                                                |
| `i`               | The key shortcuts dialog on this view's tab; again: the next tab, App last. |
| `o` / `p`         | Opens the camera list / the scene list.                                     |
| `F1`              | Switches to the debug fly camera and back.                                  |
| `F5`              | Plays the scene in production test mode.                                    |
| `Shift+F7` / `F7` | Stops and starts the main loop / pauses the app.                            |
| `F8`              | Opens the profiler.                                                         |
| `F9` / `F10`      | Shows the environment ball / the axes gizmo.                                |
| `§`               | Lets clicks through the on-screen tools to the scene, and back.             |
| `Ctrl/⌘ + Z`      | Undo (with `Shift`: redo).                                                  |
| `Ctrl/⌘ + S`      | Save scene (with `Shift`: Save specific data…).                             |
| `Ctrl/⌘ + Enter`  | Opens the [snapshot window](#snapshots); while it's open, takes a snapshot. |

The editor views' lists (the material editor's, the animation editor's) have the same keys but
`F1`, `F5`, `o` and `p` (they have no debug camera, play button, or camera and scene lists), and
their `h` and `F7` open the view's own drawer and pause the view itself. Production test mode has a list of its own: `F5` stops it, `Shift+F7` and
`F7` the loops, and `F8` opens the profiler when it's enabled there; each gives way to an app
binding of the same key.

The keys are [action maps](hub:features/input#debug-keys) in the `DEBUG` context, so they work
while the app is paused. While you type in a text field, the engine's keys do nothing but the
saves.

### The key shortcuts dialog

`i`, or the Debug tools tab's "Key shortcuts" button, opens the dialog on the active view's tab.
`i` again moves to the next tab, App after the views, then round to the first; it continues from
a tab you chose with the mouse or the arrows. Escape closes it.

- A view's tab (Runtime, Material editor, then each editor view with keys) lists its keys by
  group, with what `src/CONFIG.ts` or app code changed about each (rebound, unbound, disabled) and
  the keys `CONFIG.ts` adds. Hints list what isn't a key binding: the camera's drags and wheel,
  the axes gizmo's clicks, the ray tester's pick, the animation editor's
  [transport keys](hub:features/animation#the-timeline). The Runtime tab has the production test mode
  keys as a group of their own.
- The App tab (current scene) lists the scene's key bindings and action maps' actions by their
  [groups](hub:features/input#groups); what isn't grouped stays under its map, as before groups.

### Change the keys

`AppConfig.debugKeyBindings` in `src/CONFIG.ts` changes the lists: `runtimeView`,
`materialEditorView`, `prodTest`, and `views` for any view by its id. A list's `keys` change a
default key by its id (only the fields given), `enabled: false` removes one, and a new id adds a
key, which needs `chord` and `fn`. The ids are in
[`DefaultDebugKeyBindings.ts`](repo:src/_engine/debug/DefaultDebugKeyBindings.ts).

```ts
// src/CONFIG.ts
const config: AppConfig = {
  debugKeyBindings: {
    runtimeView: {
      keys: [
        { id: 'sc-toggle-debug-drawer', chord: { key: 'j' } }, // The drawer on j, not h
        { id: 'sc-open-camera-selector', enabled: false }, // No camera list key
        {
          id: 'my-reload',
          type: 'KEY_DOWN',
          chord: { key: 'r', alt: true },
          name: 'Reload the page',
          groupId: 'my-tools',
          fn: () => location.reload(),
        },
      ],
      groups: [{ id: 'my-tools', title: 'My tools', orderNr: 60 }],
    },
    materialEditorView: { keys: [{ id: 'sc-toggle-profiler', enabled: false }] },
    prodTest: { keys: [{ id: 'sc-prod-test-stop', chord: { key: 'F5', shift: true } }] },
  },
};
```

- `replaceDefaults: true` drops a list's default keys: only the keys you give exist, and one with
  a default's id brings that key back with your changes. The list's groups and hints stay.
- A list's `groups` change a default group by its id (`aek:debugger`, `aek:camera`,
  `aek:loopsAndModes`, `aek:viewport`, `aek:prodTest`, `aek:pointer`) or add one, which needs a
  `title`. A key's `groupId` moves it to another group.
- `CONFIG.ts` loads in Node too (the asset pipeline reads it), so it imports types only: a new
  key's `fn` there can use only what the page itself has (`location`, the DOM). A key that calls
  your app's code is a key binding the app creates itself, in the debug env.
- The ids of keys that went still work, with a warning in debug mode:
  `sc-open-engine-key-shortcuts` changes `sc-open-key-shortcuts` (`i`), and
  `sc-open-app-key-shortcuts` (`u`) is skipped: `i` cycles to the App tab.
- `debugKeys`, the older single list, still works, deprecated until engine 7.0.0: its changes
  apply to every view's list that has the id, and its new keys run in every view.
  `debugKeyBindings` applies after it.
- A gameplay binding on a Runtime view key's chord logs a warning in debug mode.

### Keys for an editor view

An editor view of your own ([`registerView`](api:registerView)) brings its keys in its
`ViewDef.debugKeys`: keys, groups and hints, so the list alone makes its tab in the dialog. A view
without one has no debug keys, and `debugKeyBindings.views[<its id>]` changes its list like the
engine's.

```ts
import type { DebugKeyListEntry } from 'aekasha/debug';

const debugKeys: DebugKeyListEntry[] = [
  { type: 'GROUP', id: 'brush', title: 'Brush', orderNr: 10 },
  {
    id: 'brush-grow',
    groupId: 'brush',
    type: 'KEY_DOWN',
    chord: { key: ']' },
    name: 'Grow the brush',
    fn: () => growBrush(),
  },
  { type: 'HINT', id: 'paint', groupId: 'brush', input: { text: 'Left drag' }, name: 'Paint' },
];
```

A group with `hidden: true` keeps its keys working but out of the dialog.

## Stats panels

In the debug env, panels in the bottom-left corner show the frame's figures as they change: each
its figure (written four times a second), a graph of the last three seconds, and the graph's
lowest and highest sample under the figure. They measure what the profiler's Overview rows do,
by the same definitions, and a panel's tooltip says what its figure spans:

| Panel | Shows                                                                                                                  |
| ----- | ---------------------------------------------------------------------------------------------------------------------- |
| TFPS  | Theoretical frames per second: 1000 over the main loop's mean CPU time of the last 60 frames, what the CPU would allow |
| FPS   | Rendered frames per second, over the last second; with Hz on, the display's refresh rate in its small text             |
| CPU   | The main loop's CPU time per frame, the render's submission included                                                   |
| PHY   | The physics step time of the last frame that stepped, its sub-steps summed                                             |
| GPU   | The GPU time per frame over the last second, every render pass summed                                                  |
| CPT   | The GPU time per frame of the compute dispatches, over the last second                                                 |

- A graph takes a sample 30 times a second, each the worst frame since the last, so a short hitch
  still shows. The lowest and highest are the graph's, so a load's hitch stays in them until it
  scrolls out.
- GPU and CPT need timestamp queries: WebGPU's `timestamp-query` feature, or WebGL 2's
  `EXT_disjoint_timer_query_webgl2`. Without them their toggles are disabled. On WebGL fewer
  frames get a figure (three's queries are lost while a read is pending), each still a whole
  frame's.
- The Statistics tab picks the panels (TFPS, FPS and CPU by default) and the Hz line, and lays
  them out in a column or, with Horizontal, a row. Each change applies at once and is saved. PHY
  applies after a reload, since physics sets up its step stats at boot
  (`AppConfig.physics.stepStatsEnabled` is its default). "Enable measuring" off removes the
  panels.
- The panels measure only what they show: the GPU timer runs only while something reads it (a
  GPU or CPT panel, the profiler's GPU row).
- The panels are a button that opens the profiler: click them, or Tab to them and press Enter.
  The profiler's Settings ("Open from stats panels") turn that off.

## Profiler and GPU memory

`F8` (or the speedometer at the top of the screen, or the stats panels) opens the profiler
window:

- **Overview**: frame, GPU, physics and memory figures, and your own. A figure that can't be
  measured reads "n/a" with its reason, and a warning says why in words.
- **Objects**: what's in view and in total, by kind and by owner, with a bar of the share in view
  (objects, triangles or vertices), the ECS worlds and their component types, the heaviest
  objects (each opening its entity's edit window), and three counts over time.
- **GPU memory**: memory by category and by owner (each scene's assets), draw calls, a budget,
  and snapshots whose difference names what a scene visit left behind. Its tables sort by a
  column header.
- **Settings**: the update rate, which Overview rows show and in what order, and whether the
  profiler also loads in `?isProdTest=true`.

The tabs are the [UI kit's](hub:features/ui-kit/data) tables, bars, lists and sparklines, and a
refresh writes only the figures that changed: a sort you picked, the focus and the scroll stay
while the figures update. The built-in tabs stay open across a scene change (the Objects tab's
history starts again).

GPU times are read from three's timestamp queries by one timer that the stats panels, the
profiler, the PostFX profiler and the bake stats (the sky box's and every texture bake's) share,
on WebGPU and WebGL 2, so they read the same frames.

[`onGpuFrameTime`](api:onGpuFrameTime) gives your own debug tool the same figure, frame by frame,
for a measurement: the GPU ms of every render pass of a frame, a few frames late. It times only
while it's listened to, so call the remover when the measurement ends. It never calls a listener
outside the debug env or without timer queries (WebGPU needs `timestamp-query`): give a
measurement a timeout. The terrain gallery's "Measure block" averages 120 frames after 30 with it.

```ts
const samples: number[] = [];
const stop = onGpuFrameTime((gpuMs) => {
  samples.push(gpuMs);
  if (samples.length < 120) return;
  stop();
  console.log(`GPU ms: ${(samples.reduce((a, b) => a + b, 0) / samples.length).toFixed(2)}`);
});
```

On WebGL 2 about two frames in three get a figure, and on WebGPU a frame is its passes' durations
summed, which overestimates a frame of dependent passes on a tile-based GPU: compare
configurations of one scene on one machine, not backends.

A closed profiler measures nothing. It loads in the debug env, and in prod test mode when its
Settings say so: gate code that only feeds the profiler on
[`isProfilerLoadedInThisMode`](api:isProfilerLoadedInThisMode), not on `IS_DEBUG_ENV`. The
registrations below are no-ops where it doesn't load, and work at any time where it does, also
before it has loaded.

### Your own figures

[`registerStatsSource`](api:registerStatsSource) adds a row to the Overview, under "App", after
the engine's. The Settings tab hides and moves it like the others.

```ts
const removeEnemiesSource = registerStatsSource({
  id: 'game.enemies',
  label: 'Enemies',
  read: () => enemyCount,
  format: (count) => `${count} alive`,
});
```

- `read` is called only at the profiler's update rate, and only while a view shows the source.
  Null reads "measuring…".
- Without `format`, a number shows with two decimals and a string as it is.
- A figure that costs something to measure turns it on in `acquire` and off in `release`: they run
  when the first view needs the source and when the last one is done.
- `availability` returns true, or why the figure is n/a right now ("WebGPU only"). The row shows
  the reason, and the source isn't acquired meanwhile.
- The function `registerStatsSource` returns removes the source: remove a scene's source on its
  exit.

### Your own profiler tabs

[`createProfilerTab`](api:createProfilerTab) adds a tab to the profiler window. It takes the same
definition as `createDebuggerTab` (without `sceneId`), so a tab moves between the drawer and the
profiler by changing the call: it's built again on a scene change too, unless it has
`keepOnSceneChange`. [`removeProfilerTab`](api:removeProfilerTab) removes it,
[`openProfilerTab`](api:openProfilerTab) opens the window on a tab (the GPU memory tab is
[`GPU_MEMORY_TAB_ID`](api:GPU_MEMORY_TAB_ID)), and
[`updateProfilerTab`](api:updateProfilerTab) refreshes one.

### GPU memory sources

The GPU memory tab sums each scene's registered assets. A GPU resource that isn't a registered
asset (a render target, an instance buffer) counts as "untracked" until you name it with
[`registerGPUMemorySource`](api:registerGPUMemorySource):

```ts
registerGPUMemorySource({
  id: 'game.minimap',
  label: 'Minimap',
  getResources: () => [minimapTarget],
  owner: () => getCurrentSceneId(),
});
```

`getResources` returns the three objects themselves, never a byte estimate: the tab reads their
bytes from three's own bookkeeping.

### Debug helpers

Debug code that adds gizmos, wireframes or lines to the root scene marks them with
[`markDebugHelper`](api:markDebugHelper). The profiler's census then counts them in a row of
their own instead of the scene's figures, snapshots (the Hub images among them) leave them out,
and the fog doesn't reach them: the mark sets `fog = false` on the materials they have, so mark a
helper once its materials are set. three's `*Helper` objects are recognised by the census and
snapshots without it, but they need the mark to stay out of the fog.

[`registerEntityWindowOpener`](api:registerEntityWindowOpener) lets the Objects tab's heaviest
rows open your own entity edit window.

[`drawDebugText`](api:drawDebugText) writes a text at a world point for one frame (a speed over a
body, a state over an AI), in debug builds only; the ECS, Physics API and Spatial index tabs draw
their name and count overlays with it. The Text page's
[Debug text](hub:features/text#debug-text) has the details.

[`setPoseModifierDebugDraw`](api:setPoseModifierDebugDraw) draws an animated instance's pose
modifiers (its IK chains, targets and joint limits, its foot locks) from your code, a debug key's
handler for one: what the Animation section's Draw toggles draw (see the Animation page's
[Debugging](hub:features/animation#debugging)).

## Undo and redo

Changes made in the debugger can be undone, from the buttons at the top of the screen or with
`Ctrl/⌘ + Z`. Your tool takes part in two steps:

- It registers a handler per action type with
  [`registerUndoRedoActionHandler`](api:registerUndoRedoActionHandler): `undo` and `redo`, each
  given the recorded payload. That works at any time, also before the debugger has loaded.
- It records each change it has made with [`recordUndoRedoAction`](api:recordUndoRedoAction),
  or, from a binding's `onChange`,
  [`recordOrCoalesceUndoRedoAction`](api:recordOrCoalesceUndoRedoAction): the ticks of one drag
  (with the same key, within 800 ms of each other) merge into one entry with the first tick's
  `prev` and the last one's `next`.

```ts
registerUndoRedoActionHandler<{ prev: number; next: number }>('myGame.speed', {
  undo: ({ prev }) => setSpeed(prev),
  redo: ({ next }) => setSpeed(next),
});

// One of the tab's bindings, as its pane's content lists it
const speedBinding: DebuggerPaneBinding<typeof settings> = {
  key: 'speed',
  onChange: (value, e) =>
    recordOrCoalesceUndoRedoAction(
      'myGame.speed',
      'Speed',
      { prev: e.prev as number, next: value as number },
      'speed'
    ),
};
```

- The history is saved in localStorage, so a payload is plain JSON: ids, field names and values,
  never an object.
- An action type is `'perScene'` by default: its entries undo only while their scene is current.
  `'global'` is for settings that aren't a scene's (the renderer's). Undo walks both as one
  timeline.
- A handler changes values outside the tab's inputs: it saves them
  ([`persistDebuggerTabValue`](api:persistDebuggerTabValue)) and refreshes the tab
  ([`updateDebuggerTab`](api:updateDebuggerTab)).
- Undo stops at an entry whose handler isn't registered (after a reload, before the scene that
  registers it has loaded) and goes on once it is: skipping it would apply the rest out of order.
- The Debug tools tab shows the history, its size per scene, and whether each undo shows a
  toast.

## Editor views

The buttons at the top left switch the whole canvas to an editor view (see
[Viewports and views](hub:features/viewports#views)), with its own scene, camera and drawers. The game scene is suspended meanwhile (no systems, no physics) and goes on
exactly where it was when you switch back, so a visit to an editor keeps it deterministic. Each
editor view has [debug keys](#keys) of its own.

The first editor is the **material editor**: every `*.material.json` material on a preview
ball, picked from a list, with its params and TSL inputs edited live. Each material's edits,
the stage and the camera are kept over reloads. A material the current scene lists is shown as
that scene has it (its save entry included), and "Save scene" writes its edits there. The
list's first card, **New material**, opens the [Create dialog](#creating-assets) for a material
of the shown one's type; once it's written and the page reloads, the editor shows the new
material.

The Settings tab's Shape swaps the ball for a rounded box, a plane or a cylinder, each with a
second UV set (`uv1`) without overlapping islands. A feature adds a tab of its own for a
material key it owns: the decals feature's **Decals** tab edits a material's
[decals](hub:features/decals#editing-decals-in-the-debugger) on the preview, placed with a click
on the shape, and [bakes them](hub:features/decals#baking-material-decals) into textures, shown
against the live decals and exported into the repo.

The second is the **animation editor**, there when the app lists `animation()`: every animated model
of the project on a stage, with the clips that fit its rig.

- It plays a clip on a timeline you can scrub, over its skeleton, its root motion and its feet's
  curves, and fades one clip into another.
- It edits a clip set's sync markers, footstep notifies and contacts on the timeline, finds the feet's
  plants for you, and "Save scene" writes them into the set's JSON.
- It runs a whole animation graph, its Facts and a stand-in character in your hands.
- It makes and edits rigs (bone roles and sockets), clip sets (slots and variants) and graphs (Facts,
  layers, AnimStates, Bone masks painted on the skeleton, Transition tables as a table or a state
  machine), each edit live on the stage and undoable.
- A scene's animated instance opens in it from its window, in the pose of that moment.

See [The animation editor](hub:features/animation#the-animation-editor).

## Snapshots

The snapshot window takes an image of the scene at any size and saves it. Open it with
`Ctrl+Enter` (`⌘Enter` on a Mac) or the Æ menu's **Take snapshot…**; while it's open, the same
key takes a snapshot, as its **Take snapshot** button does. It stays open in the editor views, so
it takes an editor's preview too.

- **Size:** the canvas's, twice the canvas's, a common size (HD to 4K, a square, the Hub's card
  and hero) or your own, with the aspect kept as you type. The window shows the image's aspect
  against the canvas's and the GPU memory a render of that size takes, which grows quickly past
  4K.
- **Framing guide:** the camera keeps its vertical view, so an image of another aspect than the
  canvas shows less or more at the sides. While the window is open, the canvas shows the image's
  frame: the part a narrower image leaves out is dimmed, and a wider one marks the canvas's sides,
  past which it shows more.
- **What it renders:** the active camera or another camera of the scene, through the scene's
  PostFX or not, the scene's background or a transparent one, with or without the debug helpers,
  and the MSAA samples.
- **Format and name:** PNG (the same bytes every time for the same pixels), WebP or JPEG with a
  quality, and a file name template (`{scene}_{date}-{time}_{w}x{h}` by default; also `{view}`
  and `{n}`, the session's count).
- **Destination:**
  - **Downloads**, the browser's.
  - **Folder:** a folder you pick on disk, which **Set as default** keeps for every session. The
    browser may ask for the permission again in a new session. A name that's taken gets `-2`,
    `-3`, …. Chrome and Edge on desktop only: elsewhere the option isn't there, and the window says
    why.
  - **Hub image:** the scene's image for these pages, written beside its scene file through the
    [dev file server](#dev-file-server) (see the
    [Hub authoring guide](repo:hub/pages/project/aekasha/hub-authoring/guide.md#hub-images)). A scene whose image
    isn't a card with its background sets its own with
    [`setHubImageDefaults`](api:setHubImageDefaults).
  - **Clipboard only:** a PNG on the clipboard, no file.
  - **Show only** (the default): nothing saved: the image shows in the window.
- **After a snapshot:** the window shows it with its size and what became of it, with **Copy**,
  **Open** (in a new tab) and **Download**, so an image you only looked at can still be kept.
  **Copy to the clipboard too** copies every saved snapshot as well.

The settings are kept over reloads, for every scene. The window and its key exist only in the
debug environment, and none of it is in a production build.

## Saving your edits

The debugger keeps your edits in localStorage: a sky box's layers, a fog's values, a PostFX
pass's params, a camera's or light's values, the material editor's materials (their decals
included), the animation editor's rigs, clip sets and graphs, a scene's PostFX switch, a spatial domain's cell size,
and a scene JSON's texts and placed decals. The Æ menu, the Æ button at the top left, writes them into the asset
JSONs as [per-scene overrides](hub:features/scenes-and-assets#per-scene-overrides), through the
[dev file server](#dev-file-server):

- **Save scene** (`Ctrl+S`, `⌘S` on a Mac) saves the current scene's changes, and the global ones
  (an animation graph is no scene's), in one write. The
  page reloads with them and the debugger's own copies are cleared, so what you see is the
  files'. Other scenes' changes stay where they are.
- **Save specific data…** (`Ctrl+Shift+S`) lists every change with a checkbox: this scene's and
  the global ones (checked), the other scenes' you edited before (unchecked), and the ones that can't be saved,
  with why.
- An entry holds only what differs from the file, built over the scene's latest entry. A file
  you changed in your editor since the page loaded fails the save with `CONFLICT`, and your edits
  stay.
- A camera, light or sky box written inline in the scene JSON moves into a file of its own in the
  scene's folder (`topDownTestSky.skybox.json`), and the scene JSON lists its id in its place.
  When the id or that file is taken, it isn't saved, and the dialog says by which file.
- The material editor's edits save into the current scene's entry, for the materials its JSON
  lists. "Save scene" names the others in a warning, and they keep their edits.
- The animation editor's edits save into the rig's, clip set's or graph's JSON itself, not an
  entry, so every scene using it gets them. A file you changed in your editor since its first edit
  isn't saved over: the dialog says so, and the editor's tab has "Discard the draft" (see
  [Edits, drafts and saving](hub:features/animation#edits-drafts-and-saving)).
- While a save runs the Æ button is a spinner, and a second `Ctrl+S` does nothing. The menu's
  items are disabled with the reason when saving is off: no dev file server, or a save history
  size of 0.
- A character's configuration, edited in its state window, saves into its
  [character asset](hub:features/characters#characters-in-json)'s entry for the scene. A
  character made in code, written inline in the scene JSON, or sharing its asset with another of
  the scene's characters isn't saved (the dialog says which): its state window's "Copy changes"
  copies the edits.

### File server settings

The Debug tools tab's "File server" folder; `AppConfig.devFiles` in `src/CONFIG.ts` sets the
defaults, and the folder changes them for your browser:

- **Save history size**: how many entries a scene keeps in a file (20; -1 all, 0 turns saving
  off).
- **Gather toasts** (on): after a write, a toast with how its gather went: "Saved 2 files" after
  the reload, with any asset errors, or the error at once when the gather failed.
- **Confirm writes** (off): every tool's write first lists its files, each created, updated or
  unchanged, and writes only on Confirm. "Save specific data…" is its own confirmation.
- **Save entry author**: git's `user.name`, which the server stamps into each entry's
  `__meta.author` next to the versions.
- **Backups kept**: the server keeps each write's previous files for the last 20 writes, in
  `.cache/dev-files/backup/`. `AEK_DEV_FILES_BACKUPS=<n>` sets how many (-1 all, 0 none).

### A save source of your own

A tool of yours that keeps edits of asset JSONs can join the menu with
[`registerSaveSource`](api:registerSaveSource): `collect` lists its unsaved changes, each with the
file and a `build` that makes the write from the file as it is right before the save, and
`onSaved` drops what was saved. Register it from your debug module.

```ts
registerSaveSource({
  id: 'myGame.platforms',
  label: 'Platforms',
  collect: () =>
    Object.entries(edits).map(([sceneId, entry]) => ({
      id: sceneId,
      label: 'Platform speed',
      scope: 'SCENE' as const,
      sceneId,
      path: 'src/app/meshes/platform.mesh.json',
      summary: Object.keys(entry),
      build: () => ({ saveData: { sceneId, entry } }),
    })),
  onSaved: (changes) => {
    for (const change of changes) delete edits[change.id];
  },
});
```

`build` returns a save entry that replaces the scene's latest, so start it from that entry (the
file's `__saveData[sceneId][0]`) when you keep only a delta.

## Creating assets

The plus button after the Æ button, **Create…**, lists every type the debugger can create a JSON
of, by group, then **Add to scene…** (see [Adding to a scene](#adding-to-a-scene)):

- **Scene:** camera, light, scene (see [A new scene](#a-new-scene)).
- **Rendering:** fog, sky box, PostFX pass.
- **Textures and materials:** texture, texture array, texture set, material, merge material.
- **Geometry and meshes:** geometry, mesh, imported asset.
- **Text:** font.
- **World:** decal set, scatter, terrain block.
- **Physics:** physics mesh object, physics body (no mesh), joint, character (see
  [Physics objects](#physics-objects)).
- **Animation:** animation graph, clip set, rig (see [Animation data](#animation-data)).

A type is listed when its feature is installed (a texture set needs `textureSets()`, a scatter
`instancing()`, the physics objects `physics()`, a character `character()`, the animation data
`animation()`). The tabs have a **Create** button in their heading for their own types: Camera
Controls, Light controls, Fog, Sky box controls and PostFX controls for theirs, Assets for the
textures, materials, geometries, meshes, imported assets and fonts, Merging for a merge material,
Text for a font, Decals for a decal set, Physics API controls for the physics objects and
Animation for the animation data. The
button opens a menu of those types, which ends
with **Add existing to scene…** for their lists. Scatters and terrain blocks are on the plus menu
only, and a scene also on the Debug tools tab, in its scenes folder. Each type opens the Create
dialog, which writes the new asset into the repo through the
[dev file server](#dev-file-server):

- **Id:** a letter, then letters, digits, `_` and `-`. One another asset of its kind has is an
  error naming that asset's file.
- **Folder:** the scene's folder and the type's app folder (`src/app/cameras/`) first, for a sky
  box also the toolkit's `src/toolkit/skyboxes/<id>/`, then the folders under `src/app/` and
  `src/toolkit/` as you type. A new folder is fine. One the
  [layout rules](repo:devTools/layout/layoutRules.ts) don't allow (`src/app/scenes/` itself) is
  refused, and the error lists the folders that would do. A scene's folder is fixed: it's
  `src/app/scenes/<id>/`, shown read only.
- **The type's fields:** what a new asset needs, the rest edited in its tab or JSON once it's
  there (a sky box's layers, for example, saved by [Save scene](#saving-your-edits)):
  - a camera's type and its lens, a light's type and its colours, intensity and shape, a fog's
    mode with that mode's values, a sky box's start (a preset, a colour, or an equirectangular or
    cube texture), a PostFX pass's switch;
  - a texture's image (a PNG, JPG or WebP of the folder or its `source/` folder), colour space,
    encoder slot and codec; a texture array's layers; a texture set's category, tile size and its
    textures per slot or its generator;
  - a material's type, Plain (its colour, maps, roughness and metalness, the fields its type
    takes) or TSL node (an existing `.tsl.ts`, or a new one from a template, with a texture set
    as its surface); a merge material's members and slots;
  - a geometry's primitive and sizes, or its merged parts (each a geometry or an imported piece,
    its transform and material slot); a mesh's geometry, material, shadows, LOD and merge group;
    an imported asset's GLB, node and mesh codec;
  - a font's file, atlas type, size, distance range and character sets (see below);
  - a decal set's import and material; a scatter's placement (a generator, an import's nodes or
    placements) and its items; a terrain block's geometry (a generator or an imported node),
    material, grid, scatters and decal sets.
- **Add to scene** (checked): the new id goes into the current scene JSON's list (`cameras`,
  `materials`, `meshes`, `fonts`, `terrainBlocks`, …) in the same write, with the ids a mesh or a
  merged geometry names (its geometry, import and material) when the scene doesn't list them. A
  scene made in code has no JSON, and no box. A new camera doesn't become the scene's active
  camera: that stays the scene's choice.
- **Will create:** the files the dialog writes, updated as you type. A PostFX pass is two: its
  JSON and its `<id>.tsl.ts`, a working pass (the colour times an `intensity` param, with a
  slider in the PostFX tab) to change into your effect. A TSL material with a new file is two as
  well: a `setup` that sets the material's colour, or samples its surface texture set.

**Create** checks the fields, then asks the server whether the write would go through, with
nothing written yet: a value the type's schema refuses is shown on its field, an id whose file
exists on the id, and a folder the layout rules refuse on the folder. Then it writes every file in
one batch ("Confirm writes" lists them first when it's on). **Create and open** also opens the new
JSON in [your editor](#open-files-in-your-editor) (a new scene's code file instead); it's
disabled, with why, when files don't open.

A new file is gathered like any other, so the page reloads after the write, and comes back to the
scene it was on (as it does after a save), or starts a new scene. The dialog keeps one type at a
time: opening another asks whether to drop what you typed.

A texture, texture array, material, merge material, imported asset or font is also encoded by the
dev server before that reload, as a saved JSON is (see
[Asset optimization](hub:features/asset-optimization)). A KTX2 encode needs the `ktx` tool: when
`yarn setupAssetTools` hasn't run, the encode's error shows as it would for a JSON written by
hand. A font's encode holds the dev server for about a second (five with every character set).

### A new scene

The scene form (**Create… → Scene…**, or **Create scene…** in the Debug tools tab's "Change scene
and debug start scene" folder) writes a scene's folder, `src/app/scenes/<id>/`, with two files:
`<id>.scene.json` and its scene file `<id>.ts`. The id names the code too, so it takes letters,
digits and `_` only (no `-`).

- **Name** and **Description:** what the debugger's scene lists show. The JSON gets them, its
  `id` and `sceneFile`, the starter's entries and nothing else: the rest is added with
  [Add to scene](#adding-to-a-scene), the debugger's tabs, or in the JSON.
- **Start with:**
  - **Empty:** only those.
  - **Basic:** a camera at (0, 3, 8) looking at the origin, an ambient light, a sun casting
    shadows and a 20 m ground, inline in the JSON, ready to edit in their tabs. Their ids are the
    scene's own (`<id>Camera`, `<id>Sun`, `<id>Ground`, …), so no other scene's file has them.
  - **Copy of:** another scene's lists of ids (its cameras, materials, meshes, …), without its
    inline entries, its [overrides](hub:features/scenes-and-assets#per-scene-overrides) or its
    code: a variant of a scene to try things in. The assets in that scene's folder are then two
    scenes', so move them to their type's folder (see
    [Where the files go](hub:features/scenes-and-assets#where-the-files-go)).
- **Open the new scene after the reload** (on): the page reloads into the new scene, as
  `?startScene=` would, without changing the URL. Off, it comes back to the scene it was on.

The scene file is an empty `scene` function with a comment on what goes in it, and **Create and
open** opens it. The new scene is in the debugger's scene lists after the reload; starting it from
your app's own menu or `src/index.ts` is a change to your code.

### Adding to a scene

**Add to scene…** at the end of the plus menu edits the current scene JSON's lists of ids: a
picker per list, grouped as the menu is (cameras, lights and input maps; sky boxes, fogs and PostFX
passes; textures, texture sets, materials, merge materials, geometries, imported assets, meshes,
impostors, fonts, animation graphs and clip sets; terrain blocks, scatters and decal sets), each
starting with the ids the scene
has. Add an asset that exists, or take one out. A tab's **Add existing to scene…** shows only its
types' lists.

- A list shows when the scene has something in it or the app has an asset of its type.
- An entry written inline in the JSON isn't in the picker: the list's hint names it, and it's kept
  as it is ([Save scene](#saving-your-edits) moves an inline camera, light or sky box into a file
  of its own). Picking an id the scene has inline is an error on the list.
- **Save** writes the JSON with the lists changed, after the server checked it against the scene
  schema. A new id goes at the end of its list, and a list you empty is removed. A JSON changed in
  your editor since the dialog read it fails with `CONFLICT`: open the dialog again.
- The page reloads after the gather and comes back to the scene.
- A scene made in code has no JSON: a toast says so instead of the dialog.

From code, [`openAddToSceneDialog`](api:openAddToSceneDialog) opens it on another scene
(`sceneId`) or with only some lists (`lists: ['textures', 'textureSets']`).

### Pickers and previews

A field naming another asset (a mesh's geometry, a material's map) picks it from the app's assets
of that type, found by its name, id or folder; one the app doesn't have yet can be typed in. Each
row has a preview:

- **A texture:** its image, or for a KTX2 output the texture drawn on the GPU when its row scrolls
  into view, two at a time; kept until the page reloads.
- **A texture set:** its colour texture, else its average colour. **A material:** its colour,
  else its texture set's average colour.
- **A font:** "Aa Ææ" in the font.
- **Anything else,** or a preview that fails: its type's icon.

### Fonts

The font form makes a `*.font.json` for a font file already in the repo: a second JSON over the
same file (another size or character set), or a file you copied in. A new font file comes in with
[`yarn importFont`](hub:features/text#yarn-importfont), which also writes its licence and prints
what it covers. The dialog refuses what `yarn importFont` would: a WOFF2, a collection, a variable
font, or a font without its fallback glyph.

### Physics objects

The Physics group (on the plus menu, and in the Physics API controls tab's **Create** button)
makes the [physics objects of a scene's JSON](hub:features/physics#physics-in-json), and
characters:

- **Physics mesh object…:** the mesh form, then a body with one collider, written into the new
  mesh JSON's `physics`.
  - **Body type:** Dynamic (the default), Fixed (no `body` written) or kinematic.
  - **Collider shape:** "From the geometry" by default: a box, a sphere's ball, a capsule, a cone
    or a cylinder, as the geometry is. A merged geometry, an imported piece or an inline geometry
    has no shape of its own, so "Will create" asks for one. A trimesh or a convex hull is built from
    the geometry (`fromGeometry`).
  - **Friction, restitution, density and sensor:** written only when they differ from the
    defaults (0.5, 0, 1, off).
  - No sizes: the spawn takes them from the geometry.
- **Physics body (no mesh)…:** an entry in the current scene JSON's `physicsBodies`.
  - **Pose and body:** name, position, rotation (degrees in the form, radians in the JSON), and
    body type (Fixed by default).
  - **The collider:** one shape with its sizes (each above 0), its material and sensor fields,
    and its collision events.
  - **Its id:** no other entity of the scene may have it (a camera, a light, a mesh, a text or a
    placed decal).
- **Joint…:** an entry in the scene JSON's `joints`.

  - **The bodies:** the kind, then Body 1 and Body 2. Pick each from the scene's physics entities
    that have an app id, or type one.
  - **The joint:** the anchors, the type and its fields (an axis, a rope's length, a spring's rest
    length, stiffness and damping, a generic joint's locked axes), and "The two bodies collide".
  - **Limits and motor:** an impulse revolute or prismatic joint has them behind their switches,
    a revolute joint's angles in degrees. A multibody joint can only be fixed, revolute, prismatic
    or spherical: any other type is an error on the Type field.

- **Character…:** a [character asset](hub:features/characters#characters-in-json), from the
  Character controls tab's **Create** button too.
  - **The controller:** its kind, then the dynamic controller's body plan and its main config
    keys (height and radius always written, the others only when they differ from the defaults,
    the steepest slope in degrees). Another kind's params are a JSON object.
  - **The brain:** none, or a kind. A player brain's input is the engine's default bindings or an
    input map, then its run and crouch modes, its turn toward the move and a camera-relative
    brain's camera. Another kind's params are a JSON object, checked by its
    [registered params schema](hub:features/characters#your-kinds-in-json) when it has one.
  - **The visual:** a registered visual factory with its params, or a mesh or an import (an
    import's material too). Then what happens when it leaves the world bounds.
  - **Add to scene** appends a `characters` entry naming it to the scene JSON, standing where the
    debug camera looks (its saved orbit target, kept while it's off).

The body and the joint are entries of the scene JSON, not files of their own, so their dialog
differs from a file's:

- **What it shows:** no Folder and no "Add to scene". **Will change** names the scene JSON and the
  list (`myScene.scene.json (an entry in physicsBodies)`).
- **Create:**
  1. It reads the scene JSON and appends the entry (making the list when it's missing).
  2. The server checks the whole JSON against the scene schema. An issue in the entry shows on its
     field.
  3. It writes the JSON as read: a JSON changed in your editor meanwhile fails ("changed since it
     was read: create again").
- **Create and open** opens the scene JSON at the entry's `"id"`.
- **When it can't create:**
  - A scene made in code has no JSON, so Create is disabled, with why.
  - A scene whose latest [save entry](hub:features/scenes-and-assets#per-scene-overrides)
    replaces the whole list is refused, since the new entry wouldn't show: edit the JSON.

The page reloads after the gather and comes back to the scene, with the new body or joint in it.

### Animation data

The Animation group makes the files an [animation graph](hub:features/animation#the-animation-graph)
reads: a **rig** for an import with a skin and no rig yet (its bone roles found by its bones'
names), a **clip set** (empty, a slot for every clip of an import, or a copy of a set) and an
**animation graph** (a minimal one, an idle and a move, or a copy of a graph). A clip set or a
graph goes into the scene's folder by default, `src/app/animations/` when several scenes share it,
and **Add to scene** puts it in the scene's `clipSets` or `animGraphs`; a rig goes beside its
import's JSON. The animation editor's **New…** buttons open the same forms filled in for its
model. The fields and what each starter holds:
[Making animation data](hub:features/animation#making-animation-data).

### A create form of your own

An app's own asset type joins the Plus menu with
[`registerCreateForm`](api:registerCreateForm), from its debug module. A form is data: the
fields (each a `kind`: text, number, select, multi-select, toggle, vector, colour, an id or ids
picked from the app's assets, a file, a variant with each choice's own fields, or records: a list
of items with fields of their own), the default folder, and
`toFiles`, which turns the values into the files to write. `toFiles` is pure, so the dialog calls
it on every change for its "Will create" list.

```ts
import { registerCreateForm } from 'aekasha/debug';

registerCreateForm<{ speed: number }>({
  type: 'myGame.platform',
  label: 'Platform',
  group: 'APP',
  idSpace: 'mesh', // Its id may not be another mesh's
  suffix: '.mesh.json',
  schema: 'mesh', // The dialog writes the `$schema` of `.schemas/mesh.schema.json`
  fields: [{ key: 'speed', kind: 'number', label: 'Speed', default: 1, min: 0 }],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/meshes/',
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.mesh.json`,
      json: { id: ctx.id, geo: 'platformBox', mat: 'platformMetal', userData: values },
    },
  ],
  sceneList: 'meshes', // "Add to scene" appends the id to the scene JSON's `meshes`
});
```

- **Checks:** a field's `required`, `min` and `max`, and its own `validate`, before the server's.
  The server's check is the schema's, so a field's `jsonPath` (`camProps.fov`) is where its
  issues point; one no field claims is the form's error.
- **Options:** a select's `options` can be a function, read each time the dialog opens (what the
  app has registered by then); `allowCustom` keeps a typed value that isn't among them, and a text
  field is `multiline`.
- **Scene lists:** `sceneRefs(values)` names the other ids "Add to scene" appends with the new
  one (`{ list: 'materials', id }`), each only when the scene doesn't list it.
- **A scene entry:** for an asset a scene places as an entry, not by id, `sceneEntry(values, ctx)`
  takes `sceneList`'s place: the entry "Add to scene" appends (`{ list: 'characters', entry }`,
  its `id` not taken in the list). `ctx.viewTarget` is where the debug camera looks, to place it.
- **A tab's Create button:** `tabIds` names the drawer tabs that offer the form.
- **A fixed folder:** `isFolderFixed` shows `defaultFolder` read only, again on each id change.
- **What opens and what loads:** `openInEditor: 'CODE'` makes **Create and open** open the file of
  the first template write instead of the JSON, and `reloadSceneId(values)` names the scene the
  reload starts (null: the one it was on). The scene form uses all three.
- **From code:** [`openCreateDialog`](api:openCreateDialog)`(type, preset?)` opens the dialog
  with values filled in (`id` and `folder` too).

A form can also add an entry to a list of the current scene JSON instead of writing a file, as the
[physics body and joint forms](#physics-objects) do: `kind: 'SCENE_ENTRY'`
([`CreateSceneEntryFormDef`](api:CreateSceneEntryFormDef)). It has no folder, suffix or `toFiles`:

- `entryList` names the list. The scene schema checks the entry, so the list is one the scene
  JSON has (`physicsBodies`, `joints`, `texts`, `decals`).
- `toEntry(values, ctx)` returns the entry, with `ctx.id` where the list keeps its id. It's pure,
  as `toFiles` is.
- `takenIds(scene)` lists the ids the new entry may not have besides the list's own: another
  entity's app id, read from the scene's development data.
- Its fields' `jsonPath`s are relative to the entry.

```ts
import { registerCreateForm } from 'aekasha/debug';

// A preset of the app's own: a kill zone, a sensor box in the scene's physicsBodies
registerCreateForm<{ position: { x: number; y: number; z: number }; width: number }>({
  kind: 'SCENE_ENTRY',
  type: 'myGame.killZone',
  label: 'Kill zone',
  group: 'APP',
  entryList: 'physicsBodies',
  fields: [
    { key: 'position', kind: 'vector3', label: 'Position' },
    // A schema issue at the collider's hx shows on this field
    { key: 'width', jsonPath: 'colliders.0.hx', kind: 'number', label: 'Width', default: 4 },
  ],
  toEntry: (values, ctx) => ({
    id: ctx.id,
    position: values.position,
    colliders: [{ type: 'BOX', hx: values.width / 2, hy: 1, hz: values.width / 2, isSensor: true }],
  }),
});
```

[`CreateFormDef`](api:CreateFormDef) is either kind, and
[`CreateFormBase`](api:CreateFormBase) holds what both have: the type, the label, the group, the
icon, the tabs and the fields.

## Open files in your editor

A window or tab that knows its entity's or asset's JSON shows it in a "File" row: the path, and
an edit button that opens the file in your editor.

- **The camera, light, text and placed decal windows:** the entity's own JSON, or, for one
  written inline in its scene JSON, the scene JSON at the line with its id. An entity made in
  code has no file row.
- **The Sky box and Fog tabs:** the sky box's or fog's file, for the one showing.
- **The PostFX tab:** the scene JSON at its `postFx` list, and each pass's window the pass's file.
- **The material editor's Source row,** and the Assets info window's texture and texture set
  files.
- **The physics entity window:** an "Origin" row (the scene JSON or code), and for a body from
  JSON its file: the mesh's own JSON, or the scene JSON at a `physicsBodies` entry's id or an
  inline mesh's app id.

On the dev server's Hub, the source links (an API page's source, a file named in a page) open the
same way.

Your own debug tools open a file with [`openInEditorAsync`](api:openInEditorAsync): a
repo-relative path, and a line or a text to find. It never rejects: a file that didn't open is a
toast saying why, and it resolves false.

```ts
import { openInEditorAsync } from 'aekasha/debug';

// The scene JSON, at the first line holding the camera's app ID
await openInEditorAsync('src/app/scenes/scene01/scene01.scene.json', {
  search: '"appId": "scene01Camera"',
});
```

### How files open

The Debug tools tab's "Editor" folder sets it:

- **Open files by:**
  - **Auto** (the default): the browser URL with VS Code when the dev server runs in WSL (see
    [WSL2](#wsl2)), else the server command.
  - **Server command:** the dev server runs the editor's command on its own machine
    (`code -r -g <file>:<line>:<column>`). The command is your settings file's `editor.command`,
    else the editor's (the table below), else `LAUNCH_EDITOR`, else a guess from the running
    processes, then `VISUAL` and `EDITOR`. A terminal editor (`vim`, `nano`, `emacs`) is refused:
    the dev server has no terminal to give it.
  - **Browser URL:** the dev server answers with an editor URL (`vscode://file/…`) and the
    browser opens it. The first time, the browser asks whether to open the editor, and its
    "always allow" box stops that.
  - **Off:** the edit buttons are hidden, and nothing opens.
- **Editor:** a preset, which gives the command and the URL.
- **URL template:** for Custom URL, or over a preset's URL.
- **In use:** what Auto picked, and the command or URL an open uses.
- **Settings file:** opens your [settings file](#your-settings-file), made first when it's
  missing.
- **Test: open `src/CONFIG.ts`:** says whether the server launched the editor or handed the URL to
  the browser.

| Editor                    | Command         | URL                                                               |
| ------------------------- | --------------- | ----------------------------------------------------------------- |
| VS Code                   | `code`          | `vscode://file{absPath}:{line}:{column}`                          |
| VS Code (WSL remote)      | `code`          | `vscode://vscode-remote/wsl+{wslDistro}{absPath}:{line}:{column}` |
| VS Code Insiders          | `code-insiders` | `vscode-insiders://file{absPath}:{line}:{column}`                 |
| Cursor                    | `cursor`        | `cursor://file{absPath}:{line}:{column}`                          |
| Windsurf                  | `windsurf`      | `windsurf://file{absPath}:{line}:{column}`                        |
| JetBrains (IntelliJ IDEA) | `idea`          | `idea://open?file={absPath}&line={line}`                          |
| WebStorm                  | `webstorm`      | none: set a URL template                                          |
| Sublime Text              | `subl`          | `subl://open?url=file://{absPath}&line={line}`                    |
| Zed                       | `zed`           | none: set a URL template                                          |
| Custom URL                | none            | your URL template                                                 |

A URL template's values are `{absPath}`, `{relPath}` (from the repo root) and `{repoRoot}`, each
URL-encoded but for its slashes, `{line}` and `{column}`, and `{wslDistro}` (the dev server's WSL
distribution; outside WSL a template naming it opens nothing). A template needs a scheme, and
`javascript:`, `data:`, `vbscript:` and `blob:` aren't taken.

### Your settings file

The Editor folder's values are saved in `aekasha.local.json` at the repo root: your own settings
for your machine, gitignored, read by the dev server and never by a build or the app. A field set
back to its default removes its key, so the file holds only what differs. Its `$schema` gives your
editor completion for it.

```json title="aekasha.local.json"
{
  "$schema": "./.schemas/localSettings.schema.json",
  "editor": {
    "mode": "SERVER",
    "preset": "webstorm",
    "command": "/Applications/WebStorm.app/Contents/MacOS/webstorm"
  }
}
```

- **The command is written by hand:** the folder shows it but never sets it, so no script on a
  page can choose what the dev server runs.
- **A file that isn't JSON or fails its schema** counts as the defaults: the folder says why, and
  nothing writes over it until you fix or delete it.
- **The project's default** is `AppConfig.devFiles.editor` in `src/CONFIG.ts`: a mode and a
  preset, committed for everyone, which your file goes over. It takes no command. The dev server
  reads it, so the Hub and Vite's error overlay follow it too.

### WSL2

With the repo in WSL and VS Code on Windows, the dev server finds no editor among its processes.
Both modes work there:

- **Browser URL** with VS Code (WSL remote), Auto's pick: `vscode://vscode-remote/wsl+<distro>/…`
  opens the WSL file through VS Code's WSL remote. The browser asks once.
- **Server command** with VS Code: `code` is on WSL's `PATH` (the VS Code server's in its own
  terminals, the Windows `code` script elsewhere) and opens the WSL path through the remote. No
  browser prompt.

Under Auto, another editor than VS Code is the server command: its URL wouldn't reach a WSL file.

### Which files, from where

- **Files** under `src/`, `devTools/`, `hub/`, `docs/`, `docsApp/` and `.claude/`, and the repo
  root's `*.md`, `*.ts` and `*.json` files. Never in `node_modules`, `.git` or `.cache`, never an
  `.env` file, and never through a symlink that leads out of them.
- **From the dev server's machine only,** even with `AEK_DEV_FILES_LAN=true`: on a phone the edit
  buttons are disabled, with why.
- **Vite's error overlay** opens its files through Vite's `/__open-in-editor`, which the dev file
  server answers in Vite's place: only from the dev server's machine and its own pages (Vite's
  would launch an editor for any device on your network). The overlay can't open a URL,
  so in the Browser URL mode its files open with the server command (`code` under Auto in WSL).

## Dev file server

While `yarn dev` runs, debug tools can write files into the repo: the Æ menu saves your edits,
the Create dialog writes new assets, the LOD tab exports impostors, and the snapshot window saves
a scene's Hub image. A write is like saving the file
in your editor: the scene data is gathered again and the page reloads.

- [`writeDevFiles`](api:writeDevFiles) writes a batch, all or nothing: JSON values, blobs (a PNG
  from [`encodePNG`](api:encodePNG)), save entries (a JSON value can carry entries too, for a
  file it creates) and code files from the server's templates
  ([`DevFilesTemplateWrite`](api:DevFilesTemplateWrite)). It rejects with a
  [`DevFilesError`](api:DevFilesError), whose `code` says why (`CONFLICT`, `INVALID_SCHEMA`,
  `LAYOUT`, …) and whose `details` say where.
- [`readDevFile`](api:readDevFile) reads one with its hash. Pass the hash as a write's
  `expectedHash`, and the write fails with `CONFLICT` when the file has changed since.
- [`getDevFilesStatus`](api:getDevFilesStatus) tells whether this page can write, and why not:
  disable your tool's button on it.
- A `saveData` write adds a scene's overrides to an asset JSON's `__saveData`, stamped with the
  engine, toolkit and app versions and git's `user.name`. [`getDevFilesSaveHistorySize`](api:getDevFilesSaveHistorySize)
  is how many entries a scene keeps; at 0 saving is off.
- [`onDevDataGathered`](api:onDevDataGathered) calls you after each gather, before the reload:
  whether it went through, the files it read (find your write by its path) and whether the page
  reloads next. A failed gather keeps the page and shows Vite's error overlay.

```ts
const path = 'src/app/scenes/scene01/scene01Camera.camera.json';
const removeListener = onDevDataGathered((event) => {
  if (!event.files.includes(path)) return;
  removeListener();
  if (event.status === 'failed') addDebugToast({ title: 'The gather failed' });
});
await writeDevFiles([{ path, saveData: { sceneId: 'scene01', entry: { fov: 60 } } }]);
```

The server writes only JSON and images, only under `src/app/`, `src/toolkit/` and `src/public/`,
and checks a JSON of a known type against its schema first. Only the server's own machine can
write, with a token the server gives its page. `AEK_DEV_FILES_LAN=true` lets a phone on your
network write too, and `AEK_DEV_FILES=false` turns it off. More checks:

- **Code** is written only from one of the server's templates, by its id and the values of its
  placeholders, each an identifier, into `src/app/` or `src/toolkit/` (the template `postFx`, a
  new PostFX pass's `<id>.tsl.ts`). A `.ts` file without a template is refused: the dev server
  would run whatever a page wrote. The rendered file is formatted, backed up and confirmed as any
  write.
- **A new file** goes where the project's [layout rules](repo:devTools/layout/layoutRules.ts)
  allow, as `yarn test` would check it, else the write fails with `LAYOUT` and the folders its
  root's files go in. A file that exists is never refused for its folder.
- **A folder's listing** (its subfolders and files, by extension), for the Create dialog's folder
  and file fields, follows the read rules: the same roots, never a dot name, `node_modules` or a
  tool's config file, never through a symlink.

The server also [opens files in your editor](#open-files-in-your-editor) and reads and writes
[your settings file](#your-settings-file), both from its own machine only, even with
`AEK_DEV_FILES_LAN=true`. `AEK_DEV_FILES=false` turns them off with the rest, and Vite's error
overlay then opens nothing either.

::: dev-only

## Test bridge

`?aekTest=true`, next to `?isDebug=true` or `?isProdTest=true`, installs `window.__AEK_TEST__`, the
page side of `yarn verify:scenes`: it tells when the first scene is ready, waits for the
determinism probe, freezes the loops and takes a snapshot. It also runs a test clock, every frame
1/60 s, so what a page shows depends on how many frames ran, not on how fast the machine is. See
the [Quick start](hub:examples/quick-start#check-your-changes) for the commands.

Its `events.record(channels)` and `events.take()` record [event channels](hub:features/events)
for a test: a scene runner script counts a scene's footsteps that way (see
[The test bridge's events](hub:features/events#debugging)).
:::

## Physics and characters

- Collider wireframes coloured by body state and simulation tier, ray helpers, and live body
  counts, in the Physics API tab. Its **Create** button makes
  [physics objects](#physics-objects), and an entity's window shows which JSON its body came from
  (see [Open files in your editor](#open-files-in-your-editor)).
- The determinism probe (see [Physics](hub:features/physics#deterministic-scene-loads)).
- A state window per character, with its live data, its configuration edited live and saved into
  its JSON, and in-world gizmos for what its controller measures. The Character controls tab's
  **Create** button makes a [character asset](#physics-objects), and a character's window shows
  its JSON (see [Characters](hub:features/characters#debugging-characters)).

## About and bug reports

The Æ menu's "About Ækasha" opens the About dialog: the engine, toolkit and app versions, the
build, the renderer and GPU, and the physics backend and thread. Its "Copy info" button copies
it all for a bug report.

## Key APIs

- Tabs: [`createDebuggerTab`](api:createDebuggerTab), [`updateDebuggerTab`](api:updateDebuggerTab),
  [`openDebuggerTab`](api:openDebuggerTab), [`removeDebuggerTab`](api:removeDebuggerTab),
  [`persistDebuggerTabValue`](api:persistDebuggerTabValue) and
  [`debuggerListCMP`](api:debuggerListCMP); the definition is
  [`DebuggerTabDef`](api:DebuggerTabDef).
- Debug keys: [`DebugKeyBindingsConfig`](api:DebugKeyBindingsConfig)
  (`AppConfig.debugKeyBindings`) with [`DebugKeyListConfig`](api:DebugKeyListConfig), and
  [`DebugKeyListEntry`](api:DebugKeyListEntry) (`ViewDef.debugKeys`).
- [`addDebugToast`](api:addDebugToast): a short message on screen.
- [`registerEventChannelDebug`](api:registerEventChannelDebug): how the Events tab's recorder
  and world marks show a channel's events (see [Events](hub:features/events#debugging)).
- [`setHubImageDefaults`](api:setHubImageDefaults): a scene's Hub image size and background in
  the snapshot window.
- [`setPoseModifierDebugDraw`](api:setPoseModifierDebugDraw) with
  [`PoseModifierDebugDrawOptions`](api:PoseModifierDebugDrawOptions): an animated instance's pose
  modifiers drawn in the scene.
- [`loadDebugModuleAsync`](api:loadDebugModuleAsync): a debug module that also loads in prod
  test mode.
- [`registerIcon`](api:registerIcon) and [`getSvgIcon`](api:getSvgIcon).
- The profiler: [`toggleProfilerWindow`](api:toggleProfilerWindow),
  [`isProfilerLoadedInThisMode`](api:isProfilerLoadedInThisMode),
  [`registerStatsSource`](api:registerStatsSource),
  [`onGpuFrameTime`](api:onGpuFrameTime),
  [`createProfilerTab`](api:createProfilerTab),
  [`registerGPUMemorySource`](api:registerGPUMemorySource) and
  [`markDebugHelper`](api:markDebugHelper).
- Undo: [`registerUndoRedoActionHandler`](api:registerUndoRedoActionHandler),
  [`recordUndoRedoAction`](api:recordUndoRedoAction) and
  [`recordOrCoalesceUndoRedoAction`](api:recordOrCoalesceUndoRedoAction).
- Dev files: [`writeDevFiles`](api:writeDevFiles), [`readDevFile`](api:readDevFile),
  [`getDevFilesStatus`](api:getDevFilesStatus) and
  [`onDevDataGathered`](api:onDevDataGathered).
- Opening files: [`openInEditorAsync`](api:openInEditorAsync) with
  [`OpenInEditorOpts`](api:OpenInEditorOpts); the project's default editor is
  `AppConfig.devFiles.editor`.
- Saving: [`registerSaveSource`](api:registerSaveSource), its changes
  [`SaveChange`](api:SaveChange).
- Creating: [`registerCreateForm`](api:registerCreateForm) with
  [`CreateFormDef`](api:CreateFormDef) (a file's
  [`CreateFileFormDef`](api:CreateFileFormDef) or a scene entry's
  [`CreateSceneEntryFormDef`](api:CreateSceneEntryFormDef), on
  [`CreateFormBase`](api:CreateFormBase)), [`CreateField`](api:CreateField) and
  [`CreateSceneRef`](api:CreateSceneRef), [`openCreateDialog`](api:openCreateDialog), and
  [`openAddToSceneDialog`](api:openAddToSceneDialog) with
  [`AddToSceneDialogOpts`](api:AddToSceneDialogOpts).

## Read more

- The [debug tab example](hub:examples/debug-tab): a tab, undo and a profiler figure in one
  scene.
- The API reference: [`aekasha/debug`](hub:documentation/aekasha/debug), the debug tools' public entry.

::: claude-md
:::
