"""The tentacle creature (p381 Phase 4 step 2), `buildAnimationTests.py`'s `tentacle` output: the soft
skinning and morph target test.

- **The rig** (armature space: +Z up, the front -Y, the engine's +z): `root` (the body, never
  keyed: the manifest's root) -> `tentacle_01` … `tentacle_12`, a chain straight up from the body's
  top, each bone `SEGMENT` long, roll 0: a bone's X rotation bends it forward (positive) or back,
  its Z rotation to the side (positive towards -X).
- **The mesh:** a squat sac (`root`), two cyan eyes on its front (the facing), and a tapered
  tentacle of rings, four a bone. Smooth weights: each ring weighted by a tent of `KERNEL` bones'
  half-width around the bones' middles (up to three influences, `root` counted below the first),
  normalized; the sac's top shares a little of `tentacle_01`. One material, the colours as vertex
  colours: a navy sac, a slate tentacle with cyan suckers down its front.
- **The morph target `pulse`:** the sac swells (more at its middle, in six soft ridges, its base on
  the ground), the eyes riding its surface, and the tentacle's base thickens.
- **The clips** (30 fps, every frame keyed from functions of time, the bones' rotations and the
  morph's weight together in one action per clip): `Idle_Loop` (a curl wave up the tentacle, the
  sac breathing on the morph), `Strike` (coils back, lashes forward from the base out, recovers to
  the idle's first pose; the morph spikes at the lash) and `Pulse_Loop` (two heartbeats on the
  morph, the tentacle straightening on each). A loop's last frame repeats its first.

The clips key the shape keys through each action's KEY slot; `expose_actions` (`modelParts.py`) puts
every action on a muted NLA track of the shape keys, or the exporter writes the morph channel of the
shape keys' assigned action only.
"""

import math

import bpy
from mathutils import Vector

from modelParts import CYAN, NAVY, SLATE, Mesh, action_slot, ball, create_armature, create_mesh_object, expose_actions, linear_rgba, skin

BASE_Z = 0.25
SEGMENT = 0.125
BONE_COUNT = 12
TIP_Z = BASE_Z + SEGMENT * BONE_COUNT
TENTACLE = [f"tentacle_{k + 1:02d}" for k in range(BONE_COUNT)]
BONES = (("root", (0, 0, 0), (0, 0, BASE_Z), None),) + tuple(
    (name, (0, 0, BASE_Z + SEGMENT * k), (0, 0, BASE_Z + SEGMENT * (k + 1)), "root" if k == 0 else TENTACLE[k - 1])
    for k, name in enumerate(TENTACLE)
)
# The weights' tent: its half-width in bones
KERNEL = 1.25
RINGS_PER_BONE = 4
SIDES = 12
MORPH = "pulse"

# The sac: an ellipsoid on the ground, rounder on top
SAC_CENTER_Z = 0.15
SAC_RADIUS = 0.3
SAC_TOP = 0.2
SAC_BOTTOM = 0.15


def tentacle_radius(z):
    u = min(1.0, max(0.0, (z - BASE_Z) / (TIP_Z - BASE_Z)))
    return 0.008 + 0.082 * (1 - u) ** 1.1


def tentacle_weights(z):
    """A ring's weights: a tent around each bone's middle, `root`'s below the first"""
    s = (z - BASE_Z) / SEGMENT
    shares = {}
    for k, name in [(-1, "root")] + list(enumerate(TENTACLE)):
        w = max(0.0, 1 - abs(s - (k + 0.5)) / KERNEL)
        if w > 0:
            shares[name] = w
    total = sum(shares.values())
    return {name: w / total for name, w in shares.items()}


def sac_point(phi, theta):
    """The sac's surface at polar angle `phi` (0 the top) and azimuth `theta`"""
    c = math.cos(phi)
    z = SAC_CENTER_Z + c * (SAC_TOP if c >= 0 else SAC_BOTTOM)
    r = SAC_RADIUS * math.sin(phi)
    return Vector((r * math.cos(theta), r * math.sin(theta), z))


def sac_swell(co):
    """The morph's offset of a point on (or riding) the sac: out at its middle in six ridges, up at
    its top, nothing at its base on the ground"""
    height = min(1.0, max(0.0, (co.z - 0.02) / 0.33))
    bell = math.sin(math.pi * height)
    out = Vector((co.x, co.y, 0))
    delta = Vector((0, 0, 0.03 * max(0.0, (co.z - SAC_CENTER_Z) / SAC_TOP)))
    if out.length > 1e-6:
        theta = math.atan2(co.y, co.x)
        delta += out.normalized() * (0.055 * (0.8 + 0.2 * math.cos(6 * theta)) * bell)
    return delta


