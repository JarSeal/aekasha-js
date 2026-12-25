A clip library is an imported asset like any model: a GLB of a skeleton and its clips, an import
JSON beside it, `yarn assets` to encode it. This guide is what's particular to clips: which of a
large file to keep, what the encode does to them and tells you, the manifest it writes about each
clip, how a model finds the clips that fit it, and what to do when they don't: retarget the library
onto your skeleton, offline in Blender. Making a character and clips on the toolkit's skeleton is
the [rigging guide](hub:techniques/animation-blender-rigging); every option of the pipeline's is in
[Skins and animations](hub:techniques/asset-optimization#skins-and-animations).

## The import JSON

```json title="myLibrary.importedAsset.json"
{
  "$schema": "../../../.schemas/importedAsset.schema.json",
  "id": "myLibrary",
  "fileName": "./myLibrary.glb",
  "optimize": {
    "animation": { "keep": ["Idle_Loop", "Walk_*", "Jog_Fwd_Loop"] },
    "budget": { "downloadMB": 1.3 }
  }
}
```

- **`keep`:** the clips to ship, by name or glob; the others are removed from the output. A pack
  you bought or downloaded has far more clips than a game plays: the toolkit's `ualHumanoid` keeps
  73 of the 254 in Quaternius' two packs. An entry that matches no clip warns, listing the file's
  clips. Without `keep`, every clip ships.
- **`stripConstantTracks`** (on): a track that holds its bone at its rest for the whole clip is
  dropped, and the bone then plays its own rest. Most of a humanoid's tracks are its bones' translations and scales, which never change: of the library's 14,235 channels, 10,501 are dropped so. It also keeps a
  character's own proportions on another's clips, since its bones keep their own lengths.
- **`resample`** and **`cubicToLinear`** (both on) take out the keys the others interpolate to and
  bake cubic curves into linear keys. The toolkit's clips play within 1 mm of their source with
  all three; leave them on.
- **`budget.downloadMB`**: over it, `yarn assets` lists the asset and exits 1 and a production
  build of a scene using it fails (the dev server only warns). The toolkit's libraries set theirs
  just over what they are (`ualHumanoid` 1.3 MB, the MPFB human's retargeted clips 1.4), so a clip
  kept by mistake shows ([Budgets](hub:techniques/asset-optimization#budgets)).

A model that carries its own clips (a robot arm, a chest, a door) takes the same `optimize.animation`
in its own import JSON.

## What the encode does

```bash
yarn assets --only myLibrary
```

The run line counts the clips, their channels and their bytes before and after, and the lock file
(`assets.lock.json`) keeps the figures. What the toolkit's library went through (2026-12-07, 73
clips on a 65-bone skeleton):

| Step                                        | Size                      |
| ------------------------------------------- | ------------------------- |
| Every frame of every bone, as exported      | 11.3 MB                   |
| Blender's exporter, Optimize Animation Size | 4.4 MB                    |
| The asset pipeline                          | 1.23 MB (292 KiB gzipped) |

- **About 70 % of a clip library's file is glTF JSON**, a channel and a sampler for each track: so
  fewer clips, and fewer bones that move, save more than fewer keys.
- **The compression** stores a rotation's keys as 16-bit quaternions and a translation's in 12-bit
  steps of its size: a root that travels 8-16 m in one clip moves in 2 mm steps. A long clip of
  travel that needs finer keeps its keys as floats (`"mesh": { "quantize": false }`), a larger
  file.

## The animation manifest

The encode also describes each clip, in the lock file's entry (`animationManifest`) and, in the
development data, as the import's `__animation`: the skeleton's nodes and skins, the bone root
motion is read from (the skin's root joint: `root`), and per clip:

```json
{
  "name": "Walk_Fwd_Loop",
  "duration": 1.333333,
  "frameRate": 30,
  "frames": 40,
  "tracks": 53,
  "rootMotion": { "delta": [0, 0, 1.35], "distance": 1.35, "speed": 1.0125, "turn": 0 }
}
```

- **`rootMotion`** is the root's travel over the clip (`delta`, in the engine's space: +z the
  facing, +x the character's left), its path on the ground (`distance`), its `speed` and its yaw
  (`turn`, radians, positive left: `Turn90_L`'s is 1.5708). They're the figures to give a graph:
  a blend space's points are its clips' root velocities (the walk's 1.0125 m/s forward), and the
  engine reads the same root motion from the clip at runtime for a speed or distance match.
- **The root's speed isn't always the feet's.** In the library's forward walks, jog and sprint a
  planted foot slides about 10 % of the root's speed; in the backward and sideways ones 35-60 %
  (`Jog_Bwd_Loop`'s planted foot moves at 1.9 m/s against the root's 3.2). A body moving at the
  root's speed then shows the feet sliding in those clips: the graph's `FOOT_LOCK` holds them
  ([Pose modifiers](hub:features/animation#pose-modifiers)).
- The animation editor's Clips tab shows the same figures, each clip's length and root speed.

The engine reads the clips themselves from the GLB at runtime, not from the manifest: production
data has none.

## Which model plays which clips

- **By bone name.** A clip plays on any model with its bones' names: a model and a library are
  listed together in the scene's `importedAssets`, and
  `playClip(hero, { importId: 'myLibrary', name: 'Walk_Fwd_Loop' })` plays it
  ([Playing a clip](hub:features/animation#playing-a-clip)). A
  bone of the library the model lacks is warned once and left out; a bone of the model the clip
  doesn't move stays at its rest.
- **The animation editor** lists a library on a model's Clips tab when the model has at least 80 % of
  the library's bones ([Models and their clips](hub:features/animation#models-and-their-clips)): the
  quickest look at whether a library fits.
- **The same rest pose.** A clip's rotations replace each bone's, so a model whose bones point
  another way at rest bends wrong in every clip, whatever their names. A library made for another
  skeleton is retargeted (below).

## The rig JSON

A model the [animation graph](hub:features/animation#the-animation-graph) plays needs its rig JSON
beside its import: the [bone roles](hub:features/animation#layers-and-bone-masks) (`HIPS`,
`SPINE_1`, `LEFT_FOOT`, …) by which a graph's Bone masks and pose modifiers find their bones,
whatever the rig names them, and the sockets that hold its items. So one graph plays on rigs with
different bones: the toolkit's locomotion graph runs on the mannequins' 65 bones and the MPFB
human's 164.

- **A model on the toolkit's skeleton** copies `ualMannequin.rig.json`, as the
  [rigging guide](hub:techniques/animation-blender-rigging#4-export-the-character) does.
- **Any other** gets one from the animation editor's **New rig…** (on the Skeleton tab) or the
  Create dialog's Rig form: **Find its roles by its bones' names** gives each role the bone whose
  name says it, from the library's names, MPFB's, Mixamo's (`mixamorig:`) and Blender's (`.L`,
  `_l`). Check them on the skeleton, and add what it missed
  ([Editing a rig](hub:features/animation#editing-a-rig)).
- **A twist bone** (MPFB's second upper and lower arm and leg segments) has a role of its own
  (`LEFT_UPPER_ARM_TWIST`, `LEFT_LOWER_ARM_TWIST`, …), which the animation LOD's preset stops
  posing far away. A rig without twist bones leaves them out.

## Retargeting a library onto your skeleton

When your character's skeleton isn't the library's (other bones, other proportions, an A-pose for
the library's T-pose), the library's clips are moved onto it once, in Blender, and baked into a
clip GLB of its own: the engine does no retargeting at runtime. The toolkit's MPFB human, 164 bones
in an A-pose, plays the library's 73 clips and its gap clips this way.

The toolkit's retarget is a Python module, [`retarget.py`](repo:devTools/blender/retarget.py),
that names no rig: you give it a map of the two skeletons. Each frame it:

1. **Poses your skeleton into the library's rest** (the rest correction): each limb segment swung
   to point as the library's does, a hand also twisted so its palm lies as the library's. So a
   T-pose library plays on an A-pose rig.
2. **Matches rotations in world space** through that correction: a mapped bone of yours turns as
   its library bone turns, whatever its own axes and roll.
3. **Spreads a rotation over the bones between mapped ones:** a spine of five over the library's
   three, a forearm's twist bone taking half the wrist's twist.
4. **Moves only two bones:** the root-motion bone (the library's root, scaled) and the hips (their
   offset from rest, scaled), the scale the ratio of the two hips' rest heights. Every other bone
   keeps its own length, so your character keeps its proportions.
5. Leaves every bone you don't map at its rest relative to its parent: the toes, the face, the
   metacarpals.

### The map

A `RetargetMap`, by bone name (the MPFB human's, `retarget_map()` in
[`buildMpfbHuman.py`](repo:devTools/blender/buildMpfbHuman.py), is the worked example):

| Field    | What it holds                                                                                                                  | The MPFB human's                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `bones`  | Library bone → your bone, the rotations matched. It must map the root and the hips.                                            | `pelvis` → `root` (MPFB's hips), `spine_01`-`03` → `spine04`, `spine02`, `spine01` |
| `root`   | (library, yours): the root-motion bones.                                                                                       | (`root`, `ground`)                                                                 |
| `hips`   | (library, yours): the hips.                                                                                                    | (`pelvis`, `root`)                                                                 |
| `align`  | The rest correction: (your bone, your end bone, library bone, library end bone), your segment swung to point as the library's. | Each arm, leg, foot, hand and finger segment                                       |
| `across` | Your bone → ((from, to), (from, to)): after the swing, twisted so the line between two of its children lies as the library's.  | Each wrist, by its index and little finger                                         |
| `shares` | Your bone → (its mapped descendant, share, twist only): the bone takes that share of the rotation the descendant needs.        | `spine05` and `spine03` 0.5; the forearm's second segment half the wrist's twist   |

A bone your rig has and the library hasn't (a tail, a cape) isn't in the map and stays at rest;
one the library has and your rig hasn't (the library's toes, `ball`, against MPFB's five) is simply
left out.

### The script

Open your character's `.blend` in a background Blender and run a script like this one. It imports
the library beside your armature, bakes every clip, takes the library out again and exports your
armature alone with its baked clips:

```python title="retargetMyHero.py"
"""ualHumanoid's clips on my character's skeleton, baked into a clip GLB. Run:
blender -b myHero.blend --python-exit-code 1 --python retargetMyHero.py -- <repo root> <output.glb>
Nothing is saved to the .blend."""

import os
import sys

import bpy

repo, output = sys.argv[sys.argv.index("--") + 1 :][:2]
sys.path.insert(0, os.path.join(repo, "devTools", "blender"))
import retarget  # noqa: E402
from exportGlb import export_glb  # noqa: E402

bpy.context.scene.render.fps = 30  # the library's
target = bpy.data.objects["Armature"]  # your character's armature

mapping = retarget.RetargetMap(
    bones={"root": "root", "pelvis": "hips", "spine_01": "spine", "Head": "head"},  # … every bone
    root=("root", "root"),
    hips=("pelvis", "hips"),
    align=[("upperarm.L", "forearm.L", "upperarm_l", "lowerarm_l")],  # … every limb segment
)

# The library beside it, none of its clips on it
before_objects, before_actions = set(bpy.data.objects), set(bpy.data.actions)
bpy.ops.import_scene.gltf(
    filepath=os.path.join(repo, "src/toolkit/animations/ualHumanoid/ualHumanoid.glb"),
    guess_original_bind_pose=False,
)
brought = [o for o in bpy.data.objects if o not in before_objects]
source = next(o for o in brought if o.type == "ARMATURE")
source.animation_data.action = None
for track in list(source.animation_data.nla_tracks):
    source.animation_data.nla_tracks.remove(track)
clips = [a for a in bpy.data.actions if a not in before_actions]

rig = retarget.Retarget(source, target, mapping)
baked = []
for clip in clips:
    start, end = (round(f) for f in clip.frame_range)
    baked.append(rig.bake(clip, f"{clip.name}.baked", range(start, end + 1)))

# The library out, the baked clips under its clips' names: the exporter takes every action the
# armature can play
for clip in clips:
    bpy.data.actions.remove(clip)
for obj in brought:
    bpy.data.objects.remove(obj)
for action in baked:
    action.name = action.name.removesuffix(".baked")
for obj in bpy.data.objects:
    obj.select_set(obj == target)
export_glb(output, animations=True)
```

- **`Retarget` checks the map** first and stops naming every bone it can't find, on either side.
- **Other actions in your file** (clips of your own) are exported with the baked ones: take them out
  first, or export them on purpose.
- The bake keys every frame, and the asset pipeline takes out the keys it doesn't need.

Run on the MPFB human with its map, this script bakes the same clips as the toolkit's build: the
feet, hands and head of `Walk_Fwd_Loop` within 0.004 mm of the shipped `mpfbHumanClips.glb`
(2026-12-25, Blender 5.3).

### After the bake

1. **Its import JSON and `yarn assets`**, as any clip library: a `keep` isn't needed, the bake has
   the library's kept clips. Give it a `downloadMB` (the MPFB human's: 1.4 MB for the 73 clips on
   its 164 bones, against the library's 1.23 MB on 65).
2. **Its clip sets.** A clip set names the import its clips are in, so each set your character
   uses gets a copy naming your clip GLB, with the same slots, markers, notifies and contacts: the
   toolkit's `humanoidLocomotionMpfb` is `humanoidLocomotion` for the MPFB human. A character asset's
   `clipSets` names your copies ([Clip sets](hub:features/animation#clip-sets)).
3. **Look at it** in the animation editor beside the library on a mannequin: picking another model
   keeps the clip and its time when it has a clip of that name.

### What it leaves

Your character keeps its own limb lengths, so where they differ from the library's the feet can't
land exactly where the library's do. Measured on the MPFB human against the library (2026-12-07,
every clip, a foot planted while the library's moves under 0.15 m/s):

- The ankle's height off its rest is 8 mm from the library's in the median clip, 22 mm at most in
  the clips on the feet (the crouches), 46-68 mm in the clips on the floor and in the air (`Roll`,
  `KipUp`, the slides), where the legs' proportions show.
- A planted foot slides 0.10 m/s at most in the median clip; `Sprint_Loop` the most, 0.58.

That's for the runtime to plant: the locomotion graph's `FOOT_LOCK` holds a planted foot where it
went down and its `FOOT_IK` puts the feet on the floor
([Pose modifiers](hub:features/animation#pose-modifiers)), on any rig with the foot roles.

::: dev-only In this repo
`buildMpfbHuman.py`'s `build_clip_set` is the script above with a check per frame (`FeetCheck`: the
figures under What it leaves, into `report.json` with `--renders`) and renders of the human beside
Quaternius' mannequin. `devTools/animation/humanoidLocomotionClipSets.test.ts` checks that each
library's clip set and its MPFB copy agree within two frames.
:::

## Read next

- [Build a locomotion graph](hub:techniques/animation-locomotion-graph): the clips on a
  character, a graph of your own from nothing.
- [Rig and animate a character in Blender](hub:techniques/animation-blender-rigging): a character
  and clips on the toolkit's skeleton, no retarget needed.
- [Skins and animations](hub:techniques/asset-optimization#skins-and-animations): every option, the
  skin weights, a skinned mesh's distant level.
- The Animation feature's [Clip sets](hub:features/animation#clip-sets) and
  [Humanoid locomotion](hub:features/animation#its-clip-sets): the toolkit's sets.
