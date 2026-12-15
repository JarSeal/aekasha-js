"""The toolkit's weapon props (p386 U12), held in a hand by a rig's socket (`attachToBone`). Our own
work (CC0), made from nothing but this script and `modelParts.py`.

- pistol: src/toolkit/models/props/pistol/pistol.glb, a compact low-poly pistol, 0.19 m long.

**Each prop's frame is the hand's grip:** its origin where the hand closes on the grip (the grip's
centre), the barrel along glTF +z (Blender's -Y), its top +y (Blender's +Z), so a rig's socket
(`weaponR` in its `*.rig.json`) puts the grip in the palm and the barrel along the aim, and the
same socket holds any prop made so. One mesh node of one material whose colour is the vertex
colours (one primitive, one draw); the muzzle's point is in the import JSON's description (Phase
4's fire).

`--renders <dir>` renders each prop from the side, the front, the top and three quarters, into
<dir>, to look at. Nothing is saved as a .blend.

Run (a Windows blender.exe from WSL2 takes `wslpath -w` paths; the names pick the outputs):
blender -b --factory-startup --python-exit-code 1 --python weaponProps.py -- <repo root> [--renders <dir>] [pistol]
then `yarn assets --only pistol`.
"""

import os
import sys

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from exportGlb import export_glb  # noqa: E402
from modelParts import CYAN, NAVY, Mesh, create_mesh_object, linear_rgba, loft  # noqa: E402

args = sys.argv[sys.argv.index("--") + 1 :]
REPO_ROOT = args[0]
RENDERS = None
if "--renders" in args:
    at = args.index("--renders")
    RENDERS = args[at + 1]
    del args[at : at + 2]
ONLY = set(args[1:])
TARGETS = ("pistol",)
for name in ONLY:
    if name not in TARGETS:
        raise SystemExit(f"Unknown output {name!r}: one of {', '.join(TARGETS)}")

PROPS = os.path.join(REPO_ROOT, "src", "toolkit", "models", "props")
PISTOL_GLB = os.path.join(PROPS, "pistol", "pistol.glb")

FRAME = "#1d2430"
GRIP = "#3a4150"

# The pistol in Blender's space before the grip is moved to the origin: the muzzle toward -Y, the
# slide's top +Z. Lengths in metres.
SLIDE_FRONT, SLIDE_BACK = -0.135, 0.055
SLIDE_BOTTOM, SLIDE_TOP = 0.0, 0.032
SLIDE_HALF_WIDTH = 0.0135
FRAME_FRONT, FRAME_BOTTOM = -0.115, -0.016
FRAME_HALF_WIDTH = 0.0125
# The grip: from under the slide's back to its butt, raked back 16°
GRIP_TOP = Vector((0, 0.03, -0.004))
GRIP_BOTTOM = Vector((0, 0.058, -0.104))
GRIP_HALF_WIDTH, GRIP_HALF_DEPTH = 0.0155, 0.022
# Where the hand closes: the grip's middle, a little toward its top (the web of the hand under the
# slide's tang)
GRIP_CENTER = GRIP_TOP.lerp(GRIP_BOTTOM, 0.42)
BARREL_RADIUS = 0.0055
MUZZLE = Vector((0, SLIDE_FRONT - 0.004, (SLIDE_BOTTOM + SLIDE_TOP) / 2 + 0.002))
UP = Vector((0, 0, 1))
FORWARD = Vector((0, -1, 0))


def box(mesh, x0, x1, y0, y1, z0, z1, color):
    """An axis-aligned box over [x0, x1] × [y0, y1] × [z0, z1]"""
    loft(mesh, Vector(((x0 + x1) / 2, y1, (z0 + z1) / 2)), Vector(((x0 + x1) / 2, y0, (z0 + z1) / 2)), [(0, (x1 - x0) / 2, (z1 - z0) / 2), (1, (x1 - x0) / 2, (z1 - z0) / 2)], {}, color, UP, square=True)


