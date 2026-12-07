"""The parts the toolkit's scripted models are built from (p381 Phases 2 and 4: the Ækasha mannequin,
`aekashaMannequin.py`, and the animation test models, `buildAnimationTests.py`): lofted segments
and balls with per-vertex weights and colours, made into one mesh object of one material whose
colour is the vertex colours (one primitive, one draw), and an armature from a list of bones.

- Parts are lofts: rings of `sides` vertices along a segment (two points), each ring a half width
  and half depth in the segment's frame (`up` picks the depth axis), closed by a fan at each end.
- Weights are per vertex ({bone: share}); a loft's first or last ring (and its fan's centre) can
  take a share of a neighbour's bone, which closes a bend's outside.
- Colours are linear RGBA per vertex (`linear_rgba` from the brand's sRGB hex colours).

A module beside the build scripts, imported by them with their folder on `sys.path`.
"""

import math

import bmesh
import bpy
from mathutils import Vector

# The brand's colours (tokens.css, favicon.svg), sRGB
SLATE = "#7d899b"
NAVY = "#2b3a52"
CYAN = "#3fd8f2"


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


def loft(mesh, a, b, profile, weights, color, up, sides=8, square=False, start=None, end=None, flat=False):
    """A part along a -> b: `profile` is rings of (t, half width, half depth[, offset along up]),
    t a fraction of the segment (beyond 0..1 reaches past its ends). `start` / `end` blend the
    first / last ring and its fan's centre: (bone, share). A round part's caps bulge out a little,
    a box's or a `flat` one's don't."""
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
        bulge = 0 if square or flat else min(entry[1], entry[2]) * 0.5
        center = a + d * (entry[0] * length + outward * bulge) + upv * offset
        c = mesh.add_vertex(center, ring_weights(blend), color)
        # A flat cap of a smooth part is shaded flat, so its rim doesn't darken
        cap_smooth = smooth and not flat
        for i in range(count):
            j = (i + 1) % count
            mesh.add_face((ring[j], ring[i], c) if outward < 0 else (ring[i], ring[j], c), cap_smooth)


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


def create_mesh_object(name, built, material_name, roughness=0.6, material=None):
    """`built` (a `Mesh`) as a mesh object linked to the scene: every part a closed shell turned
    outward, its colours a point colour attribute `Color`, one material of white base colour × the
    colours (or `material`, another object's: one material for both). Returns the object and its
    triangle count."""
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

    if material is None:
        material = bpy.data.materials.new(material_name)
        material.use_nodes = True
        nodes = material.node_tree.nodes
        bsdf = nodes["Principled BSDF"]
        bsdf.inputs["Base Color"].default_value = (1, 1, 1, 1)
        bsdf.inputs["Roughness"].default_value = roughness
        attribute = nodes.new("ShaderNodeVertexColor")
        attribute.layer_name = "Color"
        material.node_tree.links.new(attribute.outputs["Color"], bsdf.inputs["Base Color"])
    data.materials.append(material)

    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    return obj, sum(len(f) - 2 for f in built.faces)


def skin(obj, armature, weights):
    """`obj` skinned to `armature` by vertex groups from per-vertex `weights` ({bone: share}),
    parented to it with an Armature modifier; a bone the armature hasn't fails"""
    bones = {b.name for b in armature.data.bones}
    for vertex, shares in enumerate(weights):
        for bone, weight in shares.items():
            if bone not in bones:
                raise SystemExit(f"{obj.name} weights {bone!r}, which the armature hasn't")
            group = obj.vertex_groups.get(bone) or obj.vertex_groups.new(name=bone)
            group.add([vertex], weight, "REPLACE")
    obj.parent = armature
    modifier = obj.modifiers.new("Armature", "ARMATURE")
    modifier.object = armature


def create_armature(name, bones):
    """An armature object linked to the scene from `bones`: (name, head, tail, parent or None), in
    armature space, roll 0, every bone deforming, a bone whose head is its parent's tail connected.
    Each pose bone rotates in XYZ Euler (a joint keyed on one axis reads as that axis)."""
    data = bpy.data.armatures.new(name)
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    for bone_name, head, tail, parent in bones:
        bone = data.edit_bones.new(bone_name)
        bone.head, bone.tail, bone.roll = Vector(head), Vector(tail), 0.0
        if parent:
            bone.parent = data.edit_bones[parent]
            bone.use_connect = (bone.parent.tail - bone.head).length < 1e-6
    bpy.ops.object.mode_set(mode="OBJECT")
    for pose_bone in obj.pose.bones:
        pose_bone.rotation_mode = "XYZ"
    return obj


def action_slot(action, id_data):
    """`action`'s slot for `id_data`: the one of its ID type and name (keying makes it so), else for
    shape keys the only KEY slot (the glTF importer names it after their mesh object), else None"""
    typed = [s for s in action.slots if s.target_id_type == id_data.id_type]
    named = next((s for s in typed if s.name_display == id_data.name), None)
    return named or (typed[0] if id_data.id_type == "KEY" and len(typed) == 1 else None)


def expose_actions(id_data, actions):
    """Every action with a slot for `id_data` on a muted NLA track of it, none assigned: for a
    shape key or a plain object, the exporter's ACTIONS mode takes the assigned action and the NLA
    tracks' only (an armature's it finds by their bones), and merges each with the other IDs'
    channels of the same name into one glTF animation"""
    data = id_data.animation_data or id_data.animation_data_create()
    for action in actions:
        slot = action_slot(action, id_data)
        if slot is None:
            continue
        track = data.nla_tracks.new()
        track.name = action.name
        strip = track.strips.new(action.name, 0, action)
        strip.action_slot = slot
        track.mute = True
    data.action = None
