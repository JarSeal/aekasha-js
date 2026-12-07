"""Builds the toolkit's humanoid clip library (p381 Phase 2) from Quaternius' Universal Animation
Library 1 and 2 in src/toolkit/animations/ualHumanoid/source/raw/ (the Source tiers' .blend files,
gitignored: see that folder's CREDITS.md row), so it can be made again from the downloads.

- library: src/toolkit/animations/ualHumanoid/ualHumanoid.glb, the library's skeleton and the clips
  its import JSON keeps (`optimize.animation.keep`, read here: one list), both packs in one file. No
  mesh, deform bones only, every frame sampled, root motion on `root` (the .blend's own: p382 plays
  a clip in place by leaving `root` out). UAL1.blend's `Armature` (a Rigify rig: the actions key its
  controls, the deform bones follow through constraints) with both packs' actions appended;
  Crouch_Bwd_R_Loop's range set to 0-60 (its keys start at -12, a lead-in its loop doesn't close
  over).
- mannequin: src/toolkit/models/characters/ualMannequin/ualMannequin.glb, UAL1.blend's `Mannequin`
  (Quaternius' male mannequin, 13,744 triangles, its two plain materials) on the same armature's
  deform bones, no clips (p381 R4): the character the library's clips play on as they are.

Nothing is saved as a .blend, and the packs' files are only read (`libraries.load`).

Run (a Windows blender.exe from WSL2 takes `wslpath -w` paths; the names pick the outputs):
blender -b --factory-startup --python-exit-code 1 --python buildUalHumanoid.py -- <repo root> [library] [mannequin]
then `yarn assets --only ualHumanoid,ualMannequin`.
"""

import fnmatch
import json
import os
import re
import sys

import bpy

sys.dont_write_bytecode = True

args = sys.argv[sys.argv.index("--") + 1 :]
REPO_ROOT = args[0]
ONLY = set(args[1:])
TARGETS = ("library", "mannequin")
for name in ONLY:
    if name not in TARGETS:
        raise SystemExit(f"Unknown output {name!r}: one of {', '.join(TARGETS)}")

RAW = os.path.join(REPO_ROOT, "src", "toolkit", "animations", "ualHumanoid", "source", "raw")
PACKS = (
    os.path.join(RAW, "ual1", "UAL1.blend"),
    os.path.join(RAW, "ual2", "UAL2.blend"),
)
LIBRARY_DIR = os.path.join(REPO_ROOT, "src", "toolkit", "animations", "ualHumanoid")
LIBRARY_JSON = os.path.join(LIBRARY_DIR, "ualHumanoid.importedAsset.json")
LIBRARY_GLB = os.path.join(LIBRARY_DIR, "ualHumanoid.glb")
MANNEQUIN_GLB = os.path.join(
    REPO_ROOT, "src", "toolkit", "models", "characters", "ualMannequin", "ualMannequin.glb"
)

ARMATURE = "Armature"
MANNEQUIN = "Mannequin"
# Actions whose keys start before the clip: the range the clip plays
FRAME_RANGES = {"Crouch_Bwd_R_Loop": (0, 60)}


def progress(line):
    print(f"[aek] {line}", flush=True)


def expand_braces(pattern):
    """`{a,b}` alternatives into plain fnmatch patterns, as the asset pipeline's globs read them"""
    match = re.search(r"\{([^{}]*)\}", pattern)
    if not match:
        return [pattern]
    head, tail = pattern[: match.start()], pattern[match.end() :]
    return [p for alt in match.group(1).split(",") for p in expand_braces(head + alt + tail)]


def read_keep_list():
    with open(LIBRARY_JSON, encoding="utf-8") as file:
        keep = json.load(file)["optimize"]["animation"]["keep"]
    return [p for entry in keep for p in expand_braces(entry)]


