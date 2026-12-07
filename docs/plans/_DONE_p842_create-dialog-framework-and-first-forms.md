Status: implemented (Phases 1-8)
Category: Debugger, File system, UI kit
Epic: p840_create-and-save-item-or-entity.md
Blocks: _DONE_p843_create-forms-for-assets.md, _DONE_p844_create-scenes-and-scene-entries.md, _DONE_p845_physics-objects-in-scene-json.md (soft: its Create forms only), _DONE_p846_character-assets-in-json.md (soft: its Create form only)
Related: `src/_engine/debug/CLAUDE.md` (the Æ menu, drawer tabs), `devTools/devFiles/CLAUDE.md`, `devTools/gather/CLAUDE.md`, `src/_engine/ui/CLAUDE.md` (forms, writing a component), `devTools/layout/CLAUDE.md`

# The Create Dialog Framework and the First Forms

## Goal

Build the epic's D1-D8:

- the create form registry, the Create dialog and its field descriptors;
- the dev index;
- the folder listing and the layout check;
- template writes;
- "Add to scene";
- the Plus button and the tabs' Create buttons;
- the UI kit's combobox field, which the id pickers are built on.

Then the first five forms, the types whose tabs the request lists first: camera, light, fog, sky box
and PostFX.

## Notices and risks

- **The reload after a create.** A new gathered file changes the generated data, and the gatherer's
  plugin reloads the page. The dialog does its work before that (the commit, then the editor for
  "Create and open"), shows a toast, and lets the reload come. Phase 4 checks two things: that the
  reload lands on the same scene (the scene LS state), and that a dialog the reload interrupts loses
  nothing written.
- **Validation is two-sided (epic D3).** The client checks what it can (required fields, the id's
  format and uniqueness, numbers' ranges). The server's dry run against the real schema decides. A
  form can therefore drift from its schema without failing at runtime, so the test over every
  form's output (Phase 4) is what keeps them in step.
- **The combobox is a UI kit component.** It follows `src/_engine/ui/CLAUDE.md`'s "Writing a
  component": ARIA, styles from tokens, JSDoc, tests, a demo on the component library page in the
  same branch, and `yarn verify:ui`.
- **The layout check makes some folders refusable.** A file the layout rules don't allow (a fog in
  `src/app/fogs/` before that folder has a rule) is refused at the dry run with the rule it misses.
  Phase 2 adds the rules the five forms need.

## Grounding (2026-12-03)

The epic's Grounding covers the dev file server, the dev data, the layout rules, the debugger's
menus and tabs, and the kit's forms. More for this plan:

- **The Æ tool** is `key: 'aekasha'` in `getUndoTools()` (`debug/_dbg__OnScreenTools.ts`), with
  `menu: { label, items: getAekashaMenuItems }`, re-read on each open. Its gap after it is the
  `.aboutTool` class (`OnScreenTools.module.scss`).
  - `OnScreenTool.menu` takes the kit's `createMenu` items: action, checkbox, radio, submenu,
    group, separator (`ui/overlays/Menu.ts`).
  - The save-off reasons are `getSavingOffReason` (`debug/_dbg__SaveData.ts`).
- **A tab's heading row** is built by `buildTabContent` (`debug/_dbg__TabHost.ts`). It holds the
  heading, then the clear-LS button, then `DebuggerTabDef.headerButtons?.()`
  (`debug/DebuggerGUI.ts`). The existing header buttons are ghost `sm` icon buttons
  (`createClearLSButton`, `debug/_dbg__ClearLSButtons.ts`).
- **The dialog pattern.** "Save specific data…" (`debug/_dbg__SaveSpecificDialog.ts`) is an
  `openDialog` with a `createForm` and its own footer, whose submit button is outside the form
  (`attr: { form: formId }`). A failed save calls `form.setError`. The styles are
  `debug/SaveData.module.scss`.
- **The writes.**
  - `_writeDevFiles` (`debug/_dbg__DevFiles.ts`) runs the dry run, then the confirm dialog
    (`confirmDevFilesWrites`) when "Confirm writes" is on, then the commit.
  - The dry run is reachable only through the internal `commit()`. The public `writeDevFiles` has
    no dry-run option.
  - `INVALID_SCHEMA`'s details are `DevFilesSchemaIssues` (`{ path, issues: [{ path, message }] }`,
    `debug/DevFilesProtocol.ts`).
- **`$schema` paths** are relative to the file: `getInlineFileSchemaRef(list, path)`
  (`debug/_dbg__SaveEntries.ts`). The sky box's schema file is `skyBox.schema.json` (capital B).
- **Ids:**
  - A camera's and a light's id is `entityOpts.appId`, otherwise the file name.
  - A fog and a sky box require `id`, which the gather fills from the file name (`withIdDefault`).
  - A PostFX requires `id` and `tslFile`.
- **The first five schemas:**
  - **Camera** (`schemas/CameraSchema.ts`): `camProps` with `type` PERSPECTIVE (`fov`) or
    ORTHOGRAPHIC (`frustumSize`), about ten shared fields, and `entityOpts`.
  - **Light** (`schemas/LightSchema.ts`): `lightProps` with `type` AMBIENT, HEMISPHERE, POINT,
    DIRECTIONAL or SPOT, from a pool of about 25 fields. SPOT's `map` is a texture id.
  - **Fog** (`features/fog/FogSchema.ts`): `id`, `mode` LINEAR, EXP2 or HEIGHT, and a block per mode.
  - **Sky box** (`features/skybox/SkyBoxSchema.ts`): `id`, and `base` (COLOR, EQUIRECTANGULAR or
    CUBE_TEXTURE, with `textureId`) or `preset`, plus about 16 optional layers.
  - **PostFX** (`schemas/PostFxSchema.ts`): `id`, `tslFile`, and optional `params` and
    `paramsMeta`. Look at an existing PostFX's `.ts` for the template's shape (`src/app/postFx/`).
- **The kit's matching:** `scoreText` (`ui/data/Filter.ts`) scores whole words or letters in order,
  with word-start bonuses. The command palette and the list use it.

## Decisions

