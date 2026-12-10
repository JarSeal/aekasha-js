"""The quadruped (p381 Phase 4 step 4), `buildAnimationTests.py`'s `horse` output: Quaternius' horse
from the Ultimate Animated Animal Pack (CC0, July 2021; downloaded into the model's gitignored
`source/raw/`, `Blends/Horse.blend`), re-rigged as a plain FK skeleton with its clips baked onto it.

The pack's rig (`AnimalArmature`, 50 bones, every one flagged deform) drives the legs by IK: the
lower legs reach IK targets that are root bones (`IKFrontLeg.*`, `IKBackLeg.*`) and are also the
pasterns, carrying the hooves (`FF.*`, `FFB.*`), weighted; four pole targets under `Body`,
unweighted. Exported as it comes, a hoof wouldn't be a child of its leg. So:

- **The skeleton** (`rebuild`): the pack's bones at half their size (the pack has no units: ½ makes
  it metres, about 1.57 m at the croup, 2.4 m to the ear tips), the pasterns under the lower legs
  and renamed with their hooves (`RENAMES`), the pole targets dropped, and a `root` bone on the
  ground above `Body` (the pack's centre-of-gravity control, 0.46 m up, which carries the body's
  bob): the manifest's root, never keyed, as the humanoids' `root` and MPFB's `ground` are.
- **The mesh:** the pack's (1,093 vertices, 2,182 triangles, its 8 flat materials, its "Auto Smooth"
  Geometry Nodes modifier), scaled the same, its vertex groups renamed with the bones.
- **The clips** (`bake`): each of the pack's 13 actions played on its rig (the IK evaluated), every
  bone's pose in armature space recorded at every frame, scaled, and written as each new bone's
  basis from its new parent's recorded pose, so the rebuilt rig deforms the mesh as the pack's
  does (`compare`, checked before export).
- **The weights:** the pack's mesh has up to 9 influences a vertex, glTF (and three's skinning) 4.
  Cutting to the 4 largest and normalizing (the exporter's way, so the pack's own glTF) drops
  weights on bones that move far (a neck bone at the withers when the head goes down), so
  `fit_influences` fits, for every 4 of such a vertex's bones, their weights by least squares to
  its full-weight position at every frame of every clip (summing to 1, none negative), and keeps
  the set that fits best. Both costs are measured (`compare`).
- **Fixes to the pack:** its `Gallop` doesn't close (`LOOP_FIXES`: its last frame, 18, set to its
  first on every channel; the right legs' were off), and its mesh fails Blender's `validate()`
  (fixed in place before the comparison; the exporter would otherwise warn and fix it there).
"""

import bpy
from mathutils import Matrix, Vector

ARMATURE = "AnimalArmature"
MESH = "Horse"
SCALE = 0.5
ROOT = "root"
# The pack's IK targets are the pasterns; their children are the hooves
RENAMES = {
    "IKFrontLeg.L": "FrontPastern.L",
    "IKFrontLeg.R": "FrontPastern.R",
    "IKBackLeg.L": "BackPastern.L",
    "IKBackLeg.R": "BackPastern.R",
    "FF.L": "FrontHoof.L",
    "FF.R": "FrontHoof.R",
    "FFB.L": "BackHoof.L",
    "FFB.R": "BackHoof.R",
}
# The new parents: each pastern under its lower leg (its head at the leg's tail at rest)
REPARENT = {
    "FrontPastern.L": "FrontLowerLeg.L",
    "FrontPastern.R": "FrontLowerLeg.R",
    "BackPastern.L": "BackLowerLeg.L",
    "BackPastern.R": "BackLowerLeg.R",
    "Body": ROOT,
}
DROP = ("PoleTarget.L", "PoleTarget.R", "PoleTargetBack.L", "PoleTargetBack.R")
MAX_INFLUENCES = 4
# The pack's loops that don't close: (action, first frame, last frame): every channel's key at the
# last frame set to its value at the first. Gallop's right hind IK target ends 0.23 pack units off
# its start (half a frame's travel), its right foreleg's shoulder and upper leg 3-5°.
LOOP_FIXES = (("Gallop", 0, 18),)


