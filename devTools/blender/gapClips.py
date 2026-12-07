"""The humanoid library's gap clips (p381 Phase 5): the movement clips Quaternius' packs lack, made
by script from the library's own clips on UAL1.blend's control rig, test quality, in the table's
order. A module beside buildUalHumanoid.py, which loads it (`load_sibling`) for its `gapClips`
output; how a clip is sampled, blended, placed and keyed is `clipSynthesis.py`'s.

- **Starts** from the idle into a cycle (`start`): the lead foot steps first, the cycle's swing of
  it corrected to leave from the idle's stance; the other foot stays until its own swing; the root
  eases from rest into the cycle's speed.
- **Stops** from a cycle into the idle (`stop`), from the frame a foot lands: the other foot's swing
  lands where the idle stands it beside the planted one; the root eases to rest where that stance
  puts it; the planted foot turns to the idle's stance last.
- **Gaits with a flight** (the jog: `jog_clips`) are phase-synced blends through the walk
  (`Rig.cycle_blend`): a start into the jog, and stops that run into a walk stop (`into_stop`).
"""

import math

from mathutils import Matrix, Quaternion, Vector

from clipSynthesis import (
    REPLANT_FRAMES,
    SIDES,
    Feet,
    Frame,
    Rig,
    Track,
    as_frames,
    ease_root,
    placed,
    smootherstep,
    split,
    swing_lift,
    track_frame,
)

# The library's clips the gap clips are made from
SOURCES = ("Idle_Loop", "Walk_Fwd_Loop", "Jog_Fwd_Loop")
# The frames a stop holds its final stance
STOP_HOLD = 4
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
    feet.hold(planted, 0, arrive, plant)
    feet.replant(planted, arrive, replant_end, plant, final[planted])
    feet.hold(planted, replant_end, frames - 1, final[planted])
    info = {"joins": [(cycle.name, start % cycle.length), (idle.name, idle.start)], "swing": (other, arrive)}
    return as_frames(frames, body, ease, feet), info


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


def jog_clips(rig, idle, walk, jog):
    """Row 2: the jog start and stops. The jog has a flight (a foot down 4 of every 14 frames, 5.36
    m/s), so they're phase-synced blends (`Rig.cycle_blend`) through the walk, left feet landing
    together: the start takes off the idle into a quick walk step, the right foot first, and blends
    into the jog over the second step, ending on the jog's frame 0; a stop blends the jog into the
    walk over a cycle or more and runs into the walk stop on the right foot (`Walk_Stop_R`, the
    smoother of the two). Each weight curve runs to the clip's end phase, its shape fitted so the
    last frame lands there (`fit_shape`)"""
    jog_track = Track(jog, jog.start + JOG_OFFSET, jog.length)
    start_tracks = {
        "idle": Track(idle, idle.start, None),
        "walk": Track(walk, walk.start, JOG_START_WALK_PERIOD),
        "jog": jog_track,
    }

    jog_end = (jog.length - JOG_OFFSET) / jog.length

    # The fit: how long the idle takes to blend out (the walk in it and the jog cycle alike)
    def start_weights(t, u, fit):
        still = 1 - smootherstep(t / (JOG_START_BLEND * fit))
        run = (1 - still) * smootherstep(max((u - JOG_START_RUN) / (jog_end - JOG_START_RUN), 0.0))
        return {"idle": still, "walk": max(1 - still - run, 0.0), "jog": run}

    start = rig.cycle_blend("Jog_Start_Fwd", start_tracks, start_weights, 0.0, jog_end)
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
    clips, report = [], {}
    for name, (frames, info) in made.items():
        action = rig.bake(name, frames)
        report[action.name] = rig.check(action, info["joins"])
        progress(f"{action.name}: { {k: v for k, v in report[action.name].items() if not k.endswith('sMs')} }")
        clips.append(action)
    return clips, report
