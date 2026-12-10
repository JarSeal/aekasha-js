"""The robotic arm with a claw (p381 Phase 4 step 1), `buildAnimationTests.py`'s `arm` output: the
rigid skinning test, and p400's first IK chain.

- **The rig** (`BONES`, armature space: +Z up, the front -Y, the engine's +z): `base` (the pedestal,
  never keyed) -> `turret` (yaw) -> `arm1` (the shoulder's pitch) -> `arm2` (the elbow's) -> `arm3`
  (the forearm's roll) -> `wrist` (pitch, and the claw's roll about its own axis: `YXZ`) ->
  `finger_l`, `finger_r` (the claw: each swings about the wrist's depth axis). At rest the arm
  stands straight up, every bone along +Z (a robot's zero pose), so each pitch joint turns about
  +X (positive tips forward), the yaw and the rolls about the bone, the fingers about -Y
  (positive moves a finger's tip towards -X: closes the left one, opens the right one).
- **The mesh:** a part per bone, every vertex weighted wholly to its part's bone (rigid: one
  influence), one material whose colour is the vertex colours (one draw): navy housings and
  hubs, slate links, cyan hooks on the claw and a cyan lamp on the turret's front (the facing).
- **The clips** are poses keyed per joint (Bezier between keys, the exporter samples every frame):
  each key's pose solved for a grip point (`solve`: the point between the hooks, the claw pointing
  straight down) by the arm's planar two-link IK, so `check_clips` can confirm the claw reaches
  each target. `Idle_Loop` (a ready pose and a servo's small drift), `Reach_Grab` (from ready,
  opens, reaches down, closes) and `PickPlace_Loop` (picks on the left, turns, places on the right
  with the claw rolled 90°, returns); a loop's last frame repeats its first.
"""

import math

import bpy
from mathutils import Vector

from modelParts import CYAN, NAVY, SLATE, Mesh, create_armature, create_mesh_object, linear_rgba, loft, skin

SHOULDER_Z = 0.30
ELBOW_Z = 0.95
WRIST_Z = 1.62
# The grip point, between the hooks, from the wrist's pivot along the claw
GRIP = 0.24

BONES = (
    ("base", (0, 0, 0), (0, 0, 0.12), None),
    ("turret", (0, 0, 0.12), (0, 0, SHOULDER_Z), "base"),
    ("arm1", (0, 0, SHOULDER_Z), (0, 0, ELBOW_Z), "turret"),
    ("arm2", (0, 0, ELBOW_Z), (0, 0, 1.50), "arm1"),
    ("arm3", (0, 0, 1.50), (0, 0, WRIST_Z), "arm2"),
    ("wrist", (0, 0, WRIST_Z), (0, 0, 1.72), "arm3"),
    ("finger_l", (0.05, 0, 1.72), (0.05, 0, 1.86), "wrist"),
    ("finger_r", (-0.05, 0, 1.72), (-0.05, 0, 1.86), "wrist"),
)
# The links between the pitch joints: the shoulder to the elbow, the elbow to the wrist's pivot
L1 = ELBOW_Z - SHOULDER_Z
L2 = WRIST_Z - ELBOW_Z

# The claw's finger angles (radians, the left finger's; the right one mirrors it): closed holds a
# part about 2 cm across between the hooks
OPEN = math.radians(-15)
REST = 0.0
CLOSED = math.radians(5)


