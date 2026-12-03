Status: draft | not-implemented
Category: Physics, Assets
Epic: p840_create-and-save-item-or-entity.md
Blocked by: p842_create-dialog-framework-and-first-forms.md (soft: Phase 7's Create forms only), p843_create-forms-for-assets.md (soft: Phase 7's physics mesh form extends its mesh form)
Blocks: p846_character-assets-in-json.md (the data collider and world bounds shapes, the spawn pattern)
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

### Phase 1: The data shapes

1. D1's schemas and types, `toPhysicsEntityProps`, `packInteractionGroups`. `SceneData` and
   `MeshProps` fields, `ENGINE_SCHEMA_PARTS`. Nothing spawns yet: a JSON using them validates.
2. Unit tests: the schemas (each shape, the refused ones), `toPhysicsEntityProps`, the packing.

### Phase 2: A mesh's `physics`

1. The handler seam and the spawn (D2), the bounding-box sizes, `fromGeometry`.
2. Tests: the body created in the same tick as the mesh (in the pending set before
   `objectsCreated`), the sizes per geometry, no `physics()` warning once.
3. `streamingPhysics` checked with a mesh `physics` in its cells (the cell's tier given).

### Phase 3: A scene's `physicsBodies`

1. The spawn in `objectsCreated` (D3), the duplicate id check.
2. Tests: synchronous creation, the source tag.

### Phase 4: Joints

1. `entered`'s joint step (D4), both kinds, the missing id log, the streaming refusal.
2. Tests: a chain of three bodies jointed at load, stepping released after the joints exist.

### Phase 5: Collision and solver groups

1. `ColliderParams`' groups on both worker targets (D5).
2. Tests: a sensor filtered out by its groups, on `MAIN_THREAD` and `WORKER_THREAD`.

### Phase 6: The verification scene and the probe

1. An app scene `physicsJson`: the gym's objects (boxes, a ramp, a ball, a sensor, a hinge door
   and a rope) declared in JSON, next to a copy made in code on the other half.
2. `?physicsProbe=N` gives the same hash on every visit and in both worker targets, and the JSON
   half's hash equals the code half's when moved to its place (the copies match). It goes into
   `yarn verify:scenes`' config with its baselines.

### Phase 7: The debugger

1. The source row and file link in the entity window.
2. The three Create forms (D6) and their examples in the forms' test.

### Phase 8: Hub and docs

1. The Hub's physics page: physics in JSON (a mesh's `physics`, `physicsBodies`, `joints`, the
   groups), with snippets from `physicsJson`. The debugger page: the Physics Create menu.
2. `src/_engine/features/physics/CLAUDE.md` (the data shapes, the spawn's determinism),
   `src/_engine/kernel/scene/CLAUDE.md` (what a load builds), and `readme.md`: the roadmap item
   moves into Features, and a Physics-in-JSON example. `yarn hub:build`.

### Phase 9: Versions and done

`package.json` (an engine minor; an app minor for the scene), `CHANGELOG.md` (Engine, App), and
`yarn checkVersions --against main`. Mark the plan done.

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
