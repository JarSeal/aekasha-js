"""The Ækasha mannequin's mesh (p381 Phase 2 step 3), made on an armature with the Universal
Animation Library's deform bones (`buildUalHumanoid.py`'s `aekasha` output): a low-poly segmented
figure, a part per bone lofted along it at rest, so every library clip plays on it unchanged.

- Parts are lofts: rings of `sides` vertices along a segment (a bone's head to tail, or two points),
  each ring a half width and half depth in the segment's frame (`up` picks the depth axis), closed by
  a fan at each end. Ball joints (shoulders, elbows, knees) hide the bends' gaps.
- Weights are the part's bone, rigid, but a part's first or last ring (and its fan's centre) can take
  a share of its neighbour's bone, which closes a bend's outside (the torso's segments, the limbs at
  the elbows and knees). The mitten's segments take the four fingers' bones a quarter each.
- Colours are vertex colours (one material, one draw): the brand's slate body, navy joints and feet,
  the accent cyan visor (the facing) and left shoulder (which side is which, so a mirrored clip
  shows).
"""

import math

import bmesh
import bpy
from mathutils import Vector

# The brand's colours (tokens.css, favicon.svg), sRGB
SLATE = "#7d899b"
NAVY = "#2b3a52"
CYAN = "#3fd8f2"

SIDES = ("l", "r")
FINGERS = ("index", "middle", "ring", "pinky")


