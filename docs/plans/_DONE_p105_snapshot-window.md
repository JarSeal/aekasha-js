Status: implemented (Phases 1-6)
Category: Snapshot, Debugger
Related: `src/_engine/kernel/render/CLAUDE.md` (Snapshots), `src/_engine/debug/CLAUDE.md` (the Æ menu, the debug keys, the dev files), `hub/CLAUDE.md` and `hub/pages/project/aekasha/hub-authoring/guide.md` (Hub images)

# Snapshot Window

## Goal

- **One snapshot tool for every scene and view.** A draggable debugger window with the snapshot's
  settings and a Take button, opened from the Æ menu ("Take snapshot…") or Ctrl+Enter / ⌘Enter.
  With the window open, the same key takes the snapshot.
- **A save location that sticks.** A folder picked on disk, which can be set as the default for
  every session; Downloads where the browser can't pick one; the scene's Hub image as a
  destination of its own.
- **No snapshot tabs in scenes.** The app's scene-scoped "Hub" tab goes; its per-scene settings
  (the banner's transparent background, the homepage hero's size) become two registrations.

## Notices and risks

- **The save location is a browser permission, not a path.** A page can't write to a path it
  names. The picked folder is the File System Access API's `showDirectoryPicker()`: Chrome and
  Edge on desktop (the Windows Chrome on WSL2 too), not Firefox, Safari or Android Chrome. Those
  save to Downloads, and the window says why. The API gives the folder's name, never its full path,
  so the window shows only the name. The handle is kept in IndexedDB. A new session may need the
  permission again (`requestPermission`, which needs a user gesture: the Take press or the key's
  keydown counts as one).
- **The dev files stay as they are.** A free folder through the dev files would need a new
  writable root, and so a wider write surface on a LAN-listening server. Only the Hub image
  destination uses them, inside `src/app/` as today.
- **Ctrl/⌘+Enter is the kit's multiline "write" chord** (`TextField`). Outside the window the key
  does nothing while a text field has the focus. Inside the window it blurs the field first (so a
  typed size is written, as the save keys do), then takes the snapshot. Pages have no browser
  default for Ctrl+Enter.
- **Another aspect shows another frame.** A snapshot sets the camera's aspect to its own, so a
  perspective camera keeps its vertical field of view: a wider image shows more at the sides than
  the canvas, a narrower one less. Phase 4's framing guide shows it; without it the thumbnail is
  the check.
- **Large sizes cost GPU memory.** 8192² through the direct path is a HalfFloat target plus MSAA:
  about 0.5 GB without samples, around 2 GB with 4. The window shows the estimate and lowers the
  default samples past 4K. The user can still raise them.
