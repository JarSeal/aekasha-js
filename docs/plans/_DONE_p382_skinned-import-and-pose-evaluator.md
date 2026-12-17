Status: implemented (Phases 0-7)
Category: Animation, Assets
Epic: p380_animation-epic.md
Blocks: _DONE_p383_animation-editor-view.md, _DONE_p384_animation-graph.md
Related: _DONE_p381_animation-test-assets-and-rig-standard.md (the test models; one branch with it), `src/_engine/kernel/assets/` (the glTF import: `import/GLTFExtract.ts`, `import/SpawnImported.ts`, `import/ImportExtensions.ts`, `worker/AssetsSwitchGLTF.ts`), `src/_engine/kernel/scene/CLAUDE.md` (the import path, loaded only for scenes with imports), `src/_engine/kernel/init/CLAUDE.md` (the feature contract, a missing feature's warning), `src/_engine/features/lod/CLAUDE.md` (the LOD worker extraction this copies: a flag and a lazy `import()` in the worker), `devTools/sbp/CLAUDE.md` (budgets), `docs/issues/i140_three-animation-classes-in-builds-without-models.md`

# Skinned Import and the Pose Evaluator

Rigged models come through the import with their skeletons and clips, spawn as skinned meshes, and
play through the engine's own evaluator (p380 D1) behind a small clip player API. The first part of
the `animation()` feature (p380 D2).

## Goal

- The assets worker extracts skins and clips into plain transferable data; the main thread builds
  bones, a skeleton and `SkinnedMesh`es per spawned instance.
- Skinned meshes cull and cast shadows correctly and cheaply.
- The evaluator: sample clips into pose buffers, blend, write bones. No three in its core.
- A clip player per instance: play, loop, ping-pong, once, reverse, speed, seek, crossfade, weights;
  the editor view (p383) and the graph (p384) build on it.
- Prop (node) animation, its colliders following as kinematic bodies.
- `animationShowcase` started: the p381 models side by side.

## Grounding (2026-12-07)

- **The worker drops everything but geometry.** `AssetsSwitchGLTF.ts` parses (`parseAsync`, l.101)
  and runs `extractPrimitives` (`GLTFExtract.ts`, l.327-477), which keeps `isMesh` / `isPoints`
  objects (l.355-357); `disposeGLTFLeftovers` (l.485-517) drops the rest. `gltf.animations`,
  skeletons, bones and `bindMatrix` are never read anywhere in `src/_engine`. A skinned primitive's
  geometry keeps `skinIndex` / `skinWeight` (`GeometryTransfer.ts` serializes every attribute).
  `getImportRoot` (l.70-76) collapses a single root, which can be an armature node.
- **Spawn makes plain meshes.** `spawnImportedAsset` (`SpawnImported.ts`, l.182) calls
  `createMeshEntity` per node (l.272), which makes a `THREE.Mesh` (`kernel/mesh/Mesh.ts`, l.257),
  so a skinned piece shows in its bind pose, and in the quantized geometry's space (its
  dequantization is in the inverse bind matrices, `GLTFQuantization.ts` l.31).
- **The precedent for a worker extraction:** LOD chains, a flag on the request and an `import()`
  inside the worker job (`AssetsSwitchGLTF.ts`, l.104).
- **Culling** (`kernel/ecs/ObjectFrustumCullingSystem.ts`, l.145-152) takes the radius of
  `geometry.boundingSphere` around the world position and ignores the sphere's centre.
- **Three r187's skinning on WebGPU:** `SkinningNode` updates each skeleton once a frame, only when
  one of its meshes is drawn (`three/src/nodes/accessors/Skinning.js`, l.243-265); shadows reuse it.
  65 bones fit a uniform buffer.
- **Already refusing skinned meshes**, unchanged here: merging (`MergeEligibility.ts`), LOD chains
  (`LodChains.ts`' `getRefusal`), LOD cross-fades (`LodFades.ts`' `canFade`), decals
  (`DecalSurfaces.ts`). The profiler census counts `SKINNED_MESH` (`_dbg__Census.ts`).
- **Size:** three's mixer classes are in every first download (i140); the glTF worker chunk
  `assets/AssetsSwitchGLTF.js` has a 53 KiB budget (`sbp.config.ts`).

## Decisions

- **E1. The transfer shape** (worker → main thread, all transferable):
  - `TransferableRig`: `boneNames`, `parent: Int16Array`, `restTRS: Float32Array` (10 per bone).
  - Per skin: `joints: Int16Array` (into the rig), `inverseBindMatrices: Float32Array`,
    `bindMatrix`, and the geometries it skins.
  - Per clip: one `ArrayBuffer` (a header, a track table `{ target: bone | node, path: T | R | S |
    morph, interpolation: LINEAR | STEP }`, times, values). The same layout is what a headless
    runtime and the editor read; a future pipeline output may write it directly.
  - Tracks map to bones through `parser.associations` (GLTFLoader renames nodes to keep names
    unique), and the names kept are the file's.
- **E2. Without `animation()` installed,** a skinned import spawns as today (bind pose) with a
  warning through the import extension seam's missing-feature warning, naming the feature.
- **E3. One skeleton per spawned instance,** shared by its meshes (a body and its clothes); a skinned
  mesh's own node transform is ignored (glTF's rule), so it spawns with an identity transform under
  the instance's root.
- **E4. Bounds:** each skinned mesh gets an explicit `boundingSphere`: its bind pose skinned once on
  the CPU (cached per rig and geometry) times a margin (1.3-1.5, a rig option). Three's
  `SkinnedMesh.computeBoundingSphere` (CPU-skins every vertex) is never called. The engine's
  culling applies the sphere's centre (a kernel fix that helps every mesh with an off-centre sphere).
- **E5. The evaluator's buffers:** per rig its rest pose and parent indices; per clip its buffer and
  a binding table per rig (track → bone index); per instance its output pose and the previous one
  (for p384's inertialization); scratch poses shared by all instances (evaluation is sequential).
  Rotations blend as normalized quaternion sums with a hemisphere check; nothing allocates per frame
  (hot doubles in typed arrays and fields, never a function's arguments: V8 boxes them, Phase 0).
- **E7. The bone write is world matrices** (Phase 0's verdict, the user's call 2026-12-08): the
  pose's world matrices, parents first (`RigMatrices.ts`' `computeRigWorldMatrices` against the
  instance root's), written into the bones' `matrixWorld`; the instance's bones have
  `matrixAutoUpdate` and `matrixWorldAutoUpdate` off, so three's traversal doesn't visit them, and
  their `position` / `quaternion` / `scale` aren't written (through three's setters that cost a
  third of the spike's time). Code that reads a bone's local transform reads the pose buffer;
  a bone's world matrix is current after `ANIMATION` (p380 D3).
  **Amended (Phase 2 step 2, the user's call 2026-12-08): the bones' matrices are in the instance
  root's space**, `computeRigWorldMatrices`' output as it is: each skinned mesh is bound with an
  identity bind matrix in three's `detached` mode at identity under the root, so the root's own
  world matrix (and D6's presentation offset node, between the root and the mesh) places the
  skin. Moving the character moves its skin without a bone write (an instance whose evaluation
  p388 skips or throttles still follows its body), and it saves a multiply a bone. A bone's world
  matrix is `root.matrixWorld × bone.matrixWorld`: three's `bone.getWorldPosition()` reads the
  root-space one (its world update is off), so Phase 3's API gets `getBoneWorldMatrix`. The bones
  aren't in the scene graph at all (r187's traversal visits a child whatever its flags, Phase 0):
  they parent each other, the top ones parentless.
- **E6. Props are simulation.** A node-animated prop with a collider samples its clip at
  `APP_PHYSICS_STEP` from the step index and writes kinematic targets (as `MovingPlatform` does),
  so it's deterministic and the character rides it; without a collider it animates at render time
  like a character.

## Phases

### Phase 0: Measure D1 (a spike, kept only as a bench) — done

A bench scene (debug only) with N copies of the mannequin (p381) playing a 2D blend space
(eight walk directions), a crossfade and an upper-body clip: three's `AnimationMixer` (masks as
filtered clips) against a minimal evaluator (sample, blend, write), at 10, 50 and 100 instances.
CPU ms per frame per character, GC, on WebGPU, both stats panels. Record the figures here. If the
evaluator isn't clearly cheaper, p380 D1 is reopened with the user before Phase 2. Phase 1 ran
first (it doesn't depend on the result); the bench runs next, before Phase 2 (the user's call,
2026-12-08).

The design:

- **Where it lives.** The scene `src/app/scenes/animationBench/` (`isDebugScene`), its probe
  `_dbg__animationBench.ts`, and the CLI `devTools/bench/animationBench.ts` with its pure parts
  `animationBenchTables.ts` (arguments, URLs, medians, tables) and their test, as `instanceStress`
  does. The spike's evaluator is app code in the scene's folder, three-free in its sampling and
  blending: app code reaches the engine only through an entry, and `aekasha/animation` is Phase
  2's, so it can't import `ClipFormat.ts` or `RigMatrices.ts`. It reads three's `KeyframeTrack`
  arrays (the same floats `ClipFormat.ts` holds) and composes matrices with three's `Matrix4`.
  Phase 5 step 4 re-runs the bench on the real evaluator.
- **The load.** Nothing of the import path skins yet (Phase 2), so the scene loads the encoded
  outputs itself with three's `GLTFLoader` and the meshopt decoder, on the main thread: the URLs
  are the development data's `__url` (`getGeneratedAppData().importedAssets`). `ualMannequin` is
  the character (the clips' own 65-bone skeleton, 13.7k triangles), `ualHumanoid` the clips, bound
  by bone name. `SkeletonUtils.clone` makes each instance: three objects under the scene's root,
  no entities, `frustumCulled` off (the camera frames the whole grid on every path). Both paths
  drop `root`'s tracks, so the characters walk in place.
- **The workload**, the same on every path, its inputs from the instance's index and the frame
  clock (no randomness):
  - Two 2D blend spaces, walk and jog: the eight directions on a ring and `Idle_Loop` at the
    centre. The point circles at a radius between 0.5 and 1, so three clips weigh at a time (the
    triangle of the centre and two neighbours).
  - A crossfade between them on a 4 s cycle (1.5 s each, 0.5 s fades), each instance at its own
    phase: three clips weigh outside a fade, six inside.
  - An upper-body layer, `Pistol_Idle_Loop`. Our evaluator weighs it per bone (0.3, 0.6, 1.0 up
    the spine, 1 above). The mixer can't (p380 D1's table): its action is the clip filtered to
    the spine and above, at weight 100, which the mixer's normalized sum makes nearly an override.
  - So 4 to 7 clips sampled per character per frame, each clip at its own time from a per-instance
    offset. `?animBenchWorkload=single` plays `Walk_Fwd_Loop` alone, `blend` the walk blend space
    alone: the cost per clip and per blend, apart from the full graph.
- **The paths** (`?animBenchPath=`), each one system in `APP_RENDER_SYNC` at p380 D3's slot
  (-0.4), timed inside:
  - `static`: the bind pose, the floor.
  - `mixer`: an `AnimationMixer` per instance with its 19 actions playing, the weights set each
    frame (`setEffectiveWeight`; a zero-weight action samples nothing), `mixer.update(dt)`.
  - `eval`: the spike. Each clip with weight is sampled into a scratch pose (10 floats a bone,
    `LINEAR` with a key cursor per track, rotations normalized) and summed into the output pose
    by weight, per bone for the layer, quaternions with a hemisphere check, then normalized. The
    pose is written into the bones' `position`, `quaternion` and `scale`. Nothing allocates.
  - `eval-direct`: `eval`, then our own world matrices from the pose written into the bones'
    `matrixWorld`, with three's traversal of the bones turned off (the top bone's
    `matrixWorldAutoUpdate`). p380's risk 6 (three's `updateMatrixWorld` visits every bone, p388)
    measured now.
  - Every path then calls each instance root's `updateMatrixWorld()` inside the timing (timed
    apart: `matricesMs`), and the roots' `matrixWorldAutoUpdate` is off, so the render doesn't
    repeat it. `skeleton.update()` stays three's (its skinning node, at the render, the same work
    on every path); it's in the CPU frame.
- **The pose check.** Before measuring, the probe poses one instance per path at the same time and
  weights and compares the bones' world positions with the mixer's. The bench prints the largest
  gap and fails over 5 mm, so a cheaper path can't be cheaper by doing less. Some gap is expected:
  the mixer blends rotations by successive slerps, ours by a normalized sum.
