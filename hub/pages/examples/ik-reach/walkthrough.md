## The arm

<<< src/app/examples/ikReach/exampleIkReach.ts#ik-reach-arm

- **`spawnImportedAsset`** gives the arm's `animationEntityId`, the instance a graph goes on. Its
  `material` replaces the file's: a plain one over the model's vertex colours.
- **`setAnimationGraphAsync`** takes the graph and its clip set by their ids. The scene's JSON
  lists both, with the import:

<<< src/app/examples/ikReach/exampleIkReach.scene.json collapse

The gather adds what the graph needs to the scene's data: the arm's rig JSON, with its joints'
limits and its grip, since the graph's `CHAIN_IK`s read them.

## Its graph

The graph is the toolkit's, beside the model:

<<< src/toolkit/models/machines/roboticArm/roboticArm.animGraph.json collapse

- **The base layer** plays `Idle_Loop`, a servo's slow drift. While a target is unset, the
  modifiers reading it are at weight 0 and the idle is all that shows.
- **Three `CHAIN_IK`s, by bone name:** the arm has no [roles](hub:features/animation#layers-and-bone-masks),
  so each bone field is a name in its file.

  1. `turret` alone, its `tip` a point ahead of it, one iteration: the turret turns the arm's plane
     toward the target `wrist`.
  2. `arm1` to `wrist`, no `tip`: the shoulder and the elbow put the wrist's pivot on `wrist`. The
     forearm's roll and the wrist turn about lines through that point, so they don't move it.
  3. `arm3` to `wrist`, the `tip` at the rig's `grip` socket: the forearm's roll and the wrist's
     pitch point the claw at `grip`.

  As one chain from the turret, a target straight to the arm's side left the pitching joints
  nothing to turn toward, and missed by up to a metre: see
  [One chain per job](hub:features/animation#chain-ik).

- **The claw layer**, masked to the two fingers, holds the grab clip's open pose and its closed
  one, each a [phase match](hub:features/animation#matching-the-body) at a fixed phase, crossed in
  0.3 s on the Fact `isGripping`. The fingers are one bone each: no IK closes them.

The arm's rig JSON names its grip and its joints' ranges:

<<< src/toolkit/models/machines/roboticArm/roboticArm.rig.json collapse

- **`grip`** is a point 0.24 m along the wrist, between the hooks: the third chain's tip, and the
  socket a held block goes on.
- **The [limits](hub:features/animation#joint-limits)** by bone name: the turret and arm3 hinges
  about Y at any angle, the two pitches about X within their ranges, the wrist a swing of 120° about
  its x and none about its z, with any roll. The fingers' are their clips' range: no chain turns
  them.

Measured on 480 points over the floor, from the floor to 0.5 m up and 0.45 to 1.1 m out all round:
the claw ends within 0.85 mm of the point, at most 0.52° off straight down, in 11.5 iterations a
frame for the three chains on average. Past 1.1 m the arm is nearly straight, where CCD settles
slowly (6 mm and 4° off at 1.2 m), so the ring stays inside the band.

## The targets

<<< src/app/examples/ikReach/exampleIkReach.ts#ik-reach-targets

- **`grip` is the point the claw reaches,** and `wrist` is 0.24 m straight over it, the grip
  socket's length: with the wrist's pivot there and the claw pointed at the point, the claw points
  straight down.
- **World targets, set each frame.** The objects are made once and their numbers change: `gripTarget`
  holds `point` itself, which the frame's code moves. A world target's call writes the numbers into
  the instance and keeps nothing, so a frame allocates nothing.
- **Set before the animation:** the code runs in a scene looper, ahead of the frame's animation,
  so the arm reaches for this frame's point.
- The arm's roll lines the fingers up across its reach, so they pinch along the turret's x. The
  blocks stand with their thin side that way, so each is picked up square.

## Picking up and setting down

<<< src/app/examples/ikReach/exampleIkReach.ts#ik-reach-grab

- **The steps:** a pick-up or a set-down is a list of goals for the grip point, waits and things to
  do at a step's start. The frame's code plays them in turn, then follows the ring again. The point
  slows near each goal, so the arm settles on a block instead of overshooting it.
- **The claw is a Fact.** `setAnimationFact(arm, 'isGripping', true)` crosses the claw layer to its
  closed pose; the wait gives it its 0.3 s.
- **The block goes on the socket after the claw closes:**
  [`attachToBone`](api:attachToBone) with the rig's `grip`, so it follows the claw from then on. A
  block has no physics body: an attachment is only for what's shown.
- **[`detachFromBone`](api:detachFromBone)** leaves the block where the claw had it. The code then
  stands it level at the ring, within a millimetre of where it was.
- A press while the arm is busy is ignored, and a block within 8 cm of the ring keeps the held one
  from being set down there.

## The ring

<<< src/app/examples/ikReach/exampleIkReachRing.ts#ik-reach-ring

- **The pointer** moves the ring to where its ray meets the floor: a plane at y 0, three's
  `Raycaster` through the scene's camera. A press moves it too, so a tap on a phone picks up the
  block it lands on.
- **The keys and a stick** move it through the input map's `move` action, at 0.8 m/s, North up the
  screen. The `grab` and `draw` actions are the same map's:

<<< src/app/examples/ikReach/exampleIkReach.inputMap.json collapse

- `clampToBand` keeps the ring between 0.45 and 1.1 m from the arm's base, where its claw reaches
  straight down.

## Try it

- `?isDebug=true&startScene=exampleIkReach&exampleIkReachHeld=true` starts with the orange block
  held.
- **Press G** in debug mode: each chain is drawn through the model, its bones to its tip, its
  target, the miss and each joint's limit. The key calls
  [`setPoseModifierDebugDraw`](api:setPoseModifierDebugDraw), which does nothing outside debug
  mode (see [Debugging](hub:features/animation#debugging)).
- In debug mode, open the drawer's **Animation** tab and click the arm's row. Its window shows each
  chain's weight, miss and iterations, the targets where they were read, and the claw layer
  crossing as you grab.
- **Open in animation editor** from that window, then the **Graph** tab's IK targets: turn `wrist`
  and `grip` on and drag them, and the chains follow. Turn on each chain's **Draw** in the State
  section to see them on the stage. In the **Graph data** tab, set the second chain's `iterations`
  to 4 and drag `wrist` far out: its row's miss grows.
- The **Skeleton** tab's Joint limit folder shows each joint's range, drawn at the bone: select
  `arm1` and narrow its twist, and the chain stops at the new limit. Your edits stay a draft until
  you save or discard them.

Back to the [examples](hub:examples).
