Status: implemented (Phases 1-7)
Category: Debugger, File system
Epic: p840_create-and-save-item-or-entity.md
Blocks: _DONE_p842_create-dialog-framework-and-first-forms.md (the icons, and the open route "Create and open" calls)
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
    It's committed, and the settings file overrides it. The dev server merges the two (Phase 3's
    As built: it reads `src/CONFIG.ts`), so the open route, Vite's route and the Hub follow it too.
    The server never takes a command from it.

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
  `createOpenInEditorLink({ path, search?, line?, label?, beforeOpenAsync? })` makes the debugger's
  link: the path in `code`, the edit icon button, and the path's tooltip. It's internal
  (`debug/_dbg__OpenInEditor.ts`, for the debugger's windows), not on `aekasha/debug`.
- **D6, the Debug tools tab's Editor folder.** Next to "File server":

  - **The fields:** the mode, the preset and the URL template (`custom`). The command (`SERVER`)
    is shown read only, with a link that opens `aekasha.local.json`: `PUT settings` never sets it
    (Phase 2's As built), so a script on the page can't choose what the open route runs.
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
  - **The click:** the Hub's dev client (`_devClient.ts`, not `hub.ts`: Phase 5's As built) posts
    the link's repo-relative path and line to `POST open`, handling a `url` answer as D5 does.
  - **The hrefs:** `openInEditorHref` keeps an `/__open-in-editor` href as the fallback for
    modified clicks, and it goes through D4's guard. Its path becomes repo-relative, so the built
    pages hold no absolute path of the machine that built them.
- **D9, the icons.** The kit gets Bootstrap's `plus-lg` (as `plus`), `pencil-square` (as `edit`)
  and `box-arrow-up-right` (as `external`), on the component library's icon table (the design
  section reads `BuiltInIcons.ts`).

## Phases

Each phase is non-breaking and can be committed on its own.

### Phase 1: The guard on Vite's route — done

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

