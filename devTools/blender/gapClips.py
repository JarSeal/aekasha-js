"""The humanoid library's gap clips (p381 Phase 5): the movement clips Quaternius' packs lack, made
by script from the library's own clips on UAL1.blend's control rig, test quality, in the table's
order. A module beside buildUalHumanoid.py, which loads it (`load_sibling`) for its `gapClips`
output; how a clip is sampled, blended, placed and keyed is `clipSynthesis.py`'s.

- **Starts** from the idle into a cycle (`start`): the lead foot steps first, the cycle's swing of
  it corrected to leave from the idle's stance; the other foot stays until its own swing; the root
  eases from rest into the cycle's speed.
- **Stops** from a cycle into the idle (`stop`), from the frame a foot lands: the other foot's swing
  lands where the idle stands it beside the planted one; the root eases to rest where that stance
  puts it; the planted foot rolls flat from its heel strike as the cycle has it, then turns to the
  idle's stance last.
- **Gaits with a flight** (the jog: `jog_clips`) are phase-synced blends through the walk
  (`Rig.cycle_blend`): a start into the jog, and stops that run into a walk stop (`into_stop`).
- **Pivots** (`pivot_clips`): the jog slowed into a walk over a cycle, the root turned 180° about
  the planted foot's ball through its stance (the foot swivelling on it), the other foot landing
  in the new direction, and the walk sped up into the jog again over a cycle.
- **Starts at an angle** (`turn_start_clips`): a forward start turned about the standing foot's ball
  over the other foot's swing (`pivot_turn`); the foot on the turn's side steps first, so a left
  turn starts with a turning step of the left foot round the right foot's ball (`turn_step`).
- **Crouch turns** (`crouch_turn_clips`): the library's standing turns crouched, their root's yaw
  and timing as they are; the body the crouch idle's first frame with the turn's motion layered on
  (`layered`), the feet the turn's carried onto the crouch's stance (`carried`).
"""

import itertools
import math

from mathutils import Matrix, Quaternion, Vector

from clipCheck import check
from clipSynthesis import (
    CHANNEL,
    REPLANT_FRAMES,
    SIDES,
    Feet,
    Frame,
    Rig,
    Track,
    Turn,
    as_frames,
    ball_point,
    ease_root,
    foot_down,
    foot_heading,
    pivot_turn,
    placed,
    smootherstep,
    split,
    swing_lift,
    swing_window,
    track_frame,
    turn_about,
    wrap_angle,
    yaw_rotation,
)

# The library's clips the gap clips are made from
SOURCES = ("Idle_Loop", "Walk_Fwd_Loop", "Jog_Fwd_Loop", "Crouch_Idle_Loop", "Turn90_L", "Turn90_R", "Turn180_L", "Turn180_R")
# The crouch turns and the standing turns they're made from
CROUCH_TURNS = {f"Crouch_{turn}": turn for turn in ("Turn90_L", "Turn90_R", "Turn180_L", "Turn180_R")}
# The foot roll controls (under foot_ik): a crouch turn keeps the crouch's, its back foot on its toes
FOOT_ROLL = tuple(f"{bone}.{side}" for bone in ("foot_heel_ik", "foot_spin_ik", "toe_ik") for side in ("L", "R"))
# The frames a stop holds its final stance
STOP_HOLD = 4
# A foot is flat once its ball is this close to its lowest after a heel strike
FLAT_BALL = 0.002
# The jog clips: Jog_Fwd_Loop's frame where its left foot lands (u = 0; the walk's is its frame 0),
# the frames the jog start takes off the idle in, and the walk's cycle in it (its first steps as quick
# as the jog's)
JOG_OFFSET = 2
JOG_START_BLEND = 8
JOG_START_WALK_PERIOD = 28
# The phase the jog start's jog weight starts rising at (the first step is the walk's), and where
# the stops hand over to the walk stop (the right foot landing a cycle and a half in)
JOG_START_RUN = 0.25
JOG_STOP_END = 1.5
# The jog pivots: the walk's cycle in them (slower than the jog's, so the turn has time), the cycles
# the jog slows into it over before the plant and speeds up out of it over after the other foot
# lands, and the turn's phases within the plant's stance (the walk's, half a cycle)
PIVOT_WALK_PERIOD = 36
PIVOT_SLOW = 1.0
PIVOT_RUN = 1.0
PIVOT_TURN = (0.05, 0.45)
# The starts at an angle: the share of a 180° the first stance turns (the next the rest); the turning
# step a left turn starts with (the idle has the left foot ahead, so its first step can't be a walk
# step), its frames and lift; and the jog starts' base, slower than `Jog_Start_Fwd` so the turn has
# time: the walk's cycle in it and the phase the jog takes over from (after the turns)
TURN_START_SPLIT = 0.5
TURN_STEP_FRAMES = 20
TURN_STEP_LIFT = 0.08
TURN_START_WALK_PERIOD = 32
TURN_START_RUN = {90: 0.5, 180: 1.0}