def load(blend):
    """The pack's armature and mesh linked to the scene, its actions by name, the armature's NLA
    tracks removed (they'd play on top of an assigned action)"""
    with bpy.data.libraries.load(blend, link=False) as (src, dst):
        missing = [n for n in (ARMATURE, MESH) if n not in src.objects]
        if missing:
            raise SystemExit(f"No {', '.join(missing)} object in {blend}")
        dst.objects = [ARMATURE, MESH]
        dst.actions = list(src.actions)
    for obj in dst.objects:
        bpy.context.scene.collection.objects.link(obj)
    armature, mesh = dst.objects
    # The rebuilt rig takes the plain names
    for item in (armature, armature.data, mesh, mesh.data):
        item.name = f"src_{item.name}"
    data = armature.animation_data or armature.animation_data_create()
    for track in list(data.nla_tracks):
        data.nla_tracks.remove(track)
    actions = {a.name: a for a in dst.actions}
    closed = {name: close_loop(actions[name], first, last) for name, first, last in LOOP_FIXES}
    return armature, mesh, actions, closed


def close_loop(action, first, last):
    """Every curve's key at `last` set to its value at `first`; returns the bones it changed"""
    changed = set()
    curves = [c for layer in action.layers for strip in layer.strips for bag in strip.channelbags for c in bag.fcurves]
    for curve in curves:
        key = next((k for k in curve.keyframe_points if abs(k.co.x - last) < 1e-6), None)
        if key is None:
            raise SystemExit(f"{action.name}: {curve.data_path}[{curve.array_index}] has no key at frame {last}")
        value = curve.evaluate(first)
        if abs(value - key.co.y) > 1e-6:
            changed.add(curve.data_path.split('"')[1])
            key.handle_left.y += value - key.co.y
            key.handle_right.y += value - key.co.y
            key.co.y = value
            curve.update()
    return sorted(changed)


def rebuild(source, name):
    """The new armature (`name`): the kept bones at `SCALE`, their rolls kept, renamed, reparented,
    under a `root` bone at the origin; every bone deforming, none connected (a connected bone's
    location is locked, and a pastern sits off its lower leg's tail where the pack's IK doesn't
    quite reach its target: the bake keys that as its location)"""
    bpy.context.view_layer.objects.active = source
    bpy.ops.object.mode_set(mode="EDIT")
    bones = {
        b.name: (b.head.copy() * SCALE, b.tail.copy() * SCALE, b.roll, b.parent.name if b.parent else None)
        for b in source.data.edit_bones
        if b.name not in DROP
    }
    bpy.ops.object.mode_set(mode="OBJECT")
    data = bpy.data.armatures.new(name)
    armature = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(armature)
    bpy.context.view_layer.objects.active = armature
    bpy.ops.object.mode_set(mode="EDIT")
    root = data.edit_bones.new(ROOT)
    root.head, root.tail = Vector((0, 0, 0)), Vector((0, 0, bones["Body"][0].z))
    for old, (head, tail, roll, _) in bones.items():
        bone = data.edit_bones.new(RENAMES.get(old, old))
        bone.head, bone.tail, bone.roll = head, tail, roll
    for old, (_, _, _, parent) in bones.items():
        new = RENAMES.get(old, old)
        parent = REPARENT.get(new, RENAMES.get(parent, parent))
        if parent:
            data.edit_bones[new].parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    for bone in data.bones:
        bone.use_deform = True
    for pose_bone in armature.pose.bones:
        pose_bone.rotation_mode = "QUATERNION"
    return armature


def rig_mesh(source_mesh, armature, name):
    """A copy of the pack's mesh at `SCALE`, its groups renamed (the dropped bones' unweighted ones
    removed), skinned to `armature`"""
    mesh = source_mesh.copy()
    mesh.data = source_mesh.data.copy()
    mesh.name = mesh.data.name = name
    mesh.data.transform(Matrix.Scale(SCALE, 4))
    mesh.data.validate()
    bpy.context.scene.collection.objects.link(mesh)
    for name in DROP:
        group = mesh.vertex_groups.get(name)
        if group and any(g.group == group.index and g.weight > 0 for v in mesh.data.vertices for g in v.groups):
            raise SystemExit(f"The pack's mesh weights {name}, a bone the rebuild drops")
        if group:
            mesh.vertex_groups.remove(group)
    for group in mesh.vertex_groups:
        group.name = RENAMES.get(group.name, group.name)
    mesh.parent = armature
    for modifier in mesh.modifiers:
        if modifier.type == "ARMATURE":
            modifier.object = armature
    return mesh