def build_mesh():
    """Every part, weighted wholly to its bone"""
    mesh = Mesh()
    slate, navy, cyan = linear_rgba(SLATE), linear_rgba(NAVY), linear_rgba(CYAN)
    fwd, up_z = Vector((0, -1, 0)), Vector((0, 0, 1))

    def v(x, y, z):
        return Vector((x, y, z))

    def cylinder(bone, a, b, radius, color, up=fwd, sides=16):
        loft(mesh, a, b, [(0, radius, radius), (1, radius, radius)], {bone: 1.0}, color, up, sides=sides, flat=True)

    def box(bone, a, b, profile, color, up=fwd):
        loft(mesh, a, b, profile, {bone: 1.0}, color, up, square=True)

    # The pedestal: a navy plate, a slate column
    cylinder("base", v(0, 0, 0), v(0, 0, 0.045), 0.26, navy)
    loft(mesh, v(0, 0, 0.045), v(0, 0, 0.12), [(0, 0.18, 0.18), (1, 0.15, 0.15)], {"base": 1.0}, slate, fwd, sides=16, flat=True)
    # The turret: a drum, the shoulder's yoke, the lamp at its front
    cylinder("turret", v(0, 0, 0.12), v(0, 0, 0.22), 0.16, navy)
    for s in (1, -1):
        box("turret", v(s * 0.115, 0, 0.19), v(s * 0.115, 0, 0.37), [(0, 0.018, 0.07), (1, 0.018, 0.06)], slate)
    box("turret", v(0, -0.15, 0.17), v(0, -0.175, 0.17), [(0, 0.04, 0.02), (1, 0.04, 0.02)], cyan, up=up_z)
    # The upper arm: the shoulder's hub, the link, the elbow's hub
    cylinder("arm1", v(-0.095, 0, SHOULDER_Z), v(0.095, 0, SHOULDER_Z), 0.085, navy)
    box("arm1", v(0, 0, SHOULDER_Z), v(0, 0, ELBOW_Z), [(0, 0.05, 0.065), (1, 0.045, 0.055)], slate)
    cylinder("arm1", v(-0.08, 0, ELBOW_Z), v(0.08, 0, ELBOW_Z), 0.075, navy)
    # The forearm's link, its rolling end and the wrist's hub
    box("arm2", v(0, 0, ELBOW_Z), v(0, 0, 1.50), [(0, 0.042, 0.05), (1, 0.034, 0.04)], slate)
    cylinder("arm3", v(0, 0, 1.48), v(0, 0, WRIST_Z), 0.045, navy, sides=12)
    cylinder("arm3", v(-0.055, 0, WRIST_Z), v(0.055, 0, WRIST_Z), 0.042, navy, sides=12)
    # The claw: a palm widening from the hub, two fingers, their hooks turned inward
    box("wrist", v(0, 0, WRIST_Z), v(0, 0, 1.73), [(0, 0.03, 0.025), (0.35, 0.075, 0.035), (1, 0.075, 0.035)], slate)
    for s, name in ((1, "finger_l"), (-1, "finger_r")):
        box(name, v(s * 0.05, 0, 1.72), v(s * 0.05, 0, 1.85), [(0, 0.012, 0.028), (1, 0.01, 0.024)], slate)
        box(name, v(s * 0.062, 0, 1.86), v(s * 0.022, 0, 1.86), [(0, 0.014, 0.024), (1, 0.012, 0.022)], cyan)
    return mesh


def create(armature_name, mesh_name):
    """The armature and its rigidly skinned mesh; returns (armature, mesh, triangles)"""
    armature = create_armature(armature_name, BONES)
    # The wrist rolls about its own axis, then pitches
    armature.pose.bones["wrist"].rotation_mode = "YXZ"
    built = build_mesh()
    mesh, triangles = create_mesh_object(mesh_name, built, "M_RoboticArm", roughness=0.45)
    skin(mesh, armature, built.weights)
    return armature, mesh, triangles


def solve(yaw, reach, height, grip, wrist_roll=0.0, arm3_roll=0.0):
    """The pose whose grip point is `reach` m in front of the turret's axis (turned `yaw` degrees,
    positive towards +X) at `height` m, the claw pointing down (the elbow up); `grip` the left
    finger's angle; the rolls in degrees. A pose: {bone: (x, y, z)} Euler angles."""
    dx, dz = reach, height + GRIP - SHOULDER_Z
    d = math.hypot(dx, dz)
    cos_elbow = (d * d - L1 * L1 - L2 * L2) / (2 * L1 * L2)
    if not -1 <= cos_elbow <= 1:
        raise SystemExit(f"The arm can't reach {reach} m at {height} m")
    elbow = math.acos(cos_elbow)
    shoulder = math.atan2(dx, dz) - math.atan2(L2 * math.sin(elbow), L1 + L2 * math.cos(elbow))
    wrist = math.pi - shoulder - elbow
    return {
        "turret": (0, math.radians(yaw), 0),
        "arm1": (shoulder, 0, 0),
        "arm2": (elbow, 0, 0),
        "arm3": (0, math.radians(arm3_roll), 0),
        "wrist": (wrist, math.radians(wrist_roll), 0),
        "finger_l": (0, 0, grip),
        "finger_r": (0, 0, -grip),
    }


