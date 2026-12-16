Status: implemented (Phases 1-7)
Category: Animation, Characters
Epic: p380_animation-epic.md
Blocks: _DONE_p386_upper-body-overlays.md (shares its branch and graph)
Related: _DONE_p384_animation-graph.md (the graph, the facts), `src/_engine/features/character/CLAUDE.md` (the locomotion state, the dynamic controller, the crouch: `getCrouchPose`, `crouchBlend`; the floor ray in `probes`), `src/app/shared/characterVisual.ts` (the capsule visual's crouch pivot), `src/app/scenes/thirdPersonGymScene/` (the gym), `devTools/verify/CLAUDE.md` (the character path hashes), _DONE_p379_engine-events.md (`animation.notify` with its `bone`, which footstep sounds and decals hear), `devTools/animation/findSyncMarkers.ts` (the markers and the foot notifies), the IK epic prompt (p400) in `docs/templates/todo-plan-prompts.txt` (full foot placement)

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

### Checked against the code (2026-12-11, after p379's merge)

The draft predates p384's build and p379. What holds, what changed, and what the locomotion set
stands on:

- **What the graph has** (p384; `features/animation/CLAUDE.md`'s The animation graph): the
  character's Facts (`CharacterFacts.ts`' `CHARACTER_FACTS`: `speed`, `speedRatio`, `moveAngle`,
  `intentAngle`, `intentAmount`, `yawRate`, `isGrounded`, `isRunning`, `isCrouching`,
  `crouchBlend`, `groundSlope`, `locomotionState`, `locomotionStateTime`, `takeOff`, `land`,
  `landSpeed`); an AnimState's `speed` a number or a numeric Fact's or Var's name; 1D and 2D blend
  spaces (outside a 2D hull, the nearest hull edge's two points); sync groups by markers; Phrases
  with start and stop choices (`when`, `after` a marker); clip sets with markers, notifies and
  variants, registered per scene (p379 Phase 4); inertialization per layer; masks by role;
  `setAnimationGraphAsync(entityId, graph, { clipSets, character, … })` for a character made in
  code, a character asset's `animation` for a JSON one. **No velocity in the facing's frame:** a
  2D blend space over eight directions needs cartesian axes; `moveAngle` is polar and wraps at ±π.
- **No pose modifiers and no presentation offset.** `poseGraphInstance` goes from the layers'
  combine straight to the bone write (`computeRigWorldMatrices`). The offset's stand-ins are the
  apps': `animationShowcase.ts`' `CHARACTER_MESH_POSE` and `exampleEvents.ts`' `MESH_POSE` set
  each skinned mesh's transform in the visual's group (down half the capsule's height and a
  quarter turn: the body's origin is its capsule's centre and its forward +x at yaw 0, a rig's
  origin its feet and its forward +z). `getBoneWorldMatrix` and the skeleton overlay draw from the
  first skinned mesh's world matrix (`AnimationData.skinFrame`, p379 E13), so an offset carried by
  the skinned meshes is honoured by both already.
- **Root motion at runtime:** the manifest's `rootMotion` (`delta`, `distance`, `speed`, `turn`:
  a summary, no curve) is in the lock and the development data only, not in a scene's data.
  Nothing at runtime has a root curve (ground distance or yaw over the clip's time), which L2's
  distance matching needs. The clip buffers do hold `root`'s tracks: `inPlace` pins the top bones'
  x and z at rest after sampling and plays their height and rotation. So **`Turn90_L` turns the
  mesh 90° over the clip and snaps back at its end** (L3's offset must take the clip's yaw out of
  the pose and into itself).
- **The clips** (the manifest's root speeds, m/s; durations in s). Walk ring (1.333 s):
  `Walk_Fwd_Loop` 1.01, `Walk_Bwd_Loop` 1.05, `Walk_L_Loop` 0.68, `Walk_R_Loop` 0.60, forward
  diagonals 1.06, backward 1.38. Jog ring (0.933 s): `Jog_Fwd_Loop` 5.36, backward and sides 3.21,
  forward diagonals 6.06, backward 4.55. `Sprint_Loop` 8.25 (0.667 s). Crouch ring (2.0 s): 0.75
  forward and back, 0.50 sides, 0.88 forward diagonals, 0.71 backward. The gap clips:
  `Walk_Start_Fwd` 1.21 m over 1.53 s, `Jog_Start_Fwd` 2.38 m over 1.03 s, the 90° and 180°
  starts 1.0-5.9 m over 1.5-2.8 s; `Walk_Stop_L` / `_R` 0.20 / 0.54 m over 1.13 / 1.37 s,
  `Jog_Stop_L` / `_R` 5.39 / 3.88 m over 3.03 / 2.47 s; `Jog_Pivot_L` / `_R` 2.73 s, 6.8 m of path
  for 0.49 m net; `Jump_Start_Running` 6.6 m over 1.23 s; `GetUp_Front` 1.15 m over 2.8 s. Turns in
  place: `Turn90_L` / `_R` 2.0 s, `Turn180_L` / `_R` 1.67 s, the crouch turns the same. p381's
  finding stands: the backward and sideways clips' planted feet slide 35-60 % of their root speed,
  so their root speed isn't their feet's.
- **The controllers against the clips.** The gym's and the Character example's config: `height`
  1.6, `radius` 0.5, the rest the defaults: walking at `maxVelocity` 3.7 m/s (between the walk
  loop's 1.01 and the jog's 5.36: a slow jog), running ×1.5 = 5.55, crouching ×0.9 = 3.33 (the
  crouch clips' 0.75: 4.4×); acceleration `accumulateVeloPerInterval` 30 m/s² (0 to 3.7 m/s in
  0.12 s, 7 steps); the stop by the idle grip's friction (no move: the capsules' friction back on,
  roughly 12 m/s² on the gym's ground, so about 0.3 s and 0.55 m from 3.7 m/s; Phase 2 measures
  it); turning at `rotateSpeed` 5 rad/s (90° in 0.31 s). **The capsule starts, stops and turns
  3-10× quicker than the clips do**: matching them compresses the clips' travel into the
  capsule's. The mannequins are 1.82 m (Ækasha's) and 1.83 m (`ualMannequin`), MPFB's human 1.74
  m, against the 1.6 m capsule. The JSON characters (the showcase's runner, the events example's
  walker) are 1.8 × 0.3 m on their own speeds.
- **Notifies in a blend:** a notify is told when its clip's share (layer × AnimState × blend
  weight) is over `minWeight`. The events example's set gives 0.5 on a 1D walk-jog blend (two
  clips at most, so one tells); in a 2D blend space three clips share the weight (about a third
  each on a diagonal between rings) and none tells, or with a lower `minWeight` two or three tell
  in the same frame.
- **Bones in notifies:** `ClipNotify.bone` is a bone name, else a role of the instance's graph
  (`AnimGraphInstance.roles`), so a set naming `LEFT_FOOT` serves every rig with the roles.
  `findSyncMarkers.ts --notifies` prints the file's bone names (`foot_l`). The MPFB human plays
  its own retargeted imports (`mpfbHumanClips`, 73 clips, and `mpfbHumanGapClips`, 23, under the
  same names), so it needs a clip set of its own over them, with the same slots.
- **The gym's characters** are made in code (`createGymCharactersAsync`): `topDownChar` (TANK on
  `tankPlayer`, the follow camera's target, the input script's WASD player), `arrowKeysChar`
  (CAMERA_RELATIVE) and `testDummyChar` (GYM_DUMMY), each on `createCharacterVisualAsync`'s
  beaked capsule with its `followCrouchPose`. `recordPaths` folds the bodies' poses and
  `locomotionState` only, so a new visual keeps the hashes while the config and the bodies'
  creation order stay. The gym's `debugger` configuration shoots the character and character
  state windows: an animated player adds the Animation section (re-recorded with the reason).
- **A JSON character's imported visual casts no shadow** (`CharacterSceneSpawn.ts` spawns it
  without `castShadow` / `receiveShadow`; p384 left it for here); the events example sets
  `castShadow` on its meshes itself.
- **The tumble and the get-up:** tumbling unlocks the body's rotations, so the visual rolls with
  the capsule; `updateGettingUp` turns the body upright over `gettingUpDuration` (1 s) by
  `setRotation`. A get-up clip from lying would turn the mesh twice (the body's turn and the
  clip's), so the offset holds the body's tilt out of the visual during `GET_UP`. Which side the
  character lies on isn't a Fact: the instance root's world matrix has it (the body's +x, its
  facing, against up).
- **The floor ray** (`controller.probes.floorRay`, the step's last record: its hit and normal;
  async in the worker targets, a step or more late), `state.groundNormal` and `isOnStairs`: what
  L5's limited foot IK reads, by field names (animation imports no character code).
- **Layout:** the toolkit's clip libraries are `src/toolkit/animations/<setId>/`, a folder each
  (`layoutRules.ts`); a graph and its clip sets there are gathered as the app's are.

## Decisions

- **L1. Capsule-driven, clip-matched.** The capsule moves; the graph picks and times clips to it:
  playback rate from the capsule's speed against the clip's root speed (p381's manifest), clamped,
  and **stride warping** (scaling the legs' stride when the rate would leave the clamp);
  **orientation warping** turns the lower body toward the velocity while the upper body keeps the
  facing, so 8 directions look like more. (Grounded 2026-12-11: the rate is L14's, the clips'
  speeds L10's; within a blend space whose points sit at their clips' speeds the rate is about 1
  already, so matching serves the ends (under the walk ring, past the sprint), the crouch, and a
  scaled visual.)
- **L2. Starts from intent, stops from distance.** A start begins when `lastIntent` has a move
  (p384 G1), before the body speeds up, its clip chosen by the angle of the move to the facing and
  the first foot. A stop is chosen by the planted foot and timed to the distance left at the
  capsule's deceleration (distance matching on the clip's root curve). (Grounded 2026-12-11: a
  start is distance matched too, its clip's travel against the capsule's since the start, since
  the capsule reaches its speed in 0.12 s and the clips in 1-1.5 s; the root curves are L10's.)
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
- **L8. One notify per blend** (2026-12-11, from the grounding's notifies in a blend). A blend
  space's notifies are its heaviest clip's, told at the AnimState's share (layer weight ×
  AnimState weight), so `minWeight` 0.5 means "the AnimState in front" whatever the blend: one
  footstep per plant across a 2D blend and across a crossfade. A synced AnimState's clips pass a
  marker together, so the heaviest changing mid-cycle neither skips nor doubles one. Two equally
  heavy clips: the first point's. Engine minor; the events example's 1D blend told the heavier
  clip's already (its event counts checked).
- **L9. The foot notifies are the sets', by role.** Every clip of `humanoidLocomotion`'s sets in
  which a foot plants gets `footL` / `footR` notifies at `findSyncMarkers.ts --notifies`' times
  (checked by eye in the showcase's row, corrected by hand where the heuristic is off), `minWeight`
  0.5, `bone` the role (`LEFT_FOOT`, `RIGHT_FOOT`) so a set serves any rig with the roles: the
  loops, starts, stops, pivots, turns in place, crouch moves and turns, landings and get-ups. A
  synced clip's markers are at the same times. The names are the events example's, so its
  footprints and footstep sounds work on the toolkit graph unchanged (a game's footstep sounds and
  decals hear `animation.notify`). The tool gets `--roles` to print roles in `bone`.
- **L10. Root curves at runtime.** A clip's root curves (ground distance and yaw from its start
  over its time, and its root speed, distance over duration) are read from its own buffer's
  `root` track at its first binding and cached per clip, as the binding is: no manifest or scene
  data change. A clip set's clip may give `speed` (m/s) over the root's: the feet's speed, for the
  backward and sideways clips (p381). Speed matching (L14), distance matching (L2) and the turns'
  yaw (L3) read them.
- **L11. The presentation offset (p380 D6) is the instance's.** `AnimationData` gets a
  presentation transform that the evaluator writes as the skinned meshes' local transform in the
  root: a **mount** (static: a translation, a yaw and a uniform scale) times a **drift** (dynamic:
  the turn in place's yaw lag, the stairs' height smoothing, the crouch's lean, the get-up's held
  tilt; Phases 2-4). For a character the mount is derived at the attach from its controller's
  config and the rig standard (down half its `height`, the rig's +z turned to the body's +x,
  scaled to the capsule's height, L15); a character asset's `animation.mount` (`{ offset?, yaw?,
  scale? }`) and `setAnimationGraphAsync`'s `mount` option override it. The showcase's and the
  events example's stand-ins go, and a JSON character's imported visual casts and receives
  shadows. Engine minor.
- **L12. Pose modifiers are the graph's data** (p380 D10). `AnimGraphDef.modifiers`, an ordered
  list run after the layers' combine and before the bone write (p384 G3's slot), each `{ type,
  weight?, … }` naming bones by role: `STRIDE_WARP` (the legs' stride scaled about the hips by
  the share of the speed the rate's clamp left over, the pelvis lowered to keep the feet down),
  `ORIENTATION_WARP` (the hips and legs turned toward the move up to a limit, the spine turned
  back so the chest keeps the facing), `FOOT_LOCK` and `FOOT_IK` (Phase 4). `weight` a number, a
  Fact or a Var, skipped at 0; compiled with the graph (in the JSON schema too), its scratch made
  at the attach, no allocation a frame; a missing role refuses the attach (warned). p400 adds its
  solvers to the same list.
- **L13. The velocity in the facing's frame.** The character's source adds `velocityForward` and
  `velocityLeft` (m/s, the ground velocity relative to a platform, positive forward and left) and
  `intentForward` and `intentLeft` (the last step's move, 0-1): the 2D blend spaces' axes and the
  starts' choice.
- **L14. Rate matching on the AnimState.** An AnimState's `match: { speed, clamp? }` (`speed` a
  numeric Fact or Var, `clamp` default `[0.8, 1.25]`, open question 1): its playback rate is that
  value over its clips' blended speed (each clip's L10 speed × the mount's scale, by blend weight;
  under 0.05 m/s, rate 1), clamped and multiplied into its `speed`; the share outside the clamp is
  its stride ratio, which `STRIDE_WARP` reads.
- **L15. The mannequin fits the capsule, the configs stay** (the user, 2026-12-11; open question
  4). A character's derived mount scales its rig to the controller's `height` (the rig's height
  from its rest pose's head, so 0.88 for the Ækasha mannequin in the 1.6 m capsule), and speed
  matching counts the scale (L14). The gym's and the Character example's configs don't change, so
  their path hashes and the example's baselines hold; the crouch walk at 3.33 m/s plays its 0.75
  m/s clips past the clamp (stride warping, then a faster rate): accepted for these scenes. A
  scale of 1 (`animation.mount.scale`) keeps a rig its own size.
- **L16. A pivot clip above a speed** (the user, 2026-12-11; open question 2). A reversed intent
  (`intentForward` / `intentLeft` against the velocity past about 135°) above about 2.5 m/s plays
  `Jog_Pivot_L` / `_R` (the turn's side from the intent), its travel distance-matched to the
  capsule's reversal; below that speed the stop by the planted foot and a 180° start. Phase 2.
- **L17. The gym's player is the mannequin, the capsule beside it** (the user, 2026-12-11; open
  question 5). `topDownChar` (TANK, the follow camera's target, the input script's WASD player)
  gets the Ækasha mannequin on `humanoidLocomotion`; `arrowKeysChar` keeps the beaked capsule as
  the comparison and `testDummyChar` stays a capsule. Phase 5.
- **L18. The drift's yaw is an AnimState's `yaw`** (2026-12-12, L3, L11's dynamic part). How the
  visual's yaw relates to the body's in that AnimState:
  - `'BODY'` (the default): the drift's yaw eases back to 0 at the graph's `drift.yawRate` (rad/s).
  - `'HOLD'`: the visual keeps its world yaw, and the body's turn goes into the drift up to the
    graph's `drift.maxYaw`. Past that the visual turns with the body (a held turn key at
    `rotateSpeed` outruns any clip).
  - `'CLIP'`: the AnimState's clips' root yaw is taken out of their pose (the top bone's turn about
    up, by its L10 root curve, as `inPlace` takes x and z), and the visual turns from its yaw at the
    entry toward the body's yaw by the share of its clip's turn played so far (root yaw over total
    turn, 0-1). The clip's end lands on the body whatever the clip's angle and however far the
    body turned meanwhile, so a 90° clip serves a 60° lag, a start at an angle and a pivot alike.
    In a blend, the heaviest clip's turn counts. A clip that turns under 1° counts as `'BODY'`.
  - The body's yaw is its **shown** yaw (the instance root's world matrix), not `charRotation`,
    which runs ahead of the shown body by the interpolation's delay.
  - The built-in `yawDrift` (rad, positive left: the visual's yaw less the body's) is in
    conditions, per instance.
  - The drift is written after the graph's evaluation, in the same frame (today `writePresentation`
    runs before the pose).
- **L19. Distance matching is the match's `distance`** (2026-12-12, L2). An AnimState's `match`
  takes `distance` in place of `speed`; its clips' time comes from their L10 root path's length,
  over the visual's scale:
  - `'START'`: the length equals the body's ground path since the AnimState's entry.
  - `'STOP'`: the length left to the end of its travel equals the character's `stopDistance`.
    Once the body is still, the clip plays on by time to its end (the settle).
  - `'PIVOT'`: `'STOP'` up to the clip's turning point, then `'START'` from it once the body
    reverses. The turning point is the root path's farthest point along its start direction, found
    by `RootMotion.ts` and cached with the curves.
  - The time's rate is kept in the match's `clamp`, default `[0.5, 3]` for a distance. The capsule
    starts and stops 3-10× quicker than the clips, and the entry jumps into the clip at its
    distance rather than at 0. Tuned in the showcase's row.
  - A Phrase's start and stop take a `match` of their own, over the Phrase's: the loop matches
    speed, the starts and stops distance.
- **L20. The Facts the starts and stops read** (2026-12-12; the character's source, read by field
  name as `mountOnCharacter` reads `config.values.height`):
  - `stopDistance` (m): how far the body still goes on the ground before it stops or reverses,
    v² / 2a. Against a reversing move (the move against the velocity), a is the controller's
    `accumulateVeloPerInterval`, × the crouch's multiplier as `applyMove` does. Otherwise a is the
    grip's deceleration: observed from the speed's fall while the grip holds (`hasMoveInput`
    false), starting from section 1's measured value, so ice or another ground corrects it.
  - `targetSpeed` (m/s): the speed the move asks for, `maxVelocity` × the run or crouch multiplier
    × the intent's length. It picks a walk start or a jog start before the body has a speed.
  - `turnsToMove` (BOOL): the controller's `turnToMoveDirection`. A start at an angle turns its
    clip only when the body turns toward the move. TANK backward and a strafe start in the loop
    instead.
- **L21. The graph's starts, stops, pivots and turns** (2026-12-12, the toolkit graph):
  - **`move` becomes a Phrase** with the blend space as its loop.
  - **Starts:** only from a standing body (`speed` under 1 m/s), and only with `turnsToMove`. Each
    is chosen by the move's angle to the visual (`intentAngle - yawDrift`): forward under 45°, 90°
    left or right to 135°, 180° past it, as a walk or a jog by `targetSpeed` (2.5 m/s, L16's
    line). Each start is `yaw: 'CLIP'` and `distance: 'START'`.
  - **Stops:** by the planted foot (`after`) and the speed (walk under 2.5 m/s), `distance:
'STOP'`.
  - **`idle`** is `yaw: 'HOLD'`, with `Turn90_L` / `_R` past 60° of `yawDrift` and `Turn180_L` /
    `_R` past 135° (`yaw: 'CLIP'`, back to `idle` at their end).
  - **The pivots** (L16): rows from the Phrase when the intent is against the velocity past 135°
    (`intentForward * velocityForward + intentLeft * velocityLeft` under -0.707 × `speed` ×
    `intentAmount`) above 2.5 m/s, their side from the cross product's sign; `yaw: 'CLIP'`,
    `distance: 'PIVOT'`, back into the Phrase (its loop, since no start holds at speed).
  - **Not in Phase 2:** the library has one forward start a gait (no left- or right-foot choice),
    the crouch turns are Phase 4's, and `Sprint_Enter` / `_Exit` are left out (the blend space
    reaches the sprint).

## Phases

### Phase 1: Idle, walk, run and the blend spaces — done

The graph's base layer: idle, a 2D blend space over speed and direction for walk and run (forward,
backward, strafes, diagonals), sprint; the clip set; speed matching and stride and orientation
warping (L1); sync groups across walk and run. The mannequin and the MPFB2 human in
`animationShowcase`'s locomotion row on a scripted path (the course's script brain).

Sections (2026-12-11), each stopped for review:

