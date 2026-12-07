"""The humanoid library's gap clips (p381 Phase 5): the movement clips Quaternius' packs lack, made
by script from the library's own clips on UAL1.blend's control rig (a Rigify rig: legs in IK, arms
in FK, as the library's actions key them), test quality. A module beside buildUalHumanoid.py, which
loads it (`load_sibling`) for its `gapClips` output.

How a clip is made:

- **Sources.** Each library action it starts from is sampled per frame on the rig (`Source`): every
  channel it keys (the controls' basis and Rigify's switches), and the armature-space matrices of
  `root` and both `foot_ik` controls (the feet: in stance a `foot_ik` stays put, the heel roll is on
  its children). A loop is unwrapped past its end along its own root motion.
- **The body** (every keyed channel) is a blend per channel of two sources' frames, by a weight
  that eases between them: an idle into a cycle for a start, a cycle into the idle for a stop.
  Rigify's `torso`, `hips` and leg controls are root-relative, so blending them blends the pose
  relative to the root.
- **The root** (root motion) follows a quintic from rest into the cycle's speed (a start) or from
  the cycle's speed to rest where the final stance puts it (a stop), its acceleration zero at both
  ends; never backwards (`ease_root`).
- **The feet** are placed in armature space (`Feet`): a planted foot is locked where it stands; a
  swing is the cycle's swing (its height, its roll) with a correction from where the foot leaves to
  where it lands, faded in or out over the swing, so it leaves and lands exactly where the clip
  needs it. A foot whose final stance turns it re-plants in a small step after the others.
- **Keys:** every frame of the clip on every channel the sources key, `LINEAR` (the exporter
  samples every frame anyway).

`Rig.check` measures a built clip: its feet's slide while planted, and its ends against the clips it
joins (the deform bones' heads), which the build prints and `buildUalHumanoid.py` writes into its
report.
"""

import math
import re

import bpy
from mathutils import Matrix, Quaternion, Vector

FPS = 30
ROOT = "root"
SIDES = ("L", "R")
# The library's clips the gap clips are made from
SOURCES = ("Idle_Loop", "Walk_Fwd_Loop")
# A foot_ik within this of its lowest height in a cycle is planted
CONTACT_HEIGHT = 0.003
# The step a foot takes when its final stance turns it more than this
REPLANT_ANGLE = math.radians(15)
REPLANT_FRAMES = 10
REPLANT_LIFT = 0.025
# The frames a stop holds its final stance
STOP_HOLD = 4
# A swing shorter than the source's is lifted less, by the ratio of their lengths, down to this
MIN_LIFT = 0.4

# rotation_mode is keyed (an enum): its values by name and back
ROTATION_MODE_VALUES = {
    item.identifier: item.value for item in bpy.types.PoseBone.bl_rna.properties["rotation_mode"].enum_items
}
ROTATION_MODES = {value: name for name, value in ROTATION_MODE_VALUES.items()}
CHANNEL = re.compile(r'^pose\.bones\["([^"]+)"\](?:\.(\w+)|\["([^"]+)"\])$')


def smootherstep(x):
    x = min(max(x, 0.0), 1.0)
    return x * x * x * (x * (x * 6 - 15) + 10)


def foot_name(side):
    return f"foot_ik.{side}"


def split(matrix):
    return matrix.to_translation(), matrix.to_quaternion().normalized()


def compose(position, rotation):
    return Matrix.Translation(position) @ rotation.to_matrix().to_4x4()


def evaluate(scene, frame):
    """The rig at `frame`: Rigify's constraints settle on the second evaluation (p381 Phase 0)"""
    scene.frame_set(frame)
    scene.frame_set(frame)


