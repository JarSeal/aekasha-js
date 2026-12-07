Status: draft | not-implemented
Category: Animation, Characters
Epic: p380_animation-epic.md
Blocked by: p384_animation-graph.md (the graph, the facts), p381_animation-test-assets-and-rig-standard.md (the clips)
Blocks: p386_upper-body-overlays.md (shares its branch and graph)
Related: `src/_engine/features/character/CLAUDE.md` (the locomotion state, the dynamic controller, the crouch: `getCrouchPose`, `crouchBlend`; the floor ray in `probes`), `src/app/shared/characterVisual.ts` (the capsule visual's crouch pivot), `src/app/scenes/thirdPersonGymScene/` (the gym), `devTools/verify/CLAUDE.md` (the character path hashes), the IK epic prompt (p400) in `docs/templates/todo-plan-prompts.txt` (full foot placement)

# The Humanoid Locomotion Set

The toolkit's humanoid locomotion graph on p384's graph, built for responsiveness with a
physics-driven capsule: starts that begin with the input, stops on the right foot, turns in place,
landings by impact, feet that don't slide, and a crouch that stays inside the capsule. The gym's
player becomes the animated mannequin.

## Goal

- `humanoidLocomotion`, a toolkit graph JSON (with its clip set over `ualHumanoid` and the gap
  clips), for any character with the humanoid roles (p381 R3).
- Every row of p380's clip list's locomotion part, idle to get up.
- The pose modifiers that hide the capsule (p380 D10): stride and orientation warping, foot locking,
  a limited foot IK on the existing floor ray.
- The presentation root offset (p380 D6).
- The gym's player animated; the character scenes' path hashes unchanged.
- The Hub's Character example (`src/app/examples/character/`) with the low-poly mannequin as a
  second visual, a switch between it and the capsule, the capsule the default (L7).

## Grounding (2026-12-07)

- The locomotion state's derivation and the `state` fields: p384's Grounding.
- **The crouch tilts the capsule** forward about its bottom sphere up to about 70°
  (`getCrouchPose` on the body plan, `state.crouchBlend` 0..1, `isCrouchBlocked`; the character
  CLAUDE.md's crouch). The capsule visual follows with a pivot (`characterVisual.ts`' `followCrouchPose`,
  a per-character system at `POSE_PRODUCERS`). A skinned mesh crouches by animation instead.
- **The floor ray** is in the controller's `probes` (`floorRay`, the hit and its normal, the last
  record each step); `state.groundNormal`, `isOnStairs`. No per-foot casts exist; p380 D10 keeps it
  that way here.
- **`charRotation`** turns at `config.values.rotateSpeed`; the facing can change quickly with
  `faceYaw`.
- **The path hashes** (`devTools/verify/inputs/thirdPersonGymScene.json`, the top-down scene, the
  course) hash the bodies' paths on `MAIN_THREAD`; animation never writes a body (C6), so they must
  stay equal.

## Decisions

