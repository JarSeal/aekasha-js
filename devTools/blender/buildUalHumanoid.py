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
- aekasha: src/toolkit/models/characters/aekashaMannequin/aekashaMannequin.glb, the Ækasha
  mannequin (`aekashaMannequin.py`: a low-poly segmented figure in the brand's colours) made on the
  same armature's deform bones, no clips.
- gapClips: src/toolkit/animations/ualHumanoid/ualHumanoid_gapClips.glb, the movement clips the
  packs lack (p381 Phase 5, `gapClips.py`: made from the library's clips on the same control rig,
  test quality) and the upper-body ones (p386: the pistol's draw and holster, reaching for the
  pistol where ualMannequin.rig.json's sockets put it, a two-hand carry idle, and the carries'
  pick-ups and put-downs from the floor, the crate and the lantern held where those sockets hold
  them), exported as the library is; and their source beside it, ualHumanoid_gapClips.blend (the rig, the clips, the
  Ækasha mannequin to look at them on; saved compressed), to improve by hand. With `--renders`, a
  contact sheet per clip (the toolkit's pistol on the draw's and the holster's, in the holster or
  the hand as their grips say; the crate's and the lantern's boxes on the pick-ups' and the
  put-downs', on the floor and on their path) and `gapClips.json` (each clip's check: its feet's
  slide while planted, its ends against the clips it joins, a pistol clip's grip frame and how far
  the hand is from the holstered pistol there, a pick-up's grip frame, the item's floor place, how
  far the hand holds it from its path and how deep a knee or the head goes into it; `sockets`, the
  crate's `carryFrontR` for the rig JSONs).
  The .blend carries a digest of its clips (the text `GAP_DIGEST`): once they're edited by hand the
  script won't make them again over the edits (`--force` does), and the build saves it only when
  the clips it made differ from that digest. `--from-blend` exports the committed
  .blend's clips instead (after a hand edit; the .blend isn't saved).
- rifleClips: src/toolkit/animations/ualHumanoid/ualHumanoid_rifleClips.glb, the rifle stance's
  clips (p404 Phase 5, `rifleClips.py`: made on the same control rig from Pistol_Idle_Loop's body,
  the toolkit's rifle shouldered and both hands on IK to it where ualMannequin.rig.json's weaponR and
  weaponL hold it, the shot's and the reload's rifle moves sampled from KayKit Character Animations
  1.1's two-hand clips in src/toolkit/animations/kaykitRanged/source/raw/, gitignored), exported as
  the library is. With `--renders`, a contact sheet per clip from four sides (the UAL mannequin, the
  toolkit's rifle on the clip's own path) and `rifleClips.json` (per clip and frame: each hand's miss
  from its place on the rifle, each arm's reach, the barrel's yaw and pitch, the right eye from the
  sight line; the notifies' frames; the hands' holds in the rifle's frame). No .blend.

`--renders <dir>` renders each character built (front, side, back, and a frame of
`Jog_Fwd_Loop`) into <dir>, to look at.

Only gapClips saves a .blend (its own), and the packs' files (and KayKit's) are only read.

Run (a Windows blender.exe from WSL2 takes `wslpath -w` paths; the names pick the outputs):
blender -b --factory-startup --python-exit-code 1 --python buildUalHumanoid.py -- <repo root> [--renders <dir>] [--from-blend] [--force] [library] [mannequin] [aekasha] [gapClips] [rifleClips]
then `yarn assets --only ualHumanoid --only ualMannequin --only aekashaMannequin --only ualHumanoid_gapClips --only ualHumanoid_rifleClips`.
"""

import fnmatch
import hashlib
import importlib.util
import json
import math
import os
import re
import sys

import bpy
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True
# Its siblings import each other (aekashaMannequin.py imports modelParts.py)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

args = sys.argv[sys.argv.index("--") + 1 :]
REPO_ROOT = args[0]
RENDERS = None
if "--renders" in args:
    at = args.index("--renders")
    RENDERS = args[at + 1]
    del args[at : at + 2]
FLAGS = {flag for flag in ("--from-blend", "--force") if flag in args}
args = [a for a in args if a not in FLAGS]
ONLY = set(args[1:])
TARGETS = ("library", "mannequin", "aekasha", "gapClips", "rifleClips")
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
GAP_GLB = os.path.join(LIBRARY_DIR, "ualHumanoid_gapClips.glb")
GAP_BLEND = os.path.join(LIBRARY_DIR, "ualHumanoid_gapClips.blend")
RIFLE_CLIPS_GLB = os.path.join(LIBRARY_DIR, "ualHumanoid_rifleClips.glb")
# KayKit Character Animations 1.1's ranged clips (the user's download, gitignored)
KAYKIT_RANGED = os.path.join(
    REPO_ROOT, "src", "toolkit", "animations", "kaykitRanged", "source", "raw", "Animations", "gltf", "Rig_Medium", "Rig_Medium_CombatRanged.glb"
)
# The text in the gap clips' .blend holding the digest of the clips the script saved there
GAP_DIGEST = "aek_gapClips_digest"
CHARACTERS = os.path.join(REPO_ROOT, "src", "toolkit", "models", "characters")
MANNEQUIN_GLB = os.path.join(CHARACTERS, "ualMannequin", "ualMannequin.glb")
AEKASHA_GLB = os.path.join(CHARACTERS, "aekashaMannequin", "aekashaMannequin.glb")
# The UAL rigs' rig JSON (both mannequins' sockets are alike): the pistol clips reach for its sockets
RIG_JSON = os.path.join(CHARACTERS, "ualMannequin", "ualMannequin.rig.json")
# The pistol the contact sheets show on the draw and the holster
PISTOL_GLB = os.path.join(REPO_ROOT, "src", "toolkit", "models", "props", "pistol", "pistol.glb")
# The rifle the rifle clips' sheets show
RIFLE_GLB = os.path.join(REPO_ROOT, "src", "toolkit", "models", "props", "rifle", "rifle.glb")
# The clip a render poses the characters in, and its frame
POSE = ("Jog_Fwd_Loop", 7)

ARMATURE = "Armature"
MANNEQUIN = "Mannequin"
AEKASHA = "AekashaMannequin"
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


def load_sibling(name):
    """A module beside this script (Blender runs it with no package around it)"""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), f"{name}.py")
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


export_glb = load_sibling("exportGlb").export_glb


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


def render_views(name, armature, mesh):
    """The character from the front, the side and the back at rest, then posed in POSE's frame (the
    camera following its root motion), with Workbench's shading, into RENDERS/<name>_<view>.png"""
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "VERTEX" if mesh.data.color_attributes else "MATERIAL"
    scene.display.shading.show_cavity = True
    scene.render.resolution_x, scene.render.resolution_y = 800, 800
    camera = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    camera.data.type = "ORTHO"
    scene.collection.objects.link(camera)
    scene.camera = camera

    def shoot(view, direction):
        depsgraph = bpy.context.evaluated_depsgraph_get()
        evaluated = mesh.evaluated_get(depsgraph)
        corners = [evaluated.matrix_world @ Vector(c) for c in evaluated.bound_box]
        low = Vector([min(c[i] for c in corners) for i in range(3)])
        high = Vector([max(c[i] for c in corners) for i in range(3)])
        middle = (low + high) / 2
        camera.data.ortho_scale = max(high - low) * 1.1
        camera.location = middle + Vector(direction).normalized() * 6
        camera.rotation_euler = (middle - camera.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(RENDERS, f"{name}_{view}.png")
        bpy.ops.render.render(write_still=True)

    armature.data.pose_position = "REST"
    for view, direction in (("front", (0, -1, 0)), ("side", (1, 0, 0)), ("back", (0.6, 1, 0.3))):
        shoot(view, direction)
    clip, at = POSE
    with bpy.data.libraries.load(PACKS[0], link=False) as (_, dst):
        dst.actions = [clip]
    armature.animation_data.action = dst.actions[0]
    armature.data.pose_position = "POSE"
    # Rigify's constraints settle on the second evaluation after an action changes (Phase 0)
    scene.frame_set(at)
    scene.frame_set(at)
    shoot("pose", (1, -1, 0.25))
    shoot("pose_front", (0, -1, 0.1))
    progress(f"{name}: renders in {RENDERS}")


def build_mannequin():
    new_file()
    armature, mannequin = append_objects(PACKS[0], [ARMATURE, MANNEQUIN])
    if mannequin.parent != armature:
        raise SystemExit(f"{MANNEQUIN!r} isn't parented to {ARMATURE!r}")
    os.makedirs(os.path.dirname(MANNEQUIN_GLB), exist_ok=True)
    select_only([armature, mannequin])
    export_glb(MANNEQUIN_GLB, animations=False)
    progress(f"mannequin: {os.path.getsize(MANNEQUIN_GLB) / 1e6:.2f} MB -> {MANNEQUIN_GLB}")
    if RENDERS:
        render_views("ualMannequin", armature, mannequin)


def build_aekasha():
    new_file()
    (armature,) = append_objects(PACKS[0], [ARMATURE])
    mannequin, faces, triangles = load_sibling("aekashaMannequin").create_object(AEKASHA, armature)
    progress(f"aekasha: {faces} faces, {triangles} triangles")
    os.makedirs(os.path.dirname(AEKASHA_GLB), exist_ok=True)
    select_only([armature, mannequin])
    export_glb(AEKASHA_GLB, animations=False)
    progress(f"aekasha: {os.path.getsize(AEKASHA_GLB) / 1e6:.2f} MB -> {AEKASHA_GLB}")
    if RENDERS:
        render_views("aekashaMannequin", armature, mannequin)


def actions_digest(actions):
    """A hash of the actions' keys (names, channels, points, interpolations): what a hand edit
    changes"""
    digest = hashlib.sha256()
    for action in sorted(actions, key=lambda a: a.name):
        digest.update(action.name.encode())
        for layer in action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    for curve in sorted(bag.fcurves, key=lambda c: (c.data_path, c.array_index)):
                        digest.update(f"{curve.data_path}[{curve.array_index}]".encode())
                        for point in curve.keyframe_points:
                            digest.update(f"{point.co[0]:.4f},{point.co[1]:.6f},{point.interpolation}".encode())
    return digest.hexdigest()


def check_gap_blend():
    """Fails when the committed .blend's clips aren't the ones the script last saved there (edited
    by hand): making them again would lose the edits. Returns their digest (None with --force or
    no .blend)"""
    if not os.path.exists(GAP_BLEND) or "--force" in FLAGS:
        return None
    with bpy.data.libraries.load(GAP_BLEND, link=False) as (src, dst):
        dst.texts = [GAP_DIGEST] if GAP_DIGEST in src.texts else []
        dst.actions = list(src.actions)
    saved = dst.texts[0].as_string().strip() if dst.texts else None
    now = actions_digest(dst.actions)
    for text in dst.texts:
        bpy.data.texts.remove(text)
    for action in dst.actions:
        bpy.data.actions.remove(action)
    # The file read stays a library, which the save over it refuses
    for library in [lib for lib in bpy.data.libraries if os.path.samefile(bpy.path.abspath(lib.filepath), GAP_BLEND)]:
        bpy.data.libraries.remove(library)
    if saved != now:
        raise SystemExit(
            f"{GAP_BLEND}'s clips were edited since the script saved them: export them with "
            "--from-blend, or make them again over the edits with --force"
        )
    return saved


def read_rig_json():
    with open(RIG_JSON, encoding="utf-8") as file:
        return json.load(file)


def export_gap_blend():
    """The committed .blend's clips exported as they are (after a hand edit); the .blend not saved"""
    bpy.ops.wm.open_mainfile(filepath=GAP_BLEND, load_ui=False)
    armature = bpy.data.objects[ARMATURE]
    clips = sorted((a for a in bpy.data.actions if a.use_fake_user), key=lambda a: a.name)
    select_only([armature])
    export_glb(GAP_GLB, animations=True)
    progress(f"gapClips: {len(clips)} clips from {GAP_BLEND}, {os.path.getsize(GAP_GLB) / 1e6:.2f} MB -> {GAP_GLB}")
    if RENDERS:
        render_gap_sheets(load_sibling("gapClips"), armature, bpy.data.objects[AEKASHA], clips, {})


def item_box(name, size):
    """A box `size` big in glTF's axes (x, y up, z front), its vertices in Blender's (an object placed
    as an imported GLB's is: `GLTF_FROM_BLENDER`)"""
    x, y, z = (c / 2 for c in size)
    corners = [(sx * x, sz * z, sy * y) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
    faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(corners, [], faces)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def render_gap_sheets(gap, armature, mesh, clips, made):
    """The gap clips' contact sheets, the toolkit's pistol on the pistol clips' and the crate's and
    the lantern's boxes on the pick-ups' and the put-downs' (`made`'s info; none from a .blend),
    imported or made for them, removed after, so the .blend saved later doesn't keep them"""
    objects, meshes, materials = set(bpy.data.objects), set(bpy.data.meshes), set(bpy.data.materials)
    bpy.ops.import_scene.gltf(filepath=PISTOL_GLB, import_scene_as_collection=False)
    (pistol,) = [o for o in bpy.data.objects if o not in objects and o.type == "MESH"]
    items = {name: item_box(name, size) for name, size in gap.ITEM_SIZES.items()}
    new = [o for o in bpy.data.objects if o not in objects]
    render_clip_sheets(armature, mesh, clips, gap.sheet_props(armature, read_rig_json(), pistol, items, made))
    for obj in new:
        bpy.data.objects.remove(obj)
    for block in [m for m in bpy.data.meshes if m not in meshes]:
        bpy.data.meshes.remove(block)
    for block in [m for m in bpy.data.materials if m not in materials]:
        bpy.data.materials.remove(block)


def build_gap_clips():
    if "--from-blend" in FLAGS:
        export_gap_blend()
        return
    new_file()
    saved = check_gap_blend()
    (armature,) = append_objects(PACKS[0], [ARMATURE])
    gap = load_sibling("gapClips")
    sources = append_actions(list(gap.SOURCES))
    clips, report, made = gap.build(armature, {a.name: a for a in sources}, progress, read_rig_json())
    # Only the gap clips go into the GLB and the .blend: the sources, the armature's own action
    # (A_TPose) and its NLA tracks out
    kept = set(clips)
    for action in [a for a in bpy.data.actions if a not in kept]:
        bpy.data.actions.remove(action)
    animation = armature.animation_data
    for track in list(animation.nla_tracks):
        animation.nla_tracks.remove(track)
    animation.action = clips[0]
    animation.action_slot = clips[0].slots[0]
    select_only([armature])
    export_glb(GAP_GLB, animations=True)
    progress(f"gapClips: {len(clips)} clips, {os.path.getsize(GAP_GLB) / 1e6:.2f} MB -> {GAP_GLB}")
    mannequin, _, _ = load_sibling("aekashaMannequin").create_object(AEKASHA, armature)
    if RENDERS:
        with open(os.path.join(RENDERS, "gapClips.json"), "w", encoding="utf-8") as file:
            json.dump(report, file, indent=1)
        render_gap_sheets(gap, armature, mannequin, clips, made)
    # The source to improve by hand. A save is never the same bytes twice (Blender writes memory
    # addresses), so it's kept while it holds these clips
    digest = actions_digest(clips)
    if digest == saved:
        progress(f"gapClips: the clips are unchanged, {GAP_BLEND} kept")
        return
    text = bpy.data.texts.new(GAP_DIGEST)
    text.write(digest)
    # No backup beside it (.blend1), images none
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=GAP_BLEND, compress=True, relative_remap=True)
    progress(f"gapClips: {os.path.getsize(GAP_BLEND) / 1e6:.2f} MB -> {GAP_BLEND}")


def build_rifle_clips():
    if not os.path.exists(KAYKIT_RANGED):
        raise SystemExit(f"No {KAYKIT_RANGED}: download KayKit Character Animations 1.1 into its source/raw/ (src/toolkit/animations/CREDITS.md)")
    new_file()
    armature, mannequin = append_objects(PACKS[0], [ARMATURE, MANNEQUIN])
    rifle = load_sibling("rifleClips")
    kaykit = rifle.sample_kaykit(KAYKIT_RANGED, progress)
    sources = append_actions(list(rifle.SOURCES))
    clips, report, made = rifle.build(armature, mannequin, {a.name: a for a in sources}, progress, read_rig_json(), kaykit)
    # The slung rifle's offset from spine_03: the rig JSONs' rifleBack (both UAL rigs' alike)
    progress(f"rifleClips: rifleBack {json.dumps(to_rig_socket(made['rifleBack']))}")
    # The left palm's hold in the rifle's frame: the graph's handguard target's offset
    progress(f"rifleClips: handguard {json.dumps(to_rig_socket(made['handguard']))}")
    kept = set(clips)
    for action in [a for a in bpy.data.actions if a not in kept]:
        bpy.data.actions.remove(action)
    animation = armature.animation_data
    for track in list(animation.nla_tracks):
        animation.nla_tracks.remove(track)
    animation.action = clips[0]
    animation.action_slot = clips[0].slots[0]
    select_only([armature])
    export_glb(RIFLE_CLIPS_GLB, animations=True)
    progress(f"rifleClips: {len(clips)} clips, {os.path.getsize(RIFLE_CLIPS_GLB) / 1e6:.2f} MB -> {RIFLE_CLIPS_GLB}")
    if RENDERS:
        # The left palm's hold on the handguard in the rifle's frame: the offset an app gives a target
        report["holds"] = {"handguard": to_rig_socket(made["handguard"]), "rifleBack": to_rig_socket(made["rifleBack"])}
        with open(os.path.join(RENDERS, "rifleClips.json"), "w", encoding="utf-8") as file:
            json.dump(report, file, indent=1)
        render_rifle_sheets(armature, clips, made["rifles"])


def to_rig_socket(matrix):
    """A matrix as a rig JSON socket's position and rotation (three's Euler XYZ, degrees: Rx Ry Rz,
    which is Blender's order "ZYX"; Blender's "XYZ" is Rz Ry Rx)"""
    position, rotation, _ = matrix.decompose()
    euler = rotation.to_matrix().to_euler("ZYX")
    return {
        "position": {axis: round(position[i], 4) for i, axis in enumerate("xyz")},
        "rotation": {axis: round(math.degrees(euler[i]), 1) for i, axis in enumerate("xyz")},
    }


# The rifle clips' sheets: from the character's right, its front, its front left and above
RIFLE_SHEET_VIEWS = (("right", (-1, 0, 0.12)), ("front", (0, -1, 0.12)), ("quarter", (0.8, -1, 0.35)), ("top", (0, -0.05, 1)))


def render_rifle_sheets(armature, clips, rifles):
    """Each rifle clip from RIFLE_SHEET_VIEWS at every SHEET_STEP frames, the toolkit's rifle on the
    clip's own path (`rifles`: its frame per clip frame), into RENDERS/rifle_<clip>_<view>.png"""
    gltf_from_blender = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
    objects = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=RIFLE_GLB, import_scene_as_collection=False)
    (prop,) = [o for o in bpy.data.objects if o not in objects and o.type == "MESH"]
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "OBJECT"
    scene.display.shading.show_cavity = True
    scene.render.resolution_x, scene.render.resolution_y = 420, 420
    prop.color = (0.95, 0.45, 0.1, 1)
    for obj in bpy.data.objects:
        if obj.type == "MESH" and obj.parent == armature:
            obj.color = (0.75, 0.77, 0.8, 1)
    bpy.ops.mesh.primitive_plane_add(size=12)
    floor = bpy.context.object
    camera = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 1.5
    scene.collection.objects.link(camera)
    scene.camera = camera
    data = armature.animation_data
    for clip in clips:
        data.action, data.action_slot = clip, clip.slots[0]
        start, end = (round(f) for f in clip.frame_range)
        frames = list(range(start, end, SHEET_STEP)) + [end]
        for view, direction in RIFLE_SHEET_VIEWS:

            def aim(frame, direction=direction, clip=clip):
                prop.matrix_world = armature.matrix_world @ rifles[clip.name][frame - start] @ gltf_from_blender
                middle = Vector((0, -0.15, 1.25))
                camera.location = middle + Vector(direction).normalized() * 8
                camera.rotation_euler = (middle - camera.location).to_track_quat("-Z", "Y").to_euler()

            render_sheet(scene, f"rifle_{clip.name}_{view}", frames, aim)
        progress(f"{clip.name}: sheets of frames {frames}")
    for obj in (camera, floor, prop):
        bpy.data.objects.remove(obj)


# A contact sheet's frames: every SHEET_STEP frames of a clip and its last, SHEET_COLUMNS a row;
# from the character's right and from its front left
SHEET_STEP = 4
SHEET_COLUMNS = 5
SHEET_VIEWS = (("side", (-1, 0, 0.25)), ("front", (0.8, -1, 0.35)))
SHEET_FOLLOW = 3.0


def render_clip_sheets(armature, mesh, clips, place=None):
    """Each clip from the side and the front, the camera still over its whole travel on a floor, at
    every SHEET_STEP frames, into RENDERS/gap_<clip>_<view>.png (left to right, top to bottom); the
    render objects removed after. `place(clip name, frame)`, when given, places the props at each
    frame"""
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "VERTEX"
    scene.display.shading.show_cavity = True
    scene.render.resolution_x, scene.render.resolution_y = 480, 400
    bpy.ops.mesh.primitive_plane_add(size=12)
    floor = bpy.context.object
    camera = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    camera.data.type = "ORTHO"
    scene.collection.objects.link(camera)
    scene.camera = camera
    data = armature.animation_data
    for clip in clips:
        data.action, data.action_slot = clip, clip.slots[0]
        start, end = (round(f) for f in clip.frame_range)
        frames = list(range(start, end, SHEET_STEP)) + [end]
        # The root's path (a pivot goes out and back): its box
        low, high = Vector((1e9,) * 3), Vector((-1e9,) * 3)
        for frame in range(start, end + 1):
            scene.frame_set(frame)
            scene.frame_set(frame)
            at = armature.pose.bones["root"].matrix.translation
            low, high = Vector(map(min, low, at)), Vector(map(max, high, at))
        # Still over the whole travel, or following the root past SHEET_FOLLOW metres
        size = (high - low).length
        follow = size > SHEET_FOLLOW
        camera.data.ortho_scale = 2.4 if follow else max(2.4, size + 1.6)
        for view, direction in SHEET_VIEWS:

            def aim(frame, direction=direction, clip=clip):
                if place:
                    place(clip.name, frame - start)
                at = armature.pose.bones["root"].matrix.translation if follow else (low + high) / 2
                middle = at + Vector((0, 0, 0.9))
                camera.location = middle + Vector(direction).normalized() * 8
                camera.rotation_euler = (middle - camera.location).to_track_quat("-Z", "Y").to_euler()

            render_sheet(scene, f"gap_{clip.name}_{view}", frames, aim)
        progress(f"{clip.name}: sheets of frames {frames}")
    data.action, data.action_slot = clips[0], clips[0].slots[0]
    scene.frame_set(0)
    bpy.data.objects.remove(camera)
    bpy.data.objects.remove(floor)


def render_sheet(scene, name, frames, aim):
    """`frames` rendered (`aim(frame)` placing the camera, and the props, at each) and tiled into
    RENDERS/<name>.png"""
    import numpy as np

    tiles = []
    for frame in frames:
        scene.frame_set(frame)
        scene.frame_set(frame)
        aim(frame)
        path = os.path.join(RENDERS, f"{name}_{frame:03d}.png")
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(path)
        pixels = np.empty(len(image.pixels), np.float32)
        image.pixels.foreach_get(pixels)
        tiles.append(pixels.reshape(image.size[1], image.size[0], 4))
        bpy.data.images.remove(image)
        os.remove(path)
    height, width = tiles[0].shape[:2]
    rows = -(-len(tiles) // SHEET_COLUMNS)
    sheet = np.ones((rows * height, SHEET_COLUMNS * width, 4), np.float32)
    for i, tile in enumerate(tiles):
        row, column = divmod(i, SHEET_COLUMNS)
        # Blender's pixels start at the bottom row
        top = (rows - 1 - row) * height
        sheet[top : top + height, column * width : (column + 1) * width] = tile
    image = bpy.data.images.new(name, SHEET_COLUMNS * width, rows * height, alpha=True)
    image.pixels.foreach_set(sheet.ravel())
    image.filepath_raw = os.path.join(RENDERS, f"{name}.png")
    image.file_format = "PNG"
    image.save()
    bpy.data.images.remove(image)


if not ONLY or "library" in ONLY:
    build_library()
if not ONLY or "mannequin" in ONLY:
    build_mannequin()
if not ONLY or "aekasha" in ONLY:
    build_aekasha()
if not ONLY or "gapClips" in ONLY:
    build_gap_clips()
if not ONLY or "rifleClips" in ONLY:
    build_rifle_clips()
