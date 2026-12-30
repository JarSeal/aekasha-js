"""The toolkit's weapon props (p386 U12), held in a hand by a rig's socket (`attachToBone`). Our own
work (CC0), made from nothing but this script and `modelParts.py`.

- pistol: src/toolkit/models/props/pistol/pistol.glb, a compact low-poly pistol, 0.19 m long.
- rifle: src/toolkit/models/props/rifle/rifle.glb, a low-poly carbine, 0.9 m long (p404 Phase 5),
  its pistol grip the pistol's (the same place and rake), so the socket that holds one holds the
  other; the handguard under the barrel is where the off hand holds it.

**Each prop's frame is the hand's grip:** its origin where the hand closes on the grip (the grip's
centre), the barrel along glTF +z (Blender's -Y), its top +y (Blender's +Z), so a rig's socket
(`weaponR` in its `*.rig.json`) puts the grip in the palm and the barrel along the aim, and the
same socket holds any prop made so. One mesh node of one material whose colour is the vertex
colours (one primitive, one draw); the muzzle's point (and the rifle's handguard and butt) is in the
import JSON's description, printed by the run in glTF's axes.

`--renders <dir>` renders each prop from the side, the front, the top and three quarters, into
<dir>, to look at. Nothing is saved as a .blend.

Run (a Windows blender.exe from WSL2 takes `wslpath -w` paths; the names pick the outputs):
blender -b --factory-startup --python-exit-code 1 --python weaponProps.py -- <repo root> [--renders <dir>] [pistol] [rifle]
then `yarn assets --only pistol --only rifle`.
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
TARGETS = ("pistol", "rifle")
for name in ONLY:
    if name not in TARGETS:
        raise SystemExit(f"Unknown output {name!r}: one of {', '.join(TARGETS)}")

PROPS = os.path.join(REPO_ROOT, "src", "toolkit", "models", "props")
PISTOL_GLB = os.path.join(PROPS, "pistol", "pistol.glb")
RIFLE_GLB = os.path.join(PROPS, "rifle", "rifle.glb")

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


def pistol_grip(mesh, color):
    """The grip both guns share (GRIP_TOP to GRIP_BOTTOM): its sides a little rounder than a box, its
    butt flared"""
    loft(
        mesh,
        GRIP_TOP,
        GRIP_BOTTOM,
        [(0, GRIP_HALF_WIDTH, GRIP_HALF_DEPTH), (0.5, GRIP_HALF_WIDTH * 1.05, GRIP_HALF_DEPTH * 1.03), (0.92, GRIP_HALF_WIDTH, GRIP_HALF_DEPTH), (1, GRIP_HALF_WIDTH * 1.08, GRIP_HALF_DEPTH * 1.1)],
        {},
        color,
        FORWARD,
        sides=10,
        flat=True,
    )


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
    pistol_grip(mesh, grip)
    # The magazine's base under the butt
    loft(mesh, GRIP_BOTTOM, GRIP_BOTTOM + (GRIP_BOTTOM - GRIP_TOP).normalized() * 0.006, [(0, GRIP_HALF_WIDTH * 1.1, GRIP_HALF_DEPTH * 1.12), (1, GRIP_HALF_WIDTH * 1.1, GRIP_HALF_DEPTH * 1.12)], {}, frame, FORWARD, square=True)
    mesh.verts = [tuple(Vector(v) - GRIP_CENTER) for v in mesh.verts]
    return mesh


# The rifle in the same space, its grip the pistol's (GRIP_TOP to GRIP_BOTTOM, GRIP_CENTER the
# origin): the receiver's bottom at z 0 over the grip, the bore 0.03 m over it. Lengths in metres.
RIFLE_BORE_Z = 0.03
RECEIVER_BACK, RECEIVER_FRONT = 0.085, -0.12
RECEIVER_HALF_WIDTH = 0.017
LOWER_BOTTOM, UPPER_BOTTOM, UPPER_TOP = -0.022, 0.012, 0.052
RAIL_TOP = 0.06
HANDGUARD_BACK, HANDGUARD_FRONT = -0.12, -0.39
HANDGUARD_HALF_WIDTH, HANDGUARD_HALF_HEIGHT = 0.022, 0.026
BARREL_FRONT, MUZZLE_FRONT = -0.52, -0.555
RIFLE_BARREL_RADIUS, MUZZLE_RADIUS = 0.0085, 0.012
STOCK_FRONT, STOCK_BACK = 0.17, 0.33
BUTT_PAD = 0.014
# The magazine in front of the trigger guard, raked forward
MAG_TOP, MAG_BOTTOM = Vector((0, -0.078, LOWER_BOTTOM)), Vector((0, -0.1, -0.165))
# Where the off hand holds it: the handguard's underside, 0.24 m ahead of the receiver's front edge's
# back (about the handguard's middle)
RIFLE_HANDGUARD = Vector((0, -0.24, RIFLE_BORE_Z - HANDGUARD_HALF_HEIGHT))
RIFLE_MUZZLE = Vector((0, MUZZLE_FRONT - 0.002, RIFLE_BORE_Z))
RIFLE_BUTT = Vector((0, STOCK_BACK + BUTT_PAD, 0.0))


def build_rifle():
    """The rifle, its grip's centre at the origin"""
    mesh = Mesh()
    upper, frame, grip, cyan = linear_rgba(NAVY), linear_rgba(FRAME), linear_rgba(GRIP), linear_rgba(CYAN)
    w = RECEIVER_HALF_WIDTH
    # The upper and the lower receiver, the rail on top, the charging handle at its back
    box(mesh, -w, w, RECEIVER_FRONT, RECEIVER_BACK, UPPER_BOTTOM, UPPER_TOP, upper)
    box(mesh, -w + 0.002, w - 0.002, RECEIVER_FRONT + 0.03, RECEIVER_BACK - 0.01, LOWER_BOTTOM, UPPER_BOTTOM, frame)
    box(mesh, -0.011, 0.011, RECEIVER_FRONT + 0.005, RECEIVER_BACK - 0.01, UPPER_TOP, RAIL_TOP, frame)
    for k in range(6):
        y = RECEIVER_FRONT + 0.02 + k * 0.028
        box(mesh, -0.012, 0.012, y, y + 0.006, RAIL_TOP, RAIL_TOP + 0.003, frame)
    box(mesh, -0.021, 0.021, RECEIVER_BACK - 0.012, RECEIVER_BACK, UPPER_TOP - 0.014, UPPER_TOP - 0.004, frame)
    # The ejection port on the right (Blender's -x is glTF's -x: the rifle's right, its +z ahead and +y up)
    box(mesh, -w - 0.001, -w + 0.002, -0.07, -0.015, UPPER_BOTTOM + 0.01, UPPER_TOP - 0.01, frame)
    # The handguard, an octagon round the barrel, with a cyan band at its front
    bore = lambda y: Vector((0, y, RIFLE_BORE_Z))  # noqa: E731
    loft(mesh, bore(HANDGUARD_BACK), bore(HANDGUARD_FRONT), [(0, HANDGUARD_HALF_WIDTH, HANDGUARD_HALF_HEIGHT), (1, HANDGUARD_HALF_WIDTH, HANDGUARD_HALF_HEIGHT)], {}, grip, UP, sides=8, flat=True)
    loft(mesh, bore(HANDGUARD_FRONT + 0.012), bore(HANDGUARD_FRONT - 0.002), [(0, HANDGUARD_HALF_WIDTH + 0.0015, HANDGUARD_HALF_HEIGHT + 0.0015), (1, HANDGUARD_HALF_WIDTH + 0.0015, HANDGUARD_HALF_HEIGHT + 0.0015)], {}, cyan, UP, sides=8, flat=True)
    # The barrel and its muzzle brake
    loft(mesh, bore(HANDGUARD_FRONT), bore(BARREL_FRONT), [(0, RIFLE_BARREL_RADIUS, RIFLE_BARREL_RADIUS), (1, RIFLE_BARREL_RADIUS, RIFLE_BARREL_RADIUS)], {}, frame, UP, sides=8, flat=True)
    loft(mesh, bore(BARREL_FRONT), bore(MUZZLE_FRONT), [(0, MUZZLE_RADIUS, MUZZLE_RADIUS), (1, MUZZLE_RADIUS, MUZZLE_RADIUS)], {}, frame, UP, sides=8, flat=True)
    # The sights: the front post on the handguard's end, the rear one on the rail; the rear one's cyan
    # dot faces the shooter, as the pistol's
    sight_base = RIFLE_BORE_Z + HANDGUARD_HALF_HEIGHT
    box(mesh, -0.01, 0.01, HANDGUARD_FRONT + 0.004, HANDGUARD_FRONT + 0.02, sight_base, sight_base + 0.012, frame)
    box(mesh, -0.0035, 0.0035, HANDGUARD_FRONT + 0.009, HANDGUARD_FRONT + 0.015, sight_base + 0.012, RAIL_TOP + 0.024, frame)
    box(mesh, -0.012, 0.012, RECEIVER_BACK - 0.04, RECEIVER_BACK - 0.018, RAIL_TOP + 0.003, RAIL_TOP + 0.024, frame)
    box(mesh, -0.002, 0.002, RECEIVER_BACK - 0.0185, RECEIVER_BACK - 0.0175, RAIL_TOP + 0.016, RAIL_TOP + 0.02, cyan)
    # The magazine
    loft(mesh, MAG_TOP + Vector((0, 0, 0.01)), MAG_BOTTOM, [(0, 0.012, 0.021), (1, 0.012, 0.021)], {}, frame, FORWARD, square=True)
    # The trigger guard and the trigger, as the pistol's under the lower receiver
    guard_front, guard_back = -0.05, GRIP_TOP.y - 0.012
    guard_low = LOWER_BOTTOM - 0.034
    t = 0.004
    box(mesh, -0.005, 0.005, guard_front, guard_front + t, guard_low, LOWER_BOTTOM, frame)
    box(mesh, -0.005, 0.005, guard_front, guard_back, guard_low, guard_low + t, frame)
    loft(mesh, Vector((0, -0.024, LOWER_BOTTOM)), Vector((0, -0.02, LOWER_BOTTOM - 0.022)), [(0, 0.003, 0.0025), (1, 0.003, 0.0025)], {}, grip, FORWARD, square=True)
    pistol_grip(mesh, grip)
    # The buffer tube and the stock on it, deeper toward its butt; the butt pad
    loft(mesh, Vector((0, RECEIVER_BACK, 0.034)), Vector((0, STOCK_FRONT + 0.01, 0.034)), [(0, 0.014, 0.014), (1, 0.014, 0.014)], {}, frame, UP, sides=8, flat=True)
    loft(
        mesh,
        Vector((0, STOCK_FRONT, 0.034)),
        Vector((0, STOCK_BACK, 0.034)),
        [(0, 0.018, 0.022), (0.35, 0.019, 0.03, -0.006), (1, 0.02, 0.05, -0.03)],
        {},
        grip,
        UP,
        square=True,
    )
    box(mesh, -0.021, 0.021, STOCK_BACK, STOCK_BACK + BUTT_PAD, 0.004 - 0.05 - 0.004, 0.004 + 0.05 + 0.004, frame)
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


