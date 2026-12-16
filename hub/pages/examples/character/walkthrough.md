## The level

Plain blocks, each a mesh with a `FIXED` box body of the same size, plus a ramp and stairs:

<<< src/app/examples/character/exampleCharacter.ts#character-level

- [`createPhysicsEntity`](api:createPhysicsEntity) attaches each body to its mesh's entity, as in
  the [physics example](hub:examples/physics). The level starts every create, then awaits them
  together: each sends its body before it awaits anything, so the bodies are still made in the
  order the code asks for them, and a scene simulates the same on every visit. Blocks of one size share a geometry, and blocks of
  one colour a material: their ids carry the size and the colour.
- The ramp is a tilted block. The controller walks up slopes to `maxWalkableAngle` (45° by
  default) and slides down steeper ones.
- The stairs are drawn only. A capsule pushed against a step's edge catches on it, so the body
  walks up one smooth slope under the steps instead: a hidden `FIXED` body through the middle of
  each step.
- The red pad is a trampoline: its body's `userData` has `jumpMultiplier: 1.41`, so a jump from
  it leaves 1.41 times as fast and goes about twice as high, up onto the 2 m block next to it,
  which a jump from the ground can't reach. Landing on the pad without jumping doesn't bounce.
- The green ledge East of the ramp's platform is 2.5 m away: run off the platform's edge and press
  Space a moment late, and the jump still goes (`jumpGraceTime`, below). It's 2 m tall, so a jump
  from the ground in the gap can't get onto it.
- The tunnel's roof is 1.4 m up: the character (1.6 m tall) goes under it crouched (1.2 m).

## The look

<<< src/app/examples/character/exampleCharacter.ts#character-visual

