"""The rifle stance's clips (p404 Phase 5): our own, made by script on UAL1.blend's control rig as the
gap clips are (`gapClips.py`, `clipSynthesis.py`), the rifle's path in KayKit Character Animations
1.1's two-hand clips (CC0) their data for the shot and the reload. A module beside
buildUalHumanoid.py, which loads it (`load_sibling`) for its `rifleClips` output.

KayKit's own clips can't be retargeted as they are: its stylized rig holds the rifle at the side of
the chest with the left fist 0.29 m from the handguard, and on a human body the rifle stays off the
shoulder (p386's gate, p404 Phase 5's Grounding). What they give a human body is the rifle's path
over time and the timing.

- **The body** is Pistol_Idle_Loop's (its two-hand stance, its breath; its arms are in IK), frame
  by frame, its chest turned CHEST_TURN further right about the world's up (the left shoulder
  forward: the handguard within the left arm's reach), the neck and the head kept facing ahead,
  then pitched and rolled toward the stock (NECK_PITCH, HEAD_PITCH, HEAD_ROLL).
- **The hold** (`hold_offset`): in the body's first frame the rifle shouldered, its butt pad at the
  right shoulder's pocket (POCKET from `upperarm_r`'s head, armature space), its barrel along the
  character's forward, level, its top up; from there it rides `spine_03` (the bone the arms hang
  from), so the breath carries it.
- **KayKit's path** (`sample_kaykit`): the rifle's frame in KayKit's `chest` per frame (its
  `handslot.r`, the gun's axes in it as p386 found them, GUN_IN_SLOT), against the held aim's mean
  (Ranged_2H_Aiming's frames HELD): a move in the rifle's own frame, put on the hold by a weight
  that eases it in and out of a clip.
- **The hands** on IK to the rifle (`set_deform_hands`, the deform hands themselves): the right hand
  where the rig's `weaponR` puts the rifle's grip, the left hand's palm (the rig's `palmL`) under
  the handguard (`handguard_hold`: facing up, rolled HANDGUARD_ROLL toward the rifle's right, the
  fingers across it), the left fingers the right ones' mirrored, closed round it; on the magazine
  the left hand's `weaponL` holds it (`magazine_hold`: the fist's bar along it).
- `Rifle_Idle_Loop`: the hold over Pistol_Idle_Loop's 50 frames, KayKit's path left out (its held
  aim only sways the rifle's pitch about 2°; the chest's breath does that here).
- `Rifle_Shoot`: one shot from the hold back into it, KayKit's Ranged_2H_Shoot from its held frame
  through its kick and its recovery (SHOOT), eased out before it lowers the rifle; the chest pushed
  back by RECOIL of the kick's pitch.
- `Rifle_Reload`: KayKit's Ranged_2H_Reload (the rifle lowered, tipped down, then up) eased in and
  out of the hold (RELOAD_EASE), and the left hand's own path (RELOAD_LEFT): to the magazine, out
  with it, down to the belt where it leaves it and takes another (POUCH), back up under the well,
  the magazine seated, a hold, and back onto the handguard. Its notifies' frames are `made`'s info
  (`magOut`, `magIn`), as the shot's (`shot`).

`build` returns the clips, a report per clip (per frame: each hand's miss, each arm's reach, the
barrel's yaw and pitch, the right eye from the sight line) and what the contact sheets place the
rifle by (`made`: each clip's rifle frame per frame).
"""

import math
from collections import namedtuple

import bpy
from mathutils import Matrix, Quaternion, Vector

from clipSynthesis import CHANNEL, SIDES, Frame, Rig, compose, evaluate, local_foot, split, weighted_rotation
from gapClips import (
    FK_ARM,
    GET_UP_FOOT_LIFT,
    GET_UP_FOOT_MOVE,
    IK_SWITCH,
    Posed,
    Sockets,
    arc,
    blend_bones,
    bone_matrices,
    bone_side,
    is_finger,
    posed,
    set_deform_hands,
    set_hand_ik,
    set_rotation,
    turned_bone,
    window,
)

