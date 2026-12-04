Status: implemented (Phases 1-6)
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
- **D11, the player brains** (settled 2026-12-03, in Phase 2). The `TANK`, `WORLD_FIXED` and
  `CAMERA_RELATIVE` brains take `inputMap` (an input map JSON's id) in place of `bindings`, so a
  player's controls are in the help view and a rebind reaches them. The brain reads that map and
  doesn't own it. A brain with `bindings` keeps its own `<characterId>:input` map, `listed: false`.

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

### Phase 2: The runtime — done

1. Creating the maps from data (D2, after open question 1 is settled), `getInputMapDef`,
   `getInputHelp`, and `listed`.
2. The debug-env warning for unlisted code maps (D5).
3. Unit tests: creation per scene, typed ids (a type test), the warning.

As built:

- Creation (`kernel/input/InputMapLoad.ts`, a lazy chunk): `Boot.ts`' `loadInputMapsAtBoot`
  `import()`s it right after `setAppData`, only when a scene's data has `inputMaps` or the data has
  `appInputMaps`, and calls `startInputMaps()` after `registerScenesFromGeneratedData` (a fixed
  place among the scene hooks, whenever the chunk arrived). `startInputMaps` creates the app-wide
  maps (no `sceneId`) and adds two scene hooks: `assetsLoaded` creates a scene's maps from
  `sceneData.inputMaps` with its `sceneId` (right before the scene code), `exit` deletes them (a
  failed load's too). So a scene's data maps don't outlive it, where a code map was only replaced
  at the next visit.
- `Actions.ts`: `createActionMapFromData` (`@internal`, no warning) beside `createActionMap`; the
  handle's `listed`; `getActionMap<TId extends ActionMapId>(id): ActionMapById<TId> | undefined`
  (`ActionTypes.ts`: `ActionMapId` completes the declared ids and takes any string;
  `ActionMapById<TId, TDefs = InputMapDefs>` is the typed map or `ActionMap`). Still `| undefined`.
- `ActionDef` got `icon?` (a registered icon's name, beside `icons`' SVGs) and `listed?`;
  `ActionMapOpts` and the handle `listed`.
- `kernel/input/InputMapData.ts` (on `aekasha`, no import of the action layer):
  `getInputMapDef(id)` (`InputMapDefById<TId>`, `InputMapDefOf<TActions>`: the schema's def with
  its actions and bindings typed); `getInputHelp(sceneId?)` → `{ maps, groups }`: a scene's maps
  then the app-wide ones (no id: every scene's, each once by id, then the app-wide); each
  `InputHelpMap` has `sceneIds` (empty: app-wide), `context` and its listed `InputHelpAction`s
  (`mapId`, `actionId`, `type`, `name`, `description`, `icon`, `groupId`, `bindings`: the
  defaults); a map with no listed action is left out; an action in a `hidden` group is left out;
  the groups are merged over every map in the data (first definition), and an action whose group
  no map defines has no `groupId` (listed with its map); `groups` holds only the groups the listed
  actions use, sorted. Indexed once per `AppData` object. The data's `appInputMaps` is read with a
  cast: `GeneratedAppJson` isn't typed with it (the imported JSON's widened strings wouldn't fit).
- The warning (D5) is in `createMap`, behind `IS_DEBUG_ENV`, once per id: a code map outside
  `DEBUG` without `listed: false`. Its text says to declare an `<id>.inputMap.json` and name it in
  the scene JSON's `inputMaps`; for an id the data declares, that the code replaced it and to use
  `getActionMap`. Until Phase 3 every app map made in code warns in the debug env.
- The player brains (D11, `features/character/brains/PlayerBrains.ts`): `PlayerBrainInput` is
  `{ bindings } | { inputMap, sceneId?: never }`. `inputMap` is a `PlayerBrainInputMapId<TMoveActions>`:
  the declared ids whose map has the movement actions (`TankBrainMoveActions`,
  `DirectionalBrainMoveActions`) and whose `jump` / `run` / `crouch` are `BUTTON`s when present
  (`never` before a map is declared). At creation the brain throws when the map isn't created, a
  movement action is missing or an action has another type; a missing `jump`, `run` or `crouch`
  reads idle. It finds the map by id at each step (a scene's next load creates it again), reads
  nothing while there's none, and never deletes it. `WorldFixedBrainTurnParams` holds the turn
  params. New types on `aekasha/character`.
- Tests: `kernel/input/InputMapData.test.ts` (the help, the type tests with a local defs type),
  `InputMapLoad.test.ts` (creation per scene through the scene hooks), "maps made in code" in
  `Actions.test.ts`, "inputMap" in `PlayerBrains.test.ts`. Two tests' code maps got
  `listed: false` (`Actions.test.ts`' groups, `DefaultDebugKeyBindings.test.ts`' reserved chords).
- `yarn verify:baselines --docs` reports three raised documented counts: record them with
  `--update` when committing. `yarn sbp` not run yet (Phase 4's measurement).

### Phase 3: The app's maps — done

The migration (D8). `yarn verify:scenes` with unchanged input paths.

- The player characters' brains move to `inputMap` (D11) where their bindings are static: the
  gym's `TANK` player, `topDownTestScene`, `largeWorld`, the character example, … Their scene
  JSON names the map. The path hashes must not change: same bindings, and the map is sampled at
  the same place.
- The `Hub` include regions and the characters guide's `getActionMap('player:input')` line (Phase
  5 rewrites the guide; a moved region is fixed here).

As built:

- The player brains (seven characters; `largeWorld` has no player, the plan's list was wrong):
  - `tankPlayer` in a new shared folder `src/app/inputMaps/` (a layout rule in
    `APP_ASSET_FOLDERS`; the root `CLAUDE.md`'s folder list): the gym's WASD player,
    `textShowcase`'s and `terrainShowcase`'s, whose bindings were the same;
  - one map each in its folder: `thirdPersonGymArrowsPlayer` (`move` and `jump` only: the brain
    reads the missing `run` and `crouch` as idle), `topDownPlayer`, `coursePlayer`,
    `exampleCharacterPlayer` and `exampleGameHudPlayer`;
  - the brains' `sceneId` params are gone; `runMode` and `crouchMode` stay in the code.
- The other maps (D8), each `<id>.inputMap.json` in its scene's or example's folder, the code
  `existsOrThrow(getActionMap('<id>'), …)`:
  - Same ids: `largeWorld`, `physicsTiers`, `assetCompare` (`ignoreModifiers: false`),
    `textShowcaseKeys`, `exampleSkyBox`, `exampleTerrain`, `examplePhysics`, `exampleMerging`,
    `exampleUiKit` and `exampleGameHud` (so the game HUD's saved rebinds under
    `exampleGameHud/…` still apply).
  - Renamed, a `:` being no file name: `exampleUiKitMenu` (`MENU`), `exampleUiKitShortcuts`
    (`SHORTCUTS`), `exampleGameHudDialogue` (`DIALOGUE`) and `exampleGameHudMenu` (`MENU`).
    The context constants stay in the code for `setActionContextEnabled`, each commented with
    its JSON.
  - `createScenePalette` lost its `sceneId` parameter, and the game HUD's `createGameplayMap` is
    `getGameplayMap`.
  - Only the debug stress test's `physicsStressTest` stays in code, `listed: false` (an input
    map JSON would ship in every build).
- The game HUD's character map's saved rebinds (`exampleGameHudChar:input/…`) are lost: the
  row ids follow the map's id.
- `src/generated/` is committed, so `inputMaps.d.ts` is too: a fresh clone type-checks without
  a gather (the Notices' risk doesn't apply here).
- Verification: the scene baselines recorded on `main` (`1f1f1c1f`, 377 runs); the 7 player
  scenes (161 runs) and the 11 scenes of the other maps (178 runs) pass against them, the path
  hashes unchanged (the gym `20deb1d7`, `topDownTestScene` `9c4d47e7`, `textShowcase`
  `30a46a40`). `yarn hub:build` passes.
- The Hub: each page that includes a moved region also includes its map's JSON whole, and its
  bullets say the scene JSON's `inputMaps` creates the map (physics, terrain, merging, sky box,
  character, UI kit, game HUD; the characters guide's `brain` bullet and Player brains
  paragraph). Left to Phase 5: the Input guide's and reference's, the overlays guide's palette
  and the architecture guide's `createActionMap` examples, and the UI kit's `createControlsPage`
  and `createInputPrompt` JSDoc `@example`s, all still valid code maps.

### Phase 4: The help view and the overrides — done

1. The adapter and the controls page's sections (D6).
2. `getBindingOverrides` and `applyBindingOverrides`, with tests.
3. The `inputHelp` example scene (D9). The debug dialog's declared maps (D7).

As built (section 1):

- D6's choice: **sections in the controls page**, not a settings menu page per group. One table
  keeps the columns aligned and works read-only, and an app can still filter the help into pages.
  - `ControlsSection` (`{ id, title, description? }`), `ControlsPageProps.sections` and
    `ControlsAction.section`. There's a `tbody.aekControlsPage__rows` per section (`data-section`),
    and its first row is `__sectionRow` with a `th scope="rowgroup"` across the columns
    (`__section`: `__sectionTitle`, `__sectionDescription`).
  - The actions with no section, or one the page lacks, go in a body before the sections, under no
    heading. A section with no actions isn't shown, and with no sections the DOM is as before.
  - `setActions(actions, sections?)` keeps the sections when none are given.
  - `ControlsAction.icon` (HTML, `aria-hidden`, as `TabDef.icon`) puts the name and description in
    `__actionLabel`, a grid, since a `th` can't be one.
  - The public types moved to `ControlsPageTypes.ts` (the page was 771 lines).
- **The adapter's signature differs from D6's `{ sceneId?, onRebind? }`.** The kit imports no
  kernel code, not even types (`InputGlyphFamily` is a copy, and `layout.ts`' `UI_KERNEL_HOOKS`
  lists only three hooks), so it can't call `getInputHelp`. It is
  `createInputHelpPage({ help, getMap?, onRebind?, …controls page props })`
  (`ui/game/controls/InputHelpPage.ts`, on `aekasha/ui`): the app passes `getInputHelp(sceneId)`
  and `getActionMap`.
  - Its types are the kit's structural copies: `InputHelpData`, `InputHelpDataMap`,
    `InputHelpDataAction`, `InputHelpDataGroup`, `InputHelpLiveMap` (`getBindings` / `setBindings`)
    and `InputHelpRebind`. "the UI kit's help page" in `InputMapData.test.ts` checks that
    `getInputHelp`'s result and `getActionMap` fit them.
  - Sections: one per group (`group:<id>`), then one per map for its actions in no group or in a
    group the help doesn't list (`map:<id>`, titled by the map's `name`, else its id). A row's id
    is `<mapId>/<actionId>`, and its conflict `group` is its map's context.
  - A map `getMap` returns shows its live bindings and is rebindable. A map it doesn't return
    (none given, another scene's map) shows the JSON's defaults, read-only. Reset puts the defaults
    back.
  - A rebind finds the map again (a scene's next load makes it anew), calls `setBindings`, then
    calls `onRebind` with `mapId` and `actionId`.
  - `showReset` defaults to whether any row is rebindable.
  - The handle is the controls page's without `setActions`, `setBindings` and `getBindings`, plus:
    - `setHelp(help)`;
    - `refresh()`: the rows again if a map came or went, else each live map's bindings in place,
      the focus kept;
    - `getBindings(mapId, actionId)`.
  - The `@example` persists the rebound list. Section 2 switches it to `getBindingOverrides`.
- Tests: "lists its actions by section…" and "shows an action's icon…" in `ControlsPage.test.ts`,
  and `InputHelpPage.test.ts` (sections, read-only, rebinding through the map, collisions per
  context, `refresh` and `setHelp`).
- Left to Phase 5 (the kit's "with it, in the same branch"): the sections and the help page in
  both component library pages, with their demos, checks, `COMPONENT_USES` and
  `yarn verify:ui --only`; the Game UI page; `ui/CLAUDE.md`'s controls page line.

As built (section 2):

- **The defaults are the map's bindings at creation, not the data's.** For a map from an input
  map JSON they're the same, and a map made in code (a brain's `<characterId>:input` map) gets
  overrides too.
  - `ActionMap.getDefaultBindings(actionId)` (new on the handle, typed by the action as
    `getBindings`) gives them back. `Actions.ts` keeps them per action (`ActionRuntime.defaults`).
  - So `kernel/input/BindingOverrides.ts` imports no action layer and no `InputMapData`: it works on
    any handle.
- `getBindingOverrides(map)`, `applyBindingOverrides(map, overrides)` and the type
  `BindingOverrides<TActions>` (an alias of `ActionBindings<TActions>`), all on `aekasha`.
  - An override is a rebound action's whole list, compared with its defaults as plain data
    (objects by their keys, in any order, an undefined field counted as missing; arrays in order).
  - `apply` sets the map to its defaults with the overrides over them, so an action the overrides
    don't name gets its defaults back. It sets only the actions that change (a held binding that's
    kept stays down). Null or undefined gives the defaults.
  - `apply` checks the data as it goes, since it usually comes from storage. In the debug
    environment it warns about an action the map lacks (skipped), a list that isn't an array (the
    defaults kept) and overrides that aren't an object. `setBindings` leaves out a binding of the
    wrong kind, with its own warning.
  - Its `@remarks` says when to apply them: a scene's maps are made anew by each load, so apply
    them in the scene code; an app-wide map once.
- The help page's `@example` now saves `getBindingOverrides(map)` per map.
- Tests: `BindingOverrides.test.ts` (the defaults kept, the overrides' list and its equality,
  `apply` over the defaults setting only what changed, a new default reaching an action that
  wasn't rebound, storage's mistakes with their warnings, the types).

As built (section 3):

- The help page's `conflictGroup?: (map) => string` (default the map's context): the example's
  menu map is on during play, so its key has to collide with the walker's (`() => 'all'`).
- **The example** `exampleInputHelp` (`src/app/examples/inputHelp/`, "Example: Input help &
  rebinding"): a yard with crates and an orange walker, its own camera and lights.
  - `exampleInputHelpWalk.inputMap.json`, "Walking": two groups, `exampleInputHelp:movement` (Move,
    Run, Jump) and `exampleInputHelp:tricks` (Spin). Run, Jump and Spin have icons, registered by
    the scene from the kit's built-ins, since production registers only the app's.
    `recenter` (R) is `listed: false`.
  - `exampleInputHelpMenu.inputMap.json`, "Menu", context `MENU`: `controls` on C or `START`. Not
    H: that's the debug drawer's key, a reserved chord.
  - A scene looper moves the walker from `walk.read('move')` (no physics). `onPressed` starts the
    hop and the spin: animations, not simulation input.
  - C toggles the help page in a dialog (`closeOnEscape`, `removeOnClose`, `removeOnSceneChange`),
    with `GAMEPLAY` off while it's open and `MENU` off during a capture. A scene exit hook turns
    both back on, since a removed window runs no `onClose`.
  - The rebinds are saved in `exampleInputHelp.bindings` as `{ [mapId]: getBindingOverrides(map) }`
    and applied by `applyBindingOverrides` at the scene's start.
  - The HUD's input prompts (in `createExampleHud`'s panel, the kit's dark theme) read each action's
    bindings again after a rebind.
  - Its regions for Phase 5's page are `input-help-overrides`, `input-help-page` and
    `input-help-walk`; their notes name `hub/pages/examples/input-help/`, which doesn't exist yet.
  - Checked in Chromium (WebGL on WSL2, through the test bridge): the sections (Movement, Tricks,
    Menu); a capture rebinding Jump to F, the prompt following it and the override saved; F kept
    after a reload; Reset putting Space back and leaving `{ exampleInputHelpWalk: {} }`; C and
    Escape closing; walking, the hop and R. The only warnings were the WebGL driver's and the
    reserved-chord one for S in Ctrl+S, which every WASD map gives with `ignoreModifiers`.
- **The debug dialog's declared maps (D7):** the App tab lists the actions of the input map JSONs
  whose maps aren't there: the current scene's (`getSceneInputMapDefs(sceneId)`, new and
  `@internal` in `InputMapData.ts`) and the app-wide ones.
  - Each row has the JSON's bindings, the badges "Action map <id>" and "Declared, not created",
    a note on why, and is inactive.
  - A row goes in its group's section (the declared maps' groups are merged as the live maps'
    are), else in "This scene" or "All scenes". A declared map that's there is listed once, live.
- The dialog module was 804 lines before and 855 with D7, so it's split. `_dbg__DebugKeyShortcutsRows.ts`
  (653 lines) holds the rows and sections as plain data: the types, both tabs' builders and the
  App tab's declared rows. `_dbg__DebugKeyShortcuts.ts` (214 lines) keeps the dialog's state, its
  rendering and its two functions.
- Tests: "lists the input map JSONs whose maps aren't there…" in `_dbg__DebugKeyShortcuts.test.ts`,
  and `conflictGroup` in `InputHelpPage.test.ts`.

### Phase 5: Hub and docs — done

The Hub's Input page (declaring maps as data, the help view, the overrides) and the example's page
(`hub/pages/examples/input-help/`, including the example's three regions and its two map JSONs;
the scene's Hub image `exampleInputHelp.hub.png`, saved from the debugger's Hub tab). The
component library's demos for the controls page's sections and the help page (Phase 4 section 1's
list). `debug/CLAUDE.md`'s key shortcuts dialog paragraph: the rows module and the declared maps.
The scene runner's baseline for the new scene: `yarn verify:scenes --update --only
exampleInputHelp` (it has none on `main`).
The nested `CLAUDE.md` files (`devTools/gather/`, `kernel/input/`, `kernel/init/` (the boot's
`import()`), `kernel/scene/` (the input map hooks), `features/character/` (the brains' `inputMap`),
`ui/` for the adapter). The characters feature page's Player brains section (`inputMap`).
`readme.md`. `yarn hub:build`.

As built:

- The guides:
  - The Input page's Action maps starts with an input map JSON, the scene JSON's `inputMaps` and
    `getActionMap`; "Maps made in code" (`createActionMap`, the warning) and "Left out of the
    list" (`listed: false`, `hidden`) are its h3s. New sections "Help views" and "Saved rebinds";
    the Groups example is a JSON (`jsonc`); Key APIs, the intro, tags and `aek:covers` (the new
    "Input map JSONs") updated.
  - The characters page's Player brains: `inputMap` first, `bindings` as the `listed: false`
    alternative. The scenes and assets page lists `*.inputMap.json` and `inputMaps`.
  - Phase 3's leftovers: the overlays guide's palette shortcut is an app-wide
    `shortcuts.inputMap.json`; the architecture page's "Player controls" row; the
    `createControlsPage` and `createInputPrompt` `@example`s use `getActionMap`.
  - `ControlsPageTypes.ts`' two `{@link createControlsPage}` (unresolvable from that file since
    Phase 4 moved the types) are backticks, as `TableTypes.ts` has them.
- The example page `hub/pages/examples/input-help/` (order 78): the scene panel, the two map JSONs
  and the three regions. Its `aek:image` and intro figure are `input-help.png`, the controls
  dialog open (Playwright in the Windows Chrome on WebGPU, `?isProdTest=true&startScene=…` with
  the on-screen tools row hidden); `hub/CLAUDE.md` lists it with the HUD screenshots. The scene's
  Hub image, `exampleInputHelp.hub.png`, saved from the debugger's Hub tab. Scene runner baselines
  recorded locally (4 runs pass).
- The component library: the controls page demo has three sections, an icon and a "Without
  sections" state; a new piece `inputHelpPage` (hand-made help data, three maps: Walking live,
  Boat read-only until "The boat's map comes, then refresh()", Menu live; "Only the menu's map
  (setHelp)"), its texts on both pages, `COMPONENT_USES` and a keyboard script. A demo's buttons
  that resize its table sit above it: below it, scroll anchoring kept the clicked button in place
  and moved the rows under the Hub's sticky header, which axe's `target-size` reported. The Game UI
  page: sections in Controls pages, a new Help pages section with `::: demo inputHelpPage`.
  `yarn verify:ui --only controlsPage,inputHelpPage` passes; local baselines recorded.
- The nested `CLAUDE.md` files: `devTools/gather/` (the input maps step), `kernel/input/` (a new
  `## Input map JSONs` section), `kernel/init/` (the boot's `import()`), `kernel/scene/` (the
  hooks), `features/character/` (the brains' `inputMap`), `ui/` (the controls page's sections, the
  help page), `debug/` (the rows module, the declared maps), `hub/`; the root's pipeline outline
  and map. `readme.md`: the Input bullet and the example (fifteen examples).
- The kit's live map type, `InputHelpMap` on `aekasha/ui` since Phase 4, is `InputHelpLiveMap`
  (decided at Phase 5's end): `aekasha` has an `InputHelpMap` of its own (a help's map), and two
  public types of one name made the Hub's `api:` links ambiguous.

### Phase 6: Versions and done — done

`package.json` (D10), `CHANGELOG.md` (Engine, App), `yarn checkVersions --against main`. Mark the
plan done.

As built:

- Engine 6.36.0 → 6.37.0 (the project's too), app 1.44.0 → 1.45.0, toolkit unchanged (D10).
  `yarn checkVersions --against main` passes.
- `yarn sbp`: the app profile's initial 433.4 KiB, `assets/index.js` 428.8 KiB, the `app` group
  34.0 KiB (the scenes' map definitions, 2.3 KiB of it: D4's cost, decided over loading them with
  the scenes); its budgets raised to 435, 430 and 35 KiB in `sbp.config.ts`. The embeds emit
  `InputMapLoad.js` (8.1 KiB with the action layer) but never load it; their first downloads
  moved 0.3 KiB (`kernel/render` +0.2 KiB unexplained: no `kernel/render` file changed).
- `devTools/verify/baselines/` recorded (`yarn verify:baselines --update`).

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