class Source:
    """A library action sampled per frame: its channels' values and the root's and feet's
    armature-space matrices; a loop unwrapped past its end along its root motion"""

    def __init__(self, armature, action, loop):
        self.name, self.loop = action.name, loop
        self.start, self.end = (round(f) for f in action.frame_range)
        frames = range(self.start, self.end + 1)
        bag = action.layers[0].strips[0].channelbag(action.slots[0])
        self.channels = {}
        for curve in bag.fcurves:
            match = CHANNEL.match(curve.data_path)
            if match and match.group(1) in armature.pose.bones:
                self.channels[(curve.data_path, curve.array_index)] = [curve.evaluate(f) for f in frames]
        data = armature.animation_data or armature.animation_data_create()
        data.action, data.action_slot = action, action.slots[0]
        scene = bpy.context.scene
        bones = armature.pose.bones
        self.root, self.feet = [], {side: [] for side in SIDES}
        for frame in frames:
            evaluate(scene, frame)
            self.root.append(bones[ROOT].matrix.copy())
            for side in SIDES:
                self.feet[side].append(bones[foot_name(side)].matrix.copy())
        data.action = None
        # A loop's last frame repeats its first: one cycle is `length` frames
        self.length = self.end - self.start
        # Each foot_ik's height planted
        self.ground = {side: min(m.translation.z for m in self.feet[side]) for side in SIDES}
        self.cycle = self.root[-1] @ self.root[0].inverted()

    def _index(self, frame):
        """(cycles, index into the samples) for a frame; a one-shot clamps"""
        if not self.loop:
            return 0, min(max(round(frame) - self.start, 0), self.length)
        cycles, rest = divmod(round(frame) - self.start, self.length)
        return cycles, rest

    def _unwrap(self, cycles, matrix):
        shift = Matrix.Identity(4)
        for _ in range(abs(cycles)):
            shift = shift @ (self.cycle if cycles > 0 else self.cycle.inverted())
        return shift @ matrix

    def value(self, key, frame):
        _, index = self._index(frame)
        return self.channels[key][index]

    def root_at(self, frame):
        cycles, index = self._index(frame)
        return self._unwrap(cycles, self.root[index])

    def foot_at(self, side, frame):
        cycles, index = self._index(frame)
        return self._unwrap(cycles, self.feet[side][index])

    def root_velocity(self, frame):
        """The root's travel per frame at `frame` (central difference)"""
        return (self.root_at(frame + 1).translation - self.root_at(frame - 1).translation) / 2

    def swings(self, side):
        """A loop's swings of one foot: (lift, land) frame pairs, the last frame it stands on before
        leaving and the first it stands on again, `land` past `end` when the swing wraps"""
        heights = [m.translation.z for m in self.feet[side][: self.length]]
        low = min(heights)
        planted = [h <= low + CONTACT_HEIGHT for h in heights]
        found = []
        for i in range(self.length):
            if planted[i] and not planted[(i + 1) % self.length]:
                land = next(j for j in range(i + 1, i + 1 + self.length) if planted[j % self.length])
                found.append((self.start + i, self.start + land))
        return found

    def swing_after(self, side, frame):
        """The first swing of `side` that lifts at or after `frame` (unwrapped)"""
        candidates = []
        for lift, land in self.swings(side):
            while lift < frame:
                lift, land = lift + self.length, land + self.length
            candidates.append((lift, land))
        return min(candidates)


class Feet:
    """Each foot's armature-space target per clip frame, as (position, rotation) pieces: `hold` (a
    fixed place), `follow` (a source's foot through an offset, with a correction faded in or out)
    and `replant` (a small step from one place to another)"""

    def __init__(self):
        self.pieces = {side: [] for side in SIDES}

    def hold(self, side, start, end, place):
        self.pieces[side].append((start, end, lambda t: place))

    def follow(self, side, start, end, source, frame_of, offset, fix_from=None, fix_to=None, lift=1.0):
        """`source`'s foot at `frame_of(t)`, moved by `offset`; `fix_from` is (where the foot is, where
        the source has it) at `start`, faded out by `end`; `fix_to` the same at `end`, faded in; its
        height off the ground times `lift`"""
        ground = source.ground[side]

        def at(t):
            position, rotation = split(offset @ source.foot_at(side, frame_of(t)))
            position.z = ground + (position.z - ground) * lift
            k = smootherstep((t - start) / max(end - start, 1))
            for fix, weight in ((fix_from, 1 - k), (fix_to, k)):
                if fix and weight > 0:
                    (want_p, want_r), (have_p, have_r) = fix
                    position = position + (want_p - have_p) * weight
                    delta = want_r @ have_r.inverted()
                    rotation = Quaternion().slerp(delta, weight) @ rotation
            return position, rotation

        self.pieces[side].append((start, end, at))

    def replant(self, side, start, end, place_from, place_to):
        """From one place to the other, lifted REPLANT_LIFT at the middle when it turns more than
        REPLANT_ANGLE (a step), else slid (a swivel)"""
        (p0, r0), (p1, r1) = place_from, place_to
        lift = REPLANT_LIFT if r0.rotation_difference(r1).angle > REPLANT_ANGLE else 0

        def at(t):
            k = smootherstep((t - start) / max(end - start, 1))
            position = p0.lerp(p1, k)
            position.z += lift * math.sin(math.pi * k)
            return position, r0.slerp(r1, k)

        self.pieces[side].append((start, end, at))

    def at(self, side, t):
        for start, end, piece in self.pieces[side]:
            if start <= t <= end:
                return piece(t)
        raise SystemExit(f"No foot piece for {side} at frame {t}")


