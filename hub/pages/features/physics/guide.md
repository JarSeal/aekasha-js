## Installing it

List [`physics()`](api:physics), from `aekasha/physics`, in `InitEngine`'s `features` (see
[How the app starts](hub:examples/quick-start#how-the-app-starts)). It installs the physics API
and physics entities, and drives the fixed steps. Without it, neither physics nor Rapier is
loaded, or in a production build. With `AppConfig.physics.enabled: false` it's installed, but no
world is created at boot. The [simulation tiers](#simulation-tiers) are a feature of their own,
[`physicsTiers()`](api:physicsTiers), listed right after it.

An [embedded engine](hub:examples/embed)'s `unmount()` stops physics for good: the world is
deleted (in worker mode, the worker is terminated with it), and every query or create still
waiting for the worker rejects.

## Bodies on entities

A physics object is an ECS entity with a rigid body and its colliders.
[`createPhysicsEntity`](api:createPhysicsEntity) attaches them to an entity you already have (its
`target`, a mesh from [`createMeshEntity`](api:createMeshEntity)), or makes a new one:

<<< src/app/examples/physics/examplePhysics.ts#physics-drop

- A body is `FIXED` (nothing moves it), `DYNAMIC` (the simulation moves it), or kinematic:
  `POS_BASED` or `VELO_BASED`, moved by your code through its next position or its velocity.
- A collider is a box, ball, capsule, cone, cylinder, triangle, triangle mesh, convex hull or
  heightfield. A primitive collider without its sizes takes them from the entity's mesh, when
  [`createGeometry`](api:createGeometry) made its geometry.
- A heightfield's heights are column-major ((`nrows` + 1) × (`ncols` + 1), `nrows` cells along +z
  and `ncols` along +x, centred on the body, each cell split along the diagonal from (row + 1,
  col) to (row, col + 1)). Don't fill them by hand:
  [`toHeightfieldColliderParams({ heights, rows, cols, width, depth })`](api:toHeightfieldColliderParams)
  takes a row-major grid (a generator's, an image's: row r along z, column c along x) and its size,
  and returns the collider's params. [`generateTerrain`](api:generateTerrain)'s `collider: true`
  returns them for its mesh, its cells split as the mesh's, so the collider lies on the mesh
  between vertices too.
- It resolves with the entity id once the body exists (in `WORKER_THREAD` mode, after the
  worker's reply). Deleting the entity removes its body and colliders.
- When the body or a collider can't be made (a `TRIMESH` without indices), it rejects with the
  error, and nothing of it is left: a new entity is deleted, an entity you passed is left as it
  was.
- A dynamic body's pose is written into the entity's transform every frame (at
  `APP_POST_PHYSICS`), and the transform moves its mesh. Your code never copies a position.

## Physics in JSON

A scene's physics objects can be data instead of code. They come in three forms:

- a mesh's `physics`;
- a scene's `physicsBodies`, bodies without a mesh;
- a scene's `joints` between them.

The gather validates them with the rest of the JSON. The load makes them before the scene's
first step, as it waits for code's `createPhysicsEntity` calls (see
[Deterministic scene loads](#deterministic-scene-loads)). A scene that uses any of them needs
`physics()` in `InitEngine`'s features (the
[feature manifest](hub:features/scenes-and-assets#the-feature-manifest)).

::: scene physicsJson
Every body, collider and joint of this scene is in its JSON. It has:

- a ground and a ramp;
- boxes and a ball;
- a cone's convex hull tipped onto a post's triangles;
- a box that falls through a plank by its collision groups;
- a door on a motorised hinge;
- a rope of multibody links;
- two bars stopped partway down by their joints' limits: one on a ball joint, one on a hinge.

`physicsJsonCode` makes the same objects in code, and the determinism probe gives both scenes the
same hash.
:::

### A mesh's `physics`

A mesh JSON's `props.physics`, or an inline mesh's in a scene JSON, gives the mesh a body and its
colliders. This is `physicsJson`'s spinning box:

<<< src/app/scenes/physicsJson/physicsJsonSpinningBox.mesh.json

- The body starts where the mesh is, turned as the mesh is. `body` takes `rigidType` and the
  body's state: `linvel`, `angvel`, `gravityScale`, `additionalMass`, the locks, damping,
  `dominance` and CCD. It takes no pose, force or impulse. Without `body`, the body is `FIXED`.
- `colliders` is a list of at least one. A collider's sizes (`hx` / `hy` / `hz`, `radius`,
  `halfHeight`) are optional, and missing ones come from the mesh's geometry, as they do in code:
  - A geometry of the collider's own shape (a `BOX` collider on a `BOX` geometry, a `BALL` on a
    `SPHERE`) gives its [`createGeometry`](api:createGeometry) params.
  - Any other geometry gives the box around it.
  - The mesh's scale is included either way.
  - A collider sized from the box around a geometry is centred on that box, so a crate whose
    origin is at its base gets its collider where it's drawn.
- `TRIMESH` and `CONVEXHULL` take `"fromGeometry": true` instead of their arrays: the mesh's
  triangles, or the convex hull of its vertices. A `HEIGHTFIELD` stays code
  ([`toHeightfieldColliderParams`](api:toHeightfieldColliderParams)).
- The rest of a collider is data too:
  - `density`, `friction`, `restitution` and their combine rules;
  - `isSensor`;
  - the event flags (`enableCollisionActiveEvents`, `enableContactForceActiveEvents`);
  - its offset (`translation`, `rotation`);
  - its [groups](#collision-groups).

  The event callbacks are code.
- The mesh's `appId` names the body, for `joints` and
  [`getPhysicsEntityByAppId`](api:getPhysicsEntityByAppId).
- On a `DYNAMIC` body, `tier` (`{ "initial": "STATIC", "policy": true }`, which needs
  [`physicsTiers()`](#simulation-tiers)) and `worldBounds` (`{ "action": "DISABLE" }`) are
  `createPhysicsEntity`'s options as data. On another body type, they fail the gather.
- A persistent mesh (`entityOpts.persistent`) gets no body, only a warning: every scene exit
  deletes the physics entities, and the mesh would go with them.
- In a [streaming](hub:features/streaming#physics) scene, a mesh's body is made with its cell, in
  the cell's tier.

[`createMeshEntity`](api:createMeshEntity)'s props take the same `physics` in code. Without it,
code makes the mesh first and then attaches the body to it (the `target`), as `physicsJsonCode`
does:

<<< src/app/scenes/physicsJsonCode/physicsJsonCode.ts#body-on-mesh

Where JSON has `fromGeometry`, code reads the arrays from the geometry:

<<< src/app/scenes/physicsJsonCode/physicsJsonCode.ts#from-geometry

### Bodies without a mesh

A scene JSON's `physicsBodies` are bodies with nothing drawn: an invisible wall, a trigger, a post
that another mesh draws. Each entry has:

- `id`: its entity's app id;
- `name` (optional): what the debugger calls it;
- `position`, and `rotation` (Euler angles in radians, XYZ) or `quaternion`;
- the same `body`, `colliders`, `tier` and `worldBounds` as a mesh's `physics`.

With no mesh to measure, every collider gives its sizes, and none can use `fromGeometry`. Here
are `physicsJson`'s two:

```json title="physicsJson.scene.json (part)"
"physicsBodies": [
  {
    "id": "physicsJsonSensor",
    "name": "Sensor under the stack",
    "position": { "x": -5, "y": 0.25, "z": -2 },
    "colliders": [
      {
        "type": "BOX",
        "hx": 2,
        "hy": 0.25,
        "hz": 2,
        "isSensor": true,
        "enableCollisionActiveEvents": true
      }
    ]
  },
  {
    "id": "physicsJsonDoorPost",
    "name": "Door post",
    "position": { "x": 8, "y": 1.3, "z": 2 },
    "colliders": [{ "type": "BOX", "hx": 0.1, "hy": 1.3, "hz": 0.1 }]
  }
]
```

- **Ids:** an id that two entries share fails the gather. An id that a mesh of the scene already
  has (its `appId`) is skipped with an error at the load, since a joint naming it would be
  ambiguous.
- **When they're made:** after the scene's meshes. In a streaming scene they belong to the base,
  not to a cell.

In code, a body without a mesh is a `createPhysicsEntity` without a `target`, its app id and name
in the options:

<<< src/app/scenes/physicsJsonCode/physicsJsonCode.ts#headless-body

### Scene joints

A scene JSON's `joints` join two bodies named by app id: a mesh's `appId` or a `physicsBodies`
entry's `id`. `kind` picks [the solver](#joints):

- `IMPULSE`: every type, with limits and motors;
- `MULTIBODY`: `FIXED`, `REVOLUTE`, `PRISMATIC` and `SPHERICAL`, with `body1` the parent.

`physicsJson`'s door hangs on its post this way:

```json title="physicsJson.scene.json (part)"
"joints": [
  {
    "id": "doorHinge",
    "kind": "IMPULSE",
    "type": "REVOLUTE",
    "body1": "physicsJsonDoorPost",
    "body2": "physicsJsonDoor",
    "anchor1": { "x": 0.1, "y": 0, "z": 0 },
    "anchor2": { "x": -1, "y": 0, "z": 0 },
    "axis": { "x": 0, "y": 1, "z": 0 },
    "contactsEnabled": false,
    "limits": { "min": -1.4, "max": 1.4 },
    "motor": { "targetVel": 1.5, "damping": 4 }
  }
]
```

- **The type's fields** are `createJoint`'s:
  - `axis` for a revolute, prismatic or generic joint;
  - `length` for a rope;
  - `restLength`, `stiffness` and `damping` for a spring;
  - `frame1` / `frame2` for a fixed joint, and optionally for a revolute or spherical one (see
    [Limits, motors and frames](#limits-motors-and-frames));
  - a generic joint's `axesMask`, as names (`["LinX", "AngY"]`) or `JointAxesMask`'s bits.

  The anchors are in each body's own space and default to the bodies' origins.
- **Limits and motors** (impulse joints only):
  - a revolute or prismatic joint's `limits` are radians for a revolute joint, metres for a
    prismatic one, and its `motor` takes `targetPos`, `targetVel`, `stiffness`, `damping` and
    `model`;
  - a spherical or generic joint's `limits` and `motors` are per angular axis of its frame
    (`AngX`, `AngY`, `AngZ`), each as above.

  `"contactsEnabled": false` keeps the two bodies from colliding with each other. `id` names the
  joint in the logs only.
- **When they're made:** once the load's bodies exist, before the first step. Some joints are
  logged and left out, and the scene steps either way:
  - one naming an app id that the scene doesn't have, or an entity without a body: skipped;
  - one that Rapier can't hold (a multibody loop, a fixed child): logged when its create fails.
- **Streaming:** a streaming scene can't have `joints` yet. The gather logs an error, and the load
  skips them.

The same hinge in code:

<<< src/app/scenes/physicsJsonCode/physicsJsonCode.ts#door-hinge

### Collision groups

A collider's groups decide which other colliders it interacts with:

- `collisionGroups`: whether two colliders touch at all;
- `solverGroups`: whether their contacts push them apart (they still report touching).

Each is the groups the collider is in (`memberships`, numbers 0-15) and the groups it interacts
with (`filter`). Two colliders interact when each one's memberships are in the other's filter. A
collider without them is in every group and interacts with every group.

```json
"colliders": [{ "type": "BOX", "collisionGroups": { "memberships": [3], "filter": [0] } }]
```

Or as the packed number Rapier stores: the memberships in the high 16 bits and the filter in the
low 16 (`196607` is group 1, interacting with all 16). In code, `ColliderParams`'
`collisionGroups` and `solverGroups` take the number, and
[`packInteractionGroups`](api:packInteractionGroups)`(memberships, filter)` packs it:

<<< src/app/scenes/physicsJsonCode/physicsJsonCode.ts#collision-groups

`physicsJson`'s blue box is in group 3 and interacts only with group 0. So it falls through the
plank (group 1) and lands on the ground (every group).

### Reserved groups

The engine takes four groups for itself from the top of the 16, so an app's own start at 0:
[`RESERVED_INTERACTION_GROUPS`](api:RESERVED_INTERACTION_GROUPS)' `CHARACTER` (15), `FEET_ONLY`
(14), `BODY_ONLY` (13) and `RAGDOLL` (12). Each has its colliders' packed groups, for a collider's
`collisionGroups`:

- [`CHARACTER_COLLISION_GROUPS`](api:CHARACTER_COLLISION_GROUPS): a
  [character's](hub:features/characters) colliders, in `CHARACTER` alone and interacting with
  every group but `FEET_ONLY`. Its floor ray, wall cast and stand-up check cast with the same
  groups, so they see what its body touches.
- [`FEET_ONLY_COLLISION_GROUPS`](api:FEET_ONLY_COLLISION_GROUPS): what a character's feet stand on
  and its body doesn't touch. Other bodies meet it.
- [`BODY_ONLY_COLLISION_GROUPS`](api:BODY_ONLY_COLLISION_GROUPS): what a character's body walks on
  and its [feet's casts](hub:features/animation#pose-modifiers) don't see. Other bodies meet it
  too.
- [`RAGDOLL_COLLISION_GROUPS`](api:RAGDOLL_COLLISION_GROUPS): a ragdoll's bodies, in `RAGDOLL`
  alone and interacting with every group but `CHARACTER`. No character's capsule meets one, and
  neither do its floor ray and feet's casts; everything else does.

They're for stairs. A character's capsule climbs a ramp smoothly, but its feet should stand on the
steps. Put the ramp in `BODY_ONLY` and the steps under it in `FEET_ONLY`; a landing both should
stand on keeps the default groups. The gym (`thirdPersonGymScene`) does it to its stairs: the
ramp's collider has `collisionGroups: BODY_ONLY_COLLISION_GROUPS`, and the steps are a fixed body
of their own:

<<< src/app/scenes/thirdPersonGymScene/gymStairsAndWall.ts#feet-only-steps

- The steps' `solverGroups` are in `FEET_ONLY` with an empty filter, so they push nothing: a prop
  dropped on the stairs rests on the ramp, as it would without them.
- The gym makes them last in its load. A collider made earlier keeps its handle, and so its place
  in the contact pairs, which keeps the scene's
  [deterministic](#deterministic-scene-loads) result the same as before the steps.
- A scene without `FEET_ONLY` or `BODY_ONLY` colliders simulates as it did before the groups, but
  for the filter in the warning below.

::: warning A filter of only your own groups
A collider with Rapier's default groups (every group, interacting with every group) meets a
character. One whose `filter` names only your groups doesn't: add
`RESERVED_INTERACTION_GROUPS.CHARACTER` to its filter.
:::

### Visual groups

A group filter knows groups, not body types, so it can't keep a collider off dynamic bodies while
it still lands on the ground. A collider's `visualGroup` (any number) does that: it meets fixed
and kinematic bodies and the colliders of its own group, and never another dynamic body. A body
of such colliders falls, lands and tumbles, and the rest of the simulation steps as if it weren't
there. A ragdoll that only shows is one; so is debris.

- It's a filter Rapier asks only about that collider's pairs, so a scene without one steps as
  before, and it costs nothing measurable.
- Sensors still see it. A sensor's `collisionEventFn` tells it apart by the other collider's
  `visualGroupSync()`, the group it was made with (both worker targets).
- The [determinism probe](#deterministic-scene-loads) still hashes its body: leave it out with
  `userData: { excludeFromProbe: true }` on the body.

### The same scene in code

`physicsJsonCode` makes all of `physicsJson`'s objects with the code above, in the order the load
makes them: the meshes in the JSON's order, then the `physicsBodies`, then the `joints`. The
[determinism probe](#deterministic-scene-loads) gives the two scenes the same hash, on either
thread: JSON and code build the same world.

## From imported models

[`spawnImportedAsset`](api:spawnImportedAsset) gives a glTF node physics from its custom
properties (Blender's custom properties, the glTF `extras`):

- `isPhysObj: true` makes it a physics node, and `colliderType` picks its collider: `BOX`,
  `BALL`, `CAPSULE`, `CONE`, `CYLINDER`, `TRIMESH`, `CONVEXHULL` or `HEIGHTFIELD`. A physics node
  is a collider only, unless `keepMesh` keeps it rendered too.
- The node with a `rigidType` (`FIXED`, `DYNAMIC`, `POS_BASED`, `VELO_BASED`) carries the body,
  and the physics nodes with the same `index` are its colliders: one compound body. A node with a
  `rigidType` and no `index` is a body of its own. The physics nodes with neither join the file's
  one body without an `index`; when there are several, they join none.
- A physics node left without a body logs a warning naming the import and the node: a second
  `rigidType` in one `index`, a collider without an `index` in a file with several bodies without
  one, or a group with no `rigidType` at all. Give each body and its colliders an `index` when a
  file has more than one.
- A collider's sizes come from its node's geometry and scale, unless the properties give them
  (`hx`, `radius`, `halfHeight`, …). A capsule, cone or cylinder stands on Y, and `spineAxis:
'x'` or `'z'` lays it along that axis. Each shape is centred on its node's origin.
- A `HEIGHTFIELD` node's heights are read by position, not vertex order: each vertex goes to the
  grid point under it (`nCols` / `nRows` count the cells, else they're counted), so Blender's and
  three's row orders both work, and a quantized or reordered mesh too. The collider is skipped,
  naming the node, when a vertex was moved off its grid line in x or z (an overhang: use
  `TRIMESH`) or a grid point has no vertex; a grid that isn't centred on its node gets the offset.
  It warns when the triangles split cells along the other diagonal, since the collider then misses
  the mesh inside them. A [terrain block](hub:features/terrain#terrain-blocks) from the Blender
  add-on follows all of it.
- `density`, `friction` and `restitution` default to 0.2.
- `spawnImportedAsset`'s `physicsParams` override the properties per node from code, or give
  physics to a node without any.
- A `merge` property (`AUTO` or a group's id) draws the node's mesh in a
  [merge group](hub:features/mesh-merging#imported-models); a node whose body isn't `FIXED` is
  refused, unless its group is a
  [batched one](hub:features/mesh-merging#batched-groups-members-that-move).
  [`deriveColliderFromGeometry`](api:deriveColliderFromGeometry) sizes a collider of your own
  from an imported node the same way.
- `spawnImportedAsset`'s `group: true` spawns the pieces under one group entity at `transform`
  instead (its app id `entityOpts.appId`, else the import's id), each piece placed relative to
  it, so the model moves as one object: a [character's visual](hub:features/characters#characters-in-json)
  is spawned so. The nodes' physics, GPU instances and merges are left out, with a warning.
  `groupEntityId` in the result is the group's entity.
- `spawnImportedAsset`'s `world` makes the entities in another ECS world than the default one. Use
  it with `group: true`: physics moves the default world's entities only.
- A node a clip animates (a chest's lid, a door), with the [animation feature](hub:features/animation)
  installed, gives its body to the clip: a `POS_BASED` body follows it at each physics step,
  deterministic in both worker targets, and a character rides it. A `DYNAMIC` or `FIXED` body
  there is left to physics, with a warning. See
  [Animated props](hub:features/animation#animated-props).

## Where the simulation runs

`AppConfig.physics.workerTarget` picks the thread: `WORKER_THREAD` (the default) or
`MAIN_THREAD`. The API is the same in both. In worker mode:

- The transforms come back through a buffer the physics owns: a real `SharedArrayBuffer` when
  the page is cross-origin isolated, else one batched message per frame. Never one message per
  body.
- The shared buffer is a lock-free triple buffer. At the start of every frame the engine takes
  the newest complete step, so everything that reads physics in a frame (systems, interpolation,
  the debug wireframes) sees the same step.
- `maxBodies` (default 2048) is the buffer's size. A full buffer rejects `createPhysicsEntity`
  with a `PhysicsCapacityError`. `FIXED` bodies take no slot.
- Queries (ray and shape casts) and the body, collider and joint getters return a promise. Their
  `…Sync` twins answer at once on `MAIN_THREAD` and throw in worker mode, except the few the
  worker side keeps a copy of (`bodyTypeSync`, `isEnabledSync`, `getUserDataSync`, …): each API's
  reference says which.
- Every message between the main thread and the worker goes through one transport, as plain
  data and in order. It's internal for now: the seam a network channel will plug into.

::: tip Hosting
`SharedArrayBuffer` needs cross-origin isolation: the headers `Cross-Origin-Opener-Policy:
same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. The dev server sends them. Your
production host should too, or physics falls back to the batched messages.
:::

## Stepping

Physics steps at a fixed rate (`AppConfig.physics.timestep`, 60 steps a second by default), zero
or more times per frame. Systems in the `APP_PHYSICS_STEP` stage run right before each step,
with the fixed step as their delta: that's where anything that must move in lockstep with the
simulation goes (kinematic platforms, character controllers, impulses). Collision and contact
force events arrive at the start of the next step.

In worker mode, the commands those systems send are captured per step, carried in the frame's
one STEP message and replayed in order in the worker.

The world's settings come from `AppConfig.physics`: `gravity`, `solverIterations`,
`internalPgsIterations` and `maxCcdSubsteps` (how many times continuous collision detection, a
body's `ccdEnabled`, continues a fast body's path after a hit in one step; 0 turns it off). Every
world is made from them, each scene load's too, so a value set on the running world
(`getPhysicsWorld().setMaxCcdSubsteps(2)`) lasts until the next scene load. The Physics API debug tab edits and saves them.

## Deterministic scene loads

A scene load holds physics, replaces the world with a fresh one, and lets it step only after
every `createPhysicsEntity` call of the load has finished, awaited or not. So a scene simulates
the same way on every visit, on either thread. What follows from it:

- No physics entity survives a scene switch, and a body or collider from the previous scene is
  stale.
- Physics writes (poses, velocities, impulses, kinematic targets) belong in `APP_PHYSICS_STEP`
  systems or in the scene's load code. Writes from the other stages depend on frame timing.
- Input read at the step is deterministic too: an [action map](hub:features/input)'s `read()`
  returns the sample taken right before each step, so a press lands on the same step whatever
  the frame rate, and a recorded run replays step by step.
- [Characters](hub:features/characters#determinism) are deterministic on `MAIN_THREAD`: they
  count fixed steps, draw from a seeded stream and cast their probes synchronously. In
  `WORKER_THREAD` mode they aren't yet.
- [Imported models with physics](#from-imported-models) spawned in parallel (`Promise.all` of
  `spawnImportedAsset`) make their bodies in a different order on each run, so they aren't
  deterministic yet
  ([the issue](hub:issues/parallel-imported-physics-spawns-not-deterministic)): spawn them one
  after another, as the [Blender prop tutorial](hub:techniques/blender-prop) does.
- A scene JSON's [physics objects](#physics-in-json) are made inside the load too, all before
  the first step: a mesh's body with its mesh, the `physicsBodies` after the meshes, and the
  `joints` once their bodies exist.
- Simulation code that needs random numbers draws from a named stream
  ([getRandomStream](api:getRandomStream)), never `Math.random`: every scene load restarts the
  streams, so a scene draws the same numbers on every visit.

To check a scene, open it with `?isDebug=true&physicsProbe=N`, or use "Determinism probe" in the
Physics API debug tab. It freezes physics N steps after the scene starts, hashes every dynamic
body's state, and compares the hash with the last run of the same scene.

## Snapshots

A snapshot is the physics world's state at one fixed step, to put it back later: a checkpoint to
return to, or a point to rewind to and step again.
[takePhysicsSnapshot](api:takePhysicsSnapshot) takes one, and
[restorePhysicsSnapshot](api:restorePhysicsSnapshot) restores it, as often as you like, in either
thread mode:

```ts
import { restorePhysicsSnapshot, takePhysicsSnapshot } from 'aekasha/physics';

const checkpoint = await takePhysicsSnapshot();
// … later, in the same scene visit
if (checkpoint) await restorePhysicsSnapshot(checkpoint);
```

A restore puts every body back where it was, with its velocity, and sets the step clock back to
the snapshot's step, so step-timed code goes on from there. It's an exact rewind when nothing was
created or deleted since the snapshot. Otherwise the restored world holds what both know: a body
created since is deleted with its entity, and one deleted since stays gone (the debug build warns
when either happens). The restore's result lists them.

- A snapshot belongs to its scene's visit: every scene load makes a new physics world, and a
  snapshot of an earlier one is refused.
- Only physics is in it: no entity, mesh or game state of your own.
- Stepping on from a restore reproduces the original run only when you replay your own inputs
  (forces, impulses, creates and deletes) on the same steps. On one machine it does: 90 steps
  after a restore came out bit for bit the same, on either thread.
- A [multibody joint](#multibody-joints) deleted since the snapshot stays deleted whatever the
  restore's `orphanPolicy`: one put back without the engine knowing its bodies could break a
  chain's tree.

In debug mode the Physics API tab's "Snapshot" folder takes, restores and clears one snapshot, and
shows its size and step, the time each took and what the last restore deleted.

## World bounds

A body that tunnels through a floor or rolls off the edge of a level falls forever, stepping all
the while. A scene's world bounds stop that: a dynamic body whose position leaves the box is taken
out of the simulation on the step it left, on that same step in every run and on either thread,
and its entity is deleted (or handled as its action says, below).

```ts
import { setSceneWorldBounds } from 'aekasha/physics';

// In the scene's code: 50 m below the level, a body is gone
setSceneWorldBounds({ min: { y: -50 } });
```

Or without code, in the scene's JSON:

```json title="myScene.scene.json"
{
  "id": "myScene",
  "sceneFile": "scenes/myScene/myScene.ts",
  "worldBounds": { "min": { "y": -50 }, "max": { "y": 500 }, "action": "DISABLE" }
}
```

Every side of the box is optional, and a missing side is open; where both corners give an axis,
`min` must be below `max`, or the gather fails. The JSON's `action` is `"DELETE"` or `"DISABLE"`: a
callback is code, so a scene-wide `onExit` goes through `setSceneWorldBounds`. A scene keeps its
bounds for its later visits, and its code's `setSceneWorldBounds` replaces its JSON's (for the
later visits too). `AppConfig.physics.worldBounds` gives every scene without its own the same box,
and `null` (`"worldBounds": null`, or `setSceneWorldBounds(null)`) turns them off for one scene.
A scene whose JSON sets them needs `physics()` in `InitEngine`'s features (the
[feature manifest](hub:features/scenes-and-assets#the-feature-manifest)); a `null` one doesn't.

Only dynamic bodies are checked, by their position, not their colliders. In the debug env each exit logs a warning naming the entity:
a body leaving the level is usually a bug (a collider smaller than its mesh, a body spawned inside
another). The determinism probe leaves out the bodies that left by its step.

An entity can have bounds of its own, with
[`setEntityWorldBounds`](api:setEntityWorldBounds) or `createPhysicsEntity`'s `worldBounds`
option (sent with the body, so they apply from its first step). A box with any side replaces the
scene's for that entity; `ignore: true` exempts it. The `action` says what happens to an entity
whose body leaves, the entity's own or else the scene's:

- `'DELETE'` (the default): the entity is deleted.
- `'DISABLE'`: the entity stays, disabled (`world.setDisabled`), its mesh hidden.
- `'CALLBACK'`: `onExit` is called with the exit, and the entity stays as it is, its body out of
  the simulation until your code puts it back.

```ts
import { setEntityWorldBounds } from 'aekasha/physics';

// No box: the scene's kill height applies, but the player respawns instead of being deleted
setEntityWorldBounds(playerId, {
  action: 'CALLBACK',
  onExit: ({ world, entityId }) => {
    const body = world.getRigidBody(entityId);
    body?.setTranslation(spawnPoint, true);
    body?.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body?.setEnabled(true);
  },
});
```

Move a body inside before you enable it again, or the next step takes it out again. A body with
joints is made `FIXED` instead of disabled (the event's `frozen`): put it back with `setBodyType`.
A link of a [multibody](#multibody-joints) takes its whole multibody out with it: every dynamic
body of the tree is disabled and gets the action, each exit's `takenWith` naming the body that
left (`null` for that body itself), so put the chain back whole.
Bounds on a fixed or kinematic body are never read, and the debug env says so.

[`getWorldBoundsStats`](api:getWorldBoundsStats) reads the current scene's bounds (where they come
from: the scene, the app's default or none), how many bodies have left them, and the last 20 exits,
each with its entity's name, step, position and the action taken. In the debug env the Physics API
tab shows the same in its "World bounds" folder, can draw the box (each closed side as a grid; an
open side isn't drawn), and lists the latest exits: a row opens the entity's edit window while it
still exists. That window's "World bounds" folder shows the entity's own bounds and draws their
box.

## Queries and events

- Ray and shape casts go through the world: [`getPhysicsWorld`](api:getPhysicsWorld)`().castRay(…)`,
  `castShape`, `intersectionsWithRay`. The debug env can draw them, and the Physics API tab
  counts them per frame.
- **Many rays at once:** `castRayBatch(rays, count, filter?)` casts `count` rays, each as
  `castRayAndGetNormal`, with one [`RayBatchFilter`](api:RayBatchFilter) for all, in plain
  `Float32Array`s: [`RAY_BATCH_IN_STRIDE`](api:RAY_BATCH_IN_STRIDE) (7) numbers a ray in (its
  origin, its direction, its maximum time of impact) and
  [`RAY_BATCH_OUT_STRIDE`](api:RAY_BATCH_OUT_STRIDE) (5) a ray out (the time of impact or -1, the
  normal, the collider's id or -1). With physics on a worker that's one message each way however
  many rays, where `castRay` is one each. `castRayBatchSync(rays, count, out, filter?)` writes into
  your array, on the main thread only. The [feet's casts](hub:features/animation#pose-modifiers)
  are its user: every character's feet in one batch a frame.

  ```ts
  // Two rays straight down from 2 m up, 3 m long
  const rays = new Float32Array([0, 2, 0, 0, -1, 0, 3, 1, 2, 0, 0, -1, 0, 3]);
  const hits = await getPhysicsWorld().castRayBatch(rays, 2, {
    filterFlags: QueryFilterFlags.EXCLUDE_SENSORS,
  });
  const groundY = hits[0] >= 0 ? 2 - hits[0] : null;
  ```
- A collider's `collisionEventFn` and `contactForceEventFn` (in its params) are called when it
  starts or stops touching another collider, and with the contact forces.

## Joints

A joint ties two bodies together. Rapier has two solvers for them, and each has its own API:

|           | Impulse joints                                                                         | Multibody joints                                                          |
| --------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Create    | [`createJoint`](api:PhysicsJoints.createJoint)                                         | [`createMultibodyJoint`](api:PhysicsMultibodyJoints.createMultibodyJoint) |
| Types     | fixed, revolute, prismatic, spherical, rope, spring, generic                           | fixed, revolute, prismatic, spherical                                     |
| Bodies    | any two, loops included                                                                | a tree: each body has at most one parent                                  |
| Solved as | constraints between the bodies: under load, a long chain can drift apart at its joints | one articulated body, in reduced coordinates: a chain never comes apart   |
| Controls  | motors and limits (per axis on spherical and generic joints)                           | none: the bodies, contacts and user data only                             |
| For       | doors, wheels, ropes, springs, anything driven by a motor                              | chains that must hold their shape: robot arms, cranes, ragdolls' limbs    |

Both take the same params (`body1Id`, `body2Id`, the anchors in each body's own space, the axis),
and `deleteJoint` / `deleteMultibodyJoint` remove one. Deleting a body deletes its joints of both
kinds. The `physicsTest` scene's joint row shows each impulse type, and a chain made both ways
side by side (`?isDebug=true&startScene=physicsTest`):

<<< src/app/scenes/physicsTest/physicsTest.ts#multibody-chain

### Limits, motors and frames

An impulse joint's settings can all be given in `createJoint`'s params, and are applied before
its first step, so a joint made inside an `APP_PHYSICS_STEP` system needs no call after it:

- `contactsEnabled`, on every type;
- a revolute or prismatic joint's `limits` and `motor`, or later `setLimits` and
  `configureMotor*`;
- a spherical or generic joint's `limits` and `motors` per angular axis of its frame: `AngX` turns
  about the frame's x (a ball joint's twist), `AngY` and `AngZ` about its y and z (the swing). Later
  calls are `setAxisLimits` and `configureAxisMotor*`.
- a revolute or spherical joint's `frame1` / `frame2`: the rotation, in each body's space, of the
  frame its axes are read in (a hinge turns about its x).

A motor with a `targetVel` of 0 and some `damping` is joint friction. A ball joint's limits are per
axis, so they hold a box rather than a cone, and a range centred on 0 holds best. For an uneven
range, turn `frame1` to the range's centre and give each axis half the range. `physicsJson`'s swing
holds -60° to +10° from level as ±35° about a frame turned -25°:

<<< src/app/scenes/physicsJsonCode/physicsJsonCode.ts#ball-joint-limits

Calling one group's methods on another type throws, in both worker targets.

### Multibody joints

A multibody joint's `body1Id` is the parent and `body2Id` the child; the body without a parent is
the multibody's root, fixed (a base), kinematic or dynamic (a free chain). Rapier kills the
physics world on a tree it can't hold, so the engine refuses these before Rapier sees them, and
the create rejects with the bodies and the rule:

- a body joined to itself;
- a child that isn't `DYNAMIC`, or that has a parent already;
- two bodies of one multibody (a loop): close a loop with an impulse joint instead;
- a fixed or kinematic parent that has a parent itself (it can only be a root).

A child that is the root of a multibody of its own joins with its whole tree. Living with a tree:

- `setBodyType` on a body with a parent throws for any type but `DYNAMIC`; the root can change
  type.
- Deleting a body deletes its multibody joints and splits the tree there: its children become
  roots of their own, free to join again.
- Rapier ignores `setTranslation` and `setRotation` on a body with a parent, and a kinematic root
  with children ignores its kinematic targets and velocity: move the chain by `setTranslation` on
  its root (each step, for a moving base), or hang the chain from a kinematic body by an impulse
  joint. The debug env warns once per body.

## Simulation tiers

A large world doesn't have to simulate every body. The tiers are a feature of their own,
[`physicsTiers()`](api:physicsTiers) from `aekasha/physics`, listed right after `physics()`:

```ts
features: [physics(), physicsTiers(), character(), skyBox(), appECSPlugins],
```

With it, a `DYNAMIC` body made by `createPhysicsEntity` can change its tier with
[`requestPhysicsTier`](api:requestPhysicsTier):

| Tier       | The body                                                                            |
| ---------- | ----------------------------------------------------------------------------------- |
| `FULL`     | Simulated as usual.                                                                 |
| `STATIC`   | Made `FIXED`: frozen in place, and other bodies still collide with it.              |
| `DISABLED` | Disabled: nothing collides with it.                                                 |
| `REMOVED`  | Taken out of the physics world, its state kept, and its transform buffer slot free. |

A request applies at the next physics step, and a body comes back where it left off.

### Joints and tiers

Bodies joined by joints change tier together, a group ending at a fixed or kinematic body (so a
multibody's branches under a fixed base are groups of their own), and can't be `REMOVED`. Their
joints decide what else they can be, since Rapier mishandles impulse joints on disabled bodies and
panics on a multibody link made `FIXED`:

| The group has    | `STATIC` asked | `DISABLED` asked | `REMOVED` asked |
| ---------------- | -------------- | ---------------- | --------------- |
| impulse joints   | `STATIC`       | `STATIC`         | refused         |
| multibody joints | `DISABLED`     | `DISABLED`       | refused         |
| both             | `FULL`         | `FULL`           | refused         |

A group with both kinds (an impulse joint closing a multibody loop) stays simulated, and the debug
env warns. A refused `REMOVED` leaves the group in its tier (the distance policy's `REMOVED` ring
too); a [streaming](hub:features/streaming#physics) cell asks again for `STATIC`, which the table
then maps. A joint created on a tiered body moves its group to the tier its joints allow before
the next step.

A body can also start in a tier: `createPhysicsEntity`'s `initialTier` (`STATIC` or `DISABLED`)
switches it in its own create, before the first step, so it never simulates one `FULL`:

```ts
await createPhysicsEntity(
  { colliders: { type: 'BOX' }, body: { rigidType: 'DYNAMIC' }, target: crateId },
  { initialTier: 'STATIC' }
);
```

World streaming gives a cell's bodies the cell's tier this way, and keeps them out of the policy
while the cell isn't `RESIDENT` (see [World streaming](hub:features/streaming#physics)).

A distance policy picks the tiers for you, from rings around a focus (the main camera by
default, an entity or a point). Its members are the bodies created with `tierPolicy: true`:

```ts
setPhysicsTierPolicy({
  focus: () => playerId, // An entity id or a position; leave it out for the main camera
  rings: [
    { tier: 'FULL', within: 40 },
    { tier: 'STATIC', within: 90 },
    { tier: 'DISABLED', within: 160 },
    { tier: 'REMOVED' }, // Everything farther
  ],
  sceneId: 'myScene', // Removed when the scene exits
});
```

It measures and decides on fixed physics steps, so a scene driven by it stays deterministic.
The app's `physicsTiers` scene is its demo: open it with `?isDebug=true&startScene=physicsTiers`.

An app without `physicsTiers()` doesn't download the tiers' code. There `requestPhysicsTier`,
`setPhysicsTierPolicy` and `setPhysicsTierPolicyMember` throw naming the feature, `tierPolicy:
true` and `initialTier` are ignored with one warning, and `getPhysicsTier` answers `FULL` for
every body.

## Key APIs

- [`createPhysicsEntity`](api:createPhysicsEntity): a body and its colliders on an entity, and
  [`getPhysicsEntityByAppId`](api:getPhysicsEntityByAppId) to find one again.
- [`spawnImportedAsset`](api:spawnImportedAsset): an imported model's nodes, with their physics.
- [`toHeightfieldColliderParams`](api:toHeightfieldColliderParams): a `HEIGHTFIELD` from a
  row-major grid; [`deriveColliderFromGeometry`](api:deriveColliderFromGeometry): a collider from
  a geometry, as the import makes it.
- Physics in JSON: [`PhysicsObjectData`](api:PhysicsObjectData) (a mesh's `physics`),
  [`ScenePhysicsBodyDef`](api:ScenePhysicsBodyDef) (a `physicsBodies` entry) and
  [`SceneJointDef`](api:SceneJointDef) (a `joints` entry);
  [`packInteractionGroups`](api:packInteractionGroups): a collider's groups in code, and the
  engine's own, [`RESERVED_INTERACTION_GROUPS`](api:RESERVED_INTERACTION_GROUPS) with
  [`CHARACTER_COLLISION_GROUPS`](api:CHARACTER_COLLISION_GROUPS),
  [`FEET_ONLY_COLLISION_GROUPS`](api:FEET_ONLY_COLLISION_GROUPS) and
  [`BODY_ONLY_COLLISION_GROUPS`](api:BODY_ONLY_COLLISION_GROUPS).
- [`getPhysicsWorld`](api:getPhysicsWorld): the world, for queries; its `castRayBatch` with
  [`RayBatchFilter`](api:RayBatchFilter), [`RAY_BATCH_IN_STRIDE`](api:RAY_BATCH_IN_STRIDE) and
  [`RAY_BATCH_OUT_STRIDE`](api:RAY_BATCH_OUT_STRIDE).
- [`createJoint`](api:PhysicsJoints.createJoint) and [`deleteJoint`](api:PhysicsJoints.deleteJoint):
  impulse joints; [`createMultibodyJoint`](api:PhysicsMultibodyJoints.createMultibodyJoint) and
  [`deleteMultibodyJoint`](api:PhysicsMultibodyJoints.deleteMultibodyJoint): multibody joints.
- [`physicsTiers`](api:physicsTiers) (the feature), [`requestPhysicsTier`](api:requestPhysicsTier),
  [`getPhysicsTier`](api:getPhysicsTier) and [`setPhysicsTierPolicy`](api:setPhysicsTierPolicy).
- [`getPhysicsSubStepIndex`](api:getPhysicsSubStepIndex): the step clock for `APP_PHYSICS_STEP`
  systems.
- [`setSceneWorldBounds`](api:setSceneWorldBounds) (or a scene's JSON `worldBounds`): the box a
  scene's bodies must stay in, and
  [`setEntityWorldBounds`](api:setEntityWorldBounds): an entity's own, and what happens when it
  leaves them; [`getWorldBoundsStats`](api:getWorldBoundsStats): the bounds in use and their exits.

## Read more

- The [physics example](hub:examples/physics), with the code of the scene above.
- [Characters](hub:features/characters): the character controller, built on physics.
- The API reference: [`aekasha/physics`](hub:documentation/aekasha/physics).

::: claude-md
:::