def build_mesh():
    """Every part, and the morph's offset per vertex"""
    mesh = Mesh()
    morph = {}
    slate, navy, cyan = linear_rgba(SLATE), linear_rgba(NAVY), linear_rgba(CYAN)

    # The sac: a latitude-longitude ellipsoid, its top sharing a little of the tentacle's base
    segments, rings = 16, 8

    def sac_vertex(co):
        share = min(0.3, max(0.0, (co.z - 0.28) / 0.07 * 0.3))
        weights = {"root": 1.0 - share, TENTACLE[0]: share} if share > 0 else {"root": 1.0}
        index = mesh.add_vertex(co, weights, navy)
        morph[index] = sac_swell(co)
        return index

    top = sac_vertex(sac_point(0, 0))
    bands = [[sac_vertex(sac_point(math.pi * k / rings, 2 * math.pi * i / segments)) for i in range(segments)] for k in range(1, rings)]
    bottom = sac_vertex(sac_point(math.pi, 0))
    for i in range(segments):
        j = (i + 1) % segments
        mesh.add_face((top, bands[0][i], bands[0][j]), True)
        mesh.add_face((bottom, bands[-1][j], bands[-1][i]), True)
        for b0, b1 in zip(bands, bands[1:]):
            mesh.add_face((b0[i], b1[i], b1[j], b0[j]), True)

    # The eyes: on the sac's front, riding its swell
    for x in (0.1, -0.1):
        z = 0.22
        c = (z - SAC_CENTER_Z) / SAC_TOP
        r = SAC_RADIUS * math.sqrt(1 - c * c)
        surface = Vector((x, -math.sqrt(r * r - x * x), z))
        center = surface - Vector((x, surface.y, 0)).normalized() * 0.012
        first = len(mesh.verts)
        ball(mesh, center, 0.045, {"root": 1.0}, cyan)
        for index in range(first, len(mesh.verts)):
            morph[index] = sac_swell(surface)

    # The tentacle: rings from inside the sac to the tip, suckers down its front
    start = BASE_Z - 0.03
    count = BONE_COUNT * RINGS_PER_BONE + 1
    ring_indices = []
    for n in range(count):
        z = start + (TIP_Z - start) * n / (count - 1)
        r = tentacle_radius(z)
        weights = tentacle_weights(z)
        u = (z - BASE_Z) / (TIP_Z - BASE_Z)
        thicken = 0.35 * max(0.0, 1 - u / 0.3)
        ring = []
        for i in range(SIDES):
            a = 2 * math.pi * i / SIDES
            out = Vector((math.cos(a), math.sin(a), 0))
            # The front is -Y: a = 270°
            front = math.cos(a - 1.5 * math.pi) > 0.8
            color = cyan if n >= 8 and n % 3 == 0 and front else slate
            index = mesh.add_vertex(out * r + Vector((0, 0, z)), weights, color)
            morph[index] = out * (r * thicken)
            ring.append(index)
        ring_indices.append(ring)
    for r0, r1 in zip(ring_indices, ring_indices[1:]):
        for i in range(SIDES):
            j = (i + 1) % SIDES
            mesh.add_face((r0[i], r0[j], r1[j], r1[i]), True)
    cap = mesh.add_vertex(Vector((0, 0, start)), tentacle_weights(start), slate)
    tip = mesh.add_vertex(Vector((0, 0, TIP_Z + 0.03)), tentacle_weights(TIP_Z), slate)
    for i in range(SIDES):
        j = (i + 1) % SIDES
        mesh.add_face((ring_indices[0][j], ring_indices[0][i], cap), True)
        mesh.add_face((ring_indices[-1][i], ring_indices[-1][j], tip), True)
    return mesh, morph


def create(armature_name, mesh_name):
    """The armature, its softly skinned mesh and the morph target; returns (armature, mesh,
    triangles, the largest number of influences on a vertex)"""
    armature = create_armature(armature_name, BONES)
    built, morph = build_mesh()
    mesh, triangles = create_mesh_object(mesh_name, built, "M_Tentacle", roughness=0.5)
    skin(mesh, armature, built.weights)
    mesh.shape_key_add(name="Basis")
    pulse = mesh.shape_key_add(name=MORPH)
    for index, delta in morph.items():
        pulse.data[index].co = pulse.data[index].co + delta
    return armature, mesh, triangles, max(len(w) for w in built.weights)


def smoothstep(a, b, t):
    x = min(1.0, max(0.0, (t - a) / (b - a)))
    return x * x * (3 - 2 * x)


def idle_pose(t, period=4.0):
    """The idle's curl wave at `t` s: {bone: (x, z)} bends"""
    phase = 2 * math.pi * t / period
    pose = {}
    for k, name in enumerate(TENTACLE):
        u = k / (BONE_COUNT - 1)
        x = 0.05 + 0.04 * u + 0.09 * math.sin(phase - 0.55 * k) * (0.4 + 0.6 * u)
        z = 0.07 * math.sin(phase + 0.4 - 0.35 * k) * (0.3 + 0.7 * u)
        pose[name] = (x, z)
    return pose