# The library's clips the rifle's are made from
SOURCES = ("Pistol_Idle_Loop", "Idle_Loop")
BODY, UNARMED = "Pistol_Idle_Loop", "Idle_Loop"
# KayKit's clips sampled, and its held aim: Ranged_2H_Aiming's frames once it's raised (0.4 s on)
KAYKIT_CLIPS = ("Ranged_2H_Aiming", "Ranged_2H_Shoot", "Ranged_2H_Reload")
HELD = range(12, 49)
# The gun's frame in KayKit's `handslot.r`: the barrel along the slot's +x, the top along its +y (p386)
GUN_IN_SLOT = Matrix(((0, 0, 1, 0), (0, 1, 0, 0), (-1, 0, 0, 0), (0, 0, 0, 1)))
# The body: the chest's extra turn right (about the world's up; negative is right: the character
# faces -y), the neck's and the head's pitch down and the head's roll right toward the stock
CHEST_TURN = math.radians(-20)
NECK_PITCH = math.radians(5)
HEAD_PITCH = math.radians(8)
HEAD_ROLL = math.radians(15)
# The butt pad's centre against `upperarm_r`'s head in the first frame (armature space: +x the
# character's left, -y its forward): in, forward to the front of the shoulder, a little up
POCKET = Vector((0.06, -0.07, 0.03))
# The rifle's points in its glTF frame (weaponProps.py's printout): the butt pad, the bore's line,
# the sights' tops (the line the eye looks along), the magazine's axis (its top and its bottom)
RIFLE_BUTT = Vector((0, 0.046, -0.302))
RIFLE_BORE_Y = 0.076
SIGHT_LINE = (Vector((0, 0.13, -0.05)), Vector((0, 0.13, 0.6)))
MAG_TOP, MAG_BOTTOM = Vector((0, 0.034, 0.12)), Vector((0, -0.119, 0.142))
# The left hand's hold on the handguard, by its palm (the rig's palmL: +z out of the palm, +y along
# the fingers): HANDGUARD_Z ahead of the grip, the palm against the handguard's underside
# (HANDGUARD_RADIUS from the bore, PALM_GAP clear of it), facing up rolled HANDGUARD_ROLL toward
# the rifle's right, the fingers across it to the right (the forearm comes up from the left, under it)
HANDGUARD_Z = 0.25
HANDGUARD_RADIUS = 0.026
PALM_GAP = 0.004
HANDGUARD_ROLL = math.radians(35)
# The shot: KayKit's Ranged_2H_Shoot frames from its last held frame (its frame 8, frame 0 here)
# through the kick (its frames 9-12) and the recovery, the move eased out over the last frames
# (before KayKit lowers the rifle from its frame 20); the shot's frame (the kick's start); the
# chest's push back, a share of the kick's pitch
SHOOT = range(8, 24)
SHOOT_EASE_OUT = (9, 15)
SHOT_FRAME = 1
# KayKit's kick (14° at its peak) is a chibi's: SHOOT_SCALE of it
SHOOT_SCALE = 0.6
RECOIL = 0.3
# The reload: KayKit's Ranged_2H_Reload frame for frame (48), its move eased in and out of the hold;
# only its turn (about the grip): its places are where KayKit's body holds the rifle, out of a human
# body's reach. The rifle comes in toward the body's middle and down instead (RELOAD_SHIFT, armature
# space, by the same weight), the magazine well within the left hand's reach
RELOAD = range(0, 49)
RELOAD_EASE = ((0, 8), (40, 48))
RELOAD_SHIFT = Vector((0.08, 0.0, -0.05))
# The left hand through it, by frame: on the handguard, to the magazine (its grip MAG_GRIP of the way
# down it), out along it MAG_PULL, to the belt (POUCH, armature space) and a hold there, back under
# the well, the magazine in, a hold, back onto the handguard
RELOAD_LEFT = {"leave": 6, "on_mag": 12, "out": 16, "at_pouch": 22, "leave_pouch": 26, "under_well": 32, "seated": 36, "push": 38, "on_handguard": 45}
MAG_GRIP = 0.75
MAG_PULL = 0.2
POUCH = Vector((0.15, -0.12, 1.0))
MAG_OUT_FRAME, MAG_IN_FRAME = 14, 35
# Arcs off the straight line (armature space): out to the left and down between the handguard and
# the magazine, out to the left on the way to the belt and back
ARC_TO_MAG = Vector((0.04, 0.0, -0.03))
ARC_TO_POUCH = Vector((0.06, 0.0, 0.0))
# The right eye in the `Head` bone's rest (armature space): to the right of its head, forward and up
EYE_FROM_HEAD = Vector((-0.032, -0.085, 0.1))
# The aim's poses (the graph's rifleAim blends them over aimPitch against the neutral): the hold's
# first frame with the barrel pitched AIM_PITCH down and up, the chest taking AIM_CHEST of it (about
# its own head) and the rifle the rest about its butt, the neck AIM_NECK and the head all of it (the
# cheek stays on the stock); AIM_FRAMES frames each, as the library's pistol poses are
AIM_PITCH = math.radians(80)
AIM_CHEST, AIM_NECK = 0.5, 0.75
AIM_FRAMES = 6
# The rifle slung on the back (`rifleBack`, a socket on spine_03): flat against it, its grip by the
# right hip at RIFLE_BACK_GRIP (x, z in armature space at Idle_Loop's first frame; its depth the
# mesh's back there and BACK_CLEARANCE), its barrel up over the left shoulder blade along
# RIFLE_BACK_BARREL (in the body's frontal plane, then leaned back to clear the back's surface
# BACK_ALONG along it), its top toward the left hip (so its grip points up and right, where the hand
# comes from)
RIFLE_BACK_GRIP = (-0.15, 1.08)
RIFLE_BACK_BARREL = Vector((0.55, 0.0, 0.83)).normalized()
RIFLE_BACK_TOP = Vector((0.83, 0.0, -0.55)).normalized()
BACK_CLEARANCE = 0.035
BACK_ALONG = 0.45
# The surface search: the mesh's vertices within this of a point's x and z
BACK_PROBE = 0.04
# The draw and the holster, as Pistol_Draw's (gapClips.py): from Idle_Loop's first frame the right
# arm into IK and its hand to the slung rifle's grip, a hold, the rifle pulled RIFLE_PULL off the back
# (out of the sling: out to the right, back and up, armature space; along its barrel would take the
# grip down out of the arm's reach), then lifted on an arc (RIFLE_ARC off the straight line: out to
# the right, forward and up) into the hold, the left arm into IK and its hand onto the handguard over the
# lift's second half; the body blending into the hold's from the grip on. Each in frames.
DrawTiming = namedtuple("DrawTiming", "reach hold pull lift")
RIFLE_DRAW = DrawTiming(reach=12, hold=2, pull=5, lift=18)
RIFLE_HOLSTER = DrawTiming(reach=14, hold=3, pull=6, lift=20)
RIFLE_PULL = Vector((-1.0, 0.3, 0.3)).normalized() * 0.08
RIFLE_ARC = Vector((-0.2, -0.1, 0.1))
# The right hand's way back to the grip: out and back off the straight line
REACH_ARC = Vector((-0.06, 0.06, 0.0))
IK_FRAMES = 4
FINGER_FRAMES = 4
WEAPON_R, WEAPON_L, PALM_L = "weaponR", "weaponL", "palmL"