1. **The runtime's parts** (engine, no data yet): L10's root curves and speed per clip (read at
   its first binding, cached; the clip set's `speed`), L13's four Facts, L14's `match` on an
   AnimState (types, the JSON schema, the compile, the runtime's rate and stride ratio), L8's one
   notify per blend. Tests on `AnimGraphTestRig.ts`' character (its clips given root motion), the
   schema tests; the events example's notify count unchanged.
2. **The mount** (L11's static part): the presentation transform on `AnimationData`, written by
   the evaluator into the skinned meshes' local transform (the drift at identity until Phase 2),
   derived for a character at the attach (code and JSON), `animation.mount` in the character
   schema and `mount` on `setAnimationGraphAsync`; a JSON character's imported visual casting and
   receiving shadows (`CharacterSceneSpawn.ts`). The showcase's and the events example's
   stand-ins removed; their snapshots and the footprints' places unchanged.
3. **The toolkit graph and its sets:** `src/toolkit/animations/humanoidLocomotion/` with
   `humanoidLocomotion.animGraph.json` (the base layer: `idle` with its variants, `move` a 2D
   blend space over `velocityLeft` / `velocityForward` with the walk ring, the jog ring, the sprint
   forward and the idle at the centre, synced on `feet` and matched on `speed`; the rows between
   them), `humanoidLocomotion.clipSet.json` (over `ualHumanoid` and `ualHumanoid_gapClips`) and
   `humanoidLocomotionMpfb.clipSet.json` (over `mpfbHumanClips` and `mpfbHumanGapClips`, the
   same slots), the markers and role notifies from `findSyncMarkers.ts --notifies --roles` (the
   flag added, with its test); a test that both sets have the same slots, markers and notifies;
   the toolkit's `CREDITS.md` and the gather's checks.
4. **`STRIDE_WARP` and `ORIENTATION_WARP`** (L12's list and its first two modifiers): the
   definition, the schema, the compile against the rig's roles, the runtime's slot after the
   combine, the debug section's rows (each modifier's weight and what it did this frame); tests
   on the test rig (a stride scaled, the feet's height kept; the hips turned, the chest's
   direction kept).
5. **The showcase's locomotion row and the checks:** the Ækasha mannequin and the MPFB human as
   JSON characters on the toolkit graph, driven by a script on the step clock (the eight
   directions at walk, jog and sprint speeds, strafes with the facing held, a speed past the
   sprint and under the walk); its scene runner variant (standing at the 120 probe steps); `yarn
   test`, `yarn verify:scenes --only animationShowcase,exampleEvents,thirdPersonGymScene`, `yarn
   sbp`, `yarn verify:baselines`; the Animation CLAUDE.md's sections.

As built (sections 1-5, 2026-12-11 / 12):

- **Section 1:** the root curves are read when a graph's playback is made (`ClipSets.ts`'
  `createGraphPlayback`, `RootMotion.ts`' `getClipRootMotion`, cached per clip buffer and rig),
  not at the binding: the speed match needs them before the first sample. The playback carries
  `rootMotion` and `rootSpeed` (the clip set's `speed` over the root's, the clip's metadata like
  its markers). L8's notify weight goes in through `notifySpan[NOTIFY_SPAN.WEIGHT]` (the player
  writes its clip weight there). `AnimGraphInstance.visualScale` is the mount's scale.
- **Section 2:** the mount is `AnimationData.presentation` (`PRESENTATION`'s slots: the mount's x,
  y, z, yaw and scale, and the drift's x, y, z and yaw for Phase 2), written into the skinned
  meshes' Object3Ds and `TRANSFORM`s by `evaluateAnimation` only when `dirty`. `restHeight` (the
  skinned meshes' rest box top, `SkinnedBounds.ts`' `getSkinnedRestBox`) is what L15's fit scales
  from. A public `setAnimationMount` beside the graph's `mount` option. A JSON character's mount is
  applied when its body binds (`bindRootCharacter`): its meshes stand at the group's origin until
  then. The JSON characters at 1.8 m now show at 1.8 / 1.82 of the mannequin's size (the showcase's
  snapshots within tolerance). `getSkinnedBoundingSphere` lost its unused `margin` parameter. Fixed
  after section 4: the body bound (`bindRootCharacter`, and the attach's `character`) only once
  the character has its controller; bound in the gap between `createCharacter`'s `CHARACTER` and
  the dynamic controller's (an await of the mass on `WORKER_THREAD`), the mount had no height and
  the events example's walker stood half its height up, on some revisits.
- **Section 3:** the feet's own speed (L10's clip set `speed` for the sideways and backward
  clips) couldn't be measured reliably from the GLBs (the planted window is a few frames of heel
  to toe roll; the sprint read 0.5 m/s): the sets give none, and the showcase's row tunes them by
  eye (section 5). The library's walk diagonals are the forward walk with the pelvis turned 35°
  toward the diagonal (the legs' tracks identical). The two sets come from one table
  (`devTools/animation/buildHumanoidLocomotion.ts`, its test checking the files), the MPFB copy's
  plants taken as the library's (two sideways walks differ by a frame); `Jog_Left_Loop`'s second
  `footR` (0.6 s, the foot settling) dropped. A clip set asset takes a `description`. Role
  notifies need the instance's role map, so the gather writes a scene's `rigs` when its sets'
  notifies name a role too (`getClipSetNotifyRoles`), not only its graphs' masks.
- **Section 4:** the modifiers are `graph/PoseModifierCompile.ts` (`ANIM_MODIFIER`,
  `ANIM_MODIFIER_ROLES`, `compileAnimModifiers`; split from `AnimGraphCompile.ts` for its size),
  `graph/PoseModifiers.ts` (the attach's `createPoseModifiers`, the frame's `applyPoseModifiers`
  at the end of the runtime's `evaluate`) and `graph/PoseMath.ts` (the bones' transforms in the
  root's space down a chain of only the bones a modifier reads, and Daniel Holden's two-bone solve,
  for Phase 4's foot IK too). `STRIDE_WARP` takes `layer` and `clamp` (the stride ratio's range,
  default `[0.5, 1.5]`), no direction: it scales along the direction the layer's clips travel
  (`ClipRootMotion.directionX` / `Z`, added: the net ground displacement), turned by the
  `ORIENTATION_WARP`s run before it, so the two go in either order. L15's "then a faster rate" is
  built: with a layer's `STRIDE_WARP` at a weight, the speed match clamps the stride ratio to the
  warp's range and the rate leaves the match's clamp by the rest (a matched AnimState at speed 0
  stands still then). `ORIENTATION_WARP` takes `direction: { left, forward }` (two numeric Facts or
  Vars) and `maxAngle` (degrees, default 45), and turns by the move's angle less the clips'
  travel direction's, × the share of the pose whose clips travel: with the toolkit's blend space
  it turns what the blend misses, with a clip per direction the whole angle. Roles: `HIPS`, each
  side's `UPPER_LEG`, `LOWER_LEG`, `FOOT`; `HIPS`, `SPINE_1`, and `SPINE_2` / `SPINE_3` when
  mapped. The gather fails a character whose rig lacks a required one, and counts the modifiers'
  roles for a scene's `rigs`. The toolkit graph has both (defaults, tuned in section 5). The pelvis
  drop has internal limits (a leg's reach 0.98 of its length, the drop at most 0.2 of it), not
  options. Tests on `AnimGraphTestRig.ts`' new small humanoid (import `humanoid`, `HUMANOID_ROLES`).
- **Section 5:** the locomotion row is `animationShowcase`'s first row (key 1; the other rows' keys
  moved up one, the horse's to `-`), in front of the graph row on a ground of its own (the stage's
  ground box 25 m longer forward, a fixed body under the row) that no other camera sees (tested),
  its preset framing the row's `area`. Its characters are the scene JSON's
  `animationShowcaseLocomotion` (Ækasha mannequin) and `animationShowcaseLocomotionMpfb` (MPFB
  human; `animationShowcaseSkin` moved from the scene's inline materials to a file, since a
  character asset names a material file), `mount.scale` 1 (each rig its own size, so the match
  reads the clips' own speeds), `maxVelocity` 12. **Not the course's script brain:** a step system
  in the scene folder (`animationShowcaseLocomotion.ts`, on the simulation lint) writes their
  intents, as the graph row's runner does, so the script loops, each leg steers toward its end
  (the speed-ups, corners and slides don't add up), and the labels read its legs. The script:
  the facing held toward the camera, a star of eight legs at 135° steps (each direction once, the
  path closing) at the walk ring's and the jog ring's velocities (the graph's points, tested
  against the JSON) and at 8.25 m/s in every direction, a dash at 12 m/s and back, a step at 0.5
  m/s and back, 3 s standing first (the probe's 120 steps); the second copy mirrored. **Two clip
  sets in one scene:** the graph row's `animationShowcaseBase` named the walk, jog and sprint loops
  with markers only, and a clip's metadata is the first set's, so the toolkit set's notifies were
  dropped (warned); the base set now gives the toolkit set's markers and role notifies for them.
  The clip player row's notifies copy plays `Dance_Loop` (its code registration replaced
  `Walk_Fwd_Loop`'s notifies for every instance, the locomotion row's too). Checks: `yarn test`;
  `yarn verify:scenes --only animationShowcase,exampleEvents,thirdPersonGymScene` (the events
  example passes with its notify counts unchanged; the showcase fails only on what's new: the
  step system, the two characters' paths, the Animation tab's shot, the player and arm rows'
  snapshots (the notifies copy's clip); the gym only on its baseline being older than p379's
  merge, its path hash unchanged); `yarn verify:baselines` (sections 1-4's API, the chunks' growth,
  the new `Label.js`; docs 100 %, no debug code); `yarn sbp` over three budgets (below).
- **After section 5's review** (the user, 2026-12-12): the defaults look right in the row for
  now (no clip set `speed`, the modifiers' default `clamp` and `maxAngle`, the markers as
  written); tuning comes back with Phase 2's starts and stops if they show it. The budgets
  raised: the showcase's data put about 2 kB gzip into the first download (the toolkit graph,
  its two sets, the three rigs their role notifies need, two characters): `initial` 448 → 450,
  `assets/index.js` 443 → 446, the `app` group 42 → 45 KiB. **A role notify on an instance
  without a graph** (the MPFB row's copies on the clip player, told the toolkit set's notifies
  on `mpfbHumanClips`, warned that `LEFT_FOOT` isn't a bone) now takes its import's rig's roles
  from the scene's data (`AnimationEvaluate.ts`' `getNotifyBones`, `findSceneRigRoles`, as an
  attach without `roles` does); the scene data lookup moved into the seam's lazy chunk,
  `AnimGraphSeam.js` → `AnimGraphSceneData.js` (0.6 kB gzip), so a scene playing clips without
  a graph downloads about 0.4 kB more with the player, and the Animation page names the player's
  own chunk (`AnimationPlayer.js`) for its size. The scene runner's and the committed baselines
  recorded.

### Phase 2: Starts, stops, pivots and turns — done

L2 and L3, the root offset (p380 D6); the gap clips where the library has none.
(Grounded 2026-12-11: the drift's yaw lag (L11) takes a turn clip's root yaw out of the pose; the
capsule's stop deceleration measured on the gym's ground before the stops' distance matching; the
pivot as open question 2 decides.)

Checked against the code (2026-12-12):

- **The capsule's three changes of speed** (`Locomotion.ts`, `Friction.ts`):
  - A start or a reversal is `applyMove`'s acceleration, `accumulateVeloPerInterval` (30 m/s²,
    the crouch's × 1.9), with the capsules' friction at 0.
  - A stop writes nothing: with no move on walkable ground the grip comes back (`updateFriction`,
    `!state.hasMoveInput`, from the next physics step), and Rapier's friction stops the body.
  - A reversal at 5.55 m/s turns the body 0.51 m on, in 0.19 s.
- **The gap clips** (the lock's manifests):
  - The 90° and 180° starts turn their root 90° or 180° (`Walk_Start_90_L` 1.70 m over 2.2 s,
    `Jog_Start_180_R` 4.13 m over 2.13 s), and the left and right versions differ in length.
  - `Jog_Pivot_L` / `_R` turn 180°.
  - The library's `Turn90_L` / `_R` (2.0 s) and `Turn180_L` / `_R` (1.67 s) travel nothing.
  - `Crouch_Turn*` are the gap clips', for Phase 4.
- **The presentation write:** `evaluateAnimation` writes it (`writePresentation`, when `dirty`)
  before `poseGraphInstance`, so a drift the graph writes would show a frame late. Section 2
  writes it after.
- **The files' sizes:** `AnimGraphRuntime.ts` is 894 lines (over the standard, its header says
  why), so the drift and the distance match go into files of their own (`graph/RootDrift.ts`,
  `graph/DistanceMatch.ts`).

Sections (2026-12-12), each stopped for review:

1. **The capsule measured, and the Facts** (engine; L20). A Rapier test on `MAIN_THREAD`, as
   `MotionFactsRapier.test.ts` (the gym's ground friction and the gym's config), records:

   - the stop from 3.7 and 5.55 m/s: the deceleration over time, the distance, the time; whether
     the grip's deceleration is constant (Coulomb) decides whether the observed estimate needs
     smoothing;
   - the reversal at 5.55 m/s, the start to 3.7 and 5.55 m/s, and a turn at `rotateSpeed`.

   The figures go into this plan. `CharacterFacts.ts` gets `stopDistance` (with its observed grip
   deceleration, per instance), `targetSpeed` and `turnsToMove`. The test checks `stopDistance` at
   a stop's first shown step, and at a reversal's, against the distance the body then goes
   (within 10 %).

2. **The drift's yaw** (engine; L18):
   - The AnimState's `yaw` (types, the JSON schema, the compile; a Phrase's starts and stops
     take their own), and the graph's `drift: { yawRate?, maxYaw? }`.
   - A `'CLIP'` AnimState's clips' root yaw out of their pose (`PoseBlend.ts`' accumulate, a
     `POSE_INPUT` beside `IN_PLACE`).
   - `graph/RootDrift.ts`: the body's shown yaw from the root's world matrix, the three modes,
     `PRESENTATION.DRIFT_YAW` written after the graph's evaluation (`writePresentation` moved), and
     `yawDrift` among the built-ins.
   - The Animation debug section's drift row.
   - Tests on the test rig, which gets a turn clip with a root yaw track: `'HOLD'` keeps the
     visual's world yaw while the root turns, up to `maxYaw`; `'CLIP'` lands on the root's yaw at
     its clip's end, with the root still turning during it; `'BODY'` eases at `yawRate`;
     `yawDrift` in a row's condition.
3. **Distance matching** (engine; L19):
   - `match.distance` (`'START'`, `'STOP'`, `'PIVOT'`) and its clamp, and a Phrase start's and
     stop's own `match`.
   - `RootMotion.ts`: the turning point and the length-to-time lookups.
   - `graph/DistanceMatch.ts`: per active AnimState, its entry's distance and a pivot's half.
   - Tests on the test rig: a start's clip time follows the body's path; a stop's end of travel
     lands where the body stops, then the settle by time; a pivot's turning point lands at the
     reversal; the clamp holds a blocked body's start at its minimum rate.
4. **The toolkit graph's starts, stops, pivots and turns** (data; L21):
   - The build table's new slots: the walk and jog starts (forward, 90° and 180° each side), the
     stops, the pivots and the four turns. Their plants and role notifies come from
     `findSyncMarkers.ts --notifies --roles` (L9: a turn in place steps too), checked against the
     MPFB copies, in both sets.
   - The graph's Phrase, turn AnimStates, pivot rows and `drift`.
   - The test (both sets' slots; the graph's points and thresholds against L21) and the gather.
5. **The showcase's row and the checks:**
   - The locomotion row's script gets: starts from standing in each direction at walk and jog
     speeds, with `turnToMoveDirection` on for those legs (the step system writes the config the
     tick reads); stops at both speeds onto either foot; a pivot each side; turns in place by
     `faceYaw` (45°, 90°, 180°, and a held turn past `maxYaw`). The labels show the AnimState and
     `yawDrift`.
   - The thresholds, clamps and `yawRate` tuned by eye, and the clip set `speed`s if the starts
     and stops show they're needed (section 5 of Phase 1 left them).
   - The checks: the row's scene runner variant, `yarn test`, `yarn verify:scenes --only
animationShowcase,exampleEvents,thirdPersonGymScene` (the path hashes unchanged), `yarn sbp`,
     `yarn verify:baselines`.
   - The Animation CLAUDE.md's Root motion and the speed match (the distance match), The mount (the
     drift), and the Phrases; the character source's Facts.

As built (section 1, 2026-12-12):

- **Measured** (`CapsuleMotionRapier.test.ts`, the character folder: the gym's ground, friction 2,
  and the gym's config; 60 Hz steps). Each phase is measured from the state its first tick left:
  - **Start:** the walk's 3.7 m/s in 7 steps over 0.233 m; the run's 5.55 m/s in 11 steps over
    0.544 m.
  - **Stop:** the walk in 19 steps over 0.555 m, the run in 28 steps over 1.251 m. The deceleration
    is constant from the stop's first step: 0.204 m/s a step, 12.26 m/s². That is Coulomb friction
    at μ 1.25 × g (the capsule's grip, Rapier's default 0.5, averaged with the ground's 2), so the
    distance is v² / 2a within 5 mm.
  - **Reversal at the run's speed:** 11 steps, 0.4675 m on before it turns (v² / 2a at 30 m/s², less
    half a step's travel: the move's change is applied before the step moves the body), then 0.54
    m back up to speed.
  - **A 90° turn by `faceYaw`:** 19 steps (0.31 s).
- **The Facts** (`CharacterFacts.ts`):
  - **`stopDistance` against a reversing move:** v² / 2a **plus** half a step's travel. The state's
    velocity has the tick's change in it, while its position is still the step before's.
  - **The grip's deceleration:** observed per source in `CHARACTER_FACT_NUMBER`'s new slots (`GRIP`,
    `TIME`, `STOP_SPEED`, `STOP_TIME`), from 0.1 s into a stop on. The time is the shown step clock's
    seconds, else the frames' advances. An observation over 50 m/s² is a knock and isn't taken.
  - **Before the first observation:** `DEFAULT_GRIP_DECELERATION` 12.26, the gym's ground.
  - **`targetSpeed`** follows `applyMove`'s max. **`turnsToMove`** reads `turnToMoveDirection`.
    Both read the config by key, as the mount reads `height`.
- **Against the body's own stop** (`graph/CharacterFactsRapier.test.ts`, the animation side: a
  character test importing animation code makes a feature cycle), predicted / went:
  - walk stop 0.558 / 0.555 m, run stop 1.256 / 1.251 m, reversal 0.467 / 0.468 m;
  - the grip observed at 12.3 m/s².
- **Also updated:** the Hub's Animation page lists the three Facts in its table, and the Animation
  CLAUDE.md's character source line has them.

As built (section 2, 2026-12-12):

- **`CLIP`, memoryless.** The visual doesn't lerp from its yaw at the entry; each frame it closes
  the share of its gap to the body that the heaviest clip's turn played of what it had left:
  drift × (1 − share after) / (1 − share before).
  - The two shares are the clip's root yaw over its whole turn, at the layer's phases before and
    after the frame's advance (`phasesBefore`).
  - With a still body it's the same lerp. A body that turns on is chased, and the clip's end lands
    on it.
  - It needs no entry state: an AnimState back from fading out, or one landed mid-clip by a sync
    group, goes on from where it is.
- **When it runs:** right after the base layer's advance and before its rows, not after the
  evaluation.
  - Its rows read this frame's `yawDrift`, so a turn starts in the frame the lag passes its
    threshold.
  - A turn clip reaching its end puts the visual on the body before its row (`exitPhase` 1) leaves
    it. Run at the end, the next AnimState's `HOLD` would have kept the clip's last step as a
    residue.
- **The strip:** `BoundClip.trackRoots` is 2 for a top bone's rotation track (1 stays its
  translation, `inPlace`'s). `POSE_INPUT.YAW` turns that track by the opposite of the root curve's
  yaw at the clip's time (`RootMotion.ts`' twist about the parent's up from the first key).
  `resetPoseAccumulator` zeroes it, so the clip player's path never strips.
- **The presentation:** `writePresentation` runs again right after a graph's pose, so the drift
  shows in its own frame.
  - A graph using `yaw` on an instance without a presentation (no character, no `mount`) gets one
    at the root's origin at the attach.
  - A settle resets the drift (`resetDrift`).
- **The definition:** `drift: { yawRate?, maxYaw? }` is in degrees (default 180°/s and 120°), as
  `ORIENTATION_WARP`'s `maxAngle` is; `yawDrift` is in radians, as the Facts it's compared with
  (`intentAngle`).
  - A Phrase's start and stop take their own `yaw`; the loop takes the Phrase's.
  - `yaw` on another layer than the base is a compile error.
  - `usesDrift` (any mode but `BODY`) gates every drift cost.
- **The debugger:** the Animation section has a Drift row ("22.5° right · HOLD") when the graph
  uses the drift.
- **Tests:** `RootDrift.test.ts` (the test character's `stride`, 90° left over 1 s, as the turn
  clip; the root group as the body), `AnimGraphCompile.test.ts` and `_dbg__AnimationSection.test.ts`.
- **For Phase 6:** the Animation CLAUDE.md has The drift. The Hub's Animation page doesn't have it
  yet; the yaw modes and `drift` go into its graph section.

As built (section 3, 2026-12-12):

- **The definition:** `match` takes `AnimDistanceMatchDef`
  (`{ distance: 'START' | 'STOP' | 'PIVOT', remaining?, clamp? }`) beside the speed match.
  - `remaining` names the value to stop or turn in (default `stopDistance`, which the graph must
    declare); a `START` with one is a compile error.
  - One clip (`{ slot }`), played `ONCE`; the clamp's default is `[0.5, 3]`.
  - A Phrase's start and stop take their own `match` over the Phrase's: the loop matches speed,
    they match distance.
  - The schema's `match` is a union of the two strict objects, so its errors name the field.
- **The body's path:** an odometer on the instance (`AnimGraphInstance.travel`), the root's world
  ground position frame to frame, its shown pose like the drift's yaw; reset at a settle; only for
  a graph with a distance match (`usesDistance`).
  - It counts a moving platform's carry too, which `stopDistance` (relative to the platform)
    doesn't: a start on a moving platform runs ahead. Left for now.
- **The clip's points** (`RootMotion.ts`, cached with its curves):
  - `travelEndTime`: the first key within 1 cm of the whole path.
  - `turnTime` and `turnDistance`: the key farthest along the way its first 10 cm went. A clip
    that doesn't turn back has it at its travel's end.
- **The time:**
  - **The entry:** the first advance after a fresh entry jumps to its distance and sets the phase
    before it too. It's a seek, so the notifies it skips aren't told.
  - **After it:** the time goes toward its distance at a rate within the clamp × the AnimState's
    `speed`. A blocked body's start plays at the least rate.
  - **`STOP`:** its target is capped at its travel's end; past it, the clip plays on by its time
    (the settle).
  - **`PIVOT`:** turns when the distance left is under 2 cm or has grown 5 cm past the least seen
    (the body's speed after the reversal gives a growing distance), then counts the path since then
    from the turning point.
- **Where it runs:** in the layer's advance, after the phases advance and before the clips' events
  are queued. It overrides a synced AnimState's phase too. In a crossfade the group's others were
  placed against the leader before that; fine for a start's or a stop's `INERTIALIZE`, which
  leaves it alone.
- **Tests:** `DistanceMatch.test.ts`, on the test character's new `halt` (1 m in 0.5 s, then
  still) and `pivot` (1 m out and back) clips beside `stride`, with the root group as the body;
  also `RootMotion.test.ts`, `AnimGraphCompile.test.ts` and `AnimationSchema.test.ts`.
- **`AnimGraphRuntime.ts`** is 939 lines. Its header's reason holds; the new parts are their
  own files.

As built (section 4, 2026-12-12):

- **The plants:** `findSyncMarkers.ts` on the gap clips and the library's turns, with
  `ualMannequin.rig.json`, checked against the MPFB copies (`mpfbHuman.rig.json`): within a frame
  everywhere; the library's kept, each difference noted in the table.
  - The four starts with one plant (both forward starts, `Walk_Start_90_R`, `Walk_Start_180_R`)
    get `footL` at their end: a synced `ONCE` clip needs two markers, and it's half a cycle after
    their last plant, where their loop takes over (the showcase's set gave `Walk_Start_Fwd` the
    same).
  - `Jog_Stop_R`'s second `footL` (0.733 s, the foot settling after 0.417) is dropped.
  - `Walk_Start_90_L` keeps both of its early plants: the right foot pivoting at 0.45 s, the left
    stepping out at 0.567 s.
  - The turns' plants are notifies only; the turns aren't synced.
- **The table's 20 new slots:** `walkStart*`, `jogStart*` (`Fwd`, `90L`, `90R`, `180L`, `180R`),
  `walkStopL` / `R`, `jogStopL` / `R`, `jogPivotL` / `R`, and `turn90L` / `R`, `turn180L` / `R`.
  Both sets have them.
- **The graph** (L21 as decided, the names its own):
  - **States:** `idle`, `move`, `turnLeft90`, `turnRight90`, `turnLeft180`, `turnRight180`,
    `pivotLeft`, `pivotRight`.
  - **Rows into `move`:** from `idle` and from each turn when `intentAmount > 0.1 || speed > 0.5`,
    a move before a turn in the table's order.
  - **Turn rows:** a 180° turn's row is tried before its 90° one; a turn goes back to `idle` at its
    end. Every switch is 0.2 s `INERTIALIZE`.
  - **Starts:** need `speed < 1`; the angled ones need `turnsToMove`, the forward ones don't (a
    tank's forward move starts too).
  - **Stops:** the Phrase's `stopWhen` is `intentAmount < 0.1`.
  - **Pivots:** need `turnsToMove` (without it the clip's turn would have no body turn to land
    on). They're synced on `feet`, so the Phrase's loop lands on the pivot's foot when the pivot
    returns to it.
  - **Drift:** 180°/s and 160°; past 135° is reachable only under a 160° maximum.
- **The warps and a `CLIP` AnimState's turning clips** (an engine change): both warps read the
  clips' travel direction, which now leaves out a clip turning 1° or more in a `CLIP` AnimState.
  - Its net travel turns with it, so a 90° start's sideways travel would have twisted the hips
    45° against a body already facing the move.
  - Tested on the test humanoid's new `sidestep` clip (1 m left, turning 90° left).
- **A known limit:** the starts' angle `intentAngle - yawDrift` isn't wrapped (conditions have no
  function for it). Past ±180° (a move far behind a visual lagging far the other way) a start may
  take the wrong side; only possible with a drift of over 45°, which `idle`'s turns keep rare.
- **The checks:**
  - `devTools/animation/humanoidLocomotionGraph.test.ts` runs the graph's compiled rows and Phrase
    choices on values (the starts, stops, pivots, turns and each part's match and yaw).
    `devTools/engineImports.test.ts` allows `AnimCondition.ts` and `Phrases.ts` for it, with the
    reason.
  - The showcase's `animationShowcaseBase.clipSet.json` gives the toolkit set's notifies for
    `Walk_Start_Fwd` and the walk stops, which both sets now name. A clip's metadata is the first
    set's, and its markers were the same already.
  - `animationShowcaseLocomotion.test.ts` reads the blend space from `move`'s Phrase loop.
- **Not checked yet:** the clips' sync maps and the graph on a character are attach-time, so
  section 5's row shows them.

As built (section 5, 2026-12-12):

- **The script's starts** don't zigzag: the jog starts travel 4.1-5.9 m and turn up to 180°, more
  than the row's area holds. Each start is a `face` wait turning the body in place to minus the
  start's angle (which plays a turn clip), a move toward +z with `turnToMoveDirection` on (the
  step system writes `config.values` and calls `onChange`), a stop, a strafe back facing the camera
  and a wait. Walk 1.4 m/s over 3 m, jog 4 m/s over 7 m, the angles 0°, ±90° and ±170° (180°'s
  side would be a toss-up). So the setup turns are the turns in place, and the turns section is a
  45° turn and a held one. The jog's strafe back waits 3 s before the next turn: a turn begun in
  the jog stop (`BODY`) leaves only part of its angle for `idle`'s drift, and the 90° starts read
  as forward ones. The test checks each start's angle band and gait and each pivot's reversal and
  side, unmirrored and mirrored.
- **The labels' readers** (public, on `aekasha/animation`): `getAnimStatePart(entityId, layer,
  world?)` (`start:<slot>`, `loop`, `stop:<slot>`; null outside a Phrase) and
  `getAnimYawDrift(entityId, world?)` (radians, positive left). A function of its own, not an
  option on `getAnimState`: an options object would have had to take its optional `world`.
- **The check** was a log, not the eye alone: each copy's AnimState, part and drift per frame over
  a whole loop, in the Windows Chrome on WebGPU (the scene runner's server and launcher, the
  page importing the dev server's modules). It found:
  - **Phase 1's ground was too small:** the sprint star's last stop slid the body 5.5 m, off the
    row's physics box (x -11..11, z 18..34), and it fell for the rest of the loop (never
    grounded, so never gripped). The box is now x -16..16, z 10..40, inside the visible ground.
    Its default friction slows a body at about 5.5 m/s² (the gym's 12.26), which `stopDistance`'s
    observed grip corrects for.
  - **"Is there a move" read `intentAmount`**, the move's share of `maxVelocity`: at the row's 12
    m/s a 1 m/s walk is 0.084, under the 0.1 line, and the Phrase flickered between its loop, a
    stop and `idle`. The rows into `move` and `stopWhen` read `targetSpeed` (m/s) over or under
    0.3.
  - **Turn180 never played:** the body turns at `rotateSpeed` (286°/s), so the drift passed the
    90° turn's 60° before the 180° turn's 135°. The 90° turns wait for the body to stop turning
    (`yawRate` within ±0.5 rad/s, a Fact the graph now declares); past 135° the 180° turn fires at
    once (a held turn).
  - **A backward or sideways move ended in a forward stop clip** (the Phrase always picks a stop).
    `stopWhen` needs the body going mostly forward (`velocityForward > 0.7 × speed`, or under 0.05
    m/s: a body stopped before the row below saw it gets a stop at its settle); a new row takes
    `move` to `idle` (0.3 s `INERTIALIZE`) under 0.5 m/s otherwise, so the loop's blend follows
    the slowing body first.
  - **A spawn's rotation was lost** (engine): the dynamic controller started `charRotation` at 0
    (+x) whatever the visual's yaw, and its first tick turned the body away. It starts at the
    visual's yaw now (`createDynamicCharacter`; `CharacterSceneSpawn.test.ts`). Only the
    showcase's two locomotion characters give a rotation, so no other scene's path moves.
  - After the fixes every start, stop (both feet at both gaits), pivot and turn fires as scripted,
    on both copies and every loop.
- **Tuning by eye:** none yet beyond the above (no clip set `speed`, the clamps and `yawRate` as
  they were).
- **The checks:**
  - `yarn test` (7096).
  - `yarn verify:scenes --only animationShowcase,exampleEvents,thirdPersonGymScene`: the gym's
    and the events example's runs pass (path hashes and notify counts unchanged). The showcase
    fails only on its character path hash, on `mainThread` and `debugger` in every variant,
    naming only the two locomotion characters (the script, the ground, the spawn's facing); its
    snapshots and the graph row's runner unchanged. Its baseline recorded again.
  - `yarn verify:baselines`: Phase 2's API (sections 1-4's internal names, the four definition
    types and the two readers on `aekasha/animation`) and chunks (`AnimGraphRuntime.js` +2.8 kB
    gzip, `animationShowcase.js` +0.6, `assets/index.js` +2.0); docs 100 %; no debug code.
    Recorded.
  - `yarn sbp`: section 4's data (the graph's new parts, both sets' 20 slots; sections 1-4 hadn't
    run it) took three budgets over, raised as Phase 1's were: `initial` 450 → 452,
    `assets/index.js` 446 → 448, the `app` group 45 → 47 KiB.
  - `yarn hub:build`: no warnings.
- **Docs:** the Animation CLAUDE.md's check (the row's Phase 2 script and labels), its Phrases and
  drift lines (the readers); the Characters CLAUDE.md and the Hub's Characters page (a spawn's
  rotation sets the facing); the Hub's Animation page (the readers). The yaw modes, `drift` and the
  distance match on the Hub's Animation page are Phase 6's.

### Phase 3: Air, landings, slides, tumbles — done

Take-off standing and running, rising, apex, fall loop, the landings (L4), slide start, loop and end,
the tumble loop and the get-ups.
(Grounded 2026-12-11: during `GET_UP` the drift holds the body's tilt out of the visual, blended
from the tumble's roll; the side it lies on read from the instance root's world matrix at the
get-up's start, a built-in of the character's source.)

Checked against the code and the clips (2026-12-13; the clips sampled with `findSyncMarkers.ts`'
`sampleFootTracks`, heights in the rig's metres, the root's motion included):

- **The take-offs:** `Jump_Start` (1.33 s, in place) is crouched at its first frame (pelvis 0.52 m
  against the idle's 0.88), stretched by 0.07 s, its feet off by 0.13 s, then tucks into the air
  pose (`Jump_Loop`'s first frame) by 1.2 s. `Jump_Start_Running` (gap clip, 1.23 s, 6.6 m at the
  jog's 5.36 m/s) jogs into a stance on the right foot and takes off about 0.65 s in. The capsule
  leaves the ground the step the jump is read, so both must start at their take-off.
- **The air:** `Jump_Loop` (2.5 s) is the one upright air pose (the left knee up, the right leg
  hanging). `LiftAir_Fall_Air_Loop` lies on its back (pelvis 0.17 m, the feet up), and
  `LiftAir_Fall_Impact` slams it down onto its back into `LayToIdle`'s first pose. So rising, apex
  and fall are one clip (open question 6). The library's jumps keep the root on the ground: the
  height is the capsule's.
- **The landing:** `Jump_Land` (1.27 s) starts in the air pose (feet 0.17 m), touches down by
  0.07 s, squats deep (pelvis 0.43 m at 0.2 s) and stands by 0.8 s. That's a hard landing at full
  weight.
- **The roll:** `Roll` (1.47 s, 4.97 m forward) starts crouched (pelvis 0.51) and ends standing.
- **The slides:** `Slide_Start` (0.83 s, 3.98 m) goes from a running pose down to lying on the
  ground feet first (pelvis 0.05 m); `Slide_Loop` (2.0 s, 4.48 m/s) slides lying down;
  `Slide_Exit` (0.5 s, 2.0 m) gets up into a running pose. Each travels +z.
- **The tumble and the get-ups:**
  - `Tumble_Loop` (gap clip, 2.6 s, no root motion) is curled on its back with its centre where
    the idle's is, so it rolls with the capsule.
  - `LayToIdle` (1.53 s) and `KipUp` (1.17 s) start flat on the back (head at −0.89 m, feet at
    +0.56 m on z), stand up facing +z (towards the feet), and have no root motion.
  - `GetUp_Front` (gap clip, 2.8 s) starts face down (head at +1.52 m, feet at +0.1 m) and stands
    facing +z (where the head was), its root going 1.15 m forward, so with `inPlace` the visual
    would slide back 1 m as it stands.
  - `Hit_Knockback` (knocked onto the back, 3 m backward) is a hit, so p386 or later, not here.
- **The controller** (`Tumble.ts`, `Locomotion.ts`' `deriveLocomotionState`):
  - **What tumbles:** a landing at 9 m/s or more (`tumblingGroundSpeedThreshold`), or hitting a
    wall at 6 m/s horizontally.
  - **The tumble:** at least 2.2 s, until the body has calmed down.
  - **`GET_UP`:** an uprighting torque eased in over `gettingUpDuration` (1 s), then
    `setRotation` upright, keeping the yaw (`'YXZ'`).
  - **The yaw it gets up with:** righting the body the shortest way faces it towards its feet from
    its back and towards its head from its front, as the get-up clips stand. Section 1 checks the
    torque's path against that.
  - **What the other states are:** `SLIDE` is grounded on ground too steep to walk, or faster than
    the character moves by itself. `LAND` is pushed only after `JUMP` or `FALL`. `FALL` comes
    after `fallStateDelay`.
- **What the graph lacks:**
  - **Starting mid-clip:** no AnimState starts its clip anywhere but 0.
  - **Functions in conditions:** none, so the starts' angle isn't wrapped (Phase 2's known limit).
  - **Expressions in values:** a layer's or a modifier's `weight` and an AnimState's `speed` take
    a Fact's or Var's name, not an expression.
  - **Tilting the visual:** the presentation's drift is a translation and a yaw only, so it can't
    take a tilt out (the get-up), lay the visual on a slope (the slide) or lean it (Phase 4's
    crouch).
  - **Facing the velocity:** no yaw mode turns the visual towards the body's velocity (a slide
    downhill while facing elsewhere).

Decisions (2026-12-13):

- **L22. Landings by an additive dip** (L4 refined by the clips). Every landing under the hard line
  plays `Jump_Land` from its contact on an additive `impact` layer, its reference the clip's
  standing end. It plays over whatever the base layer plays (idle, the move Phrase, a start), at a
  weight from the landing's speed: a hop dips a few cm, a fall squats.
  - **Past the hard line** (section 1 sets it, between a flat jump's landing speed and the 9 m/s
    tumble) the landing is full body: `Jump_Land` standing or slow, `Roll` when moving
    (`distance: 'START'`, `yaw: 'TRAVEL'`).
  - **Past 9 m/s** the controller tumbles, and the tumble's row wins.
  - **The dip's notifies:** under 0.5 of weight it tells none, so a landing's sound hears
    `character.stepEvent`'s `LAND`.
- **L23. Functions and value expressions in the graph.**
  - **Functions:** conditions get `abs`, `min`, `max`, `clamp` and `wrapAngle` (to ±π). The
    toolkit graph's starts then read `wrapAngle(intentAngle - yawDrift)`, which ends Phase 2's
    known limit.
  - **Expressions:** a layer's and a modifier's `weight` and an AnimState's `speed` take an
    expression where they took a Fact's or Var's name. A bare name stays a slot read, at no new
    cost.
- **L24. `startPhase`.** An AnimState's clip (also a Phrase start's or stop's) starts at this phase
  (0-1) at every entry, a self-transition's included. It's a seek, so the notifies before it aren't
  told. The take-offs start from their take-off frame and the landing from its contact.
- **L25. `yaw: 'TRAVEL'`.** The visual turns so its clips' travel direction (`directionX` / `Z`)
  lies along the root's ground velocity, eased at `drift.yawRate`. Under 0.5 m/s it holds. The
  slide and the roll use it, whichever way the body goes.
- **L26. The drift's tilt.** The presentation's drift gets a rotation, applied about the root's
  origin with the mount's yaw after it. An AnimState's `tilt` is `'BODY'` (the default),
  `'UPRIGHT'` or `'GROUND'`, base layer only:
  - **`'UPRIGHT'`** (the get-ups):
    - **The rotation:** the root's tilt is taken out by the shortest rotation that rights it. The
      visual stands upright, facing the yaw the root will have when it rights itself that way.
    - **The place:** the visual's origin is on the ground under the root. For a character that
      ground is the tilted capsule's lowest point, from its config's `height` and `radius`, read
      by key as the mount reads `height`.
    - **The clip's root path** is played into that place, so the visual lands on the root at the
      clip's end.
    - **The blends:** it's blended in from the visual's pose at the entry over the entering row's
      duration, and back over the leaving row's.
  - **`'GROUND'`** (the slide): the visual's up turns to the ground's normal (the character's
    `groundNormal`), with its origin on the slope under the capsule (from `radius`).
  - **Phase 4:** the crouch's lean (L6) is a third use of the same rotation.
- **L27. The get-up's side.** The character's source gets two Facts, read from the instance root's
  shown world matrix (as the drift reads its yaw):
  - **`faceUp`:** the body's forward's up component, −1 face down to 1 face up. Face down plays
    `GetUp_Front`; otherwise `LayToIdle`.
  - **`bodyTilt`:** the body's up's angle from the world's, in radians.
  - **`KipUp`:** left for a game to add as a variant.
- **L28. The air states** (the toolkit graph):
  - **Take-off:** `takeOff` (the trigger, read at the shown step) enters `Jump_Start_Running` over
    2.5 m/s, otherwise `Jump_Start`. Each runs into `Jump_Loop` at its end, and a walk-off
    (`locomotionState == 'FALL'`) enters `Jump_Loop` without a take-off.
  - **`land`:** goes to the move Phrase or `idle` by `targetSpeed`, with the dip on, or to a hard
    landing (L22).
  - **The slide:** `SLIDE` past 0.1 s in the state plays a Phrase (`Slide_Start`, `Slide_Loop`,
    `Slide_Exit`) with `yaw: 'TRAVEL'` and `tilt: 'GROUND'`.
  - **The tumble:** `TUMBLE` plays `Tumble_Loop`, rolling with the body.
  - **The get-up:** `GET_UP` plays a get-up by `faceUp`, `tilt: 'UPRIGHT'`, back to `idle` at its
    end. A move cuts it (`targetSpeed`, once `GET_UP` is over) by inertialization.
  - **Not here:** `Sprint_Enter` / `_Exit`, the hits (`Hit_*`) and `LiftAir_*`.

Sections (2026-12-13), each stopped for review:

1. **The air and the tumble measured, and the Facts** (engine; L27). A Rapier test on
   `MAIN_THREAD` (the gym's ground and config; the showcase's `maxVelocity` 12 where it differs)
   records:
   - a standing and a running jump: the take-off's vertical speed and the step it leaves on,
     `JUMP` → `FALL` (the apex), the air time and the height, the landing speed, and the `LAND`
     event's step against `locomotionState`'s change;
   - drops from 1, 2 and 4.5 m: the landing speed, and the tumble past 9 m/s;
   - the tumble: how long it lasts, the body's tilt at `GET_UP`'s start, and the yaw it ends with
     against the shortest righting's prediction (the get-up's visual yaw relies on it);
   - a slide on a 50° ramp: entering and leaving `SLIDE`, and its speed.

   The figures go into this plan; they set L22's hard line. `CharacterFacts.ts` gets `faceUp`
   and `bodyTilt`. Tests on the test rig (a tilted root reads both).
2. **The graph's new values** (engine; L23, L24):
   - The functions in conditions (the parser, the postfix program, their errors).
   - Value expressions for `weight` and `speed` (the types, the JSON schema, the compile).
   - `startPhase` on an AnimState and on a Phrase's start and stop (the entry's seek, a
     self-transition's restart, `ONCE` only).
   - Tests: `AnimCondition.test.ts`, `AnimGraphCompile.test.ts`, `AnimationSchema.test.ts`, and a
     runtime test of a seek telling no notifies before its phase.
3. **The drift's travel and tilt** (engine; L25, L26):
   - `PRESENTATION`'s drift rotation and `writePresentation` composing it.
   - `yaw: 'TRAVEL'` and `tilt` (`'UPRIGHT'`, `'GROUND'`; the types, the schema, the compile; a
     non-base layer's is an error).
   - `RootDrift.ts`: the shortest righting, the ground under a tilted capsule, the clip's root
     path into the place, and the blends in and out.
   - The mount's reading of `radius`, and `groundNormal` from the character's source.
   - The Animation section's Drift row (the tilt).
   - Tests on the test rig, which gets a lying-to-standing clip: `UPRIGHT` holds the visual upright
     while the root rights itself and lands on the root at the clip's end; `GROUND` lays it on a
     slope's normal; `TRAVEL` turns it towards the velocity.
4. **The toolkit graph's air, landings, slides, tumble and get-ups** (data; L22, L28):
   - **The build table's new slots:** `jumpStart`, `jumpStartRunning`, `jumpLoop`, `jumpLand`,
     `roll`, `slideStart` / `Loop` / `Exit`, `tumbleLoop`, `getUpFront`, `getUpBack`.
   - **Their notifies:** `findSyncMarkers.ts --notifies --roles` where its heuristic works, the
     landings' contacts and the get-ups' steps by hand, checked against the MPFB copies, in both
     sets.
   - **The take-offs' and the landing's `startPhase`** from the clips' frames.
   - **The graph:** the AnimStates, the rows, the `impact` layer.
   - **The test:** both sets' slots, and the rows on values (the take-offs by speed, the hard
     line, the get-up by `faceUp`, the tumble winning).
5. **The showcase's row and the checks:**
   - **The locomotion row's script:**
     - Standing and running jumps (walk, jog, sprint).
     - A walk off a ledge (a raised block in the row).
     - Drops onto flat ground at a soft, a hard and a tumbling speed, standing and moving
       (lifted by a teleport in the step system, a physics write at the step).
     - A slide down a steep ramp block.
     - Get-ups face up and face down (the lying side forced if the tumbles don't give both).
   - **The labels** show the AnimState and the tilt.
   - **Tuned by eye:** the hard line, the dip's weight, the get-ups' rate, the `startPhase`s.
   - **The checks:**
     - A log of each copy's AnimState over a whole loop, in the Windows Chrome, as Phase 2's.
     - The row's scene runner variant, and `yarn test`.
     - `yarn verify:scenes --only animationShowcase,exampleEvents,thirdPersonGymScene` (the path
       hashes unchanged but the row's).
     - `yarn sbp` and `yarn verify:baselines`.
   - **The docs:** the Animation CLAUDE.md (the drift's tilt and travel, `startPhase`, the
     functions and expressions, the check) and the character source's Facts.

As built (section 1, 2026-12-13):

- **Measured** (`AirMotionRapier.test.ts`, the dynamic controller's folder: the gym's ground,
  friction 2, the gym's config; every character on one world, apart). Each figure is a check:
  - **The jumps:** the jump leaves at 5.03 m/s in the step it's read. Its apex is 31 steps on
    (0.52 s), 1.28 m up, and it lands 62 steps on (1.03 s) at 4.95 m/s, `IDLE` in that step. A
    running jump has the same air at the run's 5.55 m/s (8.3 m on) and lands into `RUN`.
  - **The drops:** 1, 2, 3 and 4 m land at 4.25, 6.21, 7.68 and 8.83 m/s, none tumbling; a 5.5 m
    drop lands at 10.46 and tumbles.
  - **The tumble:** `TUMBLE` 2.25-2.33 s, then `GET_UP` exactly 60 steps (1 s), lying 86-91° from
    upright. The four tumblers lay on their back, front and either side (`faceUp` 0.94, -0.83,
    -0.30, 0.22).
  - **The get-up's yaw:** the body ends within 0.42° of the shortest righting's yaw read at
    `GET_UP`'s start, so L26's `UPRIGHT` can face the visual where the body will end.
  - **The slide:** on a 50° ramp 6 m high the body bounces down the face, so `SLIDE` comes and
    goes. The states run `FALL`×17 `SLIDE`×9 `IDLE`×6 `FALL`×5 `SLIDE`×17 `IDLE`×1 `SLIDE`×3,
    then `IDLE`, at up to 5.7 m/s. L28's slide must ride through those gaps: enter it on `SLIDE`
    past 0.1 s, and leave only when the state has been something else for a while
    (`locomotionStateTime` counts from each change).
- **L22's hard line:** about 6.5 m/s, between a flat jump's 4.95 and the 9 m/s tumble (a drop of
  about 2.2 m). Section 5 tunes it by eye.
- **The Facts** (`CharacterFacts.ts`): `bodyTilt` (radians from upright) and `faceUp` (the body's
  forward's up component), from the instance root's world matrix, its scale divided out.
  - `writeCharacterFacts` takes the root.
  - They're read only when the graph declares one.
  - Tested in `CharacterFacts.test.ts`: upright, on its back scaled, face down through a parent,
    on its side.
  - The Hub's Animation page lists both in its table, and the Animation CLAUDE.md's character
    source line has them.

As built (section 2, 2026-12-13):

- **The functions** (`AnimCondition.ts`): `abs`, `min`, `max`, `clamp` and `wrapAngle`.
  - They're `ANIM_CONDITION_FUNCTIONS` with their argument counts, a `CALL` node in the tree, a
    `,` token, and an opcode each.
  - An unknown name, a wrong count or a missing `,` / `)` is an error at its column.
  - `evaluateAnimValue` runs a program and leaves its result in `stack[0]`, the no-double-
    across-a-call rule. `evaluateCondition` shares the runner.
- **The expressions** (`AnimGraphCompile.ts`' `numericValue`): a bare name (spaces trimmed) stays
  its slot; anything else compiles into a slot of its own after the built-ins.
  - The slot's kind is `ANIM_VALUE_KIND.EXPRESSION`, named by its source, not in `valueSlots`;
    the graph lists them in `CompiledAnimGraph.expressions`.
  - The runtime works them out in order right after the `TIMER`s, so every reader of a
    `speedSlot` or `weightSlot` is unchanged.
  - They read Facts, Vars and `yawDrift` (the last frame's). A layer's built-ins (`timeInState`,
    `phase`, `syncMarker`) are a compile error there: they're written as its rows run.
  - Beyond the plan, the modifiers take it for their `direction` too (`compileAnimModifiers`
    gets `numericValue`).
  - The Animation section's Facts and Vars lists leave them out.
- **`startPhase`** (`CompiledAnimState.startPhase`; the definition types and the schema, under 1).
  - **Where it applies:** a fresh entry and a self-transition start at it, and so does
    `restartLayer` (a settle).
  - **A fading-back AnimState** keeps its phase, and a synced landing (the source in the same
    group) places it by the cycle instead.
  - **Any loop mode**, not `ONCE` only: nothing needs the limit.
  - **With a distance match** it's a compile error: the match places the clip's time.
  - **In a Phrase,** the loop takes the AnimState's `startPhase`, and its starts and stops their
    own (`listPhraseParts`).
  - **The seek tells nothing:** the first advance's notify span starts at the phase, so the
    notifies before it aren't told.
- **The toolkit graph's starts** read `wrapAngle(intentAngle - yawDrift)`, which ends Phase 2's
  known limit; `humanoidLocomotionGraph.test.ts` checks a move past ±π from the visual.
- **Tests:** `AnimCondition.test.ts` (the functions, their errors, their stack),
  `AnimGraphCompile.test.ts` (the expressions' slots and order, a bare name, the refused
  built-ins; `startPhase` per part, its problems), `AnimGraphRuntime.test.ts` (a seek, its
  notifies, a self-transition's restart; an expression worked out each frame) and
  `AnimationSchema.test.ts`.
- **Docs:** the Animation CLAUDE.md (conditions, the expressions, the definition's
  `startPhase`). The Hub's Animation page has them too, ahead of Phase 6, since its text listed
  the operators and said a `speed` or `weight` is a name. `AnimGraphCompile.ts`' header says why
  it's over the size standard.

As built (section 3, 2026-12-13):

- **The presentation's tilt:** `PRESENTATION.TILT_X`-`TILT_W` (`PRESENTATION_COUNT` 13; a new
  presentation's `TILT_W` 1), applied about the root's origin.
  - `writePresentation` puts the meshes at the drift's move + the tilt × the mount's place,
    turned by the tilt × the mount's and the drift's yaws.
  - The tilt owns `DRIFT_X`-`DRIFT_Z` for now; Phase 4's stairs smoothing will share them.
- **`RootTilt.ts`** (import-free, its maths in module scratch arrays):
  - **What it keeps:** the target (a rotation and a place in the root's space), its weight and
    its rate, in `DRIFT`'s new slots (`DRIFT_COUNT` 12).
  - **When it runs:** after the base layer's rows and sample, not beside `updateDrift` as
    planned. A get-up's row then tilts the visual in its own frame, and reads its clip's time as
    sampled. The yaw (`updateDrift`) still runs before the rows, since they read `yawDrift`.
  - **`UPRIGHT`:** the tilt Q⁻¹ R Q.
    - **The ground:** the capsule's lowest point, (half − radius) |cos tilt| + radius under the
      centre.
    - **The clip's path:** its root path from its end (`ClipRootMotion.offsetsX` / `Z`, new: each
      key's ground position from the first; `readRootOffsetX` / `Z`), turned as the visual and
      scaled.
  - **`GROUND`:** the shortest rotation from up to the ground's normal in the root's space, the
    origin at the capsule's contact.
  - **The blend:** `DRIFT.TILT_RATE` is 1 / the base layer's last switch's duration, set in
    `enterState`; a settle and a 0 s switch snap. The tilt is nlerped from none, and the place
    lerped from the mount's. Blending out keeps the last target.
  - **The two tilts switching directly** (an `UPRIGHT` straight to a `GROUND`) jump. Not needed
    by the graph.
- **The character source's numbers:** `CHARACTER_FACT_NUMBER` gets `NORMAL_X`-`Z`,
  `HALF_HEIGHT` and `RADIUS` (the config's, by key) and `VELOCITY_X` / `Z` (`relVelocity`).
  - They're written each evaluation, for the drift.
  - Without a character, `UPRIGHT` takes the mount's height and no radius, `GROUND` takes up,
    and `TRAVEL` counts as `BODY`.
- **`TRAVEL`** (`RootDrift.ts`): it eases at `yawRate` toward the velocity's yaw (as a turn of
  +z) less the body's, the mount's and the main clip's travel's (`atan2(directionX,
  directionZ)`). Under 0.5 m/s it holds the visual's world yaw.
- **The definition:** `AnimStateDef.tilt` and `AnimTiltMode` (a Phrase's parts take the
  Phrase's: no per-part tilt), `'TRAVEL'` in `AnimYawMode`, both in the schema.
  - In the compile: `ANIM_TILT`, `CompiledAnimState.tilt`, `usesTilt` (a tilt also sets
    `usesDrift`), and a non-base layer's `tilt` is an error.
- **The debugger:** the Animation section's Drift row adds "tilt UPRIGHT 86.0° × 0.60" (the
  view copies the drift's slots).
- **Tests:** `RootTilt.test.ts`, on a stub character (height 1.6, radius 0.5), the test
  character's `halt` as the get-up's root path:
  - `BODY` tilting with the body.
  - `UPRIGHT` on its back (the body righting meanwhile, the ground at the capsule's lowest
    point, the path landing on it) and on its front.
  - `GROUND` on a 30° slope, and the blends in and out.
  - `TRAVEL` turning 90° at 90°/s and holding when slow.

  The plan's lying-to-standing test clip wasn't needed: the maths doesn't read the pose. Also
  `AnimGraphCompile.test.ts` and `AnimationSchema.test.ts`.
- **Docs:** the Animation CLAUDE.md (the definition, The drift's `TRAVEL`, The tilt). The Hub's
  yaw modes are Phase 6's, the tilt with them.

As built (section 4, 2026-12-13):

- **The clips, frame by frame** (the feet's and the pelvis' heights and the feet's ground speeds
  at 60 fps, on both libraries: the MPFB copies within a frame of the library's everywhere):
  - **`Jump_Start`:** the pelvis stretched by 0.067 s, the left foot lifting at 0.1 s (the right
    by 0.167), so `startPhase` 0.075 (0.1 s).
  - **`Jump_Start_Running`:** the right foot's push-off at 0.633 s (it lifts by 0.667), so
    `startPhase` 0.513.
  - **`Jump_Land`:** the feet 2 cm over the ground at 0.067 s and down at 0.1 (the MPFB copy's
    by 0.05), so `startPhase` 0.053 (0.067 s), the contact's notifies at 0.1 told just after.
- **The table's 11 new slots** (both sets): `jumpStart`, `jumpStartRunning`, `jumpLoop`,
  `jumpLand`, `roll`, `slideStart`, `slideLoop`, `slideExit`, `tumbleLoop`, `getUpFront`
  (`GetUp_Front`), `getUpBack` (`LayToIdle`). Their plants:
  - **None** for the take-offs (their only plants are before their `startPhase`), the air, the
    slide's start and loop and the tumble.
  - **`jumpLand`:** both feet at 0.1 s (the heuristic's).
  - **`roll`:** `footL` 0.8, `footR` 0.867 (the heuristic's `footL` at 0 is the landing it starts
    from).
  - **`slideExit`:** `footR` 0.183 (its `footL` at 0 is the feet sliding as it lies).
  - **The get-ups, by hand:** `GetUp_Front` `footR` 1.4 and `footL` 1.9 (the heuristic found the
    right foot sliding to a stop while lying, 0.633; the right's shuffle at 2.3-2.5 s lifts under
    3 cm). `LayToIdle` `footR` 1.333 (the MPFB copy's 1.35); its left foot is drawn in along the
    ground, not lifted.
- **The graph** (L22, L28):
  - **Facts and a Var:** `locomotionState` (an `ENUM` of the ten states), `locomotionStateTime`,
    `takeOff`, `land`, `landSpeed`, `faceUp`; the `TIMER` `sinceLand`.
  - **States:** `jumpStart`, `jumpStartRunning`, `air`, `landHard`, `roll` (`START`,
    `TRAVEL`), `slide` (a Phrase: `Slide_Start`, `Slide_Loop`; `TRAVEL`, `GROUND`),
    `slideExit` (`TRAVEL`, `GROUND`), `tumble`, `getUpFront` and `getUpBack` (`UPRIGHT`, speed
    1.5).
  - **Priorities:** the tumble's row 2 (over a landing's in the same frame); the take-offs, the
    slide, the walk-offs and the landings 1 (over the ground's rows and a Phrase's generated
    ones); the rest 0.
  - **Take-offs:** from `*` on `takeOff`, running over 2.5 m/s; each into `air` at its end. A
    take-off plays on past the apex (`FALL`).
  - **Walk-offs:** `FALL` into `air` at once, a row from each of the ground's 13 AnimStates (`*`
    would take the take-offs' and the slide's too); from `slide` only past 0.4 s of `FALL`.
  - **Landings:** from `air` and both take-offs (a flat jump lands 0.1 s before `Jump_Start`'s
    end). On `land`: past `landSpeed` 6.5, `roll` over 2.5 m/s or `landHard`; under it `move` by
    the idle row's test, else `idle`. Without the trigger (the graph hidden at the landing), back
    to `idle` after 0.2 s of a ground state.
  - **Out of a hard landing or a roll:** `landHard` into `move` after 0.4 s with a move asked,
    else `idle` at its end; `roll` into `move` or `idle` at its end.
  - **The slide:** `*` into it past 0.1 s of `SLIDE`; its `stopWhen` past 0.3 s of a state
    neither `SLIDE` nor `FALL` (the 50° ramp's gaps are 17 steps of `FALL` and 6 of `IDLE`).
  - **The tumble and the get-ups:** `*` into `tumble` on `TUMBLE`; `GET_UP` into `getUpFront`
    under `faceUp` 0, else `getUpBack` (the side tumblers' -0.30 and 0.22 go front and back); a
    move cuts a get-up once `GET_UP` is over; `idle` at its end.
- **A deviation from L28: the slide's exit is an AnimState of its own** (the Phrase's `then`), not
  the Phrase's stop. From a stop, a Phrase goes back into itself whenever `stopWhen` stops holding,
  and `locomotionStateTime` restarts at every state change, so a move asked during the exit (IDLE
  to WALK) would have played `Slide_Start` again. `slideExit` is left only at its end, or by the
  slide row on `SLIDE` again.
- **The `impact` layer** (L22's dip): additive, its reference `Jump_Land` at 1.25 s (standing).
  - **Its states:** `rest` (`Jump_Land` held at its end: `startPhase` 0.99, `ONCE`), the entry;
    `dip` (`Jump_Land` from 0.053), entered from either on `land && landSpeed < 6.5`, its
    `onEnter` setting `sinceLand` to 0.
  - **Its weight:** `clamp((landSpeed - 3.5) / 3, 0, 1) * clamp((1.3 - sinceLand) * 4, 0, 1)`.
    A flat jump's landing (4.95 m/s) dips at 0.48, under the notifies' 0.5; a 2 m drop's (6.21)
    at 0.90. The second factor drops it to 0 after the clip has stood (1.05-1.3 s), so the layer
    isn't sampled between landings.
  - **One frame late:** the weight is worked out before the rows run, so the dip shows from the
    frame after `land`.
- **An engine fix (`PoseModifiers.ts`): the `ORIENTATION_WARP` takes the move from the visual's
  facing.** Its `direction` (`velocityLeft` / `velocityForward`) is the body's facing's, so the
  move's yaw is less the drift's yaw. Without it a `TRAVEL` slide or roll sideways to the facing
  would have turned the hips its whole 45°, and a `HOLD` or `CLIP` visual by its lag. The debug
  row's move angle is the visual's. Tested in `PoseModifiers.test.ts` (a `HOLD` walk whose body
  turns 30° right).
- **The test** (`humanoidLocomotionGraph.test.ts`): its helpers take an `ENUM` by name and any
  layer, and skip every row with an `exitPhase` (a row with a `when` and an `exitPhase` waits for
  the end too). New cases: the take-offs, the walk-offs, the landings (and the tumble winning),
  the dip's rows and its weight on values, the slide riding its gaps and its exit, the get-ups by
  the four tumblers' `faceUp`, and the AnimStates' `startPhase`, yaw and tilt.
- **Not checked yet** (section 5's row): the graph on a character; a landing on a slope (`land`
  first, back to `idle` or `move`, then the slide row past 0.1 s); `STRIDE_WARP` and
  `ORIENTATION_WARP` over the air and lying clips (no speed match, so no stride; a clip without
  travel turns nothing). Section 5 tunes the hard line, the dip's formula, the `startPhase`s, the
  get-ups' rate and the `faceUp` line. The graph and both sets grow the first download again
  (section 5's `yarn sbp`).
- **Docs:** the Animation CLAUDE.md's toolkit graph line and the `ORIENTATION_WARP`'s angle.

As built (section 5, 2026-12-13):

- **Measured first** (a scratch Rapier test on `MAIN_THREAD` with the row characters' own config:
  1.8 × 0.3 m, 12 m/s; not kept):
  - **The default `jumpAmount` (5) launched them at 11.05 m/s**, 6.2 m up, and every jump landed
    in a tumble: the jump is `jumpAmount / mass`, and this capsule weighs about 0.45 of the gym's
    unit. The row's characters get `jumpAmount` 2.3: 5.08 m/s, 1.31 m up, 1.05 s of air, the gym's
    jump (section 1's 5.03).
  - **A jump at the sprint's 8.25 m/s tumbled twice over.** The ground tumble reads the whole
    speed (`Floor.ts`: √(8.25² + 5.05²) = 9.7 m/s, over 9). Past that, 8 steps after landing, the
    wall sensor's tumble fires on the floor (horizontal speed over its 6 m/s). That's a controller
    bug any game running past 6 m/s meets, filed as
    `docs/issues/i060_fast-landing-tumbles-on-the-wall-sensor.md`. The row's characters get
    `tumblingGroundSpeedThreshold` 10 (a 5.5 m drop's 10.46 still tumbles) and
    `tumblingWallSpeedThreshold` 13 (past their 12 m/s; the row has no walls).
  - **The drops** land as section 1's: 1 m at 4.4 m/s (the dip at 0.31), 3 m at 7.68
    (`landHard`, a `roll` at a jog), 5.5 m at 10.46 (a tumble, standing or at a jog). A 1.5 m
    ledge's walk-off lands at 5.37 m/s (the dip at 0.62).
  - **The slide down a steep face hops.** Walking off a ramp's top flies 0.34 s and lands hard on
    the face. Put on the face, the body's state runs `SLIDE`×8 IDLE×6 FALL×5 `SLIDE`×7 IDLE×6
    FALL×4 at 48° (3 m high, 0.5 m of runout past the foot). 46° and 50-55° were no better: 46°
    runs out 4.4 m, and 50° and steeper give `SLIDE` runs of 2-6 steps.
- **The script's Phase 3 part** (`airLegs`; a leg's start does a `jump`, a `lift` by some metres or
  a `place` at a point, the last two physics writes at the step; `moveLeg` makes a move between two
  points):
  - **Jumps:** standing, then at 1.4, 4 and 8.25 m/s, each from a 2 m run-up behind the copy's
    place, on to just past the landing, and back.
  - **The ledge:** put on it, then a walk off it toward the copy's place, turned to the move.
  - **The drops:** 1, 3 and 5.5 m, standing and at a jog.
  - **The slide:** put on the ramp's face, 10 % down from its top.
  - **Both get-ups:** all four tumbles of the first run lay face down, and a torque impulse at a
    tumble's start didn't decide the side (8 samples at each of 0.8-2.4: either side). A lying
    capsule is round about its axis, so the side it ends on is a toss-up. A leg's `lieOn` turns
    the body about its long axis 1.5 s into its tumble (`LIE_STEPS`) to lie on its back or front,
    its spin stopped. That decided every sample, and the tumble kept its length. The standing
    tumble lies on its back (`LayToIdle`), the moving one on its front (`GetUp_Front`).
- **The blocks:** a ledge (1.5 m) and a ramp (48°, 3 m, a 0.5 m block behind its top) at each
  copy's outer side. They're scene JSON meshes with `BOX` colliders (`physicsJson`'s way), placed
  from the script's `LEDGE` and `RAMP`; the test checks the JSON against them on both sides.
  - **First at the area's sides:** an area of ±14.5 m backed the preset off from 19.7 to about
    25 m, and the characters stood about 40 px tall.
  - **Now at the area's far side (z 19-25.5):** the preset's view is wider there (13-19 m at
    x), so the area keeps the stars' ±10 m and the old framing. The test checks the blocks'
    corners in the preset's view (`isInRowView`, new in `animationShowcaseRows.ts`, at the
    runner's 16:9).
- **The labels** add the tilt: `getAnimTilt(entityId, world?)` (public, on `aekasha/animation`),
  the applied tilt's angle from the presentation (radians, the blend included, undefined without a
  graph). Tested in `RootTilt.test.ts`'s blend case.
- **A deviation from L28: the slide's row enters past 0.05 s of `SLIDE`, not 0.1.** The face's
  `SLIDE` runs last 6-9 steps, and in the browser they read just under 0.1 s of the shown clock, so
  the row never fired. The ground's walk-off rows then took each FALL into `air`, and the body
  ended in `landHard` at the foot. From 0.05 s the slide rides the hops:
  - `slide.start` tilted to the face's 48° (`GROUND`) and turned 90° to the travel (`TRAVEL`);
  - `slideExit` at the foot;
  - `idle`, whose 90° drift plays a turn in place back to the body's facing.

  The slide is short (0.85 s, mostly `Slide_Start`): the controller's hopping, not the graph's.
- **The check** (a log of each copy's AnimState, Phrase part, impact layer, the body's state, tilt,
  drift and `faceUp` per change, in the Windows Chrome on WebGPU, over a whole loop, with a shot a
  second). Every Phase 3 leg fires as scripted on both copies:
  - **Jumps:** standing and at a walk `jumpStart` → `idle` / `move` (they land before
    `Jump_Start`'s end); at a jog and the sprint's speed `jumpStartRunning` → `air` → `move`;
    each with the dip.
  - **The ledge:** `walkStart90L` / `R` → `air` → `move` → `walkStopR`.
  - **The drops:** 1 m → `idle` with the dip, 3 m → `landHard`, 5.5 m → `tumble` → `getUpBack`
    (`faceUp` 1.00) → `idle`. At a jog, 1 m → `move`, 3 m → `roll` → `move` → `walkStopL`, and
    5.5 m → `tumble` → `getUpFront` (−1.00), cut by the move into `jogStartFwd` once `GET_UP` was
    over.
  - **The slide** as above.
- **Tuning by eye:** none. The hard line (6.5), the dip's formula, the `startPhase`s, the get-ups'
  1.5× and the `faceUp` line are as section 4 set them, left for a look in the row. Its
  1-frames-a-second shots show the poses, not their timing.
- **The checks:**
  - `yarn test` (7127).
  - `yarn verify:scenes --only animationShowcase,exampleEvents,thirdPersonGymScene`: every path
    hash unchanged, the showcase's included (at the probe's 120 steps both copies still stand, and
    the new block bodies moved nothing). The `locomotion` variant's snapshot failed in four
    configurations on the blocks alone (2.15 % of pixels; `prodTest` passed); recorded again.
  - `yarn sbp`: the initial went 0.1 KiB over its budget (452.1). Phase 3's graph data
    (section 4's states and both sets' 11 slots) and this section's blocks and row config are in
    the first download. Raised as Phase 2's were (at least 1 KiB over each): `initial` 452 → 454,
    `assets/index.js` 448 → 449 (447.4), the `app` group 47 → 48 KiB (46.9).
  - `yarn verify:baselines`: all of Phase 3 since Phase 2's recording.
    - **The API:** sections 1-3's internal names, and `getAnimTilt` on `aekasha/animation`.
    - **The chunks:** `AnimGraphRuntime.js` +2.8 kB gzip (sections 2-3), `animationShowcase.js`
      +1.3 (this section's script), the main app +1.3.
    - Docs 100 %, no debug code. Recorded.
  - `yarn hub:build`: no warnings.
- **Docs:** the Animation CLAUDE.md (the check's Phase 3 part, the slide's 0.05 s, `getAnimTilt`),
  the Hub's Animation page (`getAnimTilt` among the readers). The character source's Facts were
  section 1's.

### Phase 4: Crouch and feet — done

L6, and L5's foot locking and limited foot IK as pose modifiers.

Checked against the code and the clips (2026-12-13; every bone of the clips sampled with
`findSyncMarkers.ts`' `sampleFootTracks`, in the rig's metres: +z forward, the origin at the feet,
the root's motion taken off):

- **The capsule's crouch** (`CharacterBodyPlans.ts`' `getCrouchPose`, `Crouch.ts`):
  - **The lean is the collider's, not the body's.** `MAIN` and the wall sensor turn about the
    bottom sphere's centre in body space, then move back by `crouchBalance` × the lean's forward
    reach of the middle. The body itself stays upright, and so does the instance root.
  - **`crouchBlend`** moves by `stepMs / crouchTransitionTime` (250 ms: 15 steps) toward the
    intent's crouch. A blocked stand-up turns it back toward 1. `isCrouching` lasts until it's back
    at 0. The state's value is the last tick's, not interpolated.
  - **The gym's capsule** (1.6 × 0.5 m, the default `crouchHeight` 1.2 and `crouchBalance` 0.5)
    leans 70.5° and moves 0.14 m back. Its bottom sphere's centre is then at x −0.14 (0.5 m up),
    its top sphere's at x 0.42 (0.7 m up): the hull spans x −0.64 to 0.92 m, its top at 1.2 m.
  - **The showcase's characters** (1.8 × 0.3 m) lean 60° and move 0.26 m back.
- **The crouch clips** (`ualHumanoid`):
  - **What there is:** `Crouch_Enter` and `Crouch_Exit` (0.83 s, in place), `Crouch_Idle_Loop`
    (2.93 s), the crouch ring (2.0 s: 0.75 m/s forward and back, 0.50 sideways, 0.88 forward
    diagonals, 0.71 backward), and the gap clips' `Crouch_Turn90_L` / `_R` (2.0 s) and
    `Crouch_Turn180_L` / `_R` (1.67 s).
  - **The joins:** `Crouch_Enter` starts on `Idle_Loop`'s first pose and ends on
    `Crouch_Idle_Loop`'s; `Crouch_Exit` is the way back.
  - **The crouched pose** is deep: the pelvis at 0.47 m (0.88 standing), 0.28 m back; the head bone
    at 0.84 m (1.53), 0.21 m forward. The right foot stands on its toes (0.19 m, 0.33 m back), the
    left flat at 0.22 m forward. The bones span z −0.33 to 0.45, the mesh's top about 1.1 m.
  - **Against the gym's leaned capsule** (the Ækasha mannequin at L15's 0.88): the bones span z
    −0.29 to 0.40 and the top is about 0.97 m. That's inside the hull, the head within its top
    sphere and the hips within its bottom one, with no tilt or move of the visual.
  - **Against the showcase's thin capsule** (scale 1): its axis at the head's height is 0.47 m
    ahead of the head, so the crouched mesh sits behind the capsule. That's the capsule's
    `crouchHeight` and radius, not the visual's.
- **The feet's contacts** (`findFootPlants` finds each contact's frames and keeps only their
  starts; 60 fps):
  - **Each foot's share of the clip down:** `Walk_Fwd_Loop` 43 / 50 %, `Walk_L_Loop` 31 / 19 %,
    `Jog_Fwd_Loop` 20 / 20 %, `Sprint_Loop` 15 / 15 %, `Crouch_Fwd_Loop` 43 / 37 %, `Turn90_L`
    69 / 77 % (each foot steps once), the idles and `Crouch_Idle_Loop` 100 / 100 %.
  - **On its toes:** the crouch's right foot is down at 0.18-0.19 m, against the others' 0.10.
  - **Stepping while in place:** `Crouch_Enter`'s right foot is down for its first 25 % only (it
    steps back), and `Walk_Stop_L`'s left foot is down throughout.
- **The floor** (`controller.probes.floorRay`, `CharacterCastRecord`: `isHit`, `point`, `normal`,
  `distance`, `resolvedAtStep`):
  - **One ray**, straight down from the body's centre, every step, standing or crouched. On
    `MAIN_THREAD` it's the same step's; in the worker targets a step or more late. `groundNormal`
    is its last hit's.
  - **The gym's stairs** are visual steps (0.2 m rise, 0.4 m run) under a 26.5° ramp collider
    (`isStairs`). The body and the ray ride the ramp, so the ray sees a slope and the treads are
    0-0.2 m under it.
  - **The course's `StairSide`** has steps with no ramp (boxes with `isStairs`): the capsule's
    round bottom rides up each edge. How abruptly isn't measured yet.
  - **On a slope** of angle θ the capsule's lowest point is r (1 / cos θ − 1) above the slope under
    its centre: 6 cm on the gym's ramp. The visual's origin (the mount's: down half the height)
    floats that much, and the feet a stride apart are ±0.15 m off the slope.
- **The modifiers** (`PoseModifiers.ts`): stateless frame to frame, each from the pose the one
  before left; they work in the rig's space. The visual's world transform this frame is the root's
  world matrix × the presentation, which `writePresentation` writes only after the graph's pose,
  so a modifier working in the world composes it from `PRESENTATION`'s slots. A modifier's roles
  must each be below the one before.
- **Clip data:** a clip set's clip has `markers`, `notifies` and `speed`, the clip's metadata
  whichever set names it first. Sync groups map clips by all their markers' names, so a new
  marker name would change the cycles they sync on.
- **The graph has no way to set a clip's time from a value**: `speed`, the speed match and the
  distance match only move it on.

Decisions (2026-12-13):

- **L29. The skinned crouch doesn't lean** (L6 and L26 refined by the clips).
  - The crouch clips' pose is the crouch, and it sits inside the gym's leaned capsule as it is:
    no tilt or move of the visual. L26's "third use of the rotation" is dropped.
  - A capsule that leans ahead of the crouched mesh (a thin one) is its config's to fit
    (`crouchHeight`, `radius`).
  - A skinned visual doesn't get `followCrouchPose` (Phase 5's scenes).
- **L30. A phase match.** An AnimState's `match: { phase }`: its clip's phase is the value (a
  numeric Fact, Var or expression, clamped 0-1).
  - One clip (`{ slot }`), `ONCE`, as the distance match.
  - It tells notifies only while the phase moves forward.
  - The stand-to-crouch is `Crouch_Enter` at `crouchBlend` and the stand-up `Crouch_Exit` at
    `1 - crouchBlend`, so the mesh crouches exactly as the capsule does (0.25 s, against the
    clip's 0.83).
  - A blocked stand-up plays `Crouch_Exit` back into the crouch.
- **L31. The toolkit graph's crouch** (data):
  - **States:**
    - `crouchEnter` and `crouchExit` (the phase match).
    - `crouchIdle`: `yaw: 'HOLD'`, with the crouch turns as `idle` has the standing turns.
    - `crouchMove`: a 2D blend space over `velocityLeft` / `velocityForward` with the crouch ring
      at its clips' velocities and `Crouch_Idle_Loop` at the centre, synced on `feet`, matched on
      `speed`.
    - `crouchTurnLeft90`, `crouchTurnRight90`, `crouchTurnLeft180`, `crouchTurnRight180`.
  - **Rows:**
    - Standing still: `idle` into `crouchEnter` on `isCrouching`, and into `crouchIdle` at a full
      `crouchBlend`.
    - Standing up: `crouchIdle` into `crouchExit` once `crouchBlend` falls under 1, then into
      `idle` at 0. A blend back at 1 returns to `crouchIdle`.
    - Moving: the move Phrase and `crouchMove` cross into each other over the controller's
      crouch time (0.25 s), since the library has no moving crouch enter, nor crouched starts or
      stops.
    - Air: the walk-off rows also leave from the crouch states.
  - **The gym's crouch walk** (3.33 m/s against the clips' 0.66 at 0.88) is L15's accepted case:
    the stride warp, then a faster rate.
- **L32. The feet's contacts are clip data** (L5's "until its marker lifts it" refined). A clip set's
  clip gets `contacts`: each `{ foot, start, end }`.
  - `foot` is a bone or a role, as a notify's `bone`; `start` and `end` are seconds, and a loop's
    may wrap.
  - Written by `findSyncMarkers.ts --contacts` (the contacts it finds already, a foot down
    throughout one contact over the whole clip) through the build table, for every slot in both
    sets, corrected by hand where needed.
  - **Not as lift markers:** sync groups map by every marker's name, and a lift's time is
    looser than a plant's.
  - **Not found from the pose each frame:** the speed is noisy across frame rates and blends,
    and data can be corrected by hand, as the plants were.
  - A clip without contacts locks nothing.
- **L33. `FOOT_LOCK`** (L5, L12; the roles: the hips and both legs, as `STRIDE_WARP`):
  - **The share:** each foot's planted share is the sum of the layer's active clips' weights
    (AnimState × blend) whose time is inside one of its contacts.
  - **The lock:** at 0.5 or more, the foot's world position is kept where the pose had it when the
    lock began. Each frame the leg is solved to it (the two-bone solve, the foot's rotation in the
    rig's space kept), and the pelvis lowers if the leg can't reach (`STRIDE_WARP`'s limits).
  - **The release:** when the share falls under 0.5, or the pose's foot is more than `maxDistance`
    from the lock (default 0.3 m in the world), the foot blends back to the pose over `blendTime`
    (default 0.15 s).
  - **The jumps:** a settle, or the root moving over 1 m in a frame (a teleport), drops the locks.
  - **State per instance:** each foot's lock point and lock weight. This is the first modifier
    with memory.
  - **The drift's turns:** a held foot stays put while a `BODY` drift eases the visual round. That's
    L3's "small angles turn with the feet planted", up to `maxDistance`.
- **L34. `FOOT_IK`** (L5; the same roles):
  - **The floor:** a plane through the floor ray's last hit along its normal. The character
    source reads `probes.floorRay` by its fields' names; without a hit or a character there's no
    plane and no change.
  - **The feet:** each foot's target height is the plane's height under it plus the foot's
    height above the visual's ground in the pose.
  - **Never under the floor** (2026-12-13, from the landings in the row): that height is at least
    the foot's height in the rig's rest pose (its ankle over its sole), so a foot the pose puts
    under the visual's ground is lifted onto the floor. `Jump_Loop` hangs its right toe 8-13 cm
    under the rig's feet, and a landing under 6.5 m/s blends out of it over 0.15 s with the toe in
    the ground; any clip or additive dip that sinks a foot is caught the same way.
  - **The pelvis** lowers as far as the lower foot needs, at most `maxDrop` (default 0.25 m in the
    world). It eases toward that at `rate`, so a new plane (an edge) doesn't snap it.
  - **The legs** are solved to their targets.
  - **The tilt:** each foot is turned from the visual's up toward the normal by its planted share
    (L32's contacts) × the weight.
  - **Its weight** is an expression: in the toolkit graph, grounded and not sliding.
  - **The order:** it runs after `FOOT_LOCK`, so a held foot keeps its place on the ground and
    gets the plane's height.
  - **Not here:** a cast per foot (the treads under the gym's ramp, a foot over an edge) is
    p400's.
- **L35. The drift's height** (L11's stairs smoothing; reworked after section 1's measurement,
  2026-12-13): an AnimState's `height`, `'BODY'` (the default) or `'GROUND'`, base layer only (a
  Phrase's parts take the Phrase's), as its `yaw` and `tilt`.
  - **`'GROUND'`:** the visual's origin stands on the floor the ray sees under the root (the
    character source's hit, its plane's height under the root's centre), not on the body. While
    `groundGap` is over `drift.groundReach` (default 0.8 m: a real fall, not a hop), or the ray
    misses, it's the body's.
  - **The easing:** the height the visual stands at eases toward its target with
    `drift.heightHalfLife` (default 0.05 s), so a step's edge (the ray's hit 0.2 m higher) rises
    smoothly. A switch between `'BODY'` and `'GROUND'` eases the same way.
  - **Why the floor, not a lagged body height:** the body bounces 0.02-0.33 m over the treads
    going up steps, and hops up to 0.45 m (walk) and 0.84 m (run) going down any slope
    (`i050`). A lag would carry the bounce onto the mesh, while the floor under it is steady.
  - **On a slope** the floor under the centre is r (1 / cos θ − 1) under the capsule's lowest point
    (5-6 cm at 25-26.5°): `'GROUND'` puts the visual there, and `FOOT_IK` the feet on the plane.
  - It shares the drift's move (`DRIFT_X`-`DRIFT_Z`) with the tilt, added after it. A `'GROUND'`
    tilt (the slide) places the visual itself, so `height` is for the upright AnimStates.
  - The toolkit graph: `'GROUND'` on the ground's AnimStates (idle, the move Phrase, the turns, the
    pivots, the crouch's, the landings' after their contact), `'BODY'` in the air, the take-offs,
    the tumble, the get-ups and the slide.
- **L36. `groundGap` and the graph's gates** (2026-12-13, from section 1's hops):
  - **The Fact** (the character source, from the floor ray, by its fields' names): how far the
    floor is under the capsule's bottom, m. Past the ray's length on a miss; without a ray, 0
    grounded and `Infinity` otherwise.
  - **The walk-offs** into `air` (the toolkit graph) wait for `groundGap > 0.8` (the reach), so
    a hop down a slope stays in the move Phrase with the visual on the floor.
  - **The dip** (the `impact` layer) plays only after the base layer was airborne: a Var the air
    AnimStates set and the ground's clear, so a hop's `LAND` (2-3 a slope at the walk) doesn't dip.
- **L37. The ground ahead** (2026-12-13, from the falls and tumbles in the row). Measured on the
  clips: `Tumble_Loop` is a ball centred on the capsule's centre, reaching 0.86 m from it (the
  rig's metres; the feet and hands), and the visual turns rigidly with the body. The tumble is the
  controller's, decided at the impact, so the graph enters it after the body hits the ground, from
  whatever pose, over 0.3 s.
  - **The Facts** (the character source, from the floor ray and the body's velocity, by field
    names): `timeToGround` (s: `groundGap` over the downward speed; `Infinity` rising, still or
    with no floor in reach) and `fallSpeed` (m/s, the downward speed, 0 rising), with
    `tumbleSpeed` (the controller's `tumblingGroundSpeedThreshold`, read by key as `turnsToMove`
    reads its key).
  - **Reaching for the ground:** the air AnimState goes into a pre-landing one (`Jump_Land` held
    before its contact) when `timeToGround` falls under about 0.15 s, so the landing starts with
    the feet down.
  - **Bracing for a tumble:** past `tumbleSpeed`, the air goes into a tumble start under the same
    time instead, so the tumble begins before the impact rather than 0.3 s after it.
- **L38. A tumble shaped like the capsule** (2026-12-13). The fix for limbs in the ground is a
  pose that fits the collider, not a solve:
  - **`Tumble_Loop` is made again** as a log roll: arms tucked to the chest, legs together, the
    body along the rig's up (the capsule's axis) and within its radius, so turning rigidly with
    the body is right in any orientation. A gap clip by script in Blender, as before (the
    `blender-assets` skill), in both libraries (the MPFB copy retargeted).
  - **`Tumble_Start`**, a gap clip too: from the air pose (and a standing one) into the log roll,
    braced, played by L37's brace and the tumble's entry.
  - **Not here:** a limb clamp modifier (hands, feet and head over the floor plane), only if the
    row shows leftovers; a ragdoll for the visual only (its own collision group, never the
    capsule's, so the path hashes hold) is a plan of its own next to p400's.

Sections (2026-12-13), each stopped for review:

1. **The capsule measured, and the floor** (engine). A Rapier test on `MAIN_THREAD` (the gym's
   ground and config) records:
   - the crouch: `crouchBlend` per step down and up, and a blocked stand-up;
   - walking up and down 0.2 m steps without a ramp (the course's) and the gym's ramp stairs: the
     body's height per step against the steps, its speed, `isOnStairs`, and the floor ray's hit
     height and normal;
   - a walkable slope (25°): the capsule's lowest point against the slope under its centre, the
     ray's plane.

   The figures go into this plan and decide L35. The character source gets the floor's plane
   (`CHARACTER_FACT_NUMBER`'s hit point and normal from `probes.floorRay`, and whether it hit),
   tested on a stub character.
2. **The phase match and the crouch** (engine and data; L30, L31):
   - `match: { phase }` (the types, the schema, the compile: one clip, `ONCE`, no `startPhase`;
     the runtime: the phase set from the value, the notifies told forward only); tests on the
     test rig.
   - The build table's crouch slots (`crouchEnter`, `crouchExit`, `crouchIdle`, the crouch ring,
     the four crouch turns) with their plants and notifies (`findSyncMarkers.ts`, checked against
     the MPFB copies), in both sets.
   - The graph's crouch states and rows; `humanoidLocomotionGraph.test.ts` (the rows on values).
3. **Contacts and `FOOT_LOCK`** (engine and data; L32, L33):
   - `contacts` on a clip set's clip (the types, the schema, the clip's metadata beside its
     markers, a role resolved as a notify's `bone`).
   - `findSyncMarkers.ts --contacts` (with its test).
   - The build table writing every slot's contacts, in both sets.
   - The modifier: the planted share per foot, the lock's state, the solve, the release, the
     jumps; the Animation section's rows (each foot's share, lock and stretch).
   - Tests on the test humanoid: a foot held while the root moves, released past `maxDistance`
     and under the share, the blend back, a teleport.
4. **`FOOT_IK` and the drift's height** (engine and data; L34, L35, L36):
   - The modifier: the plane, the targets, the pelvis' drop and its easing, the feet's tilt by
     their shares; its debug rows.
   - The AnimState's `height`, `drift.heightHalfLife` and `drift.groundReach` (the types, the
     schema, the compile; `RootDrift.ts` or a file of its own), the Drift row's height.
   - Tests on the test humanoid and a stub character: feet on a 25° slope, the drop's limit, the
     tilt only on a planted foot; `'GROUND'` on a slope, through a hop (the body 0.4 m up, the
     visual on the floor), a step's edge eased, past the reach to the body, `'BODY'` in the air.
   - The toolkit graph: `height` per AnimState, the walk-offs' `groundGap`, the dip's Var, the
     two modifiers; `humanoidLocomotionGraph.test.ts`.
   - The floor clamp (L34's "never under the floor"), tested on a pose that sinks a foot.
5. **The ground ahead and the tumble** (engine, data and Blender; L37, L38):
   - The character source's `timeToGround`, `fallSpeed` and `tumbleSpeed`, tested on a stub
     character and in the Rapier test (a drop: the time against the steps left to the landing).
   - `Tumble_Loop` made again and `Tumble_Start` made in Blender by script (`devTools/blender/`),
     both libraries, measured as the old one was (every joint within the capsule's radius at the
     gym's and the showcase's fits); the build table's slots.
   - The graph's pre-landing and brace rows; `humanoidLocomotionGraph.test.ts`.
6. **The showcase's row and the checks:**
   - **The script's Phase 4 part:** the drops' landings and tumbles again (the feet on the floor,
     the brace, the log roll; the script's `lieOn` turns the body in one step, which the visual
     follows: show it or drop it), crouching down and up standing, a blocked stand-up under a
     low roof, the crouch walk in the eight directions, crouched turns (90°, 180°), crouching
     while walking and standing up while walking; a walk and a run up and down a 25° slope and
     steps without a ramp (new blocks: the hops of `i050` riding in the move Phrase, the visual on
     the floor), and foot locking on the stops and turns.
   - **The labels** show the feet's locks.
   - **Tuned by eye:** `maxDistance`, `blendTime`, `maxDrop`, the IK's `rate`, the drift's
     `heightHalfLife` and `groundReach`, and the toolkit graph's modifiers' weights.
   - **The checks:** the log of each copy's AnimState over a loop (the Windows Chrome), the row's
     scene runner variant, `yarn test`, `yarn verify:scenes --only
     animationShowcase,exampleEvents,thirdPersonGymScene` (the path hashes unchanged but the
     row's), `yarn sbp`, `yarn verify:baselines`.
   - **The docs:** the Animation CLAUDE.md (the phase match, contacts, the two modifiers, the
     drift's height, the check), the character source's floor.

As built (section 1, 2026-12-13):

- **Measured** (`FloorMotionRapier.test.ts`, the dynamic controller's folder: the gym's ground,
  friction 2, the gym's config; a lane each along +x, every character on one world):
  - **The crouch:** down in 15 steps and up in 15, a fifteenth a step. Under a roof 1.3 m up, a
    stand-up never starts: the blend stays at 1 with `isCrouchBlocked`.
  - **Up 0.2 m steps with no ramp** (the course's `StairSide` kind, `isStairs`): the capsule rides
    each edge and bounces, its bottom 0.02-0.33 m over the tread under its centre, up to 3 m/s
    upward, off the ground in short gaps (never as long as `FALL`'s 100 ms). The ray reads each
    tread, level.
  - **Up the gym's ramp stairs (26.47°) and a 25° slope:** it rides the face, its bottom 0.059
    and 0.052 m over it (r (1 / cos θ − 1)), never off the ground; the ray's normal cos θ.
    Cresting the top at 3.7 m/s it flies about 0.24 m and reads `FALL` for a few steps.
  - **Standing on either:** `IDLE`, still; the ray 0.859 and 0.852 m down.
  - **Down any of the three, it hops** (filed as
    `docs/issues/i050_dynamic-character-hops-down-slopes.md`):
    - **At the walk:** off the ground for 70-80 % of the way, `FALL` for 29-38 of 65-70 steps in
      runs of up to 11-17, only 2-3 `LAND`s; its bottom up to 0.30-0.45 m over the face.
    - **At the run:** `FALL` runs of 24-34 steps (0.57 s), 0-1 `LAND`s; up to 0.6-0.84 m over the
      face.
    - **Why:** the move writes the horizontal velocity and keeps the body's vertical one
      (`applyMove`), so nothing gives the body the face's downward speed.
    - **The figures move** by several cm with the world's other bodies (an earlier run's world
      gave 0.25-0.46 m and 0.60-0.73 m), so the test checks bounds.
- **What it changed:** L35 reworked (the visual on the floor the ray sees, an AnimState's
  `height`), L36 new (`groundGap`, the walk-offs and the dip gated). The controller isn't
  changed: p385 keeps every path hash.
- **The character source** (`CharacterFacts.ts`): `groundGap` among the Facts (L36), and the
  floor in `CHARACTER_FACT_NUMBER`'s new slots `FLOOR_HIT`, `FLOOR_X`-`FLOOR_Z` and `FLOOR_GAP`
  (each evaluation, from `controller.probes.floorRay` by its fields' names: a record not resolved
  yet reads no hit). The plane's normal is the existing `NORMAL_X`-`NORMAL_Z` (`groundNormal`,
  the ray's last hit's). Tested in `CharacterFacts.test.ts` (no result yet, on a slope, a miss,
  no ray). `CharacterProbes`' doc says the animation reads it.
- **Docs:** the Animation CLAUDE.md's character source line, the Hub's Animation page's Facts
  table.

As built (section 2, 2026-12-13):

- **The phase match** (`AnimPhaseMatchDef`, on `aekasha/animation`; `graph/PhaseMatch.ts`):
  - `match: { phase }` is an AnimState's only: a Phrase's starts and stops keep the speed or
    distance match. Its value is a Fact's, a Var's or an expression's (`'1 - crouchBlend'`).
  - **The compile:** `CompiledAnimState.phaseSlot` and the layer's `hasPhaseMatch`. One clip,
    `ONCE`, no `startPhase`, not synced; each else a compile error. Its `speed` plays no part.
  - **The runtime:** a fresh entry starts at the value (`startPhaseMatch`, from `startState`: a
    seek). Each frame `advancePhaseMatches`, after the distance matches, sets the phase from the
    value, and moving back sets the phase before too, so nothing is told for a phase going back.
  - **Tests:** `AnimGraphRuntime.test.ts` (the value forward and back, a held value against a
    speed of 3, the notifies forward only, the clamp), `AnimGraphCompile.test.ts` (a name, an
    expression, the four problems), `AnimationSchema.test.ts`.
- **`wantsCrouch`** (a Fact, beyond the plan): the last step's intent's `crouch`, or
  `isCrouchBlocked`. The rows need the crouch's way: `isCrouching` lasts until the blend is back
  at 0, so standing up while walking would have crossed straight back into the crouch. Tested in
  `CharacterFacts.test.ts`; in the Hub's Facts table and the Animation CLAUDE.md.
- **The crouch slots** (15, both sets; `findSyncMarkers.ts` on both libraries, within 2 frames
  but where noted):
  - `crouchEnter` (no plant: the right foot steps back onto its toes, landing at the clip's end),
    `crouchExit` (`footR` 0.633; the heuristic's `footL` at 0 is the crouched pose's flat foot),
    `crouchIdle`.
  - The ring: forward (`footR` 0.967, `footL` 1.967), back and the back diagonals (`footL`
    0.367-0.383, `footR` 1.367), left (`footR` 0.833, `footL` 1.85), the forward diagonals.
  - **`crouchRight` by hand:** `footR` 0.7, `footL` 1.7, where each foot's speed falls under
    0.4 m/s. The heuristic's `footL` 0.633 was the left foot settling (0.163 → 0.124 m), 0.18 s
    before the right's landing, on both libraries.
  - The turns: `crouchTurn90L` `footL` 1.033, `crouchTurn90R` `footL` 0 and `footR` 0.433 (as
    the standing turns keep their first), the 180° ones none (their feet shuffle under 3 cm).
- **The graph** (L31, with `wantsCrouch` for the crouch's way; 26 AnimStates, 108 rows):
  - **Facts:** `crouchBlend`, `wantsCrouch`.
  - **AnimStates:** `crouchEnter` (`phase: 'crouchBlend'`, `HOLD`), `crouchExit` (`phase: '1 -
    crouchBlend'`, `HOLD`), `crouchIdle` (`HOLD`), `crouchMove` (the crouch ring at its clips'
    velocities, from the library's root motion: 0.75 forward and back, 0.5 sideways, 0.625 and
    0.5 on the diagonals; `crouchIdle` at the centre; synced on `feet`, matched on `speed`), and
    the four crouch turns (`CLIP`).
  - **The crouch's rows come first** (before `idle`'s into `move`):
    - From `idle` and the standing turns: `crouchEnter` standing still, `crouchMove` moving.
    - `crouchEnter` and `crouchExit` ride the blend either way. The enter goes to `crouchIdle`
      at 1 and back to `idle` at 0; the exit to `idle` at 0 and back to `crouchIdle` at 1 (a
      stand-up blocked, or the crouch asked again). Either goes to `crouchMove` or `move` once
      moving, by `wantsCrouch`.
    - `crouchIdle` and the crouch turns: as `idle`'s turns, the exit on `!wantsCrouch`.
    - `crouchMove` back to `crouchIdle` under 0.2 m/s with no move asked, to `move` on
      `!wantsCrouch`; every crossing 0.25 s `INERTIALIZE`.
  - **`move` into `crouchMove`** on `wantsCrouch` at priority 1, so it wins over the Phrase's
    stops (its generated rows are 0), with the walk-offs.
  - **Walk-offs:** each crouch AnimState into `air` on `FALL`, with the ground's.
  - **Standing up while moving under 1 m/s** (`crouchMove` or `crouchExit` into `move`) enters
    the Phrase by a start (its starts are for a body under 1 m/s), over it the loop. Left for
    section 6's look: a walk start after a crouch walk may read oddly, and the Phrase's loop would
    take a way into it that rows can't name today.
  - The description says the crouch. The gather compiles it, and both sets fill its slots.
