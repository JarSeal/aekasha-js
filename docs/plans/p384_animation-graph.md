Status: draft | not-implemented
Category: Animation, Characters
Epic: p380_animation-epic.md
Blocked by: p382_skinned-import-and-pose-evaluator.md (the evaluator and player)
Blocks: p385_humanoid-locomotion-set.md, p386_upper-body-overlays.md, p387_animation-graph-editing.md, p383_animation-editor-view.md (its Phases 5-6)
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

## Decisions

- **G1. The facts contract** (p380 D7), optional fields on the controller's `state`:
  - `lastIntent`: the last step's `{ moveX, moveZ, moveForward, turn, run, crouch }` before the
    clear.
  - `events`: a small ring of step-stamped events (`TAKE_OFF`, `LAND` with its vertical speed,
    `STATE_ENTERED` with the state), read by the graph since its last frame.
  - `yawRate` (smoothed `angularVelocity.y`).
  Written in the tick, no allocation; the path hashes don't change (nothing the body reads).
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

### Phase 1: The facts contract (G1)

The fields in `DynamicCharacterData.ts`, written by the tick, the clear in `CharacterIntent.ts`
copying into `lastIntent` first; tests; the gym's, top-down and course path hashes unchanged
(`yarn verify:scenes`); the Character state window shows them (its `state` folder already does).
p421's open question 4 points here.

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
the Characters page's link; `features/animation/CLAUDE.md`'s sections.

### Phase 7: Versions

Engine minor; mark done.

## Open questions

1. Whether a Transition table's conditions are a string expression (short to write, parsed once) or
   structured JSON (easier for p387's editor to show); maybe both, the editor writing the string.
2. Whether a machine can nest (a "locomotion" AnimState holding its own machine), or layers and
   Phrases cover it.
3. Where the app's Facts come from in JSON (a fact naming a component field?) or only through
   `setAnimationFact`.
