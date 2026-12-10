Status: implemented (Phases 0-6)
Category: Animation, Assets
Epic: p380_animation-epic.md
Blocks: _DONE_p382_skinned-import-and-pose-evaluator.md (its test models; the two share a branch)
Related: `.claude/skills/blender-assets/SKILL.md` (the Blender side: the user's open file, paths, export settings), `devTools/assetPipeline/CLAUDE.md` (`yarn assets`, what the encoder does to a GLB), `devTools/layout/CLAUDE.md` (a new toolkit folder gets a layout rule), `hub/pages/techniques/blender-prop/guide.md` (the model-from-Blender path these follow), `src/toolkit/textures/CREDITS.md` and `devTools/fetchTextureSources.ts` (the pattern for third-party sources: gitignored `source/raw/`, credits written down)

# Animation Test Assets and the Rig Standard

The models the animation epic is built and checked on, the humanoid rig standard its graphs and
masks are written against, and the asset pipeline's handling of skins and clips.

## Goal

- A humanoid clip library (CC0) in the toolkit, trimmed to what the epic uses.
- Two test characters sharing the library's clips: a low-poly Ækasha mannequin and a high-poly
  MPFB2 human with finger bones.
- Three non-human tests: a robot arm with a claw (rigid skinning), a tentacle creature (soft
  skinning and a morph target), a chest with a hinged lid (node animation).
- The clips the library lacks, keyframed in Blender, marked test quality.
- Ækasha's humanoid rig profile: bone **roles** over any rig's bone names (p380 D5).
- The asset pipeline keeping, trimming and describing animation.

## Grounding (2026-12-07)

- Nothing rigged exists in the repo: no tracked GLB has `skins`, `JOINTS_0` or `animations`. The
  toolkit's models are `brand/aekashaSymbol` and `nature/` (two rocks).
- The encoder (`devTools/assetPipeline/gltf.ts`, `encodeGLTFAsset`, gltf-transform 4.5.1) removes
  nothing a rig needs: no `prune`, `dedup` or `resample`. But its default codec, quantized meshopt,
  quantizes `WEIGHTS` to 8 bits (`quantizeWeight: 8`), `EXT_meshopt_compression` compresses the
  animation samplers' data unchanged, and `simplify` has no skin guard (the LOD step refuses
  skinned primitives, `lodChains.ts`). `gltfQuantization.ts` records no dequantization for a
  skinned node: its inverse bind matrices hold it.
- The import JSON's `optimize.mesh` has `codec`, `quantize` and `simplify` only
  (`AssetsConfigSchema.ts`' `MeshSettingsSchema`); nothing for animation.
- The Blender MCP server works (Blender 5.1+, `yarn setupBlenderMcp`); the skill's rules hold: check
  `is_dirty` and `filepath` before replacing the open file, build in `read_homefile(use_empty=True)`,
  only our own or CC0 work into the repo, the source named in `debugData.description`.
- Quaternius' Universal Animation Library (UAL) 1 and 2 (read from quaternius.com and itch.io,
  2026-12-07): CC0 in every tier; one "universal humanoid rig" whose naming matches their Universal
  Base Characters; FBX, GLB and .blend (the .blend in the Source tiers only); each export with and
  without root motion (root motion on all locomotion since 16/6/2026). UAL 1: 120+ clips (8-direction
  locomotion, jog, sprint, push, crawl, swim, sit, death, combat and gun, emotes), 45 in the free
  Standard tier. UAL 2: 110-130+ (melee, parkour, slide, carry, farming, zombie locomotion), 42 free.
  **Not confirmed from the pages:** the bone count, finger bones, crouch, turn-in-place, start and
  stop clips, and which clips are free. Phase 0 reads the files.

## Decisions