### Phase 2: The settings file and the open route — done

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
- **`command` is written by hand only** (the review's choice): `PUT settings` refuses an update
  naming `editor.command` (a value or `null`) with `INVALID_SCHEMA`, and `DevFilesSettingsUpdate`
  has no `command`. The open route runs it, so a request that could set it could run any program
  on the dev machine. D6 changed to match: the folder shows the command read only.

As built (steps 2-4, the open route):

- **Where:** `devTools/devFiles/openInEditor.ts` (the presets, `resolveEditor`, `buildEditorUrl`,
  `findSearchPosition`, `launchEditorAsync`, `openInEditorAsync`), the open policy
  `resolveOpenPath` and `parseEditorFileParam` in `paths.ts` next to the write policy, and the
  routes in `devFilesPlugin.ts`. `launch-editor` 2.14.2 is a devDependency.
- **The launch is the plugin's own `spawn`**, with launch-editor's guess (`guess.js`) and its
  per-editor line arguments (`get-args.js`), typed in `launchEditor.d.ts`. launch-editor's
  `launchEditor()` inherits the server's terminal and reports a failure without its output, which
  D3 wants. The spawn waits up to 1.5 s: exiting with 0 is opened, a non-zero exit is
  `LAUNCH_FAILED` with the output (4,000 characters at most), a command not on `PATH` is
  `LAUNCH_FAILED`, and a command still running then (a launcher that stays) counts as opened. On
  Windows (not a target) it calls `launchEditor()` itself.
- **Refused as `NO_EDITOR`:** the `OFF` setting, `URL` mode without a template, no editor found,
  a command with a shell operator (`;`, `|`), and a terminal editor (`vi`, `vim`, `nvim`, `nano`,
  `emacs`), which a dev server has no terminal for. The message names the setting to change. The
  new error codes are `NO_EDITOR` (409) and `LAUNCH_FAILED` (502).
- **`AUTO`** is `URL` under WSL (`WSL_DISTRO_NAME` set) when the preset is unset, `vscode` or
  `vscode-wsl`, with the `vscode-wsl` URL. Another editor's URL wouldn't reach a WSL file, so it's
  `SERVER` with that preset's command. Everywhere else `AUTO` is `SERVER`. When `AUTO` picks the
  URL, the command for Vite's overlay is `code`, since the guess finds nothing under WSL.
- **The URLs:** each `{absPath}`, `{relPath}` and `{repoRoot}` is encoded segment by segment
  (`/` kept, a space `%20`, a `#` `%23`, a `&` `%26`), and an unknown `{name}` is left as written.
  `{wslDistro}` outside WSL is `NO_EDITOR`. `webstorm` and `zed` have no URL, so `URL` mode with
  them needs a `urlTemplate`.
- **`search`** also sets the column to the match when the request names none. A file over 32 MB
  isn't searched (it opens at line 1, `searchFound: false`).
- **The open policy:** D3's "dot segments" are `.` and `..`. Dot files and `.claude/` are opened,
  while `node_modules`, `.git`, `.cache` and `.env*` are refused at any depth. A symlink's real
  path is checked against the policy again. A folder is `FORBIDDEN_PATH`, a missing file
  `NOT_FOUND`. A request body is at most 64 KB, and `line` / `column` are integers from 1.
- **`POST open`** answers `DevFilesOpenBody` (`@internal`): `{ opened: 'SERVER' }` or `{ url }`,
  with `path`, `line`, `column` and `searchFound` (null without a `search`). It needs the token and
  is local only, even with `AEK_DEV_FILES_LAN=true`.
- **The status body** gains `repoRoot`, `wslDistro` and `editor`: `DevFilesEditorStatus`, public
  on `aekasha/debug` because the public status body names it. It holds `mode` (resolved),
  `command`, `commandFrom` (`SETTINGS`, `PRESET`, `LAUNCH_EDITOR`, `GUESS`) and `urlTemplate`. All
  three fields are null for another device's request: they hold this machine's paths and commands.
- **Vite's route (D4)** is answered by the plugin and never passed on to Vite's. Its `file` may be
  absolute (the overlay's), repo-relative (the Hub's) or `file://`, with `:line:column`
  (`parseEditorFileParam`), and a path outside the repo is `FORBIDDEN_PATH`. It goes through
  `openInEditorAsync` with `isOverlay` (`URL` mode launches on the server too), and success is an
  empty 200, as Vite's was. With `AEK_DEV_FILES=false` it's refused as `NOT_ENABLED` (404, as
  every dev file route), not D4's 403.
- **Tests:** `openInEditor.test.ts` runs in a temp repo root (the open policy with symlinks in and
  out, `parseEditorFileParam`, `search`, every preset's URL with a space, `#` and `&` in the path,
  `AUTO`'s choices, the request checks, and the launch with `node` as the editor: exit 0, a failure
  with its output, not on `PATH`, a shell operator, a terminal editor). The self-check runs the
  route's refusals against any server. Its opens run only on its own server: the URL with a fake
  scheme, Vite's route launching `node -e ""`, a failing command, and `OFF`.

As built (step 5, the manual matrix, 2026-12-04):

| Machine | Setting | Result |
| --- | --- | --- |
| WSL2 | none (`AUTO`: `URL`, `vscode-wsl`) | the browser asked once to open VS Code, then the file opened at the line |
| WSL2, `yarn dev` in a VS Code terminal and in a plain one | `SERVER`, `vscode` | `opened: 'SERVER'`, the file opened (`code` on `PATH` either way) |
| macOS | none (`AUTO`: `SERVER`, the guess) | the file opened |
| macOS | `SERVER`, `vscode` and `URL`, `vscode` | the file opened |
| LAN | — | not by hand: the self-check's LAN-address requests are `NOT_LOCAL` |

- **`AUTO` stays as planned** (the Open question): both modes work on WSL2. `URL` asks once in the
  browser, and `SERVER` needs `code` on the dev server's `PATH`, which WSL's Windows `PATH`
  interop provides by default. A developer who prefers no prompt sets `SERVER`.
- **Test from a terminal, not the console:** a snippet pasted from chat into the browser console
  failed on macOS with curly quotes. A shell `curl` that reads the token from the app page and
  posts to `open` worked. Phase 3's Editor folder test button replaces both.

### Phase 3: The client, the Debug tools folder and the icons — done

1. `openInEditorAsync` and `createOpenInEditorLink` (D5), and `AppConfig.devFiles.editor`.
2. The Editor folder (D6).
3. The three icons (D9).

As built:

- **Order:** the icons came first (with step 1): the link uses `edit`.
- **The icons** are Bootstrap Icons 1.11.3's files as they are (the repo's version: its `x.svg`
  is the same byte for byte): `plus` (`plus-lg.svg`), `edit` (`pencil-square.svg`), `external`
  (`box-arrow-up-right.svg`), also exported on `aekasha/ui` (`plusIcon`, `editIcon`,
  `externalIcon`). The design page's icon table reads them from `BuiltInIcons.ts`.