The controller never reads the visual: it moves whatever `Object3D` it gets, here a group with
a capsule of the body's default size (1.6 m tall, 0.5 m radius) and a nose in it. At a yaw of 0
a character faces +X, so that's where the nose goes. The capsule and the nose are made outside
the scene (`doNotAddToScene`): the nose goes into the capsule, so it turns with it, and the
capsule into the group ([`createGroupEntity`](api:createGroupEntity)), which the body moves, so
the capsule can lean in it when the character crouches (below). The group holds the second look
too, the mannequin ([The second look](#the-second-look)).

## The character

<<< src/app/examples/character/exampleCharacter.ts#dynamic-character

<<< src/app/examples/character/exampleCharacterPlayer.inputMap.json

- [`createDynamicCharacter`](api:createDynamicCharacter) makes the visual's entity a character,
  with the default body plan (`HUMANOID_CAPSULE`).
- `config` sets two keys over the defaults
  ([`CharacterMovementConfig`](api:CharacterMovementConfig), which every character controller
  takes): `jumpGraceTime` lets a jump go up to 150 ms after the character has walked off a ledge
  (coyote time; 0 by default, a jump only from the ground), once; `airControl` is the share of
  the ground acceleration it has in the air, 0.3 here against the default 0.6, so a jump mostly
  keeps the speed it took off with (0 can't steer at all after the take-off, only turn; 1 steers
  as on the ground).
- `worldBounds` respawns the character at the start when it falls below the scene's kill height
  (`"worldBounds": { "min": { "y": -20 } }` in the scene's JSON), eg. after jumping over the low
  wall from a block. Without it, a character that falls out is deleted with its entity. See
  [Falling out of the level](hub:features/characters#falling-out-of-the-level).
- The brain, `WORLD_FIXED` ([`WorldFixedBrainParams`](api:WorldFixedBrainParams)), moves the
  character in world directions: up is North (-Z). It reads the input map JSON its `inputMap`
  names, `exampleCharacterPlayer.inputMap.json`: `move` has two keyboard bindings, and the one
  pushed furthest wins. The scene JSON names the map in `inputMaps`, so the scene load creates it
  before the scene file runs, active only while this scene is current (the character goes with
  the scene: its exit deletes it), and a help view or a settings screen finds the player's
  controls in it. The map belongs to the `GAMEPLAY` context, so the keys do nothing while the
  debug camera is on or an editor view is open.
- `runMode: 'HOLD'` runs while Shift is held; crouching keeps the default, `TOGGLE`.
- The directional brains turn the character to face its move, and by default keep turning it in
  place after the keys are let go, until it faces the direction it last moved in
  (`turnToLastMoveDirection`): a tap of a key turns it all the way, and a diagonal let go a step
  or two apart (W first, then D) still ends on the diagonal. `turnToLastMoveDirection: false` in
  the brain's params turns it off: the character then turns only while it moves. The state
  window (the debugger's Characters tab) has both as checkboxes, `turnToMoveDirection` and
  `turnToLastMoveDirection`.
- The character starts where its body is put, with `setTranslation`.

The brain reads the keys once per physics step and writes the character's intent, which the
controller reads next. See the [characters](hub:features/characters#player-brains) feature for
the other brains and for driving a character from code.

## The crouch

<<< src/app/examples/character/exampleCharacter.ts#crouch-pose

Crouching (C) leans the body's capsule forward about its bottom sphere's centre until its top
is at `crouchHeight` (1.2 m), and moves it back a little so it keeps its balance, over
`crouchTransitionTime` (250 ms); standing up leans it back. Under the tunnel's roof the character
stays crouched when C is pressed again: it stands up once the standing capsule fits, out of the
tunnel.

The controller leans only the colliders. `followCrouchPose` leans the capsule mesh the same way:
the body plan's [`getCrouchPose`](api:CharacterBodyPlan) gives the pose at the controller's
`state.crouchBlend` (0 standing, 1 crouched) as a [`CharacterCrouchPose`](api:CharacterCrouchPose),
a turn about a pivot and a move, which the system applies to the capsule in its group. It runs
in `APP_RENDER_SYNC`, among the pose producers, so the camera rig reads the pose of the frame
it's drawn in, and the scene's exit removes it. While the capsule is hidden (the mannequin's look,
below) it does nothing, keeping its last blend, so the first frame the capsule is shown again
catches up. The controller's `probes` hold the body plan and
its dimensions; read them, never write them.

## The second look

The switch under the HUD's line (or V) shows the toolkit's Ækasha mannequin in place of the
capsule, on the toolkit's [humanoid locomotion](hub:features/animation#humanoid-locomotion)
graph: it starts, stops, turns in place, crouches, jumps and lands as the body does.

<<< src/app/examples/character/exampleCharacter.ts#character-mannequin

- **One character, two visuals.** The mannequin goes into the same visual root as the capsule,
  so the body moves both, and the switch shows one and hides the other. The body, the brain and
  the camera never change: switching mid-walk keeps the path, and no visual is swapped in the
  character.
- [`spawnImportedAsset`](api:spawnImportedAsset) with `group: true` puts the model's pieces in a
  group, the animated instance's root, which `root.add` moves into the visual's root, hidden.
- [`setAnimationGraphAsync`](api:setAnimationGraphAsync) puts it on the graph by id, with the
  toolkit's clip set, and with `character` the character's state fills the graph's Facts each
  frame (its speed, its move, the crouch, the landings). The graph mounts the model on the body
  by itself: down half the capsule's height, its +Z turned to the body's +X, scaled from its
  1.82 m to the capsule's 1.6 m.
- **The hidden look costs nothing.** A hidden graph isn't evaluated, and shown again it settles
  straight into what the character is doing then; the capsule's crouch pose waits the same way.
- The same graph has an upper body: the [Armed character example](hub:examples/armed-character) puts a
  pistol in its hand.
- The mannequin crouches by its crouch clip at the controller's `crouchBlend`, the clip as fast as
  the capsule, and its crouched pose fits inside the leaned capsule: it doesn't lean.

The scene's JSON lists the model, its material, the graph and its clip set:

<<< src/app/examples/character/exampleCharacter.scene.json

A scene's load fetches every import its data lists, and none later, so the mannequin and the
clip libraries the clip set names (which the gather adds to the scene's imports) load with the
scene, about 1.9 MB, while the capsule is the look; the graph's code loads with its first call.
The data holds only the ids: nothing is added to the first download.

<<< src/app/examples/character/exampleCharacter.ts#look-switch

- The switch is the UI kit's [`createSegmentedControl`](api:createSegmentedControl), bound to
  `settings.look`, in a row of its own under the HUD's line: the panel lets the pointer through to
  the game, and the row takes it back.
- **The key and the pointer take one path:** the input map's `look` action (V, in the map above)
  calls the switch's `setValue`, which calls its `onChange`, as a click does.
- **The keys stay the game's.** After a click the focus would stay on the switch, and the arrow
  keys (which move the character) would pick its segments. So a pick with the pointer drops the
  focus once its click is done; a switch reached with Tab keeps it, with its arrows.
- `?exampleCharacterLook=mannequin` in the URL starts with the mannequin.

<<< src/app/examples/character/exampleCharacter.ts#character-looks

## The camera

<<< src/app/examples/character/exampleCharacter.ts#follow-camera

[`createFollowObjectCameraRig`](api:createFollowObjectCameraRig) moves the camera toward the
character plus `offset`, smoothed, once per frame, reading the pose that's drawn. Its system is
registered once for every world, in the app's `AppECSPlugins.ts`.

- `orientation: 'FIXED'` keeps the camera looking along `-offset`: it only moves, so the view
  never swings while the camera catches up. The default, `'LOOK_AT_TARGET'`, aims at the
  character every frame.
- `lookAhead` leads the followed point up to `distance` metres in the character's direction of
  travel, eased in over `smoothingTime` (0.6 s by default). Once the character stands still, the
  lead moves back to it at `returnSpeed` (1 m/s by default).
- The rig isn't an entity: its `sceneId` deletes it when the scene exits, as the character goes
  with the scene. Without one, [`deleteFollowObjectCameraRig`](api:deleteFollowObjectCameraRig)
  deletes it.

The scene's `scene` function makes the level, the character and the camera, then the mannequin
and the HUD line (`createExampleHud`, the examples' own) with the switch.

Back to the [examples](hub:examples).
