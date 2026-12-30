Status: in progress | Phases 1-2 implemented
Category: Animation
Epic: p400_procedural-animation-ik-and-ragdoll.md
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

## Grounding (2026-12-30, on `main` after p402's merge, `349274ff`)

What the code has, and where it differs from the scope above:

- **The modifier stage** is as p400's Grounding says, with p401-p402 on it: `ANIM_MODIFIER` (`AnimGraphSeam.ts`) runs 0-7 (`LIMB_CLAMP` 7), so `LOOK_AT` is 8 and `AIM_IK` 9. `applyPoseModifiers` (`PoseModifiers.ts`, 572 lines) dispatches by type; the newer types live in their own modules (`IkModifiers.ts`, `LimbClamp.ts`), so these two go in a new module (`LookAt.ts`, `AimIk.ts`). `MODIFIER_VALUE_COUNT` is 8. A modifier's weight 0 zeroes its `values` and fills its `state` with 0 before it's skipped; `resetPoseModifiers` fills every `state` at a settle. The frame's `dt` is `syncNumbers[SYNC_NUMBER.DT]` (as `FOOT_IK`'s eases read it).
- **Roles:** `BONE_ROLES` has 61 (no eye or jaw, D16). Everything reads it as a list (the rig schema's enum, the role-or-name rule of the IK modifiers, the limits and the gather, the editor's `_dbg__RigEdit.ts` and `_dbg__GuessBoneRoles.ts`): no index is stored, so the three can go after `HEAD`. The MPFB GLB has `eye.L`, `eye.R`, `jaw`, and `neck01`-`neck03`; `mpfbHuman.rig.json` maps `NECK` to `neck01` only.
- **Open question 1 answered by the roles:** the shares are per role, and MPFB's `neck02` and `neck03` aren't roles (between `NECK` and `HEAD`, carried, as `AIM_YAW` carries an unmapped bone between two of its own). So the same defaults hold on the three rigs; MPFB's neck turns in one bone, as UAL's does.
- **The limits:** `HUMANOID_JOINT_LIMITS` has the spine `{ swing: [60, 35], twist: [-40, 40] }` each, `NECK` twist ±50, `HEAD` `{ swing: [65, 35], twist: [-65, 65] }`, nothing for eyes. The twist axis is each bone's length (`writeBoneLengthAxis`: up the spine), so a look's yaw is mostly twist and its pitch swing about x. `getNextRoles` has no eye entry: an eye would take "the line from its parent continued" (the head's origin to the eye: up and forward), not where it looks. The eyes need defaults and a look axis of their own (measured on the GLB in Phase 1).
- **`AIM_YAW`'s input is a Fact expression** (`yaw: 'aimYaw - aimYawOffset'`), not a target; the app writes `aimYaw` and `aimPitch` from `getAimAngles` (the example from the `RIGHT_HAND` role, the default `SPINE_3`). The toolkit graph has no `targets` yet.
- **The figures in the Goal are p386's**, from `hub/pages/techniques/animation-upper-body/guide.md` (the blend 6.8 % ahead above the neutral, 2 % below; measured in Chrome, the Ækasha mannequin standing) and `humanoidLocomotion.animGraph.json` (`aimYawOffset` 0.115 rad in the pistol's three AnimStates, 0 in the rifle's). The pitch points were then moved out to `[-1.445, 0.082, 1.549]`: the pistol's barrel is within 0.5° of `aimPitch` from −60° to 60°, past that up to 5.4° short at the up pose (no pose goes further). So `AIM_IK` closes the residual mostly near the poses' ends, at the yaw (the 6.6° stays in the graph's `aimYawOffset`), on MPFB (its hand misses its sockets, p386) and while the body moves.
- **The rifle has AnimStates but no clips:** the graph's `upper` and `aim` layers have `rifleEquip`, `rifleIdle`, `rifleAim` (its blend points `[-1.571, 0, 1.571]`), but no clip set fills their slots (p404 brings the rifle). `AIM_IK` on the `aim` layer covers both AnimStates by the layer's weight; the rifle's barrel is checked in p404, not here.
- **An item has no sockets of its own.** The pistol (`toolkit/models/props/pistol/`) is an import without a rig JSON, held by `attachToBone(pistol, { instance, socket: 'weaponR' })` on the hand's rig socket (moved between `holsterR` and `weaponR` at the clips' `grip` notifies). Its barrel is along the socket's +z; the example's muzzle flash is at `weaponR` × `(0, 0.064, 0.22)`. What exists for an aim frame: a rig socket on a bone with an offset, and p401's targets: `{ entity, offset }` reads an entity attached to a bone from its `BONE_SOCKET` (bone and offset) in this frame's pose as the modifiers before it left it, and `{ socket | role | bone, offset }` of this instance likewise. So "a socket on the item" becomes one of these (Phase 2 decides; see the proposal there).
- **The examples:** the Armed character example is the scene `exampleArmedCharacter` (`src/app/examples/armedCharacter/`, its runner entry `exampleArmedCharacter` with a `drawn` configuration), so the verification runs `--only exampleArmedCharacter,animationShowcase`. The showcase's front stage is `animationShowcaseUpperBody.ts` (copies without bodies, the pistol aimed at a target ahead through `getAimAngles`). The bench's `toolkit` path is `devTools/bench/animationBenchToolkit.ts`.
- **Tests on MPFB's rig** read its GLB in a `devTools/` test (as `devTools/animation/roboticArmReach.test.ts` does with `devTools/bench/ikSpikeRig.ts`' `readGlbRigAsync`); the engine's own tests use `AnimGraphTestRig.ts`' generated rigs (`humanoidFull`: neck, head and hanging arms, no eyes).

