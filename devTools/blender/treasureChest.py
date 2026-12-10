"""The treasure chest (p381 Phase 4 step 3), `buildAnimationTests.py`'s `chest` output: the node
animation test (no skin, no armature).

- **The nodes:** `Body` (the box, its origin at its base's centre on the ground) and its child
  `Lid`, whose origin is the **hinge** on the body's back top edge (`HINGE`): the lid turns about
  its node's X axis (negative opens), which is glTF's x too. A collider following the lid (p382,
  a kinematic body) follows that node.
- **The meshes:** the body an open box of five wooden boards with navy iron plates front and
  back, a heap of gold inside; the lid a faceted barrel top (flat shaded) with two navy bands and
  a gold clasp hanging over the front with a cyan gem (the facing). One material for both (white ×
  the vertex colours), so two primitives, one per node.
- **The clips** (30 fps; keys on the lid's X rotation and, in `Rattle`, the body's height and
  tilt; the exporter samples every frame): `Open` (1 s: the lid swings to 110°, a little past and
  back), `Close` (0.8 s: from open, falling faster, a small bounce on the rim), `Rattle` (1.2 s:
  something inside, the lid banging up and down and the body hopping, from rest to rest). The
  build checks every frame: the lid never closes past the rim, the body's base never goes below
  the ground.

One action per clip keys both objects (a slot each); `expose_actions` (`modelParts.py`) puts each
on a muted NLA track of each object it keys, or the exporter writes only the assigned ones.
"""

import math

import bpy
from mathutils import Vector

from modelParts import CYAN, NAVY, Mesh, action_slot, ball, create_mesh_object, expose_actions, linear_rgba, loft

WOOD = "#7a4b2a"
GOLD = "#d9a441"

WIDTH, DEPTH, HEIGHT = 0.8, 0.5, 0.42
WALL = 0.04
# The lid's hinge: the body's back top edge, in the body's space
HINGE = (0.0, DEPTH / 2, HEIGHT)
# The lid's barrel: half an ellipse across the body's depth, `LID_RISE` high
LID_RISE = 0.16
LID_FACETS = 12
OPEN = -110.0


def box(mesh, center, half, color):
    """An axis-aligned box: `center` and `half` its half extents (x, y, z)"""
    c, (hx, hy, hz) = Vector(center), half
    loft(mesh, c - Vector((0, 0, hz)), c + Vector((0, 0, hz)), [(0, hx, hy), (1, hx, hy)], {}, color, Vector((0, -1, 0)), square=True)


def barrel(mesh, x0, x1, rise, grow, bottom, color):
    """Half an elliptic prism along x from `x0` to `x1` in the lid's space (the hinge at the
    origin, the front at -DEPTH): `grow` m outside the lid's own, its flat side at `bottom`; flat
    faces"""
    half_depth = DEPTH / 2 + grow
    ends = []
    for x in (x0, x1):
        ring = []
        for i in range(LID_FACETS + 1):
            a = math.pi * i / LID_FACETS
            ring.append(mesh.add_vertex((x, -DEPTH / 2 + half_depth * math.cos(a), bottom + (rise + grow) * math.sin(a)), {}, color))
        ends.append(ring)
    near, far = ends
    for i in range(LID_FACETS):
        mesh.add_face((near[i], far[i], far[i + 1], near[i + 1]), False)
    mesh.add_face((near[0], near[-1], far[-1], far[0]), False)
    mesh.add_face(tuple(near), False)
    mesh.add_face(tuple(reversed(far)), False)


def ellipsoid(mesh, center, radii, color):
    first = len(mesh.verts)
    ball(mesh, Vector((0, 0, 0)), 1.0, {}, color, segments=12, rings=6)
    for index in range(first, len(mesh.verts)):
        x, y, z = mesh.verts[index]
        mesh.verts[index] = (center[0] + x * radii[0], center[1] + y * radii[1], center[2] + z * radii[2])


def build_body():
    mesh = Mesh()
    wood, iron, gold = linear_rgba(WOOD), linear_rgba(NAVY), linear_rgba(GOLD)
    hw, hd = WIDTH / 2, DEPTH / 2
    wall_z = (HEIGHT + WALL) / 2
    box(mesh, (0, 0, WALL / 2), (hw, hd, WALL / 2), wood)
    for s in (1, -1):
        box(mesh, (0, s * (hd - WALL / 2), wall_z), (hw, WALL / 2, (HEIGHT - WALL) / 2), wood)
        box(mesh, (s * (hw - WALL / 2), 0, wall_z), (WALL / 2, hd - WALL, (HEIGHT - WALL) / 2), wood)
        for x in (0.25, -0.25):
            box(mesh, (x, s * (hd + 0.006), HEIGHT / 2), (0.03, 0.006, HEIGHT / 2), iron)
    ellipsoid(mesh, (0, 0, 0.30), (hw - WALL - 0.02, hd - WALL - 0.02, 0.08), gold)
    return mesh


def build_lid():
    """In the lid's space: the hinge at the origin, closed"""
    mesh = Mesh()
    wood, iron, gold, cyan = linear_rgba(WOOD), linear_rgba(NAVY), linear_rgba(GOLD), linear_rgba(CYAN)
    hw = WIDTH / 2
    barrel(mesh, -hw, hw, LID_RISE, 0.0, 0.0, wood)
    for x in (0.25, -0.25):
        barrel(mesh, x - 0.03, x + 0.03, LID_RISE, 0.008, 0.002, iron)
    # The clasp over the body's front, its gem
    front = -DEPTH - 0.016
    box(mesh, (0, front, -0.015), (0.05, 0.008, 0.065), gold)
    ball(mesh, Vector((0, front - 0.01, -0.04)), 0.018, {}, cyan)
    return mesh