- **The test** (`humanoidLocomotionGraph.test.ts`): the entries standing and moving (and over the
  Phrase's stop), the enter and the exit at the blend either way, the crouched idle's turns and
  its exit, the blend space's points, sync and match, the walk-offs.
- **Docs:** the Animation CLAUDE.md (The phase match, the definition's `match`, the toolkit graph's
  crouch, `wantsCrouch`). The Hub's Animation page gets the phase match with the yaw modes and the
  distance match in Phase 6.

As built (section 3, 2026-12-13):

- **Contacts** (`ClipContact`, on `aekasha/animation`; a clip set's clip `contacts`):
  - **The metadata:** the clip's, as its markers, notifies and speed (`getClipContacts`; the
    first set's, a differing one warned, forgotten at the scene's exit).
  - **Resolved per instance:** when a graph's playback is made (`ClipSets.ts`' `resolveContacts`,
    `ClipPlayback.contacts`: `PlaybackContacts`, each contact's bone, start and end). The foot is a
    bone name, else a role of the role map, as a notify's `bone`.
  - **Only for a graph with a `FOOT_LOCK`** (`PlaybackBuild.contactRig`). A graph without one reads
    none and warns of nothing. A foot that resolves to no bone is warned at the attach and locks
    nothing.
  - **The gather** checks their times against the clip's length (`getClipSetErrors`).
  - **No role count:** a scene's `rigs` don't count the contacts' roles. The feet they name are
    `FOOT_LOCK`'s required roles, which the gather counts already.
- **`findSyncMarkers.ts --contacts`** (`findFootContacts`, the plants' runs shared through
  `findContactRuns`):
  - Each contact runs from a plant's first frame to its last frame down.
  - **The join, beyond the plan:** a run that isn't a plant joins the contact before it only
    within 0.1 s of its end (`MAX_JOIN_GAP`); a later one is a contact of its own. Joined
    unbounded, `Walk_Stop_R`'s right foot counted as down through its 0.35 s lift.
  - A foot down throughout is one contact over the whole clip. A loop's contacts are counted on
    from its first plant, across its end.
  - In the JSON and printed output, `foot` is the bone, or the role with `--roles`.
  - Tests: a walk loop, a contact across a loop's end, an idle, a stop and a start (standing
    contacts kept), the heel-toe join within and past the gap.
