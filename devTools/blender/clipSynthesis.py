"""How the humanoid library's gap clips (p381 Phase 5, `gapClips.py`) are made, on UAL1.blend's
control rig (a Rigify rig: legs in IK, arms in FK, as the library's actions key them): the library's
clips sampled, blended and keyed again. A module beside the build scripts; `gapClips.py` imports it.

- **Sources.** Each library action a clip starts from is sampled per frame on the rig (`Source`):
  every channel it keys (the controls' basis and Rigify's switches), and the armature-space matrices
  of `root` and both `foot_ik` controls (the feet: in stance a `foot_ik` stays put, the heel roll is
  on its children). A loop is unwrapped past its end along its own root motion; a fractional frame
  is interpolated.
- **The body** (every keyed channel) is a blend per channel of the sources' frames (`Rig.blend`,
  `Rig.blend_many`). Rigify's `torso`, `hips` and leg controls are root-relative, so blending them
  blends the pose relative to the root. A bone two sources key in different rotation modes is
  blended as rotations (`Rig.blend`), and the modes are set before the rotations (`Rig._set_all`:
  setting a mode converts the rotation the bone has).
- **The root** (root motion) is eased between two speeds by a quintic (`ease_root`), or stepped by
  a phase-synced blend's cycles (`Rig.cycle_blend`), and there turned about a planted foot's ball
  (`Turn`: a pivot).
- **The feet** are placed in armature space: by pieces (`Feet`: held, a source's swing corrected to
  leave and land where the clip needs, a small re-planting step), or in a phase-synced blend from
  the sources' root-relative feet blended, then planted while in contact (`lock_feet`,
  `plant_run`: rolling as the blend has it, standing on the heel or the ball), swivelling on the
  ball while the root turns.
- **Turns** of a clip already made (`pivot_turn`): its frames turned about a standing foot's ball,
  eased over the other foot's swing (`swing_window`), so that foot swivels where it stands and the
  swing is made in the turning frame; after it the clip runs on turned (`turn_about`).
- **Keys** (`Rig.bake`): every frame of the clip (a list of `Frame`) on every channel the sources
  key, `LINEAR` (the exporter samples every frame anyway).

A built clip is measured by `clipCheck.py`.
"""

import math
import re
from collections import namedtuple

import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

FPS = 30
ROOT = "root"
SIDES = ("L", "R")
# A foot_ik within this of its lowest height in a cycle is planted
CONTACT_HEIGHT = 0.003
# The step a foot takes when its final stance turns it more than this
REPLANT_ANGLE = math.radians(15)
REPLANT_FRAMES = 10
REPLANT_LIFT = 0.025
# A swing shorter than the source's is lifted less, by the ratio of their lengths, down to this
MIN_LIFT = 0.4
# Phase-synced blends (`Rig.cycle_blend`): a foot counts as planted while the planted sources'
# weights reach this, and a swing this short or shorter between two contacts is one contact
PLANTED_WEIGHT = 0.5
MERGE_SWING = 2
# A locked foot is released (lifts) once the blend has it this far from where it's locked: a long
# stance (the walk's) under a fast root (the jog's) would leave it out of the leg's reach. The blend
# still has a released foot down, so its swing is its own: eased from where it was locked to where
# it lands, on an arc this high a metre it travels, from the least to the most
RELEASE_DISTANCE = 0.10
ARC_PER_METRE = 0.2
ARC_LEAST = 0.06
ARC_MOST = 0.25
# A planted foot stands on its heel only while the heel is this much lower than its ball (the toe up:
# a heel strike); flat or rolling off, on its ball, about which it swivels
HEEL_LEAD = 0.01
# A clip's foot stands (`foot_down`) while its ankle or its ball is within CONTACT_HEIGHT of where it
# stands at the clip's first frame and moves less than this to the frame before or after (the
# library's walk slides its standing foot about 1 mm a frame)
STILL = 0.002