def start(rig, name, idle, cycle, lead, lift_at):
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
    offset = Matrix.Translation((0, rig.idle_place(idle, other)[0].y - stand.y, 0))
    join = lift_at + lead_land - lead_lift
    joined = (offset @ cycle.root_at(lead_land)).translation
    ease = ease_root(Vector(), Vector(), joined, cycle.root_velocity(lead_land), join, name)

    def root(t):
        return ease(t) if t < join else (offset @ cycle.root_at(phase(t))).translation

    body_frames = lift_at + (lead_land - lead_lift) // 2

    def body(t):
        return rig.blend(idle, idle.start, cycle, phase(t), smootherstep(t / body_frames))

    feet = Feet()
    for side, lift, land in ((lead, lead_lift, lead_land), (other, other_lift, other_land)):
        leave, arrive = lift_at + lift - lead_lift, lift_at + land - lead_lift
        place = rig.idle_place(idle, side)
        feet.hold(side, 0, leave, place)
        source_at_leave = split(offset @ cycle.foot_at(side, lift))
        height = swing_lift(cycle, side, lift, land, place, split(offset @ cycle.foot_at(side, land)))
        feet.follow(side, leave, arrive, cycle, phase, offset, fix_from=(place, source_at_leave), lift=height)
        feet.follow(side, arrive, frames - 1, cycle, phase, offset)
    return as_frames(frames, body, root, feet), {"joins": [(idle.name, idle.start), (cycle.name, lead_lift % cycle.length)]}

