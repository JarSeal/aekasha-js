Status: in progress | Phase 1 implemented
Category: Input, Assets, Tooling
Related: `devTools/gather/CLAUDE.md` (the gatherer, `GATHERED_SUFFIXES`, the generated files), `src/_engine/kernel/input/CLAUDE.md` (Action maps: bindings as plain data), `src/_engine/ui/CLAUDE.md` (the game UI: `createControlsPage`)

# App Input Bindings Gather and Help View

## Goal

The app's input bindings can be declared as data and gathered with the scenes and assets. The
gather runs at `yarn gatherAppData`: at dev start, on a save in `yarn dev`, and before a build. It
produces a full list of the app's bindings: which scene each belongs to, grouped and named. From
that list:

- An app builds a controls / help view for its players, through the UI kit's `createControlsPage`.
- Players can rebind, with their overrides kept as differences from the gathered defaults.
- The debug dialog's App tab (p770 D11) knows the scene's declared maps, not only the created ones.

A map, an action or a group can opt out of the list (`listed: false`) and still work.

## Notices and risks

- **The gather reads data, not code.** The user chose `*.inputMap.json` assets over a static scan of
  `createActionMap` calls. A scan can't read maps built from variables, spreads or conditions, and
  would have to guess a map's scene from its file's folder. So a map made in code still works but
  isn't in the list. The debug env warns about such a map unless it is `listed: false` (D5).
- **Typed action ids have to survive the move.** Today `createActionMap`'s `const` type parameter
  types a map's action ids from the literal in code. A map from JSON keeps them only through the
  gather's generated type augmentation (D2). A scene that reads its map before the gather has run
  (a fresh clone) fails to type-check, as with the other generated data: `yarn dev` and `yarn build`
  gather first.
- **Not every map can be data.** A binding list computed at runtime (a gamepad index chosen by a
  menu, a key from a setting) stays in code. The JSON holds the defaults; the code changes them with
  `map.setBindings` and the overrides (D6).

## Grounding (2026-12-03)

- **Action maps** (`kernel/input/Actions.ts`, `ActionTypes.ts`, p610):
  - `createActionMap({ id, context?, actions, bindings?, sceneId?, enabledInDebugCam?, ignoreModifiers?, preventDefault?, gamepadIndex?, enabled? })`.
  - The bindings are plain data already (`ActionBindings`: chords, gamepad names, mouse buttons).
    An action's icons are raw SVG strings.
  - `map.setBindings` replaces an action's bindings, and `getBindings` reads them.
- **About 15 `createActionMap` sites in the app:**
  - scenes: `largeWorld`, `textShowcase` (`textShowcaseWalk.ts`), `assetCompare`, `physicsTiers`,
    and the gym's `_dbg__PhysicsStressTest.ts`;
  - examples: `uiKit` (two maps and the palette's), `gameHud` (three), `terrain`, `physics`,
    `merging`, `skyBox`.

  The engine's player brains (`features/character/brains/`) make their own maps. The engine's debug
  key maps are p770's.
- **The gatherer** (`devTools/gatherAppData.ts`, `devTools/gather/`):
  - It validates each `*.<type>.json` against its Zod schema (`GATHERED_SUFFIXES` in
    `devTools/gather/gatheredJson.ts`) and writes `src/generated/`.
  - A scene's lists of ids (`fonts`, `textures`, …) get their assets' data appended.
  - Per-scene overrides live in each file's `__saveData`.
- **The UI kit's controls page** (`ui/game/controls/ControlsPage.ts`, p808 D9):
  `createControlsPage({ actions, onRebind, columns?, label?, family?, … })`, a table of action rows
  with keyboard and gamepad slots, capture, swap and reset. It reports rebinds for the app to apply
  (`map.setBindings`) and persist. It has no sections: one page per map today.
- **Group metadata** comes with p770 D10: `InputGroupDef`, `ActionMapOpts.groups` and
  `ActionDef.groupId`.

## Decisions

- **D1, the asset.** `*.inputMap.json`, its Zod schema `InputMapSchema` in `src/_engine/schemas/`
  (exported from the schemas entry; a new `GATHERED_SUFFIXES` entry). Its fields:
  - `id`; `name?` and `description?` (the map's, for the help view's heading);
  - `context?`, `enabledInDebugCam?`, `ignoreModifiers?`, `preventDefault?`, `gamepadIndex?` (as
    `createActionMap`'s options);
  - `groups?: InputGroupDef[]` (p770 D10);
  - `actions`: by id, each `{ type, name, description?, groupId?, icon?, listed? }`, where `icon` is
    a registered icon's name (`registerIcon`), not an SVG string;
  - `bindings`: by action id, p610's `ActionBindings` as JSON;
  - `listed?` (D3).

  A map's bindings are checked against its actions' types by the schema (a wrong-kind binding is a
  gather error, where code gets a runtime warning).
- **D2, scenes, creation and types.**
  - A scene JSON's `inputMaps: string[]` names the maps it uses, appended to its data as `fonts`
    are. A map no scene names is app-wide: it is in the list under "Everywhere".
  - Creation (open question 1, settled 2026-12-03): the scene load creates the maps its JSON
    names, with `sceneId` set, before the scene code runs, and the boot creates the app-wide ones.
    Scene code gets a map with `getActionMap(id)` and adds its callbacks.
  - Typed ids: the gather writes a declaration (`src/generated/inputMaps.d.ts`) that augments
    `aekasha`'s `InputMapDefs` interface with each map's actions, as `ComponentDataMap` is
    augmented. So `getActionMap('largeWorldWalk')` and `getInputMapDef('largeWorldWalk')` return a
    map typed by its actions.
- **D3, the opt-out.** `listed: false` on a map or an action, `hidden: true` on a group (p770's
  field, as built in Phase 1). The map, action or group is
  still created and works, but is left out of the gathered help data and the debug-env warning (D5).
  A debug-only map (`_dbg__`) is `listed: false`.
- **D4, the output** (open question 2, settled 2026-12-03: no separate `inputHelp` structure).
  - The map definitions ship in every build (the runtime creates the maps from them), so they are
    the help data: each scene's data holds the definitions of the maps its `inputMaps` names (in
    place of the ids, as `fonts`), and the data's top-level `appInputMaps` the app-wide ones (only
    when there's one; in both datas, and in every embed profile's).
  - `getInputHelp(sceneId?)` on `aekasha` builds the help from them at runtime: one scene's, or the
    whole app's with the scene each belongs to, leaving out what's `listed: false` (and a group's
    `hidden`). It's tree-shaken when unused; `yarn sbp` measures the names' and descriptions'
    text.