def swing_lift(source, side, lift, land, place_from, place_to):
    """How high a swing from `place_from` to `place_to` goes against the source's from `lift` to
    `land`: the ratio of their lengths on the ground, MIN_LIFT to 1"""
    length = (source.foot_at(side, land).translation - source.foot_at(side, lift).translation).xy.length
    wanted = (place_to[0] - place_from[0]).xy.length
    return min(max(wanted / max(length, 1e-6), MIN_LIFT), 1.0)


def ease_root(start_position, start_velocity, end_position, end_velocity, frames, label):
    """The root's position over `frames` (a quintic: positions and per-frame velocities at both ends,
    no acceleration at either), as a function of the frame; fails when the curve would turn back"""
    span = end_position - start_position
    v0, v1 = start_velocity * frames, end_velocity * frames

    def at(t):
        s = min(max(t / frames, 0.0), 1.0)
        b = s * s * s * (10 - 15 * s + 6 * s * s)
        g0 = s - 6 * s**3 + 8 * s**4 - 3 * s**5
        u = 1 - s
        g1 = -(u - 6 * u**3 + 8 * u**4 - 3 * u**5)
        return start_position + span * b + v0 * g0 + v1 * g1

    previous = at(0)
    for t in range(1, frames + 1):
        now = at(t)
        if (now - previous).dot(span) < -1e-6:
            raise SystemExit(f"{label}: the root turns back at frame {t} ({frames} frames for {span.length:.3f} m)")
        previous = now
    return at


