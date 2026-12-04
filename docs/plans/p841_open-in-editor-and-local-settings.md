Status: draft | not-implemented
Category: Debugger, File system
Epic: p840_create-and-save-item-or-entity.md
Blocks: p842_create-dialog-framework-and-first-forms.md (the icons, and the open route "Create and open" calls)
Related: `devTools/devFiles/CLAUDE.md`, `src/_engine/debug/CLAUDE.md` (the Debug tools tab, the edit windows' grid helpers), `devTools/hub/CLAUDE.md` (the API pages' source links)

# Open in Editor and Local Settings

## Goal

- **One way to open a repo file in the developer's editor,** from the debugger and the Hub, on
  macOS, Linux and WSL2.
- **A per-developer setting for it.** The developer picks how files open: the dev server launches
  an editor command, or the browser opens an editor URL. The setting lives in a gitignored settings
  JSON, edited in the Debug tools tab.
- **File links in the debugger.** Every edit window and tab that knows its entity's or asset's JSON
  shows the file as a link with an edit icon.
- **The Hub's editor links work on WSL2.**
- **Vite's unguarded `/__open-in-editor` refuses LAN requests.**

## Notices and risks

- **Security.**
  - **The hole today.** Vite's `/__open-in-editor` launches a process on the dev machine for any
    request that passes Vite's host check, and `yarn dev` listens on the LAN (`--host`).
  - **The new route's guard.** It takes local requests only (even with `AEK_DEV_FILES_LAN=true`),
    and checks the token and the host and origin. It opens only an existing file under the open
    roots.
  - **The command.** The editor command comes only from the server's side (the settings file, the
    environment), never from the request.
  - **Vite's route.** Intercepted ahead of Vite's own middleware.
- **Why WSL2 fails today** (the epic's Notices): launch-editor's guess finds no editor process,
  because VS Code runs on Windows. Both of this plan's modes work there:

  - `SERVER` with `code`, the VS Code server's remote CLI or the Windows `code` script, which opens
    a `/home/…` path through the WSL remote;
  - `URL` with `vscode://vscode-remote/wsl+<distro>/<path>:<line>`.

  Both are checked by hand on both machines (Phase 2), because no test can see an editor open.

- **URL mode asks the browser to hand a URL to an app.** The first time, the browser asks whether
  to open VS Code (or the other editor), and a "remember" box stops that. A browser on another
  machine than the editor (a phone) can't open it. That's the reason for `SERVER` mode.
- **Vite's error overlay** also fetches `/__open-in-editor`. Through the intercept it follows
  `SERVER` mode. In `URL` mode the server can't open a URL in the browser, so the overlay falls back
  to the server's launch. The Hub page says so.
- **`launch-editor` becomes a devDependency.** Vite bundles its own copy but doesn't export it. The
  package is small and is the one Vite uses. It knows each editor's line argument (`code -g`,
  `idea --line`, …).

## Grounding (2026-12-03)

- **The Hub's editor links.**
  - `openInEditorHref(file, line)` (`devTools/hub/markdown.ts`) returns
    `/__open-in-editor?file=<abs path:line>`, from `path.resolve(ROOT, …)`.
  - It's used by the `repo:` links and also by `devTools/hub/claudeMd.ts` and the API pages' source
    links (`devTools/hub/api/render.ts`).
  - `hub/_assets/ts/hub.ts` turns a click on `a[data-hub-open-in-editor]` into a `fetch` of the
    href. In `public` mode the links go to GitHub instead.
- **Vite 6.4.3's route.** It registers `/__open-in-editor` (launch-editor's middleware) after the
  plugins' `configureServer` middlewares, so a plugin's middleware sees the request first.
  - It resolves `file` against `process.cwd()`, so a repo-relative path works.
  - The editor comes from `LAUNCH_EDITOR`, then the process list, then `VISUAL` / `EDITOR`.
