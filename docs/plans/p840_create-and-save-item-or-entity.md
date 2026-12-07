Status: draft | not-implemented (epic)
Category: Debugger, File system
Blocks: _DONE_p841_open-in-editor-and-local-settings.md, _DONE_p842_create-dialog-framework-and-first-forms.md, _DONE_p843_create-forms-for-assets.md, _DONE_p844_create-scenes-and-scene-entries.md, _DONE_p845_physics-objects-in-scene-json.md, _DONE_p846_character-assets-in-json.md
Related: `src/_engine/debug/CLAUDE.md` (the Æ menu and save sources, drawer tabs), `devTools/devFiles/CLAUDE.md` (the dev file server), `devTools/gather/CLAUDE.md` (the gathered types, the dev data), `src/_engine/ui/CLAUDE.md` (forms, overlays)

# Create Items and Entities from the Debugger — Epic

## Goal

The debugger can create every kind of asset and entity JSON the engine reads, and open any of
them in the developer's editor:

- **Create.** A "Create" button on each debugger tab that owns a JSON type, and a Plus button next
  to the Æ button whose menu lists every type. Both open a Create dialog made for that type. The
  dialog has:

  - its fields, with the required ones marked and every field validated;
  - an id field (unique in its id space) and a folder field (where the file goes);
  - id pickers for the fields that name another asset, searchable by id and name, with a preview
    where one is cheap;
  - an "Add to scene `<current>`" option;
  - the buttons Cancel, Create and Create and open.

  The new JSON is written through the dev file server, like every save since p355. There is no
  route of the dialog's own.

- **Open in editor.** One setting says how a file opens in the developer's editor (VS Code, Cursor,
  a JetBrains IDE, …). It works on macOS, Linux and Windows' WSL2, and is edited in the Debug tools
  tab and kept in a per-developer settings JSON. The Create dialog's "Create and open", a file link
  with an edit icon in every edit window that knows its JSON, and the Hub's source links all use it.

Two of the tabs the request names, Physics API controls and Character controls, have no JSON type
to create yet. Two child plans add those data formats (p845, p846).

## Notices and risks

- **Vite's `/__open-in-editor` is open to the LAN.** Vite 6.4.3 registers it unconditionally,
  with no token, origin or local-only check. `yarn dev` runs with `--host`, so any device on the
  network can make the dev machine launch an editor on a path of its choosing, today, through the
  route the Hub's source links use. p841 puts a guard in front of it (local requests only) in its
  first phase.
- **Why the Hub's editor links work on the MacBook and not on WSL2.** The links `fetch`
  `/__open-in-editor`. Vite's bundled launch-editor then guesses the editor:

  - It reads `LAUNCH_EDITOR`, the running processes and `VISUAL` / `EDITOR`, in that order.
  - On macOS, `ps` lists the VS Code app, so the guess finds it.
  - Under WSL2, VS Code runs on Windows. The Linux side has only the `node` of the VS Code server,
    and the variables are empty, so the guess finds nothing and nothing opens.
  - Its WSL special case only handles `/mnt/…` paths, and this repo is under `/home/`.

  p841 fixes this in two ways, and either works on WSL2:

  - The server launches the editor with a configured command. `code` works from WSL, through the
    VS Code server's remote CLI or the Windows `code` script.
  - The browser opens a URL. On WSL2 that's `vscode://vscode-remote/wsl+<distro>/<path>:<line>`,
    with the distro read on the server from `WSL_DISTRO_NAME`.

