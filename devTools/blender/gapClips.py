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
- **A running take-off** (`running_take_off`): the jog into the standing jump's air pose, taking off
  from the jog's right foot stance, the root running on at the jog's speed.
- **A tumble loop** (`tumble_loop`, p385 L38): a log roll, the body along the rig's up (the capsule's
  axis) and inside the thinnest capsule a character fits, bracing: the arms guarding in front of the
  chest and the face, the knees bent, the chin tucked, with a squirm (the elbows pumping, the knees
  working); no root motion, since
  the tumbling body's turn is the physics' and the visual turns rigidly with it.
- **The tumble's start** (`tumble_start`): from the air pose into the log roll, the knees drawn up as
  it braces.
- **Getting up from the front** (`get_up_front`): from Death02's end (face down) the body props
  itself on its forearms into the crawl's prone pose, the hands sliding up the floor on IK targets,
  then the library's `Crawl_Exit` stands it up into the idle.
- **The pistol's draw and holster** (`pistol_draw`, p386 U9, upper-body clips): from the idle's
  first frame the right arm switches to IK and its hand reaches the holstered pistol's grip (where
  the rig JSON's sockets put it: `holsterR` on the hips, the hand at `weaponR`'s inverse from it),
  holds, pulls the pistol out along its barrel and raises it on a forward arc into
  `Pistol_Idle_Loop`'s first frame, the left hand coming up to support it. The holster is the same
  with its own timing, played backwards. Each clip's `grip` frame (`pistol_grips`) is where the
  hand takes or leaves the pistol, its clip set's notify. Retuning the UAL rigs' `weaponR` or
  `holsterR` means making the clips again.
- **A two-hand carry idle** (`idle_carry`, p386 U9): `Idle_Loop` with `Walk_Carry_Loop`'s arms held
  at their cycle's mean and its chest's lean (in armature space, so the idle's hips don't turn it)
  with the idle's breathing on it; the walk's bob isn't taken.
