Status: implemented (Phases 0-7)
Category: Characters, Physics
Blocks: p421_kinematic-character-controller.md (soft: the shared movement config, D3)
Related: `src/_engine/features/character/CLAUDE.md` (the dynamic controller's modules, the tick's order, step time, the checks), p421_kinematic-character-controller.md (takes D3's keys and D10's crouch shape), p428_character-determinism-in-worker-targets.md (characters stay deterministic on `MAIN_THREAD` only), p422_animation-state-graph-and-ik.md (a skinned mesh's crouch follows D10's pose), p990_follow-ups-from-done-plans.md (its `isMovingTowardsImpossibleSlope` item moved here: D6)

# Refactor Dynamic Character Code

Fix the dynamic character's sensor bugs, finish the readability work p610 started, and add the
movement options a game expects: coyote time, an air control limit, a jump that can't grow by
itself (but can on a trampoline), a crouch that tilts the capsule, and turning to the last heading
by default.

The bugs, as reported:

- The wall glide fails when the character jumps onto a ledge: it gets stuck, eg. against the side
  of the stairs when it's partly over a step, on a thin ledge, or on a moving platform's edge.
- The slope check fails: the character can jump up a slope it shouldn't be able to climb.
- Jumping over an object it should clear, a sensor gives it a small nudge, or stops it from moving
  the way it was heading.
- Jumping on a dynamic object (a box) several times in a row, the jump grows.

**Review rule (for whoever implements this):** after each phase, and after each section within a
phase, stop and tell the user what changed and what to test with the dynamic character: the scene,
what to do there (eg. jump against a wall) and what to look for. Each phase below has its Review
block; extend it with what the implementation actually changed.

## Grounding (2026-12-02, on `main` at `7640d080`)

