Status: implemented (Phases 1-7)
Category: Input, Shortcuts, Key bindings
Blocks: _DONE_p771_app-input-bindings-gather.md (the binding groups, D10)
Related: `src/_engine/kernel/input/CLAUDE.md` (Input devices, Action maps), `src/_engine/debug/CLAUDE.md` (the default debug keys and the Debug key shortcuts dialog), `src/_engine/kernel/render/CLAUDE.md` (Views: Input)

# Browser Default Key and Mouse Behaviour Mapping and Key Binding Refactoring

## Goal

Two parts. They share a branch but not code, and each part's phases can land alone.

- **Part A: the browser's own behaviour** (device level, independent of p610's action layer).
  The app chooses, per mode (production, prod test, debug), which of the browser's built-in key
  and mouse behaviours stay. Examples: F5 reloads, Ctrl+wheel zooms the page, a right click on the
  canvas opens the image context menu. The choice is made in `AppConfig.defaultBrowserBehavior`,
  backed by a catalogue of every behaviour the engine knows, with what each browser lets a page do
  about it.
- **Part B: the engine's key lists** (on p610's action layer). Each view gets its own default debug
  key list: the Runtime view, the material editor, a later editor view, and production test mode.
  Only the active view's list is enabled. Each list can be overridden or opted out of from
  CONFIG.ts. A list carries its own grouping (group entries with a title, description and order),
  so a tab of the shortcuts dialog is built from the list alone, and app bindings group the same
  way. The shortcuts dialog becomes one key, `I`: it opens on the active view's tab and cycles
  Runtime → Material editor → App.

The app's bindings gathered at build and dev start, and an in-app help view built from them, are
p771's. That plan relies on this one's groups (D10).

## Notices and risks

- **Some shortcuts can't be blocked by a page at all.** Browsers keep the tab and window keys
  (Ctrl/⌘+W, T, N, Shift+N, Tab, Ctrl+1…9), quitting (Alt+F4, ⌘Q) and the Esc that leaves
  fullscreen or pointer lock. The OS keeps its own (Win, Alt+Tab, ⌘Tab, ⌘Space, Ctrl+Alt+Del).
  `preventDefault()` does nothing for these. Two partial ways out:
  - Chromium's Keyboard Lock API (`navigator.keyboard.lock`) lets a page receive some of them, but
    only while the page is fullscreen (D4).
  - A desktop shell (Electron) can block most of the browser-level ones in its main process from
    the same config data (D5).

  The OS-level keys stay out of reach everywhere. The catalogue says which is which (`blockable`),
  and setting a `NO` entry to `false` warns in the debug env.
- **No automated check can press a browser's own shortcuts.** Playwright's and CDP's synthetic keys
  are delivered to the page, not to the browser's accelerators. So whether Ctrl+P can be prevented
  in Firefox on Linux is a manual check. The catalogue's `blockable` column is filled by hand in
  the check scene (D7), and the Hub's table records each result with its date. The draft table
  below holds expectations, not results.
- **The ids are platform-neutral.** The prompt's `CTRL_R` style is replaced by `MOD_R`: Ctrl on
  Windows and Linux, ⌘ on macOS, which is how browsers assign their shortcuts. An entry whose
  chord differs per platform (back: Alt+← on Windows and Linux, ⌘[ on macOS) has an id per chord.
  The behaviour isn't merged under one id, so an app can keep one chord and block another, as the
  prompt's `F5: true, CTRL_R: false` example does.
- **CONFIG.ts can't import the default key lists.** The prompt sketched
  `runtimeView: { ...DEFAULT_RUNTIME_DEBUG_KEY_BINDINGS, … }`. That can't work: CONFIG.ts imports
  only types because the asset pipeline loads it in Node, and the lists' `fn`s import debug modules
  (spreading them would also pull debug code into a production build). So a list is configured by
  overrides by id plus a `replaceDefaults` opt-out (D9), the model `debugKeys` already uses.
- **Blocking keys has costs:**
  - Text fields are never blocked (D3), so typing, copy and paste keep working in the HUD.
  - Blocking Tab, Shift+Tab or the arrows takes keyboard navigation away from the page. The Hub
    page warns about it, and the template doesn't block them.
  - In an embed (`mountAekasha`, the `CANVAS` input scope) keys are blocked only while the canvas
    has focus, and the mouse entries only on the canvas. The host page keeps its own behaviour.

## Grounding (2026-12-03)

- **The engine's debug keys** (`src/_engine/debug/DefaultDebugKeyBindings.ts`, p610 Phase 5) are
  two lists of `KeyUpDownBinding` data with a `category` each (`DebugKeyCategory`: `DEBUGGER`,
  `CAMERA`, `LOOPS_AND_MODES`, `VIEWPORT`, `PROD_TEST`):
  - `DEFAULT_DEBUG_KEY_BINDINGS` becomes the `DEBUG` action map `aek:debugKeys`, with
    `AppConfig.debugKeys`' overrides applied by id.
  - The CONFIG.ts keys that add a key become `aek:appDebugKeys`.
  - `DEFAULT_PROD_TEST_KEY_BINDINGS` becomes `aek:prodTestKeys`.
  - `getDefaultDebugKeyBindings()` and `getDebugKeyChordLabel(id)` read the lists for the dialog,
    the drawer toggler's hint and the on-screen tools' tooltips.
- **`DEBUG` maps run in every view.** View-specific behaviour is coded inside the `fn`s: F1 and F5
  return when `!isRuntimeViewActive()`, `h` calls `toggleActiveViewDrawer()`, and F7 calls
  `toggleViewPlay()` (`kernel/render/Views.ts`). The material editor (`registerView` in
  `debug/editors/material/_dbg__MaterialEditor.ts`) is the only editor view and has no keys of its
  own. Its selector grid handles its own arrows (`_dbg__MaterialEditorSelector.ts`).
  `addViewChangeListener` runs after every finished switch. `ViewDef` has no key field.
- **The shortcuts dialog** (`debug/_dbg__DebugKeyShortcuts.ts`, p806 D10):
  - It has two tabs, `APP` ("App (current scene)") and `AEKASHA` ("Ækasha"); `DebugKeyShortcutsTab`
    is in `debug/DebugTools.ts`.
  - The engine tab lists the keys by `CATEGORIES` (a title and description per category), then the
    hard-coded `CONTEXT_SHORTCUTS`: the debug camera's drags and wheel, the gizmo's click and drag,
    and the ray tester's pick, which are rows that aren't bindings.
  - The App tab lists the current scene's key bindings and action maps' actions, a section per map.
  - `u` (`sc-open-app-key-shortcuts`) and `i` (`sc-open-engine-key-shortcuts`) open it on a tab.
    So do the Debug tools tab's two buttons, "Debug key shortcuts" and "App key shortcuts (current
    scene)" (`_dbg__DebugTools.ts`, with `withDebugKeyHint`).
- **`AppConfig.debugKeys`** (`kernel/config/Config.ts`) is `DebugKeyBindingConfig[]`. An entry with
  a default's id changes only the fields it gives, and `enabled: false` removes the key. Any other
  id adds a key, which needs `chord` and `fn`. Prod test keys can't be overridden.
