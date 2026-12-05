Status: in progress | Phases 1-3 implemented
Category: Debugger, Scenes
Epic: p840_create-and-save-item-or-entity.md
Related: `src/_engine/kernel/scene/CLAUDE.md` (scene loads, `?startScene`), `devTools/gather/CLAUDE.md`, `devTools/layout/CLAUDE.md` (the scene folders), `src/_engine/debug/CLAUDE.md` (the scenes listing)

# Create Scenes and Scene Entries

## Goal

- **Create scene.** A form that writes a new scene: its folder, its `*.scene.json`, and its scene
  file from a template. It can start empty or with a camera, lights and a ground. "Create and open"
  opens the scene file and starts the new scene.
- **Add to scene.** A dialog that lists existing assets in a scene's JSON, for every list a scene
  has. p842's "Add to scene" covers an asset as it's created; this covers one that already exists.

## Notices and risks

- **A scene is small on purpose.** The scene schema is the largest (2,124 JSON-Schema nodes): every
  feature adds its fields. Create scene writes only what a scene needs to load: `id`, `sceneFile`,
  `name` and `description`, and the starter's entries. Everything else is added through "Add to
  scene", the debugger's tabs, or by hand.
- **A new scene folder is a layout rule of its own.** The scene folders' rules are built from the
  folders that exist (`getSubfolderRules`, `devTools/layout/layoutRules.ts`). So a created
  `src/app/scenes/<id>/` passes `layout.test.ts` with its files named after the id, which is what
  this form writes. A scene file elsewhere is refused by p842's layout check.
- **The scene's registration.** The gather registers a scene from its JSON, with no app code to
  change. A new scene shows in the debugger's scenes listing after the reload. A scene the app's
  menu or `src/index.ts` should start is still the app's own change.

## Grounding (2026-12-03)

- **A scene's JSON** (`schemas/SceneSchema.ts`, `createSceneAssetSchema`):
  - `id` and `sceneFile` are required. `sceneFile` is relative to `src/app/`, written `./scenes/<id>/<id>.ts`
    (`src/app/scenes/assetCompare/assetCompare.scene.json`).
  - The kernel's lists (`cameras`, `lights`, `geometries`, `textures`, `materials`, `meshes`,
    `importedAssets`) take ids or inline entries.
  - The features' lists: `skyboxes`, `fogs`, `postFx` (ids or inline), and `textureSets`,
    `terrainBlocks`, `decalSets`, `scatters`, `impostors`, `fonts` (ids).
- **A scene file** exports `scene`, an async function the load awaits
  (`src/app/scenes/sceneTestECS/sceneTestECS.ts`, 38 lines). Its JSON gives the camera, lights,
  sky box and meshes, and its code adds the rest.
- **A scene folder** holds the scene's JSON, its file, its `_dbg__` module and `.hub.png` if any, and
  the asset JSONs only it uses (p609 D2).
- **`?startScene=<sceneId>`** picks the first scene (`kernel/scene/CLAUDE.md`). The debugger's
  scenes listing is the Debug tools tab's `scenesListing`.
- **p842's dialog, `toFiles` and template writes** (`devTools/devFiles/templates/`), its "Add to
  scene" (a scene JSON write with its read hash), and the `refList` combobox over the dev index.

## Decisions

- **D1, the scene form.**
  - **Fields:** `id` (unique among scenes), `name`, `description`, and the `starter` variant:
    - `EMPTY`: only the JSON and the scene file.
    - `BASIC`: inline in the scene JSON, a perspective camera at (0, 3, 8) looking at the origin, an
      ambient and a directional light (shadows on), and a 20 m ground mesh (a BOX geometry with a
      LAMBERT material).
    - `COPY_OF`: a scene ref. Copies that scene JSON's lists of ids, never its inline entries or
      `__saveData`. It starts a variant of a scene without its code.
  - **The folder** is fixed: `src/app/scenes/<id>/`, shown read only.
  - **"Open the new scene after the reload"** is a toggle, on by default. It sets the scene LS state
    so the reload starts it, the way `?startScene=` would, without changing the URL.
  - **Registration:** on the Plus menu (group Scene) and on the Debug tools tab's scenes listing (a
    Create button in its folder).
- **D2, the `sceneFile` template.** `devTools/devFiles/templates/sceneFile.ts`: a JSDoc naming the
  scene's JSON, and `export const scene = async () => {}` with a comment on what goes there. Vars:
  `sceneId`. A test renders it and compiles the result with the project's `tsc` options
  (`ts.transpileModule` with `reportDiagnostics`, which is fast). "Create and open" opens the scene
  file, not the JSON.
