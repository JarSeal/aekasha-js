## Action maps

An action map names what the player can do, each action with a type, and binds each one to the
keyboard, the mouse, touch or a gamepad. Declare it as data: an input map JSON in the folder of
the scene that uses it, its id the file's name.

```json title="src/app/scenes/level1/player.inputMap.json"
{
  "$schema": "../../../../.schemas/inputMap.schema.json",
  "name": "Player",
  "actions": {
    "move": { "type": "AXIS_2D", "name": "Move" },
    "jump": { "type": "BUTTON", "name": "Jump", "description": "Higher from a run." },
    "look": { "type": "DELTA_2D", "name": "Look" }
  },
  "bindings": {
    "move": [
      { "device": "KEYBOARD", "up": ["w"], "down": ["s"], "left": ["a"], "right": ["d"] },
      { "device": "GAMEPAD", "stick": "LEFT" }
    ],
    "jump": [
      { "device": "KEYBOARD", "keys": [" "] },
      { "device": "GAMEPAD", "button": "SOUTH" }
    ],
    "look": [{ "device": "MOUSE", "delta": "MOVE", "scale": 0.5 }]
  }
}
```

The scene JSON names the maps the scene uses, and the scene file finds them by id:

```json title="src/app/scenes/level1/level1.scene.json"
{
  "id": "level1",
  "sceneFile": "./scenes/level1/level1.ts",
  "inputMaps": ["player"]
}
```

```ts title="src/app/scenes/level1/level1.ts"
import { existsOrThrow, getActionMap } from 'aekasha';

export const scene = async () => {
  // The load made the map before this code runs
  const controls = existsOrThrow(getActionMap('player'), 'No player map');
  // ...
};
```

- **The gather checks it.** `yarn gatherAppData` (at `yarn dev`'s start, on every save in it,
  and before a build) validates the file against its schema: a binding of another kind than its
  action's type, bindings for an action the map doesn't have, or a group defined twice fail the
  gather with the file and the field.
- **The scene makes it.** A scene's load creates the maps its JSON names, right before the scene
  file runs, active in that scene only, and its exit deletes them: each visit starts from the
  JSON's bindings. A map no scene names is app-wide: the boot creates it, active in every scene.
- **Typed ids.** The gather writes `src/generated/inputMaps.d.ts`, so
  `getActionMap('player')`{ts} returns a map typed by its actions (`controls.read('jmp')`{ts}
  doesn't compile, and `read('move')` is an `AXIS_2D`'s state), and
  [`getInputMapDef`](api:getInputMapDef) the JSON's definition, typed the same way.
- **For UI.** `name` and `description` (the map's and each action's) and an action's `icon` (a
  registered icon's name, `registerIcon` on `aekasha/ui`) are what a [help view](#help-views)
  shows, by [group](#groups). So does the debug key shortcuts dialog's App tab (`i` cycles its
  tabs), which also lists the current scene's declared maps that aren't created (yet).
- The map's other keys are [`createActionMap`](api:createActionMap)'s options of the same names
  (`context`, `enabledInDebugCam`, `ignoreModifiers`, `preventDefault`, `gamepadIndex`, `groups`
  and `listed`), described below.

