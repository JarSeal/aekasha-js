Status: implemented (Phases 1-9)
Category: Physics, Assets
Epic: p840_create-and-save-item-or-entity.md
Blocks: _DONE_p846_character-assets-in-json.md (the data collider and world bounds shapes, the spawn pattern)
Related: `src/_engine/features/physics/CLAUDE.md` (deterministic loads, imported physics, simulation tiers, world bounds), `src/_engine/kernel/scene/CLAUDE.md` (the load's steps), `src/_engine/features/streaming/CLAUDE.md` (Bodies: the creation scope), `readme.md` (Roadmap: "Physics objects in the scene JSON schema and multibody joints")

# Physics Objects in the Scene JSON

## Goal

Physics bodies declared as data, so a scene's JSON (and the debugger's Create dialogs) can make
them:

- **A mesh's `physics`.** A `*.mesh.json`'s props, or a scene's inline mesh, carry a body and
  colliders. A collider's sizes may come from the mesh's geometry. Code-made meshes may pass
  `physics` to `createMeshEntity` too.
- **A scene's `physicsBodies`.** Bodies without a mesh: invisible walls, sensors, triggers.
- **A scene's `joints`.** Impulse and multibody joints between bodies named by app id.
- **Collision and solver groups** in a collider's data and in `createPhysicsEntity`'s params.
- **The Physics API tab's Create menu** for all three, and the source row with its file link in the
  physics entity window.

This is the readme's roadmap item "Physics objects in the scene JSON schema and multibody joints".

## Notices and risks

- **Determinism is the hard constraint.** A scene load holds physics until every
  `createPhysicsEntity` call of the load has resolved. Physics' `entered` hook then settles the
  pending set and releases stepping.
  - The settle only waits for creates already in the pending set. So a JSON body must be created
    synchronously before physics' `entered` runs, which is installed first and runs first.
  - A mesh's body is created inside `createMeshEntity`, which `createSceneObject3Ds` calls
    synchronously.
  - A headless body is created in `objectsCreated`, synchronously.
  - Joints need their bodies' runtime ids, so they're created inside physics' own `entered`,
    between its settle and its release (D4).
  - A test and the determinism probe check each of these (Phase 6).
- **Not every collider is data.**
  - `TRIMESH` and `CONVEXHULL` take typed arrays, so in JSON they come from the mesh's geometry
    (`fromGeometry`).
  - `HEIGHTFIELD` stays code (terrain blocks make their own).
  - Event callbacks (`collisionEventFn`, `contactForceEventFn`) and `worldBounds.onExit` stay code.
    The data form of world bounds is an action (`DELETE`, `DISABLE`) only.
- **Imported models already have a data format:** glTF custom props (`isPhysObj`, `colliderType`, …,
  `kernel/assets/import/CustomProps.ts`). This plan doesn't add a second one for imported nodes.
  Overriding an imported node's body from JSON (`SpawnImportedParams.physicsParams` is code only) is
  a follow-up.
- **Streamed scenes.** A streaming scene's JSON content is cut into cells and created in each
  cell's creation scope (`runInPhysicsCreationScope`), which gives a `DYNAMIC` body its cell's tier.
  A mesh's `physics` follows the same path, since its body is created inside `createMeshEntity`,
  within the unit's load. Phase 2 checks it in `streamingPhysics`. Joints across cells are refused:
  a scene with `streaming` refuses `joints` in its schema's refine for now.
- **The kernel can't import physics code.** The mesh's `physics` is a feature field, so the kernel
  calls a handler `physics()` sets, as `merge` does (`setMeshMergeHandler`). The mesh props' type is
  declared in the kernel with `import type` from the feature (p612 D2).

## Grounding (2026-12-03)

- **`createPhysicsEntity(props, opts?)`** (`features/physics/PhysicsEntity.ts`) adds its call to
  `pendingPhysicsEntityCreates`, which `settlePendingPhysicsEntities` drains.
  - **`props`:** `{ colliders, body?, target? }`. With `target` a mesh entity's id, a body with no
    `translation` starts at the entity's `TRANSFORM`. A collider with no sizes takes them from the
    mesh's `createGeometry` params (`deriveColliderDimensionsFromMesh`, `ColliderDimensions.ts`:
    BOX, BALL, CAPSULE, CONE, CYLINDER).
  - **`opts`** (code only today): `tierPolicy`, `initialTier`, `worldBounds` (its `onExit` a
    callback).
- **`RigidBodyParams`** (`types/PhysicsBodyTypes.ts`) is all data:
  - `rigidType` (`FIXED`, `DYNAMIC`, `POS_BASED`, `VELO_BASED`);
  - the pose and velocities;
  - forces and impulses;
  - `additionalMass`, the locks, damping, `dominance`;
  - CCD;
  - `userData`.
- **`ColliderParams`** (`types/PhysicsColliderTypes.ts`):
  - **The shapes:** `CUBOID|BOX`, `BALL|SPHERE`, `CAPSULE`, `CONE`, `CYLINDER`, `TRIANGLE`,
    `TRIMESH` and `CONVEXHULL` (typed arrays), `HEIGHTFIELD`.
  - **Data:** `density`, `friction`, `restitution` and their combine rules, `isSensor`, the active
    events, `translation` / `rotation`, `userData`.
  - **Code:** the event callbacks.
  - **Collision groups:** not in the params. They exist only as `ColliderAPI.setCollisionGroups` /
    `setSolverGroups`.