- **D5, maps made in code.**
  - `createActionMap` gets `listed?: boolean`.
  - In the debug env, a map outside the `DEBUG` context that isn't from the data and isn't
    `listed: false` warns once: it isn't in the gathered list, and the warning says how to move it
    to an `*.inputMap.json`.
  - Device bindings (`createKeyBinding`, `createMouseBinding`, `createTouchBinding`) aren't
    gathered: they are the low-level API (picking, raw events). They are listed in the debug
    dialog's App tab as today.
- **D6, the help view and the overrides.**
  - An adapter (`createInputHelpPage({ sceneId?, onRebind? })`, in the UI kit's game UI) builds
    `createControlsPage`'s rows from `getInputHelp`, a section per group (the controls page gets
    sections, or one page per group in a settings menu: decided in Phase 4 step 1). It also works
    read-only, as a help page.
  - Overrides are kept per map and action as the difference from the gathered defaults, so a new
    default in an app update reaches players who didn't rebind that action.
  - `getBindingOverrides(map)` and `applyBindingOverrides(map, overrides)` (on `aekasha`, plain
    data) read and apply them. The app persists them. The example uses localStorage; a save game
    (p425) is another place.
- **D7, the debug dialog.** p770's App tab also lists the maps the current scene's JSON declares
  but that aren't created (yet), marked as declared. Its rows otherwise come from the live maps, as
  today.
- **D8, the app's maps move to data.**
  - The scenes' and examples' maps with static bindings move to `*.inputMap.json` in their scene's
    or example's folder (the layout rules: an asset only one scene uses lives in its folder).
  - A map built at runtime stays in code with `listed: false` or a reason in its comment.
  - The debug maps get `listed: false`.
  - The Hub's `#region` includes that show the moved code are fixed in the same change.
  - The scene runner's input scripts and character path hashes must not change.
- **D9, the example.** A Hub example scene, `src/app/examples/inputHelp/`: a small scene with two
  maps (walking and a menu) declared in JSON, its help page from `getInputHelp` with rebinding, and
  the overrides persisted, with its Hub page.
- **D10, versions.**
  - Engine minor: the schema, the gather, `getInputHelp`, `getInputMapDef`, the overrides helpers,
    `listed`, and the UI kit's adapter.
  - App minor: the migration and the example.
  - Toolkit: unchanged.
  - `readme.md`: the new asset JSON type.

## Phases

### Phase 1: The schema and the gather — done

1. `InputMapSchema` and its `GATHERED_SUFFIXES` entry. The scene JSON's `inputMaps` field.
2. The gather step: validation, the scenes' data, the app-wide maps, and the `InputMapDefs`
   augmentation.
