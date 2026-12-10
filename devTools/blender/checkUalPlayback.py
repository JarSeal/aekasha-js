"""Plays the humanoid clip library on both mannequins in a background Blender (p381 Phase 2 step 4),
from the asset pipeline's outputs (the encoded GLBs `assets.lock.json` names: the clips resampled,
their constant tracks stripped, meshopt's filters on), and measures what the encode costs.

- Each mannequin's import gets the library's clips by bone name, as p382's runtime will: a track the
  pipeline stripped is left at the bone's rest, which is what a missing track means.
- The measure: every deform bone's head, in world space, at every frame of every clip, on
  ualMannequin's import against the same frame of the original action on UAL1.blend's / UAL2.blend's
  Rigify rig (the source the library was exported from). `report.json` gets each clip's largest and
  99th-percentile distance and the bone and frame of the largest.
- The renders: both mannequins side by side at `WALK`'s frame (EEVEE, on a floor), and a few frames
  of fast clips (`FAST`), into <out dir>.

The `mpfb` part (p381 Phase 3 step 3) does the same for the MPFB human: its encoded clips
(mpfbHumanClips) on its encoded import against the baked clips before the encode (the source GLB,
mpfbHumanClips.glb, on its own import), every bone's head (`mpfb_report.json`), and a render of
the human (its source GLB: the encoded one's KTX2 textures don't import) beside Quaternius'
mannequin at `WALK`'s frame. It needs no downloads.

The `gap` part (p381 Phase 5) does both for the gap clips, without downloads: their encoded output
(ualHumanoid_gapClips) on ualMannequin's import against their source, the actions of
ualHumanoid_gapClips.blend on its control rig (`gap_report.json`), and the MPFB human's
(mpfbHumanGapClips) against their source GLB (`mpfb_gap_report.json`); no renders (the build's
contact sheets show them).

Run (a Windows blender.exe from WSL2 takes `wslpath -w` paths; the names pick the parts, all by
default):
blender -b --factory-startup --python-exit-code 1 --python checkUalPlayback.py -- <repo root> <out dir> [library] [mpfb] [gap]
after `yarn assets` (it reads the lock's outputs). The library part needs the source/raw/
downloads: its reference is the original actions.
"""

import json
import math
import os
import re
import sys

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True

args = sys.argv[sys.argv.index("--") + 1 :]
REPO_ROOT, OUT = args[0], args[1]
PARTS = set(args[2:]) or {"library", "mpfb", "gap"}
for part in PARTS - {"library", "mpfb", "gap"}:
    raise SystemExit(f"Unknown part {part!r}: library, mpfb or gap")
os.makedirs(OUT, exist_ok=True)

RAW = os.path.join(REPO_ROOT, "src", "toolkit", "animations", "ualHumanoid", "source", "raw")
PACKS = (os.path.join(RAW, "ual1", "UAL1.blend"), os.path.join(RAW, "ual2", "UAL2.blend"))
GAP_BLEND = os.path.join(REPO_ROOT, "src", "toolkit", "animations", "ualHumanoid", "ualHumanoid_gapClips.blend")
SOURCES = {
    "library": "src/toolkit/animations/ualHumanoid/ualHumanoid.glb",
    "ualMannequin": "src/toolkit/models/characters/ualMannequin/ualMannequin.glb",
    "aekashaMannequin": "src/toolkit/models/characters/aekashaMannequin/aekashaMannequin.glb",
    "mpfbHuman": "src/toolkit/models/characters/mpfbHuman/mpfbHuman.glb",
    "mpfbHumanClips": "src/toolkit/models/characters/mpfbHuman/mpfbHumanClips.glb",
    "gapClips": "src/toolkit/animations/ualHumanoid/ualHumanoid_gapClips.glb",
    "mpfbHumanGapClips": "src/toolkit/models/characters/mpfbHuman/mpfbHumanGapClips.glb",
}
FPS = 30
# The screenshot's clip and frame, and the fast clips rendered at a few frames
WALK = ("Walk_Fwd_Loop", 10)
FAST = (("Sprint_Loop", (0, 5, 10, 15)), ("Slide_Start", (0, 8, 16, 24)), ("Roll", (0, 11, 22, 33)))


def progress(line):
    print(f"[aek] {line}", flush=True)