- **The Hub image's path rule moves into the engine.** `<sceneFile's folder>/<sceneId>.hub.png`
  under `src/app/` is today in the app (`getHubImagePath`) and in `devTools/hub/scenes.ts`. The
  engine's debug module takes the app's copy; both keep tests on the same cases, so they can't drift.
- **Debug env only.** The window, its key and the Æ menu item exist where the Æ menu does. Nothing
  reaches a production build (all `_dbg__`, loaded on the first open; `yarn verify:baselines`'
  production debug check covers it).

## Grounding (2026-12-03)

- `takeSnapshotAsync({ width, height, scene?, camera?, postFx?, hideDebugHelpers?, transparent?,
  samples? })`, `MAX_SNAPSHOT_SIZE` 8192, samples default 4 when the renderer antialiases. The
  PostFX path runs only for the root scene with the active camera. By default it shows the current
  view's scene and camera, so it works in editor views.
- `snapshotToBlobAsync` (PNG, WebP, JPEG); the dev files' `encodePNG` (byte-exact PNG),
  `writeDevFiles`, `getDevFilesStatus` (`aekasha/debug`).
- The Æ menu: `debug/_dbg__OnScreenTools.ts` (`createMenu`, items read on every open,
  `disabledReason`); the save keys `sc-save-scene` / `sc-save-specific` in
  `debug/DefaultDebugKeyBindings.ts` (a `KEY_DOWN` chord pair ctrl / meta, `category: 'DEBUGGER'`);
  `getDebugKeyChordLabel` for hints.
- Windows: the UI kit's `registerDraggableWindowKind` / `openDraggableWindow`, `keepInViews`.
- The Hub tab: `src/app/examples/_dbg__exampleHub.ts` (`saveHubImageAsync`, `HUB_IMAGE_SIZES`:
  CARD 1600 × 1000, HERO 1560 × 960; `OTHER_HUB_SCENES`, `TRANSPARENT_HUB_SCENES`,
  `SCENE_IMAGE_SIZES`), registered in `src/index.ts`'s debug block.
- Docs naming the Hub tab: `hub/CLAUDE.md` (Hub images), `hub/pages/project/aekasha/hub-authoring/guide.md` (Hub
  images steps, the warnings table), `hub/pages/features/debug-suite/guide.md`,
  `hub/pages/features/rendering/guide.md`, `hub/pages/examples/quick-start/setup.md`.

## Decisions

### D1: The window

- One window of a kit window kind `snapshot` (`debug/snapshot/_dbg__SnapshotWindow.ts`, the kind
  registered at the module's load, `keepInViews: true`; position and size kept as the kit keeps
  them). Rows are a property grid of the kit's fields, compact density, like the drawer's panes.
- Opened by the Æ menu's "Take snapshot…" (after "Save specific data…", before the separator; its
  hint the key's chord) and by the key. Opening focuses the Take button. Escape closes it (the
  kit's stack).
- `debug/Snapshot.ts` is the thin entry (`openSnapshotWindow`, `@internal`, the menu's and the
  key's), loading the `_dbg__` module through the debug loader on the first open.

### D2: The key

- `sc-snapshot`: Ctrl+Enter / ⌘Enter, `KEY_DOWN`, `category: 'DEBUGGER'`, in `aek:debugKeys`
  (rebindable through `AppConfig.debugKeys`, its chord reserved like the other engine keys).
- Window closed: opens it. Window open: takes the snapshot (blurring a focused field first). Key
  repeats are ignored; a press while a snapshot runs does nothing (the button shows its spinner).
- Not fired while a text field outside the window has the focus (the multiline write chord).
- Off during a scene load, as every `DEBUG` map; the Take button is disabled meanwhile with
  "Loading the scene…".

### D3: The settings

- **Size:** a preset select (Canvas, Canvas × 2, 1280 × 720, 1920 × 1080, 2560 × 1440,
  3840 × 2160, 1024 × 1024, Hub card 1600 × 1000, Hub hero 1560 × 960, Custom) and width / height
  fields (1 to `MAX_SNAPSHOT_SIZE`) with an aspect lock. Editing a field switches to Custom. A
  readonly row shows the aspect against the canvas's, plus the memory estimate (D7).
- **Camera:** the active camera (default) or any camera the camera drop-down lists; Runtime view
  only (an editor view takes its own camera, and the row says so).
- **PostFX:** on when the scene has a pipeline; off with the reason shown when the camera isn't
  the active one (the direct path).
- **Background:** the scene's, or transparent.
- **Debug helpers:** hidden (default) or shown (`hideDebugHelpers`).
- **MSAA samples:** 0, 2, 4 (default as `takeSnapshotAsync`'s, 0 past 4K).
- **Format:** PNG (byte exact, `encodePNG`), WebP or JPEG with a quality (`snapshotToBlobAsync`).
- **File name:** a template, default `{scene}_{date}-{time}_{w}x{h}` (tokens `{scene}`, `{view}`,
  `{date}`, `{time}`, `{w}`, `{h}`, `{n}` a counter per session), its resolved name shown under it,
  characters a file system refuses replaced.
- **Destination (D4):** Folder, Downloads or Hub image.
- **After a snapshot:** a thumbnail of the last one with its size, file name and where it went;
  "Copy" (a PNG `ClipboardItem`) and "Open" (a blob URL in a new tab); an option to copy every
  snapshot to the clipboard as well as saving it.
- The settings live in `AEK_debugSnapshot` (LS, read in try/catch), global, not per scene. A
  scene's Hub image defaults (D5) apply only while Hub image is the destination.

### D4: Save locations

- **Folder:** "Choose folder…" (`showDirectoryPicker({ id: 'aekSnapshots', mode: 'readwrite' })`)
  sets this session's folder. "Set as default" stores the handle in IndexedDB
  (`aek-debug-snapshot`, one key), and every session starts from it. "Reset" clears it. Before a
  write: `queryPermission`, else `requestPermission` (from the Take gesture). Denied, a folder
  gone, or a name taken: the next free `-<n>` name for a taken one; otherwise downloaded instead,
  with a warning toast saying why.
- **Downloads:** an `<a download>` of the blob (the Hub tab's `downloadBlob`). It's the only
  destination without the API, and the Folder option is disabled with the reason ("This browser
  can't pick a folder: Chrome or Edge on desktop").
- **Hub image:** D5.
- **Clipboard only** and **Show only (no file)** (added in Phase 4's review): no file. Clipboard
  only copies a PNG (the format row fixed to PNG, as a Hub image's); Show only puts the image in
  the window's last snapshot section alone. "Copy to the clipboard too" is hidden for both. The
  last snapshot section has Download beside Copy and Open, so either can still be saved.
- Every save reports with a toast (`addDebugToast`) naming the file and destination.

### D5: Hub images

- The Hub image destination writes `src/app/<sceneFile's folder>/<sceneId>.hub.png` through the
  dev files, PNG only (the format row is fixed to PNG while it's chosen), exactly as
  `saveHubImageAsync` does today: an unchanged PNG isn't written ("Hub image unchanged"), a
  `CONFLICT` says save again, no dev files downloads it with the path to put it at. Runtime view
  only, disabled with the reason elsewhere. Every app scene can have one: no scene list.
- The path rule moves to `debug/snapshot/_dbg__HubImage.ts` (`getHubImagePath`, through
  `getGeneratedSceneData`), tested against the same cases as `devTools/hub/scenes.ts`.
- `setHubImageDefaults({ sceneId, size?, transparent? })` on `aekasha/debug` (public; `size`
  `'CARD' | 'HERO'`, default `CARD`; the debug registration pattern: kept before the module loads,
  handed over on load). With Hub image chosen in that scene, the size preset and background follow
  them; changing either in the window still works and isn't remembered.
- The app: `src/app/examples/_dbg__exampleHub.ts` and its tab are removed. A new
  `src/app/shared/_dbg__hubImageDefaults.ts` registers `banner` (transparent) and `exampleHubHero`
  (`HERO`), called from `src/index.ts`'s debug block instead of `registerExampleHubTabs`.

### D6: One at a time, and a scene switch

- One snapshot at a time (the button and the key wait). The scene id, view and settings are read
  when it starts. A scene switch during the render finishes it for the scene it started in, and the
  file is named after that scene. The write after the render's `await` doesn't re-check the scene:
  the image exists, and saving it is what was asked.

### D7: The memory estimate

- `width × height × (8 half-float + 4 RGBA8) × max(1, samples)` bytes, shown as MB; above 1 GB
  the row warns. It's an estimate, not a measurement (three's own targets aside).