- **Joints:**
  - `createJoint(params)` (`PhysicsJoints.ts`): `FIXED`, `REVOLUTE`, `PRISMATIC`, `SPHERICAL`,
    `ROPE`, `SPRING`, `GENERIC`, all data but `body1Id` / `body2Id` (runtime ids).
  - `createMultibodyJoint` (`PhysicsMultibodyJoints.ts`): `FIXED`, `REVOLUTE`, `PRISMATIC`,
    `SPHERICAL`.
- **Feature schema parts:**
  - `physicsSchemaPart` (`features/physics/PhysicsSchema.ts`) adds `scene.worldBounds` today.
  - A `FeatureSchemaPart` is `{ feature; scene?; mesh?; material? }`. `mergeFeatureSchemaShapes`
    throws on a field two parts give. `ENGINE_SCHEMA_PARTS` (`devTools/gather/engineSchemas.ts`) must
    list it.
  - A feature's scene fields are also typed by hand on `SceneData` (`kernel/scene/Scene.ts`).
- **Mesh fields:** `createMeshAssetSchema` merges each part's `mesh` fields into `props` (`lod`,
  `merge`). `createMeshEntity` (`kernel/mesh/Mesh.ts`) forwards `merge` to the handler `merging()`
  sets (`setMeshMergeHandler`) and warns once without one.
- **Scene loads:** `createSceneObject3Ds` (`kernel/scene/SceneDataLoader.ts`) creates the JSON's
  lights, then meshes, synchronously, after the scene code and before `objectsCreated`. Streaming
  cells are built through it too. Texts and decals spawn in `objectsCreated` (`TextSceneSpawn.ts`,
  `DecalSceneLoad.ts`), tagging `DEBUG_DATA.source = 'SCENE_JSON'`.
- **Physics' hooks** (`PhysicsFeature.ts`):
  - `loadStart`: hold stepping;
  - `exit`: delete all;
  - `beforeAssets`: reset the world, apply the world bounds;
  - `entered`: settle, release;
  - `loadSettled`: release.
- **The Physics API tab** (`debug/_dbg__PhysicsAPI.ts`) and the entity window
  (`_dbg__PhysicsEntityWindow.ts`) have no create tool and no source row.

## Decisions

- **D1, the data shapes.** In `features/physics/PhysicsSchema.ts`, zod `strictObject`s with
  `.describe()` text, and their inferred types exported from `aekasha/physics`:

  - **`PhysicsBodyData`:** `RigidBodyParams`' data fields (all optional; no forces or impulses,
    which are actions, not state).
  - **`PhysicsColliderData`:**
    - **The shape:** the shapes above but `TRIANGLE` and `HEIGHTFIELD`, with every size optional;
      `TRIMESH` and `CONVEXHULL` take `fromGeometry: true` instead of arrays.
    - **The material fields, `isSensor` and the events' flags.**
    - **The groups:** `collisionGroups` and `solverGroups`, each `{ memberships: number[]; filter:
number[] }` (the group numbers 0-15, packed into Rapier's 32 bits at the spawn) or a raw
      number.
  - **`PhysicsObjectData`:**
    `{ body?: PhysicsBodyData; colliders: PhysicsColliderData[]; tier?: { initial?: 'FULL' | 'STATIC' | 'DISABLED'; policy?: boolean }; worldBounds?: { action: 'DELETE' | 'DISABLE' } }`.

  `toPhysicsEntityProps(data, target)` turns data into `createPhysicsEntity`'s props and options,
  and is shared by the mesh's and the scene's spawns.

- **D2, a mesh's `physics`.** `physicsSchemaPart.mesh: { physics: PhysicsObjectData.optional() }`,
  so a mesh JSON's `props.physics` and an inline scene mesh's. `MeshProps.physics` is declared in
  `kernel/mesh/Mesh.ts` with `import type`.
  - **The seam:** `createMeshEntity` calls the handler `physics()` sets (`setMeshPhysicsHandler`,
    `@internal`) after the mesh's entity exists, with the entity as `target`. Without `physics()`
    it warns once and creates no body.
  - **The sizes:** a collider's missing sizes come from the mesh's primitive geometry
    (`deriveColliderDimensionsFromMesh`). For any other geometry, they come from its local bounding
    box: a new `deriveColliderDimensionsFromBounds`, BOX the box, BALL the bounding sphere, CAPSULE
    and CYLINDER around y.
  - **`fromGeometry`** builds the arrays from the geometry's position attribute and index (the
    existing `deriveColliderFromGeometry`).
  - **The id:** the body's entity is the mesh's, so the mesh's `appId` names it for joints.
- **D3, a scene's `physicsBodies`.**
  `physicsSchemaPart.scene.physicsBodies: { id: string; name?; position?; rotation?; ...PhysicsObjectData }[]`.
  - **The spawn:** physics' `objectsCreated` hook creates each synchronously, as a headless entity
    with the app id `id`, its `DEBUG_DATA.source` `'SCENE_JSON'`.
  - **The schema check:** an id two entries share is a schema error, in the scene's refine.
- **D4, a scene's `joints`.**
  `physicsSchemaPart.scene.joints: { id?: string; kind: 'IMPULSE' | 'MULTIBODY'; body1: string; body2: string; …the joint type's data }[]`,
  with `body1` and `body2` as app ids (a mesh's or a `physicsBodies` entry's).
  - **The spawn:** physics' own `entered` becomes settle, then create the scene's joints, then
    settle the joints, then release. A missing app id or a body without physics is logged and
    skipped.
  - **The schema check:** `MULTIBODY` refuses the types it doesn't have.
  - **Streaming:** a streaming scene refuses `joints` (Notices).