def reset(armature):
    for bone in armature.pose.bones:
        bone.matrix_basis = Matrix()


def play(armature, action):
    reset(armature)
    data = armature.animation_data or armature.animation_data_create()
    data.action = action
    if action and action.slots:
        data.action_slot = action.slots[0]


def bake(source, armature, actions):
    """Each source action as a new action on `armature` of the same name (the source's renamed
    `src_<name>`), every frame keyed: each bone's basis from its recorded armature-space pose and
    its new parent's; location and scale only on bones whose basis moves or scales"""
    scene = bpy.context.scene
    conjugate = Matrix.Scale(SCALE, 4)
    names = {RENAMES.get(b.name, b.name): b.name for b in source.pose.bones if b.name not in DROP}
    rest = {b.name: b.matrix_local.copy() for b in armature.data.bones}
    parents = {b.name: b.parent.name if b.parent else None for b in armature.data.bones}
    order = [b.name for b in armature.data.bones if b.name != ROOT]
    baked = []
    for name in sorted(actions):
        action = actions[name]
        action.name = f"src_{name}"
        play(source, action)
        start, end = (round(f) for f in action.frame_range)
        frames = range(start, end + 1)
        keys = {bone: [] for bone in order}
        previous = {}
        for frame in frames:
            scene.frame_set(frame)
            posed = {ROOT: rest[ROOT]}
            for new, old in names.items():
                posed[new] = conjugate @ source.pose.bones[old].matrix @ conjugate.inverted()
            for bone in order:
                parent = parents[bone]
                local_rest = rest[parent].inverted() @ rest[bone]
                basis = local_rest.inverted() @ posed[parent].inverted() @ posed[bone]
                location, rotation, scale = basis.decompose()
                if bone in previous:
                    rotation.make_compatible(previous[bone])
                previous[bone] = rotation
                keys[bone].append((frame, location, rotation, scale))
        baked.append(write(armature, name, keys))
    return baked


def write(armature, name, keys):
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    data = armature.animation_data or armature.animation_data_create()
    data.action = action
    for bone, frames in keys.items():
        path = f'pose.bones["{bone}"]'
        channels = [("rotation_quaternion", i, lambda k, i=i: k[2][i]) for i in range(4)]
        if any(k[1].length > 1e-6 for k in frames):
            channels += [("location", i, lambda k, i=i: k[1][i]) for i in range(3)]
        if any((k[3] - Vector((1, 1, 1))).length > 1e-6 for k in frames):
            channels += [("scale", i, lambda k, i=i: k[3][i]) for i in range(3)]
        for prop, index, value in channels:
            curve = action.fcurve_ensure_for_datablock(armature, f"{path}.{prop}", index=index, group_name=bone)
            curve.keyframe_points.add(len(frames))
            curve.keyframe_points.foreach_set("co", [c for k in frames for c in (k[0], value(k))])
            curve.keyframe_points.foreach_set("interpolation", [1] * len(frames))  # LINEAR
            curve.update()
    data.action = None
    return action


def read_weights(mesh):
    """Each vertex's weights, {group index: weight}, normalized (the Armature modifier divides by
    their sum)"""
    weights = []
    for vertex in mesh.data.vertices:
        shares = {g.group: g.weight for g in vertex.groups if g.weight > 0}
        total = sum(shares.values())
        weights.append({g: w / total for g, w in shares.items()})
    return weights


def write_weights(mesh, weights):
    groups = mesh.vertex_groups
    for vertex, shares in zip(mesh.data.vertices, weights):
        for g in list(vertex.groups):
            groups[g.group].remove([vertex.index])
        for group, weight in shares.items():
            groups[group].add([vertex.index], weight, "REPLACE")


def largest(shares):
    """The `MAX_INFLUENCES` largest weights (ties by group index)"""
    return sorted(shares, key=lambda g: (-shares[g], g))[:MAX_INFLUENCES]


def cut_influences(weights):
    """Each vertex's 4 largest weights, normalized: the exporter's own cut"""
    cut = []
    for shares in weights:
        kept = largest(shares)
        total = sum(shares[g] for g in kept)
        cut.append({g: shares[g] / total for g in kept})
    return cut