### D8: The framing guide (Phase 4)

- While the window is open, in the Runtime view, and the size's aspect differs from the canvas's:
  an overlay (`aekKeepInViews` off, so editor views hide it) dims the canvas outside the
  snapshot's frame when it's narrower, and draws side marks with "wider than the canvas: more at the
  sides" when it's wider. A toggle in the window, on by default.

### D9: No example scene

- It's a debug tool: the Hub's debug suite guide gets a "Snapshots" section (the window, the key,
  the destinations, Hub images), and hub-authoring's Hub image steps change to the window.

## Phases

### Phase 1: The window, the key and Downloads — done

1. `debug/Snapshot.ts` (thin entry) and `debug/snapshot/_dbg__SnapshotWindow.ts`: the window
   kind, the settings (D3) with LS, the size presets and aspect lock, the file name template
   (`_dbg__SnapshotFileName.ts`, pure), the take (D6), Downloads, the thumbnail, Copy and Open.
2. The Æ menu item in `_dbg__OnScreenTools.ts`; `sc-snapshot` in `DefaultDebugKeyBindings.ts`
   (D2), shown in the key shortcuts dialog through its `category`.
3. Tests: the file name template, the presets and aspect lock, the settings' LS round trip, the
   key's open-then-take and text field rule, the menu item (`_dbg__OnScreenTools.test.ts`).