def read_outputs():
    """Each source's encoded output, from the lock (a stale or missing one fails: run yarn assets)"""
    with open(os.path.join(REPO_ROOT, "assets.lock.json"), encoding="utf-8") as file:
        entries = json.load(file)["entries"].values()
    outputs = {}
    for key, source in SOURCES.items():
        urls = [e["url"] for e in entries if e["source"] == source]
        if len(urls) != 1:
            raise SystemExit(f"{len(urls)} lock entries for {source}: run yarn assets")
        outputs[key] = os.path.join(REPO_ROOT, "src", "public", *urls[0].strip("/").split("/"))
    return outputs


def import_glb(path):
    """The GLB's objects, imported as the engine reads it: rest from the nodes, no bind pose guess"""
    armature, meshes, _ = import_glb_actions(path)
    return armature, meshes


def import_glb_actions(path):
    """`import_glb`, and the GLB's actions by their clip names (a name another import took first
    gets Blender's `.001`, taken off here)"""
    before, actions = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=path, guess_original_bind_pose=False, import_scene_as_collection=False)
    objects = [o for o in bpy.data.objects if o not in before]
    armature = next(o for o in objects if o.type == "ARMATURE")
    brought = {re.sub(r"\.\d{3}$", "", a.name): a for a in bpy.data.actions if a not in actions}
    if armature.animation_data:
        armature.animation_data_clear()
    return armature, [o for o in objects if o.type == "MESH"], brought


def reset_pose(armature):
    """Every bone to its rest: Blender keeps a bone's pose when the next action doesn't key it, and
    a track the pipeline stripped means the rest pose"""
    for bone in armature.pose.bones:
        bone.location = (0, 0, 0)
        bone.rotation_quaternion = (1, 0, 0, 0)
        bone.rotation_euler = (0, 0, 0)
        bone.scale = (1, 1, 1)


def play(armature, action):
    reset_pose(armature)
    data = armature.animation_data or armature.animation_data_create()
    data.action = action
    data.action_slot = action.slots[0]


def deform_heads(armature, names):
    world = armature.matrix_world
    return [world @ armature.pose.bones[name].head for name in names]


def percentile(values, p):
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(len(ordered) * p))]


def measure(scene, library_actions, mannequin, rig, rig_actions, names, root=None):
    """Every clip's per-frame distance between the import's bone heads and the reference rig's;
    with `root` (a bone in both), also the pose's alone: each head relative to the root's, so an
    offset of the whole skeleton (the root motion's translation) is left out"""
    report = {}
    for name, action in sorted(library_actions.items()):
        play(mannequin, action)
        play(rig, rig_actions[name])
        last = round(action.frame_range[1])
        distances, worst, pose_worst = [], (0.0, "", 0), 0.0
        for frame in range(0, last + 1):
            # Rigify's constraints settle on the second evaluation (p381 Phase 0)
            scene.frame_set(frame)
            scene.frame_set(frame)
            got = deform_heads(mannequin, names)
            want = deform_heads(rig, names)
            if root:
                offset = deform_heads(mannequin, [root])[0] - deform_heads(rig, [root])[0]
            for bone, a, b in zip(names, got, want):
                d = (a - b).length
                distances.append(d)
                if d > worst[0]:
                    worst = (d, bone, frame)
                if root:
                    pose_worst = max(pose_worst, (a - b - offset).length)
        report[name] = {
            "frames": last + 1,
            "maxMm": round(worst[0] * 1000, 2),
            "p99Mm": round(percentile(distances, 0.99) * 1000, 2),
            "worstBone": worst[1],
            "worstFrame": worst[2],
        }
        line = f"{name}: max {report[name]['maxMm']} mm ({worst[1]} @{worst[2]}), p99 {report[name]['p99Mm']} mm"
        if root:
            report[name]["poseMaxMm"] = round(pose_worst * 1000, 2)
            line += f", the pose alone {report[name]['poseMaxMm']} mm"
        progress(line)
    return report