def gltf_point(point):
    """A point of the build space (Blender's, the grip at its centre before the move) in the prop's
    glTF frame: Blender's (x, y, z) is glTF's (x, z, -y)"""
    p = point - GRIP_CENTER
    return f"({p.x:.4f}, {p.z:.4f}, {-p.y:.4f})"


def build_output(name, built, glb, points, view_center, view_size):
    """One prop: `built` (a `Mesh`) as `glb`, `points` ({label: build-space point}) printed in glTF's
    axes for the import JSON's description"""
    new_file()
    obj, triangles = create_mesh_object(name.capitalize(), built, f"M_{name.capitalize()}", roughness=0.45)
    obj.data.validate()
    low, high = [min(v.co[i] for v in obj.data.vertices) for i in range(3)], [max(v.co[i] for v in obj.data.vertices) for i in range(3)]
    size = [round(high[i] - low[i], 3) for i in range(3)]
    progress(f"{name}: {triangles} triangles, {len(obj.data.vertices)} vertices, {size[0]} × {size[1]} × {size[2]} m (x, length, height)")
    for label, point in points.items():
        progress(f"{name}: the {label} at glTF {gltf_point(point)}")
    os.makedirs(os.path.dirname(glb), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    export_glb(glb, animations=False)
    progress(f"{os.path.basename(glb)}: {os.path.getsize(glb) / 1e3:.1f} KB -> {glb}")
    if RENDERS:
        render_views(name, obj, view_center, view_size)


if not ONLY or "pistol" in ONLY:
    build_output("pistol", build_pistol(), PISTOL_GLB, {"muzzle": MUZZLE}, (0, -0.05, 0.005), 0.3)
if not ONLY or "rifle" in ONLY:
    points = {"muzzle": RIFLE_MUZZLE, "handguard's hold": RIFLE_HANDGUARD, "butt": RIFLE_BUTT}
    build_output("rifle", build_rifle(), RIFLE_GLB, points, (0, -0.1 - GRIP_CENTER.y, 0.0), 1.0)