class Rig:
    """The control rig the clips are keyed on, and the library's actions sampled on it"""

    def __init__(self, armature, actions, progress):
        self.armature, self.progress = armature, progress
        self.scene = bpy.context.scene
        self.bones = armature.pose.bones
        rest = armature.data.bones[ROOT].matrix_local
        if any(abs(rest[i][j] - (i == j)) > 1e-6 for i in range(4) for j in range(4)):
            raise SystemExit("The rig's root isn't at the origin with no rotation: its basis isn't armature space")
        self.sources = {}
        for name, action in actions.items():
            self.sources[name] = Source(armature, action, loop=name.endswith("_Loop"))
            progress(f"source {name}: frames {self.sources[name].start}-{self.sources[name].end}")

    def clear_pose(self):
        for bone in self.bones:
            bone.matrix_basis = Matrix()

    def _set(self, key, value):
        path, index = key
        bone, prop, custom = CHANNEL.match(path).groups()
        bone = self.bones[bone]
        if prop == "rotation_mode":
            bone.rotation_mode = ROTATION_MODES[round(value)]
        elif prop:
            getattr(bone, prop)[index] = value
        else:
            kind = type(bone[custom])
            bone[custom] = kind(round(value)) if kind in (int, bool) else value

    def _get(self, key):
        path, index = key
        bone, prop, custom = CHANNEL.match(path).groups()
        bone = self.bones[bone]
        if prop == "rotation_mode":
            return float(ROTATION_MODE_VALUES[bone.rotation_mode])
        return getattr(bone, prop)[index] if prop else float(bone[custom])

    def blend(self, a, frame_a, b, frame_b, weight):
        """Every channel of either source: `a` at `frame_a` and `b` at `frame_b`, mixed by `weight`
        (0 is `a`); Euler angles by the short way round, quaternions renormalized"""
        keys = set(a.channels) | set(b.channels)
        values = {}
        for key in keys:
            va = a.value(key, frame_a) if key in a.channels else b.value(key, frame_b)
            vb = b.value(key, frame_b) if key in b.channels else va
            if key[0].endswith(".rotation_mode"):
                # An enum: both sources have to agree (a bone's channels mean nothing across modes)
                if round(va) != round(vb):
                    raise SystemExit(f"{key[0]}: {a.name} and {b.name} differ, {va:g} against {vb:g}")
                values[key] = va
                continue
            if key[0].endswith(".rotation_euler"):
                vb = va + (vb - va + math.pi) % (2 * math.pi) - math.pi
            values[key] = va + (vb - va) * weight
        for path in {k[0] for k in keys if k[0].endswith(".rotation_quaternion")}:
            q = Quaternion([values[(path, i)] for i in range(4)]).normalized()
            for i in range(4):
                values[(path, i)] = q[i]
        return values

    def bake(self, name, frames, body, root, feet):
        """A new action `name` of `frames` frames (0 to frames - 1): each frame's channels from
        `body(t)`, the root's armature-space position from `root(t)` and the feet from `feet`"""
        bones = self.bones
        self.clear_pose()
        keyed = {}
        previous = {}
        for t in range(frames):
            values = body(t)
            for key, value in values.items():
                self._set(key, value)
            bones[ROOT].location = root(t)
            bones[ROOT].rotation_euler = (0, 0, 0)
            bpy.context.view_layer.update()
            for side in SIDES:
                bone = bones[foot_name(side)]
                target = compose(*feet.at(side, t))
                basis = self.armature.convert_space(pose_bone=bone, matrix=target, from_space="POSE", to_space="LOCAL")
                location, rotation, _ = basis.decompose()
                bone.location = location
                bone.rotation_euler = rotation.to_euler(bone.rotation_mode, previous.get(side, bone.rotation_euler))
                previous[side] = bone.rotation_euler.copy()
            bpy.context.view_layer.update()
            for side in SIDES:
                placed = bones[foot_name(side)].matrix
                wanted = compose(*feet.at(side, t))
                if (placed.translation - wanted.translation).length > 1e-4:
                    raise SystemExit(f"{name}: {foot_name(side)} placed off its target at frame {t}")
            for key in values:
                keyed.setdefault(key, []).append(self._get(key))
        action = bpy.data.actions.new(name)
        slot = action.slots.new(id_type="OBJECT", name=self.armature.name)
        bag = action.layers.new("Layer").strips.new(type="KEYFRAME").channelbag(slot, ensure=True)
        groups = {}
        for (path, index), values in sorted(keyed.items()):
            bone = CHANNEL.match(path).group(1)
            curve = bag.fcurves.new(path, index=index)
            if bone not in groups:
                groups[bone] = bag.groups.new(bone)
            curve.group = groups[bone]
            curve.keyframe_points.add(len(values))
            curve.keyframe_points.foreach_set("co", [c for t, v in enumerate(values) for c in (t, v)])
            for point in curve.keyframe_points:
                point.interpolation = "LINEAR"
            curve.update()
        action.use_fake_user = True
        self.clear_pose()
        return action

    def idle_place(self, idle, side, root=None):
        """Where the idle's first frame stands `side`, moved by `root` (an armature-space matrix)"""
        return split((root or Matrix()) @ idle.foot_at(side, idle.start))

    def start(self, name, idle, cycle, lead, lift_at):
        """From the idle's first frame into `cycle`: `lead` steps first, leaving at `lift_at`, the
        cycle's swing of it from there; the other foot stays where the idle stands it until its own
        swing in the cycle; the clip ends at the cycle's frame the lead's swing started from, a
        cycle later, so the loop picks up there"""
        other = SIDES[1 - SIDES.index(lead)]
        lead_lift, lead_land = cycle.swing_after(lead, cycle.start)
        other_lift, other_land = cycle.swing_after(other, lead_lift)

        def phase(t):
            return lead_lift + max(t - lift_at, 0)

        frames = lift_at + cycle.length + 1
        if lift_at + other_land - lead_lift > frames - 1:
            raise SystemExit(f"{name}: the {other} foot lands after the clip ends")
        # The cycle placed so the standing foot's stance is where the idle has it, along the facing
        stand = cycle.foot_at(other, lead_lift).translation
        offset = Matrix.Translation((0, self.idle_place(idle, other)[0].y - stand.y, 0))
        join = lift_at + lead_land - lead_lift
        joined = (offset @ cycle.root_at(lead_land)).translation
        ease = ease_root(Vector(), Vector(), joined, cycle.root_velocity(lead_land), join, name)

        def root(t):
            return ease(t) if t < join else (offset @ cycle.root_at(phase(t))).translation

        body_frames = lift_at + (lead_land - lead_lift) // 2

        def body(t):
            return self.blend(idle, idle.start, cycle, phase(t), smootherstep(t / body_frames))

        feet = Feet()
        for side, lift, land in ((lead, lead_lift, lead_land), (other, other_lift, other_land)):
            leave, arrive = lift_at + lift - lead_lift, lift_at + land - lead_lift
            place = self.idle_place(idle, side)
            feet.hold(side, 0, leave, place)
            source_at_leave = split(offset @ cycle.foot_at(side, lift))
            height = swing_lift(cycle, side, lift, land, place, split(offset @ cycle.foot_at(side, land)))
            feet.follow(side, leave, arrive, cycle, phase, offset, fix_from=(place, source_at_leave), lift=height)
            feet.follow(side, arrive, frames - 1, cycle, phase, offset)
        action = self.bake(name, frames, body, root, feet)
        return action, {"joins": [(idle.name, idle.start), (cycle.name, lead_lift % cycle.length)]}

    def stop(self, name, cycle, idle, planted):
        """From `cycle` at the frame `planted` lands into the idle's first frame: the other foot's
        swing from the cycle lands where the idle stands it beside the planted one; the root eases to
        rest where that stance puts it; the planted foot turns to the idle's stance last"""
        other = SIDES[1 - SIDES.index(planted)]
        land_frames = [land for _, land in cycle.swings(planted)]
        start = min(land_frames)
        other_lift, other_land = cycle.swing_after(other, start - 1)
        offset = cycle.root_at(start).inverted()
        plant = split(offset @ cycle.foot_at(planted, start))
        idle_plant = self.idle_place(idle, planted)[0]
        end_root = Vector((plant[0].x - idle_plant.x, plant[0].y - idle_plant.y, 0))
        velocity = (offset.to_3x3() @ cycle.root_velocity(start))
        distance = end_root.length
        root_frames = max(math.floor(2 * distance / velocity.length), 1)
        ease = ease_root(Vector(), velocity, end_root, Vector(), root_frames, name)
        leave, arrive = other_lift - start, other_land - start
        body_frames = max(arrive, root_frames) + 6
        end_matrix = Matrix.Translation(end_root)
        final = {side: self.idle_place(idle, side, end_matrix) for side in SIDES}
        replant_end = arrive + REPLANT_FRAMES
        frames = max(body_frames, replant_end) + STOP_HOLD + 1

        def phase(t):
            return start + min(t, arrive)

        def body(t):
            return self.blend(idle, idle.start, cycle, phase(t), 1 - smootherstep(t / body_frames))

        feet = Feet()
        feet.follow(other, 0, max(leave, 0), cycle, phase, offset)
        source_at_land = split(offset @ cycle.foot_at(other, other_land))
        height = swing_lift(cycle, other, other_lift, other_land, split(offset @ cycle.foot_at(other, other_lift)), final[other])
        feet.follow(other, max(leave, 0), arrive, cycle, phase, offset, fix_to=(final[other], source_at_land), lift=height)
        feet.hold(other, arrive, frames - 1, final[other])
        feet.hold(planted, 0, arrive, plant)
        feet.replant(planted, arrive, replant_end, plant, final[planted])
        feet.hold(planted, replant_end, frames - 1, final[planted])
        action = self.bake(name, frames, body, lambda t: ease(t), feet)
        return action, {"joins": [(cycle.name, start % cycle.length), (idle.name, idle.start)]}

    def check(self, action, joins):
        """A built clip on the rig: its root travel, each foot's slide while planted (m/s: the
        contact's ground speed, the heel or the ball, on frames its foot_ik is down and still), the
        pelvis's speed along the travel (its range) and largest acceleration, and its first and last
        frames against the clips it joins (the deform bones' heads, root-relative, the largest
        distance)"""
        scene, bones = self.scene, self.bones
        deform = [b for b in bones if b.bone.use_deform]
        data = self.armature.animation_data

        def heads(act, frame):
            self.clear_pose()
            data.action, data.action_slot = act, act.slots[0]
            evaluate(scene, frame)
            root = bones[ROOT].matrix.inverted()
            return [root @ b.head for b in deform], bones[ROOT].matrix.translation.copy()

        start, end = (round(f) for f in action.frame_range)
        data.action, data.action_slot = action, action.slots[0]
        samples, pelvis = [], []
        for frame in range(start, end + 1):
            evaluate(scene, frame)
            # The contact: the heel (the foot bone's head) or the ball, whichever is lower
            pelvis.append(bones["pelvis"].head.copy())
            samples.append(
                {
                    side: (
                        bones[foot_name(side)].matrix.translation.copy(),
                        min(
                            (bones[f"foot_{side.lower()}"].head.copy(), bones[f"ball_{side.lower()}"].head.copy()),
                            key=lambda v: v.z,
                        ),
                    )
                    for side in SIDES
                }
            )
        root_end = bones[ROOT].matrix.translation.copy()
        # The pelvis's speed along the clip's travel (m/s), and its largest change in a frame (m/s²)
        forward = root_end.xy.normalized() if root_end.xy.length > 1e-3 else Vector((0, -1))
        speeds = [(b - a).xy.dot(forward) * FPS for a, b in zip(pelvis, pelvis[1:])]
        jerk = max(abs(b - a) * FPS for a, b in zip(speeds, speeds[1:]))
        slide = {}
        for side in SIDES:
            low = min(s[side][0].z for s in samples)
            slide[side] = 0.0
            for before, now in zip(samples, samples[1:]):
                (ik0, foot0), (ik1, foot1) = before[side], now[side]
                if ik1.z <= low + CONTACT_HEIGHT and (ik1 - ik0).length < 1e-4:
                    slide[side] = max(slide[side], (foot1 - foot0).xy.length * FPS)
        first, _ = heads(action, start)
        last, _ = heads(action, end)
        (join_a, frame_a), (join_b, frame_b) = joins
        sources = {s.name: s for s in self.sources.values()}
        ref_a, _ = heads(bpy.data.actions[join_a], sources[join_a].start + frame_a)
        ref_b, _ = heads(bpy.data.actions[join_b], sources[join_b].start + frame_b)
        data.action = None
        self.clear_pose()
        return {
            "frames": end - start + 1,
            "seconds": round((end - start) / FPS, 3),
            "rootEnd": [round(c, 3) for c in root_end],
            "plantedSlideMs": {side: round(v, 3) for side, v in slide.items()},
            "pelvisSpeedMs": [round(min(speeds), 3), round(max(speeds), 3)],
            "pelvisAccelMs2": round(jerk, 2),
            "joins": [f"{join_a}@{frame_a}", f"{join_b}@{frame_b}"],
            "firstFrameOffMm": round(max((a - b).length for a, b in zip(first, ref_a)) * 1000, 2),
            "lastFrameOffMm": round(max((a - b).length for a, b in zip(last, ref_b)) * 1000, 2),
        }


def build(armature, actions, progress):
    """The gap clips, in the table's order (p381 Phase 5): `actions` the library's SOURCES by name;
    returns the new actions and each one's check"""
    rig = Rig(armature, actions, progress)
    idle, walk = rig.sources["Idle_Loop"], rig.sources["Walk_Fwd_Loop"]
    made = [
        rig.start("Walk_Start_Fwd", idle, walk, lead="R", lift_at=6),
        rig.stop("Walk_Stop_L", walk, idle, planted="L"),
        rig.stop("Walk_Stop_R", walk, idle, planted="R"),
    ]
    clips, report = [], {}
    for action, info in made:
        report[action.name] = rig.check(action, info["joins"])
        progress(f"{action.name}: {report[action.name]}")
        clips.append(action)
    return clips, report