def target(yaw, reach, height, *_):
    """`solve`'s grip point in armature space"""
    a = math.radians(yaw)
    return Vector((reach * math.sin(a), -reach * math.cos(a), height))


# The ready pose: the claw over a point in front, at the height of a table
READY = (0, 0.55, 0.75, REST)
PICK = (50, 0.8, 0.06)
PLACE = (-50, 0.7, 0.10)

# Each clip: (frame, `solve`'s arguments); a loop's last key repeats its first
CLIPS = {
    "Idle_Loop": (
        (0, READY),
        (40, (4, 0.57, 0.77, math.radians(2), 0, 3)),
        (80, (-3, 0.53, 0.74, math.radians(-2), 0, -2)),
        (120, READY),
    ),
    "Reach_Grab": (
        (0, READY),
        (15, (0, 0.62, 0.55, OPEN)),
        (45, (0, 0.85, 0.06, OPEN)),
        (52, (0, 0.85, 0.06, OPEN)),
        (62, (0, 0.85, 0.06, CLOSED)),
        (75, (0, 0.85, 0.06, CLOSED)),
    ),
    "PickPlace_Loop": (
        (0, READY),
        (25, (PICK[0], PICK[1], 0.35, OPEN)),
        (45, (*PICK, OPEN)),
        (52, (*PICK, OPEN)),
        (62, (*PICK, CLOSED)),
        (85, (PICK[0], PICK[1], 0.40, CLOSED)),
        (135, (PLACE[0], PLACE[1], 0.40, CLOSED, 90)),
        (160, (*PLACE, CLOSED, 90)),
        (168, (*PLACE, CLOSED, 90)),
        (178, (*PLACE, OPEN, 90)),
        (200, (PLACE[0], PLACE[1], 0.40, OPEN, 90)),
        (240, READY),
    ),
}


def key_clips(armature):
    """An action per clip, keyed on the armature (each with a fake user, so the exporter finds
    every one); returns them in `CLIPS`' order"""
    data = armature.animation_data or armature.animation_data_create()
    actions = []
    for name, keys in CLIPS.items():
        action = bpy.data.actions.new(name)
        action.use_fake_user = True
        data.action = action
        for frame, args in keys:
            for bone, rotation in solve(*args).items():
                pose_bone = armature.pose.bones[bone]
                pose_bone.rotation_euler = rotation
                pose_bone.keyframe_insert("rotation_euler", frame=frame)
        actions.append(action)
    return actions


def check_clips(armature, actions, progress):
    """Every key's grip point against its target and the claw pointing down, played back; but the
    keys rolling the forearm (`Idle_Loop`'s drift), which swings the claw off `solve`'s point"""
    scene = bpy.context.scene
    data = armature.animation_data
    worst, checked = 0.0, 0
    for action in actions:
        data.action = action
        for frame, args in CLIPS[action.name]:
            if len(args) > 5 and args[5]:
                continue
            checked += 1
            scene.frame_set(frame)
            wrist = armature.pose.bones["wrist"].matrix
            grip = wrist @ Vector((0, GRIP, 0))
            down = (wrist.to_3x3() @ Vector((0, 1, 0))).z
            error = (grip - target(*args)).length
            worst = max(worst, error)
            if error > 1e-4 or down > -0.9999:
                raise SystemExit(f"{action.name} @{frame}: the grip point {error * 1000:.2f} mm off, the claw's z {down:.4f}")
    progress(f"arm: {checked} keys' grip points on their targets (largest {worst * 1e6:.1f} µm), the claw down")
