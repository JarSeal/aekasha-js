Status: draft | not-implemented
Category: Animation
Epic: p400_procedural-animation-ik-and-ragdoll.md
Blocked by: p401_ik-solvers-limits-and-targets.md
Related: `src/_engine/features/animation/CLAUDE.md` (Pose modifiers, The tilt, Animation LOD's held frames), `src/toolkit/models/creatures/tentacle/`, p990_follow-ups-from-done-plans.md (Animation: where Leaning into turns came from)

# Secondary Motion: Springs and the Lean — Plan

## Goal

The motion that follows the motion: tails, tentacles, antennas, a backpack's strap, soft parts, and a body leaning into its turns. All of it is procedural on the animation clock, with no physics bodies (p400 D12), cheap enough for a crowd.

## Scope

- **`SPRING_CHAIN`:** a chain by roles or bones (`from`, `to`), simulated as verlet points with:
  - length constraints;
  - gravity (the world's, scaled);
  - damping;
  - a stiffness back to the animated pose (0 hangs, 1 follows the clip);
  - a wind vector (a Fact pair, for p427's weather later);
  - colliders: spheres or capsules on bones by role (the legs for a tail, the body for a backpack strap).

  Rotations come back from the points' directions with the twist kept, within p401's limits. The state is per point (position, previous position), stepped at a fixed rate (default 60 Hz, sub-stepped for a long frame and animation LOD's held frames, `dt` clamped), and reset at a settle, a teleport (over 1 m a frame, as `FOOT_LOCK`) and weight 0.
- **`JIGGLE`:** a damped spring on one bone's offset and rotation from the pose (`stiffness`, `damping`, `maxOffset`, `maxAngle`), driven by the bone's parent's acceleration. For soft parts and single dangling items: an ear, a pouch, a lantern's swing on its socket. A jiggle on an attached item (a socket's entity) is a target of the same maths on the attachment.
- **The tentacle** (p381's creature): its graph with `SPRING_CHAIN` over its 12 bones on its own clip (a sway), a FABRIK reach (p401's `CHAIN_IK`) blended in by a target, and the morph target untouched.
- **The lean into turns** (p990's Animation, from p386 U33): a `LEAN` tilt mode beside `UPRIGHT` and `GROUND` (`RootTilt.ts`), rolled toward the turn by `yawRate × speed`, eased, clamped (7° at the jog, the library's lean clips' angle). `FOOT_IK` keeps the feet on the floor. To settle here:
  - the pivot (the feet's line, not the body's centre);
  - the sprint's angle;
  - its sum with an `AIM_YAW` aim, which a roll would tip.

  The toolkit graph's move Phrase uses it. (p990's entry moved into p400 when the epic was written.)

## Non-goals

Cloth and hair simulation (a GPU or physics task). Springs as physics bodies (that's p406's ragdoll).

## Phases

### Phase 1: `SPRING_CHAIN`
- The modifier, its fixed-rate step, the colliders, the resets, the tests (a chain hanging under gravity, swinging back to the pose by its stiffness, a collider kept out, a teleport reset, the same state at 30 and 144 Hz frames within a tolerance).

### Phase 2: `JIGGLE`
- The modifier on a bone and on an attachment, its tests.

### Phase 3: The tentacle
- Its graph in the toolkit, the showcase's creature row.

### Phase 4: The lean
- `LEAN` in `RootTilt.ts`, the pivot, the toolkit graph's move, the tests in `RootTilt.test.ts`.

### Phase 5: Hub
- Pose modifiers (springs, jiggle), The visual against the body (`LEAN`), the Toolkit page (the tentacle's graph); the cost a chain in Performance.

### Phase 6: Versions, changelog, done

## Verification

- `yarn test`; `yarn verify:scenes --only animationShowcase` (the tentacle's row in a configuration of its own, its first frames deterministic from a settle); the bench for the cost of a 12-point chain on 100 instances.

## Open questions

1. A fixed rate (deterministic between frame rates, the screenshots stable) against the frame's `dt` (cheaper).
2. Which toolkit model shows `JIGGLE` best without adding an asset: the lantern's swing on its socket?
