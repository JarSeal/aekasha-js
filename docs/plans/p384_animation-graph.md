Status: in progress | Phases 1-2 implemented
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
- **G9. Conditions are strings** (open question 1): `'speed > 0.2 && !isCrouching'`, the same in
  code and in JSON, parsed and compiled once at the graph's compile into a postfix program over
  slot indices (a `Float64Array` stack, no closures), so p387's editor can show the parsed tree
  and write the string back. Operands: numbers, `true` / `false`, Facts, Vars, the built-ins
  (`timeInState`, `phase`: the AnimState's normalized phase, 0-1 a loop), and an enum Fact
  compared with a quoted name (`locomotionState == 'JUMP'`, resolved to its index at the
  compile; an unknown name is a compile error). Operators: `!`, unary `-`, `* /`, `+ -`,
  `< <= > >=`, `== !=`, `&&`, `||`, parentheses. No function calls yet.
- **G10. A graph owns its instance.** `setAnimationGraphAsync(entityId, graph, …)` drives the
  instance's pose from then on (its playbacks cleared); the clip player's calls on it warn and
  return false until `clearAnimationGraph(entityId)` hands it back (as built: the draft's
  `setAnimationGraphAsync(entityId, null)` would have made the clips option optional). A one-off clip
  over the graph is a layer's AnimState (p386's actions), not the player's. The graph's clips are
  `ClipPlayback`s made at the attach, so the binding, the sampling, the notifies and the clip
  events are the player's code. A simulated instance (a prop with kinematic bodies) refuses a
  graph (warned): the graph runs on the animation clock only.
- **G11. No nested machines** (open question 2): an AnimState holds a clip slot, a blend space or
  (Phase 3) a Phrase; what a nested machine would do is another layer. Revisited if p385's graph
  needs one.
- **G12. The app's Facts** (open question 3): `setAnimationFact` only, through Phase 4; a Fact
  read from a component field is a later addition to the JSON, if an app asks.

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

### Phase 2: Layers, masks and machines in code — done

Facts and Vars, a layer with its mask and blend mode, the machine with AnimStates holding a clip
slot or a 1D or 2D blend space, Transition tables with crossfades, any-state rows and priorities;
the fact sources (G2); the evaluation order (G3); unit tests on a generated rig (a mask's weights, an
additive layer, a row's priority, a blend space's weights).

Where it lives: `features/animation/graph/` (the feature's rule in `layoutRules.ts` covers a
subfolder). The definition's types and `defineAnimGraph` are on `aekasha/animation` and cost
nothing at runtime; the compile and the evaluator are a lazy chunk (`AnimGraphRuntime.ts`)
`setAnimationGraphAsync` loads, behind a second runtime seam (`setAnimGraphRuntime`, as
`setAnimationRuntime`), so a scene without a graph downloads none of it and the install's group
stays within its 2 KiB. Out of Phase 2: inertialization, `FROZEN`, sync groups by markers,
Phrases, clip sets as assets (Phase 3); the distance and rate gate (p388); the pose modifiers'
list (p385 adds it at G3's slot, between the layers' combine and the bone write).