def mean_matrix(matrices):
    position = sum((m.translation for m in matrices), Vector()) / len(matrices)
    rotation = weighted_rotation([(m.to_quaternion(), 1.0) for m in matrices])
    return compose(position, rotation)


def sample_kaykit(path, progress):
    """KayKit's KAYKIT_CLIPS from its glTF (`path`), each frame the rifle's move against the held
    aim's mean (a matrix in the rifle's frame); everything the import made removed again, so the
    export takes none of it"""
    scene = bpy.context.scene
    objects, actions = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=path, guess_original_bind_pose=False, import_scene_as_collection=False)
    new = [o for o in bpy.data.objects if o not in objects]
    armature = next(o for o in new if o.type == "ARMATURE")
    found = {a.name: a for a in bpy.data.actions if a not in actions}
    data = armature.animation_data or armature.animation_data_create()
    for track in list(data.nla_tracks):
        data.nla_tracks.remove(track)
    frames = {}
    for name in KAYKIT_CLIPS:
        action = found[name]
        data.action, data.action_slot = action, action.slots[0]
        for bone in armature.pose.bones:
            bone.matrix_basis = Matrix()
        start, end = (round(f) for f in action.frame_range)
        sampled = []
        for f in range(start, end + 1):
            evaluate(scene, f)
            bones = armature.pose.bones
            sampled.append(bones["chest"].matrix.inverted() @ bones["handslot.r"].matrix @ GUN_IN_SLOT)
        frames[name] = sampled
    data.action = None
    armature_data = armature.data
    for obj in new:
        bpy.data.objects.remove(obj)
    bpy.data.armatures.remove(armature_data)
    for action in found.values():
        bpy.data.actions.remove(action)
    reference = mean_matrix([frames["Ranged_2H_Aiming"][f] for f in HELD]).inverted()
    moves = {name: [reference @ m for m in sampled] for name, sampled in frames.items()}
    for name, sampled in moves.items():
        progress(f"KayKit {name}: {len(sampled)} frames, the barrel's pitch against the held aim {[round(pitch_of(m), 1) for m in sampled[::4]]}")
    return moves


def pitch_of(move):
    """A move's barrel pitch in its rifle's frame (degrees, up positive)"""
    z = move.col[2].xyz.normalized()
    return math.degrees(math.asin(max(-1.0, min(1.0, z.y))))


def weighted(move, weight, turn_only=False):
    """`move` (a matrix) a `weight` of the way from none; its turn alone with `turn_only`"""
    position, rotation = split(move)
    return compose(Vector() if turn_only else position * weight, Quaternion().slerp(rotation, weight))


