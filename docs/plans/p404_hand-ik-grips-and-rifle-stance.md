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
- **Grounding (2026-12-30, on the branch after Phase 1, `13356d57`):**
  - **p386's figures** (its Phase 2 section 6 and Phase 4 section 4, in git history: `git show 683fa6c2^:docs/plans/_DONE_p386_upper-body-overlays.md`) were measured in the browser by scratch scripts in `.cache/look/` (gone): the item's jump at the frame its notify is told, the socket it leaves against the one it goes to. The draw at a stand: the MPFB human **10.6 cm, 2°**, the mannequin 0.2 cm, 0°. The holster walking: 4.7 cm, 35° (MPFB) and 4.9 cm, 7° (the mannequin): Phase 3's. The crate onto `carryFrontR` at the pick-up's `grip`: **9.0 cm** (MPFB), 0.1 cm; the lantern onto `carryR`: **8.3 cm**, 0.1 cm.
  - **Why MPFB misses:** its clips are retargeted from UAL with the pose kept, and its arms are a little longer for its height, so its wrists end lower: the crate's centre through its own `carryFrontR` at the grip is 0.06 m up (the crate's half height 0.15: 9 cm into the floor), the lantern's 0.017 m (half height 0.1: 8 cm into it). The draw's hand stops at the grip frames as on UAL, where the UAL rigs' holster is, inside MPFB's wider thigh; its own `holsterR` is 10.6 cm out from there.
  - **The showcase's items** (`animationShowcaseItems.ts`): stood on the floor from the pick-up's `START` at `CARRY_FLOOR_PLACES` (per rig: where its hands take them on the ground, so MPFB's are nearer), upright, facing the visual's forward; at `grip` attached to the rig's `carryFrontR` (the crate) or `carryR` (the lantern, its 0.14 m hang easing in after); at a put-down's `release` stood on the floor at the same place (computed again then). The pistol moves between `holsterR` and `weaponR` at the draw's and the holster's `grip`.
  - **Where the clips play:** the draw and the holster on `upper` only (`pistolEquip`, `pistolUnequip`); a carry's pick-up and put-down are one clip in the base (`carryPickUp`, `carryPutDown`, `carryOneHandPickUp`, `carryOneHandPutDown`, at weight 1 throughout) and in its stance layer (`carryEquip` …, eased in), each told the notify. The `grip` notifies: `Pistol_Draw` 0.333 s (frame 10 of 31), `Pistol_Holster` 0.8 s (24 of 37), `PickUp_Carry` 0.767 s (23), `PickUp_Lantern` 0.833 s (25); the `release`: `PutDown_Carry` 1.167 s (35), `PutDown_Lantern` 1.1 s (33).
  - **What measures it:** `AimIk.test.ts`' opt-in sweep (`AEK_AIM_IK_RIGS=1`) already runs the toolkit graph on the three rigs in Node: each GLB and its clip libraries read and extracted as the import does (`registerGraphTestImport`), the rig JSON's roles, limits and sockets. No engine module outside a test imports `node:` (the reader stays in the test that uses it).
  - **`humanoidLocomotionClipSets.test.ts`** compares each library's set and its MPFB copy slot by slot (`splitTimes`: markers, notifies, contacts, speed; `ik` not yet).
- **Decided (2026-12-30), the design:**
  - **Two targets** in the toolkit graph, both `TRANSFORM`: `holster` (where the pistol sits in its holster: an app sets it once, `{ socket: 'holsterR' }`, this instance's socket read from this frame's pose, the `FOOT_IK`'s pelvis drop in it) and `itemPlace` (where the item a pick-up takes stands, or where a put-down sets it: a world pose an app sets at the action's `START`). **Not the item itself:** from the grip on the item hangs from the hand's socket, so an entity target reads where the tip already is, and the hand would go back to the clip's place, the item with it, the frame after the grip: the jump again, a frame later. A place stays put while the curve eases the hand back onto the clip's path, the item riding it.
  - **Three `HAND_IK`s**, all `side: 'RIGHT'`, `curve: 'grip'`, after the `LOOK_AT` and before the `LIMB_CLAMP` (p400 D2's order: the hands after the look and the aim; the clamp a limit, last), at the defaults otherwise (`matchRotation` true, the pole the pose's, `softReach` 0):
    - the pistol: `layer: 'upper'`, `states: ['pistolEquip', 'pistolUnequip']`, `target: 'holster'`, `tip: 'weaponR'` (the hand's `weaponR` on the holster's `holsterR`: the pistol's own frame both sides of the switch);
    - the crate: the base, `states: ['carryPickUp', 'carryPutDown']`, `target: 'itemPlace'`, `tip: 'carryFrontR'`;
    - the lantern: the base, `states: ['carryOneHandPickUp', 'carryOneHandPutDown']`, `target: 'itemPlace'`, `tip: 'carryR'`.
    The base for the carries: it plays their clip at 1 from the action's start, where the stance layer eases in. One curve name for all: the states say which item.
  - **The curves** (`grip`) in the MPFB sets only: each clip's curves at 1 around its `grip` or `release` notify, so the hand is on the target at the switch; their times from the clip's paths (section 1's tables: where the hand nears the item, and where it has left it; section 1's As built has them: two curves a clip, holding 1 over the frames the hand is still). The UAL rigs' are Phase 3's, with the holster while walking (the same modifiers; their sets then get the same curves and the pair check compares them).
  - **The measurement** (`HandIkRigs.test.ts`, an opt-in sweep as `AimIk.test.ts`' is: `AEK_HAND_IK_RIGS=1`): on the three rigs, standing, the toolkit graph with the rig's sets, the four ways: the draw and the holster (the `stance` Fact), the crate's and the lantern's pick-up and put-down (the actions, the Fact set at `grip` and back at `release`, as an app does). The figure is the tip socket's gap to its target (cm, and the angle between their frames, °) in the frame whose evaluation tells the notify (`onAnimationNotify`: the app's switch frame), and per frame over the clip (the curves' choice). The targets, with no app: the holster's `holsterR`; an item stood upright on the floor (its half height: the crate 0.15 m, the lantern 0.1 m, the showcase's), facing the visual's forward, at the x and z the rig's socket has at the notify frame (what `CARRY_FLOOR_PLACES` are, rounded), so the gap is the height and the tilt.
- Sections:
  1. The measurement, before: `HandIkRigs.test.ts`, the figures recorded here against p386's, and the per-frame tables the curves are chosen from.
  2. The graph and the curves: the two targets and three `HAND_IK`s in `humanoidLocomotion.animGraph.json`, the `grip` curves in `humanoidPistolMpfb`, `humanoidCarryMpfb` and `humanoidCarryOneHandMpfb` (both slots of a carry's clip); `humanoidLocomotionClipSets.test.ts` (each `grip` or `release` notify, and the frame after it, inside its clip's hold, between its curves' peaks; a carry's two slots equal; the UAL sets without curves until Phase 3); the sweep's after figures, recorded, and its asserts.
  3. The showcase: the targets set (`holster` once per copy; `itemPlace` at a pick-up's and a put-down's `START` from `CARRY_FLOOR_PLACES`, the release standing the item on that same place); the look in the browser (the MPFB copy's jumps at the switches), `yarn verify:scenes --only animationShowcase`; the docs (`features/animation/CLAUDE.md`'s toolkit graph and the showcase's items). The Armed character example (the Ækasha mannequin: no curves until Phase 3) and the Hub (Phase 6) are left.

**As built (section 1, the measurement; 2026-12-30):**

- **The sweep** (`graph/HandIkRigs.test.ts`, `AEK_HAND_IK_RIGS=1 npx vitest run src/_engine/features/animation/graph/HandIkRigs.test.ts --silent=false`, about 3 s; skipped in `yarn test`): as decided, the GLB reader a copy of `AimIk.test.ts`' (no shared module: none outside a test imports `node:`). Each rig runs the six ways in turn on one instance at 30 fps (a second's settle, then each way 3 s or until its clip leaves its AnimState): the draw (`stance` `PISTOL`), the holster (`UNARMED`), the crate's pick-up and put-down (`pickUpCarry`, `putDownCarry`, the Fact `CARRY` at `grip` and `UNARMED` at `release`), the lantern's. A frame is recorded while the way's clip plays in its AnimState (its time from the layer's playback); the notify's frame is the one whose step told it (`onAnimationNotify`, the first of a carry's two layers). Per rig and way: the figure at the notify, then a table of the frames within 0.6 s of it (the clip's time, the gap in cm and degrees, the tip's move in cm a frame).
- **Before** (the tip's socket against its target in the notify's frame; the graph has no `HAND_IK` yet):

  | | draw | holster | crate pick-up | crate put-down | lantern pick-up | lantern put-down |
  |---|---|---|---|---|---|---|
  | Ækasha mannequin | 1.2 cm 2.7° | 2.0 cm 3.5° | 0.0 cm 4.2° | 0.9 cm 4.2° | 0.2 cm 0.0° | 0.2 cm 0.0° |
  | UAL mannequin | 0.2 cm 0.1° | 0.2 cm 0.3° | 0.0 cm 4.2° | 0.9 cm 4.2° | 0.2 cm 0.0° | 0.2 cm 0.0° |
  | MPFB human | **10.7 cm 1.6°** | **10.8 cm 1.2°** | **8.8 cm 4.2°** | **8.2 cm 4.2°** | **8.3 cm 0.1°** | **8.3 cm 0.1°** |

  p386's browser figures agree: MPFB's draw 10.6 cm 2°, crate 9.0 cm, lantern 8.3 cm; the UAL mannequin's draw 0.2 cm 0°, the items 0.1 cm (its "the mannequin" was the UAL one: the Ækasha mannequin's pistol is 1.2-2.0 cm off, its own sockets). **New:** the crate turns 4.2° at the switch on every rig (p386 measured the place only): the clip's hands hold it as their IK to its sides put them, `carryFrontR` as the carry idle's first frame holds it. `matchRotation` takes it out where a curve applies (MPFB now, the UAL rigs with Phase 3's curves).
- **What the tables show** (MPFB; the clips' frames are the UAL ones, the hand's path alike): the notify is told in the frame that passes its time (the crate's grip 0.767 s at 0.800, its release 1.167 at 1.2; the draw's, the holster's and the lantern's on their frame), and **the hand holds still at the item for 4-6 frames around it** (≤ 0.5 cm a frame), coming in at 5-12 cm a frame and leaving as fast. So a curve's peak alone would move the IK'd hand through the still frames; two curves sharing an edge hold 1 over them (Phase 1: a clip's curves of one name add, and a smoothstep's fall and the next's rise sum to 1).
- **The curves for section 2** (seconds; each clip's first curve rises over the hand's approach to the start of its still frames, the second falls from their end over its departure; the put-downs the pick-ups' mirrored, `PutDown_*` being `PickUp_*` backwards over 59 frames):

  | clip | notify | still | curves `[from, peak, to]` |
  |---|---|---|---|
  | `Pistol_Draw` | `grip` 0.333 | 0.300-0.433 | [0.1, 0.3, 0.433], [0.3, 0.433, 0.667] |
  | `Pistol_Holster` | `grip` 0.8 | 0.700-0.867 | [0.433, 0.7, 0.867], [0.7, 0.867, 1.1] |
  | `PickUp_Carry` | `grip` 0.767 | 0.733-0.933 | [0.433, 0.733, 0.933], [0.733, 0.933, 1.167] |
  | `PutDown_Carry` | `release` 1.167 | 1.000-1.200 | [0.767, 1.0, 1.2], [1.0, 1.2, 1.5] |
  | `PickUp_Lantern` | `grip` 0.833 | 0.767-0.900 | [0.5, 0.767, 0.9], [0.767, 0.9, 1.133] |
  | `PutDown_Lantern` | `release` 1.1 | 1.033-1.167 | [0.8, 1.033, 1.167], [1.033, 1.167, 1.433] |

  So the clip sets test checks that each notify (and the frame after it) falls inside its clip's hold, between its curves' peaks, not on a peak.
- `yarn test` skips it (3 skipped); lint and `tsc` clean.

**As built (section 2, the graph and the curves; 2026-12-30):**

- **The graph** (`humanoidLocomotion.animGraph.json`): the targets `holster` and `itemPlace` (`TRANSFORM`), and the three `HAND_IK`s as decided, after the `LOOK_AT`, before the `LIMB_CLAMP`. Compiled: `ikCurves` `['grip']`, each hand's weight its states' and curves' share alone (`weight` 1, no slot), `matchRotation` on, `softReach` 0, the pole the pose's.
- **The curves** in `humanoidPistolMpfb`, `humanoidCarryMpfb` and `humanoidCarryOneHandMpfb` (10 slots: the draw and the holster, each carry's pick-up and put-down in both its layers' slots), section 1's table but for the crate's: `PickUp_Carry` **[0.433, 0.733, 0.8], [0.733, 0.8, 1.1]** and `PutDown_Carry` **[0.833, 1.133, 1.2], [1.133, 1.2, 1.5]** (mirrored). Section 1's [0.733, 0.933, 1.167] held the hand on the floor while the clip began its lift, and let it go into the lift: the tip's path changed 5.7 cm a frame² where the clip's own changes 2.8 at most. A sweep of the hold's end (0.8-0.9) and the fall's (1.033-1.233): the hold ending at the frame that tells the grip (0.8 s at 30 fps) and the fall at 1.033-1.1 was the best, 3.2 (later holds 3.4-5.1, later falls 3.9-5.3); the clip's hand rises past the crate's height by itself at about 1.03 s. The sets' descriptions say what the curves do and why the library's have none.
- **The sweep after** (`HandIkRigs.test.ts`): each rig runs twice, before (the graph without its `HAND_IK`s) and after (the graph, `holster` set once to `holsterR` by its bone and offset, `itemPlace` at an item way's start to the place the run before found, as an app's per-rig `CARRY_FLOOR_PLACES` are), on the same clip times frame for frame. **`setAnimationTarget`'s `socket` is found through the scene's data** (its listed rigs), not the attach's `sockets`, so a test names the bone and the offset (`AimIk.test.ts` does the same). **The idle's variants** (`Idle_Loop`, `Idle_LookAround_Loop`, drawn from `anim:<import>`) made the first run on a rig differ from the next (MPFB's draw 10.70 against 9.75 cm: the hips under the holster): each run restarts the streams (`resetRandomStreams`), as a scene load does, so section 1's figures (each rig's first draw) stand.

  | MPFB human | draw | holster | crate pick-up | crate put-down | lantern pick-up | lantern put-down |
  |---|---|---|---|---|---|---|
  | before | 10.70 cm 1.61° | 10.84 cm 1.15° | 8.80 cm 4.24° | 8.25 cm 4.24° | 8.34 cm 0.06° | 8.34 cm 0.06° |
  | after | **0.00 cm 0.00°** | **0.00** | **0.00** | **0.00** | **0.00** | **0.00** |
  | the tip's largest change of move, before → after (cm a frame²) | 3.8 → 3.3 | 2.8 → 2.8 | 2.8 → 3.2 | 2.8 → 3.2 | 3.8 → 3.8 | 3.8 → 3.8 |

  The Ækasha and UAL mannequins: the same before and after to the hundredth (no curves: every frame's `HAND_IK` weight 0). Asserted: on a rig with curves, the weight 1 at the switch, the tip within 0.1 cm and 0.1° of its target, its largest change of move under 1.25 × the clip's own (`MAX_JERK_RATIO`); without, weight 0 throughout and the figure unchanged. Not a speed bound: where the clip's hand starts off while the IK still holds it (the draw's frame 5: the clip's tip 4.5 cm a frame, the IK'd one 1.5) the correction changes fast but the hand doesn't.
- **Seen on the way, not this phase's:** the Ækasha mannequin's crate pick-up moves the tip 14.3 cm in its second frame (15.0 cm a frame²), before and after alike; the UAL mannequin's, the same clip, 0.8. The Ækasha mannequin's idle drew `Idle_LookAround_Loop` there (its stream is its import's), so it's likely the switch from that idle into the pick-up: section 3 looks at it in the showcase.
- **Tests:** `humanoidLocomotionClipSets.test.ts` (the graph's three `HAND_IK`s read `grip`; in the MPFB stance sets every clip with a `grip` or `release` has two `grip` curves sharing an edge, the notify and the first 30 fps frame at or past it inside the hold; the base sets have none (the throw's `release` needs none); the UAL sets none yet; a carry's two slots equal on MPFB too), `humanoidLocomotionGraph.test.ts` (the order, the targets, each hand's layer, target, tip, AnimStates, bones and defaults). `yarn gatherAppData`, `yarn test` (816 files, 8201 tests), lint and `tsc` pass.
- **Open (for the review):** a `HAND_IK`'s `tip` is a socket the rig must have (Phase 1: the gather fails, the attach refuses the graph). In the repo every rig on the toolkit graph has `weaponR`, `carryFrontR` and `carryR` (the three toolkit humanoids), but an app's own humanoid on the toolkit graph (the Hub's Making it yours) needed no socket before and now needs those three, even without the stances.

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