def new_file():
    bpy.ops.wm.read_homefile(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 30
    scene.render.fps_base = 1
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1


def append_objects(blend, names):
    """The named objects, linked to the scene, in the order named; the armature in its pose"""
    with bpy.data.libraries.load(blend, link=False) as (src, dst):
        missing = [name for name in names if name not in src.objects]
        if missing:
            raise SystemExit(f"No {', '.join(missing)} object in {blend}")
        dst.objects = list(names)
    for obj in dst.objects:
        bpy.context.scene.collection.objects.link(obj)
        if obj.type == "ARMATURE":
            obj.data.pose_position = "POSE"
    return dst.objects


def append_actions(patterns):
    """The actions of both packs matching `patterns`; fails on a pattern matching none, and on a
    name in both packs (only `A_TPose` is, and nothing keeps it)"""
    found = {}
    for blend in PACKS:
        with bpy.data.libraries.load(blend, link=False) as (src, _):
            names = list(src.actions)
        for name in names:
            if any(fnmatch.fnmatchcase(name, p) for p in patterns):
                if name in found:
                    raise SystemExit(f"Action {name!r} is in both packs: rename or drop it")
                found[name] = blend
    unmatched = [p for p in patterns if not any(fnmatch.fnmatchcase(n, p) for n in found)]
    if unmatched:
        raise SystemExit(f"The keep list's {', '.join(unmatched)} match no action")
    actions = []
    for blend in PACKS:
        wanted = [name for name, source in found.items() if source == blend]
        with bpy.data.libraries.load(blend, link=False) as (_, dst):
            dst.actions = wanted
        for action in dst.actions:
            if action.name not in found:
                raise SystemExit(f"{action.name!r} was renamed on append: a name clash")
            actions.append(action)
    return actions


def set_frame_ranges(actions):
    for action in actions:
        if action.name in FRAME_RANGES:
            start, end = FRAME_RANGES[action.name]
            action.use_frame_range = True
            action.frame_start, action.frame_end = start, end
            progress(f"{action.name}: frames {start}-{end} (keys from {action.curve_frame_range[0]:g})")


def select_only(objects):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]


def export_glb(path, animations):
    """The selection as a GLB: deform bones only, rest position armature, every frame sampled, every
    channel kept (Quaternius' own export settings), but the exporter's optimizer on: it drops the
    keys its neighbours repeat, losslessly (7e-6 against the full export, 11.3 -> 4.4 MB), the
    asset pipeline doing the rest"""
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_extras=False,
        export_materials="EXPORT",
        export_tangents=False,
        export_draco_mesh_compression_enable=False,
        export_skins=True,
        export_def_bones=True,
        export_rest_position_armature=True,
        export_animations=animations,
        export_animation_mode="ACTIONS",
        export_anim_single_armature=True,
        export_force_sampling=True,
        export_frame_step=1,
        export_frame_range=False,
        export_anim_slide_to_zero=False,
        export_negative_frame="SLIDE",
        export_optimize_animation_size=True,
        export_optimize_animation_keep_anim_armature=True,
        export_bake_animation=False,
    )


def build_library():
    new_file()
    keep = read_keep_list()
    (armature,) = append_objects(PACKS[0], [ARMATURE])
    actions = append_actions(keep)
    progress(f"library: {len(actions)} actions from {len(keep)} keep entries")
    set_frame_ranges(actions)
    # The exporter takes every action the armature can play: the one the armature brings with it
    # (A_TPose) goes, as do its NLA tracks
    kept = set(actions)
    for action in [a for a in bpy.data.actions if a not in kept]:
        bpy.data.actions.remove(action)
    for action in actions:
        action.use_fake_user = True
    animation = armature.animation_data or armature.animation_data_create()
    for track in list(animation.nla_tracks):
        animation.nla_tracks.remove(track)
    animation.action = actions[0]
    select_only([armature])
    export_glb(LIBRARY_GLB, animations=True)
    progress(f"library: {os.path.getsize(LIBRARY_GLB) / 1e6:.2f} MB -> {LIBRARY_GLB}")


def build_mannequin():
    new_file()
    armature, mannequin = append_objects(PACKS[0], [ARMATURE, MANNEQUIN])
    if mannequin.parent != armature:
        raise SystemExit(f"{MANNEQUIN!r} isn't parented to {ARMATURE!r}")
    os.makedirs(os.path.dirname(MANNEQUIN_GLB), exist_ok=True)
    select_only([armature, mannequin])
    export_glb(MANNEQUIN_GLB, animations=False)
    progress(f"mannequin: {os.path.getsize(MANNEQUIN_GLB) / 1e6:.2f} MB -> {MANNEQUIN_GLB}")


if not ONLY or "library" in ONLY:
    build_library()
if not ONLY or "mannequin" in ONLY:
    build_mannequin()