- **The table** (`buildHumanoidLocomotion.ts`): every slot's contacts, the UAL library's as found
  (the MPFB copy within 2 frames but where its comments say). By hand:
  - **None** for the take-offs, `Jump_Loop`, the slide's start and loop, and the tumble.
    `Jump_Start`'s found "contact" at its end is its right foot in the air: the clip's root
    rises, so the height band is off.
  - **`Roll` and `Slide_Exit`** leave out their contact at 0, as their plants do.
  - **The get-ups** have each plant to the clip's end. The contacts found are the feet lying.
  - **`Crouch_Right_Loop`:** `footR` 0.7-0.25 and `footL` 1.7-1.15. The left is down on its toes
    at 16-17 cm, outside the heuristic's band.
  - **The test** (`buildHumanoidLocomotion.test.ts`) checks the contacts are at roles and the same
    in both sets, and that every plant is inside a contact of its foot. The exceptions are the four
    starts' sync plant at their end (the loop's contact takes the foot on).
  - **Size:** the contacts add about 0.8 kB gzip a set to a scene's data. Both sets are in the
    showcase's first download, so section 6's `yarn sbp` measures it.
- **`FOOT_LOCK`** (`AnimFootLockDef`; `ANIM_MODIFIER.FOOT_LOCK`, the legs' roles shared with
  `STRIDE_WARP` as `LEG_ROLES`; `maxDistance` 0.3 m, `blendTime` 0.15 s; their problems compiled):
  - **The share:** as L33, each clip counted once a foot.
  - **The lock:** at 0.5 it locks where the foot **shows**: the pose's foot, or toward a lock
    still blending back by its weight, so a new lock never pops.
  - **The release:** past `maxDistance` the foot also **waits** for its share to fall under 0.5
    before it locks again. Without the wait, a dragged foot would re-lock the next frame and
    stutter along in steps of `maxDistance`.
  - **The world:** the visual's, the root's world matrix × the presentation's transform. The
    transform is `writePresentationTransform`, split out of `writePresentation` in
    `AnimationEvaluate.ts`, which `PoseModifiers.ts` now imports. Its inverse is a general 3 × 4,
    so a scaled or tilted presentation is right too.
  - **The solve:** a held leg is solved to its target, the foot's rotation kept. When a held leg
    can't reach, the pelvis lowers (`writeLegDrop`, split from `STRIDE_WARP`'s `writeLegTarget`;
    `lowerBone` reads `numbers[DROP]`) and the free leg is solved back to its own foot.
  - **Teleports:** a root moving over 1 m in a frame drops the locks, as weight 0 and a settle do
    (`resetPoseModifiers` from the runtime's settle).
  - **The frame:** the runtime calls `applyPoseModifiers(data, instance)` (the root and the
    presentation are needed), and the frame's `dt` comes from `syncNumbers[DT]`.
  - **What it did:** `MODIFIER_VALUE_COUNT` is 8: per foot `FOOT_SHARE`, `FOOT_LOCK`,
    `FOOT_STRETCH` (`FOOT_SIDE` apart), and `LOCK_DROP`.
- **The Animation section's row:** "weight 1.00 · L held 0.80 · 3.2 cm · R free 0.20", with
  "back 0.45" while a foot blends back and the pelvis' drop when there is one.
- **Tests:**
  - `PoseModifiers.test.ts`, on the test humanoid with a clip set giving contacts: held while the
    root moves; let go as the contact ends, blended back; let go past `maxDistance` and waiting; a
    held leg out of reach lowering the pelvis, the free foot kept; the mount (an offset, a quarter
    turn, 0.9 scale) under a turned and moved root; a teleport, weight 0 and a settle; a blend's
    share; a foot by bone and by role, one warned; none without the modifier.
  - Also `AnimGraphCompile.test.ts`, `AnimationSchema.test.ts`, `_dbg__AnimationSection.test.ts`
    and `devTools/gather/animation.test.ts`.
- **Not in the toolkit graph yet:** `FOOT_LOCK` joins the graph's `modifiers` with `FOOT_IK` in
  section 4. Its weight (grounded, and not in the air states) is set there, and section 6 tunes it
  by eye.
- **Docs:** the Animation CLAUDE.md (Clip sets' contacts, Pose modifiers' `FOOT_LOCK`, the tool's
  flag, the section's row, the mount's transform), the root CLAUDE.md's `findSyncMarkers.ts` line.
  The Hub's Animation page gets the contacts and `FOOT_LOCK` in Phase 6.

As built (section 4, 2026-12-13):

- **The drift's height** (`RootHeight.ts`' `updateHeight`, after `updateTilt`):
  - **The definition:** `AnimStateDef.height` (`AnimHeightMode`, `ANIM_HEIGHT`; a base layer's
    only, a Phrase's parts the Phrase's through `listPhraseParts`, which now passes `height`).
    `AnimDriftDef.heightHalfLife` (0.05 s) and `groundReach` (0.8 m); compiled as
    `driftHeightHalfLife`, `driftGroundReach` and `usesHeight`.
  - **`'GROUND'`:** the visual's origin goes to the floor plane's height under the root's centre,
    less the capsule's bottom (`HALF_HEIGHT`, else the mount's place).
  - **The move it writes:** a world-up move taken into the root's space (`DRIFT.HEIGHT_X`-`Z`,
    through its rotation and scale). The tilt now keeps its own move in `DRIFT.MOVE_X`-`Z`, and
    each writes their sum into the presentation (`DRIFT_COUNT` 20).
  - **The easing:** a settle puts it there at once (`HAS_HEIGHT`). Within 0.1 mm of its target it
    snaps, so a `BODY` AnimState back at 0 costs nothing.