- **The project default is merged on the server, not the client** (D2 changed to match): the
  open route, Vite's route and the Hub (Phase 5) resolve the editor on the server, so a client
  merge would only change what the debugger shows. `devFilesPlugin` loads `src/CONFIG.ts` with
  `server.ssrLoadModule`, as the scene gatherer loads its asset switches: on first use, again
  after the file changes (the watcher). `parseProjectEditor` (`localSettings.ts`) takes `mode`
  and `preset` only: anything else (a `command`, an unknown mode) ignores the whole value with a
  terminal warning. The order is the file's keys over the project's over `AUTO`.
- **`GET` / `PUT settings`' body** gains `fileEditor` (the keys the file sets), `projectEditor`
  (`DevFilesProjectEditor`, `@internal`) and `editor` (the resolved `DevFilesEditorStatus`, the
  plugin's: `localSettings.ts` returns `LocalSettingsBody`, without it). `DEV_FILES_SETTINGS_FILE`
  (`@internal`) is the file's name both sides share. `OFF`'s refusal names both sources.
- **Public:** `openInEditorAsync(path, { line?, column?, search? })` and `OpenInEditorOpts` on
  `aekasha/debug` (`DevFiles.ts`, loading `_dbg__OpenInEditor.ts` through the debug loader),
  resolving true when opened and false otherwise; and `DevFilesEditorMode` and
  `DevFilesEditorPreset`, the unions `AppConfig.devFiles.editor` names (the protocol's
  `DEV_FILES_EDITOR_MODES` / `_PRESETS` stay `@internal`, `satisfies` them).
- **The client** (`_dbg__DevFiles.ts`): `_readDevFilesSettings`, `_updateDevFilesSettings`,
  `_postOpenInEditor`. `_dbg__OpenInEditor.ts`: `_openInEditorAsync` (the server's answer or null;
  a `url` opened through a temporary `<a>`'s click; `searchFound: false` a warning toast "Opened
  at line 1"; a failure an alert toast "Not opened: <path>", `NO_EDITOR`'s with "(Debug tools →
  Editor)"), the setting the links read (`_getEditorStateAsync`, asked once and kept;
  `_refreshEditorStateAsync` and `_setEditorSettings` update every shown link), and
  `createOpenInEditorLink`: the button is hidden while `OFF`, disabled with the reason where the
  page can't open files (`NOT_LOCAL`: "Files open from the dev server’s machine only"),
  `beforeOpenAsync` runs first (a rejection is a toast and nothing opens). Styles in
  `DevFiles.module.scss` (`editorLink`, `editorLinkPath`, `editorFileRow`, `editorFileLabel`).
- **The Editor folder** (`debug/_dbg__DebugToolsEditorFolder.ts`, after "File server"): "Open
  files by" (Auto, Server command, Browser URL, Off), "Editor" (the presets; "None" only when the
  project names no editor), "URL template" (shown for `custom` or when the file has one; empty
  removes it), then monitors "In use" (the resolved mode, "(Auto’s pick)" under `AUTO`),
  "Command" (and where it's from; hidden while `OFF`), "URL" (in `URL` mode), the settings file's
  link (an empty `PUT settings` makes a missing file first), "Test: open src/CONFIG.ts" (a reasoned
  button: a success toast says whether it launched or handed the URL to the browser; the click is
  the browser's user activation, which a URL needs) and a note (saved in `aekasha.local.json`, the
  project's default, the file's warning, or why it's read only). A pick equal to the inherited
  value (the project's default, else `AUTO` / no preset) removes the key, so the file holds only
  what differs. The fields' `default` is that inherited value, so their reset button shows while
  the file overrides it; the tab is rebuilt when the server's answer changes what's inherited (a
  field's default is fixed at its creation). The tab's `onOpen` asks the server again
  (`refreshEditorFolder`). A refused write is a toast and the fields read the file again.
- **Checked** in headless Chromium (WebGL2) on `scene01`: the folder renders with the developer's
  file (`SERVER`, `vscode`: "code (the preset)"), no console error. Tests:
  `_dbg__OpenInEditor.test.ts` (the open, the URL's click, the toasts, the link's states and
  `beforeOpenAsync`), `localSettings.test.ts` (the project default).
- **For Phase 4:** the scene runner's `debugger` shot of the Debug tools tab
  (`drawer.debugToolsControls`) changes by the Editor folder's collapsed row.

### Phase 4: File links in the debugger — done

1. `getValueSourceItems`' `file` and its users (D7), with `createOpenInEditorLink`
   (`debug/_dbg__OpenInEditor.ts`).
2. The scene runner's debugger shots updated where a window changed, and the Debug tools tab's
   (Phase 3's Editor folder).

As built (step 1):

- **The lookup is new, not `findSceneAssetFile`:** for an inline camera, light, sky box or fog
  that one answers the file its save would move it into, which doesn't exist yet.
  `findSceneAssetSource(kind, sceneId, id)` (`_dbg__SaveEntries.ts`) answers the asset's own
  file, or for an inline one the scene JSON with `search` its id as Prettier writes it
  (`"appId": "<id>"` for a camera or a light, else `"id": "<id>"`). A listed id with no file
  of its own (an inline material or PostFX pass, which `__inlineAssets` doesn't name) counts as
  inline. It answers null for an asset the scene JSON doesn't list (code-made) or data without
  paths. `findSceneEntrySource(sceneId, id)` does the same for a scene's own entries (texts,
  placed decals). The type is `SourceFileRef` (`{ path, search? }`).
- **The row:** `getFileRowItem(label, file | () => file)` (`_dbg__DebugWindowGrid.ts`) is a
  custom grid item. Its row is a subgrid (`DebugWindowGrid.module.scss`' `fileRow`), so the label
  sits in the label column and `createOpenInEditorLink` in the control column, inside folders too.
  A function is read on every refresh, the link is made again only when the path or search
  changes, and no file hides the row. `getValueSourceItems`' `file` puts it after "Origin".
- **The users:**
  - the camera and light windows (`findSceneAssetSource` in the current scene);
  - the text and placed decal windows (`findSceneEntrySource`, JSON ones only);
  - the Sky box tab's first folder (the active sky box, in its scene) and the Fog tab's (the fog
    showing, unless it's made in code), both read on every refresh.
- **PostFX:** its tab has no folder and its passes are files of their own. The tab's top pane
  gets a "Scene file" row (the scene JSON at `"postFx`: the list and `postFxEnabled`), and each
  pass's edit window gets a "File" row after its id.
- **The material editor:** its info section was one HTML string, re-rendered on refresh, which
  can't hold a CMP. It is now DOM (`createInfoList`): one `dl` whose Source value is the link.
  Only the status and the textures are re-read, by the Params tab's `onRefresh`, and a selection
  rebuilds the drawer. The Settings tab's empty note went the same way.
- **The Assets info window:** a texture whose File is its image gets a "JSON" row for its
  `*.texture.json`. An array's or an atlas slot's File is already its JSON, and becomes the link.
  The Texture set folder has a "File" row under each set's row.
- **Tests:** `_dbg__SaveEntries.test.ts` (the lookups) and `_dbg__DebugWindowGrid.test.ts` (the
  row and its refresh, the value source rows).

As built (step 2):

- **Recorded:** the `debugger` configuration on all 41 runs (`yarn verify:scenes --config debugger
  --update`, local baselines). Before recording, a run without `--update` failed 37 of them:
  - from this branch: the PostFX drawer (its Scene file row), the light window (its scrollbar),
    the material editor's Params (the Source row on one line) and the Debug tools drawer (Phase
    3's Editor folder);
  - from `main` since the local baselines were recorded: the drawer's `exampleHub` tab (p105
    Phase 3 removed it: every scene-tab scene's tab order), the key shortcuts' `sc-snapshot` row,
    About's versions, and the GPU memory and stats panels' figures.
  A second run on `testDebugScene` and `thirdPersonGymScene` passed.
- **What the shots don't show:** a window's shot is its visible height, so the camera, light and
  PostFX pass windows' File rows (at their ends) aren't in them. The text window's shot is a text
  made in code, which has none. The drawer tabs' shots show the rows (the PostFX tab's Scene file).
- **Found by the run:** the material editor's Params tab failed to build (`updateText` on a `dd`
  made without `text`). It was fixed before the recording.

### Phase 5: The Hub's links — done

1. The token in the dev Hub, `hub.ts`' click and the repo-relative hrefs (D8). The project default
   (`AppConfig.devFiles.editor`) needs nothing here: the server applies it (Phase 3).
2. Checked on both machines.

As built:

- **The token:** `devFilesPlugin` (`DEV_FILES_PLUGIN_NAME`) gives the other plugins its token
  through Vite's plugin `api` (`DevFilesPluginApi.getToken()`, null while `AEK_DEV_FILES=false`),
  and `hubPlugin` finds it in `configResolved`. A dev build's shell writes
  `<meta name="aek-dev-files" content="%AEK_DEV_FILES_TOKEN%">` (`HUB_DEV_FILES_TOKEN_PLACEHOLDER`,
  `devTools/hub/devProtocol.ts`) next to the socket's meta, and `hubPlugin` fills both when it
  serves a page (`fillPlaceholders`, the rebuilding page too): never on disk. It's the app page's
  token.
- **The click is the dev client's, not `hub.ts`' (D8 changed to match):** only dev pages have
  editor links and only dev builds load `_devClient.ts`, so the public `hub.js` lost a handler it
  never used. A plain left click reads the file and line back from the href
  (`readOpenInEditorHref`, `devProtocol.ts`) and posts them to `POST open` with the token; a `url`
  answer is clicked through a temporary `<a>`, as `_openInEditorAsync` does. A modified click
  follows the href to Vite's route (Phase 2's handler, on the server).
- **Errors are toasts** ("Not opened: <path>", `NO_EDITOR`'s with "(the app’s Debug tools →
  Editor)", `NOT_LOCAL`'s "Files open from the dev server’s machine only"), from a chunk of their
  own, `hub/_assets/ts/_devToasts.ts` (a toaster in the Hub's HUD root, `_kitRoot.ts`), loaded on
  the first one. It's on `DEV_ONLY_SCRIPT_MODULES` (`HUB_DEV_TOASTS_FILE`) with the dev client.
- **The protocol:** a Hub script imports the engine only through its entries, where the dev files'
  names are internal, so `devProtocol.ts` re-exports `DEV_FILES_ROUTE_BASE`,
  `DEV_FILES_TOKEN_HEADER`, `DEV_FILES_TOKEN_META` and the open's types from `DevFilesProtocol.ts`
  (on `engineImports.test.ts`' list).
- **The hrefs:** `openInEditorHref` (`markdown.ts`) takes an absolute path and writes it
  repo-relative (`/__open-in-editor?file=src%2FCONFIG.ts%3A12`); the API pages' source links
  (`api/render.ts`) use it now too. The `claude-md` links, `repo:` links and the roadmap's plan
  links already did.
- **Found while checking: fuzzy links.** markdown-it's `linkify` made a domain of a file name in
  the text: "CLAUDE.md" linked `http://CLAUDE.md` (22 times, on the changelog and Writing Hub
  pages), which redirects to Claude Code's docs (`.md`, `.sh`, `.py` are TLDs). `createHubMarkdown`
  sets `fuzzyLink: false`: only a URL with its scheme links. The texture sets guide's two domains
  are links now, and the authoring guide's Markdown line says so.
- **Tests:** `devTools/hub/editorLinks.test.ts` (the repo-relative href, a `repo:` link in `dev`,
  the href read back with a space, `#`, `&` and `:` in the path, the hrefs that aren't editor
  links, and the fuzzy links). A public `yarn hub:build` holds no editor link, token meta or click
  handler.
- **Checked by hand (2026-12-04):** the `claude-md`, API source and `repo:` links (a file, a
  heading, `.claude/`, the roadmap's plans and phases) open the file at their line.

### Phase 6: Hub and docs — done

1. The Hub's debugger page: opening files, the setting, the modes and presets, WSL2 and the
   overlay's limit. The dev files page: the new routes.
2. `devTools/devFiles/CLAUDE.md` (the routes, the settings file, the guard, the plugin's `api`),
   `src/_engine/debug/CLAUDE.md` (the Editor folder, the file links), `devTools/hub/CLAUDE.md` (the
   links: repo-relative hrefs, the dev client's open and its `_devToasts.ts` chunk, the token meta
   filled when served; its API Documentation line still says the source link is
   `/__open-in-editor`), `hub/CLAUDE.md` (the Markdown bullet: `repo:` links open the editor
   through the dev files; only a URL with its scheme is linked), and the root `CLAUDE.md`'s dev file
   server line (the settings file).
3. `readme.md`: opening files from the debugger. `yarn hub:build`.

As built:

- **No dev files page of its own:** the dev files are the debug suite page's "Dev file server"
  section (its `aek:covers` was "Debug system, Dev files"). Step 1 went into that page: a section
  "Open in your editor" (the file rows, `openInEditorAsync`, the Editor folder and the presets'
  commands and URLs, the settings file, WSL2, which files and from where, Vite's overlay) before
  "Dev file server", whose last paragraph names the two new things the server does. The public
  page says what the server does, not the route names (`POST open`, `GET` / `PUT settings`):
  those are internal, in `devTools/devFiles/CLAUDE.md`.
- **A new `## Open in editor` section in `devTools/devFiles/CLAUDE.md`** (the server side: the
  settings file, resolving, `POST open`, the launch, the guards, Vite's route, the plugin's
  `api`), so the debug suite page's `aek:covers` gained "Open in editor". The debugger's side
  is a bullet of `src/_engine/debug/CLAUDE.md`'s Debug system, not a second section of the same
  name. `devTools/hub/CLAUDE.md` has an "Editor links" bullet.
- **Found: Windsurf opens without its line in `SERVER` mode.** launch-editor 2.14.2's
  `get-args.js` has no case for `windsurf`, so the file opens at its top unless `LAUNCH_EDITOR`
  is set. Recorded as a trap in `devTools/devFiles/CLAUDE.md`'s launch bullet; fixed in Phase 7.
- **`yarn hub:build`** (2026-12-04): passed, with 21 warnings, all from files this branch doesn't
  change (`BrowserBehavior.ts`' `@internal` names on `aekasha`, the terrain JSDoc's
  `{@link}`s). The public page holds no editor link or token meta.

### Phase 7: Versions and done — done

`package.json` (an engine minor), `CHANGELOG.md` (Engine, Project), and
`yarn checkVersions --against main`. Mark the plan done. The Project section also names Phase 5's
fix: the Hub's Markdown no longer makes a domain of a file name (`CLAUDE.md` linked
`http://CLAUDE.md`).

As built:

- **Windsurf's line in `SERVER` mode (Phase 6's open item, fixed first):** `getEditorFileArguments`
  (`openInEditor.ts`) gives the commands on `VSCODE_FORKS` (`windsurf`) VS Code's
  `-r -g <file>:<line>:<column>`, and every other editor launch-editor's `get-args.js`. Unit tests
  in `openInEditor.test.ts`; not checked with Windsurf by hand.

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
