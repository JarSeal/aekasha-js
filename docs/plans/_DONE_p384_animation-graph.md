Status: implemented (Phases 1-7)
Category: Animation, Characters
Epic: p380_animation-epic.md
Blocks: _DONE_p379_engine-events.md, _DONE_p385_humanoid-locomotion-set.md, _DONE_p386_upper-body-overlays.md, _DONE_p387_animation-graph-editing.md, _DONE_p383_animation-editor-view.md (its Phases 4-6)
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
- **G13. Inertialization per layer** (Phase 3; amends G3's order): each layer's resolved pose is
  inertialized before the combine, not the combined pose after it. A transition belongs to a
  layer: on the combined pose, an upper-body row's offset would take in the legs' last frame of
  motion too and drag them for its duration. The base layer's inertialized pose is the combined
  pose's start, so a graph of one layer is G3's order exactly. Bollo's quintic per bone and
  channel (translation, rotation as an axis and angle, scale): the offset from the layer's last
  output to the new target and its velocity from the two outputs before, the velocity clamped so
  the offset never grows, the decay's time shortened when the velocity would reach 0 first. The
  switch itself is instant (the target alone in the stack), `duration` the decay's time; a new
  request mid-decay starts from the output as shown (the old offset in it). Morph weights switch
  at once (no humanoid has any; the base layer's only).
- **G14. `FROZEN`** (G4): the layer's last output kept as a pose and faded out over `duration`
  over the new AnimState, alone in the stack (the old AnimStates aren't sampled any more: the
  cheapest switch). Both kinds read the layer's last two outputs: every layer keeps them (a copy
  a frame; gated by its rows' kinds if the bench shows the cost).
- **G15. Sync groups on the AnimState** (amends G4's row field): a graph's `syncGroups` name their
  markers in cycle order (`feet: { markers: ['footL', 'footR'] }`); an AnimState's `sync` names
  its group. Its phase then counts the group's cycles from its first marker, each clip's time
  mapped through its own markers (piecewise linear, wrapped over its whole cycles), and it
  advances at the blend-weighted mean of the clips' rates in their current segment. A row between
  two AnimStates of one group lands the target at the source's group position (the same foot);
  while several of a group are active they share the heaviest one's position (the leader's). Per
  layer: a group doesn't reach across layers. A clip without the group's markers in whole cycles
  plays linearly on the phase (warned at the attach). A built-in `syncMarker`: the last marker of
  the current AnimState's group passed, compared with a quoted marker name (`syncMarker ==
  'footL'`), -1 for none.
- **G16. Markers and variants are the clip set's; a clip's metadata is the clip's** (p380 D5):
  a Clip set fills slots with clips, each with its sync markers and notifies, or with variants
  (weighted clips, one drawn when the AnimState starts, from the stream `anim:<id>`: the
  character's id, else the attach's `id`, else the import's id; p380 D4). A clip's markers and
  notifies are registered per clip at their set's first use (the notifies through
  `registerClipNotifies`); a second set giving one clip others is warned and the first kept. An
  instance has its clip sets by name in priority order (the attach's `clipSets`, then those
  `setAnimationClipSet` adds, over the plain `clips`); `setAnimationClipSet(entityId, name, set |
  null, { blend?, world? })` swaps one and re-resolves the slots (the AnimStates' phases kept, so
  the new clips go on where the old were), inertializing the layers it changed over `blend`
  seconds. The plan's draft `setAnimationClipSet(entity, slot, setId)` took an id: ids are Phase 4's.
- **G17. A Phrase compiles into AnimStates** (G6): `motion: { phrase: { start?, loop, stop?,
  stopWhen, then } }` becomes the layer's sub-AnimStates (`walk:start:0`, `walk:loop`,
  `walk:stop:1`; `:` is reserved in names) and generated rows, so the stack, the fades,
  inertialization and sync serve it unchanged. A row into the Phrase goes to a **choice**
  resolved when it fires: the first start whose `when` holds, else the loop; `stopWhen` in the
  start or the loop goes to the stop whose `after` is the `syncMarker` (the planted foot) and
  whose `when` holds, else the first stop; a stop's end goes to `then`; `stopWhen` no longer
  holding in a stop enters the Phrase again (a start chosen anew). Rows from the Phrase leave
  from any part; `getAnimState` answers the Phrase's name, the debug views show its part.
- **G18. The data assets by id** (Phase 4; amends G7's last clause): `*.animGraph.json`,
  `*.clipSet.json` and `*.rig.json` are gathered like the other types, without `__saveData` (an
  input map's way: a graph isn't tuned per scene; p387's editor writes the file). A scene's data
  holds the ones it uses, resolved by id (`animGraphs`, `clipSets`: the scene's own lists, for its
  code and its props, plus its characters'; `rigs`: one per listed import that has one, when a
  graph of the scene names a mask role: the data is in the first download), and
  `setAnimationGraphAsync` and `setAnimationClipSet` take an id where they take a definition,
  resolved in the current scene's data in every build (an id it lacks: false, warned, naming the
  list to add it to). The development data's sections (every file, with its `__sourcePath`) serve
  the debugger and p387, not the lookups, so an id doesn't work in development only. A rig is its
  import's (`importedAsset`, one rig per import): an instance whose options give no `roles` takes
  its import's rig's from the scene's data. A prop's graph is its code's
  (`setAnimationGraphAsync(animationEntityId, 'chestGraph', { clipSets: { base: 'chest' } })`):
  no `spawnImportedAsset` option, which would put animation's names into the kernel's spawn for
  one line saved. p380 D5's other clip metadata isn't a clip set's: loop and speed are the
  AnimState's, root motion modes aren't built (p385), tags have no reader yet. A clip set's
  `importId` names the import its bare clip names are in (`{ importId: 'ualHumanoid', clips: {
  idle: 'Idle_Loop' } }`; without it, the instance's own), in code too.
- **G19. A JSON character's graph** (Phase 4): the character asset's `animation: { graph,
  clipSets? }` (ids; a save entry's replaces it whole) needs an imported asset visual (its group
  is the animated instance; any other visual is a gather error). The character feature imports no
  animation code and the animation feature no character code (p380 D2), so the attach is
  animation's own scene hook: its `assetsLoaded` (after character's, by the install order, so the
  visuals exist; awaited, so the graph's chunk loads inside the load) attaches each such
  character's instance, found by the character's id (its group's app id), with `anim:<id>` its
  stream. The character's body is made later (its create starts in `objectsCreated` and resolves
  in the settle), so that attach binds the character source to the instance's root entity: the
  source looks for its `CHARACTER` component at each evaluation until it's there (one lookup a
  frame, the Facts at their defaults meanwhile), an internal attach option the public
  `setAnimationGraphAsync` doesn't have. Its code is a lazy chunk the hook loads for a scene
  whose characters have `animation` (the install's group stays within its 2 KiB).
- **G20. Entity window sections** (Phase 5; p380 D9): `registerEntityWindowSection({ id, title,
  order?, appliesTo(world, entityId), build(ctx) })` on `aekasha/debug` (the registry in the thin
  `debug/EntityWindowSections.ts`, kept there as the create forms are; a no-op in a production
  build), `build` returning `{ items, update?, needsRebuild?, onFreezeChange?, dispose? }`: its
  property grid items (shown in a folder titled by the section), `update` (called before each of
  the window's refreshes while it isn't frozen: the section reads the live data into what its
  rows show, so a freeze is the section not updating), `needsRebuild` (checked at each update: a
  key came or went, a graph was attached), `onFreezeChange` (a section whose rows read live
  objects copies them, as the character's groups do) and `dispose`. A host window
  (`debug/_dbg__EntityWindowSections.ts`' `createEntityWindowSections`) shows every section whose
  `appliesTo` holds for its entity, in `order`, re-checking `appliesTo` at each update (a change
  rebuilds), each folder's open state in the window's own settings. Two hosts: the Character state
  window (its entity the character's, `CharacterObject.entityId`, which is its animated instance's
  root for an imported visual) and the animated instance window (G22). A host also takes a
  window's own sections (first, always shown, never registered): the character's three folders
  are the Character state window's own (`state`, `props`, `internal`, their saved open states
  unchanged), since only that window shows them and their rows reach into its instance (the
  flash, the notes, the config actions); the Gizmos folder stays the window's own folder (the
  window owns the gizmo set).
- **G21. The Animation section's controls are the instance's** (Phase 5; G8's buttons): Paused
  (`pauseAnimation` / `resumeAnimation`), Speed 0.1-1× (`AnimationData.player.timeScale`, an
  `@internal` field `evaluateAnimation` scales the frame's delta by for that instance, the player's
  path and the graph's), Step (paused: one frame of 1/60 s × the speed, `player.stepSeconds`,
  consumed by the next evaluation), and per layer Force (an AnimState, a Phrase's part too,
  entered alone at once as a settle enters its entry: its `onEnter`, a variant drawn) with Hold
  (the layer's rows don't run until it's released), through the graph runtime's seam
  (`AnimGraphRuntime.forceState`), so the debug code imports none of the runtime's chunk. They
  outlive the window (a slowed or held instance shows it in the Animation tab's row: "×0.25",
  "held"); the section's Reset puts them back. "Open in the animation editor" is p383's (V4): it
  adds the button to this section through the registry. G8's "update rate" is a row saying
  whether the graph ran this frame or was skipped hidden: the rate gate is p388's.
- **G22. A prop's window is the animated instance window** (Phase 5): a window per animated
  instance (`features/animation/debug/_dbg__AnimationInstanceWindow.ts`, kind
  `animationInstanceWindow`, keyed by its entity id and closed on a scene change, as the LOD
  window: entity ids don't outlive a scene), a small header (freeze, the update interval), the
  registry's sections (the Animation section) and the entity's info rows. The Animation tab's row
  click and the profiler's heaviest objects open it through the profiler's entity window openers
  (`registerEntityWindowOpener`, priority 5: a character's instance opens the character's own
  window instead, its opener's priority 10: the edit window, whose "Open character state window"
  shows the Animation section; the animation feature imports no character code, p380 D2).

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

### Phase 3: Responsiveness — done

Inertialization and `FROZEN` (G4, G13, G14), clip sets with markers, notifies and variants
swapped at runtime (G16), sync groups by markers (G5, G15), Phrases (G6, G17). Checked on the
mannequin with p385's first graph (idle, walk, run) in code, and measured on the bench.

Everything is additive: the definition's types widen (`kind`, `motion`, `syncGroups`, `sync`),
`setAnimationGraphAsync`'s `clips` becomes optional beside `clipSets`, and the new code is in the
runtime's lazy chunk (the entry gains `defineClipSet` and `setAnimationClipSet`, small). Out of
Phase 3: playback rate from the root speed, stride and orientation warping, distance-matched stops
(p385 L1-L2); clip sets as JSON and ids (Phase 4); sync across layers.

1. **Inertialization and `FROZEN`** (G13, G14):
   - `graph/Inertialization.ts` (import-free, tested alone): `startInertialization(state, previous,
     beforePrevious, target, rig, mask?)` writes per bone and channel the direction, `x0`, `v0`,
     `a0` and `t1` (Bollo's quintic; a bone at mask weight 0 gets none), its time through an
     input array (doubles off the call boundaries, as `PoseBlend.ts`); `applyInertialization(state,
     pose)` adds the decayed offsets in place and returns whether any remain. A rotation's offset
     is `previous × target⁻¹` as an axis and angle, its velocity `beforePrevious × target⁻¹`'s
     twist about that axis; translation and scale as vectors along their offset.
   - `AnimTransitionDef.kind`: `'CROSSFADE' | 'INERTIALIZE' | 'FROZEN'`; the compile keeps it.
   - `AnimLayerInstance`: its last two outputs (`previous`, `beforePrevious`, swapped by pointer,
     the newer copied after the layer's inertialization, before the combine) and the frame's `dt`
     before; its inertialization state (made at the attach); `frozen` (a pose) and its weight and
     rate. `enterState` by kind: `CROSSFADE` as now; `INERTIALIZE` the target alone at weight 1,
     then the request (`needsInertialization`, run after the sample, when the target pose exists);
     `FROZEN` the target alone, `previous` copied into `frozen` at weight 1. The settle clears
     both.
   - The frame per layer: sample; the request started, or the running decay applied; `frozen`
     blended over (`blendPoses`, its weight falling at `1 / duration`); the output copied into
     the history; then the combine as now.
   - Tests: the module (an offset decaying to 0 by `t1`, no overshoot with a velocity away from
     the target, `t1` shortened, a rotation's axis kept, a masked bone untouched, a second
     request mid-decay continuous); the runtime (`AnimGraphRuntime.test.ts`: an `INERTIALIZE` row
     posing the source's pose on its first frame and the target's after `duration`, only the
     target sampled meanwhile, the upper layer's inertialization leaving the base's bones alone,
     `FROZEN` holding the last pose and fading, a crossfade mid-inertialization).
2. **Clip sets and variants** (G16):
   - Types (`AnimGraphTypes.ts`, on the entry): `ClipMarker` (`{ name, time }`), `ClipDef`
     (an `AnimationClipRef`, or `{ clip, markers?, notifies? }`), `ClipSlotDef` (a `ClipDef`, or
     `{ variants: [{ clip: ClipDef, weight? }] }`), `ClipSetDef` (`{ clips: { [slot]:
     ClipSlotDef } }`); `defineClipSet(def)` (typed, nothing checked) in `AnimGraphApi.ts`.
   - `setAnimationGraphAsync`'s options: `clips` optional, `clipSets` (by name, in priority
     order, over `clips`), `id` (the random stream's name when there's no character). A slot no
     set or `clips` fills is the attach's refusal, as now.
   - `graph/ClipSets.ts` (the chunk): the slots resolved through the sets; a playback per
     distinct clip and loop, cached per instance (a swap back allocates nothing); the per-clip
     registry of markers (graph-only, in the chunk) and the notifies through
     `registerClipNotifies`, at a set's first use, a different second one warned and the first
     kept.
   - Variants: a slot's variants each a playback; `startState` draws one per variant slot (the
     stream's name built at the attach, the stream itself looked up at the draw: a scene load
     replaces it), the AnimState's playback for that slot pointed at it.
   - `setAnimationClipSet(entityId, name, set | null, { blend?, world? })` → boolean (on the entry,
     through the seam to the chunk): false (warned) without a graph, for a clip not found, or a
     removal leaving a slot empty; the slots re-resolved, each changed AnimState slot's playback
     replaced in place (its phase kept), and with `blend` each layer whose active AnimStates
     changed inertialized (Section 1's request).
   - Tests: resolution order (a later set over an earlier, over `clips`; `null` back to the one
     under), the swap keeping the phase and allocating nothing the second time, the blend's
     request, a refused removal, a variant drawn per entry from the named stream (the same
     sequence after `resetRandomStreams`), a set's notifies told and a conflicting second set's
     warned.
3. **Sync groups** (G5, G15):
   - Types: `AnimGraphDef.syncGroups` (`{ [name]: { markers: string[] } }`),
     `AnimStateDef.sync`; the compile checks the group names, marker names unique in a group, a
     synced AnimState looping (a `ONCE` one is in a group for its markers only: a Phrase's start
     and stop), and adds `syncMarker` to the built-ins (its quoted names the graph's marker names,
     resolved at the compile like an enum's).
   - `graph/SyncMarkers.ts` (import-free, tested alone): per clip and group a `SyncMap` made at the
     attach (the markers of the group in time order checked to repeat its sequence a whole number
     of times; a time ↔ position map over the clip's cycles), `getSyncPosition(map, time)`,
     `getSyncTime(map, position)` (the first time at that position; a `ONCE` clip's from the
     start), the segment's rate.
   - The runtime: a synced AnimState's phase is its group position; each clip's time through its
     map; the rate the blend-weighted mean of the clips' segment rates × speed; per layer the
     group's leader (the active AnimState of the group with the most weight) advanced, the others
     of its group set to its position; a transition into the group lands at the leader's position
     (a `ONCE` target at its first time there); `syncMarker` per layer from the leader's clip
     with the most blend weight.
   - `devTools/animation/findSyncMarkers.ts` (`npx tsx`, its header the usage): reads a GLB with
     gltf-transform, poses the rig's feet per frame (its own small forward kinematics over the
     file's nodes and channels: no engine import, the devTools rule) and prints, per clip, the
     frames each foot plants (its lowest, slowest frames in the root's space) as `ClipMarker`s
     named `footL` / `footR`, by the roles of a `*.rig.json`; its test on a generated two-bone
     clip. Run on `ualHumanoid` and its gap clips for the check's clips (the walk, jog and sprint
     loops, the walk start and stops), the times reviewed in the showcase.
   - Tests: the maps (one and two cycles, markers off the clip's start, a clip with a marker
     missing refused), the walk-to-run blend's feet (both clips at the same position at every
     weight), a transition landing on the same foot, the leader changing mid-crossfade without a
     jump, `syncMarker` in a condition.
4. **Phrases** (G6, G17):
   - Types: `AnimMotionDef` gains `{ phrase: AnimPhraseDef }`: `start?` (`[{ slot, when?,
     duration?, kind?, exitPhase? }]`), `loop` (a slot or a blend space), `stop?` (`[{ slot,
     after?, when?, duration?, kind? }]`), `stopWhen`, `then` (an AnimState of the layer; the
     typed check as `to`), `sync?` (the group its parts share); the parts' defaults 0.2 s
     `INERTIALIZE`.
   - The compile (`AnimGraphCompile.ts`): a Phrase's parts as sub-AnimStates (`CompiledAnimState`
     gains `owner`, the Phrase's index for `getAnimState`, and `part`), its generated rows after
     the user's of the same priority, a user row `from` the Phrase copied to every part, a row
     `to` it (and the stop's restart) targeting a **choice** (`CompiledAnimChoice`: candidates of
     an AnimState, a condition and a marker, the first that holds; a row's `to` is an AnimState
     or a choice), `:` in a user's AnimState name an error, an any-state row never into the
     Phrase it's in.
   - The runtime: `runRows` resolves a choice when its row fires (the conditions on the
     instance's stack, the marker against the layer's `syncMarker`); a row whose choice has no
     candidate holding doesn't fire.
   - Tests: the compile (the parts and rows, a user row copied, the errors); the runtime (a
     start chosen by a Fact, none holding straight into the loop, the start into the loop at its
     `exitPhase` on the same foot, a stop by the planted foot, a tap stopping from the start, a
     stop interrupted into a new start, `then` at the stop's end, `getAnimState` the Phrase's
     name throughout).
5. **The check, the bench and the docs:**
   - The showcase's graph row (`animationShowcase`, row `graph`, its camera preset, the scene
     runner's variant): `aekashaMannequin` copies on p385's first graph in code
     (`animationShowcaseGraph.ts`: idle with its variants (`Idle_Loop`, `Idle_LookAround_Loop`),
     a walk Phrase (`Walk_Start_Fwd`, `Walk_Fwd_Loop`, `Walk_Stop_L` / `_R` by the planted foot),
     and a synced 1D blend over speed of `Walk_Fwd_Loop`, `Jog_Fwd_Loop`, `Sprint_Loop` at their
     root speeds), every copy driven by the same scripted `speed` through `setAnimationFact` on
     the animation clock (idle → walk → run → sprint → walk → stop), side by side: `CROSSFADE`,
     `INERTIALIZE`, `FROZEN`, unsynced, and a clip set swap (a tired set: `Idle_Tired_Loop`,
     `Walk_Carry_Loop`) every few seconds with a blend; each copy's label its AnimState and kind.
     `yarn verify:scenes --only animationShowcase` (the new variant recorded, the others
     unchanged).
   - The bench's `graph` path (`animationBench`, `?animBenchPath=graph`, `--paths graph`): each
     workload as a graph (`full`: the 2D blend space, a transition cycling, an upper-body layer;
     `blend`; `single`), driven by Facts in place of `setClipWeight`; its figures against
     `engine` (the time a character, the allocations: none a frame) into
     `features/animation/CLAUDE.md`'s Measured.
   - `features/animation/CLAUDE.md`'s `## The animation graph`: inertialization and `FROZEN`, clip
     sets and variants, sync groups, Phrases, the files; `yarn sbp` (the install's group
     unchanged, the graph chunk's size now that a scene uses it), `yarn hub:build`; this plan's
     As built.

As built:

- **Section 1:** `graph/Inertialization.ts` (with its test, 7) and the switches in
  `AnimGraphRuntime.ts` (4 runtime tests; the compile's kind check in its test). Differences:
  - The module's calls take the times through `state.input` (`INERTIA_INPUT`: `DURATION`,
    `PREVIOUS_DT`, `DT`, `ELAPSED`, `END`), and the curves keep only `x0`, `v0`, `a0`, `t1` and the
    direction per channel (7 floats, `Float32Array`): the quintic's other coefficients are made at
    each evaluation (a few multiplies) rather than stored, 5.5 KB a layer for 65 bones.
  - `applyInertialization` advances the time before it evaluates, so the switch's own frame shows
    the old pose carried on by its velocity (the curve at one frame's time), not held for a frame;
    the same for `FROZEN`'s weight. Its end check has a 1 ns slack (frames' deltas summed in
    floats fall short).
  - The history (`previous`, `beforePrevious`, `LAYER_VALUE.HISTORY` 0-2 and `PREVIOUS_DT`) isn't
    recorded on a frame with no advance (paused): a velocity over 0 s has no meaning. A switch on
    a layer with no history yet switches at once; one with a single output has no velocity.
  - `frozen` is made only for a layer that has a `FROZEN` row; the history and the curves for
    every layer (Section 2's clip set blend inertializes any).
  - `AnimTransitionKind` is its own exported type on the entry; the compiled row's `kind` is
    `ANIM_TRANSITION_KIND`'s number.
- **Section 2:** `graph/ClipSets.ts` (with `ClipSets.test.ts`, 9), the types (`ClipMarker`,
  `ClipDef`, `ClipVariantDef`, `ClipSlotDef`, `ClipSetDef`), `defineClipSet`,
  `setAnimationClipSet` and `SetAnimationClipSetOptions` on the entry, the attach rebuilt on the
  resolution, the seam's `setClipSet`. Differences:
  - The generated character of the runtime tests moved into `graph/AnimGraphTestRig.ts` (tests
    only, as `AnimationStepTestProp.ts`), so the clip set tests (and Sections 3-4's) have files
    of their own: `AnimGraphRuntime.test.ts` was near 800 lines.
  - The cache key is the place and the clip (`<layer>/<state>/<position>` + import + name), not
    "per distinct clip and loop": two AnimStates playing one clip at once (a crossfade into
    itself, a Phrase's parts) each need their own playback's time and weight. The swap back
    reuses the playbacks; its arrays of variants are made again (a call, not a frame).
  - A set's metadata is registered once per set object and import (a set naming its clips by
    bare name reads them in the instance's own import).
  - A variant is drawn when its AnimState starts afresh, not when it comes back from fading out
    (its pose would jump mid-fade), and for a position a swap changed.
  - A swap that fails changes nothing (the sets, the slots and the playbacks are replaced only
    once every clip is found); taking off a name with no set is a refusal.
  - `setAnimationClipSet` is synchronous: an instance with a graph has the chunk loaded.
- **Section 3:** `AnimSyncGroupDef` and `syncGroups`, `AnimStateDef.sync` (checked by
  `defineAnimGraph`'s types too), the compile's groups and `syncMarker` (`CompiledSyncGroup`,
  `markerNames`), `graph/SyncMarkers.ts` (the maps, 5 tests), `graph/SyncGroups.ts` (the runtime's
  part, `SyncGroups.test.ts` 5), `ClipPlayback.syncMap`, and `devTools/animation/findSyncMarkers.ts`
  (5 tests). Differences:
  - The runtime's part is its own module (`SyncGroups.ts`), with the unsynced phase rate moved
    there too: `AnimGraphRuntime.ts` stays under 800 lines.
  - A synced `ONCE` AnimState keeps its clip's 0-1 phase (`exitPhase` and its end mean what they
    did); only a looping one's phase is the group position. A lone `ONCE` one plays by its time.
  - The group's rate is the members' rates blended by their AnimState weights (each member's the
    blend-weighted mean of its clips' map slopes), so a walk-to-run crossfade's cadence changes
    smoothly rather than jumping when the lead changes. A follower goes to the nearest position of
    the same point of the cycle (so it never jumps a cycle).
  - Landing happens only for a target new on the stack (not one fading back in, which the group's
    advance places, nor the current one restarting at phase 0); from an AnimState of no group, a
    synced loop starts at phase 0, its first marker of the group's first name.
  - `syncMarker` for a `ONCE` AnimState before its first marker reads the marker before it in the
    cycle (its map runs on backwards), not -1.
  - The map's rate is its segment's slope at the frame's start, so a frame crossing a marker
    carries the old slope a little past it (a fraction of a frame's motion; no drift: the time is
    always read back through the map).
  - The tool: the plants are taken with the clip's root motion (a planted foot stands still) by
    forward differences (a landing frame's speed is the foot's own stillness), a contact being low
    (within 20 % of the foot's lift, 2 cm at least) and slow (under 25 % of its fastest, 0.15 m/s
    at least) for 2 frames, a plant one landing 10 cm or more from where its last contact ended
    (no heel-then-toe or settling shuffle counted twice), a foot lifting under 3 cm never
    stepping, and both feet down at a `ONCE` clip's start a standing pose (no plant at 0). On the
    library (60 fps): `Walk_Fwd_Loop` footL 0, footR 0.667; `Jog_Fwd_Loop` 0, 0.467;
    `Sprint_Loop` 0.033, 0.4; `Walk_Bwd_Loop` 0.117, 0.7; the idles none; `Walk_Stop_L` footL 0,
    footR 0.667; `Walk_Stop_R` footR 0, footL 0.667; `Walk_Start_Fwd` footR 0.867 only (the right
    foot leads, the left lands just past the clip's end: Section 5's set adds footL at its end,
    1.533 s, where `Walk_Fwd_Loop`'s footL is). Off by the heuristic, to correct by hand if used:
    `Jog_Left_Loop` (a second footR at 0.6), `Jog_Stop_R` (footL twice).
  - The root `CLAUDE.md`'s commands and `readme.md` get the tool with Section 5's docs.
- **Section 4:** the types (`AnimClipMotionDef`, the Phrase's `AnimPhraseDef`,
  `AnimPhraseStartDef`, `AnimPhraseStopDef`; `AnimMotionDef` the clips or `{ phrase }`),
  `graph/Phrases.ts` (the parts, the generated rows, `CompiledAnimChoice`, `resolveChoice`), the
  compile's expansion, the runtime's choice in `runRows`, `defineAnimGraph`'s type check of
  `then` (and of `sync`, Section 3's, now tested). Tests: the compile (the parts, the choices,
  the rows, the problems; 2) and `Phrases.test.ts` (6). Differences:
  - A Phrase's `sync`, `speed` and `onEnter` are its AnimState's (`AnimStateDef`), not the
    Phrase's own fields; `onEnter` runs on a start and on the loop (a `TIMER` it sets restarts
    when the loop follows the start).
  - Each start and stop takes `duration`, `kind` and `exitPhase`; a start's `when` picks it, a
    stop's `after` and `when`. A candidate's own `duration` or `kind` wins over the row's (a
    start's entry: the row's from outside unless the start sets one).
  - The choice candidates are built for every Phrase at the compile (so a start's `when` is
    checked even when no row enters it); the stop choice's fallback is the first stop with no
    marker or condition.
  - A Phrase as a layer's `entry` starts in its loop (the settle's rows then choose from there).
  - A `loop` on a Phrase's AnimState is a compile error (its parts loop as theirs do).
  - Rows run after the frame's advance, so the stop is chosen by the foot planted last at the
    advanced phase (a stop asked for just before a marker gets that marker's foot).
  - `AnimGraphRuntime.ts` is 782 lines: Section 5 adds nothing there.
- **Section 5:** the showcase's graph row (`animationShowcaseGraph.ts` with its test, the row
  `graph` in `animationShowcaseRows.ts`, key 1, the scene runner's variant `graph`), the bench's
  `graph` path (`animationBenchGraph.ts`; `--paths graph`, in the defaults;
  `formatGraphVerdict` with its test), the docs (`features/animation/CLAUDE.md`, the root
  `CLAUDE.md`'s commands and `readme.md`'s table get `findSyncMarkers.ts`, the Animation page's
  chunks, `sbp.config.ts`' note). Differences:
  - The graph: idle (its two variants), a walk Phrase and a separate `run` AnimState holding the
    synced 1D blend (walk, jog, sprint at their root speeds, measured on the GLB: 1.01, 5.36 and
    8.25 m/s), not the blend as the Phrase's loop: back from the run, the walk goes straight into
    its loop on the same foot, since its start's `when` is a `BOOL` Var (`fromIdle`) the idle's
    and the run's `onEnter` set. Rows idle → walk at 0.2 m/s, walk ↔ run at 1.5 / 1.2 m/s.
  - The script runs on the showcase's frame clock (its schedule's), 20 s a cycle, from the frame
    every copy is on its graph: idle 2 s, a step to the walk, a ramp to the jog and the sprint,
    back down to the walk, a step to 0 (the stop by the planted foot), idle. The tired set swaps
    every 4 s with a 0.3 s blend on the fifth copy (`INERTIALIZE`). The unsynced copy is a
    `CROSSFADE` one with no `sync` and stops without `after` (the first stop).
  - Each label is its kind and `getAnimState` (the Phrase's name: its part is Phase 5's section),
    the title the speed.
  - The row stands in front of the stage (z 7): below the overview's frame and behind every other
    preset's camera, so every other variant's snapshot and probe hash is unchanged
    (`yarn verify:scenes --only animationShowcase`, 2026-12-10: 36 passed, the 5 `graph` runs new).
    The keys moved up one (1 the graph's, 9 the horse's). The `debugger` configuration's Animation
    tab shot differs on all nine variants: the graph's five instances, spawned first, are listed
    first (`drawer.animationControls`, 5 % of its pixels): its baselines to record.
  - The bench's `graph` path spawns the `engine` path's characters without clips
    (`spawnEngineCharactersAsync`' `playsClips`) and times the engine's system with its brackets
    (`startEngineBrackets`, the engine's driver now one of its two drivers). The `full` graph's
    blend spaces are the rings with Idle at the centre at the workload's angles, the upper layer a
    mask from `spine_01` by bone name; every character's AnimStates start at phase 0. No pose
    check: the masked layer and the triangulated blend aren't the other paths' pose. The verdict
    is the allocations alone (the cost against the player is reported, no bar).
    `isEngineAnimationUrl` takes `animation/graph/` modules too.
  - **The bench found the evaluation allocating** about 48 B a character a frame in Chrome (4.9 kB
    a frame at 100), and a Node probe (V8's sampling heap profiler on the test character, with the
    objects a minor GC collected, inlining on and off; a temporary test, not kept) 99-224 B:
    doubles boxed across calls V8 didn't inline (`dt` into `advanceLayer` and `finishLayerPose`,
    the clips' spans into `queueClipEvents`, the sync group's positions and rates, the map
    lookups, the inertialization's curve values, a transition's seconds, `Math.hypot` in
    `blendPoses`, `cross` in the 2D weights). Fixed by the animation code's own rule: those doubles
    go through typed arrays (`SyncGroups.ts`' `syncNumbers`: a phase, a position, the frame's `dt`,
    a rate; `SyncMarkers.ts`' `syncValue`, its lookups now `toSyncPosition`, `toSyncTime`,
    `toSyncRate`; the runtime's `clipSpan` and `switchSeconds`; `INERTIA_INPUT.OFFSET` and
    `OFFSET_BEFORE`), `advanceStatePhase` and `addPositionRate` add in place,
    `setPlaybackTime` moved to `SyncGroups.ts` (the runtime at 793 lines). After: the probe
    0.15-0.19 B a character in every graph shape with inlining on and off (its own loop's), and
    Chrome 0.49 B a character on `full` against the player path's 0.16.
  - **The driver's `setAnimationFact`** is split into a small fast path (a number for a `NUMBER`
    Fact) and its checks (`setCheckedFact`). Chrome inlines it into the bench's `blend` driver
    (two numbers: 0.7 B a character a frame) but not into `full`'s (two numbers and a boolean: 25
    B, each double boxed). The graph's own source (the character's) doesn't go through it. Open
    question 4.
  - Measured (the bench, 100 characters, WebGPU, AMD RDNA 3, 3 runs; µs a character, the
    evaluation's allocations a character a frame, sampled):

    | Workload | `engine` (the player) | `graph`        | Graph's allocations |
    | -------- | --------------------- | -------------- | ------------------- |
    | `full`   | 10.3                  | 14.4 (140 %)   | 0.44 B              |
    | `blend`  | 12.5                  | 9.0 (72 %)     | 0.45 B              |
    | `single` | 6.7                   | 6.9 (103 %)    | 0.56 B              |

    The player's path 0.13-0.18 B. The player's `blend` is above its p382 figure (8.5): not
    looked into. The page collects about 45 kB a frame on every path, the render's (three's render
    lists and cache keys, `object3DSyncSystem`, the spatial index), so the GC columns don't tell
    the paths apart (a 2 s trace window sees a collection or doesn't).
  - The SBP split with a scene on a graph: the player and notifies share `AnimGraphSeam.js` with
    the graph's seam (`AnimationPlayer.js` gone, so the Animation page's `{{sbp:…}}` named a chunk
    that no longer existed and `yarn hub:build` failed: the page now names the new split), the
    evaluators are `AnimationEvaluate.js` (5.7 kB gzip) beside `AnimationSpawn.js` (3.8 kB), the
    runtime `AnimGraphRuntime.js` 17.0 kB (45 kB minified), the showcase's chunk +2.1 kB; the
    install's group unchanged (0.9 kB), all 64 budgets within.

### Phase 4: The data assets — done

The three schemas, the gather (types, registries, closure, `.schemas/`, the dev index), a
character asset's `animation` key and its attach (G19), the ids at runtime (G18);
`readme.md`'s asset types. The showcase's code graph moves to JSON, the code path stays.
A notify in a clip set is `{ name, time, minWeight? }` here; p379 adds an optional `bone` (its E11).
Out of Phase 4: the create forms and editing (p387), the debug section (Phase 5), the gym's
animated player and the toolkit's `humanoidLocomotion` graph and set (p385).

1. **The schemas** (no gather yet):
   - `features/animation/AnimationSchema.ts` (zod only, on `aekasha/schemas`, each field
     `.describe`d for the JSON Schemas): `AnimGraphAssetSchema` (`$schema`, `id?` (default the
     file name), `name?`, `description?`, `__sourcePath?`, then `AnimGraphDef`'s fields: Facts,
     Vars, masks (an entry's `role` one of `BONE_ROLES`, `role` or `bone` exactly one), sync
     groups, layers, AnimStates with the four motions, rows with the three kinds),
     `ClipSetAssetSchema` (`id?`, `name?`, `importId?`, `clips`: a slot a clip name, `{ importId,
     name }`, `{ clip, markers?, notifies? }` or `{ variants }`) and `RigAssetSchema` (`id?`,
     `importedAsset`, `roles`: a strict object over `BONE_ROLES`, each a bone name). Shape only:
     names, conditions and slots are the compile's and the gather's (Section 2).
   - The types agree: a test asserts each schema's output type is assignable to `AnimGraphDef`,
     `ClipSetDef` and `{ importedAsset: string; roles: BoneRoleMap }` (`expectTypeOf`), so a new
     field in the types fails until the schema has it.
   - `ClipSetDef.importId?` (G18): `AnimGraphTypes.ts`, `ClipSets.ts`' resolution (a bare name
     in the set's `importId`, else the instance's own import), `defineClipSet`'s example; a test in
     `ClipSets.test.ts`.
   - `CharacterSchema.ts`: `animation?: { graph, clipSets? }` (`CharacterAnimationSchema`, ids, the
     sets in priority order, each set's name its id) in `CHARACTER_OVERRIDE_FIELDS`, so the asset,
     an inline one and a save entry take it; `SceneCharacterDef` carries it as written.
   - `animationSchemaPart` (feature `animation`, in `AnimationSchema.ts`): the scene fields
     `animGraphs` and `clipSets` (ids, each once), in `ENGINE_SCHEMA_PARTS` and the scene schema's
     parts; the scene data's resolved types (`SceneAnimGraphDef`, `SceneClipSetDef`,
     `SceneRigDef`: the asset with its id, no `$schema`) for the runtime.
   - The three rig JSONs get their `$schema`.
   - Tests (`AnimationSchema.test.ts`): the showcase's graph and sets as JSON pass; an unknown
     key, a wrong kind, a mask entry with both `role` and `bone`, a role not in `BONE_ROLES`, a
     marker without a time fail at their paths; `CharacterSchema.test.ts`: `animation` in an asset,
     inline and in a save entry (replaced whole by `applyCharacterSaveEntry`).
2. **The gather:**
   - `gatheredJson.ts`: the suffixes `animGraph`, `clipSet`, `rig` with their schemas, in
     `TYPES_WITH_ID_DEFAULT` and `TYPES_WITHOUT_SAVE_DATA`.
   - `devTools/gather/animation.ts`, pass 1 after the imports and before the characters, each type
     in its own id space: rigs (an `importedAsset` no import JSON has, or a second rig for one
     import, fails; with the import's animation manifest from the run, a role's bone not among its
     nodes fails), clip sets (an `importId` no import JSON has fails; with the import's manifest, a
     clip it lacks, and a marker or notify outside the clip's duration, fail; a bare name without
     the set's `importId` is the instance's import's, checked by the attach), graphs (each through
     `compileAnimGraph`, its problems the file's errors with their paths: `devTools/
     engineImports.test.ts` lists `AnimGraphCompile.ts`, which imports the condition, blend space
     and Phrase modules and the seam's constants, three-free and ECS-free).
   - Characters (`characters.ts`): `animation`'s graph and set ids known (the asset's and its save
     entries'); `animation` with a visual that isn't an imported asset fails (G19); every slot the
     graph names filled by its sets (an error naming the slots; a code character's `clips` aren't
     data); a mask's role the visual's import's rig lacks, or no rig, warns.
   - The scene pass: `sceneCharacters.ts` appends each character's graph and sets to the scene's
     `animGraphs` and `clipSets` unless listed; then `sceneAnimation.ts` (before the imports)
     writes the listed ids as their definitions, each once (an unknown id fails), appends each
     set's named imports to `importedAssets`, and writes `rigs`: the rig of every import the scene
     then lists that has one. A streaming scene keeps them in its base (the cells don't cut them).
   - `animationSchemaPart` (moved here from Section 1: an exported part must be in
     `ENGINE_SCHEMA_PARTS`, and its id lists must name gathered types for the Add to scene
     dialog's `SCENE_ID_LISTS`, `createForms.test.ts`): the scene fields `animGraphs` and
     `clipSets` (ids, each once) in `AnimationSchema.ts`, on `aekasha/schemas`, in
     `ENGINE_SCHEMA_PARTS` (`engineSchemas.test.ts`' field list) and in `SCENE_ID_LISTS` (group
     `ASSETS`); the three rig JSONs get their `$schema` once `.schemas/rig.schema.json` exists.
   - The manifest: the part's fields put `animation`; a character with `animation` too
     (`getCharacterFeatureIds`, as the terrain block's collider puts `physics`).
   - The development data's `animGraphs`, `clipSets` and `rigs` sections (every file, its
     `__sourcePath`); the dev index's `animGraph`, `clipSet` and `rig` rows; `.schemas/`'s three
     files (`jsonSchemas.ts`).
   - Tests (`devTools/gather/animation.test.ts`): each pass-1 error, a graph's compile error with
     its path, the closure (a character's graph and sets in the scene's data once, a set's library
     import appended, the rig written for the visual's import), the manifest, the two datas'
     sections.
3. **The runtime:**
   - Ids (G18): `setAnimationGraphAsync(entityId, graph: AnimGraphDef | string, { clipSets?:
     Record<name, ClipSetDef | string> })`, `setAnimationClipSet(entityId, name, set: ClipSetDef |
     string | null)`, resolved through the current scene's data (`AnimationSceneData.ts`, the
     feature's: the scene hooks keep the loading scene's `animGraphs`, `clipSets` and `rigs` by id
     from `assetsLoaded`, dropped at its `exit`); `roles` from the instance's import's rig when not
     given. The compile's cache keeps working: the data's definitions are the same objects on
     every visit.
   - JSON characters (G19): the feature's `assetsLoaded` hook loads `AnimationSceneSpawn.ts` (a
     lazy chunk) for a scene whose characters have `animation` and attaches each, in their order,
     awaited; a character whose visual's instance isn't found, or whose attach fails, is logged
     naming the scene and left on the clip player. The attach's internal `characterFromRoot`
     (`AnimGraphSeam.ts`, not on `SetAnimationGraphOptions`): `CharacterFacts.ts`' source unbound,
     looking up `CHARACTER` on the instance's root each evaluation until it finds it.
   - Tests: an id resolved, an id the scene doesn't list refused (warned with the list's name), a
     set's `importId`, the rig's roles used for a mask; the hook on `AnimGraphTestRig.ts`'
     character with a scene's data, its `CHARACTER` added a few frames later (the Facts at their
     defaults, then the character's); `CharacterSceneSpawn.test.ts`: a JSON character with
     `animation` on an imported visual (real Rapier, `MAIN_THREAD`) has its graph after the load.
4. **The showcase in JSON, the check and the docs:**
   - The graph row's graph and sets as JSON in the scene's folder
     (`animationShowcaseWalkRun.animGraph.json`: the `INERTIALIZE` synced graph;
     `animationShowcaseBase.clipSet.json` and `animationShowcaseTired.clipSet.json`, with
     `importId`), listed in the scene's `animGraphs` and `clipSets`; the copies attached by id, the
     other kinds and the unsynced one derived in code from the JSON definition (the code path
     stays, as the bench's graph). `yarn verify:scenes --only animationShowcase`: every snapshot
     and probe hash unchanged (the same graph and clips).
   - A JSON character on a graph, through the character source (decided at Phase 4's first
     review): a sixth copy in the graph row, a JSON `aekashaMannequin` character on a
     `DYNAMIC_CHARACTER` with no brain, the scene's code driving its intent from the scripted
     speed (its own speed then the character source's `speed`), on a ground collider under the
     row only (the scene gets `physics()`'s body; the overview and the other rows' presets don't
     see it). Only the `graph` variant's snapshots change (recorded).
   - Docs: `features/animation/CLAUDE.md` (The animation graph: the assets, the ids, the scene
     data, the JSON characters' attach), `features/character/CLAUDE.md` (Characters in JSON:
     `animation`), `devTools/gather/CLAUDE.md` (the three types, the closure), the root
     `CLAUDE.md` (the data pipeline's paragraph: a character's `animation` and its closure; the
     suffix list), `readme.md`'s asset types; `yarn sbp` (the install's group within its budget,
     the scene spawn's chunk), `yarn hub:build`; this plan's As built.

As built:

- **Section 1:** `features/animation/AnimationSchema.ts` (`AnimGraphAssetSchema`,
  `ClipSetAssetSchema`, `RigAssetSchema`, their asset types and the scene data's
  `SceneAnimGraphDef`, `SceneClipSetDef`, `SceneRigDef`, on `aekasha/schemas`; `SceneData`'s
  `animGraphs`, `clipSets` and `rigs`, `Scene.ts`, by `import type`), with
  `AnimationSchema.test.ts` (6); `ClipSetDef.importId` (`ClipSets.ts`' resolution and the
  metadata's registration, 2 tests); the character's `animation` (`CharacterAnimationSchema`, in
  `CHARACTER_OVERRIDE_FIELDS` and `CharacterFields`; 2 tests); `.schemas/`' character and scene
  files written again. Differences:
  - Each object's shape `satisfies Record<keyof TheType, z.ZodType>` (as the dynamic
    controller's config), so a field added to a type or the schema alone fails the compile; the
    test's `expectTypeOf(...).toExtend<AnimGraphDef>()` checks the values' types.
  - The graph asset has `name` and `description` too (the dev index and the debug views).
  - The clip unions are flat (a slot: a name, `{ importId, name }`, `{ clip, markers?,
    notifies? }` or `{ variants }`), and `devTools/gather/gatheredJson.ts`' `expandUnionIssues`
    now takes a union's strict-object branches with a key they don't know at their root as
    mismatches when another branch has none, so a marker's missing `time` is shown at its path,
    not as the slot's "Invalid input" (its test: `gatheredJson.test.ts`; one earlier case now
    gets the better message).
  - A role a rig doesn't know is shown with the 61 roles listed (zod's record key message).
  - The scene part (`animGraphs`, `clipSets`) moved to Section 2 (its step says why).
- **Section 2:** `devTools/gather/animation.ts` (pass 1's `readAnimationAssets`, after the imports
  and before the characters; the scene pass's `resolveSceneAnimation`, right before the imports;
  the checks as functions: `getRigErrors`, `getClipSetErrors`, `getAnimGraphErrors`,
  `getCharacterAnimationProblems`) with `animation.test.ts` (8); the three types in
  `gatheredJson.ts` (suffixes, schemas, `TYPES_WITHOUT_SAVE_DATA`), `context.ts` (registries with
  `rigsByImport`, id spaces, labels), the dev index rows, the development data's sections,
  `.schemas/`' three files; `animationSchemaPart` in `ENGINE_SCHEMA_PARTS` and the Add to scene
  dialog's `SCENE_ID_LISTS` (`ASSETS`); `AnimGraphCompile.ts` on `engineImports.test.ts`' list;
  the rig JSONs' `$schema`. Differences:
  - Not in `TYPES_WITH_ID_DEFAULT`: that set is for schemas that require an `id` (a sky box's, a
    fog's); these default it in their readers, as the characters do.
  - No `getCharacterFeatureIds`: `sceneCharacters.ts` appends a character's graph and sets to the
    scene's `animGraphs` and `clipSets`, the part's own fields, so the manifest names `animation`.
  - The checks against an import's animation manifest (a rig's bones, a set's clips, a marker or
    notify past its clip's end, with 1 ms of slack) run where the manifest is: the development
    data's `__animation`, from the run. A production gather checks the ids, the imports and the
    compile only (a dev gather is the stricter). On the repo: the three mannequin rigs' bones all
    found.
  - A graph with compile problems is registered still (the errors fail the gather), so a character
    naming it isn't told its id is unknown too.
  - The character checks (`getCharacterAnimationProblems`) run in pass 1 on the asset and on each
    scene's latest save entry that changes its `animation` or `visual` (the character as merged),
    and in the scene pass on an inline character (a listed one's were pass 1's). The slot check
    waits for every named set to be known (no cascade after an unknown id).
  - The scene's own `clipSets` keep their order, the characters' appended after; `rigs` is written
    for every import the scene lists, so `animationShowcase`, `animationBench` and `skinnedBounds`
    carry their mannequins' rigs now (the development JSON +517 lines). Production's scene data
    drops each asset's `__sourcePath`.
- **Section 3:** ids in `setAnimationGraphAsync` (the graph and `clipSets`' values) and
  `setAnimationClipSet`, the import's rig's `roles` as the default, `graph/AnimGraphSceneData.ts`
  (`findSceneAnimGraph`, `findSceneClipSet`, `findSceneRigRoles`); the JSON characters' attach
  (`AnimationSceneSpawn.ts`' `attachSceneCharacterGraphsAsync`, a lazy chunk the feature's
  `assetsLoaded` hook, `AnimationFeature.ts`' `animationSceneHooks`, loads for a scene whose
  characters have an `animation`), through `AnimGraphApi.ts`' `@internal`
  `attachAnimationGraphAsync(entityId, graph, opts, characterRoot)`, which the public call wraps
  with -1. Tests: `AnimationSceneSpawn.test.ts` (5: the ids, the refusals and their messages, the
  roles, the hook's attach and late binding, its logs) and `AnimationSceneCharacters.test.ts` (1:
  a JSON character on an animated imported visual through the load's steps, real Rapier on
  `MAIN_THREAD`). Differences:
  - No scene hooks keep the data: the lookups read the loading scene's gathered data
    (`getLoadingSceneId()`, set while its code and hooks run), else the current scene's
    (`getGeneratedSceneData`), so a failed load can't leave another scene's ids behind. The ids
    are resolved before the call's await (the scene at the call).
  - The late binding: `AnimGraphAttachOptions.characterRoot` (an entity), the instance's
    `characterRoot` (-1 once bound or without) and `character` no longer readonly;
    `CharacterFacts.ts`' `bindRootCharacter` at the start of the runtime's `evaluate` while
    `characterRoot >= 0` (the runtime at 796 lines).
  - A JSON character's sets are named by their ids (`setAnimationClipSet(entityId, 'base', …)`
    swaps one), its `id` the character's (the stream `anim:<id>`).
  - The end-to-end test isn't in `CharacterSceneSpawn.test.ts`: a character test importing
    animation code is a feature cycle with the animation tests' imports of character code
    (`layout.test.ts` counts tests), so it's on animation's side. `AnimGraphTestRig.ts`'
    `createGraphTestInstance(world, entityId?)` puts the instance on an existing entity (the
    mocked import's group).
- **Section 4:** the showcase's graph and sets in JSON in its folder
  (`animationShowcaseWalkRun.animGraph.json`, `animationShowcaseBase.clipSet.json`,
  `animationShowcaseTired.clipSet.json`), listed in the scene's `animGraphs` and `clipSets`; the
  copies attach by id, the other kinds derived in code from the JSON's definition
  (`deriveShowcaseGraph`, cached per definition object; its test: the JSON's own variant derives
  to itself). The sixth copy: `animationShowcaseRunner.character.json` (`DYNAMIC_CHARACTER`, its
  config's top speed the sprint's 8.25 m/s, `runningMultiplier` 1, no brain) placed by the scene's
  `characters` at the row's last copy (`GRAPH_ROW_CHARACTER`; the rows' test checks the JSON's
  place), on a fixed `physicsBodies` box under it; `animationShowcaseRunner.ts` (on
  `SIMULATION_FILES`) writes its intent at `APP_PHYSICS_STEP` from the row's scripted speed on the
  step clock, turning on a 1.5 m circle behind the row. Docs: `features/animation/CLAUDE.md` (The
  data assets, the files, the check), `features/character/CLAUDE.md` (the asset's `animation`),
  `devTools/gather/CLAUDE.md` (the three types, `animation.ts`, the closure), the root
  `CLAUDE.md` (the data pipeline, the map line), `readme.md`'s Animation (the graph and its asset
  types), the scene JSON's description, `scenes.config.ts`' note. Differences and findings:
  - The `animationShowcaseVertexColors` material moved out of the scene JSON into its own
    `*.material.json` in the scene's folder (same id): a character asset's visual `material`
    must be a material JSON.
  - **No presentation offset yet** (p380 D6, p385): a character's body origin is its capsule's
    centre and its forward +x at yaw 0, a mannequin's origin its feet and its forward +z. The
    scene stands in for it: the JSON character's skinned meshes get a local pose in its group
    (down the half height, a quarter turn; `CHARACTER_MESH_POSE` in `animationShowcase.ts`).
  - **The floor sensor's trap:** `groundDetectorOffset` (0.3 m) is absolute while the sensor's
    radius is 0.8 × the body's, so a 0.3 m radius left the sensor 6 cm above the ground: the
    character moved but was never grounded (FALL throughout). The JSON sets 0.18 (as
    `propAnimation`'s small rider sets its own).
  - **No shadow:** `CharacterSceneSpawn.ts` spawns an imported visual without `castShadow` /
    `receiveShadow` (the import's spawn defaults them off), so the JSON character casts none. Left
    as it is (character code, p846's spawn): for p385, whose gym player is an imported visual.
  - The run starts at step 0 of the step clock and the script idles until 2 s, so at the scene
    runner's 120 probe steps the character stands where it was made in every configuration (its
    snapshot is stable; its motion was checked with a one-off 720-step run on `mainThread`: IDLE,
    WALK, a sprint on its circle in view). The path hash is `MAIN_THREAD`'s.
  - **`rigs` only for role masks** (G18 amended): `yarn sbp` failed three budgets (the first
    download +1.4 kB, `index.js`, the `app` group +2.9 kB): the scenes' data is in the first
    download, and every scene listing a mannequin carried its rigs (0.84 kB gzip in
    `animationShowcase`, whose graph has no mask). `resolveSceneAnimation` now writes `rigs` only
    when one of the scene's graphs names a mask role, and production drops the assets' `name` and
    `description` too. After: all 64 budgets within, the `app` group +1.1 kB over the committed
    baseline; the bundle diff's new chunks (`AnimGraphRuntime.js` 17.4 kB, `AnimGraphApi.js` 1.6
    kB, `AnimationSceneSpawn.js` 0.4 kB, `AnimationEvaluate.js` 5.7 kB) are recorded in Phase 7.
  - `yarn verify:scenes --only animationShowcase` (2026-12-10, WebGPU): every recorded snapshot and
    probe hash unchanged; the expected failures, to record: every variant's system order
    (`animationShowcase:runner@0` added in `APP_PHYSICS_STEP`) and the `debugger` configuration's
    `drawer.animationControls` shot (a sixth graph instance listed); the `graph` variant new in all
    five configurations (never recorded since Phase 3).
  - `yarn hub:build` passes (its warnings all from before this phase).

### Phase 5: The debug section and the graph view (G8) — done

The entity window section registry, the Character state window moved onto it (its three folders as
sections), the Animation section; a prop's window gets it too; the read-only Transition table view.
The section's last notifies come from its own small ring: p379's event recorder replaces it
(p379 Phase 3).

Everything is debug code (`_dbg__` modules, the folded debug flags) but the runtime's few hooks the
controls need (G21: the time scale, the step, `forceState` and the hold, the compile's `when` text),
which `yarn sbp` measures. Out of Phase 5: the editor's button (p383 V4), the rate gate (p388), the
event recorder (p379), editing a graph (p387).

1. **The section registry and the Character state window on it** (G20; the window looks and
   behaves as before):
   - `debug/EntityWindowSections.ts` (thin, on `aekasha/debug`): `registerEntityWindowSection(def)`
     → its remover (the same id again replaces it), the types `EntityWindowSection`,
     `EntityWindowSectionContext` (`world`, `entityId`, `windowId`, `isFrozen()`,
     `requestRebuild()`) and `EntityWindowSectionHandle` (`items`, `update?`, `needsRebuild?`,
     `onFreezeChange?`, `dispose?`), each with its JSDoc and an `@example`; `_getEntityWindowSections`
     (`@internal`, sorted by `order` then registration). A no-op outside the debug env.
   - `debug/_dbg__EntityWindowSections.ts`: `createEntityWindowSections({ world, entityId,
     windowId, folderExpanded, onFolderExpandedChange })` → `{ items, update(), setFrozen(b),
     dispose() }`: builds the applying sections' folders; `update()` re-checks `appliesTo` and each
     `needsRebuild` (either: the host rebuilds its grid), then the sections' `update`s; a section's
     `build` or `update` that throws is logged and shown as that folder's error note, the others
     kept. No allocation in `update` (the applying list compared in place).
   - `_dbg__CharacterStateWindow.ts`: the three groups as the window's own sections
     (`getGroupSection`: `getGroupFolder`'s items, the folder's title with its count, `needsRebuild`
     the group's key count and, while open, its rows' shapes: `updateInstance`'s check, per group);
     the groups' grid the Gizmos folder plus the host's items (the registered sections after the
     groups); the looper calls the host's `update()` (true: build again) then the grid's refresh;
     the header's freeze calls `setFrozen` (the groups keep their own freeze copy,
     `copyFrozenData`).
   - Tests: `_dbg__EntityWindowSections.test.ts` (the order, `appliesTo` changing, a rebuild asked,
     a throwing section, the freeze skipping `update`, dispose), `_dbg__CharacterStateWindow.test.ts`
     unchanged (the lines, the ring's flash, the freeze's copy) plus registered sections in a
     character's window (after the groups, one for another entity left out, one registered while
     the window is open shown at its next update).
2. **The runtime's debug hooks** (G21; tested without a window):
   - `AnimationPlayerState.timeScale` (1) and `stepSeconds` (0), `@internal`: `evaluateAnimation`
     sets the instance's delta to the frame's × `timeScale` (restored after it, a compare when 1),
     and a paused instance with `stepSeconds` evaluates once with it (then 0); the graph runtime's
     `dt` follows (paused and not stepping: 0).
   - `AnimGraphRuntime.forceState(data, layer, state, hold)` → null or why not: the layer's stack
     cleared to the AnimState alone at weight 1 (its `onEnter`, a variant drawn), `LAYER_VALUE.HELD`
     set by `hold`;
     `forceState(…, -1, false)` releases. `runRows` skips a held layer.
   - `CompiledAnimTransition.from` (the AnimState whose rows hold it, -1 an any-state row), for
     the table view and p387 (the condition's text is its program's `source`).
   - The Animation tab's row: a graph instance described by its layers' current AnimStates
     ("graph · base walk 0.80 → run 0.20"), `×0.25` and `held` when set; a row click opens the
     entity's window (`_getEntityWindowOpener`).
   - Tests: the time scale (a clip's time after N frames at 0.25), the step (paused, one step's
     advance, then still), the force (the AnimState alone, its `onEnter`, a held layer's rows not
     firing, the release), the `when` text of a user row and of the Phrase's generated rows, the
     tab's descriptions.
3. **The Animation section and the instance window** (G8, G21, G22):
   - `features/animation/debug/_dbg__AnimationSection.ts` (registered by `_dbg__AnimationDebug.ts`,
     `appliesTo` the entity's `ANIMATION`, order 10): a view object made at the build (per layer
     its arrays sized by `ACTIVE_STATES` and the clip positions) that `update` fills from the
     instance, every row reading it. Its folders:
     - Playback: Paused, Speed (a slider 0.1-1), Step, Reset, Skeleton (the overlay's toggle,
       disabled without `lines()`), Posed this frame / skipped hidden.
     - Without a graph, Clips: the player's playbacks (clip, weight, time / duration, loop), a
       stacked bar of the weights.
     - With a graph, Graph: its id or name ('code' without), the clip sets by name in priority
       order, "Transition table…" (Section 4's window); a folder per layer (title its name and
       weight): AnimState (a Phrase's part after it: `walk · stop:1`), time in it, phase, the
       transition in progress (from → to, kind, progress, seconds left), the switch's state
       (inertializing, seconds left; frozen, its weight), a stacked bar of the active AnimStates'
       weights, a stacked bar of the clips' shares with each clip's phase in its legend, the sync
       group's position and `syncMarker`'s name, the last row fired (its index, from → to, `when`;
       flashing when it changes), Force (a select of the layer's AnimStates and parts, Hold,
       Release).
     - Facts and Vars: a monitor each (a number to 3 places, a boolean, an enum's name, a trigger
       flashing when set, a `TIMER` in seconds).
     - Notifies: the last 8 for this entity (name, clip, age), from `onAnimationNotify` while the
       section lives (a ring of preallocated items; p379 Phase 3 replaces it with its recorder).
     `needsRebuild`: the graph attached, cleared or replaced (`data.graph`'s identity), the clip
     sets changed. The stacked bars' part arrays are reused per count.
   - `_dbg__AnimationInstanceWindow.ts` (G22): the kind, `getEntityInfoItems`, its header (freeze,
     interval, saved in `AEK_animInstWin` with the folders' open states), the host's sections, a
     scene looper as the character window's (closed when the entity goes; kept over a scene
     change when the next scene has the app id); its opener (priority 5).
   - The Character state window gets the section through the registry alone: after Internal
     memory (order 10), open by default.
   - Tests (`_dbg__AnimationSection.test.ts`, on `AnimGraphTestRig.ts`' instance and the kit's test
     DOM): the rows after evaluations (the AnimState, the transition's progress, the stack's
     weights, a Fact's and a Var's values, the last row), a frozen window's rows unchanged, the
     controls (pause, speed, step, force with hold), the rebuild on attach and clear, a notify in
     the ring, a player instance's clips; the opener's choice (a character's instance: the
     character's window).
4. **The Transition table view** (G8's graph view):
   - `_dbg__AnimGraphTableWindow.ts` (kind `animGraphTableWindow`, one per instance, opened from
     the section): a segmented control of the layers, then the kit's table (`createTable`,
     `scheduler` the window's): `#`, From (`*` for an any-state row), To (an AnimState, or the
     Phrase's start or stop choice), When, Kind, Duration, Priority, Min time, Exit phase, Holds
     (the condition's value now, evaluated on a copy of the instance's values with the layer's
     built-ins: only for the current AnimState's rows). The table's own rows first in table order,
     then the Phrases' generated rows (tone `muted`, "generated" in the From cell's tooltip); the
     current AnimState's rows plain, the others `muted`; the last row fired `info` and flashing
     when it changes. Read-only; a row's activation (Enter, a double click) logs its compiled form
     (p387 edits).
   - Tests: the rows of the showcase's graph (the Phrase's generated rows, the any-state rows
     once), the tones as the current AnimState changes, the fired row after a transition, Holds.
5. **The check and the docs:**
   - `yarn verify:scenes --only animationShowcase,thirdPersonGymScene` (the `debugger`
     configuration: the Animation tab's rows now describe the graph instances, its shot to record;
     the gym's unchanged); by hand on `animationShowcase`: the runner's Character state window
     with its Animation section, a copy's instance window, the table following the script, the
     controls; `yarn sbp` (the runtime chunk's growth, the install's group unchanged), `yarn
     verify:baselines` (no debug module in the production build), `yarn hub:build`.
   - `src/_engine/debug/CLAUDE.md` (the registry and its host), `features/animation/CLAUDE.md`'s
     Animation debugging (the section, the window, the table, the controls), `features/character/
     CLAUDE.md`'s Character debugging (the sections), p383's V4 (the button through the registry),
     p379 (the ring its recorder replaces); this plan's As built.

As built:

- **Section 1:** as its steps say (written after the build: the character's groups are the
  window's own sections, G20). `debug/EntityWindowSections.ts` (the registry, its `@example`
  type-checked), `debug/_dbg__EntityWindowSections.ts` (the host: `update()` returns true for a
  rebuild; the registry's version, `appliesTo`, a section's `needsRebuild` or `requestRebuild`;
  a throwing `appliesTo`, `build` or `update` logged once and the section left out, shown with its
  error, or left stale), the window's `getGroupSection` and `groupNeedsRebuild` (the old total key
  count now per group). The world is `ECSWorld.getWorld(DEFAULT_ECS_WORLD_ID)` (a window without
  one shows its own sections only). Tests: `_dbg__EntityWindowSections.test.ts` (5) and a
  character window case.
- **Section 2:** `AnimationPlayer.timeScale` and `stepSeconds` (`evaluateAnimation` writes each
  instance's `stepDelta`; the runtime's `dt` is 0 when paused and not stepping),
  `LAYER_VALUE.HELD` with `LAYER_VALUE_COUNT` (8), `forceState` on the runtime (`enterState` with
  no duration, so the current AnimState forced again restarts at phase 0 and a target of the
  source's sync group lands on its position, as a row's would), `CompiledAnimTransition.from` (and
  `when`, dropped in Section 4), the tab's graph description and row click. Tests: `graph/AnimGraphDebug.test.ts` (7) and
  the tab's. Differences:
  - A settle (shown again) leaves a held layer in the AnimState forced, not its entry.
  - `AnimGraphRuntime.ts` is 820 lines; its header says why (the frame, the clip set swap and the
    force share `enterState`, `requestSwitch` and the scratch, a split would be a cycle).
  - The tab's flags come before every description ("paused · ×0.25 · at rest" too).
- **Section 3:** `debug/_dbg__AnimationSectionView.ts` (the view: per layer its active
  AnimStates, weights, phases, switches, hold, last row, `syncMarker` (the runtime's
  `getSyncMarker`, imported by the debug module) and its clips' shares and phases, the values, the
  clip player's playbacks, the notify ring; and the rows' formats), `debug/_dbg__AnimationSection.ts`
  (`animationSection`: the playback controls, the graph's name and clip sets, a folder per layer,
  Facts, Vars, Last notifies; or the clip player's clips), `debug/_dbg__AnimationInstanceWindow.ts`
  (`registerAnimationInstanceWindow`: the kind and the opener; registered by the debug hook with the
  section, not at the module's load: a bare import of a side-effect free module is dropped),
  `AnimationSection.module.scss`. Tests: `_dbg__AnimationSection.test.ts` (6). Differences:
  - A `TRIGGER` reads "cleared each frame": a trigger is cleared inside the evaluation, before any
    window's update can read it, so its row can't flash. The `land` and `takeOff` triggers show in
    the character's `events` row.
  - The "Transition table…" button comes with Section 4's window.
  - The instance window closes on a scene change (`closeOnSceneChange`, as G22 says), not kept for
    a next scene with the app id as the step said: an instance's sections are built for its entity,
    and the LOD window does the same.
  - A character's instance opens the character's edit window (its opener, priority 10), not its
    state window: the edit window's "Open character state window" shows the section (G22).
  - Seen in the browser (`?isDebug=true`, WebGL on SwiftShader, `animationShowcase`): the instance
    window from a graph copy's row, and the runner's Character state window with the section after
    Internal memory; no console error. The freeze button's tooltip shows over the title when the
    window opens (the focus lands on it), as in the character window.
- **Section 4:** `debug/_dbg__AnimGraphTableWindow.ts` (`getTransitionTableRows`: a layer's rows
  once each, by index; `readTransitionTableState`: the rows the current AnimState tries and their
  Holds on a copy of the values with the layer's built-ins; the window, `toggleAnimGraphTableWindow`
  from the section's "Transition table…" button, `registerAnimGraphTableWindow` by the debug hook)
  with its test (3). Differences:
  - **`CompiledAnimTransition.when` (Section 2) dropped:** the condition's program keeps its
    source (`AnimConditionProgram.source`, a generated row's `stopWhen` or `!(stopWhen)`), so the
    views read `row.condition?.source`. `from` stays.
  - Holds reads `yes`, `no`, `waits: min time`, `waits: exit phase` or `held`; a row into a
    Phrase reads "walk (choice)" (its candidates aren't resolved there).
  - The fired row's `info` tone is on its `#` cell only (a tone draws its mark in each cell it's
    on); its other cells keep the tried / muted tone, the row flashing when it fires. A generated
    row's From says "(generated)". The layers' switch shows only for a graph of two or more.
  - Refreshed by an interval (100 ms) while open, as the LOD window; no freeze (read-only and
    live: pause the instance in its section).
  - Seen in the browser (`animationShowcase`, the `CROSSFADE` copy): its 11 rows, the walk's
    start trying rows 1, 4 and 6 with their Holds, the others muted, row 0 fired.
- **Found (Phase 4's runner):** `animationShowcaseRunner.ts` drove its circle open loop (forward
  at the script's speed, turning at that speed over the radius), but the body's speed lags the
  script's, so every ramp tightened the circle and moved its centre: in its second cycle the
  character left its 5 m ground and fell. It now faces the circle's tangent around the ground's
  centre, bent toward the circle by how far the body is off it (`faceYaw` from the controller's
  state, no turn while standing). A one-off real-Rapier run (`MAIN_THREAD`, 4 cycles, not kept):
  the old steering off the ground in cycle 2, the new within 0.62 m of the circle throughout. The
  first 2 s are unchanged (standing, no turn), so the scene runner's snapshot and path hash are.
- **Found (the JSON character's skeleton):** the skeleton overlay drew the rig from the instance's
  root, but the showcase moves the character's skinned meshes in its group (half its height down,
  a quarter turn: Phase 4's stand-in for the presentation offset), so the bones stood half a body
  up and turned. A skin is drawn by its skinned mesh's world matrix (bound at identity in the
  root), so the overlay now draws from the first skinned mesh's (`getSkinFrame`, the root's for any
  other instance; its test). Seen on `animationShowcase`: the bones on the body.
- **Found (the JSON character's stop):** `stopWhen` read the body's speed (`speed < 0.1`), and the
  controller lets friction stop a body without move input in 0.2 s (0.10 m), so the stop clip's
  step (its second foot at 0.667 s) played after the body stood still. The graph has a `stopping`
  Fact (`stopWhen` `speed < 0.1 || stopping`, the idle's row into the walk `&& !stopping`, the
  run's into the idle `|| stopping`) that the runner sets while the script's speed is 0, and the
  runner slows the body from the walk to 0 over the stop's step (`getScriptedStopSeconds`): a
  one-off real-Rapier run (not kept), 0.32 m over 0.7 s with the stop started at its first step.
  The scripted copies never set it (stand-ins on the spot). A stop matched to its clip's distance
  is p385's (its L1-L2).
- **Section 5:** the checks (2026-12-11, on the Windows Chrome's WebGPU, AMD RDNA 3):
  - `yarn verify:scenes --only animationShowcase,thirdPersonGymScene`: the gym passes in all five
    configurations (its debugger shots unchanged). The showcase's local baseline was recorded
    before Phase 4, so it fails as Phase 4's As built recorded, and with this phase's shot: every
    variant's system order (`animationShowcase:runner@0` added in `APP_PHYSICS_STEP`, Phase 4) and
    the `debugger` configuration's `drawer.animationControls` (66 instances; the graph copies and
    the JSON character described by their layers, "graph · base walk:start:0 0.06, idle 0.94"),
    the `graph` variant new in all five; every snapshot and probe hash unchanged, no console
    error. Recorded with `--update --only animationShowcase`: its 50 runs, no error.
  - By hand, scripted on the runner's server and browser through the test bridge (not kept): the
    Animation tab's rows; a graph copy's row opening its animated instance window; its
    "Transition table…" (the walk's stop trying rows 9 and 10, `no` and `waits: exit phase`, the
    fired row marked); Paused, Step, Speed at 0.1 and Force with Hold (idle alone, the table's
    Holds `held`, the tab's row "paused · ×0.1 · graph · base idle 1.00 held"), Reset; the JSON
    character's row opening its edit window, whose "Open character state window" shows Gizmos,
    State, Properties, Internal memory, then Animation (its layer, Facts, Vars, Last notifies).
  - **Found (the force's warning):** every force that worked logged "[Animation] Force: no graph
    runtime": `forceState` answers null when it forced, and the section read it with
    `?? 'no graph runtime'`. The section now asks for the runtime first; the section test's
    controls case checks that a force logs nothing (it failed before the fix).
  - `yarn sbp`: the install's group unchanged (its modules untouched since Phase 4; 1.0 kB over
    p382's committed 0.9). One budget failed: `assets/index.js` 439.1 KiB, 99 B over its 439 KiB,
    and the initial 443.8 KiB within 444 by less than the 1 KiB the config keeps: the epic's
    first-download growth (the character's motion facts and step events, the graphs' scene hook,
    `animationShowcase`'s graph, clip sets and JSON character in the scenes' data, `app` +1.4 KiB
    over p382's; Phase 4's `stopping` Fact last). `sbp.config.ts` raises them, 444 → 445 and
    439 → 441 KiB, with that comment: all 64 within. The new lazy chunks (`AnimGraphRuntime.js`
    17.6 kB with Section 2's hooks, `AnimGraphApi.js`, `AnimGraphSeam.js`, `AnimationEvaluate.js`
    5.8 kB, `AnimationSceneSpawn.js`) are recorded in Phase 7.
  - `yarn verify:baselines`: no debug code in the production build or either embed profile; its
    other 182 changes are the epic's new API, docs (100 % documented) and chunks, recorded in
    Phase 7.
  - `yarn hub:build` passes, no warning.
  - Docs: `src/_engine/debug/CLAUDE.md` (Entity window sections: the registry and its host; the
    public API line; the openers' priorities), `features/animation/CLAUDE.md`'s Animation
    debugging (the tab's rows and click, the skeleton overlay's skin frame, the controls, the
    section, the instance window, the table), `features/character/CLAUDE.md`'s Character
    debugging (the groups as the window's own sections, the registered ones after them), p383's
    V4 (the button as a section of its own through the registry, right after the Animation
    section's order), p379's Phase 3 step 6 (the ring its recorder replaces, by name). The
    comments saying a character's instance opens its state window (the Animation tab, the
    instance window) say its edit window now.

### Phase 6: Hub — done

The feature page's graph section (the concepts, the names, a graph's JSON with its walkthrough);
the Characters page's link and its motion facts (Phase 1's contract: the fields, reading the
event ring); `features/animation/CLAUDE.md`'s sections. Public pages: no plan references, so the
showcase's graph JSON, included as it is, gets a `description` without them.

1. **The Animation page** (`hub/pages/features/animation/`):
   - The head's `aek:description` and `aek:tags` with the graph's words; the intro (the graph beside
     the clip player) and the scene's caption (the graph row in front, keys 1-9).
   - Blends and crossfades' "What isn't there yet": masks, additive layers and inertialization are
     the graph's; root motion still to come.
   - `## The animation graph`, after Clip events and notifies: what it is and when to use it over
     the player, the names (a table); `### A graph in JSON` (`animationShowcaseWalkRun.animGraph.json`
     included, its walkthrough); `### Clip sets` (the base set included: slots, `importId`,
     variants, markers; the swap); `### On an instance` (the scene's lists, `setAnimationGraphAsync`
     by id and with `defineAnimGraph`, `setAnimationFact`, `getAnimState`, `clearAnimationGraph`,
     the player refused); `### Conditions`; `### Transitions` (priority, any-state rows,
     `minTimeInState`, `exitPhase`, the three kinds); `### Blend spaces`; `### Sync groups`
     (markers, landing on the same foot, `syncMarker`, `findSyncMarkers.ts`); `### Phrases`;
     `### Layers and Bone masks` (roles and the rig JSON, `OVERRIDE` / `ADDITIVE`, `LOCAL` /
     `MESH`, a weight from a Fact); `### A character on a graph` (the asset's `animation`, the
     character's Facts as a table, `{ character }` in code; the Characters page's motion facts).
   - What it costs: the graph's figures (Phase 3's) beside the player's. Debugging: the Animation
     section, the instance window, the Transition table, the controls. Key APIs: the graph's.
2. **The Characters page, the CLAUDE.md files and the check:**
   - `hub/pages/features/characters/guide.md`: `## Motion facts` after Its state
     (`CharacterMotionFacts`: the fields; the event ring read with `getCharacterStepEvent`, a
     reader's code; the step against the shown step clock), Characters in JSON's `animation`, the
     crouch's "a skinned character plays a crouch animation" linking the graph, Key APIs, the tags.
   - `features/animation/CLAUDE.md` (The animation graph's pointer to the page without the plan's
     phase), `features/character/CLAUDE.md`'s Motion facts (the page).
   - `yarn hub:build` (the `api:` links, the includes), the pages read in the dev Hub; this plan's
     As built.

As built:

- **Section 1:** as its steps say: `## The animation graph` after Clip events and notifies (the
  names' table, then `### A graph in JSON`, `### Clip sets`, `### On an instance`, `###
  Conditions`, `### Transitions`, `### Blend spaces`, `### Sync groups`, `### Phrases`, `###
  Layers and Bone masks`, `### A character on a graph` with the character's Facts table and a
  note on the visual's missing offset); the graph JSON, the base clip set and the runner's
  character JSON are included whole (no regions in a `.json`). The graph JSON's `description`
  lost its plan references (the gather wrote `generatedAppData.json` again). What it costs got
  Phase 3's table (by workload); Debugging the section, the instance window, the table and the
  controls; Key APIs the graph's calls and types. Differences:
  - The character Facts' link to the Characters page points at `#its-state` until Section 2 writes
    `## Motion facts`: a dead `hub:` link fails `yarn hub:build`, and `devTools/hub/
    buildGuard.test.ts`' write-step case builds the real pages, so the link failed `yarn test` too
    (the build stops with its error before the step the test makes throw). Section 2 points it at
    `#motion-facts`.
  - `yarn hub:build` passes, no error. (Its 22 warnings are the API docs' `{@link}`s and
    signatures in source files this phase doesn't touch: terrain, input, physics, and this plan's
    Phase 2 `defineAnimGraph`, whose signature names the internal `CheckedLayers`.)
- **Section 2:** as its steps say: the Characters page's `## Motion facts` after Its state (the
  four fields, the ring's three event types, a reader keeping `written` with
  `getCharacterStepEvent` in an `APP_RENDER_SYNC` system, and its limits: the item reused, frame
  code seeing an event up to the interpolation's delay before the drawn body, the graph's Facts
  waiting for it, presentation only), Characters in JSON's `animation` bullet, the crouch's line
  and a debugging bullet linking the graph, Key APIs, Read more and the tags; the Animation page's
  link to `#motion-facts`; the pointers in `features/animation/CLAUDE.md` (The animation graph's
  how-to) and `features/character/CLAUDE.md` (Motion facts). Differences:
  - No public shown step clock: `readPresentationStep` is the kernel's, so the page tells an app
    what a frame read gets rather than how to wait for the drawn body.
  - The Animation page's graph cost table says its clip player column is a later run's (Phase 3's
    bench), its 2D blend above p382's figure and unexplained, as Phase 3's As built recorded.
  - Read in a browser from the built Hub (`dist-hub/`, Playwright screenshots of the new sections,
    not kept): the TOC, tables, code and nested lists render; no console error.
  - `yarn hub:build` passes (the same 22 warnings).

### Phase 7: Versions — done

The branch's PR into `main` (the epic's Branches and PRs: `p384_animation-graph` → `main` when
done). Each merge bumps the minor of every part it touches (p380 D12).

1. **The baselines the earlier phases left to record:** `yarn verify:baselines` first (read its
   diff: the docs ratchet's counts, Phase 1's character exports and Phase 2's graph folder, all
   documented; the API's new names; the bundle's new chunks `AnimGraphRuntime.js`,
   `AnimGraphApi.js`, `AnimGraphSeam.js`, `AnimationEvaluate.js`, `AnimationSceneSpawn.js`; no
   debug code in the production build), then `--update`; `yarn sbp` and its committed baseline
   (`sbp.config.ts`' raised budgets stay, Phase 5).
2. **`CheckedLayers`** (found in Phase 6: `yarn hub:build` warns that `defineAnimGraph`'s signature
   names a type on no entry, against the coding standards' "no internal types in public
   signatures"): export it on `aekasha/animation` with its JSDoc, or inline it in the signature;
   the warning gone.
3. **Versions:** engine 6.46.0 → 6.47.0 (and the project version with it), app 1.50.0 → 1.51.0
   (the showcase's graph row, its JSON character and runner), toolkit 3.11.0 → 3.12.0 by D12,
   though its only change is the three rig JSONs' `$schema` line (the root's rule alone would make
   it a patch: ask). `CHANGELOG.md`'s entry (Engine, Toolkit, App, Project for the tools:
   `findSyncMarkers.ts`, the gather's animation types, the bench's graph path);
   `yarn checkVersions --against main`.
4. **Mark the plan done** (`docs/plans/CLAUDE.md`): Status `implemented (Phases 1-7)`, `git mv` to
   `_DONE_p384_animation-graph.md`, the references updated (the epic, p379, p383, p385-p388, p421,
   the CLAUDE.md files, code comments naming the file); the root `CLAUDE.md` and `readme.md` read
   for anything this plan changed that they don't say yet. Then say it's time for the PR.

As built:

- **Step 1:** `yarn verify:baselines` read as the step says: the bundle's five new chunks
  (`AnimGraphRuntime.js` 17.6 kB, `AnimationEvaluate.js` 5.8, `AnimGraphApi.js` 1.6,
  `AnimationSceneSpawn.js` 0.4, `AnimGraphSeam.js` 0.2), `AnimationSpawn.js` 8.7 → 3.9 kB (the
  evaluator moved out), `animationShowcase.js` +1.7 kB (the graph row), `DynamicCharacter.js` and
  `DynamicCharacterData.js` +0.2 kB each (the motion facts), the main chunk's `app` +1.4 kB; both
  embeds unchanged. The API's new names on `aekasha/animation`, `aekasha/character`,
  `aekasha/debug` (the entity window sections) and `aekasha/schemas`; `api.json` also lists
  `graph/AnimGraphTestRig.ts`' exports (a test helper, as the UI kit's `testing/`). Docs 100 %
  (graph 0 → 137, animation 123 → 140, character 103 → 111, the dynamic controller 57 → 59, debug
  278 → 284). No debug code in the production build or either embed. Recorded with `--update
  --no-build` on the same build; `yarn sbp --profile all --no-build` on it: the diff unchanged,
  all budgets within (app 64, banner 30, uiKit 43; the app's first download 443.8 kB).
- **Step 2:** exported, as one type: `CheckedAnimLayers` on `aekasha/animation`
  (`graph/AnimGraphApi.ts`, with its JSDoc and `@template`s). Exporting `CheckedLayers` as it was
  would have moved the warning to its three helpers (`findLeakedTypes` follows a leaked type into
  the types it names), and inlining it still named them, so the helpers (`StateName`,
  `CheckedMotion`, `CheckedLayer`) are folded into it: a layer's AnimState names bound once by
  `(…) extends infer N extends string` (not distributive), the mapped type still over its type
  parameter. `tsc` (the compile test's `@ts-expect-error` cases all still errors), `yarn test`;
  `yarn hub:build` 21 warnings, none of this plan's (the terrain and input ones from before);
  `api.json` and `docs.json` recorded again (the one export, documented).
- **Step 3:** engine 6.46.0 → 6.47.0 (and the project version), app 1.50.0 → 1.51.0, the toolkit
  a patch, 3.11.0 → 3.11.1 (decided: its only change, the rig JSONs' `$schema` line, adds nothing,
  so the root's rule over D12's minor). `CHANGELOG.md`'s entry `2026-12-11 — p384_animation-graph`
  (Engine, Toolkit, App, Project); `yarn checkVersions --against main` passes; the changelog page
  builds (`yarn hub:build --no-api`).
- **Step 4:** Status `implemented (Phases 1-7)`, `git mv` to `_DONE_p384_animation-graph.md`. The
  references: the epic's and `_DONE_p382`'s `Blocks`, p386's `Related` renamed; p379's `Blocked by`
  dropped; p383's, p385's and p387's `Blocked by` entries moved into their `Related` with their
  notes (what each relies on), p387's keeping p383. The branch name stays where it's the branch
  (the epic's table, p379's Grounding, the changelog). p388 and p421 name no file of this plan. The
  stale forward references: `features/animation/CLAUDE.md` (Later plans: p385's root motion modes
  and locomotion set, p379's channels; `inPlace` until p385's root motion; notifies from code or a
  clip set; a step-time event's `STEP` channel p425's) and `AnimationNotifies.ts`' header. The
  root `CLAUDE.md`'s `animation()` bullet got the graph; `readme.md`'s debug drawer line (a
  graph's AnimStates, the instance's window, entity window sections on `aekasha/debug`) and
  Characters line (the motion facts). The roadmap builds without a warning; `yarn test` passes.

## Open questions

1. ~~Whether a Transition table's conditions are a string expression or structured JSON.~~ Strings,
   G9.
2. ~~Whether a machine can nest.~~ Not for now, G11.
3. ~~Where the app's Facts come from in JSON.~~ `setAnimationFact` only through Phase 4, G12.
4. Whether a per-frame driver of many characters needs an allocation-free way to set Facts:
   `setAnimationFact` takes its value as an argument, and where V8 doesn't inline the call (the
   bench's `full` driver, in Chrome) each double is boxed, 12 B. A handle (a Fact's slot looked up
   once, its values a `Float64Array` the app writes) would make it certain, at the cost of a
   second way to set a Fact; or the docs say "a fact source for many characters" and leave it.