- **`FOOT_IK`** (`AnimFootIkDef`):
  - **The options:** `maxDrop` 0.25 m and **`dropHalfLife`** 0.08 s, an exponential ease in place
    of L34's `rate`, as the drift's height eases (section 6 tunes both).
  - **The roles:** the legs', and optional `LEFT_TOES` / `RIGHT_TOES`. The UAL rigs map them; the
    MPFB rig doesn't, so its feet are clamped by the ankle alone.
  - **The clamp:** L34's "never under the floor" uses each foot's and toe's rest-pose height,
    measured at the attach (`AnimModifierInstance.rest`). The Ækasha mannequin's ankle rests at
    0.104 m and its ball at 0.015 m.
  - **The pelvis:** its drop goes through `writeLegDrop` with a cap (`legDrop[CAP]`, `maxDrop` in
    rig units). A drop under 1e-6 counts as none: a leg at its full stretch read 1e-16 on flat
    ground.
  - **The tilt:** each foot is turned before both legs are solved, so the solve keeps the turned
    rotation.
  - **Without a floor:** no lift, and the drop eases back.
  - **Contacts:** a graph with a `FOOT_IK` reads its clips' contacts too, for the tilt's share
    (`usesContacts`, which was `FOOT_LOCK` only).
- **The split, beyond the plan:**
  - `PoseModifiers.ts` passed 900 lines with `FOOT_IK`. `FOOT_LOCK` and `FOOT_IK` are now
    `FootModifiers.ts` (with `createFootModifierState`), and the legs' pelvis drop
    (`writeLegDrop`, `lowerBone`, `legDrop`, `LEG_DROP`) is `PoseMath.ts`', shared by all three
    leg modifiers.
  - The `FOOT_LOCK` tests moved to `FootModifiers.test.ts` with the `FOOT_IK` ones.
