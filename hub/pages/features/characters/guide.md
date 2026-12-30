## Installing it

List [`character()`](api:character), from `aekasha/character`, in `InitEngine`'s `features`,
after [`physics()`](api:physics): `features: [physics(), character(), …]`{ts}. `InitEngine`
fails at boot, naming both, when `physics()` isn't listed before it.

## A character

[`createDynamicCharacter`](api:createDynamicCharacter) turns a visual (a mesh or a group) into a
character. The [character example](hub:examples/character) makes its player like this:

<<< src/app/examples/character/exampleCharacter.ts#dynamic-character

- `brain` decides what it wants to do: here a player brain reading the input map JSON the scene
  names (`exampleCharacterPlayer.inputMap.json`). The brain is the character's, and it's deleted
  with it.
- `config` tunes it ([`DynamicCharacterConfig`](api:DynamicCharacterConfig)): its size, speeds,
  jump and slope limits, over the defaults (`config: { maxVelocity: 5 }`{ts}). The example sets
  two of the movement keys (see [Movement](#movement)). **A `radius` of 0.375 or less needs a
  `groundDetectorOffset` too, 0.6 × the radius:** with the default the character
  [never finds the ground](hub:issues/small-character-never-grounded).
- `worldBounds` respawns it when it falls out of the level (see
  [Falling out of the level](#falling-out-of-the-level)).
- `body` is its body plan ([`CharacterBodyPlan`](api:CharacterBodyPlan)): the colliders, how
  they're sized and how the body crouches. The humanoid capsule is the default
  (`HUMANOID_CAPSULE`): a capsule that leans forward to crouch, and the sensors the controller
  reads.
- It resolves with the character, its controller and its intent. The controller's `state` is what
  its tick writes every step (position, velocities, `locomotionState`, `isGrounded`…), its
  `config.values` the live configuration, and its `internal` the tick's memory. Deleting the character's entity,
  any way, deletes the character.

## Characters in JSON

A character can be data, like a scene's meshes: a `*.character.json` asset (the debugger's
[Create form](hub:features/debug-suite#physics-objects) writes one, or write it by hand), placed
by a scene JSON's `characters`. The app's `beakedRunner`:

<<< src/app/characters/beakedRunner.character.json

- **`controller`:** its kind and params. `DYNAMIC_CHARACTER`'s are `bodyPlan` (a registered body
  plan's id, `HUMANOID_CAPSULE` without one) and `config`, the configuration's keys over the
  defaults. The schema checks each key and its range, so a misspelt key fails the gather.
- **`brain`** (optional): a kind and its params.
  - A player brain's `bindings` is `"default"` (the engine's keyboard and gamepad set,
    [`DEFAULT_DIRECTIONAL_BRAIN_BINDINGS`](api:DEFAULT_DIRECTIONAL_BRAIN_BINDINGS) and
    [`DEFAULT_TANK_BRAIN_BINDINGS`](api:DEFAULT_TANK_BRAIN_BINDINGS)), the bindings themselves, or
    `inputMap` with an input map JSON's id in its place. A `bindings` brain's map is the scene's.
  - A `CAMERA_RELATIVE` brain's `cameraEntityId` is the camera's app id, looked up when the
    character spawns: a missing one is logged and the character gets no brain.
- **`visual`:** a registered visual factory and its params (`{ factory, params }`), or a mesh
  JSON's or an imported asset's id (`{ mesh, material? }`). An import's pieces are spawned as one
  group, `material` replacing theirs; a mesh JSON with physics, a merge or a material of its own
  fails the gather.
- **`worldBounds`** (optional): `DELETE` or `DISABLE` when it leaves the
  [world bounds](#falling-out-of-the-level). A respawn's callback stays code.
- **`animation`** (optional): `{ graph, clipSets? }`, the ids of an animation graph and its clip
  sets, for a visual that's an imported asset with a skeleton. The scene's load puts the visual on
  the graph, and the character fills its Facts (its speed, the landings): see
  [A character on a graph](hub:features/animation#a-character-on-a-graph). The gather adds the
  graph and the sets to the scene's lists, and fails when a slot the graph plays has no clip.
  Its `lod` (optional) is the visual's [animation LOD](hub:features/animation#animation-lod): a
  def of its own, or `"NONE"` to pose it every frame whatever the app's (the player's character,
  which the camera follows, when `AppConfig.animation.lod` slows the crowd down).

A scene places them in its `characters`:

```json
"characters": [
  { "id": "runner", "character": "beakedRunner", "position": { "x": 0, "y": 1, "z": 4 } },
  {
    "id": "scout",
    "name": "Scout",
    "character": "beakedRunner",
    "position": { "x": 4, "y": 1, "z": 4 },
    "rotation": { "x": 0, "y": 1.57, "z": 0 },
    "brain": { "kind": "WORLD_FIXED", "params": { "inputMap": "player", "runMode": "HOLD" } }
  }
]
```

- **`id`** is the character's, unique in the scene (its visual's app ids are named after it).
  `character` is an asset's id, or the asset written inline. `position` and `rotation` (Euler XYZ,
  radians) are where its body's centre starts and which way it faces (the rotation's yaw).
- **`brain`** replaces the asset's whole, and `null` takes it away. Several characters can name
  one asset.
- **A save entry:** an asset's [`__saveData`](hub:features/scenes-and-assets#per-scene-overrides)
  entry for a scene changes it there. A controller of the same kind merges its params and its
  config key by key, which is how the debugger saves a character's tuned config.

### Made in the load

A scene's characters are made inside its load, so they start the same way on every visit:

- **Before the scene code** (`assetsLoaded`): each controller kind's code loads, and each
  character's visual is made, in the list's order. The scene code finds them by their app ids
  (`beakedCapsule`'s root is `characterVisual-<id>`, and its entity becomes the character's).
- **After the JSON's meshes** (`objectsCreated`): each body, in the list's order, after the scene
  code's bodies. Physics waits for them and their controllers before its first step.
- **What can't be made** (an unknown kind, a visual factory nobody registered, params a kind's
  schema refuses) is logged naming the scene and the character, and left out.

The app's `characterCourse` makes its stations and its player so: its scene code builds the lanes,
then puts the follow camera on the player's visual.

### Your kinds in JSON

A character asset names code by id, registered from a feature's install (the app's is
`AppECSPlugins.ts`):

