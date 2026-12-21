Status: in progress | refined and approved 2026-12-21, Phase 1 started
Category: Animation, Performance
Epic: p380_animation-epic.md
Related: _DONE_p385_humanoid-locomotion-set.md and _DONE_p386_upper-body-overlays.md (the graph to measure: `humanoidLocomotion`; p386 Phase 5 section 4's masked layer figures), _DONE_p382_skinned-import-and-pose-evaluator.md (E7 amended: the bones outside the scene graph, in the root's space; Phase 0's bench), p420_npc-simulation-tiers.md (animation per tier; vertex animation textures for `CROWD`), p389_animation-showcase-and-handbook.md (the handbook's performance figures), `src/_engine/features/animation/CLAUDE.md` (The frame, No allocation a frame, the two Measured), `src/_engine/features/lod/CLAUDE.md` (the screen size measure; LOD chains refuse skinned geometry; skinned meshes don't cross-fade), `src/_engine/features/instancing/CLAUDE.md` (`instanceStress`' `--build` pattern), `devTools/bench/animationBench.ts`, the `perf-auditor` agent

# Animation LOD and Performance

How much an animated character costs and how many fit, measured at 10, 50, 100 and 200
characters. Then the costs are cut where the figures show it matters: sampling only the bones a
layer uses, update rates by significance, an off-screen rule, bone LOD, and, if the figures call
for them, skinned mesh levels and a direct skeleton write. A worker spike decides whether
evaluation should move off the main thread.

## Goal

- **The bench measures what a game runs:** the toolkit's `humanoidLocomotion` graph with its upper
  layers, on the three test characters (the Ækasha mannequin, 1.5k triangles; `ualMannequin`,
  13.7k; `mpfbHuman`, 20-30k on 164 bones). Each case runs with and without bodies, on both worker
  targets. The CPU time is split into the fact source, the graph, sampling, the layers' combine,
  the pose modifiers, the bone write and three's `skeleton.update`, with the GPU frame beside it.
  Counts are 10, 50, 100 and 200 (200 for the low-poly mannequin only).