## Phases

### Phase 1: `LOOK_AT` and the roles — done
- The roles, the modifier, the eyes, the ease and `behind`. Tests on the test humanoid (the shares, the limits, behind, the weight's ease) and on MPFB's rig in Node (the eyes).
- Sections:
  1. The roles and the definition: `LEFT_EYE`, `RIGHT_EYE`, `JAW` in `BONE_ROLES` (after `HEAD`), mapped in `mpfbHuman.rig.json`, the editor's role guess, the eyes' look axis and limit defaults (measured on the GLB); `AnimLookAtDef`, the schema, the compile (defaults, problems), the roles' count in the gather, the Graph data tab's fields (the type-checked minimum).
  2. The frame (`LookAt.ts`): the target read, `maxAngle` and `behind`, the eased weight and direction (`state`), the shares down the chain within the limits, the eyes taking the rest; `values`; the tests on `humanoidFull` (an eyed copy) and MPFB's GLB, no allocation.
  3. The draw (D15), the Animation section's line, the docs (`features/animation/CLAUDE.md`).

**As built (section 1, the roles and the definition; 2026-12-30):**

- **The roles:** `LEFT_EYE`, `RIGHT_EYE`, `JAW` in `BONE_ROLES` after `HEAD`; `mpfbHuman.rig.json` maps `eye.L`, `eye.R`, `jaw`; the editor's role guess (`_dbg__GuessBoneRoles.ts`) finds an `eye` word on a side and a `jaw` in the middle, so its test still finds MPFB's committed roles.
- **The eyes' axis, measured on the GLB:** MPFB's `eye.L` / `eye.R` hang from the face helpers `special05.L` / `.R` (not from `head`), have no children, and their bone +y points along the look (8° down, 3° out). The length rule's fallback (the line from the parent) would miss that, so **an eye's length axis is the rig's forward in its rest frame** (`JointLimits.ts`' new `writeRigForwardIn`: +z of the root's space taken into the bone's rest frame; `writeBoneLengthAxis` uses it for a bone mapped `LEFT_EYE` / `RIGHT_EYE`). `LOOK_AT` reads the head's and the eyes' look axes with the same function.
- **The defaults:** `HUMANOID_JOINT_LIMITS`' `LEFT_EYE` / `RIGHT_EYE` `{ swing: [30, 35], twist: [-5, 5] }` (30° up or down about the eye's x, 35° aside about its z, no roll); the jaw free (no default).
- **The definition** (`AnimLookAtDef`, public): `target`, `shares: { spine?, neck? }` (each spine bone 0.1, the neck 0.25, the head the rest; three spine bones and the neck ≤ 1), **`keepChest`** (a layer whose applied weight scales the spine's shares by (1 − it), so an aim layer's crossfade moves the turn from the chest to the neck and head without a pop: the plan's "a gun's chest stays"; a share switched by a Fact would jump), `maxAngle` (100°), `behind` (`'RELEASE'` by default, `'HOLD'`), `blendTime` (0.3 s, the weight's linear ease), **`turnRate`** (degrees a second, default 360: the most the look's direction turns a second), `eyes` (true). The same in the schema (`LOOK_AT_SHAPE`, `satisfies` the type) and on the entry.
- **The compile** (`compileLookAt`): `ANIM_MODIFIER.LOOK_AT` 8; the shared `target`, `maxAngle`, `blendTime`; new `spineShare`, `neckShare`, `chestLayer` (-1), `behind` (`LOOK_BEHIND`: `RELEASE` 0, `HOLD` 1), `turnRate` (radians a second), `hasEyes`. Problems: an unknown target, a share out of 0-1 or the four over 1, an unknown `keepChest` layer, the angle, a negative time, an unknown `behind`, a rate not over 0.
- **The roles' table:** `ANIM_MODIFIER_ROLES.LOOK_AT` `{ required: ['HEAD'], optional: SPINE_1-3, NECK, LEFT_EYE, RIGHT_EYE }` (`LOOK_BONE`'s indices); the gather counts them through the table (no change). The attach's order check (`getLookOrderProblem`): the mapped spine and neck each below the one before, the head below them, each eye below the head. The frame does nothing yet (section 2).
- **The editor:** the Graph data tab's fields (Target, Keep chest, Max angle, Behind, Blend time, Turn rate, Eyes, and a Shares folder writing the object, a default leaving its key out; `SHARE_LABELS`), `LOOK_AT` in the Add list (`target: 'target'`), a target's rename and a layer's rename (`keepChest`) going through it.
- **Tests:** `AnimGraphCompile.test.ts`, `AnimationSchema.test.ts` (the graph's two `LOOK_AT`s, the refusals, the rig's eye and jaw roles), `JointLimits.test.ts` (an eye's axis through a helper parent and a roll, the defaults), `PoseModifiers.test.ts` (the attach on `humanoidFull`, the head alone, the refusals), `_dbg__GraphEdit.test.ts`, `_dbg__AnimationEditorGraphDataTab.test.ts` (every key a field, the shares), `devTools/gather/animation.test.ts` (the roles counted).

**As built (section 2, the frame; 2026-12-30):**

- **`LookAt.ts`** (`applyLookAt`, `createLookAtParts`, `LOOK_STATE`, `LOOK_REST`; `PoseModifiers.ts` makes its `state` (`LOOK_STATE_FLOATS` 6), `limits` (7 records in `LOOK_BONE`'s order, `getRigJointLimits`') and `rest` (the head's and each eye's look axis, `writeRigForwardIn`) at the attach and calls it in the run).
- **The order of a frame:** the weight (its own × its layer's applied weight); the target read (`readIkTarget`) and its direction and distance from the head's origin; `LOOK_ANGLE` its angle from the rig's forward (+z, the visual's, so the drift is in it); on when within `maxAngle` or `HOLD` (then brought onto the cone's edge toward it: straight behind, the side the eased direction is on); the eased direction (`state`'s `DIR_*`) turned toward it by at most `turnRate` × dt (a turn about the up when opposite; set at once the first time); `EASE` linear toward on or off over `blendTime`, the look held while it eases out (unset: eases out from the last direction); the goal the head's look turned toward the eased direction by the weight's share of the yaw and the pitch (so half the weight is half the angle, not a slerp toward a point).
- **The goal's point:** the goal at the target's distance from the head (the eased direction's, `DISTANCE`). **Each bone aims at it from where the head is after the bones before**: a spine's pitch moves the head's origin, and a goal kept as a direction from the start missed by 1.1° at 40° aside and 30° up. The eyes aim at the same point.
- **The shares:** down from `SPINE_1` to `NECK`, each mapped bone turns by its share of what's left (`share / left`: the spine's 0.1 each × (1 − `keepChest`'s layer weight), the neck's 0.25), a yaw about the up then a pitch about the horizontal across the look (the head stays upright: no roll), in the root's space, written as a local rotation; the head takes the rest (1). A bone's turn is held within its joint limit unless the pose had it past already (the clip's pose stays). What a limit leaves goes on to the bones after it, so a stiff neck gives the head more; the head's own limit leaves `LOOK_MISS`.
- **The eyes:** each turned the whole way from its own origin to the point, within its limit; `LOOK_EYE_MISS` the larger of the two, NaN without eyes or with `eyes: false`.
- **`values`:** `WEIGHT` (applied, × the ease), `LOOK_ANGLE` (radians, NaN unset), `LOOK_EASE`, `LOOK_MISS` (the head's look from the point after its turn, radians, NaN when not run), `LOOK_EYE_MISS`.
- **No allocation:** doubles to the helpers go through the module's `numbers` (`INPUT`: the ease's step, the edge's angle, the weight), the ease is written once into the state and read back (assigned on two paths it was boxed), and the eyes' loop runs over indices (an array literal was a new array a frame). Measured with V8's sampling heap profiler on the steady state: nothing left of `LookAt.ts`.
- **Test rig:** `AnimGraphTestRig.ts`' `humanoidEyes` (`humanoidFull` with eyes under the head at ±3 cm, 5 cm up, 8 cm ahead), `HUMANOID_EYES_ROLES`, and `registerGraphTestImport` (an import of any rig, for MPFB's GLB).
- **Tests:** `LookAt.test.ts` (on `humanoidEyes`: the shares at the defaults and given, up and aside with the head upright and straight down, a stiff neck and a stiff head with the miss, `RELEASE` and `HOLD` behind and at a 45° edge (within 1°: the point is aimed at from the moved head), the ease in, held and out, `turnRate`, half the weight, the layer's weight, `keepChest`, the eyes (the rest past a stiff head, `eyes: false`, a rig without eyes), no target, no allocation over 10 000 frames; on MPFB's GLB read in Node with its rig JSON's roles and limits: the head and the eyes on the point within 0.05°, each eye's look along its rest axis).

**As built (section 3, the draw, the section's line, the docs; 2026-12-30):**

- **The draw** (D15, `debug/_dbg__LookAtDebugDraw.ts`' `drawLookAt`, called by `drawModifierDebug` for `LOOK_AT`): the chain from `SPINE_1` to the head (yellow), the `maxAngle` cone about the visual's forward at the head (cyan: a ring and four lines; none at a half turn or more), the head's look (orange), the eased direction it turns toward (violet), the target (a magenta cross), the miss (red: the head's look at the target's distance, to it) and each eye's look as far as the target (orange: they meet on it while the eyes reach). The Draw toggle's hint says so.
- **`_dbg__ModifierDebugDraw.ts` split** (it was 813 lines, and `AIM_IK` adds its own): the parts every type's draw shares moved into `debug/_dbg__ModifierDebugShapes.ts` (`setDrawSpace`, the scratch `p`, `rigToSpace`, `drawScale`, `bonePoint`, `writeCross`, `writeBones`, `writeLegs`, `writeYawRay`, `writeYawArc`, `targetPoint`, `writeMiss`, `writeFrameAxes`, the sizes as `DRAW_SIZE`); the draw module re-exports `ModifierDebugSpace`, so its importers are unchanged. A new type's draw is a module of its own (Phase 2's `AIM_IK` too).
- **The Animation section's line** (`formatLookAt`): "weight 0.80 · ease 0.80 · target 45.0° off forward · head misses 2.0° · eyes 0.0°" (", held at the edge" past `maxAngle` with `HOLD`; "target unset, easing out"), at weight 0 "its target look is unset", "let go: target 150.0° off forward, past 100.0°" (`RELEASE`) or "skipped (weight 0)".
- **The docs:** `features/animation/CLAUDE.md` (the files, the roles, a `LOOK_AT` entry under Pose modifiers, the eyes' length axis and limits under Joint limits, the section's line, the draw and the shapes module) and `debug/editor/CLAUDE.md` (the Graph data tab's `LOOK_AT` fields and renames).
- **Tests:** `LookAt.test.ts`' draw (the chain, the cone's 52 segments at 60°, the head's look along its axis, the eyes' looks onto the target, the eased direction, the target's cross and the miss at the modifier's `LOOK_MISS`), `_dbg__AnimationSection.test.ts` (the row unset, looking 30° aside with no miss, let go at 150°).

### Phase 2: `AIM_IK` — done
- The modifier and its tests (the barrel on the point within 0.1° after `AIM_YAW` and the pitch blend; the correction's clamp; an item moved by its socket). Measured in the engine: the barrel's error on the pistol's whole pitch range before and after, on all three rigs.
- **Decided (the user, 2026-12-30):** the aim frame is a target of the graph the app sets once, `barrel`, to the held item: `setAnimationTarget(hero, 'barrel', { entity: pistol, offset: muzzle })` (or `{ socket: 'weaponR', offset }`), the barrel along its +z. It reuses p401's reads (an attached entity from its socket in the pose as `AIM_YAW` left it), follows the item between sockets by itself, and an item on a bone outside the chain (the holster on the hips) or a world target gives no correction (weight 0).
- Sections:
  1. The definition: `AnimAimIkDef` (`target` the aim point, `barrel` a `TRANSFORM` target, `maxCorrection`), the schema, the compile (`ANIM_MODIFIER.AIM_IK` 9, defaults, problems), the roles (`AIM_YAW`'s), the Graph data tab's fields, the Add list and the target renames (the type-checked minimum; the frame does nothing yet).
  2. The frame (`AimIk.ts`): the barrel read with the bone it hangs from, the chain's check, the residual (yaw and pitch), the shared turn repeated until the barrel is on the point, the clamp, the weight; `values`; tests on the test humanoid (an item attached to the hand, a socket target, after `AIM_YAW` and a pitch, the clamp, the item moved to the hips, the weight, no allocation).
  3. The draw, the Animation section's line, the measurement (the barrel's error over the pistol's pitch range before and after, on the three rigs), the docs.

**As built (section 1, the definition; 2026-12-30):**

- **The definition** (`AnimAimIkDef`, public, on the entry): `target` (the aim point, any target's position), `barrel` (a `TRANSFORM` target: its position the muzzle, its +z the barrel), `maxCorrection` (degrees, default 10), `weight`, `layer`. The same in the schema (`AIM_IK_SHAPE`, `satisfies` the type).
- **The compile** (`compileAimIk`): `ANIM_MODIFIER.AIM_IK` 9; `target` the shared key; new `barrelTarget` (-1 for another type); the correction in the shared `maxAngle` (radians). Problems: an unknown target or barrel, a `POINT` barrel ("a barrel's direction is a TRANSFORM's rotation"), the barrel the aim point's own target, the angle out of 0-180°.
- **The roles:** `ANIM_MODIFIER_ROLES.AIM_IK` is `AIM_YAW`'s (`SPINE_1` required, `SPINE_2`, `SPINE_3` optional), so the attach's spine order check and the gather's count take it with no change; no `state`.
- **The editor:** the Graph data tab's Target, Barrel (a select of the graph's targets) and Max correction; `AIM_IK` in the Add list (`target: 'target'`, `barrel: 'barrel'`); a target's rename renames a barrel too.
- **Tests:** `AnimGraphCompile.test.ts`, `AnimationSchema.test.ts`, `PoseModifiers.test.ts` (the attach, the refusals), `_dbg__GraphEdit.test.ts`, `_dbg__AnimationEditorGraphDataTab.test.ts` (every key a field), `devTools/gather/animation.test.ts` (the roles counted).

**As built (section 2, the frame; 2026-12-30):**

- **The bone a target hangs from:** `readIkTarget` writes `ikTarget[IK_TARGET.BONE]` (new, `ikTarget` 8 floats): the bone of this instance a read came from (a bone target of this instance, or an entity attached to one of its bones; exactly the reads already in the rig's space), -1 otherwise (a world place, a free entity, another instance's bone).
- **`AimIk.ts`** (`applyAimIk`, called by `applyPoseModifiers`): the weight (its own × its layer's applied weight); the aim point read once; the barrel read (`readBarrel`: its position the muzzle, its rotation's +z the direction) and refused unless it hangs from `SPINE_1` or a bone below it (the holster on the hips, a world place, a free entity: weight 0); the error (`writeError`: the yaw about the up, the pitch, the whole angle from the barrel to the direction from the muzzle to the point; none with the point at the muzzle).
- **The turn:** the rotation that takes the barrel's direction onto that one, as one axis and angle in the root's space (as built in section 2 the pitch about the horizontal across the barrel then the yaw about the up; section 3's measurement changed it to the shortest arc, below), split evenly over the mapped spine bones (`AIM_YAW`'s way, each local rotation against its parent's from before the pass, so the shares add: the chest, the arms and the item turn by the whole of it, the hips and legs not at all). The muzzle moves as the spine turns, so the barrel is read again and the turn repeated: at most 4 passes (`MAX_PASSES`), until the error is under 1e-5 rad. Each pass leaves about the muzzle's distance from the spine over the point's of the last one's error (0.5 m from a point 5 m away: a tenth). The passes' angles together are at most `maxCorrection` (a sum: a bound on the whole turn).
- **The weight under 1:** each spine bone's local rotation nlerped from the pose's toward the solve's, with the IK modifiers' `keepRotations` / `blendRotations` (now exported from `IkModifiers.ts`, skipping an unmapped bone's -1).
- **No ease of its own** (as `AIM_YAW`): it eases with its layer. The aim point cleared while the layer is on drops the correction at once (at most `maxCorrection`, after the coarse aim usually under 1°).
- **`values`:** `WEIGHT` (applied), `AIM_ERROR`, `AIM_ERROR_YAW`, `AIM_ERROR_PITCH` (before the turn, radians, positive left and up), `AIM_CORRECTION` (the angle the barrel's direction turned by) and `AIM_MISS` (after, before the weight's blend); NaN while not run.
- **Tests:** `AimIk.test.ts` on `humanoidFull`, an item attached to the right hand (the muzzle 12 cm ahead of the wrist, its barrel turned 2° left and 1.5° down in the hand): the barrel on a point within 0.01°, the error's parts and the correction, the spine's even shares, the hips and feet kept; after an `AIM_YAW` turning the chest 40° on the aim layer, the rest closed within 0.1° (the coarse turn alone misses by over 2°); `maxCorrection` (10° of a 25° error, 40 reaching it); the item holstered on the hips (weight 0, the chest as the clip) and drawn again; a socket target `{ role: 'RIGHT_HAND', offset }`; a world barrel and a free entity (weight 0); half the weight and a quarter of the layer's (the chest's turn in proportion); the aim unset; no allocation over 10 000 frames.

**As built (section 3, the draw, the section's line, the measurement, the docs; 2026-12-30):**

- **The turn is the shortest arc** (`writeShare`: the axis barrel × the direction to the point, the angle `atan2(|axis|, dot)`), not a pitch then a yaw. The measurement found the split's flaw: near vertical a small error has a large yaw (−35° to −41° of the error's yaw at ±80° of pitch), so the yaw about the up swung the barrel round the spine, the passes overshot and summed up `maxCorrection` (1.8-2.4° left at ±80°, 32 passes no better). With the shortest arc every pitch lands within 0.007°. The barrel can roll a little about itself on a large correction; within 10° it doesn't show.
- **The draw** (`debug/_dbg__AimIkDebugDraw.ts`' `drawAimIk`, from `drawModifierDebug`): the spine, from the muzzle the barrel before the turn (violet: what the coarse aim left, `AIM_STATE.START_*`) and now (orange, as far as the point), the point's cross and the miss (red); from the modifier's `state` (`AIM_STATE`: the muzzle, the direction, the start, `HAS_BARREL`), nothing when the barrel wasn't read. Its Draw hint in the section.
- **The section's line** (`formatAimIk`): "weight 1.00 · barrel 3.6° off (3.0° left, 2.0° down) · turned 3.6° · misses 0.0°", ", at the max" past `maxCorrection`; at weight 0 why: its target or barrel unset, its layer out, or its barrel not on a bone its spine turns. `formatYawPitch` names a direction only past 0.05°.
- **The animation editor's IK targets on a rig socket** (so `AIM_IK` can be previewed without an item; the review's go-ahead): a target's On select (the stage, or a socket of the model's rig JSON), on a socket an Offset and an Offset turn after the socket's own (`composeOffset`), written as `{ bone, offset }` once per graph instance or after a change; `SandboxTarget` gains `socket` and `offset`; its point drawn where it was last read, not grabbed.
- **The measurement** (an opt-in Vitest block in `AimIk.test.ts`, `AEK_AIM_IK_RIGS=1 npx vitest run src/_engine/features/animation/graph/AimIk.test.ts -t toolkit --silent=false`, about 4 s, since a dev tool may import only the engine modules `devTools/engineImports.test.ts` lists): each toolkit humanoid's GLB read in Node with its rig JSON, the toolkit graph with an `AIM_IK` after its `AIM_YAW` (layer `aim`, 10°), the pistol at `weaponR` with the example's muzzle, the Facts from `getAimAngles` at `RIGHT_HAND`, a point 6 m from `SPINE_3`, standing. The barrel's error before → after (degrees):

  | pitch | Ækasha | UAL | MPFB |
  | ---: | ---: | ---: | ---: |
  | −80° | 6.32 → 0.000 | 6.32 → 0.002 | 6.47 → 0.001 |
  | −60° | 3.26 → 0.001 | 3.26 → 0.000 | 3.35 → 0.001 |
  | −40° | 1.19 → 0.000 | 1.19 → 0.000 | 1.29 → 0.000 |
  | −20° | 0.68 → 0.000 | 0.68 → 0.000 | 0.77 → 0.000 |
  | 0° | 0.86 → 0.000 | 0.86 → 0.000 | 0.96 → 0.001 |
  | 20° | 0.72 → 0.000 | 0.73 → 0.000 | 0.86 → 0.001 |
  | 40° | 1.37 → 0.001 | 1.36 → 0.001 | 1.57 → 0.001 |
  | 60° | 3.49 → 0.003 | 3.48 → 0.003 | 3.74 → 0.004 |
  | 80° | 6.61 → 0.007 | 6.59 → 0.006 | 6.89 → 0.007 |

  The barrel is over the point at every pitch (the error's pitch −0.2° to −2.1°: the Facts are the wrist's, the muzzle 22 cm ahead and 6 cm up), its yaw part grows toward the steep ends (−35° to −41° of yaw at ±80°, where a degree of azimuth is a small angle). The turn is about 88 % of the error (5.7° of 6.3°): the muzzle's move with the spine closes the rest. So the default 10° covers the pistol's whole range with room for a clip's own wander; `AIM_IK` takes the coarse aim's last 1-7°.
- **Docs:** `src/_engine/features/animation/CLAUDE.md` (the files, `IK_TARGET.BONE`, `AIM_IK`'s entry with the figures and the sweep's command, the section's line, the draw), `debug/editor/CLAUDE.md` (the Graph data tab's fields and renames, the IK targets on a socket). The Hub is Phase 4's.
- **Tests:** `AimIk.test.ts` (a barrel pitched 80° down and up in the hand, a point 4° aside: the shortest turn; the draw; the sweep), `_dbg__AnimationSection.test.ts` (the row), `_dbg__AnimationEditorIk.test.ts` (a socket target written as a bone and offset, its point), `_dbg__AnimationEditorTargetItems.test.ts` (the socket's fields shown and the stage's hidden), `_dbg__AnimationEditorStore.test.ts` (the parse).

### Phase 3: The toolkit graph, the example and the showcase
- The graph's two targets, the example's laser and look, and the animation showcase's front stage.
- **Found at the start (2026-12-30):** the pistol's shot kicks its barrel 11° on average and its reload tips it 36° (p386, kept on purpose); an `AIM_IK` on the aim layer would turn up to its 10° of that back. And a `LOOK_AT` through the tumble, the roll and the get-ups would pull the head against their clips. Both need a gate that eases: a modifier's weight applies at once, so `!fullBody` or a Var would pop. Hence **`weightBlendTime` on every pose modifier** (a layer's key, the same meaning: its applied weight follows its value linearly, default 0 at once), additive.
- **Open question 2 answered:** `AIM_IK` doesn't replace `AIM_YAW`; it runs after it (the coarse turn stays the crowd's cheap path, and `AIM_IK` takes the last 1-7°).
- Sections:
  1. The modifiers' `weightBlendTime`: the definitions (every type), the schema, the compile (`weightRate`), the run (the applied weight eased per modifier, skipped at an applied 0, a settle at its value), the Graph data tab's field; tests.
  2. The toolkit graph: its targets `lookAt` (`POINT`), `aim` (`POINT`) and `barrel` (`TRANSFORM`); a Var `aimHold` (true in the guns' idles, false in their shots and reloads); an `AIM_IK` (`layer: 'aim'`, weight `aimHold`, eased) and a `LOOK_AT` (`keepChest: 'aim'`, weight `!fullBody`, eased) after the `FOOT_IK` (its pelvis drop moves the muzzle), before the `LIMB_CLAMP`; its description; the graph's tests, the `AIM_IK` sweep on the graph's own modifier.
  3. The Armed character example: `barrel` set once to the pistol with its muzzle, `aim` to the aim point each frame (the barrel exactly on it: a laser line from the muzzle), the head looking at a second target; its runner configuration and baseline.
  4. The animation showcase's front stage (the upper body block's pistols and looks; the locomotion row's pistol copies' `aim`), `yarn verify:scenes --only exampleArmedCharacter,animationShowcase`, the bench's `toolkit` path for the cost, the docs.

**As built (section 1, the modifiers' `weightBlendTime`; 2026-12-30):**

- **The definition:** `weightBlendTime?: number` (seconds, default 0) on all ten modifier types, after `weight`; the schema's `modifierWeightBlendTime` (non-negative) on each shape.
- **The compile:** `CompiledAnimModifier.weightRate` (1 / the time, Infinity at once); a negative time is "a blend time is 0 or more seconds" (the layer's message).
- **The run:** `AnimModifierInstance.applied` (one slot, NaN at the attach): `applyPoseModifiers` writes the clamped value into `values[WEIGHT]`, eases `applied` toward it at `weightRate` × the frame's `dt` (`syncNumbers[DT]`; at once without a time or while NaN), then `values[WEIGHT]` is the applied weight, and the skip (values zeroed, `state` cleared) comes only at an applied 0. `resetPoseModifiers` (a settle, an animation LOD's advance) sets it to NaN: its value at once. Each step a store into the typed array, never a double merged in a local.
- **The editor:** the Graph data tab's Weight blend time (s) after Weight, for every type; a type changed keeps it with the weight and the layer.
- **Tests:** `PoseModifiers.test.ts` (an `AIM_YAW` eased off over a second at 0.25 s a frame, skipped at 0, back to a half weight and no further, a settle at its value; without a time at once), `AnimGraphCompile.test.ts` (`weightRate`, the problem), `AnimationSchema.test.ts`. `yarn test` passes.

**As built (section 2, the toolkit graph; 2026-12-30):**

- **`humanoidLocomotion.animGraph.json`:** `targets` (after `syncGroups`) `lookAt` and `aim` (`POINT`), `barrel` (`TRANSFORM`); the Var `aimHold` (`BOOL`), written beside `aimOn` by every `upper` AnimState: true in `pistolIdle` and `rifleIdle`, false in the rest (the draws, the holsters, the shots, the reloads, the carries, `holstered`); after the `FOOT_IK`, before the `LIMB_CLAMP`:
  - `AIM_IK`: `layer: 'aim'`, `weight: 'aimHold && !hitOn'` (a hit's lean on the gun stays too), `weightBlendTime: 0.1`, `target: 'aim'`, `barrel: 'barrel'`, the default 10°.
  - `LOOK_AT`: `weight: '!fullBody && !gestureOn && !hitOn'` (at weight 1 the head points at the target, so a nod or a head hit would be held still), `weightBlendTime: 0.2`, `target: 'lookAt'`, `keepChest: 'aim'`, the rest at the defaults (eyes on: MPFB's).
  - The description says so after its `AIM_YAW` sentence. Both are at weight 0 until an app sets the targets: no scene's pose changes in this section.
- **`LOOK_AT` unset costs nothing:** with its target's source `NONE` and its ease at 0 it returns before building its chain's transforms (`LookAt.ts`), since every character on the toolkit graph now carries one. `AIM_IK` off the gun is skipped by its weight (`aimHold` 0).
- **The shot's kick, measured** (`AimIk.test.ts`' sweep, its second test, the same command): level at 6 m, one `fire`, the barrel's angle from its aim before the shot, frame by frame. Peak with the graph's `AIM_IK` 16.3°, without one 15.7°, with one always on (weight 1, no ease) 7.0°, on all three rigs (within 0.15°). The first frame shows the 0.1 s ease out (11.8° against 14.0° at 67 ms); after the clip's kick the coarse aim's residual (0.7°) until the clip ends, closed 0.1 s after it.
- **The sweep** runs on the graph's own `AIM_IK` (its helpers `readSweepRigAsync`, `aimPistolAsync`); the pitch table is Phase 2's to the hundredth.
- **Tests:** `devTools/animation/humanoidLocomotionGraph.test.ts` (the order, the targets, `aimHold` per `upper` AnimState, each weight's gates, `keepChest`, the eases), `AimIk.test.ts`' sweep (opt-in). `yarn test` passes.

### Phase 4: Hub
- Aiming (`AIM_IK`, the figures), Pose modifiers (`LOOK_AT`), the Armed character example's page.

### Phase 5: Versions, changelog, done

## Verification

- `yarn test`; `yarn verify:scenes --only exampleArmedCharacter,animationShowcase` (the baselines updated where the barrel moves); the bench's `toolkit` path for the cost.

## Open questions

1. ~~`LOOK_AT`'s default shares on the UAL rigs (three spine bones) against MPFB's (three neck bones).~~ Grounding: the shares are per role, and MPFB maps one neck bone (`neck01`; `neck02`, `neck03` are carried), so one set of defaults.
2. Should `AIM_IK` replace `AIM_YAW` in the toolkit graph? It could, but `AIM_YAW` alone is the cheap path for crowds.