- **A visual:** [`registerCharacterVisualFactory`](api:registerCharacterVisualFactory). The
  factory gets the visual's params and `{ characterId, height, radius, sceneId }`, and resolves
  with the visual's root `Object3D`, made with an entity of its own. The app's `beakedCapsule`
  loads its module with the first character that uses it:

  ```ts
  registerCharacterVisualFactory('beakedCapsule', async (params, context) =>
    (await import('./app/shared/characterVisual')).createBeakedCapsuleVisualAsync(params, context)
  );
  ```

- **A body plan:** [`registerCharacterBodyPlan`](api:registerCharacterBodyPlan). `character()`
  registers `HUMANOID_CAPSULE`.
- **A brain or controller kind's params:** the gather checks only the engine's kinds; an app
  kind's params pass through as they are. Give the kind a zod schema with
  [`registerCharacterBrainParamsSchema`](api:registerCharacterBrainParamsSchema) (or
  [`registerCharacterControllerParamsSchema`](api:registerCharacterControllerParamsSchema)) from
  your debug module, and the spawn and the Create form check its params in the debug env.

## Player brains

A player brain reads an [action map](hub:features/input) and writes the character's intent from
it once per physics step: an input map JSON's (`inputMap`, its id), which a scene JSON names in
`inputMaps` so the load creates it, or one of its own (`<characterId>:input`) built from its
`bindings`. The engine registers three:

| Brain             | Its movement actions                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------- |
| `TANK`            | `turn` left and right, and `forward` along the facing.                                      |
| `WORLD_FIXED`     | `move` north, south, west and east (8 directions with diagonals); it turns toward its move. |
| `CAMERA_RELATIVE` | Like `WORLD_FIXED`, with up along the camera's view on the ground.                          |

Every player brain also has `jump`, `run` and `crouch`. `runMode` and `crouchMode` choose whether
their bindings toggle or must be held. Bindings can be keys, a gamepad's sticks and buttons, or
both: the app's gym gives its `TANK` player both. The map is in the `GAMEPLAY` context, so the
character stands still while the debug camera is on or an editor view is open.

