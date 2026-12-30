Status: in progress | Phase 1 started
Category: Animation
Epic: p400_procedural-animation-ik-and-ragdoll.md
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
- **Grounding (2026-12-31, on `main` after p404's merge, `90ab924d`; the branch `p405_secondary-motion-springs-and-lean` at it):**
  - **The modifier stage as p401-p404 left it.** A type is a name in `AnimModifierDef` (`AnimGraphTypes.ts`), a shape in `AnimationSchema.ts` (`satisfies` the type), a number in `ANIM_MODIFIER` (`AnimGraphSeam.ts`: `HAND_IK` is 10, so `SPRING_CHAIN` is 11 and Phase 2's `JIGGLE` 12), its keys compiled by `compileAnimModifiers` into `CompiledAnimModifier` (`PoseModifierCompile.ts`, 777 lines: a type with many keys gets a compile module of its own, as `HandIkCompile.ts`), its bones and scratch made by `createPoseModifiers` (`PoseModifiers.ts`, 702 lines; bones by role or name through `IkModifiers.ts`' `createIkModifierParts` for the IK types), run in `applyPoseModifiers`' dispatch. `AnimModifierInstance` already has every slot a spring needs: `state` (kept frame to frame, `fill(0)` at a settle, an animation LOD's off-screen advance and at weight 0), `solve` (settings written at the attach), `rest`, `limits` (joint limit records in a path's order) and `values` (8 slots).
  - **`CHAIN_IK`'s attach is the spring's:** `from` / `to` by role or name, the path from `to` up to `from` (at most `MAX_IK_CHAIN` 64), its tip a point in `to`'s frame or a rig socket on it, its limits the rig's (`getRigJointLimits`: the rig JSON's `limits` over `HUMANOID_JOINT_LIMITS`; a rig without roles or limits, the tentacle's, all free).
  - **Points back into rotations is FABRIK's forward pass** (`PoseIK.ts`' `solveFabrik`): each bone turned the shortest way onto its segment toward the next point, its twist kept, limited by its record (`turnLink`), the next point placed where the limited bone puts it. The spring's output is that pass on the simulated points, once; it's extracted, not written again.
  - **The world:** `FootModifiers.ts`' `writeVisualFrame` (exported, `LimbClamp.ts` and `HandWall.ts` use it) gives the rig's space in the world (the root's world matrix × the presentation: the mount, the drift, the tilt) and its inverse, so the spring simulates in the world (the body's motion is its inertia) and comes back into the rig's space.
  - **The clock:** `syncNumbers[SYNC_NUMBER.DT]` at the modifiers is the instance's own advance: the frame's delta × the debugger's time scale, 0 paused, the debugger's step, **plus the frames an animation LOD held** (`takePendingAdvance`), so a spring can see several frames' worth at once; an off-screen advance poses nothing and resets the modifiers at the next pose (`wasAdvanced`).
  - **Gravity** without physics: `getConfig().physics?.gravity` (`AppConfig`, what the physics world is made with; `CharacterFacts.ts` and the editor's body read it so), default (0, −9.81, 0).
  - **The teleport rule** (`FOOT_LOCK`'s): a move over min(1 m, 25 m/s × dt) in a frame.
  - **The test rig's chain** (`AnimGraphTestRig.ts`' `chain`: `base` at the root's origin, `link1`-`link4` 0.25 m up +y each, no roles, the clip `still`) is the spring's test rig, as it is `CHAIN_IK`'s.
  - **The tentacle** (`devTools/blender/tentacle.py`): `root` (the body) → `tentacle_01` … `tentacle_12`, straight up from 0.25 m, 0.125 m a bone, roll 0 (X bends it forward, Z to the side); `tentacle_12` has no child, so its length is its segment continued. No rig JSON: no roles, no limits (Phase 3 writes one if it needs limits).
  - **The editor's Graph data tab** (`_dbg__GraphDataModifierSpecs.ts`: field kinds `text`, `select`, `number`, `pair`, `value`, `switch`, `names`) has no field for a list of objects; its test (`_dbg__AnimationEditorGraphDataTab.test.ts`) wants every key a field.
- **Decided (2026-12-31), the design:**
  - **The fixed rate** (open question 1): the spring steps at a fixed rate (`rate`, default 60 Hz) from an accumulator, so its steps are the same whatever the frame rate and its screenshots stable. **The shown pose is the last step advanced by the accumulator's remainder in a step not kept** (the chain at the frame's time at any rate): at 144 Hz a 60 Hz step lands on every second or third frame, and an interpolation between the last two steps would show the chain a step late in the world, its first bone tipped back by the body's speed × 1/60 s (33° on the tentacle's 0.125 m bone at 5 m/s). The pose's points over a frame's steps are lerped between the last frame's and this one's.
  - **`SPRING_CHAIN`** (`AnimSpringChainDef`): `from`, `to` (a role, else a bone name, as `CHAIN_IK`'s: the path from `to` up to `from`; `from`'s origin stays on the pose, every bone of the path swings, `from`'s parent doesn't); `tip?` (`CHAIN_IK`'s: a point in `to`'s frame or a rig socket on it; default `to`'s first child's rest place, else its own segment continued: its rest translation from its parent, in its own frame; a chain with neither is refused: no length to swing); `stiffness?` (0-1, default 0.1: each step each point pulled toward the place the clip gives it from the simulated point before it, the clip's segment carried by the chain, by `1 − (1 − stiffness)^(step × 60)`: a bending stiffness, 0 hangs, 1 is the clip); `damping?` (0-1, default 0.1: the share of the points' velocity lost a 1/60 s step, the same way); `gravity?` (default 1: × the app's gravity); `wind?` (`{ x?, y?, z? }`, each a number or a value: a Fact's, a Var's or an expression, read each frame; m/s² in the world; p427's weather writes the Facts); `radius?` (metres, default 0: the chain's thickness against its colliders); `colliders?` (`[{ bone, end?, radius, offset? }]`: a sphere at `bone`'s origin + `offset` (rig units in its frame, as a tip), or with `end` a capsule from there to `end`'s origin; bones by role or name; radii metres in the world); `rate?` (Hz, 10-240, default 60). Its weight: its own × its layer's applied weight (the IK modifiers' way), the rotations nlerped from the pose's under 1 (`keepRotations` / `blendRotations`).
  - **The step** (at the rate, in the world): the first point on the pose's; each other point's verlet move (its velocity × the damping's keep, plus gravity × the scale and the wind × the step²); then from the first point out (follow the leader) each pulled by the stiffness toward the point before it + the clip's segment, then put at its segment's length from the point before it (the pose's length in the world, so a scaled visual's); then the colliders (each point pushed out of every collider by its radius + the chain's) and the lengths again (section 3 settles the passes).
  - **The rotations:** the shown points into the rig's space, then FABRIK's forward pass on them (`alignChainToPoints`, `PoseIK.ts`, the forward loop `solveFabrik` keeps calling), each bone within its joint limit (the rig's, by role or name). The limits act on the shown pose only: the points aren't moved back by them, so a joint at its limit holds while the chain swings past and leaves it when the chain comes back.
  - **The resets** (its `state` cleared, the next frame starting from the pose at rest): a settle and an animation LOD's off-screen advance (`resetPoseModifiers`), weight 0 (`applyPoseModifiers`' skip), and a teleport (the first point moved over min(1 m, 25 m/s × dt) in a frame). A held frame's or a hitch's long `dt` is stepped through, at most 0.25 s of it (15 steps at 60 Hz; the rest dropped).
  - **Its slots:** `solve` (the settings: gravity × its scale, the stiffness and damping as given, the step, the radius, the tip, the colliders' bones, ends, radii and offsets); `state` (whether it has one, the accumulator, and per point its place, its last place and the pose's place last frame; per collider its two ends last frame); `bones` the path, `chain` the path's and the colliders' bones with their ancestors. `values`: `WEIGHT`, `SPRING_STEPS` (the steps this frame), `SPRING_OFFSET` (the shown tip from the pose's, metres in the world), `SPRING_HITS` (the points a collider pushed in the last step), `SPRING_RESET` (1 the frame it started afresh).
  - **The editor:** the scalar keys as fields; `wind` as three value fields; `colliders` JSON only (section 1 settles how the tab shows it).
  - Nothing allocates, no double crosses a call (`numbers`, `solve`, `state`), as every modifier's.
- **Sections:**
  1. **The definition:** `AnimSpringChainDef` (in `AnimModifierDef`), its schema, its compile (`SpringChainCompile.ts`: the keys, their defaults and problems), `ANIM_MODIFIER.SPRING_CHAIN` 11 and the `SPRING_*` values, the attach (the path, the tip, the limits, gravity, the colliders' bones into `solve`; the state's size), the gather (its roles, its rigs for the limits, a tip's socket), the editor's fields and its Add list (the frame does nothing yet).
  2. **The frame** (`SpringChain.ts`): the fixed-rate steps, the remainder's step, the pose's points lerped, gravity, damping, wind, the stiffness and the lengths, the rotations (`alignChainToPoints` extracted from FABRIK, its results unchanged), the weight, the resets, `values`; tests on the test chain (hanging under gravity, back to the pose by its stiffness, the damping, the wind, a teleport, a settle, weight 0, a moving root at 30 and 144 Hz frames within a tolerance, an animation LOD's held frames, a limit, no allocation).
  3. **The colliders:** spheres and capsules, the chain's radius, their ends lerped over a frame's steps, `SPRING_HITS`; tests (a sphere and a capsule kept out, a collider moving into a resting chain).
  4. **The debugger and the docs:** the draw (the points, the pose's chain, the colliders), the Animation section's line, `features/animation/CLAUDE.md` and the editor's.

**As built (section 1, the definition; 2026-12-31):**

- **The types** (`AnimGraphTypes.ts`, both on `aekasha/animation`): `AnimSpringChainDef` as decided, in `AnimModifierDef`, and `AnimSpringColliderDef` (`bone`, `end?`, `radius`, `offset?`).
- **The schema** (`AnimationSchema.ts`): `SPRING_CHAIN_SHAPE` and `SPRING_COLLIDER_SHAPE` (`satisfies` the types; `wind` a strict object of three optional number-or-string values), in the modifiers' union. The JSON Schema (`.schemas/animGraph.schema.json`) written again by the gather.
- **The compile** (`SpringChainCompile.ts`' `compileSpringChain`, from `compileAnimModifiers`): `ANIM_MODIFIER.SPRING_CHAIN` 11; `boneNames` `[from, to]` and the tip through `CHAIN_IK`'s keys (its tip's compile moved into `compileTip`, both types'); its own keys into `CompiledAnimModifier.spring` (`CompiledSpringChain`: the stiffness and damping as given, the gravity's scale, the wind's constants and value slots (a number a constant, a name or an expression a slot, read each frame), the radius, the step 1 / rate, the colliders with their bones' names as given), null for another type; `SPRING_CHAIN_DEFAULTS` (0.1, 0.1, 1, 0, 60). `ANIM_MODIFIER_ROLES.SPRING_CHAIN` empty, as `CHAIN_IK`'s (its bones are `boneNames`). Problems: a share out of 0-1, a gravity, a wind push or an offset not a number, a wind value not a number Fact or Var (or a broken expression), a negative radius, a rate out of 10-240, a collider's empty bone, a capsule from a bone to itself, a radius not over 0. `PoseModifierCompile.ts` is 805 lines with it.
- **The values** (`AnimGraphSeam.ts`): `MODIFIER_VALUE.SPRING_STEPS` 1, `SPRING_OFFSET` 2, `SPRING_HITS` 3, `SPRING_RESET` 4, documented; nothing writes them yet.
- **The attach** (`SpringChain.ts`' `createSpringChainParts`, from `createPoseModifiers`' branch `createSpringChain`): `IkModifiers.ts`' `createChainParts` (exported for it, with `findBone`) gives the path, the limits in the path's order and a point or socket tip; without one the default tip (`writeDefaultTip`: `to`'s first child's rest translation, else `to`'s own rest translation from its parent taken through its rest rotation's inverse into its own frame; a length under 1e-6 refuses the graph, "its end … has no child and no length of its own: give it a tip"). `solve` (`SPRING_SOLVE`: the gravity, `getConfig().physics?.gravity` (default (0, −9.81, 0)) × the scale, read once at the attach; the stiffness, damping, step, radius, tip, the colliders' count, then `COLLIDER_FLOATS` 6 a collider, `SPRING_COLLIDER`: its bone, end (-1 a sphere), radius and offset). `state` zeroed (`SPRING_STATE`: `HAS_STATE`, `ACCUMULATOR`, then `POINT_FLOATS` 9 a point for the path's bones and the tip, `SPRING_POINT`: the place, the last step's place, the pose's place last frame; then `COLLIDER_END_FLOATS` 6 a collider, from `getSpringCollidersAt(bones)`). `chain` the path's and the colliders' bones with their ancestors. A collider's bone or end the rig lacks refuses the graph ("its colliders[0] names the bone …").
- **The gather** (`devTools/gather/animation.ts`): its `from`, `to` and colliders' bones counted as an IK modifier's (roles required, names checked against the import's manifest), its tip socket as a `CHAIN_IK`'s ("which a CHAIN_IK's or a SPRING_CHAIN's tip names"), and its scene lists the rigs (`hasIkModifier`: the limits).
- **The editor** (`_dbg__GraphDataModifierSpecs.ts`, `_dbg__GraphDataModifierItems.ts`, `_dbg__GraphEdit.ts`): the hint; From bone and To bone (text), Tip (`x, y, z` or a socket, `getTipSpec`, shared with `CHAIN_IK`), Stiffness, Damping (0-1), Gravity, Radius (m), Rate (10-240 /s), each its default the compile's; a Wind folder (Wind x, y, z: value fields, `WIND_LABELS`; each edit the whole `wind` object, empty or 0 leaving an axis out, none the key); a Colliders row, read-only ("a capsule LEFT_UPPER_LEG to LEFT_LOWER_LEG (0.08 m) · …", edited in the JSON). Added from the Add list as `{ from: 'SPINE_1', to: 'HEAD' }`.
- **Tests:** `AnimGraphCompile.test.ts` (the defaults, every key, the wind's constant, slot and expression, a socket tip, every problem), `AnimationSchema.test.ts` (three springs in the full graph; the shares out of 0-1, a rate out of 10-240 and a collider without a radius refused), `SpringChain.test.ts` (the attach on the test chain and the full humanoid: the path, free limits, the settings, the state's size, the default tip by child and by the segment continued through a turned rest rotation, a point and a socket tip, the app's gravity × the scale, the colliders by role and name in the chain's mesh, each refusal), `devTools/gather/animation.test.ts`, `_dbg__AnimationEditorGraphDataTab.test.ts` (every key a field, the wind's labels). `yarn test` (8238 tests), lint, `tsc` and `tsc -p hub` pass; the docs ratchet stays at 100 %; `yarn gatherAppData` passes, the generated data unchanged.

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

1. A fixed rate (deterministic between frame rates, the screenshots stable) against the frame's `dt` (cheaper). **Settled (Phase 1):** a fixed rate, the shown pose the last step advanced by the remainder (Phase 1's Decided).
2. Which toolkit model shows `JIGGLE` best without adding an asset: the lantern's swing on its socket?