- **D1, the registry** (epic D1). `CreateFormDef` and `registerCreateForm(def): () => void` on
  `aekasha/debug`, kept by the thin `debug/CreateForms.ts` until `_dbg__CreateForms.ts` loads. The
  def:

  ```ts
  type CreateFormDef<V> = {
    type: string; // 'camera', 'light', …: unique
    label: string; // 'Camera'
    group: CreateFormGroup; // 'SCENE' | 'RENDERING' | 'TEXTURES_AND_MATERIALS' | 'GEOMETRY_AND_MESHES' | 'TEXT' | 'WORLD' | 'PHYSICS' | 'APP'
    icon?: BuiltInIconName;
    tabIds?: string[]; // the tabs whose Create button offers it
    idSpace: string; // the dev index type(s) its id must not collide with
    suffix: string; // '.camera.json'
    fields: CreateField[]; // D3
    defaultFolder(ctx: CreateContext): string;
    toFiles(values: V, ctx: CreateContext): CreateWrite[]; // the JSON first, then templates
    sceneList?: string; // the scene JSON list "Add to scene" appends to ('cameras')
  };
  ```

  `CreateContext` has `sceneId`, `sceneFolder` (from `findSceneFile`), the dev index, and `folder`
  and `id` once chosen. A `CreateWrite` is `{ path, json }` or `{ path, template, vars }` (D6).

  - **The kernel's forms** register from the kernel's debug install.
  - **A feature's forms** register from its `ctx.onDebug` (sky box, fog, PostFX in this plan).
  - **An app's forms** register from its own debug module, with the group `APP`.

- **D2, the descriptors.** `CreateField` is plain data plus functions, no DOM:

  ```ts
  type CreateField = {
    key: string; // the values' key
    jsonPath?: string; // where the dry run's issues for it point ('camProps.fov'); defaults to key
    kind:
      | 'text'
      | 'number'
      | 'select'
      | 'toggle'
      | 'vector3'
      | 'color'
      | 'ref'
      | 'refList'
      | 'file'
      | 'variant';
    label: string;
    hint?: string;
    required?: boolean;
    default?: unknown;
    options?: { value: string; label: string }[]; // select
    min?: number;
    max?: number;
    step?: number; // number
    ref?: string; // ref, refList: the dev index type(s)
    extensions?: string[]; // file
    variants?: Record<string, CreateField[]>; // variant: the fields per choice
    shownWhen?(values): boolean;
    validate?(value, values): string | null;
  };
  ```

  The descriptor modules are `debug/create/<type>CreateForm.ts` (or the feature's
  `debug/create/`), pure, debug only. `_dbg__CreateDialog.ts` turns descriptors into kit fields:

  - text, number, select, checkbox, vector and colour fields;
  - D4's combobox for `ref` and `refList`;
  - a combobox over D5's listing for `file`;
  - a segmented control or select for `variant`, its choice's fields shown below it.

- **D3, the dialog.** `openCreateDialog(type, preset?)` on `aekasha/debug`. `preset` fills values
  (a tab's Create button passes what it knows, such as the sky box tab's current preset).

  - **The order:**
    1. the id (the format `^[A-Za-z][A-Za-z0-9_-]*$`, unique in `idSpace` per the dev index);
    2. the folder (D7);
    3. the type's fields;
    4. "Add to scene `<current>`" (D8);
    5. a read-only "Will create" list of the paths, updated live.
  - **The footer:** Cancel, Create (primary), Create and open. "Create and open" is disabled with a
    reason when the editor's mode is `OFF` or the server reports no editor.
  - **A submit:**

    1. `form.validate()`.
    2. The dry run (a new `dryRunDevFiles(writes)` on the client): an `INVALID_SCHEMA` issue goes to
       the field whose `jsonPath` is its path or a prefix of it, else to `form.setError`; a
       `CONFLICT` goes to the id field ("`<path>` exists"); a `LAYOUT` goes to the folder field.
    3. The confirm dialog when "Confirm writes" is on, then the commit, with every write
       `expectedHash: null` and the scene JSON's with its hash.
    4. A toast "Created `<path>`".
    5. For "Create and open", `openInEditorAsync(jsonPath)` (p841).
    6. The dialog closes, and the gatherer's reload follows.

    A failure keeps the dialog open with `form.setError`.

  - **The dialog's id** is `aekCreate`. One is open at a time: a second Create focuses it and asks
    to discard its values.

- **D4, the combobox field.** `createComboboxField(opts)` in `ui/forms/ComboboxField.ts`, on
  `aekasha/ui`:
  - **The pattern:** WAI-ARIA's editable combobox with a list popup. The text field filters, the
    arrows move the active option (`aria-activedescendant`), Enter picks and Escape closes, through
    the overlay layer's Escape stack.
  - **An option:**
    `{ value, label, description?, group?, keywords?, disabled?, preview?: () => Promise<HTMLElement | null> }`.
    `preview` is called when the option first shows, cached per value, and drawn in a 32 px slot.
  - **Matching:** `scoreText` over the label, value and keywords, the best first within a group.
  - **`multiple: true`:** the picked values become removable rows above the input, reorderable with
    `moveUp` / `moveDown` buttons.
  - **`allowCustom`:** a typed value that isn't an option is kept and marked "not found" (an id the
    index doesn't know yet).
  - **The shell:** the field shell's `required`, `validate`, `hint` and error.
  - **What goes with it:** a demo with ids and previews, keyboard scripts in `_componentChecks.ts`,
    `COMPONENT_USES`, and tests.
  - **The debugger's `createIdPicker({ type, … })`** wraps it over the dev index. The label is the
    name or the id, the description is `id · path`, and the keywords are the id and the path's
    folders.
- **D5, the dev index and the listing.**
  - **The gather** writes `__index` into the development data (`devTools/gatherAppData.ts`):
    `{ type, id, name?, sourcePath, previewUrl? }` for every gathered file, plus the atlas slots
    and array layers as their own `texture` rows. `previewUrl` is a PNG, JPG or WebP source, or
    output, the dev server serves. The production data doesn't get it.
  - **The dev file server** gets `GET list?dir=&ext=.png,.jpg` → `{ dirs: string[], files: string[] }`.
    It's read only, and the read policy plus local-or-LAN applies as for `read`. It's for the folder
    field and the `file` fields.