- **Sampling only what's used:** a masked layer samples only the bones its mask weighs, and a
  track that never leaves the rig's rest pose isn't sampled (the MPFB rig's face).
- **Update rates by significance,** opt-in: full rate near the camera, half and quarter rate further
  away, and off screen the graph advances without a pose. Between evaluations the pose holds.
- **Bone LOD** at a distance: fingers, twist bones and the face stop being sampled and hold their
  last pose.
- **Only if Phase 1's figures call for them:** skinned mesh levels made in Blender, and a skeleton
  update that writes `boneMatrices` directly.
- **A worker spike:** whether evaluating a crowd in a worker pays for itself. It ends in a verdict,
  not a feature.
- **The hand-off to p420:** what the `REDUCED` tier gets from this plan, and the input a `CROWD`
  tier's vertex animation bake reads from the evaluator.
- **The target,** to be confirmed at Phase 1's stop: in a third-person view of 100 `ualMannequin`s
  on the toolkit graph (10 near, the rest spread out to 60 m), the animation takes at most 2 ms of
  the M2's main thread a frame. That's the evaluation plus the skeleton updates, about an eighth of
  a 60 Hz frame.

## Grounding (the code on `main` at 4c41d010, 2026-12-21)

### What the bench measures today

`devTools/bench/animationBench.ts` with its tables in `animationBenchTables.ts`, and the debug
scene `animationBench` (`src/app/scenes/animationBench/`, about 1,900 lines over 8 files):

- **Paths:** `static`, `mixer`, `eval`, `eval-direct` (p382 Phase 0's spike), `engine` (the clip
  player) and `graph` (p384 Phase 3: the workload as a small code graph, driven by Facts). Every path
  uses `ualMannequin`, playing 18 `ualHumanoid` clips.
- **Workloads:** `full` (two 2D blend spaces, a crossfade, a layer masked from `spine_01`), `blend`
  and `single`. Counts 1-400. The camera looks at a grid in front of it, and the sun casts no
  shadow.
- **How it measures:** each run is its own page, in the debug env on the scene runner's dev server
  (unminified and not tree-shaken; there's no `--build`), with the test bridge's fixed frame delta.
  The probe (`_dbg__animationBench.ts`) has systems at the stages' far ends:
  - `animMs` brackets the engine's animation system (the whole evaluation, bone matrices included;
    `matricesMs` is 0 on `engine` and `graph`).
  - `driveMs` is the driver (`setClipWeight` or `setAnimationFact`).
  - `cpuMs` runs from the first `MAIN` system to the first `LATE_MAIN` one. Three's
    `skeleton.update()` is inside it, in the render submit, but not measured apart.
  - Alongside: the stats panels' CPU and GPU figures, a Chrome trace for the collections, the
    sampling heap profiler for what the animation allocates, and a pose check against the mixer.
- **What it doesn't measure:** the toolkit graph, the other two models, the character fact source
  (bodies, controllers, physics on either worker target), where the time goes inside the
  evaluation, `skeleton.update` apart, GPU skinning apart (only the whole GPU frame), shadow passes,
  distance and off-screen characters, and a minified build.

### Where the frame's time goes (known so far, every figure from the PC)

- The clip player costs 7.0-9.8 µs a character, and the `full` graph 14.4 (100 characters,
  WebGPU, RDNA 3, the dev server; `animation/CLAUDE.md`'s two Measured).
- The toolkit graph, from a production bundle in Node, 40 characters, µs a character a frame (p386
  Phase 5 section 4; its script `.cache/runs/hitTimeBundle.ts` is gone with the PC's `.cache`):

  | | idle | + breath | + hit | + both | pistol aimed | + both | jog | + hit |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | UAL, 65 bones | 14.0 | 21.0 | 25.0 | 32.7 | 33.2 | 51.9 | 19.3 | 30.7 |
  | MPFB, 164 bones | 26.5 | 47.6 | 57.7 | 78.8 | 74.6 | 127.6 | 37.0 | 68.5 |

  So 100 MPFB humans, aimed and hit, would take 12.8 ms before the skeletons and the render. Even
  100 idle UAL mannequins take 1.4 ms.
- **Never measured:** the modifiers' share (the toolkit graph runs `STRIDE_WARP`,
  `ORIENTATION_WARP`, `FOOT_LOCK`, `FOOT_IK` on the character's floor ray, and `AIM_YAW`), the fact
  source's, `skeleton.update`'s, and the GPU's skinning (a vertex shader skins each draw again, so
  every shadow pass skins the mesh once more).
- **Nothing has been measured on the M2.**

### What the old goals assume that has changed

- **`updateMatrixWorld` is out of the animation's path** (p382 E7, amended). The bones are outside
  the scene graph, with `matrixAutoUpdate` and `matrixWorldAutoUpdate` off. Their `matrixWorld`s are
  `Float32Array` views of the instance's `worldMatrices`, which `computeRigWorldMatrices` writes. The
  three cost p380's risk 6 named is now `skeleton.update()` alone: three's `Skinning.js` calls it
  through `OnObjectUpdate`, once a frame per skeleton drawn in any pass (a `Matrix4` multiply by the
  inverse bind and a `toArray` per bone). A skeleton that isn't drawn isn't updated.
- **The bones are in the root's space,** so an instance that isn't evaluated still follows its body
  (p382's amended E7 already said this would let p388 throttle). Holding a pose between evaluations
  costs nothing and doesn't lag behind the body.
- **Off-screen characters cost as much as on-screen ones.** A graph is skipped only while its root
  or an ancestor isn't `visible` (`AnimGraphRuntime.ts`' `isShown`), and it settles when shown
  again. Frustum culling hides the skinned meshes (three's own `frustumCulled` against the sphere the
  spawn sets, or the kernel's `TAG_FRUSTUM_CULLED` on the mesh entity), never the root, so a
  character behind the camera is fully evaluated. A clip player's instance is the same.
- **A masked layer samples its whole clip** (p386's lead): `accumulateClip` walks every bound track,
  and `resolvePose` and `blendLayerPose` walk every bone of the rig. The `torso` mask weighs 5 of
  the UAL rig's 65 bones, and 69 of the MPFB rig's 164, most of them the face. The retargeted
  clips have face tracks but no face animation, which has to be checked (Phase 2 counts them).
- **The LOD feature's measure is a pure function** (`utils/LodRules.ts`: `selectLodTarget` with
  hysteresis, the screen size `r × k / d`), which animation can use without `lod()`. LOD chains
  refuse skinned geometry, and skinned meshes don't cross-fade.
- **`renderObject` calls `object.onBeforeRender` for every draw in every pass,** shadow passes
  included (three r187, `Renderer.js`). It's a cheap way to stamp which skinned meshes were drawn.
- `AnimationStats` counts the instances posed, left idle and stepped, and times the frame's
  evaluation, while the profiler holds it.
- **Blender MCP didn't connect in the session that wrote this** (`CONNECTION_CLOSED`). Phase 4's
  skinned levels, if they're built, need it working (`yarn setupBlenderMcp`).

## Decisions

- **D1. `animationBench.ts` is extended; there's no `animationStress.ts`.** Its harness (a page per
  run, the probe, the stats panels, the trace, the heap sampling, the tables and verdicts, the
  reload retry) is what a stress tool needs, and a second tool would copy about 600 lines of it. The
  new cases are paths of the same scene, and `animationBenchTables.ts` takes the new tables (it's
  split again if it passes 800 lines). The scene id stays `animationBench`.
- **D2. Figures are the M2's** (MacBook Air M2, macOS, the system Google Chrome, WebGPU), unless a
  row names another machine. The user chose no other device: the fanless M2 is the low end. The
  PC's earlier figures are kept as history and never compared with the M2's in one table. The PC
  gets a column in Phase 7, if the user is on it then.
- **D3. The split comes from a sampling CPU profile, not from timers in shipping code.** CDP's
  `Profiler` runs over a window of its own (the bench's third), and its self time is grouped into
  the categories by function and module: the fact source (`CharacterFacts`), the graph (the runtime's
  rows, conditions, sync, Phrases and actions), sampling (`accumulateClip`, `resolvePose`, the
  binding's key lookup), the combine (`PoseLayers`, the rebase), modifiers (`PoseModifiers`,
  `FootModifiers`, `PoseMath`), the bone write (`RigMatrices`, pieces, morphs), sockets, and three's
  `skeleton.update`. A table in `animationBenchTables.ts` maps the files to categories, with a test.
  Nothing is added to the build, and the probe's bracket stays the total.
- **D4. The record is a minified build.** `--build` serves a `yarn build:test` `dist/` with the
  COOP and COEP headers, and runs it with `?isDebug=true`, since the probe is debug code. That's
  `instanceStress`' `--build --mode debug`. The dev server stays for iterating. Each figure gets
  three runs, and the tables give the median.
- **D5. Two new paths:**
  - `toolkit`: spawned imports on the toolkit graph with their library's clip sets (the stance
    sets too). A scripted mix of Facts, the same every run: a share standing, walking and jogging
    across the blend space, aiming the pistol, breathing hard, and a hit every so often. It has no
    bodies, so the graph's own cost is measured without physics noise.
  - `characters`: the same graph on real characters (`createCharacter` with the dynamic
    controller, a ground body, intents scripted on the step clock as the showcase's legs are), on
    either worker target (`--worker main,worker`). This measures the fact source, and the frame
    around it, as a game runs it.

  Both take `--models aekasha,ual,mpfb`, `--shadow` (the sun casts, so each shadow pass skins
  again) and `--spread` (`grid`, as now, or `crowd`: the characters spread out to 60 m around and
  behind the camera, which Phases 3-4 need). The old paths stay unchanged.
- **D6. One mechanism for masks and bone LOD: a bone list.**
  - A bound clip gets a variant filtered to a bone set (`bindClip`'s filter, cached per rig, clip
    and set, as bindings are now).
  - `resolvePose` and `blendLayerPose` take the same list. Bones outside it keep what their pose
    buffer holds, which the masks never read and bone LOD wants held.
  - A layer's list is its mask's bones weighted above 0, plus, in `MESH` space, their ancestors (the
    combine takes mesh rotations down the chain). It's made at the attach (`getBoneMaskWeights` is
    per rig and mask already).
  - The base layer's list is every bone, unless bone LOD (D11) drops some.
- **D7. Tracks that never leave the rest pose aren't sampled.** At the bind, a track whose every
  key equals the rig's rest value (within the pipeline's 1e-4) is dropped. The resolve fills a
  missing channel's share with the rest pose, so the pose is the same: in a blend, in an additive
  difference (rest less the reference either way), and in a mask. The binding counts what it drops
  (a debug row). Phase 2's first step counts them on the three rigs before building anything.
- **D8. Significance is the LOD's screen size,** plus whether the character is drawn:
  - The size is the projected diameter of the instance's bounding sphere (the skinned meshes' spawn
    spheres, in the root's world space) over the viewport height, `r × k / d`. Animation works it
    out from the main camera (`getMainCamera`) with `utils/LodRules.ts`' level selection and its
    hysteresis, so it needs no `lod()`.
  - **On screen** means the sphere is in the main camera's frustum this frame, or one of its
    skinned meshes was drawn in any pass last frame: an `onBeforeRender` stamp of the main loop's
    frame number on each skinned mesh. Shadows count that way, a frame late, which is fine for a
    shadow. A character turning into view is caught by the frustum test in the same frame, so no
    stale pose shows.
- **D9. Rates hold the pose; they don't interpolate.**
  - An instance at rate N is evaluated once every N frames, with the advance it missed added up.
    The instances are staggered by a phase of their own (kept on the instance; the list's
    swap-remove would change an index), so each frame does about 1/N of their work.
  - Between evaluations nothing is written, and the skin follows its root (see Grounding: the bones are in the
    root's space).
  - Interpolating would cost the resolve and the bone write, about half of what a skipped frame
    saves. Phase 3 looks at it moving (the bench's view mode, frame by frame). If a quarter rate
    shows, it uses a lower rate band rather than interpolation; interpolation is a follow-up only if
    that isn't enough.
  - Notifies and events still come once each, over the summed span, at most N-1 frames late. They
    are presentation (the `FRAME` domain), so nothing in the simulation moves.
- **D10. Off screen, the graph advances without a pose.** It still runs the Facts, timers, values,
  layer weights, phases, rows, actions, notifies and events: the cheap part, and what a sound or a
  game listens for. It skips sampling, the combine, the modifiers and the bone write. Its switches'
  history is cleared (as for a layer at weight 0), so the first frame back on screen samples fresh
  with no inertialization from a stale pose, a change nobody saw. A clip player's instance advances
  its playbacks only. An off-screen rate (default 1: the advance is cheap) can make it rarer. The
  hidden rule (`visible` false: skip, then settle) doesn't change.
- **D11. Bone LOD drops bones by level; the dropped bones hold their last pose.**
  - A level's `drop` is a list of `BoneMaskEntry`s (a role or a bone, with or without children,
    the masks' syntax), resolved on the instance's roles at the attach. The preset drops the
    fingers, the twist bones and the head's children (the face).
  - A dropped bone keeps its last local pose rather than the rest pose the old goal named: a hand
    on a pistol grip springing open shows, even far away.
  - Its world matrix still follows its parent, since the skinning reads every bone. The saving is
    the sampling, the resolve and the combine.
- **D12. Opt-in** (the user's choice).
  - With `AppConfig.animation.lod` unset, every instance runs at full rate as today, so no
    baseline changes.
  - An app opts in with the exported preset (`ANIMATION_LOD_PRESET`: its levels' screen sizes,
    rates and drops) or a def of its own, globally or per instance: `setAnimationLod(entityId,
    def | 'NONE' | null, world?)`, where null means the global one and `'NONE'` means always full
    (a player's character). A character asset can name one too (`animation.lod`).
  - All of it is additive: an engine minor (p380 D12).
- **D13. Gates on Phase 1's figures**, decided at its stop:
  - **Skinned mesh levels (Phase 4 section 3):** built if the GPU frame at 100 `ualMannequin`s or
    50 `mpfbHuman`s with a shadow-casting sun is over 8 ms on the M2, with skinning its main cost.
    Otherwise they're written up as a follow-up with the figures.
  - **The direct skeleton write (Phase 5):** built if `skeleton.update` is over 15 % of the
    animation's CPU time at 100 characters.
  - Each gate's verdict and figures are written into the plan.
- **D14. The worker spike is a phase of its own** (Phase 6, the user's choice), after the rates
  and LOD, so it measures what's left. The spike runs the evaluator's three-free core (binding,
  sampling, the resolve, the combine, the bone write; the graph's rows on Facts posted each frame)
  in a module worker on N instances, with the poses back through a `SharedArrayBuffer` a frame
  later. It measures the main thread's cost (posting Facts, reading back) against evaluating
  there. **Verdict:** a plan is worth writing if, at 200 UAL characters after the rates, the main
  thread saves at least 2 ms on the M2, with one frame of latency accepted. Spike code isn't
  shipped (a bench path, like `eval-direct`).
- **D15. No Hub example** (the user's choice). The bench's view mode (Phase 3 section 3: a camera
  dolly through the crowd, each character tinted by its rate and LOD level) is the visual check.
  The Hub's Animation page gets a Performance section. p389's showcase may add a crowd row.
- **D16. Per-frame rules:**
  - The gate allocates nothing: the significance and the stamps are typed arrays on the instance,
    and the phase counters are integers.
  - The install stays under its `yarn sbp` budget (2 KiB). The gate, the bone lists and the off-screen
    advance live in the lazy chunks (`AnimationEvaluate.js`, `AnimGraphRuntime.js`), and so does the
    LOD def's resolve. The schema's `lod` key is zod in the schemas entry.
- **D17. The hand-off to p420,** written into p420 in Phase 7:
  - The `REDUCED` tier sets a rate and bone LOD through `setAnimationLod`, and a simpler graph
    through `setAnimationGraphAsync`.
  - A `CROWD` tier's vertex animation bake reads, per frame of a clip, the evaluator's
    `worldMatrices` times each skin's inverse bind matrices: the input three's `skeleton.update`
    makes. That's `samplePose` plus `computeRigWorldMatrices` on a clip player's instance, run
    offline, in a dev tool or the editor.

## Phases

Each section ends with a stop for review. The checks are named in each section. For any change
to shipping animation code, the checks are `yarn test`, the bench's figures before and after,
`yarn sbp`, and `yarn verify:scenes --only animationShowcase`. The scene runner's local baselines
on the Mac were recorded on 2026-12-18. If they're older than `main`'s head, they're recorded
again on `main` (`--update`) before the branch's first run.

### Phase 1: The bench and its first figures

**Section 1: the `toolkit` path, models and the split.**

- The scene:
  - `animationBenchToolkit.ts` spawns `?animBenchModel=aekasha|ual|mpfb` on the toolkit graph with
    its library's clip sets, the stance sets put on as the showcase does.
  - `animationBenchToolkitScript.ts` writes the scripted Facts by character index on the frame
    clock: the share standing, walking, jogging, aiming, breathing and hit. The same every run.
  - The scene JSON lists the imports, graphs and clip sets.
  - `?animBenchShadow=true` makes the sun cast. `?animBenchSpread=crowd` places the characters
    (Section 3 uses it).
- The tool:
  - `--paths toolkit`, `--models`, `--shadow`, `--spread`.
  - `--profile`: a third window under CDP's `Profiler` (100 µs sampling), its self time grouped by
    D3's table, printed as a split per character.
  - `--build`, with D4's server.
  - The tables give each model's row at each count, with the split.
  - `animationBenchTables.test.ts` covers the argument parsing, the URL, the category map and the
    split's arithmetic.
- **Checks:** `yarn test`, and a smoke run (`--paths toolkit --models ual --counts 10 --runs 1
  --profile`) on the dev server and on `--build`, checking that the split adds up to within 10 % of
  the probe's bracket. Stop.

As built (section 1, 2026-12-21):

- **The scene:**
  - `animationBenchToolkit.ts` spawns the model and attaches `humanoidLocomotion` by id, with
    `clipSets: { locomotion: <the model's set> }`. It puts the pistol set on under `pistol` (the
    carries aren't used), writes the script's first Facts, and wraps each skeleton's `update`.
    With `shadow`, it makes the meshes and the sun cast (the sun's shadow camera fitted to the
    characters' reach, a 2048² map).
  - `animationBenchToolkitScript.ts` puts each character in a group by `index % 6`: idle, walk
    1.4 m/s, jog 4 m/s, pistol aimed standing, pistol aimed walking, and jog with `exertion` 1.
    - The movers' velocity turns round the blend space (0.25 rad/s, each from its own angle).
    - The aim sweeps ±0.8 rad of yaw and ±0.4 of pitch.
    - Everyone gets a hit every 3 s at their own offset, from a side and an area that change.
    - The steady Facts are written once (speed, gait, `isGrounded`, stance, exertion); a frame
      writes the velocity, the intent and the aim.
  - The crowd spread (`getCrowdPositions`, seeded): 10 in front of the camera at 3-8 m, the rest
    within 60 m around it, behind it too. The camera is a third-person view from (0, 2.2, 4)
    looking at (0, 1, -4).
  - The scene JSON lists `aekashaMannequin`, `mpfbHuman`, `humanoidLocomotion` and the four clip
    sets. Every path's load now loads them too (not measured: nothing spawns them).
  - The TOOLKIT path skips the spike's GLTF loads and the pose check.
  - The sun is made to cast at the scene's enter, beside the camera's placing (`enterTasks`): the
    load creates its lights after the scene code, so the first try, from the spawn, found no sun.
  - Old paths unchanged (the ground receives shadows only with `shadow`).
- **The probe:**
  - `skeletonMs` and `skeletonCalls` are the wrappers' sum and count a frame. They're kept in a
    `Float64Array` (ms, calls, the running call's start), so nothing is boxed a call.
  - The summary gives the model, the shadow and the spread.
  - A stats source "Skeleton updates (ms)" for the profiler.
- **The tool:**
  - `devTools/bench/animationBenchToolkit.ts` (pure, tested) holds the split and the toolkit
    tables. The tables file got the arguments, the cases and the URL (`toolkit` cases after the
    workloads', by count then model, workload-free).
  - `devTools/bench/benchBuild.ts` holds `startStaticServerAsync` (moved out of `instanceStress.ts`,
    which uses it now) and `buildBenchAppAsync`.
  - The engine's allocation sites are printed for `toolkit` too.
- **D3 as built: the split is the dev server's only** (`--profile` with `--build` is refused). A
  build's chunks would need source maps to name modules.
  - A sample counts for its node's own category, except a library's or the rest's frame called
    from the animation, which is the animation's (`animationLibraries`, "three.js from
    animation"), from the driver's, or from the skeleton wrapper's (`skeletons`). That's found by
    walking the call tree's parents.
  - The page's idle time is its own category.
  - Three's `skeleton.update` is in Vite's prebundled `.vite/deps/chunk-*.js`, which no file
    name gives away, hence the wrapper's timing in the scene.
- **D4 as built:**
  - `--build` runs `yarn copyDecoders`, the dev gather and `VITE_APP_ENV=test vite build --outDir
    .cache/bench/build` (15 s), unless `--reuse-build`. The dev data keeps the debug scenes,
    which `yarn build:test`'s production gather drops, so its `dist/` has no `animationBench`.
  - Like any `vite build`, it rewrites `dist-stats/`.
  - A build's allocation columns print "—": the heap profile's sites are chunks there, and a
    false 0 showed.
- **Smoke runs** (the M2, 10 `ualMannequin`s, one run):
  - Dev server: 38.8 µs a character, and the profile's animation 38.3 µs (within 10 %; before the
    call-tree attribution it was 36.5, and three's maths was in "Rest").
  - Build: 40.4 µs, the same within one run's noise.
  - The skeleton updates take 10.9-13.9 µs a character, one call a character a frame.
  - The split (dev): graph 16.3, sampling 8.3, combine 4.9, modifiers 3.8, bone write 4.1,
    three.js from animation 0.7, facts 0 (no bodies).
  - With `--shadow --spread crowd` (dev): `aekasha` 38.4 µs a character with skeletons at 11.1;
    `mpfb` 54.7 with skeletons at 25.9. **The GPU frame is about 21 ms with the shadow on either
    model, against 1.4 ms without.** With 10 characters that's the sun's 2048² map over the
    crowd's 124 m and the scene's shadow type, not the skinning. Section 3 reads the skinning's
    share from the slope across counts, and its stop decides whether the bench's shadow should
    be smaller (a 1024² map, a tighter area) to be typical.
- **Found, for Section 3 and later:**
  - **The skeleton updates are 28 % of the animation** (10.9 of 38.8 µs), past D13's 15 % gate
    for Phase 5. A likely reason: the bones' `matrixWorld.elements` are `Float32Array` views
    (p382 E7), and three's `Matrix4.multiplyMatrices` and `toArray` run on plain arrays
    elsewhere. Section 3 confirms it at 100.
  - **The toolkit graph allocates in the engine's per-frame code:** 212 B a frame at 10
    characters, against p384's graph under 1 B a character. The sites: `applyFootLock`
    (`FootModifiers.ts`, most of it), `animationSystem`, `writeLegTarget` (`PoseModifiers.ts`),
    `updateTilt` (`RootTilt.ts`) and `presentSimulatedInstances` (`AnimationStep.ts`). This breaks
    "no allocation a frame". It gets fixed in this plan: a section of its own at the start of
    Phase 2, unless Section 3 sorts the phases otherwise.
  - The driver allocates too (`writeToolkitFacts`, boxed doubles into `setAnimationFact`, as p384
    found for a mixed driver), and so do the skeleton wrappers (`performance.now()`'s results).
    Both are the bench's own, apart from the engine's figure.

**Section 2: the `characters` path.**

- `animationBenchCharacters…` (named so it doesn't clash with the existing
  `animationBenchCharacters.ts`, the spike's characters) creates N dynamic characters on a ground
  body, each with its toolkit graph through `setAnimationGraphAsync`'s `character`.
- An `APP_PHYSICS_STEP` system writes their intents from the index and the step index: circles,
  speed changes, a jump now and then. It's deterministic on `MAIN_THREAD`.
- `--worker main,worker` sets `AppConfig.physics.workerTarget` through a URL parameter the bench
  scene reads, which needs to be checked: the config is set before the scene loads. The tables add
  the physics step's share (the profile's worker thread isn't the main thread's; the step's
  main-thread side is what's counted).
- **Checks:** `yarn test`, a smoke run on both targets, and the scene in the browser at 50
  characters (they walk and don't pile up). Stop.

As built (section 2, 2026-12-21):

- **The scene:**
  - `animationBenchBodies.ts`, which makes:
    - a fixed ground body (240 m square, its top at 0);
    - each model spawned as a group (the visual, as the gym's player);
    - each character, `createDynamicCharacter`, called in order;
    - the toolkit graph attached with `character`.

    The config is `animationShowcase`'s MPFB character's: 1.8 × 0.3, `groundDetectorOffset` 0.18
    for i045, `maxVelocity` 12 with `runningMultiplier` 1, `jumpAmount` 2.3, and
    `turnToMoveDirection` on.
  - `animationBenchBodiesScript.ts` (added to `SIMULATION_FILES`) is an `APP_PHYSICS_STEP`
    system. Each mover goes counterclockwise round a 2.5 m circle, starting on it, steered back
    from the controller's last position. The joggers jump every 480 steps at their own offsets.
    The groups and speeds are the toolkit script's (`groupOf`, `speedOf`).
  - The toolkit script, with `hasBodies`, writes only the app's Facts (stance, exertion, aim,
    hits); the character's fact source writes the rest.
  - The finishing both paths share is `finishToolkitCharacters`.
  - The grid's spacing is 6 m on this path. The crowd places them at least 6 m apart
    (`getCrowdPositions`' `minGap`; the ten near ones anywhere 3-14 m ahead then).
  - The probe's summary gives the page's `physicsTarget`.
- **The worker target is the debug boot override, not a URL parameter.** `AEK_debugPhysicsApiBoot`'s
  `workerTarget` (`Config.ts`' `DEBUG_PHYSICS_API_BOOT_LS_KEY`, honoured in the debug env) is set
  by the tool's init script before the page's first script, and removed for every other case.
  The scene reads it back from localStorage (the engine's entry exports no config read), and a
  case whose page booted on another target fails.
- **The tool:**
  - `--worker main,worker` (default `worker`, the app's own) makes a case per target.
  - `TOOLKIT_PATHS` puts both paths in one table, its label `ual, bodies (main)`.
  - The split gains "Physics and characters": the physics feature, the character feature, and
    Rapier under them on `MAIN_THREAD`, through the call tree.
  - The split is now checked against its own window's bracket (`profileBracketMs`), not the
    first window's.
- **Smoke runs** (10 `ualMannequin`s, one run, dev server):
  - `WORKER_THREAD`: 40.9 µs a character, the profile 37.4 against its bracket's 40.9.
  - `MAIN_THREAD`: 39.1 (its first run read 68.4, one noisy first window, which made the
    own-window check above), the profile 36.8 against 37.7.
  - The fact source is 1.1-1.4 µs a character.
  - Physics on the main thread: 0.35 ms a frame on `MAIN_THREAD`, 0.20 on the worker target (its
    messages and the snapshot).
  - At 50 in the browser, both targets walk their circles without piling up (screenshots at 0, 4
    and 8 s), and the two targets' frames look alike.
- **Found:** with bodies, the engine's animation allocates about 110 B a character a frame,
  against Section 1's 21. The new sites are in the fact source and the mount:
  `writeCharacterFacts`, `readStopDistance`, `angleToFacing` (`CharacterFacts.ts`) and
  `writePresentation` (`AnimationEvaluate.ts`), on top of `applyFootLock`. They go in the same
  fix section as Section 1's sites.

**Section 3: the figures, on the M2.**

- The matrix, on `--build` with three runs:
  - `toolkit` at 10, 50 and 100 on all three models, 200 on `aekasha`, with and without
    `--shadow`.
  - `characters` at 50 and 100 on `ual`, on both targets.
  - The old `engine` and `graph` paths on `full` at 100, as the M2's reference against the PC's
    history.
- Writes the cost table and the split into this plan (an "As built" with the figures), and the
  gates' verdicts (D13).
- Confirms or moves the Goal's target, and sorts Phases 2-5 by what the figures show.
- **Checks:** the run's log (`.cache/bench/progress.log`). Stop for review: the figures decide
  the rest.

### Phase 2: Sampling only what's used

**Section 1: the bone list in the binding, and rest tracks.**

- First, a count: per rig and clip set, the tracks D7 would drop and each mask's bone list size.
  It's printed by a small `devTools/animation/` script (kept if it's useful, else in `.cache`).
- Then the build:
  - `ClipBinding.ts`: the filtered variant (D6) and the rest track drop (D7), each cached.
  - `PoseBlend.ts`: `resolvePose` and the combine over a bone list.
  - Tests: the same pose with and without the drop on the test rigs, and a filtered binding
    against the full one on the bones it keeps.
- **Checks:** `yarn test`. Stop.

**Section 2: the layers' lists in the runtime.**

- The attach makes each layer's list (D6). `sampleLayer`, `sampleRebasedLayer`, the
  inertialization and `blendLayerPose` use it, and an additive layer's references are sampled on
  their list too.
- Tests: the toolkit graph's pose unchanged, frame by frame, on the test character and in
  `AnimGraphRuntime.test.ts`' rigs.
- Re-measure `toolkit` on `ual` and `mpfb` against Phase 1.
- **Checks:** `yarn test`, the bench, `yarn sbp`, `yarn verify:scenes --only animationShowcase`.
  Stop.

### Phase 3: Update rates and the off-screen rule

**Section 1: the def, the API and the significance.**

- `AnimationLodDef`:
  - `levels`: each `{ screenSize, rate, drop? }`, `screenSize` strictly descending.
  - `offScreen`: `{ rate }`.
  - `hysteresis`.
- Where it's set: `AppConfig.animation.lod`, `setAnimationLod` (D12), `ANIMATION_LOD_PRESET` on
  `aekasha/animation`, and the character asset's `animation.lod` in the schema.
- The significance (D8): the instance's world sphere, the frustum test, and the `onBeforeRender`
  stamps on its skinned meshes (set at the spawn only when a def applies, so an app that doesn't
  opt in pays nothing).
- Tests: the level selection with hysteresis, the stamps, the API's refusals, and the schema.
- **Checks:** `yarn test`. Stop.

**Section 2: the rates and the off-screen advance.**

- `evaluateAnimation`'s gate (D9, D10) for both graph and player instances. The runtime's
  `evaluate` gets an advance-only mode.
- `AnimationStats` counts evaluated, held and advanced-only instances.
- The Animation section of the instance window and the Animation tab's row show the level, the
  rate and on screen.
- Tests:
  - A rate-2 instance's pose at even frames equals a full-rate one's at the same times.
  - Notifies are told once over a skipped span.
  - An off-screen graph keeps its AnimStates' order and actions, and its first frame back samples
    with no switch history.
  - Nothing changes without a def.
- **Checks:** `yarn test`, `yarn sbp`, `yarn verify:scenes --only animationShowcase` (unchanged:
  opt-in). Stop.

**Section 3: the view mode, the look and the figures.**

- The bench's `?animBenchView=true`: a camera dolly through the `crowd` spread on the test
  clock, each character tinted by its level and rate. It's debug, the bench's own.
- Look at it on the M2: a quarter rate at its distance, the pop coming back on screen (there
  shouldn't be any), and a hit's notifies.
- Re-measure `toolkit` with `crowd` and the preset against Phase 1, then tune the preset's
  bands.
- **Checks:** the bench, screenshots or a recording of the dolly for review. Stop.

### Phase 4: Bone LOD (and skinned mesh levels, if gated in)

**Section 1: bone LOD.**

- The levels' `drop` (D11), resolved per instance at the attach or when the def changes, into the
  base layer's list. The layers' lists are intersected with it.
- Tests: dropped bones hold their pose and follow their parents.
- **Checks:** `yarn test`, the bench (`crowd`, `mpfb` and `ual`), `yarn sbp`,
  `yarn verify:scenes --only animationShowcase`. Stop.

**Section 2: the look.**

- The view mode on `mpfbHuman` and `ualMannequin` at each level's switch distance: no snap, no
  visible hold.
- **Checks:** screenshots. Stop.

**Section 3 (only if D13 gates it in): skinned mesh levels.**

- Levels authored in Blender on the same skeleton (through the MCP), named so the import pairs
  them. The import keeps them as level geometries of the skinned primitive, with a skinned bounding
  sphere per level.
- The LOD apply swaps a `SkinnedMesh`'s geometry without a fade, its skeleton and bind kept.
- Its own sections are written at Phase 1's stop if it's in.

### Phase 5: The skeleton update (only if D13 gates it in)

- `computeRigWorldMatrices` also writes `worldMatrix × inverseBind` straight into each skin's
  `boneMatrices`, and the instance's skeletons' `update` is replaced with a no-op (three's
  `Skinning.js` still flags the buffer). The `previousBoneMatrices` copy (motion vectors) stays
  three's.
- Tests: `boneMatrices` equals three's `update()` within float precision.
- **Checks:** `yarn test`, the bench, `yarn sbp`, `yarn verify:scenes --only animationShowcase`.
  Stop.

### Phase 6: The worker spike

**Section 1:** the spike (D14), a bench path `worker-spike` with its worker module in the bench
scene's folder: N instances' bindings and graphs built in the worker from the same data, Facts
posted each frame, poses in a `SharedArrayBuffer` copied into `worldMatrices`. Its figures at 100
and 200 on `ual`. Stop.

**Section 2:** the verdict written here, and, if it holds, a stub plan (`p42x` or under p420) with
the figures. Stop.

### Phase 7: Hub, docs and versions

- **The Hub's Animation page:** "What it costs" becomes Performance, with the M2's tables, the
  split, and the LOD def with the preset and how to opt in (an `aek:covers` for any new `##`
  section in `animation/CLAUDE.md`). The Characters page gets a line on a player's `'NONE'`.
- **Docs:**
  - `animation/CLAUDE.md`: What loads when, The frame (the gate), No allocation, Measured, and a
    section for animation LOD.
  - The root `CLAUDE.md`: the bench's new flags, and `animation()`'s line.
  - `readme.md`, if its Features list names animation's performance.
- **Plans:** p420's hand-off (D17), p389's figures pointer, p380's Branches and PRs and its risk 6,
  and the follow-ups into `p990_follow-ups-from-done-plans.md`.
- **Versions:** an engine minor (6.51.0 → 6.52.0), toolkit unchanged unless the toolkit graph or
  a character asset gets a `lod`, an app minor (the bench scene; 1.53.0 → 1.54.0), the
  `CHANGELOG.md` entry, `yarn checkVersions --against main`, and the plan marked done.
- **Checks:** `yarn hub:build`, `yarn test`, `yarn verify:baselines`. The PR: this branch into
  `main` (p380's Branches and PRs).

## Not in this plan

- Interpolating between rate frames (D9: only if the look asks).
- Device capability levels picking the rates (a follow-up once a second device is measured).
- GPU skinning once per frame for every pass (a compute pre-skin that the shadow passes read): a
  follow-up if Phase 1's GPU split shows the shadow passes' re-skinning dominating.
- The `CROWD` tier's vertex animation textures (p420).