- **This WSL2 machine:**
  - `ps` shows no `code` process.
  - `VISUAL`, `EDITOR` and `LAUNCH_EDITOR` are empty.
  - `code` is on `PATH` (the VS Code server's `remote-cli`), and `VSCODE_IPC_HOOK_CLI` is set in
    its terminals.
  - `WSL_DISTRO_NAME` is `Ubuntu-24.04`.
- **The dev file server** (`devTools/devFiles/CLAUDE.md`):
  - **Guards:** `checkHostAndOrigin` and `checkDeviceAndToken` (`devTools/devFiles/security.ts`),
    `isLocalRequest`.
  - **The token:** a per-start token in the app page's `<meta name="aek-dev-files">`. The Hub's
    pages don't have it.
  - **The status body:** `DevFilesStatusBody` (`src/_engine/debug/DevFilesProtocol.ts`) has no repo
    root.
  - **Path checks:** `resolveDevFilePath` (`devTools/devFiles/paths.ts`) checks the write roots.
- **The Debug tools tab** keeps its settings in local storage (`AEK_debugTools`, `persistKeys`).
  - Its folders are in `debug/_dbg__DebugToolsFolders.ts`, the "File server" folder is
    `getFileServerFolder`.
  - Defaults come from `AppConfig.devFiles` (`kernel/config/Config.ts`).
  - There is no settings file, and `.gitignore` has `.env` and `.vscode`.
- **The origin rows (p150).** `getValueSourceItems` (`debug/_dbg__DebugWindowGrid.ts`,
  `DebugValueSourceInfo`) is used by the windows of:

  - cameras (`kernel/camera/debug/_dbg__CameraEditWindow.ts`);
  - lights (`kernel/light/debug/_dbg__LightEditWindow.ts`);
  - placed decals (`features/decals/debug/_dbg__DecalEntityWindow.ts`);
  - texts (`features/text/debug/_dbg__TextEditWindow.ts`).

  Other places that show a file:

  - the material editor's "Source" row (`_dbg__MaterialEditorTabs.ts`, `__sourcePath`);
  - the Assets info window's texture `file` (`_dbg__TextureInfoItems.ts`).

  The files are found with `findSceneFile` and `findSceneAssetFile` (`debug/_dbg__SaveEntries.ts`),
  which give an inline asset's scene JSON.

- **Icons** (`ui/core/icons/`, Bootstrap Icons, `BuiltInIconName`, `BUILT_IN_ICONS`,
  `BuiltInIcons.ts`): no `plus`, edit or external-link icon.

## Decisions

- **D1, the local settings file.** `aekasha.local.json` at the repo root, gitignored:
  - Its zod schema and defaults are in `devTools/devFiles/localSettings.ts`. Its JSON Schema is
    written to `.schemas/localSettings.schema.json` with the others, for the editor's completion.
  - **It's for per-developer, per-machine settings,** never for anything a build or the app reads.
    This plan puts the editor in it, and later plans may add other developer preferences.
  - **Routes:** `GET settings` returns the file's values merged over the defaults. `PUT settings`
    takes a partial object, validates it and writes the whole file atomically, without a backup or
    a save entry.
  - **Guards:** both are local requests only, with the token and host checks. A missing file is the
    defaults, and an invalid one is the defaults plus a warning in the status.
- **D2, the editor setting.**
  `editor: { mode: 'AUTO' | 'SERVER' | 'URL' | 'OFF', preset?: EditorPreset, command?: string, urlTemplate?: string }`.

  - **`SERVER`** launches on the dev server's machine. The command is the settings file's
    `command`, then `LAUNCH_EDITOR` from the environment, then launch-editor's guess. A
    preset's command (`code`, `cursor`, `windsurf`, `idea`, `webstorm`, `subl`, `zed`) fills
    `command` when it's empty.
  - **`URL`** returns a URL the browser opens, from `urlTemplate` or the preset's. The template's
    vars are `{absPath}`, `{relPath}`, `{line}`, `{column}`, `{wslDistro}` and `{repoRoot}`. The
    presets:

    | Preset            | URL                                                               |
    | ----------------- | ----------------------------------------------------------------- |
    | `vscode`          | `vscode://file{absPath}:{line}:{column}`                          |
    | `vscode-wsl`      | `vscode://vscode-remote/wsl+{wslDistro}{absPath}:{line}:{column}` |
    | `vscode-insiders` | as `vscode`, with its scheme                                      |
    | `cursor`          | `cursor://file{absPath}:{line}:{column}`                          |
    | `windsurf`        | `windsurf://file{absPath}:{line}:{column}`                        |
    | `jetbrains`       | `idea://open?file={absPath}&line={line}`                          |
    | `sublime`         | `subl://open?url=file://{absPath}&line={line}`                    |
    | `custom`          | `urlTemplate`                                                     |

  - **`AUTO`** (the default) is `URL` with `vscode-wsl` when the server runs under WSL. Otherwise
    it's `SERVER` with the guess, and when the guess finds nothing, a toast points at the setting.
  - **`OFF`** hides the editor links and disables "Create and open" (p842) with its reason.
  - **The project default** is `AppConfig.devFiles.editor` (optional, `mode` and `preset` only).
    It's committed, and the settings file overrides it. The client merges the two. The server never
    takes a command from it.

- **D3, the open route.** `POST open` takes `{ path, line?, column?, search? }`.
  - **The path** is repo-relative and must be an existing file under the open roots:
    - the open roots: `src/`, `devTools/`, `hub/`, `docs/`, `docsApp/`, `.claude/`, and the
      root's `*.md`, `*.ts` and `*.json` files;
    - refused: `node_modules`, `.git`, `.env*`, `.cache`, a symlink out, and dot segments
      (`resolveDevFilePath`'s checks, with an open policy next to the write policy).
  - **`search`** is literal text of up to 200 characters. It sets `line` to the first line holding
    it (an inline camera opens its scene JSON at `"appId": "<id>"`). Text it doesn't find opens the
    file at line 1, and the response says so.
  - **The response:** `{ opened: 'SERVER' }` after a launch, or `{ url }` in `URL` mode, which the
    client navigates to. An error says why: no editor found, a launch failure with its output, a
    refused path.
  - **The status body** gains `repoRoot`, `wslDistro` (or null) and the resolved editor mode, for
    the client and the Debug tools tab.
- **D4, Vite's route.** `devFilesPlugin`'s `configureServer` adds a middleware for
  `/__open-in-editor`:
  - It refuses a request that isn't local, and one that fails the host and origin check, with 403.
  - It needs no token: Vite's overlay can't send one.
  - Otherwise it opens the file through D3's resolver in `SERVER` mode, or through the guess when
    the setting is `URL`, and answers as Vite does. It never calls `next()` into Vite's own.
  - `AEK_DEV_FILES=false` keeps the guard but launches nothing (403).
- **D5, the client.** `openInEditorAsync(path, { line?, column?, search? })` on `aekasha/debug`
  calls the route and, for a `url`, sets `location.href` through a temporary `<a>` so the page
  stays. It's debug only (the `__AEK_DEBUG__` fold), and its errors are toasts.
  `createOpenInEditorLink({ path, search?, label? })` makes the debugger's link: the path in `code`,
  the edit icon button, and the path's tooltip.
- **D6, the Debug tools tab's Editor folder.** Next to "File server":

  - **The fields:** the mode, the preset, the command (`SERVER`) and the URL template (`custom`).
  - **"Test: open `src/CONFIG.ts`".**
  - **What's in use:** the resolved mode, the command or URL a test would use, and "Saved in
    `aekasha.local.json`".

  Changes are written through `PUT settings`, not local storage. Without the dev file server the
  folder says why and is read only.

- **D7, file links in the debugger.** `DebugValueSourceInfo` gains `file?: { path; search? }`, and
  `getValueSourceItems` adds a "File" row with D5's link. Each user resolves its file with
  `findSceneAssetFile` / `__sourcePath`. An inline entry gives the scene JSON and its id as
  `search`. A code-made entity shows no file. Wired into:

  - the camera, light, text and placed decal edit windows;
  - the material editor's Source row;
  - the Assets info window's `file` rows (texture, texture set);
  - the Sky box, Fog and PostFX tabs: a "File" row in their first folder.

  An entity that comes from neither JSON nor known code shows nothing new.

- **D8, the Hub's links.**
  - **The token:** `hubPlugin` adds the dev files' `<meta name="aek-dev-files">` to the dev Hub's
    pages, as the app page has it, filled when served and never on disk.
  - **The click:** `hub.ts` posts the link's repo-relative path and line to `POST open`, handling
    a `url` answer as D5 does.
  - **The hrefs:** `openInEditorHref` keeps an `/__open-in-editor` href as the fallback for
    modified clicks, and it goes through D4's guard. Its path becomes repo-relative, so the built
    pages hold no absolute path of the machine that built them.
- **D9, the icons.** The kit gets Bootstrap's `plus-lg` (as `plus`), `pencil-square` (as `edit`)
  and `box-arrow-up-right` (as `external`), on the component library's icon table (the design
  section reads `BuiltInIcons.ts`).

## Phases

Each phase is non-breaking and can be committed on its own.

### Phase 1: The guard on Vite's route

1. D4's middleware, with the local and host checks. Until Phase 2 it forwards to Vite's own after
   the checks.
2. `yarn verify:devFiles`: a LAN-addressed request to `/__open-in-editor` is refused.

As built:

- **The guard** is `checkOpenInEditorRequest` (`devTools/devFiles/security.ts`), in its own
  middleware ahead of the dev file routes' in `devFilesPlugin.ts`, on with the routes on or off.
  Its order: the Host and Origin check (`BAD_HOST`, `BAD_ORIGIN`), local only (`NOT_LOCAL`, even
  with `AEK_DEV_FILES_LAN=true`), then `Sec-Fetch-Site`: anything but `same-origin` or `none` is
  `BAD_ORIGIN`. That last check isn't in D4: an `<img>` or a no-cors `fetch` on any website sends a
  GET without an `Origin`, which the Origin check can't see, and the route takes no token. A
  request without the header (curl, the self-check) passes on the other checks. A refusal is the
  dev files' error JSON with 403, and the server logs `open in editor refused:`.
- **What it matches** (`isViteOpenInEditorUrl`): connect matches Vite's route without case, on
  `parseurl`'s pathname (an absolute-form target `http://host/__open-in-editor` and a leading `\`
  reach it too), bordered by `/`, `.` or the end. The guard finds `/__open-in-editor` anywhere in
  the path, lower-cased and with `\` as `/`: a superset, which only guards more. Phase 2's own
  handler takes the same set.
- **`AEK_DEV_FILES=false`** still forwards a passing request to Vite's own; D4's "launches nothing
  (403)" lands with Phase 2, when the launch is the plugin's.
- **The self-check's cases** name no `file`, so a guard that let one through gets Vite's
  "file is missing" 500, never an editor launch: a local request reaches Vite's route, a foreign
  Host, a foreign Origin, `Sec-Fetch-Site: cross-site`, a tunnel, and the LAN address as
  `/__open-in-editor`, `/__OPEN-IN-EDITOR` and an absolute-form target. Unit tests in
  `security.test.ts`.

### Phase 2: The settings file and the open route

1. `localSettings.ts`, `.gitignore`, the JSON Schema, and `GET settings` and `PUT settings` (D1).
2. `POST open`, the open policy, `search`, the presets and their URL templates (D2, D3), with
   `launch-editor` as a devDependency. The status body's new fields.
3. D4's middleware opens through D3 instead of forwarding.
4. Unit tests: the open policy, `search` to a line, every preset's URL (with spaces and `#` in a
   path), `AUTO`'s choice, the settings' merge and an invalid file.
