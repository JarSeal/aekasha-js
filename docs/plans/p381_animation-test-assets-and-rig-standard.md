Status: draft | not-implemented
Category: Animation, Assets
Epic: p380_animation-epic.md
Blocks: p382_skinned-import-and-pose-evaluator.md (its test models; the two share a branch)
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
- **R2. The library's skeleton is the humanoid reference.** The mannequin is modelled on it, so the
  clips need no retargeting; the MPFB2 human gets them retargeted in Blender (offline), which also
  documents the path for any other rig. Runtime retargeting isn't in this epic.
- **R3. Bone roles.** `*.rig.json` (p380 D5) maps roles to bone names: `HIPS`, `SPINE_1`-`SPINE_3`,
  `NECK`, `HEAD`, per side `SHOULDER`, `UPPER_ARM`, `LOWER_ARM`, `HAND`, `UPPER_LEG`, `LOWER_LEG`,
  `FOOT`, `TOES`, optional finger roles (`THUMB_1`-`3` …) and twist bones. Masks are written by role
  (`UPPER_BODY`, `LOWER_BODY`, `ARMS`, `LEFT_ARM`, `HEAD_NECK`, with per-role weights). The schema
  lands in p384 with the other two types; this plan writes the two humanoid rigs' role tables as
  data the schema will take.
- **R4. Clips in their own GLBs.** The library is one clip GLB per pack (skeleton + animations, no
  mesh), trimmed by a keep-list; characters are GLBs with their mesh and skeleton and no clips (the
  mannequin and MPFB2 human), so one clip library serves every character on its rig. The non-human
  tests carry their own clips.
- **R5. Where they go** (new folders, each with its `layoutRules.ts` rule):
  - `src/toolkit/animations/<setId>/`: clip libraries (`ualHumanoid/`), a new asset category.
  - `src/toolkit/models/characters/<id>/`: `aekashaMannequin`, `mpfbHuman`.
  - `src/toolkit/models/machines/roboticArm/`, `models/creatures/tentacle/`, `models/props/treasureChest/`.
  - Gap clips in the mannequin's folder (`aekashaMannequin_gapClips.glb`), their `.blend` source
    beside them (compressed, no packed images), so they can be improved or replaced.

## Phases

### Phase 0: The user's downloads and a look inside (by hand, with the user)

1. **The user:** download UAL 1 and UAL 2 (the Source tiers are recommended: every clip and the
   .blend rig, about $15 each; the free Standard tiers work with fewer clips) and unpack them into
   `src/toolkit/animations/ualHumanoid/source/raw/` (gitignored by this phase's `.gitignore` line).
2. **The user:** install the MPFB2 extension in Blender (Edit → Preferences → Get Extensions →
   "MPFB"), with its default asset pack.
3. Read the licence files in the downloads; record them in `src/toolkit/animations/CREDITS.md`.
4. Through MCP, in a new empty file: import the GLB with root motion and the one without; list the
   bones (count, hierarchy, fingers, twist bones, a root bone above the hips or not), the rest pose
   (T or A), the clip names and lengths, the frame rate. Write the findings into this plan (an "As
   built" list), and the clip table (p380's clip list against the library: present, missing, which
   pack, which tier).
5. Decide with the user what the gap clips are (the missing rows of the table).

### Phase 1: The pipeline keeps and describes animation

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

### Phase 2: The library and the mannequin

1. The `ualHumanoid` clip GLB: the library's skeleton and the clips on p380's list (with the root
   motion variant and without, per R4 and D8: p382 reads root curves from the root motion one),
   its `*.importedAsset.json` with the keep-list, `yarn assets --only ualHumanoid`. Size against
   the budget it gets (devTools/sbp), each clip's share listed.
2. The **Ækasha mannequin** in Blender (MCP): about 1,500 triangles, segmented (a part per bone, the
   joints overlapping so bends stay closed), in the brand's colours, on the library's armature;
   weights from the parts (rigid) with smoothing at the joints; its rig role table (R3). Export the
   mesh and skeleton without clips (R4).
3. The mannequin plays a library clip in Blender (a screenshot of a walk frame into the plan).

### Phase 3: The high-poly human

1. An MPFB2 human (about 20-30k triangles; its game-engine skeleton with fingers), generated through
   MCP with MPFB2's operators; its clothes and textures from MPFB2's CC0 asset pack only.
2. Retarget the library's clips onto it in Blender (bone map by role, R3; rest-pose correction), bake
   them into a clip GLB of its own, `mpfbHumanClips`, or record why it shares `ualHumanoid` (when the
   retarget only renames bones). The steps written down for p389's guide.
3. Its role table, its export, `yarn assets`.

### Phase 4: The non-human tests

1. **Robot arm with a claw:** a base, three arm segments, a wrist and a two-finger claw; one mesh,
   every vertex weighted wholly to its part's bone (rigid skinning: one draw). Clips: idle sway,
   reach and grab, a pick-and-place loop. Its bone chain is p400's first IK chain.
2. **Tentacle creature:** a tapered tentacle on a small body, about 12 bones in a chain, smooth
   weights; a morph target (`pulse`) and clips that use both (idle curl, strike, the pulse).
3. **Treasure chest:** a lid on a hinge, node animation only (no skin): open, close, a rattle.
   Its collider follows the lid in p382 (a kinematic body).
4. Optional, if the user wants it: a CC0 quadruped (Quaternius' animated animals) with walk, run
   and idle.

### Phase 5: The gap clips

The clips Phase 0 found missing, keyframed in Blender by script on the library's armature (or as
edits of a library clip: a walk start from the idle and the walk cycle), each named for its slot,
marked "test quality" in its `debugData.description`, the `.blend` committed as their source.

### Phase 6: Credits, the Blender notes and versions

1. `CREDITS.md` per category, each model's `debugData.description` naming its source.
2. The Blender steps (rig, weights, the export with skins and animations, retargeting) into the
   `blender-assets` skill and as notes for p389's guide.
3. The toolkit minor (new assets); the changelog entry is shared with p382 (one branch).

## Open questions

1. Whether MPFB2's skeleton and the library's are close enough that the retarget is a rename (then
   one clip GLB serves both) or needs a bake (a second clip GLB, about the same size).
2. The library's frame rate and whether `resample` keeps its look (check a fast clip: a slide).
3. How many clips the template ships: the keep-list against the size budget (the full library is
   for apps that want it, kept in `source/raw/`).