- **The test humanoid's `sink`** (`AnimGraphTestRig.ts`): the stride with its root 0.2 m down,
  both feet under its ground.
- **The Animation section:** `FOOT_IK`'s row ("L +3.2 cm 25.0° · R -1.0 cm · pelvis 4.1 cm down",
  or "no floor"). The Drift row adds the height ("height -40.0 cm GROUND").
- **The toolkit graph:**
  - **The Facts:** `isGrounded`, `groundGap`, and the Var `airborne`.
  - **`height: 'GROUND'`** on idle, `move`, the turns, the pivots, the crouch's, `landHard` and
    `roll`.
  - **The walk-offs:** the 21 rows into `air` on `FALL` wait for `groundGap > 0.8`. The slide's own
    row is unchanged.
  - **The dip:** it needs `airborne`, which `air`, `jumpStart` and `jumpStartRunning` set and the
    dip, `landHard`, `roll` and `tumble` clear.
  - **The modifiers:** `FOOT_LOCK` (weight 1), then `FOOT_IK`, after the warps.
  - **`FOOT_IK`'s weight, beyond the plan:** `(isGrounded || !airborne) && groundGap <= 0.8` and
    not `SLIDE`, `TUMBLE` or `GET_UP`, where the plan said "grounded".
    - On a hop down a slope the body isn't grounded, but the visual is on the floor, so the IK
      stays on.
    - In a flight near the ground it's off, since the IK would pull the air pose's feet down
      before the landing.
    - On the landing's frame `isGrounded` turns it on: the weights' expressions are worked out
      before the layers run, so `airborne` is a frame late there.