3. The gather's tests, with fixtures for a scene map, an app-wide map and the `listed: false` cases.

As built:

- `src/_engine/schemas/InputMapSchema.ts` (on `aekasha/schemas`): `InputMapAssetSchema`,
  `InputMapActionSchema`, `InputGroupSchema`, `ActionBindingSchema` (a union of strict objects, one
  per binding kind, so a stray field is an error), `getActionBindingType`, `INPUT_MAP_ACTION_TYPES`,
  `INPUT_MAP_GAMEPAD_BUTTONS` (a copy: a schema can't import the kernel's runtime;
  `kernel/input/Actions.test.ts` checks it), and the types `InputMapAsset`, `InputMapAction`,
  `InputMapDef` (`id` resolved, `__sourcePath` in development data).
  - `id` is optional, defaulting to the file name (as a font's).
  - An action's `name` is required (a help view's row); its `icon` is a registered icon's name,
    where `ActionDef.icons` holds SVG strings: Phase 2 gives `ActionDef` the `icon` and `listed`
    fields.
  - A group's opt-out is `InputGroupDef`'s existing `hidden`, not a new `listed` (D3).
  - The map-level refinement: a binding on another action type, bindings for an action the map
    lacks and a group defined twice fail the gather.
- The scene schema's `inputMaps: string[]` is a kernel field (input is the kernel's), the last of
  them; `SceneData.inputMaps?: InputMapDef[]` is the gathered form.
- `devTools/gather/inputMaps.ts`: `readInputMaps` (pass 1, own id space `inputMaps`, after the
  fonts), `checkInputMapGroups` (a warning, not an error, for an action's `groupId` no map's
  `groups` defines: a code map's or a binding's group can), `resolveInputMaps` (the scene pass's
  last step; an id twice is written once; an unknown id fails), `getAppInputMaps` (the maps no
  pass-1 scene names, with its save entry, debug scenes included, so a map only a debug scene names
  is never app-wide, and a production build's set is the development one's), `formatInputMapsDeclaration` / `writeInputMapsDeclaration`.
  - `src/generated/inputMaps.d.ts`: every map's action types (`{ type }` only) by map id, sorted,
    augmenting `InputMapDefs` (a new empty interface in `ActionTypes.ts`, on `aekasha`); written
    with the app's output, removed when there's no map, the same in both datas. Embed profiles
    share it (one `tsc`).
  - `selectProfileOutput` copies `appInputMaps` into every embed profile.
  - No `__saveData` for input maps (`TYPES_WITHOUT_SAVE_DATA`).
- `.schemas/inputMap.schema.json` is new; `.schemas/scene.schema.json` has the field.
- The repo's generated data is unchanged (no `*.inputMap.json` yet). `yarn verify:baselines
  --docs` reports the two new documented counts: record them with `--update` when committing.

### Phase 2: The runtime

1. Creating the maps from data (D2, after open question 1 is settled), `getInputMapDef`,
   `getInputHelp`, and `listed`.
2. The debug-env warning for unlisted code maps (D5).
3. Unit tests: creation per scene, typed ids (a type test), the warning.

### Phase 3: The app's maps

The migration (D8). `yarn verify:scenes` with unchanged input paths.

### Phase 4: The help view and the overrides

1. The adapter and the controls page's sections (D6).
2. `getBindingOverrides` and `applyBindingOverrides`, with tests.
3. The `inputHelp` example scene (D9). The debug dialog's declared maps (D7).

### Phase 5: Hub and docs

The Hub's Input page (declaring maps as data, the help view, the overrides) and the example's page.
The nested `CLAUDE.md` files (`devTools/gather/`, `kernel/input/`, `ui/` for the adapter).
`readme.md`. `yarn hub:build`.

### Phase 6: Versions and done

`package.json` (D10), `CHANGELOG.md` (Engine, App), `yarn checkVersions --against main`. Mark the
plan done.

## Branches and PRs

Its own branch, `p771_app-input-bindings-gather`, from `main` after p770 has merged, into `main`.

## Verification

- `yarn test`: the gather's tests, the runtime's, the overrides'.
- `yarn gatherAppData`: the generated `inputHelp` and the declaration checked by hand once.
- `yarn verify:scenes`: the migrated scenes' input scripts and character path hashes unchanged.
  Record the baselines on `main` before the branch's first run.
- `yarn sbp`: the help data's and the adapter's sizes.
- `yarn hub:build`: the moved `#region` includes and the new example page.

## Open questions

None open. Settled 2026-12-03: 1. the scene load creates a scene's declared maps (D2); 2. no
separate help structure: the shipped definitions are the help data, read by `getInputHelp` (D4).
