This guide puts a character of your own on the toolkit's humanoid skeleton in Blender. Every clip
of the toolkit's clip library and its [locomotion graph](hub:features/animation#humanoid-locomotion)
then play on it as they are: walks, jogs, starts and stops, turns, jumps, landings, the crouch and
the stances. Then it keys clips of your own on the same skeleton and exports them as a clip library
of yours. Its steps:

1. [Bring in the skeleton](#1-bring-in-the-skeleton): the toolkit's `ualHumanoid` clip library.
2. [Fit your mesh to it](#2-fit-your-mesh-to-it).
3. [Skin it](#3-skin-it): the weights, at most four bones a vertex.
4. [Export the character](#4-export-the-character), a GLB with no clips, and write its JSONs.
5. [Check it in the animation editor](#5-check-it-in-the-animation-editor), then on a character.
6. [Key a clip of your own](#6-key-a-clip-of-your-own): one in place, one with root motion.
7. [Export your clips](#7-export-your-clips) as a clip GLB, and play them.

You need Blender 5.1 or newer, the dev server (`yarn dev`), and a mesh of a human figure: yours, or
the toolkit's Ækasha mannequin to practise on (step 2 says how). The [crate
tutorial](hub:techniques/blender-prop) covers what this one takes as known: the export dialog,
an import JSON and `yarn assets`.

## What the engine expects

- **One skeleton for many characters.** A character GLB has its mesh and its skeleton and no
  clips; a clip library is a GLB of a skeleton and clips with no mesh. A character plays a
  library's clips when their bones have the **same names**: never by their order in the file,
  which Blender changes. The toolkit's characters (`ualMannequin`, `aekashaMannequin`) and its
  clips (`ualHumanoid`, `ualHumanoid_gapClips`) share one skeleton of 65 bones.
- **The same rest pose.** A clip's rotations replace each bone's own, so a bone that points
  another way at rest than the library's bends wrong in every clip. Keep the skeleton as it is:
  fit the mesh to the bones, never the bones to the mesh.
- **A root bone** at the origin on the ground, above the hips: `root`. A clip's travel and its
  turns in place are keyed on it. The engine leaves the travel out of the pose, since the
  character's controller moves the body, and a graph reads it to time the clip to the body
  ([In place](hub:features/animation#in-place)). The height of a jump or a crouch is in the hips,
  `pelvis`.
- **Units and facing:** metres, the character standing on the ground at the origin, facing
  Blender's −Y (the Front view, numpad 1, looks at its face), scale 1 and its transforms applied.
- **At most four bones a vertex**, the weights summing to 1.

## 1. Bring in the skeleton

1. Start a new General file and delete the default cube, camera and light.
2. Output Properties → Format → **Frame Rate: 30**. The library's clips are 30 frames a second, and
   the importer puts their keys on the scene's frames: at the default 24 they fall between frames.
3. File → Import → glTF 2.0, and pick `src/toolkit/animations/ualHumanoid/ualHumanoid.glb`. Keep
   the importer's defaults; **Bone Dir** must stay **Blender (best for import/export round
   trip)**, which gives the bones back to the exporter as they came.

The armature stands in a T-pose, about 1.8 m tall, facing −Y. It comes with the library's 73
clips as actions (the first one assigned, the others on NLA tracks), which you'll use to check
your weights, and an `Icosphere`: the importer's shape for drawing the bones, not part of your
character.

Exported again with the settings of step 4, the skeleton comes back as it was: every bone's rest
translation, rotation and scale within 6 × 10⁻⁷, the same parents (checked on 2026-12-25 in
Blender 5.3).

## 2. Fit your mesh to it

Model or import your character around the bones, in the same T-pose:

- Its feet on the ground (Z 0), its face toward −Y, the object's origin at the world origin, and
  Object → Apply → All Transforms (Ctrl+A), so its scale is 1.
- Each joint inside its limb: the shoulders, the elbows, the wrists, the hips, the knees and the
  ankles where the bones meet. A joint outside its limb bends the mesh in the wrong place.
- **Don't edit the bones** in Edit Mode, not even a little: a moved joint turns its bone's rest
  pose. A figure of other proportions (long legs, a short body) gets a skeleton of its own and the
  library retargeted onto it ([A skeleton of your own](#a-skeleton-of-your-own)).
- The size doesn't need to be the skeleton's: on a character the graph scales the model to the
  character's height ([The visual's mount](hub:features/animation#a-character-on-a-graph)).

To practise without a mesh of your own, import `src/toolkit/models/characters/aekashaMannequin/aekashaMannequin.glb`
too: select its mesh, Object → Parent → Clear and Keep Transformation, then delete the armature it
brought (`Armature.001`), remove the mesh's Armature modifier and its vertex groups (Object Data
properties → Vertex Groups → the arrow menu → Delete All Groups). It already fits the skeleton.

## 3. Skin it

1. In Object Mode, select the mesh, then the armature (Shift+click: the armature active), and
   Object → Parent → **With Automatic Weights** (Ctrl+P). Blender adds an Armature modifier and a
   vertex group per bone.
2. **Remove the groups of `root` and the tips.** Automatic weights weigh every bone, and two kinds
   must have none: `root` (a vertex on it doesn't follow the hips) and the twelve `*_leaf` bones,
   the ends of the fingers and toes. In Object Data properties → Vertex Groups, select each (type
   `leaf` in the list's filter) and remove it with −. The bones stay: the clips key them.
3. In Weight Paint mode: Weights → **Limit Total** (Limit 4), then Weights → **Normalize All**
   (Lock Active off). Each vertex then has at most four bones, its weights summing to 1.
4. In Edit Mode, Select → Select All by Trait → **Ungrouped Vertices**: nothing should be
   selected. A vertex without weights doesn't follow the skeleton.

**Look at it moving.** Select the armature, open the Dope Sheet's Action Editor, and pick a clip:
`Walk_Fwd_Loop`, `Crouch_Fwd_Loop`, `Jump_Start`, `Roll`. Play it (Space) and look at the joints:
a shoulder collapsing, a knee folding inwards or a belly following a thigh is a weight to paint
(Weight Paint mode, the bone's group selected). Put the action back to none when you're done.

**Rigid or smooth.** Automatic weights blend each vertex over the bones near it: right for skin
and cloth. A hard part (a helmet, a robot's plate, a sword's guard) is better on one bone alone:
in Edit Mode, select the part, then remove it from the other groups and assign it to its bone at

1. A vertex on one bone costs the least to draw. The toolkit's robotic arm is all rigid
   ([`roboticArm.py`](repo:devTools/blender/roboticArm.py)), its tentacle smooth
   ([`tentacle.py`](repo:devTools/blender/tentacle.py)).

**More than four.** Limit Total keeps a vertex's four largest weights and normalizes them, which
can move a vertex where many bones meet: on the toolkit's horse, whose vertices had up to nine,
the plain cut moved some 57 mm. Fitting the best four by least squares against the full weights
moved them 24 mm at most (`fit_influences` in [`horse.py`](repo:devTools/blender/horse.py)).
On a humanoid from automatic weights the cut is usually invisible: look at the clips.

## 4. Export the character

Select the armature and the mesh (not the `Icosphere`), then File → Export → glTF 2.0
(.glb/.gltf). Its defaults are right but for three:

- **Include → Limit to: Selected Objects.**
- **Data → Mesh → Apply Modifiers** on (the Armature modifier isn't applied: it becomes the skin).
- **Data → Armature → Export Deformation Bones Only** on: a control rig's bones stay out of the
  file (the library's own Rigify rig has 382 bones; the GLB has its 65 deform bones). **Use Rest
  Position Armature** stays on, so the pose shown doesn't matter.

And for this file:

- **Animation:** off. The character has no clips: it plays the library's.
- **Data → Material:** as the [crate's](hub:techniques/blender-prop#3-export-the-glb): Ækasha
  draws a model with an engine material, so a character coloured by a colour attribute exports
  **No Export** with **Use Vertex Color: Active**. A textured one exports its materials and images
  and sets `importTextures` in its JSON ([Add a model](hub:techniques/asset-optimization#add-a-model)).
- **Compression:** off. The asset pipeline compresses it.

Save it as `myHero.glb` next to its import JSON, in your scene's folder, or in
`src/app/importedAssets/` when several scenes use it
([Where the files go](hub:features/scenes-and-assets#where-the-files-go)):

```json title="myHero.importedAsset.json"
{
  "$schema": "../../../.schemas/importedAsset.schema.json",
  "id": "myHero",
  "fileName": "./myHero.glb"
}
```

Beside it, its **rig JSON**: the [bone roles](hub:features/animation#layers-and-bone-masks) the
graph finds its bones by (the hips, the spine, the feet, the hands) and the sockets that hold its
items. Your skeleton is the library's, so copy
`src/toolkit/models/characters/ualMannequin/ualMannequin.rig.json` as `myHero.rig.json` and change
its `id` and `importedAsset` to `myHero` (and the `$schema` path to your folder's). Its sockets
(a pistol's grip in the right hand, a holster on the hip, the carries) fit the mannequins' hands;
move them to yours in the animation editor ([Editing a rig](hub:features/animation#editing-a-rig)).

Then encode it:

```bash
yarn assets --only myHero
```

The pipeline stores each weight in 8 bits, rounding each vertex's weights so they still sum to 1,
and warns for a mesh whose influences that moves more than 1 %; `"optimize": { "mesh": {
"weightBits": 16 } }` keeps them finer ([Skins and animations](hub:techniques/asset-optimization#skins-and-animations)).

## 5. Check it in the animation editor

Open the app in debug mode (`http://localhost:8080/?isDebug=true`) and the
[animation editor](hub:features/animation#the-animation-editor) (the film strip button, top
left):

- **Your model is a card** at the bottom: every animated import with a mesh is, whatever the scene.
- **Its Clips tab lists the library's clips** under `ualHumanoid` and `ualHumanoid_gapClips`: a
  library is listed for a model that has at least 80 % of its bones by name. Play a few, and
  scrub them on the timeline with the skeleton shown.
- **The Graph tab's Run the graph** runs the locomotion graph on it, with a stand-in body on a flat
  floor: `W` `A` `S` `D` move, `Shift` runs, `C` crouches, `J` jumps
  ([Running a graph](hub:features/animation#running-a-graph)).

To have it as a character in a scene, copy the app's `mannequinRunner` character asset
(`src/app/characters/mannequinRunner.character.json`), change its `id`, and put your model in its
`visual`:

```json
"visual": { "mesh": "myHero", "material": "myHeroBody" },
"animation": { "graph": "humanoidLocomotion", "clipSets": ["humanoidLocomotion"] },
```

with a material of yours (the mannequins' `mannequinVertexColors` is a `STANDARD` one with
`vertexColors: true`), then place it in a scene JSON's `characters`
([Characters in JSON](hub:features/characters#characters-in-json)). The gather adds the import,
the graph and its clip libraries to the scene's lists.

## 6. Key a clip of your own

A clip is an action on the armature. Back in Blender, select the armature, open the Dope Sheet's
Action Editor and click **New**: name the action as the clip will be called (`Wave`). In Pose
Mode, pose the bones and key them (I) on the frames you want, starting on frame 0 or 1.

- **The length** is the action's frame range: its first key to its last (or the range you set in
  the Action panel's **Manual Frame Range**, which the export honours). At 30 frames a second, a
  clip from frame 0 to 30 lasts 1 s.
- **A loop's last frame is its first.** Copy the first frame's keys (select them, Ctrl+C) onto
  the last (Ctrl+V): the engine goes from the last frame straight to the first, and a pose that
  doesn't match pops. All but four of the library's 101 loops close this way.
- **Curves that move together want Linear keys.** Blender's default Bezier shapes each curve by its
  own neighbours, so two curves keyed to move in proportion (a hop's height and its tilt) drift
  apart between the keys: the toolkit's treasure chest went 4.4 mm into the ground on Bezier. Select
  their keys and Key → Interpolation Mode → **Linear** (T).
- **Shape keys** (a blink, a breath) animate the mesh's morph targets, so a clip that keys them is
  in the character's own GLB, not in a clip library without a mesh. It's one action keying the
  bones and the shape keys (Blender 5's actions have a slot for each thing they key), exported as
  one clip; the exporter takes a shape key's part only when the action is also assigned to the
  shape keys, or on their NLA track. The toolkit's tentacle is made so
  ([`tentacle.py`](repo:devTools/blender/tentacle.py), `expose_actions` in
  [`modelParts.py`](repo:devTools/blender/modelParts.py)).

The clip `Wave` keys the right arm alone and stays where it is: an **in-place clip**. The library's
clips leave `root` at the origin, or move it as their travel.

### Root motion

A clip that travels or turns keys it on `root`, and only there:

- **Travel** along the facing: in Pose Mode select `root` and move it toward −Y (`G Y -1.35` on the
  last frame, for a step of 1.35 m), keying its location (I → Location) on the first frame and the
  last. The library's `Walk_Fwd_Loop` moves `root` 1.35 m along −Y in its 1.33 s.
- **A turn in place** as `root`'s yaw: `R Z 90` turns left. The library's `Turn90_L` turns `root`
  90° and nothing travels: the rest of the body only follows it.
- **A jump's height** in `pelvis`, not `root`: the root stays on the ground, where the engine reads
  the travel from.
- `root` itself is on nothing: never weight a vertex to it (step 3).

The engine reads each clip's travel, speed and turn from `root` when the file is encoded (the
[animation manifest](hub:techniques/animation-importing-clips#the-animation-manifest)): the animation
editor's Clips tab shows each clip's root speed, and a graph times a clip to the body's own speed
and distance ([Matching the body](hub:features/animation#matching-the-body)). Played with
[`playClip`](api:playClip), the travel is left out: the character's controller moves it.

## 7. Export your clips

The exporter writes **every action the armature can play**, so first take the library's out of
the file: in the Outliner's **Blender File** view, open Actions, select every action but yours and
Delete. They're all in `ualHumanoid.glb` still, and the character's GLB is exported already. (Left
in, they'd make your clip library a second copy of theirs: 75 clips for your 2.)

Then select **the armature alone** and export with step 4's settings, **Animation on** and its
defaults (Animation Mode **Actions**, **Always Sample Animations** on, **Optimize Animation Size**
on). The file has the skeleton and your clips and no mesh: a clip library. Save it as
`myHeroClips.glb` with its JSON:

```json title="myHeroClips.importedAsset.json"
{
  "$schema": "../../../.schemas/importedAsset.schema.json",
  "id": "myHeroClips",
  "fileName": "./myHeroClips.glb"
}
```

```bash
yarn assets --only myHeroClips
```

Its run line counts the clips and their channels before and after: the pipeline drops the tracks
your clips leave at rest and the keys their neighbours interpolate to, the pose kept within a
hair (the library's 73 clips within 1 mm). How the import JSON's
`optimize.animation` keeps some clips of a large file and what the manifest says of each clip:
[Skins and animations](hub:techniques/asset-optimization#skins-and-animations).

In the animation editor, your clips are on your model's Clips tab under `myHeroClips`, and on the
toolkit's mannequins' too: they share the skeleton. In code, list `myHeroClips` in the scene JSON's
`importedAssets` and play a clip of it by its library:

```ts
import { playClip } from 'aekasha/animation';

playClip(hero, { importId: 'myHeroClips', name: 'Wave' });
```

On a graph, a clip set names your clips for its slots: a wave for the toolkit graph's `interact`
gesture, a walk of your own in its `move` blend space
([Clip sets](hub:features/animation#clip-sets), [Making it yours](hub:features/animation#making-it-yours)).

## A skeleton of your own

Everything above holds for a rig you build yourself (an armature by hand, or Rigify's), with these
in place of the library's:

- **A root-motion bone** at the origin on the ground, the hips under it, unweighted, keyed with the
  travel and the turns. The MPFB human's own `root` is its hips, so it got a `ground` bone above it.
- **The hips' bone isn't connected** to its parent (Edit Mode → Bone properties → Relations →
  Connected off): a connected bone's location is locked, and the hips' carries a jump's height.
- **A control rig** (IK targets, Rigify's controls and mechanism bones) stays out of the GLB with
  **Export Deformation Bones Only**, as long as only the deform bones are ticked **Deform**.
- **The rest pose** can be a T-pose or an A-pose.
- **Its roles:** the animation editor's **New rig…** (on the Skeleton tab) writes the rig JSON and
  finds each role by its bone's name: the library's names, MPFB's, Mixamo's (`mixamorig:`) and
  Blender's (`.L`, `_l`) ([Making animation data](hub:features/animation#making-animation-data)).
- **The clips:** your own, keyed on it as in step 6, or the library's retargeted onto it offline in
  Blender and baked into a clip GLB of its own
  ([Retargeting a library](hub:techniques/animation-importing-clips#retargeting-a-library-onto-your-skeleton)).
  The toolkit's MPFB human, an A-pose rig of 164 bones, plays the library that way.

## When it looks wrong

| What you see                                                | Why, and the fix                                                                                                                                                 |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The model doesn't move, a warning naming the bones it lacks | The bones' names aren't the library's: a renamed bone, or a skeleton other than `ualHumanoid`'s.                                                                 |
| Every clip bends a limb the wrong way                       | A bone's rest pose isn't the library's: a bone moved in Edit Mode, or the library imported with another **Bone Dir**. Start again from step 1.                   |
| Part of the mesh stays behind, or sticks to the floor       | Vertices weighted to `root` or a `*_leaf` bone, or with no weights: step 3's 2 and 4.                                                                            |
| A joint collapses or a part follows the wrong limb          | The weights: paint them while a clip plays in Blender.                                                                                                           |
| Facing away from the camera that follows it                 | The model's front isn't −Y.                                                                                                                                      |
| Your clip library has the library's clips in it             | Its actions were still in the file: step 7.                                                                                                                      |
| A loop pops every cycle                                     | Its last frame isn't its first.                                                                                                                                  |
| `yarn assets` warns of weights moving more than 1 %         | `weightBits: 16` in the import JSON's `optimize.mesh`.                                                                                                           |
| Your encoded GLB, imported back into Blender, looks off     | Blender blends a rotation between sparse keys by its components, the engine along the arc; the pipeline keeps the keys both agree on. Compare with the `.blend`. |

::: dev-only In this repo
The toolkit's characters and clips are made by scripts in a background Blender, which are the
worked examples of every step here: [`buildUalHumanoid.py`](repo:devTools/blender/buildUalHumanoid.py)
(the library, the mannequins on its deform bones, the gap clips), [`aekashaMannequin.py`](repo:devTools/blender/aekashaMannequin.py)
(a part per bone, rigid weights with a share at the bends), [`exportGlb.py`](repo:devTools/blender/exportGlb.py)
(the one set of export settings) and [`buildMpfbHuman.py`](repo:devTools/blender/buildMpfbHuman.py)
(a skeleton of its own, the retarget). The clips made by blending the library's
([`gapClips.py`](repo:devTools/blender/gapClips.py)) keep their hand edits in
`ualHumanoid_gapClips.blend`, which the build refuses to overwrite. The `blender-assets` skill
(`.claude/skills/blender-assets/SKILL.md`) has the rules for Claude Code's Blender work.
:::

## Read next

- The [Animation feature](hub:features/animation): playing clips, the animation graph and the
  editor.
- [Import clips and retarget a library](hub:techniques/animation-importing-clips): a clip
  library's import, the manifest, the rig JSON, and clips for a skeleton of your own.
- [Asset optimization](hub:techniques/asset-optimization#skins-and-animations): what the pipeline
  does to skins and clips.
- [Characters](hub:features/characters#an-animated-character): an animated model as a character's
  visual.
