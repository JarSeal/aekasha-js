Status: in progress | Phases 1-7 implemented
Category: Character, Assets
Epic: p840_create-and-save-item-or-entity.md
Related: _DONE_p845_physics-objects-in-scene-json.md (the data collider and world bounds shapes, the spawn pattern; now `src/_engine/features/physics/CLAUDE.md`'s Physics objects in JSON), `src/_engine/features/character/CLAUDE.md` (actors, the kind registries, the dynamic controller), `src/_engine/features/physics/CLAUDE.md` (deterministic loads), p428_character-determinism-in-worker-targets.md

# Character Assets in JSON

## Goal

Characters declared as data:

- **A new gathered type, `*.character.json`.** A character's controller with its config, its
  brain with its params, its visual, and its world bounds.
- **A scene's `characters`.** Characters placed in a scene, each naming a character asset (or
  inline) with its app id, its spawn pose and an optional brain override.
- **The Character controls tab.** A Create form for the type, and a save source that writes the
  tab's config edits into the character's JSON.

## Notices and risks

- **Some of a character is code today, and needs an id before data can name it:**

  - **The body plan** (`CharacterBodyPlan`: functions for its dimensions, colliders and crouch
    pose) has no registry. Only `HUMANOID_CAPSULE` exists.
  - **The visual** is an app function (`createCharacterVisualAsync`,
    `src/app/shared/characterVisual.ts`). It loads a texture, makes a group with capsule and beak
    meshes, and adds a crouch-pose system.

  This plan adds registries for both (D2). A character asset names a body plan id and a visual
  factory id, or a mesh's id for a static visual.

- **Determinism.** A JSON character must be created inside the load's settle. The steps before its
  `createPhysicsEntity` call are asynchronous: the controller's chunk (`import()`), and a visual
  factory that loads a texture. So the spawn runs them in `assetsLoaded`, and creates the
  characters in `objectsCreated`.
  - Phase 1 checks whether the load awaits a hook's returned promise. If it does,
    `objectsCreated` awaits the preloads and creates synchronously after. If it doesn't, physics
    gets a settle-wait seam: `addPhysicsSettleWait(promise)`, `@internal`, awaited by its
    `entered` before the settle.
  - Characters stay deterministic on `MAIN_THREAD` only (p428).
- **Brain params can hold runtime ids.** The player brains' `cameraEntityId` is an entity id. In
  JSON it's the camera's app id, resolved at the spawn (D3). `sceneId` is the scene's own and filled
  in.
- **Not every app character moves to JSON.** The gym's and the course's characters are made in code
  with code around them: spawn points set after creation, scripted brains. Phase 5 migrates the
  character course's stations, whose `COURSE_SCRIPT` brains are data, as the verification. The rest
  stay code.

## Grounding (2026-12-03)

- **The data path today:**
  - `createCharacterOfKind({ id, name?, visual: Object3D | appId, controller: { kind, params }, brain?: { kind, params } })`
    (`features/character/ActorKinds.ts`) creates a character from registered kinds:
    `registerControllerKind` and `registerBrainKind`, listed by `getControllerKinds()` and
    `getBrainKinds()`.
  - **No `worldBounds`, no spawn pose:** scenes call `getRigidBody(id).setTranslation(…)` after.
- **Kinds:**
  - **The controller:** `DYNAMIC_CHARACTER` (`CharacterFeature.ts`). Its factory `import()`s the
    controller chunk first.
  - **The engine's brains:** `TANK`, `WORLD_FIXED`, `CAMERA_RELATIVE` (`brains/PlayerBrains.ts`).
    Their params are `bindings` (action bindings, data), the run and crouch modes, `turnToMoveDirection`,
    `sceneId`, `turnToLastMoveDirection`, `releaseGraceMs`, `cameraEntityId`.
  - **The app's brains:** `GYM_DUMMY` and `COURSE_SCRIPT` (`{ script }`), registered in
    `src/AppECSPlugins.ts`.
- **The dynamic controller's config** (`controllers/dynamic/DynamicCharacterData.ts`,
  `DEFAULT_CONFIG`) has about 40 numeric and boolean keys (`height` 1.6, `radius` 0.5,
  `crouchHeight`, `maxVelocity`, `jumpAmount`, `airControl`, `maxWalkableAngle`, …).
  `BAKED_CONFIG_KEYS` are the body's sizes, read only at creation.