def skin_matrices(mesh, armature, baked):
    """Every frame of every clip: each vertex group's skinning matrix (its bone's pose against its
    rest, armature space), as a numpy array [frame, group, 4, 4]"""
    import numpy

    scene = bpy.context.scene
    names = [g.name for g in mesh.vertex_groups]
    rest = {n: armature.data.bones[n].matrix_local.inverted() for n in names}
    frames = []
    for action in baked:
        play(armature, action)
        start, end = (round(f) for f in action.frame_range)
        for frame in range(start, end + 1):
            scene.frame_set(frame)
            frames.append([numpy.array(armature.pose.bones[n].matrix @ rest[n]) for n in names])
    return numpy.array(frames)


def fit_influences(mesh, weights, skins):
    """Each vertex with more than 4 influences: of every 4 of its bones, the weights fitted by least
    squares to its full-weight position over `skins`' frames (summing to 1; a bone fitted negative
    dropped and the rest fitted again), the set that fits best. The others as they are."""
    import itertools

    import numpy

    fitted = []
    for vertex, shares in zip(mesh.data.vertices, weights):
        if len(shares) <= MAX_INFLUENCES:
            fitted.append(dict(shares))
            continue
        moved = (skins @ numpy.array((*vertex.co, 1.0)))[:, :, :3]  # [frame, group, 3]
        target = sum(w * moved[:, g] for g, w in shares.items()).reshape(-1)
        best = None
        for subset in itertools.combinations(sorted(shares), MAX_INFLUENCES):
            solution, residual = fit_subset(moved, target, list(subset))
            if best is None or residual < best[1]:
                best = (solution, residual)
        fitted.append(best[0])
    return fitted


def fit_subset(moved, target, kept):
    """`kept`'s weights fitted to `target`, summing to 1, none negative: (weights, residual)"""
    import numpy

    while True:
        last = moved[:, kept[-1]].reshape(-1)
        columns = numpy.array([moved[:, g].reshape(-1) - last for g in kept[:-1]]).T
        x = numpy.linalg.lstsq(columns, target - last, rcond=None)[0] if len(kept) > 1 else numpy.zeros(0)
        solution = dict(zip(kept, [*x, 1 - x.sum()]))
        negative = min(solution, key=solution.get)
        if solution[negative] >= 0:
            break
        kept.remove(negative)
    position = sum(w * moved[:, g].reshape(-1) for g, w in solution.items())
    return {g: float(w) for g, w in solution.items() if w > 0}, float(numpy.square(position - target).sum())


def deformed(mesh):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = mesh.evaluated_get(depsgraph)
    data = evaluated.to_mesh()
    points = [mesh.matrix_world @ v.co for v in data.vertices]
    evaluated.to_mesh_clear()
    return points


def compare(source, source_mesh, armature, mesh, baked):
    """Every clip's every frame: the rig's deformed mesh against the pack's (scaled); returns
    {clip: (largest, median of the frames' largest) distance in m}"""
    scene = bpy.context.scene
    result = {}
    for action in baked:
        play(source, bpy.data.actions[f"src_{action.name}"])
        play(armature, action)
        start, end = (round(f) for f in action.frame_range)
        worst = []
        for frame in range(start, end + 1):
            scene.frame_set(frame)
            want, got = deformed(source_mesh), deformed(mesh)
            if len(want) != len(got):
                raise SystemExit(f"{action.name}: {len(got)} vertices against the pack's {len(want)}")
            worst.append(max((a * SCALE - b).length for a, b in zip(want, got)))
        result[action.name] = (max(worst), sorted(worst)[len(worst) // 2])
    return result


def describe(armature, baked):
    """Each clip's frames, whether it closes (its last pose its first's, every bone within 0.1 mm)
    and `Body`'s travel on the ground"""
    scene = bpy.context.scene
    lines = []
    for action in baked:
        play(armature, action)
        start, end = (round(f) for f in action.frame_range)
        heads = []
        for frame in (start, end):
            scene.frame_set(frame)
            heads.append({b.name: b.head.copy() for b in armature.pose.bones})
        gap = max((heads[0][n] - heads[1][n]).length for n in heads[0])
        travel = (heads[1]["Body"] - heads[0]["Body"]).to_2d().length
        lines.append((action.name, end - start, gap < 1e-4, gap, travel))
    return lines


def remove_source(source, source_mesh):
    """The pack's objects and actions, so the exporter sees only the rebuilt rig's"""
    for action in [a for a in bpy.data.actions if a.name.startswith("src_")]:
        bpy.data.actions.remove(action)
    for obj in (source_mesh, source):
        bpy.data.objects.remove(obj)