- **Browser defaults the engine already prevents:**
  - The debug maps prevent their own keys' keydowns outside text fields (F1, F5, F7, F8, F9, F10 and
    Ctrl+S always).
  - An action map outside `DEBUG` prevents a bound key's press while active, but never with
    Ctrl, Alt or Meta held for a binding that ignores modifiers (copy, paste and back stay the
    browser's).
  - `MouseInput.ts`' `onContextMenu` prevents the canvas's context menu only while a binding or an
    action source uses the right button.
  - The UI kit handles its own controls' keys and `contextmenu` (`ui/overlays/ContextMenu.ts`). One
    example scene prevents the canvas's context menu by hand
    (`app/examples/gameHud/exampleGameHudView.ts`).

  Nothing covers an unbound key or gesture.
- **Metadata:** `ActionDef` (`kernel/input/ActionTypes.ts`) and `BindingMeta`
  (`InputSharedTypes.ts`) carry `name`, `description` and `icons`. Neither has a group.
- **Input scope** (`InputState.ts`): devices listen on the window (`WINDOW`), on the canvas
  (`CANVAS`, an embed) or not at all (`NONE`). Each registers its remover with
  `addInputListenerRemover`, and the mount's unmount calls `removeAllInputListeners()`.

## Decisions

### Part A: the browser's default behaviour

- **D1, the catalogue.** `kernel/input/BrowserBehaviors.ts` is pure data, with no DOM access at
  load. Each entry has:
  - `id`, typed by the `BrowserBehaviorId` union;
  - `trigger`: chords (`KeyChord`s, `MOD_` resolved per platform) or a gesture;
  - `platforms`: Windows, macOS, Linux, iOS, Android, or all;
  - `blockable`: `'YES'` (a page prevents it), `'KEYBOARD_LOCK'` (only through D4) or `'NO'`, with
    exceptions per browser where they differ;
  - `how`: how the engine prevents it — `KEYDOWN`, `KEYUP` (Alt's menu bar), `CONTEXTMENU`,
    `MOUSEDOWN`, `MOUSEUP` (the back and forward buttons), `WHEEL` (non-passive), `DRAGSTART`,
    `SELECTSTART` or `CSS` (a class on the canvas or root: `touch-action`, `overscroll-behavior`,
    `user-select`, `-webkit-touch-callout`).

  The descriptions and per-browser notes don't ship. They live in a debug module
  (`kernel/input/debug/_dbg__BrowserBehaviorNotes.ts`, for the warnings and the check scene) and
  in the Hub's table, generated from it.

  The draft catalogue follows. Its `blockable` column is the expectation, checked in Phase 2 and
  marked "verify" where it's uncertain.

  | Group | Ids (trigger) | Browser behaviour | Blockable (expected) |
  | --- | --- | --- | --- |
  | Function keys | `F1` | Help page (Chrome, Edge) | YES |
  | | `F3`, `SHIFT_F3` | Find next / previous | YES |
  | | `F5`, `SHIFT_F5`, `MOD_F5` | Reload, hard reload | YES |
  | | `F6` | Focus the address bar (the UI kit's window cycle key too) | YES (verify) |
  | | `F7` | Caret browsing prompt | YES |
  | | `SHIFT_F7` | Firefox Style Editor (p990's open check) | verify |
  | | `F10` | Menu bar (Windows, Linux) | YES |
  | | `F11` | Fullscreen | verify |
  | | `F12` | DevTools | verify (likely YES in Chromium, NO in Firefox) |
  | Reload and navigation | `MOD_R`, `MOD_SHIFT_R` | Reload, hard reload | YES |
  | | `ALT_LEFT`, `ALT_RIGHT` | Back, forward (Windows, Linux) | YES |
  | | `MOD_LEFT_BRACKET`, `MOD_RIGHT_BRACKET`, `MOD_LEFT`, `MOD_RIGHT` | Back, forward (macOS) | YES |
  | | `BACKSPACE` | Back (Firefox's `browser.backspace_action`, off by default) | YES |
  | | `ALT_HOME` | Home page | YES |
  | | `ESCAPE` | Stop loading; leave fullscreen or pointer lock | YES for the first, NO for the second (KEYBOARD_LOCK: hold Esc) |
  | Address bar and search | `MOD_L`, `ALT_D`, `MOD_K`, `MOD_E` | Focus the address or search bar | YES (verify) |
  | Page | `MOD_S`, `MOD_O`, `MOD_P` | Save page, open file, print | YES |
  | | `MOD_U` | View source | YES (verify) |
  | | `MOD_F`, `MOD_G`, `MOD_SHIFT_G` | Find, find next / previous | YES |
  | | `MOD_D` | Bookmark the page | YES |
  | | `MOD_PLUS`, `MOD_MINUS`, `MOD_0` | Page zoom | YES |
  | | `MOD_A`, `MOD_C`, `MOD_X`, `MOD_V`, `MOD_Z`, `MOD_Y`, `MOD_SHIFT_Z` | Select all, clipboard, undo / redo | YES (never in a text field, D3) |
  | | `MOD_H` | History (Windows, Linux); hide the app (macOS) | YES; NO on macOS |
  | | `MOD_J` | Downloads | YES (verify) |
  | | `MOD_SHIFT_B`, `MOD_SHIFT_O` | Bookmarks bar, bookmarks manager | YES (verify) |
  | | `MOD_SHIFT_DELETE` | Clear browsing data | verify |
  | DevTools | `MOD_SHIFT_I`, `MOD_SHIFT_J`, `MOD_SHIFT_C`, `MOD_ALT_I` (macOS) | DevTools panels (Chromium, Firefox) | verify |
  | | `MOD_SHIFT_K`, `MOD_SHIFT_E` | Firefox's console, network panel | verify |
  | Find as you type | `SLASH`, `APOSTROPHE` | Firefox's quick find | YES |
  | Scrolling | `SPACE`, `SHIFT_SPACE`, `PAGE_UP`, `PAGE_DOWN`, `HOME`, `END`, `ARROW_UP`, `ARROW_DOWN`, `ARROW_LEFT`, `ARROW_RIGHT` | Scroll the page (matters in an embed) | YES |
  | Focus | `TAB`, `SHIFT_TAB` | Move the focus | YES (an accessibility cost, see Notices) |
  | Menu bar | `ALT` | Firefox's and Edge's menu bar (Windows, on keyup) | YES |
  | Context menu | `CONTEXT_MENU_KEY`, `SHIFT_F10` | Open the context menu | YES |
  | Tabs and windows | `MOD_T`, `MOD_N`, `MOD_SHIFT_N`, `MOD_SHIFT_P` (Firefox), `MOD_W`, `MOD_F4`, `MOD_SHIFT_W`, `MOD_SHIFT_T`, `MOD_TAB`, `MOD_SHIFT_TAB`, `MOD_PAGE_UP`, `MOD_PAGE_DOWN`, `MOD_1` … `MOD_9` | New, close, reopen and switch tabs and windows | NO (KEYBOARD_LOCK in Chromium fullscreen: verify which) |
  | | `ALT_F4`, `MOD_Q`, `MOD_SHIFT_Q` (Linux Chrome), `MOD_M` (macOS) | Quit, close, minimise | NO (shell: D5) |
  | OS | `META`, `ALT_TAB`, `META_TAB`, `META_SPACE`, `CTRL_ALT_DELETE`, `PRINT_SCREEN` | The OS's keys | NO (KEYBOARD_LOCK reaches `META` and `ALT_TAB` on some systems: verify) |
  | Mouse | `RIGHT_CLICK_CANVAS` | The canvas's context menu ("Save image as…") | YES |
  | | `MIDDLE_CLICK_CANVAS` | Autoscroll (Windows); paste the primary selection (Linux) | YES |
  | | `BACK_FORWARD_BUTTONS` | The mouse's back / forward buttons (4, 5) navigate | YES (verify in Firefox and Safari) |
  | | `MOD_WHEEL_ZOOM` | Ctrl+wheel and the trackpad pinch zoom the page | YES |
  | | `WHEEL_SCROLL`, `SHIFT_WHEEL` | The wheel scrolls the page, Shift sideways (an embed) | YES |
  | | `DRAG_START` | Dragging an image or a selection out of the page | YES |
  | | `TEXT_SELECTION` | Click-drag and double-click select the HUD's text | YES |
  | Touch | `TOUCH_PINCH_ZOOM`, `DOUBLE_TAP_ZOOM`, `TOUCH_SCROLL` | Zoom and pan the page | YES (CSS `touch-action`) |
  | | `OVERSCROLL_NAVIGATION` | Pull to refresh, swipe back | YES (CSS `overscroll-behavior`) |
  | | `LONG_PRESS_CALLOUT` | iOS's long press callout, Android's context menu | YES (CSS and `contextmenu`) |

- **D2, the config.**
  `defaultBrowserBehavior?: { [id in BrowserBehaviorId]?: boolean | { prod?: boolean; prodTest?: boolean; debug?: boolean } }`
  on `AppConfig`:
  - `true`, or an id left out, keeps the browser's behaviour. An app that doesn't set the key
    behaves as today.
  - `false` makes the engine prevent it.
  - The object form sets each mode on its own, and a mode left out is `true`. The mode is `debug` in
    the debug env, `prodTest` in production test mode and `prod` otherwise (`IS_DEBUG_ENV`,
    `IS_PROD_TEST_MODE`).
  - `resolveBrowserBehavior(config, mode)`, a pure function on `aekasha`, returns the ids resolved
    to `false`. It is the boot's, and D5's for a desktop shell.
- **D3, the precedence.**
  - `true` never takes back a default that something else prevents: a debug key's F5, an active
    action map's bound key, or the kit's controls. It means "the engine doesn't prevent it for this
    map", not "unbind".
  - A key whose target is a text field (`input`, `textarea`, `select`, a contenteditable) is never
    prevented, so typing and the field's own clipboard and undo keep working.
  - `RIGHT_CLICK_CANVAS: false` extends `MouseInput.ts`' rule: always prevented on the canvas, not
    only while a right-button binding exists.
- **D4, the keys a page can't block.**
  - Setting a `NO` entry to `false` warns once in the debug env. The warning names the entry, the
    platforms, and the Hub's Electron recipe.
  - `KEYBOARD_LOCK` entries take a second opt-in, `AppConfig.browserKeyboardLock: true`. While the
    page is fullscreen (`fullscreenchange`), the engine calls `navigator.keyboard.lock(codes)` with
    the physical key codes (`KeyW`, `Escape`, `MetaLeft`) of the entries resolved to `false`, and
    unlocks on exit.
  - Keyboard Lock is Chromium only. Elsewhere the option is a no-op with a debug-env note.
  - Locking `Escape` turns the fullscreen exit into holding Esc. The Hub says so, and the check
    scene shows it.
- **D5, desktop shells (Electron).**
  - The engine has no Electron code or dependency.
  - The resolver (D2) and the catalogue's triggers (D1) are plain data. A shell's main process
    blocks what a page can't from them: `webContents`' `before-input-event` for the chords, and the
    window's `close` event for Alt+F4, ⌘Q and ⌘W.
  - The recipe is a section of the Hub's Input page (a snippet, not tested in CI).
  - The OS keys (`blockable: 'NO'` with `shell: 'NO'`) stay out of a shell's reach too.
- **D6, the runtime and the smallest build.**
  - The prevention is `kernel/input/BrowserBehavior.ts`. The boot `import()`s it only when the
    current mode resolves at least one entry to `false`, so an app that doesn't set the key loads
    none of it.
  - It adds its listeners by the input scope: on the window (`WINDOW`), on the canvas (`CANVAS`,
    keys only while the canvas has focus), or none (`NONE`). It registers its remover with
    `addInputListenerRemover`, so `mountAekasha`'s unmount removes it, and adds its CSS classes and
    removes them the same way.
  - The listeners:
    - keydown and keyup in the capture phase, the chords compiled once with `compileKeyChord` and
      the event read through `readKeyEvent` (no string or object made per event);
    - `contextmenu`, `mousedown`, `mouseup`, `auxclick`, `dragstart` and `selectstart`;
    - one non-passive `wheel` listener, added only when a wheel entry is `false`.
  - It never stops propagation, so the engine's bindings and maps see every event as before.
  - `yarn sbp`'s report confirms the module isn't in the first download of the template or the
    banner profile.
- **D7, verification.**
  - Unit tests, `kernel/input/BrowserBehavior.test.ts` (window and document stubbed, as in
    `InputScope.test.ts`), cover the resolver per mode, chord matching per platform (`MOD_`), the
    text-field rule, each scope's listeners and their removal, and the CSS classes.
  - The check scene `src/app/scenes/browserDefaults/` (an app scene, the manual matrix's tool):
    - a HUD list of every catalogue entry: its resolved setting, its `blockable`, and a live log of
      whether the page saw the event and prevented it;
    - toggles that switch an entry at runtime (through an `@internal` setter, the scene being debug
      tooling);
    - a fullscreen button of its own (D13's functions) for the keyboard lock, so every mode can
      try it (production has no on-screen tools);
    - the engine's debug keys off while the scene is open (`setActionContextEnabled('DEBUG',
      false)`, a switch to turn them on, put back on exit): in the debug env and prod test mode
      they take F1, F5, F7, F8, Ctrl+S and others, so pressing F5 played prod test mode instead of
      trying the reload.
  - The matrix is Chrome or Edge, Firefox and Safari on Windows, macOS and Linux (Safari on macOS
    only). It goes into the Hub's table with the date and the browser versions, and corrects the
    catalogue's `blockable` values.
  - The matrix also closes p990's item on Firefox and Shift+F7 (the main loop's debug key): remove
    that line from p990 in Phase 2.
- **D13, fullscreen** (added during Phase 2: the keyboard lock works only in a fullscreen the page
  requested, and switching between debug and prod test reloads out of it).
  - `kernel/render/Fullscreen.ts`, public on `aekasha`: `isFullscreenAvailable()`,
    `isFullscreen()`, `setFullscreenAsync(on)`, `toggleFullscreenAsync()` and
    `onFullscreenChange(fn)` (the remover). The element is the page's root in the full-page boot
    and the mount's container in an embed (the input scope's root), so the HUD goes with the canvas
    and a host page never goes fullscreen whole. A production app puts the toggle in its own HUD.
  - Browsers go fullscreen only from a click or a key press, so a page can't open in fullscreen.
    `AppConfig.fullscreenOnFirstInput?: boolean | { prod?; prodTest?; debug? }` (default false; a
    mode left out stays windowed, unlike `defaultBrowserBehavior`'s object form) goes fullscreen on
    the first click or key press after load (Escape aside), listening by the input scope (none in
    `NONE`). The boot `import()`s the module only when the mode asks for it. An installed web app
    (`"display": "fullscreen"` in its manifest) or a desktop shell opens fullscreen on its own:
    outside the engine.
  - The on-screen tools: a fullscreen group left of the play tools in the centred top row (the
    row's gap between them), in the debug env and prod test mode under the play tools' rule, not
    where fullscreen isn't available. Its label and icon follow the state ("Fullscreen" /
    "Exit fullscreen", Bootstrap Icons' `fullscreen` / `fullscreen-exit`), the browser's Escape exit
    included (`onFullscreenChange`).
  - The debug camera's tool and toast take Bootstrap Icons' `camera-video` (`cameraVideo`) in place
    of `aspectRatio`, which looked like the fullscreen icon. `aspectRatio` stays a built-in.
  - Without the keyboard lock, Escape in fullscreen leaves fullscreen and the page never sees it
    (a debug dialog doesn't close on it then). The Hub's Input page says so.

### Part B: the per-view key lists, their groups and the dialog

- **D8, a key list per view.**
  - The engine has a default list per view:
    - `RUNTIME_VIEW`: today's `DEFAULT_DEBUG_KEY_BINDINGS` without `u`.
    - `MATERIAL_EDITOR_VIEW`: written out in full even where its keys equal the Runtime view's (h,
      i, F7, Shift+F7, F8, F9, F10, §, undo and redo, the two saves), plus any key its on-screen
      tools have. F1, F5 and the o / p drop-downs are left out: the view has no debug camera, prod
      test button or scene and camera lists.
    - `PROD_TEST`: today's list, unchanged.
  - Each list is its own `DEBUG` context action map, `aek:debugKeys:<viewId>` (`aek:prodTestKeys`
    stays). A view change listener (`addViewChangeListener`, plus the boot's first state) sets only
    the active view's map enabled (`map.setEnabled`). So "only the active view's bindings are
    enabled" is the maps' own state, and the `isRuntimeViewActive()` checks inside the `fn`s go.
  - A later editor view brings its own list through `ViewDef.debugKeys?` (the same entry type as
    the engine's lists, D10). A view without one has no debug keys.
  - `markChordReserved` takes the map's id already. App bindings warn only against the Runtime
    view's chords, since app input runs only in the Runtime view.
  - A view switch between a key's keydown and its keyup runs neither view's `KEY_UP` key (the new
    map didn't see the press). It gets a test.
  - `getDebugKeyChordLabel(id, viewId?)` reads the active view's list by default.
- **D9, the CONFIG.ts keys.**
  - The new key is
    `debugKeyBindings?: { runtimeView?: DebugKeyListConfig; materialEditorView?: DebugKeyListConfig; prodTest?: DebugKeyListConfig; views?: { [viewId: string]: DebugKeyListConfig } }`,
    where `DebugKeyListConfig` is
    `{ replaceDefaults?: boolean; keys?: DebugKeyListEntryConfig[]; groups?: InputGroupDef[] }`.
  - The `keys` are overrides by id, as `debugKeys`' are: a default's id changes only the fields it
    gives (eg. just `chord`), `enabled: false` removes the key, and a new id adds a key, which needs
    `chord` and `fn`. `replaceDefaults: true` drops the whole default list, so only the given keys
    exist (the prompt's opt-out). `groups` adds groups or overrides the defaults' groups by id.
  - `debugKeys` stays as `@deprecated` (removal: engine 7.0.0, recorded in p990 when this plan is
    done). Its entries apply to every view's list where the id exists, and its new keys go into
    every view's list, which is what `DEBUG` does today. With both keys set, `debugKeyBindings`
    applies after `debugKeys`.
  - An override of a removed id (`sc-open-app-key-shortcuts`) warns in the debug env, naming its
    replacement (`I` cycles the dialog's tabs).
  - CONFIG.ts' comment shows one override per list. The template sets no override.
- **D10, groups and hints in the list.**
  - A list's entries are its keys, plus two kinds of entry that aren't bindings, so the list alone
    builds a dialog tab:
    - `{ type: 'GROUP', id, title, description?, orderNr?, icon?, collapsed?, hidden? }`. `orderNr`
      orders the groups (then the title). `icon` is a registered icon name shown in the heading.
      `collapsed` starts the group collapsed in the dialog. `hidden` keeps the group's keys
      working but unlisted, for internal keys.
    - `{ type: 'HINT', id, input: { keys } | { text }, name, groupId?, context? }`: a listed row
      that is never bound. The debug camera's drags, the gizmo's clicks and the ray tester's pick
      become hints in the lists, and `CONTEXT_SHORTCUTS` goes.
  - A key's `groupId` replaces `category`, and `DebugKeyCategory` goes (it is `@internal`). A key
    without a group is listed in an implicit "Other" group, last.
  - The engine's groups (Debugger, Camera, Loops and modes, Viewport helpers and tools, Production
    test mode) are one `@internal` constant that each default list includes.
  - The same model for the app's bindings:
    - a public type `InputGroupDef` (`{ id, title, description?, orderNr?, icon?, collapsed?, hidden? }`, on `aekasha`);
    - `ActionMapOpts.groups?: InputGroupDef[]` and `ActionDef.groupId?`;
    - `BindingMeta.group?: InputGroupDef | string` for a device binding (`createKeyBinding` and the
      others): an inline definition, or the id of a group a map defines.

    The first definition of an id wins, and a different second one warns in the debug env. A map's
    `getGroups()` returns its groups.
- **D11, the dialog.**
  - Its tabs, in this order: Runtime, Material editor, each later view with a key list (by its
    `orderNr`), then App (current scene). The view tabs are built from their lists alone (keys,
    groups and hints, with the live bindings' changes as today: rebound, unbound, disabled).
  - The App tab lists the scene's maps and bindings by group, merged by id across maps. An ungrouped
    action stays in its map's section, as today, so an app without groups sees no change.
  - The prod test keys are a group of the Runtime tab (prod test plays from the Runtime view). The
    dialog stays a debug env dialog.
  - `u` and the "App key shortcuts (current scene)" button go. The remaining button is "Key
    shortcuts", with its key hint by `withDebugKeyHint` ("Key shortcuts [I]").
  - `I` (`sc-open-key-shortcuts`, replacing `sc-open-engine-key-shortcuts`; the old id is accepted
    as an alias in overrides, with a warning) on a closed dialog opens it on the active view's tab.
    On an open dialog it selects the next tab and wraps from App to the first. The button opens on
    the active view's tab too. Escape closes, as now. A tab chosen with the mouse or the arrows is
    where `I` continues from.
  - `DebugKeyShortcutsTab` becomes `string`: a view id, or `'APP'`.
  - If the scene runner's `debugger` configuration shoots the dialog, its baselines are updated in
    Phase 5.
- **D12, versions.**
  - Engine minor: `defaultBrowserBehavior`, `browserKeyboardLock`, the fullscreen functions and
    `fullscreenOnFirstInput` (D13), the built-in icons `fullscreen`, `fullscreenExit` and
    `cameraVideo`, `debugKeyBindings`, the
    deprecation of `debugKeys`, `resolveBrowserBehavior`, `InputGroupDef` and the group fields, and
    `ViewDef.debugKeys`. The removed `u` key is a behaviour change of the debug tooling, not an API
    break.
  - App minor: the check scene, and CONFIG.ts' commented `defaultBrowserBehavior` example (a game's
    usual set: `RIGHT_CLICK_CANVAS`, `MOD_WHEEL_ZOOM` and `TOUCH_PINCH_ZOOM` set to `false`).
  - Toolkit: unchanged.

## Phases

Each phase is non-breaking and can be committed on its own. Phases 1-2 (Part A) and 3-5 (Part B)
don't depend on each other.

### Phase 1: The catalogue and the resolver — done

1. `kernel/input/BrowserBehaviors.ts`: the `BrowserBehaviorId` union and the entries from D1's
   table (triggers, platforms, `blockable`, `how`). Its notes go in
   `kernel/input/debug/_dbg__BrowserBehaviorNotes.ts`.
2. `AppConfig.defaultBrowserBehavior` and `browserKeyboardLock`, with JSDoc. `resolveBrowserBehavior`
   on `aekasha`.
3. Unit tests for the resolver and the `MOD_` triggers per platform. Nothing is prevented yet.

As built:

- The resolver and the config types are in their own module, `kernel/input/BrowserBehaviorConfig.ts`
  (`resolveBrowserBehavior`, `BrowserBehaviorMode`, `BrowserBehaviorSetting`,
  `DefaultBrowserBehaviorConfig`), so `Config.ts` and the boot import none of the catalogue. It takes
  the `defaultBrowserBehavior` object, not `AppConfig`: `resolveBrowserBehavior(config, mode)`.
- The catalogue is public on `aekasha` (for D5's shell recipe): `BROWSER_BEHAVIORS`,
  `getBrowserBehaviorChords(id, platform)` (`mod` resolved; returns `KeyChord`s, which have no
  `code`), `getBrowserBehaviorBlockable(id, browser, platform)`, `isBrowserBehaviorOnPlatform`,
  `isMetaModPlatform`, and the types `BrowserBehavior`, `BrowserChord`, `BrowserPlatform`
  (`WINDOWS | MACOS | LINUX | IOS | ANDROID`), `BrowserFamily` (`CHROMIUM | FIREFOX | SAFARI`),
  `BrowserBehaviorBlockable`, `BrowserBehaviorHow` (`KEYDOWN | KEYUP | CONTEXTMENU | MOUSEDOWN |
  MOUSEUP | WHEEL | DRAGSTART | SELECTSTART | CSS`), `BrowserBlockableException`. D5's recipe reads
  `BROWSER_BEHAVIORS`' chords for their `code`.
- An entry beyond D1's columns: each chord carries `code` (the Keyboard Lock and a shell take physical
  keys), `mod` for D1's `MOD_`; `browsers` (all when left out); `blockableExceptions` (per browser
  and platform: Firefox's DevTools keys and F12, macOS's ⌘H); `shell: 'NO'` for the OS keys.
- `CTRL_TAB` / `CTRL_SHIFT_TAB` replace D1's `MOD_TAB` / `MOD_SHIFT_TAB`: the next-tab chord is Ctrl
  on macOS too. `MOD_1`…`MOD_9` are an id each.
- macOS's and Firefox's own chords have their own ids: `MOD_SHIFT_BACKSPACE` (⌘⇧⌫, clear browsing
  data), `MOD_ALT_J` (Chromium's console), `MOD_ALT_C` (Elements, Firefox's inspector, Safari's
  console), `MOD_ALT_K` and `MOD_ALT_E` (Firefox's console and network panel, `NO`). Firefox's ⌘⇧J
  (browser console) on macOS isn't one: an entry can't limit its browsers per platform.
- The tab and window keys and `ESCAPE` are `KEYBOARD_LOCK` (expected: to be checked by Phase 2's
  matrix); every note the plan marked "verify" has `unverified: true` in the notes module.
- For Phase 2's matching: on macOS an Option chord's `key` is the composed character (⌥J gives ∆),
  so the `MOD_ALT_*` entries (and `MOD_ALT_I`) are matched by `code`.
- The notes' completeness test is `debug/_dbg__BrowserBehaviorNotes.test.ts` (a `_dbg__` module is
  imported statically only from `_dbg__*` files).

### Phase 2: The prevention, the check scene and the matrix — done

1. `kernel/input/BrowserBehavior.ts` (D6): the listeners by scope, the CSS classes, the remover, and
   the boot's `import()` when something resolves to `false`.
2. `MouseInput.ts`' context menu rule reads `RIGHT_CLICK_CANVAS` (D3).
3. The keyboard lock (D4) and the debug-env warnings for `NO` entries.
4. Unit tests (D7). `yarn sbp` and `yarn verify:embed` (the `CANVAS` scope).
5. Fullscreen (D13): the module, `fullscreenOnFirstInput`, the on-screen group, the icons.
6. The `browserDefaults` check scene. The manual matrix, its results written back into the
   catalogue's `blockable` values and the notes. p990's Shift+F7 line removed.

As built:

- `kernel/input/BrowserBehavior.ts` prevents the keys in the bubble phase, not D6's capture: the
  UI kit's game menus (`ui/game/SpatialNavigation.ts`) and its colour picker skip a key whose
  default is already prevented, so a capture-phase prevent took the arrows and Escape from them. A
  kit control that stops a key's propagation keeps it.
- Its own chord lookup instead of `compileKeyChord` / `readKeyEvent` (D6): a map by `key` holding
  both cases of a letter, and an Alt chord by `code`, so no string or object per event, and no
  import of `KeyboardInput.ts`.
- `MouseInput.ts` is unchanged (step 2): the module's own `contextmenu` listener prevents the
  canvas's menu for `RIGHT_CLICK_CANVAS`.
- The rules D1-D6 left open: the wheel's scroll entries on the canvas only, `MOD_WHEEL_ZOOM`
  anywhere in the scope (a non-passive window listener only for it, so the HUD's scrolling stays on
  the compositor); a drag of an element with `draggable="true"` kept; `OVERSCROLL_NAVIGATION` a
  no-op in the `CANVAS` scope (the host's); the CSS through one `<style>` element and classes
  (`aek-bb-*`) on the root (the mount's container in `CANVAS`) and the canvas, `touch-action`
  combined from the three touch entries; a text field (D3) is a text-entry `input` (not a checkbox
  or a button), a `textarea`, a `select` or a contenteditable; iOS is always `SAFARI` (WebKit).
- The `@internal` exports on `aekasha` for the check scene: `getBrowserPlatform`,
  `getBrowserFamily`, `getPreventedBrowserBehaviors`, `setPreventedBrowserBehaviors(ids, opts?)`,
  `isBrowserKeyboardLockOn` and `loadBrowserBehaviorNotesAsync` (the notes through the debug
  loader, prod test mode included).
- The debug env's warnings are `kernel/input/debug/_dbg__BrowserBehaviorWarnings.ts`.
- `yarn sbp`: `BrowserBehavior.js` is a lazy chunk (about 4.2 kB gzip) in the app and both embed
  profiles; the first download grew 0.1-0.3 kB (the resolver and the boot's call).
- The check scene (`src/app/scenes/browserDefaults/`): a kit table grouped by the notes' groups (one
  group outside the debug env and prod test mode), a switch per entry, the live log
  (`browserDefaultsEvents.ts`: its own matching, read after the dispatch, a second opinion on the
  engine's), a result per entry ("Not tried", "Blocked", "Browser acted") saved in localStorage
  (`AEK_browserDefaultsCheck`) by `<browser>/<platform>` with the scene's prevented set and lock,
  and "Copy results" (a Markdown table for the matrix).
- The matrix (2026-12-03): Chrome 157 and Firefox 161 on Windows, Chrome 139, Safari 26.5 and
  Firefox 158 on macOS, each with `browserKeyboardLock` on (the tab keys tried fullscreen). No
  Linux run. The runs are `BROWSER_BEHAVIOR_MATRIX_RUNS` in the notes module (for Phase 6's Hub
  table). What it changed in the catalogue (D1's table above stays the expectation):
  - `YES` where `NO` or "verify" was expected: `SHIFT_F7` (Firefox: p990's check, its line
    removed), `F12`, `MOD_SHIFT_I`, `MOD_SHIFT_J`, `MOD_SHIFT_C`, `MOD_ALT_I`, `MOD_ALT_C`,
    `MOD_SHIFT_K`, `MOD_SHIFT_E`, `MOD_ALT_K`, `MOD_ALT_E` (Firefox's DevTools keys), `MOD_H` and
    `MOD_M` on macOS, `ALT_F4` and `MOD_SHIFT_Q` on Windows (Linux stays `NO`, unchecked), `MOD_Q`
    in Safari.
  - The tab and window keys: `KEYBOARD_LOCK` confirmed in Chromium (without the lock, untried),
    and an exception each for Firefox and Safari, which have no Keyboard Lock (the `tab()`
    helper's two arguments). Firefox prevents `MOD_SHIFT_N`, `MOD_SHIFT_T` and `MOD_1`…`MOD_9` and
    keeps the rest; Safari prevents all but `CTRL_TAB` and `CTRL_SHIFT_TAB`. `MOD_SHIFT_P`
    (Firefox only) is plain `NO`; `ESCAPE` is `NO` in Firefox and Safari.
  - `F11` is Windows and Linux only (`NO`): macOS's browser fullscreen is ⌃⌘F, F11 the OS's.
  - `META`, `ALT_TAB` stay `NO`: Chromium's Keyboard Lock doesn't reach them on Windows.
  - `BACK_FORWARD_BUTTONS`: `NO` in Firefox (it navigated with no mouseup the page saw); Safari
    untried.
  - Every `unverified` mark is cleared but `SLASH`'s, newly set: Firefox's quick find opened on
    both platforms and the page didn't see the key. The likely cause is the matching, not the
    browser: the chord is `/` without Shift, and on a layout whose `/` needs Shift (Nordic,
    German) neither the engine nor the scene's log matches it. Open: match the find-as-you-type
    characters whatever Shift is.
  - The debug env's Keyboard Lock note (outside Chromium) now reads the entries' Chromium value,
    since Firefox's and Safari's are no longer `KEYBOARD_LOCK`.
  - Results the catalogue doesn't follow, to try again: Safari marked `META_TAB` and `META_SPACE`
    (OS keys) blocked, and Firefox on Windows `META`, with no event seen by the page. Safari's
    "Page saw" column is empty for its keys because the scene's log isn't saved across a reload
    (the results are).

### Phase 3: The per-view key lists and `debugKeyBindings` — done

1. Split `DEFAULT_DEBUG_KEY_BINDINGS` into the Runtime and material editor lists (D8). A map per view,
   enabled by the view change listener. The view checks inside the `fn`s removed.
2. `debugKeyBindings` with `replaceDefaults`, and `debugKeys` as the deprecated shim (D9). Prod test
   keys become overridable.
3. `ViewDef.debugKeys`. `getDebugKeyChordLabel` per view.
4. Tests: the enabled map per view, a switch mid-key, the overrides and `replaceDefaults`, the
   deprecated key's mapping.

As built:

- The lists (`debug/DefaultDebugKeyBindings.ts`): every key is a named constant, and each list
  names every key it has (`RUNTIME_VIEW_DEBUG_KEY_BINDINGS`, `MATERIAL_EDITOR_VIEW_DEBUG_KEY_BINDINGS`,
  by view id in `VIEW_DEBUG_KEY_BINDINGS`). F7 is two definitions with one id
  (`sc-toggle-app-pause`): the Runtime view's toast says "App loop", the editor's "View".
  `MATERIAL_EDITOR_VIEW_ID` moved to the thin `debug/MaterialEditor.ts` (the stage module
  re-exports it), so the key module imports no `_dbg__` module.
- `u` stays in the Runtime list until Phase 5, which removes it with its button. D9's warning for
  an override of a removed id goes there too (`u`, and the `sc-open-engine-key-shortcuts` alias).
- The material editor keeps the browser's F1 and F5 off (they were prevented there before, their
  `fn`s calling `preventDefault` before the view check): a prevent-only entry
  `sc-prevent-runtime-view-f-keys` in its list. Phase 4 puts it in a `hidden` group.
- The maps are `aek:debugKeys:<viewId>` (`getDebugKeysActionMapId`, `DEBUG_KEYS_ACTION_MAP_ID_PREFIX`,
  both `@internal`); `aek:debugKeys` is gone. The view change listener sets only the active view's
  map enabled, so an app's `setEnabled(false)` on one is undone by the next switch (the `DEBUG`
  context's switch still works). The previous view's map stays on until a switch has finished
  (`addViewChangeListener`), so F1 and F5 still run during a switch's `onEnter` out of the Runtime
  view.
- A map that's off still follows the held keys, so a map enabled mid-key saw the release of a
  press it never saw, as a release. A `KEY_UP` key runs only when its map saw the press since the
  last finished view switch (a count in `createDebugKeyMap`), the app's `debugKeys` map's too.
- `markChordReserved(id, chord, mapIds?)` takes a list of maps (was one id): the Runtime view's
  chords are reserved for every view's map, so a view map sharing them doesn't warn; reserved again
  before each new view map. App bindings warn only against the Runtime view's chords.
- `debugKeyBindings` (D9): `DebugKeyBindingsConfig`, `DebugKeyListConfig`
  (`{ replaceDefaults?, keys? }`; `groups` is Phase 4's) and `DebugKeyListEntryConfig` on
  `aekasha/debug`. One resolver per list (`resolveDebugKeyList`): the defaults, each changed by the
  first `debugKeys` entry of its id, then the `debugKeyBindings` entries (the named key, then
  `views[id]`; the later's fields win), `enabled: false` removed, then the new ids in their order
  (without `chord` or `fn`: skipped with a warning naming the list). `replaceDefaults` keeps only the
  listed keys, an entry with a default's id bringing that default (with its fields changed). The
  maps, `getDebugKeyChordLabel` and the dialog's engine rows read the resolved lists
  (`getConfiguredViewDebugKey`, `getConfiguredProdTestKey`, `@internal`).
- `debugKeys` is `@deprecated` (the key and `DebugKeyBindingConfig`; removal engine 7.0.0). Its
  overrides apply to every view's list that has the id; its new keys stay in `aek:appDebugKeys`
  (every view: D9's "every view", and a key on a reserved chord still warns). It never reaches the
  prod test keys, which `debugKeyBindings.prodTest` now overrides. The template's CONFIG.ts drops
  `debugKeys: []` for a commented `debugKeyBindings` example, one override per list.
- `ViewDef.debugKeys?: readonly KeyUpDownBinding[]` (Phase 4 widens the entry type): the view's map
  is made on its first switch (a view registered after the boot, from a feature's `onDebug`), again
  when the view was registered anew with another list, once per list otherwise (an app's change of
  the map stays). `registerDefaultDebugKeyBindings` resets that state, so a second call makes the
  maps again.
- `getDebugKeyChordLabel(id, viewId = active view)`: the view's configured list, then the prod test
  list; '' for a key the view's list hasn't. The scene drawer's toggler and the Debug tools tab pass
  `RUNTIME_VIEW_ID`. The on-screen toolbar's group signature includes each tool's chord, so a
  switch refreshes a tooltip whose key a view rebinds.
- The shortcuts dialog until Phase 5: the Ækasha tab lists the Runtime list (`getDefaultDebugKeyBindings(viewId?)`,
  Runtime by default) and reads the Runtime map; in an editor view that map is off by design, so
  its "Disabled by app" note reads the `DEBUG` context there. Keys `debugKeyBindings` adds aren't
  listed, and the "Set in CONFIG.ts, same as the default" note went (a row compares the configured
  key with the default).
- Phase 6's docs to update: the Hub's Input and Debug suite pages and `readme.md` still name
  `debugKeys`; `debug/CLAUDE.md` names `aek:debugKeys`.

### Phase 4: Groups and hints — done

1. The `GROUP` and `HINT` entries, `groupId` replacing `category`, and the engine's group constant
   (D10).
2. `InputGroupDef`, `ActionMapOpts.groups`, `ActionDef.groupId`, `BindingMeta.group` and
   `getGroups()`.
3. Tests: group resolution, the first-definition rule, hidden groups.

As built:

- The list entry types are on `aekasha/debug`: `DebugKeyListEntry` (the union), `DebugKeyEntry`
  (`KeyUpDownBinding` plus `groupId`), `DebugKeyGroupEntry` (`InputGroupDef` plus `type: 'GROUP'`),
  `DebugKeyHintEntry` (`input: { keys } | { text }`, `name`, `groupId?`, `context?`) and
  `DebugKeyGroupConfig`. `ViewDef.debugKeys` takes `DebugKeyListEntry[]` (an `import type` of the
  debug module from `Views.ts`).
- The engine's groups are `ENGINE_DEBUG_KEY_GROUPS` (`@internal`), ids `aek:debugger`,
  `aek:camera`, `aek:loopsAndModes`, `aek:viewport`, `aek:prodTest`, `aek:pointer` (the hints, was
  the dialog's "Pointer and context" section) and `aek:internal` (`hidden`: the material editor's
  `sc-prevent-runtime-view-f-keys`). Each list, the prod test one too, spreads it; a group with no
  key or hint isn't listed.
- The hints: the orbit camera's drags and wheel and the axes gizmo's click and drag in both views
  (the material editor's name its view camera), the ray tester's pick and its Escape in the Runtime
  view. `CONTEXT_SHORTCUTS` and the dialog's `CATEGORIES` are gone; `DebugKeyCategory` and
  `DefaultDebugKeyBinding` too.
- `DebugKeyListConfig.groups` (D9): a default group's id changes the fields it gives, a new id
  adds a group, which needs `title` (else skipped with a warning naming the list). No removal and
  no `replaceDefaults` for groups or hints: `replaceDefaults` drops keys only. A key's `groupId`
  is an override field like any other, so CONFIG.ts can move a key to another group.
- A list resolves to `DebugKeyList` (`{ keys, groups, hints }`, `@internal`):
  `getDefaultDebugKeyBindings(viewId?)` returns one for `debug` and `prodTest`, and
  `getConfiguredViewDebugKeyList(viewId)` / `getConfiguredProdTestKeyList()` the configured ones,
  for Phase 5's tabs. A view's own list's groups go through the first-definition rule, warning
  (naming the view) where its map is made.
- The rule is `kernel/input/InputGroups.ts` (`@internal`): `addInputGroups(into, groups, where?)`
  (first wins, a different one warns in the debug env when `where` is given), `isSameInputGroup`,
  `sortInputGroups` (`orderNr`, default 0, then `title`).
- `createActionMap` resolves `groups` once (warning `action map "<id>"`); `getGroups()` returns
  them in the order given, each id once. The debug key maps carry their list's groups and each
  key's `groupId` on its action, so the maps describe themselves as an app's do.
- `BindingMeta.group` is `InputGroupDef | string`, stored as given: nothing reads it until Phase
  5's App tab, which merges the maps' groups and the bindings' inline ones by id.
- The dialog's engine tab (until Phase 5) builds its sections from the Runtime and prod test
  lists' groups (sorted, hidden ones left out, an unknown or missing `groupId` under "Other",
  last), each key's group as configured.
- Tests: `InputGroups.test.ts`; "groups" in `Actions.test.ts`; "groups and hints in the lists" in
  `DefaultDebugKeyBindings.test.ts` (the maps' groups and `groupId`s, the hints, the hidden group,
  CONFIG.ts' groups, a view's own groups and hints); the dialog's CONFIG.ts groups, "Other" and a
  hidden group in `_dbg__DebugKeyShortcuts.test.ts`.
- Phase 6's docs to update: `debug/CLAUDE.md` still says "give a new default key a `category`".

### Phase 5: The dialog — done

1. Tabs per view plus App, built from the lists. The App tab by groups (D11).
2. `I` opens on the active view's tab and cycles. `u` and its button removed. The button renamed.
3. The scene runner's debugger shots updated if the dialog is in them.

As built (step 1):

- The tabs are `getDebugKeyListViews()` (`DefaultDebugKeyBindings.ts`, `@internal`): the Runtime
  view (`RUNTIME_VIEW_BUTTON`), then each registered editor view with a list (the engine's or its
  `ViewDef.debugKeys`) in `getViews()`' order, each tab with its view's title and icon; then App.
  A view without a list has no tab, and the dialog opens on the Runtime tab there.
- `DebugKeyShortcutsTab` is `string` (a view id or `'APP'`), and `openDebugKeyShortcutsDialog(tab?)`
  defaults to the active view's tab. `i` and the "Debug key shortcuts" button call it without a tab;
  `u` still opens App until step 2 removes it.
- A view tab (`getViewSections`): its default keys, each with CONFIG.ts' and app code's changes as
  before (the view's own map, `aek:debugKeys:<viewId>`; a view whose map isn't made yet shows the
  configured list without the app-code notes), then the keys CONFIG.ts adds (badge "Added", note
  "Added in CONFIG.ts (debugKeyBindings)."), then the hints. The Runtime tab adds the prod test
  keys and their added keys. An editor view's tab notes sharing only with the deprecated
  `debugKeys` map (`aek:appDebugKeys`, every view): app input runs only in the Runtime view.
- The sections are a kit accordion per tab (`multiple`, level 4), every group open but a
  `collapsed` one, a group's `icon` in its header. For it the accordion got `AccordionItem.icon`
  (raw HTML, as the tabs'; `.aekAccordion__icon`), with the Hub's demo, texts and test.
- The App tab (`getAppSections`): the groups of the scene's maps (`getGroups()`) and key bindings'
  inline `group`s merged by id (first wins, no warning here: the maps warn where they're made). A
  row whose action's `groupId` or binding's `group` names one of them goes in its group's section
  (a scope badge, "This scene" or "All scenes"; a hidden group's row nowhere); the rest stay in the
  scope sections. Without grouped rows the tab is as before; with some, the empty scope sections
  are left out (the scene's kept while it notes other scenes' keys). The group sections come first.
- Phase 6's docs to update: `debug/CLAUDE.md`'s dialog lines (two tabs, `category`, `u` / `i`)
  and the Hub's Debug suite page's dialog.

As built (steps 2-3):

- `I` is `sc-open-key-shortcuts` ("Open the key shortcuts on this view's tab (open: the next
  tab)") in both views' lists, calling `cycleDebugKeyShortcutsDialog()` (`DebugTools.ts`, its
  `_dbg__` module's): closed, it opens on the active view's tab; open, it selects the next of the
  dialog's tabs (from the selected one, whichever way it was chosen), wrapping, and focuses that tab
  when the focus was in the dialog or nowhere (the old panel is built again). The dialog keeps its
  `Tabs` handle while open (`openTabs`, cleared by its content's removal).
- `u` and the "App key shortcuts (current scene)" button are gone. The button is "Key shortcuts
  [I]", and the dialog's title is "Key shortcuts" too.
- The old ids (`RENAMED_DEBUG_KEY_IDS`, `REMOVED_DEBUG_KEY_IDS` in `DefaultDebugKeyBindings.ts`):
  an override of `sc-open-engine-key-shortcuts` changes `sc-open-key-shortcuts` and warns "now
  …: applied to it; rename it"; one of `sc-open-app-key-shortcuts` is skipped with a warning naming
  `I`. Both in `debugKeyBindings` (warned once per list, where its map is made, through the
  resolve's `OnSkip`, now also `REMOVED` / `RENAMED`) and the deprecated `debugKeys` (warned once,
  in `registerDefaultDebugKeyBindings`; the lists' resolves rename them quietly).
- The scene runner (`scenes.config.ts`, `testDebugScene`'s `debugger`): `keysAekasha` is
  `keysRuntime` (pressing "Key shortcuts [I]"), and `keysApp` presses it, then the "App (current
  scene)" tab. Both shots are new baselines. The runner (`sceneDebugger.ts`' `runOpenerAsync`)
  now shoots the windows of the last press that opened any, so a later press may act in them
  (the tab); before, a press that opened nothing left none to shoot.
- The `u` key's mentions on the Hub went with it: the physics and sky box walkthroughs, the Input
  guide and the Debug suite's key table now name `i` and the App tab.
- To record on the branch: the `testDebugScene` debugger shots (`drawer.debugToolsControls`,
  `window.keysRuntime`, `window.keysApp`; `window.about` differs by its version numbers only) and
  the accordion's `yarn verify:ui` screenshots (its demo's icons).

### Phase 6: Hub and docs — done

1. The Hub's Input page: the browser defaults (the catalogue table with the matrix's results and
   dates, the precedence, the accessibility note, the keyboard lock, the Electron recipe), fullscreen
   (D13: the functions, `fullscreenOnFirstInput`, Escape without the lock) and binding groups. The Debug suite page: the per-view key lists, `debugKeyBindings`, and the dialog.
2. The nested `CLAUDE.md` files: `kernel/input/` (the browser behaviour module, the groups),
   `debug/` (the default debug keys, the dialog, the on-screen fullscreen group and the debug
   camera's icon), `kernel/render/` (Views: Input; F1 and F5 are
   no longer `fn` checks).
3. `readme.md` (the new CONFIG keys). `yarn hub:build`.

As built:

- The Hub's catalogue table is a generated section (D1), `devTools/hub/generated/browserBehaviors.ts`
  (`createBrowserBehaviorsSection`, test `devTools/hub/browserBehaviors.test.ts`): the slot
  `generated-browser-behaviors` of `features/input/`, between its `guide` slot and a new
  `reference` slot (Key APIs and Read more moved there). The matrix's runs as a line, then an h4
  and a table per catalogue group: the id, the keys (per the platforms' style), what the browser
  does with its note, where, and a column per browser family from `getBrowserBehaviorBlockable`
  (a value per platform where they differ, a dash where the browser lacks it). It imports the
  catalogue and the notes by path (added to `devTools/engineImports.test.ts`' list), so they're
  Vite config dependencies: an edit to either restarts the dev server.
- The Input page's sections: Groups, Debug keys (rewritten), Fullscreen, and The browser's own
  shortcuts (What wins, a keyboard navigation warning, What a page can't block, The keyboard lock,
  Desktop shells: the heading the debug env's warning names, The catalogue). Its `aek:covers`
  names `kernel/input/CLAUDE.md`'s new `## Browser behaviours`.
- The Debug suite page's Keys: the Runtime view's table (`§` added), the material editor's and
  prod test mode's lists, The key shortcuts dialog, Change the keys (`debugKeyBindings`; a
  CONFIG.ts key's `fn` can use only what the page has, since CONFIG.ts imports types only), Keys
  for an editor view (`ViewDef.debugKeys`). The Viewports page's `registerView` bullet links it.
- Beyond step 2's list: `kernel/init/CLAUDE.md` (the boot's two lazy imports), `devTools/hub/CLAUDE.md`
  (the generated section) and the root `.claude/CLAUDE.md` (the `h` line's `debugKeyBindings`, the
  input map line).
- `readme.md`: the Input line's groups, two features (the browser's own shortcuts, fullscreen), a
  Debug suite bullet (debug keys per view and the dialog), and the config example's
  `debugKeyBindings` and `defaultBrowserBehavior`.
- `yarn hub:build` warns, as before Phase 6: the six check-scene functions on `aekasha` tagged
  `@internal` (Phase 2's), and the search index over its 450 KiB limit (783 KiB).

### Phase 7: Versions and done — done

`package.json` (D12), `CHANGELOG.md` (Engine, App), `yarn checkVersions --against main`. Add the
removal of `debugKeys` (engine 7.0.0) to p990. Mark the plan done.

As built:

- Engine 6.35.0 → 6.36.0 (and the project version), app 1.43.0 → 1.44.0, toolkit 3.10.0 kept (no
  `src/toolkit/` file changed). The changelog's entry has Engine, App and Project sections.
- p990 has a new section, Engine 7.0.0 removals: `debugKeys` and the three earlier deprecations
  marked for the same major that it didn't list (p072's `inTheAirDiminisher`, p057's sky box
  `env.size` 64 and 128, p377's streaming far `instances`).
- CONFIG.ts' commented example is the matrix runs' set, in place of D12's: `browserKeyboardLock`,
  `fullscreenOnFirstInput: { prodTest: true }` and `defaultBrowserBehavior` with
  `RIGHT_CLICK_CANVAS`, `MOD_WHEEL_ZOOM`, `MOD_A`, `MOD_S`, `MOD_P`, `MOD_D` and `MOD_W` `false`
  (`TEXT_SELECTION: true`).

## Branches and PRs

One branch, `p770_browser-default-key-mouse-mapping-and-key-refactoring`, into `main`, with one PR when Phase 7 is done.
If Part A is wanted earlier, Phases 1-2 can be their own PR from the same branch, with their own
version bump. Decide at the end of Phase 2.

## Verification

- `yarn test`: the resolver, the matching, the scopes, the per-view maps and the overrides.
- `yarn verify:scenes` and `yarn verify:baselines` (nothing of the debug notes in a production
  build). Record the scene baselines on `main` before the branch's first run.
- `yarn sbp`: the browser behaviour module outside the first download.
- `yarn verify:embed`: the `CANVAS` scope, and no host style changed by the CSS classes.
- By hand: the `browserDefaults` scene in each browser of the matrix, and the dialog in both views.

## Open questions

None block the plan. Phase 2's matrix may move entries between `YES`, `KEYBOARD_LOCK` and `NO`,
which changes the table and the warnings, not the design.
