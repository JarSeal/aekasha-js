Status: in progress | Phase 1 implemented
Category: Animation, Characters
Epic: p380_animation-epic.md
Blocks: p385_humanoid-locomotion-set.md, p386_upper-body-overlays.md, p387_animation-graph-editing.md, p383_animation-editor-view.md (its Phases 4-6)
Related: `src/_engine/features/character/CLAUDE.md` (the controller's `state`, the locomotion state, characters in JSON, the Character state window), p421_kinematic-character-controller.md (reports the same facts, its open question 4), `devTools/gather/CLAUDE.md` (adding gathered asset types), `src/_engine/debug/CLAUDE.md` (drawer tabs, windows), `src/_engine/ui/CLAUDE.md` (the property grid, graphs, tables)

# The Animation Graph

The layered graph that picks and blends a model's poses from what the game knows: Facts and Vars,
Body layers with Bone masks, state machines of AnimStates with Transition tables, blend spaces,
Phrases and Clip sets (the names and the reasons: p380's Research and D11). Its data as code first,
then as `*.rig.json`, `*.clipSet.json` and `*.animGraph.json`; the character's facts; and the
graph shown live in the Character state window.

## Goal

- The controller gives the graph what it needs (p380 D7).
- A graph runs per animated entity at the `ANIMATION` order (p380 D3) and allocates nothing per
  frame.
- Upper and lower body from different machines, through weighted masks with a mesh-space spine.
- Transitions that respond: inertialization, sync groups, any-state rows.
- Data assets gathered, validated and referenced from a character asset.
- The Animation section in an entity's window, and a read-only view of the graph.

## Grounding (2026-12-07)

- **The locomotion state** (`features/character/CharacterTypes.ts`, l.204-227): `IDLE`, `WALK`,
  `RUN`, `CROUCH`, `CROUCH_WALK`, `JUMP`, `FALL`, `SLIDE`, `TUMBLE`, `GET_UP`, derived in that order
  of checks by `deriveLocomotionState` (`controllers/dynamic/Locomotion.ts`, l.295-325) at the end
  of each tick. There's no strafe, backward, turn or landing state: those come from the velocity
  against the facing, the turn rate and the transitions (Facts below).
- **The controller's `state`** (`controllers/dynamic/DynamicCharacterData.ts`, l.28-84), mutated in
  place: `locomotionState`, `position`, `velocity`, `relVelocity` (to a moving platform),
  `angularVelocity` (its `y` is the turn rate), `charRotation` (the facing yaw), `hasMoveInput`,
  `isGrounded`, `isFalling`, `isRunning`, `isCrouching`, `crouchBlend`, `isCrouchBlocked`,
  `isNearWall`, `isOnStairs`, `isOnMovingPlatform`, `isSliding`, `isTumbling`, `isGettingUp`,
  `groundIsWalkable`, `groundNormal`. The jump's phases are in `internal` (`isJumping`,
  `jumpLeftGround`, `jumpStep`, `locomotionStateStartStep`). `config.values` has `maxVelocity`,
  `runningMultiplier`, `rotateSpeed`, `crouchTransitionTime` (for normalizing blend spaces).
- **The intent reads zero at render time:** `clearIntentSubStep` (`CharacterIntent.ts`) clears the
  moves, turn and jump every step (`DynamicCharacter.ts`, l.165); `faceYaw`, `run` and `crouch`
  stay. A one-step jump or a landing's speed is gone by `APP_RENDER_SYNC`.
- **`onLocomotionStateChange`** runs inside the sub-step (`Character.ts`, l.289-326); the graph reads
  at render time instead.
- **The Character state window** (`features/character/debug/_dbg__CharacterStateWindow.ts`, kind
  `characterDataTrackerWindow`): its folders are the closed `GROUPS` (`state`, `props`,
  `internal`, `_dbg__CharacterStateWindowState.ts` l.12-17) plus the gizmos; property grids
  refreshed by a scene looper. No way for another feature to add a section.
- **Characters in JSON** (`CharacterSchema.ts`, l.353-432): `controller`, `brain`, `visual` (a
  factory, a mesh asset or an import), `worldBounds`; no animation (p846 left it to this epic).
- **Adding gathered types** (the character asset's way, p846): the schema, `GATHERED_SUFFIXES` and
  `GATHERED_SCHEMAS` (`devTools/gather/gatheredJson.ts`), the pass-1 registry and id space
  (`context.ts`, `registries.ts`), the scene pass's closure (`sceneAssets.ts`), `.schemas/`
  (`jsonSchemas.ts`), the dev index, `readme.md`.

### Checked against the code (2026-12-10, after p381-p382's merge)

The draft predates p382's build. What holds, what changed, and what p382 built that the graph
stands on:

- **Still right:** the locomotion states and their derivation (`CharacterTypes.ts` l.217-227,
  `Locomotion.ts` l.295-325), the intent's clear (`DynamicCharacter.ts` l.165),
  `onLocomotionStateChange` (`Character.ts` l.289-326; its emit copies the listeners, an
  allocation per change only), the state window's closed `GROUPS` (now l.13-17), no animation in
  `CharacterSchema.ts` (the asset schema now at l.414, a scene's characters at l.522).
- **`angularVelocity.y` isn't the turn rate.** The body's rotations are locked while the
  controller moves it (`DynamicCharacter.ts` l.378; unlocked only while tumbling, `Tumble.ts`), and
  every turn is a `setRotation` (`turnCharacter`, `Locomotion.ts` l.42-46) from three places: the
  intent (`turnFromIntent`: a turn input, `faceYaw` or the move direction), a moving platform's
  spin (`Platform.ts` l.72) and a tumble's end (`charRotation` set from the body, `Tumble.ts`
  l.57). So `angularVelocity.y` reads about 0, and G1's `yawRate` comes from the tick's own turn.
- **The state has two fields the draft didn't list:** `isAwake` and
  `isMovingTowardsImpossibleSlope`. The time in the locomotion state is
  `internal.locomotionStateStartStep`, and `internal` is the dynamic controller's diagnostics,
  not a contract another controller (p421) fills.
- **No landing is recorded without a move.** The floor sensor's touch start (`Floor.ts`
  l.169-203, in the events' flush before the tick) records `pendingLanding` only with move input
  (it's the keep-moving rule), and a hard one returns earlier as `pendingTumble`. A landing's
  speed is gone by the tick: `state.velocity` still holds the last tick's (before the touch).
- **The take-off** is `tryJump`'s step (`Jump.ts` l.60-86): the vertical speed set then, the body
  off the ground a step or more later (`jumpLeftGround`).
- **The path hash** (`_dbg__TestBridgeInput.ts`' `recordPaths`) folds only the body's pose and
  `locomotionState`: new state fields can't move it, only a changed body call.
- **A frame can run up to `maxSubSteps` (60) steps** (`PhysicsState.ts`), so a fixed ring can
  overflow in a hitch: its reader has to see that.
- **The state window** shows a state value by its shape (`_dbg__CharacterStateRows.ts`'
  `getRowKind`): booleans, numbers, strings, x/y/z vectors, number arrays; anything else as JSON
  cut at 120 characters, so an event ring needs its own row.
- **The animation feature as built** (p382; `features/animation/CLAUDE.md`):
  - `AnimationData`: `pose` (10 floats a bone), `worldMatrices` (16 a bone; the bones'
    `matrixWorld`s are views of them, in the root's space), `morphWeights`, `pieces`, a simulated
    prop's `stepHistory` (8 slots), and the `@internal` `player` (`ClipPlayback`s, each a
    `Float64Array` `PLAYBACK` of time, speed, weight, fade, direction, duration; `paused`,
    `dirty`).
  - **No previous pose.** p382 E5 planned "the previous one (for p384's inertialization)"; it
    wasn't built (only a simulated prop's step history keeps poses). Phase 3 adds what
    inertialization needs.
  - **The blend is one weighted average** (`PoseBlend.ts`: one accumulator shared by every
    instance, `accumulateClip` per playback, `resolvePose` filling untracked channels with the
    rest): no mask, no additive, no layers. `blendPoses` (two poses by a weight, for the step
    history) is the only pose-to-pose blend. Phase 2's layers resolve each layer into a scratch
    pose and combine them by mask.
  - **The order:** `animationSystem` at `APP_RENDER_SYNC_ORDER.ANIMATION` (-0.4), before
    `POSE_CONSUMERS` (-0.5) and frustum culling (-1), so G3's "last frame's culling" holds;
    `animationStepSystem` at `APP_PHYSICS_STEP` -1 (after the app's 0, before the brains' -5).
  - **The clocks:** `readPresentationAdvance` (the animation clock) and `readPresentationStep`
    (the step clock the bodies are shown at, fractional; a snapshot stamped `n` is the world after
    `n` steps). A step-stamped fact (G1's events) is shown once that clock reaches its step + 1.
  - **The evaluator's seam:** `setAnimationRuntime` (`findClip`, `evaluate`, `evaluateStep`), set
    by the spawn's lazy chunk; the graph's evaluator is another lazy chunk behind it.
  - **Notifies come from code and are per clip** (`registerClipNotifies`, for every instance
    playing it). Clip sets as data (Phase 4) register them per clip too, so two sets can't give one
    clip different notifies: a clip's markers and notifies are the clip's (p380 D5's metadata).
  - **Root motion:** only `inPlace` (the top bones' x and z kept at rest).
  - **`setClipWeight` is fine for a per-frame driver** (p382 Phase 5: 18 calls a character cost
    1.4-2.1 µs and no boxed doubles; V8 inlines the call). The graph needn't avoid the player's
    API for cost; it still needs its own evaluation for masks and layers (Phase 2).

## Decisions

- **G1. The facts contract** (p380 D7), fields on the controller's `state`, typed once for every
  controller as `CharacterMotionFacts` (`CharacterTypes.ts`, on `aekasha/character`;
  `DynamicCharacterState` has them all, p421's controller fills the same; the graph's character
  fact source reads them from any controller's `state` that has them):
  - `lastIntent` (`CharacterLastIntent`): the last step's `{ moveX, moveZ, moveForward, turn,
    run, crouch }` as the tick read them, copied by `clearIntentSubStep(intent, last?)` before it
    clears (raw: the move not yet clamped to length 1, `moveForward` along the facing after that
    step's turn).
  - `events` (`CharacterStepEvents`): a ring of 16 preallocated `{ step, type, verticalSpeed,
    state }` items mutated in place, and `written`, the count ever pushed. A reader keeps the
    `written` it read up to and reads the items from `max(itsCount, written − 16)`;
    `getCharacterStepEvent(events, seq)` gives the item or null once it's overwritten (a hitch
    past 16 events: the reader takes the state as it is). Types: `TAKE_OFF` (a jump, at
    `tryJump`'s step, with the vertical speed it set), `LAND` (the floor sensor touching in `JUMP` or
    `FALL`, not while rising in a jump, with the vertical speed of the tick before the touch, so
    negative; with or without a move, a hard one that tumbles too; a step down shorter than
    `fallStateDelay` keeps the grounded state and isn't one) and
    `STATE_ENTERED` (with the state). `step` is the sub-step index: the snapshot stamped `step + 1`
    shows it.
  - `yawRate` (rad/s, positive left): the tick's own turn this step (`turnFromIntent`'s, not a
    platform's spin or a tumble's end: relative to the ground, as `relVelocity`) over the step,
    smoothed with a 0.1 s time constant counted in steps. (The draft's "smoothed
    `angularVelocity.y`" reads 0: the rotations are locked, Grounding.)
  - `locomotionStateStep`: the step `locomotionState` last changed in (the dynamic controller
    keeps `internal.locomotionStateStartStep` too, unchanged). The time in the state is a contract
    fact (G2), and `internal` isn't one.
  Written in the tick, no allocation (the ring's items made with the state; the types are string
  constants); nothing the body reads, so the path hashes don't change.
- **G2. Fact sources.** A graph's Facts are filled by a source per actor kind: the character's
  (`speed`, `speedRatio` to `maxVelocity`, `moveAngle` of the velocity against the facing,
  `intentAngle`, `yawRate`, `isGrounded`, `crouchBlend`, `groundSlope`, the locomotion state, its
  time, the events), the app's own (`setAnimationFact(entity, name, value)`: a weapon, a stance, a
  mood, the surface's wetness), and the editor's sandbox (p383). A Fact is typed (number, bool,
  enum, trigger) and declared in the graph.
- **G3. Evaluation per frame:** the update-rate and culling gate (skip off-screen beyond a distance,
  lower rates far; last frame's culling with the inflated bounds, since culling runs later); the
  fact source; each layer's machine (its transition rows in priority order, compiled to indices);
  the blend list sampled into pooled poses; the layers combined (override or additive, local or mesh
  space, by mask weight); inertialization; the pose modifiers (p380 D10); the bone write.
- **G4. Transitions:** a row is `{ from (an AnimState or any), condition, to, duration, kind:
  CROSSFADE | INERTIALIZE | FROZEN, sync?: groupName, priority, minTimeInState?, exitPhase? }`.
  Conditions are a small expression language over Facts, Vars and the clip's phase (`speed > 0.2 &&
  !isCrouching`), parsed once at load. Inertialization (Bollo, GDC 2016) records the pose's offset
  and its velocity at the switch and decays it, so the new state shows at once without evaluating
  the old.
- **G5. Sync groups:** clips in a group share a normalized phase by their markers (left foot down,
  right foot down), so a walk to run blend keeps the feet in step and a transition lands on the
  same foot.
- **G6. Phrases:** an AnimState can be a Phrase: a start (chosen by Facts: the first foot, the angle
  to the move), a loop, a stop (chosen by the planted foot), and variants drawn from `anim:<id>`
  (p380 D4).
- **G7. Data:** code first (`defineAnimGraph({ … })`, typed), then the JSON with the same types and a
  Zod schema next to the feature (`AnimationSchema.ts`). The three types are gathered; the closure is
  character → graph → clip sets → imports and rigs; a scene names characters, and a prop names its
  graph and clip set in its import's spawn options.
- **G8. Debug views:** the section registry (p380 D9, `registerEntityWindowSection` on
  `aekasha/debug`); the Animation section: per layer its AnimState and time in it, the transition in
  progress (from, to, progress, kind), the clips with weight and phase (a stacked bar), the Facts and
  Vars, the sync groups' phase, the last notifies, the update rate; buttons to freeze, slow down
  (0.1-1×), step, force an AnimState, and open the editor (p383 V4). A read-only live graph view:
  the Transition table as a table (the kit's), the current row highlighted when it fires.

## Phases

### Phase 1: The facts contract (G1) — done

The fields in `DynamicCharacterData.ts`, written by the tick, the clear in `CharacterIntent.ts`
copying into `lastIntent` first; tests; the gym's, top-down and course path hashes unchanged
(`yarn verify:scenes`); the Character state window shows them (its `state` folder already does).
p421's open question 4 points here.

Before the first change, `yarn verify:scenes --only thirdPersonGymScene,topDownTestScene,characterCourse`
on the branch as it is (main's code) records whether the baselines are current, so the run after
section 2 compares against main's paths.

1. **The contract and the ring** (no behaviour yet):
   - `CharacterTypes.ts`: `CharacterLastIntent`, `CharacterStepEventType` (`'NONE' | 'TAKE_OFF' |
     'LAND' | 'STATE_ENTERED'`; an unused slot is `NONE`), `CharacterStepEvent`,
     `CharacterStepEvents`, `CharacterMotionFacts` (`lastIntent`, `events`, `yawRate`,
     `locomotionState`, `locomotionStateStep`), each with its JSDoc (the units, the sign, what
     the step means against the shown step clock).
   - `CharacterStepEvents.ts` (new, the feature's, shared by controllers):
     `createCharacterStepEvents()` (16 items), `pushCharacterStepEvent(events, type, step,
     verticalSpeed, state)` (`@internal`: controllers), `getCharacterStepEvent(events, seq)`
     (public: a reader, the graph or an app's landing dust).
   - `DynamicCharacterState` extends `CharacterMotionFacts`; `DEFAULT_STATE` and
     `createDynamicCharacterData` give each character its own `lastIntent` and ring.
   - On `aekasha/character`: the five types and `getCharacterStepEvent`.
   - Tests: `CharacterStepEvents.test.ts` (push, wrap, an overwritten item, `NONE` slots),
     `DynamicCharacterData.test.ts` (two characters share no nested object).
2. **The tick writes them** (behaviour-neutral for the body):
   - `clearIntentSubStep(intent, last?)` copies the six fields into `last` first; the tick passes
     `state.lastIntent`.
   - `yawRate`: the tick keeps `charRotation` before `turnFromIntent` and folds the difference
     over `dt` in after it (`Locomotion.ts`' `updateYawRate`, the factor `1 − exp(−dt / 0.1)`), 0
     while the intent doesn't turn it (tumbling, `PHYSICS_ONLY`).
   - `TAKE_OFF` in `tryJump` (its vertical speed); `STATE_ENTERED` and `locomotionStateStep` in
     `updateLocomotionState`.
   - `LAND`: the floor sensor's touch start records `internal.pendingLand` and
     `pendingLandSpeed` (`state.velocity.y`) when it wasn't grounded before, ahead of its tumble
     and keep-moving branches; the tick pushes it right after `applyPendingLanding` unless
     `isRisingInJump` (an edge brushed on the way up).
     **As built:** `internal.pendingLandEvent` and `pendingLandSpeed`, pushed by `Floor.ts`'
     `pushPendingLandEvent` only when the last tick left `JUMP` or `FALL`. The first gate,
     `isFallingStartStep >= 0`, failed the real-Rapier run: Rapier reports a sensor's touch after
     the first step, so a character made on the ground "landed" at step 1 at 0 m/s, its first
     tick having already counted it off the ground. The state is the rule the locomotion states
     already follow (a short gap keeps the grounded state).
   - Tests: the parts as `Jump.test.ts` tests them (a context stub): the intent's copy and clear,
     `TAKE_OFF`'s speed, `LAND` with and without a move and not while rising, `STATE_ENTERED`'s
     order and step, `yawRate` converging to a held turn's rate and back to 0, and no platform
     turn in it. One real-Rapier run (`MAIN_THREAD`, as `CharacterSceneSpawn.test.ts` sets
     physics up): a jump on flat ground gives `TAKE_OFF`, `STATE_ENTERED JUMP`, …, `LAND` (its
     speed below 0), `STATE_ENTERED IDLE`, the steps rising.
   - `yarn verify:scenes --only thirdPersonGymScene,topDownTestScene,characterCourse`: the path
     hashes unchanged.
     **As built:** the tests are `controllers/dynamic/MotionFacts.test.ts` (the parts: the copy,
     `TAKE_OFF`, `LAND` from `FALL` and `JUMP` and none from a grounded state or while rising,
     `STATE_ENTERED`, `yawRate`'s rise, sign and decay to exactly 0) and
     `MotionFactsRapier.test.ts` (the controller's `tick` on a `MAIN_THREAD` world, stepped as its
     driver does: no `LAND` for a character made on the floor; a jump's `TAKE_OFF`, `JUMP`, `FALL`,
     `LAND`, `IDLE` in order; a held turn's `lastIntent` after the clear and `yawRate` at
     `rotateSpeed` while `angularVelocity.y` stays 0). The platform's turn being left out of
     `yawRate` is by construction (the tick measures around `turnFromIntent` only), not tested.
     The scene run (2026-12-10, WebGPU, Windows Chrome): 13 passed, the path hashes main's
     (course `dda56333`, gym `20deb1d7`, top-down `9c4d47e7`).
3. **The state window and the docs:**
   - `_dbg__CharacterStateRows.ts`: `lastIntent` as one line (`move 0.00, −1.00 · fwd 0.00 ·
     turn 0.00 · run · crouch`), `events` as its newest three (`LAND −6.21 m/s · 12 steps (200
     ms) ago`), flashing when `written` changes, `yawRate` in rad/s and °/s,
     `locomotionStateStep` as a step stamp; its test.
   - `features/character/CLAUDE.md`: the tick's order (the intent's copy, the events), a "Motion
     facts" bullet (the contract, the ring and how to read it, `yawRate`'s source).
   - p421's open question 4: the contract is `CharacterMotionFacts`; its controller fills it.
   - This plan: Phase 1 done, its As built.
   The Hub's characters page gets the facts with the graph's section in Phase 6.

As built (2026-12-10):

- **Section 1:** as the steps say. `pushCharacterStepEvent(events, type, step, verticalSpeed,
  state)` (the type first); `DEFAULT_STATE` leaves `events` out (each character makes its own
  ring). The docs ratchet's counts grew (character 103 → 111 exports, the dynamic controller's
  57 → 59, all documented): `yarn verify:baselines --update` records them in Phase 7.
- **Section 2:** see its steps' As built notes (the `LAND` rule, the tests, the scene run).
- **Section 3:** the state window's rows (`_dbg__CharacterStateRows.ts`): `yawRate` as
  `RAD_PER_S` (`3.142 rad/s (180.0°/s)`), `locomotionStateStep` (and `internal`'s
  `locomotionStateStartStep`, which had no format) as step stamps, and `TEXT_FORMATS`:
  `lastIntent` one line that never flashes (a stick moves it every frame) and `events` the newest
  three with their ages (`(4) LAND -6.21 m/s, 2 steps (33 ms) ago; …`), flashing when `written`
  changes. **Found:** the freeze copied a group's values one level down, so a frozen window's
  ring items were the live ones; `_dbg__CharacterStateWindowState.ts`' copy now goes all the way
  down (`copyShownValue`; arrays and objects, once per freeze click). Tested in
  `_dbg__CharacterStateWindow.test.ts` (the lines, the ring's flash, the freeze's copy).
  `features/character/CLAUDE.md`: the tick's order, the Motion facts bullet, the window's rows
  and the freeze's copy. p421's open question 4 names the contract and what it leaves to that
  plan (how a kinematic controller measures a landing's speed).

### Phase 2: Layers, masks and machines in code

Facts and Vars, a layer with its mask and blend mode, the machine with AnimStates holding a clip
slot or a 1D or 2D blend space, Transition tables with crossfades, any-state rows and priorities;
the fact sources (G2); the evaluation order (G3); unit tests on a generated rig (a mask's weights, an
additive layer, a row's priority, a blend space's weights).

### Phase 3: Responsiveness

Inertialization (G4), sync groups (G5), Phrases (G6), Clip sets swapping slots at runtime
(`setAnimationClipSet(entity, slot, setId)`). Checked on the mannequin with p385's first graph
(idle, walk, run) in code.

### Phase 4: The data assets

The three schemas, the gather (types, registries, closure, `.schemas/`, the dev index), a
character asset's `animation` key (`CharacterSchema.ts`) and its spawn (`CharacterSceneSpawn.ts`
gives the visual's import its graph); `readme.md`'s asset types. The code graphs of Phase 3 move to
JSON, the code path stays.

### Phase 5: The debug section and the graph view (G8)

The entity window section registry, the Character state window moved onto it (its three folders as
sections), the Animation section; a prop's window gets it too; the read-only Transition table view.

### Phase 6: Hub

The feature page's graph section (the concepts, the names, a graph's JSON with its walkthrough);
the Characters page's link and its motion facts (Phase 1's contract: the fields, reading the
event ring); `features/animation/CLAUDE.md`'s sections.

### Phase 7: Versions

Engine minor; mark done.

## Open questions

1. Whether a Transition table's conditions are a string expression (short to write, parsed once) or
   structured JSON (easier for p387's editor to show); maybe both, the editor writing the string.
2. Whether a machine can nest (a "locomotion" AnimState holding its own machine), or layers and
   Phrases cover it.
3. Where the app's Facts come from in JSON (a fact naming a component field?) or only through
   `setAnimationFact`.