- **Physics objects and characters have no JSON type.** Physics bodies are created only in code
  (`createPhysicsEntity`). "Physics objects in the scene JSON schema" is still a roadmap item in
  `readme.md`, and characters have no asset JSON. Their Create buttons need new engine data formats
  first: p845 and p846. They are the largest and riskiest plans of the epic:
  - **Determinism.** A scene load's bodies must be created before physics' `entered` hook settles
    and releases stepping.
  - **Code-only parts.** Some parts are still code (body plans, the app's character visual), and
    need registries by id before data can name them.
- **Not every gathered type gets a form:**
  - `*.impostor.json` is a bake output with its own exporter (`_dbg__ImpostorExport.ts`).
  - `*.textureAtlas.json` needs a cell editor. It's a follow-up.
  - `*.scene.json` has 2,124 JSON-Schema nodes. Create scene (p844) writes a minimal scene: an id,
    its folder, a scaffolded `sceneFile` and a starter. Its lists are filled through "Add to scene".
- **Forms are written by hand, per type.** No zod in the browser (D3). A generic form generated
  from the schemas would cover the simple types and fail on the large ones, the discriminated
  unions and the free-form `params` records. A hand-written form keeps to the fields a new asset
  needs, and the server's dry run against the real schema is the authority. A test keeps each
  form's output valid as the schemas change.
- **Previews cost different amounts, so they're scoped (D4, p843):**
  - **Cheap:** a PNG, JPG or WebP texture is an `<img>`, and a font is a CSS `@font-face` sample.
  - **Not cheap:** a KTX2-only texture needs a GPU load and `renderTexturePreviewAsync`'s readback.
    It's lazy, at most two at a time, and cached.
  - **None:** materials, meshes and imported assets get no 3D thumbnails (a follow-up). A material
    shows a colour swatch.
- **Each create reloads the page.** A new gathered file changes the generated data, so the
  gatherer's plugin sends a full reload (existing dev behaviour).
  - "Create and open" opens the editor before that.
  - The dialog's state isn't kept across the reload.
  - p842 checks that the reload lands on the same scene.
- **Writing `.ts` files from the browser.** The scene file and the TSL files a new scene, TSL
  material or PostFX needs are `.ts`, which the dev file server refuses today. They're written
  from fixed templates on the server (D6): the client sends a template id and names, never code.
- **Renamed.** The prompt's title "Create and save an item/entity" becomes "Create Items and
  Entities from the Debugger": the save half exists (p355). The file name stays. The category
  becomes "Debugger, File system".

## Grounding (2026-12-03)

- **The dev file server** (`devTools/devFilesPlugin.ts`, `devTools/devFiles/`, the client
  `src/_engine/debug/DevFiles.ts`). Four routes under `/__aek/files/`:

  - `GET status`, `GET read`, `PUT stage` and `POST commit`.
  - Nothing lists folders or files, and nothing runs a process.

  A commit `write` with `expectedHash: null` creates a file:

  - an existing file is a `CONFLICT`;
  - missing folders are made;
  - the plugin emits a watcher `add`.

  Every gathered-suffix JSON is validated (`validateGatheredJson`, an `INVALID_SCHEMA` error with
  the issues by path) and formatted with Prettier. `dryRun: true` runs every check and writes
  nothing. Backups go to `.cache/dev-files/backup/`, and the "Confirm writes" setting shows
  `confirmDevFilesWrites`.

  Roots `src/app/`, `src/toolkit/` and `src/public/`, `aek-assets/` and the decoders denied. The
  extensions are `.json .png .jpg .jpeg .webp`. Writes come from the server's machine unless
  `AEK_DEV_FILES_LAN=true`, and every route checks the host and origin and the per-start token.

- **The closest existing "new file"** is p355 §2.6's move of an inline camera, light, sky box or
  fog into its own JSON:

  - `findInlineAssetFile` (`debug/_dbg__SaveEntries.ts`) refuses a taken id or path.
  - `getInlineFileSchemaRef` builds the relative `$schema`.
  - `buildMoveWrite` (`debug/_dbg__SaveData.ts`) writes `{ path, expectedHash: null, json }`, with
    the scene JSON in the same batch.

  The impostor and material decal exporters create files the same way.

- **The gathered types** are `GATHERED_SUFFIXES` and `GATHERED_SCHEMAS`
  (`devTools/gather/gatheredJson.ts`), twenty of them. Their JSON Schemas are written to
  `.schemas/` (`devTools/gather/jsonSchemas.ts`, zod 4's `toJSONSchema`).
  - **Ids:** an asset's id is its `id` field or its file name (`getIdFromFileName`). A camera's or
    light's is `entityOpts.appId`. Textures, texture arrays, atlases and atlas slots share one id
    space.
  - **A duplicate id** fails the gather (`claimIds`). `validateGatheredJson` doesn't check
    uniqueness.
- **The development data** (`getGeneratedAppData()`) has a section per registry, each entry with
  its repo-relative `__sourcePath`, and the scenes with `__inlineAssets`:
  - The sections: scenes, cameras, lights, geometries, textures, textureSets, materials,
    mergeMaterials, meshes, importedAssets, skyboxes, fogs, postFx, impostors, fonts.
  - **No section:** terrain blocks, scatters, decal sets, texture atlases and texture arrays, so
    nothing can list all of them in the browser. They appear only inside the scenes that use them,
    or as slot textures.
  - **Production data** has scenes only, without paths.
- **The layout rules** (`devTools/layout/layoutRules.ts`):
  - **App:** a scene's folder `src/app/scenes/<sceneId>/`, and the type folders `APP_ASSET_FOLDERS`
    (`cameras`, `fonts`, `geometries`, `importedAssets`, `impostors`, `lights`, `materials`,
    `meshes`, `postFx`, `skyboxes`, `terrainBlocks`, `textures`).
  - **Toolkit:** its category folders, an asset in a folder of its own (`materials/<id>/`, …).
  - A file elsewhere fails `layout.test.ts`. Fogs, scatters and decal sets have no app type folder.
- **The debugger:**
  - **The Æ menu** is a hard-coded list (`getAekashaMenuItems`, `debug/_dbg__OnScreenTools.ts`) in
    the top-left box's `UNDO` group (`getUndoTools`). It's built on the kit's `createMenu`, and
    nothing else can add an item to it.
  - **A tab's heading row** has a slot for buttons: `DebuggerTabDef.headerButtons`, after the
    title. It holds the clear-LS buttons and the sky box's and fog's Copy JSON today.
  - **Drawer tabs:** there are 22. There is no Terrain or Instancing tab.
  - **The Debug tools tab's settings** are in local storage (`AEK_debugTools`), some defaulted from
    `AppConfig` (`devFiles.*`).
  - **Icons:** the kit has no plus, edit or external-link icon (`ui/core/icons/`, Bootstrap
    Icons).
- **Where an entity's values come from (p150).** `getValueSourceItems`
  (`debug/_dbg__DebugWindowGrid.ts`) shows the origin rows: "Scene config (JSON)" or "Code",
  persistable or not, and the local storage override.
  - It's used by the camera, light, placed decal and text edit windows.
  - The origin is only the `EntityDebugData.source` flag. The file is found through the dev data:
    `findSceneFile` and `findSceneAssetFile` (`_dbg__SaveEntries.ts`), which the save sources use.
  - The material editor shows a "Source" row with `__sourcePath`, and the Assets info window a
    texture's `file`.
- **The UI kit's forms:**
  - `createForm` (`ui/forms/Form.ts`) validates every field's `required` and `validate`, shows the
    error summary, and has `setError` for a failed submit.
  - `createSelectField({ searchable })` filters by a substring of the label only.
  - `scoreText` and `matchesWords` (`ui/data/Filter.ts`) are the fuzzy matching the command
    palette and the list use.
  - There is no combobox field.
  - The closest id picker is the material editor's selector grid (`_dbg__MaterialEditorSelector.ts`,
    a search over id and name, a swatch slot "reserved for preview thumbnails").
- **Texture previews:** `renderTexturePreviewAsync` (`kernel/assets/debug/_dbg__TexturePreview.ts`)
  draws a loaded `THREE.Texture` (KTX2, arrays, atlases) into a render target and reads it back.
  - It's used by the Assets info window (arrays and atlases only), the decal cell thumbnails and
    the font atlas window.
  - Nothing previews an asset that isn't loaded.
- **Physics and characters:** see p845's and p846's Grounding.

## The gathered types

Each type, the child plan that makes its Create form, the tab whose Create button offers it and
the Plus menu's group. "Refs" are the fields that name another asset, which get an id picker.

| Type (suffix)                                                                     | Plan      | Tab                       | Plus group             | Refs                                                                  | Form                                                                      |
| --------------------------------------------------------------------------------- | --------- | ------------------------- | ---------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| camera `.camera.json`                                                             | p842      | Camera controls           | Scene                  | none                                                                  | small: `type` (PERSPECTIVE, ORTHOGRAPHIC) and its fields                  |
| light `.light.json`                                                               | p842      | Light controls            | Scene                  | SPOT `map` → texture                                                  | medium: five light types                                                  |
| fog `.fog.json`                                                                   | p842      | Fog                       | Rendering              | none                                                                  | small: `mode` and its block                                               |
| sky box `.skybox.json`                                                            | p842      | Sky box controls          | Rendering              | `base.textureId` → texture                                            | an id and a preset or a base type; the layers are edited in the tab after |
| PostFX `.postFx.json`                                                             | p842      | PostFX controls           | Rendering              | `tslFile` (a template)                                                | small, with its `.ts`                                                     |
| texture `.texture.json`                                                           | p843      | Assets                    | Textures and materials | none (its image file)                                                 | the image, colour space, flipY, the `optimize` basics                     |
| texture array `.textureArray.json`                                                | p843      | Assets                    | Textures and materials | `layers[]` → texture                                                  | a list                                                                    |
| texture set `.textureSet.json`                                                    | p843      | Assets                    | Textures and materials | packing slots → texture                                               | medium: `packings` or `procedural`                                        |
| material `.material.json`                                                         | p843      | Assets, material editor   | Textures and materials | map params and inputs → texture, set, atlas                           | the type, the common params; a TSL type gets its `.ts`                    |
| merge material `.mergeMaterial.json`                                              | p843      | Merging, Assets           | Textures and materials | `materials[]` → material                                              | a list                                                                    |
| geometry `.geometry.json`                                                         | p843      | Assets                    | Geometry and meshes    | MERGED parts → geometry                                               | primitives first, MERGED later                                            |
| mesh `.mesh.json`                                                                 | p843      | Assets                    | Geometry and meshes    | `geo` → geometry, `mat` → material                                    | small with refs                                                           |
| imported asset `.importedAsset.json`                                              | p843      | Assets                    | Geometry and meshes    | none (its GLB)                                                        | the file and the core options                                             |
| font `.font.json`                                                                 | p843      | Text, Assets              | Text                   | none (its font file)                                                  | the file, charset, type; then the encode                                  |
| decal set `.decalSet.json`                                                        | p843      | Decals                    | World                  | importedAsset, material                                               | the easiest                                                               |
| scatter `.scatter.json`                                                           | p843      | Plus menu only            | World                  | items → geometry, material; source → importedAsset                    | medium: three source types                                                |
| terrain block `.terrainBlock.json`                                                | p843      | Plus menu only            | World                  | material, scatter, decal set; geometry → importedAsset or a generator | medium                                                                    |
| scene `.scene.json`                                                               | p844      | Plus menu, scenes listing | Scene                  | every list                                                            | minimal; lists by "Add to scene"                                          |
| physics objects (new: a mesh's `physics`, a scene's `physicsBodies` and `joints`) | p845      | Physics API controls      | Physics                | mesh, app ids                                                         | new format                                                                |
| character (new: `.character.json`, a scene's `characters`)                        | p846      | Character controls        | Physics                | mesh, controller and brain kinds                                      | new format                                                                |
| texture atlas `.textureAtlas.json`                                                | follow-up | —                         | —                      | slots, cells → texture                                                | a cell editor                                                             |
| impostor `.impostor.json`                                                         | excluded  | —                         | —                      | atlas                                                                 | a bake output: the LOD tab's impostor export makes it                     |

## Decisions

These are the contract the children implement. A child records what it builds differently under
its phase's "As built", and updates the decision here.

- **D1, one registry of create forms.** `registerCreateForm(def)` on `aekasha/debug` (p842). It's
  kept by the thin module before the debug implementation loads, as `debug/CLAUDE.md`'s
  registrations are. A def has:

  - `type` and `label`;
  - `group`: the Plus menu's group, and `icon`;
  - `tabIds`: the tabs whose Create button offers it;
  - `fields`: the field descriptors (D3);
  - `defaultFolder(ctx)`: where the folder field starts;
  - `toFiles(values, ctx)`: the writes, the JSON and any template file;
  - `sceneList`: the scene JSON list "Add to scene" appends its id to, if any.

  The kernel registers its types from its debug install, and each feature its own from
  `ctx.onDebug`. The Plus menu and the tabs' buttons read the registry, so p845's and p846's types
  and an app's own forms plug in without touching the dialog.

- **D2, the dialog.** `openCreateDialog(type, preset?)` (p842) is one dialog shell for every type,
  a kit `openDialog` holding a `createForm`:

  - **The id field:** the format, and unique in its id space against the dev index (D4).
  - **The folder field (D5).**
  - **The type's fields.**
  - **"Add to scene `<current>`" (D7):** shown when the type has a scene list. Checked by default
    when a scene is current.
  - **The footer:** Cancel, Create, Create and open. "Create and open" is disabled with its reason
    when the editor is off (p841).

  A submit:

  1. runs the client checks;
  2. runs the server's dry run;
  3. shows the confirm dialog when "Confirm writes" is on;
  4. commits;
  5. shows a toast;
  6. opens the editor (for "Create and open");
  7. leaves the reload to the gatherer.

- **D3, validation without zod in the browser.** Each type's form is a list of field descriptors
  written by hand:

  - The kinds: `id`, `text`, `number`, `select`, `toggle`, `vector3`, `color`, `ref(kind)`,
    `refList(kind)`, `file(extensions)`, `folder`, and `variant` (a discriminator whose choice
    shows its own fields).
  - Each descriptor has `required`, a `validate` and a JSON path.

  A descriptor module is pure data and functions, with no DOM. That way a devTools test can import
  every form and check that its `toFiles` output passes `validateGatheredJson`, for its defaults
  and a filled example. The test goes on `devTools/engineImports.test.ts`' list with its reason.

  The server's dry run is the authority. Its `INVALID_SCHEMA` issues map to the fields by JSON
  path, and an issue no field owns becomes the form's error.

  Bundling zod and the schemas into the debug chunk was the alternative. It was rejected for the
  size, and because a generated form can't handle the large types anyway.

- **D4, the dev index.** The gather adds a development-only `__index` to the development data: one
  row per gathered file, `{ type, id, name?, sourcePath, previewUrl? }`.
  - It covers the types without a section (terrain blocks, scatters, decal sets, texture atlases
    and arrays).
  - The id pickers, the id uniqueness check and the file links read it.
  - Production data doesn't change, and `yarn verify:baselines` keeps it so.
- **D5, folders.** The folder field offers:

  - the current scene's folder;
  - the type's app folder;
  - the toolkit's folder for the type, a new folder named after the id where the toolkit's layout
    wants one;
  - the folders the dev file server lists.

  New route: `GET list?dir=` lists a folder's subfolders and its files with given extensions,
  under the read policy.

  The commit's checks gain a layout check for a created file: the path against `layoutRules.ts`,
  refused as `LAYOUT` with the rule it misses. So a Create never leaves a file that fails
  `layout.test.ts`. The missing app type folders (fogs, scatters, decal sets, …) are added to
  `APP_ASSET_FOLDERS` as their forms land.

- **D6, template writes.** A commit write may be `{ path, template, vars }` instead of `json` or
  `blob`:
  - **The templates** are real `.ts` files in `devTools/devFiles/templates/`, compiling as they
    are with placeholder identifiers, so `tsc` checks them. The server replaces whole identifiers.
  - **The vars** must match `^[A-Za-z][A-Za-z0-9_]*$`.
  - **`.ts` is written only this way,** only under `src/app/` and `src/toolkit/`, with the same dry
    run, backups and confirm.
  - **The templates:** `sceneFile`, `tslMaterial` (per node material type), `postFx`.
- **D7, add to scene.** The dialog reads the current scene's JSON (`readDevFile`). It appends the
  new id to the type's list, in the same commit, with the scene file's hash as `expectedHash`. p844
  adds the same for existing assets.
- **D8, the entry points:**
  - **The Plus button:** a tool next to Æ in `getUndoTools()` with the kit's `plus` icon. Its menu
    is built from the registry by group, and is disabled with the save-off reason when the dev file
    server can't write.
  - **The tabs' Create button:** in each tab's `headerButtons`, the tabs named in the defs'
    `tabIds`. A tab with more than one type opens a menu of them (the Assets tab).
  - **The material editor:** its selector gets a "New material" card.
- **D9, open in editor.** p841: a gitignored per-developer `aekasha.local.json` at the repo root
  holds the editor setting (`AppConfig.devFiles.editor` gives the project's default). A guarded
  `POST open` route opens a repo file, at a line or at the first line holding a text. The Debug
  tools tab edits the setting, and every file link in the debugger and the Hub goes through it.

## Child plans

1. **p841 Open in editor and local settings.** No dependency. It closes the LAN hole, so it goes
   first. It fixes the Hub's links on WSL2, adds the file links to the edit windows, and adds the
   kit's icons.
2. **p842 The Create dialog framework and the first forms.** D1-D8, the kit's combobox field, and
   the camera, light, fog, sky box and PostFX forms. It covers the request's Skybox, PostFX, Light
   and Camera tabs.
3. **p843 Create forms for assets.** The texture, material, geometry, mesh, imported asset, font,
   decal set, scatter and terrain block forms, and the previews. It covers the Assets tab.
4. **p844 Create scenes and scene entries.** Create scene with its scene file, and "Add to scene"
   for existing assets.
5. **p845 Physics objects in the scene JSON.** A mesh's `physics`, a scene's `physicsBodies` and
   `joints`, and their Create forms. It covers the Physics API controls tab.
6. **p846 Character assets in JSON.** The `*.character.json` type, a scene's `characters`, and its
   Create form. It covers the Character controls tab.

## Branches and PRs

- Each child has its own branch into `main`, one PR when its last phase is done, in the order
  p841, p842, then p843 and p844 in either order. Each is a minor engine bump of its own (new
  debugger features and `aekasha/debug` APIs, additive), so no integration branch.
- p845 and p846 have their own branches, after p842 (their Create forms use its registry). Their
  data-format phases don't need it and can start earlier. Each is a minor engine bump, and each
  bumps the app too: p845 for its two verification scenes, p846 for its visual factory and the
  migrated scene.
- A branch that changes the dev file server or the gather adds a Project section to its changelog
  entry.

## Verification

Each child's own, plus for the epic:

- `yarn test`: the forms' `toFiles` against the schemas (D3), the dev file server's new routes and
  refusals, the template rendering.
- `yarn verify:devFiles`, extended by each child that adds a route or a write kind.
- `yarn verify:ui`: the new kit field and icons in the component library.
- `yarn verify:baselines`: no create code, dev index or editor code in a production build.
- By hand: a Create of each type from its tab and from the Plus menu, and the file opening on macOS
  and on WSL2.

## Follow-ups

- The texture atlas form (a cell editor over slots and generated cells).
- Material and mesh thumbnails, rendered by the material editor's stage.
- Writing a physics entity's or a character's pose back to its JSON (a save source).
- Creating a texture, model or font by dropping a file on the dialog (a `stage` of the file into
  the chosen folder).

## Open questions

None block the epic. Each child lists its own.