- **The figures**, per path at 10, 50 and 100 instances, the median of `--runs 3` pages, each
  `--warmup 120` then `--frames 300` frames on WebGPU in the debug env:
  - The animation system's ms (`animMs`, `matricesMs`) and per character.
  - The CPU frame (the first `MAIN` system to the first `LATE_MAIN` one, as `instanceStress`) and
    its excess over `static`'s at the same count: the whole cost, the skeleton updates included.
  - The CPU and GPU stats panels' figures.
  - GC: the JS heap (CDP `Performance.getMetrics`' `JSHeapUsedSize`, every 250 ms): the rate it
    grows at between drops (MB/s) and the drops (collections) in the window.
- **The verdict.** p380 D1 stands when `eval` costs at most two thirds of `mixer` per character at
  100 instances (p380's estimate was a quarter to a third) and allocates nothing per frame. Otherwise
  the figures go to the user, and D1 is reopened before Phase 2.

Sections:

1. This design.
2. The scene and its four paths, the pose check (looked at in the browser).
3. The probe and the CLI, and the tables' test.
4. The runs: the figures recorded here (As built) and the verdict.

As built (section 2):

- **The files:** `animationBench.ts` (the settings, the load, the system), `animationBenchWorkload.ts`
  (the clips and each instance's weights), `animationBenchEvaluator.ts` (the spike) and
  `animationBenchCharacters.ts` (the bind, the instances, each path's work, the pose check).
- **Clips per character:** Idle is the centre of both blend spaces, one clip shared, so 3 or 4
  clips are sampled outside a fade (two or three of the walk space, the layer) and up to 6 inside
  one. The mixer has 18 actions.
- **The layer's mask** is the mixer's own share (100 / 101) on the bones its filtered clip tracks,
  not the 0.3 / 0.6 / 1.0 ramp: the pose check compares like with like, and a per-bone weight
  costs the same whatever its values. The spike's layer clip is filtered as the mixer's is (a
  bone at 0 isn't sampled).
- **The matrices:** the characters sit in a container whose `updateMatrixWorld` is a no-op, so
  the render's traversal skips them, and the bench's system calls each root's `updateMatrixWorld()`
  once, timed (STATIC, MIXER, EVAL). EVAL_DIRECT turns its bones' auto updates off and writes
  their world matrices itself, parents first; the non-bone nodes above them are static, set at
  the spawn. Turning the roots' `matrixWorldAutoUpdate` off doesn't do it: r187's
  `updateMatrixWorld` recurses into every child whatever its flags.
- **The pose check has two parts.** A single 5 mm bar couldn't tell the method's gap from a bug:
  - `exact`: one clip, or two at 50/50, on the clips' keys (1/30 s apart), where the mixer and
    the spike must agree. 0.056 mm, bar 0.1 mm.
  - `workload`: the workload's own poses. `SINGLE` 0.05 mm, `BLEND` 4.2 mm, `FULL` 12.3 mm, bar
    25 mm. The gap is the method: the mixer's successive slerps aren't linear in the weights
    (two clips at 50/50 agree to 0.013 mm, at 20/80 differ by 0.8 mm), and between two keys the
    mixer slerps where the spike nlerps.
  - The bug it caught while the spike was written (a rotation written over the scale) read 989 mm.
- **Found for Phase 3 (open question 1):** `nlerp` between keys isn't within the asset pipeline's
  tolerance of `slerp` on every clip, as `ClipFormat.ts`' note has it. `Jog_Fwd_Loop`'s `calf_l`
  turns 61° between two keys (1/30 s), where nlerp is 2.5 mm off slerp (on the keys, 0.057 mm). The
  walks are within 0.09 mm, the other jogs 0.06-2.2 mm. Phase 3's sampler slerps a wide step, or
  the pipeline keeps keys closer where a bone turns fast.

As built (section 3):

- **The probe** (`_dbg__animationBench.ts`, through the debug loader): `MAIN` / `LATE_MAIN`
  systems bracket the CPU frame and the render submit, and `window.__aekAnimationBench.measure(n)`
  gives each figure's mean, median and 90th percentile over the next `n` frames, with the path,
  the count and the pose check. The profiler's App rows show the animation and matrices times.
- **GC and allocations, instrumented.** Each run measures two windows of `--frames`. The first is
  untraced: the times, the stats panels' CPU and GPU. The second is instrumented (an instrumented
  page is slower, hence two windows):
  - A Chrome trace (`devtools.timeline`): the `MinorGC` / `MajorGC` events on the page's main
    thread give the page's collections, their time and the heap they freed (`summarizeGcEvents`).
    Context only: the page allocates about 10 MB/s on every path (the debug env), a window sees
    one or two scavenges of about 8 MB, so its "collected MB/s" moves in 5 MB/s steps.
  - The sampling heap profiler (`HeapProfiler.startSampling`, 256 B, the objects minor and major
    collections freed included): the bytes allocated under the scene's animation system
    (`animationBench*.ts`'s frames and everything they call, three's mixer included,
    `sumAllocationsUnder`), a frame, with the top sites (`listAllocationSites`).
- **The verdict's allocation half:** `eval` allocates at most 1 B a character a frame more than
  `static` (whose figure is the harness's own `performance.now()` calls, about 30 B a frame). The
  smallest real leak, one double boxed per character, is 16 B; one per track about 3 KB.
- **Found for Phase 3 (E5's "nothing allocates"): V8 boxes doubles at call boundaries.** A double
  passed to or returned from a function V8 doesn't inline becomes a 16-byte HeapNumber. The first
  spike passed the clip's time to its track sampler (about 50 calls a clip): 125 B a character a
  frame, from pure arithmetic code. Passing the time through the `clipTimes` typed array (and the
  harness's clock through the weights' fields, its blend point through a `Float64Array`) brought
  it to the static path's figure. Phase 3's evaluator keeps hot doubles in typed arrays and fields
  (a field holding a double from its creation stays in place), and its tests can't see this: the
  bench is its check. The mixer allocates about 8.4 KB a character a frame (its interpolants'
  `evaluate`, `update`, `slerpFlat`).
- **Times are the frames' means** (a frame's cost with its collections); a case's figure is the
  median of its runs', the per-character one with its range.
- `devTools/bench/animationBench.ts` (the CLI) and `animationBenchTables.ts` (its pure parts,
  `animationBenchTables.test.ts`). A run whose page reloads once (Vite optimizing a dependency it
  found at runtime, `SkeletonUtils` on a fresh cache) goes again.

The figures (section 4, 2026-12-08): `npx tsx devTools/bench/animationBench.ts`, then `--counts 100
--workloads single,blend`. WebGPU in the Windows Chrome 157 on an AMD RDNA 3 GPU (WSL2), the
debug env, 3 runs a case, 120 + 300 frames. A figure is the frames' mean, the median of the runs.
"Per character" is the bench system's time (the animation and the matrices) over the count;
"over static" is the whole CPU frame's excess over the static path's at the same count (the
skeletons' updates and the collections included).

- **Full workload** (3-6 clips a character):

  | Count | Path | Per character µs | CPU frame over static ms | GC ms/s | Animation allocates B/frame |
  |---:|---|---:|---:|---:|---:|
  | 10 | mixer | 42.4 | 0.28 | 2.4 | 84,160 |
  | 10 | eval | 30.1 | 0.16 | 0 | 58 |
  | 10 | eval-direct | 22.2 * | 0.18 * | 0 | 55 |
  | 50 | mixer | 35.4 | 1.53 | 16.0 | 418,683 |
  | 50 | eval | 23.5 | 0.82 | 2.3 | 48 |
  | 50 | eval-direct | 15.2 | 0.41 | 0.7 | 73 |
  | 100 | mixer | 31.3 | 2.50 | 20.5 | 833,085 |
  | 100 | eval | 21.9 | 1.56 | 1.9 | 17 |
  | 100 | eval-direct | 13.7 | 0.79 | 2.0 | 20 |

  The static path: 6.3-8.4 µs a character (three's traversal of the bind pose), 0-2.2 ms/s of GC
  and 30-55 B a frame (the harness's `performance.now()`), whatever the count. \* A recheck
  over two runs: the full run's three read 36.6 µs and 0.63 ms, a page state none of the other
  cases or the recheck at 10 and 20 showed.
- **At 100, the parts** (the animation's own time, µs a character, then per character with the
  matrices):

  | Workload | mixer | eval | eval-direct |
  |---|---:|---:|---:|
  | single (1 clip) | 6.9 / 12.2 | 9.9 / 14.9 | 3.2 / 7.4 |
  | blend (2-3 clips) | 19.3 / 24.7 | 14.3 / 19.6 | 7.7 / 11.3 |
  | full (3-6 clips) | 26.0 / 31.3 | 16.6 / 21.9 | 10.2 / 13.7 |

- **What they say:**
  - From one clip to the full graph (about 3.5 more), the mixer adds about 5.5 µs a clip a
    character, the spike (`eval-direct`) about 2: p380's 3-5× per sample held. The mixer's per-clip figure is far below p380's estimate (31 µs a character
    for the full graph, not 100-170): V8 runs three's interpolants well.
  - `eval`'s fixed cost is the bone write: its pose into 65 bones' `position`, `quaternion` and
    `scale` through three's setters (with the quaternions' change callbacks) is about 6.5 µs a
    character, a third of its time, and makes it slower than the mixer on one clip (the mixer
    writes only its 52 tracked properties). `eval-direct` writes no TRS: its world matrices come
    from the pose in one flat loop, 3.5 µs a character against three's traversal's 5.3.
  - The mixer allocates about 8.3 KB a character a frame: at 100, 20 ms/s of collections and 2.4
    collections a second, against the static path's 2 ms/s and 1. Neither spike path allocates
    (under 1 B a character over static).
  - The GPU's frame is the same on every animated path (0.37-0.38 ms at 100): three's skinning.
- **The verdict, by the rule (two thirds of the mixer per character, nothing allocated):** `eval`
  at 70 % misses it; `eval-direct` at 44 % clears it (32 % of the mixer's CPU frame excess); both
  allocate nothing. So D1 went back to the user, with the recommendation that it stands with
  Phase 3's bone write as `eval-direct`'s. **The user's call (2026-12-08): D1 stands, the bone
  write as `eval-direct`'s** (E7): the world matrices from the pose into the bones'
  `matrixWorld`, the bones' auto updates off, never their TRS through three's setters.

Found for Phase 2 and 3 (from section 4):

- **The bone write is the evaluator's largest fixed cost.** E5's "write bones" writes world
  matrices (parents first, the rig's static nodes above them set at the spawn), and the skinned
  instance's bones skip three's traversal (`matrixAutoUpdate` and `matrixWorldAutoUpdate` off).
  Anything reading a bone's `position` / `quaternion` (a socket, p384's attachments) reads the
  pose buffer or the matrix instead. Writing straight into `skeleton.boneMatrices` (skipping
  three's `skeleton.update()` too) is p388's.
- **Headroom left in the spike, for Phase 3:** each clip fills a scratch pose with the rest pose and
  blends all 65 bones (E5 as written); accumulating only the tracked bones and filling the rest
  once, and a key index from the clips' uniform 1/30 s keys instead of a cursor, both cut the
  per-clip cost.

### Phase 1: The worker extraction and the transfer — done

1. `features/animation/AnimationGLTF.ts`: the extraction (E1), imported by the worker job only when
   the request's `readAnimation` flag is set (set for an import whose manifest has skins or clips,
   p381's manifest).
2. The quantization traps: the inverse bind matrices carry the dequantization; check a quantized
   and an unquantized export render the same.
3. Tests: the transfer of a generated rig (bones, a skin, a LINEAR and a STEP clip) round-trips.
4. `assets/AssetsSwitchGLTF.js` stays within its budget (the extraction is its own chunk).

As built:

- **The flag isn't read from the manifest:** the manifest is in the development data only
  (`__animation`), so production has none. The import sets `readAnimation` when an animation
  import extension is registered (`ImportRegistry.ts`' `loadInWorker`:
  `Boolean(getImportAnimation())`), and the worker job (`AssetsSwitchGLTF.ts`) `import()`s the
  extraction only when the flag is set and the parsed JSON has `skins` or `animations`. The
  main-thread import calls the extension's `read` on the same parse (`loadOnMainThread`), so both
  worker targets give the same data; `LoadOutcome.animation` carries it (Phase 2's `runImport`
  reads it).
- **The seam:** `ImportExtensions.ts`' `ImportAnimationExtension { read(gltf, { root, primitives })
  }`, the member `animation` (taken once, as the others), `getImportAnimation()`. Phase 2 adds the
  spawn side. The kernel's extraction now returns `root` (the import root) and each
  `ExtractedPrimitive` its parsed `object` (`THREE.Mesh`), for the import extensions.
- **The transfer** (`AnimationGLTF.ts`, three's types only):
  - `TransferableRig { names, nodeIndices: Int32Array, parents: Int16Array, restTRS }`. Its members
    are every skin's joints, every kept track's target and their ancestors below the import root.
    The order is a depth-first walk from the top members in file order, so parents come first. Its
    space is the import root's: a top member's rest is its transform under the import root.
    `names` are the file's (`node_<i>` without one). Mapping is by file index through
    `parser.associations` (some of its entries are `undefined`). The import root is a member only
    when it's a joint, with an identity rest: the joint's inverse bind matrix keeps the skin right
    in that space.
  - `TransferableSkin { name, joints: Int16Array (rig indices), inverseBindMatrices, primitives }`.
    `primitives` index the kernel extraction's primitives (their `object` is a `SkinnedMesh`).
    **No `bindMatrix`** (E1 dropped it): glTF has none, GLTFLoader binds with identity, and E3
    ignores the skinned node's transform.
  - `TransferableClip { name, buffer }`. The layout is `ClipFormat.ts` (three-free, versioned
    `CLIP_FORMAT_VERSION` 1):
    - A header (version, track count, start, duration).
    - A row per track (target as a rig index, path `TRANSLATION | ROTATION | SCALE | WEIGHTS`,
      `LINEAR | STEP`, key count, value size, the offsets).
    - Then the data. A times array is stored once for every track sharing it, as the pipeline's
      shared samplers do.
    - `readClipBuffer` returns views into the buffer.
  - Left out, each with a warning in `TransferableAnimation.warnings`:
    - The import root's own tracks (it's the spawn's root; root motion is p384's).
    - Unknown paths.
    - Values that don't fit their keys.
    - `CUBICSPLINE` is kept as `LINEAR` on its keys, the tangents dropped. The pipeline's
      `cubicToLinear` bakes the curve by default.
  - `addAnimationToTransfer` adds every buffer to the transfer list.
- **`RigMatrices.ts`** (three-free, nothing allocates): `composeTRSMatrix`, `multiplyMatrices`,
  `computeRigWorldMatrices`, `computeSkinMatrices`, `skinPositions` (linear blend). These are the
  CPU skinning for E4's bounds, and the evaluator's matrix core.
- **The quantization trap, measured.** A skinned mesh's positions stay int16 normalized (the
  pipeline doesn't record a skinned node; `quantize()` folds the dequantization into the inverse
  bind matrices), so skinning the extraction's data puts the vertices back.
  - Test rig, the bind pose: 0.03 mm quantized, under 1e-6 m as floats.
  - Test rig, posed: our skinning equals three's `SkinnedMesh` within 1e-5 m, and quantized equals
    float within 0.56 mm.
  - p381's models, the encoded output against its float source: bind pose within 0.164 mm, a posed
    rig within 0.70 mm (the horse; `mpfbHuman` 0.11 / 0.54 mm).
- **Sizes:**
  - `assets/AnimationGLTF.js` is its own worker chunk, 2.2 KiB gzipped.
  - `assets/AssetsSwitchGLTF.js` went from 54,147 to 54,267 B gzipped: within its 53 KiB budget
    (54,272 B) by 5 B. Any worker-side addition in Phase 2 (E2's detection) raises the budget in
    that change (`suggestBudget`: 56 KiB).
  - `bundle.json` isn't updated yet (`yarn verify:baselines --update`, with the plan's last
    baselines).
  - `ualHumanoid` (73 clips) sends 1.2 MB, extracted in 17 ms; the models take under 2 ms.
- **Tests:**
  - `ClipFormat.test.ts`: the round trip, shared times, the refusals.
  - `RigMatrices.test.ts`: the matrix maths against three's `Matrix4` and an `Object3D` hierarchy,
    and the skinning.
  - `AnimationGLTF.test.ts`:
    - The quantized and float encodes of the pipeline's test rig, skinned against each other and
      against three.
    - The worker job's transfer, after `structuredClone`, equal to the main-thread extraction: the
      rig, the skin, a `LINEAR`, `STEP`, morph and `CUBICSPLINE` clip, and the warnings.
    - Nothing sent without the flag or the data.

Found for Phase 2:

- A skinned geometry's bounds from three are in the quantized space, so E4's CPU-skinned sphere is
  required, not an optimization.
- The kernel's extraction gives a skinned primitive the transform of its node (its offset under the
  import root). E3's spawn ignores it.
- E2's warning can't come from the flag (it's off when `animation()` isn't installed). It needs a
  skin detected without it: for instance, a `hasSkins` boolean on the worker's response, from the
  parsed JSON. That adds to `AssetsSwitchGLTF.js`, hence the budget note above. **Superseded
  (Phase 2 step 2):** the spawn reads the registered geometry's `skinIndex` attribute on the main
  thread (glTF requires a skin on a node whose mesh has joints), so the worker didn't change.
- The animation manifest's rest pose is off for a node without a scale. MPFB's `root` reads a z
  scale of 0.999996 where the file has none (1). The extraction reads the parsed nodes and is
  right. The likely cause is a decomposition in the manifest's build; fixed in the pipeline in this
  plan (Phase 2, step 5). **Found in step 5:** no decomposition. The source has that scale
  (1, 0.99999994, 0.9999962), and gltf-transform's writer leaves out a TRS within 1e-5 of its
  default, so the output has none: the manifest described the document, not the file.

### Phase 2: The feature, the spawn and the bounds — done

1. `animation()` (`AnimationFeature.ts`, `index.ts` on `aekasha/animation`, its `tsconfig.json`
   path and alias in `devTools/aliases.ts`, `ENGINE_FEATURE_FACTORIES`, the template's feature
   list after `character()`), the `ANIMATION` component (the instance: rig, pose, player).
2. The skin spawn seam in `ImportExtensions.ts`, used by `SpawnImported.ts`: bones, skeleton,
   `SkinnedMesh` per skinned primitive (E3), through the kernel's mesh entity creation. The bones'
   `matrixAutoUpdate` and `matrixWorldAutoUpdate` off (E7): until Phase 3's evaluator writes them,
   the spawn writes their bind pose's world matrices once.
3. Bounds (E4) and the culling's sphere centre; a check scene with a character walking off and on
   screen and its shadow.
4. The `ANIMATION` stage order (p380 D3) and the clock (p380 D4).
5. The animation manifest's rest pose (`devTools/assetPipeline/gltfAnimationManifest.ts`): find
   why MPFB's `root` gets a z scale of 0.999996 where the file has none, fix it, bump
   `ANIMATION_MANIFEST_FORMAT_VERSION`, run `yarn assets` for the files with skins or clips, and
   add a test of a node without a scale (Phase 1's As built; the user's call, 2026-12-08: fix it
   in this plan, not as an issue).

As built (steps 1-2):

- **The feature** (`AnimationFeature.ts`): `animation()`, id `animation`, no `requires`; its
  install registers the import extension (`read`, the main-thread extraction's lazy chunk, which
  also turns on the worker's `readAnimation`; `loadSpawnSkinsAsync`, the skin spawn's lazy chunk)
  and the `ANIMATION` hooks (`onRemoveComponent`, `onDeleteEntity`: the skeletons' `dispose`). The
  entry `aekasha/animation` exports `animation`, `AnimationData`, `AnimationRig`.
- **`ANIMATION`** (`CORE_ANIMATION`, `AnimationTypes.ts`' `AnimationData`): `importId`, `rig` (the
  import's, shared by its instances: names, parents, rest TRS), `bones` (by rig index),
  `skeletons` (one per skin of the file), `meshEntityIds`, `pose` (10 floats a bone),
  `worldMatrices` (16 a bone, root space). E3's "one skeleton per instance" is one set of bones
  per instance and a three `Skeleton` per skin over them (a `Skeleton` holds a skin's joint order
  and inverse bind matrices: a body and its clothes as two skins share the bones). The player and
  the previous pose come with Phase 3.
- **The seam:** `ImportAnimationExtension.loadSpawnSkinsAsync() → (spawn: ImportSkinsSpawn) =>
  void`. `spawnImportedAsset` awaits it before it creates anything (only for an import whose
  skins have primitives), so the skinned meshes are bound right after they're made, before any
  other await: none is drawn unbound. The import record keeps the extraction
  (`getImportedAnimation`) and logs its warnings.
- **The spawn** (`SpawnImported.ts`, `AnimationSpawn.ts`): a skinned piece is a `SkinnedMesh`
  made by `addMeshEntity` (the kernel's mesh entity creation) in the instance's root group at
  identity (its node offset and its `meshProps` transform fields ignored), no physics or merge
  (warned when its custom props ask). The root is the spawn's group with `group`, else a group
  entity of its own at the root transform (the app id prefix's), returned as
  `SpawnImportedResult.animationEntityId`. `spawnSkinnedInstance` makes the bones
  (`matrixAutoUpdate` and `matrixWorldAutoUpdate` off), the skeletons, binds each mesh (identity,
  `detached`), writes the rest pose's matrices (`writeBoneMatrices`, which Phase 3 calls each
  frame) and adds `ANIMATION` to the root. Without `animation()`, a geometry with `skinIndex` warns
  (E2) and spawns as before.
- Tests: `AnimationSpawn.test.ts` (a two-bone rig through the real feature: the root group, the
  bones, the binding, the rest pose skinning to the bind pose and following the root, a turned
  bone against three's CPU skinning, `group`, the dispose), `SpawnImported.test.ts` (E2).

As built (step 3):

- **The skinned bounds** (`SkinnedBounds.ts`' `getSkinnedBoundingSphere`): a geometry's vertices
  skinned by its rig's rest pose with `RigMatrices.ts` (positions, joints and weights read as
  floats, a quantized or 8-bit attribute denormalized), the sphere around them (the box's centre,
  the farthest vertex) grown by `SKINNED_BOUNDS_MARGIN` (1.4), cached per geometry and skin
  (`WeakMap`s: an import's copies share one). The spawn sets a clone as each `SkinnedMesh`'s
  `boundingSphere`, so three's culling (the camera's and the shadow map's) is on with the
  mesh's default and never calls `computeBoundingSphere`. The margin is a constant: E4's "rig
  option" waits for a runtime rig asset (p380 D5's `*.rig.json`, read at runtime from p384).
- **The culling's centre** (`ObjectFrustumCullingSystem.ts`' `getMeshWorldBoundingSphere`, the
  kernel fix): a mesh's sphere is applied by its world matrix, so its centre counts (a geometry
  whose origin is at its base) and the parents' scale too; a `SkinnedMesh` uses its own sphere
  when set (never computing one), else its geometry's. Every mesh with an off-centre geometry
  under the ECS culling or the spatial feature's light culling is measured right now.
- **The check scene** `skinnedBounds` (`src/app/scenes/skinnedBounds/`, a debug scene):
  `ualMannequin`, `horse`, `roboticArm` and `tentacle` at their rest pose, each walking across
  the fixed camera's view and out of it on its own lane (the frame clock), the sun low from the
  left, `ecsFrustumCullingEnabled` on their meshes. `_dbg__skinnedBounds.ts` draws each skinned
  mesh's world sphere as a wireframe and, in a column that stays in view, each model's skinned
  meshes in view (`TAG_FRUSTUM_CULLED`). Seen in the WebGL2 fallback (SwiftShader, WSL2): no
  errors; the mannequin at its true 1.83 m in a T-pose (the dequantization through the inverse
  bind matrices); the shadows; the column's states. The mannequin has two skinned meshes, the
  horse eight.
- Tests: `SkinnedBounds.test.ts` (int16-normalized positions with the dequantization in the
  inverse bind matrices, the cache, a geometry without skin attributes),
  `ObjectFrustumCullingSystem.test.ts` (an off-centre geometry under a rotated and moved parent;
  a `SkinnedMesh`'s own sphere, never computed), `AnimationSpawn.test.ts` (the spawned sphere).

As built (step 4):

- **The slot** (D3): `APP_RENDER_SYNC_ORDER.ANIMATION = -0.4` (`SystemStages.ts`, documented
  with the others). `AnimationSystem.ts`' `animationSystem` is registered there in every world
  by the install (`installAnimationSystem`); it returns at once while the world has no
  `ANIMATION`. Phase 3's evaluator runs in it.
- **The clock** (D4): a kernel seam, as the mesh physics handler is (features don't import each
  other): `kernel/loop/PresentationClock.ts`' `setPresentationClockSource` /
  `getPresentationAdvance(world, frameDelta)`, how far the poses shown this frame advanced, in
  seconds: the source's, else the frame's delta. `physics()`' install sets the source,
  `PhysicsInterpolation.ts`' `getPhysicsPresentationAdvance`: `physicsInterpolationSystem` now
  runs the interpolation (`interpolateBodies`, which returns the render clock it showed, NaN when
  it didn't interpolate: `NONE`, nothing stamped yet) and notes the shown clock's advance × the
  timestep (`recordShownAdvance`; the stepper's clock without a render clock; 0 on the first
  frame, a sim clock epoch change and a step back). Null while physics doesn't step (`enabled`
  or `worldStepEnabled` off): the frame's delta then, so a scene with physics off still
  animates. The animation clock (`getAnimationClock(world)`: `time`, `delta`) advances by it
  while the world has an instance. Props without physics (E6's render-time ones) get the same
  clock: it's the frame's delta whenever physics doesn't step.
- **Randomness** (D4's `anim:<id>` stream): nothing to draw yet. It's one `getRandomStream`
  call where variants are chosen (Phase 3's player, p384's phrases).
- The scene runner's system order baseline gains `animationSystem` (Phase 2's end runs
  `yarn verify:scenes`).
- Tests: `PresentationClock.test.ts`, `PhysicsPresentationClock.test.ts` (the advance in
  seconds, the resets and step backs, null while not stepping), `AnimationSystem.test.ts`.

As built (step 5):

- **The cause:** MPFB's source GLB has `root`'s scale (1, 0.99999994, 0.9999962), and
  gltf-transform 4.5.1's `NodeIO` writes a node's translation, rotation or scale only when a
  component is more than 1e-5 from its default (`MathUtils.eq`), so the encoded file has none (1).
  The manifest, built on the document right before the write, read the document's value. The
  extraction reads the file and was right.
- **The fix** (`gltfAnimationManifest.ts`' `asWritten`): the manifest applies the writer's rule
  before its rounding, so it describes the file as written; `ANIMATION_MANIFEST_FORMAT_VERSION` 2.
  `yarn assets` rebuilt the 11 GLBs with skins or clips: the outputs are byte for byte the same
  (only the lock's keys moved), and the manifests changed only in the three MPFB files, four
  values each (a 0.999996, two 0.999999 and a 0.999998, now 1).
- Test: `gltfAnimationManifest.test.ts` (a scale a hair off 1 read as the default; a translation
  with a 4e-6 component kept whole, another of its components past the tolerance; a scale 2e-5
  off kept; the manifest of the written file read back equal to the document's).

Verification (2026-12-08): `yarn verify:scenes`, 90 scenes × the six configurations, WebGPU in the
Windows Chrome 157 (AMD RDNA 3). Every case differed only in its system order (`APP_RENDER_SYNC`
gained `animationSystem@-0.4`), but three: `exampleEcs` `workerMsg`'s snapshot (a timing flake: its
re-run matched on all four targets), and `testDebugScene`'s debugger shots of the About window (the
versions since its baseline) and the GPU memory panel (its peaks since boot). No snapshot or
physics hash moved with step 3's culling change. `skinnedBounds` and Phase 0's `animationBench`
were new (the test bridge's fixed 1/60 s frames make their frame clock reproducible). Then
`yarn verify:scenes --update` recorded all 401 cases. The user checked `skinnedBounds` in WebGPU:
no model vanishes while a part of it is in view, and the shadows of the ones just off the view
stay.

### Phase 3: The evaluator and the clip player — done

1. The sampler (LINEAR, STEP; rotations normalized), blends, the bone write (E5, E7), in pure
   modules with unit tests (no three in their imports). Phase 0's findings apply: the sampler
   slerps a wide key step or the pipeline keeps keys closer (open question 1), and its headroom
   (the tracked bones only, the uniform keys' index). The unit tests can't see an allocation from
   a boxed double: re-run the bench (Phase 5 step 4) when the evaluator lands.
2. The player: `playClip(entity, clip, { loop: 'LOOP' | 'PING_PONG' | 'ONCE', speed, from,
   fadeIn })`, `setClipTime`, `setClipWeight`, `crossFadeTo`, `pauseAnimation` / `resume`,
   events at a clip's end and loop. `getBoneWorldMatrix(entity, bone, out)`: a bone's world matrix
   (the root's × the bone's root-space one, E7 amended), for sockets, attachments and IK targets.
   Names follow the coding standards (`create` / `delete`,
   `on*` returning the remover); the API's exact shape is settled in this phase and documented.
3. Morph target tracks (the tentacle's pulse).
4. Notifies from the clip (a name at a time) through `onAnimationNotify`, presentation side (a
   footstep sound, a decal; never simulation).

As built (step 1):

- **Open question 1, closed: our own sampler.** Three's interpolants need its `KeyframeTrack`
  objects and allocate (Phase 0: 8.4 KB a character a frame, `evaluate`, `slerpFlat`), and E5's
  core imports no three.
- **The key layout, measured on p381's encoded files** (5,600 tracks): every key is on its clip's
  1/30 s grid from its start, but the resample keeps each track's own keys, so they aren't
  uniform (Phase 0's "uniform keys' index" assumed they were). About four tracks share a times
  array (`ualHumanoid`: 3,734 tracks, 973 times arrays over 73 clips).
- **`ClipBinding.ts`** (import-free): `bindClip(clip, clipRig, rig)` → `BoundClip`, made once per
  clip and rig (step 2 caches them). Tracks map to the rig's bones by name (by index when the
  clip's rig is the rig itself; the first of a repeated name), flat in typed arrays (bone, path,
  `STEP`, time group, values' offset into the clip buffer's floats). Left out: a track whose node
  the rig lacks (`missingBones`, for step 2's warning) and morph weight tracks (`morphTracks`,
  step 3's). The key lookup is per **time group** (the tracks sharing a times array): on the
  frame grid, a table from each frame to its last key at or before it (`frameKeys`, `Uint16`;
  O(1), no per-instance cursor, so a seek, a reverse or a ping-pong costs nothing extra); off it,
  or past 65,536 table entries a clip, bisection.
- **`PoseBlend.ts`** (import-free): `createPoseAccumulator(boneCount)`, `resetPoseAccumulator`,
  `accumulateClip(acc, boundClip)`, `resolvePose(acc, restTRS, out)`.
  - A clip is sampled straight into the accumulator's weighted sums, only the channels it tracks
    (each channel's weight counted, 3 a bone); `resolvePose` fills each channel's missing share of
    the total weight with the rest pose once, then divides by the total (the weights needn't sum
    to 1) and normalizes rotations; no weight → the rest pose. The same result as the spike (an
    untracked channel counts at rest), without its scratch pose filled and blended over every
    bone per clip (Phase 0's headroom).
  - Rotations between keys: nlerp, or slerp when the step is over 15° (`SLERP_MIN_DOT`, cos 7.5°):
    under it nlerp is within 7.2e-5 rad of slerp, inside the pipeline's 1e-4 (open question 1's
    sibling, Phase 0's finding: `Jog_Fwd_Loop`'s 61° step). 2.8 % of p381's rotation key steps
    are over 15°, the widest 87°. Blended rotations: the sums with a hemisphere check.
  - Doubles off the call boundaries (E5, Phase 0): the time and the weight go in through
    `acc.input` (`POSE_INPUT.TIME`, `WEIGHT`; `TOTAL` the weights added), the keys and fractions
    through the accumulator's scratch arrays (grown once for a clip of more groups). Nothing
    allocates otherwise.
- **The bone write** is Phase 2's `writeBoneMatrices` (`AnimationSpawn.ts`: `computeRigWorldMatrices`
  into `worldMatrices`, copied into each bone's `matrixWorld`), unchanged: step 2's per-frame
  evaluation calls it after `resolvePose` into the instance's `pose`.
- **Left for p384:** a pose-to-pose blend with a bone mask (Body layers), additive layers, the
  previous pose (inertialization) — the accumulator's weighted average covers step 2's
  crossfades and weights.
- Tests: `ClipBinding.test.ts` (by name and by index, the missing bones and morph tracks, the
  time groups and offsets into the buffer, the frame tables, a clip off its grid, an empty one),
  `PoseBlend.test.ts` (one clip against three's interpolants at and between the keys and outside
  them, on the tables and by search alike, the narrow steps nlerped and the wide ones slerped, a
  `STEP` scale, a one-key track; the weighted average, an untracked channel's share at rest, the
  hemisphere, no weight, the scratch's growth). Allocation stays the bench's to see (Phase 5
  step 4, once step 2 puts the evaluator on `aekasha/animation`).

As built (step 2):

- **The API** (`AnimationPlayer.ts`, on `aekasha/animation`; the install's part, small):
  - A clip is an `AnimationClipRef`: a name in the instance's own import, or `{ importId, name }`
    for another import's (a clip library: `ualHumanoid`), bound to the instance's rig by bone
    name.
  - `playClip(entityId, clip, { loop: 'LOOP' | 'PING_PONG' | 'ONCE', speed, from, fadeIn,
    weight, inPlace, world })` → boolean. Several clips play at once; the pose is their weighted
    average (step 1's accumulator; the weights needn't sum to 1). A clip already playing keeps
    its time unless `from` is given, takes the new options and fades from its current weight (so
    playing it again changes its speed without a restart). A negative speed plays in reverse
    (a `ONCE` clip then starts at its end).
  - `crossFadeTo(entityId, clip, { duration, …playClip's })`: the clip fades in, every other one
    fades out and is removed at 0.
  - `stopClip(entityId, clip, { fadeOut, world })`: removed at once or after the fade; the bones
    no clip moves go back to rest.
  - `setClipTime(entityId, clip, time, world?)` (wrapped for `LOOP`, else clamped),
    `getClipTime`, `setClipWeight(entityId, clip, weight, world?)` (at once, a fade ends).
    Positional like `getViewportPointerNDC(id, e, out)`: three required values and the
    trailing optional world.
  - `pauseAnimation` / `resumeAnimation` / `isAnimationPaused`: the times and fades stand still;
    a seek or a new clip still shows.
  - `getBoneIndex(entityId, name)` (-1 when missing) and `getBoneWorldMatrix(entityId, bone,
    out, world?)` (an index or a name): the root's world matrix (updated first, its parents too)
    × the bone's root-space one from `worldMatrices`; null for a missing bone or instance.
  - `onAnimationClipEvent(listener)` → remover: `{ type: 'LOOP' | 'END', entityId, importId,
    clip }`, `LOOP` at a wrap or a ping-pong's turn (once a frame at most), `END` once at a
    `ONCE` clip's end. Told after every instance of the frame is posed (a listener may change
    the clips); the event object is reused.
  - **In place** (`inPlace`, default true; the user's call 2026-12-09, until p384's root motion
    modes): the top bones' translations keep their rest x and z (the ground plane of the
    instance root's space), their height and rotations play. Every p381 rig's top bone is its
    skin's root joint (`root`, `ground`, `base`) right under `Armature`, the import root, whose
    space is Y up (the root joint's own -90° about x is below it).
- **The state** (`AnimationData.player`, an `@internal` member): `ClipPlayback`s in play order,
  each with its import, clip, bound clip (bound on first use), loop, flags and a `Float64Array` of
  numbers (`PLAYBACK`: time, speed, weight, fade target and rate, direction, duration, read from
  the clip buffer's header, `readClipDuration`), and `paused` / `dirty`.
- **The runtime** (`AnimationSystem.ts`' `setAnimationRuntime`): the import registry is the
  import path's chunk, so the install can't import it. The skin spawn's chunk sets
  `animationRuntime` (`AnimationEvaluate.ts`: `findClip` through `getImportedAnimation`, and
  `evaluateAnimation`) before it makes an instance; `animationSystem` calls `evaluate` after the
  clock. No instance exists before that chunk is loaded, so the player's lookup is always there.
- **The evaluator** (`AnimationEvaluate.ts`, with `writeBoneMatrices` moved in from the spawn):
  per instance, the playbacks' fades (a stopped one removed at 0, the order kept) and times (a
  ping-pong on a phase of twice its duration), then the pose (`resetPoseAccumulator`,
  `accumulateClip` per playback, `resolvePose` into `pose`) and the bone write. An instance with
  nothing playing, or paused, is skipped unless `dirty` (a play, seek, weight or stop). Bound
  clips are cached per rig and clip (`WeakMap`s), the rig's missing bones warned once.
- **No allocation per frame:** the instances are arrays kept by the `ANIMATION` hooks
  (`getAnimationInstances`, `trackAnimationInstance` on add, `untrackAnimationInstance` with the
  remove and delete hooks: no storage iterator a frame), the frame's delta reaches the playbacks
  through a `Float64Array`, the events are queued into reused slots, a removal moves the
  playbacks up in place.
- **Step 1's modules changed:** the accumulator keeps the rig's rest pose from its reset (one
  accumulator for every rig, grown for a larger one), `resolvePose(acc, out)`, and
  `POSE_INPUT.IN_PLACE` with `BoundClip.trackRoots` (a top bone's translation tracks).
- **`skinnedBounds` plays clips** (in place, while it walks its lane): the mannequin
  `ualHumanoid`'s `Walk_Fwd_Loop` (its JSON imports the library: a clip GLB through the ordinary
  import), the horse `Walk`, the arm `PickPlace_Loop`, the tentacle `Idle_Loop` (`Pulse_Loop` since step 3). Its bounds now
  meet the poses (open question 2). Seen in the WebGL2 fallback (SwiftShader, WSL2): the
  mannequin upright mid-stride inside its sphere and staying on its lane, the others posed, no
  warnings or errors. Its scene runner snapshot differs from its baseline now (WebGPU, Windows
  Chrome: the poses, no console errors): Phase 3's end runs `yarn verify:scenes` and records it.
- Tests: `AnimationPlayer.test.ts` (through `animationSystem` and the real evaluator on a
  two-bone instance: in place and not, loop and its event, ping-pong and its turns, reverse,
  once and its end both ways, the crossfade's half-way blend and removal, stops, weights, pause
  and seek, a library clip bound by name with the missing bone warned once, the refusals, a
  bone's world matrix under a moved and turned root, the skipped instances).

As built (step 3):

- **Morph weights are a pose channel of the rig.** The rig gets `morphOffsets` (node `i`'s
  weights are slots `morphOffsets[i]` to `[i + 1]`) and `restWeights` (the node's glTF
  `weights`, else its mesh's, else 0); an instance gets `morphWeights` (that layout) and
  `morphMeshes` (each skinned mesh with morph targets and its node). A clip weighs them as it
  does the bones' channels: lerped or stepped, the weighted average with the rest filling the
  share of a clip that doesn't weigh them, then copied into each mesh's `morphTargetInfluences`
  (`writeMorphWeights`; three's `SkinnedMesh` sized them from the geometry's morph attributes,
  which the transfer keeps, `morphTargetsRelative` included).
- **The extraction (E1's shape, extended):** every node whose mesh has morph targets joins the
  rig (as a top node when its parent isn't one; a clip of another file can then weigh it by
  name), and `TransferableAnimation.primitiveNodes` gives each extracted primitive's rig node
  (-1 when not in the rig), which the spawn maps the skinned meshes through. Three more
  transferred buffers (`morphOffsets`, `restWeights`, `primitiveNodes`).
- **The binding:** a weights track goes into its own flat arrays (`weightSlots`, `weightCounts`,
  `weightSteps`, `weightGroups`, `weightValues`; its times share the time groups), so the bone
  loop is unchanged; one whose weights a key aren't its node's morph targets is left out and
  warned (`morphMismatches`). The accumulator takes the rig at its reset (`resetPoseAccumulator(acc,
  rig)`) and `resolvePose(acc, pose, morphWeights)`.
- **The quantized morph targets:** the tentacle's are int16 normalized like its positions (the
  pipeline's `quantize()`), in the same space before skinning, so the inverse bind matrices
  dequantize them with the positions: drawn right as they come.
- **`skinnedBounds`' tentacle plays `Pulse_Loop`** (every tentacle clip weighs its one morph
  target; rest 0.062). Seen in the WebGL2 fallback: the live influence follows the clip (0 from
  0.64 s to 0.93 s, 0.296 at 1.03 s, 0.736 at 1.13 s), and the tentacle held in view at full
  pulse has its bulb swollen, at 0 its smaller rest shape, no warnings.
- Not done: a non-skinned mesh's morph targets (a prop's) are Phase 4's spawn (the import's
  plain meshes aren't an instance's).
- Tests: `AnimationGLTF.test.ts` (the body's morph slot and rest weight, its primitive's node, 13
  transferred buffers), `ClipBinding.test.ts` (a weights track's slot by name and by index, its
  group, the mismatches), `PoseBlend.test.ts` (lerped, stepped, blended, the rest's share),
  `AnimationPlayer.test.ts` (a mesh's influences from its node's weights, blended with a clip
  that doesn't weigh them, at rest when nothing plays).

As built (step 4):

- **Notifies are registered from code** until p384's clip sets carry them as data (p380 D5):
  `registerClipNotifies({ importId, name }, [{ name, time, minWeight? }])` (replacing the clip's
  notifies) and `unregisterClipNotifies`, per clip, so for every instance playing it, those
  already playing included (`AnimationNotifies.ts`, the install's part; on `aekasha/animation`
  with `ClipNotify`, `AnimationNotifyEvent`).
- **`onAnimationNotify(listener)`** → remover: `{ notify, time, entityId, importId, clip }`, told
  after every instance of the frame is posed (with the clip events), the event object reused.
  Presentation only: the animation clock, never the simulation's step.
- **When one is told:** the clip's time passes it in the direction it plays this frame, with the
  clip's weight over the notify's `minWeight` (default 0; a footstep's 0.5 keeps a clip fading
  out of a crossfade, or a minor one of a blend, from stepping twice). A loop's wrap and a
  ping-pong's turn are passed through (a ping-pong's notify is at its time on the way there and
  twice the duration less it on the way back, an end once), reverse play passes them backwards,
  and once at most a frame however far the advance. A seek passes none, and a notify at a
  looping clip's start is told when the loop comes round, not when the clip starts. Several of a
  clip in one frame are told by their time in the clip (reversed in reverse), not their order
  across a wrap.
- **No per-frame lookups or allocations:** a playback holds its clip's notify list from its start
  (`getClipNotifyList`: made empty on first use, kept; a registration replaces its typed arrays
  in place); the evaluator's `advanceTime` writes the frame's span on the clip's phase into a
  `Float64Array` (`NOTIFY_SPAN`: from, to, period, duration) for `isNotifyPassed`; the notifies
  passed are queued into reused slots. Nothing is tested while nothing listens.
- Tests: `AnimationNotifies.test.ts` (the crossing test: without a period, a loop's wrap and a far
  advance, reverse, a ping-pong both ways and its ends), `AnimationPlayer.test.ts` (through the
  system: a registration reaching a playing clip, a loop, a frame across the wrap, reverse,
  ping-pong, once, `minWeight`, seeks, the unregistration and the listener's removal).

Verification (2026-12-09): `yarn verify:scenes`, every scene × the six configurations, WebGPU in
the Windows Chrome 157 (AMD RDNA 3): 397 passed, 4 failed. Three were `skinnedBounds`' snapshots
(its models play clips since step 2; no console errors). The fourth, `exampleEcs`' snapshot
(first `mainThread`, then `workerMsg` on its re-runs, the cubes' spin a fraction of a frame
apart), is the worker message path's timing, not this phase's: Phase 2's last commit (4fe8d6da)
gives the same difference (mean 0.215, 0.32 %). `yarn verify:scenes --only
skinnedBounds,exampleEcs --update` recorded the eight runs, and a plain run of `skinnedBounds`
matched them on all four configurations (the test bridge's fixed frames drive the animation
clock). The bench re-run on the real evaluator stays Phase 5 step 4's.

Found for Phase 4:

- **A prop has no instance yet.** The skin spawn (and so `ANIMATION`, the player, the
  evaluator) runs only for an import whose skins have primitives; `treasureChest` has no skin,
  so its spawn makes plain mesh entities and its clips aren't played. Its extraction is there
  (its rig: the animated nodes, `Body` and the lid, with their ancestors; its 3 clips), so Phase
  4's prop spawn binds the clips to that rig as an instance does (`bindClip`, the accumulator,
  `resolvePose`) and writes the animated nodes' poses into their entities (a kinematic body's
  target at `APP_PHYSICS_STEP` from the step index, E6; a render-time transform without a
  collider). `computeRigWorldMatrices` gives the nodes' matrices in the import root's space.
- **A plain mesh's morph targets** (a prop's) aren't weighed: `morphMeshes` are the skinned
  instance's only. The prop spawn maps them as `AnimationSpawn.ts` does (`primitiveNodes`).
- The clip player's functions take an `ANIMATION` entity; a prop's instance on the same
  component (its `bones` empty, its nodes' entities beside them) would let `playClip` and the
  notifies serve props unchanged.

### Phase 4: Prop animation (E6) — done

The chest: its lid's collider a kinematic body following the clip at the step, on both worker
targets; a character standing on the lid rides it. A test of the step sampling.

The design (step 1, 2026-12-09):

- **What the chest is, as encoded.** The scene's one root `Body` (no mesh) holds `Lid` (the hinge,
  at (0, 0.42, -0.25)) and a pivot child carrying the body's mesh; `Lid` holds the lid's pivot
  (the pipeline's `PIVOT` quantization: an animated node can't take the dequantization in its own
  TRS). `getImportRoot` keeps `gltf.scene` (`Body` has a pivot), so `Body` isn't the import root
  and `Rattle`'s body tracks are kept. The rig is `Body`, `Lid`. Both extracted primitives are
  pivots, so `primitiveNodes` reads -1 for both (the pivot isn't in the rig), and the
  manifest's transforms are `Body` × `Lid` for the lid and `Body` for the body (the pivot's
  dequantization taken out: the registered geometry is dequantized into its source node's space).
- **A piece** (the word for it in the code): a plain mesh entity of an animated import that
  follows a rig node, its **anchor**, the node itself or its nearest ancestor in the rig.
  - The extraction gets `primitiveAnchors: Int16Array` beside `primitiveNodes` (14 transferred
    buffers): each primitive's anchor, walking up from its parsed object (a pivot passes to its
    source node), -1 for none. `primitiveNodes` keeps its meaning (the morph slot's exact node).
  - The piece's offset from its anchor comes from the manifest, not the rig:
    `inverse(rest world of the anchor) × the primitive's transform`, made once per import and
    shared (a `WeakMap` on the rig, as the bound clips). That holds for a pivot (identity), a mesh
    node under an animated empty, and a node quantized in its own TRS (the manifest's transform
    has the dequantization taken out; the rig's rest of that node doesn't).
  - The same pieces serve a skinned import: a rigid mesh parented to a joint (a sword in a hand)
    follows its joint, where today it stands in the bind pose.
- **The instance** is `ANIMATION` as for a skin, so the player, the events and the notifies serve
  props unchanged. `AnimationData` gets `pieces` (each: its entity, its anchor, its offset's 16
  floats, whether it has a kinematic body) and `isSimulated`; a prop's `bones` and `skeletons`
  are empty. Its root is the spawn's group, else a group entity of its own at the root transform
  (`animationEntityId`, as for a skin); the pieces stay top-level entities (a body can't follow a
  parent), each posed at root × anchor's rig matrix × offset. In a grouped spawn they're the
  group's children (no physics there) and take the root-space pose.
- **The seam** generalizes: `loadSpawnSkinsAsync` / `ImportSkinsSpawn` become
  `loadSpawnInstanceAsync` / `ImportAnimationSpawn` (both `@internal`), with `pieces` (entity,
  object, geometry index) beside the skinned `meshes`. The spawn loads it for an import whose skins
  have primitives or one of whose spawned primitives has an anchor; the instance is made right
  after the meshes, before the physics spawn (as now), and the physics spawn then tells it which
  pieces got a body (`world.getRigidBody` on each piece's entity; an `ImportAnimationExtension`
  call `attachBodies(rootEntityId, world)` after `spawnPhysics`).
- **Two paths, chosen per instance:**
  - **Render time** (no piece has a body): the animation system's evaluator, on the animation
    clock, as a skinned instance. The pose's rig matrices give each piece's pose, written into its
    Object3D (position, quaternion, scale; three's traversal composes it, as the interpolation
    does for bodies) and its `TRANSFORM` (the authoritative pose gameplay code reads; its dirty
    copy at the next `MAIN` writes the same values). A plain mesh with morph targets is weighed
    as the skinned ones are (`morphMeshes`, through `primitiveNodes`, Phase 3's "Found for Phase
    4").
  - **Simulation** (E6: a piece has a kinematic body): the instance is posed at
    `APP_PHYSICS_STEP` instead, by a step system the install registers at order -1 (after the
    app's systems at 0, so a `playClip` in an app's step system starts in that step; before the
    character brains at -5 and controllers at -10, so a character reads the prop's motion for the
    step it moves in; the toolkit's `MovingPlatform` is at -100, whose velocities are constant per
    segment). Its playbacks advance by the fixed timestep × their speed per sub-step (times,
    fades, loops: the same `advancePlaybacks`, `stepDelta` the timestep), so its clip time is a
    function of the steps since `playClip`: deterministic on every visit and in both worker
    targets (the commands are captured per sub-step). A body piece gets
    `setNextKinematicTranslation` / `Rotation` from the pose of the end of that sub-step, so the
    physics sync and the interpolation move its mesh (the evaluator never writes it). The root's
    pose is read from its `TRANSFORM` at the step.
  - A body piece's body must be `POS_BASED`: a `DYNAMIC` or `FIXED` body on an animated node is
    warned and left to physics (the clip doesn't move it), and so is a body whose collider group
    (`index`) spans pieces of different anchors (they'd move rigidly with one). A headless body (an
    animated node with `isPhysObj` and no `keepMesh`) has no mesh entity, so no piece: warned
    (a follow-up if one is needed). A body takes no scale: an anchor's animated scale moves its
    mesh, not its collider.
  - **Riding:** each body piece carries the moving platform's user data the dynamic character
    reads (`Platform.ts`): `isMovingPlatform`, `velo` and `angVelo` from its pose's change over the
    sub-step (the hinge's velocity and the lid's turn: the character's floor velocity is `velo` +
    `angVelo` × its flat offset from the body, so a lid turning about x lifts what's on it by its
    distance from the hinge), and `friction` (0 while it turns about y, else 0.8, as
    `MovingPlatform` chooses). Written with `setUserData` only when they change (once to zero when
    the prop stops).
  - **The body-less pieces and morph meshes of a simulated instance** follow the pose between its
    last two steps at the bodies' interpolation fraction, so a body-less `Body` stays on its lid's
    interpolated body: the instance keeps the previous step's pose (`previousPose`, E5's buffer,
    here for this), and a kernel seam beside the presentation clock gives the fraction and stamps
    physics' interpolation shows this frame (`PresentationClock.ts`; physics' source is
    `PhysicsInterpolation.ts`). Without physics interpolation (`NONE`) they take the newest step's.
  - **Events and notifies** of a simulated instance are queued at its steps and told at the
    frame's `ANIMATION` with the others (presentation, as Phase 3 step 4 has them). An app that
    must act in the simulation on a clip's end counts steps itself; a step-time event is p384's.
  - Calls from frame code (UI, a key) take effect at the next sub-step, as `MovingPlatform`'s
    controls do; a scene's load code calls them before the release, so its first step plays them.
- **The chest's colliders** come from `physicsParams` in the check scene's code (per geometry
  index: `CONVEXHULL`, `POS_BASED`, `keepMesh`), so the p381 asset stays as built: a convex hull
  follows the lid's barrel from the hinge forward, where a primitive would be centred on the hinge
  (`ColliderBounds.ts`). Custom props in the GLB would work the same (the physics spawn reads
  either), at the cost of every spawn of the chest needing `physics()`.
- **What doesn't change:** a skinned instance's path, `playClip` & co. (their warnings say "an
  animated instance"), the merge, LOD and decal refusals. A piece is a plain mesh, but it moves:
  it's never merged (a spawn's `merge` leaves it out, a node's `merge` custom prop or `meshProps`
  entry asking is warned).

Steps:

1. This design.
2. The extraction's anchors, the seam, the prop instance and the render-time path (pieces posed on
   the animation clock, a plain mesh's morph targets). Tests: `AnimationGLTF.test.ts` (the
   anchors through a pivot and an empty), `AnimationSpawn.test.ts` (a node-animated import's
   pieces, their offsets, a grouped spawn, a rigid mesh under a joint), `AnimationPlayer.test.ts`
   (a piece posed by a clip under a moved root, a plain mesh's influences).
3. The simulation path: `attachBodies`, the step system, the step clock, the kinematic targets,
   the riding user data, the interpolation seam and the body-less pieces. Tests: the step sampling
   (real Rapier on `MAIN_THREAD` and the worker harness, `PhysicsWorkerRequests.test.ts`'s fake
   `Worker`: the body's pose after N steps equals the clip sampled at N × the timestep, the same in
   both targets), the refusals, the user data's velocities against a finite difference, the
   fraction seam.
4. The check scene `propAnimation` (`src/app/scenes/propAnimation/`, a debug scene): ground, the
   chest with its lid and body as kinematic bodies playing `Open` and `Close` in turn (a clip
   event each), a JSON character (`beakedRunner`, no brain) standing on the lid and a dynamic
   crate on its other half (the lid's motion reaches the probe's hash through it), a second chest without colliders playing `Rattle` (the render-time path), its
   `scenes.config.ts` entry. Seen in the browser on both worker targets, `?physicsProbe=` on each
   (the crate carries the hash), the character's path on `MAIN_THREAD`. Phase 4's end runs
   `yarn verify:scenes`.

As built (step 2):

- **The extraction:** `TransferableAnimation.primitiveAnchors` (`getPrimitiveAnchor`: the parsed
  objects' parents from the primitive up, the first that's a rig node), 14 transferred buffers.
  A skinned primitive gets one too (the Armature, when the import root is the scene), unused: the
  spawn takes only plain meshes as pieces.
- **The seam:** `ImportAnimationExtension.loadSpawnInstanceAsync` → `(spawn: ImportAnimationSpawn)
  => void`, with `pieces` (entity, object, geometry index) and the `manifest` beside `meshes`.
  `spawnImportedAsset` takes a node as a piece when it isn't GPU-instanced or skinned, has a mesh
  entity (not a collider-only physics node) and an anchor; the instance spawn is loaded, and the
  root made (`animationEntityId`), for skinned meshes or pieces. A piece gets no `merge` (warned
  when its custom props or `meshProps` ask). `attachBodies` is step 3's.
- **The instance** (`AnimationSpawn.ts`' `spawnAnimatedInstance`): no bones without skins.
  `AnimationData` gained `root` (the root entity's object), `pieces` (`AnimationPiece`: entity,
  object, anchor, offset, `isInRoot`), `hasWorldPieces` and `rootMatrix` (`@internal`). The
  offsets are cached per rig and geometry index (`WeakMap`), from the rig's rest world matrices
  and the manifest's transform. A piece with morph targets whose own node is in the rig joins
  `morphMeshes` (`primitiveNodes`, as a skinned mesh does).
- **The write** (`AnimationEvaluate.ts`' `writePieces`): anchor's matrix × offset (× the root's
  world matrix, updated first, for a top-level piece), into the Object3D (`matrix.fromArray`,
  then `decompose` into its position, quaternion and scale: the evaluator stays three-free) and
  the `TRANSFORM` (both storage modes, dirty). After the bone write in `poseInstance`, and at the
  spawn. **An idle instance whose root moved** (nothing playing, or paused) gets its pieces posed
  again (`hasPieceRootMoved`: the root's world matrix against `rootMatrix`, 16 compares, only for
  an instance with top-level pieces): a skin follows its root without a write, top-level pieces
  don't.
- **The player:** `inPlace` defaults to true for an instance with skins and false without (a
  prop's top node moving is its motion: the chest's `Rattle` hops its `Body`).
  `getBoneWorldMatrix` answers any rig node (a prop has no bones). The warnings and docs say "an
  animated instance".
- **Not weighed:** a morph-target mesh the pipeline moved into a pivot (its `primitiveNodes` is -1:
  the pivot isn't in the rig, and the weights track names the source node, which has no mesh
  after the move). No p381 asset has one; a follow-up if a prop needs it.
- Tests: `AnimationGLTF.test.ts` (the pipeline's encode of a rig with an animated node's mesh in a
  pivot, a static mesh under an animated node quantized in its own TRS, and one outside the rig:
  the anchors, and the offsets from the manifest's transforms: the static mesh at its node's
  offset, the pivot's at its node), `AnimationSpawn.test.ts` (a prop through the real feature: no
  bones, the pieces, anchors and offsets, the floor left out, the rest pose; a clip moving the
  base along x and turning the lid, a handle under it, the morph weight, the `TRANSFORM`; the root
  moved while paused; a grouped spawn; a rigid mesh following a skinned rig's joint),
  `AnimationPlayer.test.ts` (its fixture a character with a skeleton: in place by default).

As built (step 3):

- **Two kernel seams** (`physics()`' install sets both; the kernel and animation import nothing of
  physics' code): `PresentationClock.ts`' `setPresentationStepSource` / `getPresentationStep(world)`,
  the step clock the bodies are shown at this frame in fixed steps (physics' `getPhysicsShownStep`:
  the interpolation's `shownClock`, NaN while physics doesn't step), and `SimulationStep.ts`'
  `setSimulationStepSource` / `getSimulationStepIndex()` (physics' `getPhysicsSubStepIndex`, -1
  outside a sub-step). A target written at sub-step `n` is the body's pose in the snapshot stamped
  `n + 1`, so a step's pose is kept under that stamp.
- **The seam:** `loadSpawnInstanceAsync` resolves an `ImportAnimationSpawner` (`spawnInstance`,
  `attachBodies(rootEntityId, world)`). `spawnImportedAsset` calls `attachBodies` after
  `spawnPhysics` when bodies were made and the root is still alive. It warns itself
  (`warnAnimatedPhysics`): a collider-only node with an anchor (no mesh entity to follow), and a
  body whose collider-carrying nodes have different anchors (a plain node joining a lone body's
  group doesn't count).
- **`attachAnimationBodies`** (`AnimationSpawn.ts`): a piece whose entity has a body is kept with
  it when `bodyTypeSync()` is `KinematicPositionBased` (its target starts at its `TRANSFORM`, its
  user data written once), else taken out of `pieces` and left to physics, warned only when the
  import's own clips move its anchor or an ancestor (`getClipMovedNodes`: a `FIXED` base under an
  animated lid isn't warned). One kept body makes the instance `isSimulated`, with its
  `stepHistory` and `rootStepPose`. `AnimationPiece` gained `body`, `target` (7) and `platform`;
  `AnimationData` `isSimulated`, `stepHistory`, `rootStepPose`, and `pieces` / `hasWorldPieces`
  became mutable (`@internal`).
- **The step** (`AnimationStep.ts`' `evaluateAnimationStep`, the runtime's `evaluateStep`, from
  `animationStepSystem` at `APP_PHYSICS_STEP` order `ANIMATION_STEP_ORDER` -1): per simulated
  instance, the root's pose from its `TRANSFORM`; skipped when nothing plays, nothing changed and
  the root didn't move (its bodies hold); else `advancePlaybacks` by the step (`stepDelta`: the
  timestep), `samplePose`, the pose kept, the rig's matrices, and each body piece's target (root ×
  anchor × offset, `decomposeRigidMatrix`: three-free, its scale taken out) through
  `setNextKinematicTranslation` / `Rotation`, then its velocities.
- **Riding:** each body piece's `PiecePlatformData` (`isMovingPlatform`, `velo`, `angVelo`,
  `friction` 0 while it turns about y over 0.001 rad/s, else 0.8) is one object mutated in place
  and passed to `setUserData(…, true)` only when a value changed (the worker proxy keeps the
  reference; its command is a clone). The velocities are the step's: the target's change over the
  timestep, the turn as next × conjugate(previous) the shorter way round.
- **The history** (`AnimationStepHistory`): 8 slots of pose and morph weights with their stamps,
  not 2 or 3: on `WORKER_THREAD` the shown clock trails the steps issued by the interpolation's
  delay plus a snapshot's arrival. After an idle gap, the newest pose is kept again at the stamp
  before the new one, so a blend doesn't spread the step's change over the gap.
- **The frame** (`presentSimulatedInstances`, run before `evaluateAnimation` by the runtime's
  `evaluate`, now in `AnimationRuntime.ts`, so the frame's and the step's evaluators don't import
  each other): an instance with body-less parts (bones, pieces without a body, morph meshes) gets
  its pose blended between the slots around the shown step clock (`blendPoses`, the weights
  lerped; the newest without a clock, the oldest or newest past the ends), then its bones, its
  body-less pieces (`writePieces` skips a body piece) and its morph meshes written. `pose` and
  `morphWeights` are then the presentation's. `evaluateAnimation` skips simulated instances; the
  events and notifies their steps queued go out at its end.
- **The evaluator's parts** the step shares, now exported (`@internal`): `stepDelta`,
  `advancePlaybacks`, `samplePose`, `findClip`.
- Tests: `AnimationStep.test.ts` (real Rapier on `MAIN_THREAD`, the steps driven as the driver
  does: the bodies at the clip sampled at 41 steps × the timestep, the animation system leaving
  them; the user data's velocities and their zero at the clip's end; the root moved with nothing
  playing; the handle, body-less, blended at a shown clock half way between two steps, the newest
  past it and the oldest of the 8 before; a clip played between steps giving the same poses on two
  runs; a `DYNAMIC` body left out and warned; a collider without its mesh; colliders moving
  apart), `AnimationStepWorker.test.ts` (the real worker module and Rapier behind an in-process
  fake `Worker`, the commands captured per sub-step and sent with it: the same poses, and the
  proxy's user data), `RigMatrices.test.ts` (`decomposeRigidMatrix` against three on each branch,
  scaled), `PoseBlend.test.ts` (`blendPoses`, a rotation in the other hemisphere),
  `PresentationClock.test.ts`, `SimulationStep.test.ts`. The prop they share is
  `AnimationStepTestProp.ts` (`@internal`, imported by tests only).

As built (step 4):

- **The scene** `propAnimation` (`src/app/scenes/propAnimation/`, a debug scene; `scenes.config.ts`:
  `probeSteps: 300`): three `treasureChest`s spawned one after another (i040), each with its own
  app id prefix:
  - **Left** (`propChestKinematic`): `Lid` and `Body` `POS_BASED` with a `CONVEXHULL` each, through
    `physicsParams` by the manifest's order (the file's traversal: the lid's mesh, then the
    body's; the scene warns when the middle chest's lid gets no body, should that order change).
    `Open` and `Close` by `crossFadeTo` (duration 0, `ONCE`) from an `APP_PHYSICS_STEP` system at
    steps 30 and 150 of every 240 (`getPhysicsSubStepIndex`, which restarts with each load's
    world), not from the clip events: an app acting in the simulation counts steps.
  - **Middle** (`propChestLidOnly`): the lid's collider alone, `Rattle` looping: its `Body` is a
    body-less piece of a simulated instance. A dynamic crate (the scene JSON's) starts on the lid.
  - **Right** (`propChestRenderTime`): no colliders, `Rattle` looping on the animation clock.
  - The rider: a JSON character (`characters`, inline, no brain), `HUMANOID_CAPSULE` 0.6 m tall,
    radius 0.15, `groundDetectorOffset` 0.09. **Found:** the body plan's floor sensor is a ball of
    0.8 × the radius at `groundDetectorOffset` (an absolute 0.3 m by default) above the capsule's
    bottom, so a capsule under about 0.35 m of radius never touches the floor with the default (a
    0.12 m one floated: never grounded, its air friction 0, sliding off the stage). A small
    character sets the offset with its radius.
- **Seen** (the running dev server, WebGL2 in WSL2's Chromium, positions sampled through the page's
  engine modules; then the scene runner on WebGPU, the Windows Chrome 157, AMD RDNA 3):
  - The left lid opens from step 30 (-92° at 53, past to -111° and back to -110°), closes from step
    150 (0 by about 200), opens again at 270. The rider, grounded on the closed lid with
    `isOnMovingPlatform`, is carried up and back as it opens (y 0.89 → 1.24, z 0 → -0.47), ends on
    the open lid's rim, and drops off as it closes.
  - The crate rides the rattling lid about a second, slides off its curved top and rests on the
    ground behind the chest by step 100: the same positions in `MAIN_THREAD` and `WORKER_THREAD`.
  - The middle chest's body-less `Body` and the right chest's render-time one move alike; on a
    worker target a few steps apart (the animation clock against the shown step clock, which
    trails the steps by the snapshot's lag): expected, the body-less one stays on its own lid.
  - `yarn verify:scenes --only propAnimation`: no console errors in any configuration, the probe
    hash the same in `workerSab`, `workerMsg` and `mainThread` (`b9e47d22`), the rider's path on
    `MAIN_THREAD` (`FALL/IDLE`).

Verification (2026-12-09): `yarn verify:scenes`, every scene × the six configurations, WebGPU in
the Windows Chrome 157 (AMD RDNA 3): 4 passed (`propAnimation`'s), 401 failed, every one on the
system order (`APP_PHYSICS_STEP: added animationStepSystem@-1`, step 3's system, in every world
since the feature is installed); their probe hashes, character paths and snapshots matched. Two
differences besides: `exampleEcs`' `workerMsg` snapshot (mean 0.215, 0.32 %, the worker message
path's timing, as in Phase 3) and `testDebugScene`'s `stats.panels` page shot (mean 0.907, 0.56 %:
the TFPS label's live number, its width). `yarn verify:scenes --update` recorded all 405 cases,
`propAnimation` again at `b9e47d22` on the three physics targets.

### Phase 5: Debug, measurement and the showcase — done

The plan's list: the profiler (bones per skinned mesh in the census; an Animation stat, instances
evaluated and skipped and ms); a skeleton overlay (the debug draw's lines, toggled per entity from
its window: the section registry is p384's, so until then a debug tab toggle); `animationShowcase`
(the p381 models on a row each, each playing its clips, a camera preset per row, its
`scenes.config.ts` entry and baselines); SBP (a budget for the `_engine/features/animation` group,
the install only, the evaluator lazy) and the bench re-run on the real code.

The design (step 1, 2026-12-09):

- **The animation figures** (`AnimationStats.ts`, the install's part, three-free): one module-level
  record the install's two systems and the runtime share. Measured only while held
  (`acquireAnimationStats` / `releaseAnimationStats`, refcounted): the systems check one boolean,
  so an unheld build pays nothing but it.
  - Counted per frame: `instances` (the world's), `posed` (the frame's evaluator posed it, or a
    simulated one's body-less parts were presented), `idle` (skipped: nothing playing or paused,
    nothing dirty; its pieces re-posed after a root move still count as idle), `steps` (simulated
    instances posed at the sub-steps, summed over the frame's sub-steps).
  - Timed with `readStatsClock` around `runtime.evaluate` (`frameMs`) and `runtime.evaluateStep`
    (`stepMs`, summed over the frame's sub-steps), in the systems, so the bone writes, pieces and
    morph weights are in it and three's `skeleton.update()` (the render's) isn't.
  - A read gives the means since the last read (sums and a frame count, reset by the read), so the
    profiler's update rate is the window; nothing allocates (a reused result object).
- **Where they show: the profiler's Overview, not the on-screen stats panels.** The panels
  (TFPS, FPS, CPU, PHY, GPU, CPT) are the frame's own figures in a fixed list owned by the
  debugger; a feature's figures are a stats source (`registerStatsSource`, the documented path
  for code that isn't the debugger's). The feature's debug hook (`ctx.onDebug`, gated by
  `IS_DEBUG_ENV`; its code in `features/animation/debug/`) registers `animation`: label
  "Animation", `acquire` / `release` the hold, `availability` "no animated instance" while the
  world has none, `format` "12 posed · 3 idle of 15 · 0.21 ms" (and "· 4 steps 0.05 ms" with
  simulated instances). It's under the Overview's "App" rows (any source the debugger doesn't
  build in), which is a wart, not a reason to make the debugger import the feature.
- **The census' skinning** (`_dbg__Census.ts`): `census.skinning`: `skeletons` and `bones` (each
  in view / total) and `maxBones`. A skeleton counts once however many meshes share it (a body and
  its clothes, `ualMannequin`'s two), in view when one of its meshes is (three updates a skeleton
  once a frame when one of its meshes draws, its bones' matrices into one buffer: the bones are
  the CPU and upload cost). Unique skeletons by a `Set` reused across walks. The Objects tab's
  SkinnedMesh row gets them as its sub line ("2 / 4 skeletons · 130 / 260 bones · max 65"), and
  the "Over time" sparklines nothing. The debugger's `CLAUDE.md` census line says so.
- **The Animation drawer tab** (`features/animation/debug/_dbg__AnimationTab.ts`, id
  `animationControls`, icon `personRunning` (see step 3's As built), after `charactersControls` in
  `DEFAULT_DEBUG_DRAWER_TAB_ORDER`): the default world's instances as a `debuggerListCMP` list
  (the root entity's debug name or app id, else the import id; its sub line the bones or nodes,
  the clips playing and their weights, `simulated` for a prop with bodies), each row's toggle the
  skeleton overlay. Above it: "Skeletons" (all instances, an override of the rows), "On top" (no
  depth test, the default) and the joint axes' size. The list refreshes at the tab's rate (a
  monitor), not per frame. The state: the global toggles in LS (`AEK_debugAnimation`), the rows'
  per visit (an entity id doesn't survive a scene change). p384's entity window section takes the
  row toggle over.
- **The skeleton overlay** (`features/animation/debug/_dbg__SkeletonOverlay.ts`): one line object
  of the lines feature (`createLines`, `growth: 'GROW'`, refilled each frame; its debug code imports
  `lines/Lines.ts` as the physics wireframes and the character gizmos do), marked a debug helper,
  refilled by a system at `APP_RENDER_SYNC_ORDER.DEBUG_DRAW` (after the animation and the
  culling) while any instance is shown. Per shown instance, from `worldMatrices` and the root's
  world matrix (the bones aren't in the scene graph, so three's `SkeletonHelper` can't be used):
  a segment from each node's parent to it (a top node from the root's origin, dashed), and at
  each node three short axis ticks (x red, y green, z blue), their length the tab's setting
  (default 4 cm, in the root's space, so a scaled instance's scale with it). Skin joints one
  colour, the other rig nodes (a prop's, a morph node) another. Without
  `lines()` (`isLinesInstalledFor`), the toggles are disabled with that reason. A deleted
  instance drops out of the overlay at its next refill; the overlay's line is disposed when the
  last instance is hidden and at a scene exit.
- **`animationShowcase`** (`src/app/scenes/animationShowcase/`, not a debug scene: the feature
  page shows it in Phase 6): a stage of rows facing the overview camera, each a model's copies
  side by side, each copy playing one clip on `LOOP` in place, its clip's name under it
  (`createText`, `plexSans`, the toolkit's) and the row's title at its left end. The models' own
  materials, the ground `triplanarGrid`, a sun with shadows. The rows (front to back):
  1. `ualMannequin` × `ualHumanoid`: `Idle_Loop`, `Walk_Fwd_Loop`, `Jog_Fwd_Loop`, `Sprint_Loop`,
     `Crouch_Fwd_Loop`, `Jump_Loop`, `Dance_Loop`, `Pistol_Idle_Loop`, and the gap clips'
     `Tumble_Loop` and `Walk_Stop_L`.
  2. `aekashaMannequin`: the same ten (the same skeleton).
  3. `mpfbHuman` × `mpfbHumanClips` / `mpfbHumanGapClips`: the same ten names (its 164 bones: the
     first time it plays in the engine).
  4. The player (`ualMannequin`): a crossfade cycle (Idle → Walk → Jog → Sprint, 2 s each, 0.3 s
     fades, on the clip events' clock), `PING_PONG`, reverse (speed -1), half and double speed,
     a 50/50 walk and jog blend (`setClipWeight`), a `ONCE` chain (`Jump_Start` → `Jump_Loop` ×2
     → `Jump_Land` on `END` events), and footstep notifies on `Walk_Fwd_Loop`
     (`registerClipNotifies`) flashing its label ("L" / "R").
  5. `horse`: its 13 clips.
  6. `roboticArm`: its 3.
  7. `tentacle`: its 3 (the morph target's pulse).
  8. `treasureChest`: `Rattle`, and `Open` / `Close` in turn on `END` events (the render-time
     prop path, no colliders).
  - **The camera presets:** a pose per row (in front of it, a little above, framing its width,
    computed from the rows' table) and the overview (the scene's camera JSON). Keys 1-8 and 0
    (`animationShowcaseKeys.inputMap.json`) move the camera there with a 0.8 s ease on the frame
    clock; `?animationShowcaseView=<row id>|overview` starts it there (the scene runner's
    variants, as `textShowcase`'s stations).
  - **Its `scenes.config.ts` entry:** variants `overview` and one per row (9 runs × the six
    configurations), and the `debugger` configuration's shot of the Animation tab (`tabs:
    ['animationControls']`). The test bridge's fixed 1/60 s frames drive the animation clock, so
    the snapshots are stable (as `skinnedBounds`' since Phase 3). No physics bodies: the probe
    hash is the empty world's.
  - Its data is in every first download (the `app` group, a few hundred bytes); its code is its
    scene's chunk.
- **SBP:** `yarn sbp`'s report names what of `_engine/features/animation` is in the first download:
  expected `AnimationFeature.ts`, `AnimationSystem.ts`, `AnimationStats.ts` and the install's hooks;
  `AnimationPlayer.ts` and `AnimationNotifies.ts` come with a scene that calls them (the entry's
  re-exports are side-effect free), the extraction, the spawn and the evaluators are lazy chunks.
  The group's budget is `suggestBudget` of what it measures (a code comment says what's in it);
  anything else there is moved out first. The lazy chunks' sizes go in the As built, not budgets.
  `bundle.json` waits for Phase 7 (Phase 1's note).
- **The bench on the real code** (`?animBenchPath=engine`, `ENGINE`): the characters are spawned
  through the import (`spawnImportedAsset('ualMannequin')`: entities, real `SkinnedMesh`es, culled
  by their spheres; the scene JSON gains `importedAssets` `ualMannequin` and `ualHumanoid`), each
  playing the workload's 18 clips (`playClip` once, at weight 0, from its instance's offset), its
  weights written each frame by the bench's system (`setClipWeight`, at order -0.3, before the
  animation's -0.4). The engine's own system does the work, so the bench brackets it: a system at
  -0.35 reads the clock, one at -0.45 reads it again (`animMs`: the evaluator with its bone writes;
  `matricesMs` is 0: the roots' world matrices are the render traversal's, in the CPU frame). The
  weight writes are timed apart (`driveMs`).
  - **The layer's mask:** the evaluator has no per-bone weights yet (p384), so `ENGINE` plays
    `Pistol_Idle_Loop` whole at its weight: a few more tracks than the spike's filtered clip (an
    over-estimate), and a pose the mixer's doesn't match. The pose check's `exact` part runs
    against the mixer as for every path; its `workload` part is against `EVAL` (the same method)
    on `SINGLE` and `BLEND` and is n/a on `FULL`.
  - **Allocation, split:** under the engine's animation modules (the evaluator: must be the static
    path's figure) and under the bench's driver (its `setClipWeight` calls: a fractional weight
    passed to a call V8 doesn't inline is a boxed double, 16 B, so up to 18 × 16 B a character a
    frame from the API itself; a finding for p384's graph, which writes its weights inside, not
    through the API).
  - The runs: `--paths static,mixer,eval-direct,engine` at 10, 50 and 100, then `--counts 100
    --workloads single,blend`, recorded here with a verdict: `ENGINE` within 10 % of
    `EVAL_DIRECT` per character (it adds the playbacks' times, fades and the in-place channels),
    its evaluator allocating nothing; otherwise the gap is found before the phase ends.

Steps:

1. This design.
2. The profiler: `AnimationStats.ts` and its hold, the systems' measurement and the runtime's
   counts, the stats source from the debug hook, the census' skinning and the Objects tab's row.
   Tests: `AnimationStats.test.ts` (counted through `animationSystem` on a test instance: posed,
   idle, the means and their reset, nothing measured unheld), `_dbg__Census` (skeletons shared by
   two meshes counted once, in view when one is), `_dbg__ProfilerObjects.test.ts` (the sub line).
3. The Animation tab and the skeleton overlay. Tests: the segments and ticks written for a
   two-bone instance under a moved root (the line writer's buffer), a deleted instance dropped,
   the tab's rows.
4. `animationShowcase`, its input map and its `scenes.config.ts` entry; seen in the browser (WebGPU
   and the WebGL2 fallback), `yarn verify:scenes --only animationShowcase` recorded.
5. SBP and the bench: the group's budget, the `ENGINE` path, the runs and the verdict. Phase 5's
   end runs `yarn verify:scenes` (the system order: the bench's and the overlay's systems are the
   scenes' and the debugger's own, so only the new scene's runs should differ).

The user's calls on the design (2026-12-09): the Animation figures in the profiler's Overview, not
the on-screen stats panels; the showcase's runs all kept (the overview and every row).

As built (step 2):

- **`AnimationStats.ts`** as designed. The evaluators count into `animationFrameCounts`
  (`ANIMATION_COUNT.POSED`, `IDLE`, `STEPS`, an `Int32Array`) whether or not anything holds the
  figures, and `animationSystem` zeroes them after every frame (folding them first while held), so
  an unheld count never grows. A simulated instance's sub-steps run before the frame's
  `APP_RENDER_SYNC`, so the frame's system folds that frame's steps. `posed` counts
  `evaluateAnimation`'s posed instances and the simulated ones `presentSimulatedInstances` wrote;
  a simulated instance with no body-less part is in neither `posed` nor `idle`.
- **The debug hook** (`AnimationFeature.ts`' `registerAnimationDebugAsync`, gated by
  `IS_DEBUG_ENV`) loads `debug/_dbg__AnimationDebug.ts`, whose `_registerAnimationDebug` registers
  the `animation` stats source (`formatAnimationStats`). Step 3's tab goes in the same module.
- **The census:** `CensusSkinning` on `SceneCensus.skinning`, counted in `visit` through two
  `Set<Skeleton>`s cleared after each walk; the Objects tab's `getKindSub` takes the census.
- **Seen** (the running dev server, `skinnedBounds`, WebGL2 in WSL2's Chromium, the profiler
  opened with F8): the Overview's App rows "Animation 4 posed · 0 idle of 4 · 0.11 ms"; the
  Objects tab's SkinnedMesh row "2 / 4 skeletons · 73 / 133 bones · max 65" (the mannequin's 65,
  the horse's 47, the arm's 8, the tentacle's 13). No errors.
- Tests: `AnimationStats.test.ts` (two one-bone instances through `animationSystem` and the real
  evaluator, the stats clock mocked: nothing measured unheld and the counts still zeroed; posed,
  idle, a sub-step's count folded, the means and their reset, the release),
  `_dbg__Census.test.ts` (the first census test: three skinned meshes, two sharing a skeleton, one
  in view; the walk starting again), `_dbg__ProfilerObjects.test.ts` (the SkinnedMesh sub line),
  `debug/_dbg__AnimationDebug.test.ts` (the row's text).

As built (step 3):

- **The tab** (`debug/_dbg__AnimationTab.ts`, created by `_registerAnimationDebug` after the stats
  source): `animationControls`, its icon a new built-in, `personRunning` (the user's call
  2026-12-09: not the film camera, a figure in motion; `svg/person-running-motion.svg`, drawn
  for the engine in Bootstrap Icons' form: a runner with three speed stripes trailing it, rounded
  strokes on `currentColor`; on `aekasha/ui` as `personRunningIcon`, in the Hub's design page's
  icon gallery, which reads `BuiltInIcons.ts`), after `charactersControls` in `DEFAULT_DEBUG_DRAWER_TAB_ORDER`,
  `keepOnSceneChange`, refreshed every 500 ms. Its pane: "Skeletons" (`showAll`), "On top",
  "Axis ticks" (0-0.5 m, default 0.04), saved in `AEK_debugAnimation` (the tab's `persistKeys`,
  over `skeletonOverlaySettings`); with no `lines()` they're disabled under a note. Its list
  (`getAnimationTabRows`): a row is titled by the root's debug name, else its import's id (in
  italics: every entity has an app id, a generated one unless the spawn's prefix made it, so it's
  the sub line `[appId] [entityId]` instead); its description the rig's bones (nodes for a prop),
  then "paused" and the first three clips with their weights ("Walk_Fwd_Loop 1.00, +1"), or "at
  rest"; the badge `SIM` for a simulated prop; the toggle its skeleton, on for every row while
  "Skeletons" is. Its icon is a new built-in, `bone` (the user's call 2026-12-10, over the
  character's `personArmsUp`; `svg/bone.svg`, drawn for the engine as `personRunning` is: a
  diagonal shaft with two knobs at each end, filled; on `aekasha/ui` as `boneIcon`).
- **The overlay** (`debug/_dbg__SkeletonOverlay.ts`) as designed, with these choices: five `THIN`
  lines (a line has one colour, so joints, other nodes and the three axes are a line each);
  dashes need the `FAT` backend, so a top node's link from the root's origin is solid, in its
  node's colour. Which nodes are joints is a mask per rig from the instance's skeletons (cached).
  The lines are persistent, made on the first show, hidden while nothing is shown (the system
  removed then). The shown instances are forgotten at every scene enter
  (`registerOnAllSceneEnters`, from `installSkeletonOverlay`); a deleted one isn't drawn (the
  refill walks the world's instance list), its id kept until then.
- **Seen** (the running dev server, `skinnedBounds`, WebGL2 in WSL2's Chromium, "Skeletons" on,
  0.08 m ticks): the mannequin's and the arm's skeletons in amber over them with their axes, the
  tab's four rows (the tentacle's 14 nodes: its 13 joints and the morph node), no errors.
- Tests: `debug/_dbg__SkeletonOverlay.test.ts` (a joint and a node off the skin under a moved,
  turned and scaled root: each line's segments, the ticks scaled with the root),
  `debug/_dbg__AnimationTab.test.ts` (the rows: a named and an unnamed instance, the clips past
  three, `SIM`, a row's toggle, "Skeletons", paused, a removed instance gone).

As built (step 4):

- **The files** (`src/app/scenes/animationShowcase/`): `animationShowcase.scene.json` (the camera,
  an ambient light and a sun with shadows over the stage, a 90 × 100 m ground, a background
  colour, the 11 imports, `plexSans`, the input map, a material per row), `animationShowcase.ts`
  (the spawns, labels, the player row's behaviours, the chest's Open / Close, the camera's moves,
  the frame clock), `animationShowcaseRows.ts` (pure: the rows' table, `getCopyX`, the overview's
  pose and `getRowPose`), `animationShowcaseKeys.inputMap.json` (`view0`-`view8` on the keys
  0-8) and `animationShowcaseRows.test.ts`.
- **The row order changed from the design's:** narrow rows in front, wide ones behind, so a row's
  preset (above and in front of it) looks over the rows before it: 1 chest, 2 tentacle, 3 arm,
  4 the clip player, 5 `ualMannequin`, 6 `aekashaMannequin`, 7 `mpfbHuman`, 8 horse, 7 m apart
  (the horse 8). The keys follow it. The wide rows' presets still show the heads of the row in
  front along their bottom edge.
- **Materials:** glTF materials are never imported (`SpawnImportedParams.material`), so each row
  spawns with one of the scene's: vertex colours for the chest, tentacle, arm and
  `aekashaMannequin` (their colours are in them), a plain colour for `ualMannequin`, the player
  row (blue, told apart from row 5), `mpfbHuman` (skin; its seven textured materials aren't
  shown) and the horse.
- **Labels:** `createText` (`plexSans`, PLANE facing +z): a copy's clip under it (0.17 m, 0.8 m in
  front) and the row's title centred in front of them (0.3 m, 1.6 m in front), so a preset frames
  the title with the row. The player row is spaced 2.4 m for its longer labels.
- **The player row** (`PLAYER_BEHAVIOURS`): `crossFadeTo` round Idle, Walk, Jog, Sprint every 2 s
  (0.3 s fades, the frame clock's scheduler), `Interact` on `PING_PONG`, Walk at speed -1, Jog at
  0.5, Walk at 2, `Walk_Fwd_Loop` and `Walk_L_Loop` at 0.5 each (one length: a diagonal walk),
  a `ONCE` chain on clip events (`Jump_Start`'s END → `Jump_Loop`, its second LOOP →
  `Jump_Land`, its END → a second's rest → again), and notifies: two on `Walk_Fwd_Loop` (`a` at
  0, `b` at 0.667 s; registered for the clip, so every instance playing it passes them, the
  listener filtering by entity), the label showing the last ("notify "b" at 0.67 s") in yellow
  for 0.25 s. Not footsteps (their times aren't measured): the notifies' timing, shown.
- **The chest:** `Rattle` looping, `Open` / `Close` each `ONCE` on the other's END a second later
  (`crossFadeTo`, duration 0, `from: 0`: a clip already on the player keeps its time otherwise),
  and one at rest.
- **The camera:** keys 1-8 a row's preset, 0 the overview (16 m up, 18 m in front, looking at the
  stage's middle), moved over 0.8 s (smoothstep) by the frame system; `getRowPose` looks down
  at 32° at a point a little in front of the row, as far as the row's width needs at the camera's
  field of view and aspect (read at the key press). `?animationShowcaseView=` starts there.
- **Its `scenes.config.ts` entry:** the variants `overview` and one per row id, the debugger
  configuration's shot of `animationControls`.
- **Seen** (the running dev server, WebGL2 in WSL2's Chromium): the overview and the chest,
  tentacle, player, `mpfbHuman` and horse presets; every row plays (the chest's lid open on its
  cycle, the tentacle's `Strike`, the horses' `Death` lying down, `mpfbHuman`'s 164 bones
  posed), no errors. Then `yarn verify:scenes --only animationShowcase --update` (WebGPU, the
  Windows Chrome 157, AMD RDNA 3) recorded its 45 runs (the 9 variants × the four physics targets
  and prodTest, plus the debugger configuration's Animation tab with the 60 instances), no console
  errors, the probe hash the empty world's (`811c9dc5`); a plain run straight after passed all 45
  (the snapshots stable on the test bridge's fixed frames).
- Tests: `animationShowcaseRows.test.ts` (the ids, the order, a key per row; each preset frames
  its row's end copies, feet and heads, at 16:9 and 4:3).

As built (step 5):

- **SBP, as designed.** `yarn sbp` (2026-12-10): `_engine/features/animation`'s first download is
  903 B gzip in three modules, `AnimationFeature.ts` (the import extension, the `ANIMATION`
  hooks, the debug hook's loader), `AnimationSystem.ts` and `AnimationStats.ts`; nothing to move
  out. Its budget is `suggestBudget`'s 2 KiB. The lazy chunks: `AnimationGLTF.js` 2.2 KiB (the
  assets worker's copy, `@AssetsWorker`, 2.6 KiB, with `ClipFormat.ts`), `AnimationSpawn.js`
  8.7 KiB (the spawn, the evaluators, `PoseBlend`, `RigMatrices`, `ClipBinding`, `SkinnedBounds`,
  `AnimationStep`), `AnimationPlayer.js` 1.5 KiB (the player and the notifies, with
  `animationShowcase`), `ClipFormat.js` 0.8 KiB (shared by the player and the spawn). No three
  code joins the first download (the `three` group unchanged).
- **The rest of the branch's first download** failed three budgets: the initial (442.1 KiB, over
  441), `assets/index.js` (437.4, over 437) and `app` (38.1, over 37). Against the baseline:
  animation +903 B, `animationShowcase`'s data +1,357 B (`app`; the design's "a few hundred
  bytes" missed its 11 imports' entries), the presentation clock (`physics` +196 B, `kernel/loop`
  +84 B) and the import extension (`kernel/assets` +39 B). Raised as `sbp.config.ts` has before:
  441 → 444, 437 → 439 and 37 → 40 KiB.
- **Found:** an import's and a texture's `__fileSize`, `__bytes` and `__vramBytes` ship in the
  production data, read only by debug code (and the streaming manifest's gather): 2.2 KiB of the
  data's 35.8 KiB gzip, 0.3 of it the showcase's. Filed as
  `docs/issues/i142_debug-only-asset-figures-in-production-data.md` (Phase 7).
- **The `ENGINE` path** (`animationBenchEngine.ts`, `?animBenchPath=engine`) as designed: the
  scene JSON gains `importedAssets` `ualMannequin` and `ualHumanoid` and a material,
  `animationBenchMannequin` (the GLB's own body colour: glTF materials are never imported, and an
  unregistered material warns per mesh in the debug env); the spike's paths still load the GLBs
  with three's `GLTFLoader` (and the pose check's references on every path). The driver at -0.3
  writes the 18 weights a character (`driveMs`), systems at -0.35 and -0.45 bracket the engine's
  system (`animMs`; `matricesMs` 0).
- **The engine's pose check runs a pose a frame** on the grid's first character (paused: the
  clips' times and weights set at -0.3, its bones read with `getBoneWorldMatrix` at -0.45, less
  its root's position), against the poses `checkBenchPoses` keeps (`BenchCheckPose`: the mixer's
  and `EVAL`'s bones at each of its 280); then its clips go back to their offsets, playing. It
  runs after the scene's load (the first load's frames start after it), so the probe installs
  only when it ends (the CLI waits up to 60 s). `PoseGap.engine` is null where it isn't measured.
  `root`'s tracks are ground-plane translations only, so the engine's in-place playing poses
  `root` at rest, as the other paths' dropped tracks do.
- **The allocations, split** (`isEngineAnimationUrl`): the engine's animation from its own
  system (`sumAllocationsUnder` and `listAllocationSites` take an `isSkipped`: a subtree under the
  bench's code is the driver's), and the scene code's (the driver with the player calls it makes).
  The table gains "Drive ms" and "Engine animation allocates B/frame", and "Animation allocates"
  is "Scene code allocates". `formatEngineVerdict`: at the largest count with both, `engine` at
  most 110 % of `eval-direct` a character (`ENGINE_VERDICT_SHARE`) and its system's allocations at
  most 1 B a character a frame over static's; the CLI prints D1's verdict only with `eval`, the
  engine's only with `engine`. Every path is the default `--paths` now.
- **A short check** (10 characters, `single`, 30 + 60 frames): the engine's pose check exact 0.056
  mm from the mixer (the spike's figure), 0.001 mm from `EVAL` on the workload. Too short a
  warm-up for its times and allocations (V8 hasn't optimized yet: the scene code's own 625 B a
  frame on `eval-direct`); the runs use 120 + 300.

The runs (2026-12-10): `npx tsx devTools/bench/animationBench.ts --paths
static,mixer,eval-direct,engine`, then `--counts 100 --workloads single,blend`, as Phase 0's:
WebGPU in the Windows Chrome 157 on an AMD RDNA 3 GPU (WSL2), the debug env, 3 runs a case, 120 +
300 frames, a figure the frames' mean and the runs' median. "Per character" is the animation's
time over the count (`engine`: the engine's system, its bone write in it; the others: the bench's
system with the matrices).

- **The first runs missed the verdict on one clip:** `engine` 8.7 µs a character against
  `eval-direct`'s 7.2 (122 %) on `single`, 92 % on `blend` and 85 % on `full`. Its per-clip cost
  was half the spike's (about 1 µs a clip against 2), its fixed cost 2.5 µs more.
- **The gap: the bone write's copy.** `writeBoneMatrices` computed the rig's matrices into
  `worldMatrices`, then copied each into its bone's `matrixWorld` (65 × 16 floats into three's
  arrays). Timed apart on `single` (2 runs each): without the copy 7.3 µs (from 8.8); without
  advancing the weight-0 playbacks, or without their sample calls, no gain (9.4 and 9.3). **Fixed:**
  each bone's `matrixWorld.elements` is a `Float32Array` view of its 16 floats of `worldMatrices`
  (`viewBoneMatrices`, `AnimationEvaluate.ts`, set by the spawn), so the evaluator's write is the
  bones' and nothing copies (E7's bone write, the same values: the copy widened the same 32-bit
  floats). Three's skinning reads them by index; nothing of three's writes them (the spawn gives
  the bind matrix and the inverses, the bones' auto updates are off).
- **Two allocations a frame, fixed:** the presentation clock returned its doubles (a double a
  function V8 doesn't inline returns is boxed), read every frame by `animationSystem` and by
  `presentSimulatedInstances` (with no simulated instance too). Its sources and readers write into
  a `Float64Array` now and return whether they had one (`readPresentationAdvance`,
  `readPresentationStep`; physics' `readPhysicsPresentationAdvance`, `readPhysicsShownStep`).
- **The figures, fixed** (full workload, 3-6 clips a character):

  | Count | Path | Per character µs | CPU frame over static ms | GC ms/s | Animation allocates B/frame |
  |---:|---|---:|---:|---:|---:|
  | 10 | mixer | 40.3 | 0.32 | 3.4 | 83,562 |
  | 10 | eval-direct | 22.9 * | 0.26 | 0 | 45 |
  | 10 | engine | 21.0 * | 0.45 | 2.0 | 34 |
  | 50 | mixer | 32.8 | 1.12 | 18.1 | 418,669 |
  | 50 | eval-direct | 15.2 | 0.20 | 0 | 51 |
  | 50 | engine | 11.4 | -0.08 | 0 | 20 |
  | 100 | mixer | 31.0 | 2.42 | 20.6 | 832,806 |
  | 100 | eval-direct | 13.5 | 0.67 | 1.0 | 15 |
  | 100 | engine | 9.8 | 0.12 | 0 | 10 |

  `engine`'s allocation column is its system's (the driver's apart: 29-38 B a frame, the
  harness's `performance.now()` with the weight writes); the others' the bench's code. The static
  path: 6.3-8.0 µs a character, 0 GC. \* At 10, both spike and engine spread widely over the runs
  (14-27 µs): fewer calls a frame, so V8 settles later; Phase 0's 10 had one such run too.
- **At 100, by workload** (µs a character; the engine's driver, its `setClipWeight` calls):

  | Workload | mixer | eval-direct | engine | engine / eval-direct | Driver ms |
  |---|---:|---:|---:|---:|---:|
  | single (1 clip) | 12.4 | 7.3 | 7.0 | 95 % | 0.140 |
  | blend (2-3 clips) | 24.0 | 11.8 | 8.5 | 72 % | 0.194 |
  | full (3-6 clips) | 31.0 | 13.5 | 9.8 | 73 % | 0.210 |

- **The verdict: it stands.** `ENGINE` is within 10 % of `EVAL_DIRECT` a character on every
  workload (95 %, 72 %, 73 %), cheaper with more clips: Phase 3's sampler accumulates only a
  clip's tracked bones and finds its keys by frame (Phase 0's headroom). Its evaluator allocates
  0.1-0.2 B a character a frame (sampled), under the bar.
- **The pose check:** the engine's exact part 0.056 mm from the mixer (the spike's figure, bar 0.1
  mm); its workload part from `EVAL` 0.001 mm (`single`) and 0.016 mm (`blend`): the same method,
  to the sampler's slerp of a wide step.
- **Found:**
  - The design's driver finding didn't happen: 18 `setClipWeight` calls a character cost 1.4-2.1
    µs and 0.3-0.4 B a frame (the weights aren't boxed: V8 inlines the call). The API is fine for
    a per-frame driver; p384's graph needn't avoid it for that.
  - 10-20 B a frame stay sampled under `animationSystem`, the same at every count (0.1-0.2 B a
    character at 100). Starting the clock's fields as doubles didn't change it, and it's sampled in
    sites that can't allocate too (`composeTRSMatrix`), so part of it is the sampler's attribution.
    Not chased further.
  - The whole CPU frame: `engine`'s is the lowest of the animated paths at every workload (0.12 ms
    over static at 100 on `full`, `eval-direct` 0.67, the mixer 2.42): its bones aren't in the scene
    graph, so the render's traversal skips them. Its render submit (1.3-1.4 ms against 1.9) and
    GPU frame (0.20 ms against 0.33-0.38) are lower too, with the same draws (202); the cause
    isn't measured (a culled, spawned instance against a `GLTFLoader` clone, its material the
    scene's), and these aren't the verdict's figures.

Verification (2026-12-10): `yarn verify:scenes`, every scene × the six configurations, WebGPU in
the Windows Chrome 157 (AMD RDNA 3): 399 passed, 51 failed. Every snapshot, probe hash and
character path matched (the skinned scenes' too, after the bone write's views and the clock's out
arrays) but one; the failures:

- 50 `debugger` runs of 14 scenes, all step 3's Animation tab: the drawer's tab order "added
  `animationControls`" and its shots' tab icon column (0.16-0.34 % changed; `animationShowcase`'s
  Animation tab also the rows' `bone` icon, chosen after step 4 recorded it).
- `exampleEcs`' `workerMsg` snapshot (mean 5.188, 9.36 %): the same on three runs, and the same
  with this step's engine changes stashed, so steps 2-4's (their boot's debug loads), not step 5's.
  Its cubes spin by the frame's `dt`, so its snapshot counts the frames run before the scene is
  ready, which on `workerMsg` moves with the boot's timing (Phases 2-4: 0.32 %).

`yarn verify:scenes --only <the 14> --config debugger --update` recorded the 50, `--only exampleEcs
--config workerMsg --update` the one, and a plain run of the 15 scenes passed all 254 cases.

### Phase 6: Hub, docs — done

The Animation feature page started (`hub/pages/features/animation/`, its `aek:covers` for the new
`features/animation/CLAUDE.md`), the import page's note on skinned models, `readme.md` (a new
feature), `src/_engine/features/animation/CLAUDE.md` started and its line in the root's map.

As built (2026-12-10):

- **`src/_engine/features/animation/CLAUDE.md`**, five `##` sections: Animation (the install,
  what loads when, the runtime seam, the two systems, the clocks, the scenes), Animated imports
  (the extraction and its transfer, the spawn, the bones outside the scene graph, the bounds),
  The evaluator and the clip player, Prop animation, Animation debugging. Its line in the root's
  map. The root's and `kernel/init/CLAUDE.md`'s feature count was still nineteen without
  `animation()`: twenty now, `animation()` listed after `character()`; `hub/CLAUDE.md`'s feature
  page list too.
- **The feature page** (`hub/pages/features/animation/`, World group, `aek:order` 62 after
  Characters, `aek:covers` the five sections): the intro and `::: scene animationShowcase`; the
  guide: installing it (sizes by `{{sbp:…}}`), models and clips, playing, loops and seeking, blends
  and crossfades (what isn't there yet: masks, additive, root motion), in place, events and
  notifies, bones (sockets; a bone's `matrixWorld` is in the root's space), animated props, skinned
  meshes in the engine (the bounds' margin, the refusals), what it costs (Phase 5's bench table),
  debugging, key APIs. Its icon `person-running` is new in `hub/_assets/icons/`: the engine's
  `personRunning` redrawn as strokes in Lucide's form (Lucide has no runner).
- **The feature count** on the Hub's quick start, smallest build and architecture pages (twenty,
  `animation()` in the architecture page's list).
- **The import notes:** the asset optimization feature page's "Animated and skinned models" (the
  runtime needs `animation()`; without it the bind pose; a skinned geometry stays in the quantized
  space), the technique's "Skins and animations" (the runtime reads the GLB, not the manifest; a
  library's missing bones), and a bullet in the physics page's "From imported models" (an animated
  node's `POS_BASED` body follows its clip).
- **`readme.md`:** an Animation feature after Characters, the debug drawer's animation tab, an
  Animation row in the technical highlights, and the public entries' count, 21 → 27 (stale since
  before this branch; `aekasha/animation` made it 27).
- **The animation manifest's names off `aekasha/schemas`** (the user's call 2026-12-10: internal):
  `yarn hub:build` warned that `ANIMATION_MANIFEST_FORMAT_VERSION`, `AnimationManifestSchema`,
  `AnimationManifest` and `AnimationManifestClip` (p381) were on the entry but `@internal`. The
  entry no longer exports them; the asset pipeline imports `AnimationManifestSchema.ts` by path
  (on `devTools/engineImports.test.ts`' list), and its `{@link}`s are backticks.
- `yarn hub:build`: no error; the one new warning is `animationShowcase.hub.png`, not saved yet
  (the snapshot window's Hub image, the overview camera). `yarn test`: 664 files passed.

### Phase 7: Versions — done

Engine minor (a feature), toolkit minor (p381's assets), app minor (the scene); one changelog entry
for p381 and p382; mark both done.

As built (2026-12-10):

- **Versions:** p381's Phase 6 had already bumped the engine (6.46.0) and the toolkit (3.11.0), and
  a branch bumps once, so p382's engine work is in that minor; p382 changed nothing in the
  toolkit. The app's minor: 1.49.0 → 1.50.0 (`animation()` in its features, `animationShowcase`
  and the three debug scenes). `yarn checkVersions --against main` passed.
- **`CHANGELOG.md`:** p381's entry extended (2026-12-10, "p381 Phases 0-6, p382 Phases 0-7"):
  the Engine section's p382 items (the feature and its entry, the evaluator, the clip player, the
  bounds, prop animation, the debugger, the culling's sphere centre), the App section and the
  Project items (the bench, the scene runner's entries, the SBP budgets). p381's manifest bullet
  corrected: internal, off `aekasha/schemas` since Phase 6.
- **The baselines** (Phase 1's note): `yarn verify:baselines --update` recorded the bundle, API and
  docs baselines; no debug code in the production or embed builds, every export documented. The
  assets worker's `AnimationGLTF.js` chunk is emitted in the embeds too (as `LodChainGLTF.js`),
  loaded only for a file with skins or clips. `assets/AssetsSwitchGLTF.js` is 54,266 B gzip
  against its 53 KiB budget (6 B under): the glTF job's next change goes over it.
- p381 was marked done in its own Phase 6; this plan is `_DONE_` now, its references updated.
- **At the PR's review (the user's calls, 2026-12-10):** Phase 5's finding filed as
  `docs/issues/i142_debug-only-asset-figures-in-production-data.md`. The repo's licence moved
  from MIT to Apache-2.0: `LICENSE` (the canonical text), `NOTICE`, `package.json`'s `license`,
  the readme's License (our own animation test assets stay CC0, p381 Phase 6's open item; the
  third-party assets, fonts and code with their licences), the changelog's Project section.
  `mpfbHuman`'s tee: its MakeHuman logo (a trademark, which CC0 doesn't license) painted out by
  `buildMpfbHuman.py`'s `paint_out_logo` (each print pixel in three boxes, the front's, the
  back's and a sleeve fragment, takes the fabric interpolated across its row and column, so the
  folds' shading carries through; the build fails when a box finds no print), the human rebuilt
  (`human`) and encoded (`yarn assets`): only the tee's diffuse changed, the geometry, skin and
  other textures byte-identical. The normal map has no print.

## Open questions

1. ~~Whether the evaluator's sampler reuses three's interpolants on our buffers or is its own (a
   bench in Phase 3).~~ Its own (Phase 3 step 1's As built).
2. Whether bounds should follow the pose (a per-frame sphere from a few key bones) for characters
   that stretch far from their bind pose (the robot arm's reach), or the margin is enough.
3. Whether a clip library GLB (skeleton, no mesh) loads through the same import path or a lighter
   one (it has no geometry to transfer). **The same, as built** (Phase 3 step 2): `skinnedBounds`
   imports `ualHumanoid` by its scene JSON's `importedAssets`, and its 73 clips and 65-bone rig
   are there (no geometries). A lighter path waits for a measured need.