- **D6, template writes** (epic D6). A commit write `{ path, template, vars }`:
  - **The templates** are in `devTools/devFiles/templates/`: `postFx.ts` in this plan, `sceneFile.ts`
    in p844, `tslMaterial.ts` in p843. Each compiles as it is (with `TemplateId`-style placeholders),
    and a test renders each one with sample vars and checks the result has no placeholder left.
  - **The checks:** an unknown template id, a var outside `^[A-Za-z][A-Za-z0-9_]*$`, or a path
    whose extension isn't the template's (`.ts`) is `BAD_REQUEST`. `.ts` is allowed for template
    writes only, under `src/app/` and `src/toolkit/` only.
  - **The rendered file** goes through Prettier, the dry run, the backups and the confirm as any
    write.
- **D7, the folder field and the layout check.**
  - **The field** is a combobox with the suggestions first: the current scene's folder, the app type
    folder, and the toolkit's (`src/toolkit/<category>/<id>/` where the toolkit wants a folder per
    asset). D5's listing of the roots' folders comes after them. A typed new folder is allowed.
  - **The dry run's layout check** (`devTools/devFiles/commit.ts`, through `layoutRules.ts`): a
    created file's path must match a rule, or the write is `LAYOUT` with the nearest rule's text.
    Only created files are checked, so an existing file is never refused.
  - **Phase 2** adds `fogs` to `APP_ASSET_FOLDERS`, and adds whatever the five forms' type folders
    need.
- **D8, add to scene** (epic D7). With "Add to scene" checked, `toFiles`' writes get the current
  scene's JSON: `readDevFile`, the new id appended to `def.sceneList`, and the read hash as
  `expectedHash`. The file comes from `findSceneFile`, so a scene without a JSON file (code only)
  hides the option. A camera added to a scene doesn't become its active camera; that stays the
  scene's choice.
- **D9, the entry points** (epic D8).
  - **The Plus tool** goes in `getUndoTools()` after Æ: `key: 'create'`, the `plus` icon, the
    tooltip "Create…". Its menu is built on each open from the registry, a `MenuGroup` per
    `CreateFormGroup` in a fixed order with the types by label. It's disabled with
    `getSavingOffReason()`'s reason.
  - **A tab's Create button** comes from the registry: the debugger adds it to `headerButtons` for
    every tab a def names. It's a ghost `sm` button with the `plus` icon and the label "Create". A
    tab with several types opens a menu of them.
  - **The keyboard:** none in this plan (p770 owns the key lists). The Plus menu is reachable with
    Tab like the Æ menu.
- **D10, the first forms.**

  | Type    | Fields                                                                                                                                                                      | Folder                                                         | Scene list | Notes                                                                |
  | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------- | -------------------------------------------------------------------- |
  | camera  | `type` variant: PERSPECTIVE (`fov`, `near`, `far`) or ORTHOGRAPHIC (`frustumSize`, `near`, `far`); `position`, `lookAt`                                                     | the scene's, `src/app/cameras/`                                | `cameras`  | the id is written as `entityOpts.appId`                              |
  | light   | `type` variant: AMBIENT, HEMISPHERE, POINT, DIRECTIONAL, SPOT, each with its colour, intensity and shape fields (`castShadow` where it applies); SPOT's `map` a texture ref | the scene's, `src/app/lights/`                                 | `lights`   | the id as `appId`                                                    |
  | fog     | `mode` variant with LINEAR's, EXP2's or HEIGHT's block; `colorSource`, `color`; `isDefault`                                                                                 | the scene's, `src/app/fogs/`                                   | `fogs`     |                                                                      |
  | sky box | `start` variant: a preset (the presets' list), or a base: COLOR (`color`), EQUIRECTANGULAR (`textureId` ref), CUBE_TEXTURE (`textureId` ref); `isDefault`                   | the scene's, `src/app/skyboxes/`, `src/toolkit/skyboxes/<id>/` | `skyboxes` | the layers are edited in the tab after, and saved by its save source |
  | PostFX  | `tslFile` (template `postFx`, named `<id>.tsl.ts`), `enabled`                                                                                                               | the scene's, `src/app/postFx/`                                 | `postFx`   | the JSON's `tslFile` relative as the existing ones are               |

  The tabs: Camera controls, Light controls, Fog, Sky box controls, PostFX controls.

## Phases

Each phase is non-breaking and can be committed on its own.

### Phase 1: The dev index and the listing — done

1. `__index` in the development data (D5), with `previewUrl`. A gather test for its rows (one per
   type, atlas slots, no row in production data).
2. `GET list` with its policy. `yarn verify:devFiles` extended.

As built:

- **The index** is `devTools/gather/devIndex.ts`' `buildDevIndex(ctx, reg)`, from pass 1's
  registries, under `DEV_INDEX_KEY` (`'__index'`) in the development data only. The row type
  `DevIndexRow` and the key are in `debug/DevFilesProtocol.ts` (`@internal`: the import-free file
  both sides already share; `engineImports.test.ts`' reason updated).
  - **The row's `type`** is the gathered type's name (`GATHERED_SUFFIXES`' key: `camera`,
    `textureAtlas`, `skybox`, …). An atlas's slots, a merge material palette's slots and a
    procedural texture set's baked textures are `texture` rows of their own, right after their
    file's row, since they take ids in the textures' space. So D1's `idSpace` for a texture is
    `texture`, `textureArray`, `textureAtlas`; a palette shares the materials' space
    (`material`, `mergeMaterial`).
  - **Array layers aren't rows** (the plan said they would be): a layer isn't an id in any space,
    a material names it as `{ textureArray, layer }`, its name only in the array's `__layers`.
    p843's layer picker reads the array's dev data instead.
  - **`name`:** the JSON's `name` (scene, font, input map), else `debugData.name`, else
    `entityOpts.debugData.name` (camera, light, mesh).
  - **`previewUrl`:** texture rows only, the source's dev server URL when it's a PNG, JPG or WebP
    file (relative or public; `getSourceUrl`, now exported from `assetPipeline/generated.ts`), else
    a passed-through output's `__url` of those types. A pack, a cube texture, an atlas slot and an
    array get none.
  - **`sourceOnly: true`** (an addition): a source-only texture is in the index (it takes its id)
    but no scene or material may name it, so an id picker leaves it out.
  - **The repo's index:** 480 rows, 76 KB of the development JSON (committed in
    `src/generated/generatedAppData.json`), 40 with a preview.
- **`GET list?dir=&ext=`** is `devTools/devFiles/list.ts` (`listDevFolderAsync`), its folder
  policy `resolveDevFolderPath` in `paths.ts` beside the write policy's. Behind the token and
  local-or-LAN, as `read`.
  - **The answer** is `DevFilesListBody`: `{ dir, dirs, files, isTruncated }`, names (not paths),
    sorted, `dir` repo-relative and `/`-terminated. `dir=` (empty) lists the roots
    (`src/app`, `src/toolkit`, `src/public`); `dir` missing is `BAD_REQUEST`.
  - **`ext`** is a comma list of `.` plus 1-10 letters or digits (at most 20), compared without
    case. It isn't limited to the write extensions: p843's file fields list `.glb` and font files.
    Without it every file is listed.
  - **Left out:** dot names, `node_modules`, the tools' config names (`isDeniedDevFileName`),
    symlinks (never followed) and the denied roots in their parent. At most 2,000 entries
    (`MAX_LIST_ENTRIES`), then `isTruncated`.
  - **Refused:** outside the roots, a denied root, a dot or empty segment, a folder whose real
    path leaves its root or enters a denied one, a file (`FORBIDDEN_PATH`); a missing folder
    `NOT_FOUND`.
  - **The client's call** `_listDevFolder(dir, extensions?)` is in `_dbg__DevFiles.ts` already
    (null for a missing folder), for Phase 4's folder and file fields.
- **Tests:** `gather.test.ts`' "p842 D5: the dev index", `devFiles/list.test.ts` (in a temp repo
  root), and 12 `list:` cases in `yarn verify:devFiles`.

