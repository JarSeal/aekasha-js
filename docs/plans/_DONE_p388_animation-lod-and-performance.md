Status: implemented (Phases 1-7)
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
- **Blender MCP didn't connect in the session that wrote this** (`CONNECTION_CLOSED`). Phase 5's
  distant level is built by script in a background Blender (`buildMpfbHuman.py`, as the human
  is), so it doesn't need it.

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
  - The base layer's list is every bone, unless bone LOD (D11) drops some. (Amended by D7: less
    the bones no clip animates.)
- **D7. The bones no clip animates aren't resolved.** (Amended at Phase 2 section 2's stop, the
  user's call. The first D7, dropping tracks at the rig's rest, had nothing to drop: Phase 2's
  count found no such track on any rig, and the MPFB clips carry no face tracks at all.)
  - A bone that no clip of the instance's sets tracks and no pose modifier writes keeps its rest
    local pose in every layer, so resolving, combining and inertializing it changes nothing. The
    exception is a `MESH` layer whose mask weighs it differently from its parent: the combine
    turns it there.
  - The base layer's list is the tracked bones, the modifiers' chains, and every bone a `MESH`
    layer weighs differently from its parent. A layer's list is D6's, less the bones the base's
    leaves out.
  - The lists are made at the attach and again when a clip set is put on or taken off.
  - The pose stays exact. On MPFB about 55-60 of 164 bones for the base and 9-49 for the layers.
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
    saves. Phase 4 looks at it moving (the bench's view mode, frame by frame). If a quarter rate
    shows, it uses a lower rate band rather than interpolation; interpolation is a follow-up only if
    that isn't enough.
  - Notifies and events still come once each, over the summed span, at most N-1 frames late. They
    are presentation (the `FRAME` domain), so nothing in the simulation moves.
- **D10. Off screen, the graph advances without a pose.** (Amended at Phase 1's stop, the user's
  call: the graph's logic is about 8 of a UAL character's 23 µs, so the preset's off-screen rate
  is 4: the advance below every 4th frame, the time summed, its notifies and actions at most 3
  frames late. An app can set 1.) It still runs the Facts, timers, values,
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
- **D13. Gates on Phase 1's figures**, decided at its stop (the verdicts: Phase 1 section 3's
  As built; the skeleton write is in, as Phase 3, and the MPFB human's distant level is in, as
  Phase 5 sections 3-4, for its draws rather than its GPU):
  - **Skinned mesh levels (now Phase 5 sections 3-4):** built if the GPU frame at 100 `ualMannequin`s or
    50 `mpfbHuman`s with a shadow-casting sun is over 8 ms on the M2, with skinning its main cost.
    Otherwise they're written up as a follow-up with the figures.
  - **The direct skeleton write (now Phase 3):** built if `skeleton.update` is over 15 % of the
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
- **D15. No Hub example** (the user's choice). The bench's view mode (Phase 4 section 3: a camera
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

### Phase 1: The bench and its first figures — done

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

As built (section 3, 2026-12-22; the MacBook Air M2, Chrome, WebGPU):

- **The runs:**
  - Six parts on the bench build, three runs each, the median.
  - The split on the dev server, three runs.
  - The logs are in `.cache/runs/p388-s3-*.log`, and the results in
    `.cache/bench/p388-s3-*.json`. Both are gitignored and per machine.
  - The shadow, before the matrix (the user's call at Section 2's stop): the sun's map is 1024²
    over the characters' reach, at most 30 m (`SUN_SHADOW_MAP`, `SUN_SHADOW_REACH`). The 2048²
    over the crowd's 60 m cost 21 ms of GPU alone.
- **The toolkit graph, the probe's bracket (the engine's animation system, bones written), µs a
  character a frame, and three's skeleton updates apart:**

  | Model (bones, draws a character) | 10 | 50 | 100 | 200 | Skeletons at 100 | CPU frame at 100 | Render submit at 100 | GPU at 100 |
  | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
  | Ækasha mannequin (65, 1) | 38.5 | 46.6 | 34.0 | 24.2 | 6.8 µs | 4.97 ms | 1.47 ms | 1.55 ms |
  | UAL mannequin (65, 2) | 38.5 | 43.9 | 29.7 | | 6.4 µs | 5.04 ms | 1.91 ms | 3.39 ms |
  | MPFB human (164, 7) | 61.5 | 47.7 | 39.1 | | 19.0 µs | 10.59 ms | 6.48 ms | 5.28 ms |

  - **With the shadow at 100:** Ækasha 31.5 µs, UAL 28.0, MPFB 41.3. The skeletons cost 6.4, 6.2
    and 25.9 µs.
    - The CPU frame is 5.16, 5.65 and 16.35 ms.
    - The render submit is 1.90, 2.74 and 12.02 ms.
    - The GPU is 6.40, 9.09 and 13.88 ms. At 10 it was 5.45, 6.22 and 6.50: the sun's own cost
      is about 4.5 ms, whatever the characters.
  - **At 200 Ækasha mannequins:** 24.2 µs, skeletons 6.7, CPU frame 7.40 ms, GPU 1.94 ms
    (8.02 ms and 6.63 ms with the shadow).
  - **The cost a character falls with the count on the M2** (UAL 38.5 → 43.9 → 29.7; 88-97 µs at
    10 with the shadow). At a light load macOS keeps the page on lower clocks or the efficiency
    cores, so a small count's figure is inflated. **Compare at 100 or more.**
  - The windows of one case differ too: the profiled window, the third, read 22.9 µs for UAL
    where the first read 29.7 on the same build. So an A/B is the same window of the same case,
    run back to back (Phases 2-5's re-measures).
- **On bodies** (`characters`, UAL, 100):
  - 28.8 µs a character on either worker target, skeletons 6.6-6.9.
  - CPU frame 5.84 ms (main) and 5.70 (worker): the same as without bodies.
  - The fact source is 0.4-0.8 µs a character.
  - Physics on the main thread is 0.70-0.77 ms a frame on `MAIN_THREAD`, and 0.84-0.91 ms on
    `WORKER_THREAD`, whose messages, snapshot and characters' async casts cost the main thread
    more than `MAIN_THREAD`'s whole step. That's p428's question, noted there in Phase 7.
- **The reference** (`engine` and `graph` on `full` at 100, the build): 15.2 and 20.1 µs a
  character. The PC's were 10.3 and 14.4 (its dev server), so the M2 is about 1.4-1.5× slower on
  the same workloads.
- **Where the time goes** (the profile, dev server, 100, µs a character; the categories add up to
  the bracket within 2 %):

  | Model | Facts | Graph | Sampling | Combine | Modifiers | Bone write | three.js from animation | Total |
  | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
  | Ækasha | 0 | 10.0 | 4.8 | 4.9 | 1.8 | 0.9 | 0.4 | 22.9 |
  | UAL | 0 | 10.3 | 4.7 | 4.9 | 1.8 | 0.9 | 0.4 | 23.0 |
  | MPFB | 0 | 17.5 | 8.7 | 13.0 | 2.4 | 2.2 | 0.5 | 44.4 |
  | UAL, bodies | 0.4-0.5 | 10.5 | 4.5 | 5.0 | 2.2 | 1.0 | 0.5 | 24.3-24.6 |
  | MPFB, bodies | 0.7-0.8 | 17.5-18.0 | 9.3 | 13.3 | 2.8-2.9 | 2.7-2.8 | 0.8 | 47.3-48.0 |

  The categories blur where V8 inlines: `evaluateAnimation`'s own time grows with the bones (2.7
  µs on UAL, 7.0 on MPFB), so it holds the inlined bone write, and "Bone write" reads low. **The
  functions** (`--profile`'s list, µs a character, the median run):

  - **UAL:**
    - `advanceLayer` 4.5, `accumulateClip` 3.2, `evaluateAnimation` 2.8, `runProgram` (the
      conditions) 2.3, `resolvePose` 1.9;
    - `writeMeshRotations` 1.8, `addPositionRate` 1.1, `blendLayerPose` 1.0, `composeTRSMatrix`
      0.9;
    - then under 0.6 each.
  - **MPFB:**
    - `evaluateAnimation` 7.0, `resolvePose` 5.7, `accumulateClip` 5.3, `writeMeshRotations`
      5.3, `advanceLayer` 4.9;
    - `blendLayerPose` 3.3, `runProgram` 3.1, `composeTRSMatrix` 2.6, `blendTranslationsAndScales`
      1.6;
    - then about 1 each.

  So per character, the graph's logic (rows, conditions, phases, sync: `advanceLayer`,
  `runProgram`, `addPositionRate`) is about 8 µs whatever the rig, and the rest scales with the
  bones: on MPFB the resolve, the mesh-space combine and the matrices are three quarters of it.
- **The draws:** a character is 1 draw (Ækasha), 2 (UAL) or 7 (MPFB), twice with the shadow (702
  and 1,397 at 100 MPFB). The render submit costs about 9 µs a draw on the M2 (MPFB 6.48 ms /
  702, UAL 1.91 / 202). **For MPFB that is the largest cost a character pays:** 65 µs of submit
  (120 with the shadow) against 39 µs of animation and 19 of skeletons.
- **The gates (D13):**
  - **Phase 5, the direct skeleton write: in.** `skeleton.update` is 22 % of the animation's
    time at 100 UAL (6.4 of 29.7 µs) and 49 % on MPFB (19.0 of 39.1), over the 15 % bar.
  - **Phase 4 section 3, skinned mesh levels: the GPU bar is met but not its reason.** At 100
    UAL with the shadow the GPU is 9.09 ms (over 8); at 50 MPFB, 9.59. But the sun's own 4.5 ms
    is most of it. The characters' part is about 32 µs of GPU a UAL character and 82 an MPFB
    one, with the shadow (23 and 40 without).
    - The case for levels is the MPFB's CPU submit: 7 draws a character at about 9 µs each. A
      distant level with its 7 primitives in 1 would take about 55 µs a character off the
      submit and a sixth of its draws.
    - Built in Blender, the MCP needs fixing first (it didn't connect at the plan's start). The
      user decides at this stop.
- **The target holds:** 100 UAL on screen cost 3.0 + 0.64 ms (animation and skeletons), so 2 ms
  in a crowd of 10 near and the rest spread out needs the rates, the off-screen rule and the
  skeleton write together.
- **D10's "the cheap part" isn't:** the graph's logic is about 8 of UAL's 23 µs (a third), and an
  off-screen character still pays it every frame at the off-screen rate 1. So the proposal is an
  off-screen rate of 4 by default in the preset (the logic, notifies and actions every 4th
  frame, the advance summed). That's D10's amendment if the user agrees.
- **The allocations** (Sections 1-2, the dev server): 2.5 KB a frame at 100 on `toolkit`, mostly
  the bench's driver (boxed doubles into `setAnimationFact`). The engine's own part is
  `applyFootLock` (a likely cause: the frame's `dt` passed as an argument to `updateFootLock`,
  boxed where V8 doesn't inline), and on bodies the fact source and `writePresentation`.
- **The proposed order** (the user decides at this stop):
  1. **Phase 2 section 1, the allocations** (new): the sites above, found and fixed with the
     bench's heap sampling. That's no allocation a frame, the rule the graph already keeps.
  2. **Phase 2 as written** (bone lists, rest tracks). On MPFB the resolve, the combine and the
     accumulation (about 27 of 44 µs) all walk every bone.
  3. **Phase 5 before Phase 3** (moved up): the skeleton write is a fixed share at every rate (a
     held character's skeleton is still updated when drawn), and Phase 3's re-measure then shows
     the rates on top of it.
  4. **Phase 3** (rates and the off-screen rule, with D10's amendment).
  5. **Phase 4** (bone LOD; section 3, skinned levels, if the user puts them in).
  6. **Phase 6** (the worker spike) and **Phase 7** as written.

  The user's calls at this stop (2026-12-22): this order, the MPFB human's distant level in, and
  D10's off-screen rate 4. The phases below are renumbered to it: Phase 2 (allocations, bone
  lists), Phase 3 (the skeleton write), Phase 4 (rates), Phase 5 (bone LOD and the distant level),
  Phase 6 (the worker spike), Phase 7 (Hub).

### Phase 2: No allocation, and sampling only what's used — done

**Section 1: the per-frame allocations** (added at Phase 1's stop).

- The engine's sites Phase 1 found, on the dev server's heap sampling (`toolkit` and
  `characters`, 100):
  - `applyFootLock` (`FootModifiers.ts`; the frame's `dt` passed into `updateFootLock` as an
    argument is the likely cause);
  - `writeLegTarget` (`PoseModifiers.ts`) and `updateTilt` (`RootTilt.ts`);
  - `presentSimulatedInstances` (`AnimationStep.ts`) and `animationSystem`;
  - on bodies, `writeCharacterFacts`, `readStopDistance` and `angleToFacing` (`CharacterFacts.ts`),
    and `writePresentation` (`AnimationEvaluate.ts`).
- Each fixed the way `animation/CLAUDE.md`'s "No allocation a frame" says: doubles through typed
  arrays, never as a call's argument or result where V8 may not inline it.
- Confirmed with the sampler in Node too (`--no-turbo-inlining`, the CLAUDE.md's method) where the
  bench can't tell a site apart.
- **Checks:** `yarn test`, the bench's engine allocation figure (under 1 B a character a frame on
  both paths, the graph's bar), `yarn sbp`, `yarn verify:scenes --only animationShowcase`. Stop.

As built (section 1, 2026-12-22; the M2, the dev server, 100 `ualMannequin`s, one run each):

- **The fixes:**
  - `FootModifiers.ts`: `updateFootLock` reads the frame's `dt` from `syncNumbers[DT]` itself
    (Phase 1's guess was right: the argument, boxed once a character a frame).
  - `CharacterFacts.ts`: the source's `numbers` gain `SPEED`, `AMOUNT` (the move's, up to 1) and
    `VELOCITY_Y` (written by `writeBodyNumbers`). `readStopDistance` and `readTargetSpeed` became
    `writeStopDistance` and `writeTargetSpeed`, writing their Fact into `values` at its slot and
    reading the speed and the amount from `numbers`; `writeFallFacts` reads its two doubles there
    too. `angleToFacing` is gone: `moveAngle` and `intentAngle` are `Math.atan2(left, forward)`
    inline, on the cos and sin the facing's frame already works out.
  - The bench lists the engine's ten largest sites (was five).
- **The figures** (the engine's animation, B a frame; before: Phase 1 section 3's split runs):

  | Case | Before | After (warmup 120) | After (warmup 1200) |
  | --- | ---: | ---: | ---: |
  | `toolkit` | 1,237-1,362 | 85 | 19 |
  | `characters`, `MAIN_THREAD` | 3,273-3,406 | 122 | 17 |
  | `characters`, `WORKER_THREAD` | (the same runs) | 114 | 28 |

  - **At the default warmup the rest is cold code:** `enterState`, `startState`, `requestSwitch`,
    `noteLayerSwitch` (and `multiplyInverseSecond` as the hits' layer starts) run only on a
    transition, are still unoptimized after 120 frames, and the interpreter boxes their doubles.
    With 1,200 frames they're gone. So the bar (under 1 B a character) holds in the steady state,
    0.17-0.28 B a character, and reads 0.85-1.22 at the default warmup. The bench's default is
    unchanged; `animation/CLAUDE.md` says to measure allocations with `--warmup 1200`.
  - What's left is `animationSystem`'s 10-20 B once a frame (not per character; the player's path
    had the same floor in p384) and a few samples in `writeBodyNumbers` (under one box a frame).
  - The other sites Phase 1's 10-character smoke named (`writeLegTarget`, `updateTilt`,
    `presentSimulatedInstances`, `writePresentation`) don't show at 100 before or after: the same
    cold-code effect at a light load. Not changed.
- **Checks:** `yarn test` (7,900 passed), `yarn sbp` (64 budgets within; animation's first
  download 1.2 kB, unchanged). The logs: `.cache/runs/p388-p2s1-*.log`.
- **`yarn verify:scenes --only animationShowcase`** (baselines recorded on `main` first, 70 runs):
  every `MAIN_THREAD`, `prodTest` and `debugger` run passes, with `main`'s character path hash.
  The worker targets' snapshots differ by 0.5-1.4 % on the clip player's and the models' rows
  (no character source or foot lock there), a different set on a second run. `player workerMsg`
  differs the same way each time, and so does `main` against its own new baseline: that
  baseline caught an odd frame.

**Section 2: the bone list in the binding, and rest tracks.**

- First, a count: per rig and clip set, the tracks D7 would drop and each mask's bone list size.
  It's printed by a small `devTools/animation/` script (kept if it's useful, else in `.cache`).
- Then the build:
  - `ClipBinding.ts`: the filtered variant (D6) and the rest track drop (D7), each cached.
  - `PoseBlend.ts`: `resolvePose` and the combine over a bone list.
  - Tests: the same pose with and without the drop on the test rigs, and a filtered binding
    against the full one on the bones it keeps.
- **Checks:** `yarn test`. Stop.

As built (section 2, 2026-12-22):

- **The count** (`.cache/p388/countBoneLists.ts`, a one-off kept in `.cache`: it runs the engine's
  own extraction, `bindClip` and `getBoneMaskWeights` on the asset pipeline's outputs, which a
  `devTools/` script may not import; its output `.cache/runs/p388-p2s2-count.log`):

  | Model (bones) | Tracks a clip | At the rig's rest (D7) | Constant tracks | Bones any clip tracks |
  | --- | ---: | ---: | ---: | ---: |
  | Ækasha and UAL mannequins (65) | 52 | 0 | 2,343 of 4,790 | 52 |
  | MPFB human (164, 59 under the head) | 55-56 | 0 | 2,464 of 5,168 | 55 |

  - **D7 has nothing to drop, so it isn't built.** No track of any set's clips is at the playing
    rig's rest within 1e-4. The constant tracks (about half) are 2-key rotations 1e-2 or more off
    the rest: held poses, the fingers' curl in every clip, already cut to 2 keys. A node nothing
    moves has no track at all (about a track a tracked bone: 52 a clip on UAL's 52).
  - **The MPFB clips have no face tracks at all** (Grounding guessed face tracks without face
    animation). Their face costs no sampling; it costs the resolve, the combine and the
    inertialization, which walk every bone: 109 of the 164 are never tracked (the face, the toes,
    the twist and pelvis helpers). On the UAL rig, 13 of 65 (the finger and ball leaves,
    `spine_01`).
  - **The masks' lists (D6)**, the bones over 0 and in `MESH` their ancestors, and how many of
    them any clip tracks:

    | Layer (mask) | UAL: list of 65 (tracked) | MPFB: list of 164 (face, tracked) |
    | --- | ---: | ---: |
    | `upper`, `aim` (`upperBody`) | 55 (44) | 124 (59, 49) |
    | `upperOneHand` | 31 (25) | 98 (59, 29) |
    | `gesture` | 31 (25) | 96 (59, 29) |
    | `breath`, `hit` (`torso`) | 7 (6) | 72 (59, 9) |

- **The build (D6's mechanism):**
  - `ClipBinding.ts`: `BoneList` (`indices` in the rig's order, `includes` a byte a bone) and
    `createBoneList`; `getFilteredClip(bound, list)`, the binding with only the list's bones'
    tracks and the time groups they still use (renumbered; the weights tracks all kept, the buffer
    and the frame tables shared), cached per binding and list in `WeakMap`s.
  - `PoseBlend.ts`: `resolvePose(acc, out, outWeights, bones?)` writes only the list's bones (the
    others keep what `out` holds; the morph weights all). Without a list it's unchanged.
  - The combine's list (`blendLayerPose`) is Section 3's, with its caller.
  - Tests: `ClipBinding.test.ts` (a list's order; the filtered tracks, groups and shared buffer;
    the cache; a list the clip doesn't reach), `PoseBlend.test.ts` (filtered and resolved over
    three lists against the full pose on the listed bones, the others untouched; no weight; a
    listed bone the filter leaves untracked at rest as in the full pose).
- **Checks:** `yarn test` (7,907 passed), lint, `tsc`, the docs ratchet (the three new exports
  documented).
- **Proposed for Section 3 (the user decides at this stop): leave out the bones no clip tracks.**
  A bone that no clip of the instance's sets tracks and no pose modifier writes keeps its rest
  local pose in every layer, so resolving and combining it changes nothing. The exception is a
  `MESH` layer whose mask weighs it differently from its parent: there the combine turns it
  (UAL's `spine_01` under the upper body's 0.3). So:
  - the base layer's list is the tracked bones, the modifiers' chains and every bone some `MESH`
    layer weighs differently from its parent;
  - a layer's list is D6's, less the bones left out of the base's;
  - the lists are made again when a clip set is put on or taken off (`setAnimationClipSet`), since
    its clips may track other bones.

  On MPFB that's about 55-60 of 164 bones for the base, and 9-49 for the layers instead of 72-124:
  the resolve, the combine and the inertialization's walk cut by half to two thirds. On UAL,
  52 of 65 for the base. It replaces D7 (the same aim: the never-animated bones cost nothing) and
  keeps the pose exact.

**Section 3: the layers' lists in the runtime.**

- The attach makes each layer's list (D6). `sampleLayer`, `sampleRebasedLayer`, the
  inertialization and `blendLayerPose` use it, and an additive layer's references are sampled on
  their list too.
- Tests: the toolkit graph's pose unchanged, frame by frame, on the test character and in
  `AnimGraphRuntime.test.ts`' rigs.
- Re-measure `toolkit` on `ual` and `mpfb` against Phase 1.
- **Checks:** `yarn test`, the bench, `yarn sbp`, `yarn verify:scenes --only animationShowcase`.
  Stop.

As built (section 3, 2026-12-22; D7 as amended at section 2's stop):

- **`graph/BoneLists.ts`:** `updateBoneLists(data, instance, variants)` makes every layer's
  `AnimLayerInstance.bones` from the playbacks the layers play (every AnimState, clip position and
  variant), the modifiers' chains and the `MESH` masks.
  - It runs at the attach, and in `setClipSet` before the swap's switches start.
  - A bone a list takes in gets its layer's reference (or the rest) as its history. A bone the
    base leaves out is put at rest.
  - The base's list also holds every bone a layer's list holds: a `MESH` combine writes its
    list's ancestors back, which the base then resolves afresh each frame rather than carrying the
    combine's rounding on.
  - `setAnimationBoneListsEnabled(false)` (`@internal`) makes the next lists null (every bone,
    the code without lists), for the A/B.
- **The runtime and the maths:** each takes an optional list, and without one it's the code as
  it was:
  - `accumulateState` samples each playback's filtered binding, kept on the playback (`listed`,
    `listedFor`: filtered again only when its layer's list changes).
  - `resolvePose`, `rebaseAdditivePose`, `blendPoses` (the rebased crossfade and the `FROZEN`
    pose), `applyInertialization`, `writeMeshRotations` and `blendLayerPose` walk the list.
  - `startInertialization` still visits every bone (it runs at a switch, not a frame), zeroing
    the curves outside the list, so a list that grows never finds an old curve.
  - Outside its list a layer's pose may hold anything: nothing reads it.
- **The lists on the toolkit graph** (bones):

  | Layer | UAL (65) | MPFB (164) |
  | --- | ---: | ---: |
  | `base` | 53 | 75 |
  | `impact` | 53 | 63 |
  | `upper`, `aim` | 45 | 63 |
  | `upperOneHand`, `gesture` | 26 | 37 |
  | `breath`, `hit` | 7 | 11 |

- **Tests:** `BoneLists.test.ts` runs the same graph on two instances of a test rig, one
  attached without lists, driven alike, and compares the poses and the bone matrices frame by
  frame. It has five cases:
  - a masked `LOCAL` layer leaving the root and spine out, with all three switch kinds;
  - `MESH` override and additive layers with a rebased AnimState and a turn;
  - a `MESH` layer over an ancestor the base moves;
  - a swap taking a bone in and out;
  - the humanoid's `STRIDE_WARP`, `ORIENTATION_WARP` and `AIM_YAW`.

  The instance with lists is made, and so evaluated, first: the two share the combine's scratch,
  and the other order hid a missing ancestor. A mutation check (no `MESH` closure) fails two of
  the five.
- **The toolkit graph on the real models** (a one-off, `.cache/p388/toolkitLists.ab.test.ts`
  under Vitest with `.cache/p388/vitest.ab.config.ts`: the pipeline's outputs through the
  engine's extraction, the stance sets on, six pairs scripted as the bench's groups, hits every
  1.5 s, a carry set swapped in and out with a blend, 600 frames): with and without lists the same
  within 2.7e-7 in a pose and 1.1e-6 in a bone matrix, on both models.
  - Each variant slot is cut to its first variant there: two instances of one import share the
    variants' seeded stream (`anim:<import id>`), so a pair drew different idles. That's how
    streams work, not a bug: a game's characters have ids.
- **The figures:**
  - **The bench (the build, 100, `toolkit`, two passes in opposite orders, µs a character;
    before: the section 2 commit, a02d88d3, whose evaluation is Phase 1's):**
    UAL 26.2-30.9 before against 26.2-28.4 after; MPFB 38.9-45.5 against 30.1-39.9. The page
    bench can't resolve this: the skeleton updates, which nothing here changes, swing 0.6-1.1 ms
    (UAL) and 1.9-3.1 ms (MPFB) from page to page, the M2 landing each page on another clock
    or core.
  - **The evaluation in Node** (`.cache/p388/toolkitListsTime.ab.test.ts`: two worlds of 100
    instances on the same script, lists on and off, 12 alternating rounds of 300 frames, the
    animation system's time; Node's absolute figures aren't Chrome's, the ratio is the measure):
    UAL 30.5 → 26.9 µs a character (−12 %), MPFB 50.6 → 37.1 (−27 %). Every round within
    2 % of its median.
  - For Phases 3-5's re-measures: the Node timing is the A/B for the evaluation's own changes;
    the page bench is for what the render adds (skeletons, draws, GPU), read over several pages.
- **Checks:**
  - `yarn test`: 7,912 passed. Lint, `tsc` (both) and the docs ratchet are clean.
  - `yarn sbp`: 64 budgets within. Animation's first download is 1.2 kB, unchanged; the lazy
    chunks grew by 1.0 kB gzip (`AnimationEvaluate.js` +0.38, `AnimGraphRuntime.js` +0.66).
  - `yarn verify:scenes --only animationShowcase`: 69 of 70 passed, every `MAIN_THREAD` run with
    `main`'s character path hash. The one failure is `player workerMsg` at section 1's identical
    figure (mean 0.647, 1.07 %), which `main` fails too: its baseline caught an odd frame.
  - The logs: `.cache/runs/p388-p2s3-*.log`.

### Phase 3: The skeleton update (gated in at Phase 1's stop: 22 % on UAL, 49 % on MPFB) — done

- `computeRigWorldMatrices` also writes `worldMatrix × inverseBind` straight into each skin's
  `boneMatrices`, and the instance's skeletons' `update` is replaced with a no-op (three's
  `Skinning.js` still flags the buffer). The `previousBoneMatrices` copy (motion vectors) stays
  three's.
- First, why three's update costs 6.4 µs a UAL skeleton (65 bones, about 100 ns a bone): a Node
  measure of `Skeleton.update` on `Float32Array` views against plain arrays (Grounding's guess).
- Tests: `boneMatrices` equals three's `update()` within float precision.
- **Checks:** `yarn test`, the bench, `yarn sbp`, `yarn verify:scenes --only animationShowcase`.
  Stop.

As built (2026-12-22; the M2):

- **Why three's update costs what it does** (`.cache/p388/skeletonUpdate.ab.test.ts`: the real
  rigs' skins as the spawn makes them, 100 instances, 12 alternating rounds, Node; each rig has
  one skin, MPFB's 7 primitives share it):

  | ns a joint (µs a character) | three, the bones' views | three, plain arrays | `multiplyMatrices`' loop | unrolled 4×4 | affine |
  | --- | ---: | ---: | ---: | ---: | ---: |
  | UAL (65) | 51.7 (3.36) | 42.7 (2.78) | 62.1 (4.03) | 31.7 (2.06) | 25.4 (1.65) |
  | MPFB (164) | 56.5 (9.27) | 54.9 (9.01) | 61.8 (10.13) | 31.8 (5.22) | 25.8 (4.23) |

  - **Grounding's guess was a small part:** the `Float32Array` views cost 3-21 % against plain
    arrays. The cost is the product itself, about 50 ns a joint.
  - The engine's own `multiplyMatrices` (a loop reading `a` 16 times a column) was the slowest of
    all, and `computeRigWorldMatrices` used it for every bone.
  - Every variant writes three's floats exactly (0 floats differ).
- **The design differs from the plan's wording: the write is lazy, at the draw, not eager in
  the evaluation.** Three's `Skinning.js` copies `boneMatrices` into `previousBoneMatrices`
  (motion vectors, with a velocity MRT) right before it calls `update()`. With an eager write and
  a no-op update, that copy would take this frame's matrices as the last frame's. So:
  - each skeleton's `update` is replaced at the spawn (`AnimationSpawn.ts`' `useSkinMatrixUpdate`):
    `computeSkinMatrices` from `worldMatrices` straight into `boneMatrices`, and the bone
    texture's flag when it has one;
  - it writes only when the instance's matrices changed since its last write:
    `AnimationData.matricesVersion` (`@internal`), counted by `writeBoneMatrices`, which every
    `worldMatrices` write now goes through (`AnimationStep.ts`' step called
    `computeRigWorldMatrices` itself);
  - three's contract stays whole: the previous copy, the once-a-frame guard, the bone texture, and
    no write for a skeleton not drawn. **A held pose writes nothing**, which Phase 4's rates get
    for free.
- **The product:** `RigMatrices.ts`' `multiplyAffineMatrices` (unrolled, the bottom rows left out
  and written as 0, 0, 0, 1), used by `computeSkinMatrices` and by `computeRigWorldMatrices`. A
  left-out term is a product with an exact 0 or 1, so the floats are the general product's (a 0's
  sign aside). `areMatricesAffine` checks a skin's inverse binds once per skin at the spawn; one
  that isn't affine (glTF forbids it) keeps three's update, warned.
- **Tests:**
  - `AnimationSpawn.test.ts`: three's `update` floats exactly over three poses, a held pose not
    written again, the motion vectors' copy keeping the last frame's, the bone texture flagged
    only on a write, and the non-affine fallback with its warning.
  - `RigMatrices.test.ts`: the affine product against the general one over 20 seeded pairs
    (mirrored scales included), in place too; the bottom row; `areMatricesAffine`.
  - `BoneLists.test.ts`' frame-by-frame A/B passes unchanged.
- **The figures:**
  - **The skin write in Node** (the same script, the engine's `computeSkinMatrices`): UAL 3.35 →
    1.38 µs a character (2.4×), MPFB 9.58 → 3.49 (2.7×).
  - **The evaluation in Node** (`.cache/p388/toolkitProductTime.ab.test.ts`: Phase 2's timing
    script, both worlds with lists, `computeRigWorldMatrices` mocked to switch between the two
    products per world in one process; a run in separate processes swung 15 %): UAL 28.0 → 25.1
    µs a character (−10 %), MPFB 40.0 → 33.4 (−17 %).
  - **The page bench** (`.cache/p388/p3PageBench.sh`: a bench build before, HEAD, and after,
    passes before, after, after, before, `toolkit` at 100, three pages each, the medians;
    `.cache/runs/p388-p3-bench.log`, `.cache/bench/p388-p3-*.json`):

    | 100 characters | Skeletons µs a character | Anim µs a character | CPU frame ms | Render submit ms | GPU ms |
    | --- | ---: | ---: | ---: | ---: | ---: |
    | UAL before | 6.9, 6.5 | 28.8, 28.4 | 5.05, 4.91 | 2.02, 1.94 | 3.40, 3.39 |
    | UAL after | 2.2, 2.2 | 28.8, 28.2 | 4.65, 4.55 | 1.62, 1.59 | 3.40, 3.39 |
    | MPFB before | 18.9, 19.1 | 30.2, 29.8 | 9.61, 9.58 | 6.39, 6.42 | 5.16, 4.95 |
    | MPFB after | 3.2, 3.2 | 25.6, 25.4 | 7.49, 7.41 | 4.77, 4.71 | 6.00, 5.99 |

    - **The skeletons:** UAL 3.1× faster, MPFB 6×. In Chrome three's update was slower than in
      Node, most of all on MPFB (19 µs against Node's 9.6).
    - The animation bracket: MPFB −15 %, UAL within the page bench's noise (Node's −10 % is the
      measure there).
    - **The CPU frame:** UAL −0.4 ms, MPFB −2.15 ms (−22 %).
    - **Not explained: MPFB's GPU panel reads 0.9 ms higher after, on all six pages; UAL's
      doesn't move.** The skin matrices are the same floats, and the uploads are the same (three's
      uniform buffer is written whole on every binding update). The likely cause is the M2
      lowering its GPU clock now that the CPU frame is 2 ms shorter, but that wasn't checked.
      Phase 4 section 3's re-measure looks at it (the GPU figure against a padded CPU frame).
  - **D13's gate again:** the skeletons are now 8 % of the animation's time at 100 UAL (2.2 of
    28.5 µs) and 13 % on MPFB (3.2 of 25.5), against 22 % and 49 % before.
- **The bench scene's** comments on its skeleton wrapper say it now times the engine's update.
- **Checks:**
  - `yarn test`: 7,920 passed. Lint, `tsc` (both) and the docs ratchet are clean.
  - `yarn sbp`: 64 budgets within. Animation's first download is 1.2 kB, unchanged. Against the
    committed baseline: `AnimationEvaluate.js` +0.6 kB gzip (Phase 2's 0.38 and this phase's
    product), `AnimationSpawn.js` +0.2, `AnimGraphRuntime.js` +0.7 (Phase 2's).
  - `yarn verify:scenes --only animationShowcase`: 68 of 70 passed, every `MAIN_THREAD` run with
    `main`'s character path hash. The failures: `player workerMsg` at Phase 2's figure (mean 0.647,
    1.07 %, which `main` fails too), and `tentacle workerMsg` (0.43 %), which passed on two reruns
    of the `workerMsg` configuration: the worker targets' flake Phase 2 section 1 found.
  - The logs: `.cache/runs/p388-p3-*.log`.

### Phase 4: Update rates and the off-screen rule — done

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

As built (section 1, 2026-12-23):

- **The types** (`AnimationTypes.ts`, public): `AnimationLodLevel` (`screenSize`, `rate`) and
  `AnimationLodDef` (`levels`, `offScreen?: { rate }`, default 1, `hysteresis?`, default 0.1),
  readonly. **No `drop` yet:** Phase 5 adds it to the type, the schema and the preset with its
  resolve, so no field does nothing meanwhile.
- **The API** (`AnimationLodApi.ts`, three-free, on `aekasha/animation`):
  - `ANIMATION_LOD_PRESET`: every frame from a screen size of 0.25 (a human about 10 m away at a
    60° field of view, its sphere's radius about 1.4 m with the bounds' margin), every 2nd frame
    from 0.12 (about 20 m), every 4th beyond, every 4th off screen, hysteresis 0.1. Section 3
    tunes the bands.
  - `setAnimationLod(entityId, def | 'NONE' | null, world?)` writes `AnimationData.lodSource`
    (`@internal`), refused (warned) for a non-instance, a simulated one and a def with a problem
    (`getAnimationLodProblem`, `@internal`: no levels, a `screenSize` not finite and 0 or more or
    not strictly descending, a rate or the off-screen rate not a whole number 1 or more, a
    hysteresis outside [0, 1)). A def is read once per object (a changed def is a new object, as
    the graph's compile).
  - `AppConfig.animation.lod` (`Config.ts`, `import type` of the def).
- **The character asset's `animation.lod`:** a def or `'NONE'`, given to `setAnimationLod` by
  `AnimationSceneSpawn.ts` after the attach. **Its zod is in `CharacterSchema.ts`**, not
  animation's folder: animation's code imports character's, and a runtime import back was a
  feature cycle (`layout.test.ts`); the shapes `satisfies` the animation types through
  `import type`, which the cycle check doesn't count.
- **The significance** (`AnimationLod.ts`, in `AnimationEvaluate.js`'s chunk):
  `evaluateAnimation` calls `updateAnimationLod(instance, world)` per instance, after its
  presentation and not for a simulated one.
  - The def is resolved when `lodSource` changed (identity): its own, `'NONE'` (none) or the
    app's (read and checked once, warned once; `resetAnimationLodConfig` for tests). Each def is
    resolved once into `ResolvedAnimationLod` (the rates an `Int32Array`, the off-screen rate, the
    hysteresis), shared through a `WeakMap`.
  - `AnimationData.lod` (`AnimationLodState`, `@internal`): the def in force, `level`,
    `isOnScreen`, `phase` (an integer from a counter, so each instance has its own stagger) and
    `numbers` (`LOD_NUMBER`: the screen size, the frame last drawn, the sphere).
  - **The sphere:** the skinned meshes' spawn spheres merged once at the resolve, in the meshes'
    space (they all sit at the presentation's transform in the root), placed each frame by
    `skinFrame`'s world matrix (`updateWorldMatrix(true, false)`; its max scale for the radius).
    **An instance without a skinned mesh (a prop) gets no def:** nothing to measure.
  - **The screen size** `r × k / d` from the main camera, `k` its zoom over the tangent of half
    its field of view (an orthographic one's `2 zoom / height`), as `lod()`'s measure but without
    its global bias. `selectLodLevel` with the def's hysteresis. No camera: level 0, on screen.
  - **On screen:** the sphere in the main camera's frustum (built once per evaluation, at the
    first instance with a def, with the camera's coordinate system), or the stamp at least the
    frame before (`getMainLoopFrame()`, which counts up at the frame's start: the render's draws
    come after the evaluation). The stamp is an `onBeforeRender` put on the skinned meshes only
    once a def applies, without a rest parameter (three calls it a draw), chained to one the mesh
    had. A frame the max FPS cap skips renders nothing, so a character seen only in a shadow
    then reads off screen for a frame: accepted.
- **Tests:** `AnimationLod.test.ts` (the levels and the hysteresis by distance, the root's scale,
  on screen by the frustum and by a stamp one frame old but not two, turning into view at once,
  no camera, a mesh's own `onBeforeRender` still called, distinct phases, no def and no stamp,
  the app's def under an instance's own, `'NONE'` and null, one resolve per def, an app def with a
  problem warned once, a prop, the refusals, the def's problems, the preset as a character
  asset's `lod`), `CharacterSchema.test.ts` (the schema's accepts and refusals),
  `AnimationSceneCharacters.test.ts` (a JSON character's `lod` reaches the instance).
- **Checks:** `yarn test` (7,935 passed), `tsc` (both), lint, the docs ratchet (100 %). The nested
  `CLAUDE.md`s (animation's The frame, character's The asset) note it; Phase 7 writes the full
  section.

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

As built (section 2, 2026-12-23):

- **The stagger:** `AnimationClock.frame`, counted by `animationSystem` per world (a module counter
  would count twice a frame with two worlds). An instance is evaluated where `frame + phase` is a
  multiple of its rate (`gateAnimationLod`, `AnimationLod.ts`: `EVALUATE`, `HOLD` or `ADVANCE`),
  its rate kept as `AnimationLodState.rate`. A change of rate takes effect at once (a faster one
  may evaluate on the next frame; a slower one waits up to N-1).
- **Held** (`holdInstance`, `AnimationEvaluate.ts`): nothing written, the frame's `stepDelta`
  summed into `LOD_NUMBER.PENDING`, world-space pieces posed again when the root moved; the next
  evaluation adds the pending advance (`takePendingAdvance`). Not gated while the player is
  paused (the debugger's step and a dirty pose go through), and the pending advance then waits.
  A clip player's idle instance (nothing playing, not dirty) counts as idle, not held.
- **Off screen** (D10 as amended: on the off-screen rate's frames):
  - A graph: the seam's `evaluate` takes `isAdvanceOnly` and returns an `ANIM_EVALUATED`
    (`HIDDEN`, `POSED`, `ADVANCED`; it returned a boolean). It runs the Facts, triggers, timers,
    values, each layer's weight and advance (notifies, events) and rows, the drift's yaw and the
    travel (rows read `yawDrift` and the distance), and the actions; after each layer's rows
    `clearSwitches` (so a row's `INERTIALIZE` or `FROZEN` switch there doesn't start from a stale
    pose); no sampling, tilt, height, combine or modifiers. `AnimGraphInstance.wasAdvanced` makes
    the first pose back reset the modifiers' state (a `FOOT_LOCK`'s holds are world positions)
    and put the tilt and height at once, as a settle does.
  - A clip player's instance: its playbacks advance (events, notifies), no pose, and it's left
    `dirty`, so it's posed when next on screen even if nothing plays then.
- **The app's def only in the default world** (found here): the animation editor's preview runs
  the same evaluator in a world of its own, where the main camera (the suspended scene's) would
  have gated it. An instance's own def applies in any world, measured against the main camera.
- **`AnimationStats`:** `ANIMATION_COUNT.HELD` and `ADVANCED`, `held` and `advanced` a frame; the
  profiler's Overview row "12 posed · 30 held · 8 advanced · 0 idle of 50 · 0.21 ms" (each only
  when above 0).
- **The debugger:** the Animation section's Status ("posed every 2nd frame", "advanced off
  screen every 4th frame") and a LOD row ("level 1 of 3 · every 2nd frame · on screen · size
  0.180 (the app's)", "'NONE': every frame", "none: every frame"), read into the section's view
  for a frozen window; the Animation tab's row "LOD 1, 1/2 · " or "off screen, 1/4 · ".
- **Tests** (`AnimationLod.test.ts`, at a 1/64 s frame so summed advances are the same floats):
  a rate-2 graph's pose on its frames equal to a full-rate one's (within 1e-6; 12 of 24 frames),
  held between, its pending advance; a clip player's too, two instances at rate 2 never on the
  same frame; the figures (posed 1.5, held 0.5, advanced 1 of three instances); notifies told
  three times over 2.8 s at rate 4 as at full rate; off screen a graph's action (`START`, `END`)
  and its rows going on, its pose held, no switch history, and after a 0.5 s `INERTIALIZE`
  switch made off screen, its first pose back equal to the on-screen instance's (a mutation check
  without `clearSwitches` fails it); a clip player off screen posed again on screen; nothing held
  or advanced without a def; the app's def not in another world, an instance's own there. The
  debug texts in `_dbg__AnimationSection.test.ts` and `_dbg__AnimationTab.test.ts`.
- **Checks:**
  - `yarn test`: 7,944 passed. Lint, `tsc` (both) and the docs ratchet are clean.
  - `yarn sbp`: 64 budgets within; animation's first download 1.2 kB, unchanged. Against the
    committed baseline `AnimationEvaluate.js` is +2.1 kB gzip (Phases 2-3's 0.6, this phase's
    LOD code the rest), `AnimationSpawn.js` +0.2 (Phase 3's), and `AnimationLodApi.js` a new
    0.6 kB chunk: the evaluator's chunk and the scene spawn share `getAnimationLodProblem` with
    the entry's `setAnimationLod`, so the first animated spawn loads one small file more.
  - `yarn verify:scenes --only animationShowcase` (opt-in: nothing changes): 68 of 70 passed. The
    failures are the worker targets': `player workerMsg` at Phases 2-3's identical figure (mean
    0.647, 1.07 %, which `main` fails too), and `horse workerSab` (0.50 %), whose configuration
    passed whole on a rerun (14 of 14), the flake Phase 3 saw on `tentacle workerMsg`.
  - The logs: `.cache/runs/p388-p4s2-*.log`.

**Section 3: the view mode, the look and the figures.**

- The bench's `?animBenchView=true`: a camera dolly through the `crowd` spread on the test
  clock, each character tinted by its level and rate. It's debug, the bench's own.
- Look at it on the M2: a quarter rate at its distance, the pop coming back on screen (there
  shouldn't be any), and a hit's notifies.
- Re-measure `toolkit` with `crowd` and the preset against Phase 1 and Phases 2-3, then tune the
  preset's bands.
- Phase 3's open question: MPFB's GPU panel read 0.9 ms higher with the shorter CPU frame (the
  same skin matrices). Check whether the M2's GPU figure follows the CPU frame (the same case with
  the CPU frame padded back to Phase 2's), before reading the rates' GPU figures. (Answered in
  the As built below: it does, the other way round.)
- **Checks:** the bench, screenshots or a recording of the dolly for review. Stop.

As built (section 3, 2026-12-23; the M2):

- **The bench:**
  - The tool: `--lod none,preset,custom` (a case each, on `toolkit` and `characters`),
    `--lod-def <json>` (`custom`'s `AnimationLodDef`), `--pad-ms <ms>` (a busy wait in each
    frame's update). A LOD table of its own (`animationBenchToolkit.ts`' `formatLodTable`, since
    `animationBenchTables.ts` is at 789 lines): the instances a frame on screen per level and off
    screen, and those evaluated (each instance's 1 / its rate, summed), beside the animation and
    the skeletons. Tests in both test files.
  - The scene: `?animBenchLod=preset|<json>`, `?animBenchPadMs=`, and the view mode
    `?animBenchView=true|still` (`animationBenchView.ts`): a dolly forward 54 m and back over 30
    s each way, its yaw swinging ±0.7 rad every 12 s, on the frame clock, each character in a
    material of its own tinted by its gate (every frame white, every 2nd blue, every 4th orange,
    another rate red, off screen violet); `still` keeps the camera at the crowd's third-person
    place. The probe sums each frame's LOD figures (`summary.lod`) from the instances'
    `AnimationData.lod`.
  - The shots: `.cache/p388/viewShots.ts` (a dev server, the fixed frame delta: overview shots,
    bursts of consecutive frames and Playwright's video). **A burst of screenshots isn't
    consecutive frames** (the page renders on while one is taken): the burst is copied in the page
    at each frame's end (`measure(1)` resolves there, before the canvas is presented) into one
    strip. Outputs in `.cache/p388/view/` (the dolly, with the video) and
    `.cache/p388/view-still/` (the still bursts), the logs `.cache/runs/p388-p4s3-view*.log`. No
    console error or warning.
- **The look:**
  - The bands show as meant: the near ten white, a mid ring blue, the far ones orange; the off
    screen ones never seen (none violet in the shots, no shadow).
  - **The stepping, pixels changed frame to frame on a character with the camera still:** an
    orange one changes on one frame in four (`0, 78, 0, 0, 0, 74, 0`), a blue one on every
    second, a white one every frame. At about 30 px tall (720p) the quarter rate's steps are a few
    pixels; at about 60 px the every-2nd-frame's are smooth enough.
  - **Found by the first test run, fixed in the engine: a held pose showed where it shouldn't.**
    An instance new to a reduced rate was held on its first frames, so it showed its rest pose
    until its rate's frame (and its graph's settle then swallowed the advance), and one coming back
    on screen showed its stale pose up to N-1 frames, against D8. Now on screen an instance that
    must show a pose now is evaluated whatever its rate's frame: a graph's settle (new, or shown
    again) or `player.dirty` (changed, or advanced off screen since). Tests: posed on its first
    frame at each of the rate's 4 phases, and in its first frame back on screen; a mutation check
    without the rule fails them.
- **Found by the bench, fixed: `measureInstance` allocated about one boxed double a call** (1.2-1.3
  KB a frame at 100). Three's `distanceTo` and `getMaxScaleOnAxis` return doubles,
  `Frustum.setFromProjectionMatrix` allocated once a frame, `selectLodLevel` took the screen size
  as an argument, and a double assigned in two branches (`size`) is boxed by V8's mid tier where
  they merge (Node's tiers didn't show it: 0.1 B a call there). Now the sphere's maths are inline,
  the frustum is its four side planes in a `Float64Array` (they meet at a perspective camera's
  eye, so they also leave out what's behind it), the level is `selectLevel`, a copy of
  `selectLodLevel` on the state's typed arrays (a test holds them alike over 400 seeded
  distances), and the screen size is written into the state's array in each branch.
  `measureInstance` no longer shows in the heap profile (the dev server, warm-up 1200).
- **The figures** (the bench build, three runs, the median; 100 characters in the crowd: 10 near,
  the rest within 60 m around the camera, a third-person view at 50°):

  | Case | Anim ms | Skeletons ms | CPU frame ms | Render submit ms | GPU ms | Evaluated a frame (on screen by level, off screen) |
  | --- | ---: | ---: | ---: | ---: | ---: | --- |
  | UAL, none | 2.68 | 0.054 | 3.46 | 0.63 | 1.72 | 100 |
  | UAL, the first preset (0.25, 0.12) | 0.75-0.86 | 0.027-0.032 | 1.60-1.86 | 0.66-0.76 | 1.69 | 33.3 (10, 3, 14; 73) |
  | UAL, the preset as tuned (0.25, 0.08) | 0.755 | 0.029 | 1.58 | 0.62 | 1.68 | 34.8 (10, 9, 8; 73) |
  | MPFB, none | 3.09 | 0.094 | 5.29 | 1.95 | 2.44 | 100 |
  | MPFB, the first preset | 0.88-0.96 | 0.056-0.076 | 3.46-3.83 | 2.26-2.62 | 2.42-2.47 | 30.8 (6, 5, 16; 73) |
  | MPFB, the preset as tuned | 1.01 | 0.084 | 3.86 | 2.61 | 2.50 | 31.8 (6, 9, 12; 73) |
  | UAL, the sun casting, none | 2.93 | 0.111 | 4.34 | 1.27 | 6.35 | 100 |
  | UAL, the sun casting, the first preset | 1.42 | 0.073 | 3.29 | 1.67 | 6.45 | 36.8 (12, 11, 26; 51) |
  | Ækasha, 200, none | 4.82 | 0.090 | 5.53 | 0.56 | 1.30 | 200 |
  | Ækasha, 200, the first preset | 2.05 | 0.088 | 3.13 | 0.85 | 1.41 | 60.5 (12, 6, 32; 150) |

  - **The Goal's target is met:** 100 UAL mannequins in the crowd take 0.78 ms of animation and
    skeleton updates on the M2 (2 ms the target), against 2.73 ms without the LOD (−71 %). MPFB
    −65 % (the tuned preset), the sun casting −51 % (the first preset; its shadow pass draws more
    of them, so more are on screen), Ækasha at 200 −57 % (the first preset).
  - **The skeletons were already cheap off screen:** without a LOD only the drawn ones update (0.27
    calls a character a frame), and a held one writes nothing (Phase 3).
  - **The GPU doesn't change:** the rates save CPU only; a held pose is skinned again every draw.
  - The repeat runs of one case differ by up to 15 % (0.747, 0.861, 0.795 ms for the first preset
    on UAL), the M2's clocks from page to page.
- **The cost of opting in** at full rate (`custom`, every instance on screen at rate 1, against
  none): the page bench read 24.3 → 28.9 µs a character (its runs 26.4-28.9), inside its noise;
  in Node (`.cache/p388/lodOptIn.ab.test.ts`, two worlds of 100 test instances, 12 alternating
  rounds of 2,000 frames) 0.53 → 0.63 µs an instance, every round alike: the measure and the gate
  cost about 0.1 µs an instance, 0.4 % of a UAL character's evaluation.
- **The tuning:** every 2nd frame down to 0.08 (the `custom` row) cost 1.5 evaluations a frame
  more on UAL and 1 on MPFB, within the noise, and keeps the quarter rate to the characters under
  about 55 px of a 1080p view. The preset is changed to it (`ANIMATION_LOD_PRESET`: 0.25, 0.08,
  off screen 4). The off-screen rate stays 4: its 73 advanced instances are 18 a frame, about
  0.15 ms.
- **Phase 3's open question, answered: the M2's GPU figure moves against the CPU frame's length.**
  MPFB at 100 on the grid (Phase 3's case), the CPU frame padded by 2.15 ms (Phase 3's gain), in
  four alternating passes of two runs: unpadded GPU 5.94 and 5.99 ms, padded 4.93 and 4.97 ms (the
  CPU frame 7.74 and 7.41 against 9.51 and 9.44). So Phase 3's +0.9 ms was this, not the
  skinning: a shorter CPU frame leaves the GPU more idle time, and the M2 runs it slower. The
  padded animation was 3-6 % faster too (the CPU clock up). **Compare the M2's GPU figures only at
  the same CPU frame.**
- **Checks** (shipping code changed here: the pose-at-once rule, the measure's maths, the preset):
  - `yarn test`: 7,948 passed. Lint and `tsc` (both) are clean.
  - The engine's animation allocates 66 B a frame at 100 in the crowd with the preset (the dev
    server, warm-up 3600), all cold code (`getFilteredClip`, the typed arrays' constructors) and
    `animationSystem`'s once-a-frame: under 1 B a character. With a LOD a character is evaluated
    a third as often, so its cold paths warm up later (115 B at warm-up 1200).
  - `yarn sbp`: 64 budgets within; animation's first download 1.2 kB, unchanged.
    `AnimationEvaluate.js` +2.4 kB gzip against the committed baseline (Phases 2-3's 0.6, the
    LOD code the rest), `AnimationLodApi.js` a new 0.6 kB chunk (section 2).
  - `yarn verify:scenes --only animationShowcase`: 68 of 70 passed; the worker targets' pair again
    (`player workerMsg` at its identical figure, `tentacle workerSab` 0.35 %), the `workerSab`
    configuration whole on a rerun (14 of 14).
  - A Stop hook's `yarn test`, run while the background `yarn sbp` had gathered the production
    data, failed the debugger's tests that read the dev data (`_dbg__AnimationCreateSources`,
    `_dbg__GuessBoneRoles`, `_dbg__AnimationEditorCreate`); they pass on the dev data (17 of 17):
    don't let the hooks' tests overlap `yarn sbp` or a build.
- The logs: `.cache/runs/p388-p4s3-*.log`, the results `.cache/bench/p388-p4s3-*.json`, the
  scripts `.cache/p388/p4s3Bench.sh` and `p4s3Bench2.sh`.

### Phase 5: Bone LOD and the MPFB human's distant level — done

**Section 1: bone LOD.**

- The levels' `drop` (D11), resolved per instance at the attach or when the def changes, into the
  base layer's list. The layers' lists are intersected with it.
- Tests: dropped bones hold their pose and follow their parents.
- **Checks:** `yarn test`, the bench (`crowd`, `mpfb` and `ual`), `yarn sbp`,
  `yarn verify:scenes --only animationShowcase`. Stop.

As built (section 1, 2026-12-23; the M2):

- **The def:** `AnimationLodLevel.drop?: readonly AnimationLodDropEntry[]` (public, on the entry).
  An entry is a Bone mask entry with `weight` optional: over 0, the default 1, drops; 0 keeps
  what an earlier entry dropped. That's how the face is written: `[{ role: 'HEAD' }, { role:
  'HEAD', children: false, weight: 0 }]`. `getAnimationLodProblem` checks each entry's shape. The
  schema (`CharacterSchema.ts`) takes `role` as a string, since character's schema can't take
  animation's role list. A name that isn't a role is warned at the resolve, and
  `AnimationSceneSpawn.ts` casts the asset's def.
- **The preset:** levels 1 and 2 share one `drop`: the ten fingers' first bones with their
  children, the eight twist roles without children, and the head's children. (Section 2 moved it
  to level 2 alone.)
- **The resolve:** `AnimationLod.ts`' `ResolvedAnimationLod.drops` holds each level's drop as a
  mask, one object per `drop` array, with `hasDrops`. `BoneLists.ts` resolves them on the
  instance's roles when a def with drops first applies (`createLodBones`, cached per rig, role map
  and drop).
  - A role the role map lacks drops nothing and isn't warned, so the preset serves UAL, which has
    no twist roles. A name that isn't a role, or a bone the rig lacks, is warned once.
  - Kept whatever the drop says: every bone of a pose modifier's chain (a modifier writes the pose
    in place, so a held bone would take its turn again each frame), and every ancestor of a bone a
    `MESH` layer still poses.
  - `AnimGraphInstance` gained `fullBones` (the lists without a drop), `lodBones` (per level;
    levels sharing a drop share the lists; a list the drop leaves whole is kept as it is),
    `lodBonesFor` and `needsFullBones`.
- **The swap:** `updateLodBones`, at the start of each posing `evaluate` (not an off-screen
  advance), puts the level's lists on the layers.
  - **Every bone is posed once** (`needsFullBones`) at a settle, at the first pose after an
    off-screen advance and after a clip set's swap. So a dropped bone holds a pose of now: never
    the rest pose for an instance spawned far away, never one from before it went off screen.
  - `updateBoneLists` (the attach, the swap) first puts the full lists back, so its "taken in"
    history fill doesn't see a LOD-dropped bone as new. It then makes `fullBones` again and drops
    `lodBones`.
  - **No history copy for a bone taken back:** a layer's `previous` and `beforePrevious` are
    copied whole each frame, so they already hold its held pose, and a `FROZEN` switch copies
    `previous` whole. A copy written first was removed as redundant.
  - A clip player's instance ignores `drop`: it has no lists.
- **The debugger:** the Animation section's LOD row adds "· 30 bones held" (the base list against
  its full one).
- **The lists on the toolkit graph at levels 1-2** (bones; whole → dropped):

  | Layer | UAL (65) | MPFB (164) |
  | --- | ---: | ---: |
  | `base`, `impact` | 53 → 23 | 75 → 45, 63 → 33 |
  | `upper`, `aim` | 45 → 15 | 63 → 33 |
  | `upperOneHand`, `gesture` | 26 → 11 | 37 → 22 |
  | `breath`, `hit` | 7 → 7 | 11 → 11 |

  The 30 bones are the fingers on both models. MPFB's twist bones stay: its leg twists are in the
  foot modifiers' chains and its arm twists are ancestors of the `MESH` upper layers' arms. Its
  face is in no list already (Phase 2: no clip tracks it). So the preset's twist and face drops
  serve other rigs.
- **Tests:** `graph/BoneListsLod.test.ts` (11):
  - a dropped bone holds its pose while the whole twin's goes back to rest, its world matrix its
    parent's × its held local one, and the other bones the twin's exactly;
  - back at level 0, the pose equals the twin's from the first frame;
  - full detail when new far away, at a settle, at the first pose after an off-screen advance and
    after a clip set's swap;
  - a stride warp's chain and a `MESH` layer's ancestor kept;
  - a weight-0 entry; levels sharing a drop sharing their lists;
  - the warnings; no drop, no lists; `getAnimationLodProblem`'s refusals; the preset.

  A mutation check fails each rule's tests (no full detail: 4 tests; no chain kept: 1; no
  ancestor kept: 1). Also `CharacterSchema.test.ts` (the drop's schema; the Phase 4 case refusing
  `drop` removed) and `_dbg__AnimationSection.test.ts` (the held row).
- **The figures:**
  - **The evaluation in Node** (`.cache/p388/boneLodTime.ab.test.ts`: Phase 2's timing script,
    both worlds with a one-level full-rate def, one dropping the preset's bones, 12 alternating
    rounds; `.cache/runs/p388-p5s1-nodeAB.log`): UAL 25.7 → 21.4 µs a character (−17 %), MPFB
    33.8 → 27.6 (−18 %). Every round agrees.
  - **The page bench** (the bench build, the crowd at 100, three runs; `custom` is the preset's
    bands without the drop; `.cache/p388/p5s1Bench.sh`, `.cache/runs/p388-p5s1-crowd.log`):

    | 100 in the crowd | Anim ms | Skeletons ms | CPU frame ms | Render submit ms | GPU ms |
    | --- | ---: | ---: | ---: | ---: | ---: |
    | UAL, none | 2.44 | 0.044 | 3.27 | 0.64 | 1.69 |
    | UAL, the preset (drops) | 0.843 | 0.032 | 1.80 | 0.73 | 1.68 |
    | UAL, the preset's bands, no drop | 1.007 (runs 7.7-15.8 µs a character) | 0.043 | 1.88 | 0.69 | 1.76 |
    | MPFB, none | 3.22 | 0.114 | 5.34 | 1.95 | 2.45 |
    | MPFB, the preset (drops) | 0.995 | 0.086 | 3.84 | 2.61 | 2.50 |
    | MPFB, the preset's bands, no drop | 1.013 | 0.085 | 3.81 | 2.57 | 2.50 |

  - **The page bench can't resolve it, and shouldn't be able to:** with the rates, only 6.5
    instances a frame are posed at levels 1-2 on UAL (9 every 2nd frame, 8 every 4th) and 7.5 on
    MPFB; the 73 off screen don't sample. At Node's saving (4.3 and 6.2 µs), that's 0.03 ms on
    UAL and 0.05 on MPFB, of the crowd's 0.8-1.0 ms.
    UAL's 0.16 ms gap is the noise of one `custom` run (15.8 µs).
  - Bone LOD pays where many characters are posed at levels 1-2: a denser mid-distance crowd, or
    a def with drops at rate 1.
  - **Allocation** (the dev server, the preset, warm-up 1200): 88 B a frame at 100, all cold code
    (`requestSwitch`, a clip's first `getFilteredClip` per list, the typed arrays' constructors).
    Phase 4 measured 115 B at this warm-up.
- **Checks:**
  - `yarn test`: 7,960 passed. Lint, `tsc` (both) and the docs ratchet are clean. The gather
    regenerated `.schemas/character.schema.json` and `scene.schema.json` (the `drop`).
  - `yarn sbp`: 64 budgets within; animation's first download 1.2 kB, unchanged. Against Phase
    4's run: `AnimGraphRuntime.js` 36.3 → 36.9 kB gzip (the drop's resolve and the swap),
    `AnimationLodApi.js` 0.6 → 0.8 (the drop's check and the preset's list),
    `AnimationEvaluate.js` 9.2 → 9.3.
  - `yarn verify:scenes --only animationShowcase`: 67 of 70 passed, every `MAIN_THREAD` run with
    `main`'s character path hash. All the failures are worker targets':
    - `player workerMsg` at its known figure (`main` fails it too).
    - `mpfbHuman workerSab` failed in the first 3 branch runs at one figure (mean 0.679,
      1.07 %), then passed in the next 2 (the section's commit, 3c56a97c), and passed on the
      commit before with the changes stashed: the worker targets' flake. The diff was whole poses
      shifted on nearly every clip-player character of its row and the horse row (a frame's time
      offset), on the clip player's path, which this section doesn't touch.
    - Others moved from run to run (`horse workerMsg`, `arm workerMsg`, `aekashaMannequin
      workerSab`, `player workerSab`): the worker targets' flake Phases 2-4 saw.
  - The logs: `.cache/runs/p388-p5s1-*.log`.

**Section 2: the look.**

- The view mode on `mpfbHuman` and `ualMannequin` at each level's switch distance: no snap, no
  visible hold.
- **Checks:** screenshots. Stop.

As built (section 2, 2026-12-23; the M2):

- **The screenshots can't be compared page to page.** The view mode's dolly was shot five times
  (`.cache/p388/p5s2Look.sh`; `.cache/p388/p5-<ual|mpfb>-<drop|whole>/`, a shot every 60 frames
  and 8-frame bursts, no console error or warning). The control, the no-drop run shot twice,
  differed on every character in every shot: the frames a page runs before the bench's probe
  takes over vary, so its animation time does too. A pixel A/B of the drops was meaningless.
- **So the look was measured on the poses** (`.cache/p388/boneLodLook.ab.test.ts`; the log
  `.cache/runs/p388-p5s2-poseAB.log`):
  - Two worlds of the real models on the toolkit graph, 30 instances, 40 s, driven alike: the
    bench's groups, each instance changing group every 6 s (stance changes at every distance),
    the hits.
  - Each instance walks out from a 50° main camera, 4 m to 50 m and back over 20 s, crossing both
    switches.
  - One world on the preset's bands with its drops, the other without; both at rate 1, so the
    drops' look alone.
  - Each frame, a dropped bone's world gap to its twin: the hold. The gap the frame before it's
    posed again: the snap. Both in px of a 1080p view at the distance.
  - The bones the drop keeps (not a dropped one nor one under it) were the same in both, exactly.
- **The figures** (UAL / MPFB):

  | Drops from | Hold p95 | Hold p99 | Hold max | Snap max |
  | --- | ---: | ---: | ---: | ---: |
  | level 1 (about 12 m, section 1's preset) | 6.2 / 5.2 px | 9.3 / 7.8 | 11.8 / 10.0 | 11.9 / 10.1 |
  | level 1, every bone every 4th pose | 0 / 0 | 0.5 / 0.4 | 4.1 / 3.0 | — |
  | level 1, every 8th pose | 0 / 0 | 1.1 / 0.9 | 8.0 / 5.7 (a refresh's step) | 0.02 |
  | level 1, every 16th pose | 0 / 0 | 2.2 / 1.7 | 8.3 / 6.3 (a refresh's step) | 0.6 / 0.5 |
  | **level 2 (about 37 m)** | 2.6 / 2.2 | 2.9 / 2.4 | 3.0 / 2.6 | 3.0 / 2.6 |
  | level 2, every 8th pose | 0 / 0 | 0.8 / 0.7 | 2.8 / 2.0 | 2.8 / 2.0 |

  - Half the frames a held finger is exact: the clips' finger tracks are constant holds. The gap
    comes from a change made while far, a stance change above all: a pistol drawn at 12 m left an
    open hand against the grip, 9.6 cm at a fingertip. At 12 m a character is about 160 px tall:
    a 10-12 px snap at the switch back is visible to someone watching hands. That failed "no
    snap, no visible hold".
  - A refresh (every bone every Nth pose) cuts the tail but leaves the worst case as steps of
    several px unless frequent.
  - At 37 m (a character about 50 px tall) the worst is 3 px.
- **Decided at this stop (the user's call, on the recommendation): the preset drops at level 2
  alone, no refresh.** `ANIMATION_LOD_PRESET`'s level 1 has no `drop`; D11's hold is unchanged. An app whose
  crowd is dense at middle distance can drop at level 1 in its own def, at the cost above. The
  refresh was measured with a temporary knob, since removed.
- **What bone LOD saves with the preset now:** in the bench's crowd, level 2's 8 instances at
  rate 4 are 2 poses a frame, about 0.01 ms. Its value is a def's that drops nearer, or a game
  with many characters far away and posed every frame.
- **Checks:** `yarn test` (the preset's test moved to the last level), lint, `tsc`; the shots
  above; the pose A/B.

**Section 3: the MPFB human's distant level** (in at Phase 1's stop, the user's call: its 7
draws a character cost the render submit 65 µs, 120 with the shadow, against its 39 µs of
animation).

- `buildMpfbHuman.py` gains the level, in a background Blender as the human itself is (no MCP):
  - the mesh decimated to about 6k triangles (to be tuned by the look);
  - its 7 materials baked into one atlas texture, one material and one primitive;
  - the same skin (the joints and their order), so its skin indices are the base's;
  - exported in the same GLB as a second skinned mesh, named `<mesh>__lod1`.
- `yarn assets --only mpfbHuman`, with the import's download budget raised by the level and its
  atlas, stated in the commit.
- **Checks:** the GLB's level in `yarn verify:blender`'s way (Node reads it as the import does),
  the asset's sizes. Stop.

As built (section 3, 2026-12-23; the M2):

- **The Mac's Blender** (the user's call at this section's start: the plan's route, MPFB too):
  - **Blender:** 5.3.1 (the human's was built in 5.3), the official macOS arm64 build
    (download.blender.org, its SHA-256 checked), in `~/Applications/Blender 5.3.app`. The user's
    Blender 3.4.1 in `/Applications` is untouched; Homebrew was too old for macOS 26.5.
  - **MPFB 2.0.18:** from extensions.blender.org, its SHA-256 the platform's, installed with
    `blender --command extension install-file -r blender_org` (the script enables
    `bl_ext.blender_org.mpfb`).
  - **Its CC0 system assets pack:** `makehuman_system_assets_cc0.zip`, data only, no published
    checksum. It was checked by MPFB's `check_asset_pack_zip` and extracted into MPFB's user data
    as its "Load pack from zip" does.
  - `findBlender` knows no macOS app paths: commands that need it take `AEK_BLENDER`.
- **The Mac rebuilds the same human up to float rounding:**
  - The mesh (positions, normals, UVs, joints, weights) is exact against the PC's GLB.
  - The bones' rest transforms differ by at most 1.8e-6 (a scale of 0.99999994 written where the
    PC's left it out), the inverse binds by at most 3.4e-6.
  - The four JPEGs differ by a header byte each.
  - The GLB is re-exported whole with its level, so that rounding comes with it.
- **The level** (`buildMpfbHuman.py`'s `make_level`, run by the `human` output, exported in the
  same GLB):
  - **The mesh:** `MpfbHuman__lod1`, a copy of the joined mesh on the same armature (one skin:
    the exporter writes one per armature), without the lash and brow cards.
  - **The atlas:** `mpfbHuman_lod1_atlas`, 1024 × 768 PNG. The five parts' base colours are in
    tiles (`LEVEL_TILES`: skin and clothes 512 on the first row; hair, shoes and eyes 256 below),
    each inset 4 px with its edge pixels filling the border. Every part's UVs lay in 0-1, so the
    UVs move into their tile exactly, with no bake. No normal maps.
  - **The material:** `mpfbHuman_lod1`, its alpha cut out (only the hair's tile keeps alpha),
    double-sided (the hair's cards), roughness 0.65.
  - **The decimation:** COLLAPSE to `LEVEL_TRIANGLES` (6000), X symmetry. A vertex group keeps
    the vertices on UV seams, on open edges and the eyes'. The first build without it left a
    triangle across another tile (a dark patch on the forearm), and the face over the eyes.
  - **The result:** 5,998 triangles, 3,362 vertices in Blender (4,456 on the GPU: the seams
    split), 1 material.
- **The look** (Workbench, front, side and back against the base: `.cache/p388/mpfbLevel/`,
  `pair_*.png`, `zooms.png`): the silhouette, the clothes and the hair hold. The face shades a
  little flatter and has no brows, which shows only close up. The level is for a distance.
- **The GLB as the import reads it** (`.cache/p388/mpfbLevel.ab.test.ts`, the engine's
  extraction; `.cache/runs/p388-p5s3-glb.log`):
  - One skin of 164 joints, both mesh nodes on it, the joints in HEAD's order by name.
  - The base's seven primitives unchanged.
  - The level: one primitive in `mpfbHuman_lod1` (`MASK`, double-sided), joints within range,
    weights summing to 1. The extraction lists it as the skin's 8th primitive.
  - **So until section 4 the spawn makes a `SkinnedMesh` of it too, drawn over the base:** don't
    commit this section without section 4.
- **The asset** (`yarn assets --only mpfbHuman`, then a whole run to prune the stale outputs):
  1.261 → 1.425 MB, the atlas 83 kB (ETC1S with alpha) and about 81 kB of geometry. The base's
  textures encode to HEAD's sizes. The budget is raised from 1.3 to 1.5 MB
  (`mpfbHuman.importedAsset.json`, whose description names the level).
- **Note:** a Vite dev server on port 8096, running since Monday and not this session's, watches
  the sources. Its plugin encoded a rebuild before the pipeline ran (reverted, the whole run
  pruned it).

**Section 4: the import and the swap.**

- The extraction pairs a skinned `__lod<n>` primitive with the base on the same skin. The spawn
  makes no mesh of it, but registers it as the base's level, with its skinned bounding sphere
  (`getSkinnedBoundingSphere` per level).
- The LOD apply swaps a `SkinnedMesh`'s geometry and material without a fade (LOD chains already
  skip skinned meshes' fades), its skeleton and bind kept.
- The level reaches an app as a `LodDef` on the base: `setMeshLod`, or the spawn's `lod`, with a
  level material (the atlas's).
- Tests: the pairing, the swap keeping the skeleton, the bounds per level, and the refusals (a
  level on another skin, or of another bone count).
- The bench: `mpfb` with the level forced, the draws and the render submit against Phase 1's.
- **Checks:** `yarn test`, the bench, `yarn sbp`, `yarn verify:scenes --only animationShowcase`.
  Stop.

As built (section 4, 2026-12-23; the M2):

- **Not a swap on the base, for two facts the plan missed:**
  - **The base is seven meshes:** a mesh of seven primitives spawns a `SkinnedMesh` per
    primitive, and the level is one. A geometry swap on "the base" would swap one and hide six.
  - **The shipped GLB has two skins.** Section 3 checked the source GLB only (one skin). The
    asset pipeline's `quantize()` puts each mesh's dequantization in its own skin's inverse
    binds, so the output has two skins on the same 164 joints
    (`.cache/runs/p388-p5s4-glb.log`, section 3's script on the output). The plan's refusal "a
    level on another skin" would refuse every quantized level, and "its skeleton and bind kept"
    can't hold: the level needs its own skin's inverse binds.
  - **So the level is a skinned mesh of its own,** spawned beside the base's on its own skin's
    skeleton over the instance's bones (the spawn already makes a skeleton per skin), hidden
    until a LOD on the instance's **root** shows its level in the base's place.
- **The extraction** (`AnimationGLTF.ts`' `pairMeshLevels`): `TransferableAnimation.primitiveLevels`
  (0 a base's or a mesh without levels, `n` a `<base>__lod<n>`, -1 refused) and
  `primitiveLevelGroups` (a base and its levels share one). Both are optional (a hand-made
  extraction has none) and transferred. The name is the mesh's, else the node's.
  - Refused, warned and never spawned: no skinned base of that name, a level outside 1-127, a
    skin whose joints aren't the base's (another count, or another order).
  - A static mesh named `x__lod1` is a plain mesh, as before.
- **The spawn:**
  - `SpawnImported.ts` leaves a refused level out (`toSpawnNodes`' `isLeftOut`).
  - The level's skinned mesh is made like the base's: its `meshProps` entry by geometry id gives
    its material (an atlas's), its bounding sphere is its own skin's.
  - `AnimationMeshLevels.ts` (new, in the spawn's chunk) hides it by `TAG_LOD_CULLED` before any
    frame, reconciling the visibility itself: without `lod()` the tag has no hooks.
  - `AnimationData.meshLevels` (`@internal`) holds per mesh its `first` and `last` level, the
    level-0 meshes' merged sphere, the level shown and each LOD level's `castShadow`.
  - `restHeight` is the base's (the level's top doesn't move the mount's fit).
  - `skinFrame` is the first level-0 mesh.
  - Phase 4's significance sphere is the level-0 meshes' (`AnimationLod.ts`). The level's mesh is
    stamped (drawn: on screen) but not measured.
- **The swap: a LOD target on `ANIMATION`** (`animationMeshLodTarget`, registered by the first
  animated spawn, so the install's budget doesn't move):
  - `resolveLevels`: one resolved level per def level; the meshes' `castShadow` as they are then;
    a level's `geo` / `mat` warned and ignored.
  - `applyLevel(n)`: shows each mesh whose range holds `n` and hides the rest, at once (no
    `setFade`). A level's `castShadow` (else the level above's, else as when the LOD was set) goes
    on the meshes it shows.
  - The LOD cull puts `TAG_LOD_CULLED` on the root, which hides it, so its graph isn't evaluated
    either (the hidden rule).
  - An import without levels can take the LOD too: it only culls then.
- **The LOD feature:** `LodTarget.measure?` (new, optional): the world centre and radius each
  frame, in place of the `Transform`'s position and level 0's geometry radius (a quantized skinned
  geometry's radius is in the quantized space). A target with it sets `LodData.radius` itself.
  `measureEntity` (`LodMeasure.ts`) takes the world and returns the world radius; its three
  callers multiplied the scale by `radius` anyway.
- **How an app reaches it:** `setMeshLod(animationEntityId, def)` (its JSDoc names the root), or
  `SpawnImportedParams.lod` (public: a LOD on the root right after the instance spawn). No JSON
  route yet: a character asset's or a scene spawn's `lod` is Phase 7's to note as a follow-up.
- **Tests:**
  - `AnimationGLTF.test.ts`' new block (3), on a GLB the pipeline encodes: the pairing; the
    level's own skin on its base's joints, skinning as three does at rest and in a pose; the four
    refusals with their warnings.
  - `AnimationMeshLevels.test.ts` (new, 9):
    - the spawn: its own skeleton over the same bones, its material, hidden before any frame, its
      own bounds, the rest height, the sphere and the skin frame the base's;
    - through `lod()`'s selection: the swap both ways at once, the measure, a level's
      `castShadow`, the cull and the LOD's removal, the warning, an import without levels.
  - The transfer test's buffer count (14 → 16).
  - A mutation check fails a test for each rule: no hide at the spawn, no `measure`, the level in
    the rest height, a refused level spawned, no `castShadow`, no joint order check.
- **The bench:**
  - `--mesh-levels 0,1` (toolkit path, a case each): a LOD on each root whose every screen size
    picks that level.
  - The toolkit table gains a Draws column.
  - `animationBenchTables.ts` would have passed 800 lines (D1), so its trace and heap-profile
    readers moved to `animationBenchProfiles.ts`.
  - Tests: `animationBenchTables.test.ts`' mesh-level case.
- **The figures** (the bench build, the toolkit graph on the grid at 100 MPFB humans, three runs,
  the median; `.cache/p388/p5s4Bench.sh`, `.cache/runs/p388-p5s4-{grid,shadow}.log`):

  | 100 MPFB | Draws | Render submit ms | CPU frame ms | GPU ms | Anim µs a character |
  | --- | ---: | ---: | ---: | ---: | ---: |
  | the base | 702 | 6.15 | 9.72 | 5.90 | 32.7 |
  | level 1 | 102 | 1.63 | 5.21 | 2.40 | 31.8 |
  | the base, the sun's shadow | 1,397 | 13.32 | 17.56 | 13.09 | 39.3 |
  | level 1, the sun's shadow | 205 | 2.73 | 6.79 | 7.14 | 36.6 |

  - **The base is Phase 1's** (702 and 1,397 draws; the submit was 6.48 and 12.02 ms then).
  - **The level takes 45 µs a character off the render submit, 106 with the shadow** (Phase 1's
    estimate: about 55). The CPU frame falls 46 % and 61 %.
  - **The GPU falls too,** 5.90 → 2.40 ms and 13.09 → 7.14: the level's 6k triangles against the
    base's 32k, skinned again in each shadow pass. Phase 1 put the levels in for the draws, not
    the GPU.
  - The animation doesn't change (the level is drawn, not evaluated). The skeleton updates stay
    one a character: the base's skeleton isn't drawn at level 1, the level's is.
- **Checks:**
  - `yarn test`: 7,972 passed, plus the bench's 64. Lint, `tsc` (both) and the docs ratchet are
    clean.
  - `yarn sbp`: every budget within; animation's first download 1.2 kB, unchanged.
  - `yarn verify:scenes --only animationShowcase`: 55 of 70 passed. Every snapshot passed, the
    `mpfbHuman` rows on all three worker targets included: the baselines are `main`'s, before
    section 3's level, so the level stays hidden and section 3's double draw is gone.
    - `player workerMsg` at its known figure (1.07 %; `main` fails it too).
    - The 14 `debugger` runs: the Animation tab's shot, the same 0.12 % on every row. The diff is
      the entity ids after the MPFB human's, each one higher: its level is one more mesh entity.
      Expected; the local baselines need `--update` for that shot.
  - The logs: `.cache/runs/p388-p5s4-*.log`.

### Phase 6: The worker spike — done

**Section 1:** the spike (D14), a bench path `worker-spike` with its worker module in the bench
scene's folder: N instances' bindings and graphs built in the worker from the same data, Facts
posted each frame, poses in a `SharedArrayBuffer` copied into `worldMatrices`. Its figures at 100
and 200 on `ual`. Stop.

As built (section 1, 2026-12-23; the M2):

- **The worker** (`animationBenchSpikeWorker.ts`, the entry; `animationBenchSpikeWorkerRun.ts`,
  its work, `import()`ed with the first message):
  - It builds the `toolkit` path's characters headless, as p388's Node A/Bs do. The GLBs come
    from the dev data's URLs through three's loader (KTX2 stood in) and the engine's extraction.
    It makes one instance per character with no mesh in an `ECSWorld` of its own.
  - It attaches the toolkit graph from the gathered definitions the main thread posts: the
    graph, the locomotion and pistol sets, and the rig's roles. Then the script's steady Facts.
  - Each request: the Facts set (the `toolkit` driver's calls), `animationSystem` (the whole
    evaluation, the bones' matrices included), every `worldMatrices` and presentation written
    into a triple buffer's back slot, published.
  - It waits with `Atomics.waitAsync`, so its event loop turns between frames. A request found
    passed is skipped and counted: it evaluates the newest, by the clock's difference.
- **The main thread** (`animationBenchWorkerSpike.ts`):
  - It spawns the same characters with no graph, so to the engine they're idle clip player
    instances, each with a presentation at the root's origin for the drift.
  - **Drive** (the `toolkit` driver's slot): the script's Facts as values into the shared memory
    (`writeToolkitFactValues`, beside `writeToolkitFacts`), the clock, the request counted up and
    notified.
  - **Read-back** (right after, before the engine's system): the newest published slot's
    matrices copied into each instance, `matricesVersion` counted up (the skin write at the
    draw), a changed presentation marked dirty.
  - The shared memory's layout is `animationBenchSpikeLayout.ts`.
  - The worker evaluates every character every frame: no animation LOD (the significance would
    be the main thread's to measure and post).
- **Found, worked around in the bench:**
  - **The engine's evaluator can't load in a worker on the dev server:** `AnimationEvaluate` →
    `AnimGraphSceneData` → `kernel/scene/Scene.ts` → `debug/DebuggerGUI.ts` → the UI kit's
    `Toaster.ts`, whose stylesheet the dev server injects through `document`.
  - The worker's entry puts a stand-in `document` (what Vite's `updateStyle` calls) before its
    `import()`. Moving evaluation into a worker for real needs that chain cut: the evaluator
    reaches the debugger's toaster through the scene module.
- **The rules bent, both scoped to the bench:**
  - The work module imports the engine's internals: a file-level `eslint-disable
    import/no-restricted-paths` with its reason. A debug scene's code: no production data has it.
  - The entry is the fourth worker entry `moduleSideEffects.test.ts` exempts (and
    `devTools/verify/CLAUDE.md` says so).
- **The tool:**
  - `--paths worker-spike` (in `TOOLKIT_PATHS`, never a LOD case).
  - The probe's figures: `workerMs`, `workerAnimMs`, `latencyFrames`, `freshPoses`,
    `workerSkips`.
  - `formatWorkerSpikeTable`: each toolkit case's main-thread animation (drive + evaluation or
    read-back + skeletons) beside the worker's frame.
  - Tests in both test files (66).
- **The look** (`.cache/p388/spikeShots.ts`, 12 on the grid, shots after 60, 240 and 480 frames;
  `.cache/p388/spike/pair-*.png`): the same groups do the same things on both paths. No console
  error or warning.
- **Allocation** (the dev server, 100, warm-up 1200): the engine's animation 9 B a frame, the
  spike's own driver about 13. The read-back's first version made a view per character per frame
  (`subarray`); the views are made once now.
- **The figures** (the bench build, three runs, the medians; ms a frame; "main-thread animation"
  is drive + anim + read-back + skeletons; `.cache/p388/p6s1Bench.sh`,
  `.cache/runs/p388-p6s1-*.log`, `.cache/bench/p388-p6s1-*.json`):

  | UAL | Drive | Anim | Read-back | Skeletons | Main-thread animation | Worker frame mean / p90 | CPU frame | Render submit | GPU |
  | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
  | 100, crowd, main, none | 0.047 | 2.497 | | 0.046 | 2.589 | | 3.38 | 0.68 | 1.73 |
  | 100, crowd, main, preset | 0.045 | 0.785 | | 0.030 | 0.860 | | 1.65 | 0.65 | 1.69 |
  | 100, crowd, worker | 0.016 | 0.012 | 0.105 | 0.092 | 0.225 | 4.28 / 4.80 | 1.23 | 0.95 | 1.72 |
  | 200, crowd, main, none | 0.093 | 5.456 | | 0.089 | 5.638 | | 6.94 | 1.18 | 2.16 |
  | **200, crowd, main, preset** | 0.075 | 1.934 | | 0.086 | **2.095** | | 3.50 | 1.33 | 2.34 |
  | **200, crowd, worker** | 0.015 | 0.016 | 0.132 | 0.111 | **0.275** | 5.85 / 6.15 | 1.43 | 1.13 | 2.15 |
  | 200, crowd, worker, pad 2.1 | 0.020 | 0.027 | 0.173 | 0.093 | 0.313 | 7.78 / 10.57 | 3.75 | 1.21 | 2.16 |
  | 100, grid, main | 0.033 | 2.850 | | 0.211 | 3.093 | | 4.60 | 1.62 | 3.39 |
  | 100, grid, worker | 0.016 | 0.012 | 0.082 | 0.328 | 0.439 | 4.17 / 4.64 | 2.67 | 2.42 | 3.39 |
  | 100, grid, worker, pad 1.9 | 0.013 | 0.016 | 0.088 | 0.183 | 0.299 | 2.87 / 3.22 | 3.83 | 1.65 | 3.32 |
  | 200, grid, main | 0.050 | 4.199 | | 0.298 | 4.547 | | 6.60 | 2.24 | 5.35 |
  | 200, grid, worker | 0.016 | 0.020 | 0.130 | 0.407 | 0.572 | 5.55 / 5.91 | 3.43 | 3.12 | 5.24 |

  - **The worker keeps up at every case:** a frame of latency, new poses every frame (0.99 at the
    padded 200), no request skipped.
  - **It evaluates as fast as the main thread:** 27-29 µs a character at full rate against the
    main thread's 21-28.
  - **D14's case, 200 in the crowd after the rates:** the main thread's animation goes from 2.10
    to 0.28 ms (0.31 at the same CPU frame), **a saving of 1.78-1.82 ms against the 2 ms bar**.
    The CPU frame falls 3.50 → 1.43 ms (2.07), but part of that is the M2's clocks (below).
    At 100 in the crowd the saving is 0.64 ms. Without the rates it's 2.8 ms (grid 100, at the
    same clocks) to 5.4 (crowd 200).
  - **The worker path's render submit and skin writes read slower (grid 100: 1.62 → 2.42 ms,
    0.21 → 0.33), and it's the M2's clocks:** padded back to the main path's CPU frame they're
    the main path's (1.65, 0.18). Phase 4's finding again, here on the CPU: a shorter main-thread
    frame runs slower. So the savings are read at the same CPU frame, or on the animation bracket
    alone.
  - **The worker's own frame swings with the main thread's load:** at 200 in the crowd 5.85 ms
    unpadded, 7.78 (p90 10.57) with the main thread busy-waiting. Where macOS puts the worker
    moves it by a third.
  - What the spike leaves out, for section 2's verdict:
    - the rates in the worker (with them its frame would be about a third);
    - bodies (the character fact source runs on the main thread; its Facts would be posted);
    - `FOOT_IK`'s floor ray (a physics query);
    - events, notifies and actions told back to the main thread a frame late;
    - bone sockets and `getBoneWorldMatrix` reading a frame-old pose;
    - the scene module chain above.
- **Checks:** `yarn test` (7,975 passed), `tsc` (both), lint. No shipping code changed (`yarn sbp`
  and `verify:scenes` not run: the bench scene is debug data, and the engine is untouched).

**Section 2:** the verdict written here, and, if it holds, a stub plan (`p42x` or under p420) with
the figures. Stop.

As built (section 2, 2026-12-23): **the verdict: no plan now.**

- **The bar isn't met:** at 200 UAL mannequins in the crowd after the rates, the worker saves the
  main thread 1.78-1.82 ms a frame (2.10 → 0.28-0.31 ms), against D14's 2 ms. It's close, and the
  spike's saving is its best case. Everything it leaves out would add main-thread work or a
  frame's delay:
  - the character fact source's Facts posted from the bodies;
  - `FOOT_IK`'s floor ray, a physics query the worker can't make;
  - the events, notifies and actions told back a frame late;
  - bone sockets and `getBoneWorldMatrix` reading a frame-old pose.
- **The rates do most of it without those costs:** the preset and bone LOD take 200 in the
  crowd from 5.64 to 2.10 ms on the main thread (−63 %), with no latency, every event in its
  frame and one copy of the scene's data. The worker would take the last 1.8 ms, at the price of
  a frame of latency on every pose and a second runtime with its own instances.
- **Where it would pay:** it scales. The main thread keeps about 0.14 ms per 100 characters (the
  Facts, the read-back), and the worker evaluates as fast as the main thread with no frame
  skipped up to 200 (5.9 ms of its 16.7). So the bar is crossed once the animation after the rates
  passes about 2.3 ms on the M2:
  - a denser crowd near the camera (more characters at full rate than the bench's 12);
  - the MPFB human at 200 (its crowd at 100 was 1.01 ms with the preset);
  - an app that can't use the rates (every character on screen and near: grid 100 saves 2.8 ms).
- **What a plan would have to solve first, found by the spike:**
  - The evaluator's import chain reaches the debugger and the UI kit: `AnimationEvaluate` →
    `AnimGraphSceneData` → `kernel/scene/Scene.ts` → `debug/DebuggerGUI.ts` → `Toaster.ts` and
    its stylesheet. A worker can't load it on the dev server without a stand-in `document`.
  - The rates in the worker: the significance is measured on the main thread and posted.
  - Bodies: the fact source's inputs posted each step, and `FOOT_IK`'s ray answered.
  - Events, notifies and actions told back, a frame late, in the `FRAME` domain.
  - The M2's clocks: a shorter main-thread frame runs slower (the render submit +50 % unpadded),
    so a worker's saving is read at the same CPU frame.
- **Kept:** the `worker-spike` path, as `eval-direct` is (D14: bench code, not shipped), so the
  question can be measured again on a heavier crowd or another device.
- **Phase 7** writes the follow-up above into `p990_follow-ups-from-done-plans.md` (the condition,
  the figures and the list), and p420's hand-off names it for the `CROWD` tier's alternative.

### Phase 7: Hub, docs and versions — done

- **The Hub's Animation page:** "What it costs" becomes Performance, with the M2's tables, the
  split, and the LOD def with the preset and how to opt in (an `aek:covers` for any new `##`
  section in `animation/CLAUDE.md`). The Characters page gets a line on a player's `'NONE'`.
- **Docs:**
  - `animation/CLAUDE.md`: What loads when, The frame (the gate), No allocation, Measured, and a
    section for animation LOD. (Phase 5 section 4 already wrote the mesh levels into Animated
    imports: Mesh levels, A distant level; and `lod/CLAUDE.md`'s targets with `measure`.)
  - The Hub: the mesh levels (the spawn's `lod`, `setMeshLod` on an instance's root, a level's
    material by `meshProps`) on the Animation page's Performance section, and the asset
    optimization guide's Skins and animations (a skinned `<mesh>__lod<n>` from Blender).
  - Follow-ups into `p990_follow-ups-from-done-plans.md`: a JSON route for an instance's mesh
    LOD (a character asset's visual or a scene spawn's `lod`); the worker evaluation (Phase 6
    section 2's verdict: when it would pay, its figures, and what a plan solves first).
  - The root `CLAUDE.md`'s bench line: `--paths worker-spike` too.
  - The root `CLAUDE.md`: the bench's new flags (`--lod`, `--lod-def`, `--pad-ms`,
    `--mesh-levels`), and `animation()`'s line.
  - `readme.md`, if its Features list names animation's performance.
- **Plans:** p420's hand-off (D17), p389's figures pointer, p380's Branches and PRs and its risk 6,
  and the follow-ups into `p990_follow-ups-from-done-plans.md`.
- **Versions:** an engine minor (6.51.0 → 6.52.0), toolkit unchanged unless the toolkit graph or
  a character asset gets a `lod`, an app minor (the bench scene; 1.53.0 → 1.54.0), the
  `CHANGELOG.md` entry, `yarn checkVersions --against main`, and the plan marked done.
- **Checks:** `yarn hub:build`, `yarn test`, `yarn verify:baselines`. The PR: this branch into
  `main` (p380's Branches and PRs).

As built (2026-12-23; the phase split into three sections at its start: 1 the animation notes and
the Animation page, 2 the other docs and the plans, 3 versions and marking the plan done):

- **Section 1** (commit 904f022a): `animation/CLAUDE.md`'s `## Animation LOD` (the bullet under
  The evaluator and the clip player moved into a section of its own: the def and where it's set,
  the preset, the significance, the gate, held and advanced, bone LOD, the debugger, the tests, the
  crowd's Measured table, Not a worker, the bench), The frame's gate line, What loads when's sizes
  (2026-12-23's `yarn sbp`), No allocation's LOD measure, the graph's Measured on the M2. The Hub's
  Animation page: What it costs became `## Performance` (What a character costs, Animation LOD, A
  distant mesh level, On a fast desktop: the PC's older tables kept, labelled with their machine;
  a dev-only Measuring it yourself), `aek:covers` with Animation LOD, the intro's line, the
  Debugging LOD row and the profiler's counts, Key APIs' Performance line. The Node table of the
  toolkit graph by pose (p386 Phase 5) is gone: the bone lists made it stale. The per-character
  table takes UAL from Phase 6's grid run, the skin matrices from Phase 3 and MPFB from Phase 5
  section 4 (Phase 3's page bench read MPFB faster than UAL, the noise).
- **Section 2:** the Characters page (a character asset's `animation.lod`, the player at
  `'NONE'`), the asset optimization guide's Skins and animations (a skinned distant level from
  Blender, the MPFB human's `make_level`), the root `CLAUDE.md` (the bench's line with every p388
  path and flag, `animation()`'s line), `readme.md` (the Animation feature's crowd sentence, the
  performance table's M2 figures), p420 (the measured limits, Animation per tier: D17's hand-off),
  p428 (Phase 1's physics figures on both targets, as Phase 1 section 3 promised), p389 (the
  figures' pointer), p380 (risk 6 settled, the branch row), p990 (`## Animation`: the JSON route
  for an instance's mesh LOD, the worker evaluation with Phase 6's verdict and figures, and "Not in
  this plan"'s interpolation, device levels and the compute pre-skin; the `CROWD` tier's vertex
  animation textures stay p420's).
- **Section 3:** versions: engine 6.51.0 → 6.52.0, **toolkit 3.12.1 → 3.13.0** (unlike the plan's
  "toolkit unchanged": Phase 5 section 3's distant level is in the toolkit's `mpfbHuman.glb` and
  its import JSON, a model gaining something, so a minor), app 1.53.0 → 1.54.0; the
  `CHANGELOG.md` entry; `yarn checkVersions --against main`; the plan `git mv`ed to `_DONE_`, the
  references in p380 and p420 updated.
- **Checks:** `yarn test` (7,975 passed), `yarn hub:build` (no warnings), `yarn verify:baselines`:
  the branch's changes against `main`'s baselines, each intended (the animation chunks' growth:
  `AnimationEvaluate.js` +2.6 kB gzip, `AnimationSpawn.js` +1.4, `AnimGraphRuntime.js` +1.4,
  `AnimationGLTF.js` +0.5 in the app and both embeds, `AnimationLodApi.js` new at 0.8; the five new
  `aekasha/animation` exports; docs 100 %; no debug code in any build), recorded with `--update` and
  checked clean again. The PR: this branch into `main` (p380's Branches and PRs).

## Not in this plan

- Interpolating between rate frames (D9: only if the look asks).
- Device capability levels picking the rates (a follow-up once a second device is measured).
- GPU skinning once per frame for every pass (a compute pre-skin that the shadow passes read): a
  follow-up if Phase 1's GPU split shows the shadow passes' re-skinning dominating.
- The `CROWD` tier's vertex animation textures (p420).