def stop(rig, name, cycle, idle, planted):
    """From `cycle` at the frame `planted` lands into the idle's first frame: the other foot's
    swing from the cycle lands where the idle stands it beside the planted one; the root eases to
    rest where that stance puts it; the planted foot turns to the idle's stance last"""
    other = SIDES[1 - SIDES.index(planted)]
    land_frames = [land for _, land in cycle.swings(planted)]
    start = min(land_frames)
    other_lift, other_land = cycle.swing_after(other, start - 1)
    offset = cycle.root_at(start).inverted()
    plant = split(offset @ cycle.foot_at(planted, start))
    idle_plant = rig.idle_place(idle, planted)[0]
    end_root = Vector((plant[0].x - idle_plant.x, plant[0].y - idle_plant.y, 0))
    velocity = (offset.to_3x3() @ cycle.root_velocity(start))
    distance = end_root.length
    root_frames = max(math.floor(2 * distance / velocity.length), 1)
    ease = ease_root(Vector(), velocity, end_root, Vector(), root_frames, name)
    leave, arrive = other_lift - start, other_land - start
    body_frames = max(arrive, root_frames) + 6
    end_matrix = Matrix.Translation(end_root)
    final = {side: rig.idle_place(idle, side, end_matrix) for side in SIDES}
    replant_end = arrive + REPLANT_FRAMES
    frames = max(body_frames, replant_end) + STOP_HOLD + 1

    def phase(t):
        return start + min(t, arrive)

    def body(t):
        return rig.blend(idle, idle.start, cycle, phase(t), 1 - smootherstep(t / body_frames))

    feet = Feet()
    feet.follow(other, 0, max(leave, 0), cycle, phase, offset)
    source_at_land = split(offset @ cycle.foot_at(other, other_land))
    height = swing_lift(cycle, other, other_lift, other_land, split(offset @ cycle.foot_at(other, other_lift)), final[other])
    feet.follow(other, max(leave, 0), arrive, cycle, phase, offset, fix_to=(final[other], source_at_land), lift=height)
    feet.hold(other, arrive, frames - 1, final[other])
    # The planted foot lands on its heel: it rolls flat as the cycle has it, then stays flat
    flat = flat_after(rig, cycle, planted, start, start + arrive) - start
    plant_flat = split(offset @ cycle.foot_at(planted, start + flat))
    feet.follow(planted, 0, flat, cycle, phase, offset)
    feet.hold(planted, flat, arrive, plant_flat)
    feet.replant(planted, arrive, replant_end, plant_flat, final[planted])
    feet.hold(planted, replant_end, frames - 1, final[planted])
    info = {"joins": [(cycle.name, start % cycle.length), (idle.name, idle.start)], "swing": (other, arrive)}
    return as_frames(frames, body, ease, feet), info


def flat_after(rig, cycle, side, land, last):
    """The first frame from `land` (a heel strike) to `last` the cycle has the foot flat: its ball
    within FLAT_BALL of its lowest over them"""
    ball = rig.shapes[side].ball
    heights = [ball_point(split(cycle.foot_at(side, f)), ball).z for f in range(land, last + 1)]
    low = min(heights)
    return land + next(i for i, z in enumerate(heights) if z <= low + FLAT_BALL)


def into_stop(blend, stop, info):
    """`blend`'s frames running into a stop's (`stop`, from the frame its planted foot lands,
    which is the blend's last): the stop moved to where the blend ends, and the other foot's
    difference there (the blend's locking) faded out over its swing"""
    last = blend[-1]
    base = last.root
    other, arrive = info["swing"]
    planted = SIDES[1 - SIDES.index(other)]
    if (placed(base, stop[0].feet[planted])[0] - last.feet[planted][0]).length > 0.002:
        raise SystemExit("The stop's planted foot isn't where the blend plants it")
    have = placed(base, stop[0].feet[other])
    want = last.feet[other]
    move, turn = want[0] - have[0], want[1] @ have[1].inverted()
    frames = blend[:-1]
    for t, frame in enumerate(stop):
        feet = {side: placed(base, frame.feet[side]) for side in SIDES}
        k = 1 - smootherstep(t / max(arrive, 1))
        position, rotation = feet[other]
        feet[other] = (position + move * k, Quaternion().slerp(turn, k) @ rotation)
        frames.append(Frame(frame.values, base @ frame.root, feet))
    return frames


def jog_start(rig, name, idle, walk, jog, walk_period, run_from, end):
    """A phase-synced blend (`Rig.cycle_blend`) from the idle's first frame into the jog, ending at
    phase `end`: the idle blends out (the fit: its length, JOG_START_BLEND frames at 1) into the
    walk played at `walk_period` frames a cycle, the right foot first, and the jog's weight rises from
    phase `run_from` to 1 at the end; the left foot stands where the idle has it until the walk lifts
    it (`hold_start`)"""
    tracks = {
        "idle": Track(idle, idle.start, None),
        "walk": Track(walk, walk.start, walk_period),
        "jog": Track(jog, jog.start + JOG_OFFSET, jog.length),
    }

    def weights(t, u, fit):
        still = 1 - smootherstep(t / (JOG_START_BLEND * fit))
        run = (1 - still) * smootherstep(max((u - run_from) / (end - run_from), 0.0))
        return {"idle": still, "walk": max(1 - still - run, 0.0), "jog": run}

    return rig.cycle_blend(name, tracks, weights, 0.0, end, hold_start=True)


