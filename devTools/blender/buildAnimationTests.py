"""Builds the animation epic's non-human test models (p381 Phase 4), each with its clips, so they
can be made again. Our own work (CC0), made from nothing but this script and its siblings.

- arm: src/toolkit/models/machines/roboticArm/roboticArm.glb, a robotic arm with a two-finger
  claw, rigidly skinned (`roboticArm.py`: the rig, the mesh, the clips and their check).
- tentacle: src/toolkit/models/creatures/tentacle/tentacle.glb, a tentacle on a small body, softly
  skinned, with a morph target its clips key beside the bones (`tentacle.py`).
- chest: src/toolkit/models/props/treasureChest/treasureChest.glb, a treasure chest whose lid turns
  on its hinge: node animation, no skin (`treasureChest.py`).
- horse: src/toolkit/models/creatures/horse/horse.glb, Quaternius' horse (CC0) re-rigged as a plain
  FK skeleton, its 13 clips baked onto it (`horse.py`). The only output that needs a download: the
  Ultimate Animated Animal Pack unpacked into the model's gitignored source/raw/ (its CREDITS.md row).

Each output is a GLB of its armature and mesh (the chest: its two nodes) with its clips (the shared
exporter settings, `exportGlb.py`). `--renders <dir>` renders each model built at rest (front, side, back) and at a few
frames of each clip, into <dir>, to look at.

Nothing is saved as a .blend.

Run (a Windows blender.exe from WSL2 takes `wslpath -w` paths; the names pick the outputs):
blender -b --factory-startup --python-exit-code 1 --python buildAnimationTests.py -- <repo root> [--renders <dir>] [arm] [tentacle] [chest] [horse]
then `yarn assets --only roboticArm --only tentacle --only treasureChest --only horse`.
"""

import os
import sys

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import roboticArm  # noqa: E402
import tentacle  # noqa: E402
import horse  # noqa: E402
import treasureChest  # noqa: E402
from exportGlb import export_glb  # noqa: E402

args = sys.argv[sys.argv.index("--") + 1 :]
REPO_ROOT = args[0]
RENDERS = None
if "--renders" in args:
    at = args.index("--renders")
    RENDERS = args[at + 1]
    del args[at : at + 2]
ONLY = set(args[1:])
TARGETS = ("arm", "tentacle", "chest", "horse")
for name in ONLY:
    if name not in TARGETS:
        raise SystemExit(f"Unknown output {name!r}: one of {', '.join(TARGETS)}")

MODELS = os.path.join(REPO_ROOT, "src", "toolkit", "models")
ARM_GLB = os.path.join(MODELS, "machines", "roboticArm", "roboticArm.glb")
TENTACLE_GLB = os.path.join(MODELS, "creatures", "tentacle", "tentacle.glb")
CHEST_GLB = os.path.join(MODELS, "props", "treasureChest", "treasureChest.glb")
HORSE_DIR = os.path.join(MODELS, "creatures", "horse")
HORSE_BLEND = os.path.join(HORSE_DIR, "source", "raw", "Blends", "Horse.blend")
HORSE_GLB = os.path.join(HORSE_DIR, "horse.glb")
HORSE_CLIPS = 13
FPS = 30


def progress(line):
    print(f"[aek] {line}", flush=True)


def new_file():
    bpy.ops.wm.read_homefile(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.render.fps_base = 1
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1


def select_only(objects):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]


def export(path, objects):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    select_only(objects)
    export_glb(path, animations=True)
    progress(f"{os.path.basename(path)}: {os.path.getsize(path) / 1e3:.1f} KB -> {path}")