def build_pistol():
    """The pistol, its grip's centre at the origin"""
    mesh = Mesh()
    slide, frame, grip, cyan = linear_rgba(NAVY), linear_rgba(FRAME), linear_rgba(GRIP), linear_rgba(CYAN)
    w = SLIDE_HALF_WIDTH
    # The slide, its front bevelled down to the muzzle; the serrations at its back
    loft(
        mesh,
        Vector((0, SLIDE_BACK, (SLIDE_BOTTOM + SLIDE_TOP) / 2)),
        Vector((0, SLIDE_FRONT, (SLIDE_BOTTOM + SLIDE_TOP) / 2)),
        [(0, w, (SLIDE_TOP - SLIDE_BOTTOM) / 2), (0.94, w, (SLIDE_TOP - SLIDE_BOTTOM) / 2), (1, w * 0.85, (SLIDE_TOP - SLIDE_BOTTOM) / 2 * 0.8)],
        {},
        slide,
        UP,
        square=True,
    )
    for k in range(4):
        y = SLIDE_BACK - 0.008 - k * 0.006
        box(mesh, -w - 0.0008, w + 0.0008, y - 0.0015, y + 0.0015, SLIDE_BOTTOM + 0.008, SLIDE_TOP - 0.004, frame)
    # The sights: the rear one's cyan dot faces the shooter, the front one's the target
    box(mesh, -0.006, 0.006, SLIDE_BACK - 0.012, SLIDE_BACK - 0.004, SLIDE_TOP, SLIDE_TOP + 0.006, frame)
    box(mesh, -0.002, 0.002, SLIDE_BACK - 0.0035, SLIDE_BACK - 0.003, SLIDE_TOP + 0.002, SLIDE_TOP + 0.005, cyan)
    box(mesh, -0.002, 0.002, SLIDE_FRONT + 0.006, SLIDE_FRONT + 0.012, SLIDE_TOP, SLIDE_TOP + 0.005, frame)
    # The barrel's end in the slide's front
    loft(mesh, MUZZLE + Vector((0, 0.006, 0)), MUZZLE, [(0, BARREL_RADIUS, BARREL_RADIUS), (1, BARREL_RADIUS, BARREL_RADIUS)], {}, frame, UP, sides=8, flat=True)
    # The frame under the slide: the dust cover and its rail
    f = FRAME_HALF_WIDTH
    box(mesh, -f, f, FRAME_FRONT, GRIP_TOP.y + 0.01, FRAME_BOTTOM, SLIDE_BOTTOM, frame)
    for k in range(3):
        y = FRAME_FRONT + 0.008 + k * 0.012
        box(mesh, -f + 0.002, f - 0.002, y, y + 0.006, FRAME_BOTTOM - 0.003, FRAME_BOTTOM, frame)
    # The trigger guard: a loop under the frame in front of the grip
    guard_front, guard_back = -0.068, GRIP_TOP.y + 0.004
    guard_low = FRAME_BOTTOM - 0.032
    t = 0.004
    box(mesh, -0.005, 0.005, guard_front, guard_front + t, guard_low, FRAME_BOTTOM, frame)
    box(mesh, -0.005, 0.005, guard_front, guard_back, guard_low, guard_low + t, frame)
    # The trigger, curled back
    loft(mesh, Vector((0, -0.036, FRAME_BOTTOM)), Vector((0, -0.032, FRAME_BOTTOM - 0.022)), [(0, 0.003, 0.0025), (1, 0.003, 0.0025)], {}, grip, FORWARD, square=True)
    # The grip, its sides a little rounder than a box, its butt flared
    loft(
        mesh,
        GRIP_TOP,
        GRIP_BOTTOM,
        [(0, GRIP_HALF_WIDTH, GRIP_HALF_DEPTH), (0.5, GRIP_HALF_WIDTH * 1.05, GRIP_HALF_DEPTH * 1.03), (0.92, GRIP_HALF_WIDTH, GRIP_HALF_DEPTH), (1, GRIP_HALF_WIDTH * 1.08, GRIP_HALF_DEPTH * 1.1)],
        {},
        grip,
        FORWARD,
        sides=10,
        flat=True,
    )
    # The magazine's base under the butt
    loft(mesh, GRIP_BOTTOM, GRIP_BOTTOM + (GRIP_BOTTOM - GRIP_TOP).normalized() * 0.006, [(0, GRIP_HALF_WIDTH * 1.1, GRIP_HALF_DEPTH * 1.12), (1, GRIP_HALF_WIDTH * 1.1, GRIP_HALF_DEPTH * 1.12)], {}, frame, FORWARD, square=True)
    mesh.verts = [tuple(Vector(v) - GRIP_CENTER) for v in mesh.verts]
    return mesh


def new_file():
    bpy.ops.wm.read_homefile(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1


def progress(line):
    print(f"[aek] {line}", flush=True)


def render_views(name, obj, center, size):
    """`obj` from the side, the front (the muzzle), the top and three quarters, Workbench's shading of
    its vertex colours, framed on `center` `size` m across, into RENDERS/<name>_<view>.png"""
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "VERTEX"
    scene.display.shading.show_cavity = True
    scene.render.resolution_x, scene.render.resolution_y = 800, 800
    camera = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = size
    camera.data.clip_end = 100
    scene.collection.objects.link(camera)
    scene.camera = camera
    middle = obj.matrix_world @ Vector(center)
    for view, direction in (("side", (1, 0, 0)), ("front", (0, -1, 0)), ("top", (0, 0.001, 1)), ("quarter", (0.8, -1, 0.5))):
        camera.location = middle + Vector(direction).normalized() * 4
        camera.rotation_euler = (middle - camera.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(RENDERS, f"{name}_{view}.png")
        bpy.ops.render.render(write_still=True)
    progress(f"{name}: renders in {RENDERS}")


def build_pistol_output():
    new_file()
    obj, triangles = create_mesh_object("Pistol", build_pistol(), "M_Pistol", roughness=0.45)
    obj.data.validate()
    low, high = [min(v.co[i] for v in obj.data.vertices) for i in range(3)], [max(v.co[i] for v in obj.data.vertices) for i in range(3)]
    size = [round(high[i] - low[i], 3) for i in range(3)]
    progress(f"pistol: {triangles} triangles, {len(obj.data.vertices)} vertices, {size[0]} × {size[1]} × {size[2]} m (x, length, height)")
    muzzle = MUZZLE - GRIP_CENTER
    # Blender's (x, y, z) is glTF's (x, z, -y)
    progress(f"pistol: the muzzle at glTF ({muzzle.x:.4f}, {muzzle.z:.4f}, {-muzzle.y:.4f})")
    os.makedirs(os.path.dirname(PISTOL_GLB), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    export_glb(PISTOL_GLB, animations=False)
    progress(f"pistol.glb: {os.path.getsize(PISTOL_GLB) / 1e3:.1f} KB -> {PISTOL_GLB}")
    if RENDERS:
        render_views("pistol", obj, (0, -0.05, 0.005), 0.3)


if not ONLY or "pistol" in ONLY:
    build_pistol_output()
