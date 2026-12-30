Status: in progress | Phase 1 implemented
Category: Animation, Toolkit
Epic: p400_procedural-animation-ik-and-ragdoll.md
Related: `src/_engine/features/animation/CLAUDE.md` (Bone sockets; the toolkit graph's upper layers, stances and carries), `hub/pages/features/animation/guide.md` (Bones: sockets and attachments; Humanoid locomotion's A rifle of your own), the Armed character example (`src/app/examples/armedCharacter/`), `src/toolkit/animations/CREDITS.md`, `.claude/skills/blender-assets/SKILL.md` (the rifle prop)

# Hand IK, Grips and the Rifle Stance — Plan

## Goal

Hands where they hold things:

- the off hand on a two-handed weapon's grip;
- a hand on a carried item's handle;
- a hold fitted to a rig whose clips were made for another;
- the reaching hand on the holster while the legs walk;
- a hand on a wall or a ledge.

Then, gated, the toolkit's rifle stance, whose clips p386 couldn't use without IK.

## Scope

- **`HAND_IK`:** a two-bone arm (`UPPER_ARM`, `LOWER_ARM`, `HAND` by side, the elbow's pole from the pose or a target) to a `TRANSFORM` target (p401's: a socket on the held item, an entity, a world pose), the hand's rotation matched. `weight` takes the AnimStates' or a curve's, `blendTime`.
- **The grip** (the off hand on a weapon): the target is a socket on the item (the rifle's `handguard`, the pistol's two-hand grip) followed through `attachToBone`. The weight is on in the aiming and firing AnimStates and off through the draw and the holster.
- **A hold fitted per rig** (p386's figures). The MPFB human plays clips retargeted from UAL, so its hand misses its own sockets:
  - the pistol jumps 10.6 cm as the draw takes it from the holster (standing);
  - the crate is 9 cm off and the lantern 8 cm off at a pick-up's grip;
  - the UAL rigs are within 0.2 cm.

  Around each `grip` notify (from the clip's `reach` to its `grip`), `HAND_IK` takes the hand onto the socket the item is at (the holster's, the floor place's). The weight follows the clip's time (a curve in the clip set's slot: `ik: [{ from, to, peak }]`), so the hand meets the item and the item jumps by nothing. The figures are measured before and after on all three rigs.
- **The holster hand while walking** (p386): the holster follows the legs' hips and the reaching hand the upper layer, 5 cm and 7-35° apart on both rigs. `HAND_IK` to `holsterR` over the draw's reach and the holster's put-away.
- **Carried items:** the two-hand carry's hands on the crate's handles (two sockets on the crate), the one-hand carry's on the lantern's handle, so a crate of another size is held by its own handles.
- **Hands on a wall or a ledge:** a cast from the shoulder along the visual's forward and the hand's side (p402's casts, D5). Within `reach`, a hand goes flat on the wall at the hit with the palm to its normal, eased, as an option on an AnimState (a lean on a wall, a stop at a wall). The ledge is a target an app or p421's traversal sets.
- **The rifle stance** (gated). The toolkit graph has `RIFLE`'s AnimStates and eight slots (`rifleEquip`, `rifleIdle`, `rifleUnequip`, `rifleFire`, `rifleReload`, `rifleAimUp`, `rifleAimNeutral`, `rifleAimDown`) but no clips. The one CC0 source found, KayKit Character Animations 1.1, never puts the left hand on the rifle: 0.29 m from the handguard on its own rig, about 0.4 m retargeted. It also has no equip, unequip or relaxed idle.
  - A rifle prop (built by script in Blender, as the pistol is: `devTools/blender/weaponProps.py`; its origin at the grip, the barrel +z, a `handguard` socket).
  - A `rifleBack` socket on each humanoid rig.
  - The clips retargeted onto UAL (`buildUalHumanoid.py`'s path for the gap clips), with equip and unequip made by script from the pistol's draw if KayKit lacks them.
  - `humanoidRifle` clip sets per library.
  - **The gate:** with `HAND_IK` on the handguard, the left hand within 2 cm of it on all three rigs through the idle, aim, fire and reload, and a look in the showcase. Failing it, no rifle set, as p386 left it, and the reason goes on the Hub's A rifle of your own.
- **The Armed character example:** the off hand on the pistol's grip in the aim, and the rifle if the gate passes.

## Phases

### Phase 1: `HAND_IK` — done
- The modifier, the clip set's `ik` curves and their schema, the tests (the hand on a moving socket, the rotation, the curve's weight, the pole).
- **Grounding (2026-12-30, on `main` after p403's merge, `7e3b8b3d`):**
  - `TWO_BONE_IK` (p401) already is a two-bone limb to a target with a pole (a direction, a target, or none: the plane the pose bends in), `softReach` and `matchRotation`, its weight × its layer's applied weight, its rotations nlerped by a weight under 1 (`IkModifiers.ts`). `HAND_IK` is that solve on an arm by side, with what a hand needs on top: a grip socket as its tip, the weight from AnimStates or clip curves.
  - p403 put `weightBlendTime` on every modifier, so the plan's `blendTime` is that key, not one of its own.
  - p403's `IK_TARGET.BONE` and `{ entity, offset }` reads (an item attached to a bone, read from its socket in this frame's pose) are what the grip and the holster need: the pistol at `holsterR` read on the hips, at `weaponR` on the hand.
  - A clip's metadata (markers, notifies, speed, contacts) is the clip's, registered by the first set naming it (`ClipSets.ts`' registry), and a `FOOT_LOCK` reads its contacts from the layer's active playbacks (`writeFootShares`); the curves go the same way. **Trap:** the editor's clip set save keeps only the keys `DEF_KEYS` lists (`_dbg__ClipSetSave.ts`), so `ik` must be added there or a save drops it.
  - `ANIM_MODIFIER` ends at `AIM_IK` 9, so `HAND_IK` is 10; `MODIFIER_VALUE_COUNT` 8.
- **Decided (2026-12-30), the design:**
  - **`HAND_IK`** (`AnimHandIkDef`): `side` (`'LEFT' | 'RIGHT'`: the side's `UPPER_ARM`, `LOWER_ARM`, `HAND`, required; a twist bone between kept, as `TWO_BONE_IK`), `target` (a `TRANSFORM` target; a `POINT` only with `matchRotation: false`), `tip?` (a rig socket on the hand, its position and rotation: the hand placed so the socket lands on the target, so `{ entity: pistol }` puts `weaponR` on the pistol; default the hand bone's origin and frame), `pole?` (`TWO_BONE_IK`'s; default the plane the pose bends the elbow in), `matchRotation?` (default **true**), `softReach?` (default 0), `states?` (`LIMB_CLAMP`'s: its layer's AnimStates, the weight × their share of the blend), `curve?` (a name of the clip sets' `ik` curves: the weight × the curves of that name of the layer's playing clips at their times, by their weights; a clip without one counts 0). Its weight: its own × its layer's applied weight × the share (states, curves).
  - **The curves** (`ClipIkCurve`, a clip set's clip's `ik: [{ name, from, peak, to }]`, seconds, `from ≤ peak ≤ to` within the clip): 0 before `from`, a smoothstep to 1 at `peak`, back to 0 at `to`. A clip's curves of one name add (up to 1), so two sharing an edge hold 1 between their peaks. Clip metadata like `contacts` (the first set's), on a playback only for a graph whose `HAND_IK` names a curve; the gather checks their times and order.
  - `values`: `WEIGHT`, `IK_MISS` (after the solve, rig units, as `TWO_BONE_IK`'s), `HAND_GAP` (the tip from the target before the solve: Phase 2's figure) and `HAND_SHARE` (the states' and curves' share).
- Sections:
  1. The definition: `AnimHandIkDef` and `ClipIkCurve`, the schemas, the compile (`ANIM_MODIFIER.HAND_IK` 10, the side's roles, `tip`, `states`, `curve`, the problems), the attach (the arm, the tip's socket on the hand), the clip registry and the gather's checks of the curves, the editor's clip set save keeping `ik`, the Graph data tab's fields, the Add list and the renames (the type-checked minimum; the frame does nothing yet).
  2. The frame (`HandIk.ts`): the curves on the playbacks, the share, the tip, the solve, `values`; tests on the test humanoid (the hand on a moving socket, the rotation, a curve's weight over the clip, the states' share through a crossfade, the pole, no allocation).
  3. The draw, the Animation section's line, the docs (`features/animation/CLAUDE.md`, the editor's).

**As built (section 1, the definition; 2026-12-30):**

- **The types** (`AnimGraphTypes.ts`, both on `aekasha/animation`): `AnimHandIkDef` as decided, in `AnimModifierDef`; `ClipIkCurve` and `ClipDef`'s `ik`.
- **The schema** (`AnimationSchema.ts`): `HAND_IK_SHAPE` (`satisfies` the type); `TWO_BONE_IK`'s pole and soft reach shared with it (`twoBonePole`, `softReach`); a clip's `ik`, each curve's `from ≤ peak ≤ to` a refinement ("a curve rises from from to peak and falls to to"). The JSON Schemas (`.schemas/animGraph.schema.json`, `clipSet.schema.json`) written again by the gather.
- **The compile** (`PoseModifierCompile.ts`, 790 lines): `ANIM_MODIFIER.HAND_IK` 10; `HAND_IK_ROLES` (the side's three roles, its `boneNames`; `ANIM_MODIFIER_ROLES.HAND_IK` empty, as `TWO_BONE_IK`'s); `TWO_BONE_IK`'s branch takes both types, the pole moved into `compilePole`, `matchRotation` default true for a hand (a `POINT` target refused at `target`, or at `matchRotation` when given); `compileHandIk` (the tip's socket name, the states through `compileStateMask`, moved out of `compileLimbClamp` for both, the curve's index); `CompiledAnimModifier.curve` (-1 none), and the graph's `ikCurves` (`CompiledAnimGraph.ikCurves`: the curves' names each once, in their first use's order). Problems: an unknown side, a `POINT` target with the rotation matched, an empty tip or curve, the pole's, the soft reach's and the states' (as `TWO_BONE_IK`'s and `LIMB_CLAMP`'s).
- **The values** (`AnimGraphSeam.ts`): `MODIFIER_VALUE.HAND_GAP` 3 and `HAND_SHARE` 4 (`IK_MISS` 1 as `TWO_BONE_IK`'s), documented; nothing writes them yet.
- **The attach** (`IkModifiers.ts`' `createHandParts`, through `createIkModifierParts`, which `createPoseModifiers` calls for `HAND_IK` as for the other two): the arm as a `TWO_BONE_IK`'s, its `solve` `HAND_SOLVE_FLOATS` (21) long, `HAND_SOLVE`'s tip after the two-bone settings: the socket's position and its rotation (Euler XYZ degrees to a quaternion, three's order, `writeSocketRotation`), the identity without a tip. Refused: a tip the rig's sockets lack, or on another bone than the hand. The frame does nothing yet (`applyPoseModifiers` has no branch: section 2).
- **The clip registry** (`ClipSets.ts`): `ik` in a clip's metadata entry and its signature (a set giving other curves is warned as other metadata is), `getClipIkCurves`; not yet on the playbacks (section 2).
- **The gather and the saves:** `AnimationAssetChecks.ts`' `readSetClip` lists the curves' times (`ik.<i>.from` / `peak` / `to` past the clip's end refused); `devTools/gather/animation.ts` counts a `HAND_IK`'s arm roles as required, its `tip` as a socket the rig must have, and lists the rigs for its scene (`hasIkModifier`). The editor's clip set save keeps `ik` (`DEF_KEYS`, last) and checks its times (`listDefTimes`); it isn't a kind of the metadata drafts (the Clip tab neither shows nor edits curves).
- **The editor:** `_dbg__GraphDataModifierItems.ts` was 774 lines, so each type's field specs, labels and hints moved into `_dbg__GraphDataModifierSpecs.ts` (`getTypeSpecs`, `MODIFIER_LABELS`, re-exported from the items module, `MODIFIER_HINTS`, `getModifiers`, `getModifierIndex`); the pole's and soft reach's specs shared. `HAND_IK`'s fields: Side, Target, Tip (text), Pole, Match rotation (default on), Soft reach, AnimStates (names), Curve (text). Added as `{ side: 'LEFT', target: 'target' }`; a target's rename reaches its `target` and `pole.target`, an AnimState's rename its `states` (`_dbg__GraphEdit.ts`).
- **Tests:** `AnimGraphCompile.test.ts` (the arm, the defaults, the tip, the pole, the states, the curves' indices and `ikCurves`, every problem), `AnimationSchema.test.ts` (the modifier's keys and refusals, a clip's curves and their order), `PoseModifiers.test.ts` (the attach: each side's arm, the tip's place and turn against three's Euler, the refusals), `ClipSets.test.ts` (the warning's text), `devTools/gather/animation.test.ts` (the roles and the tip socket, a curve past the clip), `_dbg__ClipSetSave.test.ts` (the curves kept last under a draft, a clip with only curves still an object, their times checked), `_dbg__GraphEdit.test.ts`, `_dbg__AnimationEditorGraphDataTab.test.ts` (every key a field). `yarn test`, lint, `tsc` and `tsc -p hub` pass; the docs ratchet stays at 100 %.

**As built (section 2, the frame; 2026-12-30):**

- **The curves on the playbacks** (`ClipSets.ts`): `PlaybackBuild.ikCurves` (the graph's `ikCurves`, null for a graph without a curve: the playbacks then carry none), `resolveIkCurves` into `ClipPlayback.ik` (`PlaybackIkCurves`, `AnimationTypes.ts`: per curve the graph's index of its name and its `from`, `peak`, `to`; a curve no `HAND_IK` reads left out, null when none is left), written with the clip's other metadata (`writePlaybackMetadata`); the runtime's two builds and the animation editor's sandbox (`refreshGraphMetadata`) pass it.
- **The frame** (`HandIk.ts`' `applyHandIk`, from `applyPoseModifiers`; its `state` `HAND_STATE`, 7 floats, made by `createIkModifier` for a hand): the share (`HAND_SHARE`) over its layer's active AnimStates in its `states` (all without), each its blend weight × (with a `curve`) its clips' curves of that name at their times by the clips' point weights, a clip's sum capped at 1, the total capped at 1; the weight × the layer's applied weight × the share, 0 or the target unset: nothing (`WEIGHT` 0). The goal rotation the target's × the tip's inverse (`matchRotation` off: the hand's pose rotation), the goal position the target less the tip's offset turned by it × the hand's scale, then `TWO_BONE_IK`'s solve and blend (the pole read the same way). `HAND_GAP` from the pose's tip (the hand's rotation now) to the target; `IK_MISS` the solve's. `state`: the target, the tip before, `HAS_RUN` (the draw's, section 3).
- **A target on its own hand** (an item at its socket): the gap 0, and the hand stays within the solve's `MAX_EXTENSION` (99.99 % of the arm) of where it was: a straight arm (the test humanoid's hanging one) moves 5.3e-5 m, the solve's, not the hand's.
- **A clip's curves are the clip's** (the first set naming them, as its contacts): an AnimState playing the same clip under another slot reads them too.
- **Tests** (`HandIk.test.ts`, on `humanoidFull` standing on `sink`): the hand on a turned `TRANSFORM` (within 1e-5 m and 0.01°; the gap, the miss, the state; the other arm and the chest kept), a tip socket on the target, the off hand on an item the other hand's `HAND_IK` (tipped, to a moving and turning world target) holds, on its grip every frame for 30 frames (1e-5 m, 0.05°), a target on its own hand, `matchRotation: false` on a `POINT`, the pole (out, down, unset), half the weight, the states' share through a 0.5 s crossfade (equal to the AnimState's blend weight each frame), a curve over the clip's time (the share the smoothstep's, the hand on the target at its peak; another name's curve ignored), two curves sharing an edge holding 1, clips without curves 0, and no allocation over 10 000 frames (two hands, a tip, a curve, a pole, states; under 64 KB against the targets unset). `yarn test` (816 files), lint, `tsc` and `tsc -p hub` pass; the docs ratchet stays at 100 %.

**As built (section 3, the draw, the section's line and the docs; 2026-12-30):**

- **The draw** (`debug/_dbg__HandIkDebugDraw.ts`' `drawHandIk`, from `drawModifierDebug`): the arm, its pole, the target's cross and, with `matchRotation`, the frame the tip takes there (the solve's goal × the tip's rotation), the tip now (a small cross, the hand's matrix × the tip's position), where the pose had it (`HAND_STATE.BEFORE_*`, a small cross and a line to the tip now) and the miss (the tip to the target); the arm, the pole and the target alone when it didn't run. `TWO_BONE_IK`'s pole drawing moved into `_dbg__ModifierDebugShapes.ts` (`writeTwoBonePole`), both types' now. The Draw toggle's hint (`DRAW_HINTS`). The animation editor's sandbox draws it through the same call, so nothing of its own.
- **The section's line** (`formatHandIk`): "weight 0.80 · share 0.80 · gap 12.3 cm · miss 0.0 cm" (the share only with `states` or a `curve`); at weight 0 "its target grip is unset", "its layer hands is out", "out of its AnimStates", "its curve lift is at 0", or "skipped (weight 0)" (its own weight 0: the values zeroed, the gap not NaN). `_dbg__AnimationSectionView.ts` was 778 lines, so the IK modifiers' formats (`formatIkModifier`, `formatLookAt`, `formatAimIk` and their helpers) moved with it into `_dbg__AnimationSectionIk.ts`; `formatModifier` stays in the view and calls them.
- **The docs:** `features/animation/CLAUDE.md` (the files, a clip set's `ik` and `getClipIkCurves`, the `HAND_IK` entry after `AIM_IK`'s, the section's line and the IK formats' module, the draw and its tests), `debug/editor/CLAUDE.md` (the header, the `HAND_IK` fields and the specs module, the renames, the save's `DEF_KEYS` keeping `ik`). The Hub's are Phase 6's.
- **Tests:** `HandIk.test.ts`' draw (unset: the arm and the pole at its target; set: the tip's cross at the grip, the target's cross and the frame turned by the target's rotation, the line from the tip now to where the pose had it, the miss), `_dbg__AnimationSection.test.ts` (three `HAND_IK`s: unset; the gap and miss; out of its AnimStates and in at a 0 s switch; a curve at 0 and at its peak; its own weight 0; its layer out). `yarn test` (816 files), lint, `tsc` and `tsc -p hub` pass; the docs ratchet stays at 100 %.

### Phase 2: Holds fitted per rig
- The draw, the holster and the carries' pick-ups on MPFB, with the hand curves in the MPFB clip sets. The figures measured before and after (cm at the grip), recorded here; `humanoidLocomotionClipSets.test.ts` checks the curves' times against the notifies.

### Phase 3: Grips, the holster hand, carried items
- The pistol's two-hand grip, `holsterR` while walking, the crate's and the lantern's handles.

### Phase 4: Hands on walls
- The casts, the option on an AnimState, and the toolkit graph's wall stop (a hand on a wall the move stops at).

### Phase 5: The rifle stance (the gate)
- The rifle prop, `rifleBack`, the clips, `humanoidRifle`, the measured gate. Its verdict is recorded here.

### Phase 6: Hub
- Bones: sockets and attachments (the hand on a socket), Humanoid locomotion (the holds, the rifle or the gate's verdict), the Armed character example's page, the Toolkit page.

### Phase 7: Versions, changelog, done

## Verification

- `yarn test` (the clip sets' tests); `yarn verify:scenes --only armedCharacter,animationShowcase`; the figures in Phase 2 and Phase 5; the clips' licences in `src/toolkit/animations/CREDITS.md`.

## Open questions

1. Is KayKit's set still the only CC0 rifle source? Search again in Phase 5 before retargeting.
2. The wall's hand: an AnimState option, or a modifier the app's Facts drive (`handOnWall`)?