- **L1. Capsule-driven, clip-matched.** The capsule moves; the graph picks and times clips to it:
  playback rate from the capsule's speed against the clip's root speed (p381's manifest), clamped,
  and **stride warping** (scaling the legs' stride when the rate would leave the clamp);
  **orientation warping** turns the lower body toward the velocity while the upper body keeps the
  facing, so 8 directions look like more.
- **L2. Starts from intent, stops from distance.** A start begins when `lastIntent` has a move
  (p384 G1), before the body speeds up, its clip chosen by the angle of the move to the facing and
  the first foot. A stop is chosen by the planted foot and timed to the distance left at the
  capsule's deceleration (distance matching on the clip's root curve).
- **L3. Turn in place** only while idle: the root offset (p380 D6) keeps the visual's yaw behind
  `charRotation`; past a threshold a 90° or 180° turn clip catches it up; small angles turn with the
  feet planted (foot locking).
- **L4. Landings** (p380's clip list): a soft landing standing; moving landings an additive impact
  layer over the locomotion, its weight from the `LAND` event's speed; a hard landing (or a roll)
  past a speed, full body.
- **L5. Feet:** foot locking (a foot down by its sync marker holds its world position until its
  marker lifts it, the leg bent by a two-bone solve to reach it), and the pelvis lowered and the
  feet tilted to the floor ray's hit and `groundNormal` (slopes, and stairs smoothed by the root
  offset's height). Per-foot casts, look-at and hand IK are p400's.
- **L6. The skinned crouch:** stand-to-crouch and crouch AnimStates driven by `crouchBlend`, the
  root offset following `getCrouchPose`'s lean, so the mesh stays inside the tilted capsule; a
  skinned visual doesn't get `followCrouchPose`.
- **L7. The Character example's switch** (asked for 2026-12-07). The example
  (`src/app/examples/character/exampleCharacter.ts`, its own capsule visual with `followCrouchPose`,
  its `#region`s shown on `hub/pages/examples/character/` and the Characters feature page) gets the
  Ækasha mannequin (p381, low-poly) on the `humanoidLocomotion` graph as a second visual:
  - **One controller, two visuals.** The visual root holds both, and the switch shows one and hides
    the other; the body, the brain and the camera rig never change, so switching mid-walk keeps the
    path, and no visual-swap API is needed. The hidden one costs nothing: the capsule's
    `followCrouchPose` and the mannequin's graph skip while hidden (the mannequin's through the
    update gate, p384 G3), and the mannequin restarts its graph from the current facts when shown.
  - **The switch** is the UI kit's (`createSegmentedControl`, "Capsule" / "Mannequin", or a
    `createSwitch`) in the example's HUD next to its help panel (`src/app/examples/exampleHud.ts`),
    keyboard reachable, with a key of its own in the example's input map
    (`exampleCharacterPlayer.inputMap.json`) shown in the help.
  - **The capsule is the default**, so the example's first frame, its `exampleCharacter.hub.png`
    and its `yarn verify:scenes` baselines stay the same; a configuration with the mannequin shown
    (a URL flag the example reads, or the test bridge) records the animated one.
  - **Loaded on first use** if the import path allows (the Smallest Build Possible): the mannequin's
    import, its clips and the animation chunks load when the switch first picks it, the example
    showing the capsule meanwhile; otherwise they're in the scene's JSON. Phase 5 decides from what
    the import path supports, and the choice goes into the walkthrough.

## Phases

### Phase 1: Idle, walk, run and the blend spaces

The graph's base layer: idle, a 2D blend space over speed and direction for walk and run (forward,
backward, strafes, diagonals), sprint; the clip set; speed matching and stride and orientation
warping (L1); sync groups across walk and run. The mannequin and the MPFB2 human in
`animationShowcase`'s locomotion row on a scripted path (the course's script brain).

### Phase 2: Starts, stops, pivots and turns

L2 and L3, the root offset (p380 D6); the gap clips where the library has none.

### Phase 3: Air, landings, slides, tumbles

Take-off standing and running, rising, apex, fall loop, the landings (L4), slide start, loop and end,
the tumble loop and the get-ups.

### Phase 4: Crouch and feet

L6, and L5's foot locking and limited foot IK as pose modifiers.

### Phase 5: The gym's player and the Character example

1. A character asset for the mannequin (`src/app/characters/`) with the graph; the gym's player
   switched to it (its beaked capsule kept as an option for comparison); the top-down scene's and
   the course's later, if they look right. `yarn verify:scenes`: the path hashes unchanged, the
   screenshots re-recorded with the reason.
2. The Character example's mannequin and its switch (L7): the second visual, the HUD switch and its
   key, the load on first use (or in the scene's JSON), the hidden visual's skip; the example's
   baselines unchanged with the capsule shown, and a new configuration with the mannequin.

### Phase 6: Hub

The feature page's locomotion section, the Characters page's animated-character section, the toolkit
page's graph; the Character example's walkthrough (`hub/pages/examples/character/walkthrough.md`):
a section on the animated visual and the switch, its code shown through new `#region`s (each
marker's note naming the page); shares the changelog entry with p386.

### Phase 7: Versions

Toolkit minor (the graph), engine minor (the modifiers), app minor (the gym); mark done (the PR waits
for p386, one branch).

## Open questions

1. The clamp on the playback rate before stride warping takes over (about 0.8-1.25 is common).
2. How the 180° pivot reads: a pivot clip when the move reverses above a speed, or the stop and a
   start.
3. Whether the stairs need the root offset's smoothing only, or foot placement on each step (then
   p400).