def blend(a, b, w):
    return {name: (a[name][0] + (b[name][0] - a[name][0]) * w, a[name][1] + (b[name][1] - a[name][1]) * w) for name in a}


def idle(t):
    return idle_pose(t), 0.2 * (0.5 - 0.5 * math.cos(2 * math.pi * t / 4.0))


COIL = {name: (-(0.06 + 0.22 * k / (BONE_COUNT - 1)), 0.0) for k, name in enumerate(TENTACLE)}
LASH = {name: (0.06 + 0.26 * k / (BONE_COUNT - 1), 0.0) for k, name in enumerate(TENTACLE)}


def strike(t):
    """Coils back (0-0.5 s), holds, lashes forward base first (0.7-1.0 s), holds, recovers to the
    idle's first pose (1.3-2.0 s)"""
    rest = idle_pose(0)
    pose = {}
    for k, name in enumerate(TENTACLE):
        coiled = blend({name: rest[name]}, {name: COIL[name]}, smoothstep(0.0, 0.5, t))
        delay = 0.7 + 0.015 * k
        lashed = blend(coiled, {name: LASH[name]}, smoothstep(delay, delay + 0.15, t))
        pose.update(blend(lashed, {name: rest[name]}, smoothstep(1.3, 2.0, t)))
    weight = 0.3 * smoothstep(0.0, 0.5, t)
    weight += 0.7 * smoothstep(0.7, 0.78, t)
    weight *= 1 - smoothstep(0.85, 1.6, t)
    return pose, weight


def heartbeat(t):
    """Two beats a second, the second softer"""
    x = t % 1.0
    return min(1.0, math.exp(-(((x - 0.1) / 0.06) ** 2)) + 0.6 * math.exp(-(((x - 0.32) / 0.06) ** 2)))


def pulse(t):
    weight = heartbeat(t)
    rest = idle_pose(0)
    return {name: (x * (1 - 0.4 * weight), z) for name, (x, z) in rest.items()}, weight


# Each clip: its function of time and its length in frames (30 fps)
CLIPS = {"Idle_Loop": (idle, 120), "Strike": (strike, 60), "Pulse_Loop": (pulse, 60)}
FPS = 30


def key_clips(armature, mesh):
    """An action per clip keying the bones and the morph's weight at every frame (each with a fake
    user), exposed to the exporter (`expose_actions`); returns them in `CLIPS`' order"""
    data = armature.animation_data or armature.animation_data_create()
    key = mesh.data.shape_keys
    key_data = key.animation_data or key.animation_data_create()
    block = key.key_blocks[MORPH]
    actions = []
    for name, (motion, frames) in CLIPS.items():
        action = bpy.data.actions.new(name)
        action.use_fake_user = True
        data.action = action
        key_data.action = action
        for frame in range(frames + 1):
            pose, weight = motion(frame / FPS)
            for bone, (x, z) in pose.items():
                pose_bone = armature.pose.bones[bone]
                pose_bone.rotation_euler = (x, 0, z)
                pose_bone.keyframe_insert("rotation_euler", frame=frame)
            block.value = weight
            block.keyframe_insert("value", frame=frame)
        actions.append(action)
    expose_actions(key, actions)
    return actions


def play(armature, mesh, action):
    """`action` on the armature and the shape keys (each its slot)"""
    armature.animation_data.action = action
    key = mesh.data.shape_keys
    key.animation_data.action = action
    key.animation_data.action_slot = action_slot(action, key)


def check_clips(armature, mesh, actions, progress):
    """Every clip's first and last frame against its function (the keys played back), a loop's
    last against its first, and the morph's largest offset"""
    scene = bpy.context.scene
    worst = 0.0
    for action in actions:
        play(armature, mesh, action)
        motion, frames = CLIPS[action.name]
        for frame in (0, frames // 2, frames):
            scene.frame_set(frame)
            pose, weight = motion(frame / FPS)
            got = [tuple(armature.pose.bones[b].rotation_euler)[0::2] for b in pose]
            worst = max(worst, abs(mesh.data.shape_keys.key_blocks[MORPH].value - weight))
            worst = max([worst] + [abs(g - w) for got_b, want_b in zip(got, pose.values()) for g, w in zip(got_b, want_b)])
        if action.name.endswith("_Loop"):
            first, last = motion(0), motion(frames / FPS)
            gap = max([abs(first[1] - last[1])] + [abs(a - b) for name in first[0] for a, b in zip(first[0][name], last[0][name])])
            if gap > 1e-9:
                raise SystemExit(f"{action.name} doesn't close: {gap}")
    if worst > 1e-6:
        raise SystemExit(f"The keys played back {worst} off their functions")
    largest = max(sum((a - b) ** 2 for a, b in zip(k.co, mesh.data.vertices[i].co)) ** 0.5 for i, k in enumerate(mesh.data.shape_keys.key_blocks[MORPH].data))
    progress(f"tentacle: the keys play back on their functions, the loops close; {MORPH} moves a vertex {largest * 1000:.0f} mm at most")