def setup_render(scene):
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x, scene.render.resolution_y = 1200, 800
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("World")
    world.color = (0.25, 0.27, 0.3)
    scene.world = world
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = 3
    sun.rotation_euler = (math.radians(50), 0, math.radians(35))
    scene.collection.objects.link(sun)
    bpy.ops.mesh.primitive_plane_add(size=30)
    floor = bpy.context.active_object
    floor_material = bpy.data.materials.new("Floor")
    floor_material.diffuse_color = (0.55, 0.57, 0.6, 1)
    if floor_material.node_tree:  # Blender 5 makes a material's nodes with it (use_nodes is deprecated)
        floor_material.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.5, 0.52, 0.55, 1)
    floor.data.materials.append(floor_material)
    camera = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    camera.data.lens = 50
    scene.collection.objects.link(camera)
    scene.camera = camera
    return camera


def shoot(scene, camera, target, path, distance=5.5):
    camera.location = target + Vector((distance * 0.75, -distance, distance * 0.28))
    camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def new_file():
    bpy.ops.wm.read_homefile(use_empty=True)
    bpy.context.scene.render.fps, bpy.context.scene.render.fps_base = FPS, 1


def check_library(outputs):
    new_file()
    scene = bpy.context.scene

    library, _ = import_glb(outputs["library"])
    library_actions = {a.name: a for a in bpy.data.actions}
    library.animation_data_clear()
    ual, _ = import_glb(outputs["ualMannequin"])
    aekasha, _ = import_glb(outputs["aekashaMannequin"])
    for action in bpy.data.actions:
        if action.name not in library_actions:
            raise SystemExit(f"A character import brought an action: {action.name}")
    progress(f"imported: {len(library_actions)} clips, {len(ual.data.bones)} and {len(aekasha.data.bones)} bones")

    # The reference: the original Rigify rig and the kept clips' original actions
    with bpy.data.libraries.load(PACKS[0], link=False) as (_, dst):
        dst.objects = ["Armature"]
    rig = dst.objects[0]
    scene.collection.objects.link(rig)
    rig_actions = {}
    for blend in PACKS:
        with bpy.data.libraries.load(blend, link=False) as (src, dst):
            dst.actions = [n for n in src.actions if n in library_actions]
        rig_actions.update({a.name.removesuffix(".001"): a for a in dst.actions})
    missing = [n for n in library_actions if n not in rig_actions]
    if missing:
        raise SystemExit(f"No original action for {', '.join(missing)}")
    rig.animation_data_create()
    rig.location.x = 50  # out of the renders
    ual.location.x = rig.location.x
    names = [b.name for b in rig.data.bones if b.use_deform]

    report = measure(scene, library_actions, ual, rig, rig_actions, names)
    with open(os.path.join(OUT, "report.json"), "w", encoding="utf-8") as file:
        json.dump(report, file, indent=1)
    worst = max(report.items(), key=lambda item: item[1]["maxMm"])
    progress(f"all clips: largest {worst[1]['maxMm']} mm ({worst[0]}), p99 at most {max(r['p99Mm'] for r in report.values())} mm")

    # The renders: the two side by side, 0.9 m apart
    rig.location.x = 50
    ual.location.x, aekasha.location.x = -0.45, 0.45
    camera = setup_render(scene)
    clip, frame = WALK
    for arm in (ual, aekasha):
        play(arm, library_actions[clip])
    scene.frame_set(frame)
    target = (deform_heads(ual, ["pelvis"])[0] + deform_heads(aekasha, ["pelvis"])[0]) / 2
    shoot(scene, camera, target, os.path.join(OUT, f"walk_{clip}_{frame}.png"))
    for clip, frames in FAST:
        for arm in (ual, aekasha):
            play(arm, library_actions[clip])
        for frame in frames:
            scene.frame_set(frame)
            target = (deform_heads(ual, ["pelvis"])[0] + deform_heads(aekasha, ["pelvis"])[0]) / 2
            shoot(scene, camera, target, os.path.join(OUT, f"{clip}_{frame}.png"))
    progress(f"renders and report.json in {OUT}")