- **D5, collision and solver groups in code.** `ColliderParams` gains `collisionGroups` and
  `solverGroups` (a number), applied in the collider's creation on both worker targets (the
  collider desc's `setCollisionGroups` / `setSolverGroups`). `packInteractionGroups(memberships,
filter)` on `aekasha/physics` is the helper D1's arrays use.
- **D6, the debugger.**
  - **The entity window:** p841's `getValueSourceItems` row with the file link, the JSON being the
    mesh's file, or the scene's at the body's id.
  - **The tab's Create menu** (p842's registry, group Physics, the tab `physicsApiControls`):
    - **"Physics mesh object…":** p843's mesh form with a Physics section: the body type, one
      collider (its shape defaulting from the geometry), friction, restitution, density, sensor.
      It writes a mesh JSON, and "Add to scene".
    - **"Physics body (no mesh)…":** a scene entry, written into the current scene's
      `physicsBodies` (a scene JSON write, as p844's Add to scene). Fields: id, position, body,
      one collider with its sizes required.
    - **"Joint…":** a scene entry in `joints`. Two app id pickers over the current scene's
      physics entities (the live registry), the kind, the type and its fields.
  - **Saving back:** saving a body's live pose to its JSON (a save source) is a follow-up (epic).

## Phases

Each phase is non-breaking and can be committed on its own.

### Phase 1: The data shapes — done

1. D1's schemas and types, `toPhysicsEntityProps`, `packInteractionGroups`. `SceneData` and
   `MeshProps` fields, `ENGINE_SCHEMA_PARTS`. Nothing spawns yet: a JSON using them validates.
2. Unit tests: the schemas (each shape, the refused ones), `toPhysicsEntityProps`, the packing.

As built:

- **The schemas** (`PhysicsSchema.ts`, on `aekasha/schemas`): `PhysicsBodyDataSchema`,
  `PhysicsColliderDataSchema`, `PhysicsObjectDataSchema`, `ScenePhysicsBodySchema`,
  `SceneJointSchema`; `physicsSchemaPart` gained `scene.physicsBodies`, `scene.joints` and
  `mesh.physics` (it was already in `ENGINE_SCHEMA_PARTS`). The types `PhysicsBodyData`,
  `PhysicsColliderData`, `PhysicsObjectData`, `ScenePhysicsBodyDef`, `SceneJointDef` are on
  `aekasha/physics`; `SceneData.physicsBodies` / `joints` and `MeshProps.physics` use them.
- **The body has no pose.** `PhysicsBodyData` leaves out `translation` / `rotation` (and the forces
  and impulses): a mesh's body starts at the mesh, a scene entry's at its `position` and `rotation`
  (Euler, XYZ as a mesh's) or `quaternion` (wins). `rigidType` is required in `body`.
- **No `body` is a `FIXED` body**, not colliders alone: those would sit at the world origin, not at
  the mesh or the entry.
- **The refines:** `tier` and `worldBounds` on a body that isn't `DYNAMIC` fail (the runtime would
  ignore them). A `physicsBodies` entry's colliders give their sizes (per shape) and can't be
  `fromGeometry`; an id twice fails on the array (the scene schema has no scene-level refine).
  Sizes are positive where given.
- **Joints' data, beyond `JointParams`:** `anchor1` / `anchor2` default to the bodies' origins,
  `FIXED`'s `frame1` / `frame2` to none; `contactsEnabled`; `axesMask` as axis names
  (`['LinX', 'AngY']`) or `JointAxesMask`'s bits; an `IMPULSE` `REVOLUTE` / `PRISMATIC` joint's
  `limits: { min, max }` and `motor: { model?, targetPos?, targetVel?, stiffness?, damping? }`
  (Phase 4 applies them after the create: `setLimits`, `configureMotorModel`, `configureMotor`).
  `body1` equal to `body2`, and a `MULTIBODY` joint's other types, `limits` or `motor` fail.
- **`toPhysicsEntityProps(data, target: number | null)`** (`PhysicsObjectData.ts`, `@internal`)
  returns `{ props, opts }`: a scene entry (`'id' in data`) gets its pose as the body's, `appId` its
  id and `debugData.name` its name (else the id); a `fromGeometry` collider comes back without the
  flag and without arrays, for Phase 2's spawn to fill. It copies every nested object (the scene's
  data is reused on every visit).
- **The groups moved to Phase 5 whole** (the schema fields, `ColliderParams`, the backend,
  `packInteractionGroups`), so no phase accepts a field it ignores.
- **The streaming refusal of `joints` moved to Phase 4:** the scene schema has no cross-field
  refine (a part's fields are separate, and tools read the scene schema's `.shape`).
- Not done here: `MeshEntityProps` (`addMeshEntity`'s) still has `physics`, for Phase 2 to omit with
  the spawn; a scene save entry replaces `physicsBodies` / `joints` whole (`applySceneSaveEntry`
  merges `texts` and `decals` by id), for Phase 3 / 7 to decide.

### Phase 2: A mesh's `physics` — done

1. The handler seam and the spawn (D2), the bounding-box sizes, `fromGeometry`.
2. Tests: the body created in the same tick as the mesh (in the pending set before
   `objectsCreated`), the sizes per geometry, no `physics()` warning once.
3. `streamingPhysics` checked with a mesh `physics` in its cells (the cell's tier given).

As built:

- **The seam:** `Mesh.ts`' `MeshPhysicsHandler` / `setMeshPhysicsHandler` (`@internal`, as the merge
  handler); `createMeshEntity` calls it right after `addMeshEntity`, before the `merge` queue, and
  warns once without it. `physics()`' install sets `MeshPhysics.ts`' `spawnMeshPhysics`.
  `MeshEntityProps` and `InstancedMeshEntityProps` omit `physics` (an instanced mesh takes none).
- **The sizes:** the plan's new `deriveColliderDimensionsFromBounds` already existed as the
  importer's `getColliderBounds` (`import/ColliderBounds.ts`, the bounds × scale), so
  `completeMeshCollider` uses it for any geometry (`deriveColliderDimensionsFromMesh` ignores
  scale). A size the data gives is kept, unscaled. New: a primitive without a `translation` is
  moved to the bounds' centre (`getColliderBoundsCentre`), so a geometry whose origin isn't its
  centre (a crate pivoted at its base) gets its collider where it's drawn; imported nodes don't do
  this yet. **Changed in Phase 6:** a primitive whose geometry is its own shape's (`createGeometry`
  props' `type`) takes its sizes from those params first, as D2 said: see Phase 6's As built.
- **`fromGeometry`:** a `TRIMESH`'s vertices and indices (a non-indexed geometry's in order), a
  `CONVEXHULL`'s vertices, from the positions × scale (`readScaledPositions`, moved to
  `ColliderBounds.ts` so the static path doesn't pull in the importer's heightfield code). A
  geometry without positions completes nothing: the backend refuses the shape and the failure is
  logged, never thrown out of `createMeshEntity` (a scene load).
- **Refused at the spawn:** a persistent mesh (`entityOpts.persistent`) gets no body and a warning:
  physics' `exit` deletes every physics entity, which would take the mesh with it. A failed create
  is logged with the mesh's app id.
- **Streaming:** checked by `MeshPhysics.test.ts` (a mesh made in a creation scope gets its tier),
  not by changing `streamingPhysics` (all code content, and the Verification wants it unchanged).
- **The tests** (`MeshPhysics.test.ts`, real Rapier on `MAIN_THREAD`): the body and colliders exist
  before `createMeshEntity` returns, at the mesh, sizes measured with scale; the scope's tier; no
  body is a fixed one; the tier and world bounds options; the persistent warning; the failure log;
  the no-`physics()` warning once. On `WORKER_THREAD` the create is in the pending set from the call
  on, by `createPhysicsEntity`'s own construction (not tested again).
- **The budgets** (`sbp.config.ts`): the spawn is in physics' first download (+1.4 KiB gzip), since
  it runs inside `createMeshEntity`: `_engine/features/physics` 29 → 31 KiB, `assets/index.js`
  430 → 432, the initial 435 → 436. So Phases 3 and 4 make their spawns lazy chunks, loaded in
  physics' scene hooks only for a scene with `physicsBodies` or `joints`.
- **Note for later:** an import's `meshProps` (code) is `Partial<MeshProps>`, so its `physics`
  reaches the seam too: a body on that node's mesh. A node that also has custom-prop physics would
  get two; the override of imported physics stays the follow-up (Notices).

### Phase 3: A scene's `physicsBodies` — done

1. The spawn in `objectsCreated` (D3), the duplicate id check.
2. Tests: synchronous creation, the source tag.

As built:

- **A lazy chunk:** `ScenePhysicsBodies.ts`' `spawnScenePhysicsBodies(sceneData)`. Physics'
  `assetsLoaded` hook (awaited, before the scene code) `import()`s it for a scene whose data has
  `physicsBodies`, and its `objectsCreated` hook (synchronous, not awaited) makes them from it: an
  `import()` in `objectsCreated` could resolve after `entered` had settled and released stepping.
  Phase 4's joints load the same way (`loadScenePhysicsObjectsAsync` in `PhysicsFeature.ts`).
- **The spawn:** `toPhysicsEntityProps(def, null)`, `createPhysicsEntity` in the default world, its
  failure logged naming the scene and the id. The entity is found right after the call by its app
  id (the create makes it before its first await), then tagged `DEBUG_DATA.source = 'SCENE_JSON'`
  in the debug env and prod test, as the loader tags its JSON entities; `debugData.name` is the
  entry's `name`, else its id.
- **The duplicate id check** is the schema's (Phase 1, within `physicsBodies`); the spawn also
  skips, logging, an id any entity of the world already has (a JSON mesh's `appId`): two entities
  with one app id would make a joint's `body1` / `body2` ambiguous.
- **A streaming scene's** `physicsBodies` aren't cut into cells (the gather cuts meshes and point
  and spot lights): they're made in the base at the load, with no cell's tier.
- **The tests** (`ScenePhysicsBodies.test.ts`, real Rapier on `MAIN_THREAD`, through
  `physicsSceneHooks`' `assetsLoaded` and `objectsCreated`): the bodies exist as the hook returns,
  at their pose, with their colliders, name and source; a dynamic body's tier; the taken id
  skipped with its log; nothing for a scene without them.

### Phase 4: Joints — done

1. `entered`'s joint step (D4), both kinds, the missing id log, the streaming refusal (a gather
   error in the streaming cut, `devTools/gather/streamingManifest.ts`, for a streaming scene with
   `joints`, and the runtime skipping them with an error), `limits` and `motor` applied after the
   create.
2. Tests: a chain of three bodies jointed at load, stepping released after the joints exist.

As built:

- **A lazy chunk:** `ScenePhysicsJoints.ts`' `createSceneJointsAsync(sceneData)`, `import()`ed by
  physics' `assetsLoaded` for a scene with `joints` (not for a streaming one). `entered` gets no
  scene data, so `objectsCreated` keeps the scene for it (`jointsScene` in `PhysicsFeature.ts`),
  and `loadSettled` drops it (a failed load's joints never reach the next load's `entered`).
  `entered` is: settle the bodies, make the joints, release.
- **The step:** each joint's bodies are found by app id in the default world
  (`getEntityIdByAppId`, then `getPhysicsEntityBody`); every create starts at once, in the JSON's
  order (so the worker gets them in that order), and as each resolves its `contactsEnabled`, and an
  impulse `REVOLUTE` / `PRISMATIC` joint's `limits` and `motor` (`configureMotorModel` when given,
  then `configureMotor` with the missing values 0), are set. Those are one-way commands, in order
  ahead of the first STEP, so `entered` doesn't flush again. A missing app id or an entity without
  a body is logged naming the scene, the kind, the joint (its `id`, else its index) and both
  reasons, and skipped; a refused create (a multibody's fixed child, a loop) is logged when it
  rejects. Stepping is released either way.
- **`toSceneJointParams`** (`@internal`, exported for its test): the anchors default to the
  bodies' origins, `FIXED`'s frames to unrotated, `GENERIC`'s axis names become `JointAxesMask`'s
  bits; every nested object is copied.
- **A joint's `id`** is in the logs only: there's no lookup of a scene joint by id (Phase 7's
  debugger, or later, if one needs it).
- **The streaming refusal:** the gather's cut logs an error for a streaming scene with `joints`
  (the joints stay in its output); at runtime physics' `objectsCreated` skips them with an error
  when the scene data has `streaming`. A scene made streaming by code (`setSceneStreamingSettings`)
  isn't seen there: physics doesn't import the streaming feature.
- **The tests:** `ScenePhysicsJoints.test.ts` (`MAIN_THREAD`, through the scene hooks: the chain
  made while stepping is held, via the joint-created listeners; the skips and their logs; the
  streaming skip; a failed load; `toSceneJointParams`), and a `WORKER_THREAD` test in
  `PhysicsWorkerRequests.test.ts` beside its in-process worker (the harness gained `holdTypes`,
  holding the replies to given request types): with the joints' replies held, `entered` stays
  pending and stepping held; after them, the joints exist, the limits and motor messages were
  sent, and stepping is released. `streamingManifest.test.ts` checks the gather error.

### Phase 5: Collision and solver groups — done

1. `ColliderParams`' groups on both worker targets (D5), the data's `collisionGroups` /
   `solverGroups` (D1; moved here from Phase 1), `packInteractionGroups` and
   `toPhysicsEntityProps` packing them.
2. Tests: a sensor filtered out by its groups, on `MAIN_THREAD` and `WORKER_THREAD`.

As built:

- **Code:** `ColliderParams.collisionGroups` / `solverGroups` (`InteractionGroupsAPI`, a number),
  set on the collider desc by the backend's `createCollider` (`RapierColliders.ts`), the one path
  of both targets: a number crosses the worker boundary as it is, so `toWireColliderParams` is
  unchanged. `0` is a value (in no group), so `!== undefined`. A reattached (`REMOVED`) body
  already kept its colliders' groups.
- **`packInteractionGroups(memberships, filter)`** (`InteractionGroups.ts`, on `aekasha/physics`
  with the `InteractionGroupsAPI` type): memberships in the high 16 bits, filter in the low 16,
  returned unsigned (`>>> 0`, as Rapier's getters read them); a `RangeError` for a group that isn't
  an integer 0-15; a group twice counts once, an empty list is no group.
- **Data:** `COLLIDER_FIELDS`' `collisionGroups` / `solverGroups`: `{ memberships, filter }` (both
  required, group numbers 0-15) or the packed number (an integer 0 to `0xffffffff`).
  `toPhysicsEntityProps` packs the object form and passes the number. `.schemas/` regenerated by
  the gather.
- **The tests:** `InteractionGroups.test.ts` (the packing, group 15, the refusals),
  `EngineRapier.test.ts` (the groups read back, 0 included; a ball solved against no group falls
  through the ground), the sensor in `PhysicsFacade.test.ts` (`MAIN_THREAD`) and
  `PhysicsWorkerRequests.test.ts` (`WORKER_THREAD`, the groups in `CREATE_PHYSICS_ENTITY`) seeing
  only the ball in its filter (`intersectionPair` after a step), `PhysicsSchema.test.ts` (both
  forms, the refusals), `PhysicsObjectData.test.ts` (the packing) and `ScenePhysicsBodies.test.ts`
  (a scene trigger's groups read back).
- **The first download:** `packInteractionGroups` is in physics' first download with
  `toPhysicsEntityProps` (the mesh spawn's); a few hundred bytes, `yarn sbp` not run in this phase
  (Phase 6's verification runs it).

### Phase 6: The verification scene and the probe — done

1. An app scene `physicsJson` with its objects declared in JSON, and a twin scene
   `physicsJsonCode` making the same objects in code.
2. `?physicsProbe=N` gives the same hash on every visit and in both worker targets, and
   `physicsJsonCode`'s hash equals `physicsJson`'s (the copies match). Both go into
   `yarn verify:scenes`' config with their baselines.

As built:

- **Two scenes, not two halves.** The probe hashes every dynamic body of the world with its app
  id, and two copies in one world can't hash alike: a copy moved sideways rounds differently, and
  both halves' bodies are created and solved interleaved. So the copies are two scenes with the
  same bodies at the same places, app ids and creation order. The side-by-side view is lost.
- **`physicsJson`** (`src/app/scenes/physicsJson/`): every body, collider and joint in its JSON and
  in `physicsJsonSpinningBox.mesh.json` (a mesh JSON's `props.physics`); its scene file is empty.
  - **From the gym:** the ground (a fixed box, friction 2), a ramp (a fixed box tilted as the
    stairs' ramp), a frictionless bouncy box dropped spinning, and boxes.
  - **From `physicsTest`:** a spinning ball dropped on a stack of three boxes, a sensor under them.
  - **New:**
    - a `TRIMESH` post and a `CONVEXHULL` cone tipped onto it (both `fromGeometry`);
    - a plank with packed `collisionGroups` (`196607`: group 1, every filter) and a box on it,
      beside a ghost box in group 3 filtering group 0 only, which falls through it;
    - a door on an `IMPULSE` `REVOLUTE` hinge with `limits` and a velocity `motor`, its post a
      `physicsBodies` entry drawn by a mesh without physics;
    - a rope of four links and a weight on `MULTIBODY` `SPHERICAL` joints from a fixed anchor,
      started level.
- **`physicsJsonCode`** (`src/app/scenes/physicsJsonCode/`): the same in code with the public API
  (`createMeshEntity`, `createPhysicsEntity` with `target`, `createJoint` with `setContactsEnabled`,
  `setLimits` and `configureMotor`, `createMultibodyJoint`, `packInteractionGroups`; a trimesh's and
  a hull's arrays read from the geometry), in physicsJson's load order: the meshes in the JSON's
  order, then the `physicsBodies`, then the `joints`. A change to either scene goes into the other.
- **Shared assets:** `src/app/cameras/physicsJsonCamera.camera.json`,
  `src/app/lights/physicsJsonSun.light.json` and `physicsJsonAmbient.light.json`; both scenes list
  the toolkit's `triplanarGrid` and `triplanarCheckerboard`, colours by `matOverrides`.
- **The probe found a difference, fixed in the engine.** A mesh's collider sized from its
  geometry's bounds isn't the one code makes on the same mesh: a `SphereGeometry(0.35)`'s bounding
  sphere (0.35000001489) rounds to the f32 above Rapier's `f32(0.35)`, where `createPhysicsEntity`
  with `target` takes `0.35` from the `createGeometry` params (the rope's weight; the 0.4 ball
  happened to round alike). So `completeMeshCollider` (`MeshPhysics.ts`) takes a primitive's
  missing sizes from its geometry's `createGeometry` params first when the geometry's type is the
  shape's (`BOX` / `CUBOID` a box, `BALL` / `SPHERE` a sphere, `CAPSULE`, `CONE`, `CYLINDER` their
  own), through `deriveColliderDimensionsFromGeometryParams` (`ColliderDimensions.ts`, split out
  of `deriveColliderDimensionsFromMesh`, which the code path still calls), × the mesh's scale as
  the bounds take it (a ball's radius the largest, a round shape's the larger across y). The
  bounds fill what the params leave to three's defaults, and size any other geometry. A collider
  sized from its own shape's geometry isn't moved to the bounds' centre (three's primitives are
  centred, but a cylinder of odd segments has its bounds a hair off the axis; code doesn't move
  it). The code path and every other scene are unchanged: only `physicsJson` declares a mesh's
  `physics`. Tested in `MeshPhysics.test.ts`.
- **The hashes:** at 240 steps, both scenes hash alike in `mainThread`, `workerSab` and
  `workerMsg` (the run's cross-target check), on every visit (the probe's `MATCH`).
- **The runner's `sameHashAs`** (`SceneVerifyConfig.sameHashAs: { run, reason }`,
  `scenes.config.ts`): `checkSameHashes` (`sceneSelect.ts`, tested in `sceneSelect.test.ts`)
  compares each hashed run of the scene with the named run's in the same configuration, this run's
  result first, else its baseline entry (Chromium's in a Firefox run), at the same probe steps. A
  different hash or other steps fails the run (and keeps it out of an `--update`'s recording);
  nothing to compare with is a warning. `scenes.ts` runs it after the loop, before the recording,
  and refuses at the start a `sameHashAs` naming a scene the data doesn't have.
  `physicsJsonCode: { probeSteps: 240, sameHashAs: { run: 'physicsJson', … } }`,
  `physicsJson: { probeSteps: 240 }`.
- **`streamingPhysics`** (the Verification's "unchanged"): its hash is unchanged (`3c92dffc`) in
  every target, and its `workerMsg`, `mainThread`, `prodTest` and `debugger` runs pass. Its
  `workerSab` snapshot fails against the baseline recorded on `1f1f1c1f`: 0.37 % of pixels
  changed (tolerance 0.2 %), every object's edge shifted a little, the same on every run. Per
  commit: the base (`ebcbcd30`) passes, Phase 1 (`374d075a`, schemas and types only) fails,
  Phase 2 (`fa97ebc9`) passes, Phases 3-5 (`b9ea9def`) fail. So it isn't a phase's logic but the
  load's timing: the scene's camera follows the plough by frames (the toolkit's `FollowTool`,
  smoothed per frame at `APP_LOGIC`), and how many frames run between the load's first frame and
  the step release moves it, while the steps, and so the hash, stay the same. The scene's
  `scenes.config.ts` entry got a snapshot tolerance (`maxChangedRatio: 0.006`) with that reason,
  and its comment no longer says the snapshot is the load's.

### Phase 7: The debugger — done

1. The source row and file link in the entity window.
2. The three Create forms (D6) and their examples in the forms' test.

As built:

- **Grounding that had moved:** the Create dialog wrote new files only (its first write the JSON at
  `<folder><id><suffix>`, which the forms' test asserted), and p844's Add to scene edits lists of
  ids, not items, so D6's two scene entry forms needed a second kind of form (7.3). The file link
  lookup (`findSceneAssetSource`) didn't find an inline mesh (its id is `props.appId`). A form saw
  only the dev index's type, id and path, not a geometry's type.
- **The entity window** (`_dbg__PhysicsEntityWindow.ts`): after the Collider row, Origin
  (`getOriginRowItem`, new in `_dbg__DebugWindowGrid.ts` and used by `getValueSourceItems`) and File
  (a `getFileRowItem` read on every refresh, a `SCENE_JSON` body only). Not `getValueSourceItems`'
  persistence rows: the window keeps no edits. The lookup is `_dbg__PhysicsEntitySource.ts`'
  `findPhysicsEntitySource(sceneId, appId)`: the scene JSON at a `physicsBodies` entry's `"id"`,
  else `findSceneAssetSource` on `meshes` (the mesh's file, or the scene JSON at the inline mesh's
  `"appId"`: `_dbg__SaveEntries.ts`' `PROPS_KEYS` gained `meshes: 'props'`, `SceneAssetKind` a
  meshes entry; nothing else reads the meshes list by id).
- **The dev index's `geometryType`** (`devIndex.ts`, `DevIndexRow.geometryType?`, additive on the
  public type): a geometry row's `geoProps.type`. Its `name` is read from `geoProps` too (it never
  was: geometry pickers now show names).
- **"Physics mesh object…"** (`_dbg__PhysicsMeshCreateForm.ts`, a `CreateFileFormDef` over the mesh
  form's descriptor and fields, `MeshCreateValues` exported): body type (Dynamic by default; Fixed
  writes no `body`), the shape ("From the geometry", the default: `BOX`, `SPHERE` → `BALL`,
  `CAPSULE`, `CONE`, `CYLINDER` from `geometryType`; a `MERGED` geometry, an imported piece or an
  inline one makes `toFiles` throw "choose a shape", shown in "Will create"; an empty geometry
  writes `BOX`, its required error showing first), friction, restitution, density (written only off
  0.5 / 0 / 1) and the sensor flag; no sizes (the spawn's). The dialog has no section headings, so
  the physics fields follow the mesh's.
- **Scene entry forms in the Create dialog** (7.3): `CreateFormDef` is a union of
  `CreateFileFormDef` (`kind?: 'FILE'`, every form before it unchanged) and
  `CreateSceneEntryFormDef` (`kind: 'SCENE_ENTRY'`, `entryList`, `toEntry`, `takenIds?(scene)`;
  fields' `jsonPath`s relative to the entry), on `CreateFormBase`; all four on `aekasha/debug`.
  Pure helpers in `_dbg__CreateFiles.ts` (`isSceneEntryForm`, `getSceneEntryIds`,
  `validateSceneEntryId`, `addSceneEntry`, `getSceneEntryIssuePath`). The dialog: no Folder or "Add
  to scene", "Will change" with `<scene JSON> (an entry in <list>)`, the submit reading the scene
  JSON, appending, dry run, write against its hash; an issue in the entry on its field, a toast,
  "Create and open" at `"id": "<id>"`, Create off without a scene JSON file. `addSceneEntry` refuses
  a scene whose latest save entry replaces the list (the new entry wouldn't show; no save source
  writes `physicsBodies` or `joints`, so this is a hand-written entry's case). The dialog was 858
  lines after it: `_dbg__CreateReload.ts` (the reload holds) and `_dbg__CreateDiscard.ts` (the
  "Discard?" question) split out. The mesh and scene forms are typed `CreateFileFormDef` (others
  read their file fields); `getFormSceneLists` leaves out entry forms.
- **"Physics body (no mesh)…"** (`_dbg__PhysicsBodyCreateForm.ts`): name, position, rotation
  (degrees in the form), body type (Fixed by default), the shape with its sizes (each above 0;
  each variant its own descriptors, the dialog keys controls by descriptor), the material and
  sensor fields (`_dbg__PhysicsColliderFields.ts`, shared with the mesh form) and collision events.
  `takenIds`: the scene's cameras', lights' and meshes' app ids (the props', else the entity's),
  its texts' and placed decals' ids.
- **"Joint…"** (`_dbg__PhysicsJointCreateForm.ts`, `createPhysicsJointCreateForm(getBodyIds)`): the
  kind; Body 1 / Body 2 (`allowCustom` selects over the getter, read on every open; the tab passes
  the default world's physics entities' fixed app ids, sorted; Body 2 equal to Body 1 refused); the
  anchors; the type (Revolute by default) and its fields (an axis, not zero; a rope's length; a
  spring's rest length, stiffness and damping; a generic joint's locked axes, a `multiSelect` of
  `JOINT_AXES`); "The two bodies collide" (`false` written only). An impulse revolute or prismatic
  joint's limits and motor behind toggles, a revolute's angles in degrees, a prismatic's in metres
  (separate keys per type, so each keeps its defaults), the motor's values written only when not
  0. A multibody joint's other types are the Type field's error (the options can't depend on the
  kind). `JOINT_AXES` and `MULTIBODY_TYPES` are exported from `PhysicsSchema.ts` (`@internal`).
- **Registration:** `_createPhysicsAPIDebugGUI` registers the three with `tabIds:
  [PHYSICS_TAB_ID]`, group `PHYSICS` (the Plus menu's Physics group, the tab's Create menu with
  "Add existing to scene…" for meshes).
- **Tests:** `_dbg__PhysicsEntitySource.test.ts`, the window's Origin and File case (the debug env
  mocked: `DEBUG_DATA` is stored only there), a mesh case in `_dbg__SaveEntries.test.ts`, the
  geometry row in `gather.test.ts`, the entry helpers in `_dbg__CreateFiles.test.ts`, six entry
  form cases in `_dbg__CreateDialog.test.ts`, and in `createForms.test.ts` the three forms'
  examples (an entry form's through the scene schema, `checkSceneEntryForm`, with a sample for the
  check's own test) and a describe per form's output. The three forms (not the shared fields:
  the test lists direct imports) are on `engineImports.test.ts`' list.
- **For Phase 8:** the Hub's debugger page covers scene entry forms (`CreateSceneEntryFormDef`,
  its dialog) beside the Physics Create menu, and `CreateFormDef`'s union; the API baseline
  (`yarn verify:baselines --update`) records the four new `aekasha/debug` types and
  `DevIndexRow.geometryType`.

### Phase 8: Hub and docs — done

1. The Hub's physics page: physics in JSON (a mesh's `physics`, `physicsBodies`, `joints`, the
   groups), with snippets from `physicsJson`, and from `physicsJsonCode` where a page shows the
   same object in code (a `#region` per object in its scene file). The debugger page: the Physics
   Create menu, the entity window's source rows, and scene entry forms (`CreateSceneEntryFormDef`:
   an app's own entry form, its dialog). `yarn verify:baselines --update` for the `aekasha/debug`
   API (Phase 7's types). Physics' `CLAUDE.md` gets Phase 6's sizes rule (a mesh's primitive collider from
   its geometry's `createGeometry` params first, as code's) and the two scenes as its verification.