def linear_rgba(hex_color):
    """An sRGB hex colour as linear RGBA (Blender's colour attributes and glTF's COLOR_0 are linear)"""
    channels = [int(hex_color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return (*lin, 1.0)


class Mesh:
    """Vertices, faces, per-vertex weights and colours, per-face smoothness, built part by part"""

    def __init__(self):
        self.verts, self.faces, self.weights, self.colors, self.smooth = [], [], [], [], []

    def add_vertex(self, co, weights, color):
        self.verts.append(tuple(co))
        self.weights.append(weights)
        self.colors.append(color)
        return len(self.verts) - 1

    def add_face(self, indices, smooth):
        self.faces.append(indices)
        self.smooth.append(smooth)


def frame(a, b, up):
    """The segment's direction and an orthonormal (side, up) pair across it"""
    d = (b - a).normalized()
    u = (up - d * up.dot(d)).normalized()
    return d, d.cross(u), u


def ring_points(center, side, up, half_w, half_h, sides, square):
    if square:  # a rectangle's corners
        return [center + side * (sx * half_w) + up * (sy * half_h) for sx, sy in ((1, 1), (-1, 1), (-1, -1), (1, -1))]
    points = []
    for i in range(sides):
        angle = 2 * math.pi * i / sides
        points.append(center + side * (math.cos(angle) * half_w) + up * (math.sin(angle) * half_h))
    return points


def loft(mesh, a, b, profile, weights, color, up, sides=8, square=False, start=None, end=None):
    """A part along a -> b: `profile` is rings of (t, half width, half depth[, offset along up]),
    t a fraction of the segment (beyond 0..1 reaches past its ends). `start` / `end` blend the
    first / last ring and its fan's centre: (bone, share)."""
    d, side, upv = frame(a, b, up)
    length = (b - a).length
    smooth = not square
    count = 4 if square else sides

    def ring_weights(blend):
        if not blend:
            return weights
        bone, share = blend
        mixed = {name: w * (1 - share) for name, w in weights.items()}
        mixed[bone] = mixed.get(bone, 0) + share
        return mixed

    rings = []
    for index, entry in enumerate(profile):
        t, half_w, half_h = entry[:3]
        offset = entry[3] if len(entry) > 3 else 0.0
        center = a + d * (t * length) + upv * offset
        blend = start if index == 0 else end if index == len(profile) - 1 else None
        w = ring_weights(blend)
        rings.append([mesh.add_vertex(p, w, color) for p in ring_points(center, side, upv, half_w, half_h, sides, square)])
    for r0, r1 in zip(rings, rings[1:]):
        for i in range(count):
            j = (i + 1) % count
            mesh.add_face((r0[i], r0[j], r1[j], r1[i]), smooth)
    for ring, blend, outward in ((rings[0], start, -1), (rings[-1], end, 1)):
        entry = profile[0] if outward < 0 else profile[-1]
        offset = entry[3] if len(entry) > 3 else 0.0
        # A round part's cap bulges out a little; a box's is flat
        bulge = 0 if square else min(entry[1], entry[2]) * 0.5
        center = a + d * (entry[0] * length + outward * bulge) + upv * offset
        c = mesh.add_vertex(center, ring_weights(blend), color)
        for i in range(count):
            j = (i + 1) % count
            mesh.add_face((ring[j], ring[i], c) if outward < 0 else (ring[i], ring[j], c), smooth)


def ball(mesh, center, radius, weights, color, segments=8, rings=5):
    """A UV sphere: `rings` latitude bands, poles included"""
    top = mesh.add_vertex(center + Vector((0, 0, radius)), weights, color)
    bands = []
    for k in range(1, rings):
        phi = math.pi * k / rings
        z, r = math.cos(phi) * radius, math.sin(phi) * radius
        bands.append(
            [mesh.add_vertex(center + Vector((math.cos(2 * math.pi * i / segments) * r, math.sin(2 * math.pi * i / segments) * r, z)), weights, color) for i in range(segments)]
        )
    bottom = mesh.add_vertex(center + Vector((0, 0, -radius)), weights, color)
    for i in range(segments):
        j = (i + 1) % segments
        mesh.add_face((top, bands[0][i], bands[0][j]), True)
        mesh.add_face((bottom, bands[-1][j], bands[-1][i]), True)
        for b0, b1 in zip(bands, bands[1:]):
            mesh.add_face((b0[i], b1[i], b1[j], b0[j]), True)


def build_parts(bones):
    """Every part, from `bones` (name -> (head, tail) at rest, armature space: +Z up, front -Y)"""
    mesh = Mesh()
    slate, navy, cyan = linear_rgba(SLATE), linear_rgba(NAVY), linear_rgba(CYAN)
    fwd, up_z = Vector((0, -1, 0)), Vector((0, 0, 1))

    def seg(name):
        return bones[name]

    def one(name):
        return {name: 1.0}

    # Torso: the pelvis, three spine segments, each blended half with its neighbour at the seam
    a, b = seg("pelvis")
    loft(mesh, a, b, [(-0.65, 0.10, 0.075), (-0.3, 0.155, 0.098), (0.45, 0.152, 0.095), (1.0, 0.13, 0.086)], one("pelvis"), slate, fwd, end=("spine_01", 0.5))
    a, b = seg("spine_01")
    loft(mesh, a, b, [(-0.05, 0.13, 0.086), (1.0, 0.135, 0.09)], one("spine_01"), slate, fwd, start=("pelvis", 0.5), end=("spine_02", 0.5))
    a, b = seg("spine_02")
    loft(mesh, a, b, [(0.0, 0.135, 0.09), (1.0, 0.163, 0.104, -0.006)], one("spine_02"), slate, fwd, start=("spine_01", 0.5), end=("spine_03", 0.5))
    a, b = seg("spine_03")
    loft(mesh, a, b, [(0.0, 0.163, 0.104, -0.006), (0.55, 0.18, 0.11, -0.01), (0.88, 0.15, 0.09, -0.004), (1.02, 0.07, 0.05)], one("spine_03"), slate, fwd, start=("spine_02", 0.5))

    # Neck and head, the visor across the face
    a, b = seg("neck_01")
    loft(mesh, a, b, [(-0.4, 0.05, 0.05), (1.2, 0.042, 0.042)], one("neck_01"), navy, fwd, sides=6)
    a, b = seg("Head")
    head_profile = [(0.02, 0.055, 0.065), (0.17, 0.085, 0.1, 0.005), (0.45, 0.098, 0.112, 0.008), (0.75, 0.093, 0.106, 0.004), (0.96, 0.055, 0.065)]
    loft(mesh, a, b, head_profile, one("Head"), slate, fwd, sides=10)
    d, side, upv = frame(a, b, fwd)
    eye = a + d * (0.47 * (b - a).length) + upv * 0.108
    loft(mesh, eye + Vector((0.068, 0, 0)), eye + Vector((-0.068, 0, 0)), [(0, 0.009, 0.016), (1, 0.009, 0.016)], one("Head"), cyan, up_z, square=True)

    for s in SIDES:
        # Arm: a shoulder ball (cyan on the left), the upper arm, an elbow ball, the forearm
        a, b = seg(f"upperarm_{s}")
        ball(mesh, a, 0.068, one(f"upperarm_{s}"), cyan if s == "l" else navy)
        loft(mesh, a, b, [(0.05, 0.056, 0.056), (0.35, 0.058, 0.058), (1.0, 0.043, 0.043)], one(f"upperarm_{s}"), slate, up_z, end=(f"lowerarm_{s}", 0.35))
        a, b = seg(f"lowerarm_{s}")
        ball(mesh, a, 0.054, one(f"lowerarm_{s}"), navy)
        loft(mesh, a, b, [(0.0, 0.044, 0.044), (0.35, 0.046, 0.044), (1.04, 0.032, 0.028)], one(f"lowerarm_{s}"), slate, up_z, start=(f"upperarm_{s}", 0.35))

        # Hand: a palm box, a mitten of three segments along the middle finger, the thumb
        a, b = seg(f"hand_{s}")
        knuckle = seg(f"middle_01_{s}")[0]
        loft(mesh, a + (b - a) * 0.1, knuckle, [(0, 0.04, 0.017), (1.05, 0.048, 0.015)], one(f"hand_{s}"), slate, up_z, square=True)
        for k in (1, 2, 3):
            h, t = seg(f"middle_0{k}_{s}")
            if k == 3:
                t = h + (t - h) * 1.35
            weights = {f"{finger}_0{k}_{s}": 0.25 for finger in FINGERS}
            loft(mesh, h, t, [(-0.05, 0.047 - 0.003 * k, 0.017 - 0.001 * k), (1.0, 0.047 - 0.003 * k, 0.016 - 0.001 * k)], weights, slate, up_z, square=True)
        for k in (1, 2, 3):
            h, t = seg(f"thumb_0{k}_{s}")
            loft(mesh, h, t, [(-0.1, 0.016, 0.014), (1.05, 0.014, 0.012)], one(f"thumb_0{k}_{s}"), slate, up_z, square=True)

        # Leg: the thigh, a knee ball, the calf, the foot and toes (navy, their soles on the ground)
        a, b = seg(f"thigh_{s}")
        loft(mesh, a, b, [(0.0, 0.082, 0.082), (0.3, 0.084, 0.084), (1.0, 0.06, 0.06)], one(f"thigh_{s}"), slate, fwd, end=(f"calf_{s}", 0.35))
        a, b = seg(f"calf_{s}")
        ball(mesh, a, 0.072, one(f"calf_{s}"), navy)
        loft(mesh, a, b, [(0.0, 0.058, 0.058), (0.3, 0.06, 0.062), (1.04, 0.04, 0.04)], one(f"calf_{s}"), slate, fwd, start=(f"thigh_{s}", 0.35))
        ankle, ball_head = seg(f"foot_{s}")[0], seg(f"ball_{s}")[0]
        heel = Vector((ankle.x, ankle.y + 0.06, 0.0))
        toe_base = Vector((ball_head.x, ball_head.y + 0.01, 0.0))
        loft(mesh, heel, toe_base, [(0, 0.042, 0.05, 0.05), (0.45, 0.05, 0.045, 0.045), (1, 0.05, 0.026, 0.026)], one(f"foot_{s}"), navy, up_z, square=True)
        toe_tip = Vector((ball_head.x, ball_head.y - 0.085, 0.0))
        loft(mesh, toe_base, toe_tip, [(-0.05, 0.05, 0.024, 0.024), (1, 0.046, 0.018, 0.018)], one(f"ball_{s}"), navy, up_z, square=True)
    return mesh


def create_object(name, armature):
    """The mannequin's mesh object, skinned to `armature`'s deform bones by vertex groups"""
    bones = {b.name: (b.head_local.copy(), b.tail_local.copy()) for b in armature.data.bones if b.use_deform}
    built = build_parts(bones)
    data = bpy.data.meshes.new(name)
    data.from_pydata(built.verts, [], built.faces)
    # Every part is a closed shell: its faces turned outward, whichever way they were wound
    shells = bmesh.new()
    shells.from_mesh(data)
    bmesh.ops.recalc_face_normals(shells, faces=shells.faces)
    shells.to_mesh(data)
    shells.free()
    data.update()
    for poly, smooth in zip(data.polygons, built.smooth):
        poly.use_smooth = smooth
    colors = data.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
    for i, color in enumerate(built.colors):
        colors.data[i].color = color
    data.color_attributes.active_color = colors

    material = bpy.data.materials.new("M_Aekasha")
    material.use_nodes = True
    nodes = material.node_tree.nodes
    bsdf = nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (1, 1, 1, 1)
    bsdf.inputs["Roughness"].default_value = 0.6
    attribute = nodes.new("ShaderNodeVertexColor")
    attribute.layer_name = "Color"
    material.node_tree.links.new(attribute.outputs["Color"], bsdf.inputs["Base Color"])
    data.materials.append(material)

    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    for vertex, weights in enumerate(built.weights):
        for bone, weight in weights.items():
            if bone not in bones:
                raise SystemExit(f"The mannequin weights {bone!r}, which the armature hasn't")
            group = obj.vertex_groups.get(bone) or obj.vertex_groups.new(name=bone)
            group.add([vertex], weight, "REPLACE")
    obj.parent = armature
    modifier = obj.modifiers.new("Armature", "ARMATURE")
    modifier.object = armature
    return obj, len(data.polygons), sum(len(f) - 2 for f in built.faces)