5. The manual matrix, results written into this phase's "As built":
   - macOS: `SERVER` `code`, and `URL` `vscode`.
   - WSL2: `SERVER` `code`, from a VS Code terminal and from a plain one, and `URL` `vscode-wsl`.
   - From a phone on the LAN: refused.

As built (step 1, the settings file):

- **The protocol** (`DevFilesProtocol.ts`, all `@internal`): `DEV_FILES_EDITOR_MODES`,
  `DEV_FILES_EDITOR_PRESETS`, `DevFilesEditorSettings`, `DevFilesSettingsBody` (`settings`, `file`,
  `exists`, `warning`) and `DevFilesSettingsUpdate`. `DevFilesStatusBody` (public) gains
  `settingsWarning`: D1's "a warning in the status".
- **The presets** are D2's commands and URLs together: `vscode`, `vscode-wsl`, `vscode-insiders`,
  `cursor`, `windsurf`, `jetbrains` (`idea`), `webstorm`, `sublime` (`subl`), `zed`, `custom`.
  `webstorm` and `zed` come from D2's command list and have no URL in its table (step 2 decides).
- **The schema** (`devTools/devFiles/localSettings.ts`, `LocalSettingsSchema`): the top level
  keeps keys it doesn't know (a later branch's settings), and `editor` is strict (a typo is a
  warning). `command` and `urlTemplate` are one line. `urlTemplate` needs a scheme, and
  `javascript:`, `data:`, `vbscript:` and `blob:` are refused: the client navigates to it.
