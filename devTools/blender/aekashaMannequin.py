"""The Ækasha mannequin's mesh (p381 Phase 2 step 3), made on an armature with the Universal
Animation Library's deform bones (`buildUalHumanoid.py`'s `aekasha` output): a low-poly segmented
figure, a part per bone lofted along it at rest, so every library clip plays on it unchanged.

- Parts are lofts: rings of `sides` vertices along a segment (a bone's head to tail, or two points),
  each ring a half width and half depth in the segment's frame (`up` picks the depth axis), closed by
  a fan at each end. Ball joints (shoulders, elbows, knees) hide the bends' gaps.
- Weights are the part's bone, rigid, but a part's first or last ring (and its fan's centre) can take
  a share of its neighbour's bone, which closes a bend's outside (the torso's segments, the limbs at
  the elbows and knees). The mitten's segments take the four fingers' bones a quarter each.
- Colours are vertex colours (one material, one draw): the brand's slate body, navy joints and feet,
  the accent cyan visor (the facing) and left shoulder (which side is which, so a mirrored clip
  shows).

The parts (lofts, balls, the mesh object, the skin) are `modelParts.py`'s.
"""

from mathutils import Vector

from modelParts import CYAN, NAVY, SLATE, Mesh, ball, create_mesh_object, frame, linear_rgba, loft, skin

SIDES = ("l", "r")
FINGERS = ("index", "middle", "ring", "pinky")


