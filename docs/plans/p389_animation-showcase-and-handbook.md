Status: draft | not-implemented (refined as the other plans land)
Category: Animation, Hub
Epic: p380_animation-epic.md
Related: _DONE_p383_animation-editor-view.md (the editor the guides use), _DONE_p387_animation-graph-editing.md (the editing the guides walk through: the Hub's Animation page's editor section, from Making animation data to The machine view), _DONE_p385_humanoid-locomotion-set.md (the locomotion graph the showcase and the guides show), _DONE_p386_upper-body-overlays.md (its upper body), `hub/CLAUDE.md` (feature pages and `aek:covers`, Techniques pages), `hub/pages/techniques/blender-prop/guide.md` (the tutorial the rigging guide follows; its last line promises rigging and animation), `devTools/verify/CLAUDE.md` (`scenes.config.ts`)

# Animation Showcase and Handbook

The epic's closing plan: the verification scene finished, and the documentation that makes
animation easy to make, use and debug. Each earlier plan documents its own API in its Hub phase;
this one writes the handbook across them.

The user chose a verification scene and the animated gym player over new Hub example scenes and
tutorials with their own scenes (2026-12-07), so the guides point at `animationShowcase`, the gym
and the Hub's Character example, which gets the mannequin and a switch to the capsule (p385 L7).

## Goal

- **`animationShowcase` finished** (`src/app/scenes/animationShowcase/`, started by p382): a row per
  topic (the models and their clips; the locomotion graph on a scripted path; the upper-body layers
  over each locomotion; landings from heights; the robot arm, the tentacle and the chest), camera
  presets per row, its `scenes.config.ts` configurations and baselines, the Hub image (today's is from
  2026-12-10, before the locomotion row and its upper body: p386 U34).
- **The Animation feature page** complete: concepts (with the names' table), the data assets, the
  API, the debug section, the editor, performance figures (p388 wrote them: the page's Performance
  section, with the M2's per-character and crowd tables, animation LOD and the distant mesh level;
  `src/_engine/features/animation/CLAUDE.md`'s Animation LOD and the two Measured; a handbook
  guide on crowds links them rather than copying the figures).
- **Techniques guides** (`hub/pages/techniques/<slug>/guide.md`, a new Animation group):
  1. Rigging and animating in Blender for Ækasha: the armature, roles, weights, the export with skins
     and animations, root motion, clips in their own GLB (the notes below).
  2. Importing clips: the import JSON's animation options, the manifest, retargeting a library to
     another rig (the notes below).
  3. Building a locomotion graph: Facts, layers, blend spaces, Phrases, Transition tables, sync
     markers, the clip set, on the toolkit's `humanoidLocomotion`.
  4. Upper body over locomotion: masks, the mesh-space spine, aim offsets, stances. p386 Phase 6
     wrote the reference for it on the Animation page (Additive layers, Actions, Aiming, Bones:
     sockets and attachments, The upper body) and an app's walkthrough (the Armed character example,
     `hub/pages/examples/armed-character/`), so the guide is what those leave out: making the clips
     and a stance of your own from start to end (the rifle's eight slots, the aim's points placed by
     measure, the sockets), linking them for the rest. The toolkit graph's aim offset is the pistol's in
     every stance (`p990_follow-ups-from-done-plans.md`, Characters): fix it before the guide, or the
     guide has to explain it.
  5. Debugging animation: the Character state window's section, the editor's sandbox, the freeze
     and step, the skeleton overlay, common failures (feet sliding, popping, a mesh outside the
     capsule) and their fixes.
- `blender-prop/guide.md`'s last line points at guide 1; `readme.md`'s features and highlights (the
  root CLAUDE.md names the animation system as a highlight candidate).

## Notes from p381 for guides 1 and 2

p381 (the test assets) made every rigged model and clip set by script in a background Blender; its
lessons, kept here because p381 is removed when the epic closes. The working rules are also in the
`blender-assets` skill's Rigs and animation; the scripts are `devTools/blender/` (`buildUalHumanoid.py`,
`buildMpfbHuman.py`, `buildAnimationTests.py`, `retarget.py`, `exportGlb.py`, the checks
`checkUalPlayback.py` and `checkAnimationTests.py`). A guide shows the reader's path by hand in
Blender, with the scripts as the worked examples.

**Guide 1, rigging and animating in Blender:**