### Phase 2: The layout check and template writes — done

1. The dry run's `LAYOUT` check for created files (D7). `fogs` in `APP_ASSET_FOLDERS`.
2. Template writes (D6) with the `postFx` template, and their tests.
3. `dryRunDevFiles` on the client. `yarn verify:devFiles`: a template write, a refused var, a
   `.ts` write without a template refused, a `LAYOUT` refusal.

As built:

- **The layout check** is `getCreatedFileLayoutError(file)` in `devTools/layout/layoutRules.ts`,
  run by the commit (and so its dry run) for every write whose file doesn't exist yet. A file the
  batch updates is never checked.
  - **The subfolder rules** (`scenes/<sceneId>/`, `materials/<id>/`, …) are derived from the
    files that exist, so the check derives them from the created file itself: a new scene's
    folder passes, `src/app/scenes/a.json` doesn't.
  - **It also checks the PascalCase rule** of an engine or toolkit `.ts` module (a template's
    `<id>.tsl.ts` is an asset-id name, which the rule leaves alone).
  - **`src/public/`** has no layout rules, so nothing there is refused.
  - **The refusal** is `LAYOUT` (422), its details `DevFilesLayoutIssues`
    (`{ path, message }[]`, public on `aekasha/debug`). The message names the folders the root's
    files may go in, from the rules themselves: "no layout rule covers its folder
    (devTools/layout/layoutRules.ts); files under src/app/ go in scenes/<sceneId>/, examples/,
    shared/, profiles/<id>/, cameras/, fogs/, …". It's thrown before a `CONFLICT`.
  - **`fogs`** is in `APP_ASSET_FOLDERS`. The other four forms' folders had rules already
    (`cameras/`, `lights/`, `skyboxes/`, `postFx/`, and the toolkit's `skyboxes/<id>/`).
- **The self-check's folder moved** to `src/app/scenes/__devFilesSelfCheck__/` (from
  `src/app/__devFilesSelfCheck__/`, which no rule covers), and `commit.test.ts`' to
  `src/app/scenes/x/`. The debugger's existing creators (the inline asset moves, the decal bake
  and impostor exports, the Hub image) all write into ruled folders.
- **Template writes:** `devTools/devFiles/templates.ts` (`DEV_FILES_TEMPLATES`,
  `checkTemplateWrite`, `renderTemplate`), the template `templates/postFx.ts`.
  - **A template** has a `suffix` (`.tsl.ts` for `postFx`, not just `.ts`: an asset-id name, so
    the toolkit's PascalCase rule takes it) and its placeholder names (`TemplateId`).
  - **The write** is `{ path, template, vars, expectedHash? }` (`DevFilesTemplateWrite`, public:
    `DevFileWrite`'s fourth form, so `writeDevFiles` takes it too). `BAD_REQUEST`: an unknown
    template, a path without its suffix, a var it doesn't have or lacks, a value that isn't an
    identifier, `vars` not an object, a template with `json`, `saveData` or `stageId`.
  - **The path:** `.ts` is allowed only for a template write and only in `src/app/` and
    `src/toolkit/` (`DEV_FILES_CODE_ROOTS`; `src/public/` is `FORBIDDEN_PATH`); a `.ts` without a
    template stays `FORBIDDEN_PATH`.
  - **The file** is rendered (each placeholder replaced as a whole word, comments and strings
    too), formatted with the root's Prettier config (`formatDevFileText`, beside
    `formatDevFileJson`), then backed up and confirmed as any write.
  - **The `postFx` template** is the incoming colour scaled by an `intensity` param, a uniform
    that `setParam` writes, with the pass id in its doc comment. Phase 6's PostFX form writes
    `params: { intensity: 1 }` and its `paramsMeta` (`{ label: 'Intensity', min: 0, max: 2,
step: 0.01 }`) so the new pass has a working slider in the PostFX tab.
- **The client:** `dryRunDevFiles(writes)` in `debug/DevFiles.ts` (`@internal`, not on the
  entry: the Create dialog's), `_dryRunDevFiles` in `_dbg__DevFiles.ts`, sharing
  `toCommitRequest` with `_writeDevFiles` (blobs staged, save entries with the history size,
  template writes passed on). No "Confirm writes" dialog for a dry run.
- **Tests:** `templates.test.ts` (each template renders with no placeholder left and parses),
  `layoutRules.test.ts`, `commit.test.ts`' p842 D6 and D7 blocks, and 7 cases in
  `yarn verify:devFiles` (130 pass).

### Phase 3: The combobox field — done

1. `createComboboxField` (D4), its styles, tests and JSDoc.
2. The component library demo, its keyboard script, `COMPONENT_USES`, and `yarn verify:ui
--update` for its new shots.

As built:

- **Its folder** is `ui/forms/combobox/` (not one `ComboboxField.ts`: three modules), its layout
  rule `forms/`'s: `ComboboxField.ts` (the field, both kinds), `ComboboxList.ts` (`@internal`:
  the popup, the matching, the previews), `ComboboxValues.ts` (`@internal`: a multiple field's
  rows), `ComboboxField.scss`, `ComboboxField.test.ts` (23 tests). On `aekasha/ui`:
  `createComboboxField`, `ComboboxField`, `ComboboxFieldProps`, `ComboboxOption`,
  `ComboboxValue`.
- **The value:** `createComboboxField<M>`, `multiple: true` making it `string[]`, else a `string`
  with `''` for none. An option's `label` is optional (the value).
- **Props D4 didn't name:** `placeholder`, `maxShown` (default 100: the best matches, the status
  line "2 of 5 — type to narrow"; no virtual rows), `emptyText`, `notFoundText`.