As built:

- Grounding moved: the key's group is `groupId: 'aek:debugger'` (p770; no `category`), rebindable
  through `AppConfig.debugKeyBindings` (`debugKeys` is deprecated). The key is in the Runtime and
  the material editor views' lists.
- One window, not a kind: `registerDraggableWindow(SNAPSHOT_WINDOW_ID = 'aekSnapshot')` at the
  module's load, `keepInViews`, as the profiler's (a kind's windows are removed on close). Not
  `saveToLS`: its module loads on the first open, so a window restored after a reload would have
  no content; its place is kept for the session.
- Escape: the kit's overlay stack closes dialogs only, so the window listens for it on its element
  (bubble phase, after an open list's or typed text's own Escape, which stop it) and closes.
- The thin entry `debug/Snapshot.ts`: `openSnapshotWindow`, `runSnapshotKey` (open, or take while
  open: the take runs inside the keydown, the module kept loaded for it) and `isInSnapshotWindow`.
  The key blurs a text field in the window first; a text field elsewhere keeps the chord.
- The settings are `snapshot/_dbg__SnapshotSettings.ts` (types, defaults, `toSnapshotSettings`
  validating each stored field, the presets, `setSnapshotSide` with the aspect lock,
  `resolveSnapshotSamples`, the memory estimate, `HUB_IMAGE_SIZES`), read on the window's first
  build (not at the module's load). "Canvas" is the drawing buffer's size (what the screen shows,
  pixel for pixel), "Canvas × 2" twice it, both scaled down to fit `MAX_SNAPSHOT_SIZE`.
- The samples row is `Auto (n)` / Off / 2 / 4, disabled while the PostFX path renders (it has its
  own passes). PostFX, the camera and the samples rows read their reasons on every refresh (500 ms
  while open: the canvas, the scene and the file name's time).
- The window's rows refresh on a 500 ms timer while it's open, cleared with the content.
- `_dbg__OnScreenTools.ts` exports its key hint helper as `getDebugKeyHint` (the Take button's).

### Phase 2: The picked folder — done

1. `debug/snapshot/_dbg__SnapshotFolder.ts`: the picker, the IndexedDB handle, the permission
   flow, the taken-name counter and the fallback (D4); the Folder rows and "Set as default".
2. Tests: the fallback decisions and the name counter with a stub directory handle.

As built:

- `snapshot/_dbg__SnapshotFolder.ts`: `showDirectoryPicker({ id: 'aekSnapshots', mode:
  'readwrite' })`, this session's folder, the default in IndexedDB (`aek-debug-snapshot`, store
  `folder`, key `default`; read once per page at the window's first build, the session starting
  from it unless a folder was picked meanwhile), `ensureFolderPermissionAsync` (query, else
  request; a throw, eg. no user activation, is a refusal), `getFreeSnapshotFileNameAsync` (`-2`,
  `-3`, … before the extension; a directory of the name counts as taken) and
  `writeSnapshotToFolderAsync` (never rejects: `SAVED` with the name, or `FALLBACK` with why).
- The take settles its save target before it renders: the folder (the picker opened when none is
  chosen) and its permission, so both run inside the press's user activation (Chrome's lasts
  5 s; an 8K render may not). A cancelled picker takes nothing ("No folder chosen"); a refused
  permission, a gone folder or a failed write download with a warning toast saying why.
- The kit's select has no disabled option: where the browser can't pick a folder, Folder isn't in
  the list and a note says why; a stored Folder reads as Downloads there (the setting kept).
- "Reset default" clears the stored default only; the session keeps its folder.

### Phase 3: Hub images and the app's tab — done

1. `debug/snapshot/_dbg__HubImage.ts` (D5), `setHubImageDefaults` on `aekasha/debug` with JSDoc
   and `@example`; the API baseline updated (`yarn verify:baselines --update`).
2. The app: remove `_dbg__exampleHub.ts`, add `shared/_dbg__hubImageDefaults.ts`, update
   `src/index.ts`.
3. Save every Hub image whose scene shows the same as before through the window and check each is
   "unchanged" (the same pixels prove the move).

As built (the Hub images saved through the window checked "unchanged"):

- The window's module was split for its size (730 lines after Phase 2): `_dbg__SnapshotState.ts`
  (the stored settings and the settings a take uses, the canvas size, the picked camera, the
  PostFX reason, the samples, the file name, `setSnapshotChangeListener` /
  `notifySnapshotChange`), `_dbg__SnapshotTake.ts` (the take, the save targets, the clipboard, the
  last snapshot) and `_dbg__SnapshotWindow.ts` (the rows, the last snapshot's section, the window).
- `_dbg__HubImage.ts`: `toHubImagePath(sceneId, sceneFile)` (`.` and `..` folded, either
  separator), `getHubImagePath(sceneId)` (through `getGeneratedSceneData`), `getHubImageStart`
  (`HUB_CARD` / `HUB_HERO` and the background from the defaults) and `writeHubImageAsync`
  (`SAVED`, `UNCHANGED`, or `UNAVAILABLE` with the dev files' reason, the take then downloading
  it with the path to put it at; a `CONFLICT` rejects with "save again"). The devTools side is
  `devTools/hub/scenes.ts`' `getHubImageFile`, pulled out of `loadAppScenes`; both tests
  (`_dbg__HubImage.test.ts`, `devTools/hub/scenes.test.ts`) hold the same case table. One shared
  file isn't possible: the devTools can't import a `_dbg__` module (`engineImports.test.ts`).
- `setHubImageDefaults({ sceneId, size?, transparent? })` and `HubImageDefaults` on
  `aekasha/debug` (the map in the thin `debug/Snapshot.ts`, so a call before the first open counts;
  a later call for a scene replaces its defaults; folded out of a production build). API baseline
  recorded.
- The Hub image destination: always offered, the format PNG (the Format and File name rows
  disabled, Quality hidden), the Take button disabled outside the Runtime view ("A Hub image is
  of the Runtime view: switch back to it."). The size and the background are the scene's Hub
  image's: the defaults, and the window's changes to the size preset, width, height or background
  kept per scene for the session (`hubEdits`), never stored; every other setting is stored as
  usual. The camera, PostFX, samples and helpers rows stay the user's (the old tab's were the
  active camera, PostFX, Auto samples and no helpers: those reproduce its images).
- The app: `src/app/examples/_dbg__exampleHub.ts` removed, `src/app/shared/_dbg__hubImageDefaults.ts`
  (`banner` transparent, `exampleHubHero` `HERO`) called from `src/index.ts`' debug block. The
  scene runner's `exampleDebugTab` and `lodShowcase` configurations no longer open the
  `exampleHub` tab (`devTools/verify/scenes.config.ts`): their `drawer.exampleHub` shots go with
  `yarn verify:scenes --update`.
- Phase 5 still has `hub/CLAUDE.md`'s Hub image bullet naming the tab, `OTHER_HUB_SCENES` and
  `TRANSPARENT_HUB_SCENES` (both gone: every app scene can save one).

### Phase 4: The framing guide — done

1. D8's overlay and its toggle. Can be dropped without touching the other phases.

As built:

- `snapshot/_dbg__SnapshotFramingGuide.ts`: a layer prepended to the HUD root (`position: fixed;
  inset: 0`, z-index 1, no pointer events, as the viewports layer), a debugger root
  (`getDebuggerRootProps`, so its label follows the debugger's theme), made with the window's
  content and removed with it, synced on the window's refresh (500 ms and every change), writing
  only a change. Not kept in views, so an editor view hides it.
- The frame keeps the canvas's height (a perspective camera's vertical field of view, an
  orthographic camera's height): `getSnapshotFraming(size, canvas)` in `_dbg__SnapshotSettings.ts`
  (pure, tested) returns `SAME` (within the aspect row's 0.005), `NARROWER` with the share of the
  canvas's width (a centred dashed frame, the rest dimmed with `--aek-backdrop`) or `WIDER` with
  the share shown more at each side (dashed accent bands at the canvas's edges). A label under the
  top on-screen rows: "Snapshot W × H", the wider one adding "wider than the canvas: about n% of
  its width more at each side".
- Off while a camera other than the one the canvas shows is picked (`getPickedCamera()`): the
  canvas shows nothing of its frame; a note under the toggle says so.
- The toggle is the stored setting `framingGuide` (default on), the row "Framing guide" after
  Aspect.
- Added in review (D4): the destinations `CLIPBOARD` ("Clipboard only") and `SHOW_ONLY` ("Show
  only (no file)"), `isPngOnlyDestination` and `isCopyToo` in `_dbg__SnapshotState.ts`, and a
  Download button in the last snapshot section. Every clipboard write (Clipboard only and "Copy to
  the clipboard too") now starts at the press with the image as a promise the render resolves
  (`writeClipboardAsync`): Safari and Firefox ask for the press's user activation, which an 8K
  render outlasts. A failed or cancelled take rejects it without a toast of its own. The last
  snapshot's `where` is the caption's whole phrase ("downloaded", "saved in the folder …",
  "copied to the clipboard", "not saved"); the "Saved as" row is "File".
- Fixed in review: the last snapshot's caption was made without `text`, so its first
  `updateText` threw (since Phase 1).

### Phase 5: Hub and docs — done

1. `src/_engine/debug/CLAUDE.md`: the Æ menu's item, the key in the keys list, a Snapshot window
   bullet under Debug system (no new `##` section, so no `aek:covers` change).
   `src/_engine/kernel/render/CLAUDE.md` Snapshots: a line pointing at the window.
2. `hub/CLAUDE.md`'s Hub image bullet, `hub/pages/project/aekasha/hub-authoring/guide.md` (the steps, the sizes,
   the `OTHER_HUB_SCENES` line, the warnings table), the debug suite guide's new section (with
   the Clipboard only and Show only destinations and the framing guide), the
   rendering guide's and quick-start setup's mentions of the Hub tab.
3. `readme.md` if its debug tooling list names the tools. `yarn hub:build`.

As built:

- `src/_engine/debug/CLAUDE.md`: the Æ menu's item, the key in the Runtime view's keys, and a
  "snapshot window" bullet (the modules, the destinations, Hub images, the framing guide).
  `kernel/render/CLAUDE.md`'s Snapshots points at it instead of the Hub tab.
- `hub/CLAUDE.md`'s Hub image bullet: the window's Hub image destination, every app scene, the
  path rule's two copies, `setHubImageDefaults` and the app's `_dbg__hubImageDefaults.ts`.
- `hub/pages/project/aekasha/hub-authoring/guide.md`: the steps through the window, the sizes and defaults, the
  `OTHER_HUB_SCENES` line gone, the warnings table's row.
- The debug suite guide: a "Snapshots" section (after Editor views), the key in the keys table,
  the dev files mention and `setHubImageDefaults` in Key APIs. The rendering guide and the quick
  start's setup link the section.
- Also the Hub's own words for a missing image (`devTools/hub/scenes.ts`' warning and the dev
  panel's note), the homepage hero's comment (`hub/pages/index.html`), p580's mention of the
  Hub tab, and a `readme.md` debug tooling bullet.

### Phase 6: Versions and done — done

1. Engine minor (a new window, key and `setHubImageDefaults`), app minor (the tab removed), one
   CHANGELOG entry; `yarn checkVersions --against main`; mark the plan done.

As built: engine and project 6.37.0 → 6.38.0, app 1.45.0 → 1.46.0, the toolkit unchanged.

## Verification

- `yarn test`, lint and `tsc` (the Stop hook), `yarn verify:baselines` (the API baseline's new
  export, no debug code in the production build), `yarn sbp` (no first-download change).
- `yarn verify:scenes` (nothing renders differently; the `debugger` configuration's Æ menu still
  opens its items).
- By hand on `yarn dev` in the Windows Chrome: Ctrl+Enter opens the window, again takes; each
  preset and Custom; each destination; "Set as default" survives a reload (permission asked again
  if Chrome wants it); Firefox (`--browser firefox` or by hand) falls back to Downloads with the
  reason; a snapshot in the material editor view; a scene switch during a 4K snapshot; the banner's
  and `exampleHubHero`'s Hub images "unchanged"; `yarn hub:build`.

## Open questions

- None. The Phase 4 framing guide was built.