def world_turn(rig, values, bone, rotation):
    """`values` with `bone` turned by `rotation` about its head in armature space, its children
    carried"""
    posed(rig, values, Matrix())
    q = rig.bones[bone].matrix.to_quaternion()
    rig.clear_pose()
    turned_bone(rig, values, bone, q.inverted() @ rotation @ q)


def set_world_rotation(rig, values, bone, rotation):
    """`values` with `bone`'s armature-space rotation set to `rotation`, its head where it is"""
    posed(rig, values, Matrix())
    target = Matrix.Translation(rig.bones[bone].matrix.translation) @ rotation.to_matrix().to_4x4()
    set_rotation(values, bone, rig.local(bone, target).to_quaternion().normalized())
    rig.clear_pose()


def mirrored_name(bone):
    return bone.replace(".R", ".L")


def mirror_fingers(values):
    """The left fingers' channels set to the right ones' mirrored through the rig's x (Blender's pose
    flip: a location's x, a rotation's y and z negated)"""
    for (path, index), value in list(values.items()):
        bone, prop, custom = CHANNEL.match(path).groups()
        if not is_finger(bone) or bone_side(bone) != "R" or not prop:
            continue
        flip = 1.0
        if prop == "location" and index == 0:
            flip = -1.0
        elif prop == "rotation_quaternion" and index in (2, 3):
            flip = -1.0
        elif prop == "rotation_euler" and index in (1, 2):
            flip = -1.0
        key = (path.replace(f'"{bone}"', f'"{mirrored_name(bone)}"'), index)
        if key in values:
            values[key] = value * flip


def body(rig, source, frame, recoil=0.0, pitch=0.0):
    """The body at `source`'s `frame` (its channels) with the chest turned, pushed back `recoil`
    radians, and the neck and the head toward the stock; `pitch` (radians, up positive) the aim's:
    the chest's share and the neck's and the head's"""
    values = {key: source.value(key, frame) for key in source.channels}
    before = bone_matrices(rig, values, Matrix(), ("neck", "head"))
    turn = Quaternion((0, 0, 1), CHEST_TURN)
    if recoil or pitch:
        turn = Quaternion((1, 0, 0), -recoil - AIM_CHEST * pitch) @ turn
    world_turn(rig, values, "chest", turn)
    neck = Quaternion((1, 0, 0), NECK_PITCH - AIM_NECK * pitch)
    set_world_rotation(rig, values, "neck", neck @ before["neck"].to_quaternion())
    tilt = Quaternion((1, 0, 0), HEAD_PITCH - pitch) @ Quaternion((0, -1, 0), HEAD_ROLL)
    set_world_rotation(rig, values, "head", tilt @ before["head"].to_quaternion())
    mirror_fingers(values)
    return values


def rifle_axes(position):
    """The rifle along the character's forward (-y), level, its top up, its origin at `position`"""
    x, y, z = Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, -1, 0))
    m = Matrix((x, y, z)).transposed().to_4x4()
    m.translation = position
    return m


def hold_offset(rig, source):
    """The rifle shouldered in the body's first frame, as an offset from `spine_03`"""
    values = body(rig, source, source.start)
    found = bone_matrices(rig, values, Matrix(), ("spine_03", "upperarm_r"))
    butt = found["upperarm_r"].translation + POCKET
    rifle = rifle_axes(Vector())
    rifle.translation = butt - rifle.to_3x3() @ RIFLE_BUTT
    return found["spine_03"].inverted() @ rifle


def handguard_hold():
    """palmL's frame on the handguard, in the rifle's frame"""
    roll = Quaternion((0, 0, 1), HANDGUARD_ROLL)
    normal, fingers = roll @ Vector((0, 1, 0)), roll @ Vector((-1, 0, 0))
    m = Matrix((fingers.cross(normal), fingers, normal)).transposed().to_4x4()
    m.translation = Vector((0, RIFLE_BORE_Y, HANDGUARD_Z)) - normal * (HANDGUARD_RADIUS + PALM_GAP)
    return m


def magazine_hold(down):
    """weaponL's frame on the magazine, `down` metres out of the well, in the rifle's frame: the
    fist's bar along it (up toward the rifle), the forearm side across from the rifle's left"""
    axis = (MAG_TOP - MAG_BOTTOM).normalized()
    across = Vector((-1, 0, 0))
    across = (across - axis * across.dot(axis)).normalized()
    m = Matrix((axis.cross(across), axis, across)).transposed().to_4x4()
    m.translation = MAG_TOP.lerp(MAG_BOTTOM, MAG_GRIP) - axis * down
    return m