- **The carries' pick-ups and put-downs** (`pick_up`, p386 U20, U23: `PickUp_Carry`, `PickUp_Lantern`,
  and played backwards `PutDown_Carry`, `PutDown_Lantern`): PickUp_Kneeling's legs, hips and timing,
  the item (the showcase's crate or lantern box) standing on the floor ahead, the hands that hold it
  in the stance idle (both for the crate, the right for the lantern) on IK to it, the chest bent
  further while they reach, the item carried up against the chest into where the stance idle holds
  it (`Idle_Carry_Loop`'s `carryFront`, `Idle_Lantern_Loop`'s `carryR`), ending in that idle's
  first frame. From the grip the item keeps one offset from the right hand: the lantern's is
  `carryR`, the crate's the rig JSONs' `carryFrontR` (the report's `sockets`). The IK is aimed at
  the deform hands (`set_deform_hands`: the deform arm copies the chain's rotations only). Each
  clip's grip (`pick_up_grips`: where the hands take or leave the item) is its clip set's notify.
  Retuning the UAL rigs' `carryFront` or `carryR` means making them again.
"""

import itertools
import math
from collections import namedtuple

import bpy

from mathutils import Euler, Matrix, Quaternion, Vector

from clipCheck import check
from clipSynthesis import (
    CHANNEL,
    ROOT,
    ROTATION_MODES,
    REPLANT_FRAMES,
    SIDES,
    Feet,
    Frame,
    Rig,
    Track,
    Turn,
    as_frames,
    ball_point,
    compose,
    ease_root,
    evaluate,
    foot_down,
    foot_heading,
    foot_name,
    local_foot,
    lock_feet,
    pivot_turn,
    placed,
    smootherstep,
    split,
    swing_lift,
    swing_window,
    track_frame,
    turn_about,
    weighted_rotation,
    wrap_angle,
    yaw_rotation,
)

# The library's clips the gap clips are made from
SOURCES = (
    "Idle_Loop",
    "Walk_Fwd_Loop",
    "Jog_Fwd_Loop",
    "Crouch_Idle_Loop",
    "Turn90_L",
    "Turn90_R",
    "Turn180_L",
    "Turn180_R",
    "Jump_Start",
    "Jump_Loop",
    "Death02",
    "Crawl_Exit",
    "Pistol_Idle_Loop",
    "Walk_Carry_Loop",
    "PickUp_Kneeling",
    "Idle_Lantern_Loop",
)
# The crouch turns and the standing turns they're made from
CROUCH_TURNS = {f"Crouch_{turn}": turn for turn in ("Turn90_L", "Turn90_R", "Turn180_L", "Turn180_R")}
# The running take-off: Jump_Start's frames the jog's take-off stance plays (crouched to extended:
# its push-off), how much faster than its own its tuck after it plays into the air pose (its last
# frame, Jump_Loop's first), and the jog frames before the take-off foot lands and after it leaves
# the body blends from the jog into the jump over
TAKE_OFF_PUSH = (1, 2)
TAKE_OFF_TUCK_RATE = 2.0
TAKE_OFF_BLEND = (2, 3)
# Its arms (SWING_BONES: the FK arm controls and the chest, whose counter-twist carries them) run the
# jog's swing ahead of its legs, eased in from the clip's
# start to TAKE_OFF_ARM_LEAD frames ahead at the toe-off (the jog's right hand is furthest forward
# at its frame 28, 8 after the right toe-off: the take-off foot's arm drives forward and up, the
# other back), exaggerated TAKE_OFF_ARM_GAIN times about the jog's mean arm pose; in the air they
# swing on TAKE_OFF_ARM_AIR_RATE times the jog's pace (reversing: that arm down and back, the other
# forward) and blend into the jump's air pose from TAKE_OFF_ARM_SETTLE frames after the toe-off. The
# jog swings its arms across the body, so a larger gain only crosses them: a forward arm is lifted
# instead, its upper arm turned forward and up about the shoulder by up to TAKE_OFF_ARM_LIFT as far
# forward as the swing has it (the right hand furthest forward at the jog's frame
# TAKE_OFF_ARM_FORWARD["R"], the left half a cycle later)
TAKE_OFF_ARM_LEAD = 8
TAKE_OFF_ARM_GAIN = 1.4
TAKE_OFF_ARM_AIR_RATE = 1.5
TAKE_OFF_ARM_SETTLE = 6
TAKE_OFF_ARM_LIFT = math.radians(35)
TAKE_OFF_ARM_FORWARD = {"R": 28, "L": 14}
SWING_BONES = ("chest",) + tuple(f"{bone}.{side}" for bone in ("shoulder", "upper_arm_fk", "forearm_fk", "hand_fk") for side in SIDES)
# Rigify's FK arm switch (on `upper_arm_parent.*`): at 0 the FK arm follows the chest, at 1 the root.
# The jog keys 0, the jump 1, so their upper arms' rotations mean different things: a take-off keeps
# the jog's and takes the jump's upper arm by its pose (sampled, `UPPER_ARMS`), not its channels
ARM_FOLLOW = "FK_limb_follow"
UPPER_ARMS = tuple(f"upper_arm_fk.{side}" for side in SIDES)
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
# The tumble loop (a log roll, bracing): its frames (2.6 s); the span of the deform bones centred
# TUMBLE_MIDDLE over the root (the middle of the row's 1.8 m capsule, about the gym's 1.82 rig metres'
# too); each leg from nearly straight (TUMBLE_LEG_REACH of its length, the ankle under the hip at
# TUMBLE_FOOT's x) bent by its ankle moved up and back (TUMBLE_FOOT's rest: the knee forward), the
# toes pointed TUMBLE_TOES; the chin tucked TUMBLE_CHIN (the head's local X); each arm guarding,
# trying to break the fall: its elbow TUMBLE_ELBOW from its shoulder (the left arm's, mirrored for the
# right: out, forward and down), its forearm aimed up at TUMBLE_HAND in front of the chest and the
# face (each side's own, armature space: the right arm higher) and its hand along TUMBLE_PALM (the
# fingers straight up: forward, the MPFB human's longer fingers reached past the thin capsule)
TUMBLE_FRAMES = 78
TUMBLE_MIDDLE = 0.9
TUMBLE_LEG_REACH = 0.995
TUMBLE_FOOT = {"L": (0.06, 0.09, 0.10), "R": (-0.04, 0.17, 0.11)}
TUMBLE_TOES = math.radians(20)
TUMBLE_CHIN = math.radians(20)
TUMBLE_ELBOW = Vector((-0.01, -0.13, -0.22))
TUMBLE_HAND = {"L": Vector((0.05, -0.15, 1.38)), "R": Vector((-0.03, -0.16, 1.49))}
TUMBLE_PALM = Vector((0, 0, 1))
# Its squirm, each a whole number of cycles in the loop: the chest twisting and bending, the head
# nodding and rolling and the elbows pumping (bone, local axis, angle, cycles), and each foot drawn
# up by as much as TUMBLE_DRAW (its knee working) at its own rate
TUMBLE_SQUIRM = (
    ("chest", "Z", math.radians(6), 1),
    ("chest", "Y", math.radians(4), 2),
    ("head", "X", math.radians(6), 2),
    ("head", "Z", math.radians(5), 3),
    ("forearm_fk.L", "X", math.radians(6), 2),
    ("forearm_fk.R", "X", math.radians(6), 3),
)
TUMBLE_DRAW = {"L": (0.05, 2), "R": (0.04, 3)}
# The tumble's start: Jump_Loop's first frame (the air pose) into the log roll's over
# TUMBLE_START_FRAMES, the feet drawn up TUMBLE_BRACE at its middle
TUMBLE_START_FRAMES = 12
TUMBLE_BRACE = 0.08
# Getting up from the front: the frames the body props itself up in, from Death02's end (flat, the
# arms by the hips, the face down) to Crawl_Exit's first (on the forearms, the head up); a foot that
# moves more than GET_UP_FOOT_MOVE meanwhile is lifted GET_UP_FOOT_LIFT at the middle; Crawl_Exit
# doesn't end quite on Idle_Loop's first frame (its right hand 9 cm out), so its last
# GET_UP_SETTLE_FRAMES blend into it
GET_UP_PROP_FRAMES = 24
GET_UP_FOOT_MOVE = 0.02
GET_UP_FOOT_LIFT = 0.03
GET_UP_SETTLE_FRAMES = 12
# Its arms: Death02 keys them in FK, Crawl_Exit in IK (the hand targets following the root), and a
# blend of the two chains swings an arm down through the floor. So the prop switches them to IK over
# its first GET_UP_IK_FRAMES with each hand target where Death02's FK hand is (the chains agree), then
# carries the target to the crawl's over GET_UP_REACH (prop frames), on an arc GET_UP_HAND_LIFT high,
# the elbow bending as the crawl's IK bends it
GET_UP_IK_FRAMES = 6
GET_UP_REACH = (4, 22)
GET_UP_HAND_LIFT = 0.07
IK_SWITCH = "IK_FK"
HAND_IK = tuple(f"hand_ik.{side}" for side in SIDES)
# The pistol's draw and holster: the hand's sockets in the rig JSON (the UAL rigs'), and each clip's
# timing in frames: the right hand reaching from the idle's side to the holstered pistol's grip,
# holding it there, pulling it out PISTOL_PULL metres along its barrel, and lifting it into
# Pistol_Idle_Loop's first frame on an arc PISTOL_ARC forward of the straight line (the left hand's
# too, over the same lift: it meets the pistol); the right arm switches to IK over the first
# PISTOL_IK_FRAMES, the left over as many from the lift's start; the right fingers close over the
# PISTOL_FINGERS frames before the grip; the body (spine, head, legs) blends into the pistol idle's
# from the grip, the arms' shoulders and elbow twists and the left fingers over the lift
WEAPON_SOCKET, HOLSTER_SOCKET = "weaponR", "holsterR"
PistolTiming = namedtuple("PistolTiming", "reach hold pull lift")
PISTOL_DRAW = PistolTiming(reach=10, hold=2, pull=5, lift=13)
PISTOL_HOLSTER = PistolTiming(reach=12, hold=3, pull=6, lift=15)
PISTOL_PULL = 0.14
PISTOL_ARC = 0.15
PISTOL_IK_FRAMES = 4
PISTOL_FINGERS = 4
# The carries' pick-ups (p386 U20, U23): PickUp_Kneeling's legs, hips and timing, the item on the
# floor ahead (`floor`: its centre's x, y in armature space, clear of the kneel's left knee; its
# centre `height` up: the showcase's crate and lantern box stand on the floor), the hands holding it
# on IK, `chest` bent `bend` further forward through the reach. The timing in the kneel's frames
# (59): the arms into IK over the first `ik` (and back to FK over the last), the hands reaching
# from `reach[0]` and on the item at `reach[1]` (the grip: the kneel's lowest is its frame 21), the
# item lifted over `lift` on an arc `arc` (metres forward, up) off the straight line, the upper body
# into the stance idle's over `settle` (the neck and the head over `head`: up as the item comes up
# past the face), the extra bend in over `bend_in` and out over `bend_out`
PickUpTiming = namedtuple("PickUpTiming", "ik reach lift settle head bend_in bend_out")
PickUp = namedtuple("PickUp", "name put_down item socket end_name hands floor height arc bend timing")
PICK_UP_TIMING = PickUpTiming(ik=4, reach=(4, 23), lift=(28, 50), settle=(36, 54), head=(26, 42), bend_in=(4, 18), bend_out=(28, 44))
PICK_UP_CARRY = PickUp(
    name="PickUp_Carry",
    put_down="PutDown_Carry",
    item="crate",
    socket="carryFront",
    end_name="Idle_Carry_Loop",
    hands=SIDES,
    floor=(0.0, -0.65),
    height=0.15,
    arc=(0.05, 0.10),
    bend=math.radians(25),
    timing=PICK_UP_TIMING,
)
PICK_UP_LANTERN = PickUp(
    name="PickUp_Lantern",
    put_down="PutDown_Lantern",
    item="lantern",
    socket="carryR",
    end_name="Idle_Lantern_Loop",
    hands=("R",),
    floor=(-0.15, -0.55),
    height=0.10,
    arc=(0.05, 0.05),
    bend=math.radians(25),
    # The lantern held at the wrist's height a hand ahead of it: the wrist reaches it later
    timing=PICK_UP_TIMING._replace(reach=(4, 25), lift=(27, 50), bend_out=(30, 46)),
)
# The items' sizes (x, y up, z front: glTF's axes; the showcase's code meshes), for the sheets'
# boxes and the knee and head checks (`item_check`: a knee's head and the skull as balls this big)
ITEM_SIZES = {"crate": (0.38, 0.30, 0.32), "lantern": (0.12, 0.20, 0.12)}
KNEE_RADIUS = 0.06
HEAD_RADIUS = 0.10
# The character's forward in armature space (it faces -y)
FORWARD = Vector((0, -1, 0))
# The FK arm controls: a draw keeps the idle's (the arms are in IK once they move)
FK_ARM = tuple(f"{bone}.{side}" for bone in ("upper_arm_fk", "forearm_fk", "hand_fk") for side in SIDES)
# The carry idle's arms: the controls Walk_Carry_Loop holds the crate with (the fingers too)
CARRY_ARM = tuple(f"{bone}.{side}" for bone in ("shoulder", "upper_arm_fk", "forearm_fk", "hand_fk") for side in SIDES)
# The bones the draw and the carry idle read off their sources (`Source.bone_at`)
PISTOL_BONES = ("chest", "hand_r", "hand_l", "hand_ik.R", "hand_ik.L")
# glTF's axes from Blender's: an object imported from a GLB has its vertices in Blender's
GLTF_FROM_BLENDER = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))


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


def swing_mean(source, keys):
    """Each of a loop's channels `keys` averaged over its cycle (Euler angles about the first frame's,
    a quaternion's four together, normalized)"""
    mean = {}
    for key in keys:
        samples = source.channels[key][: source.length]
        if key[0].endswith(".rotation_euler"):
            samples = [samples[0] + wrap_angle(v - samples[0]) for v in samples]
        mean[key] = sum(samples) / len(samples)
    for path in {key[0] for key in keys if key[0].endswith(".rotation_quaternion")}:
        rows = [Quaternion([source.channels[(path, i)][n] for i in range(4)]) for n in range(source.length)]
        average = weighted_rotation([(q, 1.0) for q in rows])
        for i in range(4):
            mean[(path, i)] = average[i]
    return mean


def exaggerated(values, mean, gain):
    """`values` (channels) with their rotations `gain` times as far from `mean` (`swing_mean`): Euler
    angles the short way, a quaternion's angle from the mean's; the rest as they are"""
    out = dict(values)
    for key, value in values.items():
        if key[0].endswith(".rotation_euler"):
            out[key] = mean[key] + wrap_angle(value - mean[key]) * gain
    for path in {key[0] for key in values if key[0].endswith(".rotation_quaternion")}:
        q = Quaternion([values[(path, i)] for i in range(4)])
        m = Quaternion([mean[(path, i)] for i in range(4)])
        delta = m.inverted() @ q
        if delta.w < 0:
            delta.negate()
        axis, angle = delta.to_axis_angle()
        turned = (m @ Quaternion(axis, angle * gain)).normalized()
        for i in range(4):
            out[(path, i)] = turned[i]
    return out


def mixed(a, b, weight):
    """Channels `a` mixed towards `b` (a channel `b` lacks stays `a`'s) by `weight`: Euler angles the
    short way, quaternions slerped, `rotation_mode` `a`'s"""
    out = {}
    for key, va in a.items():
        vb, path = b.get(key, va), key[0]
        if path.endswith(".rotation_mode") or path.endswith(".rotation_quaternion"):
            out[key] = va
        elif path.endswith(".rotation_euler"):
            out[key] = va + wrap_angle(vb - va) * weight
        else:
            out[key] = va + (vb - va) * weight
    for path in {key[0] for key in a if key[0].endswith(".rotation_quaternion")}:
        qa = Quaternion([a[(path, i)] for i in range(4)])
        qb = Quaternion([b.get((path, i), a[(path, i)]) for i in range(4)])
        q = qa.slerp(qb, weight).normalized()
        for i in range(4):
            out[(path, i)] = q[i]
    return out


def upper_arms(rig, values, swing, lifts, source, frame, weight):
    """Each upper arm's rotation channels (UPPER_ARMS): `swing`'s, turned forward and up about the
    shoulder by its side's angle in `lifts` (radians), mixed towards where `source` holds it at `frame`
    (its sampled pose, root-relative) by `weight`, as the rig posed with `values` and `swing`'s upper
    arms has their parents (whatever their FK follow switch)"""
    rig.pose({**values, **{key: v for key, v in swing.items() if CHANNEL.match(key[0]).group(1) in UPPER_ARMS}})
    root = rig.bones[ROOT].matrix
    # Forward and up: about the character's left (-x; it faces -y)
    axis = -root.col[0].xyz.normalized()
    out = {}
    for side, name in zip(SIDES, UPPER_ARMS):
        bone = rig.bones[name]
        head = bone.matrix.translation
        lifted = Matrix.Translation(head) @ Matrix.Rotation(lifts[side], 4, axis) @ Matrix.Translation(-head) @ bone.matrix
        have = rig.local(name, lifted).to_quaternion()
        wanted = rig.local(name, root @ source.root_at(frame).inverted() @ source.bone_at(name, frame)).to_quaternion()
        q = have.slerp(wanted, weight).normalized()
        path = f'pose.bones["{name}"].'
        if bone.rotation_mode == "QUATERNION":
            out.update({(path + "rotation_quaternion", i): q[i] for i in range(4)})
        else:
            near = Euler([swing[(path + "rotation_euler", i)] for i in range(3)], bone.rotation_mode)
            out.update({(path + "rotation_euler", i): c for i, c in enumerate(q.to_euler(bone.rotation_mode, near))})
    return out


def running_take_off(rig, jog, jump, loop, side="R"):
    """Row 6: `Jump_Start_Running`, a take-off from the jog into `jump`'s air pose (its last frame,
    `loop`'s first), from the jog's left foot landing (its frame JOG_OFFSET): the jog runs on until
    `side`'s foot (the standing jump's air pose hangs the right leg and lifts the left knee) lands
    and stands, its stance playing the jump's push-off (TAKE_OFF_PUSH), then the jump's tuck
    TAKE_OFF_TUCK_RATE times as fast into the air pose; the body and the feet (root-relative) blend
    from the jog into the jump over TAKE_OFF_BLEND around that stance (the free foot into the jump
    from the frame it lifts that knee highest: the standing jump pushes off with both feet, which
    pulled it down beside the take-off foot, a two-footed hop), the arms on their own
    (TAKE_OFF_ARM_*: the jog's swing led and exaggerated into the take-off, reversing in the air,
    then into the jump's arms), the jog's planted feet locked
    until the take-off (`lock_feet`), and the root runs on at the jog's speed (the jump's height is
    the physics', as the library's jumps keep the root on the ground)"""
    start = jog.start + JOG_OFFSET
    lift, next_land = jog.swing_after(side, start)
    land, off = next_land - jog.length, lift + 1
    if land < start:
        raise SystemExit(f"Jump_Start_Running: the {side} foot lands before the clip starts")
    push, (blend_before, blend_after) = TAKE_OFF_PUSH, TAKE_OFF_BLEND
    tuck = round((jump.end - push[1]) / TAKE_OFF_TUCK_RATE)
    count = off - start + tuck + 1
    base = jog.root_at(start).inverted()
    free = SIDES[1 - SIDES.index(side)]
    knee = max(range(jump.start, jump.end + 1), key=lambda f: jump.foot_at(free, f).translation.z)
    arm_keys = [key for key in jog.channels if CHANNEL.match(key[0]).group(1) in SWING_BONES]
    follow_keys = [key for key in jog.channels if key[0].endswith(f'["{ARM_FOLLOW}"]')]
    mean, take = swing_mean(jog, arm_keys), off - start

    def jump_frame(f):
        if f <= off:
            return push[0] + (push[1] - push[0]) * min(max((f - land) / (off - land), 0.0), 1.0)
        return push[1] + (jump.end - push[1]) * (f - off) / tuck

    bodies, roots = [], []
    raw, contact = {s: [] for s in SIDES}, {s: [] for s in SIDES}
    for t in range(count):
        f, j = start + t, jump_frame(start + t)
        w = smootherstep((f - (land - blend_before)) / (off + blend_after - (land - blend_before)))
        body = rig.blend(jog, f, jump, j, w)
        lead = smootherstep(t / take)
        if f <= off:
            arm, gain = f + TAKE_OFF_ARM_LEAD * lead, 1 + (TAKE_OFF_ARM_GAIN - 1) * lead
        else:
            arm, gain = off + TAKE_OFF_ARM_LEAD + (f - off) * TAKE_OFF_ARM_AIR_RATE, TAKE_OFF_ARM_GAIN
        settle = smootherstep((t - take - TAKE_OFF_ARM_SETTLE) / (count - 1 - take - TAKE_OFF_ARM_SETTLE))
        swing = exaggerated({key: jog.value(key, arm) for key in arm_keys}, mean, gain)
        jumping = {key: jump.value(key, j) for key in arm_keys if key in jump.channels}
        body.update({key: jog.value(key, f) for key in follow_keys})
        body.update(mixed(swing, jumping, settle))
        forward = {s: max(math.cos(2 * math.pi * (arm - TAKE_OFF_ARM_FORWARD[s]) / jog.length), 0.0) for s in SIDES}
        lifts = {s: TAKE_OFF_ARM_LIFT * lead * forward[s] for s in SIDES}
        body.update(upper_arms(rig, body, swing, lifts, jump, j, settle))
        bodies.append(body)
        root = base @ jog.root_at(f)
        roots.append(root)
        for s in SIDES:
            (pa, qa), (pb, qb) = split(local_foot(jog, s, f)), split(local_foot(jump, s, max(j, knee) if s == free else j))
            raw[s].append(split(root @ compose(pa.lerp(pb, w), qa.slerp(qb, w))))
            contact[s].append(f < off and jog.planted(s, f))
    feet = {s: lock_feet(raw[s], contact[s], [jog.ground[s]] * count, rig.shapes[s]) for s in SIDES}
    frames = [Frame(bodies[t], roots[t], {s: feet[s][t] for s in SIDES}) for t in range(count)]
    return frames, {"joins": [(jog.name, JOG_OFFSET), (loop.name, 0)]}


def turned_bone(rig, values, bone, delta):
    """`values` with bone `bone`'s rotation turned by `delta` (a quaternion in the bone's own posed
    space), in the rotation mode it's keyed in"""
    path = f'pose.bones["{bone}"].'
    mode_key = (path + "rotation_mode", 0)
    mode = ROTATION_MODES[round(values[mode_key])] if mode_key in values else rig.bones[bone].rotation_mode
    if mode == "QUATERNION":
        q = (Quaternion([values[(path + "rotation_quaternion", i)] for i in range(4)]) @ delta).normalized()
        values.update({(path + "rotation_quaternion", i): q[i] for i in range(4)})
    else:
        e = Euler([values[(path + "rotation_euler", i)] for i in range(3)], mode)
        values.update({(path + "rotation_euler", i): c for i, c in enumerate((e.to_quaternion() @ delta).to_euler(mode, e))})


def pose_frame(rig, frame):
    """The rig posed as `bake` keys `frame` (a Frame): its channels, the root and the feet placed"""
    rig.clear_pose()
    rig.pose(frame.values)
    rig.bones[ROOT].matrix_basis = frame.root
    bpy.context.view_layer.update()
    for side in SIDES:
        bone = rig.bones[foot_name(side)]
        bone.matrix_basis = rig.armature.convert_space(
            pose_bone=bone, matrix=compose(*frame.feet[side]), from_space="POSE", to_space="LOCAL"
        )
    bpy.context.view_layer.update()
    bpy.context.view_layer.update()


def aimed(rig, values, bone, direction):
    """`values` with `bone` turned the shortest way from how they pose it to point along `direction`
    (armature space), its children carried"""
    rig.clear_pose()
    rig.pose(values)
    matrix = rig.bones[bone].matrix
    turn = matrix.to_3x3().normalized().col[1].rotation_difference(direction.normalized())
    target = Matrix.Translation(matrix.translation) @ (turn.to_matrix() @ matrix.to_3x3()).to_4x4()
    set_rotation(values, bone, rig.local(bone, target).to_quaternion().normalized())
    rig.clear_pose()
    return values


def deform_span(rig):
    """The lowest and highest of the deform bones' heads and tails, as the rig is posed now"""
    ends = [z for b in rig.bones if b.bone.use_deform for z in (b.head.z, b.tail.z)]
    return min(ends), max(ends)


class Posed:
    """A made frame's channels as a one-frame source, for `Rig.blend`"""

    def __init__(self, name, values):
        self.name, self.channels, self._values = name, dict.fromkeys(values), values

    def value(self, key, frame):
        return self._values[key]


def log_roll(rig, idle, arms_from):
    """The log roll's base frame: `idle`'s first frame, the arms' FK follow switch (ARM_FOLLOW) as
    `arms_from` keys it at its first frame (the tumble's start blends from it: the switch's two values
    mean different arm rotations), the arms guarding in front of the chest and the face (TUMBLE_ELBOW,
    TUMBLE_HAND, TUMBLE_PALM), the chin tucked, the knees bent (TUMBLE_FOOT), the toes pointed, and
    the whole body moved up until its span is centred TUMBLE_MIDDLE over the root"""
    values = {key: idle.value(key, idle.start) for key in idle.channels}
    values.update(
        {key: arms_from.value(key, arms_from.start) for key in arms_from.channels if key[0].endswith(f'["{ARM_FOLLOW}"]')}
    )
    turned_bone(rig, values, "head", Quaternion((1, 0, 0), TUMBLE_CHIN))
    for side in SIDES:
        mirror = Vector((1 if side == "L" else -1, 1, 1))
        values = aimed(rig, values, f"upper_arm_fk.{side}", TUMBLE_ELBOW * mirror)
        rig.pose(values)
        elbow = rig.bones[f"forearm_fk.{side}"].head.copy()
        rig.clear_pose()
        values = aimed(rig, values, f"forearm_fk.{side}", TUMBLE_HAND[side] - elbow)
        values = aimed(rig, values, f"hand_fk.{side}", TUMBLE_PALM)
    rig.pose(values)
    rest = rig.armature.data.bones
    feet = {}
    for side in SIDES:
        hip = rig.bones[f"thigh_{side.lower()}"].head
        reach = TUMBLE_LEG_REACH * (rest[f"foot_{side.lower()}"].head_local - rest[f"thigh_{side.lower()}"].head_local).length
        x, back, up = TUMBLE_FOOT[side]
        ankle = Vector((x, hip.y + back, hip.z - math.sqrt(reach * reach - (x - hip.x) ** 2) + up))
        rotation = Quaternion((1, 0, 0), TUMBLE_TOES) @ rest[foot_name(side)].matrix_local.to_quaternion()
        feet[side] = (ankle, rotation)
    rig.clear_pose()
    torso = 'pose.bones["torso"].location'
    if rig.bones["torso"].bone.matrix_local.to_3x3() != Matrix.Identity(3):
        raise SystemExit("Tumble_Loop: torso's rest isn't the armature's axes, so its location isn't an armature-space move")
    pose_frame(rig, Frame(values, Matrix(), feet))
    low, high = deform_span(rig)
    lift = TUMBLE_MIDDLE - (low + high) / 2
    values[(torso, 2)] += lift
    feet = {side: (position + Vector((0, 0, lift)), rotation) for side, (position, rotation) in feet.items()}
    rig.clear_pose()
    return Frame(values, Matrix(), feet)


def tumble_loop(rig, base):
    """Row 7: `Tumble_Loop`, out of control on the ground: the log roll (`base`, `log_roll`'s) over
    TUMBLE_FRAMES with its squirm (TUMBLE_SQUIRM, TUMBLE_DRAW). No root motion and no turn: a
    tumbling character's body turns by physics, about its middle, and the visual with it"""
    axes = {"X": Vector((1, 0, 0)), "Y": Vector((0, 1, 0)), "Z": Vector((0, 0, 1))}
    frames = []
    for t in range(TUMBLE_FRAMES + 1):
        cycle = 2 * math.pi * t / TUMBLE_FRAMES
        values = dict(base.values)
        for bone, axis, angle, cycles in TUMBLE_SQUIRM:
            turned_bone(rig, values, bone, Quaternion(axes[axis], angle * math.sin(cycles * cycle)))
        feet = {}
        for side, (position, rotation) in base.feet.items():
            draw, cycles = TUMBLE_DRAW[side]
            feet[side] = (position + Vector((0, 0, draw * (0.5 - 0.5 * math.cos(cycles * cycle)))), rotation)
        frames.append(Frame(values, Matrix(), feet))
    return frames, {"joins": [("Tumble_Loop", 0), ("Tumble_Loop", 0)]}


def tumble_start(rig, jump, base):
    """Row 7b: `Tumble_Start`, bracing for a tumble: `jump`'s first frame (Jump_Loop: the air pose)
    into the log roll's (`base`) over TUMBLE_START_FRAMES, the body and the root-relative feet
    blended, the feet drawn up TUMBLE_BRACE at the middle (the knees tucking, then straight)"""
    log = Posed("Tumble_Loop", base.values)
    frames = []
    for t in range(TUMBLE_START_FRAMES + 1):
        w = smootherstep(t / TUMBLE_START_FRAMES)
        values = rig.blend(jump, jump.start, log, 0, w)
        feet = {}
        for side in SIDES:
            (p0, q0), (p1, q1) = split(local_foot(jump, side, jump.start)), base.feet[side]
            position = p0.lerp(p1, w) + Vector((0, 0, TUMBLE_BRACE * math.sin(math.pi * w)))
            feet[side] = (position, q0.slerp(q1, w))
        frames.append(Frame(values, Matrix(), feet))
    return frames, {"joins": [(jump.name, 0), ("Tumble_Loop", 0)]}


# The bones `ground_place` reads (sampled with the sources)
GROUND_PLACE_BONES = ("pelvis", "Head")


def ground_place(source, frame):
    """Where `source` lies at `frame` relative to its root: its pelvis on the ground and the heading
    from it to its head (a matrix: the pelvis's ground point, turned by that heading)"""
    root = source.root_at(frame).inverted()
    pelvis = (root @ source.bone_at("pelvis", frame)).translation
    head = (root @ source.bone_at("Head", frame)).translation
    return Matrix.Translation((pelvis.x, pelvis.y, 0)) @ Matrix.Rotation(math.atan2((head - pelvis).y, (head - pelvis).x), 4, "Z")


def set_rotation(values, bone, q):
    """`bone`'s rotation channels in `values` set to `q`: its quaternion channels and its Euler ones
    (in its keyed Euler order, XYZ while it's keyed in quaternions), whichever it has"""
    path = f'pose.bones["{bone}"].'
    if (path + "rotation_quaternion", 0) in values:
        values.update({(path + "rotation_quaternion", i): q[i] for i in range(4)})
    if (path + "rotation_euler", 0) in values:
        mode = ROTATION_MODES[round(values.get((path + "rotation_mode", 0), 1))]
        order = mode if mode not in ("QUATERNION", "AXIS_ANGLE") else "XYZ"
        near = Euler([values[(path + "rotation_euler", i)] for i in range(3)], order)
        values.update({(path + "rotation_euler", i): c for i, c in enumerate(q.to_euler(order, near))})


def posed(rig, values, root):
    """The rig posed with `values` and the root at `root` (the IK hand targets follow it)"""
    rig.pose(values)
    rig.bones[ROOT].matrix_basis = root
    bpy.context.view_layer.update()
    bpy.context.view_layer.update()


def bone_matrices(rig, values, root, names):
    """`names`' armature-space matrices as the rig poses `values` with the root at `root`"""
    posed(rig, values, root)
    found = {name: rig.bones[name].matrix.copy() for name in names}
    rig.clear_pose()
    return found


def set_hand_ik(rig, values, root, targets):
    """`values` with the IK hand target (HAND_IK) of each side in `targets` keyed to put it at that
    side's matrix (armature space), as the rig poses `values` with the root at `root`"""
    posed(rig, values, root)
    for side, name in zip(SIDES, HAND_IK):
        if side not in targets:
            continue
        path = f'pose.bones["{name}"].'
        if not any((path + channel, 0) in values for channel in ("rotation_quaternion", "rotation_euler")):
            raise SystemExit(f"{name}'s rotation isn't keyed by the sources")
        location, rotation, _ = rig.local(name, targets[side]).decompose()
        values.update({(path + "location", i): location[i] for i in range(3)})
        set_rotation(values, name, rotation)
    rig.clear_pose()
    return values


# The rounds `set_deform_hands` corrects the IK targets over
DEFORM_HAND_ROUNDS = 4


def set_deform_hands(rig, values, root, targets, ik_offset):
    """`set_hand_ik` aimed at the deform hands: each side's target in `targets` is where its deform
    hand is to be (armature space, times `ik_offset`: the IK control's place on it). The deform arm
    copies the IK chain's rotations only, and its bones' lengths differ from the chain's, so its hand
    ends about 2 cm from the control: each round moves the control by the hand's miss
    (DEFORM_HAND_ROUNDS)"""
    aims = dict(targets)
    for _ in range(DEFORM_HAND_ROUNDS):
        values = set_hand_ik(rig, values, root, aims)
        have = bone_matrices(rig, values, root, tuple(f"hand_{s.lower()}" for s in targets))
        for s, want in targets.items():
            (pw, qw), (ph, qh) = split(want), split(have[f"hand_{s.lower()}"] @ ik_offset[s])
            (pa, qa) = split(aims[s])
            aims[s] = compose(pa + pw - ph, (qw @ qh.inverted() @ qa).normalized())
    return set_hand_ik(rig, values, root, aims)


def get_up_front(rig, death, crawl, idle):
    """Row 8: `GetUp_Front`, from face down (`death`'s last frame: Death02 ends flat, the arms by the
    hips) to the idle: the body props itself on its forearms over GET_UP_PROP_FRAMES into `crawl`'s
    first frame (Crawl_Exit starts in the crawl's prone idle), then `crawl` plays as it is (it pushes
    up to a crouch, a foot forward, and stands into the idle), its last GET_UP_SETTLE_FRAMES blended
    into `idle`'s first frame (the body and the feet, root-relative). The crawl is placed so its
    pelvis and heading on the ground are `death`'s, and the root eases there by the body's blend
    weight, so the body stays put while the root moves under it. The arms switch to IK while their
    targets are where Death02's FK hands are, then the targets slide along the floor to the crawl's
    (GET_UP_IK_FRAMES, GET_UP_REACH)"""
    place = ground_place(death, death.end) @ ground_place(crawl, crawl.start).inverted()
    first = death.root_at(death.end).inverted()
    start_feet = {s: split(first @ death.foot_at(s, death.end)) for s in SIDES}
    crawl_root = crawl.root_at(crawl.start).inverted()
    end_feet = {s: split(place @ crawl_root @ crawl.foot_at(s, crawl.start)) for s in SIDES}
    to = place.decompose()
    # The arm's follow switch (ARM_FOLLOW, on the parent of both its FK and IK chains) means different
    # things at its two values, so it isn't blended: the crawl's from the first frame (Death02's
    # turned the IK elbows down into the floor), Death02's FK upper arms re-expressed under it (the
    # same pose); the idle's in the settle, which brings its FK arms in
    follow = {key: crawl.value(key, crawl.start) for key in crawl.channels if key[0].endswith(f'["{ARM_FOLLOW}"]')}
    idle_follow = {key: idle.value(key, idle.start) for key in follow}
    first_values = rig.blend(death, death.end, crawl, crawl.start, 0.0)
    held = bone_matrices(rig, first_values, Matrix(), UPPER_ARMS + tuple(f"hand_fk.{s}" for s in SIDES))
    posed(rig, {**first_values, **follow}, Matrix())
    fk_arms = {name: rig.local(name, held[name]).to_quaternion().normalized() for name in UPPER_ARMS}
    rig.clear_pose()
    switches = {side: (f'pose.bones["upper_arm_parent.{side}"]["{IK_SWITCH}"]', 0) for side in SIDES}
    # The hand targets: on Death02's FK hands (the IK and FK hands share their rest), and the crawl's
    fk_hands = held
    ik_hands = bone_matrices(rig, rig.blend(death, death.end, crawl, crawl.start, 1.0), place, HAND_IK)
    hands = {s: (split(fk_hands[f"hand_fk.{s}"]), split(ik_hands[name])) for s, name in zip(SIDES, HAND_IK)}
    frames = []
    for t in range(GET_UP_PROP_FRAMES):
        w = smootherstep(t / GET_UP_PROP_FRAMES)
        root = Matrix.Translation(to[0] * w) @ Quaternion().slerp(to[1], w).to_matrix().to_4x4()
        values = {**rig.blend(death, death.end, crawl, crawl.start, w), **follow}
        for name, rotation in fk_arms.items():
            set_rotation(values, name, rotation)
        values.update({key: 1 - smootherstep(t / GET_UP_IK_FRAMES) for key in switches.values()})
        reach = smootherstep((t - GET_UP_REACH[0]) / (GET_UP_REACH[1] - GET_UP_REACH[0]))
        targets = {}
        for s, ((p0, q0), (p1, q1)) in hands.items():
            position = p0.lerp(p1, reach) + Vector((0, 0, GET_UP_HAND_LIFT * math.sin(math.pi * reach)))
            targets[s] = compose(position, q0.slerp(q1, reach))
        values = set_hand_ik(rig, values, root, targets)
        feet = {}
        for s in SIDES:
            (p0, q0), (p1, q1) = start_feet[s], end_feet[s]
            position = p0.lerp(p1, w)
            if (p1 - p0).length > GET_UP_FOOT_MOVE:
                position.z += GET_UP_FOOT_LIFT * math.sin(math.pi * w)
            feet[s] = (position, q0.slerp(q1, w))
        frames.append(Frame(values, root, feet))
    settle = crawl.end - GET_UP_SETTLE_FRAMES
    for f in range(crawl.start, crawl.end + 1):
        w = smootherstep((f - settle) / GET_UP_SETTLE_FRAMES)
        values = {**rig.blend(crawl, f, idle, idle.start, w), **idle_follow}
        moved = place @ crawl_root @ crawl.root_at(f)
        feet = {}
        for s in SIDES:
            (p0, q0), (p1, q1) = split(local_foot(crawl, s, f)), split(local_foot(idle, s, idle.start))
            feet[s] = split(moved @ compose(p0.lerp(p1, w), q0.slerp(q1, w)))
        frames.append(Frame(values, moved, feet))
    return frames, {"joins": [(death.name, death.length), (idle.name, idle.start)]}


def socket_matrix(socket):
    """A rig JSON socket's offset in its bone's space, composed as the engine does (the position,
    then the rotation in degrees as three's Euler XYZ: Rx Ry Rz, then a uniform scale). The glTF
    exporter keeps Blender's bone axes (only the armature's are turned +Y up), so it's the same
    matrix on the control rig's deform bone"""
    p, r = socket.get("position", {}), socket.get("rotation", {})
    rotation = Matrix.Identity(4)
    for axis in ("X", "Y", "Z"):
        rotation = rotation @ Matrix.Rotation(math.radians(r.get(axis.lower(), 0.0)), 4, axis)
    position = Vector([p.get(axis, 0.0) for axis in ("x", "y", "z")])
    return Matrix.Translation(position) @ rotation @ Matrix.Scale(socket.get("scale", 1.0), 4)


class Sockets:
    """A rig JSON's sockets (its `roles` and `sockets`) on the control rig's deform bones"""

    def __init__(self, rig_json):
        roles = rig_json["roles"]
        self.found = {}
        for name, socket in rig_json.get("sockets", {}).items():
            bone = socket["bone"] if "bone" in socket else roles[socket["role"]]
            self.found[name] = (bone, socket_matrix(socket))

    def bone(self, name):
        return self.found[name][0]

    def offset(self, name):
        return self.found[name][1]

    def place(self, name, pose_bones):
        """Where socket `name` is as the armature is posed (armature space)"""
        bone, offset = self.found[name]
        return pose_bones[bone].matrix @ offset


def bone_side(bone):
    """A control's side (`L`, `R`) by its name (`hand_ik.R`, `f_index.01.L.001`), or None"""
    for side in SIDES:
        if f".{side}" in bone and (bone.endswith(f".{side}") or f".{side}." in bone):
            return side
    return None


def is_finger(bone):
    return bone.startswith(("f_", "thumb"))


def window(t, start, end):
    """0 before frame `start`, 1 after `end`, eased between"""
    return smootherstep((t - start) / max(end - start, 1))


def blend_bones(rig, a, frame_a, b, frame_b, weight_of):
    """Every channel of either source as `Rig.blend` mixes them, each bone's by its own weight
    (`weight_of(bone)`), its channels together (a bone whose rotation mode the two differ on stays
    one source's)"""
    blends, values = {}, {}
    for key in set(a.channels) | set(b.channels):
        weight = weight_of(CHANNEL.match(key[0]).group(1))
        if weight not in blends:
            blends[weight] = rig.blend(a, frame_a, b, frame_b, weight)
        values[key] = blends[weight][key]
    return values


def arc(start, end, s, bulge):
    """A point `s` (0 to 1) along a quadratic curve from `start` to `end` whose middle is `bulge`
    (a vector) off the straight line"""
    control = (start + end) / 2 + bulge * 2
    return start * (1 - s) ** 2 + control * 2 * s * (1 - s) + end * s * s


def pistol_count(timing):
    return sum(timing) + 1


def pistol_grips():
    """Each pistol clip's grip: (its frame, whether the hand takes the pistol there; else it leaves
    it). The draw's is the frame the hand reaches the holster; the holster, played backwards, leaves
    it where its own reach began"""
    return {
        "Pistol_Draw": (PISTOL_DRAW.reach, True),
        "Pistol_Holster": (pistol_count(PISTOL_HOLSTER) - 1 - PISTOL_HOLSTER.reach, False),
    }


def pistol_draw(rig, idle, pistol, sockets, timing):
    """`Pistol_Draw`'s frames (`timing` a PistolTiming): from `idle`'s first frame into `pistol`'s
    (Pistol_Idle_Loop), on the spot. The right arm switches to IK while its target is where the FK
    hand is; the hand reaches the holstered pistol's grip (`holsterR` on the hips, the hand where
    `weaponR` puts the pistol there, followed as the hips move), holds, pulls it out along its
    barrel, then lifts it on an arc forward into the pistol idle's target; the left arm switches to
    IK as the lift starts and its hand comes up on an arc into the pistol idle's with it. The other
    channels blend by bone (`blend_bones`): the FK arms stay the idle's, the right fingers close
    before the grip, the shoulders, the elbows' IK twist and the left fingers move with the lift,
    the rest from the grip on; the feet (root-relative) with the body, a step where they move"""
    reach, hold, pull, lift = timing
    grip_end, out = reach + hold, reach + hold + pull
    count = pistol_count(timing)
    end = count - 1
    if sockets.bone(WEAPON_SOCKET) != "hand_r":
        raise SystemExit(f"{WEAPON_SOCKET} isn't on hand_r: the draw's right hand can't hold it")
    holster_bone = sockets.bone(HOLSTER_SOCKET)
    # The hand on the holstered pistol's grip, relative to the holster's bone
    to_grip = sockets.offset(HOLSTER_SOCKET) @ sockets.offset(WEAPON_SOCKET).inverted()
    # The IK target's matrix where the deform hand's is (they share their rest but may differ)
    rest = rig.armature.data.bones
    ik_offset = {s: rest[f"hand_{s.lower()}"].matrix_local.inverted() @ rest[f"hand_ik.{s}"].matrix_local for s in SIDES}
    idle_root, pistol_root = idle.root_at(idle.start).inverted(), pistol.root_at(pistol.start).inverted()
    start_hand = {s: idle_root @ idle.bone_at(f"hand_{s.lower()}", idle.start) @ ik_offset[s] for s in SIDES}
    aim = {s: pistol_root @ pistol.bone_at(f"hand_ik.{s}", pistol.start) for s in SIDES}
    start_feet = {s: split(local_foot(idle, s, idle.start)) for s in SIDES}
    end_feet = {s: split(local_foot(pistol, s, pistol.start)) for s in SIDES}
    switches = {s: (f'pose.bones["upper_arm_parent.{s}"]["{IK_SWITCH}"]', 0) for s in SIDES}
    for key in switches.values():
        if key not in idle.channels or key not in pistol.channels:
            raise SystemExit(f"{key[0]} isn't keyed by {idle.name} and {pistol.name}")

    def weight_of(t):
        def weight(bone):
            if bone in FK_ARM:
                return 0.0
            side = bone_side(bone)
            if is_finger(bone):
                return window(t, reach - PISTOL_FINGERS, reach) if side == "R" else window(t, out, end)
            if side and bone.startswith(("shoulder", "upper_arm_ik", "upper_arm_parent")):
                return window(t, out, end)
            return window(t, reach, end)

        return weight

    frames, lifted = [], None
    for t in range(count):
        values = blend_bones(rig, idle, idle.start, pistol, pistol.start, weight_of(t))
        values[switches["R"]] = 1 - window(t, 0, PISTOL_IK_FRAMES)
        values[switches["L"]] = 1 - window(t, out, out + PISTOL_IK_FRAMES)
        holster = bone_matrices(rig, values, Matrix(), (holster_bone,))[holster_bone]
        grip = holster @ to_grip @ ik_offset["R"]
        if t <= reach:
            k = window(t, 0, reach)
            (p0, q0), (p1, q1) = split(start_hand["R"]), split(grip)
            right = compose(p0.lerp(p1, k), q0.slerp(q1, k))
        elif t <= grip_end:
            right = grip
        elif t <= out:
            # Out of the holster: against the barrel (the pistol's +z, the muzzle down in it)
            barrel = (holster @ sockets.offset(HOLSTER_SOCKET)).col[2].xyz.normalized()
            right = Matrix.Translation(-barrel * PISTOL_PULL * window(t, grip_end, out)) @ grip
            if t == out:
                lifted = split(right)
        else:
            k = window(t, out, end)
            (p0, q0), (p1, q1) = lifted, split(aim["R"])
            right = compose(arc(p0, p1, k, FORWARD * PISTOL_ARC), q0.slerp(q1, k))
        k = window(t, out, end)
        (p0, q0), (p1, q1) = split(start_hand["L"]), split(aim["L"])
        left = compose(arc(p0, p1, k, FORWARD * PISTOL_ARC), q0.slerp(q1, k))
        values = set_hand_ik(rig, values, Matrix(), {"R": right, "L": left})
        w = window(t, reach, end)
        feet = {}
        for s in SIDES:
            (p0, q0), (p1, q1) = start_feet[s], end_feet[s]
            position = p0.lerp(p1, w)
            if (p1 - p0).length > GET_UP_FOOT_MOVE:
                position.z += GET_UP_FOOT_LIFT * math.sin(math.pi * w)
            feet[s] = (position, q0.slerp(q1, w))
        frames.append(Frame(values, Matrix(), feet))
    return frames


def grip_offset(rig, action, frame, sockets):
    """How far the baked `action`'s hand is from gripping the holstered pistol at `frame`: the
    pistol `weaponR` puts in the hand against the one `holsterR` puts on the hips (mm, degrees)"""
    data = rig.armature.animation_data
    rig.clear_pose()
    data.action, data.action_slot = action, action.slots[0]
    evaluate(rig.scene, round(action.frame_range[0]) + frame)
    held, holstered = (sockets.place(name, rig.bones) for name in (WEAPON_SOCKET, HOLSTER_SOCKET))
    data.action = None
    rig.clear_pose()
    angle = held.to_quaternion().rotation_difference(holstered.to_quaternion()).angle
    return round((held.translation - holstered.translation).length * 1000, 1), round(math.degrees(angle), 1)


def idle_carry(rig, idle, carry):
    """`Idle_Carry_Loop`: `idle` (Idle_Loop) frame by frame with `carry`'s (Walk_Carry_Loop) arms
    and fingers (CARRY_ARM and the finger controls, keyed in FK as the idle's are) at their cycle's
    mean (`swing_mean`), and its chest held where the carry walk leans it on average, root-relative
    in armature space (the walk tilts its hips, the idle doesn't), turned by the idle's own chest
    motion since its first frame (its breath). The idle's hips, legs, feet and head: the walk's bob
    stays out"""
    keys = [
        key for key in carry.channels if (bone := CHANNEL.match(key[0]).group(1)) in CARRY_ARM or is_finger(bone)
    ]
    for key in keys:
        if key[0].endswith(".rotation_mode") and len({round(v) for v in carry.channels[key]}) > 1:
            raise SystemExit(f"{carry.name}: {key[0]} changes over its cycle")
    held = swing_mean(carry, keys)

    def chest(source, frame):
        return split(source.root_at(frame).inverted() @ source.bone_at("chest", frame))[1]

    lean = weighted_rotation([(chest(carry, f), 1.0) for f in range(carry.start, carry.start + carry.length)])
    first = chest(idle, idle.start)
    frames = []
    for f in range(idle.start, idle.end + 1):
        values = {key: idle.value(key, f) for key in idle.channels}
        values.update(held)
        root = idle.root_at(f)
        posed(rig, values, root)
        wanted = root.to_quaternion() @ lean @ first.inverted() @ chest(idle, f)
        at = Matrix.Translation(rig.bones["chest"].matrix.translation) @ wanted.to_matrix().to_4x4()
        set_rotation(values, "chest", rig.local("chest", at).to_quaternion().normalized())
        rig.clear_pose()
        frames.append(Frame(values, root, {s: split(idle.foot_at(s, f)) for s in SIDES}))
    return frames, {"joins": [("Idle_Carry_Loop", 0), ("Idle_Carry_Loop", 0)]}


def upright(place, height):
    """`place` (an item's armature-space matrix: its +y up, +z its front, glTF's axes) stood on the
    floor: its centre `height` up, its up the armature's, its front's heading kept"""
    front = place.col[2].xyz
    front = Vector((front.x, front.y, 0)).normalized()
    up = Vector((0, 0, 1))
    rotation = Matrix((up.cross(front), up, front)).transposed()
    return Matrix.Translation((place.translation.x, place.translation.y, height)) @ rotation.to_4x4()


def to_socket(matrix):
    """A bone-space offset as a rig JSON socket (`socket_matrix`'s inverse: its position, and its
    rotation as three's Euler XYZ in degrees, which is Blender's ZYX order), rounded as the rig JSONs
    are"""
    position, rotation, _ = matrix.decompose()
    euler = rotation.to_euler("ZYX")
    socket = {
        "position": {axis: round(position[i], 4) for i, axis in enumerate("xyz")},
        "rotation": {axis: round(math.degrees(euler[i]), 1) for i, axis in enumerate("xyz")},
    }
    error = (socket_matrix(socket).translation - matrix.translation).length
    if error > 1e-3:
        raise SystemExit(f"to_socket: the socket is {error * 1000:.1f} mm off its matrix")
    return socket


def pick_up_grips(made):
    """Each pick-up's and put-down's grip: (its frame, whether the hands take the item there; else
    they leave it), from `pick_up`'s info"""
    return {name: (info["item"]["grip"], info["item"]["takes"]) for name, (_, info) in made.items() if "item" in info}


def pick_up(rig, kneel, end, sockets, spec):
    """A pick-up from the floor (`spec`, a PickUp): `kneel`'s (PickUp_Kneeling's) legs, hips and
    timing, from Idle_Loop's first frame (its own) into `end` (a Frame: the stance idle's first
    frame), the hands in `spec.hands` on IK to the item. The item ends where the end pose holds it
    (its socket `spec.socket`), and stands on the floor until the grip: upright, its front's heading
    kept (`upright`), its centre at `spec.floor` (x, y; armature space) `spec.height` up. The arms
    switch to IK while their targets are where the FK hands are, the hands reach the item's grips
    (each hand against the item as the end pose holds it), hold, and from the lift carry it on an
    arc (`spec.arc`) from the floor to the end place against the chest (`spine_03`: it rises as the
    back straightens, and ends where the FK hands hold it as the arms switch back). `chest` bends
    `spec.bend` further forward through the reach and the hold (the kneel's back doesn't bring the
    shoulders low enough for hands at the item's sides); `chest` and the holding arms' `shoulder`s
    blend into `end`'s over the settle, `neck` and `head` over `timing.head`, the holding hands'
    fingers close before the grip, their FK channels go to `end`'s while the IK hides them, and the
    arms switch back to FK over the last frames. A free arm stays the kneel's. Returns the frames
    and the item's info for the report and the sheets: its name, floor matrix, `grip` frame, path
    per frame and `hold`, the item against the right deform hand from the grip on (a socket on
    `RIGHT_HAND`)"""
    timing = spec.timing
    count = kneel.end - kneel.start + 1
    last = count - 1
    if spec.socket not in sockets.found:
        raise SystemExit(f"{spec.name}: the rig JSON has no {spec.socket} socket")
    rest = rig.armature.data.bones
    ik_offset = {s: rest[f"hand_{s.lower()}"].matrix_local.inverted() @ rest[f"hand_ik.{s}"].matrix_local for s in SIDES}
    # The end pose: the item's place and each holding hand's IK target, root-relative
    pose_frame(rig, end)
    end_root = end.root.inverted()
    item_end = end_root @ sockets.place(spec.socket, rig.bones)
    hands_end = {s: end_root @ rig.bones[f"hand_{s.lower()}"].matrix @ ik_offset[s] for s in spec.hands}
    hold = (end_root @ rig.bones["hand_r"].matrix).inverted() @ item_end
    rig.clear_pose()
    on_chest = (end_root @ rig.bones["spine_03"].matrix).inverted() @ item_end
    grips = {s: item_end.inverted() @ hands_end[s] for s in spec.hands}
    floor = upright(item_end, spec.height)
    floor = Matrix.Translation((spec.floor[0] - floor.translation.x, spec.floor[1] - floor.translation.y, 0)) @ floor
    end_values = Posed("end", end.values)
    for f in range(kneel.start, kneel.end + 1):
        if kneel.root_at(f).translation.length > 1e-3:
            raise SystemExit(f"{spec.name}: {kneel.name}'s root moves: the item's floor place would move with it")
    start_hands = {s: kneel.bone_at(f"hand_{s.lower()}", kneel.start) @ ik_offset[s] for s in spec.hands}
    switches = {s: (f'pose.bones["upper_arm_parent.{s}"]["{IK_SWITCH}"]', 0) for s in spec.hands}
    upper = {"chest"} | {f"shoulder.{s}" for s in spec.hands}
    bulge = FORWARD * spec.arc[0] + Vector((0, 0, spec.arc[1]))
    lift_from = None

    def item_at(t, chest):
        """The item at frame `t`, the chest (`spine_03`) where the frame poses it: from the lift
        against the chest, from where the floor is at the lift's start to the end place, the arc's
        bulge added in armature space"""
        nonlocal lift_from
        if t == timing.lift[0]:
            lift_from = split(chest.inverted() @ floor)
        if t <= timing.lift[0]:
            return floor
        k = window(t, *timing.lift)
        (p0, q0), (p1, q1) = lift_from, split(on_chest)
        position, rotation = split(chest @ compose(p0.lerp(p1, k), q0.slerp(q1, k)))
        return compose(position + bulge * 4 * k * (1 - k), rotation)

    def weight_of(t):
        def weight(bone):
            side = bone_side(bone)
            if is_finger(bone):
                return window(t, timing.reach[1] - PISTOL_FINGERS, timing.reach[1]) if side in spec.hands else 0.0
            if side in spec.hands and bone in FK_ARM:
                # Hidden by the IK from its switch to the switch back
                return window(t, timing.ik, timing.reach[1])
            if bone in upper:
                return window(t, *timing.settle)
            if bone in ("neck", "head"):
                return window(t, *timing.head)
            return 0.0

        return weight

    frames, items = [], []
    for t in range(count):
        f = kneel.start + t
        root = kneel.root_at(f)
        values = blend_bones(rig, kneel, f, end_values, 0, weight_of(t))
        bend = spec.bend * window(t, *timing.bend_in) * (1 - window(t, *timing.bend_out))
        if bend:
            chest = bone_matrices(rig, values, root, ("chest",))["chest"]
            head = chest.translation
            turned = Matrix.Translation(head) @ Matrix.Rotation(bend, 4, "X") @ Matrix.Translation(-head) @ chest
            posed(rig, values, root)
            set_rotation(values, "chest", rig.local("chest", turned).to_quaternion().normalized())
            rig.clear_pose()
        for s in spec.hands:
            values[switches[s]] = window(t, last - timing.ik, last) if t > timing.reach[1] else 1 - window(t, 0, timing.ik)
        item = item_at(t, bone_matrices(rig, values, root, ("spine_03",))["spine_03"])
        targets = {}
        for s in spec.hands:
            on_item = item @ grips[s]
            if t < timing.reach[1]:
                k = window(t, *timing.reach)
                (pa, qa), (pb, qb) = split(start_hands[s]), split(floor @ grips[s])
                targets[s] = compose(pa.lerp(pb, k), qa.slerp(qb, k))
            else:
                targets[s] = on_item
        values = set_deform_hands(rig, values, root, targets, ik_offset)
        frames.append(Frame(values, root, {s: split(kneel.foot_at(s, f)) for s in SIDES}))
        items.append(item)
    info = {
        "joins": [(kneel.name, 0), (spec.end_name, 0)],
        "item": {"name": spec.item, "floor": floor, "grip": timing.reach[1], "takes": True, "hold": hold, "path": items},
    }
    return frames, info


def put_down(frames, info, end_name, kneel_name):
    """A pick-up played backwards (`pick_up`'s frames and info): from the stance idle's first frame
    to the floor and back up into Idle_Loop's, the hands leaving the item where the pick-up's took
    it"""
    item = dict(info["item"], grip=len(frames) - 1 - info["item"]["grip"], takes=False, path=info["item"]["path"][::-1])
    return frames[::-1], {"joins": [(end_name, 0), (kneel_name, 0)], "item": item}


def item_check(rig, action, item, hand="hand_r"):
    """How far the baked `action`'s hand holds the item from its path (`item`'s `path` per frame,
    `hold` against the deform hand): the largest over the frames it's held (mm, degrees), the
    hands' and the item's places at the grip, and the item against the knees and the head (the
    deepest a knee's head, as a KNEE_RADIUS ball, or the skull, a HEAD_RADIUS ball at the middle of
    the `Head` bone, goes into its box: mm)"""
    data = rig.armature.animation_data
    start = round(action.frame_range[0])
    data.action, data.action_slot = action, action.slots[0]
    grip, takes = item["grip"], item["takes"]
    count = len(item["path"])
    held = range(grip, count) if takes else range(0, grip + 1)
    (miss, miss_at), turn, (knee, knee_at), (head, head_at) = (0.0, None), 0.0, (0.0, None), (0.0, None)
    misses = []
    half = Vector(ITEM_SIZES[item["name"]]) / 2
    for t in range(count):
        evaluate(rig.scene, start + t)
        at = item["path"][t]
        if t in held:
            have = rig.bones[hand].matrix @ item["hold"]
            off = (have.translation - at.translation).length
            misses.append(round(off * 1000))
            miss, miss_at = max((miss, miss_at), (off, t))
            turn = max(turn, math.degrees(have.to_quaternion().rotation_difference(at.to_quaternion()).angle))
        inside = at.inverted()
        for side in ("l", "r"):
            p = inside @ rig.bones[f"calf_{side}"].head
            # glTF's axes in the item's frame: its size is (x, y up, z front)
            depth = min(half[i] + KNEE_RADIUS - abs(p[i]) for i in range(3))
            knee, knee_at = max((knee, knee_at), (depth, t))
        skull = rig.bones["Head"]
        p = inside @ ((skull.head + skull.tail) / 2)
        depth = min(half[i] + HEAD_RADIUS - abs(p[i]) for i in range(3))
        head, head_at = max((head, head_at), (depth, t))
    data.action = None
    rig.clear_pose()
    return {
        "gripFrame": grip,
        "holdOffMmDeg": [round(miss * 1000, 1), round(turn, 1)],
        "holdOffFrame": miss_at,
        "holdOffsMm": misses,
        "floor": [round(c, 3) for c in item["floor"].translation],
        "kneeInMm": round(max(knee, 0.0) * 1000, 1),
        "kneeInFrame": knee_at if knee > 0 else None,
        "headInMm": round(max(head, 0.0) * 1000, 1),
        "headInFrame": head_at if head > 0 else None,
    }


def sheet_props(armature, rig_json, pistol, items, made):
    """The contact sheets' props (`pistol`, an object imported from its GLB; `items`, the crate's
    and the lantern's boxes by name): a function (clip name, frame) putting the pistol in the
    holster or in the hand as the draw's and the holster's grips say, and a pick-up's or a
    put-down's item on the floor or on its path (`made`'s info), each hidden in every other clip"""
    sockets, grips = Sockets(rig_json), pistol_grips()
    carried = {name: info["item"] for name, (_, info) in made.items() if "item" in info}

    def place(clip, frame):
        pistol.hide_render = clip not in grips
        for name, box in items.items():
            box.hide_render = clip not in carried or carried[clip]["name"] != name
        if clip in carried:
            item = carried[clip]
            path = item["path"]
            items[item["name"]].matrix_world = armature.matrix_world @ path[min(frame, len(path) - 1)] @ GLTF_FROM_BLENDER
        if clip not in grips:
            return
        grip, takes = grips[clip]
        in_hand = frame >= grip if takes else frame < grip
        socket = sockets.place(WEAPON_SOCKET if in_hand else HOLSTER_SOCKET, armature.pose.bones)
        pistol.matrix_world = armature.matrix_world @ socket @ GLTF_FROM_BLENDER

    return place


def build(armature, actions, progress, rig_json):
    """The gap clips, in the table's order (p381 Phase 5; the upper-body ones, p386): `actions` the
    library's SOURCES by name, `rig_json` the UAL rigs' rig JSON (its sockets: the pistol's);
    returns the new actions and each one's check"""
    rig = Rig(armature, actions, progress, bones=UPPER_ARMS + GROUND_PLACE_BONES + PISTOL_BONES)
    sockets = Sockets(rig_json)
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
    made["Jump_Start_Running"] = running_take_off(rig, jog, rig.sources["Jump_Start"], rig.sources["Jump_Loop"])
    jump_air = rig.sources["Jump_Loop"]
    log = log_roll(rig, idle, jump_air)
    made["Tumble_Loop"] = tumble_loop(rig, log)
    made["Tumble_Start"] = tumble_start(rig, jump_air, log)
    made["GetUp_Front"] = get_up_front(rig, rig.sources["Death02"], rig.sources["Crawl_Exit"], idle)
    pistol = rig.sources["Pistol_Idle_Loop"]
    grips = pistol_grips()
    draw = pistol_draw(rig, idle, pistol, sockets, PISTOL_DRAW)
    made["Pistol_Draw"] = (draw, {"joins": [(idle.name, 0), (pistol.name, 0)], "grip": grips["Pistol_Draw"][0]})
    holster = pistol_draw(rig, idle, pistol, sockets, PISTOL_HOLSTER)[::-1]
    made["Pistol_Holster"] = (holster, {"joins": [(pistol.name, 0), (idle.name, 0)], "grip": grips["Pistol_Holster"][0]})
    made["Idle_Carry_Loop"] = idle_carry(rig, idle, rig.sources["Walk_Carry_Loop"])
    kneel, lantern = rig.sources["PickUp_Kneeling"], rig.sources["Idle_Lantern_Loop"]
    ends = {
        "Idle_Carry_Loop": made["Idle_Carry_Loop"][0][0],
        "Idle_Lantern_Loop": Frame(
            {key: lantern.value(key, lantern.start) for key in lantern.channels},
            lantern.root_at(lantern.start),
            {s: split(lantern.foot_at(s, lantern.start)) for s in SIDES},
        ),
    }
    for spec in (PICK_UP_CARRY, PICK_UP_LANTERN):
        frames, info = pick_up(rig, kneel, ends[spec.end_name], sockets, spec)
        made[spec.name] = (frames, info)
        made[spec.put_down] = put_down(frames, info, spec.end_name, kneel.name)
    clips, report = [], {}
    for name, (frames, info) in made.items():
        action = rig.bake(name, frames)
        report[action.name] = check(rig, action, info["joins"])
        if "grip" in info:
            report[action.name]["gripFrame"] = info["grip"]
            report[action.name]["gripOffMmDeg"] = grip_offset(rig, action, info["grip"], sockets)
        if "item" in info:
            report[action.name].update(item_check(rig, action, info["item"]))
        progress(f"{action.name}: { {k: v for k, v in report[action.name].items() if not k.endswith('sMs')} }")
        clips.append(action)
    # The crate's place on the right hand as the carry's pick-up holds it: the rig JSONs' `carryFrontR`
    report["sockets"] = {"carryFrontR": to_socket(made[PICK_UP_CARRY.name][1]["item"]["hold"])}
    progress(f"sockets: {report['sockets']}")
    return clips, report, made