def build_parts(bones):
    """Every part, from `bones` (name -> (head, tail) at rest, armature space: +Z up, front -Y)"""
    mesh = Mesh()
    slate, navy, cyan = linear_rgba(SLATE), linear_rgba(NAVY), linear_rgba(CYAN)
    fwd, up_z = Vector((0, -1, 0)), Vector((0, 0, 1))

    def seg(name):
        return bones[name]

    def one(name):
        return {name: 1.0}

    # Torso: the pelvis, three spine segments, each blended half with its neighbour at the seam
    a, b = seg("pelvis")
    loft(mesh, a, b, [(-0.65, 0.10, 0.075), (-0.3, 0.155, 0.098), (0.45, 0.152, 0.095), (1.0, 0.13, 0.086)], one("pelvis"), slate, fwd, end=("spine_01", 0.5))
    a, b = seg("spine_01")
    loft(mesh, a, b, [(-0.05, 0.13, 0.086), (1.0, 0.135, 0.09)], one("spine_01"), slate, fwd, start=("pelvis", 0.5), end=("spine_02", 0.5))
    a, b = seg("spine_02")
    loft(mesh, a, b, [(0.0, 0.135, 0.09), (1.0, 0.163, 0.104, -0.006)], one("spine_02"), slate, fwd, start=("spine_01", 0.5), end=("spine_03", 0.5))
    a, b = seg("spine_03")
    loft(mesh, a, b, [(0.0, 0.163, 0.104, -0.006), (0.55, 0.18, 0.11, -0.01), (0.88, 0.15, 0.09, -0.004), (1.02, 0.07, 0.05)], one("spine_03"), slate, fwd, start=("spine_02", 0.5))

    # Neck and head, the visor across the face
    a, b = seg("neck_01")
    loft(mesh, a, b, [(-0.4, 0.05, 0.05), (1.2, 0.042, 0.042)], one("neck_01"), navy, fwd, sides=6)
    a, b = seg("Head")
    head_profile = [(0.02, 0.055, 0.065), (0.17, 0.085, 0.1, 0.005), (0.45, 0.098, 0.112, 0.008), (0.75, 0.093, 0.106, 0.004), (0.96, 0.055, 0.065)]
    loft(mesh, a, b, head_profile, one("Head"), slate, fwd, sides=10)
    d, side, upv = frame(a, b, fwd)
    eye = a + d * (0.47 * (b - a).length) + upv * 0.108
    loft(mesh, eye + Vector((0.068, 0, 0)), eye + Vector((-0.068, 0, 0)), [(0, 0.009, 0.016), (1, 0.009, 0.016)], one("Head"), cyan, up_z, square=True)

    for s in SIDES:
        # Arm: a shoulder ball (cyan on the left), the upper arm, an elbow ball, the forearm
        a, b = seg(f"upperarm_{s}")
        ball(mesh, a, 0.068, one(f"upperarm_{s}"), cyan if s == "l" else navy)
        loft(mesh, a, b, [(0.05, 0.056, 0.056), (0.35, 0.058, 0.058), (1.0, 0.043, 0.043)], one(f"upperarm_{s}"), slate, up_z, end=(f"lowerarm_{s}", 0.35))
        a, b = seg(f"lowerarm_{s}")
        ball(mesh, a, 0.054, one(f"lowerarm_{s}"), navy)
        loft(mesh, a, b, [(0.0, 0.044, 0.044), (0.35, 0.046, 0.044), (1.04, 0.032, 0.028)], one(f"lowerarm_{s}"), slate, up_z, start=(f"upperarm_{s}", 0.35))

        # Hand: a palm box, a mitten of three segments along the middle finger, the thumb
        a, b = seg(f"hand_{s}")
        knuckle = seg(f"middle_01_{s}")[0]
        loft(mesh, a + (b - a) * 0.1, knuckle, [(0, 0.04, 0.017), (1.05, 0.048, 0.015)], one(f"hand_{s}"), slate, up_z, square=True)
        for k in (1, 2, 3):
            h, t = seg(f"middle_0{k}_{s}")
            if k == 3:
                t = h + (t - h) * 1.35
            weights = {f"{finger}_0{k}_{s}": 0.25 for finger in FINGERS}
            loft(mesh, h, t, [(-0.05, 0.047 - 0.003 * k, 0.017 - 0.001 * k), (1.0, 0.047 - 0.003 * k, 0.016 - 0.001 * k)], weights, slate, up_z, square=True)
        for k in (1, 2, 3):
            h, t = seg(f"thumb_0{k}_{s}")
            loft(mesh, h, t, [(-0.1, 0.016, 0.014), (1.05, 0.014, 0.012)], one(f"thumb_0{k}_{s}"), slate, up_z, square=True)

        # Leg: the thigh, a knee ball, the calf, the foot and toes (navy, their soles on the ground)
        a, b = seg(f"thigh_{s}")
        loft(mesh, a, b, [(0.0, 0.082, 0.082), (0.3, 0.084, 0.084), (1.0, 0.06, 0.06)], one(f"thigh_{s}"), slate, fwd, end=(f"calf_{s}", 0.35))
        a, b = seg(f"calf_{s}")
        ball(mesh, a, 0.072, one(f"calf_{s}"), navy)
        loft(mesh, a, b, [(0.0, 0.058, 0.058), (0.3, 0.06, 0.062), (1.04, 0.04, 0.04)], one(f"calf_{s}"), slate, fwd, start=(f"thigh_{s}", 0.35))
        ankle, ball_head = seg(f"foot_{s}")[0], seg(f"ball_{s}")[0]
        heel = Vector((ankle.x, ankle.y + 0.06, 0.0))
        toe_base = Vector((ball_head.x, ball_head.y + 0.01, 0.0))
        loft(mesh, heel, toe_base, [(0, 0.042, 0.05, 0.05), (0.45, 0.05, 0.045, 0.045), (1, 0.05, 0.026, 0.026)], one(f"foot_{s}"), navy, up_z, square=True)
        toe_tip = Vector((ball_head.x, ball_head.y - 0.085, 0.0))
        loft(mesh, toe_base, toe_tip, [(-0.05, 0.05, 0.024, 0.024), (1, 0.046, 0.018, 0.018)], one(f"ball_{s}"), navy, up_z, square=True)
    return mesh


def create_object(name, armature):
    """The mannequin's mesh object, skinned to `armature`'s deform bones by vertex groups"""
    bones = {b.name: (b.head_local.copy(), b.tail_local.copy()) for b in armature.data.bones if b.use_deform}
    built = build_parts(bones)
    obj, triangles = create_mesh_object(name, built, "M_Aekasha")
    skin(obj, armature, built.weights)
    return obj, len(obj.data.polygons), triangles