- **Matching:** each word in the label, else the value, else the keywords at half its worth (the
  palette's rule), the label's matches marked; the best `maxShown` kept, then arranged by group in
  the order the groups first come, the best first within each.
- **The active option:** without `allowCustom` the first match is active as you type (Enter picks
  it); with it none is until the arrows move, so Enter keeps a new id rather than the first fuzzy
  match.
- **Keys** (the input keeps the focus): Down / Up open on the value's option (else the first /
  last) and move, wrapping over disabled options; Alt+Down opens without moving, Alt+Up closes;
  Tab picks the active option in a single field; Escape closes the list, then puts the value's
  text back (one overlay stack entry while either is there). A caret button after the input
  (`tabindex="-1"`, "{label} options") opens and closes it for a pointer. A typed text is written
  on Enter or a blur when it's an option's label or value (case ignored), or with `allowCustom`
  the text; else "No option “…”", kept on Enter and put back on a blur.
- **The popup** is placed again after each query (`showAnchored` again: it measures once and
  follows only a scroll or a resize, so a list a query grew or shrank kept its old place, flipped
  above the field it covered the field). `aria-controls` is on the input only while the listbox
  is in the document.
- **`multiple`:** a pick or Enter adds the value, empties the input and keeps the list open
  without it; each row's Move up, Move down (an end's `aria-disabled`, still a stop) and Remove,
  the focus following the row (a removed row's next Remove, else the input); each change
  announced. A disabled field's rows have no buttons.
- **`createForm`'s `required`** counts an empty array as no value (`Form.ts`, `Field.ts`' JSDoc).
- **The demo** is `hub/_assets/ts/_library/combobox.ts` and `comboboxChecks.ts` (out of
  `fields.ts`, 874 lines, as `palette.ts` is out of `overlays.ts`), box key `combobox`, after the
  select field on both library pages: texture ids in groups with SVG swatch previews, an
  `allowCustom` id the list doesn't know, a multiple field's layers, an error and a disabled field.
  Two states (the lists open, by their toggles) and four keyboard scripts.
- **`yarn verify:ui`'s state shot** (`devTools/verify/uiPage.ts`): with a top-layer popover open
  inside the demo box (an in-page list), it shoots the box and its popovers where they are; it
  pinned the box to the viewport's corner, away from the popover placed before.
- **Left for Phase 7:** the UI kit forms page's combobox section (`::: demo combobox`, its
  reference table) and `src/_engine/ui/CLAUDE.md`'s line.

### Phase 4: The registry, the descriptors and the dialog — done

1. `registerCreateForm`, `openCreateDialog`, `createIdPicker` (D1-D3), the thin module and its
   `_dbg__` implementation.
2. Add to scene (D8).
3. The forms' test: a devTools test that imports every registered descriptor module and runs
   `validateGatheredJson` on `toFiles(defaults)` and on a filled example. It's listed in
   `engineImports.test.ts`.
4. The reload check (Notices): the same scene after a create, recorded in "As built".

As built (sections 1-4):

- **The registry** stays in the thin `debug/CreateForms.ts` (the save sources' pattern: the
  implementation reads it), not handed to a `_dbg__CreateForms.ts`: `registerCreateForm(def)`
  (returns the remover; a type again replaces its form), `openCreateDialog(type, preset?)` (void;
  loads `create/_dbg__CreateDialog.ts`; an unknown type warns), `_getCreateForms` /
  `_getCreateForm` (`@internal`, for Phase 5). On `aekasha/debug` with the types
  `CreateFormDef`, `CreateField`, `CreateFieldKind`, `CreateFieldOption`, `CreateFormGroup`,
  `CreateContext`, `CreateValues`, `CreateWrite`. `DevIndexRow` is public now (on the entry, no
  longer `@internal`): `CreateContext.index` carries it.
- **What D1 / D2 didn't have:**
  - `CreateFormDef.schema`: the `.schemas/` name (`'skyBox'`); the dialog writes the `$schema`
    first in the JSON, relative to the file (`toFiles` writes none).
  - `CreateFormDef.suggestedFolders?(ctx)`: the folder field's suggestions after the default and
    the scene's folder (the toolkit's `skyboxes/<id>/`).
  - `idSpace` and a field's `ref` take a type or a list.
  - A variant's choices are `options`, else its `variants`' keys; up to four a segmented control,
    more a select. Two choices' fields may share a key (and its value).
  - A preset's `id` and `folder` fill those fields; the rest are values over the defaults.