- **Tests:**
  - `FootModifiers.test.ts`' `FOOT_IK`: a flat floor and one 10 cm up; a 25° slope (each foot
    over the floor under it, the pelvis lowered within `maxDrop`, the planted foot tilted 25°, the
    free one not); `sink`'s feet at their rest height; half the weight; the drop's ease; a miss;
    weight 0.
  - `RootHeight.test.ts`: a hop's body 0.4 m up with the visual on the floor; a scaled and turned
    root; a step's edge eased; a slope's plane under the centre; past the reach; a miss; `BODY`
    back to 0 and then idle.
  - Also `AnimGraphCompile.test.ts`, `AnimationSchema.test.ts`, `_dbg__AnimationSection.test.ts`
    and `humanoidLocomotionGraph.test.ts`: the walk-offs past and under the reach, the heights by
    AnimState, the dip's `airborne`, and the IK's weight on values.
- **Not checked yet:** the look in the row (section 6). In particular whether `FOOT_IK` on
  `Jump_Loop`'s landing frames hides the toe, and how the drop reads on the gym's ramp stairs.
- **Docs:** the Animation CLAUDE.md (the toolkit graph's ground, the definition's `height` and
  `drift`, The drift's height, Pose modifiers' `FOOT_IK` and the files, the section's rows). The
  Hub's Animation page gets them in Phase 6.

As built (section 5, 2026-12-13):

- **The fall's Facts** (`CharacterFacts.ts`, L37): `fallSpeed`, `timeToGround`, `tumbleSpeed`,
  and `impactSpeed`, beyond the plan.
  - **`timeToGround` counts gravity**, where L37 said the gap over the speed:
    2 d / (v + √(v² + 2 g d)), g the config's gravity (`AppConfig.physics.gravity`, default
    9.81) read at the source's creation into `CHARACTER_FACT_NUMBER.GRAVITY`. Without gravity it
    is d / v. `Infinity` while not falling or without a floor hit.
  - **`impactSpeed`:** the brace can't compare `fallSpeed` with `tumbleSpeed`. The tumble's test
    is the whole speed at the touch (`relVelocity.length`), and the fall gains 1.5 m/s over the
    last 0.15 s. A 5.5 m drop at a run reads 9.0 m/s down 0.15 s out and lands at 11.1, a sprint
    jump 9.7 with 8.25 of it ground speed. So the source predicts it: the ground speed with the
    fall grown over the gap, √(h² + v² + 2 g d), 0 while `timeToGround` is `Infinity`.
  - **`tumbleSpeed`:** the config's `tumblingGroundSpeedThreshold`, `Infinity` without the key.
- **Measured** (`CharacterFactsRapier.test.ts`, a 5.5 m drop moving forward, on `MAIN_THREAD`):
  - `timeToGround` is within a step of the capsule's touch on every step in reach, and
    `impactSpeed` within 1 % of the speed there (11.10 m/s: 10.46 down, 3.7 forward). The tick
    reads the floor sensor's touch a step after the capsule's.
  - **The reach:** the floor ray is first in reach 0.177 s before the touch on the gym's capsule
    (1.8 m under its bottom) and 0.145 s on the showcase row's 1.8 × 0.3 m one (1.5 m). So L37's
    0.15 s fits the gym but not quite the row at a 5.5 m drop's speed: the brace fires as soon
    as the row's ray sees the floor. A longer ray is the controller's (it would move the path
    hashes).
  - **A thin capsule's floor sensor** needs its `groundDetectorOffset` lowered: at the default
    0.3 a 0.3 m radius capsule's ball sensor (0.24 m) sits 6 cm over the ground and never
    touches. The showcase's characters set 0.18; the test does too.