- **The rig.** A root-motion bone at the origin on the ground, the hips under it (Quaternius'
  library's `root`; MPFB's own `root` is the hips, so the MPFB human got a `ground` bone above it).
  Root motion is keyed on that bone: travel along the facing (Blender's −Y, the engine's +z), a turn
  in place as its yaw (the library's turns live entirely on `root`), jumps' height in the hips, not
  the root. Leaf and root bones unweighted; the exporter's "deform bones only" keeps a control rig
  (Rigify: 382 bones in the library's .blend) out of the GLB (65 bones).
- **The rest pose** can be a T-pose (the library) or an A-pose (MPFB); a retarget corrects between
  them (guide 2). The character faces Blender's −Y; metres, scale 1, transforms applied.
- **Weights:** 4 influences a vertex at most. Rigid (a vertex wholly on its part's bone: the robotic
  arm) is one draw and the cheapest; smooth (the tentacle: a tent over 1.25 bones, up to 3
  influences); a mesh with more (the horse's 9) loses up to 57 mm to the exporter's plain cut, 24 mm
  after a least-squares fit of the best 4 (`horse.py`'s `fit_influences`). The pipeline stores weights
  in 8 bits (`optimize.mesh.weightBits` 16 if a mesh needs it; it rounds each vertex itself).
- **Keying:** Bezier shapes each curve by its neighbours, so curves meant to move together (a hop's
  height and its tilts) want `LINEAR` (the chest's body went 4.4 mm into the ground on Bezier).
  Loops close: the last frame repeats the first (all but four of the library's 101 loops do; the
  horse's `Gallop` didn't and was fixed). A morph target is a shape key keyed in the same action as the bones (one action, a
  slot per ID: Blender 5's layered actions).
- **The export:** one set of settings (`exportGlb.py`): deform bones only, rest position armature,
  actions mode, every frame sampled, the optimizer on (lossless). Traps: the exporter writes every
  action the armature reaches, its assigned one too (remove the rest); a shape key's or an object's
  action is exported only when assigned or on an NLA track (`expose_actions`); a manual frame range
  is honoured (`Crouch_Bwd_R_Loop`'s lead-in trimmed that way).
- **Clips in their own GLB:** a character GLB has its mesh and skeleton and no clips, a clip GLB its
  skeleton and clips and no mesh; matched by **bone name**, never by index (Blender orders a parent's
  children differently after an append: `ualMannequin`'s joints are in another order than
  Quaternius' own export).
- **Checking it:** play the encoded output against the source per bone per frame; the shipped clips
  are within about 1 mm (the playback checks). Blender itself plays sparse quaternion keys by
  component (nlerp), so a clip with few keys looks different there than in three's slerp: the
  pipeline keeps keys so that both agree.
- **Made clips** (the gap clips, test quality): blends of library clips on its control rig, the
  feet planted in armature space, the root on a quintic ease; a start ends on its cycle's frame 0, a
  stop starts on a foot's landing. Hand edits go into `ualHumanoid_gapClips.blend` (the build refuses
  to overwrite them, `--from-blend` exports them).

**Guide 2, importing clips:**

- **The import JSON's `optimize.animation`**: `keep` (globs on clip names; the library keeps 73 of
  254), `stripConstantTracks` (a track at its rest value dropped: the character's own rest then
  plays, which also keeps its proportions on another body's clips), `resample` (the pipeline's own
  error-bounded reduction, rotations held under slerp and nlerp), `cubicToLinear`. The library's
  11.3 MB of every-frame clips encode to 1.23 MB (292 KiB gzipped); about 70 % of a clip GLB is glTF
  JSON. meshopt's filters store rotations in 16 bits and translations in 12-bit mantissas: a root
  translation of 8-16 m lands on 2 mm steps.
- **`importTextures: true`** for a character with its own textures (the pipeline drops them
  otherwise); `downloadMB` budgets (the library 1.3, the human 1.3, its clips 1.4).
- **The manifest** (development data, `__animation`): nodes by file index, skins, the root, per clip
  duration, frame rate, frames, tracks and root motion (distance, speed, turn). The root speed isn't
  the feet's in the sideways and backward clips (they slide 35-60 % of it).
- **Retargeting to another rig** (offline, baked into a clip GLB of its own): a bone map by name
  (roles); a rest correction (the target posed into the source's rest: each limb segment swung to
  point as the source's, the hands twisted so the palm lies as the source's); rotations matched in
  **world space** through that correction, so bone axes and rolls never have to agree; bones between
  mapped ones (a spine of five over three, a forearm twist bone) take a share; only two translations
  (the root's and the hips', scaled by the hips' heights), so the target keeps its proportions; the
  rest of the target (face, toes, metacarpals) stays at rest. On the MPFB human the ankle's height
  is 8 mm off the library's in the median clip (46-68 mm in the floor and air clips, where the leg
  lengths show) and a planted foot slides 0.10 m/s at most in the median clip (`Sprint_Loop` 0.58):
  rotation-only retargeting keeping the target's limb lengths; foot IK plants the feet at runtime,
  not the bake. `retarget.py` names no rig: another rig is a new `RetargetMap`.

## Phases (an outline)

1. The showcase's last rows and its verify configurations.
2. The guides (five, or fewer merged where short).
3. The feature page's pass, `readme.md`, `yarn hub:build`.
4. Versions; mark the epic done (p380 and its children `_DONE_`, their follow-ups to `p990`).