- **`PUT settings`**: `null` removes a key (its default applies again), and an emptied section is
  dropped. The file's other keys are kept, and `$schema` is added. Writes are queued one at a time,
  formatted with the root's Prettier config, atomic, and skipped when nothing changes. A file on
  disk that isn't JSON or fails the schema is never written over: `INVALID_JSON` /
  `INVALID_SCHEMA`, "fix or delete it". The body is at most 64 KB.
- **Guards**: both routes check the token and, unlike the others, are local only even with
  `AEK_DEV_FILES_LAN=true`. With `AEK_DEV_FILES=false` they're off (`NOT_ENABLED`), as every dev
  file route is.
- **`AEK_DEV_LOCAL_SETTINGS=<absolute path>`** puts the file elsewhere: the self-check's own
  server uses a temporary one. Against a running `yarn dev` (`--url`) the self-check only reads and
  sends requests that are refused, so your file is never touched.

### Phase 3: The client, the Debug tools folder and the icons

1. `openInEditorAsync` and `createOpenInEditorLink` (D5), and `AppConfig.devFiles.editor`.
2. The Editor folder (D6).
3. The three icons (D9).

### Phase 4: File links in the debugger

1. `getValueSourceItems`' `file` and its users (D7).
2. The scene runner's debugger shots updated where a window changed.