def jog_clips(rig, idle, walk, jog):
    """Row 2: the jog start and stops. The jog has a flight (a foot down 4 of every 14 frames, 5.36
    m/s), so they're phase-synced blends (`Rig.cycle_blend`) through the walk, left feet landing
    together: the start takes off the idle into a quick walk step, the right foot first, and blends
    into the jog over the second step, ending on the jog's frame 0; a stop blends the jog into the
    walk over a cycle or more and runs into the walk stop on the right foot (`Walk_Stop_R`, the
    smoother of the two). Each weight curve runs to the clip's end phase, its shape fitted so the
    last frame lands there (`fit_shape`)"""
    jog_track = Track(jog, jog.start + JOG_OFFSET, jog.length)
    jog_end = (jog.length - JOG_OFFSET) / jog.length
    start = jog_start(rig, "Jog_Start_Fwd", idle, walk, jog, JOG_START_WALK_PERIOD, JOG_START_RUN, jog_end)
    made = {"Jog_Start_Fwd": (start, {"joins": [(idle.name, idle.start), (jog.name, 0)]})}

    stop_tracks = {"jog": jog_track, "walk": Track(walk, walk.start, walk.length)}
    walk_stop, info = stop(rig, "Walk_Stop_R", walk, idle, planted="R")
    # The walk's right foot lands at u 0.5: the stops hand over at u 1.5. The fit: the curve's
    # exponent
    for name, u0 in (("Jog_Stop_L", 0.0), ("Jog_Stop_R", 0.5)):

        def weights(t, u, shape, u0=u0):
            k = smootherstep(max((u - u0) / (JOG_STOP_END - u0), 0.0) ** shape)
            return {"jog": 1 - k, "walk": k}

        blend = rig.cycle_blend(name, stop_tracks, weights, u0, JOG_STOP_END)
        first = round(track_frame(jog_track, u0)) % jog.length
        made[name] = (into_stop(blend, walk_stop, info), {"joins": [(jog.name, first), (idle.name, idle.start)]})
    return made


def pivot_clips(rig, walk, jog):
    """Row 3: the jog pivots, a 180° turn over either shoulder (`Jog_Pivot_L` turns left on the
    right foot, `_R` right on the left). A phase-synced blend (`Rig.cycle_blend`) from the jog's
    landing a cycle before the plant: the jog slows into the walk (PIVOT_SLOW), the plant foot lands
    and the root turns about its ball (`Turn`) while it stands, the other foot lands facing back, and
    the walk speeds up into the jog (PIVOT_RUN), ending on the jog's landing of that foot. The fit:
    the speed-up curve's exponent (on both curves they'd cancel: a later slow-down shortens the clip,
    a later speed-up lengthens it)"""
    jog_track = Track(jog, jog.start + JOG_OFFSET, jog.length)
    tracks = {"jog": jog_track, "walk": Track(walk, walk.start, PIVOT_WALK_PERIOD)}
    made = {}
    # The walk's right foot lands at u 0.5, the left at 1
    for name, plant_side, plant, angle in (("Jog_Pivot_L", "R", 1.5, math.pi), ("Jog_Pivot_R", "L", 1.0, -math.pi)):
        u0, land = plant - PIVOT_SLOW, plant + 0.5
        end = land + PIVOT_RUN

        def weights(t, u, shape, u0=u0, plant=plant, land=land, end=end):
            slow = smootherstep((u - u0) / (plant - u0))
            run = smootherstep(max((u - land) / (end - land), 0.0) ** shape)
            walk_weight = slow * (1 - run)
            return {"jog": 1 - walk_weight, "walk": walk_weight}

        turn = Turn(plant_side, plant + PIVOT_TURN[0], plant + PIVOT_TURN[1], angle)
        frames = rig.cycle_blend(name, tracks, weights, u0, end, turn)
        first = round(track_frame(jog_track, u0)) % jog.length
        last = round(track_frame(jog_track, end)) % jog.length
        made[name] = (frames, {"joins": [(jog.name, first), (jog.name, last)]})
    return made


