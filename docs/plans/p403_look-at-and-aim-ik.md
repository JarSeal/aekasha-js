Status: draft | not-implemented
Category: Animation
Epic: p400_procedural-animation-ik-and-ragdoll.md
Blocked by: p401_ik-solvers-limits-and-targets.md
Blocks: p404_hand-ik-grips-and-rifle-stance.md
Related: `src/_engine/features/animation/CLAUDE.md` (Pose modifiers: `AIM_YAW`, `getAimAngles`; the toolkit graph's aim layer), `hub/pages/features/animation/guide.md` (Aiming), the Armed character example (`src/app/examples/armedCharacter/`)

# Look-at and Aim IK — Plan

## Goal

A character that looks at things, and a gun that points where it aims:

- `LOOK_AT` turns the spine, neck, head and (on rigs that have them) eyes toward a target, within limits, eased.
- `AIM_IK` puts a held item's barrel exactly on the aim point after p386's aim. The additive pitch poses and `AIM_YAW` get it close: the blend of the poses' rotations turns the barrel 6.8 % past the poses above the neutral and 2 % below, and the pistol's idle barrel runs 6.6° left of the visual's forward (p386, `aimYawOffset`). `AIM_IK` closes what's left.

## Scope

- **`LOOK_AT`:**
  - the chain by role (`SPINE_1`-`SPINE_3`, `NECK`, `HEAD`, and optionally `LEFT_EYE`, `RIGHT_EYE`), each with a share of the turn (defaults: spine 0.1 each, neck 0.25, head the rest), each within its limits (p401's, `HUMANOID_JOINT_LIMITS`);
  - the target (p401's, a `POINT`), `maxAngle` (default 100°), `blendTime` (the weight's ease, so a target set or cleared doesn't pop), `turnRate` (the direction's ease);
  - `behind: 'HOLD' | 'RELEASE'` (past `maxAngle`, hold at the edge or ease back to the pose);
  - the eyes, which take the rest of the angle up to their own limit (MPFB).

  It runs after the aim, so a gun's chest stays and the head looks, or alone.
- **The eye and jaw roles** (p400 D16): `LEFT_EYE`, `RIGHT_EYE` and `JAW` in `BONE_ROLES`, mapped in `mpfbHuman.rig.json`. The jaw is only mapped here, for a later talk or a breath.
- **`AIM_IK`:**
  - an item's aim frame (a socket on the item, or a bone and an offset: the pistol's muzzle, its barrel along +z), the target point, the chain (the spine roles, as `AIM_YAW`'s), and `maxCorrection` (default 10°);
  - it rotates the chain by the residual between the barrel's direction and the direction to the point (the yaw and the pitch apart, shared like `AIM_YAW`'s), so the barrel lands on it. It runs after `AIM_YAW` and the additive aim layer, on the combined pose, with an item attached by `attachToBone`;
  - `getAimAngles` stays the app's input to the coarse aim.
- **The toolkit graph:** `LOOK_AT` with a `lookAt` target (off until set) and `AIM_IK` with an `aim` target on the pistol's and the rifle's aiming AnimStates (their layer's weight).
- **The Armed character example:** the aim point set as an IK target with the barrel exactly on it (a laser line), and the head looking at a second target.

## Phases

### Phase 1: `LOOK_AT` and the roles
- The roles, the modifier, the eyes, the ease and `behind`. Tests on the test humanoid (the shares, the limits, behind, the weight's ease) and on MPFB's rig in Node (the eyes).

### Phase 2: `AIM_IK`
- The modifier and its tests (the barrel on the point within 0.1° after `AIM_YAW` and the pitch blend; the correction's clamp; an item moved by its socket). Measured in the engine: the barrel's error on the pistol's whole pitch range before and after, on all three rigs.

### Phase 3: The toolkit graph, the example and the showcase
- The graph's two targets, the example's laser and look, and the animation showcase's front stage.

### Phase 4: Hub
- Aiming (`AIM_IK`, the figures), Pose modifiers (`LOOK_AT`), the Armed character example's page.

### Phase 5: Versions, changelog, done

## Verification

- `yarn test`; `yarn verify:scenes --only armedCharacter,animationShowcase` (the baselines updated where the barrel moves); the bench's `toolkit` path for the cost.

## Open questions

1. `LOOK_AT`'s default shares on the UAL rigs (three spine bones) against MPFB's (three neck bones).
2. Should `AIM_IK` replace `AIM_YAW` in the toolkit graph? It could, but `AIM_YAW` alone is the cheap path for crowds.