def between(a, b, k, bulge=None):
    """`k` (0 to 1, already eased) of the way from matrix `a` to `b` (armature space), on an arc
    whose middle is `bulge` off the straight line"""
    (pa, qa), (pb, qb) = split(a), split(b)
    position = pa.lerp(pb, k)
    if bulge is not None:
        position = position + bulge * (4 * k * (1 - k))
    return compose(position, qa.slerp(qb, k))


def eased(t, start, end):
    """0 before frame `start`, 1 after `end`, smootherstep between"""
    return window(t, start, end)


def reload_left(t, rifle, pouch, hands):
    """The left hand's matrix (armature space) at reload frame `t`, the rifle at `rifle`; `pouch`
    the hand's at the belt (set the first time it gets there)"""
    p = RELOAD_LEFT
    guard = hands.on_handguard(rifle)
    seated, below = hands.on_magazine(rifle, 0.0), hands.on_magazine(rifle, MAG_PULL)
    if t <= p["leave"]:
        return guard
    if t <= p["on_mag"]:
        return between(guard, seated, eased(t, p["leave"], p["on_mag"]), ARC_TO_MAG)
    if t <= p["out"]:
        return between(seated, below, eased(t, p["on_mag"], p["out"]))
    if t <= p["at_pouch"]:
        return between(below, pouch, eased(t, p["out"], p["at_pouch"]), ARC_TO_POUCH)
    if t <= p["leave_pouch"]:
        return pouch
    if t <= p["under_well"]:
        return between(pouch, below, eased(t, p["leave_pouch"], p["under_well"]), ARC_TO_POUCH)
    if t <= p["seated"]:
        return between(below, seated, eased(t, p["under_well"], p["seated"]))
    if t <= p["push"]:
        return seated
    return between(seated, guard, eased(t, p["push"], p["on_handguard"]), ARC_TO_MAG)


class Hands:
    """The rig's hand sockets (weaponR, weaponL) and the IK controls' places on the deform hands"""

    def __init__(self, rig, sockets):
        for name, bone in ((WEAPON_R, "hand_r"), (WEAPON_L, "hand_l")):
            if sockets.bone(name) != bone:
                raise SystemExit(f"{name} isn't on {bone}")
        if sockets.bone(PALM_L) != "hand_l":
            raise SystemExit(f"{PALM_L} isn't on hand_l")
        self.weapon = {"R": sockets.offset(WEAPON_R), "L": sockets.offset(WEAPON_L)}
        self.palm = sockets.offset(PALM_L)
        rest = rig.armature.data.bones
        self.ik_offset = {s: rest[f"hand_{s.lower()}"].matrix_local.inverted() @ rest[f"hand_ik.{s}"].matrix_local for s in SIDES}
        self.arm = {
            s: (rest[f"lowerarm_{s.lower()}"].head_local - rest[f"upperarm_{s.lower()}"].head_local).length
            + (rest[f"hand_{s.lower()}"].head_local - rest[f"lowerarm_{s.lower()}"].head_local).length
            for s in SIDES
        }
        head = rest["Head"].matrix_local
        self.eye = head.inverted() @ (head.translation + EYE_FROM_HEAD)

    def on_handguard(self, rifle):
        """The left hand's matrix with its palm on the handguard"""
        return rifle @ handguard_hold() @ self.palm.inverted()

    def on_magazine(self, rifle, down):
        """The left hand's matrix with weaponL on the magazine `down` out of the well"""
        return rifle @ magazine_hold(down) @ self.weapon["L"].inverted()

    def on_grip(self, rifle):
        """The right hand's matrix with weaponR on the rifle's grip"""
        return rifle @ self.weapon["R"].inverted()

    def place(self, rig, values, rifle, left, right=None, settled=("R", "L")):
        """`values` with the right hand at `right` (on the rifle's grip when None) and the left hand at
        `left` (armature space): the `settled` sides' deform hands exactly (`set_deform_hands`), the
        others' IK controls there (`set_hand_ik`: an arm switching into IK); returns the values and
        the frame's figures"""
        hands = {"R": right if right is not None else self.on_grip(rifle), "L": left}
        targets = {s: hand @ self.ik_offset[s] for s, hand in hands.items()}
        loose = {s: m for s, m in targets.items() if s not in settled}
        if loose:
            values = set_hand_ik(rig, values, Matrix(), loose)
        exact = {s: m for s, m in targets.items() if s in settled}
        if exact:
            values = set_deform_hands(rig, values, Matrix(), exact, self.ik_offset)
        names = ("hand_r", "hand_l", "upperarm_r", "upperarm_l", "Head")
        have = bone_matrices(rig, values, Matrix(), names)
        figures = {}
        for s in SIDES:
            hand = have[f"hand_{s.lower()}"]
            want = targets[s] @ self.ik_offset[s].inverted()
            figures[f"miss{s}"] = round((hand.translation - want.translation).length * 1000, 1)
            figures[f"turn{s}"] = round(math.degrees(hand.to_quaternion().rotation_difference(want.to_quaternion()).angle), 1)
            figures[f"reach{s}"] = round((hand.translation - have[f"upperarm_{s.lower()}"].translation).length / self.arm[s], 3)
        z = rifle.col[2].xyz.normalized()
        figures["yaw"] = round(math.degrees(math.atan2(-z.x, -z.y)), 1)
        figures["pitch"] = round(math.degrees(math.asin(max(-1.0, min(1.0, z.z)))), 1)
        eye = rifle.inverted() @ (have["Head"] @ self.eye)
        a, b = SIGHT_LINE
        along = (eye - a).dot((b - a).normalized())
        off = eye - (a + (b - a).normalized() * along)
        # The eye over the sight line and to its side (the rifle's left positive), mm
        figures["eye"] = [round(off.y * 1000), round(off.x * 1000)]
        return values, figures