def create(body_name, lid_name):
    """The body and its lid (a child at the hinge); returns (body, lid, triangles)"""
    body, body_triangles = create_mesh_object(body_name, build_body(), "M_TreasureChest", roughness=0.55)
    lid, lid_triangles = create_mesh_object(lid_name, build_lid(), "", material=body.data.materials[0])
    lid.parent = body
    lid.location = HINGE
    for obj in (body, lid):
        obj.rotation_mode = "XYZ"
    return body, lid, body_triangles + lid_triangles


# Each clip: {object: {(data path, index): keys}}, a key (frame, value[, interpolation, easing[,
# back]]), rotations in degrees; the interpolation is the segment's after its key
CLIPS = {
    "Open": {
        "Lid": {("rotation_euler", 0): ((0, 0, "BACK", "EASE_OUT", 0.6), (30, OPEN))},
    },
    "Close": {
        "Lid": {("rotation_euler", 0): ((0, OPEN, "CUBIC", "EASE_IN"), (18, 0), (21, -4), (24, 0))},
    },
    "Rattle": {
        "Lid": {
            ("rotation_euler", 0): tuple(
                (f, v, "LINEAR") for f, v in ((0, 0), (3, -6), (5, 0), (8, -9), (10, 0), (14, -4), (16, 0), (22, -10), (24, 0), (27, -5), (29, 0), (36, 0))
            )
        },
        # Linear, so the height and the tilts keep their keys' proportions between them (Bezier
        # shapes each curve by its neighbours: a tilt crossing 0 where the height rests on it dips
        # a corner into the ground)
        "Body": {
            ("location", 2): tuple((f, v, "LINEAR") for f, v in ((0, 0), (8, 0.012), (10, 0), (22, 0.018), (24, 0), (36, 0))),
            ("rotation_euler", 0): tuple((f, v, "LINEAR") for f, v in ((0, 0), (8, 1.0), (10, 0), (22, -1.2), (24, 0), (36, 0))),
            ("rotation_euler", 1): tuple((f, v, "LINEAR") for f, v in ((0, 0), (8, -0.8), (10, 0), (22, 1.0), (24, 0), (36, 0))),
        },
    },
}


def key_clips(objects):
    """An action per clip keying its objects (`objects` by name; each with a fake user), exposed
    to the exporter on every object it keys; returns them in `CLIPS`' order"""
    actions = []
    for name, channels in CLIPS.items():
        action = bpy.data.actions.new(name)
        action.use_fake_user = True
        for object_name, curves in channels.items():
            obj = objects[object_name]
            data = obj.animation_data or obj.animation_data_create()
            data.action = action
            for (path, index), keys in curves.items():
                curve = action.fcurve_ensure_for_datablock(obj, path, index=index)
                for key in keys:
                    frame, value = key[0], key[1]
                    point = curve.keyframe_points.insert(frame, math.radians(value) if path == "rotation_euler" else value, options={"FAST"})
                    if len(key) > 2:
                        point.interpolation = key[2]
                    if len(key) > 3:
                        point.easing = key[3]
                    if len(key) > 4:
                        point.back = key[4]
                curve.update()
        actions.append(action)
    for obj in objects.values():
        expose_actions(obj, actions)
    return actions


def play(objects, action):
    """`action` on every object it has a slot for; the others at rest"""
    for obj in objects.values():
        obj.rotation_euler = (0, 0, 0)
        obj.location = HINGE if obj.parent else (0, 0, 0)
        slot = action_slot(action, obj) if action else None
        obj.animation_data.action = action if slot else None
        if slot:
            obj.animation_data.action_slot = slot


def check_clips(objects, actions, progress):
    """Every frame of every clip: the lid never past the rim, the body's base never below the
    ground; `Open` ends open, `Close` starts open and ends shut, `Rattle` starts and ends at rest"""
    scene = bpy.context.scene
    body, lid = objects["Body"], objects["Lid"]
    hw, hd = WIDTH / 2, DEPTH / 2
    # The base's corners, the iron plates' included
    corners = [Vector((x, y, 0)) for x in (hw, -hw) for y in (hd + 0.012, -hd - 0.012)]
    widest, lowest = 0.0, 0.0
    for action in actions:
        play(objects, action)
        last = round(action.frame_range[1])
        angles = []
        for frame in range(last + 1):
            scene.frame_set(frame)
            angle = math.degrees(lid.rotation_euler.x)
            angles.append(angle)
            widest = min(widest, angle)
            lowest = min(lowest, min((body.matrix_world @ c).z for c in corners))
            if angle > 1e-6:
                raise SystemExit(f"{action.name} @{frame}: the lid closes {angle:.3f}° past the rim")
        expected = {"Open": (0, OPEN), "Close": (OPEN, 0), "Rattle": (0, 0)}[action.name]
        if abs(angles[0] - expected[0]) > 1e-4 or abs(angles[-1] - expected[1]) > 1e-4:
            raise SystemExit(f"{action.name}: the lid goes {angles[0]:.2f}° -> {angles[-1]:.2f}°, not {expected}")
    if lowest < -1e-4:
        raise SystemExit(f"The body's base goes {-lowest * 1000:.1f} mm below the ground")
    progress(f"chest: the lid never past the rim (open to {widest:.1f}°), the base never below the ground (lowest {lowest * 1000:.2f} mm)")