def render_views(name, root, center, size, shots, play=None, colors="VERTEX"):
    """The model from the front, the side and the back at rest, then each of `shots` ((action,
    frame)) from the front-right, all framed on `center` (in `root`'s space: its armature, or its
    top node) `size` m across, with Workbench's shading of the vertex colours (`colors`: or
    MATERIAL), into RENDERS/<name>_<view>.png. `play(action)` assigns a shot's action (the armature's by default;
    None: the rest pose)."""
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = colors
    scene.display.shading.show_cavity = True
    scene.render.resolution_x, scene.render.resolution_y = 800, 800
    camera = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = size
    scene.collection.objects.link(camera)
    scene.camera = camera
    middle = root.matrix_world @ Vector(center)
    armature = root if root.type == "ARMATURE" else None

    def shoot(view, direction):
        camera.location = middle + Vector(direction).normalized() * 8
        camera.rotation_euler = (middle - camera.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(RENDERS, f"{name}_{view}.png")
        bpy.ops.render.render(write_still=True)

    if play is None:

        def play(action):
            armature.animation_data.action = action

    play(None)
    if armature:
        armature.data.pose_position = "REST"
    for view, direction in (("front", (0, -1, 0)), ("side", (1, 0, 0)), ("back", (0.6, 1, 0.3))):
        shoot(view, direction)
    if armature:
        armature.data.pose_position = "POSE"
    for action, frame in shots:
        play(action)
        scene.frame_set(frame)
        shoot(f"{action.name}_{frame}", (1, -1, 0.35))
    progress(f"{name}: renders in {RENDERS}")


def build_arm():
    new_file()
    armature, mesh, triangles = roboticArm.create("Armature", "RoboticArm")
    progress(f"arm: {len(armature.data.bones)} bones, {triangles} triangles, {len(mesh.data.vertices)} vertices")
    actions = roboticArm.key_clips(armature)
    roboticArm.check_clips(armature, actions, progress)
    armature.animation_data.action = actions[0]
    export(ARM_GLB, [armature, mesh])
    if RENDERS:
        by_name = {a.name: a for a in actions}
        shots = [(by_name["Idle_Loop"], 40), (by_name["Reach_Grab"], 62)]
        shots += [(by_name["PickPlace_Loop"], f) for f in (25, 62, 110, 168, 200)]
        render_views("roboticArm", armature, (0, -0.25, 0.85), 2.6, shots)


def build_tentacle():
    new_file()
    armature, mesh, triangles, influences = tentacle.create("Armature", "Tentacle")
    progress(f"tentacle: {len(armature.data.bones)} bones, {triangles} triangles, {len(mesh.data.vertices)} vertices, up to {influences} influences")
    actions = tentacle.key_clips(armature, mesh)
    tentacle.check_clips(armature, mesh, actions, progress)
    armature.animation_data.action = actions[0]
    export(TENTACLE_GLB, [armature, mesh])
    if RENDERS:
        by_name = {a.name: a for a in actions}
        shots = [(by_name["Idle_Loop"], f) for f in (30, 60)]
        shots += [(by_name["Strike"], f) for f in (15, 24, 27, 33, 45)]
        shots += [(by_name["Pulse_Loop"], 3)]

        def play(action):
            if action:
                tentacle.play(armature, mesh, action)
            else:
                armature.animation_data.action = None
                mesh.data.shape_keys.key_blocks[tentacle.MORPH].value = 0

        render_views("tentacle", armature, (0, -0.2, 0.9), 2.4, shots, play)


def build_chest():
    new_file()
    body, lid, triangles = treasureChest.create("Body", "Lid")
    progress(f"chest: 2 nodes, {triangles} triangles, {len(body.data.vertices) + len(lid.data.vertices)} vertices")
    objects = {"Body": body, "Lid": lid}
    actions = treasureChest.key_clips(objects)
    treasureChest.check_clips(objects, actions, progress)
    treasureChest.play(objects, None)
    export(CHEST_GLB, [body, lid])
    if RENDERS:
        by_name = {a.name: a for a in actions}
        shots = [(by_name["Open"], f) for f in (10, 22, 30)]
        shots += [(by_name["Close"], f) for f in (12, 21)]
        shots += [(by_name["Rattle"], f) for f in (8, 22)]
        render_views("treasureChest", body, (0, 0, 0.4), 1.6, shots, lambda action: treasureChest.play(objects, action))


def build_horse():
    new_file()
    if not os.path.exists(HORSE_BLEND):
        raise SystemExit(f"No {HORSE_BLEND}: unpack the Ultimate Animated Animal Pack into its source/raw/")
    source, source_mesh, actions, closed = horse.load(HORSE_BLEND)
    for name, bones in closed.items():
        progress(f"horse: {name} closed (its last frame set to its first) on {', '.join(bones) or 'nothing'}")
    if len(actions) != HORSE_CLIPS:
        raise SystemExit(f"The pack's horse has {len(actions)} actions, not {HORSE_CLIPS}: {', '.join(sorted(actions))}")
    armature = horse.rebuild(source, "Armature")
    mesh = horse.rig_mesh(source_mesh, armature, "Horse")
    progress(f"horse: {len(source.data.bones)} bones -> {len(armature.data.bones)}, {len(mesh.data.vertices)} vertices")
    baked = horse.bake(source, armature, actions)
    rebuilt = horse.compare(source, source_mesh, armature, mesh, baked)
    worst = max(rebuilt.items(), key=lambda item: item[1][0])
    if worst[1][0] > 1e-5:
        for name, (largest, median) in sorted(rebuilt.items()):
            progress(f"horse {name}: the rebuilt rig {largest * 1000:.3f} mm off the pack's (median frame {median * 1000:.3f} mm)")
        raise SystemExit(f"horse: the rebuilt rig deforms the mesh {worst[1][0] * 1000:.3f} mm off the pack's ({worst[0]})")
    progress(f"horse: the rebuilt rig deforms the mesh as the pack's does (largest {worst[1][0] * 1e6:.2f} µm, {worst[0]})")
    weights = horse.read_weights(mesh)
    over = sum(1 for shares in weights if len(shares) > horse.MAX_INFLUENCES)
    progress(f"horse: {over} vertices have more than {horse.MAX_INFLUENCES} influences (up to {max(len(s) for s in weights)})")
    skins = horse.skin_matrices(mesh, armature, baked)
    for label, reduced in (("cut", horse.cut_influences(weights)), ("fitted", horse.fit_influences(mesh, weights, skins))):
        horse.write_weights(mesh, reduced)
        costs = horse.compare(source, source_mesh, armature, mesh, baked)
        worst = max(costs.items(), key=lambda item: item[1][0])
        medians = sorted(c[1] for c in costs.values())
        progress(f"horse: {horse.MAX_INFLUENCES} influences {label}: a vertex moves {worst[1][0] * 1000:.2f} mm at most ({worst[0]}), the median clip's median frame {medians[len(medians) // 2] * 1000:.2f} mm")
    for name, frames, closes, gap, travel in horse.describe(armature, baked):
        progress(f"horse {name}: {frames} frames, {'closes' if closes else f'ends {gap * 1000:.1f} mm off its start'}, Body travels {travel * 1000:.1f} mm")
    horse.remove_source(source, source_mesh)
    horse.play(armature, baked[0])
    export(HORSE_GLB, [armature, mesh])
    if RENDERS:
        by_name = {a.name: a for a in baked}
        shots = [(by_name["Walk"], f) for f in (0, 9, 18, 27)]
        shots += [(by_name["Gallop"], f) for f in (0, 5, 9, 14)]
        shots += [(by_name[n], f) for n, f in (("Idle", 50), ("Gallop_Jump", 20), ("Attack_Kick", 12), ("Eating", 90))]
        render_views("horse", armature, (0, -0.3, 1.1), 3.4, shots, lambda action: horse.play(armature, action), colors="MATERIAL")


if not ONLY or "arm" in ONLY:
    build_arm()
if not ONLY or "tentacle" in ONLY:
    build_tentacle()
if not ONLY or "chest" in ONLY:
    build_chest()
if not ONLY or "horse" in ONLY:
    build_horse()