def clip(rig, source, hands, hold, name, frames, move_at, weight_at, recoil_at, left_at, shift=None):
    """A clip's frames: the body at each of `frames` (source frames), the rifle on `spine_03` by
    `hold` and KayKit's move (`move_at(t)` weighted `weight_at(t)`; with a `shift`, its turn alone
    and the rifle moved `shift` in armature space by that weight), the chest pushed back
    `recoil_at(t)`, the left hand at `left_at(t, rifle)`"""
    made, rifles, report = [], [], []
    for t, frame in enumerate(frames):
        weight = weight_at(t)
        move = weighted(move_at(t), weight, turn_only=shift is not None)
        values = body(rig, source, frame, recoil_at(t, move))
        spine = bone_matrices(rig, values, Matrix(), ("spine_03",))["spine_03"]
        rifle = spine @ hold @ move
        if shift is not None:
            rifle = Matrix.Translation(shift * weight) @ rifle
        values, figures = hands.place(rig, values, rifle, left_at(t, rifle))
        feet = {s: split(local_foot(source, s, frame)) for s in SIDES}
        made.append(Frame(values, Matrix(), feet))
        rifles.append(rifle)
        report.append(figures)
    rig.progress(f"{name}: {len(made)} frames")
    return made, rifles, report


def aim_pose(rig, source, hands, hold, pitch):
    """An aim pose (AIM_FRAMES alike): the hold's first frame with the barrel at `pitch` (radians, up
    positive), the chest's share about its own head and the rest turned about the rifle's butt"""
    values = body(rig, source, source.start, pitch=pitch)
    spine = bone_matrices(rig, values, Matrix(), ("spine_03",))["spine_03"]
    rifle = spine @ hold
    have = math.asin(max(-1.0, min(1.0, rifle.col[2].xyz.normalized().z)))
    butt = rifle @ RIFLE_BUTT
    # About the rifle's +x (its left) a positive angle turns the barrel down
    turn = Quaternion(rifle.col[0].xyz.normalized(), have - pitch).to_matrix().to_4x4()
    rifle = Matrix.Translation(butt) @ turn @ Matrix.Translation(-butt) @ rifle
    values, figures = hands.place(rig, values, rifle, hands.on_handguard(rifle))
    feet = {s: split(local_foot(source, s, source.start)) for s in SIDES}
    return [Frame(values, Matrix(), feet)] * AIM_FRAMES, [rifle] * AIM_FRAMES, [figures] * AIM_FRAMES


def slung_rifle(rig, idle, mesh):
    """The rifle on the back (`rifleBack`) as an offset from spine_03: placed at `idle`'s first frame
    against `mesh`'s back (its posed vertices)"""
    values = {key: idle.value(key, idle.start) for key in idle.channels}
    posed(rig, values, Matrix())
    evaluated = mesh.evaluated_get(bpy.context.evaluated_depsgraph_get())
    data = evaluated.to_mesh()
    to_armature = rig.armature.matrix_world.inverted() @ mesh.matrix_world
    points = [to_armature @ v.co for v in data.vertices]
    evaluated.to_mesh_clear()
    spine = rig.bones["spine_03"].matrix.copy()
    rig.clear_pose()

    def back(x, z):
        near = [p.y for p in points if abs(p.x - x) < BACK_PROBE and abs(p.z - z) < BACK_PROBE]
        if not near:
            raise SystemExit(f"rifleBack: no vertex of {mesh.name} near x {x:.2f}, z {z:.2f}")
        return max(near)

    x, z = RIFLE_BACK_GRIP
    grip = Vector((x, back(x, z) + BACK_CLEARANCE, z))
    along = grip + RIFLE_BACK_BARREL * BACK_ALONG
    along.y = back(along.x, along.z) + BACK_CLEARANCE
    barrel = (along - grip).normalized()
    top = (RIFLE_BACK_TOP - barrel * RIFLE_BACK_TOP.dot(barrel)).normalized()
    rifle = Matrix((top.cross(barrel), top, barrel)).transposed().to_4x4()
    rifle.translation = grip
    return spine.inverted() @ rifle