def turn_step(rig, idle, side, frames, angle):
    """A step in place from the idle's first frame, the body as it is there: `side`'s foot lifted
    (TURN_STEP_LIFT) and carried round the other foot's ball by `angle` over `frames` frames, both
    eased, landing where the idle stands it turned. Returns the frames and that ball"""
    other = SIDES[1 - SIDES.index(side)]
    values = rig.blend_many([(idle, idle.start, 1.0)])
    place = {s: rig.idle_place(idle, s) for s in SIDES}
    centre = ball_point(place[other], rig.shapes[other].ball)
    turned = turn_about([Frame(values, Matrix(), place)] * (frames + 1), centre, angle, 1, frames)
    for t in range(2, frames):
        position, rotation = turned[t].feet[side]
        lift = Vector((0, 0, TURN_STEP_LIFT * math.sin(math.pi * (t - 1) / (frames - 1))))
        turned[t] = Frame(values, turned[t].root, {**turned[t].feet, side: (position + lift, rotation)})
    return turned, centre


def turn_start_clips(rig, idle, walk, jog, walk_start, outside=False):
    """Row 4: the starts at an angle to the facing (`Walk_Start_90_L` … `Jog_Start_180_R`), each a
    forward start turned (`pivot_turn`), the right foot first as the forward starts are (the idle's
    back foot): `Walk_Start_Fwd` and, for the jog, `jog_start` slower (TURN_START_WALK_PERIOD) with
    the jog taking over after the turns. A right turn turns about the left foot's ball over the right
    foot's first swing (a 180°: TURN_START_SPLIT of it, the rest about the right foot's ball over the
    left foot's swing). A left turn starts with the left foot, the turn's side: a turning step
    (`turn_step`, a 180°'s first share), then the forward start turned on, a 180°'s rest about the
    left foot's ball over the right foot's swing. `outside` starts a left turn as a right one (the
    right foot first, across: the library's `Turn90_L` steps so), to compare. `walk_start` is
    `Walk_Start_Fwd`'s (frames, info)"""
    jog_end = (jog.length - JOG_OFFSET) / jog.length
    jog_last = round(JOG_OFFSET + (1 + jog_end) * jog.length) % jog.length
    bases = {("Walk", degrees): walk_start for degrees in (90, 180)}
    for degrees in (90, 180):
        frames = jog_start(rig, f"Jog_Start_{degrees}", idle, walk, jog, TURN_START_WALK_PERIOD, TURN_START_RUN[degrees], 1 + jog_end)
        bases[("Jog", degrees)] = (frames, {"joins": [(idle.name, idle.start), (jog.name, jog_last)]})
    shapes = rig.shapes
    made = {}
    for gait, degrees, side in itertools.product(("Walk", "Jog"), (90, 180), SIDES):
        name = f"{gait}_Start_{degrees}_{side}"
        angle = math.radians(degrees) * (1 if side == "L" else -1)
        first = angle if degrees == 90 else angle * TURN_START_SPLIT
        if side == "R" or outside:
            base, info = bases[(gait, degrees)]
            r_lift, r_land = swing_window(base, "R", 0, shapes["R"])
            frames = pivot_turn(name, base, "L", r_lift, r_land, first, shapes["L"])
            if degrees == 180:
                # The right foot lands on its heel: its turn starts once its ball is down
                l_lift, l_land = swing_window(base, "L", r_land, shapes["L"])
                down = foot_down(base, "R", shapes["R"], ball_only=True)
                start = next(t for t in range(l_lift, l_land) if down[t])
                frames = pivot_turn(name, frames, "R", start, l_land, angle - first, shapes["R"])
        else:
            base, info = bases[(gait, 90)]
            step, centre = turn_step(rig, idle, "L", TURN_STEP_FRAMES, first)
            frames = turn_about(base, centre, first)
            if degrees == 180:
                r_lift, r_land = swing_window(base, "R", 0, shapes["R"])
                frames = pivot_turn(name, frames, "L", r_lift, r_land, angle - first, shapes["L"])
            frames = step[:-1] + frames
        made[name + ("_outside" if outside and side == "L" else "")] = (frames, info)
    return made


