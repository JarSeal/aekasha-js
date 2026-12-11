## The walker

The scene JSON places the character from its asset, `exampleEventsWalker.character.json`: a
dynamic character with the `aekashaMannequin` visual on an [animation graph](hub:features/animation#a-character-on-a-graph)
of its own (idle; a walk and a jog blended by speed; a jump's loop and landing in the air). The
walker's script, `exampleEventsWalker.ts`, writes its intent every physics step: a 16 s cycle of
standing, walking, running, walking and standing, round a 4 m circle, with a jump at 3 s and at
8 s. It counts physics steps, so every run walks the same path.

The footsteps come from the graph's clip set: each clip's notifies, `footL` and `footR` at the
times the feet plant, with the bone each one names.

<<< src/app/examples/events/exampleEventsWalker.clipSet.json

- `markers` keep the walk and the jog in step while they blend (the graph's sync group); the
  `notifies` are the events. Both are the same plants, printed for a clip by
  `devTools/animation/findSyncMarkers.ts --notifies`.
- `bone` gives each notify its `boneIndex`, so a listener knows where the foot is.
- `minWeight: 0.5` tells a clip's notify only while it's at least half the pose: in the blend of a
  walk and a jog, one clip's steps are told, not both.
- A clip set's notifies are its scene's: another scene's sets give the same clips their own. See
  [Clip sets](hub:features/animation#clip-sets).

## The app's channel

The footprints tell the app a footprint was stamped, on a channel of the app's own. It's declared
in the scene file, by merging into the engine's map of channels:

<<< src/app/examples/events/exampleEvents.ts#app-channel

The event has an `entityId`, so a listener can hear one character's footprints only.

## Footprints

<<< src/app/examples/events/exampleEvents.ts#footprints

- **One entity's events:** `entityId` makes it the walker's listener, and `untilSceneExit`
  removes it with the scene: the scene code keeps no remover.
- **Where the foot is:** [`getBoneWorldMatrix`](api:getBoneWorldMatrix) with the event's
  `boneIndex` gives the foot's bone where it's drawn, this frame (a notify is told once every
  animated instance is posed). The print goes on the ground under it, a little ahead of the
  ankle, its toe along the character's facing.
- **The event is borrowed:** the spawn is async (its first call loads the ground's decal code),
  so its options are built from copies of the numbers before it awaits anything, never from the
  event.
- **The decals** are a pool on the toolkit's `decalsGround` atlas (`footprintBoot`), 64 at most,
  each gone after 30 s: see [Decals](hub:features/decals).
- **The app's channel is told** with one event object of its own, reused, and only filled while
  [`hasEventListeners`](api:hasEventListeners) says something hears it.

## The HUD's counter

<<< src/app/examples/events/exampleEvents.ts#hud-counter

The counter hears the app's channel and knows nothing of footprints. A second listener of
`app.footstepCount` (a stats screen, an achievement) would be added the same way, and the
footprints' code wouldn't change.

## Landings

<<< src/app/examples/events/exampleEvents.ts#landings

- `character.stepEvent` tells a character's take-offs, landings and state changes in the frame
  its body is drawn doing them, not in the physics step that found them, which can run a frame
  ahead: the dust rises as the feet touch down. See
  [Motion facts](hub:features/characters#motion-facts).
- A landing's `verticalSpeed` is the speed it hit the ground at (below 0): a harder landing, a
  bigger puff.
- The puffs (`exampleEventsPuffs.ts`) are a few dome meshes reused, growing and fading over half a
  second on the frame's clock: presentation only, as a `FRAME` listener must be.

## The footstep sound

<<< src/app/examples/events/exampleEvents.ts#footstep-sound

A second listener on the same channel and entity: the footprints' listener doesn't know it's
there. The notify's `weight` is its clip's share of the pose when it's told, so it sets the
blip's volume: a walk alone is at about 0.93 of the pose, the jog in the run's blend at about 0.69.

The blip itself (`exampleEventsSound.ts`) is a stand-in for the sound feature: a triangle wave per
foot on WebAudio, off until **Sound on** is pressed (a browser starts audio only after a user's
gesture). The `// SOUND SYSTEM:` comments say what replaces each part: the feature's playback of a
sound asset, its own unlock of the audio, its mixing, and a positional sound at the foot, whose
position the listener already reads.

## Try it

- In debug mode (`?isDebug=true&startScene=exampleEvents`), open the drawer's **Events** tab: it
  lists the channels made so far, `animation.notify`, `character.stepEvent` and
  `app.footstepCount` among them, each with its listeners. Select a row to see where each listener
  was added.
- Press **Record** on `animation.notify`: the recorder lists each footstep with its bone, clip and
  weight (`footR @foot_r · Walk_Fwd_Loop · 0.93`).
- Press **Mark** on `animation.notify` and `character.stepEvent`: each footstep is written at its
  foot for half a second, each landing at the character.
- In the **Animation** tab, click the walker's row: its window's **Animation** section shows its
  last notifies.
- Change a notify's `time` in the clip set and save: the dev server reloads the scene, and the
  prints land where the foot is at the new time.

Back to the [examples](hub:examples).