2. `src/_engine/features/physics/CLAUDE.md` (the data shapes, the spawn's determinism),
   `src/_engine/kernel/scene/CLAUDE.md` (what a load builds), and `readme.md`: the roadmap item
   moves into Features, and a Physics-in-JSON example. `yarn hub:build`.

As built:

- **Grounding that had moved:** Phase 7 was committed (`b58df239`), not uncommitted. A `.json` file
  has no `#region` (the snippet include refuses one; only the whole file or `#L…` lines), so the
  physics page includes `physicsJsonSpinningBox.mesh.json` whole and shows `physicsBodies` and
  `joints` as hand-copied excerpts of `physicsJson.scene.json` (a line range would drift silently
  when the file's lines move). A change to those entries updates the page's excerpts.
- **The physics page** (`hub/pages/features/physics/guide.md`): "Physics in JSON" after "Bodies on
  entities": a `::: scene physicsJson` panel (its Hub image to save from the snapshot window), a
  mesh's `physics` (the sizes rule), bodies without a mesh, scene joints, collision groups, and the
  same scene in code; a bullet in "Deterministic scene loads"; Key APIs. `physicsJsonCode.ts` got
  five regions (`body-on-mesh`, `headless-body`, `from-geometry`, `collision-groups`,
  `door-hinge`), the code unchanged. Its `aek:covers` gained physics' new `Physics objects in JSON`
  section.
- **The scenes page's feature manifest** (not in the plan) lists `physicsBodies`, `joints` and a
  mesh's `physics` under `physics()`.
- **The debug suite page:** the Physics group and the Physics API tab's Create button, a "Physics
  objects" subsection (the three forms, the scene entry dialog), scene entry forms in "A create
  form of your own" (an app's kill zone preset in `physicsBodies`: an entry form appends only to a
  list the scene schema has), the physics entity window in "Open files", Key APIs.
- **Two `{@link}`s from Phase 5 resolved:** `InteractionGroups.ts` (`ColliderAPI`) and
  `PhysicsColliderTypes.ts` (`packInteractionGroups`) import the names as types for TypeDoc, as
  `DecalPools.ts` does.
- **The baselines** (`yarn verify:baselines --update`) were last recorded in p843, so they record
  p844's and every p845 phase's API and bundle changes: `assets/index.js` +3.5 kB gzip over p843's.
- **`CLAUDE.md` files:** physics' (the stale "still created in code" sentence, the data path's
  modules, a `## Physics objects in JSON` section: the shapes, the groups, the three spawns, the
  sizes rule, determinism, the two scenes, the tests), the scene loads' (what a load builds) and the
  root's (a line in Physics and in the data pipeline). **`readme.md`:** a "Physics in the scene
  JSON" feature, the roadmap item removed, a JSON ball on a rope in example 6, the debug suite's
  Create and Open files bullets.

### Phase 9: Versions and done — done

`package.json` (an engine minor; an app minor for the scene), `CHANGELOG.md` (Engine, App), and
`yarn checkVersions --against main`. Mark the plan done.

As built: engine 6.43.0 → 6.44.0 (and the project version), app 1.47.0 → 1.48.0, the toolkit
unchanged; the changelog entry has Engine, App and Project sections (the scene runner's
`sameHashAs`, the gather's streaming error, the dev index's `geometryType`, the baselines).

## Verification

- `yarn test`: the schemas, the spawn's timing, the groups, the joints' step.
- `yarn verify:scenes`: `physicsJson` (the probe), and `streamingPhysics` unchanged.
- `yarn verify:baselines` and `yarn sbp`: the physics feature's first download within its budget
  (the spawn code is small; if it isn't, it's an `import()` from `assetsLoaded` for a scene that
  uses it).
- By hand: the three Create forms.

## Open questions

- Should a mesh's `physics` also be accepted on an imported asset's nodes, by node name in the
  importedAsset JSON? It's left out (Notices) unless the scene authoring needs it before the
  follow-up.