def layered(base, base_frame, source, frame, k, keep=()):
    """Every channel of `base` at `base_frame` with `source`'s motion at `frame` added: its difference
    from a reference running from its first frame to its last (by `k`, 0 to 1), so the layer adds
    nothing at either end. Locations, scales and Euler angles add (the angles the short way),
    quaternions compose in the bone's space; Rigify's switches and `rotation_mode` stay `base`'s, and
    a bone whose `rotation_mode` the two differ on (anywhere in `source`), or named in `keep`, takes
    none of it. A channel only `source` keys is its own"""
    first, last = source.start, source.end
    still = set(keep)
    for key in base.channels:
        if key[0].endswith(".rotation_mode") and key in source.channels:
            mode = round(base.value(key, base_frame))
            if any(round(v) != mode for v in source.channels[key]):
                still.add(CHANNEL.match(key[0]).group(1))
    values, quaternions = {}, set()
    for key in set(base.channels) | set(source.channels):
        path = key[0]
        if key not in base.channels:
            values[key] = source.value(key, frame)
            continue
        value = base.value(key, base_frame)
        if key not in source.channels or CHANNEL.match(path).group(1) in still:
            values[key] = value
        elif path.endswith(".rotation_quaternion"):
            quaternions.add(path)
        elif path.endswith((".location", ".scale")):
            a, b = source.value(key, first), source.value(key, last)
            values[key] = value + source.value(key, frame) - (a + (b - a) * k)
        elif path.endswith(".rotation_euler"):
            a, b = source.value(key, first), source.value(key, last)
            reference = a + wrap_angle(b - a) * k
            values[key] = value + wrap_angle(source.value(key, frame) - reference)
        else:
            values[key] = value
    for path in quaternions:

        def q(of, f):
            return Quaternion([of.value((path, i), f) for i in range(4)]).normalized()

        reference = q(source, first).slerp(q(source, last), k)
        turned = (q(base, base_frame) @ reference.inverted() @ q(source, frame)).normalized()
        for i in range(4):
            values[(path, i)] = turned[i]
    return values


def carried(source, side, onto, angle):
    """`source`'s foot `side` per frame (position, rotation) carried onto `onto` (a place at the
    source's first frame): moved as the source moves it, turned as it turns it on the ground (its
    pitch and roll `onto`'s: a crouch's back foot stays on its toes), its offset from where the source
    stands it first turned by the foot's heading at its touchdown, across a swing as far as the source
    foot has travelled of it, so a planted foot stays put (the source's swivels pivot it as they do
    the source's) and the offset turns while the foot is in the air; over its last swing a
    correction fades in that lands it at `onto` turned by `angle` (radians, + to the left) about the
    origin, where the clip's root ends"""
    p0, r0 = split(source.foot_at(side, source.start))
    offset = onto[0] - p0
    places = [split(source.foot_at(side, f)) for f in range(source.start, source.end + 1)]
    down = [source.planted(side, f) for f in range(source.start, source.end + 1)]
    lands = [0] + [t for t in range(1, len(down)) if down[t] and not down[t - 1]]
    if len(lands) < 2:
        raise SystemExit(f"{source.name}: the {side} foot never steps")
    lifts = [max(t for t in range(land) if down[t] and not down[t + 1]) for land in lands[1:]]
    # The offset's turn: each contact's heading at touchdown, from one to the next over a swing as the
    # source foot travels it (its distance on the ground from where it lifted, never back)
    held = [wrap_angle(foot_heading(places[land][1]) - foot_heading(r0)) for land in lands]
    turns, k = [], 0.0
    for t in range(len(places)):
        n = sum(1 for land in lands[1:] if land <= t)
        if n < len(lifts) and t > lifts[n]:
            a, b = places[lifts[n]][0].xy, places[lands[n + 1]][0].xy
            k = max(k, min((places[t][0].xy - a).length / max((b - a).length, 1e-6), 1.0))
            turns.append(held[n] + wrap_angle(held[n + 1] - held[n]) * k)
        else:
            turns.append(held[n])
            k = 0.0
    have = []
    for (position, rotation), spin in zip(places, turns):
        heading = yaw_rotation(wrap_angle(foot_heading(rotation) - foot_heading(r0)))
        have.append((position + yaw_rotation(spin) @ offset, (heading @ onto[1]).normalized()))
    turn = yaw_rotation(angle)
    move, spin = turn @ onto[0] - have[-1][0], turn @ onto[1] @ have[-1][1].inverted()
    lift, land = lifts[-1], lands[-1]
    feet = []
    for t, (position, rotation) in enumerate(have):
        k = smootherstep((t - lift) / (land - lift))
        feet.append((position + move * k, (Quaternion().slerp(spin, k) @ rotation).normalized()))
    return feet