p610 already did the structural refactor: one module per behaviour in
`features/character/controllers/dynamic/`, a `DynamicCharacterContext` per character, the tick's
order written as calls (`DynamicCharacter.ts`' `tickDynamicCharacter`), only the tick writing the
body (the sensors record `pendingTumble` / `pendingLanding`), durations counted in steps, and the
tumble's `Math.random` replaced by the seeded stream `character:<id>`. What's left for readability:

- Numbered, upper-case step comments in the floor sensor's handler (`Floor.ts`, `createFloorSensorHandler`),
  `slideAlongWall` (`Wall.ts`) and `rideOnPlatform` (`Platform.ts`), unlike the rest of the engine.
- `FloorUserData.stairsColliderIndex` (`Floor.ts`) is typed but never read (the gym sets it).
- `state.isMovingTowardsImpossibleSlope` (`DynamicCharacterData.ts:66`) is never written (p990's item).
- Config names that don't say what they do: `inTheAirDiminisher`, `accumulateVeloPerInterval`,
  `keepMovingAfterJumpThreshold`; `PlayerBrains.ts:92` still says `_rotateSpeed`.

The likely causes of the bugs, read from the code. **They are hypotheses** until Phase 0 reproduces
each one:

1. **The jump-over nudge or stop.** `applyPendingLanding` (`Floor.ts:119`) zeroes the vertical speed
   whenever it's above `keepMovingAfterJumpThreshold` (-10), a rising jump's included. The floor
   sensor (a ball 0.4 m in radius, 0.3 m above the capsule's bottom) brushing an obstacle's top edge
   on the way up counts as a landing (not `lastIsGroundedState`, with move input), so the jump dies.
   The same touch sets `isGrounded`, so `applyMove` (`Locomotion.ts:107`) cuts the speed to the
   grounded max mid-air. Second suspect: the wall sensor touches the edge, the wall cast hits it with
   `|normal.y|` under `wallNormalMaxY` and `slideAlongWall` removes the forward part of the move.
2. **Stuck on a ledge or a stair's side.** The wall cast's cylinder covers only about -0.17 to
   +0.37 m around the body's centre (`CharacterBodyPlans.ts:35`, `getCapsuleProbes`: lifted 0.1 m,
   0.9 × the 0.3 m half height), so an edge lower than that is no wall to the controller, and the move
   keeps pushing into it. The walk capsule (`MAIN`) has Rapier's default friction (the crouch capsule
   0.9), which then holds the character perched on the edge or against it. A thin ledge or a
   platform's edge under the capsule's rounded bottom may also miss the floor sensor, so the
   character is in the air (`inTheAirDiminisher`) while resting on the edge.
3. **Jumping up a too steep slope.** `applyFloorHit` (`Floor.ts:61`) sets
   `groundIsWalkable = !hit || …`: a floor ray that misses (2.6 m long, straight down from the
   centre) reads as walkable, so at a jump's apex the air control pushes uphill again. `tryJump`
   (`Jump.ts:29`) never checks `groundIsWalkable`, so a character sliding on a steep slope can jump
   off it again and again.
4. **The jump grows on a dynamic box.** `tryJump` adds an impulse (`Jump.ts:45`) to whatever vertical
   speed the body has, eg. from a box rebounding under it.

What already exists:

- The air control limit: `inTheAirDiminisher` (default 0.6) multiplies the acceleration while not
  grounded or falling (`Locomotion.ts:127`). At 0 the velocity can't change in the air, while the
  character can still turn.
- Turning to the last heading after the key is released: p610 D10, the `WORLD_FIXED` and
  `CAMERA_RELATIVE` player brains' `turnToLastMoveDirection` (with `releaseGraceMs`), default false.
- The physics API can move and rotate an attached collider through the worker
  (`setTranslationWrtParent`, `setRotationWrtParent`: `ColliderProxyAPI.ts`, `PhysicsSwitchColl.ts`),
  so a tilted crouch needs no new physics command. It has no shape resize (a capsule's half height).
- `RigidBodyAPI.massSync()` on every target. The floor sensor already reads the other body's user
  data (`isStairs`, `isMovingPlatform`).
- The checks: the scene runner's character path hash (`getCharacterPaths`,
  `debug/_dbg__TestBridgeInput.ts`, `MAIN_THREAD`) is one hash over every character, with the
  locomotion states listed per character. The gym's input script
  (`devTools/verify/inputs/thirdPersonGymScene.json`) drives its two players; `topDownTestScene`
  has no script (its character idles, its path still hashed).
- Test places: the gym (`thirdPersonGymScene`) has straight stairs at x 37-77, z 5, the
  `characterSlideAngles` ramps (gentle to too steep), the `obstacles` model at (-30, 30), six moving
  platforms and dynamic props (Suzanne). `topDownTestScene` has hills (about 5 % steeper than 45°),
  an 18° ramp and dynamic boxes, balls, cylinders and capsules. Neither has a low ceiling, a thin
  ledge, a trampoline or a gap for coyote time.

## Design decisions

### D1: Reproduce first, in a course scene

A new app scene, `src/app/scenes/characterCourse/` (its scene JSON, `characterCourse.ts`, a
`.hub.png`), a station per item, spaced so no two interact:

| Station          | What it holds                                                          |
| ---------------- | ---------------------------------------------------------------------- |
| `stairSide`      | a flight of steps and a 0.4 m ledge, approached across their side       |
| `thinLedge`      | a 0.15 m wide rail at 1 m                                               |
| `platformEdge`   | a moving platform (the toolkit's `createMovingPlatform`) to jump onto   |
| `jumpOver`       | a 0.8 m box in the path                                                 |
| `steepSlopes`    | a 50° and a 60° ramp (`maxWalkableAngle` is 45°)                        |
| `boxStack`       | dynamic boxes to jump on repeatedly                                     |
| `trampoline`     | a fixed pad with `userData: { jumpMultiplier: 1.41 }` (D7)              |
| `coyoteGap`      | a ledge and a gap a late jump only clears with grace time (D8)          |
| `airGap`         | a gap to steer across in the air (D4)                                   |
| `crouchTunnel`   | a 1.4 m ceiling over a 6 m tunnel (D10)                                 |
| `crouchCorner`   | a wall corner to turn in while crouched (D10)                           |

Each station has its own scripted character: an app brain kind `COURSE_SCRIPT` (in the scene's
folder, registered in `AppECSPlugins.ts` like the gym's `GYM_DUMMY`), replaying a step-indexed table
of intents (move, turn, jump, crouch) from its first think. So a station's run is deterministic,
and a fix changes only its station's path. A `WORLD_FIXED` player (WASD and the arrows, Space,
Shift, Ctrl) starts at the course's entrance for testing by hand.

The test bridge's character paths get a hash per character (`hashes: Record<id, string>` beside
`hash`; `TEST_BRIDGE_VERSION` 9, `TestBridgeCharacterPaths` in `debug/TestBridge.ts`), and the scene
runner names the characters whose path changed. The course gets its `scenes.config.ts` entry.

### D2: A behaviour-kept refactor before any fix

Phase 1 changes no behaviour: the gym's, `topDownTestScene`'s and the course's path hashes stay. Every
later phase changes them on purpose, and its baseline update says why.

### D3: A shared movement config on the controller contract

`CharacterMovementConfig` in `CharacterTypes.ts` (exported on `aekasha/character`), unprefixed like
`CharacterBodyData`:

- `jumpGraceTime`: ms after leaving the ground in which a jump still works (coyote time; default 0).
  The prompt's "graceTime", named for what it lets through.
- `airControl`: 0..1, how much of the ground acceleration the character has in the air (default 0.6,
  today's `inTheAirDiminisher`). 0 = it can't change its velocity after leaving the ground, only its
  facing; 1 = as on the ground.
- `crouchHeight` (moved here from the dynamic type, same meaning) and `crouchTransitionTime` (ms,
  the tilt's duration; default 250).

`DynamicCharacterConfig` becomes `CharacterBodyData & CharacterMovementConfig & { …the dynamic
controller's own }`. p421's kinematic controller takes the same keys, so a brain's `configDefaults`
or a game's tuning works on either.

### D4: `airControl` replaces `inTheAirDiminisher`

`inTheAirDiminisher` stays as a `@deprecated` alias until engine 7.0.0: a creation `config` naming it
writes `airControl` (with a one-time warning), and so do `applyDefaults` and the saved debug edits
(`_dbg__CharacterConfigOverrides.ts`' `fromSavedKey` maps the old key). At 0, the in-air move
changes nothing but the wall slide's push and the moving platform's carry.

### D5: Walls, ledges and the jump over

- The wall cast is aimed along the move the tick is about to write (`slideAlongWall`'s `vel`), not
  along the body's velocity before it (`refreshWallHit` reads `vels`): a character a wall has stopped
  has about no body velocity, so today the cast is skipped as "standing still", nothing slides and
  the character stays stuck against the face (Phase 0's finding 1).
- A landing (`pendingLanding`) applies only when the vertical speed is 0 or less: a rising jump is
  never cut.
- A floor sensor touch while rising in a jump (`internal.isJumping`, `vy > 0`) doesn't make the
  character grounded for the move's speed cap and acceleration.
- The wall cast covers the active capsule from a step clearance above its bottom to its top
  (`getCapsuleProbes`); a hit whose point is below the clearance above the capsule's bottom is a
  ledge to step or land on, not a wall to slide along.
- Friction by state only if the cast fix leaves a character stuck in Phase 2's checks: the body's
  colliders get friction 0 (`frictionCombineRule: 'MIN'`) while moving or in the air, and their grip
  back while idle and grounded on walkable ground (so the character still stands on a slope).
  `ColliderAPI.setFriction` exists; the switch happens only on a change. Phase 0 saw the contact's
  friction holding the along-wall speed only while the move kept pushing into the face, which the
  slide (with its push away) ends.

### D6: Slopes

- A floor ray that misses keeps the last ground's normal and walkability (`applyFloorHit`), so the
  air control never pushes uphill on a slope the character just left.
- No jump from unwalkable ground (stairs excepted: their ramp collider is walkable by `isStairs`).
- A wall cast hit is a wall when `|normal.y|` is under `max(wallNormalMaxY, cos(maxWalkableAngle))`,
  so a slope too steep to walk is a wall to slide along whatever the two settings are.
- `state.isMovingTowardsImpossibleSlope` gets written: grounded on unwalkable ground with a move that
  has an uphill part. (p990's item; the state window already shows it.)

### D7: A jump that can't grow, and trampolines

- The jump sets the vertical speed instead of adding to it:
  `vy = (jumpAmount / mass) × floorJumpMultiplier + the moving platform's vy`. The body's mass is read
  once after creation (`massSync`), so `jumpAmount` keeps its meaning and a jump from rest is today's.
  A dynamic body's speed under the character never counts; a moving platform's does
  (`internal.currentPlatformVelocity`).
- A trampoline is a body whose user data has `jumpMultiplier` (> 1 jumps higher). The floor sensor
  keeps the touching colliders' multipliers next to `touchingGroundColliders` and the jump takes
  the largest. A passive bounce (landing on it without jumping) stays the physics engine's
  restitution.

### D8: Grace time (coyote time)

One jump is allowed within `jumpGraceTime` of leaving walkable ground without jumping, counted in
steps from `internal.isFallingStartStep` (D6's walkability: no grace off a slope too steep to walk).
A new `internal.graceJumpUsed` makes it one jump. Default 0: no change.

### D9: `turnToLastMoveDirection` on by default

As asked: the default of the `WORLD_FIXED` and `CAMERA_RELATIVE` player brains becomes true. It
changes the gym's arrow-key player's recorded path (and any `WORLD_FIXED` character's with input);
the baseline update says so. An app turns it off with the brain's param.

### D10: A tilting crouch

Crouching leans the standing capsule forward, about its bottom sphere's centre, until its top is at
`crouchHeight`; standing up tilts it back. Both animate over `crouchTransitionTime`.

- `CharacterBodyPlan.getCrouchPose(dims, blend)` (optional; `HUMANOID_CAPSULE` has it) returns the
  collider's local translation and rotation at a blend of 0..1. The lean is along the facing (+X at
  yaw 0); the angle is `acos((crouchHeight − 2r) / (height − 2r))`, about 58° at the defaults (1.6 m,
  0.5 m, 1.32 m), clamped to 90°.
- The controller keeps `state.crouchBlend` (0..1, moved by `step / crouchTransitionTime` toward the
  intent's `crouch`) and poses `MAIN` and `WALL_SENSOR` each step it changes, with
  `setTranslationWrtParent` / `setRotationWrtParent`. The wall sensor posed with the capsule fixes
  the known limit (a crouched character couldn't pass under a low ceiling: the sensor kept the
  standing size, so `slideAlongWall` cancelled the move).
- `HUMANOID_CAPSULE` no longer needs `CROUCH`. A body plan without `getCrouchPose` keeps today's
  swap to its `CROUCH` collider (required only then).
- Standing up waits while the standing capsule doesn't fit: a shape cast of it at time of impact 0
  (sync on `MAIN_THREAD`, async and a step late in the worker targets, like the other casts);
  `state.isCrouchBlocked` says so. Today standing up under a ceiling wedges the character (Phase 0's
  finding 5).
- The wall cast and the floor ray take the posed capsule (the cast's shape a capsule rotated by the
  pose).
- The visual: the controller never touches it (any Object3D can be the visual). `getCrouchPose` is
  exported, and the app's `src/app/shared/characterVisual.ts` gets a pivot child under the capsule
  mesh's root that follows `crouchBlend`, blended between steps by the physics interpolation, so the
  mesh fits the collider. A skinned mesh's crouch is an animation (p422).
- The character gizmos (`_dbg__CharacterGizmos.ts`) draw the posed capsule; the state window gets
  `crouchBlend` and `isCrouchBlocked`.

## Phases

The branch is `p072_refactor-dynamic-character-code`, from `main`, into `main` (no epic). Each phase's
check: `yarn test`, `yarn verify:scenes --only thirdPersonGymScene,topDownTestScene,characterCourse`
(the path hashes, `MAIN_THREAD`) and `yarn verify:baselines`; Phases 2-5 also the `perf-auditor`
agent on the step path (nothing allocated per step).

### Phase 0: The baselines and the course — done

1. On `main`, record the scene baselines (`yarn verify:scenes --update`).
2. On the branch: the per-character path hashes (D1), the `COURSE_SCRIPT` brain kind, the
   `characterCourse` scene with its stations and scripted characters, the hand-test player and the
   `scenes.config.ts` entry. Record its baseline: it reproduces the bugs.
3. Reproduce each bug and write what was seen into this plan, a row per bug: the station, the state
   window's values (`isGrounded`, `isNearWall`, `groundIsWalkable`, `pendingLanding`, the velocity)
   and the gizmos' wall cast and floor ray at the moment it happens, and which of the Grounding's
   hypotheses it confirms or what the cause is instead. D5's friction switch goes in only if this
   says friction.

**Review:** `?isDebug=true&startScene=characterCourse`. Watch each station's character, then walk
each station with the player (WASD or the arrows, Space to jump, Shift to run, Ctrl held to crouch)
and check what the findings below say shows: the stuck character at `StairSide`, `LowLedge` and
`CrouchCorner`, the uneven jumps at `BoxStack`, the wedged stand-up in `CrouchTunnel`. Open a
character's state window and pin its gizmos (the Characters tab) to see the values the table records.

As built:

- The scene is `src/app/scenes/characterCourse/` (`characterCourse.ts`, `courseStations.ts`,
  `CourseScriptBrain.ts`, its JSONs); no `.hub.png` (only the Hub's example scenes have one). 13
  lanes 10 m apart along X, from x 0: `StairSide`, `LowLedge`, `ThinLedge`, `PlatformEdge`,
  `JumpOver`, `Steep50`, `Steep60`, `BoxStack`, `Trampoline`, `CoyoteGap`, `AirGap`,
  `CrouchTunnel`, `CrouchCorner`; each lane's character is `course<Lane>`. The table's `stairSide`
  became two lanes (the steps and the 0.4 m ledge) and `steepSlopes` two (50°, started on the slope;
  60°, from its foot). The player `coursePlayer` starts at x -10 (crouch is `HOLD`).
- `COURSE_SCRIPT` entries fire in order, each after its `afterMs` (counted in steps) and, with
  `atZ`, once the character's centre is at or North of that z, read from its controller's
  `state.position` as the previous step left it (never on the first think: the state is the
  default until the first tick). What an entry sets (move, turn, run, crouch) is held; `jump` lasts
  its step.
- The scene runner prints every scene's locomotion states per character (no longer only with an
  input script), and a changed path hash ends with the characters whose own hash changed, came or
  went (`getChangedCharacters`, `devTools/verify/sceneBaseline.ts`). The course: 600 steps, its
  worker-target hashes warnings only (as the gym's).
- Baselines (WebGPU, 2026-12-02, recorded on the branch): `characterCourse` path `d682823c`, the gym
  `b32821e1` and `topDownTestScene` `9c4d47e7` (the last two as on `main`: the per-character hashes
  leave the combined one alone).

Findings (traces of every course character per step, `MAIN_THREAD`, sampled by a page script that
imports `Character.ts` through the runner's dev server):

| # | Bug | Lane | What was seen | Cause |
| - | --- | ---- | ------------- | ----- |
| 1 | Wall glide stuck | `StairSide`, `LowLedge`, `CrouchCorner` | The jump lands short against the side face; pushing North-East (along it and into it) the character stands still, `isNearWall` on, its intended speed along the face (1.65 m/s) never reached; the wall cast's record stays unresolved (it never fires) | Not the Grounding's hypothesis 2: `refreshWallHit` aims the cast along the body's velocity before the move, about 0 against the face, so it skips the cast and `slideAlongWall` does nothing; the move keeps pushing into the face and the contact's friction eats the along-face part. Fix: D5's first item |
| 2 | Jump-over nudge | `JumpOver` | Not reproduced: three jump timings clear the 0.8 m box with the speed kept, no floor or wall sensor touch | Hypothesis 1 stays a code-read bug (a landing zeroes a rising `vy`); D5 fixes it anyway; the lane guards the clean jump. Ask the user for a spot that shows it |
| 3 | Steep-slope climb | `Steep50`, `Steep60` | Not reproduced: from the foot or started on the slope, the character slides down; the uphill speed is dropped in the air (the floor ray keeps hitting the slope there); but it does jump off unwalkable ground (`groundIsWalkable` false, a full jump) | Hypothesis 3's ray miss needs a slope it can jump clear of; the jump from unwalkable ground is real. D6 as planned. Ask the user for a spot that shows it |
| 4 | Jump growth | `BoxStack` | With the jump held, the take-off speed is the body's own plus the jump's: 3.72, 4.61, 4.69, 4.83 m/s as the boxes rebound, then 2.43 and 1.57 when it jumps before a landing settles (apexes 1.80 to 3.22); `Trampoline`, with no rebound, is 4.54 every time | Hypothesis 4 confirmed: the impulse adds to the body's vertical speed. D7 as planned |
| 5 | Stand-up under a ceiling | `CrouchTunnel` | The 1.4 m ceiling doesn't stop the crouched character (the known limit didn't show at that height); letting go of crouch inside swaps in the standing capsule under the roof: it's pushed 10 cm into the ground and stays stuck with its move on | No headroom check. D10's stand-up wait fixes it |

The other lanes as expected: `CoyoteGap` falls into its gap (no grace time), `AirGap` turns its whole
northward speed West in about 0.5 s and falls short (`airControl` 0.6's baseline), `ThinLedge`
lands on the rail and rolls over it, `PlatformEdge` lands on the edge and gets on.

### Phase 1: Readability, behaviour kept — done

- The comments in the engine's style (no numbered upper-case steps); the floor sensor handler split
  into its touch start and touch end; one typed reader of a floor body's user data (stairs, moving
  platform, later the jump multiplier), without the unread `stairsColliderIndex`.
- JSDoc that says what `accumulateVeloPerInterval`, `keepMovingAfterJumpThreshold` and the wall
  settings do; `PlayerBrains.ts`' `_rotateSpeed` → `rotateSpeed`.
- Check: every path hash unchanged (the gym's, `topDownTestScene`'s, the course's).

**Review:** read the diff of `controllers/dynamic/`; in the gym, walk, run, jump and crouch a
minute with both players: nothing should feel different.

As built:

- `Floor.ts`: the sensor's handler finds the other collider and its body's user data, then calls
  `onFloorTouchStart` or `onFloorTouchEnd`. `readFloorUserData(body)` and `FloorUserData`
  (`isStairs`, `isMovingPlatform`) are the one reader, `Platform.ts`' platform lookup included
  (Phase 3's `jumpMultiplier` goes into `FloorUserData`). `Platform.ts`' `MovingPlatformUserData`
  is what the toolkit writes (`velo`, `angVelo?`, `friction`; the unread `currentPos` / `prevPos`
  went). The gym no longer sets `stairsColliderIndex`.
- The numbered comments rewritten in `Floor.ts`, `Wall.ts` (`slideAlongWall`, same arithmetic
  order), `Platform.ts` and `Locomotion.ts`' `applyMove`. The config's JSDoc and the debugger's
  hints say what `accumulateVeloPerInterval`, `inTheAirDiminisher`,
  `keepMovingAfterJumpThreshold` and the wall settings do; `_rotateSpeed` → `rotateSpeed` in
  `PlayerBrains.ts` and `CharacterTypes.ts`' intent docs, `_wallNormalMaxY` in the gizmos.
- Kept for a later phase: a landing hard enough to tumble returns before it sets `isOnStairs`,
  `isOnMovingPlatform` and `lastIsGroundedState` (`onFloorTouchStart`'s JSDoc says so).
- Path hashes unchanged: the gym `b32821e1`, `topDownTestScene` `9c4d47e7`, the course
  `d682823c`.

### Phase 2: Walls, ledges and the jump over (D5) — done

**Review:** in the course: at `stairSide`, `thinLedge` and `platformEdge`, jump so the character
lands half on the edge and keep pushing along and into it: it slides along or climbs on, never hangs
in the air. At `jumpOver`, run and jump over the box: no nudge, no stop, the speed kept. In the gym:
the stairs' sides (x 37-77, z 5) and the `obstacles` (-30, 30) the same way. Look also that walking
into a plain wall still slides along it, and that landing still keeps the run going. Also (as
built): at `LowLedge` push along the 0.4 m ledge; at `Steep50`, `Steep60` and `SteepSide` jump into
the ramps from the side and straight on (slides down, never sticks or climbs); in the end corner
(`CrouchCorner`) push in and jump (full height every time); run and let go on flat ground and a
gentle slope (stops as quickly as before, stands on the slope); at `JumpOverLate` jump so the feet
brush the box's edge (the state stays `JUMP`, the speed is kept).

As built, a section at a time (each reviewed by hand in the course):

1. The wall cast aims along the move the tick is about to write (`slideAlongWall`'s `vel`).
   `courseStairSide` slides East along the steps' face instead of standing still; the gym dummy
   (`testDummyChar`) no longer hangs on a wall after jumping into it (step 562 on).
2. The cast covers the active capsule from 0.25 m above its bottom (`WALL_CAST_STEP_CLEARANCE`,
   `CharacterBodyPlans.ts`, the user's choice: above the course's and gym's 0.2 m steps, below the
   0.4 m ledge) to its top; a hit within 1 cm of its bottom is a ledge (`LEDGE_EDGE_TOLERANCE`,
   `Wall.ts`). `courseLowLedge` slides along its ledge; `coursePlatformEdge` no longer hangs about
   25 steps on the platform's edge before the contact pops it up, but drops in front (its jump is
   too low to get on).
3. Friction by state, D5's fallback, needed after all: the user still saw the character stuck in
   the end corner (its jumps rose 6-8 cm: the walls' friction ate them) and on the steep ramps
   jumped into from the side. `Friction.ts`' `updateFriction`, in the tick after falling: friction
   0 under `MIN` while moving or in the air, the body plan's friction and rule back while idle and
   grounded on walkable ground, tumbling or `PHYSICS_ONLY` (`internal.hasGrip`, switched on a
   change). `MIN` kept all the time cut the idle grip on the ground's friction 2 from 1.25 to 0.5
   (characters slid about 2 m further to a stop), so the rule switches too: a new
   `ColliderAPI.setFrictionCombineRule` (types, `COLL_SET_FRICTION_COMBINE_RULE` = 642, the worker
   proxy and switch, the Rapier proxy; `toRapierCombineRule` moved to `RapierState.ts`; a test in
   `EngineRapier.test.ts`). Runs now reach the configured speed (ground friction took about 2 %),
   so most course characters end 0.2-0.5 m further.
4. The wall cast runs on every step with a move, not only while the wall sensor touches: the
   sensor, lifted 5 cm off the floor, misses any face under about 70° the capsule's rounded bottom
   touches, and the floor sensor reaches only about 60°, so at the ramps nothing fired the cast and,
   without friction, the push into the face lifted the character up it. The slide takes only a
   wall this step's move reaches (the hit's distance within speed × step), so it still starts at
   contact. Steps rising faster than 2 m/s without a jump on `Steep50` / `Steep60` / `SteepSide`:
   8 / 0 / 0 before this phase, 0 / 0 / 0 after (part of Phase 0's finding 3); `Steep50`'s 50° ramp
   (normal y 0.64) already counts as a wall (D6's third item). The corner's jumps reach full
   height.
5. A landing never cuts a rising jump: `applyPendingLanding` skips it while `isRisingInJump` (in a
   jump that has left the ground, still rising). The plan said "only when the vertical speed is 0
   or less"; that also skipped ordinary landings whose contact had already bounced the body up
   (`courseThinLedge` +0.3 m/s, the gym dummy +1.78 m/s), so it's narrowed to rising jumps.
   Phase 0's finding 2 reproduced: of 15 trial jump-overs (box 0.8, 1.0, 1.2 m, five jump points) 8
   brushed the box's top edge rising at 0.45-3.74 m/s, and without the rule each jump was zeroed
   there (up to 0.43 m lower).
6. A floor touch while rising in a jump is the air for the move (speed cap, acceleration, the run
   and crouch multipliers, `moveYOffset`), and the jump phase ends only when the character stops
   rising (`updateJumpPhase` no longer ends it on a touch). `courseJumpOverLate` stays `JUMP`
   through the touch instead of flashing `RUN` in mid-air; its path is the same (at a full run the
   grounded cap and the air rule give the same speed).

- The course (app): `CrouchCorner`'s script walks into the real corner along the East wall and
  jumps there twice (it used to hit the East wall's South end), then crouches and turns as before;
  new lanes `SteepSide` (x 130: a 60° ramp jumped into from its foot at a slant) and `JumpOverLate`
  (x 140: `JumpOver`'s box jumped at z 0.6, brushing its edge while rising). A new lane's bodies
  shift the other lanes slightly (Rapier batches contacts across islands): under 5 cm, `Steep60`
  up to 1.9 m mid-run.
- Not changed: the wall sensor keeps the standing size while crouched (Phase 5), and the crouch
  tunnel's stand-up still wedges the character (now sliding free, no friction) until D10's wait.
- `perf-auditor` on the step path: clean (no allocation in the controller; the friction switch
  sends its four commands only on a change). The backend's per-cast shape (p614) now comes on
  every step with a move; its optional hysteresis idea (no resend on stop-and-go) is left until the
  state window shows chatter.
- `yarn verify:baselines`: `DynamicCharacter.js` +0.3 kB gzip; new exports `updateFriction`,
  `isRisingInJump`, `DynamicCharacterGrip`, `toRapierCombineRule`; docs 100 %. Recorded.
- Scene baselines (WebGPU, 2026-12-02, recorded at the phase's end): `characterCourse` path
  `6417a73b` (probe `a9cc29cc`), the gym path `cf3a4dd6` (probe `81b331da`: the characters push the
  props differently), `topDownTestScene` path `9c4d47e7` and probe `170fa4c7` unchanged.

### Phase 3: Slopes and the jump cap (D6, D7) — done

**Review:** in the gym's `characterSlideAngles` and `topDownTestScene`'s hills: hold uphill and jump
repeatedly on the slopes steeper than 45°: no climbing; the character slides down; the gentle ones
still walk and jump. In the state window, `isMovingTowardsImpossibleSlope` turns on while pushing
uphill on a steep one. At the course's `boxStack` (or `topDownTestScene`'s boxes): jump ten times
in a row on a box: each jump the same height. At `trampoline`: a jump from it goes about twice as
high (`jumpMultiplier: 1.41`). On a moving platform (the gym's elevator): a jump still carries the
platform's speed.

As built, a section at a time:

1. D6, slopes. A floor ray miss keeps the last ground's normal and walkability (`applyFloorHit`);
   no jump unless `groundIsWalkable` or `isOnStairs` (`tryJump`); a wall cast hit is a wall up to
   `max(wallNormalMaxY, cos(maxWalkableAngle))` of `|normal.y|` (`applyWallHit`, and the gizmos'
   green / red normal and the hint by the same rule); `isMovingTowardsImpossibleSlope` is written
   by the move (`updateImpossibleSlope`, `Locomotion.ts`: grounded, not rising in a jump, on
   unwalkable ground, the move's direction against the ground normal's horizontal part). Engine
   alone, no path moved in the course, the gym or `topDownTestScene` (traced from step 1): since
   Phase 2 `Steep50` hops along its slope and every scripted jump fell on an airborne step, and no
   floor ray misses in these scenes (every gap has ground within its 2.6 m). So `Steep50`'s script
   holds the jump (pressed every 0.1 s for 6 s, as `BoxStack`): before the fix 5 of its 6 jumps
   left the slope and took it to y 3.30 (spawn 2.40); after, none of its 5 does, it never rises
   above its spawn and jumps only from the flat ground at the ramp's foot. Only `Steep50`'s path
   moved. `isMovingTowardsImpossibleSlope` is on for 58 of `Steep50`'s steps, 9 of `Steep60`'s,
   2 of `SteepSide`'s. The ray-miss rule has its own lane, `SteepEdge` (section 2, below).
2. D7, the jump that can't grow, and trampolines. `tryJump` sets `vy = jumpAmount / mass ×
   largest floor jumpMultiplier + internal.currentPlatformVelocity.y` with one `setLinvel` (the
   horizontal parts from the tick's `vels`, which it updates). The mass is the context's `mass`,
   read once at creation after `attachBody`: `massSync()` on MAIN_THREAD (no await there, so no
   step runs before the controller is set), `await mass()` on the worker, whose proxy throws on
   `massSync`. `FloorUserData.jumpMultiplier`; `internal.touchingGroundJumpMultipliers` is pushed
   and spliced with `touchingGroundColliders` (the push before the tumble's return). The
   multiplier is the take-off speed's, as D7 says: the course's pad (2) reaches 5.14 m over its
   spawn against 1.28 (4×) and lands hard enough to tumble, so after the hand test the pad has
   1.41 (about √2, twice as high): 2.55 m over its spawn, no tumble. Its airtime (1.45 s) is
   longer than its script's 1.2 s, so every other press falls in the air: 3 of its 6 jumps go. New lane `SteepEdge` (last, x 150): a 50° ramp
   floating with its low end 2 m up, the character spawned just above it pushing uphill with the
   jump held (0.1 s for 3 s): it slides back off the low edge, where the floor sensor still
   touches the ramp while the ray, past the edge, misses the ground. With HEAD's miss (flat,
   walkable) it jumps there three times, up to y 4.34 (spawn 3.80); with D6's, never, only from
   the ground (tops 1.25 under the ramp, 2.07). Adding the lane widened the ground and added a
   body: the other lanes moved ≤ 0.04 m against section 1's traces, `Steep60` 1.90 m (its jumps
   into the slope amplify anything). Section 2 against section 1 with the lane:
   - `BoxStack`: apexes 3.03 to 3.13 every jump (before: 2.08 to 3.22 as the boxes rebounded).
   - `Trampoline`: as above.
   - `Steep50`, `Steep60`: their jumps from the foot while sliding (vy −0.14 to −0.82 before the
     take-off) now reach full height, so their paths part from the second jump (gaps 1.60, 1.45).
   - `CrouchCorner`, `LowLedge`, `PlatformEdge`, `StairSide`, `SteepSide`, `ThinLedge`, the gym's
     `testDummyChar`, `arrowKeysChar` and `topDownChar`: ≤ 0.01 m, from the
     jump set from a vy of about 0 instead of added to it.
   - Unchanged: `AirGap`, `CoyoteGap`, `CrouchTunnel`, `JumpOver`, `JumpOverLate`, `SteepEdge`,
     the players, `topDownTestScene`'s `topDownPlayer`.
   - The pad's 2 → 1.41 moved `CrouchCorner` 0.01 m from step 247, 40 m away: the same coupling
     across lanes as the added lane's (the physics engine's results for bodies that never meet
     depend on the others a little).
3. The phase's checks. `yarn verify:scenes --only thirdPersonGymScene,topDownTestScene,characterCourse`
   against Phase 2's baselines: every `mainThread` / `debugger` path hash failed as expected (the
   gym's three characters, every course lane, `SteepEdge` new; `topDownTestScene` passed), the
   other configurations passed, and the gym's `debugger` shot `drawer.deviceCapabilitiesControls`
   differed by 0.11 % (the Device capabilities tab, nothing of this phase's). Recorded with
   `--update`. `yarn verify:baselines`: the `DynamicCharacter` chunk 7.5 → 7.7 kB gzip, recorded
   (`bundle.json`); API and docs unchanged, no debug code. The perf audit of the step path: no
   allocation and nothing worth changing.

### Phase 4: The shared config, grace time, air control and the turn default (D3, D4, D8, D9) — done

**Review:** at the course's `coyoteGap`: with `jumpGraceTime` 0 a late jump fails; set 150 in the
state window and jump right after the edge: it works, and only once. At `airGap`: jump across with
`airControl` 0 (no steering after take-off, the facing still turns), 0.6 (today's) and 1. In the gym,
the arrow-key player: tap the arrow opposite to its heading briefly: it keeps turning until it faces
that way. Check that an old `inTheAirDiminisher` in a `config` still works (with its warning).

As built, a section at a time:

1. D3, D4. `CharacterMovementConfig` (`CharacterTypes.ts`, on the entry): `airControl` and
   `crouchHeight` (section 2 added `jumpGraceTime`). `crouchTransitionTime` waits for Phase 5,
   which reads it: an unread key would show in the state window doing nothing. `DynamicCharacterConfig`
   is `CharacterBodyData & CharacterMovementConfig & { …its own }`, the body keys documented once on
   `CharacterBodyData`. `airControl` (0.6) replaces `inTheAirDiminisher` in `applyMove`; the old key
   is `DynamicCharacterDeprecatedConfig` (on the entry), which `createDynamicCharacter`'s `config`
   takes: `toCurrentConfigKey` (`DynamicCharacterData.ts`) maps it in the creation `config` and in
   `applyDefaults`, warning once per page load, `airControl` winning when both are given. A
   creation `config` key given as `undefined` is now left out (`Object.assign` wrote it over the
   default). The debugger's saved `_inTheAirDiminisher` applies to `airControl` and is moved to
   `_airControl` (`RENAMED_CONFIG_KEYS`, `_dbg__CharacterConfigOverrides.ts`; a saved
   `_airControl` wins and the old entry goes). The hint is `airControl`, 0..1. Tests:
   `DynamicCharacterData.test.ts`, `_dbg__CharacterConfigOverrides.test.ts`. No path moved.
2. D8, grace time. `jumpGraceTime` (default 0) and `internal.graceJumpUsed`: `canGraceJump`
   (`Jump.ts`) lets one jump through in the air within `jumpGraceTime` of `isFallingStartStep`,
   not in a jump, `graceJumpUsed` clear; `tryJump` sets it on that jump. `updateFalling` clears it
   on the ground and sets it when the character leaves ground too steep to walk (the floor ray's
   hit from before it left, so no grace off a steep slope's edge whatever lies below; stairs
   excepted). A course station takes its own `config` (`CourseStation.config`); `CoyoteGap`'s is
   `jumpGraceTime: 150`. Tests: `Jump.test.ts`. Moved: `courseCoyoteGap` (it leaves the ledge at
   step 70; its jump at 78, 133 ms later, now goes: it lands on the far ledge at 136, where it
   used to fall into the gap) and `courseCrouchCorner` (≤ 8 mm from step 247: the cross-lane
   coupling Phase 3 saw at the same step, from `CoyoteGap`'s character landing elsewhere; its
   `jumpGraceTime` is 0).
3. D9. `turnToLastMoveDirection` is on unless `false` (`PlayerBrains.ts`, its test "is on by
   default" and "is off with false"). The gym's input script didn't show it: its arrow keys let go
   only at step 480, after a 60-step diagonal the character already faced, so no path moved, the
   facing included (traced with the default on and off). The script got a tap of ArrowLeft at steps
   515-518 (about 135° off the heading): with the default `arrowKeysChar` keeps turning after the
   release, from yaw -0.25 to the tap's -2.36 (about step 543); off, it stays at -0.25. Its
   position moves under 4 cm (it rides the descending platform while turning). Nothing else moved:
   the course's and `topDownTestScene`'s `WORLD_FIXED` players have no input in their runs. The
   `gameHud` example's `CAMERA_RELATIVE` player turns to its last heading too (no path hash);
   the character example's explicit `true`, the Hub's guide and walkthrough are Phase 6's.
4. The phase's checks. `yarn verify:scenes --only thirdPersonGymScene,topDownTestScene,characterCourse`:
   the course's `mainThread` path failed naming `courseCoyoteGap` and `courseCrouchCorner`, the
   gym's `mainThread` and `debugger` naming `arrowKeysChar`, `topDownTestScene` passed; the gym's
   `debugger` shot `drawer.deviceCapabilitiesControls` differed by 0.12 % (the Device capabilities
   tab, as in Phase 3). Recorded with `--update`: the course path `82ee9350`, the gym `45dc0c37`,
   `topDownTestScene` `9c4d47e7`. The perf audit of the changed step path: clean (`canGraceJump`
   runs only on a jump press in the air; `toCurrentConfigKey` only at creation and in
   `applyDefaults`). `yarn verify:baselines`: the `DynamicCharacter` chunk 7.7 → 7.9 kB gzip; new
   exports `CharacterMovementConfig`, `DynamicCharacterDeprecatedConfig` (both on
   `aekasha/character`) and `toCurrentConfigKey`; docs 100 %, no debug code. Recorded.

### Phase 5: The tilting crouch (D10) — done

Also: `crouchTransitionTime` (default 250, ms) goes into `CharacterMovementConfig` with its hint
(Phase 4 left it out until something reads it).

**Review:** at the course's `crouchTunnel`: crouch (Ctrl) and watch the capsule tilt forward over a
quarter second, walk through; release crouch inside: it stays crouched until clear of the ceiling,
then tilts back up. At `crouchCorner`: turn in place while crouched next to the wall: it gets pushed
back a little, never stuck in it. Pin the gizmos: the posed capsule and its wall cast match the mesh.
In the gym: crouch on a moving platform and on the stairs. Look for the mesh and the collider
agreeing in every frame, and for no jitter while standing still crouched.

Sections: 1. the tilt (config, pose, blend, the posed colliders, the visual); 2. the wall cast and
floor ray take the posed capsule; 3. the stand-up wait (`isCrouchBlocked`); 4. the gizmos' posed
capsule, the state window, the checks.

As built, a section at a time:

1. The tilt. `crouchTransitionTime` (250) in `CharacterMovementConfig`, its hint. The pose is a
   rotation about a pivot (`CharacterCrouchPose`: `pivot`, `rotation`, on `aekasha/character`), not
   one collider's translation and rotation as D10 said: the controller poses two colliders and the
   visual a pivot node with it (a part at rest at `t` goes to `pivot + rotation × (t − pivot)`).
   `CharacterBodyPlan.getCrouchPose(dims, blend, out)` writes into `out` (called per step);
   `HUMANOID_CAPSULE`'s pivots about the walk capsule's bottom sphere's center
   (`crouchPivotY`), leaning +X by `crouchTiltAngle` × blend (57.8° at the defaults), and has no
   `CROUCH` collider (required only from a plan without `getCrouchPose`, which keeps the swap).
   `state.crouchBlend` moves by `stepMs / crouchTransitionTime` toward the intent's `crouch` while
   controlled (`Crouch.ts`), posing `MAIN` and `WALL_SENSOR` (`setTranslationWrtParent` /
   `setRotationWrtParent`, from their params' rest translations) on each step it changes.
   `isCrouching` is now from the crouch's first step until the blend is back at 0 (so the crouch
   speed and the no-jump rule last through standing up). The probes still use the upright
   `crouching` dims (section 2). The app's visual (`characterVisual.ts`): a group entity root
   (`characterVisual-<key>`) → a pivot → an offset → the capsule mesh and beak; a system per visual
   (`APP_RENDER_SYNC`, `POSE_PRODUCERS`, removed with its entity) poses the pivot from the
   character's `getCrouchPose`, following `crouchBlend` at the crouch's own speed per frame (there's
   no public interpolation alpha to blend by, as D10 had it; it lags the collider by under a step,
   as the interpolated body does). Removing `CROUCH` moved no character that doesn't crouch.
   Moved (traced against Phase 4): `courseCrouchTunnel` (crouch walk 15 steps longer while
   standing up; ends 0.18 m short), `courseCrouchCorner` (leaning in the corner pushes it 0.5 m
   West, turning pushes it 0.48 m South; it stands up 15 steps later), the gym's `topDownChar`
   (crouches 280-330: stands up over 15 steps, ends 0.24 m off); coupling only: `courseCrouchCorner`
   from step 111, before it crouches (a contact velocity flip, under 1 cm; with the tunnel's crouch
   turned off it parts at the same step) and the gym's `arrowKeysChar` (≤ 9 mm from step 341,
   18 m from `topDownChar`).
2. The posed probes (the user's choice A of two: one cast, not the upright cylinder plus the
   posed one). While `crouchBlend` > 0 and the body plan has a crouch pose, the wall cast is
   `MAIN`'s capsule axis posed (`setPosedWallCast`, `Wall.ts`; needs `MAIN` a capsule at rest
   along Y, `c.mainCapsule`), trimmed from below so its lowest point stays
   `WALL_CAST_STEP_CLEARANCE` (now exported, `@internal`) above the standing capsule's bottom,
   as wide as the wall sensor, rotated by the body's rotation × the pose. At full lean only the
   top's end is left (0.08 m of axis at the defaults): the bottom sphere's back and sides are
   uncovered, so a crouched move backward or sideways into a wall has no slide (the contact,
   frictionless while moving, still lets it slip). `CharacterCastRecord` carries the cast's shape
   (`shape`: `RAY`, `CYLINDER`, `CAPSULE`; `halfHeight`, `radius`, `rotation`; `recordCastShape`,
   `Casts.ts`), the ledge rule reads the shape's lowest point from it (`getCastBottomY`: the
   upright cylinder's is the same number as before), and the gizmos draw the cast from it (their
   stance dims went). The floor ray keeps the standing length while leaning (the body's center
   and support don't move); a plan that swaps in `CROUCH` keeps the crouching length. No path
   moved (the course, the gym, `topDownTestScene`): no scripted crouch walks into a wall, and
   `topDownChar`'s crouch walk hits nothing. A throwaway run (`CrouchCorner` crouched, pushing
   East and South into its East wall, not kept): with the upright cast it stuck at once and stayed
   300 steps; with the posed one it slid South along the face at 1.49 m/s and round its end.

   After the review (the user's asks):
   - The physics wireframes (the Physics tab's per-entity helper) follow a collider posed after
     their build: `ColliderAPI.localPoseVersion` (both proxies count `setTranslationWrtParent` /
     `setRotationWrtParent`), and `_dbg__PhysicsDebugDraw.ts`' system reads the pose again
     (`refreshLocalPoseAsync`, async on every target) when it moved; one compare per wireframed
     collider per frame otherwise. On WORKER_THREAD the read is sent after the step that carried
     the change (the transport keeps order), so the worker answers with the new pose.
   - A deeper lean: `crouchHeight`'s default 1.32 → 1.2 (the lean 57.8° → 70.5° at the default
     height and radius; D10's "about 58°" was at 1.32). Only crouching characters moved:
     `courseCrouchCorner` pushed 6 cm further from its walls, `courseCrouchTunnel` ≤ 2 cm,
     `topDownChar` < 5 mm.
3. The stand-up wait (`Crouch.ts`' `isStandUpBlocked`). While the intent lets go of crouch and the
   body still crouches, a capsule cast of `MAIN` at rest (from `WALL_CAST_STEP_CLEARANCE` above its
   bottom, so the ground under the feet doesn't count, to its top; `STAND_UP_MARGIN` 2 cm narrower
   and lower, so a wall or ceiling only touched doesn't count), in the body's rotation, excluding
   the character and sensors. Blocked: `state.isCrouchBlocked` (the state window's late-value
   note, as the other async results) and the blend goes back toward crouched; it stands up once
   the check fits. Also for a body plan that swaps in `CROUCH` (the check needs only `MAIN`'s
   capsule). Sync on MAIN_THREAD; in the worker targets async, fired again once resolved, its
   latest result used (`c.standUp`). D10's "time of impact 0" cast is a 0.1 mm upward one
   (`STAND_UP_CAST_DISTANCE`): Rapier 0.21.0 returns no hit for a max time of impact of 0, even
   for a shape that starts overlapping (checked in Node: 1e-4 reports the roof at time of impact
   0). Moved: only `courseCrouchTunnel`: blocked from step 181 (crouch let go at z -6 under the
   roof) to z -9.42 (the roof ends at -9), then stands up over 15 steps; y stays 0.80 (it used to
   press 10 cm into the floor), and it ends 0.61 m short (crouch speed under the roof).

   After the review (the user's ask): unchecking the controller's `turnToMoveDirection` still
   turned the character to its move, a moment after the release: the player brain's
   `turnToLastMoveDirection` (on by default since D9) wrote the last heading to `faceYaw`
   whatever the controller's setting. The last heading only finishes the turn toward the move, so
   the brain now writes it only while its character's controller has `turnToMoveDirection` on
   (read at the release through `getCharacterById`, so the state window's edit counts; a
   controller without the key counts as on). `PlayerBrains.test.ts`: "follows the controller's
   turnToMoveDirection". No path moved (the gym's `arrowKeysChar` has it on; the other players
   have no input). Phase 6: the Hub's guide line on `turnToLastMoveDirection` says so.
   Then (the user's ask) a checkbox for it: `turnToLastMoveDirection` is a controller config key
   too (`DynamicCharacterConfig`, default false, its hint), set from the brain param by the
   directional brains' `configDefaults` (default true, beside `turnToMoveDirection`;
   `getDirectionalConfigDefaults`). The brain always keeps the last heading and, at the release,
   writes it only while the controller has both keys on (`readControllerFlag`; a controller
   without a key falls back to the param), so the state window's checkbox switches it live. Off,
   the character turns only while the move lasts. Tests: the checkbox over the param, the
   defaults. No path moved (the gym traced again).
4. The gizmos and the checks. A `body` gizmo (Body capsule, off by default): the solid capsule
   (`MAIN`, or `CROUCH` while a plan without `getCrouchPose` crouches) posed by `getCrouchPose`
   at the state's `crouchBlend`, at the visual's pose (as the floor sensor), red while
   `isCrouchBlocked`; its capsule read from the body plan once per controller (a ball is a
   capsule of half height 0, another shape isn't drawn). The wall cast's and the capsule's
   circles share `writeTube`. The state window needed nothing more: `crouchBlend` is a state
   number, `isCrouchBlocked` a late value (section 3). A new lane, `CrouchSlide`: a 6 m wall,
   walked into crouched at North-East with `turnToMoveDirection` on (the course's characters
   don't turn otherwise, so the lean would run along the wall): the leaning top meets the wall
   1 m short of it (step 77), the posed cast slides it East at 1.49 m/s, round the wall's end
   (step ~260), and it stands up when it stops. The lane moved every other lane's rounding as a
   new lane does (the ground widened): ≤ 2 cm, `courseSteep60` 1.45 m mid-run (its bounce), every
   end pose the same to the cm. `perf-auditor`: nothing allocated per step on the controller's
   path; below it, a crouch transition's four pose commands allocate in the backend
   (`new RAPIER.Vector3` per call; the worker's command object), p614's and p428's kind, and the
   Physics tab's wireframe pose refresh reads async on MAIN_THREAD too (debug only).
   `yarn verify:scenes` against the baselines of Phase 3 (+ Phase 4's work): the paths that
   Phase 5 moved (`courseCrouchTunnel`, `courseCrouchCorner`, `topDownChar`, `arrowKeysChar` by
   coupling), every course lane (the new lane), the gym's snapshot (its follow camera is on
   `topDownChar`, which ends 0.24 m off), the state window's shot (the Body capsule row) and
   `characterVisualCrouch` in the system order; `--update` recorded them. `yarn verify:baselines`:
   Phase 5's API (`CharacterCrouchPose` on `aekasha/character`; `WALL_CAST_STEP_CLEARANCE`,
   `copyRot`, `getCastBottomY`, `recordCastShape` internal) and chunks (`DynamicCharacter.js`
   +1.4 kB gzip, `characterVisual.js` +0.5 kB), docs at 100 %, no debug code in the builds;
   recorded.

   After the review (the user's ask): fully crouched, the wall sensor touched the floor (its
   5 cm lift turned sideways with the lean, so its bottom sphere sat at the ground), making
   `isNearWall` true on open ground and a crouched touch at over `tumblingWallSpeedThreshold` a
   tumble. The sensor now turns with `MAIN` and keeps its rest offset from it upright
   (`poseCollider`'s `anchor`, `Crouch.ts`): 3.3 cm clear at full lean. `CharacterCrouchPose`'s
   doc says so. No position moved (the course, the gym, `topDownTestScene`): only `isNearWall`
   while crouched (`courseCrouchSlide`, `courseCrouchTunnel`, `topDownChar`: no longer near a wall
   on open ground; `courseCrouchCorner` touches only its walls).

   Then (the user's ask: the body bowed over feet that stayed put, unlike a person crouching) the
   crouch moves the body back as it leans and forward as much standing up. `CharacterCrouchPose`
   gets `translation` (a part at rest at `t` is at `pivot + rotation × (t − pivot) +
   translation`), and `CharacterBodyData` `crouchBalance` (0..1, default 0.5, baked, its hint):
   `HUMANOID_CAPSULE` moves back (−X) by that share of how far the lean takes the walk capsule's
   middle forward (`walkHalfHeight × sin(angle)`), 0.14 m at full crouch at the defaults. A pose,
   not a body move (a velocity would be eaten unevenly by the idle grip's friction, a teleport
   ignores what's behind): the colliders, the wall cast, the gizmo and the app's visual all
   follow it; the body's origin, the floor sensor and the floor ray stay where it stands. Moved:
   only crouching against something: `courseCrouchCorner` pushed 0.15 m less from its corner,
   `courseCrouchSlide` meets its wall 2 steps later and slides 0.135 m closer to it, and
   `arrowKeysChar` by coupling (under 1 cm from step 467); `courseCrouchTunnel` and
   `topDownChar` crouch in the open: the same to the mm on every step, their path hashes changed
   by rounding (the posed colliders move the body's center of mass).

### Phase 6: The Hub and the docs — done

- `src/app/examples/character/exampleCharacter.ts`: a trampoline pad, a coyote ledge, crouching, and
  `airControl` and `jumpGraceTime` in its config; `hub/pages/examples/character/walkthrough.md` with
  them.
- `hub/pages/features/characters/guide.md`: the movement config (D3), the trampoline's user data, the
  crouch (`crouchTransitionTime`, `crouchBalance`, the stand-up wait and `isCrouchBlocked`) and
  `getCrouchPose` with `CharacterCrouchPose` (`pivot`, `rotation`, `translation`; a visual follows
  it as `src/app/shared/characterVisual.ts` does), the turn default (and `walkthrough.md`'s
  `turnToLastMoveDirection` line: the example's explicit `true` is now the default; drop it or
  show `false`; the controller's `turnToLastMoveDirection` key and checkbox: the brain writes the
  last heading only while the controller has it and `turnToMoveDirection` on, Phase 5 section 3).
- `src/_engine/features/character/CLAUDE.md`: Phase 5 rewrote the crouch lines (the known limit
  went); check the jump, the walkability rules and the course scene are current; `readme.md` if
  its Features change. `yarn hub:build`.

**Review:** the example scene on the Hub (`yarn dev`, `/hub/`): try each new piece there.

Sections: 1. the example scene and its walkthrough; 2. the characters guide; 3. the character
`CLAUDE.md` and `readme.md`; 4. `yarn hub:build`.

As built, a section at a time:

1. The example (`exampleCharacter.ts`, its scene JSON, `walkthrough.md`, `intro.md`). A red
   trampoline pad (`userData: { jumpMultiplier: 1.41 }`, `Block.userData` passed to the body)
   beside a 2 m block only its jump reaches; a 2 m ledge 2.5 m East of the ramp's 1.5 m platform
   (2 m, not 1.5: a plain jump from the gap's floor rode up a 1.5 m ledge's edge, Phase 2's
   ledge rule); a tunnel under a 1.4 m roof. `config: { jumpGraceTime: 150, airControl: 0.3 }`;
   the brain's explicit `turnToLastMoveDirection: true` dropped (the default). The visual is a
   group (`exampleCharacterVisual`, the body moves it) holding the capsule, which a new
   `#crouch-pose` region's `followCrouchPose` leans (`controller.probes`' body plan and dims,
   `getCrouchPose` at `state.crouchBlend`, `APP_RENDER_SYNC` / `POSE_PRODUCERS`, removed on the
   scene's exit). Not in the plan: the scene had no world bounds and the 2 m blocks make the
   1 m arena wall easy to jump over, so the scene JSON has a kill height (`min.y` -20) and the
   character a `worldBounds` respawn at the start. Checked by driving keys in the browser (test
   clock, a frame a step): the pad's jump lands on the block (centre 3.54 m at the top), a ground
   jump beside it doesn't; a jump pressed 0-8 steps after leaving the platform reaches the ledge,
   9-10 steps and one from the gap's floor don't; the tunnel's stand-up waits under the roof;
   out over the wall the character respawns. The Hub image saved again (committed with the
   section); the scene runner's `exampleCharacter` snapshot moves to Phase 7.
2. The guide (`hub/pages/features/characters/guide.md`): new sections Movement (D3's table, the
   `inTheAirDiminisher` alias), Jumps and trampolines (the set jump, the platform's vy, no jump
   off unwalkable ground, `jumpMultiplier` with a body sample, the `isStairs` and
   `isMovingPlatform` flags) and Crouching (the lean, `crouchBalance`, the baked keys, the
   stand-up wait and `isCrouchBlocked`, `crouchBlend`, `getCrouchPose` / `CharacterCrouchPose`
   with the example's `#crouch-pose` region, `characterVisual.ts` by `repo:` link, the `CROUCH`
   swap); the turn paragraph (the default, `false`, the controller's two checkboxes); the
   `body` bullet (no crouching collider), a `worldBounds` bullet, the body capsule gizmo,
   `characterCourse` among the scenes to try, the Key APIs.
3. The character `CLAUDE.md`: the context's fields (mass, body plan, `MAIN`'s capsule, the rest
   translations, the grip, the stand-up result), the example's `followCrouchPose` beside
   `characterVisual.ts`, the crouch transition's backend allocations in the perf line; the tick's
   order, the jump, slope, grace and air control lines checked against the code (current).
   `readme.md`: the Characters feature (ledges, the shared movement settings, coyote time, air
   control, the leaning crouch and its stand-up wait, the same-height jump, trampolines), the
   gizmos' body capsule, the example's new pieces, the character course among the other scenes.
4. `yarn hub:build`: passes, 130 pages; warnings only the ones already there (terrain JSDoc
   links, `fogShowcase`'s missing image, the search index over its budget).

### Phase 7: Versions, changelog, done — done

Engine minor (new keys, a deprecation, fixes, a changed default); app minor (the course scene, the
example); toolkit unchanged. The `CHANGELOG.md` entry names the path hash changes and why.
`yarn verify:scenes --only exampleCharacter`: its snapshot (Phase 6's blocks, pad and tunnel in
view) and the system order (`exampleCharacterCrouchPose`) are new, record them with `--update`
after a look at the diff.
`yarn checkVersions --against main`; `yarn verify:scenes --browser firefox` on the characters'
scenes before the PR. Mark the plan done (`docs/plans/CLAUDE.md`).

As built:

- Engine 6.34.0 → 6.35.0, app 1.42.0 → 1.43.0, toolkit 3.10.0 kept; the `CHANGELOG.md` entry
  (2026-12-03) names each path hash change and why. `yarn checkVersions --against main` passes.
- `yarn verify:scenes --only thirdPersonGymScene,topDownTestScene,characterCourse,exampleCharacter`
  (WebGPU, Windows Chrome 157, RDNA 3): the gym (`20deb1d7`), `topDownTestScene` (`9c4d47e7`) and
  the course (`dda56333`) passed against Phase 5's baselines. `exampleCharacter`'s baseline was from
  2026-11-24: its snapshot differed only by Phase 6's block, pad, ledge and tunnel; its system order
  by `exampleCharacterCrouchPose` and by `main`'s systems since (`fogSystem`, `textPausedSyncSystem`,
  `textSyncSystem`, `lightHelperSyncSystem` moved to `MAIN`); its path `48892fe7` unchanged (its
  player has no input). Recorded with `--update`.
- `yarn verify:baselines`: only `exampleCharacter.js` (1.6 → 2.1 kB gzip, Phase 6's pieces), which
  Phase 6 hadn't recorded; recorded alone (the `--update` run's 1-byte gzip noise in every other
  chunk left out).
- `yarn verify:scenes --browser firefox` (Firefox 155, WebGL2) on the four scenes: every hash equals
  Chromium's. The first run failed against the local Chromium `webgl` baseline, recorded in October
  at 120 steps; `exampleCharacter` and `topDownTestScene` were recorded again with `--webgl --update`
  (SwiftShader), after which 9 passed and the gym's 3 are NEW: SwiftShader can't run its 600 steps
  in the runner's 300 s, so its `webgl` entry stays at 120 steps, and Firefox's gym hashes
  (`62bd6e0d`, path `20deb1d7`) were checked by hand against the WebGPU baseline: equal.

## Risks

- The causes are read from the code, not seen yet: Phase 0 can move a fix elsewhere.
- Friction by state (D5, if needed) changes how every character feels on every surface; the gym and
  `topDownTestScene` get the hand test too.
- The tilted crouch reaches about 0.5 m forward of the feet: turning crouched next to a wall pushes
  the character back. In the worker targets the stand-up check is a step late (the casts are async
  there).
- Characters stay deterministic only on `MAIN_THREAD` (p428): the course checks that target only.
- Every phase after 1 changes path hashes on purpose; a change outside the station a phase works on
  is a regression until explained.
