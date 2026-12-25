Status: implemented (Phases 1-4)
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

## Phases

### Phase 1: The showcase's last rows and its verify configurations — done

**What's there** (2026-12-24, main at 272ff329): the model rows (`ualMannequin`, `aekashaMannequin`,
`mpfbHuman` on their libraries, the horse, the robotic arm, the tentacle, the chest), the clip
player's row, the graph row (p384) and the locomotion row (p385-p386: its script's legs through the
stars, starts, stops, pivots, turns, jumps, the ledge, the drops from 1, 3 and 5.5 m, the slide, the
crouch, the hill and the roof; the stances on their own clock with the items, the aim, the actions,
the hits and the breath), a camera preset per row (keys 0-9 and -), and 14 scene runner runs (the
overview, one per row, `locomotionArmed`, `locomotionActions`, `locomotionHits`) with the debugger's
Animation tab.

**What's missing against the Goal:**

- **M1. The upper body over each locomotion.** The stances turn on a frame clock of their own over
  the script's legs, so a stance meets whichever leg runs then, and no view shows a stance over each
  gait side by side.
- **M2. Landings from heights.** They are the script's Phase 3 legs, more than a minute into its
  loop: no view shows them together, and no run reaches them.
- **M3. The crowd** (p388 D15 left it to p389): no instance in the showcase uses animation LOD
  (`ANIMATION_LOD_PRESET`, `setAnimationLod`) or the MPFB human's distant mesh level (`setMeshLod`);
  only the bench (`animationBench`'s view mode) shows them.
- **M4. The runner sees the first 2 s only.** The probe is at the default 120 steps, and the
  locomotion script waits 3 s, so every locomotion run is a standing snapshot: no leg, landing or
  upper layer over a gait is snapshotted, nor on `MAIN_THREAD` path hashed. A variant can't set its
  own `probeSteps` (`SceneVariant` has `params` and `pageShot`), and the scene has no `events`.
- **M5. The Hub image** (2026-12-10) is from before the locomotion row, and the overview can't show
  it: the scene camera stands at z 18, the row's ground is z 19-33.
- **M6. Stale texts:** the keys' input map (`view1`'s description is p385 Phase 1's star alone), the
  Animation page's `::: scene` panel, the scene file's header, the runner config's comment and
  `animation/CLAUDE.md`'s The check, each to name the new rows.

**Decided** (the user, 2026-12-24):

- **S1. A crowd row, always in the scene** (M3), not behind a parameter: the overview's far view is
  where the rates show. Its LOD is each instance's own, so the other rows stay posed every frame.
- **S2. The upper body gets a block of its own** (M1): gaits × stances on the toolkit graph
  without bodies, every pairing side by side.
- **S3. Landings get a row of their own on bodies** (M2), running the script's drop legs, landing
  together.
- **S4. The Hub image is a new overview** (M5): the scene camera moved back and up to frame every
  row, the locomotion row in front.

**Sections** (each its checks, then a stop for review; the verify runs compared with the baselines
recorded on main, a run whose snapshot, hash or paths change by the section's design named in its
As built with why):

1. **Baselines and the plan.** `yarn verify:scenes --only animationShowcase --update` on main
   (272ff329) before the branch; this phase written out; the questions asked and answered
   (S1-S4). Stop.
   As built: the run on main recorded 70 (14 runs × 5 configurations, WebGPU on the M2, 407 s), every
   probe hash `811c9dc5` and every `MAIN_THREAD` paths hash `72b6c6c9` (the three characters `IDLE`
   at the probe: M4).
2. **The upper body row** (M1, S2): the toolkit's `humanoidLocomotion` on Ækasha mannequins without bodies (the bench's `toolkit` path's way: the
   graph attached in code, its Facts written by the row's script on the frame clock), a copy per
   gait (idle, walk, jog, crouch walk; the move Facts held at the graph's `move` and `crouchMove`
   points) and stance (the pistol aiming at a target, the carry, the one-hand carry), the items put
   on their sockets and the `stance` Fact set straight (no pick-up), each label its gait, stance and
   upper AnimState; a camera preset, a key and a runner variant. Checks: a unit test (the copies'
   Facts against the graph's points, the block in its preset's view and out of the others'), the new
   run's snapshot recorded, the other runs unchanged but the overview (the new row in its frame),
   `yarn test`; a look in the browser. Stop.
   As built:
   - **The front stage** (a decision of this section): the new rows stand past `FRONT_STAGE_Z` (40,
     the main ground's front edge), in front of the locomotion row's ground, on a ground of their
     own (`animationShowcaseFrontGround`, visual, 30 × 26 m at z 53 for now). Every camera of the
     stage's rows (the overview's z 18, the locomotion preset's 42.7) looks toward -z, so nothing
     there is in their views and the 14 runs keep main's baselines through sections 2-5; behind the
     horse row the new rows would have been in the upper frame of most row presets (their top edge
     runs 7° under the horizon, to about 90 m). Their keys come after the stage's (`u` the block's)
     rather than renumbering 1-9 and -. **Not shadowed:** the sun's shadow box is the main stage's
     (±40 m about z -25), so the front stage's copies cast and catch none; section 6 decides
     (widening the box moves every snapshot once, when they're all recorded again anyway).
   - **S4's overview** will look over the front stage before the locomotion row (the row "in
     front" of the stage's), not behind it.
   - `animationShowcaseRows.ts`: `lines` (a block: its copies in lines of `columns`, from the front
     line back) and `getCopyZ`; `upperBody` the last row (z 58, the front line; lines 3.5 m apart,
     columns 2.8), its preset an `area` (x ±9.8, z 50-64.5: the headers, the targets, the title). The rows
     test: the stage's rows front to back then the front stage's, every copy of a row framed, an
     area unseen by the overview and the rows behind it (a row in front looks back over it).
   - `animationShowcaseUpperBody.ts`: the gaits (idle, walk 1.012, jog 5.357, crouch walk 0.75 m/s:
     `RING_VELOCITIES`' forward points) × the stances (front to back: pistol, one-hand carry, carry:
     the crate's idle has the shortest name, at the back where the columns are narrowest), each copy
     spawned in turn, `humanoidLocomotion` attached in code with the UAL sets, its Facts written once
     (`groundGap` held at 1: a gait played in place slides a planted foot back, which `FOOT_LOCK`
     would hold and let go of at its reach), the carry's item held at once (`holdCarryAtOnce`, new
     in `animationShowcaseItems.ts`), the pistol drawn from the holster (the items' `grip` notify)
     and aimed at a target 4 m ahead, 1.3 m up, from the right hand; the gaits' names over the columns
     in front and the stances' left of the lines (0.35 m texts on the ground), and a 10 px label over
     each copy with its upper layers' AnimState alone: at the runner's 1024 px view a label of both
     AnimStates, or the 14 px default, ran into its neighbours. The scene file's `locomotionLabels`
     became `rowUpdates`.
   - **The locomotion row's labels fade** over 31-35 m (`LOCOMOTION_LABEL_FADE`): screen-sized, they
     covered the top of the block's preset from 36-47 m away; within its own preset they're 29 m
     away at most.
   - **The look** (2026-12-24, the dev server at 1600 × 1000, the preset and the camera moved beside
     and in front of the block through the app's `aekasha` instance): every copy in its stance's idle
     over its gait, the pistols aimed at their targets over idle, walk, jog and crouch walk (the
     preset's 32° foreshortens the arms), the lanterns in the right hands, the crates at the chests,
     the carries' pistols holstered; no console or page error.
   - **The runner** (`--only animationShowcase`, against main's baselines): 56 passed, 5 new (the
     `upperBody` run's), 14 failed, all the `debugger` configuration's shot of the Animation tab,
     whose instance count reads 80 for 68 (the block's 12) and whose list's scrollbar is shorter;
     every other snapshot, probe hash and `MAIN_THREAD` paths hash as main's (the locomotion labels'
     fade moved none). Recorded with the rest in section 6.
3. **The landings row** (M2, S3): copies on bodies (JSON characters like the locomotion row's, a fixed ground of their own), each running a short leg list through
   `startLocomotionScript` (the drops' legs: 1, 3 and 5.5 m standing and at a jog, so the dip, the
   hard landing, the roll, the tumble and both get-ups), lifted on the same step so they land
   together, then round again; a preset, a key and a runner variant whose probe is mid-landing.
   Checks: the legs' unit test (the copies' places and paths inside the row's ground, clear of the
   other rows' views), the new run recorded, every run's `MAIN_THREAD` character paths changed by the
   new characters (named; the probe hash stays `811c9dc5`, the empty hash: the scene's grounds are
   fixed and characters are never in it), `yarn test`; a look. Stop.
   As built:
   - **The row** (`landings`, z 92, on the front stage outward of the block, whose preset's camera
     stands at z 77.6; key `l`): six JSON characters on the locomotion row's asset
     (`animationShowcaseLanding0`-`5`, one asset named six times: its config is the drops' already),
     4 m apart, a fixed ground body of their own (`animationShowcaseLandingGround`, x ±14, z
     83-103), the front ground 30 × 64 m now (z 40-104). Its preset frames 7.5 m up (a body lifted
     5.5 m and its label).
   - **The legs** (`animationShowcaseLandingLegs.ts`, pure, on the simulation lint): the first three
     dropped standing from 1, 3 and 5.5 m, the last three at a jog (run up from 6 m behind, out to 7
     m ahead), each lifted at `LANDING_CONTACT - getFallSeconds(height)` into the round, so all six
     touch down at 1.85 s, every 12 s round (`LANDING_ROUND`); the 5.5 m tumbles laid on the back
     standing and the front at a jog, as the locomotion script's drops.
   - **The script** (`animationShowcaseLocomotion.ts`): a wait's `until` (seconds into the round,
     the legs' first leg's start), a leg start's `startAt` (the lift timed into a move), a runner's
     own `legs` and `isHeld`, `getLegLabel` by character id. **One script, one step system, for both
     rows**: a second system would have changed every run's system order (the runner fails on it).
     The scene starts it before the rows spawn (the locomotion row's start moved there, in the same
     tick before its first step: its paths unchanged).
   - `animationShowcaseLandings.ts`: the runners and a label over each copy (its drop, its base
     AnimState and part, `dip` while the impact layer dips, its body's locomotion state, its leg when
     it isn't the drop), fading over 40-46 m. The block's labels fade over 32-38 m now
     (`UPPER_BODY_LABEL_FADE`), gone from the landings preset.
   - **The look** (the dev server, the bridge's probe frozen at steps 60, 105, 120, 140, 180, 300):
     at 105 all six in the air (`landReach`, the 5.5 m drops `tumbleBrace`); at 120, the runner's
     probe, landed together: `idle · dip`, `landHard`, `tumble` standing, `move · loop · dip`, `roll`,
     `tumble` at a jog (every landing the graph has, in one frame); at 300 the get-ups
     (`getUpBack`, `getUpFront`) and the jogs coming back. No console or page error.
   - **The runner** (against main's baselines): 40 passed, 10 new (the `upperBody` and `landings`
     runs), 30 failed: the 14 `MAIN_THREAD` runs' and the 14 `debugger` runs' paths hash (68d43990
     for 72b6c6c9: the six landing characters named new, the other three unchanged), the 14
     `debugger` shots of the Animation tab (86 instances; the six JSON characters listed after the
     locomotion row's, so the rows below them move), and two worker snapshots (`tentacle` on
     `workerSab`, 0.34 %, and `ualMannequin` on `workerMsg`, 0.64 %: the clips' poses a little out of
     phase). Those two passed in both of two re-runs (tentacle, ualMannequin and graph on both worker
     targets): flaky, the worker targets' presentation clock at the frozen frame; the scene's
     snapshots passed on the worker targets in every earlier run of this phase. Section 5's check
     (the showcase twice in a row) says whether it needs a tolerance on the worker targets.
4. **The crowd row** (M3, S1): Ækasha and UAL mannequins and MPFB humans on the toolkit graph without bodies, scripted Facts as the bench's `toolkit` path,
   spread far behind the rows, each with `setAnimationLod(…, ANIMATION_LOD_PRESET)` (an instance's
   own: the other rows stay posed every frame) and the MPFB humans with their distant mesh level,
   tinted by their gate as the bench's view mode; a preset, a key, a runner variant. Checks: the
   snapshot the same on every run (the rates' phases come from a counter: the spawn order must be
   the same), the debugger's Animation tab shot listing the held and advanced counts, `yarn test`;
   a look. Stop.
   As built:
   - **The row** (`crowd`, key `c`): sixty copies round a camera of its own (`ShowcaseRow.pose`, a
     row's own preset in place of a framing one: a third-person camera at 2.2 m, z 184, looking
     -z), outward of the landings row (whose preset's camera stands at z 114), on a ground of its
     own (`animationShowcaseCrowdGround`, 110 m square; the front ground reaches it now, z 40-129).
     Two Ækasha and two UAL mannequins to each MPFB human (`ShowcaseCopy.importId`), a gait per five
     (standing, walking, jogging, jogging out of breath: every model with every gait), a plain
     material (`animationShowcaseMannequin`).
   - **The places** (`animationShowcaseCrowdLayout.ts`, pure, seeded 389): ten 5-10 m ahead across 7
     m, the rest within 50 m, two in three within 60° of ahead and the third anywhere (behind the
     camera too), 1.2 m apart. All round the camera at first (the bench's), half the crowd was
     behind it and few far copies showed.
   - **The copies** (`animationShowcaseCrowd.ts`): spawned in turn (the LOD's stagger the same
     every visit), on `humanoidLocomotion` with their rig's locomotion set, the bench's TOOLKIT
     Facts (a mover's velocity turning round the blend space at 0.25 rad/s, in place; `groundGap`
     1), `setAnimationLod(…, ANIMATION_LOD_PRESET)` each, the MPFB humans `setMeshLod` with the
     Hub's levels (level 1 under 0.2), each tinted by the gate's verdict on a material of its own.
     The tints run in the scene's frame system (`APP_LOGIC`: a system of their own would change
     every run's system order), so they show the last frame's verdict. A title and a legend in the
     tints' colours on the ground at the view's bottom edge.
   - **The tints** moved from the bench's view to `src/app/shared/animationLodTints.ts`
     (`VIEW_TINTS`, `TINT_LIST`, `getTintIndex`, `LodRead`): two scenes use them. They read
     `AnimationData.lod` through a cast, as the bench does (no public reader of an instance's LOD
     state).
   - **The look** (the dev server, frozen at steps 120 and 400): the near copies cream (every
     frame), the middle blue (every 2nd), the far orange (every 4th); at the probe, read through
     the app's `aekasha` instance: 10 every frame, 11 every 2nd, 12 every 4th, 27 off screen; the
     two near MPFB humans at mesh level 0 (screen size about 0.4), the other ten at level 1
     (0.05-0.12). No console or page error.
   - **The runner** (against main's baselines): 40 passed, 15 new (the three front-stage runs), 30
     failed as in section 3 (the paths hash, the crowd adding no character; the `debugger` shots,
     146 instances) and two `workerSab` snapshots out of phase again, other runs than section 3's
     (`player` 0.41 %, `aekashaMannequin` 0.88 %). The flake came with section 3's six characters on
     the worker (three runs before them, and main's, had none): section 5 settles it. The runs' times
     barely moved (5.4-6.5 s a page: the crowd's sixty spawns in the load).
5. **The verify configurations** (M4). `SceneVariant.probeSteps` (the runner, its type and
   `sceneSelect.ts`' target, tested), so a run can probe later than the scene's; a run reaching into
   the locomotion script's legs (a moving snapshot, its paths on `MAIN_THREAD`); `events` on the
   scene (`animation.notify`, `animation.action`, `animation.clipEvent`: counted in the debug
   configurations, compared on `MAIN_THREAD`); `devTools/verify/CLAUDE.md`'s scene runner line.
   Checks: `yarn verify:scenes --only animationShowcase` twice with no change between (the new runs
   stable), `yarn test`. Stop.
   As built:
   - **A variant's own settings** (`scenes.config.ts`' `SceneVariant`): `probeSteps` (a whole number
     over 0, else `getSceneTargets` throws) and `events` (`SceneEventsSetting`, the channels in place
     of the scene's: a channel only some runs tell would warn "told nothing" in the rest), beside
     `pageShot`. `sceneSelect.ts`' `getRunSettings` resolves the three onto the run's `SceneTarget`
     (the variant's, else the scene's), and `sceneRun.ts` reads them from the target. Tested
     (`sceneSelect.test.ts`: a variant's over the scene's, the scene's steps for a variant without
     its own, the refused steps).
   - **The moving run** `locomotionMoving`: the locomotion preset at 540 steps (9 s, 6 s into the
     legs: the walk ring's star, both copies in `move · loop` at 1.06 m/s, forward-right and
     forward-left, the unarmed turn's `no` playing over the walk), its MAIN_THREAD paths hash
     `d64d6126` (the nine characters: the landings' drops, tumbles and get-ups, the locomotion pair
     and the runner walking). Its snapshot was the same in every run on every target but one
     workerMsg page (0.05 %, inside the default): the walking copies move little in a few frames.
   - **Events** on the scene: `animation.notify` and `animation.clipEvent` in every run (every row
     spawns whatever the view: 247 notifies and 244 clip events at 120 steps on MAIN_THREAD), and
     `animation.action` too on `locomotionActions`, `locomotionHits` and `locomotionMoving` (2, 2
     and 24). The moving run's 2,966 records sit under the bridge's 4,096. Recording them changed
     no snapshot or hash.
   - **The worker targets' snapshot flake, settled:** the event counts at the freeze show it. On
     MAIN_THREAD the page freezes in the probe report's frame (247 notifies); on the worker
     targets the report comes back from the worker 3-11 frames after its step, a different number
     each run (253-270 notifies), so the frame clock's clips are a few frames out of phase. A row
     of fast clips in view (the tentacle, the arm, the mannequins, the MPFB human, the player row)
     then differs by up to 1.07 % of the pixels (`mpfbHuman` on workerMsg, mean 0.68). It came with
     section 3's six characters (their async casts, more work between the step and its report).
     **A snapshot tolerance on the worker targets only**: the scene's `snapshot` setting takes
     `configs` now (`SnapshotSetting`, `sceneSelect.ts`' `getSnapshotSetting`, tested), and
     `animationShowcase`'s is `maxMeanDelta` 1, `maxChangedRatio` 1.5 % on `workerSab` and
     `workerMsg`; MAIN_THREAD and `debugger` keep the default, and the hashes and paths stay exact.
     The engine-side fix (freezing the frame clock at the frame that asked for the probe's step,
     not the one its report reaches) is the test bridge's and every scene's: not this plan's.
   - `devTools/verify/CLAUDE.md`'s scene runner line: a variant's `probeSteps` and `events`, the
     snapshot setting's `configs`, the showcase's events.
   - **The runner** (against main's baselines, twice on the final config, 564 and 593 s): 14
     passed, 48 new (the four front-stage runs, and every run's event counts, which main's
     baselines lack), 28 failed in both, as section 4: the 14 MAIN_THREAD runs' and the 14
     `debugger` runs' paths hash (68d43990, the landing characters) and the `debugger` runs' shot
     of the Animation tab. No worker snapshot failed (the tolerance took `aekashaMannequin` 0.62 %,
     `tentacle` 0.52 % and 0.34 %, `mpfbHuman` 0.35 %); every MAIN_THREAD and `debugger` count and
     hash the same in both runs. `yarn test` passes (797 files).
6. **The Hub image and the texts** (M5, M6). The new overview (S4) framing
   the rows, the image saved from the debugger's snapshot window (`Hub image`, `CARD`), the keys'
   descriptions and the new keys, the Animation page's scene panel, the scene file's header, the
   runner config's comment, `animation/CLAUDE.md`'s The check; `yarn hub:build`; every run recorded
   (`--update`, once all runs pass but those named). Checks: `yarn verify:scenes --only
   animationShowcase`, `yarn hub:build`, `yarn test`. Stop, and say whether Phase 2 starts in a new
   session.
   As built:
   - **The overview** (`OVERVIEW_POSE`, the scene camera's pose in its JSON): at (0, 33, 129) looking
     at (0, 0, 72), about 30° down, over the front stage looking back over every row but the crowd
     (the landings and the block in front, then the locomotion row and the stage's, the horses at
     the top). The crowd stands round its own camera 60-130 m past the landings, behind this one:
     framing it with the stage would put about 190 m of depth in one frame. One frame from the
     horses (z -50) to the landings (z 101) is deep: a figure is 12-35 px tall in the 1000 px card
     (searched over pitches 16-55° and look points: a lower camera grows the front rows, not the
     far ones). The rows test checks it frames every copy, area and title at 16:9 and 1.6 (the
     card) and matches the JSON; the areas' test no longer counts the overview among the views
     that mustn't see them (S4 reverses that).
   - **The landings' labels fade over 35-38 m** (`LANDING_LABEL_FADE`, was 40-46): from the overview
     a label stands 39.6 m away at the nearest (a jog's run-out, a lift), within the preset 33 m at
     most at 16:9 (at 4:3 the farthest fade a little, 38 m). At 40-46 they showed half faded and
     screen-sized over the overview. The landings test checks both.
   - **Shadows over both stages** (section 2's open question): the sun's target at z 24 (was -25),
     its position along the same direction 80 m back (-29.1, 48.5, 80.6), its box `[-53, 53, 55,
     -49]` (was ±40) and its far plane 160, so every row of both stages casts and catches (the
     landings' bodies over their shadows show their height). `HIGH` kept: 5.2 cm a texel against
     3.9 (the main stage's shadows still crisp in its presets; `ULTRA`'s 4096² wasn't worth its
     cost here). The crowd's ground stays unshadowed (the box would double).
   - **The front ground** is 90 m wide (was 30), the main ground's width: in the overview's wide
     view a 30 m strip read as a pier.
   - **The Hub image** (2026-12-25): the snapshot window's Hub image at `CARD` (1600 × 1000), the
     overview frozen by the test bridge's probe at step 105 (the six landing bodies in the air over
     their shadows, the block in its stances, the locomotion pair standing), the dev server, the
     system Chrome on WebGPU (`.cache/look/p389s6.mjs`); no console error or warning.
   - **The texts:** the keys' `view0` and `view1` descriptions; the camera's and the sun's
     `debugData`; the scene JSON's description (the front stage, the overview, the keys u, l and
     c); the scene file's header; the Animation page's `::: scene` panel and the toolkit page's
     line on the scene; `scenes.config.ts`' comment and the overview variant's reason;
     `animation/CLAUDE.md`'s The check (a paragraph on the front stage, the overview and the runner)
     and its line on the verification scenes.
   - **The runner**, three runs (each about 580 s): against main's baselines 14 passed, 46 new
     (the four front-stage runs and the event counts), 30 failed, each by this branch's design:
     section 5's 28 (the 14 MAIN_THREAD and 14 `debugger` paths hashes, 68d43990 for 72b6c6c9: the
     six landing characters; the 14 `debugger` shots of the Animation tab) and the overview's
     snapshot on all four targets (the new view, 23.8 % of the pixels). The widened shadow box
     moved every other snapshot within the default tolerance (mean 0.04-0.31, at most 0.08 % of the
     pixels). Then `--update`: 90 recorded (18 runs × 5 configurations). Then against them: 90
     passed, every MAIN_THREAD and `debugger` snapshot exact (mean 0.000), the worker targets 0.57 %
     at most (`arm` on workerMsg; the tolerance 1.5 %). These are the branch's baselines now (local,
     `.cache/verify/scenes/webgpu/`, the M2).
   - `yarn test` (797 files), `yarn hub:build` (no warning), lint and `tsc` pass.

### Phase 2: The guides — done

The aim offset first (it changes what guide 4 says), then the five guides in the Goal's order, a
section each. Every guide is a public Techniques page (`hub/CLAUDE.md`'s Techniques): no plan
references, a measurement with its date and setup, a dev-only aside in `::: dev-only`; it shows the
reader's path and links the Animation page's reference (`hub:features/animation#…`), the asset
pipeline's Skins and animations (`hub/pages/techniques/asset-optimization/guide.md`) and the Armed character example rather than copying them. The
scripts in `devTools/blender/` are its worked examples (`repo:` links).

**Decided** (the user, 2026-12-25):

- **G1. Guide 1's path is the reader's own mesh on the library's rig:** the `ualHumanoid` skeleton
  into Blender, their mesh skinned to it, a character GLB with no clips, so every library clip and
  `humanoidLocomotion` play on it at once; then a clip of their own keyed on that skeleton (one in
  place, one with root motion) exported as a clip GLB. A rig of their own is a short part at the end
  (what changes; guide 2's retarget). No new `.blend` is committed.
- **G2. Guide 3 builds a small graph from nothing, then tours the toolkit's:** idle, a walk/jog blend
  space with a speed match, a Phrase with a start and a stop, sync markers, its clip set, each JSON
  block compiled while writing (a scratch check, not committed); then how `humanoidLocomotion` grows
  from it (the air, the crouch, the layers).
- **G3. One new group, Animation** (`aek:group` `Animation`; `all-techniques.md`'s `## Animation`
  after Assets, `intro.md`'s sentence), the slugs `animation-blender-rigging`,
  `animation-importing-clips`, `animation-locomotion-graph`, `animation-upper-body`,
  `animation-debugging` (`aek:order` 10-50). Five pages: none is short enough to merge.

**Sections** (each its checks, then a stop for review; every claim checked against the code, the
scripts or a measurement before it goes in):

1. **The aim offset** (`p990_follow-ups-from-done-plans.md`, Characters). `humanoidLocomotion`'s
   `AIM_YAW` (`aimYaw - 0.115`) and its five hits' `turn`s (`aimYaw - 0.115 - yawDrift`) take the
   pistol idle's 6.6° in every stance, so a rifle set pointing straight ahead had to add 0.115 to
   the Fact. A `NUMBER` Var `aimYawOffset` (initial 0) in its place, written in `onEnter` by the
   AnimStates that write `aimOn` true: 0.115 by `pistolIdle`, `pistolFire`, `pistolReload`, 0 by
   `rifleIdle`, `rifleFire`, `rifleReload` (a latch: through a holster, whose `aimOn` is false, it
   keeps the gun's value while the aim layer eases out, so nothing jumps). `onEnter` takes literals
   only, so a rifle idle pointing elsewhere changes its three values in a copy of the graph (guide 4
   says how to measure it). `humanoidLocomotionGraph.test.ts` (the AIM_YAW and the hits' turn on
   the Var, each gun's states writing it), the Animation page's A rifle of your own, `animation/
   CLAUDE.md`'s graph line, p990's item removed. Moves only the `RIFLE` stance's aim and hit turns
   (the showcase and the Armed character example have no rifle). Checks: `yarn test`, the gather,
   `yarn verify:scenes --only animationShowcase` against the branch's baselines (all 90 pass),
   `yarn hub:build`. Stop.
   As built:
   - The Var and its six writes as above; the AIM_YAW's `yaw` `aimYaw - aimYawOffset` and the five
     hits' `turn`s `… aimYaw - aimYawOffset - yawDrift …`. The graph's `description` says it (its
     AIM_YAW sentence).
   - The test: the yaw without the Var is `aimYaw`; the pistol's value 6.6° and the rifle's 0
     through the AIM_YAW; every AnimState of every layer writes the Var only where the table says
     (the six); the hits' turn with the pistol's offset as before and the rifle's without.
   - The Animation page's A rifle of your own: the rifle taken as straight ahead, the Var and its
     three rifle writes to change in a copy for one pointing elsewhere. `animation/CLAUDE.md`'s
     AIM_YAW line names the Var.
   - **Checks:** `yarn test` (797 files), the gather, `yarn hub:build` (no warning), and the runner
     against the branch's baselines: 90 passed (577 s), every snapshot, hash and paths as section 6
     recorded them.
2. **The group and guide 1, rigging and animating in Blender** (G1, G3; the notes from p381 for
   guide 1). The group's files; `blender-prop/guide.md`'s last line to the guide. The guide: what the
   engine expects (Blender 5.1, metres, −Y front, one armature, 4 influences, deform bones only);
   the library's skeleton into Blender (the import of `ualHumanoid.glb`, its `root` and hips, the
   rest pose); the mesh fitted and skinned (automatic weights, then the limit to 4 and a normalize,
   rigid parts against smooth ones, `horse.py`'s fit, `weightBits`); the character's export
   (`exportGlb.py`'s settings in the exporter's own labels, no actions), its import JSON
   (`importTextures`, `downloadMB`) and rig JSON (copied from `ualMannequin.rig.json`: the same
   bones), `yarn assets`, and the toolkit graph on it (a character asset's `animation`, or the
   animation editor's model list); a clip of its own (an action on the armature, keys, `LINEAR`
   where curves move together, a loop's last frame its first; root motion on `root`: travel along
   −Y, a turn as its yaw, a jump's height in the hips), exported as a clip GLB (the traps: every
   action the armature reaches, a shape key's action, the frame range), its import with `keep`,
   played with `playClip` and in the editor; a rig of your own (what changes, guide 2's retarget);
   when it looks wrong (a table). Checks: `yarn hub:build`, the page read in the dev Hub. Stop.
   As built:
   - `techniques/animation-blender-rigging/` ("Rig and animate a character in Blender", menu
     "Rigging in Blender", order 10, no image: only the tutorial's card has one); the group in
     `all-techniques.md` and `intro.md`; the crate tutorial's Read next links it in place of its
     last line. Seven numbered steps (the crate's shape), then A skeleton of your own, When it
     looks wrong, a dev-only In this repo (the scripts, the gap clips' hand edits, the skill) and
     Read next.
   - **Tested in a background Blender 5.3** (`~/Applications/Blender 5.3.app`; the Mac's
     `/Applications` one is 3.4) by scratch scripts, not committed:
     - the round trip the guide rests on: `ualHumanoid.glb` imported with the defaults (Bone Dir
       Blender), a box skinned to `pelvis`, exported with `exportGlb.py`'s settings: all 65 joints
       back within 6e-7 of their rest translation, rotation and scale, the same parents, the same
       skin order;
     - the import: the 73 clips as actions, the first (`Chest_Open`) assigned, the others on NLA
       tracks, no fake users; an `Icosphere` (the importer's bone shape); the scene's 24 fps puts
       the 30 fps clips' keys between frames (`Walk_Fwd_Loop` 0-32), so the guide sets 30 first;
     - directions in Blender's world: `Walk_Fwd_Loop` moves `root` 1.35 m along −Y, `Turn90_L`
       turns it +90° about Z, `Jump_Start`'s height is in `pelvis`;
     - a clip export of the armature alone: 75 animations with the library's actions in the file,
       2 once they're deleted (Outliner, Blender File); a skin and no mesh either way.
   - **The exporter's labels** from Blender 5.3's `io_scene_gltf2/__init__.py`: `exportGlb.py`'s
     settings are the defaults but Selected Objects, Apply Modifiers and Export Deformation Bones
     Only, so the guide names those three, Animation off for the character and on for the clips.
   - Weights: automatic weights weigh `root` and the twelve `*_leaf` bones, so their groups are
     removed (the bones stay: the clips key `root`), then Limit Total 4, Normalize All, no
     ungrouped vertex. A shape key's clip goes in the character's own GLB (morph targets need the
     mesh), as the tentacle's (`expose_actions`).
   - The rig JSON is a copy of `ualMannequin.rig.json` (the Ækasha mannequin's roles and sockets
     are the same); the check is the animation editor (the model's card, the library's clips
     listed by the 80 % fit, Run the graph), then a copy of `mannequinRunner.character.json`.
   - **Not yet linked:** guide 2 (A skeleton of your own names the retarget in words); section 3
     links it.
   - **Checks:** `yarn hub:build` (no warning), Prettier on the page, the dev Hub's page and the
     Techniques page in Chrome (`.cache/look/p389p2s2.mjs`): no console error.
3. **Guide 2, importing clips** (the notes from p381 for guide 2). A clip library's import JSON
   (`optimize.animation`: `keep`, `stripConstantTracks` and what it does to another body's
   proportions, `resample`, `cubicToLinear`; the sizes and meshopt's steps; `downloadMB`), `yarn
   assets`' line and the manifest (`__animation`: where to read a clip's root motion; the root's
   speed isn't the feet's in the sideways and backward clips), matching by bone name, the rig JSON's
   roles (the animation editor's Skeleton tab); retargeting a library onto another rig offline
   (`retarget.py`'s `RetargetMap`: the bone map, the rest correction, world-space rotations, the
   shares, two translations; `buildMpfbHuman.py`'s `retarget_map()` the worked example; what it
   leaves and what foot IK fixes at runtime, with the MPFB figures). Checks: as section 2. Stop.
   As built:
   - `techniques/animation-importing-clips/` ("Import clips and retarget a library", menu
     "Importing clips", order 20): The import JSON, What the encode does, The animation manifest,
     Which model plays which clips, The rig JSON, Retargeting a library onto your skeleton (The
     map, The script, After the bake, What it leaves), a dev-only In this repo, Read next. Guide
     1's A skeleton of your own and Read next link it.
   - **The figures from the lock file** (`assets.lock.json`, `ualHumanoid`'s entry): 73 clips,
     channels 14,235 → 3,734 (10,501 constant), the output 1,230,200 B (298,885 gzipped, 292 KiB),
     its glTF JSON 71 % of the file; the source GLB 4.39 MB (the exporter's optimizer, from 11.3 MB
     at every frame); `Walk_Fwd_Loop`'s manifest entry quoted as it is. `mpfbHumanClips` 1.37 MB
     against its 1.4 budget.
   - **The script tested** in a background Blender 5.3 (scratch, not committed): the guide's
     script, its map `buildMpfbHuman.py`'s `retarget_map()` copied in, run with the MPFB human
     imported from its GLB as the reader's armature, three clips: its `Walk_Fwd_Loop` within 0.004
     mm of the shipped `mpfbHumanClips.glb` (feet, hands, head, every 5th frame), the export 3
     clips on the 164 joints, no mesh. The guide's own map is an excerpt (`# … every bone`), the
     rest of the script as tested; the library is imported with `guess_original_bind_pose=False`,
     as the build does.
   - The twist roles: what they're for is the animation LOD preset's drop (the code), not masks,
     so the guide says that. `downloadMB`: `yarn assets` exits 1 and a production build fails, the
     dev server only warns (the asset page's Budgets).
   - The MPFB feet figures dated 2026-12-07 (p381's Phase 3 step 2 report); the root against the
     feet from p381's library survey (10 % forward, 35-60 % backward and sideways).
   - **Checks:** `yarn hub:build` (no warning), Prettier, the page in Chrome on the dev Hub
     (`.cache/look/p389p2s3.mjs`): no console error.
4. **Guide 3, building a locomotion graph** (G2). A character on a graph (the Facts from the
   character); a small graph from nothing: `idle` and `move` on a speed, a 2D blend space with a
   speed match, a Phrase's start and stop (distance matched), a sync group on the feet's markers
   (`findSyncMarkers.ts`, the editor's Find the plants), its clip set, the rows in a Transition
   table, each JSON block compiled by a scratch check; built in the animation editor too (its graph
   form, the Graph data tab, the sandbox); then the toolkit's graph as it grows (the turns in place,
   the pivots, the air and landings, the crouch, the ground, the layers), linking the reference;
   copying it (`humanoidLocomotionGraph.test.ts` with it). Checks: the scratch compile of every
   block, `yarn hub:build`. Stop.
   As built:
   - `techniques/animation-locomotion-graph/` ("Build a locomotion graph", menu "Locomotion graph",
     order 30): What a graph reads, seven numbered steps on one graph `myLocomotion` (1 the files:
     the editor's Minimal starter, its clip set, the rigging guide's character naming them; 2 a 1D
     blend space of the walk, jog and sprint at their manifest root speeds 1.012 / 5.357 / 8.25, a
     speed match, the sync group `feet`, rows on `targetSpeed`; 3 the Phrase: walk and jog starts
     by `targetSpeed` under 2.5, stops by `after` foot, distance matched; 4 the idle's `HOLD`, two
     90° turns `CLIP` on `yawDrift` past 60° and `abs(yawRate) < 0.5`; 5 `height: GROUND`,
     `STRIDE_WARP`, `FOOT_LOCK` and `FOOT_IK` on `isGrounded`, contacts; 6 `*` → jump on `takeOff`
     at `startPhase` 0.075, air, landings on `land`, falls on `groundGap > 0.8`; 7 the loop as a 2D
     blend space of nine points with an `ORIENTATION_WARP`, the forward starts and stops gated by
     the angle and `velocityForward`, a row back to idle), then In the animation editor, The
     toolkit's graph grown from this (a table), Copying the toolkit's graph, Read next. The slots
     are the toolkit's names (a tip: its `humanoidLocomotion` set fills them). No `::: scene`, no
     image; no link to guide 4 yet (section 5 adds it). Guide 2's Read next links it.
   - **The scratch check, not committed:** each step's graph and clip set (built from one final
     graph by a script in the session's scratchpad) written into `src/app/animations/` with a
     character asset on `aekashaMannequin` naming them, run through `yarn gatherAppData`: all seven
     clean; a misspelt Fact and a missing slot refused with the messages the guide quotes; the
     final and step 7 graphs on the toolkit's `humanoidLocomotion` set clean too. Then removed and
     gathered again (the tree as committed).
   - **Run in the editor's sandbox** (`.cache/look/p389p2s4.mjs`, `p389p2s4-strafe.mjs`, the dev
     server on 8096 with `VITE_APP_ENV=development`): W → `start:walkStartFwd` → loop, let go →
     `stop:walkStopL` (or R) → idle; Q and E → `turnLeft` / `turnRight` after the key's release
     (the `yawRate` gate) → idle; J → `jump` → idle; W then J → `jump` → `move · loop`; at the
     Body's Speed 3 m/s, `jogStartFwd` and `jogStopL` / `R`. The Body's Speed is the walk (1.4 by
     default) and Shift × the character's run (1.5), so at the default both play the walk start:
     the guide says so. Step 7 with Turns to its move off: A and S straight into the loop and back
     by the row, W still with its start and stop. No console error or warning.
   - **The feature page:** the Facts table gained `velocityForward`, `velocityLeft`,
     `intentForward` and `intentLeft` (the character fills them, `CharacterFacts.ts`; the table
     lacked them). Its other Prettier drift is left for Phase 3's pass (Prettier's rewrite breaks a
     code span across lines in What it plays).
   - **Checks:** `yarn hub:build` (no warning), Prettier on the page, the page and the Techniques
     page in Chrome on the dev Hub (`.cache/look/p389p2s4-hub.mjs`): no console error.
5. **Guide 4, upper body over locomotion.** What the Animation page and the Armed character example
   leave out: a stance of your own from start to end on the `RIFLE` slots: the eight clips made
   (each starting or ending on the idle's first frame, the aim's three poses), the rig's sockets
   (`weaponR`, a holster, the item's grip at its origin), the `grip` and `shot` notifies placed in
   the editor, the aim's points by measure (the barrel's pitch at each pose from the socket in the
   engine, as the pistol's were: `getBoneWorldMatrix`), the idle's yaw against the visual's forward
   and section 1's Var, the clip set and `setAnimationClipSet`, a mask of your own (the editor's
   weights), checked on the showcase's block or the editor's sandbox. Checks: as section 2. Stop.
   As built:
   - `techniques/animation-upper-body/` ("Add a weapon stance to the upper body", menu "Upper
     body", order 40): How the upper body plays (the two layers, the mask, `MESH`, the aim's two
     halves; the eight slots in a table, each one's join and notify), seven numbered steps (1 the
     rifle model, its origin at the grip, Blender's −Y the barrel; 2 the clips keyed against the
     rifle in `hand_r`, `Rifle_Idle` first and aimed ahead, its first frame pasted (Pose → Copy /
     Paste Pose) as every join, the draw against two copies of the rifle, the grip frame, the aim's
     three still poses; 3 the clip set (`grip`, `shot`, `magIn`), the notifies placed in the
     editor; 4 the sockets `rifleR` (not the pistol's `weaponR`: its clips were made against it)
     and `rifleBack` on `SPINE_3`, fitted in the editor with Item at a socket, the handover checked
     at the grip frame by switching the socket; 5 the code: the set under `'rifle'`, the Fact, the
     rifle moved at `grip` by its own clips' names, the rest as the Armed character example; 6 the
     sandbox; 7 the measure: a `LATE_MAIN` system reading `getAimAngles` from the right hand to a
     point 1 km down the rifle's +z, the pitch's points read pose by pose and moved out by the
     middle's overshoot, the yaw's offset read at `aimYaw` 0, both into a copy of the graph), A
     mask of your own (painting it, what the spine's weights do, `upperBody` shared with the aim, a
     layer of its own as `upperOneHand`), When it looks wrong, a dev-only In this repo, Read next.
     Guide 3's Read next links it. No `::: scene`, no image.
   - **The measure run in the engine** (`.cache/look/p389p2s5.mjs`, `p389p2s5-rifle.mjs`,
     `p389p2s5.page.js`; Chrome headless on WebGPU on the Mac, the dev server on 8096, 2026-12-25):
     the guide's snippet as a page script in `exampleArmedCharacter` with its aim system removed
     and the Facts held, the barrel read at the flash's socket (`weaponR`, the pistol's frame).
     The pistol: at `aimYaw` 0 the barrel 0.0° to 0.1° (its 6.6° less the Var's 0.115); its pitch
     within 0.5° of `aimPitch` from −60° to 60°, 0.9° at ±80°, and the poses' own at the points
     (−81.0° at −82.8°, 83.4° at 88.8°: the ends were moved out for the middle); the yaw within
     0.1° from −60° to 30°, 45.3° at 60° (the drift −51°, from the turn to the target in a `HOLD`
     idle, puts 60° past `maxAngle`); near vertical the yaw reads nothing. **A stand-in rifle
     set** (the pistol's clips in the eight `RIFLE` slots, a `ClipSetDef` in code through
     `setAnimationClipSet(hero, 'rifle', …)`, `stance` `RIFLE`): the draw, then `rifleIdle`; the
     barrel's yaw at `aimYaw` 0 reads 6.6° (the rifle's Var is 0: the offset to write), its pitch
     at the nominal points −81.0° / 4.7° / 83.4° (up to 9° off, 5.4° at the neutral's band). No
     console error or failed request.
   - Both code blocks type-checked in a scratch file under `src/app/` (removed). The pistol's
     shot kick (15° by frame 3, back by 13), the draw's and holster's grip frames and lengths, the
     handover's 1.3 mm and the 6.8 % / 2 % from p386's As built.
   - **Checks:** `yarn hub:build` (no warning), Prettier, the page and the Techniques page in
     Chrome on the dev Hub (`.cache/look/p389p2s5-hub.mjs`): no console error, no sideways scroll
     at 390 px (the pitch table made rows: twelve columns were cut off).
6. **Guide 5, debugging animation.** The tools by question (the Animation tab, the instance's and
   the Character state window's Animation section, the freeze and step, Force and Hold, the
   skeleton overlay, the Transition table, the editor from a running scene, the profiler's row);
   the common failures, each its cause and fix: feet sliding (a speed match, the root's speed
   against the feet's, `FOOT_LOCK`, a stride warp), popping (a loop that doesn't close, a missing
   slot playing the idle, a crossfade between unsynced clips, inertialization), the mesh outside the
   capsule (the drift, the visual's mount, `GROUND` height), a frozen or T-posed instance, a clip
   that plays in Blender and not in the engine (bone names, nlerp), each pointing at the showcase row
   that shows it right. Checks: `yarn hub:build`; then the whole phase: `yarn test`, lint, `tsc`.
   Stop, and say whether Phase 3 starts in a new session.
   As built:
   - `techniques/animation-debugging/` ("Debug animation", menu "Debugging animation", order 50):
     The tools, by question (a table of seven questions, then a subsection each: the Animation tab
     and the instance's window, the Character state window beside it; the Transition table, the
     Facts, Force and Hold; `F7`, the section's pause, slow and step (they stay on the instance:
     the row's "held", Reset the controls), the window's freeze, the editor from a running scene;
     the skeleton overlay and Attached; the last 8 notifies, the actions, the Events tab; the Drift
     row and the state window's Gizmos; the profiler's Animation row and the LOD row), When it
     looks wrong (the feet slide, it pops, the mesh leaves the capsule, frozen or in its rest pose
     (a table quoting the engine's warnings: `playClip: no clip … (is the import loaded?)`,
     `setAnimationGraphAsync: entity …`, the clip's missing bones), a clip that plays in Blender
     and not in the engine, and the rest: notifies, refused actions, a held item a frame behind,
     the upper body's guide), each failure ending on the showcase rows that show it right, then
     The showcase's rows (a table: key, row id for `?animationShowcaseView=`, what it shows), a
     dev-only In this repo (the scene runner's configurations, the test bridge), Read next. Guide
     4's Read next links it. No `::: scene`, no image.
   - **Checked on the live showcase** (`.cache/look/p389p2s6.mjs`, `p389p2s6-state.mjs`, the dev
     server on 8096, Chrome on WebGPU, 2026-12-26): the keys' rows (`SHOWCASE_ROWS`' order, the
     input map's `view0`-`view13`), the Animation tab's first row a character whose click opens
     its edit window with Open character state window, and that window's Animation section with
     every label the guide names (Status, Paused, Speed, Step one frame, Reset the controls,
     Skeleton, LOD, Transition table…, the layer's AnimState, time and phase, Clips, Sync, Last
     row, Force, Hold, Facts, Vars, Attached, Last notifies, Open in animation editor). The notify
     line's format (`name (clip) N s ago`) and the profiler row's milliseconds (the animation's time
     a frame, averaged) from the code; the warnings' texts from `AnimationPlayer.ts`,
     `AnimGraphApi.ts` and `AnimationEvaluate.ts`; the root against the feet (35-60 %) from guide 2.
   - **Checks:** `yarn hub:build` (no warning), Prettier, the page in Chrome on the dev Hub: no
     console error, no sideways scroll at 390 px. **The phase:** `yarn test` (797 files, 7992
     tests), `tsc` and `tsc -p hub` clean, `yarn lint` 0 errors (the 4 warnings are the generated
     code's decal material ids, as before).

### Phase 3: The feature page's pass and the readme — done

The Animation page as the reference the five guides lean on, linking each where it extends a
section, and `readme.md`'s animation in its features, highlights and guides. The Techniques
page's intro already names the Animation group (Phase 2 section 2): nothing to do there.

**Sections** (each its checks, then a stop for review):

1. **The links and the showcase's rows on the feature page.** The links Phase 2 left: Models and
   clips and In place to guide 1 (rigging), A graph in JSON and Clip sets to guide 2 (importing:
   the gather's check, the clips' import) and guide 3 (locomotion graph), The animation graph's
   opening to guide 3, What it plays to guide 3's grown-from table, The upper body and A rifle of
   your own to guide 4, Debugging to guide 5; Read more listing the five guides (the Animation
   group). Animation LOD's crowd row (key `c`, `?animationShowcaseView=crowd`: sixty copies, each
   tinted by its rate); Making it yours' showcase line naming the front stage's rows (the block
   `u`, the landings `l`, the crowd `c`) and guide 5's table of every row. The Armed character
   example's last paragraph ("For a rifle, …") to guide 4. The Prettier drift (What it plays' two
   code spans broken over lines: rewrapped by hand, then Prettier). Checks: `yarn hub:build` (no
   warning), Prettier, the page in Chrome on the dev Hub (no console error). Stop.
   As built:
   - **The feature page's links:** Models and clips a paragraph naming guides 1 and 2; In place
     guide 1's Root motion; The animation graph's opening guide 3 (the sections the reference, the
     guide the order); A graph in JSON guide 3's step 1; Clip sets a bullet (the libraries: guide 2;
     markers and contacts: guide 3's steps 2 and 5); What it plays a paragraph to guide 3's
     grown-from table; The upper body's opening and A rifle of your own's end guide 4 (its step 7
     too); Debugging an opening paragraph to guide 5; Read more the five guides in order (and
     `hub:techniques#animation`) and Characters. Animation LOD a paragraph on the crowd row (its
     tints from `animationLodTints.ts`, the purple off-screen one included; the MPFB humans' mesh
     level); Making it yours' showcase bullet the front stage's three rows and guide 5's table.
   - The Armed character example's last paragraph split: the carries to The upper body, the rifle
     to guide 4.
   - **The Prettier drift:** What it plays' two code spans rewrapped; Prettier then only added a
     blank line before four nested lists (Matching the body, The visual against the body, Bones).
   - **Found on the way, fixed:** the Hub's slugs turn an apostrophe into a hyphen
     (`#2-move-at-the-body-s-speed`), and the build doesn't check a page's own `#…` links: guide
     3's step list and guide 5's question table each had one dead (checked every in-page link of
     the six pages against the built ids by a scratch script). Guide 1's manifest link now goes to
     guide 2's The animation manifest (it was written before guide 2). Guide 2's code span broken
     over a line rewrapped. Guide 2's Python block rendered plain with a warning (no `python` in
     the Hub's languages; Phase 2's "no warning" missed it): `python` added to `code.ts`'
     `LANGUAGES` (shiki's `py` alias with it) and `.py` to `snippets.ts`' extensions, the
     authoring page's and the code blocks page's language lists.
   - **Checks:** `yarn hub:build` (no page warning; the 21 API warnings are in files this branch
     doesn't touch: `BrowserBehavior.ts`, the terrain toolkit, the collider types), Prettier,
     `yarn test` (797 files), the page on the dev Hub in Chrome (`.cache/look/p389p3s1-hub.mjs`):
     each of the 13 new link targets has its heading, the Python block highlighted, no console
     error.
2. **The page against the entry.** Every public export of `aekasha/animation` (the entry file)
   named on the page or in Key APIs, an `api:` link each; the data assets (`*.animGraph.json`,
   `*.clipSet.json`, `*.rig.json`, a character asset's `animation`) each with the section that
   shows its keys; the intro's paragraphs naming the guides (one line); stale texts found on the
   way (a figure, a name the code renamed). Checks: as section 1. Stop.
   As built:
   - **The entry against the page** (a scratch script over `features/animation/index.ts`' export
     lists and the page's `api:` links): 102 names, 29 without a link, all types the sections
     describe in prose. Key APIs takes them: the clip player's `AnimationLoop`, `CrossFadeOptions`,
     `StopClipOptions`, `AnimationClipEvent`, `ClipNotify`; the graph's bullet split in three: on
     an instance (`setAnimationMount` and `AnimationMount` there, which the page's text linked but
     Key APIs didn't), the definition (`CheckedAnimLayers`, `AnimFactDef`, `AnimVarDef`,
     `BoneMaskDef`, `BoneMaskEntry`, `AnimMotionDef`, `AnimClipMotionDef`, `AnimBlend1DPoint`,
     `AnimBlend2DPoint`, `AnimPhraseStartDef`, `AnimPhraseStopDef`, `AnimTransitionKind`,
     `AnimSyncGroupDef`, `AnimDistanceMatchKind`, `AnimModifierType`), clip sets and rigs
     (`ClipSlotDef`, `ClipDef`, `ClipVariantDef`, `ClipMarker`, `SetAnimationClipSetOptions`,
     `BoneRole`, `BoneRoleMap`); the bones' `BoneSocketData`. Every export linked now.
   - **The data assets:** the graph, the clip set and the character asset each had a section with
     an example; the rig JSON's keys were in two places (roles under Layers and Bone masks,
     sockets under Bones). A bullet under the roles names its three keys (`importedAsset`, `roles`,
     `sockets`), the editor's New rig… (Making animation data, where Find its roles is) and guide
     2's The rig JSON.
   - The intro: a paragraph before the scene panel, the page the reference and the Animation
     guides the workflow. The code blocks page's line from section 1 rewrapped (Prettier had
     also aligned its three tables in section 1's commit).
   - **Stale texts:** none found. The "not yet"s still hold (a cast per foot, the weapon's left
     hand, a mesh level's JSON route, the worker); the clip libraries' sizes match the lock file
     (1.23 + 0.61 MB, 1.37 + 0.69 MB). The page's other lines over 100 columns predate the
     branch: left.
   - **Checks:** `yarn hub:build` (no page warning or error; the same 21 API warnings), Prettier,
     every in-page link of the page and its intro against the built ids.
3. **`readme.md`.** The Animation feature's line (the guides; anything the branch added: the
   aim's offset Var is the toolkit graph's detail, not the readme's), an animation highlight
   beside the terrain one (`### Animation, from Blender to a crowd`: the showcase's Hub image,
   what its rows show, the M2's figures from the page, the five guides), the Documentation's
   Guides line naming the animation guides, Why Ækasha's data-driven list (graphs, clip sets,
   rigs). Checks: Prettier on the readme, the links' files exist. Stop, and say whether Phase 4
   starts in a new session.
   As built:
   - Why Ækasha's data-driven line names characters, rigs, clip sets and animation graphs.
   - The Features' Animation line ends on the Hub's page and the five guides (by what each does).
   - **`### Animation, from Blender to a crowd`** after the terrain highlight: the showcase's Hub
     image, its rows (the MPFB human on the library's retargeted copy), the M2's 28.5 µs a
     mannequin on the full graph and the crowd's 2.7 → 0.8 ms (the feature page's Performance),
     the five guides linked by their sources.
   - The other scenes' paragraph names the animation showcase; the Documentation's Guides line
     the animation guides (the first and the last linked).
   - **Found on the way:** the Project structure's feature folders lacked `animation` (the tree's
     comment reflowed).
   - **Checks:** Prettier, every relative link's file exists (a scratch script).

### Phase 4: Versions, the changelog and the epic closed — done

The branch's bumps and its `CHANGELOG.md` entry, then the epic closed as `docs/plans/CLAUDE.md`
says (and as p840's closing commit did, 6c0b16dd): its plans' open follow-ups into the open plan
they belong to or `p990_follow-ups-from-done-plans.md`, the open plans citing them made
self-contained, then the done plans removed (p379, p381-p389 and the epic p380; `_DONE_p050`
stays).

**The bumps** (the diff against main at 272ff329):

- **Engine 6.52.1, a patch:** `src/_engine/` changed only in `features/animation/CLAUDE.md` (the
  AIM_YAW's Var, The check's front stage); the Hub's Animation page's pass goes with it.
- **Toolkit 3.13.1, a patch:** `humanoidLocomotion`'s `aimYawOffset` (Phase 2 section 1), a fix: the
  rifle's aim and hit turns took the pistol's 6.6°.
- **App 1.55.0, a minor:** the showcase's front stage (the upper body block, the landings, the
  crowd), the overview and its Hub image, the shadow box, the shared LOD tints.
- **Project:** the scene runner's variant settings and per-configuration snapshot tolerance, the
  five Techniques guides and their group, `python` in the Hub's code languages, the readme.

**Sections** (each its checks, then a stop for review):

1. **The bumps and the changelog.** `package.json`'s three versions (the project's with the
   engine's; the codenames kept), the branch's `CHANGELOG.md` entry (a section per part, Project
   too), `devTools/verify/baselines/` recorded for the branch if `yarn verify:baselines` finds the
   showcase's chunk grown. Checks: `yarn checkVersions --against main`, `yarn verify:baselines`.
   Stop.
   As built:
   - `package.json`: 6.52.1 (the project's and the engine's), 3.13.1, 1.55.0; the codenames kept.
   - `CHANGELOG.md`'s entry (2026-12-26, "p389 Phases 1-4"): Engine (Changed: the Animation page's
     pass, animation's `CLAUDE.md`), Toolkit (Fixed: the aim's Var), App (Added: the front stage's
     three rows, the script's second runner; Changed: the overview and its image, the shadow box,
     the labels' fades and texts, the shared tints), Project (Added: the five guides, the scene
     runner's variant settings and per-configuration tolerance, `python` in the Hub; Changed: the
     graph test, the readme, `devTools/verify/CLAUDE.md`). Its intro says the epic is done: true
     once section 4 removes the plans.
   - **`yarn verify:baselines`:** two changes, both by the branch's design, recorded (`--update
     --no-build`): `animationShowcase.js` 13.0 → 16.0 kB gzip (the three rows), and
     `AnimationLodApi.js` 0.8 → 1.0 kB with no engine change: on main only `animationBench`, a
     debug scene out of production builds, called `setAnimationLod` and named
     `ANIMATION_LOD_PRESET`, so the build shook them out; the crowd keeps them. The main app group
     52.8 → 53.5 kB (the showcase's scene JSON, in the first download: p990's Smallest build). The
     embeds unchanged (a few gzip bytes each, the version strings); the API and docs baselines
     unchanged, no debug code in any build.
   - `yarn checkVersions --against main` passes.
2. **The follow-ups into p990.** Every plan of the epic read for what it left open (non-goals,
   open questions still open, Follow-ups (not here), items left out in an As built), each checked
   against the code and against p990's items (p386's and p388's are there already), then moved
   into the open plan that owns it or a p990 section (Animation, Characters, Editor views, …);
   p389's own (the worker targets' frame clock at the probe, no public reader of an instance's LOD
   state, the Hub's check of a page's own `#…` links). Checks: each item's file paths and names
   exist. Stop.
   As built:
   - **Already moved by their plans:** p386's (its Phase 7 section 2: p990's Characters and
     Assets items, the p400 prompt's hand IK, the issues) and p388's (p990's Animation section:
     the mesh LOD's JSON route, the worker evaluation, interpolation, device levels, the compute
     pre-skin; the `CROWD` tier's vertex animation textures p420's). p381's guide notes were this
     plan's (Phase 2's guides 1 and 2).
   - **Into `p990_follow-ups-from-done-plans.md`**, each checked open in the code first:
     - Assets: a clip GLB mostly glTF JSON (p381: per-channel key times; `shareSamplerAccessors`
       shares byte-equal accessors only), a long root translation's 12-bit steps (p381), imports
       on demand (p385 Phase 5).
     - Debugger: the worker targets' frozen frame a few frames late (this plan's Phase 1 section
       5: the test bridge's fix, every scene's).
     - Editor views: the animation editor's next steps (p383's and p387's: side by side, an onion
       skin, a socket gizmo, the Clip set tab while a graph runs).
     - UI kit: the timeline's edits left out (p383 Phase 2).
     - **A new section, Engine events** (after ECS): p379's open questions 1, 2 and 4 (entities
       across worlds, the wrappers' future, a deferred `FRAME` emit) and its non-goal (the other
       listeners on channels).
     - Animation: bounds that follow the pose (p382 open question 2), allocation-free Facts (p384
       open question 4), a public read of an instance's LOD state (this plan's Phase 1 section
       4), the distance match counting a platform's carry and `ORIENTATION_WARP`'s unease at an
       inertialized switch (p385).
     - Ækasha Hub: the build doesn't check a page's own `#…` links (p387 Phase 5, this plan's
       Phase 3).
   - **Into the prompts** (`docs/templates/todo-plan-prompts.txt`): p400's (IK and ragdoll) takes
     p385's limb clamp and visual-only ragdoll and the epic's death clips; p600's (audio) takes
     what p379 built for it (the channels, `animation.notify`'s weight and bone, the events
     example's `// SOUND SYSTEM:` stand-in) and its open question 3 (a channel's `position`
     public).
   - **Into p421:** open question 8, traversal (swimming, climbing, ladders, vaults, ledges: the
     epic's "Later" clips left to the kinematic controller; none of the library's are kept).
   - **Not moved, decided or done:** p379's questions 5 and 6 (E12, E13), p381's 1-3, p382's 1
     and 3, p383's 1-4 and its editor notes' file and `debugger` configuration (p387 Phases 1-2),
     p384's 1-3, p385's 1-7, p387's 1-4 and its delete route (p990's "Dev files: saving without
     a reload, and delete / rename" has it) and the dev files' JSON formatting (p990's Creating
     assets has it); p385's `KipUp`, `Sprint_Enter` / `_Exit` and the hits left for a game or
     p386 (built), the crouch's stand-up under 1 m/s (built, `animation/CLAUDE.md`).
   - `src/_engine/features/animation/CLAUDE.md` still names "p382's open question 2" and a
     removed plan's As built: section 3 points them at p990.
3. **The open plans, prompts and issues self-contained.** Each one citing a plan of the epic by
   file name or for a decision it relies on (p420's Related and Animation per tier, p421, p425's
   channel, p428's figures, the p400 IK prompt's "read the epic, p382, p384 and p385 first", the
   issues), pointed at the nested `CLAUDE.md` or Hub page that holds it or the decision stated; a
   bare tag stays as provenance. The `CLAUDE.md` files, code and Hub pages naming a plan's file.
   Checks: no file outside git history names a removed plan's file. Stop.
   As built:
   - **By file name** (five places): p420's Related (the epic and p388 → `animation/CLAUDE.md`'s
     Animation LOD and the two Measured; p388's hand-off is p420's own Animation per tier), p421's
     Related (the epic's D7 → `character/CLAUDE.md`'s Motion facts), p425's channel section (p379's
     file → `kernel/events/CLAUDE.md`, which states the `STEP` domain's shape p425 relies on, as
     p425 does itself), the p400 prompt (its "read the epic, p382, p384 and p385 first" →
     `animation/CLAUDE.md` and the Hub's Animation page, the epic named done with its plans in git
     history; "the rig profile's roles" → each rig's `*.rig.json`), and `animation/CLAUDE.md`'s
     The check (p385's Phase 4 As built "in git history").
   - **By content** (a pointer to a plan's text, not a tag): `animation/CLAUDE.md`'s Bounds (p382's
     open question 2 → p990's Animation) and the clip player's Measured ("The runs: p382's Phase 5,
     in git history"); `kernel/events/CLAUDE.md`'s three (p379's open questions 1, 2 and 4 → p990's
     Engine events); the root `CLAUDE.md`'s animation bench line (the verdicts in
     `animation/CLAUDE.md`, the runs' phases in git history). p420's C6 states the epic's D3, D7 and
     D8 and now names where they're built.
   - **Left as provenance:** every other `p379`-`p389` and `p380 D…` tag in the code, the notes, the
     Hub and the issues (each states what it tags: a Found line, a decision's content, a test
     model). No Hub page names a plan of the epic; no plan's `Blocks` or `Blocked by` does but the
     epic's own.
   - **Check:** `git grep` for the eleven files' names outside them and `CHANGELOG.md`: none.
4. **The plans removed.** This plan's Status `implemented (Phases 1-4)` and the epic's, then the
   eleven files removed (`git rm`), p990's opening paragraph naming the removal, the changelog's
   Project line; `yarn hub:build` (the roadmaps lose the epic: no warning), `yarn test`, lint,
   `tsc`, `yarn checkVersions --against main`. Stop: time for the PR (`p389_animation-showcase-and-handbook`
   into `main`, closing the epic).
   As built:
   - **Two commits** (the user's choice, 2026-12-26), so the history keeps each plan's last text:
     first this text (this plan `implemented (Phases 1-4)`, Phase 4 done; the epic `implemented`,
     closed 2026-12-26) with section 3; then the removal of p379, p380 and p381-p389 (`git rm`),
     p990's opening paragraph naming it, the changelog's Project line, and the checks, in that
     commit's message and the PR.
   - **The PR:** `p389_animation-showcase-and-handbook` into `main` (the epic's Branches and PRs:
     "closes the epic"), opened when asked; after the merge, `yarn tagRelease` (engine-v6.52.1,
     toolkit-v3.13.1, app-v1.55.0).