- **D3, the Add to scene dialog.** `openAddToSceneDialog(sceneId?)`, defaulting to the current
  scene:
  - **Fields:** a `refList` per list of the scene schema that takes ids, grouped Scene, Rendering,
    Assets and World as the Plus menu is. Each starts with the scene's current ids. Inline entries
    are listed read only, with "inline" and the hint to move them to a file (p355's save does that).
  - **The write:** the scene JSON with the lists changed, against its read hash. Removing an id
    from a list is allowed: it's the same edit by hand.
  - **The check:** an id the scene already has inline (the same app id) is a field error.
  - **Where it opens:** the Plus menu ("Add to scene…"), and each tab's Create menu ("Add existing
    to scene…") for that tab's types, with the dialog showing only their lists.

## Phases

Each phase is non-breaking and can be committed on its own.

### Phase 1: Create scene — done

1. The `sceneFile` template and its test (D2).
2. The scene form (D1), with its starters, and its examples in the forms' test.
3. By hand: each starter created, the scene starting after the reload, its folder passing
   `layout.test.ts`.

As built:

- The template's placeholder is `TemplateId` (D2 said `sceneId`): a placeholder replaces every
  whole word, so a `sceneId` in the code would be replaced too. Its suffix is a plain `.ts`
  (`templates.test.ts` takes `(.<kind>)?.ts`); the test parses every template with the project's
  `tsconfig.json` options. An id with `-` can't be the template's value: the form's `toFiles`
  throws ("Will create" shows it), as the PostFX form's.
- The form: `kernel/scene/debug/_dbg__SceneCreateForm.ts` (`sceneCreateForm`, on
  `engineImports.test.ts`' list), registered by `_initDebugTools` (`_dbg__DebugTools.ts`); the
  Debug tools tab's scenes folder has a "Create scene…" button (no `tabIds`: that would be a tab
  header button). Fields: `name`, `description` (multiline), `starter` (a variant: Empty, Basic,
  Copy of; Copy of's `copyOf` a required `scene` ref), `openAfterReload` (on). The JSON: `id`,
  `sceneFile` (`./scenes/<id>/<id>.ts`), `name` and `description` when given, then the starter's.
- Basic's inline entries are named by the scene id (`<id>Camera`, `<id>Ambient`, `<id>Sun`,
  `<id>Ground`, its material `<id>GroundMaterial`: an inline material needs an id), so a later
  save moving one into a file of its own takes no other file's id. The sun casts shadows over the
  ground's 24 m (`shadowCameraFrustum` ±12, near/far 1-40).
- Copy of: the dev index's scene rows carry `sceneLists` (`DevIndexRow.sceneLists`, public:
  each list's string ids as the scene's own JSON has them, inline items, empty lists and save
  entries left out; `devIndex.ts`' `getSceneLists`), since the development data's scenes are
  resolved (objects, the texture closure appended). The form copies every list there.
- Three optional `CreateFormDef` fields, which the dialog reads: `isFolderFixed` (the folder a
  read-only text field, `defaultFolder` again on each id change, a preset's folder ignored),
  `openInEditor: 'JSON' | 'CODE'` ("Create and open" opens the first template write's file:
  `getCreateOpenPath` in `_dbg__CreateFiles.ts`) and `reloadSceneId(values, ctx)`.
- The reload's scene is p842's sessionStorage key (`AEK_devFilesReloadScene`), not the Debug
  tools' start scene: `_keepSceneForReload(now, sceneId?)` takes a scene id, and the dialog's
  `keepSceneOnGather` listens for the JSON's gather from before the commit (its answer and the
  gather can come in either order), outliving the dialog (the gather usually comes after it
  closed) until that gather or 60 s, and stops on a failed create. Its listener runs after
  `_handleOwnGather`, which kept the current scene first.

### Phase 2: Add to scene — done

1. `openAddToSceneDialog` (D3) and its entry points.
2. By hand: a texture set and a fog added to an existing scene, and an id removed.

As built:

- The public opener is `openAddToSceneDialog(opts?)` with `AddToSceneDialogOpts` (`{ sceneId?,
  lists? }`; D3 wrote `(sceneId?)`, but an optional parameter goes in an options object), both on
  `aekasha/debug`, in `debug/CreateForms.ts` beside `openCreateDialog`, loading
  `create/_dbg__AddToSceneDialog.ts` through the debug loader.
- The logic, `create/_dbg__AddToScene.ts` (pure, on `engineImports.test.ts`' list):
  `SCENE_ID_LISTS`, the 18 scene lists that take ids with their dev index types and groups
  (`SCENE`: cameras, lights, input maps; `RENDERING`: sky boxes, fogs, PostFX; `ASSETS`: textures
  (`texture`, `textureArray`, `textureAtlas`), texture sets, materials, merge materials,
  geometries, imported assets, meshes, impostors, fonts; `WORLD`: terrain blocks, scatters, decal
  sets). `createForms.test.ts` checks they are exactly the scene schema's arrays whose items may
  be a string, so a feature's new id list fails it until it's listed. A list shows when the scene
  has items in it or the index has an id of its types (`getShownSceneIdLists`), so a feature the
  app has no asset of shows none.
- The write (`applySceneIdLists`): inline items and the ids still chosen stay where they were, the
  new ids are appended, a list emptied is removed (one that was `[]` stays), a new list goes before
  the `__` keys (`__saveData`); unchanged is the form's "Nothing changed". Inline items aren't rows:
  each list's hint names them ("Inline, kept as they are: …", the Æ menu's save moves them).
  `getInlineItemId`: an item's `id`, else its `camProps`', `lightProps`', `props`' or
  `entityOpts`' `id` or `appId`.
- The dialog (`aekAddToScene`, 560 × 640): a fieldset per group of `refList` pickers
  (`buildCreateFields`), Save (dry run, then the write with the read hash), a `CONFLICT` the form's
  error ("open the dialog again"), a schema issue on its list's field; a scene without a JSON file,
  an unreadable one or no list to show is a warning toast. Opened again for the same scene and
  lists it's brought back, else replaced without asking.
- The entry points (`create/_dbg__CreateMenu.ts`): the Plus menu is `getPlusMenuItems()` (the forms'
  groups, a separator, "Add to scene…"); a tab's Create button ends its menu with "Add existing to
  scene…", the lists of its forms' file types (`getFormSceneLists`, from each form's suffix, so a
  form without a `sceneList`, a texture's or a texture set's, counts). So a tab with one form whose
  type has a list (Cameras, Lights, Fog, Sky box, …) is a menu now, not a button opening the form.

