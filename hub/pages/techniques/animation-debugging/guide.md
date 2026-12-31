An animated character that looks wrong rarely says why: feet slide, a pose pops, the model floats
off its capsule or stands in a T. This guide is the way to the cause. First the debugger's tools,
by the question each answers; then the common failures, each with its cause, its fix and the row of
the `animationShowcase` scene that shows it done right, to compare yours with.

Everything here is in debug mode (`?isDebug=true`); none of it is in a production build. The
reference for each tool is the Animation feature's [Debugging](hub:features/animation#debugging).

## The tools, by question

| The question                          | Where to look                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------ |
| What is it playing?                   | [The Animation tab](#what-is-it-playing), and the instance's window            |
| Why didn't it switch, or why did it?  | [The Transition table](#why-didn-t-it-switch), Force and Hold                  |
| What happened in that one frame?      | [The pause, the step and the freeze](#what-happened-in-that-frame), the editor |
| Where are the bones and the sockets?  | [The skeleton overlay](#where-are-the-bones)                                   |
| Did the notify or the action come?    | [The notifies, the actions and the Events tab](#did-the-notify-come)           |
| Where is the visual against the body? | [The Drift row and the capsule](#where-is-the-visual)                          |
| What does it cost?                    | [The profiler and the LOD row](#what-does-it-cost)                             |

### What is it playing?

**The Animation tab** in the debug drawer (`h`) lists the scene's animated instances, a row each:
its clips and their weights, or on a graph each layer's AnimStates and their weights
("graph · base walk 0.80, run 0.20"; "upper ×0.40 aim 1.00" for a layer fading in; "upper off" for
one at 0, which isn't sampled at all).

**Click a row** for the instance's window. Its **Animation** section is the whole state, read live:
per layer the AnimState with its time and phase (a Phrase's part after it, `move · stop:walkStopL`),
the transition in progress, the bars of the AnimStates' and the clips' weights, the sync group's
position and last marker, and **the last row fired**; then the Facts and Vars, the pose modifiers,
the actions and the entities on its bones. A character's row opens its edit window, whose **Open
character state window** shows the same section under the controller's state: what the body did
next to what the animation made of it.

### Why didn't it switch?

**Transition table…**, in the section, opens the layer's rows as a table, live: the rows the current
AnimState tries, each with whether it holds now or what it waits for, the others dimmed, the last row
fired marked. A row that never fires shows here as the condition that stays false: a Fact at its
default because nothing sets it, a `minTimeInState` not reached, a row above it firing first.

- **The Facts** are in the section's list as the graph reads them. A Fact the character fills (its
  speed, a landing) changes as the body moves; one your game sets (a stance, an aim) stays at its
  default until your code sets it. A name or a type the graph doesn't declare is a warning in the
  console, once: `setAnimationFact: entity 3, Fact "stanse": …`.
- **Force** enters an AnimState at once, and **Hold** keeps the layer there whatever the rows say:
  to look at one AnimState over the legs' moves, or to tell a clip's problem from a row's.

### What happened in that frame?

- **`F7`** pauses the whole app, and again goes on. The debugger's keys and windows keep working.
- **The section's playback** pauses this instance alone, slows it (0.1 to 1×) or steps it a frame at
  a time, with the rest of the scene running. These stay on the instance when the window closes:
  the tab's row says "×0.25" or "held", and **Reset the controls** puts them back.
- **The window's freeze** (its toolbar) holds what the window shows, the Facts, the rows and the
  last notifies, while the scene goes on: catch the moment, then read it.
- **The animation editor** takes a closer look: the window's **Open in animation editor** opens a
  copy of the instance paused in this moment's pose, its graph at the same AnimStates and phases,
  with the same Facts. `Space` lets it go on from there, `→` a frame at a time, its skeleton and its
  feet's curves in view ([From a running scene](hub:features/animation#from-a-running-scene)).

### Where are the bones?

**The skeleton overlay:** a row's toggle in the Animation tab draws the instance's skeleton over it,
each joint's axes and the rig's sockets with theirs; **Skeletons** draws every instance's, **On
top** draws them through the model, **Axis ticks** sets the axes' length. The section's
**Attached** lists the entities on its bones, each with its socket and bone. A held item in the
wrong place is a socket's numbers (the item is put in the socket's frame) or the item's own origin.

### Did the notify come?

- **The section's last 8 notifies,** each with its clip and how long ago ("footL (Walk_Fwd_Loop) 0.4 s
  ago"), and **Actions**: the requests
  waiting, and the last 8 action events (`START`, `END`, `CUT`, `REFUSED`).
- **The Events tab** records any channel: `animation.notify`, `animation.action` and
  `animation.clipEvent` with their frames, to compare with what your listener did
  ([Debugging events](hub:features/events#debugging)).

### Where is the visual?

A character's visual is mounted on its body and may part from it for a while: turned (a turn in
place holds the feet), tilted (a get-up, a lean into a curve), raised or lowered to the floor
([The visual against the body](hub:features/animation#the-visual-against-the-body)). The section's
**Drift** row says how far and why: "22.5° right · HOLD", the tilt's mode and angle, "lean 3.0°",
"height -40.0 cm GROUND". The Character state window's **Gizmos** draw the body's capsule, its floor ray and
its facing over the model.

### What does it cost?

The profiler (`F8`) has an Animation row on its Overview: "12 posed · 30 held · 8 advanced · 3 idle
of 53 · 0.21 ms": the instances and the animation's time a frame, averaged. With an
[animation LOD](hub:features/animation#animation-lod) the section's **LOD** row says the level, how
often it's posed and whether it's on screen, and the tab's row "LOD 1, 1/2".

## When it looks wrong

The showcase is the comparison for each: open it with
`?isDebug=true&startScene=animationShowcase`, and a key moves the camera to a row (the table at the
end).

### The feet slide

The feet should stand still on the ground while they're down. When they skate:

- **The clips play at the wrong speed for the body.** A blend space whose points aren't at their
  clips' root speeds, or no speed match, plays a 1 m/s walk under a 2 m/s body. Put each point `at`
  its clip's speed from the animation manifest, and give the AnimState `match: { speed: "speed" }`
  ([Matching the body](hub:features/animation#matching-the-body)).
- **The root's speed isn't the feet's.** A sideways or backward clip's root often travels slower or
  faster than its feet step (35 to 60 % apart in the toolkit's library). The clip set's `speed` for
  that clip, the speed its feet go, is what a match reads in its place: the animation editor's Clip
  tab has it.
- **Past the match's reach.** The speed match plays the clips between 0.8× and 1.25×; past that, a
  `STRIDE_WARP` lengthens or shortens the stride, and without one the feet slide.
- **A foot slides inside the clip.** Play the clip in the animation editor: under the timeline each
  foot's height and its speed along the ground, its contacts shaded. Inside a contact both should
  stay at the bottom. A `FOOT_LOCK` holds a planted foot where it went down, up to 15 cm, from the
  clip set's contacts: without contacts it locks nothing.

In the showcase: **`1`**, the locomotion row, every move at the body's speed with its feet's locks in
each label ("feet L held · R 0.4"), and **`2`**, the graph row, a walk, a jog and a sprint blended on
one ramp of speed.

### It pops

A jump from one pose to another in one frame:

- **A loop that doesn't close.** Its last frame isn't its first, so it pops every cycle. Play it
  looping in the animation editor and watch the wrap; copy the first frame's keys onto the last in
  Blender.
- **A slot no clip of yours fills.** The toolkit graph fills every slot it has with the library's
  idle until a set of yours does: a draw or a shot then holds the idle's still pose for 2.5 s and
  pops back. The tab's row and the section name the clip each AnimState plays.
- **A crossfade between clips out of step.** Two loops blended by their phase alone put one's left
  foot down while the other's right one lands. Put both AnimStates in one sync group, with markers
  on the feet ([Sync groups](hub:features/animation#sync-groups)).
- **A crossfade that's too short,** or one between very different poses. `INERTIALIZE` shows the new
  AnimState at once and decays the difference, which suits a character's controls; a 0 s row
  switches in one frame ([Transitions](hub:features/animation#transitions)).
- **A pose that doesn't join.** A clip meant to follow another (a stop after a loop, a shot from an
  idle) has to start where the other ends.

In the showcase: **`2`**, the graph row, the same graph switching by `CROSSFADE`, `INERTIALIZE` and
`FROZEN`, next to a copy whose crossfade is unsynced (its label says so), and **`7`** to **`9`**, every
clip of the libraries looping on its own model.

### The mesh leaves the capsule

The model stands beside its capsule, floats over it or sinks into the floor. Draw the capsule with
the Character state window's Gizmos, and read the section's Drift row:

- **Turned away from the body:** an idle that holds its yaw while the body turns (`yaw: "HOLD"`) and
  turns in place only past a threshold. Up to 120° it's meant; past it, the visual turns with the
  body. A turn clip under `yaw: "CLIP"` brings it back.
- **The wrong size or height:** a character's graph mounts the visual half the body's height down
  and scales it from the rig's rest height to the body's height. A model with a hat or a raised arm
  in its rest pose measures taller. The character asset's `animation.mount` changes the offset, the
  yaw and the scale (`scale: 1` keeps the model's own size).
- **Over a slope or a step:** a dynamic character's capsule bounces over steps and hops down slopes.
  `height: "GROUND"` stands the visual on the floor its floor ray sees instead, and a `FOOT_IK` puts
  each foot on it.
- **A foot in a step or beside a rock:** a `FOOT_IK` on the floor ray's plane stands both feet on
  one plane under the body: on stairs a ramp's, on rubble a level one. `"floor": "CASTS"` gives
  each foot the ground under it. Its Draw shows each foot's floor (a square) and what its rays hit
  (a cross); a square on a ramp over the steps means the steps aren't in the feet's view: give them
  `FEET_ONLY` and the ramp `BODY_ONLY`
  ([reserved groups](hub:features/physics#reserved-groups)). A foot across a step's nosing floats
  over the lower tread: a known limit
  ([an open issue](hub:issues/foot-over-a-step-edge-floats)).
- **A hand, the head or a foot through the floor** in a landing, a roll, a tumble or a get-up: the
  clip was made on flat ground. A `LIMB_CLAMP` with those AnimStates in its `states` lifts them;
  its row says which end it lifted and by how much.
- **Lying or getting up:** a get-up stands the visual upright where the body will stand
  (`tilt: "UPRIGHT"`), a slide lies along the slope (`tilt: "GROUND"`).

In the showcase: **`1`**, the locomotion row's turns in place, its hill of steps and slope (start
there with `&animationShowcaseLegs=hill`), its slide and its get-ups, and **`l`**, six characters
landing together from 1, 3 and 5.5 m.

### It stands frozen, or in its rest pose

| What you see                                      | Why, and the fix                                                                                                                                                                   |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The model in its bind pose, never moving          | No `animation()` among the features: a skinned model spawns as a plain mesh, with a warning.                                                                                       |
| The rest pose (a T or an A), after a warning      | Nothing plays: a clip not found (`playClip: no clip … (is the import loaded?)`: list its library in the scene), or a graph refused (`setAnimationGraphAsync: entity …`, with why). |
| One instance still, the others moving             | Its section's controls are on it: paused or held ("held" on its row). **Reset the controls.**                                                                                      |
| Still in one AnimState whatever happens           | **Hold** is on, or no row's condition holds: the Transition table.                                                                                                                 |
| Part of the body still, the rest moving           | The clip names bones the model lacks: `animation: clip "…" of "…" moves 3 node(s) the rig of "…" lacks (left out): …`.                                                             |
| Far away it moves in steps                        | Its animation LOD posing it every 2nd or 4th frame: the section's LOD row. A player's character takes `'NONE'`.                                                                    |
| A hidden model's attachments stay where they were | A hidden instance isn't evaluated, and its attachments aren't hidden with it: hide or detach them too.                                                                             |

### A clip plays in Blender, not in the engine

- **The bones' names.** A clip plays on a model by bone name, never by order. A renamed bone, or a
  model on another skeleton, leaves those bones out with the warning above. The animation editor's
  Clips tab lists only the libraries that fit the model (80 % of their bones by name).
- **The clip isn't in the file.** The exporter writes every action the armature can play, and a
  library's import JSON keeps only the clips its `optimize.animation.keep` lists: a clip missing
  from the list is missing in the engine. `yarn assets`' line counts the clips it kept.
- **It plays, but not quite as in Blender.** Between two sparse keys Blender blends a rotation by its
  components and the engine along the arc; the pipeline keeps the keys where they'd differ. Compare
  with the `.blend`, not with the encoded GLB imported back.
- **It moves when it should stay, or stays when it should move:** a clip's travel on `root` is left
  out of the pose (the controller moves the body), so a clip with its travel on the hips walks off.
  Put the travel on the root bone ([Root motion](hub:techniques/animation-blender-rigging#root-motion)).

### And the rest

- **A notify comes twice, or never.** In a blend a notify is told by its heaviest clip only, at 0.5
  of the weight or more by default (`minWeight`): three clips at a third each tell none. A clip's
  notifies are the first clip set's that names it; another set's are warned of and ignored.
- **An action is refused.** The section's Actions say so (`fire REFUSED`): no row from where the
  layer is enters it, or its `wait` ran out first.
- **A held item lags the hand by a frame.** Read a bone's place in `APP_RENDER_SYNC` after the
  animation, or later, with [`getBoneWorldMatrix`](api:getBoneWorldMatrix): a bone's own matrix is
  in the instance's space, not the world's.
- **A head that doesn't look, or a barrel beside its target.** The section's `LOOK_AT` and
  `AIM_IK` rows say why: a target unset, a look let go past its `maxAngle` ("let go: target 150.0°
  off forward"), an aim layer out, a barrel not on a bone the spine turns (a holster), a correction
  "at the max". Their Draw shows the head's look and the barrel before and after the turn.
- **A tail through a leg, or a chain that sags or flies off.** The section's `SPRING_CHAIN` row
  says how far its tip is off the clip and how many points its colliders pushed, and its Draw shows
  the chain, the clip's beside it and the colliders. A segment through a thin collider: the
  colliders hold the points only, so make it wider than the bones are long. A sag, or a lash flung
  far off its clip: more `stiffness` (a long chain's soft joints add up). An ear stuck at the edge
  of its swing: its `maxAngle`, or a stiffer spring. See
  [Secondary motion](hub:features/animation#secondary-motion).
- **The upper body or a held gun** has its own guide:
  [Add a weapon stance to the upper body](hub:techniques/animation-upper-body#when-it-looks-wrong).

## The showcase's rows

Each row is a reference for its part. Its key moves the camera there (in debug mode), and
`?animationShowcaseView=<row>` starts there:

| Key | Row (`<row>`)                                           | What it shows done right                                                                                                    |
| --- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `1` | Humanoid locomotion (`locomotion`)                      | Two humans on the toolkit graph: every move, start, stop, turn, jump, drop, slide and crouch, and the upper body over them. |
| `2` | The animation graph (`graph`)                           | One graph, three switch kinds, an unsynced copy, a clip set swapped, a character on JSON.                                   |
| `3` | `treasureChest` (`chest`)                               | Node animation: a lid on its own node, no skin.                                                                             |
| `4` | `tentacle` (`tentacle`)                                 | A soft skin and a morph target.                                                                                             |
| `5` | `roboticArm` (`arm`)                                    | A rigid skin.                                                                                                               |
| `6` | The clip player (`player`)                              | A crossfade cycle, ping-pong, reverse, speeds, a 50/50 blend, a chain on `END`, notifies.                                   |
| `7` | `ualMannequin` × `ualHumanoid` (`ualMannequin`)         | Every library clip on the library's own model.                                                                              |
| `8` | `aekashaMannequin` × `ualHumanoid` (`aekashaMannequin`) | The same clips on another mesh skinned to the same skeleton.                                                                |
| `9` | `mpfbHuman` × `mpfbHumanClips` (`mpfbHuman`)            | The library retargeted onto another skeleton.                                                                               |
| `-` | `horse` (`horse`)                                       | A quadruped.                                                                                                                |
| `u` | Upper body over each gait (`upperBody`)                 | The pistol and the two carries over each gait side by side, the barrels on their targets, every head after a moving orb.    |
| `l` | Landings from heights (`landings`)                      | Drops from 1, 3 and 5.5 m, standing and at a jog.                                                                           |
| `s` | Secondary motion: springs (`creatures`)                 | Tentacles still, carried, striking, in the wind and reaching, and horses side on: tails and ears swinging behind the clip. |
| `c` | Animation LOD: a crowd (`crowd`)                        | Sixty characters tinted by how often each is posed.                                                                         |

`0` goes back to the overview. Open any copy's window from the Animation tab and the tools above show
how it does what it does.

::: dev-only In this repo
`yarn verify:scenes --only animationShowcase` runs the scene's configurations: the overview, a run
per row and the locomotion row's armed, actions, hits and moving runs, each against its baseline
snapshot and its clips' notify and event counts (`devTools/verify/scenes.config.ts`). A change to
the animation code that moves a row moves its baseline: look at the diff before `--update`. The
test bridge's `openAnimationEditor` and the debugger configuration drive the editor and the tabs
from a script (`src/_engine/debug/CLAUDE.md`'s Test bridge).
:::

## Read next

- The Animation feature's [Debugging](hub:features/animation#debugging) and
  [The animation editor](hub:features/animation#the-animation-editor): every tool in full.
- [Debugging characters](hub:features/characters#debugging-characters): the body under the visual.
- [Build a locomotion graph](hub:techniques/animation-locomotion-graph): a graph built a step at a
  time, each step run as it is.
