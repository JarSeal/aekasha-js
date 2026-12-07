"""Plays the animation test models' encoded outputs (p381 Phase 4, `buildAnimationTests.py`) against
their source GLBs in a background Blender, measuring what the encode costs: the outputs
`assets.lock.json` names (the clips resampled, their constant tracks stripped, meshopt's filters
on), each imported beside its source.

- arm (roboticArm): every bone's head and tail, in world space, at every frame of every clip, the
  output's against the source's.
- tentacle: the same, and the morph target's weight at every frame.
- horse: the same as the arm.
- chest (treasureChest): its animated nodes (`Body`, `Lid`), each one's bounding box corners (the
  source mesh's, in the node's space) carried by the node's world transform in both. Compared by
  node, not mesh: the encode may move a quantized mesh into a child of its node (a pivot, named
  as the node: the outermost object of a name is the node). A node's rest is its TRS in the GLB's
  JSON: the importer plays an action on import, so the transform it leaves is a posed one.

`<part>_report.json` gets each clip's largest distance and its bone or node and frame (and the
morph weights' largest error).

Run (a Windows blender.exe from WSL2 takes `wslpath -w` paths; the names pick the parts, all by
default):
blender -b --factory-startup --python-exit-code 1 --python checkAnimationTests.py -- <repo root> <out dir> [arm] [tentacle] [chest] [horse]
after `yarn assets` (it reads the lock's outputs).
"""

import json
import os
import re
import struct
import sys

import bpy
from mathutils import Matrix, Quaternion, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from modelParts import action_slot  # noqa: E402

args = sys.argv[sys.argv.index("--") + 1 :]
REPO_ROOT, OUT = args[0], args[1]
# Each part: its source GLB, and the nodes it compares (None: the armature's bones)
PARTS = {
    "arm": ("src/toolkit/models/machines/roboticArm/roboticArm.glb", None),
    "tentacle": ("src/toolkit/models/creatures/tentacle/tentacle.glb", None),
    "chest": ("src/toolkit/models/props/treasureChest/treasureChest.glb", ("Body", "Lid")),
    "horse": ("src/toolkit/models/creatures/horse/horse.glb", None),
}
ONLY = set(args[2:]) or set(PARTS)
for part in ONLY - set(PARTS):
    raise SystemExit(f"Unknown part {part!r}: one of {', '.join(PARTS)}")
os.makedirs(OUT, exist_ok=True)
FPS = 30


def progress(line):
    print(f"[aek] {line}", flush=True)


def read_output(source):
    """The source's encoded output, from the lock (a stale or missing one fails: run yarn assets)"""
    with open(os.path.join(REPO_ROOT, "assets.lock.json"), encoding="utf-8") as file:
        entries = json.load(file)["entries"].values()
    urls = [e["url"] for e in entries if e["source"] == source]
    if len(urls) != 1:
        raise SystemExit(f"{len(urls)} lock entries for {source}: run yarn assets")
    return os.path.join(REPO_ROOT, "src", "public", *urls[0].strip("/").split("/"))


def strip_suffix(name):
    """A name without the `.001` Blender gives one another import took first"""
    return re.sub(r"\.\d{3}$", "", name)


def read_node_rests(path):
    """Each node's rest from the GLB's JSON, as the importer makes it a Blender transform (glTF's +Y
    up to Blender's +Z): by name, the outermost node of a name"""
    with open(path, "rb") as file:
        file.read(12)
        length, _ = struct.unpack("<II", file.read(8))
        nodes = json.loads(file.read(length))["nodes"]
    parents = {child: i for i, node in enumerate(nodes) for child in node.get("children", [])}
    rests = {}
    for i, node in enumerate(nodes):
        name = node.get("name", "")
        if name in rests or (i in parents and nodes[parents[i]].get("name") == name):
            continue
        x, y, z = node.get("translation", (0, 0, 0))
        qx, qy, qz, qw = node.get("rotation", (0, 0, 0, 1))
        sx, sy, sz = node.get("scale", (1, 1, 1))
        rests[name] = Matrix.LocRotScale(Vector((x, -z, y)), Quaternion((qw, qx, -qz, qy)), Vector((sx, sz, sy)))
    return rests