def check_mpfb(outputs, clips="mpfbHumanClips", report_name="mpfb_report.json", render=True):
    """The MPFB human's encoded clips (`clips`: the library's or the gap clips) on its encoded
    import against the baked clips before the encode, and the walk render"""
    new_file()
    scene = bpy.context.scene
    carrier, _, clip_actions = import_glb_actions(outputs[clips])
    human, _, brought = import_glb_actions(outputs["mpfbHuman"])
    if brought:
        raise SystemExit(f"mpfbHuman's import brought actions: {', '.join(brought)}")
    source = os.path.join(REPO_ROOT, *SOURCES[clips].split("/"))
    rig, _, rig_actions = import_glb_actions(source)
    missing = [n for n in clip_actions if n not in rig_actions]
    if missing or len(rig_actions) != len(clip_actions):
        raise SystemExit(f"The source and the output have different clips: {', '.join(missing)}")
    # The clips' own skeleton only carried the actions: they play on the human's
    bpy.data.objects.remove(carrier)
    human.location.x = rig.location.x = 50  # out of the renders
    names = [b.name for b in rig.data.bones]
    progress(f"mpfb: {len(clip_actions)} clips, {len(human.data.bones)} bones")
    report = measure(scene, clip_actions, human, rig, rig_actions, names, root="ground")
    with open(os.path.join(OUT, report_name), "w", encoding="utf-8") as file:
        json.dump(report, file, indent=1)
    for key, what in (("maxMm", "as played"), ("poseMaxMm", "the pose alone")):
        worst = max(report.items(), key=lambda item: item[1][key])
        median = sorted(r[key] for r in report.values())[len(report) // 2]
        progress(f"{clips}, {what}: largest {worst[1][key]} mm ({worst[0]}), median clip {median} mm")
    if not render:
        return

    # The render: Quaternius' mannequin playing the library's clip, the human (its source GLB, for
    # its textures) the retargeted one, 0.9 m apart
    library, _, library_actions = import_glb_actions(outputs["library"])
    bpy.data.objects.remove(library)
    ual, _ = import_glb(outputs["ualMannequin"])
    shown, _ = import_glb(os.path.join(REPO_ROOT, *SOURCES["mpfbHuman"].split("/")))
    ual.location.x, shown.location.x = -0.45, 0.45
    camera = setup_render(scene)
    clip, frame = WALK
    play(ual, library_actions[clip])
    play(shown, clip_actions[clip])
    scene.frame_set(frame)
    target = (deform_heads(ual, ["pelvis"])[0] + deform_heads(shown, ["root"])[0]) / 2
    shoot(scene, camera, target, os.path.join(OUT, f"mpfb_walk_{clip}_{frame}.png"))
    progress(f"mpfb: the render and mpfb_report.json in {OUT}")


def check_gap(outputs):
    """The gap clips' encoded output on ualMannequin's import against their source, the .blend's
    actions on its control rig; then the MPFB human's gap clips (`check_mpfb`)"""
    new_file()
    scene = bpy.context.scene
    gap, _ = import_glb(outputs["gapClips"])
    gap_actions = {a.name: a for a in bpy.data.actions}
    gap.animation_data_clear()
    ual, _ = import_glb(outputs["ualMannequin"])
    with bpy.data.libraries.load(GAP_BLEND, link=False) as (src, dst):
        dst.objects = ["Armature"]
        dst.actions = [n for n in src.actions if n in gap_actions]
    rig = dst.objects[0]
    scene.collection.objects.link(rig)
    rig_actions = {a.name.removesuffix(".001"): a for a in dst.actions}
    missing = [n for n in gap_actions if n not in rig_actions]
    if missing or len(rig_actions) != len(gap_actions):
        raise SystemExit(f"The .blend and the output have different clips: {', '.join(missing)}")
    rig.location.x = ual.location.x = 50
    names = [b.name for b in rig.data.bones if b.use_deform]
    progress(f"gap: {len(gap_actions)} clips")
    report = measure(scene, gap_actions, ual, rig, rig_actions, names)
    with open(os.path.join(OUT, "gap_report.json"), "w", encoding="utf-8") as file:
        json.dump(report, file, indent=1)
    worst = max(report.items(), key=lambda item: item[1]["maxMm"])
    progress(f"gap clips: largest {worst[1]['maxMm']} mm ({worst[0]}), p99 at most {max(r['p99Mm'] for r in report.values())} mm")
    check_mpfb(outputs, "mpfbHumanGapClips", "mpfb_gap_report.json", render=False)


outputs = read_outputs()
if "library" in PARTS:
    check_library(outputs)
if "mpfb" in PARTS:
    check_mpfb(outputs)
if "gap" in PARTS:
    check_gap(outputs)