```ts
brain: { kind: 'WORLD_FIXED', params: { inputMap: 'player', runMode: 'HOLD' } },
```

- **`inputMap`**, an input map JSON's id, is the usual one. The map must have the brain's
  movement actions (`move`, or `turn` and `forward`), and its `jump`, `run` and `crouch` are
  `BUTTON`s when it has them (one it lacks reads idle). The ids are typed: only a declared map
  that fits the brain compiles, and the brain throws at its creation when the map isn't there
  (the scene JSON doesn't name it in `inputMaps`).
- The map is active in the scenes whose JSON names it (in every scene when none does), and the
  brain neither owns nor deletes it: it finds the map by its id at each step, so a scene's next
  load, which makes the map anew, reaches it.
- Its actions are on a [help view](hub:features/input#help-views) like any input map JSON's, a
  rebind there (or the map's `setBindings`, through [`getActionMap`](api:getActionMap)) moves
  the character from its next step, and [saved rebinds](hub:features/input#saved-rebinds) apply to
  it.
- **`bindings`** gives the brain a map of its own, `<characterId>:input`, made from them and
  deleted with the brain. It's `listed: false`, so no help view lists it: for bindings only known
  at runtime. It takes the scene's `sceneId`, for a character that goes with its scene: its map
  is then active only while the scene is current. Leave it out for a character that lives across
  scenes.

The two directional brains turn the character to face its move (they set the controller's
`turnToMoveDirection`), and by default keep turning it in place after the move stops, until it
faces the last direction it moved in: a tap of a key turns it all the way round.
`turnToLastMoveDirection: false` in the brain's params turns that off. The brain's params are
the defaults of the controller's keys of the same names, checkboxes in the state window: the
brain finishes the turn only while the controller has both `turnToMoveDirection` and
`turnToLastMoveDirection` on, so unchecking either stops it at once.

[`setCharacterBrain`](api:setCharacterBrain) switches a character's brain at runtime (a
cutscene, a possession, a disconnected player handed to an AI), or takes it away with `null`.

## Your own brain

A brain is whatever decides what the character wants: an AI, a script, a network peer. Add its
kind to `CharacterBrainKinds` with its params, then register its factory with
[`registerBrainKind`](api:registerBrainKind) from a feature's install (the app's is
`AppECSPlugins.ts`):

```ts
import { registerBrainKind } from 'aekasha/character';

declare module 'aekasha/character' {
  interface CharacterBrainKinds {
    HOPPER: { everySteps?: number };
  }
}

registerBrainKind('HOPPER', (params) => ({
  kind: 'HOPPER',
  think: (intent, step) => {
    intent.moveForward += 1; // A move lasts one step: write it every step
    if (step % (params.everySteps ?? 60) === 0) intent.jump = true;
  },
}));
```

Then `brain: { kind: 'HOPPER', params: { everySteps: 30 } }`{ts} gives it to a character. A
brain is plain data, `{ kind, params }`, so a save or a network message can rebuild it.

- `think(intent, step, dt)` runs once per physics step. It writes the intent and never touches the
  body.
- Count time in steps (`step`, and `dt` to turn milliseconds into steps), not with the clock, and
  draw random numbers from [`getRandomStream`](api:getRandomStream): the brain then decides the
  same way on every visit.
- Add to the moves and the turn rather than overwrite them: code may write the same intent.
- `dispose` runs when the brain is switched out or its character is deleted (a player brain
  deletes its action map there).

The app's gym has one, `GYM_DUMMY` (`thirdPersonGymScene/GymDummyBrain.ts`): every second it
jumps and switches between walking forward and turning, counted in steps.

## Driving it from code

The controller moves the character only by its intent, read once per physics step. A brain
writes it; so can code without a brain, from an `APP_PHYSICS_STEP` system:

```ts
const { intent } = await createDynamicCharacter({ id: 'guard', visual: guardMesh });

world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, 'guardBrain', () => {
  intent.moveForward = 1; // A move and a turn last one step: write them every step
  intent.turn = 0.5; // -1..1, positive turns left
  if (shouldJump) intent.jump = true;
});
```

`moveX` / `moveZ` move in world directions, `moveForward` and `turn` relative to the facing,
`faceYaw` turns it to face a direction, and `run` and `crouch` stay set until you change them.

## Movement

[`CharacterMovementConfig`](api:CharacterMovementConfig) is the part of the configuration every
character controller takes by the same names, so a brain's defaults or a game's tuning works on
any of them:

| Key                    | Default | What it does                                                                                                                                    |
| ---------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `jumpGraceTime`        | 0       | Coyote time: how long (ms) after walking off walkable ground the character can still jump, once. 0: only from the ground.                       |
| `airControl`           | 0.6     | How much of the ground acceleration it has in the air, 0..1. 0 keeps the velocity it took off with (it still turns), 1 steers as on the ground. |
| `crouchHeight`         | 1.2     | Its height crouched (m), from the bottom of the body to its top.                                                                                |
| `crouchTransitionTime` | 250     | How long (ms) crouching down or standing up takes.                                                                                              |

`airControl` was `inTheAirDiminisher`, which still works until engine 7.0.0: a `config` naming
it writes `airControl`, with a warning once per page load.

## Jumps and trampolines

A jump sets the character's vertical speed to the same value every time (`jumpAmount` over the
body's mass): a box rebounding under it never makes a jump higher. A moving platform's vertical
speed is added, so a jump from a rising lift goes as high relative to the lift. There's no jump
from ground too steep to walk (steeper than `maxWalkableAngle`), and no grace jump after sliding
off one.

A trampoline is any body whose user data has `jumpMultiplier`: a jump from it leaves that many
times as fast (1.41 goes about twice as high). Standing on several, the largest counts. Landing
on it without jumping bounces only by its collider's restitution.

```ts
await createPhysicsEntity({
  colliders: { type: 'BOX', hx: 1, hy: 0.1, hz: 1 },
  body: {
    rigidType: 'FIXED',
    translation: { x: -10, y: 0.1, z: 3.5 },
    userData: { jumpMultiplier: 1.41 },
  },
  target: padEntityId,
});
```

The controller reads two other flags from the body under it: `isStairs` (a ramp collider over
steps: walkable, no sliding on it) and `isMovingPlatform` (the toolkit's
[`createMovingPlatform`](api:createMovingPlatform) sets it: the character rides the platform).

## Crouching

The intent's `crouch` (a player brain's `crouch` action) leans the humanoid capsule forward along
the facing, about its bottom sphere's centre, until its top is at `crouchHeight`, over
`crouchTransitionTime`. It moves back a little as it leans so it keeps its balance:
`crouchBalance` (0..1, default 0.5) is the share of the lean's forward reach it takes back
(0: the feet stay and the body bows over them; 1: its middle stays over where it stood).
`crouchHeight` and `crouchBalance` size the body, so they're read when the character is made.
While crouching, the character moves at the crouch speed and doesn't jump.

Letting go of crouch where the standing capsule doesn't fit (under a low roof) keeps the
character crouched: `state.isCrouchBlocked` is true, and it stands up once there's room. In the
worker targets that check is a step late, like the controller's other casts. The controller's
`state.crouchBlend` is how far the crouch has gone, 0 standing to 1 crouched.

The controller leans only the colliders: the visual is yours. The body plan's `getCrouchPose`
gives the pose at a blend as a [`CharacterCrouchPose`](api:CharacterCrouchPose): a `rotation`
about a `pivot`, then a `translation`, in the body's space (a point at rest at `t` goes to
`pivot + rotation × (t − pivot) + translation`). The example leans its capsule mesh by it every
frame the blend has changed, while the capsule is shown:

<<< src/app/examples/character/exampleCharacter.ts#crouch-pose

The app's test characters do the same with a pivot node, easing it at the crouch's speed per
frame ([`characterVisual.ts`](repo:src/app/shared/characterVisual.ts)). A skinned character
crouches by its animation instead, without the lean: the toolkit's locomotion graph plays its
crouch clip at `crouchBlend` (see [An animated character](#an-animated-character)), and its
crouched pose fits inside the leaned capsule. A body plan of your own without `getCrouchPose`
crouches by swapping its `MAIN` collider for a `CROUCH` one at once.

## Falling out of the level

A character is a dynamic body, so a scene's
[world bounds](hub:features/physics#world-bounds) apply to it: by default a character that falls
out is deleted with its entity. Give a player a respawn with the `worldBounds` option, which takes
what [`setEntityWorldBounds`](api:setEntityWorldBounds) does:

```ts
const player = await createDynamicCharacter({
  id: 'player',
  visual: playerMesh,
  // The scene's kill height, and a respawn instead of the delete
  worldBounds: {
    action: 'CALLBACK',
    onExit: ({ world, entityId }) => {
      const body = world.getRigidBody(entityId);
      body?.setTranslation(checkpoint, true);
      body?.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body?.setEnabled(true);
    },
  },
});
```

`{ ignore: true }` leaves the character to your own fall handling. A character made from data
takes them too: `createCharacterOfKind`'s `worldBounds`, and a
[character asset's](#characters-in-json) `worldBounds` (`DELETE` or `DISABLE`).

## Controllers

The controller moves the body. Each physics step runs, in this order: your `APP_PHYSICS_STEP`
systems (order 0 by default), every character's brain (order -5), then every character's
controller (order -10). So what code writes to an intent in its step applies in that step, and a
brain sees it.

A controller ([`ActorController`](api:ActorController)) has a `kind` and a
`tick(dt, intent, step)`, run once per physics step with the step index as its clock: it reads
the intent, moves the body and clears the intent's per-step fields. **Only the tick writes the
body.** Collision callbacks and sensors record what happened, and the next tick applies it, so a
step's outcome doesn't depend on when an event arrives. The dynamic controller
([`DynamicCharacterController`](api:DynamicCharacterController), kind `DYNAMIC_CHARACTER`) is the
engine's. Its `state` is what the tick writes, `config.values` the live configuration (with
`config.onChange` for edits from outside), and `internal` the tick's memory between steps.

Characters can be made from data too:
[`createCharacterOfKind`](api:createCharacterOfKind) takes a controller kind with its params, a
brain spec, and where it starts (`position`, `rotation`) with its `worldBounds`, and resolves with
the character once it exists. That's what rebuilds a character from a save or a network message,
and what a scene's [JSON characters](#characters-in-json) are made with. A controller of your own is a kind added to
`CharacterControllerKinds` and registered with
[`registerControllerKind`](api:registerControllerKind): its factory makes the body with
[`createCharacter`](api:createCharacter) and sets the character's `controller`.

### What the animation reads of a controller

An [animation graph](hub:features/animation#a-character-on-a-graph) on a character reads its
controller by these names, so a controller of your own that reports them drives the same graph,
its feet included:

- **`state`:** `position`, `velocity` and `relVelocity`, `charRotation`, `isGrounded`,
  `isRunning`, `isCrouching`, `crouchBlend` and `isCrouchBlocked`, `groundNormal` (the ground's
  normal under the body), `locomotionState` and the [motion facts](#motion-facts).
- **`config.values`:** `height` and `radius` (the visual's mount), and under
  [`DynamicCharacterConfig`](api:DynamicCharacterConfig)'s names `maxVelocity`,
  `runningMultiplier`, `crouchingMultiplier` and `accumulateVeloPerInterval` (the speed asked and
  the distance to a stop) and `tumblingGroundSpeedThreshold`. A key the config lacks reads 0.
- **`probes.floorRay`** ([`CharacterCastRecord`](api:CharacterCastRecord)), the floor under the
  body: `resolvedAtStep` (-1 until its first result), `isHit`, `point`, `distance` and
  `maxDistance`. The floor is the plane through `point` along `state.groundNormal`: where a
  `height: 'GROUND'` visual stands, the floor of a `FOOT_IK` or `LIMB_CLAMP` on `floor: 'RAY'`
  (and of a casting one's foot whose rays miss), and the `groundGap` and the fall's Facts. Without
  it, those see no floor.
- **Its colliders' groups:** a `FOOT_IK` on `floor: 'CASTS'` leaves every character out of its
  rays by the `CHARACTER` group, so put your body's colliders in
  [`CHARACTER_COLLISION_GROUPS`](api:CHARACTER_COLLISION_GROUPS) as the dynamic controller does,
  else the feet stand on their own capsule. Cast your floor ray with the same groups, so it sees
  what the body touches ([Reserved groups](hub:features/physics#reserved-groups)).

## Its state

The controller reports what the character is doing as a locomotion state: `IDLE`, `WALK`,
`RUN`, `CROUCH`, `CROUCH_WALK`, `JUMP`, `FALL`, `SLIDE`, `TUMBLE` or `GET_UP`, for animations
and sounds. Listen with `onLocomotionStateChange` (an option of `createDynamicCharacter`) or
[`onLocomotionStateChange`](api:onLocomotionStateChange) by id: both listen to one character on
the [event channel](hub:features/events) `character.locomotionState`, which
[`onEvent`](api:onEvent) hears for every character. Its listeners are told in the physics step
that changed the state, so they're in the simulation: one may write the character's intent, never
its body.

[`setControlMode`](api:setControlMode) with `PHYSICS_ONLY` hands the body to physics, for a
ragdoll or a knock-back, and `CONTROLLED` takes it back.

## Motion facts

Animation, sounds and effects run every frame, while the controller works in physics steps:
several steps can happen in one frame, and the intent's moves and turn are cleared after each one.
So the controller's `state` also keeps what its last steps saw, its
[`CharacterMotionFacts`](api:CharacterMotionFacts), which any character controller fills:

- **`lastIntent`:** the intent as the last step read it (`moveX`, `moveZ`, `moveForward`, `turn`,
  `run`, `crouch`), before the clear: a move input shows here before the body has sped up.
- **`yawRate`:** how fast the character turns by itself, rad/s, positive to the left, smoothed
  over about 0.1 s. A moving platform's spin isn't in it (the body's angular velocity reads about
  0: its rotations are locked while the controller moves it).
- **`locomotionStateStep`:** the physics step `locomotionState` last changed in, so the time in a
  state is the steps since then.
- **`events`:** the last step events, a ring of 16, oldest overwritten first:

  - `TAKE_OFF`: a jump, in the step it was applied, with the vertical speed it set.
  - `LAND`: touching the ground from a jump or a fall, with the vertical speed before the touch
    (below 0), a hard landing that tumbles too. A step down too short to change the state to
    `FALL` isn't one.
  - `STATE_ENTERED`: the locomotion state changed, with the new state.

  Each event has its `step` (the physics step it happened in), its `verticalSpeed` and the
  `state`.

The ring's items are reused: a reader keeps the count it read up to (`written`) and reads the
events since with [`getCharacterStepEvent`](api:getCharacterStepEvent), which answers null for
one already overwritten (more than 16 events since the last read, a long frame):

```ts
import { createDynamicCharacter, getCharacterStepEvent } from 'aekasha/character';

const { controller } = await createDynamicCharacter({ id: 'player', visual: playerMesh });
let lastRead = controller.state.events.written;

// In APP_RENDER_SYNC (or any frame code): what happened since the last frame
world.addSystem(ECSSystemStage.APP_RENDER_SYNC, 'landingDust', () => {
  const { events } = controller.state;
  for (let seq = lastRead; seq < events.written; seq++) {
    const event = getCharacterStepEvent(events, seq);
    if (event?.type === 'LAND' && event.verticalSpeed < -6) spawnDust(controller.state.position);
  }
  lastRead = events.written;
});
```

- Copy the fields you keep: the item is written over by a later event.
- Physics draws the body a little behind its last step (it interpolates between the last two), so
  frame code can see an event slightly before the body is shown doing it. The
  [animation graph](hub:features/animation#a-character-on-a-graph) reads them through its
  character Facts, which wait for the drawn body: its `land` trigger fires in the frame the feet
  touch down.

The same events are told on the [event channel](hub:features/events) `character.stepEvent` once
the drawn body reaches the step each happened in, so a listener needn't keep a count or wait for
the drawn body itself:

```ts
import { ComponentType, getECSWorld, getEventChannel, onEvent } from 'aekasha';

// Dust where the player lands: told in the frame its body is drawn touching down
onEvent(
  getEventChannel('character.stepEvent'),
  (event) => {
    if (event.type !== 'LAND' || event.verticalSpeed > -6) return;
    const body = getECSWorld().getComponent(event.entityId, ComponentType.OBJECT3D)?.value;
    if (body) spawnDust(body.position);
  },
  { entityId: playerEntityId, untilSceneExit: true }
);
```

- The event ([`CharacterShownStepEvent`](api:CharacterShownStepEvent)) has the character's
  entity and object, the event's `type`, `step`, `verticalSpeed` and `state`. It's borrowed: copy what
  you keep.
- It's told in `APP_RENDER_SYNC` among the pose producers: the body is where it's drawn, this
  frame's bones not posed yet. A listener hears the events from its add on; after a long frame,
  what the ring of 16 still holds.
- The [events example](hub:examples/events) raises its dust this way.
- They're for the presentation. Code that acts in the simulation reads the controller in a step
  (`APP_PHYSICS_STEP`) or listens with `onLocomotionStateChange`.
- None of it moves the body: reading or ignoring them changes nothing in the simulation.

## An animated character

A character's visual can be an animated model on an
[animation graph](hub:features/animation#the-animation-graph): the character fills the graph's
Facts from its state and motion facts each frame (its speed and direction, the crouch, the
landings, the floor ahead), and the graph mounts the model on the body, scaled to its height.
The toolkit's [humanoid locomotion graph](hub:features/animation#humanoid-locomotion) plays
starts, stops, turns, the crouch, jumps, landings, slides, tumbles and getting up for any model
with the humanoid roles.

- **In JSON:** a character asset's `animation` names the graph and its clip sets (see
  [Characters in JSON](#characters-in-json)).
- **In code:** spawn the model as a group, make it the character's visual, then
  [`setAnimationGraphAsync`](api:setAnimationGraphAsync) on the character's entity with its
  `character` (see [A character on a graph](hub:features/animation#a-character-on-a-graph)).
- **Its feet on the ground:** the toolkit's graph casts rays under each foot, so the feet stand
  on steps and rocks the capsule rides over. On stairs whose capsule walks a ramp, give the steps
  under it to the feet alone (physics' [reserved groups](hub:features/physics#reserved-groups)); a
  hand or a head in a tumble or a get-up is kept out of the floor too
  ([Pose modifiers](hub:features/animation#pose-modifiers)).
- **The player at full rate:** with an app-wide animation LOD, give the player's visual
  `'NONE'` ([`setAnimationLod`](api:setAnimationLod), or its asset's `animation.lod`), so the
  character the camera follows is never posed at a lower rate.
- **Two looks on one body:** the [Character example](hub:examples/character#the-second-look) keeps its capsule
  and the mannequin in one visual root and shows one at a time; the hidden one costs nothing.
- **What it does with its hands:** an item on a
  [bone](hub:features/animation#bones-sockets-and-attachments), a gun that
  [follows its target](hub:features/animation#aiming) while the legs walk, and
  [actions](hub:features/animation#actions) (a shot, a reload) your code asks for and hears the end
  of. The [Armed character example](hub:examples/armed-character) has them all.

The animation never moves the body: the controller's path is the same with any visual, so a
scene keeps its [determinism](#determinism) whichever look a character has. The model can part
from the body for a while (a turn in place, a get-up, standing on the floor while the capsule
hops down a slope); the colliders stay the capsule.

## Debugging characters

The drawer's Characters tab lists them. A character's state window shows its live data, grouped
and formatted, with freeze and copy. Its configuration can be edited live, with undo, and is kept
over reloads per scene. Its gizmos draw what the controller decides from (velocity, facing, the
ground normal, the floor ray, the wall cast, a trail) and its body capsule as the crouch poses
it (red while standing up is blocked), and can be pinned to stay after the window closes.

- **Its JSON:** a character's edit window shows where it came from, with links to its asset's
  file and its entry in the scene JSON.
- **Its motion facts and animation:** the state window shows `lastIntent`, `yawRate` and the
  newest events with their ages, flashing when one comes; for a character on an animation graph,
  an Animation section follows (see [Debugging](hub:features/animation#debugging)).
- **Saving the config:** the Æ menu's Save writes a JSON character's edited config into its
  asset's entry for the scene ("Character config"), and the page reloads with it. A character
  made in code, written inline or sharing its asset with another of the scene's characters isn't
  saved: its state window's "Copy changes" copies the edits.
- **A new one:** the tab's **Create** button makes a
  [character asset](hub:features/debug-suite#physics-objects) and adds it to the scene where the
  debug camera looks.

## Determinism

On `MAIN_THREAD`, a scene with characters simulates the same way on every visit, given the same
input (see [Physics](hub:features/physics#deterministic-scene-loads)):

- The controller's clock is the step index. Its durations stay in milliseconds in the
  configuration (`jumpCooldown: 100`) and are counted as whole steps: 100 ms is 6 steps at 60
  steps a second.
- Its random numbers (a tumble's direction) come from the seeded stream `character:<id>`, which
  every scene load restarts.
- Its floor and wall probes are synchronous casts, used in the step that fires them.
- Player brains read their actions as sampled right before the step, so a key press lands on one
  step whatever the frame rate.
- A scene's [JSON characters](#made-in-the-load) are made inside its load, in their order, before
  its first step.

::: warning Not yet in WORKER_THREAD mode
With the worker, the controller still ticks on the main thread against the worker's last
snapshot, and its casts answer a frame or more later. The characters then depend on frame timing.
:::

::: dev-only Recorded input runs
`yarn verify:scenes` plays a scene's input script (`devTools/verify/inputs/<sceneId>.json`:
key events by step) through the test bridge and compares a hash of every character's path with
its baseline, on `MAIN_THREAD`. The gym has one: it walks, runs, crouches, jumps and tumbles both
players through the course.
:::

Besides the [example](hub:examples/character), the app's `thirdPersonGymScene` (an obstacle
course with moving platforms, two players and a character driven by a brain of its own),
`topDownTestScene` (a `WORLD_FIXED` player among hills and props) and `characterCourse` (a lane
per behaviour: ledges, steep slopes, a box stack, a trampoline, coyote and air gaps, crouch
tunnels and corners, each with a scripted character, and a player at its entrance) are the ones
to try: open them with `?isDebug=true&startScene=<id>`.

## Key APIs

- [`createDynamicCharacter`](api:createDynamicCharacter) and
  [`deleteCharacter`](api:deleteCharacter).
- [`getCharacterById`](api:getCharacterById) and [`getCharacters`](api:getCharacters).
- [`setControlMode`](api:setControlMode) and
  [`onLocomotionStateChange`](api:onLocomotionStateChange) with
  [`CharacterLocomotionStateEvent`](api:CharacterLocomotionStateEvent).
- Motion facts: [`CharacterMotionFacts`](api:CharacterMotionFacts),
  [`CharacterStepEvents`](api:CharacterStepEvents), [`CharacterStepEvent`](api:CharacterStepEvent)
  and [`getCharacterStepEvent`](api:getCharacterStepEvent); the shown ones,
  [`CharacterShownStepEvent`](api:CharacterShownStepEvent).
- [`setCharacterBrain`](api:setCharacterBrain) and [`registerBrainKind`](api:registerBrainKind);
  [`ActorBrain`](api:ActorBrain) and [`CharacterIntent`](api:CharacterIntent).
- [`createCharacterOfKind`](api:createCharacterOfKind) and
  [`registerControllerKind`](api:registerControllerKind); [`ActorController`](api:ActorController).
- [`createCharacter`](api:createCharacter): the base a controller builds on, for writing your own;
  [`CharacterProbes`](api:CharacterProbes) and [`CharacterCastRecord`](api:CharacterCastRecord),
  its `probes` (the floor ray the animation reads).
- Characters in JSON: [`registerCharacterVisualFactory`](api:registerCharacterVisualFactory),
  [`registerCharacterBodyPlan`](api:registerCharacterBodyPlan) and
  [`registerCharacterBrainParamsSchema`](api:registerCharacterBrainParamsSchema).
- [`CharacterMovementConfig`](api:CharacterMovementConfig) and
  [`DynamicCharacterConfig`](api:DynamicCharacterConfig); [`CharacterBodyPlan`](api:CharacterBodyPlan)
  and [`CharacterCrouchPose`](api:CharacterCrouchPose).

## Read more

- [Physics](hub:features/physics), which characters are built on.
- [Scenes and assets](hub:features/scenes-and-assets): the asset JSONs and the scene lists.
- [Input](hub:features/input): the action maps the player brains read.
- [Animation](hub:features/animation#a-character-on-a-graph): a character's animation graph.
- [Events](hub:features/events): the characters' channels and when they're told.
- The API reference: [`aekasha/character`](hub:documentation/aekasha/character).

::: claude-md
:::
