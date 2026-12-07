"""Retargets clips from one skeleton onto another in Blender, offline, baking every frame (p381
Phase 3 step 2: the humanoid library's clips onto the MPFB human; any other rig takes the same path
with its own `RetargetMap`). A module beside the build scripts, loaded by them (`load_sibling`); it
names no rig.

How a frame is made:

- **Rest correction.** The two rests needn't be the same pose (the library's T-pose against MPFB's
  A-pose). The target is first posed into the source's rest (`align`: each listed bone swung so its
  segment points where the source's does, a hand also twisted so its palm lies as the source's),
  and each mapped bone keeps the rotation between the source's rest and that pose (`C`).
- **Rotations in world space.** A mapped target bone's world rotation is its source bone's times `C`,
  so bone axes and rolls never have to agree. A bone between two mapped ones (`shares`) takes a
  share of the rotation its mapped descendant needs (a spine of five over a spine of three; a
  forearm twist bone taking part of the wrist's twist); every other target bone keeps its rest
  relative to its parent (toes, face, metacarpals).
- **Translations.** Only two: the root-motion bone's (the source root's world position, scaled) and
  the hips' (their offset from rest in the root's frame, scaled). Every other bone's head follows its
  parent, so the target keeps its own proportions. The scale is the hips' rest heights' ratio.
- The result is keyed per frame as each target bone's pose (`matrix_basis`): rotations on the mapped
  and sharing bones, locations on the root and the hips.
"""

from dataclasses import dataclass, field

import bpy
from mathutils import Matrix, Quaternion, Vector


@dataclass
class RetargetMap:
    """What a retarget needs to know of the two skeletons, by bone name"""

    # Source bone -> target bone: rotations matched in world space through the rest correction
    bones: dict
    # (source, target): the root-motion bone, its world position scaled
    root: tuple
    # (source, target): the hips, their offset from rest in the root's frame scaled
    hips: tuple
    # (target bone, target end, source bone, source end): the target bone swung so its segment (its
    # head to the end bone's head; to its own tail when the end is None) points as the source's
    align: list = field(default_factory=list)
    # Target bone -> ((target from, target to), (source from, source to)): after the swing, twisted
    # about the segment so the vector between the two heads lies as the source's (a palm's width)
    across: dict = field(default_factory=dict)
    # Target bone -> (mapped target descendant, share, twist only): the bone takes `share` of the
    # world rotation the descendant needs beyond its rest relative to this bone (only its twist
    # about this bone's axis when `twist only`)
    shares: dict = field(default_factory=dict)


def _rotation(matrix):
    return matrix.to_quaternion().normalized()


def _loc_rot(location, rotation):
    return Matrix.Translation(location) @ rotation.to_matrix().to_4x4()


def _twist(rotation, axis):
    """The twist part of `rotation` about `axis` (unit), its shortest form"""
    projected = axis * Vector(rotation[1:]).dot(axis)
    twist = Quaternion((rotation.w, *projected))
    if twist.magnitude < 1e-9:
        return Quaternion()
    twist.normalize()
    return twist if twist.w >= 0 else -twist


def _signed_angle(a, b, axis):
    return a.angle(b, 0.0) * (1 if a.cross(b).dot(axis) >= 0 else -1)