def fk_hands(rig, values):
    """The deform hands where the FK arms put them (both switches at FK)"""
    fk = dict(values)
    for side in SIDES:
        fk[(f'pose.bones["upper_arm_parent.{side}"]["{IK_SWITCH}"]', 0)] = 1.0
    found = bone_matrices(rig, fk, Matrix(), ("hand_r", "hand_l"))
    return {"R": found["hand_r"], "L": found["hand_l"]}


def draw_count(timing):
    return sum(timing) + 1


def rifle_draw(rig, idle, source, hands, hold, back, timing):
    """`Rifle_Draw`'s frames (`timing` a DrawTiming), as Pistol_Draw's are made: from `idle`'s first
    frame into the hold's (the body `source`'s first frame with `body`'s changes). The right arm into
    IK while its target is where the FK hand is, its hand to the slung rifle's grip (spine_03 by
    `back`, followed as the chest moves), a hold, the rifle pulled off the back, then lifted
    on an arc into the hold; the left arm into IK as its hand starts for the handguard (the lift's
    second half), from where its FK hand is. The channels blend by bone (`blend_bones`): the FK arms
    stay the idle's, the right fingers close before the grip, the left ones and the shoulders move
    over the lift, the rest from the grip on; the feet with the body"""
    reach, held, pull, lift = timing
    grip_end, out = reach + held, reach + held + pull
    count = draw_count(timing)
    end = count - 1
    meet = out + lift // 2
    target_values = body(rig, source, source.start)
    target = Posed(BODY, target_values)
    aim = bone_matrices(rig, target_values, Matrix(), ("spine_03",))["spine_03"] @ hold
    start_feet = {s: split(local_foot(idle, s, idle.start)) for s in SIDES}
    end_feet = {s: split(local_foot(source, s, source.start)) for s in SIDES}
    switches = {s: (f'pose.bones["upper_arm_parent.{s}"]["{IK_SWITCH}"]', 0) for s in SIDES}

    def weight_of(t):
        def weight(bone):
            if bone in FK_ARM:
                return 0.0
            side = bone_side(bone)
            if is_finger(bone):
                return window(t, reach - FINGER_FRAMES, reach) if side == "R" else window(t, meet, end)
            if side and bone.startswith(("shoulder", "upper_arm_ik", "upper_arm_parent")):
                return window(t, out, end)
            return window(t, reach, end)

        return weight

    frames, rifles, report = [], [], []
    pulled, reach_from, meet_from = None, None, None
    for t in range(count):
        values = blend_bones(rig, idle, idle.start, target, 0, weight_of(t))
        values[switches["R"]] = 1 - window(t, 0, IK_FRAMES)
        values[switches["L"]] = 1 - window(t, meet - IK_FRAMES, meet)
        fk = fk_hands(rig, values)
        if reach_from is None:
            reach_from = fk["R"]
        slung = bone_matrices(rig, values, Matrix(), ("spine_03",))["spine_03"] @ back
        if t <= grip_end:
            rifle = slung
            right = between(reach_from, hands.on_grip(slung), window(t, 0, reach), REACH_ARC) if t <= reach else None
        elif t <= out:
            rifle = Matrix.Translation(RIFLE_PULL * window(t, grip_end, out)) @ slung
            right = None
            if t == out:
                pulled = rifle.copy()
        else:
            rifle = between(pulled, aim, window(t, out, end), RIFLE_ARC)
            right = None
        if t < meet - IK_FRAMES:
            left = fk["L"]
        else:
            if meet_from is None:
                meet_from = fk["L"]
            left = between(meet_from, hands.on_handguard(rifle), window(t, meet, end))
        settled = ("R",) if t >= IK_FRAMES else ()
        settled += ("L",) if t >= meet else ()
        values, figures = hands.place(rig, values, rifle, left, right, settled)
        w = window(t, reach, end)
        feet = {}
        for s in SIDES:
            (p0, q0), (p1, q1) = start_feet[s], end_feet[s]
            position = p0.lerp(p1, w)
            if (p1 - p0).length > GET_UP_FOOT_MOVE:
                position.z += GET_UP_FOOT_LIFT * math.sin(math.pi * w)
            feet[s] = (position, q0.slerp(q1, w))
        frames.append(Frame(values, Matrix(), feet))
        rifles.append(rifle)
        report.append(figures)
    return frames, rifles, report