- **`createDynamicCharacter(opts)`** (`controllers/dynamic/DynamicCharacter.ts`):
  - **The body:** always `DYNAMIC`, rotations locked, starting at the visual entity's `TRANSFORM`.
  - **Code-only opts:** `body: CharacterBodyPlan`, `visual: THREE.Object3D`,
    `onLocomotionStateChange`, `worldBounds`.
- **The app** makes ten characters, all with `createDynamicCharacter`:

  - `thirdPersonGymScene.ts`: `TANK`, `CAMERA_RELATIVE`, `GYM_DUMMY`.
  - `characterCourse.ts`: `COURSE_SCRIPT` stations, a `WORLD_FIXED` player.
  - `topDown`, `textShowcase`, the terrain showcase and two examples.

  Their visual is `createCharacterVisualAsync({ key, height, radius, beakColor })`.

- **The Character controls tab** (`debug/_dbg__Character.ts`) lists characters. Its state window
  edits `config.values`.
  - The edits are kept in local storage per scene and character id (`AEK_debugCharConfig`,
    `_dbg__CharacterConfigOverrides.ts`), only the values that differ from `config.initial`.
  - `applySavedCharacterConfig` applies them at creation. "Copy changes" copies a `config` snippet.
  - There is no save source and no create tool.
- **p845's** `PhysicsObjectData`, `worldBounds: { action }`, and the scene spawn pattern (create in
  `objectsCreated`, inside physics' settle).

## Decisions