class Retarget:
    """A retarget from `source` to `target` (armature objects): `bake` makes one action per call"""

    def __init__(self, source, target, mapping):
        self.source, self.target, self.mapping = source, target, mapping
        bones = target.data.bones
        targets = list(mapping.bones.values()) + [mapping.root[1], mapping.hips[1]]
        sources = list(mapping.bones) + [mapping.root[0], mapping.hips[0]]
        for bone, end, source_bone, source_end in mapping.align:
            targets += [bone] + ([end] if end else [])
            sources += [source_bone] + ([source_end] if source_end else [])
        for (t_from, t_to), (s_from, s_to) in mapping.across.values():
            targets += [t_from, t_to]
            sources += [s_from, s_to]
        for bone, (child, _, _) in mapping.shares.items():
            targets += [bone, child]
        missing = [f"target {n}" for n in targets if n not in bones]
        missing += [f"source {n}" for n in sources if n not in source.data.bones]
        if missing:
            raise SystemExit(f"Retarget: no bone {', '.join(missing)}")
        # Target bones parents first; rest in the target's armature space
        self.order = [b.name for b in bones if not b.parent]
        for name in self.order:
            self.order += [c.name for c in bones[name].children]
        self.parent = {b.name: b.parent.name if b.parent else None for b in bones}
        self.rest = {b.name: b.matrix_local.copy() for b in bones}
        # The source in the target's armature space
        self.to_target = target.matrix_world.inverted() @ source.matrix_world
        self.source_rest = {b.name: self.to_target @ b.matrix_local for b in source.data.bones}
        self.local_rest = {
            n: (self.rest[p].inverted() @ self.rest[n]) if p else self.rest[n].copy()
            for n, p in self.parent.items()
        }
        source_root, target_root = mapping.root
        source_hips, target_hips = mapping.hips
        self.scale = self.rest[target_hips].translation.z / self.source_rest[source_hips].translation.z
        self.desired = {t: s for s, t in mapping.bones.items()}
        if target_root not in self.desired or target_hips not in self.desired:
            raise SystemExit("Retarget: the root and the hips must be mapped bones")
        self.pose_aligned = self._align()
        self.correction = {
            t: _rotation(self.source_rest[s]).inverted() @ _rotation(self.pose_aligned[t])
            for t, s in self.desired.items()
        }
        self.hips_rest_local = (
            self.rest[target_root].inverted() @ self.rest[target_hips].translation
        )
        self.source_hips_rest_local = (
            self.source_rest[source_root].inverted() @ self.source_rest[source_hips].translation
        )
        self.keyed = [n for n in self.order if n in self.desired or n in mapping.shares]

    def _head(self, rest, name, end, armature):
        """A segment's end in rest: the end bone's head, or the bone's own tail"""
        if end:
            return rest[end].translation
        tail = armature.data.bones[name].tail_local
        return (self.to_target if armature == self.source else Matrix()) @ tail

    def _align(self):
        """The target posed into the source's rest: each `align` bone swung (and twisted)"""
        align = {entry[0]: entry[1:] for entry in self.mapping.align}
        posed = {}
        for name in self.order:
            parent = self.parent[name]
            matrix = posed[parent] @ self.local_rest[name] if parent else self.rest[name].copy()
            if name in align:
                end, source, source_end = align[name]
                to_posed = matrix @ self.rest[name].inverted()
                current = to_posed @ self._head(self.rest, name, end, self.target) - matrix.translation
                wanted = self._head(self.source_rest, source, source_end, self.source) - (
                    self.source_rest[source].translation
                )
                rotation = current.rotation_difference(wanted) @ _rotation(matrix)
                if name in self.mapping.across:
                    (t_from, t_to), (s_from, s_to) = self.mapping.across[name]
                    turn = rotation @ _rotation(self.rest[name]).inverted()
                    axis = wanted.normalized()
                    have = turn @ (self.rest[t_to].translation - self.rest[t_from].translation)
                    want = self.source_rest[s_to].translation - self.source_rest[s_from].translation
                    have -= axis * have.dot(axis)
                    want -= axis * want.dot(axis)
                    rotation = Quaternion(axis, _signed_angle(have, want, axis)) @ rotation
                matrix = _loc_rot(matrix.translation, rotation)
            posed[name] = matrix
        return posed

    def pose(self, source_pose):
        """The target's armature-space pose for the source's (bone name -> armature-space matrix)"""
        mapping = self.mapping
        source_root, target_root = mapping.root
        source_hips, target_hips = mapping.hips
        wanted = {
            t: _rotation(self.to_target @ source_pose[s]) @ self.correction[t]
            for t, s in self.desired.items()
        }
        posed = {}
        for name in self.order:
            parent = self.parent[name]
            inherited = posed[parent] @ self.local_rest[name] if parent else self.rest[name].copy()
            if name == target_root:
                location = (self.to_target @ source_pose[source_root]).translation * self.scale
                posed[name] = _loc_rot(location, wanted[name])
            elif name == target_hips:
                root = self.to_target @ source_pose[source_root]
                hips = (self.to_target @ source_pose[source_hips]).translation
                offset = root.inverted() @ hips - self.source_hips_rest_local
                location = posed[parent] @ (self.hips_rest_local + offset * self.scale)
                posed[name] = _loc_rot(location, wanted[name])
            elif name in wanted:
                posed[name] = _loc_rot(inherited.translation, wanted[name])
            elif name in mapping.shares:
                child, share, twist_only = mapping.shares[name]
                rotation = _rotation(inherited)
                chain = self.rest[name].inverted() @ self.rest[child]
                delta = wanted[child] @ (rotation @ _rotation(chain)).inverted()
                if twist_only:
                    delta = _twist(delta, (rotation @ Vector((0, 1, 0))).normalized())
                elif delta.w < 0:
                    delta = -delta
                rotation = Quaternion().slerp(delta, share) @ rotation
                posed[name] = _loc_rot(inherited.translation, rotation)
            else:
                posed[name] = inherited
        return posed

    def basis(self, posed, name):
        """A bone's `matrix_basis` for an armature-space pose"""
        parent = self.parent[name]
        relative = posed[parent].inverted() @ posed[name] if parent else posed[name]
        return self.local_rest[name].inverted() @ relative

    def bake(self, action, name, frames, on_frame=None):
        """A new action `name` on the target, keyed at `frames` from the source playing `action`.
        `on_frame(frame, source_pose, posed)` sees every frame (for a check)."""
        scene = bpy.context.scene
        source_data = self.source.animation_data or self.source.animation_data_create()
        source_data.action = action
        if action.slots:
            source_data.action_slot = action.slots[0]
        for bone in self.source.pose.bones:
            bone.matrix_basis = Matrix()
        root_name, hips_name = self.mapping.root[1], self.mapping.hips[1]
        keys = {n: [] for n in self.keyed}
        previous = {}
        for frame in frames:
            scene.frame_set(frame)
            source_pose = {b.name: b.matrix.copy() for b in self.source.pose.bones}
            posed = self.pose(source_pose)
            if on_frame:
                on_frame(frame, source_pose, posed)
            for bone in self.keyed:
                basis = self.basis(posed, bone)
                rotation = basis.to_quaternion()
                if bone in previous:
                    rotation.make_compatible(previous[bone])
                previous[bone] = rotation
                location = basis.translation if bone in (root_name, hips_name) else None
                keys[bone].append((frame, rotation, location))
        return self._write(name, keys)

    def _write(self, name, keys):
        target = self.target
        baked = bpy.data.actions.new(name)
        baked.use_fake_user = True
        data = target.animation_data or target.animation_data_create()
        data.action = baked
        for bone, frames in keys.items():
            target.pose.bones[bone].rotation_mode = "QUATERNION"
            path = f'pose.bones["{bone}"]'
            channels = [("rotation_quaternion", i, lambda k, i=i: k[1][i]) for i in range(4)]
            if frames[0][2] is not None:
                channels += [("location", i, lambda k, i=i: k[2][i]) for i in range(3)]
            for prop, index, value in channels:
                curve = baked.fcurve_ensure_for_datablock(
                    target, f"{path}.{prop}", index=index, group_name=bone
                )
                curve.keyframe_points.add(len(frames))
                curve.keyframe_points.foreach_set(
                    "co", [c for k in frames for c in (k[0], value(k))]
                )
                curve.keyframe_points.foreach_set("interpolation", [1] * len(frames))  # LINEAR
                curve.update()
        data.action = None
        return baked