- **The modules** (`debug/create/`):
  - `_dbg__CreateFiles.ts`, the logic without a page, types only (the forms' test imports it):
    the first values (each default copied, a shared key's first field deciding), the shown fields,
    the id's format and id space, the folder's form (`src/app/` or `src/toolkit/`, plain names),
    `buildCreateWrites` (`toFiles`, the `$schema`, every write `expectedHash: null`),
    `findIssueField` (the shown field whose `jsonPath`, else `key`, is the issue's path or its
    longest prefix by whole segments) and `addToSceneList`.
  - `_dbg__CreateFields.ts`: a descriptor's kit field on the dialog's values, a variant's
    choices' fields after it, hidden while another choice (or a hidden variant) is shown.
  - `_dbg__IdPicker.ts`: `createIdPicker({ type, getIndex?, …combobox props })`, the
    debugger's: the index's rows of the type(s), a source-only texture left out, grouped by type
    when there are several, a preview `<img>` from `previewUrl`, "not in the index" for a custom
    id; the options built again only when the index changes.
  - `_dbg__CreateFolders.ts`: the listings, kept for the page's life. The dialog's open lists
    two levels under `src/app/` and `src/toolkit/`; a picked folder is listed next. A listing that
    arrives while the list is open shows on the next keystroke (the combobox has no redraw of an
    open list). A `file` field lists the dialog's folder with its extensions.
  - `_dbg__CreateDialog.ts` and `CreateDialog.module.scss`: the dialog.
- **The dialog** (`aekCreate`, 640 × 640, `closeOnEscape`): Id (a live text field, its checks
  and "`<path>` exists" from the index), Folder (an `allowCustom` combobox, "new folder",
  normalized to a `/` at the end on each write), the form's fields, "Add to scene `<name>`" (D8),
  "Will create" (each path, the scene JSON's line "(the id added to `<list>`)", or "An id and a
  folder first"). The footer: Cancel, Create and open, Create (primary, the form's submit through
  `form`).
  - At the open it asks the server: Create is off (and the form's error says why) without the dev
    files; "Create and open" is off with the reason while the editor setting is `OFF` or `URL`
    without a template.
  - **A submit:** the form's checks, then the scene JSON read (D8), the dry run, then
    `writeDevFiles` (its own "Confirm writes" dry run and dialog when the setting is on; Cancel is
    the form's "Cancelled: nothing was written"). The dry run's refusals: `INVALID_SCHEMA` on the
    JSON's fields by path (any other on the form's error, with the file and the path), a
    `CONFLICT` on a created file on the id ("`<path>` exists"), on the scene JSON the form's error
    ("changed since it was read: create again"), `LAYOUT` on the folder. A server's error stays on
    its field (the form counts it, so it blocks the next submit) until that field changes; a
    change of the id or the folder clears both (the path is both).
  - **Done:** a success toast "Created" (`<path>`, ", added to `<scene>`"), the editor for
    "Create and open", the dialog closed. The gatherer's reload is held (an `onDevDataGathered`
    listener returning a promise, up to its 2 s) until the editor was asked. Closed during a
    submit (Escape): nothing more is sent, the hold let go.
  - **One at a time:** the same type without a preset brings the open one back (the focus on its
    id); another type or a preset replaces it, asking first ("Discard the new …?", an alert
    `aekCreateDiscard`, Keep editing / Discard) when its values changed.
- **Add to scene (D8):** offered when the form has `sceneList` and the scene a JSON file, checked
  by default. The scene JSON is read at the submit and written last in the batch with the new id
  appended (a list made when missing, the rest as read, `__saveData` too), its hash as
  `expectedHash`.
- **The forms' test** is `devTools/gather/createForms.test.ts` (`_dbg__CreateFiles.ts` on
  `engineImports.test.ts`' list). `CREATE_FORMS` lists each descriptor module with its filled
  examples, empty until Phase 6; a test fails on a `_dbg__*CreateForm.ts` under `src/` the table
  lacks or one without an example (so Phase 6's modules are `_dbg__<Type>CreateForm.ts`, not D2's
  `<type>CreateForm.ts`: debug-only modules have the `_dbg__` name). Per form, its defaults and
  each example, as the dialog builds the writes: the id; the default and suggested folders (their
  form, and a file there against the layout rules); `.schemas/<schema>.schema.json` exists; the
  suffix is a gathered type's and in the `idSpace`; the first write is the JSON at
  `<folder><id><suffix>`; every write against the layout rules, a JSON through
  `validateGatheredJson`, a template through `checkTemplateWrite`; `sceneList` among the scene
  schema's keys (an unknown key passes the schema silently) and a minimal scene JSON with the id
  appended validated. A sample camera form checks the check (each problem reported).
- **The reload check** (2026-12-04, the app on the dev server, WebGL, a camera form with "Add to
  scene" from `testDebugScene` after a switch from the start scene `sceneTestECS`): the commit
  wrote both files (the camera JSON, the scene JSON with the id appended) and the page reloaded
  with no errors, **on `sceneTestECS`, not `testDebugScene`**. The first load after a reload is
  `?startScene`, else the Debug tools' start scene, else the app's (`resolveStartSceneOverride`,
  `kernel/scene/SceneLoader.ts`): nothing kept the scene the page was on, and the Æ menu's saves
  reloaded the same way. A dialog a reload interrupts (another gather) loses its typed values and
  has written nothing: a Create's files are one commit, written before the reload.
- **The fix** (decided after the check: every write, not only a Create): a reload that this
  page's own dev files write sets off comes back to the scene the page was on.
  - `_handleOwnGather` (`_dbg__DevFilesGather.ts`), on a `done` gather with `willReload` that
    names a path the page wrote, leaves `{ sceneId, at }` under `DEV_FILES_RELOAD_SCENE_KEY`
    (`AEK_devFilesReloadScene`) in sessionStorage, whatever the "Gather toasts" setting.
  - `takeDevFilesReloadSceneId()` (`DevFiles.ts`, `@internal`, debug env only) takes it out: none
    when it's older than 60 s (a reload that didn't come leaves no scene for a later one).
  - `resolveStartSceneOverride` loads it first, over `?startScene` and the Debug tools' start
    scene (the debugger's loader by the same rule); a scene no longer in the data warns ("Scene
    gone") and the usual order goes on.
  - Checked again in the app: the reload lands on `testDebugScene`. Tests: `DevFiles.test.ts`
    (taken once, the 60 s, a bad note, outside the debug env), `_dbg__DevFilesGather.test.ts`
    (kept on its own reloading gather, toasts on or off; not without a reload, after a failure, for
    another's gather or before a scene).

### Phase 5: The Plus tool and the tabs' Create buttons — done

1. The Plus tool and its menu (D9).
2. `headerButtons` from the registry.
3. The scene runner's debugger shots updated for the new tool (moved to Phase 6: see As built).

As built:

- **The Plus tool** is `key: 'create'` in `getUndoTools()` after Æ (`_dbg__OnScreenTools.ts`),
  "Create…", the `plus` icon (`isIconSmall`), its menu "Create" from
  `create/_dbg__CreateMenu.ts`' `getCreateMenuItems()`, read on each open: a `MenuGroup` per
  `CreateFormGroup` in the type's order (Scene, Rendering, Textures and materials, Geometry and
  meshes, Text, World, Physics, App), empty groups left out, each form "`<label>`…" with its icon,
  picking it `openCreateDialog(type)`. The gap after the Æ menu (`.aboutTool`) moved to the Plus
  tool, renamed `.menuToolsEnd`: the two menus are one cluster before undo / redo.
- **Its disabled reason** isn't `getSavingOffReason()` (D9): "the debugger is still starting" and a
  save history size of 0 don't stop a create (it writes no `__saveData`, and the menu is read on
  each open). It's "No create forms are registered" (`NO_CREATE_FORMS_TEXT`), else
  `_getCreateOffReason()` (`_dbg__SaveData.ts`): a save running (`Saving…`), the status not read
  yet ("Checking the dev file server…"), the dev files unavailable (its message).
- **Its refreshes** (a disabled button can't re-read on its open): `_refreshSaveStatus` refreshes
  the group when the status' availability or message changed; `registerCreateForm` and its remover
  call the thin `updateCreateTool()` (`OnScreenTools.ts` → `_updateCreateTool`), which refreshes
  the group only once it's built, so an app registering in its `start` doesn't build the top-left
  row before the others (the rows' order is the Tab order).
- **A tab's Create button** is `createTabCreateButton(tabId)` (`create/_dbg__CreateMenu.ts`), which
  the tab host adds at each mount (`buildTabContent`, `_dbg__TabHost.ts`) after the tab's own
  `headerButtons`: no tab changes its `headerButtons`, the forms' `tabIds` decide. A ghost `sm`
  button, the `plus` icon, the text "Create" (class `debuggerTabCreateButton`): one form opens its
  dialog (tooltip "New `<label>`…"), several make it a menu button "Create" of them by label, the
  menu removed with it (a wrapper's `onRemoveCmp`). Never disabled: it can't refresh while the tab
  is open, and the dialog says why when the dev files are off.
- **Tests:** `_dbg__OnScreenTools.test.ts` (the Plus tool off without forms, its groups and a pick,
  its off reasons, the registry's refresh through the thin module; the arrows Æ → Plus → Undo),
  `create/_dbg__CreateMenu.test.ts` (the groups' order, a tab's button: none, one form, a menu, its
  removal), `_dbg__TabHost.test.ts` (the button after the tab's own, read at each mount).
- **The scene runner** (`yarn verify:scenes --config debugger`, 2026-12-05): no shot frames the
  on-screen tools, and the Plus tool has nothing to open until Phase 6 registers forms, so no shot
  changed and no opener was added. The one difference was `window.about`: the engine version and
  checksum, from p841's bump to 6.40.0 after the baseline was recorded. Phase 6 adds the openers.

### Phase 6: The first five forms — done

1. Camera and light (the kernel's), fog, sky box and PostFX (their features'), per D10.
2. Each form's example in the forms' test. By hand: each created from its tab and the Plus menu,
   added to a scene, opened with "Create and open".
3. The scene runner's debugger shots (Phase 5's step 3): in `scenes.config.ts`' `testDebugScene`,
   openers for the Create dialog from the Plus menu (`press: ['Create…', 'Camera…']`, as the About
   opener goes through the Æ menu) and from a tab (`tab: 'camerasControls', press: ['Create']`);
   the five tabs' drawer shots get the Create button. Record them (`--update`) after a run that
   shows only those changes.

As built (section 1):

- **The modules** are in the kernel area's or the feature's own `debug/` (no `create/` subfolder:
  one file each), `_dbg__<Type>CreateForm.ts`: `kernel/camera/debug/_dbg__CameraCreateForm.ts`
  (`cameraCreateForm`), `kernel/light/debug/_dbg__LightCreateForm.ts` (`lightCreateForm`),
  `features/fog/debug/_dbg__FogCreateForm.ts`, `features/skybox/debug/_dbg__SkyBoxCreateForm.ts`,
  `features/postfx/debug/_dbg__PostFxCreateForm.ts`. Each is pure, so the forms' test imports it
  (each on `engineImports.test.ts`' list): types only, the fog's `FOG_DEFAULTS` and the sky box's
  `SKYBOX_PRESET_NAMES` (both import-free).
- **`tabIds`** isn't in a descriptor: the registration adds it from the tab's own constant
  (`{ ...cameraCreateForm, tabIds: [CAMERAS_TAB_ID] }`), so a descriptor imports no tab module and
  the id can't drift.
- **The registrations:** the camera and the light from the kernel's debug step
  (`registerCameraDebugGUI` / `registerLightDebugGUI` call `registerCameraCreateForm` /
  `registerLightCreateForm` of `_dbg__CameraGUI.ts` / `_dbg__LightGUI.ts`); the fog, the sky box and
  PostFX where their tab registers its save source (`_createFogDebugTab` from `onDebug`, the sky
  box's and PostFX's after the start).
- **Groups** as the epic's table: camera and light `SCENE`, fog, sky box and PostFX `RENDERING`.
- **Camera:** `type` a segmented control, each type's `near` / `far` on shared keys (far past near
  checked), `position` (0, 5, 10), `lookAt` (origin) written as `lookAtPoint`, the id as
  `entityOpts.appId`.
- **Light:** `type` a select of five, each type's fields on shared keys (`color`, `intensity`, …;
  the hemisphere's colour labelled "Sky colour"), the intensity's hint lux or candela by type. A
  spot's `angle` is in degrees in the form (default 60, max 90), radians in the JSON. `map` is
  written only when picked.
- **Fog:** each mode's fields on keys of their own (`linearNear`, `heightFalloff`, …) with
  `FOG_DEFAULTS`, only the chosen mode's block written; `colorSource` and `color` always written;
  `isDefault` only when on; no `id` (the gather gives the file's name, as the app's fogs).
- **Sky box:** `start` a segmented control (Preset, Colour, Equirect, Cube), the preset a select
  with readable labels, a texture base's `textureId` a required texture picker (shared key);
  writes `id`, `isDefault` when on, then `preset` or `base`. The toolkit's
  `src/toolkit/skyboxes/<id>/` is suggested once an id is typed. The tab's Create opens without a
  preset (Phase 5's button passes none): the current preset isn't carried over.
- **PostFX:** one field, `enabled` (on). Writes the JSON (`tslFile` relative to the folder's first
  folder under `src/`, `params.intensity` 1 and its `paramsMeta`) and `<id>.tsl.ts` from the
  `postFx` template. An id with `-` can't be the template's var: `toFiles` throws ("a PostFX
  pass’s id has letters, digits and `_` only"), shown in "Will create" and on a submit.
- **The forms' test:** each form's defaults and 1-4 filled examples (every light type, every fog
  mode, every sky box start, a toolkit folder for the sky box).

As built (section 2): the forms' test has each form's defaults and examples (section 1). The
by-hand checks (each form created from its tab and the Plus menu, added to a scene, opened with
"Create and open") aren't recorded in this plan: run them before the PR.

As built (section 3):

- **The openers** (`scenes.config.ts`' `testDebugScene`): `createCamera` (`press: ['Create…',
'Camera…']`, the Plus tool's menu), `createCameraTab` (`tab: 'camerasControls', press:
['Create']`), `createLight` (the Plus menu: a select variant) and `createSkyBox` (the Sky box
  tab's Create: a segmented variant and a select). Each dialog passes axe.
- **A bug they found:** a checkbox or switch the shell hid still showed (the light dialog's three
  hidden "Cast shadows" with Ambient chosen). `Checkbox.scss`' `display: grid` on
  `.aekField[data-kind='checkbox' | 'switch']` beat `Field.scss`' `[hidden]` rule at the same zero
  specificity, loading after it. Fixed as `Folder.scss` is: a `[hidden]` rule last in
  `Checkbox.scss`. Only those two kinds set a field's `display`; a property grid has its own
  `[hidden]` rule, so the debugger's panes never showed it.
- **The tabs' drawer shots:** the five tabs' Create button is in their shots, but under the shot's
  tolerance (a 70 × 20 px button on a 400 × 2000 drawer), so no run reported it: they're recorded
  with the dialogs.
- **Recorded** (`--update`, 2026-12-05, the Windows Chrome on WebGPU) after a run whose only other
  difference was `window.about` (p841's 6.40.0, Phase 5's note).

### Phase 7: Hub and docs — done

1. The Hub's debugger page: creating assets (the dialog, the fields, the folder, add to scene, the
   reload). The UI kit's combobox page. The dev files page: `list`, template writes, `LAYOUT`.
2. `src/_engine/debug/CLAUDE.md` (the registry, the dialog, the Plus tool, writing a form),
   `devTools/devFiles/CLAUDE.md`, `devTools/gather/CLAUDE.md` (`__index`),
   `src/_engine/ui/CLAUDE.md` (the combobox), and the root `CLAUDE.md`'s debug line.
3. `readme.md`: creating assets from the debugger. `yarn hub:build`.

As built:

- **The Hub:** the debugger and dev files pages are one page, the Debug suite
  (`hub/pages/features/debug-suite/guide.md`): a "Creating assets" section (before "Open files in
  your editor") with "A create form of your own" (`registerCreateForm`, `jsonPath`, `tabIds`,
  `openCreateDialog`); its "Dev file server" section has template writes, `LAYOUT` and the
  folder listing ("More checks"); Key APIs, the intro and the tags name creating. The UI kit's
  combobox is a "Combobox fields" section on the Forms and fields page (`fields-guide.md`, after
  Drop-downs: `::: demo combobox` and its reference table), in its intro, Key APIs and tags.
- **The CLAUDE.md files:** bullets only, no new `##` section, so no `aek:covers` changed.
  `src/_engine/debug/CLAUDE.md`'s "Create forms and the Create dialog" (the registry, the modules,
  the dialog, a submit, the entry points, the engine's forms, writing a form);
  `devTools/devFiles/CLAUDE.md` (template writes, the layout check, `GET list`, the dry run, the
  reload's scene note, the tests); `devTools/gather/CLAUDE.md` (`__index`);
  `src/_engine/ui/CLAUDE.md` (the combobox field); `devTools/layout/CLAUDE.md`
  (`getCreatedFileLayoutError`, not in the plan's list); the root's Debug system bullet and map
  lines.
- **`readme.md`:** "Creating assets from the debugger" in the Debug suite list, the dev file
  server's templates and layout check, the combobox among the UI kit's fields, and
  `yarn verify:devFiles`' new cases. `yarn hub:build` passes without warnings.

### Phase 8: Versions and done — done

`package.json` (an engine minor), `CHANGELOG.md` (Engine, Project), and
`yarn checkVersions --against main`. Mark the plan done.

As built:

- **Versions:** engine 6.40.0 → 6.41.0 (Sunset; `version` with it), the toolkit (3.10.1) and the app
  (1.47.0) unchanged: the branch changes nothing in `src/toolkit/`, `src/app/` or the app-level
  files. `CHANGELOG.md`'s entry has Engine (Added, Changed, Fixed) and Project (Added, Fixed).
  `yarn checkVersions --against main` passes.
- **References:** p843's and p844's `Blocked by` (this plan only) dropped, p845's and p846's this
  plan's part removed, p840's and p841's lines renamed.

## Verification

- `yarn test`: the forms against their schemas, the templates, the layout check, the combobox, the
  dev index.
- `yarn verify:devFiles`, `yarn verify:ui`.
- `yarn verify:baselines`: the create code, the descriptors and `__index` out of a production build.
- `yarn verify:scenes`: the debugger shots with the Plus tool.
- By hand: Phase 6's checks.

## Open questions

None block the plan.