1. **The definition and its compile** (no evaluation yet):
   - `graph/AnimGraphTypes.ts` (public types, each with its JSDoc): `AnimGraphDef` (`facts`,
     `vars?`, `masks?`, `layers`), `AnimFactDef` (`NUMBER` with a default, `BOOL`, `ENUM` with its
     names, `TRIGGER`), `AnimVarDef` (`NUMBER`, `BOOL`, `TIMER`: seconds since it was last set),
     `BoneMaskDef` (`[{ role | bone, weight, children?: boolean }]`, a later entry overriding an
     earlier one's subtree), `AnimLayerDef` (`name`, `mask?`, `blend: 'OVERRIDE' | 'ADDITIVE'`,
     `space: 'LOCAL' | 'MESH'`, `weight`: a number or a Fact's or Var's name, `reference?` for an
     additive one: `'REST'` or `{ slot, time }`, `entry` AnimState, `states`, `transitions`),
     `AnimStateDef` (`name`, `motion`: `{ slot }`, `{ blend1D: { fact, points: [{ slot, at }] } }`
     or `{ blend2D: { x, y, points: [{ slot, at: [x, y] }] } }`; `speed?` (a number or a Fact),
     `loop?`, `onEnter?: { [varName]: value }`), `AnimTransitionDef` (`from`: a state or `'*'`,
     `to`, `when` (G9), `duration`, `kind: 'CROSSFADE'` (Phase 3 adds the others), `priority?`
     (higher first, then the table's order), `minTimeInState?`, `exitPhase?`), and `BoneRole`
     (the provisional `*.rig.json`s' role names, `HIPS` … `RIGHT_TOES`, as a const list:
     `BONE_ROLES`) with `BoneRoleMap` (`Partial<Record<BoneRole, string>>`, a bone name per role).
   - `defineAnimGraph(def)`: returns the definition typed (`const` type parameters, so `from`,
     `to`, `entry` and `onEnter` name only declared states and Vars at compile time); nothing
     checked at runtime there.
   - `graph/AnimCondition.ts`: G9's tokenizer, a precedence-climbing parser to a small tree (kept
     for p387), and its compile to a postfix program (`Float64Array` constants, `Int32Array`
     ops and slots); `evaluateCondition(program, values, stack)` with no allocation. Errors name
     the column (`'speed >> 2' at 7: unexpected '>'`).
   - `graph/BoneMask.ts`: `compileBoneMask(def, rig, roles)` → a `Float32Array` weight per rig
     bone (children inherit unless a later entry names them), cached per rig and mask; an unknown
     bone, or a role the map lacks, warned once and left out.
   - `graph/BlendSpace.ts`: 1D weights (the two points around the value, clamped at the ends);
     2D by a Delaunay triangulation of the points made at the compile (Bowyer-Watson; a handful
     of points), the value's barycentric weights in its triangle, outside the hull the nearest
     point on its edge. Weights into a preallocated `Float32Array`.
   - `graph/AnimGraphCompile.ts`: `compileAnimGraph(def)` → `CompiledAnimGraph` (`@internal`):
     every name to an index (Facts and Vars in one value array, the built-ins after them), each
     layer's states, its rows per state with the any-state rows merged by priority, the
     conditions compiled, the blend spaces triangulated, each state's slot list; errors as one
     `Error` listing every problem with its path (`layers[1].transitions[3].when: …`), cached per
     definition object (a `WeakMap`).
   - Tests: the parser (precedence, `!`, enum names, every error kind and its column), the
     programs' values against a JS evaluation of the same expressions, the compile's errors (an
     unknown state, Var, Fact or slot; a duplicate name; a `'*'` row to a missing state), a
     mask's weights on a generated rig (children, overrides, a missing role), the 1D and 2D
     weights (on a point, on an edge, inside, outside the hull, the weights summing to 1).
2. **The layers' blend** (`PoseBlend.ts`, import-free, tested alone):
   - `resetPoseAccumulator(acc, rig, reference?)`: the channels a clip doesn't track fill from
     `reference` (an additive layer's reference pose) in place of the rest pose.
   - `blendLayerPose(base, layer, mask, weight, mode, rig, scratch)` into `base`: `OVERRIDE`
     `LOCAL` (per bone lerp / nlerp by `mask[b] × weight`), `OVERRIDE` `MESH` (rotations blended
     in the root's space, parents first: each bone's mesh rotation nlerped between the two poses'
     and taken back into the result's parent; translations and scales local), `ADDITIVE` `LOCAL`
     (the layer's delta from its reference: translation added, rotation `base × slerp(identity,
     ref⁻¹ × layer, w)`, scale multiplied) and `ADDITIVE` `MESH` (the delta's rotation in the
     root's space, for p386's aim offsets). Mesh rotations into a scratch `Float32Array` (4 a
     bone) grown with the rig, as the accumulator.
   - A reference pose `{ slot, time }` sampled once per clip and rig into a cached pose.
   - Tests on a generated rig (a chain hips → spine 1-3 → neck → head, two arms): a mask of 0, 1
     and 0.5; an override in `LOCAL` against `MESH` with the hips turned (the head's mesh rotation
     kept in `MESH` only); an additive layer equal to its reference changing nothing, and a
     known delta added at weight 1 and 0.5; a channel the additive clip doesn't track unchanged.
3. **The machine and the frame** (the lazy chunk, the seam, the public calls):
   - `AnimationData.graph` (`@internal`, null without one): the compiled graph, the value array
     (`Float64Array`: Facts, Vars, the built-ins), per layer its active AnimStates (a preallocated
     stack of 4: state, weight, fade rate, phase, time in state; a transition pushes the target
     at weight 0 and fades the others out by the same rate; past 4 the oldest is dropped, its
     weight given to the next), the `ClipPlayback`s of every state's slots (G10), the layer's
     pose, the clips' resolved `BoundClip`s.
   - `setAnimationGraphAsync(entityId, graph | null, { clips, roles?, character?, world? })` →
     `Promise<boolean>` (`graph/AnimGraphApi.ts`, on the entry): loads the runtime chunk, then
     re-checks the entity (the coding standards' async rule: a later call wins, an entity deleted
     meanwhile resolves false), compiles, binds `clips` (slot → `AnimationClipRef`; a missing
     slot or clip: false, warned), the masks to the rig through `roles`, starts every layer in
     its `entry` with its Vars' initial values, clears the player's playbacks. `null` detaches.
   - `setAnimationFact(entityId, name, value, world?)` → boolean (a number, a boolean, an enum
     name; a trigger by `true`), `getAnimState(entityId, layer, world?)` → the layer's current
     AnimState name or undefined. The player's calls refuse a graph's instance (G10).
   - The evaluation, per instance with a graph, in `evaluateAnimation`'s place for it (G3's order
     without the gate's distance part, inertialization and the modifiers): skipped while its root
     or an ancestor is hidden (`visible` false; shown again, every layer restarts at its `entry`
     and its rows run up to 4 times that frame with no fade, so it shows the current facts at
     once: p385 L7); the fact sources; each layer's Vars (`TIMER`s advance), its rows (the
     active state's merged with the any-state rows, by priority: the first true one fires, unless
     its `minTimeInState` or `exitPhase` holds it, an any-state row never to the state it's in),
     the fades and phases (a state's clips share its normalized phase, each clip's time `phase ×
     its duration`, the phase advancing at the weighted mean of the clips' rates: a blend space's
     feet stay together without markers), the clips sampled into the layer's accumulator at
     `state weight × point weight`, the layers combined in order (step 2; the first is the base,
     its mask and blend ignored), the bone write as today. Triggers clear after the instance's
     evaluation, read or not (a stale one firing later is worse than one missed; a row held by
     `minTimeInState` misses it).
   - Notifies and clip events from the graph's playbacks as the player's (a notify's
     `minWeight` against the clip's share: layer weight × state weight × point weight).
   - Tests (`AnimGraph.test.ts`, the player tests' generated character and clips, the runtime set
     as `AnimationPlayer.test.ts` does): a row's priority over an earlier lower one, an any-state
     row from any state and never to itself, `minTimeInState` and `exitPhase` holding a row, a
     crossfade's weights over its duration and a second transition mid-fade (the stack), a 1D
     blend space's weights from a Fact and its clips' shared phase, a Var's `onEnter` and a
     `TIMER` in a condition, a trigger cleared after one evaluation, an upper-body layer through a
     mask over the base, the hidden skip and the restart, the player refusing while attached and
     playing again after the detach, a graph on a simulated instance refused.
4. **The character fact source and the docs:**
   - `graph/CharacterFacts.ts`: with `{ character }` (a `CharacterObject`, by `import type`: the
     feature imports no character code, p380 D2) the evaluation reads its controller's `state`
     by shape and writes the Facts the graph declares under these names (each looked up once at
     the attach, -1 for one it doesn't declare): `speed` (m/s, `relVelocity`'s ground plane:
     relative to a moving platform), `speedRatio` (to `config.values.maxVelocity`), `moveAngle`
     (the velocity's direction against the facing `charRotation`, radians, positive left),
     `intentAngle` and `intentAmount` (`lastIntent`'s move, so a start reads before the body
     speeds up), `yawRate`, `isGrounded`, `isRunning`, `isCrouching`, `crouchBlend`, `groundSlope`
     (radians from `groundNormal`), `locomotionState` (an `ENUM` over `LocomotionState`'s names),
     `locomotionStateTime` (seconds since the shown change), and from the event ring the triggers
     `takeOff` and `land` with `landSpeed` (m/s, positive down). A Fact declared under one of
     these names with another type is a compile warning and left unfilled. A field a controller
     lacks reads 0 or false.
   - The step clock: an event is read once the shown step clock (`readPresentationStep`) reaches
     its `step + 1`, so a landing's trigger fires in the frame its body touches down; the source
     keeps the ring's `written` up to the last shown event (G1's reader, a hitch past 16 events
     taking the state as it is). `locomotionStateTime` needs the step's length: the presentation
     step seam writes the fixed timestep into its `out[1]` (physics' source sets it;
     `kernel/loop/PresentationClock.ts`), and without a step clock the source counts frames on
     the animation clock instead.
   - Tests: a fake controller state through a frame sequence (the angles' signs, the ratio, an
     event shown only once its step is, a hitch past 16 events, a field missing).
   - `features/animation/CLAUDE.md`: a `## The animation graph` section (the files, what loads
     when, G9-G10, the evaluation order, the stack, the phase, triggers, the character source),
     covered by the animation feature page's `aek:covers` (Phase 6 writes the page's section);
     `yarn sbp` (the install's group unchanged, the graph's chunk with the first
     `setAnimationGraphAsync`), `yarn hub:build`; this plan's As built.
   The bench's graph path and the mannequin are Phase 3's (p385's first graph).

As built (2026-12-10):

- **Section 1:** `graph/AnimGraphTypes.ts`, `AnimCondition.ts`, `BoneMask.ts`, `BlendSpace.ts`,
  `AnimGraphCompile.ts`, `AnimGraphApi.ts` (`defineAnimGraph` only so far), each with its test.
  Differences from the steps:
  - A blend space's parameter is `x` (`blend1D: { x, points }`), as `blend2D`'s `x` and `y`.
  - The base layer with a mask or `ADDITIVE` is a compile error, not ignored.
  - A `BoneMaskEntry` names `role` or `bone` (one, the compile checks), `children` default true.
  - `BONE_ROLES` has the 53 roles of the provisional rig JSONs plus MPFB's 8 twist roles (61);
    both on `aekasha/animation` with the definition's types.
  - The mask is `getBoneMaskWeights(mask, rig, roles, name)` (cached per rig, role map and mask).
  - A row without `when` holds (a row timed by `exitPhase` alone).
  - Values: a duplicate name keeps its first slot (so one problem, not a cascade); a speed or
    blend parameter reads a `NUMBER` Fact or Var or a `TIMER`, a layer weight a `BOOL` too.
  - `defineAnimGraph`'s types check a layer's `entry`, its rows' `from` / `to`, its `mask` and its
    states' `onEnter` (tested with `@ts-expect-error`); conditions are checked at the compile.
  - The 2D triangulation handles co-circular points (the 8-direction rings at two speeds, a 3×3
    grid; tested by putting the value back together from the weights), points on one line (the
    segments between neighbours) and one point.
  - The docs ratchet: the graph folder's 38 exports documented (`yarn verify:baselines --update`
    in Phase 7).
- **Section 2:** `PoseBlend.ts`' `resetPoseAccumulator(acc, rig, reference?)` as the step says;
  the combine is its own module, `graph/PoseLayers.ts` (with `PoseLayers.test.ts`; the reference
  fill's test is in `PoseBlend.test.ts`): `blendLayerPose(base, layer, reference, mask, mode,
  parents, scratch)`, the mode one of `LAYER_BLEND`'s four, the layer's weight through
  `scratch.input` (capped at 1) and the bones' weights, the four mesh-rotation arrays in a
  `LayerBlendScratch` grown with the rig. Differences:
  - `ADDITIVE` `MESH` applies each bone's mesh difference (`layerMesh × referenceMesh⁻¹`) to the
    base's own mesh rotation, not through the result's parent: a bone's mesh difference already
    holds its parents', so chaining it would turn a bent spine's head twice (tested).
  - A bone at 0 in a mesh-space layer keeps its local rotation and follows its parent's result.
  - The layers blend bones only: the morph target weights are the base layer's.
  - The reference pose `{ slot, time }`: sampled at the attach in Section 3 (the clip's binding
    is there), not here.
  - The tests' angles allow 0.1°: the poses are float32, and the rounding through `angleTo`'s
    `acos` near 1 is a few hundredths of a degree.
- **Section 3:** `graph/AnimGraphSeam.ts` (the instance's types, `ACTIVE_STATES`,
  `ANIM_VALUE_KIND` (moved from the compile, so the entry's `AnimGraphApi.ts` imports nothing of
  the lazy chunk), `setAnimGraphRuntime` / `getAnimGraphRuntime`), `graph/AnimGraphRuntime.ts`
  (the chunk: `attach`, `evaluate`), `AnimGraphApi.ts`' calls, `AnimationData.graph` (optional),
  the hook in `AnimationEvaluate.ts` (a graph's instance: posed every frame unless paused,
  `poseGraphInstance`; `getBoundClip`, `queueEvent`, `queueNotifies`, `notifySpan`,
  `EVENT_LOOP` / `EVENT_END` exported `@internal` for the chunk), the player's refusals
  (`getPlayerInstance`). Tests: `AnimGraphRuntime.test.ts` (16, every case of the step). Differences:
  - `clearAnimationGraph(entityId, world?)` hands an instance back (G10 amended); it drops a
    graph still loading for it too.
  - `setAnimationGraphAsync` always waits on the chunk's load promise (a microtask once loaded),
    so "a later call wins" holds whether the chunk had loaded or not.
  - `pauseAnimation` / `resumeAnimation` work on a graph's instance (its AnimStates, fades and
    clips stand still: the debug section's freeze, Phase 5); `getClipTime` answers undefined.
  - `exitPhase` compares the AnimState's phase, which counts on past 1 while it loops: a row's
    `exitPhase` holds once the first pass reached it, and on every loop after (a per-loop exit
    time can come with p385 if it needs one).
  - A transition back to an AnimState fading out puts it on top with its weight and phase; a row
    into the current AnimState restarts it (phase 0). The fade rate is `1 / duration`.
  - The settle (a new graph, or shown again) runs every layer's rows up to 4 times from its entry
    without fades.
  - A clip's notifies and events use its share: layer weight × AnimState weight × blend weight; a
    clip at 0 tells none (a blend space's other end).
- **Section 4:** `graph/CharacterFacts.ts` (`CHARACTER_FACTS`, `createCharacterFactSource`,
  `writeCharacterFacts`, run first in the runtime's `evaluate`, which now takes the world) with
  `CharacterFacts.test.ts` (8) and a runtime test (a character's speed moving a graph);
  `PresentationClock.ts`' step seam writes a step's length into `out[1]` when there's room
  (`PhysicsInterpolation.ts`' `readPhysicsShownStep`: its `timestepRatio`); the
  `features/animation/CLAUDE.md` section `## The animation graph`, covered by the Animation
  page's `aek:covers`; the root `CLAUDE.md`'s map line. Differences:
  - `moveAngle` and `intentAngle` read 0 when still (atan2 of zeros is ±0); a locomotion state
    the `ENUM` doesn't name reads -1.
  - A step source that writes no step length leaves 0, and the time in the state then counts
    frames, as without a clock.
  - A settle (a new graph, or shown again) takes the ring's events as read: a landing seen late
    would fire a stale trigger.
  - `locomotionState` itself is the last tick's, up to the interpolation's delay ahead of the
    shown bodies (only the events and `locomotionStateTime` follow the shown step clock).
  - `yarn sbp` (2026-12-10): the animation group's first download unchanged (0.9 kB of its 2
    KiB), all 64 budgets within; the bundle diff's only changes are Phase 1's (`DynamicCharacter`
    +0.2 kB, `DynamicCharacterData` +0.2 kB). No app scene calls `setAnimationGraphAsync` yet, so
    the build has no graph chunk: Phase 3's first graph in a scene shows its split and size.
    `yarn hub:build` passes.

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

1. ~~Whether a Transition table's conditions are a string expression or structured JSON.~~ Strings,
   G9.
2. ~~Whether a machine can nest.~~ Not for now, G11.
3. ~~Where the app's Facts come from in JSON.~~ `setAnimationFact` only through Phase 4, G12.