- **Tests:** `CharacterFacts.test.ts` (standing, a fall with and without gravity, rising, a miss,
  no ray), `CharacterFactsRapier.test.ts` (both capsules' drops).
- **Docs:** the Animation CLAUDE.md's character source, the Hub's Facts table.
- **The log roll** (`gapClips.py`' `log_roll`, `tumble_loop`, L38), bracing (the user, 2026-12-13:
  arms crossed and legs straight read as a body lying in a casket): `Idle_Loop`'s first frame with
  the arms guarding the head, the knees bent, the chin tucked 20°, the toes pointed 20°, the whole
  body lifted until its span is centred 0.9 m over the root.
  - **The arms:** each upper arm aimed at an elbow down and forward of its shoulder, the forearm up
    to a point in front of the chest and the face (the right hand higher), the hand straight up.
    The fingers forward reached 0.318 m on the MPFB human (its retarget puts the hands and knees
    3-6 cm wider than the UAL rig's), 1.8 cm outside the row's capsule.
  - **The legs:** each ankle moved up and back from under its hip (left 10 cm up, 9 cm back; right
    11 and 17), so the knees bend forward, not out, the feet a little apart.
  - **Its squirm:** the chest's twist and side bend (6°, 4°), the head's nod and roll (6°, 5°),
    the elbows pumping (6°) and each foot drawn up 4-5 cm, each a whole number of cycles in its
    2.6 s.
  - **Its arms' FK follow switch is `Jump_Loop`'s** (the root), not the idle's (the chest), so the
    start blends between two poses that mean the same: the switch's two values make different arm
    rotations of the same channels, as `Jump_Start_Running` found.
  - **The old loop's source**, `LiftAir_Fall_Air_Loop`, left `SOURCES`. Its body-centre bones did
    too, but `pelvis` and `Head`, which `get_up_front` samples (`GROUND_PLACE_BONES`).
- **`Tumble_Start`** (`tumble_start`): `Jump_Loop`'s first frame (the air pose) into the roll's
  over 12 frames (0.4 s), the feet drawn up 8 cm at its middle (the brace). No root motion, no
  contacts.
- **The check:** `clipCheck.py` takes a join against a clip made before it (`Tumble_Start` ends on
  `Tumble_Loop`), not only against the library's sources.
- **Measured** (every joint of the source GLBs, the root's motion none; the axis through the rig's
  origin):
  - **`Tumble_Loop`:** the UAL rig's farthest joint is 0.256 m from the axis (the right shin, the
    knee drawn up), the MPFB human's 0.285 (its right shin). Both are inside the gym's fit (0.568
    rig m: 0.5 m at 0.88) and the row's (0.3 m at 1), 4.4 and 1.5 cm to spare there. Its span is
    0 to 1.60 m (the UAL joints), 1.69 (MPFB's).
  - **`Tumble_Start`** starts where `Jump_Loop` is (0.93 m from the axis at the fingertips).
  - The old loop reached 0.90 m.
- **The builds:** `buildUalHumanoid.py gapClips` (24 clips) and `buildMpfbHuman.py clips`. The
  other 22 gap clips and all 73 of the MPFB human's library clips came out the same, channel for
  channel. The encoded gap clips are 490.3 KB (UAL; 0.55 MB budget) and 554.3 KB (MPFB).
- **The table:** a `tumbleStart` slot (`Tumble_Start`, `gap`), in both sets.
- **Docs:** the root CLAUDE.md's and the readme's gap clip count (24), the gap clips' import
  description, the Animation CLAUDE.md's toolkit graph line (the log roll, the start's slot).
- **The graph's ground ahead** (L37; 28 AnimStates, 124 rows):
  - **The Facts:** `fallSpeed`, `timeToGround` (its `default` 1000: a JSON character's graph runs
    a few frames before its body binds, and a NUMBER Fact's default 0 would reach at once),
    `impactSpeed`, `tumbleSpeed`.
  - **`landReach`:** `Jump_Land` by a phase match, `0.053 * max(clamp(1 - timeToGround / 0.15, 0,
    1), isGrounded)`, from its start (the air pose's legs) to its contact at 0.067 s as the floor
    comes in the last 0.15 s. `landHard` starts there too. Once the body is down the fall's time
    is `Infinity` again (it isn't falling), and the state runs ahead of the shown body, so the
    `isGrounded` term holds the contact until the `land` row fires.
  - **`tumbleBrace`:** `Tumble_Start`, `ONCE`.
  - **The rows:** `air` into `tumbleBrace` on `timeToGround < 0.15 && impactSpeed > tumbleSpeed`,
    else into `landReach` on `timeToGround < 0.15`; `jumpStart` and `jumpStartRunning` into
    `tumbleBrace` too. All priority 1 after the landing rows, so a `land` in the same frame wins.
    Both new AnimStates take `air`'s landing rows and its fallback to `idle`, and go back into
    `air` on `fallSpeed > 1 && timeToGround > 0.3` (the floor gone past an edge; not once down).
  - **The tumble's entry is unchanged:** `*` into `tumble` on `TUMBLE` (priority 2), from the brace
    mid-clip too. `Tumble_Start` is 0.4 s and the brace starts 0.15 s before the impact, so the
    inertialization's 0.3 s carries it on into the roll.
  - **Beyond the plan:** the return into `air`. A `FALL` past the floor ray's reach, which a
    ledge's edge gives under a moving body, would otherwise stay in a reach for a landing the ray
    no longer sees.
- **The test** (`humanoidLocomotionGraph.test.ts`, the ground ahead): the reach and the brace by
  their time and speed (and from the take-offs), the default's none, a landing in the same frame,
  the reach's phase (its contact held once down), their landings and the tumble's row, and the way
  back into `air`, not once down. The new AnimStates on the body (`height`).
- **Docs:** the Animation CLAUDE.md's toolkit graph line (the ground ahead).

As built (section 6, 2026-12-13):

- **The script's Phase 4 part** (`animationShowcaseLocomotionLegs.ts`, split out of
  `animationShowcaseLocomotion.ts` past 800 lines: the legs are data, the runner the system; both
  on the simulation lint):
  - Crouching down and up standing, the crouched turns (90° and 170° each way), the crouch ring's
    star (`RING_VELOCITIES.crouch`, checked against `crouchMove`'s points), crouching and standing
    up while walking toward the camera.
  - **The hill** (`HILL`): a 25° slope rising outward, a 1.2 m top, three 0.2 m steps down
    (`isStairs`, no ramp), 0.8 m high, behind each copy at z 16-18; a walk (1.4 m/s) and a run
    (5.36 m/s, the jog loop's own) over it and back, turned to the move.
  - **The low roof** (`SHELTER`): its underside 1.45 m up on a back wall, at z 13.0-14.6, beside
    the hill's outer half (x ±8-9.5); crouched under it from the hill's side, a stand-up there
    blocked, out standing up once clear past the hill's foot, and back along the hill's front.
  - Both blocks are behind the copies' area and in the preset's view. They and their shadows
    (the scene's sun, from -x) are out of the graph row's whole frame, sampled through each
    block: the roof first stood 4 m further in, where its shadow showed in that row's shot
    (`isInRowView` takes a `limit`, 1 the whole frame). The test checks them against the scene
    JSON too.
  - A leg's `crouch` holds the intent's crouch; a crouched move's intent is over
    `LOCOMOTION_CROUCH_MULTIPLIER` (the controller's default 0.9).
  - **Measured** (a throwaway Rapier test on the row's 1.8 × 0.3 m capsule): it climbs 0.2 m steps
    without a `FALL` at the walk and flies off their edges at the run; a stop from 5.36 m/s slides
    3.06 m past its leg's end (the test keeps the outer end's slide on the ground).
  - **`lieOn` is shown:** the body rolls onto its side over 0.4 s (`LIE_TURN_PER_STEP`), not in one
    step, so the log roll turns with it.
- **The labels:** a third line, each foot's lock (`feet L held · R 0.4`), through a new public
  reader, `getAnimFootLock(entityId, 'LEFT' | 'RIGHT', world?)` (the lock's weight, undefined
  without a `FOOT_LOCK`). `ANIM_MODIFIER` moved into `AnimGraphSeam.ts` beside `MODIFIER_VALUE`,
  so the entry's reader names it without pulling the compile out of the runtime's chunk. The
  labels have ids (`<character id>:label`), for a page script.
- **The tuning** (a logger in the Windows Chrome on WebGPU, the page importing the dev server's
  modules, the script cut to Phases 3-4: each copy's label and body per change, and per leg the
  planted feet's sole over the floor, the locks' releases, the drops, the visual's height; a loop
  per parameter set, the values written into the compiled graph):
  - **`FOOT_LOCK`'s `maxDistance` 0.15** (the engine's default, was 0.3). Over Phase 4's legs, per
    copy: 0.3 let a lock go by its stretch 41 times and dropped the pelvis over 5 cm for about
    1,000 frames, to the 17 cm cap; 0.2 59 and 700; 0.15 77 and 490. A dragged foot skates 15 cm
    back over `blendTime` rather than 30 cm with a squat. The drops left at 0.15 are on the hill (a
    foot held on a lower tread while the body climbs), and 9-11 cm on a 1.4 m/s walk past its
    clip's stride.
  - **Kept:** `blendTime` 0.15, `FOOT_IK`'s `maxDrop` 0.25 (never reached: 20 cm at most, the run)
    and `dropHalfLife` 0.08, the drift's `heightHalfLife` 0.05 (a 0.2 m tread over about 0.15 s, a
    step's time) and `groundReach` 0.8 (passed only by the run's flight off the hill's top).
  - **The toolkit graph's `FOOT_LOCK` weight:** `!airborne && groundGap <= 0.8` and not `SLIDE`,
    `TUMBLE` or `GET_UP` (was 1). The get-ups' tilt and root path, the slide's slope and a
    take-off move the visual, and the locks held the feet against them.
  - **Teleports by speed:** `FOOT_LOCK` drops its locks when the root moves over 25 m/s, or over
    1 m in a frame. Physics' interpolation spreads a teleport at a step over the frames shown
    (under 1 m a frame at 144 Hz for the script's lifts), so a lock stretched, let go and blended
    back from a metre away (54-120 m/s).
  - **`groundGap` from the plane:** the capsule's bottom over the floor ray's hit's plane under the
    body where it is now (the state's `position`), not the ray's distance: the same when the
    result is fresh, and the real gap when it's from before a teleport (the worker targets' rays
    are a step late). After the body was put on the ramp 3 m up, the drift's height and
    `FOOT_IK` aimed at the old floor (feet at 80-106 m/s).
  - **The showcase's base clip set** had no contacts on the six clips it shares with the toolkit's
    set (`Walk_Fwd_Loop`, `Jog_Fwd_Loop`, `Sprint_Loop`, `Walk_Start_Fwd`, both walk stops), and
    the first set's metadata wins: the mannequin's walk locked nothing. It has the toolkit's now,
    and `animationShowcaseGraph.test.ts` checks the two agree.
  - **The look** (close-ups every 0.4 s): the crouch, the crouched mesh under the roof, and the
    feet on the slope and on the hill's top read right.
- **Left as found:**
  - On the steps the feet are ±0.2 m off the treads: `FOOT_IK`'s floor is one plane through the
    body's ray hit (L34; a cast per foot is p400's).
  - `ORIENTATION_WARP`'s turn jumps (0° to 37° in a frame) at an `INERTIALIZE` switch from a
    clip that doesn't travel into one that does (the roll into the Phrase's loop): the switch puts
    the target alone at once, and the warp has no easing. An eased turn is a follow-up.
  - The distance-matched stops and pivots (the jog stops most, after a landing at a jog too)
    enter their clips near the match's clamp (3×): the leg swings fast while a foot blends back
    (50-94 m/s for a few frames). L19's clamp as designed.
- **The checks** (part 4):
  - **The loop's log** (the whole script, both copies, in the Windows Chrome on WebGPU): every
    start, stop (both feet, both gaits), pivot, turn, jump, landing, drop, tumble, get-up and the
    slide fires as before, and Phase 4's legs as scripted (`crouchEnter` / `crouchExit`, the four
    crouch turns, `crouchMove` over the star, the crossings while walking, the hill's starts and
    stops; the run flies off the hill's top into `air` and `landReach`, a real 0.8 m drop). No page
    errors.
  - **It found the crouch walk standing up under the roof** for a frame or two: in the worker
    targets the stand-up check is a step or more late, so `wantsCrouch` read false once the crouch
    was let go, and `crouchMove`'s row into the Phrase fired. That row now waits for
    `crouchBlend < 0.75` too (about 4 steps into a real stand-up); the crouched idle's go through
    `crouchExit`, which follows the blend.
  - **`yarn verify:scenes --only animationShowcase,exampleEvents,thirdPersonGymScene`:** the gym and
    the events example pass in every configuration (path hashes, event counts and snapshots
    unchanged). `animationShowcase`'s character path hash is unchanged; its snapshots differ where
    expected: the locomotion row (the labels' third line, the blocks) and the clip rows'
    `Tumble_Loop` copies (section 5's log roll). Recorded as this machine's baselines.
  - **`yarn sbp`:** the scene data's growth over Phase 4 (`app` +2.2 KiB: the toolkit graph's
    crouch, ground and ground ahead, both sets' new slots and contacts, the blocks) took three
    budgets over: initial 454 → 456, `assets/index.js` 449 → 451, `app` 48 → 50 KiB
    (`sbp.config.ts`, with the reason). The graph runtime's lazy chunk grew 4.5 KiB (the foot
    modifiers, the phase match, the height).
  - **`yarn verify:baselines`:** the bundle, API and docs baselines recorded (Phase 4's internal
    exports, `aekasha/animation`'s `getAnimFootLock`, `AnimFootIkDef`, `AnimFootLockDef`,
    `AnimHeightMode`, `AnimPhaseMatchDef`, `ClipContact`; `ANIM_MODIFIER` moved); no debug code in
    the production build or the embeds.
- **Docs** (part 5): the Animation CLAUDE.md (the toolkit graph's lock weight and the crouch walk's
  gate, `FOOT_LOCK`'s teleports by speed and `getAnimFootLock`, the seam's `ANIM_MODIFIER`,
  `groundGap` from the plane, the graph row's set with the contacts, the locomotion row's Phase 4
  part, its labels and this section's run). The Hub's Animation page gets `getAnimFootLock`, the
  locks' `maxDistance` default and the toolkit graph's lock weight with the contacts and
  `FOOT_LOCK` in Phase 6; its Facts table's `groundGap` line holds as written.

### Phase 5: The gym's player and the Character example — done

1. A character asset for the mannequin (`src/app/characters/`) with the graph; the gym's player
   switched to it (its beaked capsule kept as an option for comparison); the top-down scene's and
   the course's later, if they look right. `yarn verify:scenes`: the path hashes unchanged, the
   screenshots re-recorded with the reason. (Grounded 2026-12-11, L17: `topDownChar` stays made
   in code, its visual the mannequin's import spawned with a group and attached with
   `setAnimationGraphAsync(…, { character })`: a JSON character's body is made after the scene
   code's, so moving it to JSON would change the bodies' order and every gym path hash. The
   character asset in `src/app/characters/` serves the JSON scenes. `arrowKeysChar` keeps the
   beaked capsule beside it.)
2. The Character example's mannequin and its switch (L7): the second visual, the HUD switch and its
   key, the load on first use (or in the scene's JSON), the hidden visual's skip; the example's
   baselines unchanged with the capsule shown, and a new configuration with the mannequin.

As built (section 1, 2026-12-15):

- **The material:** `src/app/materials/mannequinVertexColors.material.json` (`STANDARD`,
  `vertexColors`, roughness 0.75), shared by the character asset and the gym. The showcase's and
  the events example's copies (`animationShowcaseVertexColors`, `exampleEventsMannequin`) are left
  as they are.
- **The character asset:** `src/app/characters/mannequinRunner.character.json`, beside
  `beakedRunner` and like it (`HUMANOID_CAPSULE`, 1.6 × 0.5 m, `WORLD_FIXED` on the default
  bindings, `worldBounds` `DELETE`), its visual the `aekashaMannequin` import in that material, its
  `animation` `humanoidLocomotion` with its clip set (the derived mount: 0.88). No scene uses it
  yet. The gather checks the graph's modifier roles against the import's rig.
- **The gym:**
  - **The scene JSON** lists `aekashaMannequin`, `humanoidLocomotion` (graph and clip set) and the
    material. The gather appends the clip set's imports, so the gym's load gets the clip libraries
    too (`ualHumanoid` 1.23 MB, `ualHumanoid_gapClips` 0.49 MB encoded), and its `rigs`. The
    description names the two players' looks.
  - **The code:** `topDownChar`'s visual is `createMannequinVisualAsync` (`spawnImportedAsset` with
    `group`, app id `topDownCharVisual`, casting and receiving shadows, no crouch follower), and
    right after its create `setAnimationGraphAsync(entityId, 'humanoidLocomotion', { clipSets: {
    locomotion: 'humanoidLocomotion' }, character })`. `IS_PLAYER_ANIMATED` (true) gives it the
    beaked capsule back. `arrowKeysChar` and `testDummyChar` are unchanged.
- **`yarn verify:scenes --only thirdPersonGymScene`:** the probe hash (`62bd6e0d`) and every
  character path hash unchanged in every configuration. The snapshot was within tolerance (the
  frozen frame has the player in `landReach` with the dip, from its spawn 3 m up). It failed on the
  system order (one crouch follower fewer, the characters' entity ids shifted by the mannequin's
  entities) and on five debugger shots: the Assets tab (the three imports), the Animation tab (the
  instance), the Events tab, the Physics tab and the character state window (the entity ids). The
  baselines were recorded with that reason.
- **The look** (a throwaway page script in the Windows Chrome on WebGPU, keys held, close-ups and the
  base layer's AnimState per change): spawn `air` → `landReach` → `landHard` → `idle`; W a
  `jogStartFwd` (the gym's walk is 3.7 m/s, over the 2.5 m/s line) into the loop; a 180° turn in
  place on A; `crouchEnter` → `crouchIdle` → `crouchMove` and back to the loop; a jump. The visual
  stands on the ground, on the ramp stairs' treads and crouched in the crouch, and casts its shadow.
  No page errors.
- **The warning it showed** (from Phase 4's data, the showcase too): "the clip `Crouch_Idle_Loop` …
  in the sync group `feet`: it has no markers", at every attach. `crouchMove`'s centre point is
  synced on `feet` and an idle has no plants, so it played as one cycle over its length. The build
  table's slots take `syncMarkers` now (markers with no plant: no notify), and `crouchIdle` has
  `footL` 0 and `footR` 1.467 (half its 2.933 s): the same cycle, no warning, no footstep.
- **The top-down scene and the course keep their capsules** (the user, 2026-12-15): the gym shows
  the animated player, and the capsule stays those scenes' controller visual.
- **`yarn sbp` found the data's cost:** the gym's copy of the graph and its clip set was +6.4 KiB
  gzip in the first download (`app` 49.1 → 55.7 KiB), over three budgets (initial 460.7 against
  456, `assets/index.js` 456.0 against 451, `app` 55.7 against 50). A scene's data held its graphs,
  clip sets and rigs resolved, and every scene's data is in the first download, so each scene on
  the toolkit graph paid it again. Hence L39.

- **L39. One copy of each graph, clip set and rig in the data** (the user, 2026-12-15; engine
  minor):
  - **A scene's data lists ids:** `SceneData.animGraphs`, `clipSets` and `rigs` are `string[]`,
    each once (the gather's scene pass, `resolveSceneAnimation`), still what that scene uses.
  - **The definitions are the data's tables by id:** the top-level `animGraphs`, `clipSets` and
    `rigs`. A production build's hold what its shipped scenes list, without `name`, `description`
    and `__sourcePath` (`getProductionAnimationTables`); an embed profile's what its scenes list
    (`selectAnimationTables` in `devTools/gather/output.ts`, from `selectProfileOutput`); the
    development data's are the registries it had already.
  - **The runtime** (`AnimGraphSceneData.ts`) finds an id in the tables only when the loading or
    current scene lists it, so a missing id warns with the list to add it to, as before.
  - **`getSceneAnimGraph(id)`** (on `aekasha/animation`): the definition the same way, undefined
    without. The showcase's graph row read the scene's data for the graph it derives its copies
    from, and reads it there now.
  - **Measured:** every budget within, initial 453.7 KiB (`app` 48.5 KiB: below its 49.1 before the
    gym's player, the showcase's copy shared too); the gym's chunk +0.2 kB (the attach).
  - **Tests:** `devTools/gather/animation.test.ts` (the ids, a second scene sharing the tables, an
    unlisted graph left out of production), `output.test.ts` (a profile's tables),
    `AnimationSceneSpawn.test.ts` (an id in the tables the scene doesn't list), and
    `AnimationSceneCharacters.test.ts` and `AnimationPlayer.test.ts` on the new shape.
  - **`yarn verify:scenes --only animationShowcase,exampleEvents,thirdPersonGymScene`:** 64 passed,
    nothing re-recorded.
  - **Docs:** the Animation CLAUDE.md (The data assets, the entry's list, the toolkit set's
    `crouchIdle`) and the gather CLAUDE.md. The Hub's Animation page gets `getSceneAnimGraph` in
    Phase 6.
- **`yarn verify:baselines`:** the gym's chunk +0.2 kB and `aekasha/animation`'s
  `getSceneAnimGraph` recorded; no debug code in the production build or the embeds.

As built (section 2, 2026-12-15):

- **The load:** in the scene's JSON (L7's fallback). The import path loads every import a scene's
  data lists at its load, and none named in the data but loaded later, so the example lists
  `aekashaMannequin`, `humanoidLocomotion` (graph and clip set) and `mannequinVertexColors`. Its
  load fetches the mannequin (28.6 kB) and the clip libraries (1.23 MB and 0.49 MB) with the capsule
  shown; the graph's runtime and the spawn's evaluators are lazy chunks as ever. The data is ids
  (L39): nothing in the first download. Imports on demand (a scene's data naming an import that its
  load leaves to a later call) is a follow-up.
- **One controller, two visuals** (`exampleCharacter.ts`):
  - `createMannequinAsync(root, character)`: the import spawned with `group` (app id
    `exampleCharacterMannequin`, casting and receiving shadows), the group hidden and put in the
    visual's root beside the capsule (`root.add`: an import's grouped pieces nest the same way),
    then `setAnimationGraphAsync(…, 'humanoidLocomotion', { clipSets, character })`, the mount
    derived from the default 1.6 m capsule.
  - **The hidden look costs nothing:** the capsule's `followCrouchPose` returns while the capsule
    is hidden (its last blend kept, so it catches up on the first shown frame), and the
    mannequin's graph doesn't run while its group is hidden (the update gate) and settles from the
    character's state when shown.
  - Written after the regions the Hub shows (`character-visual`, `dynamic-character`); only
    `crouch-pose` changed, by the skip and its doc's "while the capsule is shown". The new code
    gets its `#region`s with the walkthrough in Phase 6.
- **The switch** (`createLookSwitch`): the kit's `createSegmentedControl` ("Look": Capsule,
  Mannequin) in a row under the HUD panel's text (`pointerEvents: 'auto'`, the kit's dark theme),
  and the input map's `look` action (V) through `onPressed`, calling the field's `setValue`, so the
  key and the pointer take one path (its `onChange`). The help line adds "V: the look".
  `?exampleCharacterLook=mannequin` starts with the mannequin.
- **Found in the browser, beyond the plan:** after a click on the switch the focus stayed on its
  radio, and the arrows (the move keys too) went to the radio and flipped the look, the character
  standing; W A S D still moved it. A pick with the pointer now blurs the switch once its click is
  done (`pointerup`, then a frame), so the keys are the game's again; a switch reached with Tab
  keeps the focus and its arrows.
- **The look** (the throwaway page script in the Windows Chrome on WebGPU): V and a click switch
  the looks; the mannequin's idle, a jog start, the loop, a stop, the crouch enter, idle and walk,
  and back to the capsule where the body is. No page errors.
- **The scene runner** (`scenes.config.ts`' `exampleCharacter`, new): the plain run first, against
  the old baseline (recorded at `2505845c`): the path hash `48892fe7` and the snapshot unchanged,
  and one system added, `characterStepEventSystem`, which p379 Phase 2 registers for every world
  (the baseline predates it, nothing had run the example since). Then the variants `capsule` (no
  params) and `mannequin` (`exampleCharacterLook=mannequin`), recorded: the capsule's snapshot is
  the old baseline's to the byte, both looks' path hash is `48892fe7`.
- **The Hub image** stays: the first frame is the capsule's.
- **Docs:** the Animation CLAUDE.md's toolkit graph line (its users), the character CLAUDE.md's
  crouch line (the example's follower while the capsule is shown).

### Phase 6: Hub — done

The feature page's locomotion section, the Characters page's animated-character section, the toolkit
page's graph; the Character example's walkthrough (`hub/pages/examples/character/walkthrough.md`):
a section on the animated visual and the switch, its code shown through new `#region`s (each
marker's note naming the page); shares the changelog entry with p386.

From Phase 4, for the Animation page (each section's As built has the detail): the phase match,
with the yaw modes and the distance match (section 2); clip sets' contacts and `FOOT_LOCK`
(section 3; its `maxDistance` default 0.15, teleports by speed, section 6); `FOOT_IK` and the
drift's height (section 4); `getAnimFootLock` (section 6); the toolkit graph's crouch, ground and
ground ahead, its modifiers' weights and the crouch walk's gate; the Facts `wantsCrouch`,
`groundGap`, `fallSpeed`, `timeToGround`, `impactSpeed` and `tumbleSpeed` (the Facts table has
them).

From Phase 5: `getSceneAnimGraph` and the data's one copy of each graph, clip set and rig (L39:
what a second scene on the same graph costs).

Also owed from Phases 2-3: the yaw modes with `drift`, the distance match and the tilt (Phase 2's
sections 2-3 and Phase 3's section 3 left them to this phase).

Sections (2026-12-15), each stopped for review:

1. **The Animation page: matching and the visual's place.** After A character on a graph:
   `### Matching the body` (the speed match with a clip set's `speed`, the distance match's three
   kinds and its clamp, the phase match) and `### The visual against the body` (the yaw modes
   with `drift`'s `yawRate` / `maxYaw` and `yawDrift`, the tilt, the height with
   `heightHalfLife` / `groundReach`; `getAnimYawDrift`, `getAnimTilt`); Key APIs. `AnimTiltMode`
   onto `aekasha/animation`: `AnimStateDef.tilt` names it and the entry doesn't export it, where
   `AnimYawMode` and `AnimHeightMode` are.
2. **The Animation page: the feet.** `### Pose modifiers`: the list (`weight`, `layer`, the roles,
   a missing role refusing the attach), `STRIDE_WARP`, `ORIENTATION_WARP`, a clip set's
   `contacts` (`findSyncMarkers.ts --contacts`), `FOOT_LOCK` (`maxDistance` 0.15, `blendTime`,
   the teleports by speed), `FOOT_IK` (the floor's plane, never under it, `maxDrop`,
   `dropHalfLife`, the planted feet's tilt; no cast per foot), `getAnimFootLock`; the Debugging
   section's Drift and modifier rows.
3. **The locomotion graph and the data.** The Animation page's section on the toolkit graph (what
   it plays, a character on it in JSON and in code, the Facts it reads, the crouch, the ground and
   the ground ahead, its modifiers' weights, the two clip sets, what a scene on it loads);
   `getSceneAnimGraph` and the data's one copy of each graph, clip set and rig. The toolkit page's
   Models (the mannequins) and its clip libraries and graph; the Characters page's animated
   character (the crouch's skinned line, an `animation` visual).
4. **The Character example.** `#region`s for the mannequin and the switch (each marker's note
   naming the page), the walkthrough's section on the second look (one controller, two visuals,
   the hidden look's cost, the load in the scene's JSON and why, the focus after a pointer pick,
   `?exampleCharacterLook=mannequin`), the intro and the tags.
5. **The checks:** `yarn hub:build` (no warnings), `yarn verify:baselines` (`AnimTiltMode`), the
   Animation CLAUDE.md's pointer to the page's new sections, the plan.

As built (section 1, 2026-12-15):

- **The Animation page**, after A character on a graph's mount note:
  - **`### Matching the body`:** a `defineAnimGraph` example (a walk Phrase whose loop matches the
    speed, its start `START`, its stops by foot `STOP`; a crouch down by `phase: 'crouchBlend'`),
    then the speed match (the clamp, the stride left to a `STRIDE_WARP`, where it serves in a blend
    space, the idle's 0.05 m/s), a clip set's `speed`, the distance match's three kinds, its seek
    and clamp, a Phrase's own `match`, and the phase match.
  - **`### The visual against the body`:** `yaw`'s four modes with the drift (`yawDrift`,
    `getAnimYawDrift`, `yawRate`, `maxYaw`), `tilt`'s three (its blend over the rows' durations,
    `getAnimTilt`), `height`'s two (the measured bounce and hops, `groundReach`,
    `heightHalfLife`), the Phrase's parts, the base layer only, `AnimDriftDef`.
  - **In place** says the travel left out times a graph's clips; Blends no longer says root motion
    "isn't there yet".
  - **Key APIs:** the three match types, `AnimYawMode`, `AnimTiltMode`, `AnimHeightMode`,
    `AnimDriftDef`.
- **`AnimTiltMode` on `aekasha/animation`** (the entry's types beside `AnimSyncGroupDef`). The API
  baseline is section 5's.
- **`yarn hub:build`:** no warnings.

As built (section 2, 2026-12-15):

- **`### Pose modifiers`** (after The visual against the body): a `defineAnimGraph` example's
  `modifiers` (the four, the feet's weighted by `isGrounded`), `weight` and `layer`, the roles and
  a missing one's refusal (and the gather's), the two-bone solve; `STRIDE_WARP` and its `clamp`;
  `ORIENTATION_WARP` (`direction`, `maxAngle`, one clip against a blend space); contacts (the
  toolkit walk's JSON, `findSyncMarkers.ts --contacts --roles`); `FOOT_LOCK` (the share, the lock
  where it's shown, the release and its wait, `maxDistance` 0.15, `blendTime`, the teleports by
  speed and distance, `getAnimFootLock`); `FOOT_IK` (the plane, the rest-pose floor, `maxDrop`,
  `dropHalfLife`, the planted feet's tilt, after a lock, one plane on steps, no floor).
- **Clip sets:** a slot's `speed` and `contacts` linked; "Markers, notifies, speed and contacts are
  the clip's".
- **Debugging:** the Animation section's Drift and Pose modifiers rows.
- **Key APIs:** the modifier types, `ClipContact`, `getAnimFootLock`.
- **`AnimFootLockDef`'s JSDoc** gave the teleport as over 1 m in a frame only; it has the 25 m/s
  too, as `FootModifiers.ts` does.

As built (section 3, 2026-12-15):

- **The Animation page's `## Humanoid locomotion`** (after the graph's section, before Bones):
  `mannequinRunner.character.json` included whole; the gym's way in code (the model's group as
  the character's visual, `setAnimationGraphAsync` on the character's entity with `character`);
  `### What it plays` (standing, moving, crouched, the air, the ground ahead, landings, slides,
  tumbles and get-ups, the visual on the floor, the modifiers' order and weights); `### Its clip
  sets` (both, the foot plants and contacts, the build table and `--check`, the libraries' 1.2 and
  0.5 MB a scene loads); `### Making it yours` (a clip set on top, a copy of the graph,
  `getSceneAnimGraph`, the graph's test, the showcase's locomotion row with both models).
- **The data's one copy** (A graph in JSON): ids in a scene's data, the definitions once, what a
  production build holds, an unlisted id refused. **`getSceneAnimGraph`** among On an instance's
  readers and in Key APIs.
- **The Toolkit page:** the tree's `animations/` and the rigs, Models' animated models (the three
  characters and the other rigs' tests), `### Animations` (the two libraries, the graph), the
  showcase in See it, the intro, the description and the tags.
- **The Characters page:** `## An animated character` (before Debugging: the Facts and the mount,
  the toolkit graph, JSON and code, the example's two looks, the body's path unchanged); the crouch
  section's skinned line (the graph's crouch at `crouchBlend`, no lean) and "while the capsule is
  shown"; the tags. The Animation page's tags too.

As built (section 4, 2026-12-15):

- **The regions** (`exampleCharacter.ts`, each note naming `hub/pages/examples/character/`):
  `character-mannequin` (the `Look` type and `createMannequinAsync`), `look-switch`
  (`createLookSwitch`) and `character-looks` (the scene function's two calls, with a comment).
  The code is unchanged.
- **The walkthrough's `## The second look`** (after The crouch, before The camera): the toolkit
  graph; the mannequin's region (one character, two visuals; the group into the visual's root; the
  graph by id with `character` and the derived mount; the hidden look's cost; its crouch without
  the lean); the scene JSON included whole; the load in the scene's JSON (every listed import at
  the load, none later: the model and the clip libraries, about 1.7 MB, with the capsule shown;
  the graph's code at its first call; ids only in the first download); the switch's region (the
  kit's segmented control, the row taking the pointer, the key and the pointer on one path, the
  focus dropped after a pointer pick, `?exampleCharacterLook=mannequin`); the calls' region.
- **Also:** The look points to it, The crouch says its follower waits while the capsule is hidden,
  the closing line names the mannequin and the switch; the intro (the switch and V, the second
  look), the page's description and tags. The Animation and Characters pages link
  `#the-second-look`.

As built (section 5, 2026-12-15):

- **`yarn verify:baselines`:** two changes, both recorded. `aekasha/animation`'s `AnimTiltMode`
  (section 1), and `assets/exampleCharacter.js` 2.0 → 2.7 kB gzip: Phase 5 section 2's mannequin
  and switch, which that section hadn't recorded. Docs 100 %; no debug code in the production
  build or the embeds.
- **`yarn test`:** 714 files pass. Run beside `verify:baselines`' production build,
  `devTools/hub/buildGuard.test.ts`' "leaves the last output as it was when a write step throws"
  failed once (its promise resolved instead of rejecting, after 14.7 s); alone, and in the full
  run after the build, it passes. The two runs' outputs met, not a change of this phase's.
- **`yarn hub:build`:** no warnings after each section.
- **The Animation CLAUDE.md's** pointer to the Hub page names its new sections and the pages that
  point to them.

### Phase 7: Versions — done

Toolkit minor (the graph), engine minor (the modifiers), app minor (the gym); mark done (the PR waits
for p386, one branch).

Sections (2026-12-15), each stopped for review:

1. **The versions and the changelog:** engine 6.48.0 → 6.49.0 (and the project's), toolkit 3.11.1
   → 3.12.0, app 1.52.0 → 1.53.0, the codenames kept; the branch's `CHANGELOG.md` entry with
   p385's Engine, Toolkit, App and Project sections, which p386 extends (its phases into the
   heading, its parts into the sections, the date at the PR); `yarn checkVersions --against main`.
2. **Mark the plan done:** the Status line, this phase's heading, `git mv` to `_DONE_`, the
   references to the old name (p386's `Blocked by`, the epic, the CLAUDE.md files, the code's
   comments, the issues); the root and nested CLAUDE.md files and `readme.md` checked against what
   the plan changed; `yarn hub:build` (the roadmap reads the plans).

As built (section 1, 2026-12-15):

- **The versions:** as listed; `yarn checkVersions --against main` passes.
- **The entry:** `## 2026-12-15 — p385-p386_locomotion-and-upper-body (p385 Phases 1-7)`.
  - **Engine:** the matches, the mount and the drift, the modifiers and contacts, the graph's
    values, the readers and the Facts. Changed: one notify per blend, the scene's data as ids
    (L39), the rigs by role, the shadows, the presentation's write, the chunks. Fixed: a spawn's
    rotation.
  - **L39 stays an engine minor** (as decided there), though `SceneData.animGraphs`, `clipSets`
    and `rigs` on `aekasha` changed type: only the gatherer writes that data.
  - **Toolkit:** the graph, its two sets, `Tumble_Start`; `Tumble_Loop` made again.
  - **App:** the locomotion row, the gym's player, the example's second look; the stand-ins
    gone.
  - **Project:** the tools, the tests, the gather, the scene runner, the two issues, the budgets.
- **`yarn hub:build`:** no warnings (the Versions page reads the changelog).

As built (section 2, 2026-12-15):

- **The references:** p385 left the `Blocked by` lines of p386 and p388 (which pointed only at
  it) and p389, each reason moved into its `Related` line; the `Blocks` lines of the epic and
  p384, and the Animation CLAUDE.md's pointer to the tuning's figures, name `_DONE_`. No code
  comment or issue named the file.
- **The root CLAUDE.md:** the Bootstrap flow's `animation()` has p385's parts, and the map's line
  for the Animation CLAUDE.md names the matches, the drift and the modifiers. Its tool lines and
  the toolkit's `animations/` were the phases'.
- **`readme.md`:** the Animation feature (the matches, the drift, the modifiers, the toolkit
  graph), the toolkit's animations (the graph and its clip sets), the commands (`findSyncMarkers.ts`'
  flags, `buildHumanoidLocomotion.ts`), the tree and the CC0 list.
- **Time for the PR:** not yet. `p385-p386_locomotion-and-upper-body` goes into `main` when p386
  is done (the epic's Branches and PRs).

## Open questions

1. ~~The clamp on the playback rate before stride warping takes over.~~ `[0.8, 1.25]` by default,
   per AnimState in `match` (L14); tuned in the showcase's row.
2. ~~How the 180° pivot reads.~~ A pivot clip above a speed (L16).
3. ~~Whether the stairs need the root offset's smoothing only, or foot placement on each step.~~
   The offset's smoothing (L5, the drift of L11); placement on each step is p400's.
4. ~~How the mannequin fits the existing controllers.~~ Scaled to the capsule, every config kept
   (L15).
5. ~~Which of the gym's characters becomes the mannequin.~~ The player only, the capsule beside it
   (L17).
6. ~~A fall loop.~~ Not now (the user, 2026-12-13): `Jump_Loop` serves the rise, the apex and the
   fall; a `Fall_Loop` gap clip only if a long fall looks wrong in the row.
7. ~~The get-up's length against the body's~~ (the controller's `GET_UP` 1 s, the clips 1.53 and
   2.8 s). The clips at a rate tuned by eye (about 1.5×), a move cutting them (the user,
   2026-12-13); no time match to the body.
