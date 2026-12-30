The toolkit's [locomotion graph](hub:features/animation#humanoid-locomotion) plays a stance on the
upper body over whatever the legs do: a pistol held and aimed while the character walks, strafes,
crouches or lands. It ships with the clips of the pistol and of the toolkit's own rifle
([The rifle](hub:features/animation#the-rifle)). This guide makes a stance's clips of your own, from
start to end: a rifle of yours in the `'RIFLE'` stance's eight slots, in place of the toolkit's set,
and in the character's hands. Any two-hand weapon of yours fits the same slots. Its steps:

1. [The rifle model](#1-the-rifle-model), its origin at the grip.
2. [Key the eight clips](#2-key-the-eight-clips) in Blender, each joining the idle's first frame.
3. [The clip set and its notifies](#3-the-clip-set-and-its-notifies): the slots and the `grip`.
4. [The sockets](#4-the-sockets): the rifle in the hand and on the back.
5. [Put it on in your game](#5-put-it-on-in-your-game): the set, the stance, the rifle's moves.
6. [Watch it in the sandbox](#6-watch-it-in-the-sandbox) of the animation editor.
7. [Measure the aim](#7-measure-the-aim): the barrel's angles in the engine, into a copy of the graph.

You need the [rigging guide](hub:techniques/animation-blender-rigging)'s way of keying and exporting
clips on the library's skeleton, a character on the toolkit graph (yours, or the Ækasha mannequin),
and the [Armed character example](hub:examples/armed-character), which this guide follows for the
code a game writes around a gun.

## How the upper body plays

Two layers of the graph hold a gun. The reference for each part is the Animation feature's
[The upper body](hub:features/animation#the-upper-body); in short:

- **`upper`** plays the stance: from `holstered` a draw (`rifleEquip`), the idle (`rifleIdle`) and,
  when the Fact `stance` changes, the holster (`rifleUnequip`) back. The actions `fire` and `reload`
  play `rifleFire` and `rifleReload` from the idle and go back to it at their end.
- **Its mask, `upperBody`,** is the spine from `SPINE_1` up at 0.3, 0.6 and 1, and everything under
  the chest at 1: the arms, the neck and the head. The legs and the hips are the locomotion's.
- **In the model's space** (`space: "MESH"`): the chest and the arms keep the clip's direction while
  the walk's hips sway and turn under them, so a rifle held level stays level on the move.
- **`aim`** goes over it, **additive**: the three aim poses, blended by the Fact `aimPitch`, add
  their difference from the neutral pose, so the rifle goes up and down from wherever the idle
  holds it. The yaw needs no clips: the pose modifier `AIM_YAW` turns the spine by `aimYaw`
  ([Aiming](hub:features/animation#aiming)).
- **`AIM_IK`** then turns the spine by the last few degrees, so the barrel lands on the target, once
  your game sets the graph's targets `barrel` (the rifle, once) and `aim` (the point)
  ([The barrel on the point](hub:features/animation#the-barrel-on-the-point)). It corrects at most
  10°, in the idle: the poses still have to aim close, which is step 7.

The eight slots, and how each joins the others:

| Slot              | What it is                            | Starts on           | Ends on                 | Notify  |
| ----------------- | ------------------------------------- | ------------------- | ----------------------- | ------- |
| `rifleIdle`       | The rifle held ready, aimed ahead     | Its own first frame | Its first frame (loops) |         |
| `rifleEquip`      | The draw: off the back, into the idle | `Idle_Loop`'s first | `rifleIdle`'s first     | `grip`  |
| `rifleUnequip`    | The holster: the draw in reverse      | `rifleIdle`'s first | `Idle_Loop`'s first     | `grip`  |
| `rifleFire`       | A shot's kick                         | `rifleIdle`'s first | `rifleIdle`'s first     | `shot`  |
| `rifleReload`     | A reload                              | `rifleIdle`'s first | `rifleIdle`'s first     | `magIn` |
| `rifleAimNeutral` | A still pose: `rifleIdle`'s first     |                     |                         |         |
| `rifleAimUp`      | A still pose: the rifle pitched up    |                     |                         |         |
| `rifleAimDown`    | A still pose: the rifle pitched down  |                     |                         |         |

`Idle_Loop` is the library's unarmed idle, which the layer's `holstered` plays. The library's set
fills each slot with it (a draw or a shot then holds still for its 2.5 s), the toolkit's
`humanoidRifle` with its rifle's clips, and your set goes on in that one's place.

The graph takes the up and down poses as 80° up and down, the toolkit rifle's: step 7 measures
yours and moves the graph's points to them.

## 1. The rifle model

Model the rifle as the character faces, in metres: the barrel toward Blender's −Y, its top up (+Z),
and **its origin at the grip's centre**, where the right hand closes on it (Object → Set Origin →
Origin to 3D Cursor, with the cursor there). The exporter turns that into the engine's frame: the
barrel along +z, the top +y, as the toolkit's pistol has it. A socket in the hand then holds it with
no offset of its own.

Note where its **muzzle** is in its own frame, (0, 0.05, 0.62) for a rifle 0.62 m ahead of the
grip: the muzzle flash's offset (step 5). Export it as the [crate tutorial](hub:techniques/blender-prop)
exports a prop, with no armature, and write its import JSON:

```json title="src/app/importedAssets/myRifle/myRifle.importedAsset.json"
{
  "$schema": "../../../../.schemas/importedAsset.schema.json",
  "id": "myRifle",
  "fileName": "./myRifle.glb"
}
```

Give the rifle no physics body: an attachment is only for what's shown, and `attachToBone` refuses
an entity with a body.

## 2. Key the eight clips

The clips are actions on the library's skeleton, keyed as in the rigging guide's
[Key a clip of your own](hub:techniques/animation-blender-rigging#6-key-a-clip-of-your-own), in a
file with `ualHumanoid.glb` imported: keep the library's actions there until the export, since two of
yours start or end on `Idle_Loop`. Put the rifle in the hands to key against: import its GLB, then
select the rifle, Shift-select the armature, pick `hand_r` in Pose Mode and parent it to the bone
(Ctrl+P → Bone). It's only for looking: the engine never reads it.

**The legs don't matter.** The layer's mask leaves out the hips and the legs, so key the upper body
over the idle's legs and leave them be. Keep every clip in place: no root motion.

### The idle and its first frame

Key `Rifle_Idle` first: a loop (its last frame its first), the rifle in both hands at the shoulder,
**aimed straight ahead** (at the horizon along −Y, from the side and from above), the left hand where
it holds the handguard. Its first frame is the stance's join: the draw ends on it, the shot and the
reload start and end on it, and the aim's neutral pose is it.

To start or end a clip on it, copy the pose: assign `Rifle_Idle` in the Action Editor, go to its
first frame, select every bone (A) in Pose Mode and **Pose → Copy Pose** (Ctrl+C); then in the other
action, on its first or last frame, **Pose → Paste Pose** (Ctrl+V) and key every bone (I). A pose
that's off pops when the graph goes from one clip to the next: the stance's switches are
inertialized over 0.15 to 0.2 s, which smooths a small difference, not a different pose.

**Why straight ahead:** the graph turns the spine by `aimYaw` less what it takes the gun's idle to
point off the character's forward, and takes the rifle's as 0. An idle pointing 3° off is fine once
it's measured (step 7); one that points ahead needs nothing changed.

### The draw and the holster

`Rifle_Draw` takes the rifle off the back and into the idle: from `Idle_Loop`'s first frame, the right
hand goes to the rifle where it hangs, closes on its grip, swings it round and lands on `Rifle_Idle`'s
first frame, the left hand coming up to the handguard on the way. Key against two copies of the
rifle: one parented to `spine_03` where it hangs on the back, one in `hand_r`.

- **The grip frame** is the one where the hand closes on it: there the hand's copy must lie on the
  back's. Note its time: the clip set's `grip` notify goes there (step 3), and the game moves the
  rifle from the back to the hand in that frame. The toolkit's pistol draw grips at 0.333 s of its
  1 s, the hand on the grip for three frames.
- **`Rifle_Holster`** is the draw in reverse, from `Rifle_Idle`'s first frame to `Idle_Loop`'s, its
  grip frame the last one the hand is on the rifle (the pistol's: 0.8 s of 1.2).

### The shot and the reload

`Rifle_Shoot` starts and ends on `Rifle_Idle`'s first frame, its kick in the first frames: the
pistol's is 0.63 s, the barrel 15° up by its third frame and back by its thirteenth. A shot during a
shot starts the clip again at once, so keep it short. `Rifle_Reload` goes from and back to the same
frame, the left hand off to the magazine and back.

### The aim's three poses

Three still poses (two keys, the same on both), the upper body only:

- **`Rifle_Aim_Neutral`:** `Rifle_Idle`'s first frame, pasted.
- **`Rifle_Aim_Up`:** the neutral with the spine, the shoulders and the arms bent until the rifle
  points as far up as the body takes it: straight up, or near it.
- **`Rifle_Aim_Down`:** the same, down.

Keep the hands on the rifle as they are in the neutral. The aim layer adds each pose's difference
from the neutral, so anything else the pose changes is added too. The angles each pose reaches don't
have to be exact: step 7 measures them.

### Export them

Export the armature alone as a clip library, as the rigging guide's
[Export your clips](hub:techniques/animation-blender-rigging#7-export-your-clips) says (the
library's actions out of the file first, the rifle copies too), as `myRifleClips.glb` with its JSON,
then `yarn assets --only myRifleClips`.

## 3. The clip set and its notifies

A clip set fills the eight slots with your clips, and gives the draw, the holster and the shot their
notifies. The **Create dialog**'s clip set form (the plus menu's **Animation** group; **Clips of**
`myRifleClips`, **Start from** empty) writes the file, or write it by hand:

```json title="src/app/animations/myRifle.clipSet.json"
{
  "$schema": "../../../.schemas/clipSet.schema.json",
  "name": "My rifle",
  "importId": "myRifleClips",
  "clips": {
    "rifleIdle": "Rifle_Idle",
    "rifleEquip": {
      "clip": "Rifle_Draw",
      "notifies": [{ "name": "grip", "time": 0.4, "bone": "RIGHT_HAND" }]
    },
    "rifleUnequip": {
      "clip": "Rifle_Holster",
      "notifies": [{ "name": "grip", "time": 0.8, "bone": "RIGHT_HAND" }]
    },
    "rifleFire": {
      "clip": "Rifle_Shoot",
      "notifies": [{ "name": "shot", "time": 0.03, "bone": "RIGHT_HAND" }]
    },
    "rifleReload": {
      "clip": "Rifle_Reload",
      "notifies": [{ "name": "magIn", "time": 1.2, "bone": "LEFT_HAND" }]
    },
    "rifleAimUp": "Rifle_Aim_Up",
    "rifleAimNeutral": "Rifle_Aim_Neutral",
    "rifleAimDown": "Rifle_Aim_Down"
  }
}
```

Its slots are the graph's names; its clips your file's. The gather refuses a clip the file lacks and
a notify past its clip's end, naming the set.

**Place the notifies in the animation editor,** on the frames you noted: pick your model, play
`Rifle_Draw` on the Clips tab, and the set's notifies are a lane on the timeline. Step to the frame the
hand closes on the rifle (`←` `→`), select the `grip` and drag it there (it snaps to the frames), or
double-click the lane to add one; the **Clip** tab has its name, its time and its bone
([Markers, notifies and contacts](hub:features/animation#markers-notifies-and-contacts)).
**Save scene** (`Ctrl/⌘ + S`) writes them into the set's JSON.

- **`grip`** is where the game moves the rifle between its two sockets (step 5). Both the draw and
  the holster tell it; the game tells them apart by the clip's name.
- **`shot`** is the flash and the sound, at the kick's start. **`magIn`** is the magazine in, for the
  sound; the game's count of rounds waits for the action's end
  ([What became of an action](hub:examples/armed-character#what-became-of-an-action)).

**The left hand's curves.** The graph keeps the left palm on the handguard in the idle and the
shots ([The hands](hub:features/animation#the-hands), step 5). Over the draw, the holster and the
reload it follows the clip's `support` curves, 1 where your clip's palm is on the handguard: the
draw's end, the holster's start, the reload's start and end, the hand away at the magazine between.
Add them to those three slots, in seconds, over the frames you noted
([A hand's curves](hub:features/animation#a-hand-s-curves)):

```json
"rifleReload": {
  "clip": "Rifle_Reload",
  "notifies": [{ "name": "magIn", "time": 1.2, "bone": "LEFT_HAND" }],
  "ik": [
    { "name": "support", "from": 0, "peak": 0, "to": 0.2 },
    { "name": "support", "from": 1.3, "peak": 1.6, "to": 1.6 }
  ]
}
```

Without them the left hand is your clips' there. Leave out the `grip` curves the toolkit's set has:
they put the hand's `weaponR` on the rifle's rest, for a rifle held by `weaponR`, and yours is held
by `myRifleR` (step 4).

## 4. The sockets

A socket is a named place on the rig: a bone, and where the item sits on it, in the bone's own space
([Bones: sockets and attachments](hub:features/animation#bones-sockets-and-attachments)). The rifle
needs two, in your model's rig JSON. The toolkit's humanoids already have a `rifleBack` and hold their
rifle by `weaponR`, for the toolkit's rifle: name yours apart, and theirs stays as it is.

- **`myRifleR`** on the `RIGHT_HAND`: the grip in the closed hand, the barrel along the forearm's aim.
  Not the pistol's `weaponR`: the pistol's draw and holster were made against that socket, and moving
  it moves the pistol out of its clips' hand.
- **`myRifleBack`** on `SPINE_3` (the chest): where the rifle hangs between the shoulder blades, the
  muzzle up or down as your draw takes it.

Fit them in the animation editor, where the rifle shows at a socket while the clips play
([Editing a rig](hub:features/animation#editing-a-rig)):

1. On the **Skeleton** tab, select `hand_r` (click its joint, or in the bone tree) and **Add at the
   selected bone** in the Sockets folder. Name it `myRifleR`; **On** is its role, `RIGHT_HAND`, so it
   fits every rig with that role.
2. Open **Item at a socket** and pick `myRifle`: it sits at the selected socket.
3. Play `Rifle_Idle`, and turn **Position (m)** and **Rotation (°)** until the grip is in the fist
   and the barrel along the forearm, as it was in Blender. Each value moves the rifle as you type.
4. Add `myRifleBack` at `spine_03` the same way, with `Idle_Loop` playing: the rifle on the back.
5. **The handover:** play `Rifle_Draw` to its grip frame and select `myRifleR`, then `myRifleBack`, and
   back. The rifle jumps between the two by what's off: what jumps here jumps in the game. Move
   `myRifleBack` until it stays put. Do the same at the holster's grip frame.

**Save scene** writes the sockets into the rig JSON, which a scene that lists the model carries.

## 5. Put it on in your game

The stance's clips go on once, when the character gets the rifle, under the name `'rifle'`; the Fact
`stance` then draws and holsters it. The rifle itself is yours to move between its sockets, at the
`grip` notify, as the example's guns are ([The guns](hub:examples/armed-character#the-guns)):

```ts
import { getEventChannel, onEvent, spawnImportedAsset } from 'aekasha';
import { attachToBone, setAnimationClipSet, setAnimationFact } from 'aekasha/animation';

const { meshEntityIds } = await spawnImportedAsset('myRifle', {
  material: 'myRifleMaterial',
  castShadow: true,
});
const rifle = meshEntityIds[0];
attachToBone(rifle, { instance: hero, socket: 'myRifleBack' });
onEvent(
  getEventChannel('animation.notify'),
  ({ notify, clip }) => {
    if (notify !== 'grip') return;
    // A pistol's draw and holster tell `grip` too: answer the rifle's clips only
    if (clip === 'Rifle_Draw') attachToBone(rifle, { instance: hero, socket: 'myRifleR' });
    if (clip === 'Rifle_Holster') attachToBone(rifle, { instance: hero, socket: 'myRifleBack' });
  },
  { entityId: hero, untilSceneExit: true }
);

// The character finds the rifle: its clips, then the stance
setAnimationClipSet(hero, 'rifle', 'myRifle');
setAnimationFact(hero, 'stance', 'RIFLE');
```

- **The scene JSON lists** the set in its `clipSets` and the rifle in its `importedAssets`; the gather
  adds the set's clip library. A character that always has the rifle takes the set from the start,
  after the locomotion's: `"clipSets": ["humanoidLocomotion", "myRifle"]` in its character asset.
- **The rest is the pistol's,** word for word: the body turned to the target in the physics step,
  `aimYaw` and `aimPitch` from [`getAimAngles`](api:getAimAngles) from the right hand each frame
  with the target as the graph's `aim`, the graph's `barrel` set once to the rifle with its muzzle as
  the offset, `fire` and `reload` asked for with
  [`requestAnimationAction`](api:requestAnimationAction), the muzzle flash at `myRifleR` with the
  muzzle as its `offset`
  ([Facing the target](hub:examples/armed-character#facing-the-target),
  [Aiming](hub:examples/armed-character#aiming),
  [The muzzle flash](hub:examples/armed-character#the-muzzle-flash)).
- **From the pistol to the rifle** the graph holsters the pistol first, then draws the rifle: set the
  Fact, and each item moves at its own clips' `grip`.
- **The left hand:** set the graph's `handguard` once, to the rifle with an offset in its frame,
  where the left palm's socket `palmL` goes on the handguard (`{ entity: rifle, offset }`); step 6
  fits it. Leave `rifleSling` unset: its `HAND_IK` is the toolkit rifle's grip (step 3).

## 6. Watch it in the sandbox

The animation editor's **Graph** tab runs the graph on your model without a scene
([Running a graph](hub:features/animation#running-a-graph)):

- **Run the graph**, then add `myRifle` to its clip sets, after the locomotion's.
- **Game's Facts:** set `stance` to `RIFLE`, and drag the aim's pad (`aimYaw` and `aimPitch`, in
  degrees) up and down: the rifle follows on the three poses.
- **The Body:** `W` `A` `S` `D` walk and strafe under the held rifle, `C` crouches, `J` jumps.
- **State:** each layer's AnimState and weight, and **Actions**, which ask for `fire` and `reload`.
- **Item at a socket** on `myRifleR` shows the rifle in the hand meanwhile.
- **IK targets:** put `barrel` on the socket `myRifleR` with the muzzle as its **Offset (m)**, and
  turn `aim` on, a point on the stage: drag it, and the `AIM_IK` turns the barrel onto it. Its row
  in **State** says how far the poses missed and what it turned.
- **The palm's offset:** put `handguard` on the socket `myRifleR` too, its **Offset (m)** and
  **Offset turn (°)** a first guess under the handguard, with `Rifle_Idle` playing. The left hand's `HAND_IK` row in **State** gives
  its gap, how far your clip's palm is from the target: turn the offset's position and rotation
  until it's near 0 cm, and the IK then holds the palm where you keyed it. The same offset goes on
  the rifle entity in the game, since the rifle at `myRifleR` is in that socket's frame.

What to look for: the draw landing on the idle without a jump, the shot and the reload back on it,
the rifle level on the move, and the left hand on the handguard while the legs walk under it. An
edit of the set or the rig reaches the running graph at once, and **Save scene** writes it.

## 7. Measure the aim

The graph takes the rifle's three poses as 80° down, level and 80° up, the toolkit rifle's, and its
idle as pointing straight ahead. Yours reach elsewhere, and the barrel then misses the target by the
difference. The graph's
`AIM_IK` would close up to 10° of that in the idle, but not through a shot or a reload, and not for
a character whose game sets no targets. So measure where the barrel points, in the engine, and put
the numbers into a copy of the graph: the `AIM_IK` then takes only the last degree.

**The measure** reads the barrel as the aim's Facts read a target: [`getAimAngles`](api:getAimAngles)
from the right hand to a point a kilometre down the barrel, its yaw against the body's facing and
its pitch against the horizontal. Run it in your scene with your own aim system off:

```ts
import { ComponentType, ECSSystemStage, existsOrThrow, getECSWorld } from 'aekasha';
import { getAimAngles } from 'aekasha/animation';

const toDegrees = (radians: number) => ((radians * 180) / Math.PI).toFixed(1);

/** Logs where the rifle at a socket points, in the aim Facts' terms. A tool while tuning. */
const logBarrel = (hero: number, rifle: number) => {
  const world = getECSWorld();
  const object = existsOrThrow(world.getComponent(rifle, ComponentType.OBJECT3D), 'No rifle');
  const far = { x: 0, y: 0, z: 0 };
  const angles = { yaw: 0, pitch: 0 };
  const fromHand = { role: 'RIGHT_HAND' } as const;
  let last = '';
  // After the frame's pose is drawn
  world.addSystem(ECSSystemStage.LATE_MAIN, 'logBarrel', () => {
    object.value.updateWorldMatrix(true, false);
    const e = object.value.matrixWorld.elements;
    // The rifle's +z, its barrel: the matrix's third column
    const length = Math.sqrt(e[8] * e[8] + e[9] * e[9] + e[10] * e[10]);
    far.x = e[12] + (e[8] / length) * 1000;
    far.y = e[13] + (e[9] / length) * 1000;
    far.z = e[14] + (e[10] / length) * 1000;
    if (!getAimAngles(hero, far, angles, fromHand)) return;
    const text = `barrel ${toDegrees(angles.yaw)}° left, ${toDegrees(angles.pitch)}° up`;
    if (text !== last) console.log((last = text));
  });
};
```

Draw the rifle, let the character stand, and hold the Facts by hand: a Fact keeps its value until
it's set again. Leave the graph's `aim` target unset meanwhile: its `AIM_IK` would put the barrel
on a point and hide what the poses miss.

```ts
setAnimationFact(hero, 'aimYaw', 0);
setAnimationFact(hero, 'aimPitch', 0);
```

### The pitch's points

1. **Read each pose alone:** set `aimPitch` to each point's place in turn, `-1.396`, `0` and `1.396`
   (radians), so the blend plays that pose alone, and note the barrel's pitch. The pistol's poses in
   the rifle's slots read −81.0°, 4.7° and 83.4°.
2. **Put the points there,** in radians, in your copy of the graph (below): the `aim` layer's
   `rifleAim`, its `blend1D`'s `points`, each pose `at` its own pitch.
3. **Read between,** every 20° from the lowest point to the highest. A blend of the bones' rotations
   doesn't turn the barrel by exactly the blend's share, so the middle runs ahead of the Fact or
   behind it. Where it runs ahead by a share, move that end point out by the share, from the
   neutral: the pistol's barrel ran 6.8 % ahead above the neutral and 2 % below, so its up pose's point went
   from 83.4° to 4.7° + (83.4° − 4.7°) × 1.068 = 88.8°, and the down pose's to −82.8°.

The toolkit's pistol, tuned so (measured 2026-12-25 in Chrome on WebGPU, the Ækasha mannequin
standing):

| `aimPitch`              | The barrel |
| ----------------------- | ---------- |
| −82.8° (the down point) | −81.0°     |
| −80°                    | −79.1°     |
| −60°                    | −60.5°     |
| −40°                    | −40.4°     |
| −20°                    | −20.1°     |
| 0°                      | 0°         |
| 20°                     | 19.9°      |
| 40°                     | 40°        |
| 60°                     | 60.2°      |
| 80°                     | 79.2°      |
| 88.8° (the up point)    | 83.4°      |

Within 0.5° from −60° to 60°, and the ends at the poses' own: past them the barrel goes no further,
since no pose takes it further.

### The yaw's offset

Read it at `aimPitch` 0: near straight up or down a barrel's yaw means little, and the measure's
reading of it there is noise.

- **With `aimYaw` 0, the yaw read is the offset to write:** how far left of the character's forward
  the rifle's idle points, positive left, in radians. The pistol's poses in the rifle's slots read
  6.6°, which is the pistol's own 0.115 rad.
- **Then check it:** with the offset in your copy, `aimYaw` of 30° should read 30°. The pistol reads
  within 0.1° from −60° to 30°.
- **Stand still, facing ahead.** The graph turns the spine by the aim less how far the visual lags
  the body, up to 90°. A body turned while its idle held its feet (the
  [drift](hub:features/animation#the-visual-against-the-body)) leaves less of the 90° to aim with,
  and a large `aimYaw` then reads short.

### Into a copy of the graph

The points and the offset are in the graph, not in the clip set, so they go into a copy of it.
Start one from the Create dialog's animation graph form, **Start from: Copy of a graph**,
`humanoidLocomotion`, and name it in your character asset's `animation.graph`: its clip sets fill it
as before ([Making it yours](hub:features/animation#making-it-yours)). In the copy:

- **The pitch:** `aim`'s `rifleAim`, the three points' `at`.
- **The yaw:** the Var `aimYawOffset`, written by the AnimStates that aim. `rifleIdle`, `rifleFire`
  and `rifleReload` each set it to 0 in their `onEnter`: put your offset in all three. The holster
  keeps it while the aim eases out, so nothing jumps, and the hits' turns read it too.

The animation editor's **Graph data** tab edits both, and the sandbox runs each edit at once. The
toolkit's graph file stays as it is: other scenes use it, and its test checks it.

## A mask of your own

The `upper` layer's mask is the stance's reach. A weapon whose stance needs another, say a heavy one
leaning more of the spine, or a one-hand one that leaves the left arm to swing with the walk, gets it
in your copy of the graph:

- **Paint it** in the animation editor: the Skeleton tab's **Bone mask** folder colours the skeleton
  by the mask's weights. Select a bone and set its **Weight**; a later entry overrides an earlier one
  on the bones under it ([Editing a rig](hub:features/animation#editing-a-rig)).
- **What the spine's weights do:** at 1 a bone holds the stance clip's direction in the model's space
  whatever the hips do; at 0 it's the locomotion's bone. `upperBody`'s 0.3 and 0.6 on the lower spine
  spread the turn between the walking hips and the held chest over three bones, so it doesn't break
  at one.
- **Changing `upperBody` changes every stance and the aim,** which plays on the same mask: measure
  the pistol's points again too.
- **One stance on another mask** is a layer of its own, as the one-hand carry's is: the graph's
  `upperOneHand` layer, on the `upperOneHand` mask (`upperBody` with the left shoulder down at 0), its
  own `holstered`, and its weight a Var its AnimStates write (`oneHandOn`). Copy that layer for your
  stance, and move its AnimStates and rows there from `upper`.

## When it looks wrong

| What you see                                                 | Why, and the fix                                                                                                                                         |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stance` `RIFLE` holds the idle's arms for 2.5 s             | The set isn't on: `setAnimationClipSet` returned false with a warning (a set the scene doesn't list), or a slot is still the library's `Idle_Loop`.      |
| The rifle stays on the back, or in the hand after a holster  | No `grip` notify, or the game's listener reads another clip name: step 3, step 5.                                                                        |
| The rifle jumps at the draw's grip                           | The two sockets don't agree at that frame: step 4's handover.                                                                                            |
| A pop at the draw's end, or after a shot                     | The clip doesn't end on `Rifle_Idle`'s first frame: paste the pose again.                                                                                |
| The rifle aims too high or too low between level and the end | The pitch's points: step 7.                                                                                                                              |
| The rifle aims a few degrees beside the target               | The yaw's offset, if the miss grows with the distance: step 7. A miss the same at any distance is the aim's origin: the pistol's, from the hand, 8-9 cm. |
| Off the target with `aim` and `barrel` set                   | The `barrel` offset isn't the muzzle, or the rifle's +z isn't its barrel. The `AIM_IK`'s row in the Animation section says the miss; "at the max": step 7. |
| The aim adds a twist or a shrug                              | The aim poses change more than the neutral's angle: anything a pose changes from the neutral is added.                                                   |
| The left hand leaves the handguard                           | `handguard` unset (step 5), or in the draw, the holster or the reload no `support` curve there (step 3). Its offset off: its gap in step 6.                |
| A miss of 20 cm or more, at any distance                     | The aim is taken from the chest, `getAimAngles`' default: the pistol misses by 22-26 cm so. Give it `{ role: 'RIGHT_HAND' }`.                            |

::: dev-only In this repo
The toolkit's pistol is the worked example of every step: its model is
[`weaponProps.py`](repo:devTools/blender/weaponProps.py) (its origin at the grip, the muzzle in the
import JSON's description), its draw and holster are
[`gapClips.py`](repo:devTools/blender/gapClips.py)'s `pistol_draw`, made by script on the control
rig with the hand's IK target put where the holstered pistol's grip is from the rig JSON's sockets
(`socket_matrix`), so its handover is 1.3 mm. The sockets were fitted from the clips' bones by a
scratch script and tuned by eye. The barrel measures behind the points and this page's table were
scratch browser scripts on the dev server, not committed. The toolkit's rifle is made by script
throughout: [`weaponProps.py`](repo:devTools/blender/weaponProps.py)'s `rifle` and
[`rifleClips.py`](repo:devTools/blender/rifleClips.py), both hands put on the rifle by IK in the
bake.
:::

## Read next

- The Animation feature's [The upper body](hub:features/animation#the-upper-body): the stances, the
  aim, the actions, the hits and the breath, [the hands](hub:features/animation#the-hands) and
  [A rifle of your own](hub:features/animation#a-rifle-of-your-own).
- [The Armed character example](hub:examples/armed-character): an app's side of a gun, start to end.
- [Layers and Bone masks](hub:features/animation#layers-and-bone-masks) and
  [Additive layers](hub:features/animation#additive-layers): every option of the two layers.
- [Build a locomotion graph](hub:techniques/animation-locomotion-graph): the legs under it.
- [Debug animation](hub:techniques/animation-debugging): the tools, and the common failures.