# rotation_mode is keyed (an enum): its values by name and back
ROTATION_MODE_VALUES = {
    item.identifier: item.value for item in bpy.types.PoseBone.bl_rna.properties["rotation_mode"].enum_items
}
ROTATION_MODES = {value: name for name, value in ROTATION_MODE_VALUES.items()}
# A clip's frame before it's keyed: every channel's value, the root's armature-space matrix, and each
# foot's (position, rotation) in armature space
Frame = namedtuple("Frame", "values root feet")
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
    armature-space matrices (and `bones`', by name); a loop unwrapped past its end along its root
    motion"""

    def __init__(self, armature, action, loop, bones=()):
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
        pose_bones = armature.pose.bones
        self.root, self.feet, self.sampled = [], {side: [] for side in SIDES}, {name: [] for name in bones}
        for frame in frames:
            evaluate(scene, frame)
            self.root.append(pose_bones[ROOT].matrix.copy())
            for side in SIDES:
                self.feet[side].append(pose_bones[foot_name(side)].matrix.copy())
            for name in bones:
                self.sampled[name].append(pose_bones[name].matrix.copy())
        data.action = None
        # A loop's last frame repeats its first: one cycle is `length` frames
        self.length = self.end - self.start
        # Each foot_ik's height planted
        self.ground = {side: min(m.translation.z for m in self.feet[side]) for side in SIDES}
        self.cycle = self.root[-1] @ self.root[0].inverted()

    def _index(self, frame):
        """(cycles, index into the samples) for a whole frame; a one-shot clamps"""
        if not self.loop:
            return 0, min(max(frame - self.start, 0), self.length)
        cycles, rest = divmod(frame - self.start, self.length)
        return cycles, rest

    def _unwrap(self, cycles, matrix):
        shift = Matrix.Identity(4)
        for _ in range(abs(cycles)):
            shift = shift @ (self.cycle if cycles > 0 else self.cycle.inverted())
        return shift @ matrix

    @staticmethod
    def _between(frame):
        """The whole frames around `frame` and how far it is from the first (a frame within 1e-6 of
        a whole one is that one)"""
        whole = round(frame)
        if abs(frame - whole) < 1e-6:
            return whole, whole, 0.0
        low = math.floor(frame)
        return low, low + 1, frame - low

    def value(self, key, frame):
        low, high, k = self._between(frame)
        a = self.channels[key][self._index(low)[1]]
        if not k:
            return a
        b = self.channels[key][self._index(high)[1]]
        return a if key[0].endswith(".rotation_mode") else a + (b - a) * k

    def _matrix(self, samples, frame):
        low, high, k = self._between(frame)
        a = self._unwrap(*self._sampled(samples, low))
        if not k:
            return a
        b = self._unwrap(*self._sampled(samples, high))
        (pa, ra), (pb, rb) = split(a), split(b)
        return compose(pa.lerp(pb, k), ra.slerp(rb, k))

    def _sampled(self, samples, frame):
        cycles, index = self._index(frame)
        return cycles, samples[index]

    def root_at(self, frame):
        return self._matrix(self.root, frame)

    def foot_at(self, side, frame):
        return self._matrix(self.feet[side], frame)

    def bone_at(self, name, frame):
        """A bone sampled by name (`bones`), its armature-space matrix"""
        return self._matrix(self.sampled[name], frame)

    def planted(self, side, frame):
        return self.foot_at(side, frame).translation.z <= self.ground[side] + CONTACT_HEIGHT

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


# A source in a phase-synced blend (`Rig.cycle_blend`): at phase u (a cycle from 0 to 1, the left
# foot landing at 0) its frame is `offset` + u × its length; `period` is the clip's frames per cycle
# of it (its own length plays it as it is, fewer faster); None holds it at `offset` (an idle)
Track = namedtuple("Track", "source offset period")


def track_frame(track, u):
    return track.offset if track.period is None else track.offset + u * track.source.length


# A turn in a phase-synced blend: the root yaws `angle` (radians, + to the left) from phase `start`
# to `end`, eased, about the ball of `side`'s foot, which is planted through it and swivels on it
Turn = namedtuple("Turn", "side start end angle")


def turn_yaw(turn, u):
    return 0.0 if turn is None else turn.angle * smootherstep((u - turn.start) / (turn.end - turn.start))


def ball_point(place, ball):
    """Where a foot placed at `place` (position, rotation) has its ball, `ball` in foot_ik's space"""
    return place[0] + place[1] @ ball


def local_foot(source, side, frame):
    """The foot's matrix relative to the root"""
    return source.root_at(frame).inverted() @ source.foot_at(side, frame)


def weighted_rotation(rotations):
    """The normalized weighted sum of (quaternion, weight) pairs, each on the first's hemisphere"""
    total, first = None, None
    for q, w in rotations:
        if first is None:
            first = q
        elif first.dot(q) < 0:
            q = -q
        total = q * w if total is None else total + q * w
    return total.normalized()


def phase_step(tracks, w):
    """A blend's phase step: each cycle's weight over its period"""
    return sum(w.get(key, 0.0) / track.period for key, track in tracks.items() if track.period is not None)


def phases(tracks, weights, u0, count):
    """The phase at each of `count` frames of a blend"""
    u, found = u0, []
    for t in range(count):
        found.append(u)
        u += phase_step(tracks, weights(t, u))
    return found


def fit_shape(name, tracks, weights, u0, end_u):
    """(frame count, fit) for a blend whose last frame lands on `end_u`: the count the plain curves
    (fit 1) come nearest it in, then the fit that lands it there exactly (bisected on the phase
    alone)"""
    plain = phases(tracks, lambda t, u: weights(t, u, 1.0), u0, 1000)
    reached = next((t for t, u in enumerate(plain) if u >= end_u), None)
    if reached is None:
        raise SystemExit(f"{name}: the blend never reaches phase {end_u:g}")
    for count in sorted((reached + 1, reached), key=lambda c: abs(plain[c - 1] - end_u)):

        def miss(shape, count=count):
            return phases(tracks, lambda t, u: weights(t, u, shape), u0, count)[-1] - end_u

        low, high = 0.25, 4.0
        if miss(low) * miss(high) > 0:
            continue
        for _ in range(60):
            middle = (low + high) / 2
            if (miss(middle) > 0) == (miss(low) > 0):
                low = middle
            else:
                high = middle
        return count, (low + high) / 2
    raise SystemExit(f"{name}: no shape lands the blend on phase {end_u:g}")


def yaw_rotation(angle):
    return Quaternion((0, 0, 1), angle)


# A foot's two points it stands on in foot_ik's space: its ankle (foot_ik's origin, over the heel)
# and its ball (`ball`), which sits `drop` lower than the ankle at rest
FootShape = namedtuple("FootShape", "ball drop")


def foot_heading(rotation):
    """A foot's heading on the ground (radians, + counter-clockwise): its foot_ik's lateral axis,
    which stays level as the foot pitches"""
    x = rotation @ Vector((1, 0, 0))
    return math.atan2(x.y, x.x)


def wrap_angle(angle):
    return (angle + math.pi) % (2 * math.pi) - math.pi


def plant_run(raw, a, b, ground, shape, yaw, hold=False):
    """A contact's frames `a` to `b` planted: each frame's (position delta, rotation delta) against
    `raw`, until the blend has the foot RELEASE_DISTANCE from where it stands (the frame it does
    returned second, else None; never with `hold`). The foot keeps the blend's pitch and roll (heel
    strike, flat, heel-off), its heading held from touchdown plus the root's turn since (`yaw`), and
    stands on its heel while the blend has the toe up (HEEL_LEAD), else on its ball, that point held
    where it took over (at `ground[a]`, the ball `shape.drop` lower)"""
    heading = foot_heading(raw[a][1])
    deltas, kind, held_xy, last = [], None, None, None
    for t in range(a, b + 1):
        position, rotation = raw[t]
        spin = yaw[t] - yaw[a] if yaw else 0.0
        correction = yaw_rotation(wrap_angle(heading + spin - foot_heading(rotation)))
        held = correction @ rotation
        offsets = {"heel": Vector(), "ball": held @ shape.ball}
        heel_up = position.z - ground[a]
        ball_up = (position + offsets["ball"]).z - (ground[a] + shape.drop)
        now = "heel" if heel_up < ball_up - HEEL_LEAD else "ball"
        if t == a:
            held_xy = (position + offsets[now]).xy
        elif now != kind:
            # The other point takes over where the foot has it now
            held_xy = (last[0] + last[1] @ (shape.ball if now == "ball" else Vector())).xy
        kind = now
        if not hold and t > a and (held_xy - (position + offsets[kind]).xy).length > RELEASE_DISTANCE:
            return deltas, t
        point = Vector((held_xy.x, held_xy.y, ground[a] + (shape.drop if kind == "ball" else 0.0)))
        placed_at = point - offsets[kind]
        last = (placed_at, held)
        deltas.append((placed_at - position, correction))
    return deltas, None


def lock_feet(raw, contact, ground, shape, yaw=None, centre=None, hold_start=False):
    """A foot's (position, rotation) per frame from its blended `raw` ones: planted while `contact`
    (`plant_run`) until the blend has it RELEASE_DISTANCE away (with `hold_start`, a foot standing at
    the first frame stands until the blend lifts it: a start's), and between two contacts the
    correction faded from the one it leaves with to the one it lands with, lifted on an arc where
    the blend keeps it on the ground; the clip's ends carry none (they join the sources as they
    are). Where the root's `yaw` (per frame) turns while it's planted, its heading turns with it
    about the point it stands on; a released foot's swing across the turn is made in the turning
    frame (about `centre`, the point the root turns about), so it swings along the body and faces
    where the body does, lifted for the distance it moves on the ground"""
    count = len(raw)
    runs = []
    for t in range(count):
        if contact[t]:
            if runs and t - runs[-1][1] <= MERGE_SWING + 1:
                runs[-1][1] = t
            else:
                runs.append([t, t])
    zero = (Vector(), Quaternion())
    deltas = [None] * count
    released = set()
    for a, b in runs:
        planted, release = plant_run(raw, a, b, ground, shape, yaw, hold=hold_start and a == 0)
        deltas[a : a + len(planted)] = planted
        if release is not None:
            released.add(release)
    explicit = {}
    t = 0
    while t < count:
        if deltas[t] is not None:
            t += 1
            continue
        a = t
        while t < count and deltas[t] is None:
            t += 1
        before = deltas[a - 1] if a > 0 else zero
        after = deltas[t] if t < count else zero
        if a in released and t < count:
            # Its own swing, from where it was locked to where it lands
            leave = (raw[a - 1][0] + before[0], before[1] @ raw[a - 1][1])
            land = (raw[t][0] + after[0], after[1] @ raw[t][1])
            turning = yaw and any(yaw[i] != yaw[a - 1] for i in range(a, t + 1))
            length = (land[0] - leave[0]).xy.length
            if turning:
                # Both ends in the turning frame: unturned by the root's yaw about the centre
                undo_leave, undo_land = yaw_rotation(-yaw[a - 1]), yaw_rotation(-yaw[t])
                leave = (undo_leave @ (leave[0] - centre), undo_leave @ leave[1])
                land = (undo_land @ (land[0] - centre), undo_land @ land[1])
            arc = min(max(length * ARC_PER_METRE, ARC_LEAST), ARC_MOST)
            for i in range(a, t):
                s = (i - a + 1) / (t - a + 1)
                position = leave[0].lerp(land[0], smootherstep(s))
                rotation = leave[1].slerp(land[1], smootherstep(s))
                if turning:
                    position, rotation = centre + yaw_rotation(yaw[i]) @ position, yaw_rotation(yaw[i]) @ rotation
                position.z += arc * math.sin(math.pi * s)
                explicit[i] = (position, rotation)
            continue
        for i in range(a, t):
            k = smootherstep((i - a + 1) / (t - a + 1))
            deltas[i] = (before[0].lerp(after[0], k), before[1].slerp(after[1], k))
    return [explicit[i] if i in explicit else (p + d[0], d[1] @ r) for i, ((p, r), d) in enumerate(zip(raw, deltas))]


def foot_down(frames, side, shape, ball_only=False):
    """Per frame of a clip (Frames) starting from a stand, whether `side`'s foot stands: its ankle or
    its ball (or its ball, `ball_only`) as low as at the first frame and still (the last frame low: a
    clip may end as a foot lands). The lowest won't do: the ball dips lower rolling off the toe"""
    points = [(frame.feet[side][0], ball_point(frame.feet[side], shape.ball)) for frame in frames]
    lows = [points[0][i].z for i in (0, 1)]
    last = len(points) - 1

    def stands(t, i):
        moves = [(points[t][i] - points[n][i]).length for n in (t - 1, t + 1) if 0 <= n <= last]
        return points[t][i].z <= lows[i] + CONTACT_HEIGHT and (t == last or min(moves) < STILL)

    return [any(stands(t, i) for i in ((1,) if ball_only else (0, 1))) for t in range(len(points))]


def swing_window(frames, side, after, shape):
    """(the last frame `side`'s foot stands before its first swing from frame `after` on, the first it
    stands again)"""
    down = foot_down(frames, side, shape)
    lift = next((t for t in range(after, len(frames)) if not down[t]), None)
    land = next((t for t in range(lift or len(frames), len(frames)) if down[t]), None)
    if lift is None or land is None:
        raise SystemExit(f"No swing of the {side} foot from frame {after}")
    return lift - 1, land


def turn_about(frames, centre, angle, first=None, last=None):
    """`frames` turned by `angle` (radians, + to the left) about `centre` (a point on the ground),
    eased from frame `first` to `last` (not before, wholly after), or all of them wholly"""
    turned = []
    for t, frame in enumerate(frames):
        k = 1.0 if first is None else smootherstep((t - first) / (last - first))
        turn = Matrix.Translation(centre) @ Matrix.Rotation(angle * k, 4, "Z") @ Matrix.Translation(-centre)
        turned.append(Frame(frame.values, turn @ frame.root, {side: placed(turn, frame.feet[side]) for side in SIDES}))
    return turned


def pivot_turn(name, frames, side, first, last, angle, shape):
    """`frames` turned by `angle` (radians, + to the left), eased from frame `first` to `last` (not
    before, wholly after), each frame's step about `side`'s ball where it is then: the foot has to
    stand (`foot_down`) through them, and swivels there, sliding no more than it did"""
    down = foot_down(frames, side, shape)
    if not all(down[first : last + 1]):
        raise SystemExit(f"{name}: the {side} foot doesn't stand through its turn, frames {first}-{last}")
    turn, done, turned = Matrix(), 0.0, []
    for t, frame in enumerate(frames):
        now = angle * smootherstep((t - first) / (last - first))
        if now != done:
            pivot = turn @ ball_point(frame.feet[side], shape.ball)
            turn = Matrix.Translation(pivot) @ Matrix.Rotation(now - done, 4, "Z") @ Matrix.Translation(-pivot) @ turn
            done = now
        turned.append(Frame(frame.values, turn @ frame.root, {s: placed(turn, frame.feet[s]) for s in SIDES}))
    return turned


def rotation_mode(source, bone, frame):
    """The rotation mode `source` keys `bone` in at `frame`"""
    return ROTATION_MODES[round(source.value((f'pose.bones["{bone}"].rotation_mode', 0), frame))]


def source_rotation(source, bone, frame):
    """`bone`'s rotation in `source` at `frame`, from the channels its rotation mode uses"""
    path = f'pose.bones["{bone}"].'
    mode = rotation_mode(source, bone, frame)
    if mode == "QUATERNION":
        return Quaternion([source.value((path + "rotation_quaternion", i), frame) for i in range(4)]).normalized()
    if mode == "AXIS_ANGLE":
        raise SystemExit(f"{source.name}: {bone} is keyed in axis-angle, which the blends don't read")
    return Euler([source.value((path + "rotation_euler", i), frame) for i in range(3)], mode).to_quaternion()


def placed(matrix, place):
    """A (position, rotation) moved by `matrix`"""
    return split(matrix @ compose(*place))


def as_frames(count, body, root, feet):
    """`count` Frames from a body (channels), a root position and a Feet, each a function of the
    frame"""
    return [Frame(body(t), Matrix.Translation(root(t)), {side: feet.at(side, t) for side in SIDES}) for t in range(count)]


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

    def __init__(self, armature, actions, progress, bones=()):
        """`bones`: the bones whose armature-space matrices each source samples too (`Source.bone_at`)"""
        self.armature, self.progress = armature, progress
        self.scene = bpy.context.scene
        self.bones = armature.pose.bones
        rest = armature.data.bones[ROOT].matrix_local
        if any(abs(rest[i][j] - (i == j)) > 1e-6 for i in range(4) for j in range(4)):
            raise SystemExit("The rig's root isn't at the origin with no rotation: its basis isn't armature space")
        # Each foot's ball in its foot_ik's space and how far below the ankle it sits (at rest):
        # where a planted foot stands and swivels
        rest = armature.data.bones
        self.shapes = {}
        for side in SIDES:
            ik, ball = rest[foot_name(side)], rest[f"ball_{side.lower()}"]
            self.shapes[side] = FootShape(ik.matrix_local.inverted() @ ball.head_local, ball.head_local.z - ik.head_local.z)
        self.sources = {}
        for name, action in actions.items():
            self.sources[name] = Source(armature, action, loop=name.endswith("_Loop"), bones=bones)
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

    def _set_all(self, values):
        """`values` set, the rotation modes first: setting a bone's mode converts the rotation it has
        into it, which would overwrite the rotation channels set before"""
        for key in sorted(values, key=lambda key: not key[0].endswith(".rotation_mode")):
            self._set(key, values[key])

    def pose(self, values):
        """The rig posed with `values` (channels; the others as they were) and evaluated"""
        self._set_all(values)
        bpy.context.view_layer.update()

    def local(self, name, matrix):
        """The basis (local) matrix that puts bone `name` at `matrix` (armature space) as the rig is
        posed now (`pose`)"""
        return self.armature.convert_space(pose_bone=self.bones[name], matrix=matrix, from_space="POSE", to_space="LOCAL")

    def _get(self, key):
        path, index = key
        bone, prop, custom = CHANNEL.match(path).groups()
        bone = self.bones[bone]
        if prop == "rotation_mode":
            return float(ROTATION_MODE_VALUES[bone.rotation_mode])
        return getattr(bone, prop)[index] if prop else float(bone[custom])

    def blend(self, a, frame_a, b, frame_b, weight):
        """Every channel of either source: `a` at `frame_a` and `b` at `frame_b`, mixed by `weight`
        (0 is `a`); Euler angles by the short way round, quaternions renormalized. A bone the two
        key in different rotation modes (its channels mean nothing across them) is blended as
        rotations, written into both its rotation channels, its mode the nearer source's"""
        keys = set(a.channels) | set(b.channels)
        values, modes = {}, set()
        for key in keys:
            va = a.value(key, frame_a) if key in a.channels else b.value(key, frame_b)
            vb = b.value(key, frame_b) if key in b.channels else va
            if key[0].endswith(".rotation_mode"):
                if round(va) != round(vb):
                    modes.add(CHANNEL.match(key[0]).group(1))
                values[key] = va if weight < 0.5 else vb
                continue
            if key[0].endswith(".rotation_euler"):
                vb = va + (vb - va + math.pi) % (2 * math.pi) - math.pi
            values[key] = va + (vb - va) * weight
        for path in {k[0] for k in keys if k[0].endswith(".rotation_quaternion")}:
            q = Quaternion([values[(path, i)] for i in range(4)]).normalized()
            for i in range(4):
                values[(path, i)] = q[i]
        for bone in modes:
            qa, qb = source_rotation(a, bone, frame_a), source_rotation(b, bone, frame_b)
            if qa.dot(qb) < 0:
                qb.negate()
            q = qa.slerp(qb, weight).normalized()
            path = f'pose.bones["{bone}"].'
            values.update({(path + "rotation_quaternion", i): q[i] for i in range(4)})
            # The Euler channels in the order the frame's mode says, or the other source's
            chosen = ROTATION_MODES[round(values[(path + "rotation_mode", 0)])]
            other = rotation_mode(b if weight < 0.5 else a, bone, frame_b if weight < 0.5 else frame_a)
            euler = chosen if chosen != "QUATERNION" else other
            near = Euler([values.get((path + "rotation_euler", i), 0.0) for i in range(3)], euler)
            values.update({(path + "rotation_euler", i): c for i, c in enumerate(q.to_euler(euler, near))})
        return values

    def blend_many(self, parts):
        """Every channel of the (source, frame, weight) `parts`, weighted (a channel only some
        sources key, among those): Euler angles by the short way round from the first, quaternions
        on one hemisphere and renormalized, `rotation_mode` from the heaviest (the others with any
        weight have to agree)"""
        parts = [part for part in parts if part[2] > 1e-9]
        keys = set().union(*(source.channels for source, _, _ in parts))
        values, quaternions = {}, set()
        for key in keys:
            path = key[0]
            if path.endswith(".rotation_quaternion"):
                quaternions.add(path)
                continue
            have = [(source.value(key, frame), w) for source, frame, w in parts if key in source.channels]
            if path.endswith(".rotation_mode"):
                if len({round(v) for v, w in have if w > 0.01}) > 1:
                    raise SystemExit(f"{path}: the sources blended differ")
                values[key] = max(have, key=lambda h: h[1])[0]
                continue
            first = have[0][0]
            total = 0.0
            for v, w in have:
                if path.endswith(".rotation_euler"):
                    v = first + (v - first + math.pi) % (2 * math.pi) - math.pi
                total += v * w
            values[key] = total / sum(w for _, w in have)
        for path in quaternions:
            q = weighted_rotation(
                [
                    (Quaternion([source.value((path, i), frame) for i in range(4)]), w)
                    for source, frame, w in parts
                    if (path, 0) in source.channels
                ]
            )
            for i in range(4):
                values[(path, i)] = q[i]
        return values

    def cycle_blend(self, name, tracks, weights, u0, end_u, turn=None, hold_start=False):
        """Frames of a phase-synced blend of `tracks` (Track by key) from phase `u0` to `end_u`, the
        root starting at the origin:

        - `weights(t, u, fit)` gives each track's weight at frame t and phase u (summing to 1),
          final at `end_u`; `fit` (a positive number, 1 the plain curves) changes how fast they get
          there (a curve's exponent, a blend's length), and is fitted so the clip's last frame
          lands on `end_u` exactly (`fit_shape`), each cycle playing at its own speed there.
        - The phase steps by each cycle's weight over its period (an idle's weight holds it), the
          root by each cycle's root travel over that step times its weight; so a cycle blended with
          an idle moves its feet and the root alike.
        - The body: the tracks' channels blended (`blend_many`). The feet: their root-relative
          matrices blended, a foot planted while the planted sources' weights reach PLANTED_WEIGHT,
          then locked (`lock_feet`).
        - `turn` (a Turn) yaws the root about its foot's ball, which has to be planted through it,
          and that foot swivels there.
        - `hold_start`: a foot standing at the first frame isn't released (`lock_feet`): a start
          from the idle, whose stance is wider than the cycles' (the blend carries the foot sideways
          off its lock)."""
        count, shape = fit_shape(name, tracks, weights, u0, end_u)
        return self._blend_frames(name, tracks, lambda t, u: weights(t, u, shape), u0, count, turn, hold_start)

    def _blend_frames(self, name, tracks, weights, u0, count, turn, hold_start):
        u, root = u0, Matrix()
        bodies, roots, yaws = [], [], []
        # The point the root turns about (the planted ball where the turn starts)
        centre = None
        raw = {side: [] for side in SIDES}
        contact = {side: [] for side in SIDES}
        ground = {side: [] for side in SIDES}
        for t in range(count):
            w = weights(t, u)
            parts = [(track.source, track_frame(track, u), w.get(key, 0.0)) for key, track in tracks.items()]
            parts = [part for part in parts if part[2] > 1e-9]
            bodies.append(self.blend_many(parts))
            roots.append(root.copy())
            yaws.append(turn_yaw(turn, u))
            for side in SIDES:
                feet = [(split(local_foot(source, side, frame)), wt) for source, frame, wt in parts]
                position = sum((p * wt for (p, _), wt in feet), Vector())
                rotation = weighted_rotation([(q, wt) for (_, q), wt in feet])
                raw[side].append(split(root @ compose(position, rotation)))
                contact[side].append(sum(wt for source, frame, wt in parts if source.planted(side, frame)) >= PLANTED_WEIGHT)
                ground[side].append(sum(wt * source.ground[side] for source, _, wt in parts))
            du = phase_step(tracks, w)
            travel, yaw = Vector(), 0.0
            for key, track in tracks.items():
                wt = w.get(key, 0.0)
                if wt > 1e-9 and track.period is not None:
                    moved = track.source.root_at(track_frame(track, u)).inverted() @ track.source.root_at(track_frame(track, u + du))
                    travel += moved.translation * wt
                    yaw += moved.to_euler().z * wt
            root = root @ Matrix.Translation(travel) @ Matrix.Rotation(yaw, 4, "Z")
            spin = turn_yaw(turn, u + du) - yaws[-1]
            if spin:
                if not contact[turn.side][-1]:
                    raise SystemExit(f"{name}: the {turn.side} foot isn't planted at frame {t} of its turn")
                pivot = ball_point(raw[turn.side][-1], self.shapes[turn.side].ball)
                if centre is None:
                    centre = pivot.copy()
                root = Matrix.Translation(pivot) @ Matrix.Rotation(spin, 4, "Z") @ Matrix.Translation(-pivot) @ root
            u += du
        feet = {
            side: lock_feet(raw[side], contact[side], ground[side], self.shapes[side], yaws, centre, hold_start)
            for side in SIDES
        }
        return [Frame(bodies[t], roots[t], {side: feet[side][t] for side in SIDES}) for t in range(len(bodies))]

    def bake(self, name, frames):
        """A new action `name` keying `frames` (Frame, from frame 0): each one's channels, the root's
        matrix and the feet placed"""
        bones = self.bones
        self.clear_pose()
        keyed = {}
        previous = {}
        for t, frame in enumerate(frames):
            values = frame.values
            self._set_all(values)
            location, rotation, _ = frame.root.decompose()
            bones[ROOT].location = location
            bones[ROOT].rotation_euler = rotation.to_euler("XYZ", previous.get(ROOT, Euler()))
            previous[ROOT] = bones[ROOT].rotation_euler.copy()
            bpy.context.view_layer.update()
            for side in SIDES:
                bone = bones[foot_name(side)]
                target = compose(*frame.feet[side])
                basis = self.armature.convert_space(pose_bone=bone, matrix=target, from_space="POSE", to_space="LOCAL")
                location, rotation, _ = basis.decompose()
                bone.location = location
                bone.rotation_euler = rotation.to_euler(bone.rotation_mode, previous.get(side, bone.rotation_euler))
                previous[side] = bone.rotation_euler.copy()
            bpy.context.view_layer.update()
            for side in SIDES:
                placed = bones[foot_name(side)].matrix
                wanted = compose(*frame.feet[side])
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
