"""Measures a gap clip built on the control rig (p381 Phase 5, `clipSynthesis.py` makes them): its
root's travel and turn, each foot's slide while planted, the pelvis's speed and acceleration, and
its first and last frames against the clips it joins. `gapClips.py` prints it and the build writes
it into its report (`gapClips.json` with `--renders`).
"""

import math

import bpy
from mathutils import Vector

from clipSynthesis import CONTACT_HEIGHT, FPS, ROOT, SIDES, evaluate, foot_name

# A planted foot swivelling on its ball (a turn) moves its foot_ik about this much a radian (the
# ball is 0.15 m from it)
SWIVEL_REACH = 0.2


def heading(matrix, axis):
    """A matrix's `axis` on the ground, normalized (a 2D vector)"""
    return (matrix.to_3x3() @ axis).xy.normalized()


def turned(a, b):
    """The angle from one 2D heading to the next (radians, + counter-clockwise: to the left)"""
    return math.atan2(a.x * b.y - a.y * b.x, a.dot(b))


def check(rig, action, joins):
    """A built clip on `rig` (a `clipSynthesis.Rig`): its root's travel and turn, each foot's slide
    while planted (m/s: the contact's ground speed, the heel or the ball, on frames its foot_ik is
    down and still or swivelling on its ball), the pelvis's speed along the travel, or the facing
    in a clip that turns (its range), and its largest acceleration, and its first and last frames
    against the clips it joins (the deform bones' heads, root-relative, the largest distance; a join
    named as the clip is its own frame)"""
    scene, bones = rig.scene, rig.bones
    deform = [b for b in bones if b.bone.use_deform]
    data = rig.armature.animation_data

    def heads(act, frame):
        rig.clear_pose()
        data.action, data.action_slot = act, act.slots[0]
        evaluate(scene, frame)
        root = bones[ROOT].matrix.inverted()
        return [root @ b.head for b in deform], bones[ROOT].matrix.translation.copy()

    start, end = (round(f) for f in action.frame_range)
    data.action, data.action_slot = action, action.slots[0]
    samples, pelvis, roots, facings = [], [], [], []
    for frame in range(start, end + 1):
        evaluate(scene, frame)
        pelvis.append(bones["pelvis"].head.copy())
        roots.append(bones[ROOT].matrix.translation.copy())
        facings.append(heading(bones[ROOT].matrix, Vector((0, -1, 0))))
        # The heel (the foot bone's head) and the ball, and the foot's heading
        samples.append(
            {
                side: (
                    bones[foot_name(side)].matrix.translation.copy(),
                    bones[f"foot_{side.lower()}"].head.copy(),
                    bones[f"ball_{side.lower()}"].head.copy(),
                    heading(bones[foot_name(side)].matrix, Vector((0, 1, 0))),
                )
                for side in SIDES
            }
        )
    root_end = roots[-1]
    yaw_end = math.degrees(sum(turned(a, b) for a, b in zip(facings, facings[1:])))
    # The pelvis's speed along the clip's travel, or its facing in a clip that turns (m/s), and its
    # largest change in a frame (m/s²)
    if abs(yaw_end) < 1:
        forward = root_end.xy.normalized() if root_end.xy.length > 1e-3 else Vector((0, -1))
        facings = [forward] * len(facings)
    speeds = [(b - a).xy.dot(f) * FPS for a, b, f in zip(pelvis, pelvis[1:], facings)]
    jerk = max(abs(b - a) * FPS for a, b in zip(speeds, speeds[1:]))
    slide, sliding = {}, {}
    for side in SIDES:
        low = min(s[side][0].z for s in samples)
        slide[side], sliding[side] = 0.0, []
        for frame, (before, now) in enumerate(zip(samples, samples[1:]), start + 1):
            (ik0, heel0, ball0, dir0), (ik1, heel1, ball1, dir1) = before[side], now[side]
            # Still, or swivelling on its ball (a turn)
            swivel = abs(turned(dir0, dir1))
            if ik1.z <= low + CONTACT_HEIGHT and (ik1 - ik0).length < 1e-4 + SWIVEL_REACH * swivel:
                # The pivot: a foot rolls about its heel or its ball, which stays
                moved = min((heel1 - heel0).xy.length, (ball1 - ball0).xy.length) * FPS
                slide[side] = max(slide[side], moved)
                if moved > 0.05:
                    sliding[side].append((frame, round(moved, 2)))
    first, _ = heads(action, start)
    last, _ = heads(action, end)
    (join_a, frame_a), (join_b, frame_b) = joins
    # A join is a source's frame, the clip's own (a loop's last frame against its first) or a clip
    # made before it
    starts = {s.name: s.start for s in rig.sources.values()} | {action.name: start}

    def join_start(name):
        return starts[name] if name in starts else round(bpy.data.actions[name].frame_range[0])

    ref_a, _ = heads(bpy.data.actions[join_a], join_start(join_a) + frame_a)
    ref_b, _ = heads(bpy.data.actions[join_b], join_start(join_b) + frame_b)
    data.action = None
    rig.clear_pose()
    return {
        "frames": end - start + 1,
        "seconds": round((end - start) / FPS, 3),
        "rootEnd": [round(c, 3) for c in root_end],
        "rootYawDeg": round(yaw_end, 1),
        "plantedSlideMs": {side: round(v, 3) for side, v in slide.items()},
        "pelvisSpeedMs": [round(min(speeds), 3), round(max(speeds), 3)],
        "pelvisAccelMs2": round(jerk, 2),
        "pelvisSpeedsMs": [round(v, 2) for v in speeds],
        "slidingFramesMs": sliding,
        "rootSpeedsMs": [round((b - a).xy.length * FPS, 2) for a, b in zip(roots, roots[1:])],
        "joins": [f"{join_a}@{frame_a}", f"{join_b}@{frame_b}"],
        "firstFrameOffMm": round(max((a - b).length for a, b in zip(first, ref_a)) * 1000, 2),
        "lastFrameOffMm": round(max((a - b).length for a, b in zip(last, ref_b)) * 1000, 2),
    }