| Type       | Reads                                                                                   |
| ---------- | --------------------------------------------------------------------------------------- |
| `BUTTON`   | On or off, and the presses and releases since the last sample (jump, interact, toggle). |
| `AXIS_1D`  | -1 to 1 (throttle, zoom).                                                               |
| `AXIS_2D`  | A direction of length 0 to 1, right and up positive (move, a stick's look rate).        |
| `DELTA_2D` | Movement summed since the last sample, right and up positive (mouse look, a drag).      |

With several bindings on one action, a `BUTTON` is down while any of them is, an axis takes the
one pushed furthest, and a delta adds them up.

### Maps made in code

A map whose actions or bindings are only known at runtime (a pad chosen in a menu, a key from a
setting) is made with [`createActionMap`](api:createActionMap), from `aekasha`, the same data as
options:

```ts
import { createActionMap } from 'aekasha';

const controls = createActionMap({
  id: 'player2',
  sceneId: 'level1', // Active in that scene only
  gamepadIndex: chosenPad,
  actions: {
    move: { type: 'AXIS_2D', name: 'Move' },
    jump: { type: 'BUTTON', name: 'Jump' },
  },
  bindings: {
    move: [{ device: 'GAMEPAD', stick: 'LEFT' }],
    jump: [{ device: 'GAMEPAD', button: 'SOUTH' }],
  },
});
```

- The action ids are typed from `actions`, and each action's bindings are checked against its
  type. A map with an id that's already taken replaces the old one, so a scene can make its map
  on every visit.
- The gather reads data, not code, so a help view doesn't list a code map. In the debug env one
  outside the `DEBUG` context warns once, saying how to move it to an input map JSON, unless it's
  `listed: false`.
- Where only a binding is known at runtime, keep the map a JSON and change that action with the
  map's `setBindings`: the JSON keeps the defaults a help view shows.

### Left out of the list

`listed: false` on a map or an action, or `hidden: true` on a [group](#groups), keeps it out of
help views and the debug env's warning. It is still created and works: a debug-only map, a
cheat, a key the game never explains. A player brain's own map (`<characterId>:input`, from its
`bindings`) is `listed: false`.

```json
"recenter": { "type": "BUTTON", "name": "Back to the start", "listed": false }
```

## Bindings

Bindings are plain data, so they can come from a config file or a settings screen.

| Device     | Binding                                                    | Action     |
| ---------- | ---------------------------------------------------------- | ---------- |
| `KEYBOARD` | `keys`: any of them                                        | `BUTTON`   |
|            | `negative`, `positive`                                     | `AXIS_1D`  |
|            | `up`, `down`, `left`, `right` (a diagonal has length 1)    | `AXIS_2D`  |
| `MOUSE`    | `button`: `LEFT`, `MIDDLE`, `RIGHT`, pressed on the canvas | `BUTTON`   |
|            | `delta`: `MOVE` (CSS pixels) or `WHEEL` (a line is 16)     | `DELTA_2D` |
| `TOUCH`    | `gesture: 'TAP'`                                           | `BUTTON`   |
|            | `gesture: 'DRAG'`: one finger, started on the canvas       | `DELTA_2D` |
| `GAMEPAD`  | `button` (a trigger reads its analog value)                | `BUTTON`   |
|            | `axis`: `LEFT_X`, `LEFT_Y`, `RIGHT_X`, `RIGHT_Y`           | `AXIS_1D`  |
|            | `stick`: `LEFT`, `RIGHT`, or `DPAD` read as a stick        | `AXIS_2D`  |

- Keys are `KeyboardEvent.key` values (`'w'`, `' '`, `'ArrowUp'`, `'Shift'`), case-insensitive,
  or chords (`{ key: 'z', ctrl: true }`{ts}).
- Outside the `DEBUG` context a map's keys ignore modifiers by default (`ignoreModifiers`), so
  movement keeps working while Shift is held to run.
- A map calls `preventDefault()` on the key presses it matches while it's active (so Space
  doesn't scroll the page), but never in a text field, and a binding that ignores modifiers
  never for a key pressed with Ctrl, Alt or Meta: copy, paste and back stay the browser's.
- Sticks and axes have a deadzone (0.15 by default; a stick's is radial), and above it the rest
  is rescaled to 0-1.
- A map's `setBindings` replaces an action's bindings at runtime, for a rebinding screen, and
  [`getActionMap`](api:getActionMap) finds a map by its id (an input map JSON's id; a player
  brain's own map is `<characterId>:input`). A [help view](#help-views) rebinds that way, and
  [saved rebinds](#saved-rebinds) keep only what the player changed. A screen of your own takes
  its labels from
  [`getKeyChordLabel`](api:getKeyChordLabel) (`{ key: 'z', ctrl: true }`{ts} reads `Ctrl+Z`) and
  [`GAMEPAD_BUTTON_NAMES`](api:GAMEPAD_BUTTON_NAMES) (the pad's buttons in the standard
  mapping's order).

## Reading actions

There are two ways to read an action, because the simulation and the UI need different things:

- **At the step.** The engine samples every map right before each fixed physics step (once a
  frame when physics doesn't step), and the map's `read` returns that sample: what an
  `APP_PHYSICS_STEP` system or a character's brain reads. Presses and releases between two
  samples are counted (`pressedCount`, `releasedCount`), so a tap shorter than a step isn't lost
  and a jump lands on exactly one step. The returned object is the same one every time, updated in
  place.
- **At the event.** `onPressed` and `onReleased` call back when the device reports it (a DOM
  event, or the gamepad's poll each frame), also while the loop is paused or an editor view is
  open: what menus, one-off actions and debug keys use. Both return the remover.

```ts
world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, 'playerInput', () => {
  const move = controls.read('move'); // { x, y, value, isDown, ... }
  intent.moveX += move.x;
  intent.moveZ -= move.y; // Up is north, -Z
  if (controls.read('jump').pressedCount > 0) intent.jump = true;
});

const removeMenuKey = controls.onPressed('jump', () => closeMenu());
```

A key held while its map is inactive reads down once the map is active again, without a press.

## Contexts and scenes

A map belongs to a context, which enables or suspends all of its maps at once:

- `GAMEPLAY`, the default: off during a scene load and while an editor view is open, and while
  the debug camera is on unless the map's `enabledInDebugCam` allows it.
- `DEBUG`: the debug keys. It runs in every view, editor views included, and is off during a
  scene load.
- Any other name is your own and behaves like `GAMEPLAY`: a menu turns `GAMEPLAY` off and its
  own context on with [`setActionContextEnabled`](api:setActionContextEnabled).

A switch made in a callback applies from the next key, button or gamepad event: the maps that
take an event are fixed when it arrives. So one key can open a menu in the gameplay map and close
it in the menu's map, and the press that opens it doesn't close it again.

A map with a `sceneId` is active in that scene only (an input map JSON's, in the scenes whose
JSON names it), and its `setEnabled` turns one map off. An
inactive map reads idle and calls nothing back; its `isActive()` tells whether devices drive it
now.

## The gamepad

Gamepads use the browser's standard mapping. Buttons are named by their position, not their
label: `SOUTH` is A on an Xbox pad and Cross on a PlayStation pad, `EAST` B or Circle. The
shoulders, triggers, sticks, d-pad, `SELECT`, `START` and `HOME` have names too
([`GamepadButtonName`](api:GamepadButtonName)). Stick axes are right and up positive.

- The pads are polled once a frame, and only while a map has a gamepad binding.
- `gamepadIndex` on a map reads one pad only (a split screen); by default it reads any, the
  furthest pushed for an axis.
- [`getConnectedGamepads`](api:getConnectedGamepads), [`onGamepadConnected`](api:onGamepadConnected)
  and [`onGamepadDisconnected`](api:onGamepadDisconnected) follow the pads.

::: tip Press a button to start
Chrome reports a gamepad only after a button on it has been pressed, so a "press any button"
prompt is the usual start screen.
:::

## The last used device

[`getLastInputDevice`](api:getLastInputDevice) is the device the player used last: the keyboard
and mouse, a gamepad (with its family) or touch.
[`onLastInputDeviceChange`](api:onLastInputDeviceChange) calls back when the player switches. A
game's button prompts follow it, so "[E] Talk" becomes "[X] Talk" the moment the player picks up
a pad:

```ts
import { getLastInputDevice, onLastInputDeviceChange } from 'aekasha';
import { setPromptDevice } from 'aekasha/ui';

setPromptDevice(getLastInputDevice());
const stop = onLastInputDeviceChange(setPromptDevice); // Call stop() on the scene's exit
```

- A key, a click, a touch or the wheel switch to their device; a mouse move switches only from
  touch, so a bumped desk doesn't take the prompts off the gamepad. A gamepad switches with a
  pressed button or a stick pushed past half way.
- A gamepad's `family` is `XBOX`, `PLAYSTATION`, `NINTENDO` or `GENERIC`: the labels on its face
  buttons, read from the pad's id by [`getGamepadFamily`](api:getGamepadFamily). Windows reports
  every XInput pad as an Xbox one.
- Before any input it's touch on a page without a fine pointer (a phone, a tablet), else the
  keyboard and mouse.
- The tracker starts with its first read or callback: its own listeners, apart from the bindings'
  and the maps', and a gamepad poll only while a pad is connected. An app that never asks bundles
  none of it. In an [embed](hub:examples/embed#the-options) it listens by the mount's `input` scope:
  the engine's container with `CANVAS`, nothing with `NONE`.

The [game UI](hub:features/ui-kit/game#input-prompts)'s input prompts are what it's for; the
[game HUD example](hub:examples/game-hud#prompts-that-follow-the-device) wires it in one line.

## Recording and replay

[`recordActions`](api:recordActions) records a map's samples, one frame per step in which an
action wasn't idle. The recording is plain data: save it as JSON, send it to a peer, or replay it.
[`playActionRecording`](api:playActionRecording) stands in for the map's devices until its last
step. By default each frame plays at the step it was recorded at, starting over when the step
goes back (a scene loaded again), so a run of a scene replays from its start: a ghost, a demo or a
test's input.

```ts
const recorder = recordActions(controls);
// ... later
const recording = recorder.stop();
playActionRecording(controls, recording); // The map's devices are ignored meanwhile
```

## Key, mouse and touch bindings

The device bindings under the action layer stay public:
[`createKeyBinding`](api:createKeyBinding), [`createMouseBinding`](api:createMouseBinding) and
[`createTouchBinding`](api:createTouchBinding). A binding is a callback on one device event, with
no sampling. Use them for what isn't an action: clicking or hovering a 3D object (a mouse
binding's `targets` are raycast), a pinch, or a tool that wants the raw event. Gameplay belongs on
action maps.

```ts
import { createKeyBinding, createMouseBinding } from 'aekasha';

createKeyBinding({
  id: 'toggleMap',
  type: 'KEY_DOWN',
  chord: [{ key: 'm' }, { key: 'Tab' }],
  fn: () => toggleMap(),
});
createMouseBinding({
  id: 'pickCrate',
  type: 'MOUSE_CLICK',
  button: 'LEFT',
  targets: () => crates, // Only these are raycast, never the whole scene
  fn: (_e, hit) => selectCrate(hit.object), // The closest hit
});
```

- The bindings are plain data like the maps', with their types on `aekasha`:
  [`KeyBinding`](api:KeyBinding), [`MouseBinding`](api:MouseBinding) and
  [`TouchBinding`](api:TouchBinding), each a union of one type per event (`KEY_DOWN` /
  `KEY_UP`, `KEY_HELD`; `MOUSE_CLICK`, `MOUSE_HOVER`, …), and [`KeyChord`](api:KeyChord).
- A binding is kept as given: `setKeyBindingEnabled` (and the mouse's and touch's) writes
  `enabled` on the object you passed.
- A `KEY_HELD` binding is called once per physics step while its chord is held (once a frame
  when physics doesn't step).
- A device adds its listeners with its first binding or map, so an app with no key binding and no
  map with a key bundles no keyboard code.

## Groups

A list of the controls (a [help view](#help-views), the debug key shortcuts dialog's App tab)
shows an app's actions and bindings by group. A map defines its groups, and each action names
one:

```jsonc title="player.inputMap.json"
{
  "groups": [
    { "id": "movement", "title": "Movement" },
    { "id": "combat", "title": "Combat", "description": "Weapons and abilities", "orderNr": 10 }
  ],
  "actions": {
    "move": { "type": "AXIS_2D", "name": "Move", "groupId": "movement" },
    "jump": { "type": "BUTTON", "name": "Jump", "groupId": "movement" },
    "fire": { "type": "BUTTON", "name": "Fire", "groupId": "combat" }
  },
  "bindings": {
    // ...
  }
}
```

A device binding can join a map's group:

```ts
createKeyBinding({
  id: 'toggleMap',
  type: 'KEY_DOWN',
  chord: { key: 'm' },
  fn: () => toggleMap(),
  name: 'Map',
  group: 'movement', // A map's group by id, or a definition of its own
});
```

- A group ([`InputGroupDef`](api:InputGroupDef)) has an `id` and a `title`, and optionally a
  `description`, an `orderNr` (lower first, default 0, then by title), an `icon` (a registered
  icon's name, shown in its heading), `collapsed` (it starts collapsed in a list) and `hidden`
  (its keys work but aren't listed).
- An action's `groupId` names a group of its map or of another map: a list merges the maps'
  groups by id (the gather warns about a `groupId` no input map JSON defines, which a code map
  or a binding still can). The first definition of an id wins, and a different one later warns in debug
  mode. A map's `getGroups()` returns its own.
- A device binding's `group` is a definition, or the id of a group a map defines.
- An action or binding without a group is listed with its map, so an app that defines none
  sees its controls as before.

The engine's debug key lists group their keys the same way (the
[debug suite's keys](hub:features/debug-suite#keys)).

## Help views

[`getInputHelp`](api:getInputHelp) reads the input map JSONs into the controls a help view lists:
one scene's (the maps its JSON names, then the app-wide ones, which are active there too), or
with no scene id the whole app's, each map with the scenes it belongs to. Its `groups` are the
groups its actions use, sorted, and each action has its map's default bindings. What's
`listed: false`, a `hidden` group's actions and the maps made in code aren't in it.

The UI kit's [`createInputHelpPage`](api:createInputHelpPage), on `aekasha/ui`, draws it as a
[controls page](hub:features/ui-kit/game#controls-pages): a section per group, then one per map
for its actions in no group, a row per action with a column per device.

```ts
import { getActionMap, getBindingOverrides, getInputHelp } from 'aekasha';
import { createInputHelpPage, openDialog } from 'aekasha/ui';

openDialog({
  id: 'controls',
  title: 'Controls',
  content: () =>
    createInputHelpPage({
      help: getInputHelp('level1'),
      getMap: getActionMap, // Without it, the page only shows the bindings
      onRebind: ({ mapId }) => {
        const map = getActionMap(mapId);
        if (map) saveRebinds(mapId, getBindingOverrides(map)); // Saved rebinds, below
      },
    }).cmp,
});
```

- A map that `getMap` returns shows its live bindings and is rebound through it
  (`setBindings`). A map it doesn't return (none given, another scene's map) shows the JSON's
  defaults, read-only: a help page, as on a loading screen.
- A key another action of the same context has asks to swap. `conflictGroup` widens that when
  two contexts are on together: a menu's key during play may not be one of the game's.
- `refresh()` reads the live maps again (a map came or went), and `setHelp` takes another help.
- The help is plain data, so a page of your own reads it as it is: a settings menu with a page
  per group, or one map's actions.

## Saved rebinds

A player's rebinds are kept as their differences from the defaults:
[`getBindingOverrides`](api:getBindingOverrides) returns each action whose bindings differ from
those the map was created with, with its whole list, and
[`applyBindingOverrides`](api:applyBindingOverrides) puts them back over the defaults. So a new
default in an update of the game reaches every player who didn't rebind that action.

```ts
import { applyBindingOverrides, getBindingOverrides, type BindingOverrides } from 'aekasha';

// After a rebind
localStorage.setItem('bindings.player', JSON.stringify(getBindingOverrides(controls)));

// In the scene file, on every visit: the load made the map anew, with the JSON's bindings
const saved = localStorage.getItem('bindings.player');
applyBindingOverrides(controls, saved ? (JSON.parse(saved) as BindingOverrides) : null);
```

- The overrides are plain data ([`BindingOverrides`](api:BindingOverrides): lists of bindings
  by action id), for the browser's storage, a save game or a player's profile on a server.
- `applyBindingOverrides` sets the map to its defaults with the overrides over them: an action
  they don't name gets its defaults back, and `null` resets the map. It sets only the actions
  that change, so a key held meanwhile stays down.
- It checks what it reads, since that comes from storage: an action the map no longer has (an
  update renamed it) and a list that isn't one are skipped, with a warning in the debug env, and
  a binding of the wrong kind is left out.
- A scene's maps are made anew by each of its loads: apply the overrides in the scene file. An
  app-wide map is made once, at the boot.
- They work on any map: the defaults are the bindings it was created with (its
  `getDefaultBindings`), a code map's too.

The [input help example](hub:examples/input-help) puts both together: a help page in a dialog,
the rebinds kept in the browser, and the HUD's prompts following them.

## Debug keys

The engine's debug keys are action maps in the `DEBUG` context, so they work while the loop is
paused. Each view has its own list (the Runtime view, the material editor, the animation editor, an editor
view of your own through `ViewDef.debugKeys`), and only the active view's keys run.
`AppConfig.debugKeyBindings` in `src/CONFIG.ts` rebinds a list's keys, turns them off, replaces
the list or adds your own (the [debug suite's keys](hub:features/debug-suite#keys)). A gameplay
binding on a Runtime view key's chord logs a warning in debug mode. The older `debugKeys` still
works, deprecated until engine 7.0.0.

## Fullscreen

Browsers go fullscreen only from a click or a key press, so a page can't start in fullscreen.
The engine's fullscreen functions, on `aekasha`, take the page's root fullscreen, or in an
[embed](hub:examples/embed) the mount's container: the HUD goes with the canvas, and a host page
never goes fullscreen whole.

```ts
import { isFullscreenAvailable, onFullscreenChange, toggleFullscreenAsync } from 'aekasha';

button.hidden = !isFullscreenAvailable(); // An iPhone, or an iframe without allow="fullscreen"
button.addEventListener('click', () => void toggleFullscreenAsync());
const stop = onFullscreenChange((on) => (button.textContent = on ? 'Exit fullscreen' : 'Fullscreen'));
```

- [`setFullscreenAsync`](api:setFullscreenAsync) and
  [`toggleFullscreenAsync`](api:toggleFullscreenAsync) resolve whether the engine is fullscreen
  afterwards. Called outside a click's or a key's handler, the browser refuses, and the engine
  warns.
- [`onFullscreenChange`](api:onFullscreenChange) also hears the browser's own exit (Escape), and
  returns the remover. [`isFullscreen`](api:isFullscreen) is the state now.
- `AppConfig.fullscreenOnFirstInput` goes fullscreen on the first click or key press after the
  page loads (Escape aside): `true` in every mode, or per mode, where a mode left out stays
  windowed (`{ prod: true }`: production only). It listens by the input scope, so an embed with
  `input: 'NONE'` never does.
- An installed web app (`"display": "fullscreen"` in its manifest) or a desktop shell opens
  fullscreen by itself, without the engine.
- In fullscreen, Escape leaves it and the page never sees that press, so a dialog doesn't close on
  it. With the [keyboard lock](#the-keyboard-lock) on Escape, a press reaches the page and holding
  Esc leaves.

In the debug env and prod test mode the on-screen tools have a fullscreen button, left of the play
tools. Switching between the two modes reloads the page, which leaves fullscreen.

## The browser's own shortcuts

The browser has keys and gestures of its own: F5 reloads, Ctrl+wheel zooms the page, a right click
on the canvas offers "Save image as…". `AppConfig.defaultBrowserBehavior` in `src/CONFIG.ts`
chooses which of them stay, by the ids of the [catalogue](#the-catalogue), per mode:

```ts
// src/CONFIG.ts
const config: AppConfig = {
  defaultBrowserBehavior: {
    RIGHT_CLICK_CANVAS: false, // No "Save image as…" on the canvas
    MOD_WHEEL_ZOOM: false, // Ctrl+wheel and the trackpad pinch don't zoom the page
    TOUCH_PINCH_ZOOM: false,
    F5: { prod: false }, // F5 still reloads in the debug env and prod test mode
  },
};
```

- `true`, or an id left out, keeps the browser's behaviour, and `false` makes the engine prevent
  it. An app that doesn't set the key prevents nothing and loads none of the code: the boot imports
  the prevention only when the current mode prevents something.
- The object form sets each mode on its own: `prod`, `prodTest` (`?isProdTest=true`) and `debug`
  (`?isDebug=true`). A mode left out keeps the behaviour.
- [`resolveBrowserBehavior`](api:resolveBrowserBehavior) returns the ids a config prevents in a
  mode: the boot's, and a [desktop shell's](#desktop-shells).

### What wins

- `true` never takes back a default something else prevents: a debug key's (F5 plays prod test
  mode), an active action map's bound key, a UI kit control's key. It means the engine doesn't
  prevent it for this setting, not that the key is unbound.
- A key pressed in a text field (a text input, a textarea, a select, an editable element) is never
  prevented, so typing, copy, paste and undo keep working in the HUD.
- The engine never stops an event: your bindings and maps see every key as before.
- `RIGHT_CLICK_CANVAS: false` prevents the canvas's menu always. Without it, the engine prevents
  it only while a binding or a map uses the right button.
- The wheel's scroll entries (`WHEEL_SCROLL`, `SHIFT_WHEEL`) act on the canvas only, so the HUD's
  panels still scroll; `MOD_WHEEL_ZOOM` acts anywhere. `DRAG_START` spares an element made
  `draggable="true"`. The touch, selection and callout entries are CSS classes on the page's root
  and the canvas.
- In an [embed](hub:examples/embed#the-options) the mount's `input` scope decides: with `CANVAS`,
  keys are prevented only while the canvas has focus and the mouse entries only on the canvas,
  and the host page keeps its overscroll; with `NONE`, nothing is prevented. The unmount takes
  every listener and class away.

::: warning Keyboard navigation
Preventing `TAB`, `SHIFT_TAB` or the arrows takes keyboard navigation away from the page: a player
who uses the keyboard alone can no longer reach the HUD's controls. The template prevents none of
them.
:::

### What a page can't block

Some keys stay the browser's or the OS's whatever the page does, and which ones differs by
browser. Chromium (Chrome, Edge) keeps the tab and window keys (Ctrl/⌘+W, T, N, Ctrl+Tab, …)
unless the [keyboard lock](#the-keyboard-lock) takes them; Firefox keeps most of them, and Safari
lets a page prevent all but Ctrl+Tab. Escape leaves fullscreen and pointer lock, and the OS keeps
its own keys everywhere (the Windows key, Alt+Tab, ⌘Tab, ⌘Space, Ctrl+Alt+Del).

The catalogue's browser columns say, for each behaviour, whether a page prevents it there. Setting
one the current browser keeps to `false` warns once in the debug env, naming it and what could
block it.

### The keyboard lock

`AppConfig.browserKeyboardLock: true` takes the keys marked "Keyboard lock" through Chromium's
Keyboard Lock API: while the engine is [fullscreen](#fullscreen), it locks the physical keys of
the entries `defaultBrowserBehavior` prevents, so the page gets them, and unlocks when fullscreen
ends. It works only in a fullscreen the page asked for, not the browser's own (F11).

```ts
const config: AppConfig = {
  defaultBrowserBehavior: { MOD_W: false, MOD_T: false, ESCAPE: false },
  browserKeyboardLock: true,
  fullscreenOnFirstInput: { prod: true },
};
```

- With `ESCAPE` locked, the player holds Esc to leave fullscreen (Chromium says so on screen),
  and a short press reaches the page.
- Firefox and Safari have no keyboard lock: there the option does nothing (a note in the debug
  env), and an entry is prevented only where the browser lets a page prevent it.

### Desktop shells

A desktop shell (Electron) can block most of what a page can't. The engine has no Electron code:
the catalogue ([`BROWSER_BEHAVIORS`](api:BROWSER_BEHAVIORS)) and the resolver are plain data on
`aekasha`, so the shell's main process reads the same `defaultBrowserBehavior` your `CONFIG.ts`
sets (it imports only types). Bundle the main process with the engine's aliases (electron-vite
takes a Vite config), so it keeps only those modules. A sketch, not tested in CI:

```ts
// The shell's main process
import { BrowserWindow } from 'electron';
import {
  BROWSER_BEHAVIORS,
  getBrowserBehaviorBlockable,
  isBrowserBehaviorOnPlatform,
  isMetaModPlatform,
  resolveBrowserBehavior,
  type BrowserPlatform,
} from 'aekasha';
import config from './src/CONFIG';

const platform: BrowserPlatform =
  process.platform === 'darwin' ? 'MACOS' : process.platform === 'win32' ? 'WINDOWS' : 'LINUX';
const isMetaMod = isMetaModPlatform(platform);

// The prevented keys a page can't prevent in Chromium (Electron's), the OS's aside
const blocked = resolveBrowserBehavior(config.defaultBrowserBehavior, 'prod')
  .filter((id) => isBrowserBehaviorOnPlatform(id, platform))
  .filter((id) => getBrowserBehaviorBlockable(id, 'CHROMIUM', platform) !== 'YES')
  .filter((id) => BROWSER_BEHAVIORS[id].shell !== 'NO')
  .flatMap((id) => BROWSER_BEHAVIORS[id].chords ?? []);

const win = new BrowserWindow({ width: 1280, height: 720 });
win.webContents.on('before-input-event', (event, input) => {
  const isBlocked = blocked.some(
    (c) =>
      c.code === input.code &&
      !!(c.ctrl || (c.mod && !isMetaMod)) === input.control &&
      !!(c.meta || (c.mod && isMetaMod)) === input.meta &&
      !!c.shift === input.shift &&
      !!c.alt === input.alt
  );
  if (isBlocked) event.preventDefault();
});
```

- `before-input-event` stops a key before the window's menu and the page see it, so the page
  doesn't get it either.
- Alt+F4, ⌘Q and ⌘W also close the window through the OS: its `close` event holds them
  (`event.preventDefault()`) until your own quit lets it close.
- The OS's keys (`shell: 'NO'` in the catalogue) are out of a shell's reach too.

### The catalogue

Every behaviour the engine knows, by the id `defaultBrowserBehavior` takes. A key's id names its
chord, `MOD_` being Ctrl on Windows, Linux and Android and ⌘ on macOS and iOS (as browsers assign
theirs). A behaviour whose chord differs per platform has an id per chord (back is `ALT_LEFT` and
`MOD_LEFT_BRACKET`), so an app can keep one and prevent another. The browser columns say whether a
page can prevent it there: Yes, No, or Keyboard lock (Chromium in fullscreen, with
`browserKeyboardLock`); a dash where the browser doesn't have it.