- **R1. CC0 or our own, never Mixamo** (p380's Test assets). Third-party sources keep their
  downloads in a gitignored `source/raw/` next to their JSON (like the texture sets), and their
  credits in a `CREDITS.md` in their category.
- **R2. The library's skeleton is the humanoid reference.** Three humanoid test characters
  (decided in Phase 0, step 6): the **Ækasha mannequin** (low-poly, about 1,500 triangles), modelled
  on the library's skeleton; **Quaternius' male mannequin** (mid-poly, 13,744 triangles, the
  library's own character, CC0), shipped as it comes; both play the clips with no retargeting. The
  **MPFB2 human** (high-poly) on MPFB's `default` skeleton (163 bones: face, toes, fingers) gets
  them retargeted in Blender (offline, a bone map by role and a rest-pose correction, baked into a
  clip GLB of its own), which documents the path for any other rig. Runtime retargeting isn't in
  this epic.
- **R3. Bone roles.** `*.rig.json` (p380 D5) maps roles to bone names: `HIPS`, `SPINE_1`-`SPINE_3`,
  `NECK`, `HEAD`, per side `SHOULDER`, `UPPER_ARM`, `LOWER_ARM`, `HAND`, `UPPER_LEG`, `LOWER_LEG`,
  `FOOT`, `TOES`, optional finger roles (`THUMB_1`-`3` …) and twist bones. Masks are written by role
  (`UPPER_BODY`, `LOWER_BODY`, `ARMS`, `LEFT_ARM`, `HEAD_NECK`, with per-role weights). The schema
  lands in p384 with the other two types; this plan writes the two humanoid rigs' role tables as
  data the schema will take.
- **R4. Clips in their own GLBs.** The library is **one** clip GLB for both packs (skeleton +
  animations, no mesh: the two packs' skeletons are identical, Phase 0), trimmed by a keep-list,
  from the **root motion** actions only (amended in Phase 0: the packs' non-root-motion exports are
  the same clips with `root` at rest, so p382 plays a clip in place by leaving `root` out and reads
  its root curves from the same clip); characters are GLBs with their mesh and skeleton and no clips
  (the two mannequins and the MPFB2 human), so one clip library serves every character on its rig.
  The gap clips (Phase 5, our own work) are a second GLB beside the library's, apart from
  Quaternius' clips for the credits. The MPFB2 human's retargeted clips are a clip GLB of its own.
  The non-human tests carry their own clips.
- **R5. Where they go** (new folders, each with its `layoutRules.ts` rule):
  - `src/toolkit/animations/<setId>/`: clip libraries (`ualHumanoid/`), a new asset category (its
    layout rule landed in Phase 0).
  - `src/toolkit/models/characters/<id>/`: `aekashaMannequin`, `ualMannequin` (Quaternius'),
    `mpfbHuman` (its retargeted clips `mpfbHumanClips` beside it).
  - `src/toolkit/models/machines/roboticArm/`, `models/creatures/tentacle/`, `models/props/treasureChest/`.
  - Gap clips beside the library (`animations/ualHumanoid/ualHumanoid_gapClips.glb`, decided in
    Phase 0, step 6), their `.blend` source beside them (compressed, no packed images), so they
    can be improved or replaced.

## Phases

### Phase 0: The user's downloads and a look inside (by hand, with the user) — done

1. **The user:** download UAL 1 and UAL 2 and unpack them into
   `src/toolkit/animations/ualHumanoid/source/raw/` (gitignored by this phase's `.gitignore` line).
   Every tier is CC0; paying buys files, not rights. **Chosen (2026-12-07): the Source tiers of
   both** (about $15 each): every clip of both packs (UAL 1's 120+, UAL 2's 110-130+) and the .blend
   files with Quaternius' control rig, so the gap clips (Phase 5) and the user's own later clips
   start from the original rig and actions. The full packs stay in the gitignored `source/raw/`
   (the template ships only the keep-list's GLB, R4); the engine exports in them (Unity, Unreal,
   Godot) aren't used. Phase 0 also notes the control rig's structure (its control bones against
   the deform bones the GLB exports) for the Blender notes (Phase 6).
2. **The user:** install the MPFB2 extension in Blender (on the Blender extensions platform,
   `extensions.blender.org/add-ons/mpfb/`, Blender 4.2+), then its CC0 "makehuman system assets"
   pack (skins, eyes, teeth; about 270 MB, from `static.makehumancommunity.org/assets/assetpacks/`)
   through the MPFB sidebar tab's Apply assets → Library settings → "Load pack from zip file", and
   restart Blender. **Done 2026-12-07:** MPFB 2.0.18 with the system assets pack installed.
3. Read the licence files in the downloads; record them in `src/toolkit/animations/CREDITS.md`.
4. Through MCP, in a new empty file: import the GLB with root motion and the one without; list the
   bones (count, hierarchy, fingers, twist bones, a root bone above the hips or not), the rest pose
   (T or A), the clip names and lengths, the frame rate. Write the findings into this plan (an "As
   built" list), and the clip table (p380's clip list against the library: present, missing, which
   pack, which tier).
5. Decide with the user what the gap clips are (the missing rows of the table).
6. Decide with the user which characters the epic uses (below: the library's own mannequins and
   MPFB2's skeletons change the picture), and amend R2, R4, R5 and Phases 2-3 to the decision.

**Done before Phase 0 (2026-12-07, this plan's writing session):**

- Steps 1 and 2: the user bought and downloaded UAL 1 (Standard, Pro, Source) and UAL 2 (Standard,
  Source); each Source zip holds everything of its Pro and Standard ones. Unpacked into
  `source/raw/ual1/` and `source/raw/ual2/`: each pack's `.blend` (`UAL1.blend` 37 MB, `UAL2.blend`
  68 MB), `Unreal-Godot/UAL<n>.glb` and `UAL<n>_RM.glb` (about 21 MB each), `License.txt`,
  `README.txt`, `root_motion_toggle.py` (Quaternius' Blender add-on switching root motion on and
  off for a re-export), the Blender export settings image, and UAL 2's `Female Mannequin/`
  (`Mannequin_F.blend`, `.glb`, `.fbx`; no clips: "both mannequins share the same rig"). The
  `Unity/` FBX folders were left out. Windows' `:Zone.Identifier` files may sit beside them
  (harmless, gitignored). The `.gitignore` line `src/toolkit/animations/**/source/raw/` is in the
  working tree.
- Both `License.txt`s: CC0 1.0 Universal, "Models by @Quaternius" (step 3 still writes
  `CREDITS.md`).
- Read from the GLBs' JSON (not yet in Blender): every GLB is one mesh (about 13,700 triangles: a
  mannequin), one skin of **65 joints**, Unreal-mannequin names: `root` (above the pelvis: it
  carries the root motion), `pelvis`, `spine_01`-`03`, `neck_01`, `Head`, per side `clavicle`,
  `upperarm`, `lowerarm`, `hand`, five fingers of four bones each (the fourth a `_leaf`), `thigh`,
  `calf`, `foot`, `ball`, `ball_leaf`. No twist bones. UAL 1 has 120 clips, UAL 2 134, the same in
  the `_RM` files.
- **The clip table's first pass** (p380's list against the clip names):
  - Present: idle (`Idle_Loop`, `Idle_LookAround_Loop`, `Idle_Tired_Loop`, …); walk in 8
    directions (UAL 2 `Walk_Fwd/Bwd/L/R` and their `_L`/`_R` diagonals); run as jog in 8 directions
    (UAL 1 `Jog_*`, with `Jog_Fwd_LeanL/R_Loop`); sprint (`Sprint_Enter`, `_Loop`, `_Exit`); crouch
    (`Crouch_Enter`, `_Exit`, `_Idle_Loop`, 8 directions); jump (`Jump_Start`, `_Loop`, `_Land`;
    `DoubleJump`, `NinjaJump_*`); a hard landing (`LiftAir_Fall_Impact`, `LiftAir_Fall_Air_Loop`);
    turns in place (`Turn90_L/R`, `Turn180_L/R`); slide (`Slide_Start`, `_Loop`, `_Exit`); getting
    up (`KipUp`, `LayToIdle`, `IdleToLay`); `Roll`, `Dodge_Left/Right`; hit reactions (`Hit_Chest`,
    `_Head`, `_Shoulder_L/R`, `_Stomach`, `Hit_Knockback`); `Death01/02`; pistol (`Pistol_Aim_Up`,
    `_Neutral`, `_Down`: a ready aim offset; `_Idle_Loop`, `_Reload`, `_Shoot`); bow; sword;
    `Walk_Carry_Loop`; `Push_*`; `Interact`, `PickUp_Kneeling`, `PickUp_Table`, `Chest_Open`;
    `OverhandThrow`; climbing, vaults (`SafetyVault`, `ClimbUp_1m/2m`, `StepUp`), swimming, sitting,
    emotes.
  - Missing (the gap clips' candidates): walk and jog **starts and stops** per foot (only sprint has
    an enter and an exit), a dedicated fall loop (`Jump_Loop` or `LiftAir_Fall_Air_Loop` may serve),
    a tumble loop, crouch turns, **rifle** clips (none: pistol, bow and sword only), a carry idle.
- **What it changes for step 6:**
  - The library's own mannequins (male in the GLBs, likely in `UAL1.blend` too; female in UAL 2) are
    ready characters on the reference rig at about 13,700 triangles: a **mid-poly** case with
    fingers.
  - "More bones" from MPFB2 then means its **default skeleton** (face and toe bones), not its
    game-engine skeleton, which is close to this one; check its bone count in Blender.
  - The Ækasha mannequin (Phase 2) stays the low-poly case, built on this rig.

**As built:**

- Step 3: `src/toolkit/animations/CREDITS.md`, by hand (like `fonts/CREDITS.md`; nothing generates
  it): a row per clip library, `ualHumanoid` the first. The two packs' `License.txt`s are identical
  (CC0 1.0 Universal, "Models by @Quaternius"), as are their `README.txt`s (the `_RM` file has root
  motion baked into every clip, the other none; `root_motion_toggle.py` switches it for a re-export;
  the clips browsable in quaternius.com's Animation Viewer) and their `root_motion_toggle.py`s. UAL
  2's `Female Mannequin/README.txt`: no clips, "both mannequins share the same rig and very similar
  proportions". The folder's layout rules (R5) landed with it in `devTools/layout/layoutRules.ts`:
  `animations/<setId>/` and `animations/CREDITS.md` (the layout check reads untracked files too, so
  the credits file needed its rule now).
- Step 4, in Blender 5.3 through MCP: a new empty file (the open one was the untouched factory
  scene, nothing to save), `UAL1.blend`'s `Armature` and `Mannequin` and both packs' 254 actions
  appended (`libraries.load`, the packs' files never opened or saved); the GLBs read in WSL by a
  script (their JSON and binary chunks). The working file was never saved.
  - **The .blend files:** a Rigify rig, one armature `Armature` of **382 bones**: the 65 deform
    bones (renamed to the Unreal names, collection `DEF`, `root` in `Root`), the controls (`torso`,
    `hips`, `chest`, `neck`, `head`, `shoulder.L/R`, per limb IK and FK and tweak sets, the
    fingers'), `ORG-` and `MCH-` bones; the `WGT-rig_*` widget objects, `rig_ui.py` (Rigify's
    panel; not run) and the mannequin mesh `Mannequin`. UAL 2's file is the same rig. The female
    mannequin's file has the same rig plus Rigify's `metarig`. Scene: 30 fps, metric, scale 1.
  - **Control rig against the deform bones:** the deform hierarchy is exactly the GLBs' (`root`'s
    parent the `Armature` node there); 52 deform bones follow controls through constraints
    (`COPY_TRANSFORMS` / `COPY_ROTATION` + `LIMIT_SCALE`, the spine's `STRETCH_TO`); the 13 others
    are `root` (itself Rigify's root control: root motion is keyed on the exported bone) and the 12
    leaf bones (`*_04_leaf_*`, `ball_leaf_*`), unconstrained and **unweighted**, as is `root`: 52
    bones deform the mesh. The actions key the controls only (about 80 bones each; the deform
    `root` the only deform one), **legs in IK** (`thigh_parent.*["IK_FK"] = 0`: `foot_ik`,
    `foot_heel_ik`, `foot_spin_ik`, `toe_ik`, `thigh_ik`), **arms in FK** (`IK_FK = 1`), the
    fingers on their controls, `torso["neck_follow"] = 0.5`; Rigify's switches keyed in every
    action. `A_TPose` keys 144 bones, the deform ones directly, and 12 stale channels of bones that
    no longer exist (`foot_end_*`, `*_04_end_*`). A gap clip (Phase 5) is keyed on these controls.
  - **Actions:** Blender 5 layered actions (one layer, one slot `OBLegacy Slot`), no markers, none
    flagged cyclic or with a manual range; every one starts at frame 0 but `Crouch_Bwd_R_Loop`
    (keys from −12). **`root_motion_toggle.py` doesn't run in Blender 5**: it mutes
    `action.groups["root"]` and `action.fcurves`, the legacy API layered actions replaced (now
    `action.layers[0].strips[0].channelbag(slot).fcurves` / `.groups`). In the .blend, root motion
    is on (no root channel muted).
  - **The GLBs:** each pack's `UAL<n>.glb` and `UAL<n>_RM.glb` hold the same mannequin mesh (13,744
    triangles, 6,994 vertices, 2 primitives, `M_Main` and `M_Joints`, `TEXCOORD_0` and `_1`, one
    `JOINTS_0`/`WEIGHTS_0` set: the mesh has up to 7 influences, 145 vertices over 4, cut to 4 by
    the exporter; 1.83 m tall), the mesh node a child of `Armature`, one skin of 65 joints, no
    `skeleton`; UAL 1's and UAL 2's skeletons are identical (names, order, rest). Every clip:
    `LINEAR`, sampled at every frame (30 fps; `keys = frames + 1`, the duration `frames / 30`),
    **all 195 channels** (65 bones × T, R, S: Quaternius' settings keep every channel, so most are
    constant). About 2.6 KB per frame as float32: **about 16 MB of each 21 MB file is animation**
    (UAL 1: 120 clips, 204 s; UAL 2: 134 clips, 183 s). Quaternius' export settings
    (`Blender_Export_Settings.png`): deform bones only, rest position armature, sampling on, the
    animation optimizer off, "force keeping channels for bones" on.
  - **Root motion:** the non-root-motion GLB **is** the `_RM` one with `root` at rest: every other
    channel matches to 3·10⁻⁵ (IK float noise) in both packs. So one `_RM` export serves both (the
    import extracts the root curves and plays the clip in place, p380 D8): R4 and Phase 2 amended
    to one export. Root motion is authored as round numbers on `root` (XYZ Euler), along
    glTF +z = the character's forward (`Walk_Loop` 1.30 m, `Jog_Fwd_Loop` 5.0 m), and
    **jumps keep the root on the ground** (the height is in the pelvis: `Jump_Start` starts
    crouched, pelvis 0.52 m, and ends extended, the foot at 0.44 m; `Jump_Loop` holds it). Root
    leaves the ground in the climbs, vaults, `LiftAir*`, `Sword_Aerial*` and `JogToFlip`.
  - **Turns in place live entirely on `root`:** `Turn90_L` turns `root` +90° (left), `Turn180_R`
    −180°; with root at rest the feet step and the head swings (4-49° mid-clip) but the clip ends
    facing where it started. So a turn clip needs its root yaw (D6's presentation offset catches
    the capsule up along it, p385), and the non-root-motion export's turns don't turn.
  - **Rest pose:** a **T-pose** (the arms along ±X, horizontal), `root` at the origin, the head's
    tip at about 1.80 m, facing Blender's −Y (the engine's +z: no correction). The capsule's
    default `height` is 1.6 m (`DEFAULT_CONFIG`): p385 sizes it or the visual.
  - **Loops:** 101 `_Loop` actions, each compared first frame against last (deform bones, root at
    rest): all close (the last frame repeats the first; a loop's duration includes it) but
    `Crouch_Bwd_R_Loop` (closes over 0-60; the GLB exports −12-60 as a 2.4 s clip with a 0.4 s
    lead-in: trim it), `Sword_Aerial_Combo_Loop` (7°), `Zombie_Run_L_Loop` (head 10°),
    `Spell_Double_Shoot_Loop` (a finger leaf 2°). A first pass read stale poses: Rigify's
    constraints settle only on a second `frame_set` after switching action (evaluate twice).
  - **Root speed against the feet** (a foot within 1 cm of its lowest point counted as planted;
    rough at 30 fps): the forward walks, jog and sprint slide about 10% of the root speed; the
    backward and sideways ones 35-60% (`Jog_Bwd_Loop`'s planted foot moves 1.9 of 3.2 m/s,
    `Walk_L_Loop`'s trailing foot 0.35 of 0.67 m/s). So the manifest's root speed isn't the feet's
    for those: p385's playback rate should come from foot contacts (Phase 1's manifest could
    record a foot-derived speed next to the root's).
  - **Speeds** (root motion over the cycle): walk 0.98 (`Walk_Loop`) / 1.01 (`Walk_Fwd_Loop`), back
    1.05, left 0.67, right 0.60, forward diagonals 1.06, back diagonals 1.38 m/s; jog forward 5.36,
    back and sides 3.21, forward diagonals 6.06, back diagonals 4.55; sprint 8.25; crouch forward and
    back 0.75, sides 0.50, forward diagonals 0.88; slide loop 4.5. The dynamic controller's defaults:
    `maxVelocity` 3.7 (walking), ×1.5 running (5.55), ×0.9 crouching (3.33): the walk clip at 1
    m/s and the crouch at 0.75 are far from them (p385: the blend space's speeds, or the config).
  - **The female mannequin** (`Mannequin_F.glb`, 14,612 triangles, one UV set): the same 65 joints
    in the same order and hierarchy; only the clavicles (0.191 m against 0.221 m, 9° apart) and
    the upper arms (0.221 m against 0.274 m) differ. The male clips play on her unchanged.
  - **The clip table** (p380's list against both packs; frames at 30 fps; "RM" = root motion).
    **Bold** clips are in the free Standard tiers (read from the Standard zips' `_RM` GLBs in the
    user's Windows downloads, never extracted: 43 clips each, `A_TPose` included, the same 65
    joints, the same `License.txt`); the rest are in the paid tiers (UAL 1's Pro has all 120, its
    Source adds the .blend; UAL 2 has Standard and Source only). Every tier is CC0, so the template
    ships paid clips; the free tiers hold only the forward basics.

    | p380's row | In the library | Missing |
    |---|---|---|
    | Idle | **`Idle_Loop`** (U1, 75 f) | |
    | Idle fidgets | `Idle_LookAround_Loop` (U1, 138), `Idle_Tired_Loop` (U1, 69), **`Idle_Talking_Loop`** (U1), **`Idle_FoldArms_Loop`**, **`Idle_No_Loop`**, **`Idle_TalkingPhone_Loop`** (U2) | |
    | Stance idles | crouch **`Crouch_Idle_Loop`** (U1, 88); pistol **`Pistol_Idle_Loop`** (U1, 50); sword **`Sword_Idle`** (U1); shield **`Idle_Shield_Loop`** (U2); spells `Spell_*_Idle_Loop` (**`Spell_Simple_Idle_Loop`**) (U1); one hand holding **`Idle_Torch_Loop`** (U1), **`Idle_Lantern_Loop`** (U2) | carry idle (two hands), rifle idle |
    | Walk, 8 directions | `Walk_Fwd/Bwd/L/R_Loop` and the four diagonals `Walk_Fwd_L/R`, `Walk_Bwd_L/R` (U2, 40 f, RM); **`Walk_Loop`**, **`Walk_Formal_Loop`** (U1, 40 f) | |
    | Run, 8 directions | as jog: `Jog_Fwd/Bwd/Left/Right_Loop` (**`Jog_Fwd_Loop`**), `Jog_Fwd_L/R`, `Jog_Bwd_L/R` (U1, 28 f, RM), `Jog_Fwd_LeanL/R_Loop` | |
    | Sprint | **`Sprint_Loop`** (U1, 20 f), `Sprint_Enter` (26 f, 2 m: from standing, 0.55 m/s at its start), `Sprint_Exit` (50 f, 1 m: to standing) | |
    | Starts (per foot, 90°, 180°) | only `Sprint_Enter` | walk and jog starts from idle per first foot, at 90° and 180° |
    | Stops (per planted foot) | only `Sprint_Exit` | walk and jog stops per planted foot |
    | Pivot (180° while running) | | pivot |
    | Turn in place | `Turn90_L/R` (U1, 60 f), `Turn180_L/R` (U2, 50 f); yaw on `root` only | |
    | Crouch | `Crouch_Enter`, `Crouch_Exit` (U1, 25 f), **`Crouch_Idle_Loop`**, 8 directions `Crouch_*_Loop` (**`Crouch_Fwd_Loop`**; U1, 60 f, RM; `Crouch_Bwd_R_Loop` to trim) | crouch turns in place |
    | Jump | standing take-off **`Jump_Start`** (U1, 40 f, in place), air loop **`Jump_Loop`** (U1, 75 f), `DoubleJump`, **`NinjaJump_Start`**, **`NinjaJump_Idle_Loop`**, `NinjaJump_Double` (U2) | running take-off |
    | Land | soft **`Jump_Land`** (U1, 38 f), **`NinjaJump_Land`** (U2); hard `LiftAir_Fall_Impact` (U2, 20 f); **`Roll`** (U1, 44 f, 5 m RM) | (the moving landings' additive impact is made from a land clip, p385) |
    | Fall | **`Jump_Loop`**, `LiftAir_Fall_Air_Loop` (U2, 39 f), `LiftAir_Fall` (U2) | |
    | Slide | **`Slide_Start`** (25 f, 4 m), **`Slide_Loop`** (60 f, 9 m), **`Slide_Exit`** (15 f, 2 m) (U2, RM) | |
    | Tumble, get up | `KipUp`, **`LayToIdle`**, `IdleToLay` (U2); **`Hit_Knockback`** (U2, 3 m back) | tumble loop; get up from the front (`KipUp` and **`LayToIdle`** both start on the back, the chest up; `IdleToLay` lies down on the back; `Death02` ends face down) |
    | Lean | `Jog_Fwd_LeanL/R_Loop` (U1: an additive by difference with **`Jog_Fwd_Loop`**) | slope leans (or a pose modifier, p385) |
    | Aim offsets | pitch only: **`Pistol_Aim_Up/Neutral/Down`** (U1, 5 f poses), `Bow_Aim_Up/Neutral/Down` (U2) | aim yaw; any rifle aim |
    | Pistol | **`Pistol_Idle_Loop`**, **`Pistol_Shoot`** (19 f), **`Pistol_Reload`** (50 f) (U1) | pistol equip and unequip |
    | Rifle | | all: idle, aim, fire, reload, equip, unequip |
    | Melee (beyond p380's list) | sword (U1, U2: 40+ clips, enter and exit), `Melee_*`, `Punch_*`, `Kick`, shield (U2) | |
    | Carry | two hands walking **`Walk_Carry_Loop`** (U2, 60 f) | carry idle (one and two hands), carry with one hand |
    | Interact, pick up | **`Interact`**, `PickUp_Kneeling`, **`PickUp_Table`**, `Drink` (U1), **`Chest_Open`**, **`Consume`** (U2) | |
    | Throw | **`OverhandThrow`** (U2, 40 f) | |
    | Hit reactions | **`Hit_Chest`**, **`Hit_Head`**, `Hit_Shoulder_L/R`, `Hit_Stomach` (U1, full body: additive by difference), **`Hit_Knockback`** (U2) | hits from behind (the clips' directions are named, not looked at) |
    | Emotes | `Celebration`, **`Dance_Loop`**, `Crying` (U1), `Surprise`, **`Yes`**, **`Idle_No_Loop`** (U2) | |
    | Later (not this epic) | `Death01/02`, `Swim_*`, `Climb_*`, `ClimbLedge` (U1); `ClimbUp_1m/2m`, `SafetyVault`, `StepUp`, `WallRun_*`, `GetOffWall_2m` (U2); crawl, sitting, push, farming, fishing, zombie locomotion | |

    Step 5's candidates (the missing column, locomotion first): walk and jog starts and stops,
    a running pivot, crouch turns, a running take-off, a tumble loop, getting up from the front,
    a two-hand carry idle, pistol equip and unequip, aim yaw, and the whole rifle set.
- Step 5 (decided with the user, 2026-12-07): **the gap clips are the movement ones**, 23 clips,
  listed in Phase 5 in priority order: walk and jog starts (forward, 90° and 180° each way) and
  stops (per planted foot), a jog pivot each way, crouch turns (90° and 180° each way), a running
  take-off, a tumble loop and getting up from the front. Crouch starts and stops and a walking pivot
  aren't made (the crouch is slow enough to blend in; a walk reverses through a stop and a 180°
  start). **The upper-body gaps wait for p386** (a carry idle, pistol equip and unequip, aim yaw,
  the rifle set): aim yaw may be a pose modifier rather than clips, and the rifle set is too large
  for keyframed test clips; p386 decides, with another CC0 source in view.
- Step 6's findings (before the decision): MPFB 2.0.18's skeletons (its `data/rigs/`, read in
  Blender; the weights CC0): `game_engine` 53 bones, **the library's names less its 12 leaf
  bones** (`Root` and `head` where the library has `root` and `Head`; fingers, no twist, no face);
  `game_engine_with_breast`; `default` 163 (55 face, 28 toe, 30 finger bones); `default_no_toes`
  137; `cmu_mb` 31; `mixamo` 52; Rigify's `human` 185 and `human_toes` 213. So the game-engine
  skeleton's retarget is a two-bone rename plus a rest-pose correction (open question 1), and
  "more bones" means `default`. The female mannequin shows the proportions question for any
  second character on the library's rig: the clips carry every bone's translation (constant, the
  male's lengths), so a character keeps its own proportions only when the evaluator takes those
  tracks from the character's rest (p382; Phase 1's constant-track strip leaves them out).
- Step 6 (decided with the user, 2026-12-07): **three humanoid characters**: the Ækasha mannequin
  (low-poly, Phase 2), Quaternius' male mannequin shipped as `ualMannequin` (mid-poly, Phase 2: no
  modelling, so p382 has a character on the library's exact rig from the start) and the MPFB2
  human on MPFB's **`default` skeleton** (163 bones; Phase 3: a real retarget, baked). **The gap
  clips live beside the library** (`animations/ualHumanoid/`). Amended: R2, R4, R5, Phases 2, 3
  and 5, open question 1, and p380's Test assets table.

### Phase 1: The pipeline keeps and describes animation — done

1. Import JSON options for animation (`optimize.animation`, `AssetsConfigSchema.ts`): `keep` (a
   clip keep-list, names or globs; default all), `stripConstantTracks` (default on: a track whose
   value never changes is dropped, its value left in the rest pose), `resample` (gltf-transform's
   lossless keyframe reduction, default on), and `cubicToLinear` (bake `CUBICSPLINE` samplers to
   `LINEAR`, default on; p382 reads `LINEAR` and `STEP` only).
2. A warning when 8-bit weights change a vertex's influences beyond a tolerance, naming the mesh,
   with the fix (`quantize: false`, or 16-bit weights if gltf-transform's option takes them).
3. The **animation manifest** (p380 D5): per import, its skins (bone names, parents, rest
   transforms) and clips (name, duration, frame count, the root curves' summary: distance, average
   speed, turn), written with the output's record in `assets.lock.json` and into the generated data
   by the gather. Markers and notifies come from the clip set (p384); the manifest holds what the
   file says.
4. Tests next to the encoder (a tiny generated rig in gltf-transform: constant-track strip, keep-list,
   cubic bake, the manifest's shape).

**As built** (the detail: `devTools/assetPipeline/CLAUDE.md`'s Skins and animations; the how-to:
`hub/pages/techniques/asset-optimization/guide.md`'s Skins and animations):

- **Step 1, `optimize.animation`** (`AnimationSettingsSchema`, at every level like `mesh`, `false`
  keeps the clips as they are): a third side in `settings.ts` with its own pass-through reason; the
  project's only switch for it is `enabled` / `AEK_ASSETS_OPTIMIZE` (no `AppConfig` change). The
  step (`gltfAnimation.ts`) runs first in `encodeGLTFAsset`, before the merge (a node whose every
  channel it drops is static there): keep-list (globs on clip names, an unmatched entry warns), cubic
  bake (60 keys a second plus the source's), constant strip, `resample` (tolerance 1e-4, its own
  cleanup off: it dedups the geometry's accessors too), then byte-equal sampler accessors shared.
  - **"Constant" means constant at its node's rest value** (within 1e-4, a quaternion's sign
    aside): a track held away from its rest stays (resample shrinks it to two keys). So **p382's
    evaluator plays a missing track as the character's rest pose**: that is also what keeps a
    character's own proportions on the library's clips (Phase 0, step 6).
  - A clip keeps its time range: the widest stripped tracks go back until the kept ones cover it
    (`A_TPose` keeps one track and its 2.5 s).
  - gltf-transform 4.5.1's `AnimationSampler` has no default interpolation (its defaults method is
    misnamed): a sampler made in code is set to `LINEAR`, or `resample` skips it.
  - **On UAL 1's `_RM` GLB** (in memory, nothing written): channels 23,400 → 5,999, keyframes 1.2 M
    → 121 k, **animation data 15.6 MB → 2.1 MB** before any keep-list, in 0.6 s. Open question 2
    (whether resample keeps a fast clip's look) stays for Phase 2's playback check.
- **Step 2, the weights:** `mesh.weightBits` (8 or 16, default 8; Draco keeps 12). The warning
  found more than rounding: gltf-transform 4.5.1's renormalization wraps a vertex's smallest weight
  below 0 to 255 (2 of 1,000 random 8-influence vertices summed to about 2;
  `docs/issues/i265_gltf-transform-weight-renormalization-wrap.md`, not filed yet). So the pipeline
  rounds each vertex's weights itself (largest remainder, summing to exactly one) before quantizing,
  and checks the result: each influence within one step (0.39 % at 8 bits), so the 1 % warning only
  catches a regression now. Rounding alone measured at most 0.58 % with 4 influences, so the
  library's 4-influence mannequin needs no 16-bit weights.
- **Step 3, the manifest** (`AnimationManifestSchema` in `src/_engine/schemas/`, built by
  `gltfAnimationManifest.ts` on the document as written):
  - **`nodes`, not bones:** the skin joints, the animated nodes and their ancestors, with each one's
    file index, parent and rest TRS. A clip-only GLB from Blender (the library's, R4) has no skin,
    so its skeleton is the animated nodes; ancestors bring the `Armature` node in. **p382 maps
    channels and joints by the file index** (GLTFLoader renames nodes), as risk 2 says.
  - `skins` (joints as indices into `nodes`, root joint), `root` (the first skin's root joint, else
    the shallowest animated node: the library's `root`), and per clip `duration`, `start` (when not
    0), `frameRate` (the source's key spacing, read before `resample`), `frames`, `tracks`,
    `rootMotion` (`delta`, ground `distance`, `speed`, `turn` in radians, + left).
  - **Not done:** markers and notifies (the clip set's, p384, as planned), and a foot-derived speed
    beside the root's (Phase 0's note on the sideways and backward clips): it needs the feet's roles
    (`*.rig.json`, p384), so p385 measures it.
  - In the lock entry and **development data only** (`__animation`): production gets none until
    p382 decides what the runtime reads (`RuntimeTypes.test.ts` lists it as a tooling key). A GLB
    passed through (`optimize: false`) has none.
  - On UAL 1's `_RM` GLB: 66 nodes, every clip at 30 fps, Phase 0's speeds to the digit (walk
    0.975, jog 5.36, sprint 8.25 m/s; `Turn90_L` +90°, `_R` −90°), 26.6 KB of JSON for 120 clips.
    `Crouch_Bwd_R_Loop` reads 2.4 s and 1.28 m/s with its lead-in (Phase 2 trims it to 0.75).
- **Step 4, tests:** `gltfAnimation.test.ts`, `gltfWeights.test.ts`,
  `gltfAnimationManifest.test.ts` (on `gltfAnimationTestRig.ts`, shared), `generated.test.ts`,
  and the animation side in `settings.test.ts` and `switches.test.ts`.

### Phase 2: The library and the mannequin — done

1. The `ualHumanoid` clip GLB: the library's skeleton and the clips on p380's list, with root
   motion (R4; p382 reads the root curves and plays in place without `root`), both packs in one
   file. Built by a script run in a background Blender (`devTools/blender/`, like
   `buildTerrainTemplates.py`, so it's made again from `source/raw/`): `UAL1.blend`'s armature,
   both packs' actions appended, `Crouch_Bwd_R_Loop`'s range set to 0-60 (its −12 lead-in,
   Phase 0), the keep-list's actions exported deform bones only, no mesh, sampled, root motion on.
   (The alternative, merging the two `_RM` GLBs with gltf-transform, trims nothing and drops the
   mesh by hand; the Blender route is also where the gap clips are made, Phase 5.) Its
   `*.importedAsset.json`, `yarn assets --only ualHumanoid`. Size against the budget it gets (devTools/sbp), each clip's
   share listed: the raw per-frame cost is 2.6 KB (65 bones × TRS, float32, every channel kept),
   so constant-track stripping (Phase 1) matters most.
2. **Quaternius' mannequin** (`ualMannequin`): `UAL1.blend`'s `Mannequin` on the deform bones,
   exported without clips by the same script (no Rigify controls or widgets in the GLB), its
   import JSON naming the source in `debugData.description`, its role table (R3), `yarn assets`.
   The first character p382 plays clips on. (UAL 2's female mannequin, the same rig with shorter
   arms, isn't shipped; it's the proportions check if p382 needs one.)
3. The **Ækasha mannequin** in Blender (MCP): about 1,500 triangles, segmented (a part per bone, the
   joints overlapping so bends stay closed), in the brand's colours, on the library's armature;
   weights from the parts (rigid) with smoothing at the joints; its rig role table (R3). Export the
   mesh and skeleton without clips (R4).
4. Both mannequins play a library clip in Blender (a screenshot of a walk frame into the plan).

**As built:**

- **Step 1, the library:** `devTools/blender/buildUalHumanoid.py` (run line in its header; about
  30 s): a fresh file, `UAL1.blend`'s `Armature` appended, the keep-list's actions appended from
  both packs (a keep entry matching none, a name in both packs or a renamed append fails),
  `Crouch_Bwd_R_Loop` given a manual range 0-60 (the exporter honours it), every other action
  removed (the armature brings `A_TPose` as its own action, which the exporter's
  `export_anim_single_armature` would export too) and its NLA tracks, then the armature exported
  alone: `export_def_bones`, `export_rest_position_armature`, force sampling, the exporter's
  optimizer off (Quaternius' settings). The log's thousands of warnings are Phase 0's stale
  channels (`*_04_end_*`) and Rigify's mixed rotation modes: harmless.
  - **The keep-list lives in the import JSON** (`optimize.animation.keep`), and the script reads
    it there: one list, which the pipeline's keep then confirms. 73 clips from p380's rows (the
    clip table's "In the library" column): idle and three fidgets (`Idle_LookAround`,
    `_Tired`, `_FoldArms`), `Idle_Lantern_Loop` (one hand carrying, for p386), walk and jog in 8
    directions (U2's `Walk_*` set, not U1's `Walk_Loop` / `Walk_Formal_Loop`) and the jog leans,
    sprint's three, the four turns, crouch's enter, exit, idle and 8 directions, `Jump_Start`,
    `_Loop`, `_Land`, `LiftAir_Fall_Air_Loop`, `LiftAir_Fall_Impact`, `Roll`, slide's three,
    `KipUp`, `LayToIdle`, `Hit_Knockback`, the pistol's six, `Walk_Carry_Loop`, `Interact`,
    `PickUp_Kneeling`, `PickUp_Table`, `Chest_Open`, `OverhandThrow`, the five hits, `Yes`,
    `Idle_No_Loop`, `Dance_Loop`. Not kept: the "Later" row, melee, bow, spells, `A_TPose` (the rest
    pose is the T-pose), `DoubleJump` / `NinjaJump_*`, and `Death02` (Phase 5 reads it from the
    .blend, not the GLB).
  - **Checked against Quaternius' own exports:** every kept clip, every channel and key equal to
    `UAL<n>_RM.glb`'s (error 0; `Crouch_Bwd_R_Loop` equal to the reference's keys 12-72); the 66
    nodes' rest equal. The GLB has no mesh and an unused skin (the exporter writes one; the
    pipeline's prune drops it).
  - **Sizes:** the source GLB 11.27 MB (every channel, every frame). The output 1.23 MB
    (`downloadMB` budget 1.3 in its JSON): channels 14,235 → 3,734, keyframes 619 k → 63 k,
    sampler data 8.08 → 1.08 MB; **gzipped 292 KiB**. Each clip costs 7-38 KiB of the file
    (`Idle_LookAround_Loop` the most, the 2-key aim poses the least), **about 70 % of it glTF JSON**:
    after `resample` each channel has its own times, so 4,372 accessors (861 KiB of the 1.2 MB is
    the JSON chunk). Sharing a clip's input accessors (resampling every channel of a clip onto the
    union of their kept times) would cut most of it: a pipeline follow-up, not this phase.
  - **The quantized meshopt codec is lossy for animation** (Phase 1's grounding said unchanged):
    `meshopt()`'s `FILTER` method stores sampler outputs as 16-bit quaternions (rotation) and
    12-bit-mantissa exponentials (translation, scale). It's most of the size win (the same file
    with the lossless `QUANTIZE` method: 3.6 MB gzipped against 0.6). Open question 2 now covers
    both (resample and the filters): Phase 2 step 4's playback.
  - The pipeline warns `reorder: No qualifying primitives found` on a file without meshes
    (`meshopt()` reorders before it quantizes); harmless.
  - **The source GLB is the exporter's optimized one** (decided with the user, 2026-12-07):
    `export_optimize_animation_size` on, 4.39 MB against the full export's 11.27 (the first step-1
    commit has the full one), lossless (7·10⁻⁶ against the full export, which was the one checked
    against Quaternius'; some constant channels written as `STEP`), the same output to within 4 KB
    (1.22 MB). Its cost: the three 5-frame aim poses become 2-key clips, so the manifest reads them
    as 6 fps, 1 frame (the frame rate is read from the source's key spacing).
- **Step 2, `ualMannequin`** (`src/toolkit/models/characters/ualMannequin/`): the same script's
  `mannequin` output, `UAL1.blend`'s `Armature` and `Mannequin` exported together without clips (the
  same exporter settings). **Equal to the mannequin in Quaternius' `UAL1.glb`**: positions, normals,
  both UV sets, weights and indices identical, the same 65-joint skin by name (bind matrices equal);
  only the skin's **joint order** differs (Blender writes a parent's children in another order after
  the append: `clavicle_l`, `clavicle_r`, then `neck_01` under `spine_03`; the library's node order
  matches ours, not the reference's). So nothing maps joints across files by index: the clip GLB
  and the character GLB are matched by name (p382). The exporter cuts the few 5-7 influence
  vertices to 4 (its one warning), as Quaternius' export did. No textures: two materials of base
  colour only (`M_Main` orange, `M_Joints` purple), kept; the two UV sets (`UVMap`, `map1`) kept
  too ("as it comes"). Output 617.5 KB → 125.3 KB (meshopt, 8-bit weights, no warning).
  - **Its role table** `ualMannequin.rig.json` beside the import (p380 D5: a rig per import),
    provisional until p384's schema: `{ id, importedAsset, roles }`, 53 roles (`ROOT` the
    root-motion bone, `HIPS`, `SPINE_1`-`3`, `NECK`, `HEAD`, per side `LEFT_` / `RIGHT_` +
    `SHOULDER`, `UPPER_ARM`, `LOWER_ARM`, `HAND`, `THUMB_1`-`3` and the other four fingers' `_1`-`3`,
    `UPPER_LEG`, `LOWER_LEG`, `FOOT`, `TOES`); the leaf bones have none. No gathered suffix yet, so
    the gather skips it; each role checked to name one of the skin's joints.
- **Step 3, `aekashaMannequin`** (`src/toolkit/models/characters/aekashaMannequin/`): **made by
  script, not by hand through MCP**, so it can be made again like the other two: the build script's
  `aekasha` output on `UAL1.blend`'s `Armature` (so the skeleton is the library's exactly: its 66
  nodes' rest equal to `ualMannequin`'s), the mesh from `devTools/blender/aekashaMannequin.py`.
  `--renders <dir>` renders each character built from the front, the side and the back at rest and
  in `Jog_Fwd_Loop`'s frame 7 (Workbench, the camera framing the deformed mesh, so root motion stays
  in view), which is how it was looked at.
  - **The mesh:** 1,404 triangles, 1,126 vertices, 1.82 m. A part per bone lofted along it at rest
    (rings of 8, 10 on the head, 6 on the neck; boxes for the hands and feet), closed by fans; ball
    joints at the shoulders, elbows and knees (UV spheres 8 × 5); a **mitten**: a palm box and three
    segments along the middle finger, each weighted a quarter to the four fingers' bones of its
    knuckle, and a thumb of three. No clavicle part (the shoulder ball rides the upper arm). Faces
    turned outward by bmesh after building (each part is a closed shell), round parts smooth, boxes
    flat.
  - **Weights:** rigid per part, plus the seams: the torso's segments share their seam rings half and
    half with the neighbouring bone, the limbs' rings at the elbow and knee 35 %. The jog pose bends
    closed; no slate part goes below the feet in four jog frames.
  - **Colours:** vertex colours (`COLOR_0`, linear floats) under one material `M_Aekasha` (white base
    colour × the colours, roughness 0.6): one primitive, one draw. The brand's: slate `#7d899b` body,
    navy `#2b3a52` neck, ball joints and feet, accent cyan `#3fd8f2` for the visor (the facing) and
    the **left** shoulder ball (which side is which: a mirrored clip shows). The exporter's
    `export_vertex_color: MATERIAL` (set for every output; `ualMannequin`'s and the library's GLBs
    are unchanged by it). p382's skinned import has to keep the `color` attribute (GLTFLoader's
    material turns `vertexColors` on).
  - Its import JSON, and `aekashaMannequin.rig.json`: `ualMannequin`'s roles (the same bone names).
    Output 92.2 KB → 28.6 KB. The build is deterministic (a rebuild is a cache hit).
- **Step 4, playback** (`devTools/blender/checkUalPlayback.py`, run line in its header; about 20 s;
  output in `.cache/verify/ualPlayback/`: `report.json` and the renders): the **encoded outputs**
  (the lock's URLs: resampled, stripped, meshopt-filtered) imported into a background Blender, each
  mannequin's armature given the library's actions by bone name, every bone reset to rest before a
  clip (Blender keeps a bone's pose when the next action doesn't key it; a stripped track means the
  rest pose: so does p382's evaluator). Both play every clip; the walk at `Walk_Fwd_Loop`'s frame
  10 (the left mannequin Quaternius', the right the Ækasha one):

  ![Both mannequins in Walk_Fwd_Loop, frame 10](images/p381_walkFrame.webp)

  - **The library's output kept no skin**, so Blender imported its joints as empties and nothing
    could be played by bone name: meshopt's quantize prunes a skin no mesh uses (and the skin is the
    skeleton's definition for a tool; three's GLTFLoader also marks nodes as bones only from a skin).
    Fixed in the pipeline: a file without primitives skips `meshopt()` and gets the extension with
    its filters alone (`compressGeometry`, `gltf.test.ts`, `GLTF_ANIMATION_VERSION` 2), which also
    ends the `reorder` warning. The output 1.23 MB (+3.4 KB: the bind matrices), its manifest now
    with the skin.
  - **The encode's cost, measured** (open question 2): every deform bone's world head on
    `ualMannequin`'s import against the original Rigify action, every frame of every clip. First
    run: 68 clips within 0.2-1.5 mm, `Crouch_Idle_Loop` 2.5 mm, the four turns 6.8-8.4 mm and
    `Turn180_R` 62 mm. Two causes:
    - gltf-transform's `resample` isn't error-bounded: it drops a key when it lies on the
      interpolation between the last kept key and the next one (a frame away), so a long smooth
      change drifts past the tolerance (`Crouch_Idle_Loop`'s 2.5 mm).
    - The turns are constant-speed yaws on `root` (2.9° a frame, then a hold), so slerp needs only
      their ends and the corner: 3 keys, exact. But Blender lerps a quaternion's components between
      keys (nlerp), which bends a 90° or 176° span off slerp's path: the 7-62 mm were Blender's
      playback of sparse keys, not a wrong asset. (A first check in Node blamed `resample` for
      0.92° on the turns: it read the output's normalized 16-bit rotations as raw integers.)
  - **Fixed:** our own reduction, `devTools/assetPipeline/gltfResample.ts`' `resampleBounded`, run
    by gltf-transform's `resample` transform in place of its own (`GLTF_ANIMATION_VERSION` 3): a key
    goes only when every source key between the two kept around it is within 1e-4 of their
    interpolation, a rotation's under **both slerp and nlerp** (and its span's ends under 180°
    apart), so a clip plays the same whichever a runtime uses (three's mixer slerps; p382's
    evaluator may nlerp for speed). Tests `gltfResample.test.ts`.
  - **After the fix:** every clip within 1 mm of the original rig (the largest 0.95 mm,
    `Hit_Knockback` and `Roll`; the median clip 0.42 mm; the turns 0.3-0.6 mm), the rest of the
    floor meshopt's 16-bit rotations and 12-bit translations. The output 1,230,200 bytes (1.23 MB,
    budget 1.3), keyframes 63,521 (+880 against gltf-transform's).

### Phase 3: The high-poly human — done

1. An MPFB2 human (about 20-30k triangles; MPFB's `default` skeleton, 163 bones with face, toe and
   finger bones: R2, Phase 0 step 6), generated through MCP with MPFB2's operators; its clothes and
   textures from MPFB2's CC0 asset pack only. Record its rest pose (T or A) and bone axes against
   the library's.
2. Retarget the library's clips (and the gap clips) onto it in Blender (bone map by role, R3:
   the library's 52 weighted bones to their `default` counterparts, the face and toe bones left at
   rest; rest-pose correction), bake them into a clip GLB of its own, `mpfbHumanClips`. The steps
   written down for p389's guide.
3. Its role table, its export, `yarn assets`.

**As built:**

- **Step 1, the human** (`src/toolkit/models/characters/mpfbHuman/mpfbHuman.glb`): **made by script,
  like the mannequins**, `devTools/blender/buildMpfbHuman.py` (run line in its header; about 7 s; its
  `human` output, `--renders <dir>` for front, side and back), in a background Blender. MPFB is an
  extension of the user's Blender: `--factory-startup` still finds it, the script enabling
  `bl_ext.blender_org.mpfb` (it warns when MPFB isn't 2.0.18, fails when it isn't installed). The
  open Blender (an unsaved file with Phase 2's appended rig in it) was never touched. Deterministic
  (a rebuild is byte-identical).
  - **Through MPFB's own services:** `HumanService.deserialize_from_dict` on a `human_info` dict in
    the script (`HUMAN`, the shape MPFB's presets save), so the rig, the body parts and the clothes
    are added in MPFB's order (rig first: the clothes' weights are interpolated from the body's).
    A young adult man of average build (`gender` 1, the other macros 0.5, the default race mix), the
    skin `young_caucasian_male`, `low-poly` eyes (brown), `eyebrow001`, `eyelashes01`, `short02` hair,
    `male_casualsuit06` (white tee, jeans: short sleeves, so the elbows and forearms show the skinning)
    and `shoes01`; no teeth (7,120 hidden triangles) or tongue, no proxy (MPFB's are 27k or 3k
    triangles), no subdivision. Every asset of the installed pack is CC0
    (`packs/makehuman_system_assets.json`: 94 of 94). The tee's texture carries the MakeHuman logo
    (small on the chest, large on the back), as the pack has it.
  - **Baked for export:** the macro shape keys applied, the masks applied (the helpers, and the body
    under the clothes, MPFB's `Delete.*` groups), the parts joined into **one mesh, one skin, 7
    primitives** (a material each: `skin`, `eyes`, `eyelashes01`, `eyebrow001`, `short02`,
    `male_casualsuit06`, `shoes01`), the vertex groups that aren't bones removed. Materials are MPFB's
    `GAMEENGINE` type (a Principled BSDF over the mhmat's diffuse and normal maps), the alpha unlinked
    on the opaque parts and cut out on the cards (brows, lashes, hair: `Math: Round`, which the
    exporter writes as `MASK` 0.5, double-sided). Textures scaled down (skin, tee 1024; eyes, hair,
    shoes 512; brows, lashes 256; the pipeline encodes at 1024 anyway); the opaque base colours as
    JPEG (quality 90, saved to Blender's temp folder so the exporter copies the file), the normal
    maps and the cutouts' alpha PNG: the GLB 4.93 → **2.89 MB**. The exporter settings are
    `buildUalHumanoid.py`'s (deform bones, rest position armature); its one warning cuts the
    vertices over 4 influences to 4.
  - **31,820 triangles, 16,367 vertices**: the body 17,256 (after the clothes' deletes), the tee and
    jeans 7,168, hair 3,344, shoes 3,320, lashes 368, brows 192, eyes 172. A little over the 20-30k
    the step named; `short04` hair (1,050) would bring it to 29.5k.
  - **164 bones:** MPFB's `default` 163 (the body's 76 with `breast.L/R`; 30 finger bones, `finger1`
    the thumb from the wrist, `finger2`-`5` from `metacarpal1`-`4`; 28 toe bones, five toes per foot
    from `foot`, no single toe bone; 59 face bones with the eyes, jaw and tongue) **plus `ground`**:
    MPFB's `root` **is the hips** (at 0.913 m, its parent nothing), so the library's root motion has
    no bone to go on. `ground` is at the origin, unweighted, `root` parented to it, its rest rotation
    the library's `root`'s exactly (glTF −90° about x). Decided here, open for the review: the
    alternative is root motion written into the hips, which p382 would have to separate.
  - **Rest pose: MPFB's A-pose**, kept (the retarget's rest correction is the documented path):
    the upper arm 49° below horizontal (the library's 0°: a T-pose), **the elbow bent, the forearm
    angled forward** (direction (0.51, −0.47, 0.72) in glTF space; the wrist 0.21 m in front of the
    shoulder), the legs 6° apart (the library's 0°), facing Blender's −Y (the engine's +z) like the
    library. 1.74 m tall (the library's mannequin 1.83 m); the hips 0.913 m against 0.917.
  - **Bone axes against the library's** (each bone's rest frame in the glTF world, library bone →
    its MPFB counterpart; ΔY the angle between the along-bone axes, ΔX between the roll axes):
    `pelvis` → `root` ΔY 67° (MPFB's hips bone points forward, the library's up); the spine's three
    against MPFB's five (`spine05` lowest … `spine01`) and the neck against `neck01`-`03`: the roll
    axes equal (ΔX 0°), the along-bone axes 1-27° apart (the curves differ); `Head` → `head` 4°/0°.
    The arms, hands and fingers differ in both (ΔY 31-98° from the A-pose, ΔX 43-79° in roll);
    `thigh` → `upperleg01` 19°/15°, `calf` → `lowerleg01` 7°/7°, `foot` 1°/2°. So the retarget can't
    copy local rotations: it matches each mapped bone's world rotation relative to its rest
    (step 2).
  - **For the bone map (step 2):** MPFB splits each limb segment in two (`upperarm01`/`02`,
    `lowerarm01`/`02`, `upperleg01`/`02`, `lowerleg01`/`02`: twist and bend segments), adds
    `shoulder01` between the clavicle and the upper arm, `metacarpal1`-`4` under the wrist, and has
    five spine and three neck bones to the library's three and one.
- **Step 2, the retarget** (`src/toolkit/models/characters/mpfbHuman/mpfbHumanClips.glb`): the same
  script's `clips` output (the full run, both outputs, about 56 s, 45 of them the clips' export);
  the retarget itself is `devTools/blender/retarget.py`, a sibling module naming no rig
  (`RetargetMap` + `Retarget`: the path for any other rig), the bone map MPFB's
  (`retarget_map()` in the build script). Deterministic.
  - **The source is the library's source GLB** (`ualHumanoid.glb`, committed: every frame of the 73
    kept clips on the plain deform skeleton, 7·10⁻⁶ from the original actions, Phase 2), not the
    Rigify .blend files: no Rigify evaluation, and a clone without the paid downloads can bake it
    again. The gap clips (Phase 5) go through the same path from their GLB.
  - **The human is built in the same run** (both outputs make it; it is deterministic), so the
    clips' skeleton is the character's: all 165 nodes' rest equal to `mpfbHuman.glb`'s, and
    `mpfbHuman.glb` comes out byte-identical. The shared exporter settings moved into
    `devTools/blender/exportGlb.py` (both build scripts load it; Phase 2's three outputs rebuild
    byte-identical).
  - **How a frame is made** (`retarget.py`'s header):
    - **Rest correction:** the A-pose is first posed into the library's T-pose (each listed bone
      swung so its segment, its head to the next mapped bone's head, points as the library's: the
      upper and lower arms, every finger bone, the legs and feet; the hands also twisted so the
      index-to-pinky width lies as the library's). The trunk, clavicles and neck aren't: both
      rests stand them the same, their bone axes differ by convention only. Each mapped bone keeps
      `C` = its source's rest rotation⁻¹ × its posed rotation.
    - **Rotations in world space:** a mapped bone's world rotation is its source bone's × `C`, so
      bone axes and rolls never have to agree. The bones between mapped ones take a **share** of the
      next mapped bone's rotation: `spine05` and `spine03` half of `spine04`'s and `spine02`'s,
      `neck02` and `neck03` a third each of `head`'s, so the bend spreads along the chain; and
      `lowerarm02` takes **half the wrist's twist** (only the twist about its axis), so a turned
      hand twists the forearm along its length. Every other bone keeps its rest relative to its
      parent: `upperarm02`, `upperleg02`, `lowerleg02` (the limbs' second segments), `shoulder01`,
      the metacarpals, the toes and the face (and `breast.L/R`).
    - **Translations: two.** `ground` takes the library `root`'s position (root motion) and the hips
      their offset from rest in the root's frame, both × the hips' rest heights' ratio (0.9959);
      every other head follows its parent, so the human keeps his own proportions.
    - **The bone map** (the library's 52 weighted bones and `root`): `root` → `ground`, `pelvis` →
      `root`, `spine_01`/`02`/`03` → `spine04`/`02`/`01` (by height), `neck_01` → `neck01`,
      `Head` → `head`, per side `clavicle` → `clavicle`, `upperarm` → `upperarm01`, `lowerarm` →
      `lowerarm01`, `hand` → `wrist`, `thumb`/`index`/`middle`/`ring`/`pinky` `_01`-`03` →
      `finger1`-`5` `-1`-`3`, `thigh` → `upperleg01`, `calf` → `lowerleg01`, `foot` → `foot`.
      `ball` has no counterpart (five toes, no bone over them): the toes stay at rest.
  - **Keyed:** 57 bones per clip (the 52 mapped, the six sharing; rotations, and locations on
    `ground` and `root`), every frame, `LINEAR`. The GLB: 73 clips, the library's names and
    durations, no mesh and the exporter's unused skin (as the library's), **9.32 MB** before the
    pipeline (the exporter keeps every channel of all 164 bones; the constant strip takes those).
  - **Checked** (`--renders <dir>`: `report.json` and the renders): the human beside Quaternius'
    mannequin playing the library's clip at a frame of `Idle_Loop`, `Walk_Fwd_Loop`, `Jog_Fwd_Loop`,
    `Crouch_Fwd_Loop`, `Pistol_Idle_Loop` (the two-hand grip meets), `Interact` (the palm up, the
    finger pointing), `Roll` and `Hit_Knockback`: the poses match. The feet, against the library's:
    the ankle's height off its rest against the library's (scaled) is 8 mm in the median clip and
    22 mm at most for clips on the feet (the crouches); 46-68 mm in the floor and air clips
    (`KipUp`, `Roll`, `Hit_Knockback`, `LayToIdle`, the slides, `LiftAir_*`), where the leg
    proportions show with the legs off the ground. A foot slides at 0.10 m/s at most in the median
    clip while the library's moves under 0.15 m/s (the planted threshold itself), `Sprint_Loop` the
    most at 0.58. That's rotation-only retargeting keeping the human's own limb lengths; planting the
    feet is foot IK's (p385, p400), at runtime, not this bake's.
- **Step 3, the role table, the imports and the encode:**
  - **`mpfbHuman.rig.json`** (`ualMannequin.rig.json`'s provisional shape, `{ id, importedAsset,
    roles }`): 59 roles, the retarget's map as roles (`ROOT` `ground`, `HIPS` `root`, `SPINE_1`-`3`
    `spine04`/`02`/`01`, `NECK` `neck01`, `HEAD` `head`, per side `SHOULDER` `clavicle`, `UPPER_ARM`
    `upperarm01`, `LOWER_ARM` `lowerarm01`, `HAND` `wrist`, the fingers' `_1`-`3`, `UPPER_LEG`
    `upperleg01`, `LOWER_LEG` `lowerleg01`, `FOOT` `foot`), plus R3's optional **twist roles** for
    MPFB's second segments: `UPPER_ARM_TWIST` `upperarm02`, `LOWER_ARM_TWIST` `lowerarm02`,
    `UPPER_LEG_TWIST` `upperleg02`, `LOWER_LEG_TWIST` `lowerleg02`. **No `TOES`** (five toes, no
    bone over them), so p384's schema makes `TOES` optional. Bones with no role (`spine05`, `spine03`,
    `neck02`/`03`, `shoulder01`, the metacarpals, toes, face, `breast.L/R`): p384's masks need a rule
    for them; the natural one is a bone's nearest ancestor with a role (`spine05` with `HIPS`'s
    region, a toe with `FOOT`'s). Each role checked to name one of the skin's joints.
  - **`mpfbHuman.importedAsset.json`**: `importTextures: true` (without it the pipeline drops a
    GLB's textures, `"droppedTextures": 9`: the engine disposes glTF materials and registers no
    textures, so a character's skinned import (p382) gets them only this way, as
    `mpfbHuman/<texture>`), the base colours **ETC1S** (`optimize.textures.baseColor.codec`;
    UASTC everywhere was 2.35 MB, ETC1S on the base colours 1.26 MB; the normal maps stay UASTC),
    budget `downloadMB` 1.3. Output **2.89 → 1.26 MB**, VRAM 6.48 MB (the pipeline's worst-case
    transcode), meshopt with 8-bit weights and no weight warning.
  - **`mpfbHumanClips.importedAsset.json`**: the defaults (every clip, the three cleanups), budget
    `downloadMB` 1.4. Output **9.32 → 1.37 MB**: channels 35,916 → 4,045 (31,871 constant),
    keyframes 162 k → 69 k, sampler data 2.16 → 1.19 MB (the library's own: 1.23 MB; the
    human's has 311 more channels, the spine and neck shares and the forearm twists).
  - `yarn assets --only` takes one pattern per flag (`--only a --only b`): both build scripts' run
    lines said `a,b`, fixed. A partial run keeps stale outputs (three lock entries for the human):
    the full `yarn assets` before the commit prunes them.
  - **The playback check** (`checkUalPlayback.py`'s `mpfb` part, about 20 s, no downloads; its
    `library` part unchanged, its reference now played through the same `play()`): the encoded
    clips on the encoded human against the baked clips' source GLB, every bone head of 164 at every
    frame (`.cache/verify/ualPlayback/mpfb_report.json`). **The pose: within 0.73 mm** (`Roll`;
    0.46 mm the median clip), the library's figure. **As played: 2.15 mm** at most (`Slide_Loop`'s
    last frame), every bone off by the same amount: meshopt's exponential filter keeps 12 bits of
    mantissa, so a root-motion translation of 8-16 m is stored on 1.95 mm steps (the human's slide
    travels 8.963 m, scaled by the hips' ratio, stored as 8.961; the library's 9 m is a round number
    the filter stores exactly). 0.02 % of the travel, an offset of the whole character, so harmless
    for playback and root-motion speeds; **a pipeline follow-up**: keep the manifest root's
    translation out of the filter (16-bit or float), since a longer clip loses more (3.9 mm steps
    at 16-32 m).
  - The walk at `Walk_Fwd_Loop`'s frame 10, from the encoded clips (the human drawn from its source
    GLB: Blender's importer doesn't read the encoded one's KTX2 textures), beside Quaternius'
    mannequin playing the library's:

    ![The MPFB human in its retargeted Walk_Fwd_Loop beside Quaternius' mannequin](images/p381_mpfbWalkFrame.webp)

### Phase 4: The non-human tests — done

1. **Robot arm with a claw:** a base, three arm segments, a wrist and a two-finger claw; one mesh,
   every vertex weighted wholly to its part's bone (rigid skinning: one draw). Clips: idle sway,
   reach and grab, a pick-and-place loop. Its bone chain is p400's first IK chain.
2. **Tentacle creature:** a tapered tentacle on a small body, about 12 bones in a chain, smooth
   weights; a morph target (`pulse`) and clips that use both (idle curl, strike, the pulse).
3. **Treasure chest:** a lid on a hinge, node animation only (no skin): open, close, a rattle.
   Its collider follows the lid in p382 (a kinematic body).
4. Optional, if the user wants it: a CC0 quadruped (Quaternius' animated animals) with walk, run
   and idle.

**As built:**

- **The scripts:** `devTools/blender/buildAnimationTests.py` (run line in its header; 14 s, 12 of
  them the horse's measures), an output per model (`arm`, `tentacle`, `chest`, `horse`), each a GLB of its armature and mesh with its
  clips through the humanoids' exporter settings (`exportGlb.py`), `--renders <dir>` for each
  model at rest (front, side, back) and at a few clip frames. Each model in a module of its own
  beside it (`roboticArm.py`, `tentacle.py`, `treasureChest.py`, `horse.py`). The Ækasha mannequin's lofting helpers moved into
  `devTools/blender/modelParts.py` (`Mesh`, `loft` with a `flat` cap option, `ball`,
  `create_mesh_object`: one material of white × the vertex colours; `skin`; `create_armature`
  from a bone list), which `aekashaMannequin.py` imports: the mannequin rebuilds byte-identical.
  The build scripts put their folder on `sys.path` (as `buildShowcaseBlocks.py` does), so the
  siblings import each other plainly. Deterministic, nothing saved as a .blend.
- **Step 1, the robotic arm** (`src/toolkit/models/machines/roboticArm/`, `roboticArm.py`):
  - **The rig:** 8 bones, `base` (the pedestal, never keyed: the manifest's root, no root motion)
    → `turret` (yaw) → `arm1`, `arm2` (the shoulder's and the elbow's pitch) → `arm3` (the
    forearm's roll) → `wrist` (pitch, and the claw's roll about its own axis: Euler `YXZ`) →
    `finger_l`, `finger_r`. At rest the arm stands **straight up** (a robot's zero pose; 1.86 m),
    every bone along +Z with roll 0, so the pitch joints turn about the bone's X (positive tips
    forward), the yaw and rolls about its Y, the fingers about its Z. The IK chain for p400 is
    `turret` to `wrist`.
  - **The mesh:** 584 triangles, 326 vertices, a part per bone (cylinders for the hubs, the
    turret and the pedestal; boxes for the links, the palm and the fingers), **every vertex
    weighted 1.0 to its part's bone** (one influence), one material `M_RoboticArm` (roughness
    0.45), the colours as vertex colours: navy hubs and housings, slate links, cyan hooks and a
    cyan lamp on the turret's front (the facing, the engine's +z).
  - **The clips** (30 fps; poses keyed per joint, Bezier between keys, the exporter sampling every
    frame): each key's pose solved for a **grip point** (between the hooks, 0.24 m from the
    wrist's pivot) by the arm's planar two-link IK with the claw straight down, and the build
    checks every key played back (the grip point within 0.1 µm of its target; the keys rolling the
    forearm, the idle's drift, skipped: the roll swings the claw off the solved point).
    `Idle_Loop` (4 s: a ready pose with the claw over a point 0.55 m out at 0.75 m, drifting a few
    degrees), `Reach_Grab` (2.5 s: opens, reaches down to 0.85 m out at 0.06 m, closes; the closed
    claw holds a part about 2 cm across), `PickPlace_Loop` (8 s: picks 50° to the left, lifts,
    turns, places 50° to the right with the claw rolled 90°, opens, returns). Loops close (the
    last frame repeats the first).
  - **Its import JSON:** the defaults (no budget). Output **103.2 → 19.9 KB**: channels 72 → 18
    (`base`, and the joints a clip holds at rest, stripped), keyframes 2,781 → 1,088.
  - **The encode's cost:** `devTools/blender/checkAnimationTests.py` (run line in its header; its
    `arm` part, 3 s): every bone's head and tail at every frame of every clip, the encoded
    output against the source GLB (`arm_report.json`): **0.33 mm at most** (a fingertip in
    `PickPlace_Loop`).
- **Step 2, the tentacle creature** (`src/toolkit/models/creatures/tentacle/`, `tentacle.py`):
  - **The rig:** 13 bones, `root` (the body, never keyed: the manifest's root) →
    `tentacle_01` … `tentacle_12`, a chain straight up from the body's top (0.25 m to 1.75 m,
    0.125 m a bone, roll 0: X bends forward, Z to the side).
  - **The mesh:** 1,528 triangles, 772 vertices: a squat sac on the ground (an ellipsoid, 0.6 m
    across), two cyan eyes on its front (the facing) and a tapered tentacle of rings (four a bone,
    12 sides, 9 cm radius at the base to 8 mm at the tip). **Smooth weights:** each ring by a tent
    of 1.25 bones' half-width around each bone's middle, normalized, `root` counted below the
    first: **up to 3 influences**; the sac's top shares up to 30 % with `tentacle_01`. One
    material `M_Tentacle`, the colours as vertex colours (a navy sac, a slate tentacle, cyan
    suckers down its front).
  - **The morph target `pulse`** (a Blender shape key; glTF's one target, `POSITION` and `NORMAL`,
    named in the mesh's `extras.targetNames`): the sac swells up to 52 mm, most at its middle in
    six soft ridges, its base held on the ground, the eyes riding its surface; the tentacle's base
    thickens 35 %, fading out over its lower 30 %.
  - **The clips** (30 fps, every frame keyed from functions of time, the build checking the keys
    against them and the loops closing): `Idle_Loop` (4 s: a curl wave travelling up the
    tentacle, the sac breathing to 0.2 on the morph), `Strike` (2 s: coils back, lashes forward
    from the base out, a 15 ms delay a bone, holds, recovers to the idle's first pose; the morph
    rises to 0.3 in the coil and spikes to 1 at the lash) and `Pulse_Loop` (2 s: two heartbeats a
    second on the morph, the tentacle straightening on each).
  - **One action per clip keys the bones and the morph** (Blender 5's slotted actions: a slot for
    the armature, one for the shape keys), which the exporter writes as **one glTF animation** (its
    `export_merge_animation` `ACTION`, by name) with a `weights` channel on the mesh node. **Trap:**
    in `ACTIONS` mode the exporter takes a shape key action only when it's the shape keys'
    assigned one or on their NLA tracks, so the other clips lost their `weights` channel;
    `tentacle.py`'s `nla_expose` puts every action on a muted NLA track of the shape keys (none
    assigned). The importer brings such a clip back as one action with both slots.
  - **Its import JSON:** the defaults. Output **137.1 → 34.9 KB**: channels 120 → 39 (the twelve
    tentacle bones' rotations and the morph weights per clip), the morph's channels kept.
  - **The encode's cost** (`checkAnimationTests.py`'s `tentacle` part, which also compares each
    morph weight, reading the importer's KEY slot): the bones within **0.96 mm** (the tip of the
    chain, `Pulse_Loop`), the morph weights within **1·10⁻⁴** (the resample tolerance).
  - The model categories' layout rule is generated from the folders (`getSubfolderRules`), so
    `machines/`, `creatures/` and `props/` needed no rule; only its comment changed.
- **Step 3, the treasure chest** (`src/toolkit/models/props/treasureChest/`, `treasureChest.py`):
  - **The nodes, no skin:** `Body` (the root node, its origin at its base's centre on the ground)
    and its child `Lid`, whose origin is the **hinge** on the body's back top edge (glTF (0, 0.42,
    −0.25)): the lid turns about its node's x axis, negative opens. p382's kinematic lid collider
    follows that node.
  - **The meshes:** 488 triangles: the body an open box of five wooden boards (0.8 × 0.5 × 0.42 m)
    with navy iron plates front and back and a gold heap inside; the lid a faceted barrel top (flat
    shaded, 0.16 m high) with two navy bands and a gold clasp over the front with a cyan gem (the
    facing). **One material for both** (`create_mesh_object`'s `material`), so two primitives, a
    node each.
  - **The clips** (30 fps, Blender's own interpolations between hand-placed keys, the exporter
    sampling every frame): `Open` (1 s, to −110° with a back-ease overshoot to −111.4°), `Close`
    (0.8 s, falling with a cubic ease-in, a 4° bounce on the rim), `Rattle` (1.2 s, the lid banging
    open up to 10° and the body hopping up to 18 mm with 1° tilts, rest to rest). The build checks
    every frame: the lid never past the rim, the base never below the ground. That check caught
    Bezier keys on the body: each curve shaped by its own neighbours, a tilt crossed zero where the
    height rested on it, a corner 4.4 mm into the ground; the body's keys are `LINEAR`, so height
    and tilts keep their proportions between keys.
  - **Object clips need the NLA too:** one action per clip with a slot per object; `Open` and
    `Close` key the lid only, so they're one-slot actions. The exporter took only each object's
    assigned action, as with the shape keys (step 2): `expose_actions` (moved into
    `modelParts.py`, the tentacle's too, its GLB byte-identical) puts each action on a muted NLA
    track of every object it has a slot for. The GLB: `Rattle` one animation over both nodes,
    `Open` and `Close` the lid's rotation; 5 channels (the exporter's own optimizer drops an
    object's constant channels).
  - **Its import JSON:** the defaults. Output **30.7 → 10.8 KB**, keyframes 167 → 79. The
    manifest: nodes `Lid`, `Body`, no skin, `root` `Body` (the shallowest animated node), every
    clip's root motion zero (the body only hops).
  - **The encode moves each mesh into a pivot:** `Body` and `Lid` are animated (and `Body` has a
    child), so the quantization puts each mesh in a new child named like its node (Quantized
    meshes, `devTools/assetPipeline/CLAUDE.md`); the animated nodes keep their names and TRS.
  - **The encode's cost** (`checkAnimationTests.py`'s `chest` part): each node's bounding box
    corners carried by its world transform, output against source: **0.23 mm at most** (the lid
    in `Rattle`). The check was reworked for nodes: a node is the outermost object of its name
    (not the pivot), its rest read from the GLB's JSON (the importer plays an action on import,
    so the transform it leaves is posed), an action's slot by ID type and name, a shape keys' by
    their only KEY slot (the importer names it after the mesh object), and a clip played on no ID
    or a morph target no clip moves fails the check (an unmatched slot passed silently once).
- **Step 4, the quadruped** (`src/toolkit/models/creatures/horse/`, `horse.py`; chosen with the
  user, 2026-12-07):
  - **The source:** Quaternius' **Ultimate Animated Animal Pack** (July 2021, the free download
    from quaternius.com; CC0: its `License.txt`, "LowPoly Models by @Quaternius", "CC0 1.0
    Universal"), 12 animals (alpaca, bull, cow, deer, donkey, fox, horse, white horse, husky, Shiba
    Inu, stag, wolf) as `.blend`, glTF, FBX and OBJ, unpacked by the user into the horse's
    gitignored `source/raw/` (124 MB; `.gitignore`'s new `src/toolkit/models/**/source/raw/`). Its
    row in the new `src/toolkit/models/CREDITS.md` (a layout rule beside `animations/CREDITS.md`'s);
    the humanoid models' rows are Phase 6's. The horse because it's the classic quadruped
    locomotion case (walk, gallop) and big enough for p400's foot placement.
  - **The pack's horse, as read** (`Blends/Horse.blend`, appended by `libraries.load`, no script
    run): 1,093 vertices, 2,182 triangles, one mesh of 8 flat-colour materials (no textures, no
    UVs), an "Auto Smooth" Geometry Nodes modifier (Blender's conversion of the old auto smooth);
    **unitless, 4.8 units tall**; facing −Y (the engine's +z); 30 fps; 13 actions, every channel
    keyed. Its rig `AnimalArmature`, 50 bones all flagged deform: `Body` (a centre-of-gravity
    control, 0.91 units up) → `Back` (the hips) → the spine, neck, head, ears, tail and the legs'
    upper chains; **the lower legs reach IK targets that are root bones** (`IKFrontLeg.*`,
    `IKBackLeg.*`, which are also the pasterns, weighted, the hooves `FF.*` / `FFB.*` under them),
    with four unweighted pole targets under `Body`. Up to **9 influences** a vertex (147 vertices
    over 4). The pack's glTF has the same rig (50 joints, the controls included) with the weights
    cut to 4, and names the hit reacts `Idle_HitReact1/2` (the .blend's `_Left` / `_Right` are
    kept).
  - **Re-rigged as a plain FK skeleton**, so a hoof is its leg's child (the pack's, exported, would
    have each hoof under a root bone): the pastern under its lower leg, renamed with its hoof
    (`FrontPastern.L`, `FrontHoof.L`, `BackPastern.L`, `BackHoof.L`, …), the pole targets dropped
    (their empty vertex groups too), **a `root` bone on the ground** above `Body` (as the
    humanoids' `root` and MPFB's `ground`: the manifest's root, never keyed; `Body` keeps the bob):
    47 bones. Scaled **½ to metres** (1.57 m at the croup, 2.4 m to the ear tips, 2.85 m nose to
    tail). No bone is connected: a connected bone's location is locked, and where the pack's IK
    doesn't quite reach its target the pastern sits off its leg's tail (the bake keys that as its
    location; the first build, connected, was 56 mm off).
  - **The clips baked:** each action played on the pack's rig (the IK evaluated), every bone's
    armature-space pose recorded at every frame, scaled, and keyed as each new bone's basis from
    its new parent's recorded pose (location and scale only where they move). **The build checks
    the rebuilt rig deforms the mesh as the pack's** at every frame of every clip, before any
    weight change: within **2.5 µm**.
  - **The clips** (the pack's names; `describe` in the build's log): `Idle`, `Idle_2`,
    `Idle_Headlow` (100 frames each), `Eating` (180), `Walk` (35), `Gallop` (18), `Gallop_Jump`
    (44), `Idle_HitReact_Left`, `_Right` (20), `Attack_Headbutt` (31) close (the last frame the
    first's); `Attack_Kick` (30), `Death` (30) and `Jump_toIdle` (52: from the gallop's first pose
    to the idle) are one-shots. **All in place:** `Body` doesn't travel but in `Death` (95 mm) and
    `Jump_toIdle` (111 mm), so every clip's root motion is zero. Not renamed to the library's
    `_Loop` style: the clip set (p384) says what loops. Kept: all 13 (no keep-list), each a kind
    the epic tests: idles and their variants, two gaits, jumps out of a gait, hit reacts for
    additives, one-shots.
  - **A fix to the pack's `Gallop`:** it didn't close (its right hind foot's IK target 0.23 pack
    units, 113 mm here, off at the wrap, its right foreleg 3-5°), so its last frame (18) is set to
    its first on every channel before the bake (`LOOP_FIXES`; it changed `FrontShoulder.R` and
    `IKBackLeg.R` only).
  - **The weights to 4 influences:** the plain cut (the 4 largest, normalized: the exporter's, so
    the pack's own glTF) moves a vertex **56.7 mm** at most against the pack's 9-influence
    deformation (25.4 mm the median clip's median frame): the dropped weights are on bones that
    move far (a vertex at the withers, 55 % `Torso2`, keeps 6 % on `Neck2`, and the head goes down
    to eat). So `fit_influences` fits, for **every 4 of a vertex's bones**, their weights by least
    squares to its full-weight position at every frame of every clip (summing to 1, none negative),
    and keeps the best set: **23.6 mm** at most, 7.6 mm the median clip's median frame (fitting
    only the 4 largest bones: 48.2 and 14.1 mm). The other 946 vertices are the pack's exactly.
  - **The pack's mesh fails Blender's `validate()`** (nothing countable changes; the exporter calls
    it and warns "not valid"): validated before the comparison, so the export has nothing to warn.
  - **Its import JSON:** the defaults (no budget). The GLB 972 KB (every channel of every frame) →
    **286.2 KB**: channels 1,833 → 435, keyframes 27,558 → 14,041, the animation 407.8 → 256.8 KB
    (about 20 KB a clip, like the library's). The manifest: 48 nodes, root `root`, 47 joints.
  - **The encode's cost** (`checkAnimationTests.py`'s `horse` part): within **1.09 mm**
    (`Gallop_Jump`, an ear tip).
  - The build is deterministic (byte-identical rebuilds), and needs the download; the other three
    outputs don't.
- **The Blender notes for Phase 6** (from this phase): a clip keying several IDs (bones and shape
  keys, or several objects) is one action with a slot each, and the exporter's `ACTIONS` mode takes
  a shape key's or a plain object's action only when it's assigned or on its NLA tracks
  (`expose_actions`); a connected bone's location is locked (a rebuilt rig's bake needs it
  unconnected); Bezier keys shape each curve by its own neighbours, so curves meant to move in
  proportion want `LINEAR`; the Vertex Group Limit Total operator did nothing in a background
  Blender (the data API did it); the importer plays an action on import (a node's rest is its TRS
  in the file) and names a shape keys' slot after their mesh object.

### Phase 5: The gap clips — done

The clips Phase 0 found missing (step 5's decision: the movement ones), keyframed in Blender by
script on the library's control rig (legs in IK, arms in FK, as the library's actions are keyed;
Phase 0), mostly as edits and blends of library clips (a walk start from the idle into the walk
cycle), each named for its slot in the library's style, marked "test quality" in its
`debugData.description`, exported as `animations/ualHumanoid/ualHumanoid_gapClips.glb` (R5) by the
library's build script, the `.blend` committed beside it as their source. `buildMpfbHuman.py`'s
`clips` output then retargets them too (from that GLB, as it does the library's), into
`mpfbHumanClips` or a second clip GLB beside it. Root motion is keyed on `root` as
the library's is (travel and, for turns, the yaw), matched to the planted feet. In priority order,
so p385 can start on the first rows:

| # | Clips | From |
|---|---|---|
| 1 | `Walk_Start_Fwd`, `Walk_Stop_L`, `Walk_Stop_R` (the stop per planted foot) | `Idle_Loop` and `Walk_Fwd_Loop` |
| 2 | `Jog_Start_Fwd`, `Jog_Stop_L`, `Jog_Stop_R` | `Idle_Loop` and `Jog_Fwd_Loop`; `Sprint_Enter` and `Sprint_Exit` as models |
| 3 | `Jog_Pivot_L`, `Jog_Pivot_R` (a 180° turn while jogging, over either shoulder) | `Jog_Fwd_Loop` |
| 4 | `Walk_Start_90_L/R`, `Walk_Start_180_L/R`, `Jog_Start_90_L/R`, `Jog_Start_180_L/R` (starting off at an angle to the facing, the first foot on the turn's side) | the forward starts and `Turn90_*` / `Turn180_*` |
| 5 | `Crouch_Turn90_L/R`, `Crouch_Turn180_L/R` | `Crouch_Idle_Loop` and the turns' feet |
| 6 | `Jump_Start_Running` (a take-off from the jog) | `Jog_Fwd_Loop` and `Jump_Start` |
| 7 | `Tumble_Loop` (in the air, out of control) | `LiftAir_Fall_Air_Loop` |
| 8 | `GetUp_Front` (from face down) | `Death02`'s end pose and `LayToIdle` |

23 clips. Not made: crouch starts and stops, a walking pivot (Phase 0, step 5), and the upper-body
gaps (p386).

**As built** (row by row, each stopped for review):

- **The tool:** `devTools/blender/gapClips.py`, a sibling of the build script, loaded by
  `buildUalHumanoid.py`'s new `gapClips` output (run line in its header; about 13 s, 40 more with
  `--renders`). A fresh file, `UAL1.blend`'s `Armature` appended, the source actions (`SOURCES`)
  appended from both packs; each source sampled per frame on the rig (`Source`: every channel it
  keys, and the armature-space matrices of `root` and both `foot_ik`; a loop unwrapped past its
  end along its own root motion). A clip's frame is then built and keyed on every channel the
  sources key, `LINEAR`, every frame:
  - **The body:** each channel blended between two sources' frames by an eased weight (Euler angles
    the short way, quaternions renormalized). The actions key `rotation_mode` too (an enum, all 80
    bones, beside both rotation channels): taken as it is, a build failing where the sources differ.
    `torso`, `hips` and the leg controls are root-relative (Rigify's `SWITCH_PARENT` armature
    constraints, `IK_parent` 1 = `root`), so the blend is of the pose relative to the root.
  - **The root:** a quintic (positions and velocities at both ends, no acceleration at either),
    from rest into the cycle's speed or from it to rest, checked never to turn back (so its length
    is at most 2 × distance / speed).
  - **The feet** in armature space (`Feet`), set through `convert_space` and checked placed within
    0.1 mm: a planted foot locked; a swing the cycle's (its height and roll) with a correction from
    where it leaves to where it lands faded out or in over the swing, its height scaled by its
    length against the cycle's (down to 40 %: a short step lifts less). In the library's cycles a
    planted `foot_ik` stays put and the heel roll is on its children, so a foot's contact is its
    `foot_ik` at its lowest height (within 3 mm). A foot whose final stance turns it more than 15°
    re-plants in a 10-frame step (lifted 25 mm), after the others.
  - **The check** (`Rig.check`, printed, `gapClips.json` with `--renders`): the root's end, each
    foot's slide while planted (the contact point's ground speed: heel or ball, whichever is
    lower), the pelvis's speed range along the travel and its largest acceleration, and the first
    and last frames against the clips they join (every deform bone's head, root-relative).
    `--renders` writes a contact sheet per clip from the side and the front (every 4th frame, the
    Ækasha mannequin, the camera still over the whole travel; tiled with Blender's numpy).
- **The outputs:** `ualHumanoid_gapClips.glb` (the library's exporter settings: skeleton and clips,
  no mesh; deterministic) and its source `ualHumanoid_gapClips.blend` (0.69 MB compressed: the
  rig with its Rigify widgets, the gap actions and nothing else, the Ækasha mannequin skinned to
  it to look at them on). A `.blend` save is never the same bytes twice (Blender writes memory
  addresses), so the build keeps it while the GLB exports byte-identical. Its import JSON,
  `ualHumanoid_gapClips`, the defaults, a budget from the last row (row 8), "test quality" in its
  description.
- **The MPFB human's** (decided here: a GLB apart, as the library's are): `buildMpfbHuman.py`'s
  `clips` output bakes both sets (`build_clip_set`, each from its source GLB into its own GLB,
  the first set's actions removed before the second's export), `mpfbHumanGapClips.glb` and its
  import JSON beside `mpfbHumanClips`; `mpfbHumanClips.glb` rebuilt byte-identical. The gap set's
  feet report is `gapReport.json`, its renders `GAP_RENDER_POSES`.
- **The encode's cost:** `checkUalPlayback.py`'s new `gap` part (no downloads: its reference is the
  committed `.blend`'s actions on its own rig): the encoded clips on `ualMannequin`'s import
  within **0.69 mm** (`gap_report.json`), the MPFB human's encoded gap clips against their source
  GLB within **0.67 mm** (0.52 mm the pose alone; `mpfb_gap_report.json`).
- **Row 1** (`Idle_Loop` frame 0 and `Walk_Fwd_Loop`). The idle stands **staggered**: the left foot
  0.39 m ahead of the right, the right turned out 44°, the stance 0.36 m wide against the walk's
  0.18. The walk: the left foot lands at frame 0 (= 40) and stands to 20 while the right swings;
  the right lands at 20; no double support. So:
  - **`Walk_Start_Fwd`** (47 frames, 1.53 s, 1.21 m): **the right foot leads** (the idle's back
    foot, as Quaternius' `Sprint_Enter` does), lifting at frame 6 into the walk's swing from frame
    0; the left stays where the idle stands it until its own swing (frame 26, the walk's 20). The
    root eases from rest from frame 0 and meets the walk's speed (1.01 m/s) at the right foot's
    landing; the body blends over the first 16 frames. **It ends on `Walk_Fwd_Loop`'s frame 0**,
    so the loop picks up from its start. Planted feet slide 4 mm/s at most; the pelvis 0-1.01 m/s,
    2.5 m/s² at most.
  - **`Walk_Stop_R`** (the right foot planted: 42 frames, 1.37 s): from the walk's frame 20; the
    left foot's swing lands in the idle's front spot (a near-full step), the root eases to rest
    over 32 frames (0.53 m forward, 0.07 m left), the right foot swivels out to the idle's 44° in a
    small step at the end. Pelvis 2 m/s² at most.
  - **`Walk_Stop_L`** (the left foot planted: 35 frames, 1.13 s): from the walk's frame 0; the
    right foot comes up 0.23 m to the idle's back spot (lifted 40 % of the walk's height) and
    turns out on landing. **A short, firm stop**: the planted left foot fixes the final stance, so
    the root has 0.14 m to stop in (9 frames; 0.11 m to the right, where the idle's wider stance
    puts it) and the pelvis decelerates at up to 4.6 m/s², settling back 7 cm/s at the end (as
    `Sprint_Exit`'s pelvis settles). The other way to stop on the left foot, a step past it and
    another back to the stagger, is a longer clip of three contacts.
  - Both stops' root motion has a **sideways part** (−0.11 and +0.07 m): the idle's stance is wider
    and staggered, and the planted foot decides where the root ends.
  - Every join exact (0 mm against `Idle_Loop` frame 0 and the walk's frames 0 and 20). The
    encoded output: 3 clips, channels 585 → 159, 201.6 → 72.2 KB (about the library's 24 KB a
    clip). The MPFB human's: ankle within 4.7 mm of the library's, feet sliding 0.04-0.13 m/s (the
    library's walks retarget at 0.11-0.16: rotation-only retargeting, Phase 3).
  - Reviewed (2026-12-07): `Walk_Stop_L` stays the short stop.
- **Row 2** (`Jog_Fwd_Loop` added to the sources). The jog runs at 5.36 m/s with a **flight**: each
  foot is down 4 frames of the 28 (the left from frame 2-3, the right from 15-16), both in the air
  for about 10 frames between. So row 1's way (the cycle placed by the standing foot) can't start
  it (the first step would be a 3 m leap) or stop it (from 5.36 m/s in 0.5 m). The jog clips are
  **phase-synced blends through the walk** (`Rig.cycle_blend`):
  - **The blend:** a phase u (a cycle, the left foot landing at 0 and the right at 0.5: the walk's
    frames 0 and 20, the jog's 2 and 16), each track's frame from it; per frame the weights (from
    a function of the frame and the phase), the phase stepped by each cycle's weight over its
    period (an idle's weight holds it), the root by each cycle's own root step times its weight (so
    a cycle blended with an idle moves its feet and the root alike), the channels blended
    (`blend_many`), the feet's root-relative matrices blended and placed under the root. A foot is
    planted while the planted sources' weights reach 0.5, then **locked** (`lock_feet`: held where
    it touches down, the correction faded across the swings).
  - **Landing on the end phase:** each weight curve runs to the clip's end phase, and a free
    parameter of it (the stops' curve exponent, the start's idle take-off length) is bisected on
    the phase alone so the last frame lands there exactly, each cycle at its own speed (a first try
    stepped the last frames evenly instead: the start's last frame came out a half step, 5.35 →
    2.68 m/s, and the stops held the walk's speed for a while).
  - **Reach:** blending the walk's long stance (half its cycle) with the jog's root speed left a
    locked foot out of the leg's reach (`Jog_Stop_R`: the ball dragged up 23 cm over 12 frames). A
    locked foot is now **released** once the blend has it 10 cm from its lock, and since the blend
    still has it down, that swing is its own (eased from the lock to its next landing on an arc,
    0.2 m a metre, 0.06 to 0.25 m), not the blend's (which skated the toe along the ground).
  - **`Jog_Start_Fwd`** (32 frames, 1.03 s, 2.38 m): the idle blends out over 8 frames (its length
    the fitted parameter) into the walk played as quick as the jog (28 frames a cycle, 1.45 m/s),
    the right foot first; the jog's weight rises from u 0.25 (no flight before the right foot
    lands) to 1 at the end; **ends on `Jog_Fwd_Loop`'s frame 0** (0.9 mm off it), at its 5.35 m/s.
    The acceleration is strong: 1.45 to 5.35 m/s over the second step, the pelvis at up to
    11.6 m/s² (ending on the jog's next frame 0, a cycle later, would halve it in a 2 s clip).
  - **`Jog_Stop_L`** (from the jog's frame 2, the left foot landing: 92 frames, 3.03 s, 5.39 m) and
    **`Jog_Stop_R`** (from frame 16: 75 frames, 2.47 s, 3.88 m): the jog blends into the walk over
    1.5 and 1 cycles to the walk's right foot landing (u 1.5), then **runs into `Walk_Stop_R`**
    (`into_stop`: the stop moved to where the blend ends, the swinging foot's difference faded out
    over its swing). Decelerating at up to 5.4 and 8.2 m/s² (pelvis), smooth into the walk stop.
    Long, as a 5.36 m/s run stopping through a walk is; the walk stop alone is 1.37 s of it.
  - **Checks:** every join exact but the start's end (0.9 mm); planted feet still to 5 mm/s but one
    frame of `Jog_Stop_L` (frame 24, 2 cm: the blended pose can't reach its own landing there at
    4 m/s, 7.8 cm short before any locking). The slide is now measured at the foot's pivot (the
    heel or the ball, whichever moved less), since the jog's 40° heel roll moved the lower point.
  - The encode: the library's 6 clips 409.7 → 139.4 KB; within 1.0-2.7 mm of their source on
    `ualMannequin` (the jog stops' 4-5 m of root travel on meshopt's 12-bit steps: Phase 3's
    follow-up), on the MPFB human within 2.8 mm as played and 0.55 mm the pose alone
    (`mpfbHumanGapClips`, 881.7 → 173.3 KB). The MPFB human's jog gap clips retarget as the
    library's jogs do (ankle within 8-10 mm, feet 0.10-0.15 m/s).
  - **The module split** (882 lines with rows 3-8 to come): `devTools/blender/clipSynthesis.py`
    holds the machinery (sampling with fractional frames, the blends, `Feet`, `lock_feet`, the
    root's easing, keying, the check), `gapClips.py` the clips (`start`, `stop`, `jog_clips`,
    `into_stop`, `build`); the GLB rebuilt byte-identical across the split. A sheet follows the
    root when a clip travels more than 3 m.
- **Row 3** (`pivot_clips`; no new source). A 180° turn at the jog's speed: the jog slows into a
  walk, the body turns about the planted foot, the other foot lands facing back, and the walk speeds
  up into the jog again. **`Jog_Pivot_L`** turns left (+180° on `root`) on the right foot (the
  outside foot, as a cut is planted), from the jog's frame 16 (the right foot landing) to its frame
  2; **`Jog_Pivot_R`** mirrors it on the left foot, from frame 2 to frame 16. Each is one
  phase-synced blend:
  - **The phases:** the jog slows into the walk over one cycle (`PIVOT_SLOW`) to the plant foot's
    landing; the root turns through that foot's stance (the walk's half cycle, the turn over its
    phases 0.05-0.45, `PIVOT_TURN`); the other foot lands facing back half a cycle after the plant,
    and the walk speeds up into the jog over one cycle (`PIVOT_RUN`). The walk plays at 36 frames a
    cycle (`PIVOT_WALK_PERIOD`: 1.13 m/s, between the walk's 40 and the jog start's 28, so the
    turn's stance lasts 18 frames). The fit is the speed-up curve's exponent alone: on both
    curves it cancels itself (a later slow-down shortens the clip, a later speed-up lengthens it),
    and the first build found no fit.
  - **The turn** (`Turn`, `cycle_blend`'s new argument): per frame the root's yaw step (eased over
    the phases) is applied about the plant foot's **ball** (`Rig.shapes`: its rest offset in
    `foot_ik`'s space, 0.15 m ahead of the ankle, where Rigify's `foot_spin_ik` sits), so the blend
    keeps that foot where it is, and the foot's heading turns with the root (`plant_run`, below).
    The build fails when the foot isn't planted through its turn.
  - **83 frames each, 2.73 s**: 5.36 m/s down to 1.13 over about 30 frames, the turn over frames
    34-47 (peak 23° a frame), back up over about 30, ending 0.49 m past the start (facing back) and
    0.17 m to the plant foot's side. The plant foot lands on its heel (frame 32), is flat by 36 and
    stands on its ball through the turn, the heel rising slowly (0.11 to 0.15 m), sliding none. The
    pelvis along the facing stays above 0.61 m/s and accelerates at up to 8.5 m/s² (the jog stops'
    5.4-8.2); the root swings round the ball at up to 1.7 m/s mid-turn. Each foot's heading stays
    within 13° of the body's (the jog's own toe-off, frames 2-4 and 68-72; within 0.5° through the
    turn), the swinging knee at 0.67 m at most (the walk's 0.66). Joins: 0 mm at the start, 0.4 mm
    at the end. Planted slide elsewhere: two frames of the other foot's stance before the plant
    (frames 16-17, to 0.16 m/s).
  - **Not in it** (test quality): no anticipation (the head and chest don't lead the turn) and no
    lean back into the braking or into the turn; the body is the jog and walk blend throughout. The
    foot before the plant doesn't really stand: its contact falls where the jog and walk weigh about
    the same, the blend's foot can't stay (it's released within a few frames), so it's in the
    air from about frame 18 to the landing at 50. Shorter, **`PIVOT_SLOW` and `PIVOT_RUN` at 0.5**:
    51 frames (1.67 s), the pelvis at up to 16.9 m/s², most of that hang gone; rendered for the
    review, the reviewed design kept.
  - **The review** (2026-12-07, videos of each clip: `.cache/preview/`, from a scratch script that
    builds the clips without writing the repo; see the next bullet), and what it changed:
    - *The swinging leg turned the wrong way* (in `_L`; early in both, the hip twisted like an
      owl's head): a released foot's own swing slerped its rotation from lift-off to landing in
      world space, 180° the short way, from the frame it lifted (before the body turned). A swing
      across the turn is now made **in the turning frame** (`lock_feet`'s `centre`, the point the
      root turns about): both ends unturned by the root's yaw there, interpolated, turned back per
      frame, so the foot swings along the body's side and faces where it does (165° off before).
    - *The knee came up as if stepping over something*: the swing's arc came from its length in the
      turning frame (over 1 m: the 0.25 m most); it's now from the distance it moves on the ground
      (about 0.4 m: the body turns over it).
    - *The shoe pointed up, the toe never down* (every clip): a planted foot was held in its
      touchdown pose, and the library's walk lands on its heel with the toe up (its ball 9 cm up at
      the walk's frame 20, flat by 24, then the heel rising while it stands on the ball, all in
      `foot_ik`'s own rotation). **`plant_run`** (new, under `lock_feet`): a planted foot keeps the
      blend's pitch and roll and only its heading is held (from touchdown, plus the root's turn),
      and it stands on its heel while the toe is more than 1 cm up (`HEEL_LEAD`), else on its ball,
      that point held where it took over (the release measured there). Flat, the heel or the ball
      was a coin toss on rounding: the first try stood on the heel, swivelled about it while the
      root turned about the ball, and released the plant foot mid-turn. **`Walk_Stop_L/R`** (row
      1) held the planted foot at its touchdown the same way, toe up for 24 frames: `stop` now
      follows the cycle's foot until it's flat (`flat_after`: its ball within 2 mm of its lowest)
      and holds that; the jog stops run into `Walk_Stop_R`, so they have it too.
    - *A sideways shoe in the long pivots*: not found in the build (the swing foot's heading, side
      offset and roll match the walk's); the library's jog turns its foot out about 10° at toe-off,
      which may be it. Open until the next look.
  - **What the review changed in rows 1-2** (rebuilt; reviewed with the videos): `Walk_Start_Fwd`
    unchanged; the stops' planted foot flat (above); `Jog_Stop_L`'s worst slide 0.63 → 0.06 m/s
    (its frame 24, above, gone); `Jog_Start_Fwd`'s right foot slides 0.25 m/s for two frames
    (20-21, about 8 mm each) as the toe comes down from its heel strike just before the foot is
    released (the same frame as before); joins as before (0.73 mm at the start's end).
  - **The check** (now `clipCheck.py`'s `check(rig, action, joins)`: `clipSynthesis.py` had
    reached 817 lines with rows 4-8 to come; the GLB and the report rebuilt identical across the
    split): `rootYawDeg` (the root's turn, summed frame by frame); in a clip
    that turns, the pelvis's speed is along the root's facing per frame (not the travel's
    direction); a foot swivelling on its ball (its `foot_ik` moving about 0.2 m per radian of its
    own turn) counts as planted. The contact sheets frame the root's whole path (a pivot goes out
    and back), not its two ends.
  - **The build:** the `.blend`'s digest check left the committed file loaded as a library, and the
    save over it failed (row 2's build ran with `--force`, which skips the check); the library is
    now removed after the check. And the `.blend` is now saved when the clips differ from its
    digest, not when the GLB's bytes changed (an export before a failed save left the GLB new and
    the `.blend` old, and the next build kept it). The `.blend`: 1.68 MB.
  - The encode: the library's 8 clips, channels 1,560 → 426, 562.3 → 186.4 KB; within 2.68 mm of
    their source on `ualMannequin` (the pivots 1.4-1.5 mm). The MPFB human's (`mpfbHumanGapClips`,
    1.18 MB → 224.4 KB): within 2.81 mm as played, 0.55 mm the pose alone (the pivots 1.5-1.6 and
    0.44-0.47); its pivots retarget with the ankle within 10.2 mm (as the jogs) but slide 0.21-0.23
    m/s against the jogs' 0.09-0.13 (likely the swivel: the rotation-only retarget turns its foot
    about a ball at its own length). Its renders add `Jog_Pivot_L` at frame 40 (mid-turn).
- **Row 4** (`turn_start_clips`; no new source: `Turn90_*` / `Turn180_*` were read, not used. Their
  root yaws in place at a steady 3-3.5° a frame while the feet step two to four times; `Turn90_R`,
  `Turn180_L/R` lead with the turn's side, `Turn90_L` with the right (back) foot; `Turn180_*` start
  4 cm off `Idle_Loop`'s stance).
  - **A first try turned inside the blend** (idle into walk, a `Turn` about the standing foot over the
    lead's swing) and failed both ways. The idle's stagger matches the walk only at u 0, where the
    right foot lifts next: a left lead starts the walk at u 0.5, the right foot just landed in front,
    so the blend dragged the standing foot forward. And with either lead the standing foot was
    released (the idle's stance is 0.18 m wider than the walk's, so the blend carries it sideways
    off its lock): both feet in the air, one swing 0.4 m high across the clip.
  - **So a turn is made on a finished clip** (`clipSynthesis.py`'s `pivot_turn`): the frames turned,
    eased over the other foot's swing (`swing_window`, from `foot_down`: the ankle or the ball as low
    as at the first frame and moving under 2 mm a frame, the library's walk sliding its standing
    foot about 1), each frame's step about the standing foot's ball where it is then, so that foot
    swivels and slides no more than in the clip it turns (the walk's ~1 mm a frame), and the swing
    is made in the turning frame; after it the clip runs on turned whole (`turn_about`). The build
    fails when the pivot foot doesn't stand through its turn.
  - **The clips turned:** the walk's `Walk_Start_Fwd`; the jog's `jog_start` (`Jog_Start_Fwd`'s
    blend made a function) slower, the walk at 32 frames a cycle (`TURN_START_WALK_PERIOD`) and the
    jog taking over after the turns (from u 0.5 for a 90°, 1.0 for a 180°, `TURN_START_RUN`), ending
    a cycle later than `Jog_Start_Fwd` (u 1.93, the jog's frame 0).
  - **The leads** (the row's "first foot on the turn's side"): a right turn starts with the right
    foot, as the forward starts do, the body turning about the left foot's ball over its swing; a
    180° turns half there and half about the right foot's ball over the left foot's swing, from
    when that ball is down (the right foot lands on its heel). A left turn's first step can't be a
    walk step (the idle has the left foot ahead), so it starts with a **turning step**
    (`turn_step`: 20 frames, the left foot lifted 8 cm and carried round the right foot's ball by
    the turn, a 180°'s first half, the body the idle's first frame), then the forward start turned
    on, a 180°'s second half about the left foot's ball over the right foot's swing.
  - **`hold_start`** (new on `cycle_blend`, `jog_start` sets it): a foot standing at a start's first
    frame isn't released, so it stands where the idle has it until the walk lifts it. It changed
    **`Jog_Start_Fwd`**: its left foot was released at frame 5 (the stance width again), shuffled
    7 cm along the ground over frames 5-8 and slid 3-4 mm a frame to frame 14; it now stands until it
    lifts at 20 (a toe raise from the walk's heel strike on frames 3-8 stays). The check didn't see
    it, and still reports the same numbers: it measures a foot only on frames it's still.
  - **The clips** (frames, seconds; the pelvis's largest acceleration):
    - `Walk_Start_90_R` 47, 1.53 s, 3.1 m/s²; `Walk_Start_180_R` 47, 3.1 m/s², the pelvis up to
      1.39 m/s as it swings round the pivots. `Walk_Start_90_L` / `180_L` 67, 2.2 s (20 of them the
      turning step), 6.2 m/s²; the pelvis moves back along the facing at up to 1.27 m/s in the
      turning step (the body swings round the right foot's ball).
    - `Jog_Start_90_R` 64, 2.1 s, 5.7 m/s²; `Jog_Start_180_R` 65, 8.4; `Jog_Start_90_L` / `180_L`
      84, 2.77 s, 9.3 and 13.7.
    - Joins: 0 mm at every start; the ends 0 mm (walk) and 0.5-0.7 mm (jog). Planted feet slide
      0.04 m/s at most.
  - **Not in it** (test quality): the turning step's body is the idle's first frame (no lean, no
    weight shift, no anticipation), and the left turns stand a moment between it and the start (the
    forward start's own 6 idle frames).
  - **To compare** (the preview's `_outside`, not built): a left turn started as a right one, the
    right foot first and across, as the library's `Turn90_L` steps: one movement, as long as the
    right turns (47 frames walking, 64-65 jogging), the pelvis at up to 5.4 m/s² walking and 13.7
    jogging.
  - The `.blend`: 3.03 MB.
  - Reviewed (2026-12-07, videos of each clip and the `_outside` variants): kept as built, the left
    turns starting with the turning step.
  - The encode: the library's 16 clips, channels 3,120 → 858, 1.11 MB → 340.7 KB; within 2.68 mm of
    their source on `ualMannequin` (the new walks 0.57-0.75 mm, jogs 1.22-2.59, the jog's left
    turns the most: the longest travel). The MPFB human's (`mpfbHumanGapClips`, 2.25 MB → 390.8
    KB): within 2.81 mm as played, 0.55 mm the pose alone (the new clips at most 2.06 and 0.54);
    they retarget with the ankle within 4.7 mm walking and 6.9-9.3 jogging, the feet sliding
    0.13-0.16 m/s (the library's walks and jogs 0.09-0.16). `mpfbHumanClips.glb` rebuilt
    byte-identical; its renders add `Walk_Start_90_R` at frame 16 (mid-turn).
- **Row 5** (`crouch_turn_clips`; `Crouch_Idle_Loop` and the four turns added to the sources). The
  crouch idle stands in a deep stagger: the left foot 0.22 m ahead of the root, the right 0.66 m
  behind it **on its toes** (the heel raised by `foot_heel_ik`, `foot_ik` flat on the ground), the
  pelvis at 0.47 m against the idle's 0.88; it doesn't move its feet. Each crouch turn is the
  library's standing turn crouched, from and to the crouch idle's first frame:
  - **The root and timing** the turn's as they are: the yaw on `root` (no travel), `Turn90_*` 61
    frames (the steps done by frame 32, then a settle), `Turn180_*` 51 (the root at a steady 3.6° a
    frame).
  - **The body** (`layered`, new): the crouch idle's first frame with the turn's motion added, its
    difference from a reference running from the turn's first frame to its last (so the layer adds
    nothing at either end; `Turn90_L` starts 15 mm off `Idle_Loop`'s frame 0 and ends 62 mm off it). Locations and Euler angles add,
    quaternions compose in the bone's space; Rigify's switches and `rotation_mode` stay the
    crouch's, and a bone whose mode the two differ on takes none of it (the crouch idle switches
    `forearm_fk.R`'s mid-loop). So the head leads the turn, the
    hips and the weight shift, the knees follow the feet (`thigh_ik`'s twist). The foot roll
    controls (`FOOT_ROLL`: `foot_heel_ik`, `foot_spin_ik`, `toe_ik`) stay the crouch's: added to
    the crouch's raised heel, the turn's roll over-pitched the back foot past vertical mid-swing.
  - **The feet** (`carried`, new): the turn's foot moved as the turn moves it and turned as it
    turns it on the ground (its pitch and roll the crouch's: the back foot stays on its toes), plus
    its offset from the turn's stance to the crouch's, turned by the foot's heading at each
    touchdown and, across a swing, as far as the turn's foot has travelled of it. Two first tries:
    the offset turned with the heading every frame, so the turn's swivels of a planted foot slid
    the crouch's along an arc (0.63 m/s); then eased over the swing's frames, so it slid along the
    ground at lift-off (1.5 m/s) before the foot was up. Over each foot's last swing a correction
    fades in that lands it in the crouch's stance turned (`Turn90_L`'s left foot lands 3.7 cm and 9°
    off its start stance turned; the others within 5 mm).
  - **The checks:** joins 0 mm at both ends of all four. Planted slides at most the library turns'
    own where the turn swivels or lifts a foot: `Crouch_Turn90_L` 0.13 m/s (the library's 0.37),
    `_90_R` 0.035; `_180_L` 0.70 on the left foot's end swivel (the library's 0.79) and one frame
    of 1.4 at the back foot's lift-off (frame 35, 4.7 cm; the library's 0.96 there); `_180_R` 0.51
    for a frame at a landing (23), 0.33 over 22-24 (the turn swivels the planted foot about its
    ankle, and the crouch's back foot stands on its ball, which moves 1 cm a frame) and 0.55 on the
    end swivel (the library's 0.43). The pelvis: 6.0 and 8.2 m/s² in the 90s (the library's 6.5 and
    8.3); in the 180s it circles the root at a steady speed, as the library's do.
  - **Not in it** (test quality): no crouch-specific stepping (the steps are the standing turn's,
    lifted 2-3 cm, now longer for the back foot's 0.66 m stagger), and the crouch idle's breathing is
    held at its frame 0 through the turn.
  - The `.blend`: 3.59 MB.
  - Reviewed (2026-12-07, videos of each clip): kept as built.
  - The encode: the library's 20 clips, channels 3,900 → 1,062, 1.35 MB → 402.7 KB; within 2.68 mm
    of their source on `ualMannequin` (the crouch turns 0.26-0.33). The MPFB human's
    (`mpfbHumanGapClips`, 2.75 MB → 458.5 KB): within 2.81 mm as played, 0.55 mm the pose alone
    (the crouch turns 0.29-0.50); they retarget with the ankle within 12.9-21.4 mm and the feet
    sliding 0.04-0.16 m/s (the library's crouches 12.4-21.9 mm, 0.13-0.19). `mpfbHumanClips.glb`
    rebuilt byte-identical; its renders add `Crouch_Turn180_L` at frame 28 (mid-turn).
- **Row 6** (`running_take_off`; `Jump_Start` and `Jump_Loop` added to the sources). `Jump_Start` is
  a standing take-off: a deep crouch at frame 0 (pelvis 0.52 m), extended by frame 2 (0.87, both
  feet pushing, the pelvis lunging forward at up to 1.4 m/s), then a tuck that settles by frame 40
  into `Jump_Loop`'s frame 0: the left knee up (the foot 0.44 m), the right leg hanging, its toe
  7 cm under the root's ground. The root stays on the ground (the jump's height is the physics'),
  so the take-off foot is the right, the left the free leg.
  - **`Jump_Start_Running`** (38 frames, 1.23 s, 6.61 m): from the jog's left foot landing (its frame
    2), the jog runs on until the right foot lands (frame 16) and stands (to 19); that stance plays
    the jump's push-off (its frames 1 to 2, `TAKE_OFF_PUSH`), then the jump's tuck plays twice as
    fast (`TAKE_OFF_TUCK_RATE`: frames 2 to 40 over 19 frames) into the air pose, ending on
    `Jump_Loop`'s frame 0. The body and the feet (root-relative) blend from the jog into the jump
    from 2 frames before the landing to 3 after the toe-off (`TAKE_OFF_BLEND`), the jog's planted
    feet locked until the take-off (`lock_feet`); the root runs on at the jog's 5.36 m/s.
  - **The free leg:** blended into the jump's push-off, the left foot came down beside the right
    (the standing jump pushes with both feet): a two-footed hop. It now blends into the jump from
    the frame the jump lifts that knee highest (frame 9), so the knee drives up through the take-off.
  - **The arms** (from the first review: the left arm did nothing, the right just went out to the
    side). Two causes. Rigify's `FK_limb_follow` (on `upper_arm_parent.*`) is 0 in the jog (the FK
    arm follows the chest) and 1 in the jump (it follows the root), so blending the upper arms'
    channels and the switch mixed two meanings. And the jog's arms cross the body mid-stance, with
    much of their swing in the chest's counter-twist (21-39°, none in the jump's push-off). Now:
    - The clip keeps the jog's switch throughout, and the jump's upper arms come in by their pose
      (`Source` samples named bones' matrices, `Rig.pose` and `Rig.local` convert one into the
      bone's local space as the rig is posed; `upper_arms`), so the last frame is still
      `Jump_Loop`'s pose (0.04 mm).
    - The arms and the chest (`SWING_BONES`) run the jog's swing 8 frames ahead of its legs at the
      toe-off (`TAKE_OFF_ARM_LEAD`, eased in from the clip's start, so the arms pump about 1.4 times
      as fast over the run-in), exaggerated 1.4 times about the jog's mean arm pose
      (`TAKE_OFF_ARM_GAIN`; 1.8 only crossed the hands over the midline, the jog swinging its arms
      across the body). A forward arm is lifted: its upper arm turned forward and up about the
      shoulder by up to 35° (`TAKE_OFF_ARM_LIFT`) as far forward as the swing has it.
    - In the air the swing runs on 1.5 times the jog's pace (`TAKE_OFF_ARM_AIR_RATE`: the arms
      reverse) and blends into the jump's arms from 6 frames after the toe-off.
    - So at the toe-off the right hand is 0.56 m ahead of the root and 1.28 m up (0.10 m behind
      it in the first build), the left 0.36 m behind; in the air the left comes forward and up (0.45 m, 1.44
      m), the right goes back (−0.53 m), then both settle out to the sides as `Jump_Loop` holds
      them.
  - **The checks:** joins 0 mm at the start and 0.04 mm at the end; planted feet slide 1 mm/s at
    most. The pelvis along the travel 5.13-5.96 m/s, 16.3 m/s² at most (the jog's runs at the root's
    5.36 throughout; `Jump_Start`'s own peaks at 28.2): it dips over the plant and surges at the
    push-off (the standing jump's lunge), then settles at 5.2-5.4.
  - **Not in it** (test quality): no penultimate step (a running jumper lowers the hips on the step
    before the take-off), no lean back into the plant; after the toe-off the right toe dips under
    the floor as `Jump_Start`'s and `Jump_Loop`'s do (the root on the ground).
  - The `.blend`: 3.67 MB.
  - The encode: the library's 21 clips, channels 4,095 → 1,115, 1.42 MB → 422.2 KB; within 2.68 mm
    of their source on `ualMannequin` (the take-off 1.78). The MPFB human's (`mpfbHumanGapClips`,
    2.89 MB → 479.1 KB): within 2.81 mm as played, 0.55 mm the pose alone (the take-off 2.08 and
    0.38); it retargets with the ankle within 19.2 mm and the feet sliding 0.16 m/s (`Jump_Start`
    19.6 mm and 0.22, the jog 10.5 and 0.07). `mpfbHumanClips.glb` rebuilt byte-identical; its
    renders add `Jump_Start_Running` at frame 18 (the push-off). Rows 1-5's clips rebuilt with the
    same checks across the `Source` and `Rig` additions.
- **Row 7** (`tumble_loop`; `LiftAir_Fall_Air_Loop` added to the sources). The library's fall loop
  (39 frames) lies on its back in a V, the legs up in front and the arms up beside the head, the
  pelvis 0.17 m over the root (it's the pose just before `LiftAir_Fall_Impact`), and barely moves
  (the hands and feet 3-8 cm over its cycle). No library clip flails (the swim, the lifted idle and
  the jump loop move their hands as little), so the motion is made:
  - **No root motion and no turn**: the engine's tumble (`Tumble.ts`) frees the capsule's rotation
    and the physics turns it, so a clip that turned the root would turn the body twice.
  - **The body centred** (`body_centre`: the mean of `CENTRE_BONES`' heads, the spine, the arms,
    the thighs and the feet, no fingers): the pose moved by `torso`'s location and both feet so its
    centre is where `Idle_Loop`'s first frame has it, 0.47 m up and 0.28 m forward (the centre
    0.54 → 1.02 m, the pelvis 0.17 → 0.64 m), so a capsule turning about its middle turns the body
    about its own. The preview's `_low` keeps the library's place, and each has a `_spun` render
    turning the whole character about a point 0.9 m over its root, as the physics will.
  - **The flail** (`TUMBLE_*`), layered on the fall's pose over two of its cycles (78 frames,
    2.6 s), each motion a whole number of cycles in the loop and the sides at different rates, so
    they drift against each other: each arm circles on a cone tilted out from its pose by as much
    as it's wide (30°, widening and narrowing by 35%), from the pose out to the side and back (the
    left 5 times a loop, the right 6, the other way round), its elbow bending up to 55° as it goes
    out and its wrist flapping 25°; each foot bicycle-kicks (4 and 5 times a loop: pulled in towards
    its hip up to 0.25 m and kicked 0.15 m across the leg), scissoring 6 cm sideways, its ankle
    pitching 25°, held within 97% of the leg's length from the hip; the chest twists 12° and bends
    8°, the head nods 15° and rolls 20°. A bone's turn is in its own posed space, in the rotation
    mode it's keyed in (`turned_bone`).
  - **Two first tries:** the cone centred on the arm's pose crossed the face with its inner half,
    and the elbow, bending most at the pose, brought the hands onto the head. Now the hands keep at
    least 0.24 m from the head's middle (the library's fall 0.36); the legs run from 0.80 to 0.52 m
    hip to ankle (their reach 0.83).
  - **The checks:** the loop's last frame on its first, 0 mm (`clipCheck`'s join may now name the
    clip itself); no root travel; the planted-slide figures (the left foot, frames 6 and 45) are
    the flailing foot passing its lowest point, nothing stands.
  - **Not in it** (test quality): the flail is sines, so it reads as regular up close; no reaction
    to the turn (the physics' spin doesn't drive the limbs); the fall loop's own breathing is kept
    under it.
  - The `.blend`: 3.98 MB.
  - The encode: the library's 22 clips, channels 4,290 → 1,165, 1.52 MB → 457.1 KB; within 2.68 mm
    of their source on `ualMannequin` (the tumble 0.57). The MPFB human's (`mpfbHumanGapClips`,
    3.07 MB → 517.0 KB): within 2.81 mm as played, 0.56 mm the pose alone (the tumble 0.56 both
    ways, the largest pose-alone figure now); it retargets with the ankle within 60.2 mm
    (`LiftAir_Fall_Air_Loop` 57.2: the library's floor poses retarget at 50-68). `mpfbHumanClips.glb`
    rebuilt byte-identical; its renders add `Tumble_Loop` at frame 30. Rows 1-6's clips rebuilt
    with the same checks across the new source and sampled bones.
- **Row 8** (`get_up_front`; `Death02` and `Crawl_Exit` added to the sources). **Not from
  `LayToIdle`** as the table has it: the library's `Crawl_Exit` (UAL1, 60 frames) already gets up
  from the front, from the crawl's prone idle (on the forearms, the head up) through a push-up to a
  crouch, a foot forward, into `Idle_Loop` (Phase 0 compared `KipUp`, `LayToIdle` and `IdleToLay`,
  all on the back). `Death02` ends flat face down, the arms by the hips, its body 0.89 m ahead of its
  root (the root stays where it stood); placed by the pelvis and its heading to the head on the
  ground (`ground_place`), the crawl's root comes 1.15 m ahead of it, and the two bodies then lie
  in the same place (the pelvis and the head to a centimetre, the left foot 1 cm off, the right
  0.31 m back). So **`GetUp_Front`** (85 frames, 2.8 s) is:
  - **The prop** (`GET_UP_PROP_FRAMES`, 24): `Death02`'s last frame blended into `Crawl_Exit`'s first,
    the root eased under the body by the same weight (so the body stays put while the root moves
    1.15 m, turning 1.5°), the right foot drawn up 0.31 m on a 3 cm arc.
  - **Its arms:** `Death02` keys them in FK, `Crawl_Exit` in IK (`IK_FK` 0, the hand targets
    following the root). Blended, the chains' mix swung the hands down through the floor (17 cm);
    lifting the FK upper arm per frame where a point went under made the arms pop (single frames at
    10-16 m/s). So the arms switch to IK over the first 6 frames (`GET_UP_IK_FRAMES`) with each hand
    target on `Death02`'s FK hand (the chains agree), and the targets slide up the floor to the
    crawl's over frames 4-22 (`GET_UP_REACH`) on a 7 cm arc, the elbows bending out as the crawl's
    IK bends them: the hands come up beside the chest, as a push-up starts, then under the head. The
    arm's follow switch (`FK_limb_follow`, on the parent of both chains) is the crawl's from the first
    frame (`Death02`'s turned the IK elbows down into the floor), `Death02`'s FK upper arms
    re-expressed under it. The arms keep at least 1 mm above the floor (`Death02`'s own 6 mm at the
    start, the crawl's elbow 1.4 cm at the end); the hands at most 2.8 m/s, the elbows 4.6 m/s for
    about 3 frames as the hands pass the shoulders.
  - **Then `Crawl_Exit` as it is** (0 mm from it, root-relative), its last 12 frames
    (`GET_UP_SETTLE_FRAMES`) blended into `Idle_Loop`'s first frame: it ends 93 mm off it (the right
    hand wider), the switch from its IK arms to the idle's FK ones in that blend.
  - **Two `clipSynthesis.py` fixes the row needed:** a bone two sources key in different rotation
    modes (`upper_arm_fk.R`: XYZ in `Death02`, quaternions in `Crawl_Exit`) made `Rig.blend` refuse;
    it's now blended as rotations, written into both its rotation channels, its mode the nearer
    source's. And setting a bone's `rotation_mode` in Blender converts the rotation it has into the
    new mode, so where a mode changes between frames the bake overwrote rotations set before it
    (frame 0's right hand 15 cm into the floor): `Rig._set_all` sets the modes first. No earlier clip
    changes a bone's mode, so neither changes them.
  - **The checks:** joins 0 mm at both ends; no planted slide (1 mm/s); the pelvis −0.87 to
    0.99 m/s along the travel, 9.4 m/s² at most (`Crawl_Exit`'s push-up).
  - **Not in it** (test quality): the prop is a single blend (no push of the chest off the floor
    before the hands arrive), and the propped pose holds a moment as `Crawl_Exit` starts from its
    idle.
  - The `.blend`: 4.24 MB.
  - The encode: the library's 23 clips, channels 4,485 → 1,219, 1.64 MB → 492.7 KB; within 2.68 mm
    of their source on `ualMannequin` (the get-up 0.77). The MPFB human's (`mpfbHumanGapClips`,
    3.25 MB → 556.4 KB): within 2.81 mm as played, 0.56 mm the pose alone (the get-up 0.73 and
    0.55); it retargets with the ankle within 21.1 mm and the feet sliding 0.15 m/s. `mpfbHumanClips.glb`
    rebuilt byte-identical; its renders add `GetUp_Front` at frame 14 (the hands coming up). Rows
    1-7's clips rebuilt with the same checks across the `clipSynthesis.py` fixes.
  - **The budgets** (the last row): `ualHumanoid_gapClips` 0.55 MB, `mpfbHumanGapClips` 0.6 MB
    (a little more headroom than the library's, the clips being there to improve by hand); the
    import JSON's description lists all the rows.
- **Hand edits to the `.blend`** (decided at row 1's review): the build saves a digest of the clips
  it made into the `.blend` (the text `aek_gapClips_digest`: every action's channels, keys and
  interpolations) and refuses to make them again when the committed `.blend`'s clips no longer
  match it (edited by hand), naming the two ways on: `--from-blend` exports the committed
  `.blend`'s clips as they are (the file isn't saved; on the script's own clips the GLB comes out
  byte-identical), `--force` makes them again over the edits. Checked with a key edited by hand.

### Phase 6: Credits, the Blender notes and versions — done

1. `CREDITS.md` per category, each model's `debugData.description` naming its source.
2. The Blender steps (rig, weights, the export with skins and animations, retargeting) into the
   `blender-assets` skill and as notes for p389's guide.
3. The toolkit minor (new assets); the changelog entry is shared with p382 (one branch).

**As built:**

- **Step 1:** `models/CREDITS.md` got the humanoids' rows (Phase 4 left them here): `ualMannequin`
  (its download the library's `UAL1.blend`) and `mpfbHuman`, whose source is a tool, not a
  download: MPFB 2.0.18 and its system assets pack, each asset the build uses named. Its licence
  read from the installed files: MPFB's `LICENSE.md` (the assets "released under CC0 1.0
  Universal", its output not claimed, its code GPL-3.0-or-later and not in the repo), `base.obj`'s
  header ("explicitly released as CC0 in september 2020"), the default weights' `"license": "CC0"`,
  the pack's record (CC0, 94 of 94). `animations/CREDITS.md` notes the sets made from the library
  (the gap clips, the MPFB human's two), which take its licence and have no row. Every model's
  `debugData.description` already named its source.
- **Open, for the user** (raised at the step's review, not decided): our own assets' descriptions
  (the gap clips, `aekashaMannequin`, `roboticArm`, `tentacle`, `treasureChest`) and the credits
  call them CC0 while the repo is MIT; and `mpfbHuman`'s tee carries the MakeHuman logo from the
  pack's CC0 texture (CC0 grants no trademark rights). Either is a description or build change
  before the PR. **The licence, decided in p382 Phase 7 (2026-12-10):** the repo moved from MIT to
  Apache-2.0 (`LICENSE`, `NOTICE`), and our own assets stay CC0, listed in the readme's License
  with the third-party ones. The logo is painted out by `buildMpfbHuman.py` (p382 Phase 7).
- **Step 2:** the `blender-assets` skill's new Rigs and animation (the build scripts, where things
  go, the rig, weights, the export, several IDs in a clip, Blender 5's layered actions and other
  traps, checking a clip, retargeting, the made clips' `.blend`, the import JSON), its trigger
  description naming rigs, clips and retargets. The guide notes went into **p389 itself** ("Notes
  from p381 for guides 1 and 2"), not here: this plan is removed when the epic closes.
- **Step 3:** the engine's minor too (6.46.0: `optimize.animation`, `mesh.weightBits` and the
  manifest's schema on `aekasha/schemas` are new options and exports), the toolkit's 3.11.0; the
  app unchanged. The branch's `CHANGELOG.md` entry (Engine, Toolkit, Project) for p382 to extend.
  The root `CLAUDE.md` (the toolkit's model categories and `animations/`) and `readme.md` (Models,
  Animation clips, the folder tree).

## Open questions

1. ~~Whether MPFB2's skeleton and the library's are close enough that the retarget is a rename.~~
   Answered in Phase 0: the `default` skeleton was chosen, so a bake (a second clip GLB, about the
   same size); its `game_engine` one would have been a rename plus a rest correction.
2. Whether `resample` keeps the library's look (check a fast clip: a slide). Its frame rate is 30
   fps, every frame keyed (Phase 0). **Answered in Phase 2 step 4:** with the pipeline's own
   bounded reduction (gltf-transform's drifts; rotations held under slerp and nlerp), every clip
   plays within 1 mm of the original rig, meshopt's filters included.
3. ~~How many clips the template ships: the keep-list against the size budget (the full library is
   for apps that want it, kept in `source/raw/`).~~ Answered in Phase 2: 73 of the packs' 254 (p380's
   rows), 1.23 MB against a 1.3 MB budget, plus the 23 gap clips (Phase 5).