class Import:
    """A GLB's objects by name (the outermost of a name), its armature and mesh with shape keys (or
    None), its actions by their clip names (a clip animating several IDs is one action with a slot
    for each), and its nodes' rests"""

    def __init__(self, path):
        before, actions = set(bpy.data.objects), set(bpy.data.actions)
        bpy.ops.import_scene.gltf(filepath=path, guess_original_bind_pose=False, import_scene_as_collection=False)
        self.brought = [o for o in bpy.data.objects if o not in before]
        self.objects = {}
        for obj in self.brought:
            name = strip_suffix(obj.name)
            if not obj.parent or strip_suffix(obj.parent.name) != name:
                self.objects[name] = obj
        self.armature = next((o for o in self.brought if o.type == "ARMATURE"), None)
        self.morphed = next((o for o in self.brought if o.type == "MESH" and o.data.shape_keys), None)
        self.actions = {strip_suffix(a.name): a for a in bpy.data.actions if a not in actions}
        self.rests = {self.objects[name]: rest for name, rest in read_node_rests(path).items() if name in self.objects}

    def play(self, action):
        """Everything at its rest first (a track the pipeline stripped means the rest: a bone's
        identity pose, a node's TRS in the file, a morph weight of 0), then `action` on every ID it
        has a slot for; returns how many it has one for"""
        for obj in self.brought:
            if obj.animation_data:
                obj.animation_data.action = None
        for obj, rest in self.rests.items():
            obj.matrix_basis = rest
        ids = list(self.brought)
        if self.armature:
            for bone in self.armature.pose.bones:
                bone.location = (0, 0, 0)
                bone.rotation_quaternion = (1, 0, 0, 0)
                bone.rotation_euler = (0, 0, 0)
                bone.scale = (1, 1, 1)
        if self.morphed:
            key = self.morphed.data.shape_keys
            for block in key.key_blocks[1:]:
                block.value = 0
            if key.animation_data:
                key.animation_data.action = None
            ids.append(key)
        played = 0
        for id_data in ids:
            slot = action_slot(action, id_data)
            if slot:
                data = id_data.animation_data or id_data.animation_data_create()
                data.action = action
                data.action_slot = slot
                played += 1
        return played

    def morph_weights(self):
        return {b.name: b.value for b in self.morphed.data.shape_keys.key_blocks[1:]} if self.morphed else {}


def bone_points(imported, _):
    world = imported.armature.matrix_world
    return {b.name: (world @ b.head, world @ b.tail) for b in imported.armature.pose.bones}


def node_points(imported, local_points):
    return {name: [imported.objects[name].matrix_world @ p for p in points] for name, points in local_points.items()}


def check(name):
    """The output's bones or nodes (and morph weights) against the source's, every frame of every
    clip"""
    bpy.ops.wm.read_homefile(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps, scene.render.fps_base = FPS, 1
    path, nodes = PARTS[name]
    source = Import(os.path.join(REPO_ROOT, *path.split("/")))
    output = Import(read_output(path))
    if bool(source.morphed) != bool(output.morphed):
        raise SystemExit(f"{name}: the output's morph targets differ from the source's")
    if sorted(source.actions) != sorted(output.actions):
        raise SystemExit(f"{name}: the clips differ: {sorted(source.actions)} against {sorted(output.actions)}")
    if nodes:
        missing = [n for n in nodes if n not in source.objects or n not in output.objects]
        if missing:
            raise SystemExit(f"{name}: no node {', '.join(missing)} in the source or the output")
        local = {n: [Vector(c) for c in source.objects[n].bound_box] for n in nodes}
        points = node_points
    else:
        local, points = None, bone_points
    report = {}
    for clip in sorted(source.actions):
        played = (source.play(source.actions[clip]), output.play(output.actions[clip]))
        if played[0] != played[1] or not played[0]:
            raise SystemExit(f"{name} {clip}: the clip plays on {played[0]} IDs of the source and {played[1]} of the output")
        last = round(source.actions[clip].frame_range[1])
        worst, morph_worst, peak = (0.0, "", 0), 0.0, 0.0
        for frame in range(0, last + 1):
            scene.frame_set(frame)
            want, got = points(source, local), points(output, local)
            for part, part_points in want.items():
                d = max((a - b).length for a, b in zip(part_points, got[part]))
                if d > worst[0]:
                    worst = (d, part, frame)
            weights = output.morph_weights()
            for target, value in source.morph_weights().items():
                morph_worst = max(morph_worst, abs(value - weights[target]))
                peak = max(peak, value)
        report[clip] = {"frames": last + 1, "maxMm": round(worst[0] * 1000, 3), "worst": worst[1], "worstFrame": worst[2]}
        line = f"{name} {clip}: max {report[clip]['maxMm']} mm ({worst[1]} @{worst[2]})"
        if source.morphed:
            if peak == 0 and clip == sorted(source.actions)[-1] and not any(r.get("morphPeak") for r in report.values()):
                raise SystemExit(f"{name}: no clip moves the morph target: its slot isn't played")
            report[clip]["morphPeak"] = round(peak, 4)
            report[clip]["morphMaxError"] = round(morph_worst, 5)
            line += f", morph weights within {morph_worst:.5f} (peak {peak:.3f})"
        progress(line)
    with open(os.path.join(OUT, f"{name}_report.json"), "w", encoding="utf-8") as file:
        json.dump(report, file, indent=1)
    progress(f"{name}: {len(report)} clips, largest {max(r['maxMm'] for r in report.values())} mm; {name}_report.json in {OUT}")


for part in PARTS:
    if part in ONLY:
        check(part)