### Phase 5: The Hub's links

1. The token in the dev Hub, `hub.ts`' click and the repo-relative hrefs (D8).
2. Checked on both machines.

### Phase 6: Hub and docs

1. The Hub's debugger page: opening files, the setting, the modes and presets, WSL2 and the
   overlay's limit. The dev files page: the new routes.
2. `devTools/devFiles/CLAUDE.md` (the routes, the settings file, the guard), `src/_engine/debug/CLAUDE.md`
   (the Editor folder, the file links), `devTools/hub/CLAUDE.md` (the links), and the root
   `CLAUDE.md`'s dev file server line (the settings file).
3. `readme.md`: opening files from the debugger. `yarn hub:build`.

### Phase 7: Versions and done

`package.json` (an engine minor), `CHANGELOG.md` (Engine, Project), and
`yarn checkVersions --against main`. Mark the plan done.

## Verification

- `yarn test`: the open policy, `search`, the URL templates, `AUTO`, the settings' schema and merge.
- `yarn verify:devFiles`: the guard, `open` and `settings` refusals (LAN, no token, a path out of
  the roots, a missing file).
- `yarn verify:baselines`: nothing of the editor code in a production build.
- `yarn verify:ui`: the icons.
- By hand: Phase 2's matrix, and a click on a file link in each window of D7 and on a Hub source
  link.

## Open questions

None block the plan. Phase 2's matrix may change `AUTO`'s choice on WSL2, if `SERVER` with `code`
proves more reliable than the URL.