### Phase 3: Hub and docs — done

1. The Hub's debugger page: creating a scene, adding assets to a scene. The scenes page: a scene
   made from the debugger.
2. `src/_engine/debug/CLAUDE.md`, `src/_engine/kernel/scene/CLAUDE.md` (a scene made from the
   debugger). `yarn hub:build`.
3. Also from Phases 1-2's "As built": `src/_engine/debug/CLAUDE.md`'s Create forms (the three
   `CreateFormDef` fields, `getCreateOpenPath`, `keepSceneOnGather`, the scene form, the Add to
   scene dialog and its modules and tests, `getPlusMenuItems`, a tab's "Add existing to scene…"),
   `devTools/gather/CLAUDE.md` (the dev index's scene rows' `sceneLists`), `devTools/devFiles/CLAUDE.md`
   (the `sceneFile` template, its plain `.ts` suffix, the templates parsed with the project's
   options) and `src/_engine/kernel/scene/CLAUDE.md` (`_keepSceneForReload`'s scene id: a created
   scene's reload starts it).

As built:

- The Debug suite page (`hub/pages/features/debug-suite/guide.md`): two new sections under
  Creating assets, "A new scene" and "Adding to a scene", the three `CreateFormDef` fields in "A
  create form of your own", and `openAddToSceneDialog` / `AddToSceneDialogOpts` in Key APIs. Its
  tabs paragraph was wrong after Phase 2: every tab with a Create button (Cameras, Lights, Fog, Sky
  box, PostFX, Assets, Merging, Text, Decals) has a form whose type has a scene list, so each is a
  menu ending with "Add existing to scene…" now, not a button opening a form.
- The scenes page (`scenes-and-assets/guide.md`): a paragraph at the end of "A scene" linking
  both sections. Both pages got the search tags create scene, new scene and add to scene.
- `src/_engine/kernel/scene/CLAUDE.md` has a paragraph of its own for a scene made from the
  debugger, after the reload scene's.

### Phase 4: Versions and done

`package.json` (an engine minor), `CHANGELOG.md` (Engine, Project), and
`yarn checkVersions --against main`. Mark the plan done.

## Verification

- `yarn test`: the template compiles, the scene form's output against the scene schema, the
  layout test with a created scene folder (a fixture).
- `yarn verify:baselines`: nothing of it in a production build.
- By hand: Phase 1's and Phase 2's checks.

## Open questions

None block the plan.