- **D1, the type.** `*.character.json`, `features/character/CharacterSchema.ts`, in
  `GATHERED_SUFFIXES`, its own dev data section and a `characters` registry. The id is the `id`
  field or the file name.

  ```json
  {
    "$schema": "…/.schemas/character.schema.json",
    "id": "beakedRunner",
    "name": "Beaked runner",
    "controller": {
      "kind": "DYNAMIC_CHARACTER",
      "params": { "bodyPlan": "HUMANOID_CAPSULE", "config": { "height": 1.6, "radius": 0.5 } }
    },
    "brain": { "kind": "WORLD_FIXED", "params": { "bindings": "default" } },
    "visual": { "factory": "beakedCapsule", "params": { "beakColor": "#333" } },
    "worldBounds": { "action": "DELETE" }
  }
  ```

  - **`controller.params`** is checked per kind. `DYNAMIC_CHARACTER`'s schema is `bodyPlan` (an id)
    and `config` (`DEFAULT_CONFIG`'s keys, each optional, with their ranges). Another kind's params
    are `record<string, unknown>`, checked by the kind's optional `paramsSchema` at the spawn.
  - **`brain.params`** works the same way. The engine's player brains have schemas: `bindings` is
    the bindings data, or `"default"` (the engine's default WASD and gamepad set, a new exported
    constant).
  - **`visual`** is `{ factory, params }`, or `{ mesh }` (a mesh or imported asset id, created as
    the visual entity).

- **D2, the registries.**

  - **`registerCharacterBodyPlan(id, plan)`:** `HUMANOID_CAPSULE` is registered by `character()`.
  - **`registerCharacterVisualFactory(id, factoryAsync)`:** the factory gets `(params, { height,
radius, sceneId })` and returns the visual's root `Object3D`, its owner the character's entity.
    The app registers `beakedCapsule` (`createCharacterVisualAsync`) from its install
    (`AppECSPlugins.ts`).
  - **`registerCharacterBrainParamsSchema(kind, schema)`** and the controller's equivalent:
    optional zod schemas for a kind's params, debug only (registered from `ctx.onDebug` or the
    app's debug module).

  The gather can't import the app's registrations, so the app's kinds' params are checked only at
  runtime, and a schema registered there is the debugger's form's source. The engine's own kinds'
  schemas are static in `CharacterSchema.ts`, and the gather checks them.

- **D3, a scene's `characters`.**
  `characterSchemaPart.scene.characters: { id: string; character: string | CharacterAsset; position?; rotation?; brain?: { kind, params } }[]`.

  - **The spawn** (`features/character/CharacterSceneSpawn.ts`):

    - **`assetsLoaded`:** import the controller chunks the entries' kinds need, and run the visual
      factories, which hold their objects for the next step.
    - **`objectsCreated`:** for each entry, synchronously:
      1. the visual entity at `position` and `rotation`;
      2. `createCharacterOfKind` with the resolved params (a `cameraEntityId` given as an app id is
         looked up, a missing one is logged and the brain skipped);
      3. its `worldBounds` through p845's data form.

    It follows Notices' rule on awaits (Phase 1).

  - **The source tag:** `DEBUG_DATA.source = 'SCENE_JSON'`.
  - **`createCharacterOfKind`** gains `position`, `rotation` and `worldBounds`. Today's code path,
    `setTranslation` after creation, keeps working.

- **D4, the debugger.**
  - **The Create form** (p842's registry, group Physics, the tab `charactersControls`):
    - **Fields:** `id`, `name`, the controller kind (`getControllerKinds()`), the body plan
      (registered ids), the config's main keys (`height`, `radius`, `crouchHeight`, `maxVelocity`,
      `jumpAmount`, `airControl`, `maxWalkableAngle`, the rest left at `DEFAULT_CONFIG`), the brain
      kind (`getBrainKinds()`) with its params from its schema, the visual (a factory id with its
      params, or a mesh ref), world bounds.
    - **Folder:** the scene's, or `src/app/characters/` (a layout rule).
    - **"Add to scene":** writes a `characters` entry with the asset's id as both ids, at the
      debug camera's target.
  - **The source row:** the character's edit window gets p841's row and file link.
  - **A save source "Character config":** a JSON character with config overrides in local storage
    saves them into its asset's `controller.params.config`, as a `__saveData` entry or into the
    file. The tab's "Copy changes" stays for code-made characters. Saving clears the overrides it
    saved.

## Phases

Each phase is non-breaking and can be committed on its own.

### Phase 1: The load's awaits, the registries, the spawn options — done

1. Find whether the scene load awaits a hook's returned promise
   (`kernel/scene/SceneHooks.ts`, the loader). Record it in "As built", and add
   `addPhysicsSettleWait` if it doesn't.
2. The body plan, visual factory and params schema registries (D2). `position`, `rotation` and
   `worldBounds` on `createCharacterOfKind` (D3), with tests.

As built:

- **The load's awaits:** `loadNextSceneAsync` awaits `beforeAssets`, `assetsLoaded` and `created`,
  and `enterSceneAsync` awaits `entered`. `objectsCreated` is synchronous (`runSceneObjectsCreatedHooks`,
  typed `=> void`) and not awaited. So physics has the seam: `addPhysicsSettleWait(promise)`
  (`PhysicsEntity.ts`, `@internal`). `settlePendingPhysicsEntities` loops until both the pending
  creates and the waits are empty (a wait added while it waits counts, as a create does). A rejected
  wait doesn't reject the settle; it's the caller's to log.
- **Why both a preload and the wait:** a chunk loaded in `assetsLoaded` isn't enough. The
  `DYNAMIC_CHARACTER` factory `await import()`ed before `createPhysicsEntity`, and
  `createDynamicCharacter` sets the controller only after `createCharacter` resolves (and the mass
  read). So:
  - `registerControllerKind(kind, create, opts?)` takes `ControllerKindOpts.preloadAsync`, and
    `preloadControllerKindAsync(kind)` (`@internal`, false for an unknown kind) runs it. The
    `DYNAMIC_CHARACTER` factory keeps its module once loaded (`CharacterFeature.ts`'
    `dynamicCharacterModule`) and calls it without an await, so after the preload the body's create
    starts synchronously, in the entries' order, as p845's bodies do.
  - Phase 3's spawn passes each `createCharacterOfKind` promise to `addPhysicsSettleWait`, so the
    release waits for the controller too.
- **The registries:** `CharacterRegistries.ts` (new): `registerCharacterBodyPlan` /
  `unregister…` / `getCharacterBodyPlanIds` and `getCharacterBodyPlanOrThrow` (`@internal`, naming
  the registered ids); `registerCharacterVisualFactory` / `unregister…` /
  `getCharacterVisualFactoryIds` and `getCharacterVisualFactory` (`@internal`). `character()`
  registers `HUMANOID_CAPSULE` (so `CharacterBodyPlans.ts` now loads with the feature, not only in
  the controller's chunk). The factory's context is `{ characterId, height, radius, sceneId }`:
  `characterId` added to D2's, since the app's visual names its app ids after a key.
- **The params schemas:** in `ActorKinds.ts`, `registerCharacterBrainParamsSchema` /
  `registerCharacterControllerParamsSchema` with their `unregister…` (public), the getters
  `@internal`. `ZodType` by `import type` only, so a build has no zod from them.
- **`DYNAMIC_CHARACTER`'s `bodyPlan`:** `DynamicCharacterParams.bodyPlan?: string`, resolved in
  `createDynamicCharacter` before anything is made (`body` wins when both are given).
- **`createCharacterOfKind`:** `position` and `rotation` (each axis optional, replacing the
  visual's own; Euler XYZ radians, as `ObjectTransformProps`) set on the visual's entity with
  `setTransformFromProps` before the factory runs (throws when the visual has no live entity), and
  `worldBounds` (`EntityWorldBounds`) passed to the factory (`CharacterControllerFactoryOpts.worldBounds`,
  which the `DYNAMIC_CHARACTER` factory hands to `createDynamicCharacter`).
- **Tests:** `ActorKinds.test.ts` (the preload, the schemas, the pose and world bounds with a
  recording kind), `CharacterRegistries.test.ts`, `Character.test.ts` (`bodyPlan`: the registered
  plan used, an unknown id thrown before the body), `physics/PhysicsEntity.test.ts` (the settle
  waits). The `DYNAMIC_CHARACTER` factory's own `worldBounds` hand-off is covered by Phase 3's spawn
  tests.

### Phase 2: The type and the gather — done

1. `CharacterSchema.ts`, its JSON Schema, the gathered type, the dev data section, the registry,
   and the engine kinds' params schemas. The default bindings constant.
2. Gather tests: an asset per brain kind, a refused config key, an app kind's params passed through.

As built:

- **The schema** (`features/character/CharacterSchema.ts`, zod only, on `aekasha/schemas`):
  `CharacterAssetSchema` (`id?`, `name?`, `controller`, `brain?`, `visual`, `worldBounds?`,
  `__sourcePath?`, `__saveData`), `CharacterControllerSpecSchema`, `CharacterBrainSpecSchema`,
  `CharacterVisualSchema`, `DynamicCharacterConfigSchema`; the types `CharacterAsset` and
  `CharacterDef` (the registered form: `id` resolved, no `$schema`).
  - `DynamicCharacterConfigSchema`: every `DynamicCharacterConfig` key optional (the shape
    `satisfies Record<keyof DynamicCharacterConfig, …>`, so a new key fails the compile), the
    ranges the state window's hints' (`_dbg__CharacterConfigHints.ts`), `maxWalkableAngle` 0..π/2.
    No deprecated `inTheAirDiminisher`.
  - A kind spec is `z.union([z.discriminatedUnion('kind', engine kinds), app kind])`: the app
    branch's `kind` has the JSON Schema's `not: { enum: engine kinds }` (`.meta`) and a fatal
    root `invalid_value` for an engine kind, so an engine kind's error is its own branch's, at its
    path (`controller.params.config: Unrecognized key: "heigth"`). An app kind's `params` is
    `record<string, unknown>`.
  - The player brains' params: `bindings` (per action, each binding checked against its action's
    type, as an input map's) or `'default'`, or `inputMap`; exactly one of them (the refinement).
    `runMode`, `crouchMode`, `turnToMoveDirection`; the directional ones `turnToLastMoveDirection`
    and `releaseGraceMs`; `CAMERA_RELATIVE`'s `cameraEntityId` is a **string** (the camera's app
    id, Phase 3 resolves it). No `sceneId` (strict: Phase 3 fills it in).
  - A save entry (`__saveData`): `name`, `controller`, `brain`, `visual`, `worldBounds`, each
    optional, and `__meta`. The merge rule (a spec's `params` key by key) is Phase 3's.
  - `worldBounds` reuses physics' `EntityWorldBoundsDataSchema` (exported from
    `PhysicsSchema.ts` for it, on `aekasha/schemas`; a physics object's `worldBounds` is it too).
- **The default bindings:** two constants, the brains' actions differing:
  `DEFAULT_TANK_BRAIN_BINDINGS` (the `tankPlayer` input map's set) and
  `DEFAULT_DIRECTIONAL_BRAIN_BINDINGS` (W A S D, the left stick; Space / South, Shift / the left
  stick's press, Control / East), on `aekasha/character`. The brain resolves `bindings: 'default'`
  itself (`PlayerBrainInput`'s `bindings` takes it), so code can use it too.
- **The engine kinds' params schemas** are static in `CharacterSchema.ts` (the gather's); none is
  registered with `registerCharacter*ParamsSchema` yet: Phase 6's forms register them (debug only).
- **The gather** (`devTools/gather/characters.ts`): the type `character` (`GATHERED_SUFFIXES`,
  with `__saveData`), its id space `characters`, `Registries.characters`, the development data's
  `characters` section (each with its `__sourcePath`), the dev index's `character` rows (`name` the
  JSON's), `.schemas/character.schema.json`. Pass 1 reads them after the meshes, the imports and
  the input maps, and fails on a `{ mesh }` visual no mesh or imported asset has and on an
  `inputMap` no input map JSON has (the asset's and each scene's latest save entry's). Body plans,
  visual factories and app kinds are runtime registries: the spawn checks them.
- **`expandUnionIssues`** (`gatheredJson.ts`) got two generic rules: a discriminated union's
  unknown discriminator counts as a type mismatch wherever its path is, and branches failing the
  same way (same paths and messages) are one.
- **Tests:** `CharacterSchema.test.ts` (the config's keys against the controller's defaults, the
  default bindings through the brain schemas, the messages, an app kind, a save entry),
  `PlayerBrains.test.ts` ("default" bindings), `gatheredJson.test.ts` (the expander's rules),
  `devTools/gather/characters.test.ts` (an asset per brain kind, an app kind's params passed
  through, the dev index and production, a refused config key, unknown refs, a duplicate id,
  `validateGatheredJson`).

### Phase 3: A scene's `characters` — done

1. The schema part and the spawn (D3).
2. Tests: created inside the settle (stepping released after the bodies exist), the camera app id
   resolved, a missing one logged.

As built:

- **The scene entry** (`CharacterSchema.ts`, `characterSchemaPart`, feature `character`, last in
  the gather's `ENGINE_SCHEMA_PARTS`): `{ id, name?, character: id | inline, position?, rotation?,
  brain? }`, `position` / `rotation` whole `Vector3`s (as `physicsBodies`), each `id` once. The
  inline character is the asset without `$schema`, `__saveData`, `__sourcePath`. The entry's
  `brain` replaces the asset's whole; `null` is none. `SceneData.characters` is the gather's
  output, `SceneCharacterDef`.
- **The save entry's merge** (`applyCharacterSaveEntry`, on `aekasha/schemas`): `name`, `visual`,
  `worldBounds` replace; a controller of the same kind merges `params` key by key and an object
  param (`config`) key by key; a brain of the same kind merges `params`, a player brain's `bindings`
  or `inputMap` replacing both; another kind replaces whole. The gather validates the merged asset
  again (as a mesh's).
- **The gather** (`devTools/gather/sceneCharacters.ts`, before the geometries; `resolveMeshAsset`
  split out of `sceneAssets.ts`' `resolveMeshes` for it): each entry written as a
  `SceneCharacterDef` (`character` the asset's id, none inline). A `{ mesh }` visual naming a mesh
  JSON is written with `__mesh` (the mesh as the scene's meshes are) and its geometry and material
  appended to the scene's lists; one with `physics`, `merge` or a `material` fails. One naming an
  imported asset is `{ mesh, material?, __imported: true }`, the import appended to
  `importedAssets` and the material to `materials`. The texture closure reads a visual mesh's
  inline material.
- **`{ mesh, material? }`:** the visual schema got `material` (an imported asset's pieces'; pass 1
  checks its id). Phase 6's form offers it for an import only.
- **Imports in one group** (decided in review): `spawnImportedAsset`'s `group: true`
  (`SpawnImportedParams`, public) spawns the pieces under one group entity at `transform` (its app
  id the pieces' prefix: `entityOpts.appId` or the import id; a taken one generated, as the
  pieces'), each piece's transform relative to it; the nodes' physics, GPU instances and merges
  are left out (warned; a `keepMesh` node's mesh and an instanced node's geometry once are in
  it), collider-only nodes skipped as always. `SpawnImportedResult.groupEntityId`.
- **The spawn** (`CharacterSceneSpawn.ts`, a lazy chunk `character()`'s `assetsLoaded` loads for a
  scene with `characters`; the hooks in `CharacterFeature.ts`' `characterSceneHooks`):
  - `assetsLoaded` (`prepareSceneCharactersAsync`): preloads each controller kind, then per entry
    in order: an unknown kind, or params a registered params schema refuses, is logged and
    skipped; the visual is made (a factory with `{ characterId, sceneId, height, radius }`, the
    size from `controller.params.config`, else `DEFAULT_CONFIG`, now exported `@internal`; a mesh
    through `createSceneObject3Ds` with the character's id as its app id, not persistent; an
    import grouped, the character's id its app id) and tagged `SCENE_JSON` (named the entry's
    name, else its id, when unnamed). The visuals exist while the scene code runs.
  - `objectsCreated` (`spawnSceneCharacters`): per prepared character, a visual whose entity is
    gone is logged; the brain resolved (`CAMERA_RELATIVE`'s `cameraEntityId` app id looked up, a
    missing one logged and the brain left out; a `bindings` player brain gets the scene's
    `sceneId`); `createCharacterOfKind` with the pose and `worldBounds`, its promise to
    `addPhysicsSettleWait`, a rejection logged. Prepared characters of another scene are dropped;
    `loadSettled` clears them.
  - `registerDynamicCharacterKind` moved to `DynamicCharacterKind.ts` (a feature file exports its
    factory alone), so the tests register the real kind.
- **Tests:** `CharacterSchema.test.ts` (the merge, the scene entry), `devTools/gather/characters.test.ts`
  (listed, saved, inline, mesh and import visuals, the refusals, the manifest),
  `engineSchemas.test.ts` (the field), `SpawnImported.test.ts` (the group),
  `CharacterSceneSpawn.test.ts` (real Rapier on `MAIN_THREAD`, the real `DYNAMIC_CHARACTER`: the
  controllers set at the release, the pose, the config, the world bounds hand-off, a mesh visual,
  the `sceneId`, the camera, an import's spawn params, the skips; and a kind whose controller lands
  a macrotask after its body, which fails without the settle wait).

### Phase 4: The app's visual factory — done

1. `beakedCapsule` registered by the app. An app character asset `beakedRunner`.

As built:

- **The factory:** `createBeakedCapsuleVisualAsync` (`src/app/shared/characterVisual.ts`, a
  `CharacterVisualFactory`): `createCharacterVisualAsync` keyed by the character's id (its app ids
  `characterVisual-<id>`, `meshDynamicChar-<id>`), at the context's height and radius. Its one
  param `beakColor` (default `#333`); a non-string throws, which the spawn logs. No params schema:
  D2's registries have none for a visual factory (Phase 6's form decides).
- **The registration:** `AppECSPlugins.ts`' install registers `beakedCapsule` as a wrapper that
  `import()`s the visual's module on its first call, so the main chunk doesn't grow (the scenes
  that import it statically are lazy chunks too). The wrapper is inside the ECS example's
  `ecs-register-plugin` region, so the Hub's ECS page shows it.
- **The asset:** `src/app/characters/beakedRunner.character.json` (D1's example: `WORLD_FIXED`
  with `bindings: "default"`, `beakedCapsule` with `#333`, `worldBounds: DELETE`), no scene
  names it yet. `characters` joined `APP_ASSET_FOLDERS` (`layoutRules.ts`, the folder D4's Create
  form writes into) and the root `CLAUDE.md`'s shared asset folders.

### Phase 5: The verification: the character course — done

1. The course's stations as `character.json` assets and the scene's `characters`. The course's
   code keeps its player and its stations' scripts (their brains' params).
2. Its recorded inputs replay step for step on `MAIN_THREAD`, the same as before (the course's own
   check). `yarn verify:scenes` for `characterCourse` unchanged.

As built (decided in review: the scripts and the player in the JSON, against step 1's "the
course's code keeps its player and its stations' scripts"):

- **The scripts are data:** each station's `COURSE_SCRIPT` script is its scene entry's `brain`
  (an app kind's params, through the gather and the spawn unchecked). `CourseScriptEntry.repeat`
  (fires the entry that many times, each waiting its own `afterMs` / `atZ`; spelled out at the
  brain's creation, so the steps count as before) replaces `jumpRepeatedly`.
- **The player is data too:** JSON characters are made in `objectsCreated`, after the scene code's
  bodies, so a player left in code would be made before the stations' characters and move every
  path hash (the body order). It's the last `characters` entry, so the order stays the ground, the
  stations, their characters, the player. The scene code puts the follow camera on its visual
  (`characterVisual-coursePlayer`, made in `assetsLoaded`) and the sun's shadow fit on its entity
  at enter.
- **The assets** (in the scene's folder, only it uses them): `courseStation` (the stations' size,
  `beakedCapsule` `#b04020`, no brain: each entry gives its script) and `coursePlayer`
  (`WORLD_FIXED` on the `coursePlayer` input map, `crouchMode: HOLD`, `#333`). `CoyoteGap` and
  `CrouchSlide`, whose config differs (`jumpGraceTime`, `turnToMoveDirection`), are inline
  characters: an entry can't override an asset's config. `courseStations.ts` keeps each station's
  `id` and `build` only.
- **The check:** `yarn verify:scenes --only characterCourse` keeps the probe hash (`dfb98f17`), the
  character paths (`dda56333`, each character's too) and the snapshot. The system order differs
  only in the visuals' crouch systems' ids (`characterVisualCrouch:<entityId>`): the visuals'
  entities are made in `assetsLoaded` now, before the ground's and the stations', so their ids
  are lower; same systems, same order. The course's baseline was recorded again for it (local,
  `.cache/verify/scenes/`).

### Phase 6: The debugger — done

1. The Create form and "Add to scene" (D4), its example in the forms' test.
2. The source row and the "Character config" save source.

As built (step 1):

- **The form** (`features/character/debug/_dbg__CharacterCreateForm.ts`, `createCharacterCreateForm(sources)`,
  pure: the registries come as functions, as the terrain block form's generators; registered by
  `_createCharactersDebuggerGUI` with the tab's id, `PHYSICS`, `personArmsUp`): name; the
  controller kind (`allowCustom`); for `DYNAMIC_CHARACTER` the body plan and seven config keys
  (`height`, `radius` always written, the others only off `DEFAULT_CONFIG`, which the registration
  passes in; `maxWalkableAngle` in degrees, radians in the JSON); another kind's params as a JSON
  object's text. The brain: None or a kind (default `WORLD_FIXED`); a player brain's input
  (`bindings: "default"` or an `inputMap` picker), run and crouch modes, `turnToMoveDirection`
  (the brain's default, on, off), `CAMERA_RELATIVE`'s camera (a `camera` picker, empty: the main
  one); another kind's params as JSON text. A JSON params text is checked by the kind's registered
  params schema when it has one (`getCharacter*ParamsSchema`).
- **Not from a schema:** D4's "with its params from its schema" is hand-written fields for the
  engine's three player brains and JSON text for any other kind: a form generated from zod would
  make `bindings` JSON text and `inputMap` a plain string. So the engine kinds' schemas aren't
  registered with `registerCharacter*ParamsSchema` (Phase 2's note): the gather checks them, and the
  form doesn't need them.
- **The visual:** a variant, a factory (`allowCustom`, required, no default: the factories are the
  app's) with its params as JSON text, or a mesh or import with a material (a mesh JSON with one is
  `toFiles`' error). **World bounds:** the scene's action, delete or disable.
- **The folder:** the scene's by default (an asset one scene uses), `src/app/characters/` suggested.
- **"Add to scene" for an entry** (the Create dialog, `debug/`): `CreateFileFormDef.sceneEntry(values,
  ctx)` → `CreateSceneEntry` `{ list, entry }` (public on `aekasha/debug`), in place of
  `sceneList`: the dialog offers the checkbox for it ("Appends an entry naming it to …"), refuses an
  entry id its list has ("“x” is taken in the scene’s characters: another id, or no Add to scene",
  in "Will create" and on a submit), lists it as "(an entry in characters)" and appends it with
  `addSceneEntry` after the id lists; `getSceneAdditions` gives such a form its `sceneRefs` alone.
  The character's entry is `{ id, character, position }`, its id the asset's.
- **The debug camera's target:** `CreateContext.viewTarget` (optional), read at the dialog's open
  from `CameraDebugStorage.ts`' new `readDebugCameraTarget(sceneId)` (the saved orbit target: where
  it last looked, also while it's off; null without one, the origin then). The entry stands on it:
  `y` + half the height + 0.2 m, to a centimetre.
- **Tests:** `createForms.test.ts` (five examples: the default bindings, a tank on an input map with
  tuned config, a camera-relative one with an imported visual, an app brain's params, no brain;
  `checkFileForm` also runs a `sceneEntry`'s entry through the scene schema),
  `_dbg__CreateDialog.test.ts` (the entry at the target, its id taken), `_dbg__CreateFiles.test.ts`
  (`getSceneAdditions`), `engineImports.test.ts`' list.

As built (step 2):

- **The save source** (`features/character/debug/_dbg__CharacterSave.ts`, id `characterConfig`,
  "Character config", registered with the tab): each scene's and character's overrides in
  `AEK_debugCharConfig` (`getAllSavedCharacterConfigs`, new in `_dbg__CharacterConfigOverrides.ts`,
  by config key, a renamed key mapped) are one `SCENE` change. Its file is the character asset's
  (`findCharacterConfigFile`: the development data's scene entry names it by `character`, the
  `characters` section has its `__sourcePath`); the build is the scene's latest save entry with the
  config in its controller (the latest's when of the resolved kind, else a new one of that kind),
  pruned against the file with the controller's `kind` put back (an entry's controller needs it).
  Phase 3's merge reads it key by key. `onSaved` clears the keys it saved
  (`clearSavedCharacterConfigKeys`), keeping any other.
- **Not saveable**, with the reason in the save menu: a character the scene JSON doesn't have
  ("made in code: Copy changes"), a controller other than `DYNAMIC_CHARACTER`, a scene not in the
  data, an asset without a file, an asset two or more of the scene's characters name (its save
  entry is the asset's in the scene, so it would tune them all: the course's `courseStation`),
  and an **inline** character ("give it a *.character.json"): its
  config would be a whole-file write of the scene JSON, which the save can't fold with another
  change's save entry for the same file (`foldWrite`), and a scene save entry replaces its
  `characters` whole. Decided in review: they stay unsaveable (moving one into its own
  `*.character.json` makes it saveable).
- **The source rows** (the edit window's last rows, read on every refresh): Origin, File (the
  asset's file, or an inline character's scene entry) and Scene entry (the scene JSON at
  `"id": "<id>"`, when the asset has a file of its own); `findCharacterSources`.
- **Tests:** `_dbg__CharacterSave.test.ts` (the list and its reasons, the entry over the latest,
  nothing to write, another kind's controller replaced, the clear, the links),
  `_dbg__CharacterConfigOverrides.test.ts` (the read and the clear).

### Phase 7: Hub and docs — done

1. The Hub's character page: characters in JSON, the registries, determinism. The debugger page:
   the Create form and saving the config.
2. `src/_engine/features/character/CLAUDE.md` (the spawn, `DynamicCharacterKind.ts`, the Create
   form), `src/_engine/debug/CLAUDE.md`'s Create forms (`sceneEntry`, `viewTarget`, the character
   form among the feature forms),
   `devTools/gather/CLAUDE.md` (the type, `sceneCharacters.ts`), `spawnImportedAsset`'s `group` on
   the Hub's import page and `src/_engine/kernel/scene/CLAUDE.md`'s load steps, the root
   `CLAUDE.md`'s data pipeline paragraph (a new type), `readme.md` (a new asset JSON type).
   `yarn hub:build`.

As built:

- **The Hub:** the characters page's "Characters in JSON" (the asset, a scene's `characters`,
  "Made in the load", "Your kinds in JSON") and the sections it touches (`createCharacterOfKind`'s
  pose and world bounds, debugging, determinism, Key APIs); the debug suite's Character form,
  saving a character's config, `sceneEntry` and `ctx.viewTarget` for a form of one's own; the
  scenes and assets page's `*.character.json` row and `characters` in the feature manifest.
  `spawnImportedAsset`'s `group` went on the physics page's imported models (no Hub page lists the
  spawn's options as a whole).
- **The notes:** `features/character/CLAUDE.md`'s new `## Characters in JSON` (covered by the
  characters page's `aek:covers`) and its Create form, source rows and save source in Character
  debugging; `debug/CLAUDE.md` (the save source, `sceneEntry`, `viewTarget`, the dialog, the
  character form); `devTools/gather/CLAUDE.md` (`characters.ts`, `sceneCharacters.ts`, the scene
  pass's order); `kernel/scene/CLAUDE.md`'s load steps; `features/physics/CLAUDE.md`
  (`addPhysicsSettleWait`, the import's `group`, `EntityWorldBoundsDataSchema`); the root's data
  pipeline paragraph and map line; `readme.md`'s characters and state window lines.

### Phase 8: Versions and done

`package.json` (an engine minor, an app minor), `CHANGELOG.md` (Engine, App, Project), and
`yarn checkVersions --against main`. Mark the plan done.

## Verification

- `yarn test`: the schema, the registries, the spawn's timing, the save source.
- `yarn verify:scenes`: `characterCourse` and `thirdPersonGymScene` unchanged.
- `yarn verify:baselines`, `yarn sbp`: the character feature's first download within its budget
  (the spawn an `import()` from `assetsLoaded` for a scene with `characters`).
- By hand: a character created from the tab, added to a scene, its config edited and saved.

## Open questions

- Should a character asset name its animations (p422's state graph) when that lands? Leave a
  `visual.params` slot for it now, and decide in p422.