def summary(report):
    """The largest of each figure over a clip's frames"""
    keys = [k for k in report[0] if k != "eye"]
    out = {k: max(f[k] for f in report) for k in keys if not k.startswith(("yaw", "pitch"))}
    for k in ("yaw", "pitch"):
        out[k] = [min(f[k] for f in report), max(f[k] for f in report)]
    out["eye"] = [[min(f["eye"][i] for f in report), max(f["eye"][i] for f in report)] for i in range(2)]
    return out


def build(armature, mesh, actions, progress, rig_json, kaykit):
    """The rifle clips: `actions` the library's SOURCES by name, `rig_json` the UAL rigs' (their
    weaponR, weaponL and palmL), `kaykit` `sample_kaykit`'s moves, `mesh` the character the slung
    rifle is placed against; returns the actions, the report and `made` (each clip's rifle per frame,
    the hold, the handguard's hold, the slung rifle's offset from spine_03)"""
    rig = Rig(armature, actions, progress)
    source, idle = rig.sources[BODY], rig.sources[UNARMED]
    hands = Hands(rig, Sockets(rig_json))
    hold = hold_offset(rig, source)
    none = Matrix()
    guard = lambda t, rifle: hands.on_handguard(rifle)  # noqa: E731
    still = lambda t, move: 0.0  # noqa: E731
    made = {}
    idle_frames = list(range(source.start, source.end + 1))
    made["Rifle_Idle_Loop"] = clip(rig, source, hands, hold, "Rifle_Idle_Loop", idle_frames, lambda t: none, lambda t: 0.0, still, guard) + ({},)
    # Its moves from its first frame: the clip starts on the hold
    shoot_from = kaykit["Ranged_2H_Shoot"][SHOOT[0]].inverted()
    shoot = [shoot_from @ m for m in kaykit["Ranged_2H_Shoot"]]

    def kick(t, move):
        return RECOIL * math.radians(max(pitch_of(move), 0.0))

    made["Rifle_Shoot"] = clip(
        rig,
        source,
        hands,
        hold,
        "Rifle_Shoot",
        list(range(source.start, source.start + len(SHOOT))),
        lambda t: shoot[SHOOT[t]],
        lambda t: SHOOT_SCALE * (1 - window(t, *SHOOT_EASE_OUT)),
        kick,
        guard,
    ) + ({"shot": SHOT_FRAME},)
    reload = kaykit["Ranged_2H_Reload"]
    (in0, in1), (out0, out1) = RELOAD_EASE
    pouch = {}

    def reload_hand(t, rifle):
        if "at" not in pouch and t >= RELOAD_LEFT["out"]:
            pouch["at"] = compose(POUCH, hands.on_magazine(rifle, MAG_PULL).to_quaternion())
        return reload_left(t, rifle, pouch.get("at"), hands)

    made["Rifle_Reload"] = clip(
        rig,
        source,
        hands,
        hold,
        "Rifle_Reload",
        list(range(source.start, source.start + len(RELOAD))),
        lambda t: reload[RELOAD[t]],
        lambda t: window(t, in0, in1) * (1 - window(t, out0, out1)),
        still,
        reload_hand,
        RELOAD_SHIFT,
    ) + ({"magOut": MAG_OUT_FRAME, "magIn": MAG_IN_FRAME},)
    for name, pitch in (("Rifle_Aim_Down", -AIM_PITCH), ("Rifle_Aim_Neutral", 0.0), ("Rifle_Aim_Up", AIM_PITCH)):
        made[name] = aim_pose(rig, source, hands, hold, pitch) + ({},)
        progress(f"{name}: {AIM_FRAMES} frames")
    back = slung_rifle(rig, idle, mesh)
    draw = rifle_draw(rig, idle, source, hands, hold, back, RIFLE_DRAW)
    made["Rifle_Draw"] = draw + ({"grip": RIFLE_DRAW.reach},)
    holster = rifle_draw(rig, idle, source, hands, hold, back, RIFLE_HOLSTER)
    made["Rifle_Holster"] = tuple(part[::-1] for part in holster) + ({"grip": draw_count(RIFLE_HOLSTER) - 1 - RIFLE_HOLSTER.reach},)
    progress(f"Rifle_Draw: {len(draw[0])} frames, Rifle_Holster: {len(holster[0])}")
    clips, report, rifles = [], {}, {}
    for name, (frames, rifle, figures, notifies) in made.items():
        action = rig.bake(name, frames)
        clips.append(action)
        report[name] = {"summary": summary(figures), "notifies": notifies, "frames": figures}
        rifles[name] = rifle
        progress(f"{name}: {report[name]['summary']}")
    return clips, report, {"rifles": rifles, "hold": hold, "handguard": handguard_hold(), "rifleBack": back}