def crouch_turn_clips(rig, crouch):
    """Row 5: the crouch turns in place (`Crouch_Turn90_L` … `Crouch_Turn180_R`), each the library's
    standing turn crouched, from and to the crouch idle's first frame: the turn's root (its yaw on
    `root`, the timing as it is), the body the crouch idle's first frame with the turn's motion
    layered on (`layered`: the head leading, the hips and the weight shifting, the knees following
    the feet), the feet the turn's carried onto the crouch's stance (`carried`)"""
    made = {}
    for name, turn_name in CROUCH_TURNS.items():
        turn = rig.sources[turn_name]
        angle = turn.root_at(turn.end).to_euler().z
        feet = {side: carried(turn, side, rig.idle_place(crouch, side), angle) for side in SIDES}
        count = turn.end - turn.start + 1
        frames = []
        for t in range(count):
            values = layered(crouch, crouch.start, turn, turn.start + t, smootherstep(t / (count - 1)), FOOT_ROLL)
            frames.append(Frame(values, turn.root_at(turn.start + t), {side: feet[side][t] for side in SIDES}))
        made[name] = (frames, {"joins": [(crouch.name, 0), (crouch.name, 0)]})
    return made


def build(armature, actions, progress):
    """The gap clips, in the table's order (p381 Phase 5): `actions` the library's SOURCES by name;
    returns the new actions and each one's check"""
    rig = Rig(armature, actions, progress)
    idle, walk = rig.sources["Idle_Loop"], rig.sources["Walk_Fwd_Loop"]
    jog = rig.sources["Jog_Fwd_Loop"]
    made = {
        "Walk_Start_Fwd": start(rig, "Walk_Start_Fwd", idle, walk, lead="R", lift_at=6),
        "Walk_Stop_L": stop(rig, "Walk_Stop_L", walk, idle, planted="L"),
        "Walk_Stop_R": stop(rig, "Walk_Stop_R", walk, idle, planted="R"),
    }
    made.update(jog_clips(rig, idle, walk, jog))
    made.update(pivot_clips(rig, walk, jog))
    made.update(turn_start_clips(rig, idle, walk, jog, made["Walk_Start_Fwd"]))
    made.update(crouch_turn_clips(rig, rig.sources["Crouch_Idle_Loop"]))
    clips, report = [], {}
    for name, (frames, info) in made.items():
        action = rig.bake(name, frames)
        report[action.name] = check(rig, action, info["joins"])
        progress(f"{action.name}: { {k: v for k, v in report[action.name].items() if not k.endswith('sMs')} }")
        clips.append(action)
    return clips, report
